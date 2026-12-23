/**
 * 병과 상성(압도) — 원작 위키 병사 패시브 문구 그대로.
 *
 * 순환: 창병 → 기병 → 방패병 → 궁병 → 창병 (화살표 쪽을 압도한다).
 * - 우위 병과가 공격: 공격력 +40%, 대상 피해 감소 20%p 무시
 * - 열세 병과가 공격(= 대상이 공격자를 압도): 공격자 공격력 -40%
 * - 같은 병과·대각선(창병↔방패병, 궁병↔기병)·야수·병기: 보정 없음
 * - 예외: 기병 활(`cavalry_bow`)은 방패병 상대로 +20%·10% 무시, 방패병에게 맞을 때 공격자 -20%
 * - 투석차(`catapult`) 건물 압도: 건물(성벽·초소·거점 등)을 칠 때 고정 공격력 +2
 *
 * 수치는 `data/specs/battle.json design.affinity` 에서 읽는다. 한 번의 공격 판정은
 * `getCounterModifiers` 한 번으로 끝난다 — 우위(+)와 열세(-)는 서로 배타라 겹쳐 들어가지 않는다.
 */
import { specs } from '../spec';
import type { AffinityRule, BattleSpec } from '../spec/types';

export type CounterMatchup = 'advantage' | 'disadvantage' | 'neutral';

/** 상성 판정에 필요한 최소 정보(전투 유닛·병사 스펙 모두 이 모양으로 넘긴다). */
export interface CounterSide {
  classId: string;
  soldierId?: string;
}

export interface CounterModifiers {
  /** 공격자 공격력 % (+40 / -40 / +20 / -20 / 0) */
  atkModPct: number;
  /** 대상 피해 감소에서 빼는 %p (20 / 10 / 0) */
  ignoreDmgReductionPct: number;
  /** 고정 공격력 가산(투석차 건물 압도 +2) */
  flatAtkBonus: number;
  /** 적용된 패시브 이름(`기병 압도` · `건물 압도`), 없으면 null */
  label: string | null;
}

export interface CounterOptions {
  /** 대상이 건물(성벽·초소·거점 수비 시설) 안에 있는가 */
  vsBuilding?: boolean;
  rules?: BattleSpec;
}

const NONE: CounterModifiers = { atkModPct: 0, ignoreDmgReductionPct: 0, flatAtkBonus: 0, label: null };

function cap(id: string): string {
  return `${id.charAt(0).toUpperCase()}${id.slice(1)}`;
}

function table(rules?: BattleSpec): Record<string, AffinityRule> {
  return (rules ?? specs.battle).design.affinity;
}

/** 병과 공통 규칙(`spearVsCavalry`) — 병과 id 가 아닌 값(note 등)은 무시한다. */
function classRule(attackerClass: string, defenderClass: string, rules?: BattleSpec): AffinityRule | undefined {
  const rule = table(rules)[`${attackerClass}Vs${cap(defenderClass)}`];
  return rule && typeof rule === 'object' ? rule : undefined;
}

/** 병사 예외 규칙(`cavalry_bowVsShield`)이 있으면 그것, 없으면 병과 공통 규칙. */
function sideRule(owner: CounterSide, otherClass: string, rules?: BattleSpec): AffinityRule | undefined {
  if (owner.soldierId) {
    const own = table(rules)[`${owner.soldierId}Vs${cap(otherClass)}`];
    if (own && typeof own === 'object') return own;
  }
  return classRule(owner.classId, otherClass, rules);
}

export function className(classId: string): string {
  return specs.soldiers.classes.find((c) => c.id === classId)?.name ?? classId;
}

/** `○○ 압도` 이름 — 이 병과가 압도하는 병과 기준. */
export function dominanceLabel(dominatedClass: string): string {
  return `${className(dominatedClass)} 압도`;
}

/** 공격자 병과 기준 상성. 순환 4쌍만 우위/열세, 나머지는 neutral. */
export function getCounterMatchup(attackerClass: string, defenderClass: string, rules?: BattleSpec): CounterMatchup {
  if (attackerClass === defenderClass) return 'neutral';
  if (classRule(attackerClass, defenderClass, rules)) return 'advantage';
  if (classRule(defenderClass, attackerClass, rules)) return 'disadvantage';
  return 'neutral';
}

/**
 * 공격 1회의 상성 보정(단일 판정). 우위면 공격자 패시브, 열세면 대상 패시브의 '피격 시' 수치만 쓴다.
 * 건물 공격이면 공격자의 `<병사id>VsBuilding` 고정 공격력을 더한다.
 */
export function getCounterModifiers(attacker: CounterSide, defender: CounterSide, options: CounterOptions = {}): CounterModifiers {
  const { rules, vsBuilding = false } = options;
  let out: CounterModifiers = NONE;
  const matchup = getCounterMatchup(attacker.classId, defender.classId, rules);
  if (matchup === 'advantage') {
    const rule = sideRule(attacker, defender.classId, rules);
    out = {
      atkModPct: rule?.atkPct ?? 0,
      ignoreDmgReductionPct: rule?.ignoreReductionPct ?? 0,
      flatAtkBonus: 0,
      label: dominanceLabel(defender.classId),
    };
  } else if (matchup === 'disadvantage') {
    const rule = sideRule(defender, attacker.classId, rules);
    out = { atkModPct: rule?.incomingAtkPct ?? 0, ignoreDmgReductionPct: 0, flatAtkBonus: 0, label: dominanceLabel(attacker.classId) };
  }
  if (vsBuilding && attacker.soldierId) {
    const flat = table(rules)[`${attacker.soldierId}VsBuilding`]?.flatAtk ?? 0;
    if (flat !== 0) out = { ...out, flatAtkBonus: out.flatAtkBonus + flat, label: out.label ?? '건물 압도' };
  }
  return out;
}

/**
 * 피해 감소 중첩 — 원작대로 곱연산: 1 − (1 − a)(1 − b). 상한 없음(여러 개를 겹쳐도 100% 미만으로 수렴).
 * 예) 60% + 60% → 84% (16% 피격).
 */
export function stackReduction(a: number, b: number): number {
  const x = Math.min(1, Math.max(0, a));
  const y = Math.min(1, Math.max(0, b));
  return 1 - (1 - x) * (1 - y);
}

/** 피해 감소에서 무시 %p 를 뺀다(0 아래로 내려가지 않는다). 둘 다 0~1 비율. */
export function applyIgnoreReduction(damageReduction: number, ignore: number): number {
  return Math.max(0, damageReduction - ignore);
}

/** 병사 상세의 패시브 설명 한 줄(이 병사가 가진 압도가 없으면 null). */
export function dominanceText(
  soldier: { id: string; classId: string },
  rules?: BattleSpec,
  /** 병과 이름(스킨별 표기). 기본은 스펙 이름. */
  nameOf: (classId: string) => string = className,
): { name: string; text: string } | null {
  const building = table(rules)[`${soldier.id}VsBuilding`]?.flatAtk;
  if (building) return { name: '건물 압도', text: `건물 공격 시 공격력 +${building}` };
  const target = specs.soldiers.classes.find((c) => classRule(soldier.classId, c.id, rules))?.id;
  if (!target) return null;
  const rule = sideRule({ classId: soldier.classId, soldierId: soldier.id }, target, rules);
  if (!rule) return null;
  const name = nameOf(target);
  const parts = [`${name} 공격 시 공격력 +${rule.atkPct ?? 0}%`];
  if (rule.ignoreReductionPct) parts[0] += `, 피해 감소 ${rule.ignoreReductionPct}% 무시`;
  const incoming = rule.incomingAtkPct ? ` / ${name}에게 피격 시 공격자 공격력 ${rule.incomingAtkPct}%` : '';
  return { name: `${name} 압도`, text: `${parts[0]}${incoming}` };
}

/** 내 병사가 적 병사 무리와 맞붙을 때의 전체 상성: 하나라도 우위·열세가 있으면 그 쪽, 둘 다 있으면 mixed. */
export function summarizeMatchup(mine: readonly string[], foes: readonly string[], rules?: BattleSpec): CounterMatchup | 'mixed' {
  let adv = false;
  let dis = false;
  for (const a of mine) {
    for (const d of foes) {
      const m = getCounterMatchup(a, d, rules);
      if (m === 'advantage') adv = true;
      else if (m === 'disadvantage') dis = true;
    }
  }
  if (adv && dis) return 'mixed';
  return adv ? 'advantage' : dis ? 'disadvantage' : 'neutral';
}
