import { specs } from '../spec';
import type { Soldier } from '../spec/types';
import { buildingLevel, canPay, missingCost, pay, START_SOLDIERS, upkeepPerSoldier, type ActionResult, type Cost } from './management';
import { hashSeed, mulberry32, shuffle } from './rng';
import type { DraftState, GameState } from './types';

/**
 * 병종 해제(3지선다 + 무료 초기화). 대표 요청(2026-12-26)으로 바뀐 규칙:
 *
 * - 군영 레벨이 `draft.unlockLevels`(1·2·5·7·10·12)에 이를 때마다 병종을 딱 1종 해제할 수 있다.
 * - 후보: 아직 해제하지 않은 병종 중 `draft.choices` 가지. 군영 레벨 이하 해금표에서 먼저 뽑고, 모자라면 다음 해금 레벨 병종으로 채운다.
 *   대전 시드·회차·초기화 횟수로 정해지는 결정적 난수.
 * - 초기화: 회차마다 `draft.freeRerolls` 회 무료, 그 뒤로는 `draft.rerollCost`(동전).
 * - 고르기: 병사를 주지 않는다. 그 병종을 모집할 수 있게 열 뿐이다(모집은 recruitSoldiers). 시작 병종(장창)은 처음부터 열려 있다.
 *
 * 상태(`state.draft`)는 세이브에 들어가므로, 다시 불러와도 무료 초기화가 되살아나지 않는다.
 */
const RULES = specs.management.draft;
const BARRACKS = 'barracks';

/** 군영 레벨(키) → 해금표 병종 id. 키는 숫자 오름차순. */
export function barracksUnlockTable(): { level: number; soldierIds: string[] }[] {
  const table = specs.management.buildings[BARRACKS]?.soldierUnlock ?? {};
  return Object.entries(table)
    .map(([level, soldierIds]) => ({ level: Number(level), soldierIds: [...soldierIds] }))
    .sort((a, b) => a.level - b.level);
}

/** 그 병종이 해금표에 오르는 군영 레벨(표에 없으면 null). */
export function soldierUnlockLevel(soldierId: string): number | null {
  for (const row of barracksUnlockTable()) if (row.soldierIds.includes(soldierId)) return row.level;
  return null;
}

/** 군영 레벨 `level` 이하 해금표 병종 id(해금 레벨 순, 같은 레벨은 표 순서). */
export function unlockedSoldierIds(level: number): string[] {
  const known = new Set(specs.soldiers.soldiers.map((s) => s.id));
  return barracksUnlockTable()
    .filter((row) => row.level <= level)
    .flatMap((row) => row.soldierIds)
    .filter((id) => known.has(id));
}

/** 해제를 할 수 있는 군영 레벨들. */
export function draftUnlockLevels(): number[] {
  return [...RULES.unlockLevels].sort((a, b) => a - b);
}

/** 지금까지 해제한 병종(시작 병종 포함, 해제 순). */
export function releasedSoldiers(state: GameState): string[] {
  return [...new Set([...START_SOLDIERS, ...normalizeDraft(state.draft).unlocked])];
}

/** 지금 군영 레벨로 얻은 해제 횟수. */
export function draftPicksEarned(state: GameState): number {
  const level = buildingLevel(state, BARRACKS);
  return draftUnlockLevels().filter((l) => level >= l).length;
}

/** 남은 해제 횟수(0 이면 후보 창을 띄우지 않는다). */
export function draftPicksLeft(state: GameState): number {
  return Math.max(0, draftPicksEarned(state) - normalizeDraft(state.draft).picks);
}

/** 다음 해제가 열리는 군영 레벨(없으면 null). */
export function nextDraftLevel(state: GameState): number | null {
  const level = buildingLevel(state, BARRACKS);
  return draftUnlockLevels().find((l) => l > level) ?? null;
}

/**
 * 후보 풀: 아직 해제하지 않은 병종. 군영 레벨 이하 해금표에서 먼저, `choices` 보다 적으면 다음 해금 레벨 병종을 한 줄씩 더한다.
 * 군영이 없으면 빈 풀.
 */
export function draftPool(state: GameState): string[] {
  const level = buildingLevel(state, BARRACKS);
  if (level < 1) return [];
  const known = new Set(specs.soldiers.soldiers.map((s) => s.id));
  const owned = new Set(releasedSoldiers(state));
  const pool: string[] = [];
  for (const row of barracksUnlockTable()) {
    if (row.level > level && pool.length >= RULES.choices) break;
    for (const id of row.soldierIds) if (known.has(id) && !owned.has(id) && !pool.includes(id)) pool.push(id);
  }
  return pool;
}

/** 다음으로 해금표에 오르는 군영 레벨과 병종(없으면 null). */
export function nextDraftUnlock(state: GameState): { level: number; soldierIds: string[] } | null {
  const level = buildingLevel(state, BARRACKS);
  return barracksUnlockTable().find((row) => row.level > level) ?? null;
}

/**
 * 결정적 3지선다: 같은 시드·회차·초기화 횟수면 같은 선택지.
 * 초기화(rerolls > 0)이고 풀이 넉넉하면 직전 선택지를 빼고 뽑는다.
 */
export function rollDraftChoices(seed: number, round: number, rerolls: number, pool: readonly string[], previous: readonly string[] = []): string[] {
  const unique = [...new Set(pool)];
  const n = Math.min(RULES.choices, unique.length);
  const fresh = unique.filter((id) => !previous.includes(id));
  const source = rerolls > 0 && fresh.length >= n ? fresh : unique;
  const rng = mulberry32((seed ^ hashSeed(`draft:${round}:${rerolls}`)) >>> 0);
  return shuffle(rng, source).slice(0, n);
}

/** 세이브 값 정리: 필드가 없거나 깨졌으면 기본값(회차 0·초기화 0·선택지 없음·해제 없음). */
export function normalizeDraft(raw: unknown): DraftState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<DraftState>;
  const int = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0);
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === 'string'))] : []);
  return { round: int(src.round), rerolls: int(src.rerolls), choices: ids(src.choices), unlocked: ids(src.unlocked), picks: int(src.picks) };
}

/**
 * 지금 회차의 선택지를 보장한다. 이미 유효한 선택지가 있으면 그대로 둔다(다시 열어도 바뀌지 않음).
 * 선택지가 없거나 풀에 없는 병종이 섞였으면(스펙 변경·예전 세이브) 같은 회차·횟수로 다시 만든다.
 */
export function ensureDraft(state: GameState): DraftState {
  const draft = normalizeDraft(state.draft);
  state.draft = draft;
  const pool = draftPool(state);
  const valid = draft.choices.length > 0 && draft.choices.every((id) => pool.includes(id));
  const want = Math.min(RULES.choices, pool.length);
  if (!valid || draft.choices.length < want) draft.choices = rollDraftChoices(state.seed, draft.round, draft.rerolls, pool);
  return draft;
}

export interface RerollCheck extends ActionResult {
  /** 이번 초기화가 무료인가 */
  free: boolean;
  /** 남은 무료 횟수 */
  freeLeft: number;
  /** 무료가 아니면 낼 비용 */
  cost: Cost;
}

export function freeRerollsLeft(state: GameState): number {
  return Math.max(0, RULES.freeRerolls - normalizeDraft(state.draft).rerolls);
}

function noPickReason(state: GameState): string {
  if (buildingLevel(state, BARRACKS) < 1) return '군영을 먼저 건설하세요';
  const next = nextDraftLevel(state);
  return next === null ? '해제할 수 있는 병종을 모두 골랐습니다' : `군영 Lv.${next} 에서 다음 병종을 해제합니다`;
}

export function canRerollDraft(state: GameState): RerollCheck {
  const freeLeft = freeRerollsLeft(state);
  const free = freeLeft > 0;
  const cost: Cost = free ? {} : { ...RULES.rerollCost };
  const pool = draftPool(state);
  if (draftPicksLeft(state) <= 0) return { ok: false, reason: noPickReason(state), free, freeLeft, cost };
  if (pool.length <= RULES.choices) return { ok: false, reason: '군영 레벨을 올리면 더 많은 병종이 나옵니다', free, freeLeft, cost };
  if (!free && !canPay(state, cost)) return { ok: false, reason: `자원 부족: ${Object.keys(missingCost(state, cost)).join('·')}`, free, freeLeft, cost };
  return { ok: true, reason: null, free, freeLeft, cost };
}

/** 초기화: 무료 횟수가 남았으면 무료, 아니면 비용(동전)을 낸다. 회차는 그대로. */
export function rerollDraft(state: GameState): ActionResult {
  const check = canRerollDraft(state);
  if (!check.ok) return { ok: false, reason: check.reason };
  const draft = ensureDraft(state);
  if (!check.free) pay(state, check.cost);
  const previous = draft.choices;
  draft.rerolls += 1;
  draft.choices = rollDraftChoices(state.seed, draft.round, draft.rerolls, draftPool(state), previous);
  state.log.push({ at: state.clockMinutes, text: `해제 후보를 다시 뽑았습니다${check.free ? ' (무료)' : ''}.`, kind: 'info' });
  return { ok: true, reason: null };
}

export interface PickCheck extends ActionResult {
  soldierId: string | null;
  /** 남은 해제 횟수 */
  picksLeft: number;
}

export function canPickDraft(state: GameState, index: number): PickCheck {
  const draft = ensureDraft(state);
  const soldierId = draft.choices[index] ?? null;
  const picksLeft = draftPicksLeft(state);
  const base: PickCheck = { ok: false, reason: null, soldierId, picksLeft };
  if (picksLeft <= 0) return { ...base, reason: noPickReason(state) };
  if (!soldierId) return { ...base, reason: '선택지가 없습니다' };
  return { ...base, ok: true };
}

/** 선택지를 골라 그 병종을 해제한다(병사는 주지 않는다). 다음 회차가 시작되고 무료 초기화가 다시 채워진다. */
export function pickDraft(state: GameState, index: number): ActionResult {
  const check = canPickDraft(state, index);
  if (!check.ok || !check.soldierId) return { ok: false, reason: check.reason };
  const soldierId = check.soldierId;
  const draft = ensureDraft(state);
  if (!draft.unlocked.includes(soldierId)) draft.unlocked.push(soldierId);
  draft.picks += 1;
  draft.round += 1;
  draft.rerolls = 0;
  draft.choices = rollDraftChoices(state.seed, draft.round, 0, draftPool(state));
  const name = specs.soldiers.soldiers.find((s) => s.id === soldierId)?.name ?? soldierId;
  state.log.push({ at: state.clockMinutes, text: `${name}을(를) 해제했습니다. 이제 군영에서 모집할 수 있습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

// ── 카드 표시용 요약(UI 가 스킨 이름을 붙인다) ──

/** 병종 역할 태그(스탯에서 계산, 원작 병과 이름은 쓰지 않는다). */
export function soldierRoleTags(soldier: Soldier): string[] {
  const tags: string[] = [];
  const s = soldier.stats;
  if (soldier.isSiege) tags.push('공성');
  else if ((s.attackRange ?? 1) >= 3) tags.push('원거리');
  else tags.push('근접');
  if (soldier.classId === 'shield') tags.push('전열');
  if (soldier.classId === 'spear') tags.push('대기마');
  if (soldier.classId === 'cavalry') tags.push('돌격');
  if (soldier.classId === 'bow' && !soldier.isSiege) tags.push('후열');
  if ((s.marchSpeed ?? 0) >= 70 || (s.moveRange ?? 0) >= 4) tags.push('기동');
  return tags;
}

/** 카드에 보여 줄 Lv.1 핵심 스탯. */
export function soldierCardStats(soldier: Soldier): { hp: number; atk: number; range: number | null; move: number | null; upkeep: number | null } {
  const lv1 = soldier.levels.find((l) => l.level === 1) ?? soldier.levels[0];
  return {
    hp: lv1?.hp ?? 0,
    atk: lv1?.atk ?? 0,
    range: soldier.stats.attackRange,
    move: soldier.stats.moveRange,
    upkeep: upkeepPerSoldier(),
  };
}

export const DRAFT_RULES = RULES;
