import type { BattleLogEntry, BattleReport, GameState } from './types';
import { buildReplayTimeline, canReplay } from './battle-replay';

/**
 * 전투 보고 기록(`[전투 보고]` 탭).
 * - 전투가 끝날 때마다(출정·점령·방어) 보고서를 최근 것부터 BATTLE_LOG_LIMIT 건까지 쌓는다.
 * - 세션 메모리 전용이다(serializeState 가 빼고 저장한다) → 저장 구조는 바뀌지 않는다.
 * - 카드 표시값(승패·소요 시간·참전 군대 수·처치·사망)은 플레이어 기준으로 계산한다(방어전이면 공수를 뒤집는다).
 */
export const BATTLE_LOG_LIMIT = 20;

/** 기록할 전투 1건을 추가한다. 같은 보고서를 두 번 넣으면 무시한다. */
export function recordBattle(state: GameState, report: BattleReport, index: number): BattleLogEntry | null {
  state.battleLog = state.battleLog ?? [];
  if (state.battleLog.some((entry) => entry.report === report)) return null;
  const id = state.battleSeq ?? 1;
  state.battleSeq = id + 1;
  const entry: BattleLogEntry = { id, at: state.clockMinutes, index, report };
  state.battleLog.unshift(entry);
  if (state.battleLog.length > BATTLE_LOG_LIMIT) state.battleLog.length = BATTLE_LOG_LIMIT;
  return entry;
}

export function battleLog(state: GameState): BattleLogEntry[] {
  return state.battleLog ?? [];
}

export function battleEntry(state: GameState, id: number): BattleLogEntry | null {
  return battleLog(state).find((entry) => entry.id === id) ?? null;
}

export interface BattleCardModel {
  id: number;
  /** 플레이어 기준 승패 */
  won: boolean;
  defense: boolean;
  at: number;
  index: number;
  x: number;
  y: number;
  /** 전투 소요 시간(ms, 리플레이 길이와 같다) */
  durationMs: number;
  /** 참전 군대(부대) 수 — 플레이어 편 */
  armies: number;
  /** 처치 수(적 손실) */
  kills: number;
  /** 사망 수(아군 손실) */
  deaths: number;
  /** 9×9 리플레이를 볼 수 있는가(출전 명단이 있는 보고서) */
  replayable: boolean;
}

/** 명단이 없는 예전 보고서는 합 수로 어림한다(리플레이 1합 ≈ 이 값). */
export const FALLBACK_ROUND_MS = 1500;

export function battleDurationMs(report: BattleReport): number {
  if (canReplay(report)) {
    const timeline = buildReplayTimeline(report);
    if (timeline.duration > 0) return timeline.duration;
  }
  return Math.max(0, report.rounds) * FALLBACK_ROUND_MS;
}

export function battleCard(state: GameState, entry: BattleLogEntry): BattleCardModel {
  const r = entry.report;
  const defense = !!r.defense;
  const tile = state.tiles[entry.index];
  return {
    id: entry.id,
    won: defense ? !r.won : r.won,
    defense,
    at: entry.at,
    index: entry.index,
    x: tile?.x ?? 0,
    y: tile?.y ?? 0,
    durationMs: battleDurationMs(r),
    armies: Math.max(defense ? r.defenderSquads.length : r.attackerSquads.length, 0),
    kills: defense ? r.attackerLosses : r.defenderLosses,
    deaths: defense ? r.defenderLosses : r.attackerLosses,
    replayable: canReplay(r),
  };
}
