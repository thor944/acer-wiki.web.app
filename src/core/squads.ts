/**
 * 출전 부대의 팀(부대 1개 = 1팀). 병종 1종이 한 부대라 병종 id 가 팀 열쇠다.
 *
 * - 팀마다 따로 행군·주둔한다: `SquadUnit.at` 이 주둔 칸(없으면 본성), 행군은 `MarchState.squad` 로 그 팀을 가리킨다.
 * - 전투에 나서는 팀: 행군 도착 처리 중이면 도착한 팀만(`withSquads`), 아니면 행군 중이 아닌 팀 전부.
 */

import type { GameState, MarchState, SquadUnit } from './types';

let active: Set<string> | null = null;

/** 행군 도착 전투처럼 정해진 팀만 싸우게 할 때: fn 동안 fightingSquads 가 ids 만 돌려준다. */
export function withSquads<T>(ids: readonly string[], fn: () => T): T {
  const prev = active;
  active = new Set(ids);
  try {
    return fn();
  } finally {
    active = prev;
  }
}

/** 이 행군이 옮기는 팀인가. 팀이 적히지 않은 옛 출전 부대 행군은 모든 팀을 옮긴다. */
export function marchCarries(march: MarchState, soldierId: string): boolean {
  return march.usesArmy && (march.squad === undefined || march.squad === soldierId);
}

export function squadMarch(state: GameState, soldierId: string): MarchState | undefined {
  return (state.marches ?? []).find((m) => marchCarries(m, soldierId));
}

export function squadAway(state: GameState, soldierId: string): boolean {
  return !!squadMarch(state, soldierId);
}

export function liveSquads(state: GameState): SquadUnit[] {
  return state.army.filter((s) => s.count > 0);
}

/** 행군 중이 아닌 팀(본성이든 주둔 칸이든). */
export function idleSquads(state: GameState): SquadUnit[] {
  return liveSquads(state).filter((s) => !squadAway(state, s.soldierId));
}

/** 지금 전투에 나서는 팀. */
export function fightingSquads(state: GameState): SquadUnit[] {
  if (active) {
    const ids = active;
    return liveSquads(state).filter((s) => ids.has(s.soldierId));
  }
  return idleSquads(state);
}
