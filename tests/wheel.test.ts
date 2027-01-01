// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { storageCapFor } from '../src/core/management';
import { deserializeState, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { canSpinWheel, spinWheel, wheelDay, wheelSlotAmount, wheelSlotRewards, wheelSlots, wheelSpinsLeft } from '../src/core/wheel';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { buildWheelWindow, resetWheelUi, wheelAngle, wheelUi, wheelWindowModel } from '../src/ui-v2/wheel-window';

const DAY = 1440;
function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}
const slot = (id: string) => wheelSlots().find((s) => s.id === id)!;
/** 이 시드·날짜에서 첫 회전이 조건에 맞는 상태를 찾는다. */
function stateWhere(ok: (kind: string, boostedNext: string) => boolean): GameState {
  const base = playing();
  for (let seed = 1; seed < 5000; seed += 1) {
    const probe = { ...base, seed, resources: { ...base.resources }, log: [], wheel: undefined } as GameState;
    const a = spinWheel(probe)!;
    const b = spinWheel(probe)!;
    if (ok(wheelSlots()[a.slot].kind, wheelSlots()[b.slot].kind)) {
      return { ...base, seed, resources: { ...base.resources }, log: [], wheel: undefined } as GameState;
    }
  }
  throw new Error('no seed');
}

describe('돌림판 규칙', () => {
  it('9칸 = ×3 1 · 자원 3 · 희귀자원 4 · 랜덤보상 1, 하루 10회', () => {
    const count = (kind: string) => wheelSlots().filter((s) => s.kind === kind).length;
    expect(wheelSlots()).toHaveLength(9);
    expect([count('multiplier'), count('resource'), count('rare'), count('random')]).toEqual([1, 3, 4, 1]);
    expect(new Set(wheelSlots().filter((s) => s.kind === 'rare').map((s) => s.item)).size).toBe(4);
    expect(specs.wheel.spinsPerDay).toBe(10);
  });

  it('첫날 150·450·900, 자원 3종을 모두 주고 날마다 늘어 1,500 에서 멈춘다', () => {
    const res = wheelSlots().filter((s) => s.kind === 'resource');
    expect(res.map((s) => wheelSlotAmount(s, 1))).toEqual([150, 450, 900]);
    for (const s of res) {
      const a = wheelSlotAmount(s, 1);
      expect(wheelSlotRewards(s, 1)).toEqual({ food: a, wood: a, stone: a });
      for (let d = 2; d <= 40; d += 1) {
        const [prev, now] = [wheelSlotAmount(s, d - 1), wheelSlotAmount(s, d)];
        expect(now > prev || now === 1500).toBe(true);
        expect(now).toBeLessThanOrEqual(1500);
      }
      expect(wheelSlotAmount(s, 40)).toBe(1500);
    }
  });

  it('하루 10회까지, 게임 날짜가 바뀌면 다시 10회', () => {
    const state = playing();
    for (let i = 0; i < 10; i += 1) expect(spinWheel(state)).not.toBeNull();
    expect(wheelSpinsLeft(state)).toBe(0);
    const before = { ...state.resources };
    expect(spinWheel(state)).toBeNull();
    expect(state.resources).toEqual(before);
    expect(canSpinWheel(state).reason).toContain('오늘은 모두');
    state.clockMinutes = wheelDay(state.clockMinutes) * DAY;
    expect(wheelSpinsLeft(state)).toBe(10);
  });

  it('×3 은 다음 보상 하나에만 곱하고 다음 날로도 이어진다', () => {
    const state = stateWhere((a, b) => a === 'multiplier' && b === 'resource');
    const before = { ...state.resources };
    const first = spinWheel(state)!;
    expect(first.rewards).toEqual({});
    expect(state.resources).toEqual(before);
    const second = spinWheel(state)!;
    const amount = wheelSlotAmount(wheelSlots()[second.slot], 1) * 3;
    expect(second.multiplier).toBe(3);
    expect(second.rewards).toEqual({ food: amount, wood: amount, stone: amount });
    expect(state.resources.stone).toBe(before.stone + amount);
    expect(state.wheel!.boosted).toBe(false);

    state.wheel = { day: 1, used: 10, boosted: true };
    state.clockMinutes = DAY;
    let r = spinWheel(state)!;
    while (r.rewardSlot === null) r = spinWheel(state)!;
    expect(r.multiplier).toBe(3);
  });

  it('×3 이 연달아 나와도 ×9 가 되지 않는다', () => {
    const state = stateWhere((a, b) => a === 'multiplier' && b === 'multiplier');
    let r = spinWheel(state)!;
    while (r.rewardSlot === null) r = spinWheel(state)!;
    expect(r.multiplier).toBe(3);
  });

  it('랜덤보상은 자원·희귀자원 칸 하나를 그날 수량으로 준다', () => {
    const state = stateWhere((a) => a === 'random');
    const r = spinWheel(state)!;
    const paid = wheelSlots()[r.rewardSlot!];
    expect(['resource', 'rare']).toContain(paid.kind);
    expect(r.rewards).toEqual(wheelSlotRewards(paid, 1));
  });

  it('9칸이 고르게 나오고 같은 상태면 같은 결과다', () => {
    const base = playing();
    const hits = new Array<number>(9).fill(0);
    const n = 9000;
    for (let i = 0; i < n; i += 1) {
      const s = { ...base, seed: i, resources: { ...base.resources }, log: [], wheel: undefined } as GameState;
      hits[spinWheel(s)!.slot] += 1;
    }
    for (const h of hits) expect(Math.abs(h / n - 1 / 9)).toBeLessThan(0.02);
    const a = playing();
    const b = playing();
    expect(spinWheel(a)).toEqual(spinWheel(b));
  });

  it('돌림판으로 한도를 넘긴 자원은 쓰기 전까지 남고, 쓰면 평소 한도로 돌아간다', () => {
    const state = stateWhere((a, b) => a === 'multiplier' && b === 'resource');
    spinWheel(state);
    spinWheel(state);
    const cap = storageCapFor(state, 'wood');
    const wood = state.resources.wood;
    expect(wood).toBeGreaterThan(cap);
    const loaded = deserializeState(serializeState(state))!;
    advanceTime(loaded, 30);
    advanceTime(loaded, 600);
    expect(loaded.resources.wood).toBe(wood);
    loaded.resources.wood = cap + 10;
    advanceTime(loaded, 30);
    expect(loaded.resources.wood).toBe(cap + 10);
    loaded.resources.wood = cap - 10;
    advanceTime(loaded, 600);
    expect(loaded.resources.wood).toBe(cap);
    // 돌림판과 상관없이 넘친 자원은 기존처럼 한도에서 자른다
    loaded.resources.wood = cap + 500;
    advanceTime(loaded, 30);
    expect(loaded.resources.wood).toBe(cap);
  });

  it('저장하면 횟수·×3 이 이어지고, 예전 세이브는 10회로 시작한다', () => {
    const state = playing();
    state.wheel = { day: 1, used: 4, boosted: true };
    expect(deserializeState(serializeState(state))!.wheel).toEqual(state.wheel);
    delete state.wheel;
    const old = deserializeState(serializeState(state))!;
    expect(wheelSpinsLeft(old)).toBe(10);
    expect(spinWheel(old)).not.toBeNull();
  });
});

describe('돌림판 화면', () => {
  const skin = getSkin('korea');
  beforeEach(() => resetWheelUi());

  it('멈춘 칸이 바늘(위쪽)에 오고 늘 앞으로 돈다', () => {
    let from = 0;
    for (const s of [0, 8, 3, 3, 1]) {
      const to = wheelAngle(from, s);
      expect(to - from).toBeGreaterThanOrEqual(360 * 4);
      expect((((to + s * 40) % 360) + 360) % 360).toBe(0);
      from = to;
    }
  });

  it('9칸·남은 횟수·결과를 보여 주고, 도는 동안에는 결과를 숨기고 버튼을 막는다', () => {
    const state = playing();
    const handlers = { spin: vi.fn(), close: vi.fn() };
    let node = buildWheelWindow(skin, wheelWindowModel(skin, state), handlers);
    expect(node.querySelectorAll('.v2-wheel-slot')).toHaveLength(9);
    expect(node.querySelector('[data-slot="res2"]')!.getAttribute('aria-label')).toMatch(/·목재·석재 450$/);
    expect(node.querySelectorAll('[data-slot="res2"] .v2-wheel-icons > *')).toHaveLength(3);
    const go = node.querySelector<HTMLButtonElement>('.v2-wheel-go')!;
    expect(go.textContent).toContain('10/10');
    go.click();
    expect(handlers.spin).toHaveBeenCalledOnce();

    wheelUi.result = spinWheel(state);
    wheelUi.spin = { from: 0, to: 1800, startedAt: Date.now() };
    node = buildWheelWindow(skin, wheelWindowModel(skin, state), handlers);
    expect(node.querySelector<HTMLButtonElement>('.v2-wheel-go')!.disabled).toBe(true);
    expect(node.querySelector('.is-hit')).toBeNull();
    wheelUi.spin = null;
    node = buildWheelWindow(skin, wheelWindowModel(skin, state), handlers);
    expect(node.querySelectorAll('.is-hit')).toHaveLength(1);
    expect(node.querySelector('.v2-wheel-go')!.textContent).toContain('9/10');
  });

  it('희귀자원 칸도 날마다 줄지 않는다', () => {
    for (const id of ['iron', 'scroll', 'fixer', 'levelUp']) {
      for (let d = 2; d <= 20; d += 1) expect(wheelSlotAmount(slot(id), d)).toBeGreaterThanOrEqual(wheelSlotAmount(slot(id), d - 1));
    }
  });
});
