import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  activeBuilds,
  armyUpkeepPerHour,
  buildCost,
  buildingLevel,
  canBuild,
  canEnact,
  canRecruit,
  canTrain,
  deploySquad,
  enactPolicy,
  hourlyProduction,
  policyValue,
  recallSquad,
  recruitCost,
  recruitSoldiers,
  soldierLevelCap,
  startConstruction,
  storageCapFor,
} from '../src/core/management';

/**
 * M2 영지 경영 — 건설·자원 생산·저장 상한·징집·배치·정책.
 * 모든 수치는 data/specs 에서 오고, 여기서는 그 값으로 실제 상태가 변하는지 본다.
 */

function started(seed = 4242) {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('건설·업그레이드', () => {
  it('거점은 Lv.1 로 시작하고 나머지 건물은 미건설이다', () => {
    const state = started();
    expect(buildingLevel(state, 'capital')).toBe(1);
    expect(buildingLevel(state, 'barracks')).toBe(0);
    expect(activeBuilds(state)).toHaveLength(0);
    expect(state.buildings).toHaveLength(specs.map.buildings.length);
  });

  it('건설 비용은 map.json 비용 × 레벨 배율이고 시작 자원으로 군영을 지을 수 있다', () => {
    const state = started();
    const check = canBuild(state, 'barracks');
    expect(check.ok).toBe(true);
    expect(check.targetLevel).toBe(1);
    expect(check.cost).toEqual({ wood: 100, stone: 80 });
    expect(check.minutes).toBe(specs.management.build.minutesBase + specs.management.build.minutesPerLevel);
    // 목표 레벨이 오르면 비용이 배율만큼 커진다
    expect(buildCost(state, 'barracks', 2).wood).toBe(Math.ceil(100 * specs.management.build.costPerLevelMul));
  });

  it('건설을 시작하면 자원이 빠지고 타이머가 걸리며, 시간이 지나면 완공된다', () => {
    const state = started();
    const before = { wood: state.resources.wood, stone: state.resources.stone };
    const result = startConstruction(state, 'barracks');
    expect(result.ok).toBe(true);
    expect(state.resources.wood).toBe(before.wood - 100);
    expect(state.resources.stone).toBe(before.stone - 80);
    expect(activeBuilds(state)).toHaveLength(1);
    expect(activeBuilds(state)[0].buildEndsAt).toBeGreaterThan(state.clockMinutes);

    // 타이머가 끝나기 전에는 레벨이 오르지 않는다
    advanceTime(state, 5);
    expect(buildingLevel(state, 'barracks')).toBe(0);
    advanceTime(state, 30);
    expect(buildingLevel(state, 'barracks')).toBe(1);
    expect(activeBuilds(state)).toHaveLength(0);
    expect(state.log.some((l) => l.text.includes('완공'))).toBe(true);
  });

  it('건설 슬롯은 2개까지만 동시에 쓸 수 있다', () => {
    const state = started();
    expect(startConstruction(state, 'barracks').ok).toBe(true);
    expect(startConstruction(state, 'warehouse').ok).toBe(true);
    const third = canBuild(state, 'barn');
    expect(third.ok).toBe(false);
    expect(third.reason).toContain('슬롯');
  });

  it('건물 레벨은 거점 레벨을 넘을 수 없다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    const check = canBuild(state, 'barracks');
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('거점 Lv.2');
  });

  it('연맹 건물은 싱글모드 범위 밖으로 잠긴다', () => {
    const state = started();
    const check = canBuild(state, 'embassy');
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('싱글모드');
  });

  it('자원이 모자라면 건설이 거부되고 아무것도 빠지지 않는다', () => {
    const state = started();
    state.resources.wood = 0;
    const wood = state.resources.wood;
    const result = startConstruction(state, 'barracks');
    expect(result.ok).toBe(false);
    expect(state.resources.wood).toBe(wood);
    expect(activeBuilds(state)).toHaveLength(0);
  });
});

describe('저장 상한·생산', () => {
  it('식량은 식량 창고, 목재·석재·철은 창고 레벨로 상한이 오른다', () => {
    const state = started();
    const base = specs.map.economy.storage.baseCap;
    expect(storageCapFor(state, 'food')).toBe(base);
    expect(storageCapFor(state, 'wood')).toBe(base);
    // 건물 레벨을 직접 올려 상한 반영을 확인한다(건설 타이머와 분리).
    state.buildings.find((b) => b.id === 'barn')!.level = 2;
    state.buildings.find((b) => b.id === 'warehouse')!.level = 1;
    expect(storageCapFor(state, 'food')).toBe(base + specs.map.economy.storage.capPerBuildingLevel * 2);
    expect(storageCapFor(state, 'wood')).toBe(base + specs.map.economy.storage.capPerBuildingLevel);
    expect(storageCapFor(state, 'iron')).toBe(base + specs.map.economy.storage.capPerBuildingLevel);
  });

  it('시간이 지나면 저장 상한에서 멈추고, 자원지는 시간당 생산을 만든다', () => {
    const state = started();
    const wood = state.tiles.find((t) => t.plot?.kind === 'wood');
    if (wood) {
      state.tiles[wood.index].owner = state.playerId;
      expect(hourlyProduction(state).wood).toBeGreaterThan(0);
    }
    state.resources.wood = 99_999;
    advanceTime(state, 60);
    expect(state.resources.wood).toBeLessThanOrEqual(storageCapFor(state, 'wood'));
  });

  it('부대와 예비 병력 모두 시간당 식량을 소비한다', () => {
    const state = started();
    const armyUpkeep = armyUpkeepPerHour(state);
    state.reserve.push({ soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] });
    expect(armyUpkeepPerHour(state)).toBe(armyUpkeep + 4);
  });
});

describe('징집·배치', () => {
  it('군영이 없으면 모집할 수 없고, 지으면 모집 대기열에 들어간다', () => {
    const state = started();
    state.resources.food = 2000;
    expect(canRecruit(state, 'long_spear', 1).ok).toBe(false);
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    const check = canRecruit(state, 'long_spear', 5);
    expect(check.ok).toBe(true);
    expect(check.cost).toEqual(recruitCost('long_spear', 5));

    const result = recruitSoldiers(state, 'long_spear', 5);
    expect(result.ok).toBe(true);
    expect(state.recruits).toHaveLength(1);
    advanceTime(state, 60);
    expect(state.recruits).toHaveLength(0);
    expect(state.reserve.find((s) => s.soldierId === 'long_spear')?.count).toBe(5);
  });

  it('모집한 예비 병력을 부대로 배치하고 다시 회수할 수 있다', () => {
    const state = started();
    state.reserve.push({ soldierId: 'long_sword', level: 1, count: 6, heroId: null, equipmentIds: [] });
    expect(deploySquad(state, 'long_sword', 4).ok).toBe(true);
    const squad = state.army.find((s) => s.soldierId === 'long_sword');
    expect(squad?.count).toBe(4);
    expect(squad?.heroId).toBeNull();
    expect(state.reserve.find((s) => s.soldierId === 'long_sword')?.count).toBe(2);
    expect(recallSquad(state, 'long_sword', 4).ok).toBe(true);
    expect(state.army.some((s) => s.soldierId === 'long_sword')).toBe(false);
  });

  it('부대 상한·부대당 병력 상한을 넘지 않는다', () => {
    const state = started();
    state.reserve.push({ soldierId: 'sword_shield', level: 1, count: specs.management.party.soldiersPerSquad + 5, heroId: null, equipmentIds: [] });
    expect(deploySquad(state, 'sword_shield', specs.management.party.soldiersPerSquad + 1).ok).toBe(false);
    for (let i = 0; i < specs.management.party.maxSquads + 2; i += 1) {
      state.army.push({ soldierId: `dummy_${i}`, level: 1, count: 1, heroId: null, equipmentIds: [] });
    }
    state.reserve.push({ soldierId: 'battle_new', level: 1, count: 1, heroId: null, equipmentIds: [] });
    expect(deploySquad(state, 'battle_new', 1).ok).toBe(false);
  });

  it('병사 최대 레벨은 군영 레벨표(1→2, 5→3 …)를 따른다', () => {
    const state = started();
    expect(soldierLevelCap(state, 'long_spear')).toBe(1);
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    expect(soldierLevelCap(state, 'long_spear')).toBe(2);
    state.buildings.find((b) => b.id === 'barracks')!.level = 5;
    expect(soldierLevelCap(state, 'long_spear')).toBe(3);
    state.army[0].level = 3;
    expect(canTrain(state, 'long_spear').ok).toBe(false);
    expect(canTrain(state, 'long_spear').reason).toContain('상한');
  });
});

describe('정책 반포', () => {
  it('연구소가 없으면 반포할 수 없다', () => {
    const state = started();
    const check = canEnact(state, 'policy_001');
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('연구소');
  });

  it('반포가 끝나면 생산·저장 수치가 실제로 오른다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'research')!.level = 1;
    state.resources.coin = 500;
    state.resources.rewardPoint = 50;
    const foodBefore = hourlyProduction(state).food;
    expect(enactPolicy(state, 'policy_001').ok).toBe(true);
    expect(policyValue(state, 'policy_001')).toBe(0); // 연구 중
    advanceTime(state, 60);
    expect(policyValue(state, 'policy_001')).toBe(100);
    expect(hourlyProduction(state).food).toBe(foodBefore + 100);

    expect(enactPolicy(state, 'policy_006').ok).toBe(true);
    advanceTime(state, 60);
    const base = storageCapFor(state, 'food');
    expect(base).toBeGreaterThanOrEqual(specs.map.economy.storage.baseCap + 500);
  });

  it('동시 반포는 3개까지이고 연구소 레벨이 정책 레벨 상한을 정한다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'research')!.level = 1;
    state.resources.coin = 5000;
    state.resources.rewardPoint = 500;
    for (const id of ['policy_001', 'policy_002', 'policy_003']) expect(enactPolicy(state, id).ok).toBe(true);
    advanceTime(state, 120);
    expect(canEnact(state, 'policy_004').reason).toContain('동시 반포');
    // 연구소 Lv.1 → 정책 Lv.1 까지
    expect(canEnact(state, 'policy_001').ok).toBe(false);
    state.buildings.find((b) => b.id === 'research')!.level = 3;
    expect(canEnact(state, 'policy_001').ok).toBe(true);
  });
});
