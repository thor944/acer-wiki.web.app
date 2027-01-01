import { buildingRule, specs } from '../spec';
import { nowMinutes } from './economy';
import {
  buildingLevel,
  effectivePolicyLevel,
  grantPolicyTokens,
  missingCost,
  pay,
  policyDef,
  type ActionResult,
  type Cost,
} from './management';
import type { GameState, PolicyResearchState } from './types';
import { grantPolicyImmediate } from './policy-extras';

/**
 * 연구소(관청) 정책 연구 — `management.json policy`, `buildings.research`.
 *
 * - 연구 대상: 거점 내정으로 반포한 정책(내정 칸에 있는 것)만. 반포는 1레벨 효과를 낸다.
 * - 연구는 반포한 정책을 Lv.2 → Lv.3 으로 올린다. 상한은 연구소 레벨(`policyLevelUnlock`).
 * - 비용 = costPerLevel × 목표 레벨, 시간 = minutesPerLevel × 목표 레벨 × 연구소 시간 배수.
 * - 정책마다 따로 연구할 수 있다(같은 정책은 한 번에 하나).
 * - 레벨마다 효과 수치가 같은 정책(외교·동맹 3종 등)은 올려도 달라지지 않아 연구 대상이 아니다.
 */
const RULES = specs.management.policy;
export const RESEARCH_ID = 'research';

export function researchList(state: GameState): PolicyResearchState[] {
  if (!Array.isArray(state.policyResearch)) state.policyResearch = [];
  return state.policyResearch;
}

function researchOf(state: GameState, policyId: string): PolicyResearchState | undefined {
  return state.policyResearch?.find((r) => r.id === policyId);
}

/** 연구소 레벨로 연구할 수 있는 정책 최고 레벨(연구소가 없으면 0). */
export function policyLevelCap(state: GameState): number {
  const level = buildingLevel(state, RESEARCH_ID);
  if (level < 1) return 0;
  let cap = 0;
  for (const [unlockAt, policyLevel] of Object.entries(buildingRule(RESEARCH_ID)?.policyLevelUnlock ?? {})) {
    if (level >= Number(unlockAt)) cap = Math.max(cap, policyLevel);
  }
  return Math.min(RULES.maxLevel, cap);
}

/** 다음 연구 상한이 오르는 연구소 레벨(더 없으면 null). */
export function nextCapUnlockLevel(state: GameState): number | null {
  const level = buildingLevel(state, RESEARCH_ID);
  const cap = policyLevelCap(state);
  const next = Object.entries(buildingRule(RESEARCH_ID)?.policyLevelUnlock ?? {})
    .filter(([at, lv]) => Number(at) > level && lv > cap)
    .map(([at]) => Number(at))
    .sort((a, b) => a - b);
  return next[0] ?? null;
}

/** 연구소 레벨에 따른 연구 시간 배수(레벨당 -timeMulPerLevel, 최소 minTimeMul). */
export function researchTimeMul(state: GameState): number {
  const rule = buildingRule(RESEARCH_ID);
  return Math.max(rule?.minTimeMul ?? 0.4, 1 - (rule?.timeMulPerLevel ?? 0) * buildingLevel(state, RESEARCH_ID));
}

export function policyResearchMinutes(state: GameState, targetLevel: number): number {
  return Math.max(1, Math.round(RULES.minutesPerLevel * targetLevel * researchTimeMul(state)));
}

export function policyResearchCost(targetLevel: number): Cost {
  const cost: Cost = {};
  for (const [key, value] of Object.entries(RULES.costPerLevel)) cost[key] = value * targetLevel;
  return cost;
}

/** 레벨을 올리면 효과 수치가 달라지는 정책인가. */
export function policyLevelsDiffer(policyId: string): boolean {
  const values = policyDef(policyId)?.levelValues ?? [];
  if (values.length < 2) return false;
  return values.some((v) => JSON.stringify(v) !== JSON.stringify(values[0]));
}

export interface PolicyResearchCheck {
  ok: boolean;
  reason: string | null;
  /** 지금 효과 레벨 */
  level: number;
  /** 연구하면 오를 레벨 */
  nextLevel: number;
  cost: Cost;
  minutes: number;
  /** 연구소 레벨로 가능한 최고 레벨 */
  cap: number;
}

export function canResearchPolicy(state: GameState, policyId: string): PolicyResearchCheck {
  const level = effectivePolicyLevel(state, policyId);
  const nextLevel = level + 1;
  const cap = policyLevelCap(state);
  const base: PolicyResearchCheck = {
    ok: false,
    reason: null,
    level,
    nextLevel,
    cost: policyResearchCost(nextLevel),
    minutes: policyResearchMinutes(state, nextLevel),
    cap,
  };
  if (!policyDef(policyId)) return { ...base, reason: '알 수 없는 정책' };
  if (level < 1) return { ...base, reason: '거점 내정에서 반포한 정책만 연구할 수 있습니다' };
  if (!policyLevelsDiffer(policyId)) return { ...base, reason: '레벨에 따라 효과가 달라지지 않는 정책입니다' };
  if (level >= RULES.maxLevel) return { ...base, reason: `정책 최대 Lv.${RULES.maxLevel}` };
  if (researchOf(state, policyId)?.researchingUntil != null) return { ...base, reason: '연구 중입니다' };
  if (cap < 1) return { ...base, reason: '연구소 Lv.1 필요' };
  if (nextLevel > cap) {
    const at = nextCapUnlockLevel(state);
    return { ...base, reason: at ? `연구소 Lv.${at} 달성 시 정책 Lv.${nextLevel} 연구` : `연구소 레벨로 정책 Lv.${cap}까지` };
  }
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function startPolicyResearch(state: GameState, policyId: string): ActionResult {
  const check = canResearchPolicy(state, policyId);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  const list = researchList(state);
  const own = researchOf(state, policyId);
  const until = state.clockMinutes + check.minutes;
  if (own) own.researchingUntil = until;
  else list.push({ id: policyId, level: check.level, researchingUntil: until });
  state.log.push({ at: state.clockMinutes, text: `${policyDef(policyId)?.name ?? policyId} Lv.${check.nextLevel} 연구 시작 (${check.minutes}분).`, kind: 'info' });
  return { ok: true, reason: null };
}

/** 끝난 연구를 반영한다(효과 레벨 +1, 무료 사용권 정책은 늘어난 만큼 지급). */
export function completePolicyResearch(state: GameState): void {
  for (const own of state.policyResearch ?? []) {
    if (own.researchingUntil === null || own.researchingUntil > state.clockMinutes) continue;
    const before = effectivePolicyLevel(state, own.id);
    own.level = Math.min(RULES.maxLevel, Math.max(own.level, before) + 1);
    own.researchingUntil = null;
    grantPolicyTokens(state, own.id, before, effectivePolicyLevel(state, own.id));
    grantPolicyImmediate(state, own.id, before);
    state.log.push({ at: state.clockMinutes, text: `${policyDef(own.id)?.name ?? own.id} Lv.${own.level} 연구 완료.`, kind: 'info' });
  }
}

/** 진행 중인 연구(남은 분 포함). */
export function researchingPolicies(state: GameState): { id: string; toLevel: number; minutesLeft: number }[] {
  return (state.policyResearch ?? [])
    .filter((r) => r.researchingUntil !== null)
    .map((r) => ({ id: r.id, toLevel: Math.max(r.level, effectivePolicyLevel(state, r.id)) + 1, minutesLeft: Math.max(0, (r.researchingUntil as number) - nowMinutes(state)) }));
}

/** 세이브 값 정리: 알 수 없는 정책·겹친 항목·잘못된 레벨은 버린다(필드가 없는 v7 세이브는 빈 목록). */
export function normalizePolicyResearch(raw: unknown): PolicyResearchState[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(specs.policies.policies.map((p) => p.id));
  const seen = new Set<string>();
  const out: PolicyResearchState[] = [];
  for (const item of raw as Partial<PolicyResearchState>[]) {
    if (!item || typeof item.id !== 'string' || !known.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const level = Number.isInteger(item.level) ? Math.max(0, Math.min(RULES.maxLevel, item.level as number)) : 0;
    const until = typeof item.researchingUntil === 'number' && Number.isFinite(item.researchingUntil) ? item.researchingUntil : null;
    out.push({ id: item.id, level, researchingUntil: until });
  }
  return out;
}

/** 지금 바로 연구를 시작할 수 있는 반포 정책이 있는가(탭 NEW 배지). */
export function canResearchAny(state: GameState): boolean {
  return (state.governance?.slots ?? []).some((id) => !!id && canResearchPolicy(state, id).ok);
}
