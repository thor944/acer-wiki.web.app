import { specs } from '../spec';
import type { SeasonKey } from '../spec/types';
import { aiElapsed } from './pace';
import { checkSoleVictory } from './diplomacy';
import { hashSeed, mulberry32, shuffle, type Rng } from './rng';
import type {
  Faction,
  GameState,
  MatchResult,
  RankingRow,
  RuinState,
  Tile,
  VictoryReason,
  VictoryState,
} from './types';
import { econCost } from './economy';

/**
 * M5 승리·패배 조건 (나무위키 §7.2 유적 건설 · §7.3 최후 혈전, 수치는 victory.json).
 *
 * - 대전 달력: 계절 하나 = calendar.minutesPerSeason 분. 1년(봄~겨울)이 한 대전이다.
 * - 유적: 무주 유적을 차지하면 Lv.startLevel, 남의 유적을 빼앗으면 레벨 -recaptureLevelLoss.
 *   플레이어는 자원·시간으로 한 단계씩 건설하고, AI 는 시간이 지나면 자란다.
 * - 즉시 승리: 유적 Lv.winLevel 선점 / Lv.tripleLevel 이상 유적 tripleCount 개 / 다른 맹주 거점 전부 함락.
 * - 겨울 진입: 유적을 가진 세력이 하나뿐이면 그 세력 승리.
 * - 겨울 종료: 결산(유적 최고 레벨 → 유적 레벨 합 → 영지 순) 1위가 승리.
 * - 플레이어 거점 함락: 즉시 패배.
 * 결과는 `state.victory.result` 에 남고 `state.phase` 가 victory/defeat 가 된다.
 */

const V = () => specs.victory;

/* ── 대전 달력 ── */

export interface MatchCalendar {
  season: SeasonKey;
  /** 0(봄)~3(겨울) */
  index: number;
  year: number;
  seasonStartsAt: number;
  seasonEndsAt: number;
  /** 올해 겨울 시작 시각 */
  winterStartsAt: number;
  /** 올해 결산(겨울 끝) 시각 */
  settlementAt: number;
}

export function matchCalendar(minutes: number): MatchCalendar {
  const len = V().calendar.minutesPerSeason;
  const order = V().calendar.order;
  const m = Math.max(0, Math.floor(minutes));
  const absolute = Math.floor(m / len);
  const index = absolute % order.length;
  const year = Math.floor(absolute / order.length) + 1;
  const yearStart = (year - 1) * len * order.length;
  return {
    season: order[index],
    index,
    year,
    seasonStartsAt: absolute * len,
    seasonEndsAt: (absolute + 1) * len,
    winterStartsAt: yearStart + order.indexOf('winter') * len,
    settlementAt: yearStart + order.length * len,
  };
}

/* ── 생성·초기화 ── */

/** 맵에 유적이 너무 적으면 빈 평지에 유적을 더 세운다(결정론적). */
export function ensureMinRuins(tiles: Tile[], seed: number, avoid: Set<number>, min = V().ruins.minRuins): void {
  const have = tiles.filter((t) => t.structure === 'ruin').length;
  if (have >= min) return;
  const rng = mulberry32(hashSeed(`ruins:${seed}`));
  const pool = shuffle(
    rng,
    tiles.filter(
      (t) => t.terrain === 'plain' && !t.structure && !t.plot && !t.beast && t.owner === null && !avoid.has(t.index),
    ),
  );
  for (const tile of pool.slice(0, min - have)) tile.structure = 'ruin';
}

export function initVictoryState(tiles: Tile[], startedAt = 0): VictoryState {
  return {
    startedAt,
    ruins: tiles
      .filter((t) => t.structure === 'ruin')
      .map((t) => ({ index: t.index, level: V().ruins.startLevel, owner: t.owner, buildEndsAt: null, progress: 0 })),
    winterCheckedYear: 0,
    result: null,
    battlesWon: 0,
  };
}

/** 대형 세력이 맹주, 나머지는 거점이 가장 가까운 맹주의 연맹원. 맹주가 없으면 가장 큰 세력이 맹주다. */
export function assignAlliances(factions: Faction[], tiles: Tile[]): void {
  const ai = factions.filter((f) => f.kind === 'ai');
  let leaders = ai.filter((f) => f.size === V().finalBattle.leaderSize);
  if (leaders.length === 0 && ai.length > 0) leaders = [ai[ai.length - 1]];
  for (const f of factions) {
    if (f.kind !== 'ai') {
      f.leaderId = null;
      continue;
    }
    if (leaders.includes(f)) {
      f.leaderId = f.id;
      continue;
    }
    const home = tiles[f.capital];
    let best: Faction | null = null;
    let bestDist = Infinity;
    for (const leader of leaders) {
      const c = tiles[leader.capital];
      const d = home && c ? Math.abs(home.x - c.x) + Math.abs(home.y - c.y) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = leader;
      }
    }
    f.leaderId = best?.id ?? null;
  }
}

export function isLeader(faction: Faction | undefined | null): boolean {
  return !!faction && faction.kind === 'ai' && faction.leaderId === faction.id;
}

export function leaders(state: GameState): Faction[] {
  return state.factions.filter(isLeader);
}

/** 맹주 거점이 아직 맹주 손에 있는가 */
export function leaderStanding(state: GameState, leader: Faction): boolean {
  return state.tiles[leader.capital]?.owner === leader.id;
}

/* ── 유적 조회·건설 ── */

export function ruinAt(state: GameState, index: number): RuinState | null {
  return state.victory.ruins.find((r) => r.index === index) ?? null;
}

export function ruinsOf(state: GameState, factionId: string): RuinState[] {
  return state.victory.ruins.filter((r) => state.tiles[r.index]?.owner === factionId);
}

export function ruinBuildCost(level: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [res, [base, per]] of Object.entries(V().ruins.build.cost)) out[res] = Math.round(base + per * level);
  return econCost(out);
}

/** 건설 시간(분). 난이도가 높을수록 오래 걸린다(`build.timeByDifficulty`). */
export function ruinBuildMinutes(level: number, difficultyId?: string): number {
  const b = V().ruins.build;
  return Math.round((b.baseMinutes + b.minutesPerLevel * level) * (b.timeByDifficulty?.[difficultyId ?? ''] ?? 1));
}

export interface RuinBuildCheck {
  ok: boolean;
  reason: string | null;
  cost: Record<string, number>;
  minutes: number;
}

export function canBuildRuin(state: GameState, index: number): RuinBuildCheck {
  const ruin = ruinAt(state, index);
  const level = ruin?.level ?? 0;
  const cost = ruinBuildCost(level);
  const minutes = ruinBuildMinutes(level, state.difficultyId);
  const fail = (reason: string): RuinBuildCheck => ({ ok: false, reason, cost, minutes });
  if (!ruin) return fail('유적이 아닙니다');
  if (state.phase !== 'playing') return fail('대전이 끝났습니다');
  if (state.tiles[index]?.owner !== state.playerId) return fail('내 유적이 아닙니다');
  if (ruin.buildEndsAt !== null) return fail('건설 중입니다');
  if (ruin.level >= V().ruins.maxLevel) return fail('최고 레벨입니다');
  for (const [res, amount] of Object.entries(cost)) {
    if ((state.resources[res as keyof typeof state.resources] ?? 0) < amount) return fail('자원 부족');
  }
  return { ok: true, reason: null, cost, minutes };
}

export function buildRuin(state: GameState, index: number): RuinBuildCheck {
  const check = canBuildRuin(state, index);
  if (!check.ok) return check;
  const ruin = ruinAt(state, index) as RuinState;
  for (const [res, amount] of Object.entries(check.cost)) {
    const key = res as keyof typeof state.resources;
    state.resources[key] -= amount;
  }
  ruin.buildEndsAt = state.clockMinutes + check.minutes;
  state.log.push({
    at: state.clockMinutes,
    text: `유적 (${state.tiles[index].x},${state.tiles[index].y}) Lv.${ruin.level + 1} 건설을 시작했습니다 (${check.minutes}분).`,
    kind: 'info',
  });
  return check;
}

/* ── 순위·결과 ── */

export function rankings(state: GameState): RankingRow[] {
  const territory = new Map<string, number>();
  for (const t of state.tiles) if (t.owner) territory.set(t.owner, (territory.get(t.owner) ?? 0) + 1);
  const rows: RankingRow[] = state.factions.map((f) => {
    const owned = ruinsOf(state, f.id);
    return {
      factionId: f.id,
      name: f.name,
      maxRuinLevel: owned.reduce((m, r) => Math.max(m, r.level), 0),
      totalRuinLevel: owned.reduce((s, r) => s + r.level, 0),
      ruins: owned.length,
      territory: territory.get(f.id) ?? 0,
      eliminated: (territory.get(f.id) ?? 0) === 0 || !!f.eliminatedAt,
    };
  });
  const order = V().victory.settlementOrder;
  rows.sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    for (const key of order) {
      const diff = b[key] - a[key];
      if (diff !== 0) return diff;
    }
    // 완전 동률이면 플레이어 우선, 그다음 id 순(결정론)
    if (a.factionId === state.playerId) return -1;
    if (b.factionId === state.playerId) return 1;
    return a.factionId.localeCompare(b.factionId);
  });
  return rows;
}

export const VICTORY_REASON_TEXT: Record<VictoryReason, string> = {
  ruinMaxLevel: '유적 Lv.20 선점',
  ruinTriple: 'Lv.12 이상 유적 3개 보유',
  winterSoleHolder: '겨울 진입 시 유일한 유적 보유',
  winterSettlement: '겨울 결산',
  finalBattle: '최후 혈전 — 모든 맹주 거점 함락',
  capitalLost: '거점 함락',
};

function finish(state: GameState, winnerId: string, reason: VictoryReason): MatchResult {
  const rows = rankings(state);
  // 승자를 1위로 올린다(즉시 승리는 결산 순서와 다를 수 있다)
  const wi = rows.findIndex((r) => r.factionId === winnerId);
  if (wi > 0) rows.unshift(...rows.splice(wi, 1));
  const playerRank = rows.findIndex((r) => r.factionId === state.playerId) + 1;
  const mine = rows.find((r) => r.factionId === state.playerId);
  const allLeaders = leaders(state);
  const winner = state.factions.find((f) => f.id === winnerId);
  const outcome = winnerId === state.playerId ? 'victory' : 'defeat';
  const result: MatchResult = {
    outcome,
    reason,
    winnerId,
    winnerName: winner?.name ?? winnerId,
    at: state.clockMinutes,
    playerRank: playerRank || rows.length,
    rankings: rows,
    summary: {
      territory: mine?.territory ?? 0,
      ruins: mine?.ruins ?? 0,
      maxRuinLevel: mine?.maxRuinLevel ?? 0,
      leadersDefeated: allLeaders.filter((l) => state.tiles[l.capital]?.owner === state.playerId).length,
      leadersTotal: allLeaders.length,
      battlesWon: state.victory.battlesWon,
      defensesWon: state.invasion.records.filter((r) => r.won).length,
    },
  };
  state.victory.result = result;
  state.phase = outcome;
  state.log.push({
    at: state.clockMinutes,
    text:
      outcome === 'victory'
        ? `대전 승리! (${VICTORY_REASON_TEXT[reason]})`
        : `대전 패배 — ${result.winnerName} 승리 (${VICTORY_REASON_TEXT[reason]}). 최종 ${result.playerRank}위.`,
    kind: outcome === 'victory' ? 'capture' : 'error',
  });
  return result;
}

/* ── 틱 ── */

function factionById(state: GameState, id: string | null): Faction | undefined {
  return id ? state.factions.find((f) => f.id === id) : undefined;
}

/** 소유가 바뀐 유적에 재점령 규칙을 적용하고, 건설을 취소한다. */
function syncRuinOwners(state: GameState): void {
  const r = V().ruins;
  for (const ruin of state.victory.ruins) {
    const owner = state.tiles[ruin.index]?.owner ?? null;
    if (owner === ruin.owner) continue;
    if (ruin.owner !== null && owner !== null) ruin.level = Math.max(1, ruin.level - r.recaptureLevelLoss);
    ruin.owner = owner;
    ruin.buildEndsAt = null;
    ruin.progress = 0;
    if (owner === state.playerId) {
      const t = state.tiles[ruin.index];
      state.log.push({ at: state.clockMinutes, text: `유적 (${t.x},${t.y})을(를) 차지했습니다 (Lv.${ruin.level}).`, kind: 'capture' });
    }
  }
}

function completeRuinBuilds(state: GameState): void {
  for (const ruin of state.victory.ruins) {
    if (ruin.buildEndsAt === null || ruin.buildEndsAt > state.clockMinutes) continue;
    ruin.buildEndsAt = null;
    ruin.level = Math.min(V().ruins.maxLevel, ruin.level + 1);
    const t = state.tiles[ruin.index];
    state.log.push({ at: state.clockMinutes, text: `유적 (${t.x},${t.y})이(가) Lv.${ruin.level}이 되었습니다.`, kind: 'info' });
  }
}

function tickRng(state: GameState, salt: string): Rng {
  return mulberry32(hashSeed(`${state.seed}:${state.clockMinutes}:${salt}`));
}

/** AI: 맞닿은 무주 유적 차지 + 보유 유적 성장. */
function aiRuins(state: GameState, minutes: number): void {
  const r = V().ruins;
  const hours = minutes / 60;
  const radius = r.aiClaimRadius;
  // AI 영지 칸을 한 번만 모아 둔다(유적마다 전체 맵을 훑지 않게)
  const aiTiles: { x: number; y: number; owner: string }[] = [];
  const alive = new Set(state.factions.filter((f) => f.kind === 'ai' && !f.eliminatedAt).map((f) => f.id));
  for (const t of state.tiles) if (t.owner && alive.has(t.owner)) aiTiles.push({ x: t.x, y: t.y, owner: t.owner });
  for (const ruin of state.victory.ruins) {
    const tile = state.tiles[ruin.index];
    if (!tile) continue;
    if (tile.owner === null && !tile.beast) {
      let claimer: string | null = null;
      let best = Infinity;
      for (const t of aiTiles) {
        const d = Math.abs(t.x - tile.x) + Math.abs(t.y - tile.y);
        if (d <= radius && (d < best || (d === best && claimer !== null && t.owner < claimer))) {
          best = d;
          claimer = t.owner;
        }
      }
      if (!claimer) continue;
      const rng = tickRng(state, `claim:${ruin.index}`);
      if (rng() < Math.min(1, r.aiClaimChancePerHour * aiElapsed(hours * 60) / 60)) {
        tile.owner = claimer;
        tile.protectionUntil = 0;
      }
      continue;
    }
    const faction = factionById(state, tile.owner);
    if (!faction || faction.kind !== 'ai' || ruin.level >= r.maxLevel) continue;
    ruin.progress += (aiElapsed(hours * 60) / 60) * (r.aiGrowthPerHour[faction.size] ?? 1) * (r.aiGrowthByDifficulty[state.difficultyId] ?? 1);
    while (ruin.progress >= 1 && ruin.level < r.maxLevel) {
      ruin.progress -= 1;
      ruin.level += 1;
    }
  }
}

/** 맹주 거점이 함락되면 그 연맹원은 결산하고 이탈한다(영지는 무주지로). */
function leaderFalls(state: GameState): void {
  if (!V().finalBattle.membersLeaveOnLeaderFall) return;
  for (const leader of leaders(state)) {
    if (leaderStanding(state, leader) || leader.eliminatedAt) continue;
    leader.eliminatedAt = state.clockMinutes;
    const members = state.factions.filter((f) => f.leaderId === leader.id && f.id !== leader.id && !f.eliminatedAt);
    let freed = 0;
    for (const m of members) {
      m.eliminatedAt = state.clockMinutes;
      m.troops = 0;
      m.food = 0;
      for (const t of state.tiles) {
        if (t.owner === m.id) {
          t.owner = null;
          freed += 1;
        }
      }
      state.invasion.threats = state.invasion.threats.filter((th) => th.factionId !== m.id);
    }
    state.invasion.threats = state.invasion.threats.filter((th) => th.factionId !== leader.id);
    state.log.push({
      at: state.clockMinutes,
      text: `맹주 ${leader.name}의 거점이 함락되어 연맹원 ${members.length}곳이 대전에서 이탈했습니다 (영지 ${freed}칸이 무주지가 됨).`,
      kind: 'invasion',
    });
  }
}

/**
 * 단독 승리(외교): 동맹을 포함해 거점을 지킨 다른 세력이 하나라도 남으면 최후 혈전 승리가 아니다.
 * 동맹만 남은 "천하의 주인은 하나" 상태는 embassy.ts diplomacyTick 이 표시한다.
 */
function soleSurvivor(state: GameState): boolean {
  const flags = state.factions.map((f) => ({
    id: f.id,
    alive: f.id === state.playerId || (!f.eliminatedAt && state.tiles[f.capital]?.owner === f.id),
  }));
  return checkSoleVictory(flags, state.playerId, state.diplomacy).victory;
}

/** 즉시 승리 조건 검사. 승자가 있으면 id 와 사유를 돌려준다. */
export function instantWinner(state: GameState): { winnerId: string; reason: VictoryReason } | null {
  const r = V().ruins;
  // 플레이어 → AI 순으로 같은 틱의 동시 달성은 플레이어 우선
  const contenders = [
    ...state.factions.filter((f) => f.id === state.playerId),
    ...state.factions.filter((f) => f.id !== state.playerId && !f.eliminatedAt),
  ];
  for (const f of contenders) {
    const owned = ruinsOf(state, f.id);
    if (owned.some((x) => x.level >= r.winLevel)) return { winnerId: f.id, reason: 'ruinMaxLevel' };
  }
  for (const f of contenders) {
    const owned = ruinsOf(state, f.id);
    if (owned.filter((x) => x.level >= r.tripleLevel).length >= r.tripleCount) return { winnerId: f.id, reason: 'ruinTriple' };
  }
  const allLeaders = leaders(state);
  if (allLeaders.length > 0 && allLeaders.every((l) => state.tiles[l.capital]?.owner === state.playerId) && soleSurvivor(state)) {
    return { winnerId: state.playerId, reason: 'finalBattle' };
  }
  return null;
}

/** advanceTime 끝에 부른다. 대전이 끝나면 결과를 남긴다. */
export function victoryTick(state: GameState, minutes: number): MatchResult | null {
  if (state.victory.result) return state.victory.result;
  if (state.phase === 'choose-start') return null;

  if (state.phase === 'defeat') {
    // 거점 함락(ai.ts 가 phase 를 먼저 바꾼다) — 가장 강한 세력을 승자로 기록한다.
    const top = rankings(state).find((row) => row.factionId !== state.playerId);
    const result = finish(state, top?.factionId ?? state.playerId, 'capitalLost');
    result.outcome = 'defeat';
    state.phase = 'defeat';
    return result;
  }

  syncRuinOwners(state);
  completeRuinBuilds(state);
  aiRuins(state, minutes);
  syncRuinOwners(state);
  leaderFalls(state);

  const instant = instantWinner(state);
  if (instant) return finish(state, instant.winnerId, instant.reason);

  const elapsed = state.clockMinutes - state.victory.startedAt;
  const cal = matchCalendar(elapsed);
  if (V().victory.winterSoleHolder && elapsed >= cal.winterStartsAt && state.victory.winterCheckedYear < cal.year) {
    state.victory.winterCheckedYear = cal.year;
    const holders = new Set(state.victory.ruins.map((x) => state.tiles[x.index]?.owner).filter((o): o is string => !!o));
    if (holders.size === 1) return finish(state, [...holders][0], 'winterSoleHolder');
    state.log.push({ at: state.clockMinutes, text: `겨울이 왔습니다. 유적 보유 세력 ${holders.size}곳 — 겨울이 끝나면 결산합니다.`, kind: 'info' });
  }
  // 겨울이 끝나는 순간(다음 해로 넘어가면 지난해 결산)
  const yearLength = V().calendar.minutesPerSeason * V().calendar.order.length;
  if (elapsed >= yearLength && cal.year > 1) {
    const top = rankings(state)[0];
    return finish(state, top.factionId, 'winterSettlement');
  }
  return null;
}

/** 다음 대전 이정표(HUD·패널 표시용). */
export function nextMilestone(state: GameState): { label: string; at: number; minutesLeft: number } {
  const base = state.victory.startedAt;
  const elapsed = state.clockMinutes - base;
  const cal = matchCalendar(elapsed);
  if (elapsed < cal.winterStartsAt) {
    return { label: '겨울 진입', at: base + cal.winterStartsAt, minutesLeft: cal.winterStartsAt - elapsed };
  }
  return { label: '겨울 결산', at: base + cal.settlementAt, minutesLeft: Math.max(0, cal.settlementAt - elapsed) };
}

/** 대전 달력(시작 시각 보정) */
export function stateCalendar(state: GameState): MatchCalendar {
  return matchCalendar(state.clockMinutes - state.victory.startedAt);
}
