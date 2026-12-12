import { describe, expect, it } from 'vitest';
import { specs, heroById } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  acquireHero,
  availableHeroes,
  canAcquireHero,
  canCraft,
  canEmbody,
  canEnact,
  canEquip,
  canRefine,
  craftEquipment,
  craftableEquipment,
  embodyHero,
  enactPolicy,
  equipItem,
  equipmentFor,
  equipmentStats,
  heroBattleBonus,
  heroSlots,
  refineEquipment,
  squadBattleMods,
  unequipItem,
} from '../src/core/management';
import type { GameState } from '../src/core/types';

/**
 * M2 부대 — 영웅 공봉·빙의, 장비 제작·제련·장착, 정책 보정이 전투 수치로 모이는지.
 */

function started(seed = 9090): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  state.resources.coin = 2000;
  state.resources.iron = 500;
  state.resources.wood = 2000;
  state.resources.stone = 2000;
  state.resources.rewardPoint = 100;
  return state;
}

describe('영웅', () => {
  it('영웅 전당이 없으면 영웅 슬롯이 없고 공봉할 수 없다', () => {
    const state = started();
    expect(heroSlots(state)).toBe(0);
    const candidates = availableHeroes(state);
    expect(candidates.length).toBeGreaterThan(0);
    const check = canAcquireHero(state, candidates[0].id);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('슬롯');
  });

  it('공봉하면 보유 영웅이 되고, 빙의 병종이 맞아야 부대에 붙는다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'heroHall')!.level = 1;
    expect(heroSlots(state)).toBe(1);
    const candidate = availableHeroes(state).find((h) => h.boundSoldierId === 'long_spear');
    expect(candidate).toBeTruthy();
    if (!candidate) return;
    expect(acquireHero(state, candidate.id).ok).toBe(true);
    expect(state.heroes.map((h) => h.id)).toContain(candidate.id);

    // 다른 병종에는 빙의할 수 없다
    state.reserve.push({ soldierId: 'long_sword', level: 1, count: 2, heroId: null, equipmentIds: [] });
    expect(canEmbody(state, candidate.id, 'long_sword').ok).toBe(false);
    expect(embodyHero(state, candidate.id, 'long_spear').ok).toBe(true);
    expect(state.army.find((s) => s.soldierId === 'long_spear')?.heroId).toBe(candidate.id);
  });

  it('영웅은 스펙 HP·공격력 범위의 중간값을 부대에 더한다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'heroHall')!.level = 1;
    const candidate = availableHeroes(state).find((h) => h.boundSoldierId === 'long_spear');
    if (!candidate) return;
    acquireHero(state, candidate.id);
    embodyHero(state, candidate.id, 'long_spear');
    const squad = state.army.find((s) => s.soldierId === 'long_spear')!;
    const mods = squadBattleMods(state, squad, 'attacker');
    const hero = heroById(candidate.id);
    const expectedHp = Math.round(((hero.stats.hp?.min ?? 0) + (hero.stats.hp?.max ?? 0)) / 2);
    const expectedAtk = Math.round(((hero.stats.atk?.min ?? 0) + (hero.stats.atk?.max ?? 0)) / 2);
    expect(heroBattleBonus(candidate.id)).toEqual({ hp: expectedHp, atk: expectedAtk });
    expect(mods.hpFlat).toBe(expectedHp);
    expect(mods.atkFlat).toBe(expectedAtk);
  });
});

describe('장비', () => {
  it('대장간 레벨이 해금 레벨보다 낮으면 제작할 수 없다', () => {
    const state = started();
    const locked = specs.equipment.equipment.find((e) => e.unlock.smithyLevel === 14)!;
    const check = canCraft(state, locked.id);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('대장간');
    state.buildings.find((b) => b.id === 'smithy')!.level = 1;
    expect(craftableEquipment(state).length).toBeGreaterThan(0);
  });

  it('제작한 장비는 스펙 범위 안의 능력치를 고정으로 갖고, 제련하면 올라간다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 14;
    const item = specs.equipment.equipment.find((e) => e.kind === 'general' && e.stats.atk)!;
    const result = craftEquipment(state, item.id);
    expect(result.ok).toBe(true);
    expect(result.inst).toBeTruthy();
    if (!result.inst) return;
    expect(result.inst.atk).toBeGreaterThanOrEqual(item.stats.atk!.min);
    expect(result.inst.atk).toBeLessThanOrEqual(item.stats.atk!.max);

    expect(canRefine(state, result.inst.id).ok).toBe(true);
    expect(refineEquipment(state, result.inst.id).ok).toBe(true);
    const refined = equipmentStats(result.inst);
    expect(refined.atk).toBe(Math.round(result.inst.atk * (1 + specs.management.refine.atkMulPerLevel)));
    expect(refined.hp).toBe(Math.round(result.inst.hp * (1 + specs.management.refine.hpMulPerLevel)));
    expect(result.inst.refine).toBe(1);
  });

  it('장비는 병종 슬롯에 맞게 장착되고 슬롯이 겹치면 교체가 거절된다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 14;
    state.army.push({ soldierId: 'long_sword', level: 1, count: 2, heroId: null, equipmentIds: [] });
    const general = specs.equipment.equipment.filter((e) => e.kind === 'general' && !e.forSoldierId).slice(0, 2);
    const first = craftEquipment(state, general[0].id).inst!;
    const second = craftEquipment(state, general[1].id).inst!;
    expect(equipItem(state, first.id, 'long_sword').ok).toBe(true);
    const sameSlot = canEquip(state, second.id, 'long_sword');
    if (general[0].slot === general[1].slot) {
      expect(sameSlot.ok).toBe(false);
      expect(sameSlot.reason).toContain('슬롯');
    }
    expect(equipmentFor(state, 'long_sword').map((e) => e.id)).toContain(first.id);
    unequipItem(state, first.id);
    expect(equipmentFor(state, 'long_sword')).toHaveLength(0);
  });

  it('전용 무기는 담당 병종에만 장착된다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 18;
    state.army.push({ soldierId: 'long_sword', level: 1, count: 2, heroId: null, equipmentIds: [] });
    const exclusive = specs.equipment.equipment.find((e) => e.kind === 'exclusive' && e.forSoldierId === 'long_sword');
    if (!exclusive) return;
    const inst = craftEquipment(state, exclusive.id).inst!;
    expect(canEquip(state, inst.id, 'long_spear').ok).toBe(false);
    expect(canEquip(state, inst.id, 'long_sword').ok).toBe(true);
  });

  it('장착한 장비의 능력치가 부대 전투 보정으로 모인다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 14;
    const item = specs.equipment.equipment.find((e) => e.kind === 'general' && e.stats.hp)!;
    const inst = craftEquipment(state, item.id).inst!;
    equipItem(state, inst.id, 'long_spear');
    const squad = state.army.find((s) => s.soldierId === 'long_spear')!;
    const mods = squadBattleMods(state, squad, 'attacker');
    const stats = equipmentStats(inst);
    expect(mods.hpFlat).toBe(stats.hp);
    expect(mods.atkFlat).toBe(stats.atk);
  });
});

describe('정책 전투 보정', () => {
  it('병과 정통 정책은 해당 병과에만 붙는다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'research')!.level = 8;
    expect(canEnact(state, 'policy_051').ok).toBe(true);
    enactPolicy(state, 'policy_051');
    advanceTimePolicy(state);

    state.army.push({ soldierId: 'cavalry_spear', level: 1, count: 2, heroId: null, equipmentIds: [] });
    const cavalry = state.army.find((s) => s.soldierId === 'cavalry_spear')!;
    const spear = state.army.find((s) => s.soldierId === 'long_spear')!;
    const cavMods = squadBattleMods(state, cavalry, 'attacker');
    const spearMods = squadBattleMods(state, spear, 'attacker');
    expect(cavMods.hpMul).toBeCloseTo(1 + 8 / 100);
    expect(cavMods.atkMul).toBeCloseTo(1 + 8 / 100);
    expect(spearMods.hpMul).toBeCloseTo(1);
  });

  it('수비 전문가는 수비일 때만 HP 를 올린다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'research')!.level = 1;
    enactPolicy(state, 'policy_025');
    advanceTimePolicy(state);
    const squad = state.army.find((s) => s.soldierId === 'long_spear')!;
    expect(squadBattleMods(state, squad, 'defender').hpMul).toBeCloseTo(1.15);
    expect(squadBattleMods(state, squad, 'attacker').hpMul).toBeCloseTo(1);
  });
});

function advanceTimePolicy(state: GameState): void {
  // 정책 연구는 시간이 지나야 완료된다.
  advanceTime(state, 240);
}
