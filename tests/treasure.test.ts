import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, claimTile, createGame, isAdjacentToFaction } from '../src/core/game';
import { tileGuards, tileLevel } from '../src/core/territory';
import {
  canPromote,
  canRefineWithFixer,
  canTrainWithScroll,
  craftEquipment,
  promoteSquad,
  refineEquipmentWithFixer,
  scrollTrainCost,
  trainSquadWithScroll,
} from '../src/core/management';
import {
  chestGradeChances,
  claimOpenedChests,
  harvestChestTiles,
  harvestChests,
  openPendingChests,
  pendingChests,
  plotLevelDropsFor,
  rollChest,
  specialDropChance,
  specialDropsFor,
} from '../src/core/treasure';
import { mulberry32 } from '../src/core/rng';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';

// 이 파일은 초소가 없는 쉬움 땅(예전 규칙)을 전제로 다른 규칙을 확인한다. 대표 요청(2026-12-26)으로 모든 무주지에 초소가 생겼으므로,
// 이 파일 안에서만 예전 값(입문1부터 수비군)으로 돌려 둔다. 새 규칙은 tests/owner-feedback-12.test.ts 가 확인한다.
const LEGACY_GUARDS = specs.territory.tileLevel.guards;
const LEGACY_FROM = LEGACY_GUARDS.fromLevel;
beforeAll(() => {
  LEGACY_GUARDS.fromLevel = 6;
});
afterAll(() => {
  LEGACY_GUARDS.fromLevel = LEGACY_FROM;
});

function started(seed = 2468): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  // 장창병 훈련 상한을 Lv.3 까지 연다(군영 Lv.5).
  const barracks = state.buildings.find((b) => b.id === 'barracks');
  if (barracks) barracks.level = 5;
  else state.buildings.push({ id: 'barracks', level: 5, buildEndsAt: null });
  return state;
}

/** 내 영지와 맞닿고 야수·수비군이 없는 빈 땅. */
function openNeighbor(state: GameState): number {
  const idx = state.tiles.findIndex((t) => t.owner === null && !t.beast && isAdjacentToFaction(state, t.index) && !tileGuards(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
  if (idx < 0) throw new Error('no open neighbor');
  return idx;
}

/** 지정한 자원지 종류로 바꾼 칸을 여러 번 굴려 나온 보상 키를 모은다. */
function rolledKeys(state: GameState, plotKind: string | null, rolls = 600, plotLevel = 1, idx = state.tiles.findIndex((t) => t.owner === null)): Map<string, Set<string>> {
  state.tiles[idx].plot = plotKind ? { kind: plotKind as never, level: plotLevel } : null;
  const byGrade = new Map<string, Set<string>>();
  const rng = mulberry32(99);
  for (let i = 0; i < rolls; i += 1) {
    const chest = rollChest(state, idx, rng);
    const set = byGrade.get(chest.grade) ?? new Set<string>();
    for (const key of Object.keys(chest.rewards)) set.add(key);
    byGrade.set(chest.grade, set);
  }
  return byGrade;
}

describe('보물상자 스펙', () => {
  it('등급 확률은 합이 1이고, 영토 레벨이 높을수록 상급이 잘 나온다', () => {
    const levels = [1, 6, 11, 16, 21];
    const highs = levels.map((lv) => chestGradeChances(lv)[2]);
    for (const lv of levels) expect(chestGradeChances(lv).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    for (let i = 1; i < highs.length; i += 1) expect(highs[i]).toBeGreaterThan(highs[i - 1]);
    expect(chestGradeChances(1)[0]).toBeGreaterThan(chestGradeChances(25)[0]);
  });

  it('특수 보상은 석재 자원지(중급부터 철)와 목재 자원지(상급만 두루마리·승급패)에 묶인다', () => {
    expect(specialDropsFor('stone', 'low')).toEqual([]);
    expect(specialDropsFor('stone', 'mid').map((d) => d.item)).toEqual(['iron']);
    expect(specialDropsFor('stone', 'high').map((d) => d.item)).toEqual(['iron']);
    expect(specialDropsFor('wood', 'mid')).toEqual([]);
    expect(specialDropsFor('wood', 'high').map((d) => d.item).sort()).toEqual(['levelUp', 'scroll']);
    expect(specialDropsFor('crop', 'high')).toEqual([]);
    expect(specialDropsFor(null, 'high')).toEqual([]);
  });

  it('특수 보상 확률은 영토 레벨이 오를수록 커지고 상한을 넘지 않는다', () => {
    const drop = specialDropsFor('wood', 'high')[0];
    expect(specialDropChance(drop, 20)).toBeGreaterThan(specialDropChance(drop, 1));
    expect(specialDropChance(drop, 1)).toBeCloseTo(drop.chance);
    expect(specialDropChance({ ...drop, chance: 0.9 }, 25)).toBeLessThanOrEqual(specs.treasure.specialChanceMax);
  });
});

describe('보물상자 굴리기', () => {
  it('목재 자원지에서만 두루마리·승급패, 석재 자원지에서만 고정기·철이 나온다', () => {
    const wood = rolledKeys(started(), 'wood');
    const stone = rolledKeys(started(), 'stone');
    const crop = rolledKeys(started(), 'crop');
    const all = (m: Map<string, Set<string>>) => new Set([...m.values()].flatMap((s) => [...s]));
    expect(all(wood).has('fixer')).toBe(false);
    expect(all(stone).has('scroll')).toBe(false);
    expect(all(stone).has('levelUp')).toBe(false);
    for (const key of ['scroll', 'levelUp', 'fixer', 'iron']) expect(all(crop).has(key)).toBe(false);
    // 하급 상자에는 특수 보상이 없다
    for (const m of [wood, stone]) {
      const low = m.get('low') ?? new Set();
      for (const key of ['scroll', 'levelUp', 'fixer', 'iron']) expect(low.has(key)).toBe(false);
    }
    // 중급 목재 상자에는 두루마리가 없다
    expect(wood.get('mid')?.has('scroll') ?? false).toBe(false);
  });

  it('상자 내용은 같은 난수면 같다(결정론)', () => {
    const state = started();
    const idx = state.tiles.findIndex((t) => t.owner === null);
    expect(rollChest(state, idx, mulberry32(5))).toEqual(rollChest(state, idx, mulberry32(5)));
  });

  it('빈 땅을 점령하면 보물상자를 받고 내용물이 자원·아이템에 더해진다(공훈 비용 없음)', () => {
    const state = started();
    const target = openNeighbor(state);
    const before = { ...state.resources };
    const result = claimTile(state, target);
    expect(result.claimed).toBe(true);
    expect(result.chest).toBeTruthy();
    expect(result.chest!.tileLevel).toBe(tileLevel(state, target));
    const r = result.chest!.rewards as Record<string, number>;
    for (const key of ['wood', 'stone', 'scroll', 'levelUp', 'fixer'] as const) {
      expect(state.resources[key]).toBe((before[key] ?? 0) + (r[key] ?? 0));
    }
    expect(state.log.some((l) => l.text.includes('보물상자'))).toBe(true);
  });

  it('상자 알림은 [열기] → [수령] 2단계 연출이고, 수령해도 자원이 다시 더해지지 않는다', () => {
    const state = started();
    const target = openNeighbor(state);
    const result = claimTile(state, target);
    const pending = pendingChests(state);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ index: target, opened: false });
    expect(pending[0].chest).toEqual(result.chest);
    // 열기 전에는 수령할 것이 없다
    expect(claimOpenedChests(state).claimed).toBe(0);
    const r = result.chest!.rewards as Record<string, number>;
    const opened = openPendingChests(state);
    expect(opened.opened).toBe(1);
    expect(opened.rewards).toEqual(Object.fromEntries(Object.entries(r).filter(([, v]) => v !== 0)));
    const after = { ...state.resources };
    const claimed = claimOpenedChests(state);
    expect(claimed.claimed).toBe(1);
    expect(state.resources).toEqual(after);
    expect(pendingChests(state)).toHaveLength(0);
  });

  it('상자 알림은 세이브에 넣지 않고(저장 구조 유지), 불러오면 빈 목록이다', () => {
    const state = started();
    claimTile(state, openNeighbor(state));
    expect(pendingChests(state)).toHaveLength(1);
    const raw = JSON.parse(serializeState(state)) as Record<string, unknown>;
    for (const key of ['chests', 'chestSeq', 'battleLog', 'battleSeq']) expect(key in raw).toBe(false);
    const loaded = migrate(deserializeState(serializeState(state))!)!;
    expect(loaded.chests).toEqual([]);
    expect(loaded.chestSeq).toBe(1);
    expect(openPendingChests(loaded)).toEqual({ opened: 0, rewards: {} });
  });
});

describe('보물상자 아이템 사용', () => {
  it('경험치 두루마리로 자원·훈련 시간 없이 바로 레벨업한다', () => {
    const state = started();
    const soldierId = state.army[0].soldierId;
    const level = state.army[0].level;
    const need = scrollTrainCost(level + 1);
    state.resources.scroll = need - 1;
    expect(canTrainWithScroll(state, soldierId).ok).toBe(false);
    state.resources.scroll = need;
    const food = state.resources.food;
    expect(trainSquadWithScroll(state, soldierId).ok).toBe(true);
    // 훈련 대기 없이 바로 오른다.
    expect(state.army[0].level).toBe(level + 1);
    expect(state.resources.food).toBe(food);
    expect(state.trainings ?? []).toHaveLength(0);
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

describe('자원지 정기 수확 보물상자', () => {
  it('수확 시각마다 내 자원지가 확률로 상자를 주고, 같은 시각이면 같은 칸이다', () => {
    const state = started();
    expect(harvestChestTiles(state, 7)).toEqual(harvestChestTiles(state, 7));
    // 자원지가 아닌 칸이나 남의 칸은 상자를 주지 않는다.
    for (const idx of harvestChestTiles(state, 7)) {
      expect(state.tiles[idx].owner).toBe(state.playerId);
      expect(state.tiles[idx].plot).not.toBeNull();
    }
  });

  it('확률 1이면 수확 시각 수 × 내 자원지 수만큼 상자를 열고, 시각을 안 넘기면 없다', () => {
    const state = started();
    const idx = state.tiles.findIndex((t) => t.owner === null);
    state.tiles[idx].owner = state.playerId;
    state.tiles[idx].plot = { kind: 'wood', level: 3 };
    const spec = specs.treasure;
    const interval = spec.harvestIntervalMinutes;
    const start = Math.ceil((state.clockMinutes + 1) / interval) * interval;
    expect(harvestChests(state, start, start + interval - 1)).toEqual([]);
    const saved = spec.harvestChestChance;
    spec.harvestChestChance = 1;
    try {
      const plots = state.tiles.filter((t) => t.owner === state.playerId && t.plot).length;
      const opened = harvestChests(state, start, start + interval * 2);
      expect(opened).toHaveLength(plots * 2);
      expect(state.log.some((l) => l.text.includes('수확 보물상자'))).toBe(true);
    } finally {
      spec.harvestChestChance = saved;
    }
  });

  it('두루마리는 1개당 1레벨(management.json scrollTraining), 목표 레벨과 상관없다', () => {
    expect(specs.management.scrollTraining.scrollsPerLevel).toBe(1);
    expect(scrollTrainCost(2)).toBe(1);
    expect(scrollTrainCost(6)).toBe(1);
  });
});

describe('고정기: 자원지 레벨 보상(영토 레벨과 무관)', () => {
  const all = (m: Map<string, Set<string>>) => new Set([...m.values()].flatMap((x) => [...x]));

  it('석재 자원지 Lv.4 는 드물게(1개), Lv.5 는 더 자주(1~2개) 고정기가 나오고, Lv.1~3·다른 자원지에서는 나오지 않는다', () => {
    const lv4 = plotLevelDropsFor('stone', 4);
    const lv5 = plotLevelDropsFor('stone', 5);
    expect(lv4.map((d) => d.item)).toEqual(['fixer']);
    expect(lv5.map((d) => d.item)).toEqual(['fixer']);
    expect(lv4[0].chance).toBeLessThan(lv5[0].chance);
    expect(lv4[0].amount).toEqual([1, 1]);
    expect(lv5[0].amount).toEqual([1, 2]);
    for (const lv of [1, 2, 3]) expect(plotLevelDropsFor('stone', lv)).toEqual([]);
    expect(plotLevelDropsFor('wood', 5)).toEqual([]);
    expect(plotLevelDropsFor(null, 5)).toEqual([]);
    for (const lv of [1, 2, 3]) expect(all(rolledKeys(started(), 'stone', 300, lv)).has('fixer')).toBe(false);
    expect(all(rolledKeys(started(), 'stone', 300, 4)).has('fixer')).toBe(true);
    expect(all(rolledKeys(started(), 'stone', 300, 5)).has('fixer')).toBe(true);
    expect(all(rolledKeys(started(), 'wood', 300, 5)).has('fixer')).toBe(false);
  });

  it('석재 Lv.5 고정기는 하급 상자에서도 나온다(상자 등급과 무관)', () => {
    expect(rolledKeys(started(), 'stone', 600, 5).get('low')?.has('fixer')).toBe(true);
  });

  it('영토 레벨이 낮은 칸과 높은 칸에서 고정기 확률이 같다', () => {
    const state = started();
    const free = state.tiles.filter((t) => t.owner === null);
    const low = free.reduce((a, b) => (tileLevel(state, b.index) < tileLevel(state, a.index) ? b : a));
    const high = free.reduce((a, b) => (tileLevel(state, b.index) > tileLevel(state, a.index) ? b : a));
    expect(tileLevel(state, high.index)).toBeGreaterThan(tileLevel(state, low.index));
    const rate = (index: number) => {
      state.tiles[index].plot = { kind: 'stone', level: 5 };
      const rng = mulberry32(7);
      let hits = 0;
      const n = 2000;
      for (let i = 0; i < n; i += 1) if ((rollChest(state, index, rng).rewards.fixer ?? 0) > 0) hits += 1;
      return hits / n;
    };
    const chance = plotLevelDropsFor('stone', 5)[0].chance;
    expect(rate(low.index)).toBeCloseTo(chance, 1);
    expect(rate(high.index)).toBeCloseTo(chance, 1);
  });
});
