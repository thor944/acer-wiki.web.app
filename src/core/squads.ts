/**
 * 출전 부대의 팀(부대 1개 = 1팀). 한 팀은 병종 1종이고, 같은 병종으로 여러 팀을 만들 수 있다.
 * 팀 열쇠(`teamKey`): 그 병종의 첫 팀은 병종 id 그대로(예전 세이브와 같다), 둘째부터 `병종~2`·`병종~3` ….
 *
 * - 팀마다 따로 행군·주둔한다: `SquadUnit.at` 이 주둔 칸(없으면 본성), 행군은 `MarchState.squad` 로 그 팀을 가리킨다.
 * - 전투에 나서는 팀: 행군 도착 처리 중이면 도착한 팀만(`withSquads`), 아니면 행군 중이 아닌 팀 전부.
 */

import type { GameState, MarchState, SquadUnit } from './types';

/** 팀 열쇠: 행군·위탁·출정 카드가 팀을 가리킬 때 쓴다. */
export function teamKey(squad: SquadUnit): string {
  return squad.id ?? squad.soldierId;
}

/** 팀 열쇠 → 병종 id. */
export function soldierOfTeam(key: string): string {
  const cut = key.indexOf('~');
  return cut < 0 ? key : key.slice(0, cut);
}

/** 그 병종의 새 팀에 줄 열쇠(지금 있는 팀·used 와 겹치지 않는 가장 작은 번호). */
export function newTeamKey(state: GameState, soldierId: string, used: readonly string[] = []): string {
  const taken = new Set([...state.army.map(teamKey), ...used]);
  if (!taken.has(soldierId)) return soldierId;
  let n = 2;
  while (taken.has(`${soldierId}~${n}`)) n += 1;
  return `${soldierId}~${n}`;
}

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
export function marchCarries(march: MarchState, key: string): boolean {
  return march.usesArmy && (march.squad === undefined || march.squad === key);
}

export function squadMarch(state: GameState, key: string): MarchState | undefined {
  return (state.marches ?? []).find((m) => marchCarries(m, key));
}

export function squadAway(state: GameState, key: string): boolean {
  return !!squadMarch(state, key);
}

export function liveSquads(state: GameState): SquadUnit[] {
  return state.army.filter((s) => s.count > 0);
}

/** 행군 중이 아닌 팀(본성이든 주둔 칸이든). */
export function idleSquads(state: GameState): SquadUnit[] {
  return liveSquads(state).filter((s) => !squadAway(state, teamKey(s)));
}

/** 지금 전투에 나서는 팀. */
export function fightingSquads(state: GameState): SquadUnit[] {
  if (active) {
    const ids = active;
    return liveSquads(state).filter((s) => ids.has(teamKey(s)));
  }
  return idleSquads(state);
}
