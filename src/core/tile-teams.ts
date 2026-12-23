/**
 * 영토당 팀 수 상한(territory.json march.teamsPerTile).
 *
 * 팀 = 출전 부대의 부대 1개(1팀~5팀), 영토 주둔군, 이동 중인 병력 이송 1건, 공동 공격 동맹 군대 1건.
 * 거점(본성)이 아닌 한 칸에는 공격 팀과 수비 팀이 각각 상한까지만 들어간다. 거점은 무제한.
 * 행군 중인 팀은 도착 칸에 미리 센다. 기존 주둔 병력 상한(기 수)은 따로 그대로 적용된다.
 */

import { specs } from '../spec';
import { jointAttacksOf } from './joint-attack';
import { idleSquads } from './squads';
import { capitalIndex, garrisonCount, holdingAt } from './territory';
import type { GameState } from './types';

export type TeamSide = 'attack' | 'defense';

const DEFAULT_LIMIT = 5;

/** 한 칸의 공격·수비 팀 상한. 거점은 Infinity. */
export function teamLimit(state: GameState, index: number, side: TeamSide): number {
  if (index === capitalIndex(state)) return Infinity;
  return specs.territory.march.teamsPerTile?.[side] ?? DEFAULT_LIMIT;
}

/** 이 칸을 치러 가는 공격 팀 수: 내 팀의 공격·점령 행군 + 행군 중인 공동 공격 동맹 군대. */
export function attackTeamsAt(state: GameState, index: number): number {
  const own = state.marches.filter((m) => m.usesArmy && (m.kind === 'attack' || m.kind === 'claim') && m.to === index).length;
  const allies = jointAttacksOf(state).filter((j) => j.marching && j.targetIndex === index).length;
  return own + allies;
}

/** 이 칸을 지키는(또는 지키러 가는) 수비 팀 수: 주둔군 + 그 칸에 주둔한 팀 + 주둔하러 가는 팀 + 이동 중인 병력 이송 건수. */
export function defenseTeamsAt(state: GameState, index: number): number {
  const garrison = garrisonCount(holdingAt(state, index)) > 0 ? 1 : 0;
  const stationed = idleSquads(state).filter((s) => s.at === index).length;
  const marching = state.marches.filter((m) => m.to === index && (m.kind === 'transfer' || (m.usesArmy && m.kind === 'station'))).length;
  return garrison + stationed + marching;
}

export function teamsAt(state: GameState, index: number, side: TeamSide): number {
  return side === 'attack' ? attackTeamsAt(state, index) : defenseTeamsAt(state, index);
}

/** 이 칸에 더 들일 수 있는 팀 수(거점은 Infinity). */
export function teamRoom(state: GameState, index: number, side: TeamSide): number {
  return Math.max(0, teamLimit(state, index, side) - teamsAt(state, index, side));
}

/** 팀 need 개를 더 보낼 자리가 있는가. 없으면 사유 문구. */
export function teamRoomReason(state: GameState, index: number, side: TeamSide, need = 1): string | null {
  const room = teamRoom(state, index, side);
  if (need <= room) return null;
  const limit = teamLimit(state, index, side);
  const label = side === 'attack' ? '공격' : '수비';
  return room <= 0 ? `이 영토의 ${label} 팀이 가득 찼습니다(최대 ${limit}팀)` : `이 영토에는 ${label} 팀을 ${room}팀만 더 보낼 수 있습니다(최대 ${limit}팀)`;
}
