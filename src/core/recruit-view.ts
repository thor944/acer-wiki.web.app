import { specs } from '../spec';
import type { Soldier } from '../spec/types';
import { DRAFT_RULES, barracksUnlockTable, draftPool, ensureDraft, freeRerollsLeft } from './draft';
import {
  buildingDef,
  buildingLevel,
  buildingUnlockLevel,
  capitalLevel,
  canBuild,
  canRecruit,
  recruitCost,
  recruitQueueLimit,
  recruitSlotsFree,
  recruitTimeReductionPct,
  resourceOf,
  soldierReleased,
  pendingTeams,
  squadCap,
  teamRecruitRoom,
  teamSlotFree,
  type Cost,
} from './management';
import { newTeamKey, soldierOfTeam, squadAway, teamKey } from './squads';
import { capitalIndex, castleCellOf, tileLevel, tileLevelTier, yardBuildingIds } from './territory';
import { territoryPointsPerLand, territoryScoreBonus, type TerritoryScoreBonus } from './territory-score';
import type { GameState } from './types';

/**
 * 《9만 에이커》식 모집 화면(병사 모집 탭 · 해제할 병사 선택 · 건물 목록 · 영지 탭)에 쓰는 표시용 계산.
 * 규칙은 바꾸지 않는다: 모집은 `recruitSoldiers`, 해제(3지선다)는 `pickDraft`/`rerollDraft`, 건설은 `startConstruction` 을 그대로 쓴다.
 * 여기 있는 함수는 모두 상태를 바꾸지 않는 순수 계산이다.
 */

/** 초 단위 지금 시각(분 + 초). */
function nowSeconds(state: GameState): number {
  return state.clockMinutes * 60 + (state.subSeconds ?? 0);
}

/** 초 → `m:ss` 또는 `h:mm:ss`(음수는 0). */
export function fmtCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

// ── 군대 선택 탭 ─────────────────────────────────────────────────────────────

export type ArmyTabStatus = 'out' | 'full' | 'ready';

export interface ArmyTab {
  index: number;
  soldierId: string;
  level: number;
  count: number;
  cap: number;
  /** out = 외출(행군 중) · full = 가득 참 · ready = 충원 가능 */
  status: ArmyTabStatus;
}

/** 부대(팀)별 탭: 아이콘(병종)·인원·외출/가득 참. */
export function armyTabs(state: GameState): ArmyTab[] {
  const cap = squadCap(state);
  return state.army.map((squad, index) => ({
    index,
    soldierId: squad.soldierId,
    level: squad.level,
    count: squad.count,
    cap,
    status: squadAway(state, teamKey(squad)) ? 'out' : squad.count >= cap ? 'full' : 'ready',
  }));
}

/** `+` 탭(군대 추가 → 병종 골라 모집하면 새 부대)을 열 수 있는가. */
export function canAddArmy(state: GameState): boolean {
  return teamSlotFree(state);
}

// ── 병사 선택 슬롯 ───────────────────────────────────────────────────────────

export interface SoldierSlot {
  soldierId: string;
  /** 해금되는 군영 레벨 */
  unlockLevel: number;
  locked: boolean;
}

/**
 * 병종 슬롯: 해제한 병종(시작 병종 포함)은 열림, 나머지는 🔒 잠금.
 * 모집은 군영이 있어야 하므로 군영이 없으면 모두 잠근다.
 */
export function soldierSlots(state: GameState): SoldierSlot[] {
  const hasBarracks = buildingLevel(state, 'barracks') >= 1;
  const known = new Set(specs.soldiers.soldiers.map((s) => s.id));
  return barracksUnlockTable().flatMap((row) =>
    row.soldierIds
      .filter((id) => known.has(id))
      .map((soldierId) => ({ soldierId, unlockLevel: row.level, locked: !hasBarracks || !soldierReleased(state, soldierId) })),
  );
}

// ── 모집 비용 ────────────────────────────────────────────────────────────────

export interface CostLine {
  key: string;
  amount: number;
  have: number;
  short: boolean;
}

/** 비용 → 표시 줄(보유량과 부족 여부). */
export function costLines(state: GameState, cost: Cost): CostLine[] {
  return Object.entries(cost)
    .filter(([, amount]) => amount > 0)
    .map(([key, amount]) => {
      const have = resourceOf(state, key);
      return { key, amount, have, short: have + 1e-9 < amount };
    });
}

/** 모집 수 기본값: 1명(대표 지시 2027-01-01, 1명 단위 모집). 더 모으려면 수량을 1명씩 늘린다. */
export const DEFAULT_RECRUIT_COUNT = 1;

/** 한 번에 고를 수 있는 최대 인원 = 빈 모집 칸 수(1칸 = 1명), 팀을 주면 그 팀의 빈 자리까지. 칸이 없어도 화면에는 1명으로 보인다. */
export function recruitCountMax(state: GameState, team?: string): number {
  return Math.max(1, Math.min(recruitSlotsFree(state), team ? teamRecruitRoom(state, team) : Infinity));
}

/** 고른 수량을 지금 빈 칸 수에 맞춘다. */
export function clampRecruitCount(state: GameState, count: number | null, team?: string): number {
  return Math.max(1, Math.min(recruitCountMax(state, team), count ?? DEFAULT_RECRUIT_COUNT));
}

/**
 * 모집한 병사가 들어갈 팀 열쇠.
 * - 고른 팀과 병종이 같으면 그 팀.
 * - [+](new)나 다른 병종이면: 모집 중인 새 팀(같은 병종, 자리 있음)이 있으면 그 팀, [+]가 아니면 같은 병종 팀 중 자리 있는 팀, 없으면 새 팀.
 */
export function recruitTeam(state: GameState, squad: number | 'new', soldierId: string): string {
  const own = typeof squad === 'number' ? state.army[squad] : undefined;
  if (own?.soldierId === soldierId) return teamKey(own);
  const open = (key: string) => teamRecruitRoom(state, key) > 0;
  if (squad !== 'new') {
    const same = state.army.find((s) => s.soldierId === soldierId && open(teamKey(s)));
    if (same) return teamKey(same);
  }
  const waiting = pendingTeams(state);
  return waiting.find((k) => soldierOfTeam(k) === soldierId && open(k)) ?? newTeamKey(state, soldierId, waiting);
}

export interface RecruitPlan {
  ok: boolean;
  reason: string | null;
  soldierId: string;
  count: number;
  /** 원래 비용(무료 버프 적용 전) */
  lines: CostLine[];
  /** 인구 = 모집할 병사 수 */
  population: number;
  /** 정책·훈련장 단축을 반영한 모집 시간(초) */
  seconds: number;
  /** 초반 무료 버프(무료 모집권)면 -100 */
  discountPct: number;
  free: boolean;
  queue: number;
  queueLimit: number;
}

/** 병사 모집 탭의 `모집 비용` 칸. */
export function recruitPlan(state: GameState, soldierId: string, count: number, team?: string): RecruitPlan {
  const n = Math.max(1, Math.floor(count));
  const check = canRecruit(state, soldierId, n, team);
  const mul = Math.max(0.15, 1 - recruitTimeReductionPct(state) / 100);
  const free = !!check.free;
  return {
    ok: check.ok,
    reason: check.reason,
    soldierId,
    count: n,
    lines: costLines(state, recruitCost(soldierId, n)).map((l) => (free ? { ...l, short: false } : l)),
    population: n,
    seconds: Math.max(1, Math.round(check.minutes * mul)) * 60,
    discountPct: free ? -100 : 0,
    free,
    queue: check.queue,
    queueLimit: check.queueLimit,
  };
}

// ── 모집 대기열 ──────────────────────────────────────────────────────────────

export interface QueueCard {
  id: string;
  soldierId: string;
  count: number;
  level: number;
  secondsLeft: number;
}

/** 하단 `모집 대기열 (N/한도)` 카드(먼저 끝나는 것부터). */
export function recruitQueueView(state: GameState): { cards: QueueCard[]; used: number; limit: number } {
  const now = nowSeconds(state);
  const cards = [...state.recruits]
    .sort((a, b) => a.endsAt - b.endsAt)
    .map((r) => ({ id: r.id, soldierId: r.soldierId, count: r.count, level: r.level, secondsLeft: Math.max(0, r.endsAt * 60 - now) }));
  return { cards, used: state.recruits.length, limit: recruitQueueLimit(state) };
}

// ── 해제할 병사 선택(3지선다) ────────────────────────────────────────────────

export interface SoldierDetail {
  level: number;
  hp: number;
  rage: number | null;
  range: number | null;
  atk: number;
  /** 스펙에 방어 수치가 없어 null(화면에는 `—`) */
  def: number | null;
  attackSpeed: number | null;
  skills: Array<{ id: string; name: string; type: string }>;
  marchSpeed: number | null;
  /** 모집 비용 계수(Lv.1 기준 100%) */
  costFactorPct: number;
  /** 평가 점수(표시용) */
  score: number;
}

/**
 * 평가 점수: 체력·공격력을 기본으로 사거리·공속·행군 속도를 조금 더한다(표시용, 전투 규칙과 무관).
 * score = round(hp/10 + atk×2 + (사거리-1)×4 + 공속×3 + 행군속도/10)
 */
export function soldierScore(soldier: Soldier, level = 1): number {
  const row = soldier.levels.find((l) => l.level === level) ?? soldier.levels[0];
  const s = soldier.stats;
  return Math.round((row?.hp ?? 0) / 10 + (row?.atk ?? 0) * 2 + Math.max(0, (s.attackRange ?? 1) - 1) * 4 + (s.attackSpeed ?? 0) * 3 + (s.marchSpeed ?? 0) / 10);
}

export function soldierDetail(soldier: Soldier, level = 1): SoldierDetail {
  const row = soldier.levels.find((l) => l.level === level) ?? soldier.levels[0];
  const s = soldier.stats;
  return {
    level: row?.level ?? level,
    hp: row?.hp ?? 0,
    rage: s.rageMax ?? null,
    range: s.attackRange ?? null,
    atk: row?.atk ?? 0,
    def: null,
    attackSpeed: s.attackSpeed ?? null,
    skills: soldier.skills.map((k, i) => ({ id: k.id ?? `${soldier.id}_${i}`, name: k.name, type: k.type })),
    marchSpeed: s.marchSpeed ?? null,
    costFactorPct: Math.round(Math.pow(specs.management.recruit.levelCostMul, Math.max(0, level - 1)) * 100),
    score: soldierScore(soldier, level),
  };
}

export interface ReleaseView {
  choices: string[];
  /** 선택(없거나 범위 밖이면 0) */
  selected: number;
  freeResetLeft: number;
  freeResetTotal: number;
  poolSize: number;
}

/** `해제할 병사 선택`: 후보 3명 + 무료 초기화 횟수. 선택 인덱스는 범위 안으로 맞춘다. */
export function releaseView(state: GameState, selected: number | null): ReleaseView {
  const draft = ensureDraft(state);
  const n = draft.choices.length;
  const pick = selected !== null && selected >= 0 && selected < n ? selected : 0;
  return {
    choices: [...draft.choices],
    selected: n === 0 ? -1 : pick,
    freeResetLeft: freeRerollsLeft(state),
    freeResetTotal: DRAFT_RULES.freeRerolls,
    poolSize: draftPool(state).length,
  };
}

// ── 건물 목록(빈 부지) ───────────────────────────────────────────────────────

export interface BuildListEntry {
  id: string;
  ok: boolean;
  reason: string | null;
  lines: CostLine[];
  seconds: number;
  /** 누른 빈 부지가 이 건물의 자리인가 */
  here: boolean;
  /** 해금에 필요한 거점 레벨(이미 열렸으면 null) */
  unlockAt: number | null;
}

/**
 * 빈 부지를 누르면 뜨는 `건물 목록`: 아직 짓지 않은(레벨 0, 건설 중 아님) 마당 건물.
 * 누른 칸이 자리인 건물을 맨 앞에, 지을 수 있는 건물을 그다음에, 아직 해금되지 않은 건물은 해금 레벨 순으로 끝에 둔다. 싱글모드 범위 밖 건물은 뺀다.
 */
export function buildListEntries(state: GameState, cell: number | null = null): BuildListEntry[] {
  const entries: BuildListEntry[] = [];
  for (const id of yardBuildingIds()) {
    const b = state.buildings.find((x) => x.id === id);
    if ((b?.level ?? 0) > 0 || b?.buildEndsAt || state.buildQueue?.includes(id)) continue;
    const check = canBuild(state, id);
    if (!check.available) continue;
    entries.push({
      id,
      ok: check.ok,
      reason: check.reason,
      lines: costLines(state, check.cost),
      seconds: check.minutes * 60,
      here: cell !== null && castleCellOf(id) === cell,
      unlockAt: capitalLevel(state) < buildingUnlockLevel(id) ? buildingUnlockLevel(id) : null,
    });
  }
  const rank = (e: BuildListEntry): number => (e.here ? 0 : e.ok ? 1 : 2 + (e.unlockAt ?? 0));
  return entries.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map(({ e }) => e);
}

/** 건물 한 줄 설명(스펙 effect). */
export function buildingBlurb(id: string): string {
  return buildingDef(id)?.effect ?? '';
}

// ── 영지 탭 ──────────────────────────────────────────────────────────────────

export interface TerritoryTierRow {
  tierIndex: number;
  tierId: string;
  name: string;
  color: string;
  /** 이 단계의 영토 레벨 범위(예: 1~5) */
  fromLevel: number;
  toLevel: number;
  count: number;
  /** 이 단계 토지 1곳의 영지 점수(1단계 +2 … 5단계 +10) */
  pointsPerLand: number;
  /** count × pointsPerLand */
  points: number;
}

export interface TerritorySummary {
  /** 보유 영지 수(본성 포함) */
  total: number;
  /** 휴전(보호) 중인 내 영지 수 */
  protectedTiles: number;
  /** 가장 늦게 끝나는 보호 남은 초(없으면 0) */
  protectedSecondsLeft: number;
  /** 플레이어와 휴전 중인 AI 세력 수 */
  truceFactions: number;
  tiers: TerritoryTierRow[];
  /** 영지 점수 합계 */
  score: number;
  /** 점수로 받는 보물상자 보너스 */
  bonus: TerritoryScoreBonus;
}

/** `영지` 탭: 영지 수량 · 휴전 상태 · 단계(쉬움~지옥, 각 5레벨)별 보유 수량·영지 점수. 본성은 단계 집계에서 뺀다. */
export function territorySummary(state: GameState): TerritorySummary {
  const L = specs.territory.tileLevel;
  const capital = capitalIndex(state);
  const counts = L.tiers.map(() => 0);
  let total = 0;
  let protectedTiles = 0;
  let protectedUntil = 0;
  for (const tile of state.tiles) {
    if (tile.owner !== state.playerId) continue;
    total += 1;
    if (tile.protectionUntil > state.clockMinutes) {
      protectedTiles += 1;
      protectedUntil = Math.max(protectedUntil, tile.protectionUntil);
    }
    if (tile.index === capital) continue;
    counts[tileLevelTier(tileLevel(state, tile.index)).tierIndex] += 1;
  }
  const truceFactions = state.factions.filter((f) => f.id !== state.playerId && f.truceUntil > state.clockMinutes).length;
  const tiers: TerritoryTierRow[] = L.tiers.map((tier, i) => ({
    tierIndex: i,
    tierId: tier.id,
    name: tier.name,
    color: tier.color,
    fromLevel: i * L.subLevels + 1,
    toLevel: (i + 1) * L.subLevels,
    count: counts[i],
    pointsPerLand: territoryPointsPerLand(i),
    points: counts[i] * territoryPointsPerLand(i),
  }));
  const score = tiers.reduce((n, r) => n + r.points, 0);
  return {
    total,
    protectedTiles,
    protectedSecondsLeft: protectedTiles > 0 ? Math.max(0, protectedUntil * 60 - nowSeconds(state)) : 0,
    truceFactions,
    tiers,
    score,
    bonus: territoryScoreBonus(score),
  };
}

/**
 * 영지 탭 자원 바로가기(식량·목재·석재)가 보여 줄 칸:
 * 내 영지 중 그 자원지(가장 높은 자원지 레벨) → 없으면 본성에서 가장 가까운 무주 자원지 → 없으면 null.
 */
export function resourceShortcutTile(state: GameState, resource: string): number | null {
  const kinds = new Set(specs.map.plots.filter((p) => p.resource === resource).map((p) => p.id));
  if (kinds.size === 0) return null;
  const capital = state.tiles[capitalIndex(state)];
  let own: { index: number; level: number } | null = null;
  let free: { index: number; d: number } | null = null;
  for (const tile of state.tiles) {
    if (!tile.plot || !kinds.has(tile.plot.kind)) continue;
    if (tile.owner === state.playerId) {
      if (!own || tile.plot.level > own.level) own = { index: tile.index, level: tile.plot.level };
    } else if (tile.owner === null && capital) {
      const d = Math.max(Math.abs(tile.x - capital.x), Math.abs(tile.y - capital.y));
      if (!free || d < free.d) free = { index: tile.index, d };
    }
  }
  return own?.index ?? free?.index ?? null;
}
