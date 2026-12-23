import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { craftEquipment, equipItem, equipmentCombatEffects, refineEquipment } from '../src/core/management';
import { initialOptions, optionCombatEffects, optionRng, rollOptions } from '../src/core/exclusive-options';
import { canLockOption, canRerollOptions, lockOption, rerollOptions, toggleOptionLock, unlockOption } from '../src/core/exclusive';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import { exclusiveOptionsModel } from '../src/ui/model';
import { parseAction } from '../src/ui/app';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

/** 전용 무기 랜덤 옵션 — 추첨·리롤·고정기 잠금·재화 부족·세이브 호환. */

const RULES = specs.management.exclusiveOptions;

function started(seed = 5150): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 5000, wood: 5000, stone: 5000, iron: 5000, coin: 50000, fixer: 10 });
  state.buildings.find((b) => b.id === 'smithy')!.level = 18;
  return state;
}

function exclusiveId(): string {
  return specs.equipment.equipment.find((e) => e.kind === 'exclusive')!.id;
}

function crafted(state: GameState) {
  const inst = craftEquipment(state, exclusiveId()).inst;
  expect(inst).not.toBeNull();
  return inst!;
}

describe('옵션 스펙', () => {
  it('management.json 의 옵션 풀은 중복 id 가 없고 범위가 올바르며 슬롯 수를 채울 만큼 있다', () => {
    const ids = RULES.pool.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(RULES.pool.length).toBeGreaterThanOrEqual(RULES.slots);
    expect(RULES.maxLocked).toBeLessThan(RULES.slots);
    for (const o of RULES.pool) expect(o.range[0]).toBeLessThanOrEqual(o.range[1]);
  });
});

describe('옵션 추첨', () => {
  it('전용 무기를 만들면 slots 칸의 옵션이 중복 없이 범위 안에서 붙는다', () => {
    const state = started();
    const inst = crafted(state);
    expect(inst.options).toHaveLength(RULES.slots);
    expect(new Set(inst.options!.map((o) => o.id)).size).toBe(RULES.slots);
    for (const opt of inst.options!) {
      const def = RULES.pool.find((d) => d.id === opt.id)!;
      expect(opt.value).toBeGreaterThanOrEqual(def.range[0]);
      expect(opt.value).toBeLessThanOrEqual(def.range[1]);
      expect(opt.locked).toBe(false);
    }
  });

  it('같은 시드·인스턴스면 같은 옵션이 나온다(결정적)', () => {
    expect(initialOptions(7, 'eq:a')).toEqual(initialOptions(7, 'eq:a'));
  });

  it('일반 장비에는 옵션이 붙지 않는다', () => {
    const state = started();
    const general = specs.equipment.equipment.find((e) => e.kind === 'general')!;
    const inst = craftEquipment(state, general.id).inst!;
    expect(inst.options).toBeUndefined();
    expect(canRerollOptions(state, inst.id).ok).toBe(false);
  });

  it('옵션은 장착 부대의 전투 효과로 들어간다', () => {
    const state = started();
    const inst = crafted(state);
    const effects = equipmentCombatEffects(inst, 1);
    for (const e of optionCombatEffects(inst.options)) expect(effects).toContainEqual(e);
  });
});

describe('옵션 리롤', () => {
  it('철·동전을 내고 리롤 횟수가 오른다', () => {
    const state = started();
    const inst = crafted(state);
    const before = { iron: state.resources.iron, coin: state.resources.coin };
    expect(rerollOptions(state, inst.id).ok).toBe(true);
    expect(state.resources.iron).toBe(before.iron - Math.ceil(RULES.rerollCost.iron * specs.territory.production.costScale));
    expect(state.resources.coin).toBe(before.coin - RULES.rerollCost.coin);
    expect(inst.optionRerolls).toBe(1);
    expect(inst.options).toHaveLength(RULES.slots);
  });

  it('잠긴 옵션은 여러 번 리롤해도 자리·수치가 그대로이고, 다른 칸은 그 종류를 다시 뽑지 않는다', () => {
    const state = started();
    const inst = crafted(state);
    expect(lockOption(state, inst.id, 1).ok).toBe(true);
    const kept = { ...inst.options![1] };
    let changed = false;
    const first = inst.options!.map((o) => `${o.id}:${o.value}`).join();
    for (let i = 0; i < 10; i += 1) {
      expect(rerollOptions(state, inst.id).ok).toBe(true);
      expect(inst.options![1]).toEqual(kept);
      expect(inst.options!.filter((o) => o.id === kept.id)).toHaveLength(1);
      if (inst.options!.map((o) => `${o.id}:${o.value}`).join() !== first) changed = true;
    }
    expect(changed).toBe(true);
  });

  it('rollOptions 순수 함수: 잠금 없는 칸만 바뀐다', () => {
    const current = [
      { id: 'atk', value: 7.7, locked: true },
      { id: 'guard', value: 2, locked: false },
      { id: 'regen', value: 1, locked: true },
    ];
    const next = rollOptions(current, optionRng(1, 'x', 3), { ...RULES, slots: 3 });
    expect(next[0]).toEqual(current[0]);
    expect(next[2]).toEqual(current[2]);
    expect(['atk', 'regen']).not.toContain(next[1].id);
  });

  it('철·동전이 부족하면 실패하고 아무것도 바뀌지 않는다', () => {
    const state = started();
    const inst = crafted(state);
    state.resources.iron = 0;
    const coin = state.resources.coin;
    const snapshot = JSON.stringify(inst.options);
    const result = rerollOptions(state, inst.id);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('자원 부족');
    expect(JSON.stringify(inst.options)).toBe(snapshot);
    expect(state.resources.coin).toBe(coin);
    expect(inst.optionRerolls).toBe(0);
  });
});

describe('고정기 잠금', () => {
  it('잠글 때마다 고정기를 쓰고, 풀어도 돌려주지 않는다', () => {
    const state = started();
    const inst = crafted(state);
    expect(lockOption(state, inst.id, 0).ok).toBe(true);
    expect(state.resources.fixer).toBe(10 - RULES.lockFixerCost);
    expect(inst.options![0].locked).toBe(true);
    expect(unlockOption(state, inst.id, 0).ok).toBe(true);
    expect(state.resources.fixer).toBe(10 - RULES.lockFixerCost);
    expect(toggleOptionLock(state, inst.id, 0).ok).toBe(true);
    expect(state.resources.fixer).toBe(10 - 2 * RULES.lockFixerCost);
  });

  it('고정기가 부족하면 잠금이 실패한다', () => {
    const state = started();
    const inst = crafted(state);
    state.resources.fixer = 0;
    const check = canLockOption(state, inst.id, 0);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('고정기');
    expect(lockOption(state, inst.id, 0).ok).toBe(false);
    expect(inst.options![0].locked).toBe(false);
  });

  it('maxLocked 개를 넘게 잠글 수 없다', () => {
    const state = started();
    const inst = crafted(state);
    for (let i = 0; i < RULES.maxLocked; i += 1) expect(lockOption(state, inst.id, i).ok).toBe(true);
    expect(lockOption(state, inst.id, RULES.maxLocked).ok).toBe(false);
  });

  it('잠금은 기존 제련을 막지 않는다(제련 Lv 은 그대로 오른다)', () => {
    const state = started();
    const inst = crafted(state);
    lockOption(state, inst.id, 0);
    expect(refineEquipment(state, inst.id).ok).toBe(true);
    expect(inst.refine).toBe(1);
    expect(inst.options![0].locked).toBe(true);
  });
});

describe('세이브 호환', () => {
  it('옵션이 없는 예전 전용 무기는 불러올 때 옵션을 받고, 고정기가 없으면 0 이 된다', () => {
    const state = started();
    const inst = crafted(state);
    const raw = deserializeState(serializeState(state))!;
    const old = raw.equipment.find((e) => e.id === inst.id)!;
    delete old.options;
    delete old.optionRerolls;
    delete (raw.resources as Partial<GameState['resources']>).fixer;
    const loaded = migrate(raw)!;
    const back = loaded.equipment.find((e) => e.id === inst.id)!;
    expect(back.options).toEqual(initialOptions(state.seed, inst.id));
    expect(back.optionRerolls).toBe(0);
    expect(loaded.resources.fixer).toBe(0);
  });

  it('잠금 상태와 리롤 횟수는 저장·불러오기 후에도 유지된다', () => {
    const state = started();
    const inst = crafted(state);
    lockOption(state, inst.id, 2);
    rerollOptions(state, inst.id);
    const loaded = deserializeState(serializeState(state))!;
    const back = loaded.equipment.find((e) => e.id === inst.id)!;
    expect(back.options).toEqual(inst.options);
    expect(back.options![2].locked).toBe(true);
    expect(back.optionRerolls).toBe(1);
  });

  it('일반 장비에는 불러올 때도 옵션을 붙이지 않는다', () => {
    const state = started();
    const general = specs.equipment.equipment.find((e) => e.kind === 'general')!;
    craftEquipment(state, general.id);
    const loaded = deserializeState(serializeState(state))!;
    expect(loaded.equipment[0].options).toBeUndefined();
  });
});

describe('장비 상세 UI 모델', () => {
  it('옵션 목록·🔒 토글 동작·리롤 동작을 만들고 동작 id 가 인스턴스 id 를 보존한다', () => {
    const state = started();
    const inst = crafted(state);
    for (const skinId of ['default', 'korea', 'steppe']) {
      const model = exclusiveOptionsModel(getSkin(skinId), state, inst.id)!;
      expect(model.rows).toHaveLength(RULES.slots);
      expect(model.fixer).toBe(10);
      expect(parseAction(model.rows[1].action)).toEqual(['optLock', inst.id, '1']);
      expect(parseAction(model.rerollAction)).toEqual(['optReroll', inst.id, undefined]);
    }
  });

  it('고정기가 없으면 잠금 버튼에 이유가 붙는다', () => {
    const state = started();
    const inst = crafted(state);
    state.resources.fixer = 0;
    const model = exclusiveOptionsModel(getSkin('default'), state, inst.id)!;
    expect(model.rows[0].disabledReason).toContain('고정기');
  });
});

it('장착 후에도 옵션이 유지된다', () => {
  const state = started();
  const inst = crafted(state);
  const def = specs.equipment.equipment.find((e) => e.id === inst.itemId)!;
  if (def.forSoldierId && state.army.some((s) => s.soldierId === def.forSoldierId)) {
    expect(equipItem(state, inst.id, def.forSoldierId).ok).toBe(true);
  }
  expect(inst.options).toHaveLength(RULES.slots);
});
