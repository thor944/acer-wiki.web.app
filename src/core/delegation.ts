import { specs } from '../spec';
import { predictBattle, squadCardId } from './dispatch';
import { ensureDiplomacy } from './embassy';
import { landGarrisonSeconds, landStaminaCost, staminaNow } from './lands';
import { neighbors } from './mapgen';
import { planRoute, secondsPerTileFor, squadBase, startAttackMarch, startClaimMarch, nowSec, fmtDuration } from './march';
import { storageCapFor, trainingOf } from './management';
import { liveSquads, squadAway, squadMarch, teamKey } from './squads';
import { capitalIndex } from './territory';
import { teamRoom } from './tile-teams';
import type { ActionResult } from './management';
import type { DelegationQueue, DelegationTarget, GameState } from './types';

/**
 * 군대 위탁 대기열(대표 지시 2027-01-01, 원작 화면 참고).
 *
 * 대기열(3개)마다 팀(최대 5)과 목표 지점(최대 6)을 정해 두면, 팀이 적힌 순서대로 행군해 땅을 차지한다.
 * - 출정·전투·둔전·체력·주둔 규칙은 직접 보낼 때와 같다(march.ts). 여기서는 "다음 출정"만 대신 누른다.
 * - 이겼지만 땅 내구도가 남으면 본성에서 돌아온 뒤 다시 친다(retries 회까지).
 * - 지거나, 그 땅의 주인이 정할 때와 달라졌거나, 갈 수 없게 되면 멈추고 기록을 남긴다.
 * - 체력 부족·휴전·팀이 밖에 있음은 멈추지 않고 기다린다.
 */
const R = () => specs.territory.march.delegation;

export function newQueue(): DelegationQueue {
  return { teams: [], targets: [], step: 0, running: false, sent: false, retries: 0, autoChest: false, note: null, records: [] };
}

/** 대기열 목록(없던 세이브면 빈 대기열을 만든다). */
export function delegationQueues(state: GameState): DelegationQueue[] {
  const list = (state.delegation = state.delegation ?? []);
  while (list.length < R().queues) list.push(newQueue());
  return list;
}

export function delegationRunning(state: GameState): boolean {
  return (state.delegation ?? []).some((q) => q.running);
}

/** 이 팀이 들어 있는 대기열 번호(없으면 null). */
export function queueOfTeam(state: GameState, key: string): number | null {
  const i = (state.delegation ?? []).findIndex((q) => q.teams.includes(key));
  return i >= 0 ? i : null;
}

const fail = (reason: string): ActionResult => ({ ok: false, reason });
const OK: ActionResult = { ok: true, reason: null };

// ── 팀 고르기 ──

export interface DelegationTeam {
  /** 팀 열쇠 */
  key: string;
  soldierId: string;
  /** 팀 번호(1팀~) */
  no: number;
  level: number;
  count: number;
  /** 서 있는 칸(행군 중이면 null) */
  at: number | null;
  home: boolean;
  status: 'idle' | 'training' | 'marching';
  /** 훈련·행군이 끝날 때까지 남은 초(대기 중이면 null) */
  secondsLeft: number | null;
  /** 이미 들어 있는 대기열 번호 */
  queue: number | null;
}

export function delegationTeams(state: GameState): DelegationTeam[] {
  const now = nowSec(state);
  return liveSquads(state).map((s) => {
    const march = squadMarch(state, teamKey(s));
    const training = trainingOf(state, teamKey(s));
    const at = march ? null : squadBase(state, s);
    return {
      key: teamKey(s),
      soldierId: s.soldierId,
      no: state.army.indexOf(s) + 1,
      level: s.level,
      count: s.count,
      at,
      home: at !== null && at === capitalIndex(state),
      status: march ? 'marching' : training ? 'training' : 'idle',
      secondsLeft: march ? Math.max(0, march.arriveAt - now) : training ? Math.max(0, training.endsAt * 60 - now) : null,
      queue: queueOfTeam(state, teamKey(s)),
    };
  });
}

/** 대기열의 팀을 정한다. 실행 중이거나 다른 대기열에 든 팀은 넣을 수 없다. 팀이 바뀌면 경로는 지운다(예측이 달라진다). */
export function setDelegationTeams(state: GameState, index: number, teams: readonly string[]): ActionResult {
  const q = delegationQueues(state)[index];
  if (!q) return fail('없는 대기열입니다');
  if (q.running) return fail('실행 중에는 팀을 바꿀 수 없습니다');
  const ids = [...new Set(teams)];
  if (ids.length > R().teams) return fail(`한 대기열에 ${R().teams}팀까지 넣습니다`);
  const live = new Set(liveSquads(state).map(teamKey));
  if (ids.some((id) => !live.has(id))) return fail('없는 팀입니다');
  if (ids.some((id) => ![null, index].includes(queueOfTeam(state, id)))) return fail('다른 대기열에 든 팀입니다');
  if (ids.join() === q.teams.join()) return OK;
  Object.assign(q, { teams: ids, targets: [], step: 0, note: null });
  return OK;
}

export function setDelegationAutoChest(state: GameState, index: number, on: boolean): void {
  const q = delegationQueues(state)[index];
  if (q) q.autoChest = on;
}

// ── 경로 고르기 ──

/** 조약(동맹·불가침)을 맺은 세력인가. 자동 공격이 조약을 깨지 않게 목표에서 뺀다. */
function hasPact(state: GameState, factionId: string): boolean {
  const rel = ensureDiplomacy(state).relations[factionId];
  return !!rel && (rel.allied || rel.nonAggressionUntil > state.clockMinutes);
}

/** 이 칸을 경로의 다음 지점으로 찍을 수 있는가. 내 땅이나 앞에서 찍은 지점과 맞닿아 있어야 한다. */
export function canAddTarget(state: GameState, picked: readonly number[], index: number): ActionResult {
  const tile = state.tiles[index];
  if (!tile) return fail('없는 타일');
  if (picked.includes(index)) return fail('이미 찍은 지점입니다');
  if (picked.length >= R().points) return fail(`지점은 ${R().points}곳까지 찍습니다`);
  if (tile.owner === state.playerId) return fail('이미 내 영지입니다');
  if (!specs.map.terrain.find((x) => x.id === tile.terrain)?.passable) return fail('지나갈 수 없는 지형입니다');
  if (tile.owner !== null && hasPact(state, tile.owner)) return fail('동맹·불가침 세력의 땅은 위탁할 수 없습니다');
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  const near = neighbors(index, mvpWidth, mvpHeight);
  if (!near.some((i) => state.tiles[i]?.owner === state.playerId || picked.includes(i))) return fail('내 영지나 앞 지점과 맞닿은 칸만 찍습니다');
  return OK;
}

/** 예상 결과 단계(원작 문구). */
export type ForecastId = 'crush' | 'minor' | 'costly' | 'even' | 'lose';
export const FORECAST_TEXT: Record<ForecastId, string> = { crush: '압도적 승리', minor: '경미한 손실', costly: '큰 손실', even: '승패 불확실', lose: '패배 예상' };

export function forecastOf(winRate: number, avgLosses: number, units: number): ForecastId {
  if (units <= 0 || winRate < 0.4) return 'lose';
  if (winRate < 0.95) return 'even';
  const rate = avgLosses / units;
  return rate <= 0.05 ? 'crush' : rate <= 0.3 ? 'minor' : 'costly';
}

export interface RoutePoint {
  index: number;
  /** 앞 지점(첫 지점은 팀이 서 있는 칸)에서 걸리는 시간 + 둔전 시간(초). 길이 없으면 null */
  seconds: number | null;
  forecast: ForecastId;
}

const PREDICT_SAMPLES = 4;

/** 경로의 다음 지점 하나를 계산한다(앞 지점은 이미 차지했다고 본다). 병력은 지금 인원으로 본다. */
export function routePoint(state: GameState, teams: readonly string[], prev: number | null, index: number): RoutePoint {
  const squads = liveSquads(state).filter((s) => teams.includes(teamKey(s))).slice(0, Math.max(0, teamRoom(state, index, 'attack')));
  const spt = secondsPerTileFor(squads.map((s) => s.soldierId));
  const from = prev !== null ? [prev] : [...new Set(squads.map((s) => squadBase(state, s)))];
  let seconds: number | null = squads.length > 0 ? 0 : null;
  for (const f of from) {
    if (seconds === null) break;
    const plan = planRoute(state, f, index, spt);
    seconds = plan.ok ? Math.max(seconds, plan.seconds) : null;
  }
  if (seconds !== null && state.tiles[index]?.owner === null) seconds += landGarrisonSeconds(state, index);
  const p = predictBattle(state, index, PREDICT_SAMPLES, squads.map((s) => squadCardId(teamKey(s))));
  return { index, seconds, forecast: forecastOf(p.winRate, p.avgLosses, p.armyUnits) };
}

// ── 시작·멈춤 ──

/** 팀과 경로를 확정해 위탁을 시작한다. */
export function startDelegation(state: GameState, index: number, targets: readonly number[]): ActionResult {
  const q = delegationQueues(state)[index];
  if (!q) return fail('없는 대기열입니다');
  if (state.phase !== 'playing' || state.victory.result) return fail('대전 중이 아닙니다');
  if (q.running) return fail('이미 실행 중입니다');
  const live = new Set(liveSquads(state).map(teamKey));
  q.teams = q.teams.filter((id) => live.has(id));
  if (q.teams.length === 0) return fail('팀을 먼저 고르세요');
  if (targets.length === 0) return fail('점령할 지점을 찍으세요');
  const picked: number[] = [];
  for (const i of targets) {
    const check = canAddTarget(state, picked, i);
    if (!check.ok) return check;
    picked.push(i);
  }
  Object.assign(q, { targets: picked.map((i): DelegationTarget => ({ index: i, owner: state.tiles[i].owner })), step: 0, sent: false, retries: 0, running: true, note: null });
  record(state, q, `위탁 시작 — ${q.teams.length}팀 · ${picked.length}곳`);
  runDelegations(state);
  return OK;
}

/** 위탁을 멈춘다. 이미 떠난 행군은 그대로 도착한다. */
export function stopDelegation(state: GameState, index: number): ActionResult {
  const q = delegationQueues(state)[index];
  if (!q?.running) return fail('실행 중이 아닙니다');
  finish(state, q, '직접 멈췄습니다');
  return OK;
}

function record(state: GameState, q: DelegationQueue, text: string, extra: { index?: number; won?: boolean } = {}): void {
  q.records = [{ at: state.clockMinutes, text, ...extra }, ...q.records].slice(0, R().records);
}

function finish(state: GameState, q: DelegationQueue, text: string): void {
  q.running = false;
  q.sent = false;
  q.note = text;
  record(state, q, text);
  const no = delegationQueues(state).indexOf(q) + 1;
  state.log.push({ at: state.clockMinutes, text: `대기열 ${no}: ${text}`, kind: 'info' });
}

// ── 진행 ──

let paused = false;

/** 비운 시간 정산 동안은 새 출정을 내지 않는다(비운 동안에는 교전하지 않는 규칙, offline.ts). */
export function withDelegationPaused<T>(fn: () => T): T {
  const prev = paused;
  paused = true;
  try {
    return fn();
  } finally {
    paused = prev;
  }
}

const xy = (state: GameState, index: number) => `(${state.tiles[index]?.x ?? 0},${state.tiles[index]?.y ?? 0})`;

/**
 * 실행 중인 대기열을 한 번씩 본다: 결과가 나왔으면 정리하고, 팀이 모두 대기 중이면 다음 지점으로 보낸다.
 * `at`(게임 초) = 떠난 것으로 칠 시각. 한 번에 오래 지나도 도착한 그 시각에 이어서 떠난다.
 */
export function runDelegations(state: GameState, at = nowSec(state)): void {
  if (paused || !state.delegation || state.phase !== 'playing' || state.victory.result) return;
  for (const q of state.delegation) if (q.running) step(state, q, at);
}

function step(state: GameState, q: DelegationQueue, at: number): void {
  for (let guard = 0; guard <= q.targets.length + 1 && q.running; guard += 1) {
    const target = q.targets[q.step];
    if (!target) {
      finish(state, q, `모두 마쳤습니다 — ${q.targets.length}곳`);
      return;
    }
    const where = xy(state, target.index);
    const tile = state.tiles[target.index];
    if (q.sent) {
      // 가는 중이거나 둔전 중이면 기다린다.
      if (state.marches.some((m) => m.usesArmy && m.to === target.index && (m.kind === 'claim' || m.kind === 'attack') && q.teams.includes(m.squad ?? ''))) return;
      q.sent = false;
      if (tile.owner === state.playerId) {
        record(state, q, `${where} 점령`, { index: target.index, won: true });
        if (q.autoChest) collectChests(state, q, target.index);
      } else {
        const result = state.marchLog.find((r) => r.to === target.index && (r.kind === 'claim' || r.kind === 'attack'));
        if (result?.won && !result.captured && q.retries < R().retries) {
          q.retries += 1;
          record(state, q, `${where} 승리 · 내구도가 남아 다시 갑니다`, { index: target.index, won: true });
        } else {
          record(state, q, result?.text ?? `${where} 점령 실패`, { index: target.index, won: false });
          finish(state, q, `${where}에서 멈췄습니다 — ${result && result.won === false ? '패배' : '점령하지 못함'}`);
          return;
        }
      }
    }
    if (tile.owner === state.playerId) {
      q.step += 1;
      q.retries = 0;
      continue;
    }
    if (tile.owner !== target.owner) {
      finish(state, q, `${where}에서 멈췄습니다 — 그 사이 땅 주인이 바뀌었습니다`);
      return;
    }
    const live = liveSquads(state).filter((s) => q.teams.includes(teamKey(s)));
    if (live.length === 0) {
      finish(state, q, `${where} 앞에서 멈췄습니다 — 남은 병사가 없습니다`);
      return;
    }
    if (live.some((s) => squadAway(state, teamKey(s)))) {
      q.note = '팀이 돌아오기를 기다립니다';
      return;
    }
    if (tile.owner !== null && hasPact(state, tile.owner)) {
      finish(state, q, `${where}에서 멈췄습니다 — 조약을 맺은 세력의 땅입니다`);
      return;
    }
    const need = landStaminaCost(state, target.index);
    if (tile.owner === null && need > staminaNow(state)) {
      q.note = `체력을 기다립니다 (${staminaNow(state)}/${need})`;
      return;
    }
    if (tile.owner !== null && tile.protectionUntil > state.clockMinutes) {
      q.note = `${where} 휴전이 끝나기를 기다립니다`;
      return;
    }
    const ids = live.map(teamKey).slice(0, teamRoom(state, target.index, 'attack'));
    const sent = (tile.owner === null ? startClaimMarch : startAttackMarch)(state, target.index, ids, at);
    if (!sent.ok || !sent.march) {
      finish(state, q, `${where}에서 멈췄습니다 — ${sent.reason ?? '출정할 수 없습니다'}`);
      return;
    }
    q.sent = true;
    q.note = null;
    record(state, q, `${where}로 출정 · ${fmtDuration(sent.march.arriveAt - at)}`, { index: target.index });
    return;
  }
}

/** 자동 수령: 창고에 자리가 있으면 이 칸에서 얻은 상자 알림을 바로 수령 처리한다. 모자라면 남겨 둔다. */
function collectChests(state: GameState, q: DelegationQueue, index: number): void {
  const mine = (state.chests ?? []).filter((c) => c.index === index);
  if (mine.length === 0) return;
  const res = state.resources as unknown as Record<string, number>;
  const full = ['food', 'wood', 'stone', 'iron'].some((k) => mine.some((c) => ((c.chest.rewards as Record<string, number>)[k] ?? 0) > 0) && res[k] > storageCapFor(state, k));
  if (full) {
    record(state, q, `${xy(state, index)} 보물상자 — 창고가 가득 차 자동 수령하지 않았습니다`, { index });
    return;
  }
  state.chests = (state.chests ?? []).filter((c) => c.index !== index);
  record(state, q, `${xy(state, index)} 보물상자 ${mine.length}개 자동 수령`, { index });
}

/** 남은 경로(지도 표시용): 실행 중인 대기열마다 아직 못 간 지점. */
export function remainingRoutes(state: GameState): { queue: number; points: { index: number; no: number }[] }[] {
  return (state.delegation ?? []).flatMap((q, queue) => (q.running ? [{ queue, points: q.targets.map((p, i) => ({ index: p.index, no: i + 1 })).slice(q.step) }] : []));
}

/** 세이브 값 정리. 예전 세이브(없음)는 그대로 없음. */
export function normalizeDelegation(raw: unknown): DelegationQueue[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, R().queues).map((x): DelegationQueue => {
    const src = (x ?? {}) as Partial<DelegationQueue>;
    const targets = (Array.isArray(src.targets) ? src.targets : []).filter((p) => Number.isInteger(p?.index)).map((p) => ({ index: p.index, owner: p.owner ?? null }));
    return {
      teams: (Array.isArray(src.teams) ? src.teams : []).filter((id) => typeof id === 'string').slice(0, R().teams),
      targets,
      step: Number.isInteger(src.step) ? Math.max(0, src.step as number) : 0,
      running: src.running === true && targets.length > 0,
      sent: src.sent === true,
      retries: Number.isInteger(src.retries) ? (src.retries as number) : 0,
      autoChest: src.autoChest === true,
      note: typeof src.note === 'string' ? src.note : null,
      records: (Array.isArray(src.records) ? src.records : []).filter((r) => typeof r?.text === 'string' && Number.isFinite(r.at)).slice(0, R().records),
    };
  });
}
