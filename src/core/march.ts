import { specs, soldierById } from '../spec';
import { attackTile } from './combat';
import { nextJointArrival, resolveJointArrival } from './joint-attack';
import { canClaim, claimTile } from './game';
import { rewardText } from './treasure';
import { neighbors } from './mapgen';
import { allyStepSpeedMul } from './embassy';
import { teamRoomReason } from './tile-teams';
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
import type { BattleReport, GameState, MarchKind, MarchRecord, MarchState, MarchWaypoint, TroopStack } from './types';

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

export function armySecondsPerTile(state: GameState): number {
  return secondsPerTileFor(state.army.filter((s) => s.count > 0).map((s) => s.soldierId));
}

/** 출전 부대가 행군 중인가(공격·귀환·이동). */
export function armyAway(state: GameState): boolean {
  return state.marches.some((m) => m.usesArmy);
}

/** 주둔 칸으로 쓸 수 있는가: 내 땅이고 본성이 아닌 칸. */
function validStation(state: GameState, index: number | null | undefined): index is number {
  return typeof index === 'number' && state.tiles[index]?.owner === state.playerId && index !== capitalIndex(state);
}

/** 출전 부대가 지금 서 있는 칸: 주둔 칸, 없으면 본성. 다음 출정은 여기서 떠난다. */
export function armyBase(state: GameState): number {
  return validStation(state, state.armyAt) ? state.armyAt : capitalIndex(state);
}

/** 출전 부대가 본성 밖 칸에 주둔 중인가(행군 중이면 false). */
export function armyGarrisoned(state: GameState): boolean {
  return !armyAway(state) && validStation(state, state.armyAt) && state.army.some((s) => s.count > 0);
}

/** 주둔 칸 index 에 출전 부대가 머물고 있는가. */
export function isArmyStationedAt(state: GameState, index: number): boolean {
  return armyGarrisoned(state) && state.armyAt === index;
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
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    for (const nb of neighbors(cur, width, height)) {
      if (dist[nb] !== -1 || !passableIndex(state, nb)) continue;
      dist[nb] = dist[cur] + 1;
      prev[nb] = cur;
      queue[tail++] = nb;
    }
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
  const link = baseLinkSpeedMul();
  /** baseEnd ↔ post 구간 배율 */
  const segmentMul = (post: number) => {
    const levelMul = baseEnd === capital ? outpostSpeedMul(postAt.get(post)) : 1;
    // 초소 → 본성 쪽도 같은 배율(초소 끝이 baseEnd 이고 반대 끝이 본성일 때)
    const other = post === capital ? outpostSpeedMul(postAt.get(baseEnd ?? -1)) : 1;
    return Math.max(link, levelMul, other);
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
      steps.push(spt / (Math.max(fast ? outpostMul : 1, nearMul) * allyStepSpeedMul(state, path[i])));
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

function adjacentToMine(state: GameState, index: number): boolean {
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  return neighbors(index, mvpWidth, mvpHeight).some((nb) => state.tiles[nb]?.owner === state.playerId);
}

/** 적 영지로 출전 부대를 보낼 수 있는가(도착 시 전투). */
export function canMarchAttack(state: GameState, index: number): MarchCheck {
  const tile = state.tiles[index];
  const capital = capitalIndex(state);
  if (!tile) return { ok: false, reason: '없는 타일', plan: null };
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (capital < 0) return { ok: false, reason: '거점이 없습니다', plan: null };
  if (tile.owner === null || tile.owner === state.playerId) return { ok: false, reason: '적 영지가 아닙니다', plan: null };
  if (tile.protectionUntil > state.clockMinutes) return { ok: false, reason: '휴전 중', plan: null };
  if (state.army.every((s) => s.count <= 0)) return { ok: false, reason: '출전 부대 없음', plan: null };
  if (armyAway(state)) return { ok: false, reason: '부대가 행군 중', plan: null };
  if (!adjacentToMine(state, index)) return { ok: false, reason: '내 영지와 맞닿아 있지 않음', plan: null };
  const full = teamRoomReason(state, index, 'attack');
  if (full) return { ok: false, reason: full, plan: null };
  const plan = planRoute(state, armyBase(state), index, armySecondsPerTile(state));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startAttackMarch(state: GameState, index: number): MarchCheck & { march: MarchState | null } {
  const check = canMarchAttack(state, index);
  if (!check.ok || !check.plan) return { ...check, march: null };
  const march = pushMarch(state, 'attack', check.plan, nowSec(state), true, []);
  const tile = state.tiles[index];
  state.armyAt = null;
  state.log.push({
    at: state.clockMinutes,
    text: `부대가 ${fromText(state, check.plan.from)}(${tile.x},${tile.y})로 출정했습니다 — ${check.plan.tiles}칸 · ${fmtDuration(check.plan.seconds)}${check.plan.via !== null ? ' · 초소 경유' : ''}.`,
    kind: 'battle',
  });
  return { ...check, march };
}

/** 빈 땅으로 출전 부대를 보낼 수 있는가(도착하면 점령: 수비군·야수가 있으면 전투). */
export function canMarchClaim(state: GameState, index: number): MarchCheck {
  const tile = state.tiles[index];
  const capital = capitalIndex(state);
  if (!tile) return { ok: false, reason: '없는 타일', plan: null };
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (capital < 0) return { ok: false, reason: '거점이 없습니다', plan: null };
  const claim = canClaim(state, index);
  if (!claim.ok) return { ok: false, reason: claim.reason, plan: null };
  if (state.army.every((s) => s.count <= 0)) return { ok: false, reason: '출전 부대 없음', plan: null };
  if (armyAway(state)) return { ok: false, reason: '부대가 행군 중', plan: null };
  const full = teamRoomReason(state, index, 'attack');
  if (full) return { ok: false, reason: full, plan: null };
  const plan = planRoute(state, armyBase(state), index, armySecondsPerTile(state));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startClaimMarch(state: GameState, index: number): MarchCheck & { march: MarchState | null } {
  const check = canMarchClaim(state, index);
  if (!check.ok || !check.plan) return { ...check, march: null };
  const march = pushMarch(state, 'claim', check.plan, nowSec(state), true, []);
  const tile = state.tiles[index];
  state.armyAt = null;
  state.log.push({
    at: state.clockMinutes,
    text: `부대가 ${fromText(state, check.plan.from)}(${tile.x},${tile.y}) 점령에 나섰습니다 — ${check.plan.tiles}칸 · ${fmtDuration(check.plan.seconds)}.`,
    kind: 'capture',
  });
  return { ...check, march };
}

function fromText(state: GameState, from: number): string {
  if (from === capitalIndex(state)) return '';
  const t = state.tiles[from];
  return t ? `주둔지 (${t.x},${t.y})에서 ` : '';
}

// ── 주둔 부대 이동·귀환 ───────────────────────────────────────────────────

/** 출전 부대를 다른 내 땅으로 옮겨 주둔시킬 수 있는가(본성으로 가는 것은 canReturnArmy). */
export function canStationMarch(state: GameState, index: number): MarchCheck {
  const tile = state.tiles[index];
  if (!tile) return { ok: false, reason: '없는 타일', plan: null };
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (capitalIndex(state) < 0) return { ok: false, reason: '거점이 없습니다', plan: null };
  if (!validStation(state, index)) return { ok: false, reason: '본성이 아닌 내 영토로만 옮깁니다', plan: null };
  if (state.army.every((s) => s.count <= 0)) return { ok: false, reason: '출전 부대 없음', plan: null };
  if (armyAway(state)) return { ok: false, reason: '부대가 행군 중', plan: null };
  if (armyBase(state) === index) return { ok: false, reason: '이미 이곳에 주둔 중', plan: null };
  const full = teamRoomReason(state, index, 'defense');
  if (full) return { ok: false, reason: full, plan: null };
  const plan = planRoute(state, armyBase(state), index, armySecondsPerTile(state));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startStationMarch(state: GameState, index: number): MarchCheck & { march: MarchState | null } {
  const check = canStationMarch(state, index);
  if (!check.ok || !check.plan) return { ...check, march: null };
  const march = pushMarch(state, 'station', check.plan, nowSec(state), true, []);
  const tile = state.tiles[index];
  state.armyAt = null;
  state.log.push({
    at: state.clockMinutes,
    text: `부대가 ${fromText(state, check.plan.from)}(${tile.x},${tile.y})로 이동합니다 — ${check.plan.tiles}칸 · ${fmtDuration(check.plan.seconds)}.`,
    kind: 'info',
  });
  return { ...check, march };
}

/** 주둔지에서 바로 출정할 수 있는 맞닿은 칸(공격할 적 영지·점령할 빈 땅). 주둔 중이 아니면 빈 배열. */
export function sortieTargets(state: GameState): number[] {
  if (!armyGarrisoned(state)) return [];
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  return neighbors(armyBase(state), mvpWidth, mvpHeight).filter((nb) => {
    const tile = state.tiles[nb];
    if (!tile || tile.owner === state.playerId) return false;
    return tile.owner !== null ? canMarchAttack(state, nb).ok : canMarchClaim(state, nb).ok;
  });
}

/** 주둔 중인 출전 부대를 본성으로 돌려보낼 수 있는가. */
export function canReturnArmy(state: GameState): MarchCheck {
  const capital = capitalIndex(state);
  if (state.phase !== 'playing') return { ok: false, reason: '대전 중이 아닙니다', plan: null };
  if (capital < 0) return { ok: false, reason: '거점이 없습니다', plan: null };
  if (armyAway(state)) return { ok: false, reason: '부대가 행군 중', plan: null };
  if (!armyGarrisoned(state)) return { ok: false, reason: '부대가 이미 본성에 있습니다', plan: null };
  const plan = planRoute(state, armyBase(state), capital, armySecondsPerTile(state));
  if (!plan.ok) return { ok: false, reason: plan.reason, plan };
  return { ok: true, reason: null, plan };
}

export function startReturnArmy(state: GameState): MarchCheck & { march: MarchState | null } {
  const check = canReturnArmy(state);
  if (!check.ok || !check.plan) return { ...check, march: null };
  const march = pushMarch(state, 'return', check.plan, nowSec(state), true, []);
  state.armyAt = null;
  state.log.push({ at: state.clockMinutes, text: `주둔 부대가 본성으로 돌아갑니다 — ${fmtDuration(check.plan.seconds)}.`, kind: 'info' });
  return { ...check, march };
}

/**
 * 주둔지를 잃었으면(적에게 빼앗김 등) 출전 부대를 그 칸에서 본성으로 물러나게 한다.
 * 돌아갈 길이 없으면 곧장 본성에 있는 것으로 둔다.
 */
function checkStation(state: GameState): void {
  const at = state.armyAt;
  if (at === null || at === undefined) return;
  if (validStation(state, at) && !armyAway(state)) return;
  state.armyAt = null;
  if (armyAway(state) || state.phase !== 'playing' || state.army.every((s) => s.count <= 0)) return;
  const capital = capitalIndex(state);
  const plan = capital >= 0 && at !== capital ? planRoute(state, at, capital, armySecondsPerTile(state)) : null;
  const tile = state.tiles[at];
  if (plan?.ok) pushMarch(state, 'return', plan, nowSec(state), true, []);
  state.log.push({ at: state.clockMinutes, text: `주둔지 (${tile?.x ?? 0},${tile?.y ?? 0})를 잃어 부대가 본성으로 물러납니다.`, kind: 'battle' });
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

function sendBack(state: GameState, march: MarchState, kind: MarchKind, usesArmy: boolean, troops: TroopStack[]): void {
  const capital = capitalIndex(state);
  if (capital < 0) {
    if (!usesArmy) returnToReserve(state, troops);
    return;
  }
  const spt = usesArmy ? armySecondsPerTile(state) : secondsPerTileFor(troops.map((s) => s.soldierId));
  const plan = planRoute(state, march.to, capital, spt);
  if (!plan.ok) {
    // 돌아갈 길이 없으면 바로 합류시킨다(지형은 바뀌지 않으므로 사실상 일어나지 않는다).
    if (!usesArmy) returnToReserve(state, troops);
    return;
  }
  pushMarch(state, kind, plan, march.arriveAt, usesArmy, troops);
}

/** 공격·점령 행군 도착 뒤: 점령했으면 그 칸에 주둔, 아니면(패배·취소) 본성으로 귀환. */
function settleArmy(state: GameState, due: MarchState, captured: boolean, where: string): void {
  const alive = state.army.some((s) => s.count > 0);
  if (captured && alive && validStation(state, due.to)) {
    state.armyAt = due.to;
    state.log.push({ at: state.clockMinutes, text: `부대가 ${where}에 남아 주둔합니다.`, kind: 'info' });
    return;
  }
  state.armyAt = null;
  if (alive && state.phase === 'playing') sendBack(state, due, 'return', true, []);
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
    state.marches = state.marches.filter((m) => m !== due);
    const tile = state.tiles[due.to];
    const where = `(${tile?.x ?? 0},${tile?.y ?? 0})`;
    let report: BattleReport | null = null;
    if (due.kind === 'attack') {
      const result = attackTile(state, due.to);
      report = result.report;
      if (!result.ok) {
        record(state, due, `${where} 도착 — 공격 취소: ${result.reason ?? ''}`);
        state.log.push({ at: state.clockMinutes, text: `${where}에 도착했지만 공격하지 못했습니다: ${result.reason ?? ''}`, kind: 'battle' });
      } else {
        record(state, due, `${where} ${result.captured ? '점령 · 주둔' : '공격 실패'}`, { won: !!report?.won, captured: result.captured });
      }
      settleArmy(state, due, result.ok && result.captured, where);
    } else if (due.kind === 'claim') {
      let captured = false;
      const check = canClaim(state, due.to);
      if (!check.ok) {
        record(state, due, `${where} 도착 — 점령 취소: ${check.reason ?? ''}`);
        state.log.push({ at: state.clockMinutes, text: `${where}에 도착했지만 점령하지 못했습니다: ${check.reason ?? ''}`, kind: 'capture' });
      } else {
        const result = claimTile(state, due.to);
        report = result.report;
        if (report) state.lastReport = report;
        const bonus = result.chest ? ` · ${result.chest.name}: ${rewardText(result.chest.rewards)}` : '';
        record(state, due, `${where} ${result.claimed ? `점령 · 주둔${bonus}` : '점령 실패'}`, { won: report ? report.won : result.claimed, captured: result.claimed });
        captured = result.claimed;
      }
      settleArmy(state, due, captured, where);
    } else if (due.kind === 'station') {
      if (validStation(state, due.to) && state.army.some((s) => s.count > 0)) {
        state.armyAt = due.to;
        record(state, due, `${where}에 부대가 주둔합니다`);
        state.log.push({ at: state.clockMinutes, text: `부대가 ${where}에 도착해 주둔합니다.`, kind: 'info' });
      } else {
        record(state, due, `${where}을(를) 잃어 부대가 돌아갑니다`);
        if (state.army.some((s) => s.count > 0) && state.phase === 'playing') sendBack(state, due, 'return', true, []);
      }
    } else if (due.kind === 'return') {
      state.armyAt = null;
      record(state, due, '부대가 본성으로 돌아왔습니다');
      state.log.push({ at: state.clockMinutes, text: '출정 부대가 본성으로 돌아왔습니다.', kind: 'info' });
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
  }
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
