import { withDelegationPaused } from './delegation';
import { advanceSeconds, advanceTime } from './game';
import { storageCapFor } from './management';
import { nowSec } from './march';
import type { GameState, LogEntry } from './types';

/**
 * 오프라인 정산(대표 결정 2026-12-26, Pachat #140·#143·#144·#146).
 *
 * 게임을 껐다 다시 켜면 꺼져 있던 실제 시간(초)을 게임 시간으로 흘린다(실시간 1초 = 게임 1초, 행군 배속 1과 같다).
 * - 시간 상한 없음. 자원은 창고·식량창고 한도까지만 쌓인다(advanceTime 이 구간마다 상한을 건다).
 * - 생산·유지비: 구간(기본 30분 = '시간 보내기' 한 번) 합산. 아주 긴 공백은 구간 수가 MAX_CHUNKS 를 넘지 않게 구간을 늘린다.
 * - 건설·모집·훈련·정책·치료 타이머, 행군 이동·귀환, AI 성장·확장·외교·정치는 평소처럼 진행한다.
 * - 교전이 필요한 내 행군(공격·점령)은 자리를 비운 동안 싸우지 않고 '도착·교전 대기'로 두었다가 돌아온 시각에 도착한다.
 * - 나를 노린 AI 침공은 비운 동안 도착하지 않고, 돌아온 뒤 INVASION_GRACE_MINUTES 뒤에 도착한다(봉수대 경보도 그때 다시 뜬다).
 * - 대전이 끝나면(승패) 거기서 멈춘다.
 * - 시계가 거꾸로 가면(저장 시각이 지금보다 뒤) 0초로 본다.
 */

/** 정산 구간(분). 평소 '시간 보내기' 한 번과 같다. */
export const OFFLINE_CHUNK_MINUTES = 30;
/** 구간 수 상한(아주 긴 공백에도 앱이 멈추지 않게). 넘으면 구간을 늘린다. */
export const OFFLINE_MAX_CHUNKS = 500;
/** 비운 동안 미뤄 둔 침공이 돌아온 뒤 도착하기까지(분) — 제안값. */
export const INVASION_GRACE_MINUTES = 30;
/** 이보다 짧은 공백은 요약을 띄우지 않는다(초). */
export const OFFLINE_SUMMARY_MIN_SECONDS = 60;

const HOLD = Number.MAX_SAFE_INTEGER;

export interface OfflineResourceLine {
  id: string;
  before: number;
  after: number;
  cap: number;
  /** 한도까지 찼다 */
  full: boolean;
}

export interface OfflineSummary {
  /** 실제로 흘린 시간(초) */
  seconds: number;
  fromMinute: number;
  toMinute: number;
  resources: OfflineResourceLine[];
  /** 비운 동안 남은 기록(최근 것부터, 최대 12줄) */
  events: string[];
  eventCount: number;
  /** 도착·교전 대기 중인 내 행군 수 */
  heldMarches: number;
  /** 돌아온 뒤로 미룬 침공 수 */
  heldInvasions: number;
  territoryBefore: number;
  territoryAfter: number;
  /** 비운 동안 대전이 끝났다 */
  ended: boolean;
}

/** 저장 시각(ms)과 지금(ms)으로 비운 시간(초). 시계 역행·잘못된 값은 0. */
export function offlineSeconds(savedAtMs: number | undefined, nowMs: number): number {
  if (typeof savedAtMs !== 'number' || !Number.isFinite(savedAtMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.floor((nowMs - savedAtMs) / 1000));
}

function territory(state: GameState): number {
  let n = 0;
  for (const t of state.tiles) if (t.owner === state.playerId) n += 1;
  return n;
}

/** 비운 시간만큼 게임을 진행하고 요약을 돌려준다. 진행할 것이 없으면 null. */
export function settleOffline(state: GameState, seconds: number): OfflineSummary | null {
  // 위탁 대기열도 비운 동안에는 새로 출정하지 않는다(돌아오면 이어서 간다).
  return withDelegationPaused(() => settle(state, seconds));
}

function settle(state: GameState, seconds: number): OfflineSummary | null {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (total <= 0 || state.phase !== 'playing' || state.victory.result) return null;

  const resIds = Object.keys(state.resources).filter((k) => ['food', 'wood', 'stone', 'iron'].includes(k));
  const before = Object.fromEntries(resIds.map((id) => [id, state.resources[id as keyof typeof state.resources] as number]));
  const seen = new Set<LogEntry>(state.log);
  const territoryBefore = territory(state);
  const fromMinute = state.clockMinutes;
  const startSec = nowSec(state);

  // 교전이 필요한 내 행군은 비운 동안 도착하지 않게 잡아 둔다.
  const heldMarches = new Map<number, number>();
  const holdMarches = (untilSec: number) => {
    for (const m of state.marches) {
      if (!m.usesArmy || (m.kind !== 'attack' && m.kind !== 'claim') || heldMarches.has(m.id)) continue;
      // 둔전(원작 3단계 #82)은 이미 이긴 땅에 머무는 것이라 교전이 없어 그대로 진행한다.
      if ((m as { garrison?: boolean }).garrison) continue;
      if (m.arriveAt <= untilSec) {
        heldMarches.set(m.id, m.arriveAt);
        m.arriveAt = HOLD;
      }
    }
  };
  // 나를 노린 침공도 같은 방식으로 잡아 둔다(같은 세력이 새 침공을 겹쳐 보내지도 않는다).
  const heldInvasions = new Set<number>();
  const holdInvasions = (untilMinute: number) => {
    for (const t of state.invasion.threats) {
      if (t.against !== 'player' || heldInvasions.has(t.id)) continue;
      if (t.arrivesAt <= untilMinute) {
        heldInvasions.add(t.id);
        t.arrivesAt = HOLD;
        t.detectedAt = HOLD;
      }
    }
  };

  const wholeMinutes = Math.floor(total / 60);
  const chunk = Math.max(OFFLINE_CHUNK_MINUTES, Math.ceil(wholeMinutes / OFFLINE_MAX_CHUNKS));
  let left = wholeMinutes;
  let ended = false;
  while (left > 0) {
    const step = Math.min(chunk, left);
    holdMarches(nowSec(state) + step * 60);
    holdInvasions(state.clockMinutes + step);
    advanceTime(state, step);
    left -= step;
    if (state.victory.result || state.phase !== 'playing') {
      ended = true;
      break;
    }
  }
  if (!ended) {
    const rest = total - wholeMinutes * 60;
    if (rest > 0) {
      holdMarches(nowSec(state) + rest + 60);
      holdInvasions(state.clockMinutes + 2);
      advanceSeconds(state, rest);
    }
  }

  // 잡아 둔 행군은 돌아온 지금 도착한다(다음 시간 흐름에 교전).
  const endSec = nowSec(state);
  for (const m of state.marches) {
    const original = heldMarches.get(m.id);
    if (original === undefined) continue;
    const shift = Math.max(0, endSec - original);
    m.arriveAt = Math.max(original, endSec);
    if (shift > 0) {
      m.departAt += shift;
      for (const w of m.path) w.at += shift;
    }
  }
  // 미뤄 둔 침공은 돌아온 뒤 유예 시간 뒤에 도착하고, 봉수대가 지금 다시 알린다.
  for (const t of state.invasion.threats) {
    if (!heldInvasions.has(t.id)) continue;
    t.arrivesAt = state.clockMinutes + INVASION_GRACE_MINUTES;
    t.detectedAt = state.clockMinutes;
    t.alerted = false;
  }

  const added = state.log.filter((e) => !seen.has(e));
  return {
    seconds: Math.max(0, endSec - startSec),
    fromMinute,
    toMinute: state.clockMinutes,
    resources: resIds.map((id) => {
      const after = state.resources[id as keyof typeof state.resources] as number;
      const cap = storageCapFor(state, id);
      return { id, before: before[id], after, cap, full: after >= cap };
    }),
    events: added.slice(-12).reverse().map((e) => e.text),
    eventCount: added.length,
    heldMarches: heldMarches.size,
    heldInvasions: [...heldInvasions].filter((id) => state.invasion.threats.some((t) => t.id === id)).length,
    territoryBefore,
    territoryAfter: territory(state),
    ended: ended || !!state.victory.result,
  };
}
