import { specs } from '../spec';
import { advanceTime, canClaim, chooseStart, createGame } from './game';
import { startAttackMarch, startClaimMarch } from './march';
import { econ } from './economy';
import { tileGuards, tileLevel } from './territory';

/** 봇이 영토 레벨을 얼마나 꺼리는가(점수 = 유적까지 거리×10 + 레벨×이 값). */
export const LEVEL_WEIGHT = 6;
import { neighbors } from './mapgen';
import {
  canBuild,
  canRecruit,
  deploySquad,
  recruitSlotsFree,
  recruitSoldiers,
  startConstruction,
  squadCap,
} from './management';
import { buildRuin, canBuildRuin, rankings, ruinsOf } from './victory';
import { canHeal, hospitalLevel, hospitalOf, startHeal } from './hospital';
import { ensureGovernanceOffer, proclaimPolicy } from './governance';
import { canResearchPolicy, startPolicyResearch } from './policy-research';
import type { GameState, MatchResult } from './types';

/**
 * 자동 플레이 봇(밸런스 시뮬레이션용, UI 와 무관한 순수 core 코드).
 *
 * 전략(단순·결정론): ① 유적에 가장 가까운 시작 후보를 고른다 ② 가진 유적을 계속 올린다
 * ③ 가장 가까운 유적 쪽으로 영지를 넓히고(무주지는 확장, 적 영지는 공격) ④ 군영·병력을 보충한다.
 * `skill` 은 한 단계에 쓰는 행동 수(0 이면 아무것도 하지 않는 '방치' 플레이).
 */

export interface AutoplayOptions {
  difficultyId: string;
  seed: number;
  /** 게임 시간(시간). 기본은 대전 1년(계절 2일 × 4 = 192시간)으로 겨울 결산까지 간다 */
  hours?: number;
  stepMinutes?: number;
  /** 한 단계의 확장·공격 시도 수 */
  skill?: number;
}

export interface AutoplayReport {
  difficultyId: string;
  seed: number;
  skill: number;
  outcome: 'victory' | 'defeat' | 'ongoing';
  reason: MatchResult['reason'] | null;
  endedAtMinutes: number;
  playerRank: number;
  factions: number;
  territory: number;
  ruins: number;
  maxRuinLevel: number;
  winnerName: string | null;
}

function dist(state: GameState, a: number, b: number): number {
  const ta = state.tiles[a];
  const tb = state.tiles[b];
  return Math.abs(ta.x - tb.x) + Math.abs(ta.y - tb.y);
}

function pickStart(state: GameState): number {
  const ruins = state.victory.ruins.map((r) => r.index);
  let best = state.startCandidates[0];
  let bestD = Infinity;
  for (const c of state.startCandidates) {
    const d = ruins.reduce((m, r) => Math.min(m, dist(state, c, r)), Infinity);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** 플레이어 영지와 맞닿은 칸 중 목표 유적에 가장 가까운 칸 */
function frontierToward(state: GameState): { index: number; enemy: boolean } | null {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const mine = state.tiles.filter((t) => t.owner === state.playerId);
  const targets = state.victory.ruins.filter((r) => state.tiles[r.index].owner !== state.playerId).map((r) => r.index);
  const seen = new Set<number>();
  const armySize = state.army.reduce((n, q) => n + q.count, 0);
  let best: { index: number; enemy: boolean; score: number } | null = null;
  for (const t of mine) {
    for (const nb of neighbors(t.index, width, height)) {
      if (seen.has(nb)) continue;
      seen.add(nb);
      const tile = state.tiles[nb];
      if (tile.owner === state.playerId) continue;
      const enemy = tile.owner !== null;
      if (!enemy && !canClaim(state, nb).ok) continue;
      // 영토 레벨: 토착 수비군이 부대보다 많으면 건너뛴다(사람처럼 약한 땅부터).
      const guards = enemy ? null : tileGuards(state, nb);
      if (guards && guards.count > armySize) continue;
      if (enemy && tile.protectionUntil > state.clockMinutes) continue;
      const toRuin = targets.reduce((m, r) => Math.min(m, dist(state, nb, r)), 999);
      const score = toRuin * 10 + tileLevel(state, nb) * LEVEL_WEIGHT + (enemy ? 25 : 0) - (tile.structure === 'ruin' ? 1000 : 0) - (tile.plot ? tile.plot.level * 3 : 0) + (tile.beast ? 15 : 0);
      if (!best || score < best.score) best = { index: nb, enemy, score };
    }
  }
  return best ? { index: best.index, enemy: best.enemy } : null;
}

function strengthenArmy(state: GameState): void {
  const barracks = state.buildings.find((b) => b.id === 'barracks');
  if (barracks && barracks.level < 1 && canBuild(state, 'barracks').ok) startConstruction(state, 'barracks');
  const recruits = Math.min(4, recruitSlotsFree(state));
  if (recruits > 0 && canRecruit(state, 'long_spear', recruits).ok && state.resources.food > econ(400)) recruitSoldiers(state, 'long_spear', recruits);
  const reserve = state.reserve.find((s) => s.soldierId === 'long_spear');
  if (reserve && reserve.count > 0) {
    const squad = state.army.find((s) => s.soldierId === 'long_spear');
    const room = squadCap(state) - (squad?.count ?? 0);
    if (room > 0) deploySquad(state, 'long_spear', Math.min(room, reserve.count));
  }
  for (const id of ['capital', 'warehouse', 'barn']) {
    if (canBuild(state, id).ok && state.resources.wood > econ(900)) startConstruction(state, id);
  }
  // 병원: 군영 다음으로 짓고, 부상병은 식량이 넉넉할 때 치료한다.
  if (hospitalLevel(state) < 1 && (barracks?.level ?? 0) >= 1 && canBuild(state, 'hospital').ok && state.resources.wood > econ(900)) {
    startConstruction(state, 'hospital');
  }
  for (const stack of [...hospitalOf(state).wounded]) {
    const count = Math.min(specs.management.hospital.batchMax, stack.count);
    if (state.resources.food > econ(400) && canHeal(state, stack.soldierId, stack.level, count).ok) startHeal(state, stack.soldierId, stack.level, count);
  }
  // 내정: 열린 정책 칸이 있으면 첫 후보를 반포한다.
  const offer = ensureGovernanceOffer(state);
  if (offer.length > 0) proclaimPolicy(state, offer[0]);
  // 관청: 반포한 정책이 생기면 짓고(레벨은 거점을 따라 올린다), 연구할 수 있는 첫 정책을 연구한다.
  const enacted = (state.governance?.slots ?? []).filter((id): id is string => !!id);
  if (enacted.length > 0 && canBuild(state, 'research').ok && state.resources.wood > econ(900)) startConstruction(state, 'research');
  const next = enacted.find((id) => canResearchPolicy(state, id).ok);
  if (next) startPolicyResearch(state, next);
}

export function autoplayStep(state: GameState, skill: number): void {
  if (state.phase !== 'playing' || skill <= 0) return;
  // ② 유적 건설(높은 레벨부터)
  // 한 곳에 집중한다(가장 높은 유적), 남는 자원이 넉넉하면 두 번째 유적도 올린다.
  const owned = ruinsOf(state, state.playerId).sort((a, b) => b.level - a.level || a.index - b.index);
  owned.slice(0, state.resources.wood > econ(1500) ? 2 : 1).forEach((ruin) => {
    if (canBuildRuin(state, ruin.index).ok) buildRuin(state, ruin.index);
  });
  // ④ 병력
  strengthenArmy(state);
  // ③ 확장·공격: v7 부터 빈 땅 점령도 행군이라, 모든 팀이 돌아와 있을 때 한 곳씩 함께 보낸다.
  if (state.marches.some((m) => m.usesArmy)) return;
  const next = frontierToward(state);
  if (!next) return;
  if (next.enemy) {
    const armySize = state.army.reduce((s, q) => s + q.count, 0);
    if (armySize < 4) return;
    startAttackMarch(state, next.index);
  } else {
    startClaimMarch(state, next.index);
  }
}

/** 대전 1년(봄~겨울) 길이(시간). */
export const SPEC_CALENDAR_HOURS = (specs.victory.calendar.minutesPerSeason * specs.victory.calendar.order.length) / 60;

export function autoplay(opts: AutoplayOptions): { state: GameState; report: AutoplayReport } {
  const hours = opts.hours ?? SPEC_CALENDAR_HOURS;
  const step = opts.stepMinutes ?? 10;
  const skill = opts.skill ?? 3;
  const state = createGame(opts.difficultyId, opts.seed);
  chooseStart(state, pickStart(state));
  const end = hours * 60;
  while (state.clockMinutes < end && state.phase === 'playing') {
    autoplayStep(state, skill);
    advanceTime(state, step);
  }
  const result = state.victory.result;
  const mine = rankings(state).find((r) => r.factionId === state.playerId);
  return {
    state,
    report: {
      difficultyId: opts.difficultyId,
      seed: opts.seed,
      skill,
      outcome: result ? result.outcome : 'ongoing',
      reason: result?.reason ?? null,
      endedAtMinutes: state.clockMinutes,
      playerRank: result?.playerRank ?? rankings(state).findIndex((r) => r.factionId === state.playerId) + 1,
      factions: state.factions.length,
      territory: mine?.territory ?? 0,
      ruins: mine?.ruins ?? 0,
      maxRuinLevel: mine?.maxRuinLevel ?? 0,
      winnerName: result?.winnerName ?? null,
    },
  };
}

/** 리포트 표 한 줄(마크다운) */
export function reportRow(r: AutoplayReport): string {
  // 경과 시간: 8일 대전이라 'n일 hh:mm' 로 적는다.
  const d = Math.floor(r.endedAtMinutes / 1440);
  const h = Math.floor((r.endedAtMinutes % 1440) / 60);
  const m = r.endedAtMinutes % 60;
  return `| ${r.difficultyId} | ${r.seed} | ${r.skill} | ${r.outcome === 'victory' ? '승리' : r.outcome === 'defeat' ? '패배' : '진행 중'} | ${r.reason ?? '—'} | ${d}일 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} | ${r.playerRank}/${r.factions} | ${r.territory} | ${r.ruins} | ${r.maxRuinLevel} | ${r.winnerName ?? '—'} |`;
}

