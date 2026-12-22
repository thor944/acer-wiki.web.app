import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { capitalIndex, tileLevel, tileLevelTier } from '../src/core/territory';
import { territoryPointsPerLand, territoryScore, territoryScoreBonus } from '../src/core/territory-score';
import { chestGradeChances, rollChest } from '../src/core/treasure';
import { mulberry32 } from '../src/core/rng';
import type { GameState } from '../src/core/types';

const TS = specs.treasure.territoryScore;

function started(seed = 9191): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 본성에서 먼 무주지 n 곳을 내 땅으로 만든다(영지 점수 올리기). */
function claimMany(state: GameState, n: number): void {
  let left = n;
  for (const tile of state.tiles) {
    if (left <= 0) break;
    if (tile.owner === null) {
      tile.owner = state.playerId;
      left -= 1;
    }
  }
}

describe('영지 점수', () => {
  it('단계별 점수는 1단계 +2 … 5단계 +10, 범위 밖은 끝값', () => {
    expect([0, 1, 2, 3, 4].map(territoryPointsPerLand)).toEqual([2, 4, 6, 8, 10]);
    expect(territoryPointsPerLand(-1)).toBe(2);
    expect(territoryPointsPerLand(9)).toBe(10);
  });

  it('점수 = 본성 뺀 보유 토지 단계 점수 합', () => {
    const state = started();
    claimMany(state, 12);
    const capital = capitalIndex(state);
    const expected = state.tiles
      .filter((t) => t.owner === state.playerId && t.index !== capital)
      .reduce((n, t) => n + territoryPointsPerLand(tileLevelTier(tileLevel(state, t.index)).tierIndex), 0);
    expect(territoryScore(state)).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it('보너스 단계: 넘은 가장 높은 단계 · 다음 단계 점수', () => {
    expect(territoryScoreBonus(0)).toEqual({ step: 0, resourcePct: 0, highWeight: 0, nextMinScore: TS.bonusSteps[0].minScore });
    const s1 = TS.bonusSteps[0];
    expect(territoryScoreBonus(s1.minScore)).toMatchObject({ step: 1, resourcePct: s1.resourcePct, highWeight: s1.highWeight, nextMinScore: TS.bonusSteps[1].minScore });
    const last = TS.bonusSteps[TS.bonusSteps.length - 1];
    expect(territoryScoreBonus(last.minScore + 999)).toMatchObject({ step: TS.bonusSteps.length, resourcePct: last.resourcePct, nextMinScore: null });
    // 점수가 오르면 보너스가 줄지 않는다
    let prev = -1;
    for (let score = 0; score <= last.minScore + 10; score += 5) {
      const b = territoryScoreBonus(score);
      expect(b.resourcePct).toBeGreaterThanOrEqual(prev);
      prev = b.resourcePct;
    }
  });

  it('상급 가중치 보너스를 주면 상급 확률이 오르고 합은 1', () => {
    for (const lv of [1, 8, 13, 18, 23]) {
      const base = chestGradeChances(lv);
      const boosted = chestGradeChances(lv, 10);
      expect(boosted[2]).toBeGreaterThan(base[2]);
      expect(boosted.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    }
    expect(chestGradeChances(5, -3)).toEqual(chestGradeChances(5));
  });

  it('영지 점수가 높으면 같은 난수에서 보물상자 기본 자원이 더 많다', () => {
    const low = started();
    const high = started();
    claimMany(high, 80);
    expect(territoryScoreBonus(territoryScore(high)).step).toBeGreaterThan(territoryScoreBonus(territoryScore(low)).step);
    // 등급이 바뀌지 않도록 둘 다 같은 등급이 나오는 시드를 찾아 비교한다
    const target = low.tiles.find((t) => t.owner === null && !t.plot)!.index;
    let compared = 0;
    for (let seed = 1; seed < 200 && compared < 5; seed += 1) {
      const a = rollChest(low, target, mulberry32(seed));
      const b = rollChest(high, target, mulberry32(seed));
      if (a.grade !== b.grade) continue;
      const sum = (r: Record<string, number | undefined>) => Object.values(r).reduce<number>((n, v) => n + (v ?? 0), 0);
      expect(sum(b.rewards as Record<string, number>)).toBeGreaterThanOrEqual(sum(a.rewards as Record<string, number>));
      compared += 1;
    }
    expect(compared).toBeGreaterThan(0);
  });
});
