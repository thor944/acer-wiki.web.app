import { specs } from '../spec';
import { capitalIndex, tileLevel, tileLevelTier } from './territory';
import type { GameState } from './types';

/**
 * 영지 점수(treasure.json `territoryScore`, 설계값).
 * - 보유 토지(본성 제외) 한 곳마다 그 토지 단계의 점수(쉬움 +2 … 지옥 +10)를 더한다. 쓰는 자원(공훈)이 아니다.
 * - 점수가 높을수록 보물상자 보상이 오른다: 기본 자원 +resourcePct%, 상급 상자 가중치 +highWeight.
 */
const TS = () => specs.treasure.territoryScore;

/** 단계(0부터) → 토지 1곳 점수. 표에 없는 단계는 마지막 값. */
export function territoryPointsPerLand(tierIndex: number): number {
  const pts = TS().pointsPerTier;
  return pts[Math.max(0, Math.min(pts.length - 1, tierIndex))] ?? 0;
}

/** 지금 영지 점수. */
export function territoryScore(state: GameState): number {
  const capital = capitalIndex(state);
  let score = 0;
  for (const tile of state.tiles) {
    if (tile.owner !== state.playerId || tile.index === capital) continue;
    score += territoryPointsPerLand(tileLevelTier(tileLevel(state, tile.index)).tierIndex);
  }
  return score;
}

export interface TerritoryScoreBonus {
  /** 적용 중인 단계(0 = 보너스 없음, 1부터 bonusSteps 순서) */
  step: number;
  resourcePct: number;
  highWeight: number;
  /** 다음 단계 점수(없으면 null) */
  nextMinScore: number | null;
}

/** 점수 → 보물상자 보너스(넘은 가장 높은 단계). */
export function territoryScoreBonus(score: number): TerritoryScoreBonus {
  const steps = [...TS().bonusSteps].sort((a, b) => a.minScore - b.minScore);
  let step = 0;
  for (let i = 0; i < steps.length; i += 1) if (score >= steps[i].minScore) step = i + 1;
  const cur = step > 0 ? steps[step - 1] : null;
  return {
    step,
    resourcePct: cur?.resourcePct ?? 0,
    highWeight: cur?.highWeight ?? 0,
    nextMinScore: steps[step]?.minScore ?? null,
  };
}
