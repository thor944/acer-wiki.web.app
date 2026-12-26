import { policyEffect, policyLevelValue, specs } from '../spec';
import type { Policy } from '../spec/types';
import {
  buildingLevel,
  capitalLevel,
  effectivePolicyLevel,
  grantPolicyTokens,
  missingCost,
  pay,
  policyDef,
  type ActionResult,
  type Cost,
} from './management';
import { hashSeed, mulberry32, shuffle } from './rng';
import { grantPolicyImmediate } from './policy-extras';
import type { GameState, GovernanceState } from './types';

/**
 * 거점 내정(정책 칸·3지선다 반포·무료 초기화).
 *
 * - 정책 칸: `governance.slotUnlockCapitalLevels` 길이만큼(6칸: 거점 Lv.3·5·7·10·15·20). 거점 레벨이 i번째 값에 닿으면 i번째 칸이 열린다
 *   (캡처: 거점 Lv.3 에 첫 칸). 칸은 앞에서부터 채운다.
 * - 후보: 열린 빈 칸마다 `choices` 개. 풀 = 싱글모드 효과가 있고(inert 아님), 아직 내정으로 반포하지 않았고,
 *   조건 건물(policies.json `requires`)을 지은 정책. 대전 시드·칸·초기화 횟수로 정해지는 결정적 난수.
 * - 무료 초기화: 후보 `choices` 개 전체를 한꺼번에 새로 뽑는다(직전 후보 제외). 칸마다 `freeResets` 회, 그 뒤로는 `resetCost`.
 * - 반포: 비용·시간 없이 그 칸에 영구히 들어가고, `policyLevel` 레벨 효과를 낸다.
 *
 * 상태(`state.governance`)는 세이브에 들어가므로, 다시 불러와도 후보·무료 초기화가 되살아나지 않는다.
 */
const RULES = specs.management.governance;
const NO_REQUIREMENT = /조건 표시 없음|^\s*$/;

export function governanceSlotCount(): number {
  return RULES.slotUnlockCapitalLevels.length;
}

export function emptyGovernance(): GovernanceState {
  return { slots: Array.from({ length: governanceSlotCount() }, () => null), choices: [], resets: 0 };
}

/** 세이브 값 정리: 칸 수를 스펙에 맞추고, 알 수 없거나 겹친 정책은 비운다. */
export function normalizeGovernance(raw: unknown): GovernanceState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<GovernanceState>;
  const known = new Set(specs.policies.policies.map((p) => p.id));
  const seen = new Set<string>();
  const rawSlots = Array.isArray(src.slots) ? src.slots : [];
  const slots = Array.from({ length: governanceSlotCount() }, (_, i) => {
    const id = rawSlots[i];
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) return null;
    seen.add(id);
    return id;
  });
  const choices = Array.isArray(src.choices) ? [...new Set(src.choices.filter((id): id is string => typeof id === 'string' && known.has(id)))] : [];
  const resets = Number.isInteger(src.resets) && (src.resets as number) >= 0 ? (src.resets as number) : 0;
  return { slots, choices, resets };
}

export function governanceOf(state: GameState): GovernanceState {
  if (!state.governance || state.governance.slots.length !== governanceSlotCount()) state.governance = normalizeGovernance(state.governance);
  return state.governance;
}

/** 지금 거점 레벨로 열린 칸 수. */
export function unlockedSlotCount(state: GameState): number {
  const level = capitalLevel(state);
  return RULES.slotUnlockCapitalLevels.filter((need) => level >= need).length;
}

/** 다음에 채울 칸(열렸고 비어 있는 첫 칸). 없으면 null. */
export function openSlotIndex(state: GameState): number | null {
  const g = governanceOf(state);
  const unlocked = unlockedSlotCount(state);
  for (let i = 0; i < unlocked; i += 1) if (g.slots[i] === null) return i;
  return null;
}

/** 다음으로 칸이 열리는 거점 레벨(모두 열렸으면 null). */
export function nextSlotUnlockLevel(state: GameState): number | null {
  const level = capitalLevel(state);
  return RULES.slotUnlockCapitalLevels.find((need) => level < need) ?? null;
}

/** policies.json `requires` 문장을 건물 조건 목록으로 바꾼다(예: `식량 창고 Lv.1, 창고 Lv.1`). */
export function policyRequirements(policy: Policy): { buildingId: string | null; name: string; level: number }[] {
  const text = policy.requires ?? '';
  if (NO_REQUIREMENT.test(text)) return [];
  return text.split(',').map((part) => {
    const m = /^\s*(.+?)\s*Lv\.(\d+)\s*$/.exec(part);
    const name = (m ? m[1] : part).trim();
    const level = m ? Number(m[2]) : 1;
    const buildingId = RULES.requiresAliases?.[name] ?? specs.map.buildings.find((b) => b.name === name)?.id ?? null;
    return { buildingId, name, level };
  });
}

/** 조건 건물을 모두 지었는가(알 수 없는 조건은 충족하지 못한 것으로 본다). */
export function policyRequirementsMet(state: GameState, policyId: string): boolean {
  const def = policyDef(policyId);
  if (!def) return false;
  return policyRequirements(def).every((r) => r.buildingId !== null && buildingLevel(state, r.buildingId) >= r.level);
}

/** 지금 후보로 나올 수 있는 정책 id(스펙 순서). */
export function governancePool(state: GameState): string[] {
  const taken = new Set(governanceOf(state).slots.filter((id): id is string => id !== null));
  return specs.policies.policies
    .map((p) => p.id)
    .filter((id) => (policyEffect(id)?.kind ?? 'inert') !== 'inert' && !taken.has(id) && policyRequirementsMet(state, id));
}

/**
 * 결정적 후보: 같은 시드·칸·초기화 횟수면 같은 후보.
 * 초기화(resets > 0)이고 풀이 넉넉하면 직전 후보를 빼고 뽑는다.
 */
export function rollGovernanceChoices(seed: number, slot: number, resets: number, pool: readonly string[], previous: readonly string[] = []): string[] {
  const unique = [...new Set(pool)];
  const n = Math.min(RULES.choices, unique.length);
  const fresh = unique.filter((id) => !previous.includes(id));
  const source = resets > 0 && fresh.length >= n ? fresh : unique;
  const rng = mulberry32((seed ^ hashSeed(`governance:${slot}:${resets}`)) >>> 0);
  return shuffle(rng, source).slice(0, n);
}

/**
 * 열린 빈 칸의 후보를 보장해 돌려준다(빈 칸이 없으면 빈 배열). 이미 유효한 후보가 있으면 그대로 둔다
 * (다시 열어도 바뀌지 않음). 풀에 없는 정책이 섞였으면 같은 칸·횟수로 다시 만든다.
 */
export function ensureGovernanceOffer(state: GameState): string[] {
  const g = governanceOf(state);
  const slot = openSlotIndex(state);
  if (slot === null) {
    g.choices = [];
    return [];
  }
  const pool = governancePool(state);
  const want = Math.min(RULES.choices, pool.length);
  const valid = g.choices.length > 0 && g.choices.every((id) => pool.includes(id));
  if (!valid || g.choices.length < want) g.choices = rollGovernanceChoices(state.seed, slot, g.resets, pool);
  return [...g.choices];
}

export interface GovernanceResetCheck extends ActionResult {
  free: boolean;
  freeLeft: number;
  cost: Cost;
}

export function freeResetsLeft(state: GameState): number {
  return Math.max(0, RULES.freeResets - governanceOf(state).resets);
}

export function canResetGovernance(state: GameState): GovernanceResetCheck {
  const freeLeft = freeResetsLeft(state);
  const free = freeLeft > 0;
  const cost: Cost = free ? {} : { ...RULES.resetCost };
  const base: GovernanceResetCheck = { ok: false, reason: null, free, freeLeft, cost };
  if (openSlotIndex(state) === null) return { ...base, reason: '열린 정책 칸이 없습니다' };
  if (governancePool(state).length <= RULES.choices) return { ...base, reason: '바꿀 후보가 없습니다' };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

/** [무료 초기화]: 후보를 다시 뽑는다(직전 후보 제외). */
export function resetGovernanceOffer(state: GameState): ActionResult {
  const check = canResetGovernance(state);
  if (!check.ok) return { ok: false, reason: check.reason };
  const g = governanceOf(state);
  const slot = openSlotIndex(state) as number;
  const previous = ensureGovernanceOffer(state);
  pay(state, check.cost);
  g.resets += 1;
  g.choices = rollGovernanceChoices(state.seed, slot, g.resets, governancePool(state), previous);
  return { ok: true, reason: null };
}

export function canProclaim(state: GameState, policyId: string): ActionResult {
  if (openSlotIndex(state) === null) {
    const next = nextSlotUnlockLevel(state);
    return { ok: false, reason: next !== null && unlockedSlotCount(state) === 0 ? `거점 Lv.${next} 달성 시 정책 칸 해제` : '빈 정책 칸이 없습니다' };
  }
  if (!ensureGovernanceOffer(state).includes(policyId)) return { ok: false, reason: '정책을(를) 하나 선택하세요.' };
  return { ok: true, reason: null };
}

/** [반포]: 후보 하나를 열린 칸에 넣는다. 무료 사용권 정책은 늘어난 레벨만큼 사용권을 준다. */
export function proclaimPolicy(state: GameState, policyId: string): ActionResult {
  const check = canProclaim(state, policyId);
  if (!check.ok) return check;
  const g = governanceOf(state);
  const slot = openSlotIndex(state) as number;
  const before = effectivePolicyLevel(state, policyId);
  g.slots[slot] = policyId;
  g.choices = [];
  g.resets = 0;
  grantPolicyTokens(state, policyId, before, effectivePolicyLevel(state, policyId));
  grantPolicyImmediate(state, policyId, before);
  state.log.push({ at: state.clockMinutes, text: `내정: ${policyDef(policyId)?.name ?? policyId} 반포.`, kind: 'info' });
  // 다음 칸이 이미 열려 있으면 후보를 바로 준비한다.
  ensureGovernanceOffer(state);
  return { ok: true, reason: null };
}

/** 효과 문장을 레벨 수치로 바꾼다(`+[20/40/60]%` → `+20%`, `[100/150/200] 씩` → `100씩`). */
export function policyTextAtLevel(policy: Policy, level: number): string {
  const idx = Math.max(0, level - 1);
  return policy.effectText
    .replace(/\[([^[\]]*\/[^[\]]*)\]/g, (_, body: string) => {
      const parts = body.split('/');
      return parts[Math.min(idx, parts.length - 1)].trim();
    })
    .replace(/([\d\]])\s([씩에])(?=\s)/g, '$1$2');
}

export interface GovernanceSlotView {
  index: number;
  /** 이 칸이 열리는 거점 레벨 */
  unlockLevel: number;
  unlocked: boolean;
  policyId: string | null;
  /** 지금 채울 칸인가(NEW) */
  open: boolean;
}

export interface GovernanceChoiceView {
  id: string;
  name: string;
  /** 반포 레벨 수치로 바꾼 효과 문장 */
  text: string;
  value: number;
}

export interface GovernanceView {
  slots: GovernanceSlotView[];
  /** 열린 빈 칸의 후보(없으면 빈 배열) */
  choices: GovernanceChoiceView[];
  reset: GovernanceResetCheck;
  /** 다음 칸이 열리는 거점 레벨(없으면 null) — `Lv.3 달성 시 새로운 정책 해제` */
  nextUnlockLevel: number | null;
  /** 반포한 정책 효과(정책 효과 목록) */
  enacted: GovernanceChoiceView[];
}

function choiceView(id: string, level: number): GovernanceChoiceView {
  const def = policyDef(id) as Policy;
  return { id, name: def.name, text: policyTextAtLevel(def, level), value: policyLevelValue(def, level) };
}

/** 거점 [내정] 탭에 보일 값. 열린 칸이 있으면 후보를 준비한다(상태가 바뀔 수 있다). */
export function governanceView(state: GameState): GovernanceView {
  const g = governanceOf(state);
  const unlocked = unlockedSlotCount(state);
  const open = openSlotIndex(state);
  const choices = ensureGovernanceOffer(state);
  return {
    slots: g.slots.map((policyId, index) => ({
      index,
      unlockLevel: RULES.slotUnlockCapitalLevels[index],
      unlocked: index < unlocked,
      policyId,
      open: index === open,
    })),
    choices: choices.map((id) => choiceView(id, RULES.policyLevel)),
    reset: canResetGovernance(state),
    nextUnlockLevel: nextSlotUnlockLevel(state),
    enacted: g.slots.filter((id): id is string => id !== null).map((id) => choiceView(id, effectivePolicyLevel(state, id))),
  };
}
