import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, claimTile, createGame, isAdjacentToFaction } from '../src/core/game';
import { tileGuards } from '../src/core/territory';
import {
  canEnact,
  canPromote,
  canRefineWithFixer,
  canTrainWithScroll,
  craftEquipment,
  promoteSquad,
  refineEquipmentWithFixer,
  scrollTrainCost,
  trainMinutes,
  trainSquadWithScroll,
} from '../src/core/management';
import { harvestPlotRewards, harvestRewardsAt, plotCaptureRewards, plotRewardEntries } from '../src/core/plot-rewards';
import { migrate } from '../src/core/save';
import type { GameState, PlotId } from '../src/core/types';

function started(seed = 2468): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  // 장창병 훈련 상한을 Lv.3 까지 연다(군영 Lv.5).
  const barracks = state.buildings.find((b) => b.id === 'barracks');
  if (barracks) barracks.level = 5;
  else state.buildings.push({ id: 'barracks', level: 5, buildEndsAt: null });
  return state;
}

/** 내 영지와 맞닿고 야수·수비군이 없는 빈 땅을 지정한 자원지로 바꾼다. */
function openPlot(state: GameState, kind: PlotId | null, level = 1): number {
  const idx = state.tiles.findIndex((t) => t.owner === null && !t.beast && !t.structure && isAdjacentToFaction(state, t.index) && !tileGuards(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
  if (idx < 0) throw new Error('no open neighbor');
  state.tiles[idx].plot = kind ? { kind, level } : null;
  return idx;
}

describe('자원지 등급별 보상 표', () => {
  it('rewardItem 키로 식량·두루마리·철 항목을 찾고, 석재는 Lv.3 부터 철이 나온다', () => {
    const state = started();
    const idx = openPlot(state, 'crop', 2);
    expect(plotRewardEntries(state.tiles[idx]).map((e) => e.item)).toEqual(['food']);
    state.tiles[idx].plot = { kind: 'wood', level: 1 };
    expect(plotRewardEntries(state.tiles[idx]).map((e) => e.item)).toEqual(['scroll']);
    state.tiles[idx].plot = { kind: 'stone', level: 2 };
    expect(plotRewardEntries(state.tiles[idx])).toEqual([]);
    state.tiles[idx].plot = { kind: 'stone', level: 3 };
    expect(plotRewardEntries(state.tiles[idx]).map((e) => e.item)).toEqual(['iron']);
    // 철광(Lv.1~2)은 기존 시간당 철 생산만 하고 드롭은 없다.
    state.tiles[idx].plot = { kind: 'iron', level: 2 };
    expect(plotRewardEntries(state.tiles[idx])).toEqual([]);
    state.tiles[idx].plot = null;
    expect(plotRewardEntries(state.tiles[idx])).toEqual([]);
  });

  it('점령 보상은 capturePerLevel × 자원지 레벨이다', () => {
    const state = started();
    const idx = openPlot(state, 'wood', 3);
    const entry = specs.management.plotRewards.byRewardItem.scroll[0];
    expect(plotCaptureRewards(state, idx)).toEqual({ scroll: entry.capturePerLevel * 3 });
    state.tiles[idx].plot = { kind: 'stone', level: 3 };
    const iron = specs.management.plotRewards.byRewardItem.iron[0];
    expect(plotCaptureRewards(state, idx)).toEqual({ iron: iron.capturePerLevel * 3 });
  });

  it('표에 항목을 더하면 코드 수정 없이 새 드롭이 붙는다(확장 구조)', () => {
    const state = started();
    const idx = openPlot(state, 'stone', 3);
    const table = specs.management.plotRewards.byRewardItem;
    const saved = table.iron;
    table.iron = [...saved, { item: 'fixer', minLevel: 3, capturePerLevel: 1, harvestChance: 1, harvestPerLevel: 1 }];
    try {
      expect(plotCaptureRewards(state, idx).fixer).toBe(3);
    } finally {
      table.iron = saved;
    }
  });
});

describe('자원지 점령·수확 보상 지급', () => {
  it('목재 자원지를 점령하면 경험치 두루마리를 받는다(보물상자는 없다)', () => {
    const state = started();
    const idx = openPlot(state, 'wood', 2);
    const before = state.resources.scroll;
    const result = claimTile(state, idx);
    expect(result.claimed).toBe(true);
    expect(result.plotReward).toEqual({ scroll: 2 * specs.management.plotRewards.byRewardItem.scroll[0].capturePerLevel });
    expect(state.resources.scroll).toBe(before + result.plotReward!.scroll!);
    expect(state.log.some((l) => l.text.includes('보물상자'))).toBe(false);
  });

  it('자원지가 아닌 땅은 점령 보상이 없다', () => {
    const state = started();
    const idx = openPlot(state, null);
    expect(claimTile(state, idx).plotReward).toBeNull();
  });

  it('정기 수확은 수확 시각마다 굴리고, 같은 시각이면 결과가 같다', () => {
    const state = started();
    const idx = openPlot(state, 'crop', 3);
    state.tiles[idx].owner = state.playerId;
    const a = harvestRewardsAt(state, 5);
    expect(a).toEqual(harvestRewardsAt(state, 5));
    // 식량 항목은 harvestChance 1 이라 매번 나온다(내 식량 자원지 모두 합산).
    expect(a.food ?? 0).toBeGreaterThanOrEqual(3 * specs.management.plotRewards.byRewardItem.food[0].harvestPerLevel);
  });

  it('시간을 보내면 지난 수확 시각 수만큼 보상이 들어오고, 수확 시각을 안 넘기면 없다', () => {
    const state = started();
    const idx = openPlot(state, 'wood', 3);
    state.tiles[idx].owner = state.playerId;
    const interval = specs.management.plotRewards.harvestIntervalMinutes;
    const start = Math.ceil((state.clockMinutes + 1) / interval) * interval; // 다음 정각
    expect(harvestPlotRewards(state, start, start + interval - 1)).toEqual({});
    // 확률 1로 바꾸면 정확히 수확 횟수 × 양
    const scroll = specs.management.plotRewards.byRewardItem.scroll[0];
    const saved = scroll.harvestChance;
    scroll.harvestChance = 1;
    try {
      const woodPlots = state.tiles.filter((t) => t.owner === state.playerId && t.plot?.kind === 'wood');
      const perHarvest = woodPlots.reduce((n, t) => n + scroll.harvestPerLevel * t.plot!.level, 0);
      const before = state.resources.scroll;
      const got = harvestPlotRewards(state, start, start + interval * 3);
      expect(got.scroll).toBe(perHarvest * 3);
      expect(state.resources.scroll).toBe(before + perHarvest * 3);
    } finally {
      scroll.harvestChance = saved;
    }
  });

  it('advanceTime 이 정기 수확을 넣는다(식량 자원지는 매시간 보너스 식량)', () => {
    const state = started();
    const idx = openPlot(state, 'stone', 3);
    state.tiles[idx].owner = state.playerId;
    const iron = specs.management.plotRewards.byRewardItem.iron[0];
    const saved = iron.harvestChance;
    iron.harvestChance = 1;
    try {
      const before = state.resources.iron;
      const hours = 4;
      advanceTime(state, specs.management.plotRewards.harvestIntervalMinutes * hours);
      expect(state.resources.iron).toBeGreaterThanOrEqual(before + iron.harvestPerLevel * 3 * hours);
    } finally {
      iron.harvestChance = saved;
    }
  });
});

describe('두루마리·승급패·고정기 사용', () => {
  it('두루마리 비용은 management.json scrollTraining 을 따른다(Lv.6 = scrollsPerLevel × 5)', () => {
    expect(scrollTrainCost(6)).toBe(specs.management.scrollTraining.scrollsPerLevel * 5);
    expect(scrollTrainCost(2)).toBe(specs.management.scrollTraining.scrollsPerLevel);
  });

  it('경험치 두루마리로 자원 없이 훈련한다', () => {
    const state = started();
    const soldierId = state.army[0].soldierId;
    const level = state.army[0].level;
    const need = scrollTrainCost(level + 1);
    state.resources.scroll = need - 1;
    expect(canTrainWithScroll(state, soldierId).ok).toBe(false);
    state.resources.scroll = need;
    const food = state.resources.food;
    expect(trainSquadWithScroll(state, soldierId).ok).toBe(true);
    // 두루마리 훈련도 훈련 시간이 걸린다.
    expect(state.army[0].level).toBe(level);
    expect(state.resources.food).toBe(food);
    advanceTime(state, trainMinutes(state, level + 1));
    expect(state.army[0].level).toBe(level + 1);
    expect(state.resources.scroll).toBe(0);
  });

  it('승급패는 1개로 레벨을 올리고, 군영 상한은 넘지 못한다', () => {
    const state = started();
    const soldierId = state.army[0].soldierId;
    state.resources.levelUp = 10;
    const cap = canPromote(state, soldierId).cap;
    expect(cap).toBeGreaterThan(state.army[0].level);
    while (canPromote(state, soldierId).ok) expect(promoteSquad(state, soldierId).ok).toBe(true);
    expect(state.army[0].level).toBe(cap);
    expect(canPromote(state, soldierId).reason).toContain('상한');
    expect(state.resources.levelUp).toBe(10 - (cap - 1));
  });

  it('고정기로 철 없이 제련한다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 5;
    Object.assign(state.resources, { food: 5000, wood: 5000, stone: 5000, iron: 5000, coin: 5000 });
    const inst = craftEquipment(state, 'eq_063').inst!;
    state.resources.iron = 0;
    expect(canRefineWithFixer(state, inst.id).ok).toBe(false);
    state.resources.fixer = 1;
    expect(refineEquipmentWithFixer(state, inst.id).ok).toBe(true);
    expect(inst.refine).toBe(1);
    expect(state.resources.fixer).toBe(0);
    expect(state.resources.iron).toBe(0);
  });

  it('정책 레벨업 비용에 공훈이 없다', () => {
    const state = started();
    expect(Object.keys(canEnact(state, 'policy_001').cost)).toEqual(['coin']);
  });

  it('예전 세이브의 공훈은 버리고 아이템은 0개로 채운다', () => {
    const state = started();
    const legacy = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    const res = legacy.resources as Record<string, unknown>;
    res.rewardPoint = 37;
    delete res.scroll;
    delete res.levelUp;
    delete res.fixer;
    const back = migrate(legacy as unknown as GameState)!;
    expect('rewardPoint' in back.resources).toBe(false);
    expect(back.resources).toMatchObject({ scroll: 0, levelUp: 0, fixer: 0 });
  });
});
