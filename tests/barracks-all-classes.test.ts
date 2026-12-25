import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { playerDefenseBonus } from '../src/core/combat';
import {
  canBuild,
  canPromote,
  canRecruit,
  canTrain,
  canTrainWithScroll,
  soldierHasLevels,
  soldierLevelCap,
  soldierUnlockLevelOf,
  squadBattleMods,
  hourlyProduction,
} from '../src/core/management';
import { territoryBuildingDef, wallDefense } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { givePolicy } from './support-policy';

function started(): GameState {
  const state = createGame('normal', 31337);
  chooseStart(state, state.startCandidates[0]);
  state.resources.food = state.resources.wood = state.resources.stone = state.resources.iron = state.resources.coin = 1e6;
  return state;
}

function setLevel(state: GameState, id: string, level: number): void {
  const b = state.buildings.find((x) => x.id === id);
  if (b) b.level = level;
  else state.buildings.push({ id, level, buildEndsAt: null });
}

describe('군영 하나에서 전 병종 모집', () => {
  it('마방·화기청은 없고, 군영이 창·방패·궁·기병·병기를 모두 모집한다', () => {
    const ids = specs.map.buildings.map((b) => b.id);
    for (const gone of ['stable', 'factory']) expect(ids).not.toContain(gone);
    expect(specs.management.buildings.barracks.classes).toEqual(['spear', 'shield', 'bow', 'cavalry', 'siege']);
    // 모든 병사가 군영 해금표에 정확히 한 번 나온다.
    const unlock = Object.values(specs.management.buildings.barracks.soldierUnlock ?? {}).flat();
    expect([...unlock].sort()).toEqual(specs.soldiers.soldiers.map((s) => s.id).sort());
  });

  it('궁병·기병·병기도 군영에서 해제하면 모집된다(대표 요청 2026-12-26: 해제한 병종만)', () => {
    const state = started();
    setLevel(state, 'barracks', 1);
    expect(canRecruit(state, 'longbow', 1).ok).toBe(false);
    expect(canRecruit(state, 'longbow', 1).reason).toContain('해제');
    setLevel(state, 'capital', 5);
    setLevel(state, 'barracks', 5);
    state.draft = { round: 0, rerolls: 0, choices: [], unlocked: ['longbow', 'crossbow', 'hunter', 'cavalry_sword', 'cavalry_bow', 'catapult'], picks: 3 };
    for (const id of ['longbow', 'crossbow', 'hunter', 'cavalry_sword', 'cavalry_bow', 'catapult']) {
      expect(canRecruit(state, id, 1).ok, id).toBe(true);
    }
    expect(soldierUnlockLevelOf('barracks', 'ballista_cart')).toBe(8);
  });
});

describe('병기는 레벨이 없다', () => {
  it('병기 레벨 상한은 1이고 훈련·두루마리·승급패를 받지 않는다', () => {
    const state = started();
    setLevel(state, 'capital', 20);
    setLevel(state, 'barracks', 20);
    state.resources.scroll = 99;
    state.resources.levelUp = 9;
    state.reserve.push({ soldierId: 'catapult', level: 1, count: 3, heroId: null, equipmentIds: [] });
    expect(soldierHasLevels('catapult')).toBe(false);
    expect(soldierHasLevels('long_spear')).toBe(true);
    expect(soldierLevelCap(state, 'catapult')).toBe(1);
    expect(soldierLevelCap(state, 'long_spear')).toBeGreaterThan(1);
    for (const check of [canTrainWithScroll(state, 'catapult'), canPromote(state, 'catapult')]) {
      expect(check.ok).toBe(false);
      expect(check.reason).toBe('병기는 레벨이 없습니다');
    }
    state.army.push({ soldierId: 'ballista_cart', level: 1, count: 2, heroId: null, equipmentIds: [] });
    expect(canTrain(state, 'ballista_cart').ok).toBe(false);
    expect(canTrain(state, 'ballista_cart').reason).toBe('병기는 레벨이 없습니다');
  });
});

describe('성벽 Lv.20', () => {
  it('성벽은 최고 Lv.20, 레벨당 2% → 40%', () => {
    const wall = territoryBuildingDef('castleWall')!;
    expect(wall.maxLevel).toBe(20);
    const state = started();
    setLevel(state, 'capital', 20);
    setLevel(state, 'castleWall', 20);
    expect(wallDefense(state)).toBeCloseTo(0.4);
    expect(canBuild(state, 'castleWall').reason).toBe('최대 레벨입니다');
  });

  it('전체 수비 보정은 여전히 80% 상한을 넘지 않는다', () => {
    const state = started();
    for (const id of ['capital', 'castleWall', 'watchtower', 'frontier']) setLevel(state, id, 20);
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital!;
    expect(playerDefenseBonus(state, state.tiles[capital])).toBeLessThanOrEqual(0.8);
  });
});

describe('내정 정책이 모든 효과에 들어간다', () => {
  it('전투 보정·생산 부산물도 내정 칸 정책을 읽는다', () => {
    const state = started();
    const squad = state.army[0];
    expect(squadBattleMods(state, squad, 'attacker').atkFlat).toBe(0);
    givePolicy(state, 'policy_028');
    expect(squadBattleMods(state, squad, 'attacker').atkFlat).toBe(1);
    const before = hourlyProduction(state).food;
    givePolicy(state, 'policy_001');
    expect(hourlyProduction(state).food).toBeCloseTo(before + 100 * specs.territory.production.costScale, 6);
  });
});
