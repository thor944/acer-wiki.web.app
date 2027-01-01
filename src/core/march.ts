import { specs, soldierById } from '../spec';
import { attackTile } from './combat';
import { runDelegations } from './delegation';
import { nextJointArrival, resolveJointArrival } from './joint-attack';
import { canClaim, claimTile } from './game';
import { landStaminaCost, spendStamina, staminaNow } from './lands';
import { rewardText } from './treasure';
import { neighbors } from './mapgen';
import { allyStepSpeedMul } from './embassy';
import { policyValueByKind } from './management';
import { teamRoom, teamRoomReason } from './tile-teams';
import { idleSquads, liveSquads, marchCarries, soldierOfTeam, squadAway, teamKey, withSquads } from './squads';
import {
  addStack,
  capitalIndex,
  ensureHolding,
  garrisonCap,
  garrisonCount,
  holdingAt,
  incomingTroops,
  isHoldingTile,
  outposts,
  outpostSpeedMul,
  returnToReserve,
  takeFromReserve,
} from './territory';
import type { BattleReport, GameState, MarchKind, MarchRecord, MarchState, MarchWaypoint, SquadUnit, TroopStack } from './types';

/**
 * 행군(v6).
 *
 * - 1칸 이동시간(초) = round(3600 / 병종 행군 속도(칸/시간)). 부대는 가장 느린 병종을 따른다.
 *   보병 62칸/시간 ≈ 58초/칸, 기병 74칸/시간 ≈ 49초/칸, 병기 46칸/시간 ≈ 78초/칸.
 * - 경로는 통행 가능한 칸을 잇는 최단 경로(상하좌우)다.
 * - 본성 ↔ 초소 구간은 초소 레벨 배율(×4~6)만큼 빨라진다. 공격·귀환은 초소를 거치는 편이 빠르면 자동으로 경유한다.
 * - 시각은 게임 초(clockMinutes × 60 + subSeconds). 도착은 `resolveMarches` 가 처리한다.
 * - 주둔: 점령에 성공한 출전 부대는 본성으로 돌아가지 않고 그 칸에 머문다(`state.armyAt`).
 *   다음 출정·이동 거리와 시간은 주둔 칸에서 잰다. 패배·점령 실패·주둔지 상실 때만 본성으로 돌아간다.
 */

export function nowSec(state: GameState): number {
  return state.clockMinutes * 60 + (state.subSeconds ?? 0);
}

/** 병종 1칸 이동시간(초). */
export function soldierSecondsPerTile(soldierId: string): number {
  const table = specs.territory.march.tilesPerHourByClass ?? {};
  let speed = table.spear ?? 62;
  try {
    const soldier = soldierById(soldierId);
    speed = table[soldier.classId] ?? (soldier.stats.marchSpeed || specs.soldiers.classes.find((c) => c.id === soldier.classId)?.marchSpeed || speed);
  } catch {
    // 알 수 없는 병종은 보병 속도
  }
  return Math.round(3600 / speed);
}

/** 거점 주변 가속 구역(체비쇼프 거리 radius 칸 이내)의 배율. 구역 밖이면 1. */
export function nearCapitalMul(state: GameState, index: number): number {
  const near = specs.territory.march.nearCapital;
  if (!near) return 1;
  const capital = state.tiles[capitalIndex(state)];
  const tile = state.tiles[index];
  if (!capital || !tile) return 1;
  const d = Math.max(Math.abs(tile.x - capital.x), Math.abs(tile.y - capital.y));
  return d <= near.radius ? near.speedMul : 1;
}

/** 여러 병종이 함께 움직일 때(가장 느린 병종) 1칸 이동시간. */
export function secondsPerTileFor(soldierIds: string[]): number {
  if (soldierIds.length === 0) return soldierSecondsPerTile('long_spear');
  return Math.max(...soldierIds.map(soldierSecondsPerTile));
}

/** 팀들이 함께 움직일 때(가장 느린 병종) 1칸 이동시간. ids 가 없으면 행군 중이 아닌 팀 전부. */
export function armySecondsPerTile(state: GameState, ids?: readonly string[]): number {
  return secondsPerTileFor(ids ? [...ids] : idleSquads(state).map((s) => s.soldierId));
}

/** 모든 팀이 행군 중인가(출정할 수 있는 팀이 하나도 없다). */
export function armyAway(state: GameState): boolean {
  return liveSquads(state).length > 0 && idleSquads(state).length === 0;
}

/** 주둔 칸으로 쓸 수 있는가: 내 땅이고 본성이 아닌 칸. */
function validStation(state: GameState, index: number | null | undefined): index is number {
  return typeof index === 'number' && state.tiles[index]?.owner === state.playerId && index !== capitalIndex(state);
}

/** 이 팀이 지금 서 있는 칸: 주둔 칸, 없으면 본성. 다음 출정은 여기서 떠난다. */
export function squadBase(state: GameState, squad: SquadUnit): number {
  return validStation(state, squad.at) ? squad.at : capitalIndex(state);
}

/** 행군 중이 아닌 첫 팀이 서 있는 칸(없으면 본성). */
export function armyBase(state: GameState): number {
  const first = idleSquads(state)[0];
  return first ? squadBase(state, first) : capitalIndex(state);
}

/** 본성 밖 칸에 주둔 중인 팀이 있는가(행군 중인 팀은 빼고). */
export function armyGarrisoned(state: GameState): boolean {
  return idleSquads(state).some((s) => validStation(state, s.at));
}

/** 이 칸에 머물고 있는 팀들(행군 중인 팀은 빼고). 본성이면 본성에 있는 팀. */
export function squadsAt(state: GameState, index: number): SquadUnit[] {
  return idleSquads(state).filter((s) => squadBase(state, s) === index);
}

/** 주둔 칸 index 에 팀이 머물고 있는가. */
export function isArmyStationedAt(state: GameState, index: number): boolean {
  return validStation(state, index) && squadsAt(state, index).length > 0;
}

// ── 경로 ──────────────────────────────────────────────────────────────────

interface Search {
  dist: Int32Array;
  prev: Int32Array;
}

function passableIndex(state: GameState, index: number): boolean {
  const tile = state.tiles[index];
  return !!tile && !!specs.map.terrain.find((t) => t.id === tile.terrain)?.passable;
}

/** 한 칸에서 모든 칸까지 BFS(통행 가능 칸만, 출발 칸은 지형 무관). */
function bfs(state: GameState, start: number): Search {
  const n = state.tiles.length;
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const dist = new Int32Array(n).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  // 600×600 = 36만 칸: 칸마다 배열을 만들거나 지형 표를 찾지 않는다(이웃 순서는 neighbors 와 같다: 왼·오른·위·아래).
  const open = new Set(specs.map.terrain.filter((t) => t.passable).map((t) => t.id as string));
  const visit = (nb: number, cur: number) => {
    if (dist[nb] !== -1 || !open.has(state.tiles[nb].terrain)) return;
    dist[nb] = dist[cur] + 1;
    prev[nb] = cur;
    queue[tail++] = nb;
  };
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const x = cur % width;
    if (x > 0) visit(cur - 1, cur);
    if (x < width - 1) visit(cur + 1, cur);
    if (cur >= width) visit(cur - width, cur);
    if (cur < width * (height - 1)) visit(cur + width, cur);
  }
  return { dist, prev };
}

/** BFS 결과로 start → target 경로(양 끝 포함). */
function pathFrom(search: Search, target: number): number[] {
  const out: number[] = [];
  let cur = target;
  while (cur !== -1) {
    out.push(cur);
    cur = search.prev[cur];
  }
  return out.reverse();
}

export interface RoutePlan {
  ok: boolean;
  reason: string | null;
  from: number;
  to: number;
  /** 경유 초소(가속 구간 끝), 없으면 null */
  via: number | null;
  /** 경로(출발·도착 포함) */
  path: number[];
  tiles: number;
  fastTiles: number;
  speedMul: number;
  secondsPerTile: number;
  /** 실제 걸리는 시간(초) */
  seconds: number;
  /** 초소 가속 없이 곧장 갈 때 걸리는 시간(초, 거점 가속 구역은 반영) */
  baseSeconds: number;
  /** 거점 가속 구역 안의 칸 수 */
  nearTiles: number;
  /** 칸마다 걸리는 시간(초), path[1..] 순서 */
  stepSeconds: number[];
}

function failPlan(from: number, to: number, spt: number, reason: string): RoutePlan {
  return { ok: false, reason, from, to, via: null, path: [], tiles: 0, fastTiles: 0, speedMul: 1, secondsPerTile: spt, seconds: 0, baseSeconds: 0, nearTiles: 0, stepSeconds: [] };
}

/** 거점·초소·성주성 사이 연결 배율(일반 영토 대비). 본성 ↔ 초소는 초소 레벨 배율과 큰 쪽. */
export function baseLinkSpeedMul(): number {
  return specs.territory.outpost.linkSpeedMul ?? 1;
}

/**
 * from → to 경로와 시간. 한쪽 끝이 거점(본성)·초소·성주성이면 그 사이 구간 가속을 고려한다.
 * - 두 끝이 모두 거점·초소면 전 구간이 가속된다(본성 ↔ 초소: 초소 레벨 배율과 linkSpeedMul 중 큰 쪽, 초소 ↔ 초소: linkSpeedMul).
 * - 아니면 '거점·초소 끝 ↔ 경유 초소(가속) ↔ 목표(보통)' 중 가장 빠른 길을 고른다.
 * - 칸마다 거점 가속 구역(nearCapital)과 겹치면 큰 쪽.
 */
export function planRoute(state: GameState, from: number, to: number, spt: number): RoutePlan {
  if (from === to) return failPlan(from, to, spt, '같은 칸입니다');
  if (!passableIndex(state, to)) return failPlan(from, to, spt, '지나갈 수 없는 지형');
  const fromSearch = bfs(state, from);
  if (fromSearch.dist[to] < 0) return failPlan(from, to, spt, '갈 수 있는 길이 없습니다');
  const capital = capitalIndex(state);
  const posts = outposts(state);
  const postAt = new Map(posts.map((p) => [p.index, p]));
  const isBase = (i: number) => i === capital || postAt.has(i);
  // 가속 구간이 붙는 끝: 출발 쪽이 거점·초소면 출발, 아니면 도착 쪽.
  const baseEnd = isBase(from) ? from : isBase(to) ? to : null;
  const leavingBase = baseEnd === from;
  // 긴급 지원(정책): 요새(초소)와 거점 사이 배율을 최소 N배로.
  const link = Math.max(baseLinkSpeedMul(), policyValueByKind(state, 'outpostLinkMul'));
  // 급속 행군(정책): 행군 시간 -N%.
  const hasten = Math.max(0.1, 1 - policyValueByKind(state, 'marchTimePct') / 100);
  /** baseEnd ↔ post 구간 배율 */
  const segmentMul = (post: number) => {
    const levelMul = baseEnd === capital ? outpostSpeedMul(postAt.get(post)) : 1;
    // 초소 → 본성 쪽도 같은 배율(초소 끝이 baseEnd 이고 반대 끝이 본성일 때)
    const other = post === capital ? outpostSpeedMul(postAt.get(baseEnd ?? -1)) : 1;
    const emergency = baseEnd === capital || post === capital ? policyValueByKind(state, 'outpostLinkMul') : 0;
    return Math.max(link, levelMul, other, emergency);
  };

  /** 경로의 칸별 시간: 가속 구간(거점·초소 쪽 끝 fastTiles 칸)과 거점 가속 구역 중 큰 배율을 쓴다. */
  const timed = (path: number[], fastTiles: number, outpostMul: number) => {
    const tiles = path.length - 1;
    const steps: number[] = [];
    let near = 0;
    for (let i = 1; i < path.length; i += 1) {
      const step = i - 1;
      const fast = outpostMul > 1 && (leavingBase ? step < fastTiles : step >= tiles - fastTiles);
      const nearMul = nearCapitalMul(state, path[i]);
      if (nearMul > 1) near += 1;
      // 원교근공: 동맹 영지를 지나는 칸은 더 빠르다(정책 없거나 동맹 영지가 아니면 1)
      steps.push((spt * hasten) / (Math.max(fast ? outpostMul : 1, nearMul) * allyStepSpeedMul(state, path[i])));
    }
    return { steps, near, seconds: steps.reduce((a, b) => a + b, 0) };
  };

  const directPath = pathFrom(fromSearch, to);
  const directTiles = directPath.length - 1;
  const direct = timed(directPath, 0, 1);
  let best: RoutePlan = {
    ok: true,
    reason: null,
    from,
    to,
    via: null,
    path: directPath,
    tiles: directTiles,
    fastTiles: 0,
    speedMul: 1,
    secondsPerTile: spt,
    seconds: direct.seconds,
    baseSeconds: direct.seconds,
    nearTiles: direct.near,
    stepSeconds: direct.steps,
  };
  if (baseEnd !== null) {
    const far = baseEnd === from ? to : from;
    const toSearch = bfs(state, to);
    // 경유 후보: 초소·성주성, 그리고 출발 끝이 초소면 본성도
    const vias = [...posts.map((p) => p.index), ...(baseEnd !== capital && capital >= 0 ? [capital] : [])].filter((i) => i !== baseEnd);
    for (const via of vias) {
      const mul = segmentMul(via);
      if (mul <= 1) continue;
      let path: number[];
      let fastTiles: number;
      if (via === far) {
        path = directPath;
        fastTiles = directTiles;
      } else {
        const a = fromSearch.dist[via];
        const b = toSearch.dist[via];
        if (a < 0 || b < 0) continue;
        // 거점·초소에서 나갈 때는 앞 구간(→ 경유 초소)이, 들어올 때는 뒤 구간(경유 초소 →)이 빠르다.
        fastTiles = leavingBase ? a : b;
        const first = pathFrom(fromSearch, via);
        const second = pathFrom(toSearch, via).reverse();
        path = [...first, ...second.slice(1)];
      }
      const plan = timed(path, fastTiles, mul);
      if (plan.seconds < best.seconds) {
        best = { ...best, via, path, tiles: path.length - 1, fastTiles, speedMul: mul, seconds: plan.seconds, nearTiles: plan.near, stepSeconds: plan.steps };
      }
    }
  }
  best.seconds = Math.max(1, Math.round(best.seconds));
  best.baseSeconds = Math.round(best.baseSeconds);
  return best;
}

/** 경로 칸마다 닿는 시각(칸별 시간은 planRoute 가 정한다). */
/** 둔전: 그 칸에 머무는 0칸 '행군'(seconds 뒤 도착 = 둔전 끝). */
function stayPlan(at: number, seconds: number): RoutePlan {
  return {
    ok: true,
    reason: null,
    from: at,
    to: at,
    via: null,
    path: [at],
    tiles: 0,
    fastTiles: 0,
    speedMul: 1,
    secondsPerTile: 0,
    seconds,
    baseSeconds: seconds,
    nearTiles: 0,
    stepSeconds: [],
  };
}

function waypoints(plan: RoutePlan, departAt: number): MarchWaypoint[] {
  const out: MarchWaypoint[] = [{ index: plan.path[0], at: departAt }];
  let t = departAt;
  for (let i = 1; i < plan.path.length; i += 1) {
    t += plan.stepSeconds[i - 1] ?? plan.secondsPerTile;
    out.push({ index: plan.path[i], at: Math.round(t) });
  }
  if (out.length > 1) out[out.length - 1].at = departAt + plan.seconds;
  return out;
}

function pushMarch(
  state: GameState,
  kind: MarchKind,
  plan: RoutePlan,
  departAt: number,
  usesArmy: boolean,
  troops: TroopStack[],
  team: { squad?: string; group?: number } = {},
): MarchState {
  const march: MarchState = {
    id: state.marchSeq,
    kind,
    from: plan.from,
    to: plan.to,
    via: plan.via,
    departAt,
    arriveAt: departAt + plan.seconds,
    secondsPerTile: plan.secondsPerTile,
    tiles: plan.tiles,
    fastTiles: plan.fastTiles,
    speedMul: plan.speedMul,
    baseSeconds: plan.baseSeconds,
    usesArmy,
    ...(team.squad !== undefined ? { squad: team.squad } : {}),
    ...(team.group !== undefined ? { group: team.group } : {}),
    troops: troops.map((s) => ({ ...s })),
    path: waypoints(plan, departAt),
  };
  state.marchSeq += 1;
  state.marches.push(march);
  return march;
}

// ── 공격 행군 ─────────────────────────────────────────────────────────────

export interface MarchCheck {
  ok: boolean;
  reason: string | null;
  plan: RoutePlan | null;
}

/** 여러 팀을 한꺼번에 보낸 결과: march = 첫 팀 행군, marches = 팀마다 1건. */
export type MarchStart = MarchCheck & { march: MarchState | null; marches: MarchState[] };

function adjacentToMine(state: GameState, index: number): boolean {
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  return neighbors(index, mvpWidth, mvpHeight).some((nb) => state.tiles[nb]?.owner === state.playerId);
}

/**
 * 보낼 팀 고르기. ids 를 주면 그 팀들(행군 중이면 실패), 없으면 행군 중이 아닌 팀 중 filter 를 지나는 팀을 room 개까지.
 */
function chooseSquads(
  state: GameState,
  ids: readonly string[] | undefined,
  room: number,
  filter: (s: SquadUnit) => boolean = () => true,
): { squads: SquadUnit[]; reason: string | null } {
  const live = liveSquads(state);
  if (live.length === 0) return { squads: [], reason: '출전 부대 없음' };
  if (ids) {
    const squads = live.filter((s) => ids.includes(teamKey(s)));
    if (squads.length === 0) return { squads, reason: '보낼 팀을 고르세요' };
    if (squads.some((s) => squadAway(state, teamKey(s)))) return { squads: [], reason: '부대가 행군 중' };
    return { squads, reason: null };
  }
  const idle = idleSquads(state);
  if (idle.length === 0) return { squads: [], reason: '부대가 행군 중' };
  const squads = idle.filter(filter).slice(0, Math.max(0, room));
  return { squads, reason: null };
}

/** 팀마다 경로를 잡고, 가장 늦게 닿는 팀에 맞춰 함께 도착하게 한다(빠른 팀은 늦게 떠난다). */
function groupPlans(state: GameState, squads: SquadUnit[], to: number): { plans: RoutePlan[]; reason: string | null } {
  const spt = armySecondsPerTile(state, squads.map((s) => s.soldierId));
  const plans: RoutePlan[] = [];
  for (const squad of squads) {
    const plan = planRoute(state, squadBase(state, squad), to, spt);
    if (!plan.ok) return { plans: [], reason: plan.reason };
    plans.push(plan);
  }
  return { plans, reason: null };
}

/** 적 영지·빈 땅 공통: 고른 팀들의 경로를 확인한다. */
function strikeCheck(state: GameState, index: number, ids: readonly string[] | undefined): MarchCheck & { squads: SquadUnit[]; plans: RoutePlan[] } {
  const fail = (reason: string | null) => ({ ok: false, reason, plan: null, squads: [], plans: [] });
  const room = teamRoom(state, index, 'attack');
  const chosen = chooseSquads(state, ids, room);
  if (chosen.reason) return fail(chosen.reason);
  if (chosen.squads.length === 0 || room <= 0) return fail(teamRoomReason(state, index, 'attack'));
  const full = teamRoomReason(state, index, 'attack', chosen.squads.length);
  if (full) return fail(full);
  const { plans, reason } = groupPlans(state, chosen.squads, index);
  if (reason) return { ok: false, reason, plan: null, squads: [], plans: [] };
  const slowest = plans.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  return { ok: true, reason: null, plan: slowest, squads: chosen.squads, plans };
}

/** 적 영지로 팀을 보낼 수 있는가(도착 시 전투). ids 가 없으면 행군 중이 아닌 팀 전부(빈 자리만큼). */
export function canMarchAttack(state: GameState, index: number, ids?: readonly string[]): MarchCheck {
  const { ok, reason, plan } = attackCheck(state, index, ids);
  return { ok, reason, plan };
}

function attackCheck(state: GameState, index: number, ids?: readonly string[]) {
  const tile = state.tiles[index];
  const capital = capitalIndex(state);
  const fail = (reason: string) => ({ ok: false, reason, plan: null, squads: [] as SquadUnit[], plans: [] as RoutePlan[] });
  if (!tile) return fail('없는 타일');
  if (state.phase !== 'playing') return fail('대전 중이 아닙니다');
  if (capital < 0) return fail('거점이 없습니다');
  if (tile.owner === null || tile.owner === state.playerId) return fail('적 영지가 아닙니다');
  if (tile.protectionUntil > state.clockMinutes) return fail('휴전 중');
  if (!adjacentToMine(state, index)) return fail('내 영지와 맞닿아 있지 않음');
  return strikeCheck(state, index, ids);
}

function launch(state: GameState, kind: 'attack' | 'claim', check: ReturnType<typeof strikeCheck>, now = nowSec(state)): MarchState[] {
  const arrive = now + Math.max(...check.plans.map((p) => p.seconds));
  const group = state.marchSeq;
  return check.squads.map((squad, k) => {
    const plan = check.plans[k];
    squad.at = null;
    return pushMarch(state, kind, plan, arrive - plan.seconds, true, [], { squad: teamKey(squad), group });
  });
}

function teamNames(state: GameState, squads: readonly SquadUnit[]): string {
  return squads.map((s) => `${state.army.indexOf(s) + 1}팀`).join('·');
}

/** `departAt`(게임 초): 떠난 것으로 칠 시각. 위탁 대기열이 도착한 그 시각에 이어서 떠날 때 쓴다(기본 지금). */
export function startAttackMarch(state: GameState, index: number, ids?: readonly string[], departAt = nowSec(state)): MarchStart {
  const check = attackCheck(state, index, ids);
  if (!check.ok || !check.plan) return { ok: check.ok, reason: check.reason, plan: check.plan, march: null, marches: [] };
  const names = teamNames(state, check.squads);
  const marches = launch(state, 'attack', check, departAt);
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `${names}이 (${tile.x},${tile.y})로 출정했습니다 — ${check.plan.tiles}칸 · ${fmtDuration(marches[0].arriveAt - departAt)}${check.plan.via !== null ? ' · 초소 경유' : ''}.`,
    kind: 'battle',
  });
  return { ok: true, reason: null, plan: check.plan, march: marches[0], marches };
}

/** 빈 땅으로 팀을 보낼 수 있는가(도착하면 점령: 수비군·야수가 있으면 전투). */
export function canMarchClaim(state: GameState, index: number, ids?: readonly string[]): MarchCheck {
  const { ok, reason, plan } = claimCheck(state, index, ids);
  return { ok, reason, plan };
}

function claimCheck(state: GameState, index: number, ids?: readonly string[]) {
  const tile = state.tiles[index];
  const capital = capitalIndex(state);
  const fail = (reason: string | null) => ({ ok: false, reason, plan: null, squads: [] as SquadUnit[], plans: [] as RoutePlan[] });
  if (!tile) return fail('없는 타일');
  if (state.phase !== 'playing') return fail('대전 중이 아닙니다');
  if (capital < 0) return fail('거점이 없습니다');
  const claim = canClaim(state, index);
  if (!claim.ok) return fail(claim.reason);
  // 원작 체력 소모(짐승·산적 자원지)
  const cost = landStaminaCost(state, index);
  if (cost > 0 && staminaNow(state) < cost) return fail(`체력 부족 (${staminaNow(state)}/${cost})`);
  return strikeCheck(state, index, ids);
}

export function startClaimMarch(state: GameState, index: number, ids?: readonly string[], departAt = nowSec(state)): MarchStart {
  const check = claimCheck(state, index, ids);
  if (!check.ok || !check.plan) return { ok: check.ok, reason: check.reason, plan: check.plan, march: null, marches: [] };
  const names = teamNames(state, check.squads);
  spendStamina(state, landStaminaCost(state, index));
  const marches = launch(state, 'claim', check, departAt);
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `${names}이 (${tile.x},${tile.y}) 점령에 나섰습니다 — ${check.plan.tiles}칸 · ${fmtDuration(marches[0].arriveAt - departAt)}.`,
    kind: 'capture',
  });
  return { ok: true, reason: null, plan: check.plan, march: marches[0], marches };
}

// ── 주둔 팀 이동·귀환 ─────────────────────────────────────────────────────

/** 팀을 다른 내 땅으로 옮겨 주둔시킬 수 있는가(본성으로 가는 것은 canReturnArmy). ids 가 없으면 그 칸에 없는 팀 전부(빈 자리만큼). */
export function canStationMarch(state: GameState, index: number, ids?: readonly string[]): MarchCheck {
  const { ok, reason, plan } = stationCheck(state, index, ids);
  return { ok, reason, plan };
}

function stationCheck(state: GameState, index: number, ids?: readonly string[]) {
  const tile = state.tiles[index];
  const fail = (reason: string | null) => ({ ok: false, reason, plan: null, squads: [] as SquadUnit[], plans: [] as RoutePlan[] });
  if (!tile) return fail('없는 타일');
  if (state.phase !== 'playing') return fail('대전 중이 아닙니다');
  if (capitalIndex(state) < 0) return fail('거점이 없습니다');
  if (!validStation(state, index)) return fail('본성이 아닌 내 영토로만 옮깁니다');
  const room = teamRoom(state, index, 'defense');
  const chosen = chooseSquads(state, ids, room, (s) => squadBase(state, s) !== index);
  if (chosen.reason) return fail(chosen.reason);
  if (chosen.squads.length === 0) {
    if (room <= 0) return fail(teamRoomReason(state, index, 'defense'));
    return fail('이미 이곳에 주둔 중');
  }
  if (chosen.squads.some((s) => squadBase(state, s) === index)) return fail('이미 이곳에 주둔 중');
  const full = teamRoomReason(state, index, 'defense', chosen.squads.length);
  if (full) return fail(full);
  const plans: RoutePlan[] = [];
  for (const squad of chosen.squads) {
    const plan = planRoute(state, squadBase(state, squad), index, soldierSecondsPerTile(squad.soldierId));
    if (!plan.ok) return { ok: false, reason: plan.reason, plan, squads: [] as SquadUnit[], plans: [] as RoutePlan[] };
    plans.push(plan);
  }
  return { ok: true, reason: null, plan: plans[0], squads: chosen.squads, plans };
}

export function startStationMarch(state: GameState, index: number, ids?: readonly string[]): MarchStart {
  const check = stationCheck(state, index, ids);
  if (!check.ok || !check.plan) return { ok: check.ok, reason: check.reason, plan: check.plan, march: null, marches: [] };
  const now = nowSec(state);
  const names = teamNames(state, check.squads);
  const marches = check.squads.map((squad, k) => {
    squad.at = null;
    return pushMarch(state, 'station', check.plans[k], now, true, [], { squad: teamKey(squad) });
  });
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `${names}이 (${tile.x},${tile.y})로 이동합니다 — ${check.plan.tiles}칸 · ${fmtDuration(check.plan.seconds)}.`,
    kind: 'info',
  });
  return { ok: true, reason: null, plan: check.plan, march: marches[0], marches };
}

/** 주둔지에서 바로 출정할 수 있는 맞닿은 칸(공격할 적 영지·점령할 빈 땅). 주둔 중인 팀이 없으면 빈 배열. */
export function sortieTargets(state: GameState): number[] {
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  const out = new Set<number>();
  for (const squad of idleSquads(state)) {
    if (!validStation(state, squad.at)) continue;
    for (const nb of neighbors(squad.at, mvpWidth, mvpHeight)) {
      const tile = state.tiles[nb];
      if (!tile || tile.owner === state.playerId || out.has(nb)) continue;
      if (tile.owner !== null ? canMarchAttack(state, nb).ok : canMarchClaim(state, nb).ok) out.add(nb);
    }
  }
  return [...out];
}

/** 주둔 중인 팀을 본성으로 돌려보낼 수 있는가. ids 가 없으면 주둔 중인 팀 전부. */
export function canReturnArmy(state: GameState, ids?: readonly string[]): MarchCheck {
  const { ok, reason, plan } = returnCheck(state, ids);
  return { ok, reason, plan };
}

function returnCheck(state: GameState, ids?: readonly string[]) {
  const capital = capitalIndex(state);
  const fail = (reason: string | null) => ({ ok: false, reason, plan: null, squads: [] as SquadUnit[], plans: [] as RoutePlan[] });
  if (state.phase !== 'playing') return fail('대전 중이 아닙니다');
  if (capital < 0) return fail('거점이 없습니다');
  const chosen = chooseSquads(state, ids, Infinity, (s) => validStation(state, s.at));
  if (chosen.reason) return fail(chosen.reason);
  const squads = chosen.squads.filter((s) => validStation(state, s.at));
  if (squads.length === 0) return fail('부대가 이미 본성에 있습니다');
  const plans: RoutePlan[] = [];
  for (const squad of squads) {
    const plan = planRoute(state, squadBase(state, squad), capital, soldierSecondsPerTile(squad.soldierId));
    if (!plan.ok) return { ok: false, reason: plan.reason, plan, squads: [] as SquadUnit[], plans: [] as RoutePlan[] };
    plans.push(plan);
  }
  return { ok: true, reason: null, plan: plans[0], squads, plans };
}

export function startReturnArmy(state: GameState, ids?: readonly string[]): MarchStart {
  const check = returnCheck(state, ids);
  if (!check.ok || !check.plan) return { ok: check.ok, reason: check.reason, plan: check.plan, march: null, marches: [] };
  const now = nowSec(state);
  const names = teamNames(state, check.squads);
  const marches = check.squads.map((squad, k) => {
    squad.at = null;
    return pushMarch(state, 'return', check.plans[k], now, true, [], { squad: teamKey(squad) });
  });
  state.log.push({ at: state.clockMinutes, text: `주둔 중인 ${names}이 본성으로 돌아갑니다 — ${fmtDuration(check.plan.seconds)}.`, kind: 'info' });
  return { ok: true, reason: null, plan: check.plan, march: marches[0], marches };
}

/**
 * 주둔지를 잃었으면(적에게 빼앗김 등) 그 칸의 팀을 본성으로 물러나게 한다.
 * 돌아갈 길이 없으면 곧장 본성에 있는 것으로 둔다.
 */
function checkStation(state: GameState): void {
  const capital = capitalIndex(state);
  for (const squad of liveSquads(state)) {
    const at = squad.at;
    if (at === null || at === undefined) continue;
    if (squadAway(state, teamKey(squad))) {
      squad.at = null;
      continue;
    }
    if (validStation(state, at)) continue;
    squad.at = null;
    if (state.phase !== 'playing') continue;
    const plan = capital >= 0 && at !== capital ? planRoute(state, at, capital, soldierSecondsPerTile(squad.soldierId)) : null;
    const tile = state.tiles[at];
    if (plan?.ok) pushMarch(state, 'return', plan, nowSec(state), true, [], { squad: teamKey(squad) });
    state.log.push({ at: state.clockMinutes, text: `주둔지 (${tile?.x ?? 0},${tile?.y ?? 0})를 잃어 ${teamNames(state, [squad])}이 본성으로 물러납니다.`, kind: 'battle' });
  }
}

// ── 병력 이동(본성 ↔ 외부 영토) ───────────────────────────────────────────

/** 징집 대기 병력을 외부 영토로 보낼 수 있는가. */
export function canTransfer(state: GameState, index: number, soldierId: string, count: number): MarchCheck {
  const capital = capitalIndex(state);
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (!isHoldingTile(state, index)) return { ok: false, reason: '본성이 아닌 내 영토로만 보냅니다', plan: null };
  if (count <= 0) return { ok: false, reason: '보낼 병력을 고르세요', plan: null };
  const squad = state.reserve.find((s) => s.soldierId === soldierId);
  if (!squad || squad.count < count) return { ok: false, reason: '대기 병력 부족', plan: null };
  const holding = holdingAt(state, index);
  const cap = garrisonCap(holding);
  if (garrisonCount(holding) + incomingTroops(state, index) + count > cap) return { ok: false, reason: `주둔 상한 ${cap}기 초과`, plan: null };
  const full = teamRoomReason(state, index, 'defense');
  if (full) return { ok: false, reason: full, plan: null };
  const plan = planRoute(state, capital, index, soldierSecondsPerTile(soldierId));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startTransfer(state: GameState, index: number, soldierId: string, count: number): MarchCheck & { march: MarchState | null } {
  const check = canTransfer(state, index, soldierId, count);
  if (!check.ok || !check.plan) return { ...check, march: null };
  const stack = takeFromReserve(state, soldierId, count);
  if (!stack) return { ok: false, reason: '대기 병력 부족', plan: check.plan, march: null };
  const march = pushMarch(state, 'transfer', check.plan, nowSec(state), false, [stack]);
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `${count}기를 (${tile.x},${tile.y})로 보냈습니다 — ${fmtDuration(check.plan.seconds)}${check.plan.speedMul > 1 ? ` (초소 ×${check.plan.speedMul})` : ''}.`,
    kind: 'info',
  });
  return { ...check, march };
}

/** 외부 영토 주둔 병력을 본성으로 불러들일 수 있는가. */
export function canRecall(state: GameState, index: number): MarchCheck {
  const capital = capitalIndex(state);
  const holding = holdingAt(state, index);
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (!holding || garrisonCount(holding) === 0) return { ok: false, reason: '주둔 병력이 없습니다', plan: null };
  const plan = planRoute(state, index, capital, secondsPerTileFor(holding.garrison.map((s) => s.soldierId)));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startRecall(state: GameState, index: number): MarchCheck & { march: MarchState | null } {
  const check = canRecall(state, index);
  const holding = holdingAt(state, index);
  if (!check.ok || !check.plan || !holding) return { ...check, march: null };
  const troops = holding.garrison;
  holding.garrison = [];
  const march = pushMarch(state, 'recall', check.plan, nowSec(state), false, troops);
  return { ...check, march };
}

// ── 도착 처리 ─────────────────────────────────────────────────────────────

function record(state: GameState, march: MarchState, text: string, extra: Partial<MarchRecord> = {}): void {
  state.marchLog.unshift({ id: march.id, kind: march.kind, at: march.arriveAt, to: march.to, text, ...extra });
  state.marchLog = state.marchLog.slice(0, 12);
}

function sendBack(state: GameState, march: MarchState, kind: MarchKind, usesArmy: boolean, troops: TroopStack[], squad?: string): void {
  const capital = capitalIndex(state);
  if (capital < 0) {
    if (!usesArmy) returnToReserve(state, troops);
    return;
  }
  const spt = usesArmy ? (squad ? soldierSecondsPerTile(soldierOfTeam(squad)) : armySecondsPerTile(state)) : secondsPerTileFor(troops.map((s) => s.soldierId));
  const plan = planRoute(state, march.to, capital, spt);
  if (!plan.ok) {
    // 돌아갈 길이 없으면 바로 합류시킨다(지형은 바뀌지 않으므로 사실상 일어나지 않는다).
    if (!usesArmy) returnToReserve(state, troops);
    return;
  }
  pushMarch(state, kind, plan, march.arriveAt, usesArmy, troops, squad ? { squad } : {});
}

/** 행군들이 옮기는 팀 id. 팀이 안 적힌 옛 행군이면 모든 팀. */
function teamIds(state: GameState, marches: readonly MarchState[]): string[] {
  return liveSquads(state)
    .filter((s) => marches.some((m) => marchCarries(m, teamKey(s))))
    .map(teamKey);
}

/** 공격·점령 행군 도착 뒤: 점령했으면 살아남은 팀이 그 칸에 주둔, 아니면(패배·취소) 팀마다 본성으로 귀환. */
function settleArmy(state: GameState, due: MarchState, ids: readonly string[], captured: boolean, where: string): void {
  const alive = liveSquads(state).filter((s) => ids.includes(teamKey(s)));
  if (alive.length === 0) return;
  if (captured && validStation(state, due.to)) {
    const room = teamRoom(state, due.to, 'defense');
    const stay = alive.slice(0, room);
    for (const squad of stay) squad.at = due.to;
    if (stay.length > 0) state.log.push({ at: state.clockMinutes, text: `${teamNames(state, stay)}이 ${where}에 남아 주둔합니다.`, kind: 'info' });
    alive.splice(0, stay.length);
  }
  for (const squad of alive) {
    squad.at = null;
    if (state.phase === 'playing') sendBack(state, due, 'return', true, [], teamKey(squad));
  }
}

export interface MarchArrival {
  march: MarchState;
  report: BattleReport | null;
}

/** 도착 시각이 지난 행군을 시각 순으로 처리한다. 공격 도착은 전투 후 귀환 행군을 만든다. */
export function resolveMarches(state: GameState): MarchArrival[] {
  state.marches = state.marches ?? [];
  const arrivals: MarchArrival[] = [];
  checkStation(state);
  for (let guard = 0; guard < 1000; guard += 1) {
    const now = nowSec(state);
    const due = state.marches.filter((m) => m.arriveAt <= now).sort((a, b) => a.arriveAt - b.arriveAt || a.id - b.id)[0];
    // 공동 공격: 동맹 군대가 내 행군보다 먼저(같은 시각이면 먼저) 도착하면 그 전투부터 치른다.
    const ally = nextJointArrival(state, due ? due.arriveAt : now);
    if (ally) {
      resolveJointArrival(state, ally);
      continue;
    }
    if (!due) break;
    // 같은 묶음(함께 보낸 팀)은 같은 시각에 닿아 함께 싸운다.
    const batch =
      due.usesArmy && due.group !== undefined && (due.kind === 'attack' || due.kind === 'claim')
        ? state.marches.filter((m) => m.usesArmy && m.group === due.group && m.kind === due.kind && m.to === due.to && m.arriveAt <= now)
        : [due];
    state.marches = state.marches.filter((m) => !batch.includes(m));
    const ids = due.usesArmy ? teamIds(state, batch) : [];
    const tile = state.tiles[due.to];
    const where = `(${tile?.x ?? 0},${tile?.y ?? 0})`;
    let report: BattleReport | null = null;
    if ((due.kind === 'attack' || due.kind === 'claim') && tile?.owner === state.playerId) {
      // 먼저 닿은 팀이 이미 차지한 칸: 싸우지 않고 주둔한다.
      record(state, due, `${where} 도착 — 이미 내 땅`);
      settleArmy(state, due, ids, true, where);
    } else if (due.kind === 'attack') {
      const result = withSquads(ids, () => attackTile(state, due.to));
      report = result.report;
      if (!result.ok) {
        record(state, due, `${where} 도착 — 공격 취소: ${result.reason ?? ''}`);
        state.log.push({ at: state.clockMinutes, text: `${where}에 도착했지만 공격하지 못했습니다: ${result.reason ?? ''}`, kind: 'battle' });
      } else {
        record(state, due, `${where} ${result.captured ? '점령 · 주둔' : '공격 실패'}`, { won: !!report?.won, captured: result.captured });
      }
      settleArmy(state, due, ids, result.ok && result.captured, where);
    } else if (due.kind === 'claim' && due.garrison) {
      // 둔전이 끝났다: 싸우지 않고 점령을 마친다(그 사이 남의 땅이 됐으면 돌아간다).
      let captured = false;
      const check = canClaim(state, due.to);
      if (!check.ok) {
        record(state, due, `${where} 둔전 끝 — 점령 취소: ${check.reason ?? ''}`);
      } else {
        const result = withSquads(ids, () => claimTile(state, due.to, state.seed, { garrisonDone: true }));
        const bonus = result.chest ? ` · ${result.chest.name}: ${rewardText(result.chest.rewards)}` : '';
        record(state, due, `${where} ${result.claimed ? `둔전 끝 · 점령${bonus}` : '점령 실패'}`, { captured: result.claimed });
        captured = result.claimed;
      }
      settleArmy(state, due, ids, captured, where);
    } else if (due.kind === 'claim') {
      let captured = false;
      let staying = false;
      const check = canClaim(state, due.to);
      if (!check.ok) {
        record(state, due, `${where} 도착 — 점령 취소: ${check.reason ?? ''}`);
        state.log.push({ at: state.clockMinutes, text: `${where}에 도착했지만 점령하지 못했습니다: ${check.reason ?? ''}`, kind: 'capture' });
      } else {
        const result = withSquads(ids, () => claimTile(state, due.to, state.seed, { deferGarrison: true }));
        report = result.report;
        if (report) state.lastReport = report;
        if (result.garrisonSeconds && result.garrisonSeconds > 0) {
          // 원작 둔전: 이긴 팀이 그 땅에 머문다(행군 목록에 남은 시간으로 보인다).
          const stay = liveSquads(state).filter((s) => ids.includes(teamKey(s)));
          const group = state.marchSeq;
          for (const squad of stay) {
            const m = pushMarch(state, 'claim', stayPlan(due.to, result.garrisonSeconds), due.arriveAt, true, [], { squad: teamKey(squad), group });
            m.garrison = true;
          }
          record(state, due, `${where} 승리 · 둔전 ${fmtDuration(result.garrisonSeconds)}`, { won: true, captured: false });
          staying = stay.length > 0;
        } else {
          const bonus = result.chest ? ` · ${result.chest.name}: ${rewardText(result.chest.rewards)}` : '';
          const hpText = result.landHpLeft ? ` · 내구도 ${result.landHpLeft} 남음` : '';
          record(state, due, `${where} ${result.claimed ? `점령 · 주둔${bonus}` : `점령 실패${hpText}`}`, { won: report ? report.won : result.claimed, captured: result.claimed });
          captured = result.claimed;
        }
      }
      if (!staying) settleArmy(state, due, ids, captured, where);
    } else if (due.kind === 'station') {
      const alive = liveSquads(state).filter((s) => ids.includes(teamKey(s)));
      if (validStation(state, due.to) && alive.length > 0) {
        for (const squad of alive) squad.at = due.to;
        record(state, due, `${where}에 ${teamNames(state, alive)}이 주둔합니다`);
        state.log.push({ at: state.clockMinutes, text: `${teamNames(state, alive)}이 ${where}에 도착해 주둔합니다.`, kind: 'info' });
      } else {
        record(state, due, `${where}을(를) 잃어 부대가 돌아갑니다`);
        if (state.phase === 'playing') for (const squad of alive) sendBack(state, due, 'return', true, [], teamKey(squad));
      }
    } else if (due.kind === 'return') {
      const alive = liveSquads(state).filter((s) => ids.includes(teamKey(s)));
      for (const squad of alive) squad.at = null;
      const names = alive.length > 0 ? teamNames(state, alive) : '부대';
      record(state, due, `${names}이 본성으로 돌아왔습니다`);
      state.log.push({ at: state.clockMinutes, text: `${names}이 본성으로 돌아왔습니다.`, kind: 'info' });
    } else if (due.kind === 'transfer') {
      if (isHoldingTile(state, due.to)) {
        const holding = ensureHolding(state, due.to);
        for (const stack of due.troops) addStack(holding.garrison, stack);
        const count = due.troops.reduce((n, s) => n + s.count, 0);
        record(state, due, `${where}에 ${count}기 주둔`);
        state.log.push({ at: state.clockMinutes, text: `${where}에 ${count}기가 도착해 주둔합니다.`, kind: 'info' });
      } else {
        record(state, due, `${where}을(를) 잃어 병력이 돌아갑니다`);
        sendBack(state, due, 'recall', false, due.troops);
      }
    } else {
      returnToReserve(state, due.troops);
      const count = due.troops.reduce((n, s) => n + s.count, 0);
      record(state, due, `${count}기가 본성으로 돌아왔습니다`);
      state.log.push({ at: state.clockMinutes, text: `주둔 병력 ${count}기가 본성에 돌아왔습니다.`, kind: 'info' });
    }
    arrivals.push({ march: due, report });
    // 위탁 대기열: 이 도착으로 비게 된 팀은 그 시각에 바로 다음 지점으로 떠난다.
    runDelegations(state, due.arriveAt);
  }
  runDelegations(state);
  return arrivals;
}

// ── 표시용 ────────────────────────────────────────────────────────────────

/** 초 → `m:ss` 또는 `h:mm:ss`. */
export function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** 지금 행군이 지나고 있는 위치(칸 좌표, 소수). */
export function marchPosition(state: GameState, march: MarchState): { x: number; y: number; progress: number } {
  const now = nowSec(state);
  const path = march.path;
  const total = Math.max(1, march.arriveAt - march.departAt);
  const progress = Math.min(1, Math.max(0, (now - march.departAt) / total));
  const tileOf = (i: number) => state.tiles[path[i].index];
  if (path.length === 0) {
    const t = state.tiles[march.to];
    return { x: t.x, y: t.y, progress };
  }
  if (now <= path[0].at) return { x: tileOf(0).x, y: tileOf(0).y, progress };
  for (let i = 1; i < path.length; i += 1) {
    if (now <= path[i].at) {
      const a = tileOf(i - 1);
      const b = tileOf(i);
      const span = Math.max(1e-6, path[i].at - path[i - 1].at);
      const f = (now - path[i - 1].at) / span;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, progress };
    }
  }
  const last = tileOf(path.length - 1);
  return { x: last.x, y: last.y, progress };
}

export const MARCH_KIND_LABEL: Record<MarchKind, string> = {
  attack: '출정',
  claim: '점령 출정',
  return: '귀환',
  transfer: '주둔 이동',
  recall: '소환',
  station: '주둔 이동',
};

export function marchSpeedOptions(): number[] {
  return specs.territory.march.speedOptions;
}
