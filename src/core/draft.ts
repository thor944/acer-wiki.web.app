import { specs } from '../spec';
import type { Soldier } from '../spec/types';
import {
  addReserve,
  armyCap,
  buildingLevel,
  canPay,
  missingCost,
  pay,
  recruitCost,
  squadCap,
  squadOf,
  type ActionResult,
  type Cost,
} from './management';
import { hashSeed, mulberry32, shuffle } from './rng';
import type { DraftState, GameState } from './types';
import { econ } from './economy';

/**
 * 부대 편성 랜덤 모집(3지선다 + 무료 다시 뽑기).
 *
 * - 풀: 군영 레벨 이하에서 해금된 병종(`management.json buildings.barracks.soldierUnlock`).
 * - 선택지: 풀에서 중복 없이 `draft.choices` 가지. 대전 시드·회차·다시 뽑기 횟수로 정해지는 결정적 난수.
 * - 다시 뽑기: 회차마다 `draft.freeRerolls` 회 무료, 그 뒤로는 `draft.rerollCost`.
 * - 고르기: Lv.1 병사 `draft.batch` 기를 모집 비용으로 바로 부대에 충원/편성(넘치면 예비 병력).
 *
 * 상태(`state.draft`)는 세이브에 들어가므로, 다시 불러와도 무료 다시 뽑기가 되살아나지 않는다.
 */
const RULES = specs.management.draft;
const BARRACKS = 'barracks';

/** 군영 레벨(키) → 새로 해금되는 병종 id. 키는 숫자 오름차순. */
export function barracksUnlockTable(): { level: number; soldierIds: string[] }[] {
  const table = specs.management.buildings[BARRACKS]?.soldierUnlock ?? {};
  return Object.entries(table)
    .map(([level, soldierIds]) => ({ level: Number(level), soldierIds: [...soldierIds] }))
    .sort((a, b) => a.level - b.level);
}

/** 그 병종이 해금되는 군영 레벨(표에 없으면 null). */
export function soldierUnlockLevel(soldierId: string): number | null {
  for (const row of barracksUnlockTable()) if (row.soldierIds.includes(soldierId)) return row.level;
  return null;
}

/** 군영 레벨 `level` 이하에서 해금된 병종 id(해금 레벨 순, 같은 레벨은 표 순서). */
export function unlockedSoldierIds(level: number): string[] {
  const known = new Set(specs.soldiers.soldiers.map((s) => s.id));
  return barracksUnlockTable()
    .filter((row) => row.level <= level)
    .flatMap((row) => row.soldierIds)
    .filter((id) => known.has(id));
}

/** 지금 군영 레벨에서 뽑을 수 있는 병종 풀. */
export function draftPool(state: GameState): string[] {
  return unlockedSoldierIds(buildingLevel(state, BARRACKS));
}

/** 다음으로 해금되는 군영 레벨과 병종(없으면 null). */
export function nextDraftUnlock(state: GameState): { level: number; soldierIds: string[] } | null {
  const level = buildingLevel(state, BARRACKS);
  return barracksUnlockTable().find((row) => row.level > level) ?? null;
}

/**
 * 결정적 3지선다: 같은 시드·회차·다시 뽑기 횟수면 같은 선택지.
 * 다시 뽑기(rerolls > 0)이고 풀이 넉넉하면 직전 선택지를 빼고 뽑는다.
 */
export function rollDraftChoices(seed: number, round: number, rerolls: number, pool: readonly string[], previous: readonly string[] = []): string[] {
  const unique = [...new Set(pool)];
  const n = Math.min(RULES.choices, unique.length);
  const fresh = unique.filter((id) => !previous.includes(id));
  const source = rerolls > 0 && fresh.length >= n ? fresh : unique;
  const rng = mulberry32((seed ^ hashSeed(`draft:${round}:${rerolls}`)) >>> 0);
  return shuffle(rng, source).slice(0, n);
}

/** 세이브 값 정리: 필드가 없거나 깨졌으면 기본값(회차 0·다시 뽑기 0·선택지 없음). */
export function normalizeDraft(raw: unknown): DraftState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<DraftState>;
  const round = Number.isInteger(src.round) && (src.round as number) >= 0 ? (src.round as number) : 0;
  const rerolls = Number.isInteger(src.rerolls) && (src.rerolls as number) >= 0 ? (src.rerolls as number) : 0;
  const choices = Array.isArray(src.choices) ? [...new Set(src.choices.filter((id): id is string => typeof id === 'string'))] : [];
  return { round, rerolls, choices };
}

/**
 * 지금 회차의 선택지를 보장한다. 이미 유효한 선택지가 있으면 그대로 둔다(다시 열어도 바뀌지 않음).
 * 선택지가 없거나 풀에 없는 병종이 섞였으면(스펙 변경·예전 세이브) 같은 회차·횟수로 다시 만든다.
 * 군영이 커져 풀이 늘었는데 선택지가 모자라면 채운다.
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
  /** 이번 다시 뽑기가 무료인가 */
  free: boolean;
  /** 남은 무료 횟수 */
  freeLeft: number;
  /** 무료가 아니면 낼 비용 */
  cost: Cost;
}

export function freeRerollsLeft(state: GameState): number {
  return Math.max(0, RULES.freeRerolls - normalizeDraft(state.draft).rerolls);
}

export function canRerollDraft(state: GameState): RerollCheck {
  const freeLeft = freeRerollsLeft(state);
  const free = freeLeft > 0;
  const cost: Cost = free ? {} : { ...RULES.rerollCost };
  const pool = draftPool(state);
  if (pool.length === 0) return { ok: false, reason: '군영을 먼저 건설하세요', free, freeLeft, cost };
  if (pool.length <= RULES.choices) return { ok: false, reason: '군영 레벨을 올리면 더 많은 병종이 나옵니다', free, freeLeft, cost };
  if (!free && !canPay(state, cost)) return { ok: false, reason: `자원 부족: ${Object.keys(missingCost(state, cost)).join('·')}`, free, freeLeft, cost };
  return { ok: true, reason: null, free, freeLeft, cost };
}

/** 다시 뽑기: 무료 횟수가 남았으면 무료, 아니면 비용을 낸다. 회차는 그대로. */
export function rerollDraft(state: GameState): ActionResult {
  const check = canRerollDraft(state);
  if (!check.ok) return { ok: false, reason: check.reason };
  const draft = ensureDraft(state);
  if (!check.free) pay(state, check.cost);
  const previous = draft.choices;
  draft.rerolls += 1;
  draft.choices = rollDraftChoices(state.seed, draft.round, draft.rerolls, draftPool(state), previous);
  state.log.push({ at: state.clockMinutes, text: `모집 후보를 다시 뽑았습니다${check.free ? ' (무료)' : ''}.`, kind: 'info' });
  return { ok: true, reason: null };
}

export interface PickCheck extends ActionResult {
  soldierId: string | null;
  count: number;
  cost: Cost;
  /** 무료 모집권으로 비용이 면제되는가 */
  freeTicket: boolean;
  /** 부대에 들어갈 수와 예비로 갈 수 */
  toSquad: number;
  toReserve: number;
}

/** 고른 병종이 어디로 들어가는지 계산한다(같은 병종 부대 충원 → 빈 슬롯 편성 → 예비). */
function placement(state: GameState, soldierId: string, count: number): { toSquad: number; toReserve: number } {
  const squad = squadOf(state, soldierId);
  const cap = squadCap(state);
  if (squad) {
    const room = Math.max(0, cap - squad.count);
    return { toSquad: Math.min(room, count), toReserve: Math.max(0, count - room) };
  }
  if (state.army.length < armyCap(state)) return { toSquad: Math.min(cap, count), toReserve: Math.max(0, count - cap) };
  return { toSquad: 0, toReserve: count };
}

export function canPickDraft(state: GameState, index: number): PickCheck {
  const draft = ensureDraft(state);
  const soldierId = draft.choices[index] ?? null;
  const count = RULES.batch;
  const cost = recruitCost(soldierId ?? '', count, 1);
  const base: PickCheck = { ok: false, reason: null, soldierId, count, cost, freeTicket: false, toSquad: 0, toReserve: 0 };
  if (!soldierId) return { ...base, reason: draftPool(state).length === 0 ? '군영을 먼저 건설하세요' : '선택지가 없습니다' };
  const place = placement(state, soldierId, count);
  const reserveCount = state.reserve.reduce((n, s) => n + (s.soldierId === soldierId ? s.count : 0), 0);
  if (place.toReserve > 0 && reserveCount + place.toReserve > specs.management.party.reserveMax) {
    return { ...base, ...place, reason: `예비 병력 상한 ${specs.management.party.reserveMax}기` };
  }
  if (state.freebies.recruit > 0) return { ...base, ...place, cost: {}, freeTicket: true, ok: true };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ...base, ...place, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ...place, ok: true };
}

/** 선택지를 골라 부대에 편성/충원한다. 다음 회차가 시작되고 무료 다시 뽑기가 다시 채워진다. */
export function pickDraft(state: GameState, index: number): ActionResult {
  const check = canPickDraft(state, index);
  if (!check.ok || !check.soldierId) return { ok: false, reason: check.reason };
  const soldierId = check.soldierId;
  if (check.freeTicket) state.freebies.recruit = Math.max(0, state.freebies.recruit - 1);
  else pay(state, check.cost);
  if (check.toSquad > 0) {
    const squad = squadOf(state, soldierId);
    if (squad) squad.count += check.toSquad;
    else state.army.push({ soldierId, level: 1, count: check.toSquad, heroId: null, equipmentIds: [] });
  }
  if (check.toReserve > 0) addReserve(state, soldierId, check.toReserve, 1);
  const draft = ensureDraft(state);
  draft.round += 1;
  draft.rerolls = 0;
  draft.choices = rollDraftChoices(state.seed, draft.round, 0, draftPool(state));
  const name = specs.soldiers.soldiers.find((s) => s.id === soldierId)?.name ?? soldierId;
  const where = check.toSquad > 0 ? `부대 ${check.toSquad}기${check.toReserve > 0 ? ` · 예비 ${check.toReserve}기` : ''}` : `예비 ${check.toReserve}기`;
  state.log.push({ at: state.clockMinutes, text: `${name}을(를) 모집했습니다 (${where}).`, kind: 'info' });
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
    upkeep: soldier.stats.foodUpkeep == null ? null : Math.round(econ(soldier.stats.foodUpkeep) * 100) / 100,
  };
}

export const DRAFT_RULES = RULES;
