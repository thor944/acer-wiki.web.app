import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceSeconds, advanceTime, chooseStart, createGame, isAdjacentToFaction } from '../src/core/game';
import { armyAway, canMarchClaim, nearCapitalMul, planRoute, soldierSecondsPerTile, startClaimMarch } from '../src/core/march';
import { capitalIndex, tileGuards } from '../src/core/territory';
import { buildMinutes, canTrain, recruitMinutes, trainMinutes, trainSquad } from '../src/core/management';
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
  Object.assign(state.resources, { food: 50_000, wood: 50_000, stone: 50_000, coin: 50_000 });
  const barracks = state.buildings.find((b) => b.id === 'barracks');
  if (barracks) barracks.level = 5;
  else state.buildings.push({ id: 'barracks', level: 5, buildEndsAt: null });
  return state;
}

function chebyshev(state: GameState, a: number, b: number): number {
  const ta = state.tiles[a];
  const tb = state.tiles[b];
  return Math.max(Math.abs(ta.x - tb.x), Math.abs(ta.y - tb.y));
}

describe('행군 속도 설계값', () => {
  it('병기 < 보병 < 기병 순으로 빠르다', () => {
    const siege = soldierSecondsPerTile('catapult');
    const spear = soldierSecondsPerTile('long_spear');
    const cavalry = soldierSecondsPerTile('cavalry_sword');
    expect(siege).toBeGreaterThan(spear);
    expect(spear).toBeGreaterThan(cavalry);
    const table = specs.territory.march.tilesPerHourByClass!;
    expect(spear).toBe(Math.round(3600 / table.spear));
  });

  it(`거점에서 ${specs.territory.march.nearCapital!.radius}칸 안은 빠르고, 그 밖은 1칸마다 제 속도로 걸린다`, () => {
    const state = started();
    const capital = capitalIndex(state);
    const { radius, speedMul } = specs.territory.march.nearCapital!;
    const near = state.tiles.find((t) => chebyshev(state, capital, t.index) === radius)!;
    const far = state.tiles.find((t) => chebyshev(state, capital, t.index) === radius + 1)!;
    expect(nearCapitalMul(state, near.index)).toBe(speedMul);
    expect(nearCapitalMul(state, far.index)).toBe(1);

    const spt = soldierSecondsPerTile('long_spear');
    // 멀리 있는 칸까지의 경로: 구역 안 칸은 spt/speedMul, 밖은 spt
    const target = state.tiles.find((t) => chebyshev(state, capital, t.index) === radius + 6 && specs.map.terrain.find((x) => x.id === t.terrain)?.passable)!;
    const plan = planRoute(state, capital, target.index, spt);
    expect(plan.ok).toBe(true);
    const expected = plan.path.slice(1).reduce((sum, idx) => sum + (nearCapitalMul(state, idx) > 1 ? spt / speedMul : spt), 0);
    expect(plan.seconds).toBe(Math.round(expected));
    expect(plan.nearTiles).toBeGreaterThan(0);
    expect(plan.nearTiles).toBeLessThan(plan.tiles);
    expect(plan.seconds).toBeLessThan(plan.tiles * spt);
  });
});

describe('빈 땅 점령 행군', () => {
  it('점령은 출전 부대가 도착해야 이뤄지고, 그동안 다른 점령은 막힌다', () => {
    const state = started();
    const target = state.tiles.findIndex((t) => t.owner === null && !t.beast && isAdjacentToFaction(state, t.index) && !tileGuards(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
    expect(canMarchClaim(state, target).ok).toBe(true);
    const r = startClaimMarch(state, target);
    expect(r.march).not.toBeNull();
    expect(state.tiles[target].owner).toBeNull();
    expect(armyAway(state)).toBe(true);
    const other = state.tiles.findIndex((t) => t.index !== target && t.owner === null && isAdjacentToFaction(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
    expect(canMarchClaim(state, other).reason).toBe('부대가 행군 중');
    const seconds = r.march!.arriveAt - r.march!.departAt;
    advanceSeconds(state, seconds);
    expect(state.tiles[target].owner).toBe(state.playerId);
    expect(state.marchLog.some((m) => m.kind === 'claim')).toBe(true);
    // 부대는 본성으로 돌아가지 않고 점령한 칸에 주둔한다.
    expect(state.marches).toHaveLength(0);
    expect(armyAway(state)).toBe(false);
    expect(state.army[0]?.at ?? null).toBe(target);
  });

  it('출전 부대가 없으면 점령할 수 없다', () => {
    const state = started();
    state.army = [];
    const target = state.tiles.findIndex((t) => t.owner === null && isAdjacentToFaction(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
    expect(canMarchClaim(state, target).reason).toBe('출전 부대 없음');
  });
});

describe('모집·훈련·건설 시간', () => {
  it('설계값대로 시간이 걸린다', () => {
    const state = started();
    // 모집 1회: 약한 병종일수록 빠르다(3~7분, 수량과 무관). 건설: Lv.1 10초 × 레벨².
    expect(recruitMinutes('long_spear')).toBeGreaterThanOrEqual(specs.management.recruit.orderMinutesMin);
    expect(recruitMinutes('long_spear')).toBeLessThanOrEqual(specs.management.recruit.orderMinutesMax);
    expect(buildMinutes(state, 3)).toBeCloseTo((specs.management.build.secondsBase * 9) / 60, 6);
    expect(trainMinutes(state, 2)).toBe(specs.management.recruit.trainMinutesPerLevel * 2);
  });

  it('훈련은 시간이 지나야 레벨이 오르고, 그동안 같은 병종은 다시 훈련할 수 없다', () => {
    const state = started();
    const id = state.army[0].soldierId;
    const level = state.army[0].level;
    expect(trainSquad(state, id).ok).toBe(true);
    expect(state.army[0].level).toBe(level);
    expect(canTrain(state, id).reason).toBe('훈련 중입니다');
    advanceTime(state, trainMinutes(state, level + 1) - 1);
    expect(state.army[0].level).toBe(level);
    advanceTime(state, 1);
    expect(state.army[0].level).toBe(level + 1);
    expect(canTrain(state, id).ok).toBe(true);
  });
});
