import type { UnitMods } from './battle';
import { stackReduction } from './classCounter';
import {
  STATIC_EFFECT_KINDS,
  type CombatEffect,
  type CombatEffectKind,
  type DynamicEffectKind,
  type StaticEffectKind,
} from '../spec/combat-effects';

export { COMBAT_EFFECT_KINDS, DYNAMIC_EFFECT_KINDS, STATIC_EFFECT_KINDS } from '../spec/combat-effects';
export type { CombatEffect, CombatEffectKind, DynamicEffectKind, StaticEffectKind } from '../spec/combat-effects';

/**
 * 전투 효과(combat effect) 어휘 — M4.
 *
 * 영웅 재능(`talent-effects.json`)·장비 효과(`equipment-effects.json`)는 같은 kind 어휘를 쓴다.
 * 이 모듈은 (1) 범위 굴림값·레벨 비례 항을 실제 수치로 풀고, (2) 한 유닛에 붙는 효과들을
 * `CombatKit`(kind → 합산 수치)으로 묶고, (3) 시작 능력치에 바로 들어가는 정적 효과를
 * `UnitMods` 로 바꾼다. 수치는 전부 스펙에서 온다(이 파일에는 규칙만 있다).
 */

/** 합산된 효과 1종. value 는 합, 나머지 매개변수는 가장 큰 값. */
export interface KitEntry {
  value: number;
  chancePct: number;
  thresholdPct: number;
  rounds: number;
  everyRounds: number;
  targets: number;
  extra: number;
  maxStacks: number;
  /** 출처별 값(회피처럼 독립 확률로 곱연산하는 kind 용) */
  parts: number[];
  /** 그중 장비 출처 값(origin = 'equipment') */
  gearParts: number[];
}

export type CombatKit = Partial<Record<DynamicEffectKind, KitEntry>>;

function lerp(range: [number, number] | undefined, t: number, fallback: number): number {
  if (!range) return fallback;
  const [a, b] = range;
  return Math.round((a + (b - a) * t) * 100) / 100;
}

/**
 * 범위·레벨 항을 실제 수치로 푼다.
 * @param roll 제작 굴림값(0~1). null 이면 스펙의 중간값(value)을 그대로 쓴다.
 * @param level 병사 레벨(perLevel 항)
 */
export function resolveEffect(effect: CombatEffect, roll: number | null, level: number): CombatEffect {
  const t = roll === null ? null : Math.min(1, Math.max(0, roll));
  const value = t === null ? effect.value : lerp(effect.range, t, effect.value);
  const chancePct = t === null ? effect.chancePct : effect.chanceRange ? lerp(effect.chanceRange, t, effect.chancePct ?? 0) : effect.chancePct;
  const extra = t === null ? effect.extra : effect.extraRange ? lerp(effect.extraRange, t, effect.extra ?? 0) : effect.extra;
  return {
    ...effect,
    value: value + (effect.perLevel ?? 0) * level,
    chancePct,
    extra,
    perLevel: undefined,
    range: undefined,
    chanceRange: undefined,
    extraRange: undefined,
  };
}

/** 효과가 이 병종·병과의 부대에 붙는가(scope 와 무관하게 조건만 본다). */
export function effectAppliesTo(effect: CombatEffect, soldierId: string, classId: string): boolean {
  if (effect.soldierId && effect.soldierId !== soldierId) return false;
  if (effect.classId && effect.classId !== classId) return false;
  return true;
}

function isStatic(kind: CombatEffectKind): kind is StaticEffectKind {
  return (STATIC_EFFECT_KINDS as readonly string[]).includes(kind);
}

/** 정적 효과 → 시작 능력치 보정. */
export function staticModsOf(effects: CombatEffect[]): Partial<UnitMods> {
  const mods: Partial<UnitMods> = {};
  for (const effect of effects) {
    if (!isStatic(effect.kind)) continue;
    const v = effect.value;
    switch (effect.kind) {
      case 'atkFlat':
        mods.atkFlat = (mods.atkFlat ?? 0) + v;
        break;
      case 'atkPct':
        mods.atkMul = (mods.atkMul ?? 1) + v / 100;
        break;
      case 'hpFlat':
        mods.hpFlat = (mods.hpFlat ?? 0) + v;
        break;
      case 'hpPct':
        mods.hpMul = (mods.hpMul ?? 1) * (1 + v / 100);
        break;
      case 'rangeBonus':
        mods.rangeBonus = (mods.rangeBonus ?? 0) + v;
        break;
      case 'lifestealPct':
        mods.lifesteal = (mods.lifesteal ?? 0) + v / 100;
        break;
      case 'damageReductionPct':
        mods.damageReduction = stackReduction(mods.damageReduction ?? 0, v / 100);
        break;
    }
  }
  return mods;
}

/** 동적 효과 → kind 별 합산표. */
export function buildKit(effects: CombatEffect[]): CombatKit {
  const kit: CombatKit = {};
  for (const effect of effects) {
    if (isStatic(effect.kind) || effect.kind === 'growth') continue;
    const kind = effect.kind as DynamicEffectKind;
    const prev = kit[kind];
    const entry: KitEntry = prev ?? {
      value: 0,
      chancePct: 0,
      thresholdPct: 0,
      rounds: 0,
      everyRounds: 0,
      targets: 0,
      extra: 0,
      maxStacks: 0,
      parts: [],
      gearParts: [],
    };
    entry.value += effect.value;
    entry.parts.push(effect.value);
    if (effect.origin === 'equipment') entry.gearParts.push(effect.value);
    entry.chancePct = Math.min(100, prev ? entry.chancePct + (effect.chancePct ?? 0) : (effect.chancePct ?? 0));
    entry.thresholdPct = Math.max(entry.thresholdPct, effect.thresholdPct ?? 0);
    entry.rounds = Math.max(entry.rounds, effect.rounds ?? 0);
    entry.everyRounds = Math.max(entry.everyRounds, effect.everyRounds ?? 0);
    entry.targets = Math.max(entry.targets, effect.targets ?? 0);
    entry.extra = Math.max(entry.extra, effect.extra ?? 0);
    entry.maxStacks = Math.max(entry.maxStacks, effect.maxStacks ?? 0);
    kit[kind] = entry;
  }
  return kit;
}

/** 패널 표시용 한 줄 요약. */
export function effectLabel(effect: CombatEffect): string {
  const v = Math.round(effect.value * 10) / 10;
  const sign = v >= 0 ? '+' : '';
  const chance = effect.chancePct !== undefined && effect.chancePct < 100 ? `${Math.round(effect.chancePct)}% 확률 ` : '';
  switch (effect.kind) {
    case 'atkFlat':
      return `공격력 ${sign}${v}`;
    case 'atkPct':
      return `공격력 ${sign}${v}%`;
    case 'hpFlat':
      return `HP ${sign}${v}`;
    case 'hpPct':
      return `HP ${sign}${v}%`;
    case 'rangeBonus':
      return `사거리 +${v}`;
    case 'moveBonus':
      return `이동 +${v}`;
    case 'lifestealPct':
      return `흡혈 ${v}%`;
    case 'damageReductionPct':
      return `피해 감소 ${v}%`;
    case 'dealtPct':
      return `주는 피해 ${sign}${v}%`;
    case 'takenPct':
      return `받는 피해 ${sign}${v}%`;
    case 'evasionPct':
      return `회피 ${v}%`;
    case 'ignoreEvasionPct':
      return `회피 무시 ${v}%`;
    case 'critChancePct':
      return `${Math.round(v)}% 치명타 ${effect.extra ?? 150}%`;
    case 'regenFlat':
      return `턴당 HP +${v}`;
    case 'regenPctMaxHp':
      return `턴당 최대 HP ${v}% 회복`;
    case 'procFixedAtkPct':
      return `${chance}고정 피해 공격력 ${v}%`;
    case 'fixedConvertPct':
      return `피해 ${v}% 고정 피해 전환`;
    case 'rageOnAttack':
      return `공격 시 분노 +${v}`;
    case 'rageRetainOnSkill':
      return `스킬 후 분노 ${v} 보류`;
    case 'rageMaxDelta':
      return `최대 분노 ${sign}${v}`;
    case 'atkPerKill':
      return `처치마다 공격력 +${v}`;
    case 'healReceivedPct':
      return `받는 회복 +${v}%`;
    case 'flatDamageTaken':
      return `받는 피해 -${v}`;
    case 'firstBelowHeal':
      return `HP ${effect.thresholdPct ?? 50}% 미만 시 ${v}% 회복`;
    case 'splashAtkPct':
      return `주변 ${effect.targets ?? 1}명 추가 피해 ${v}%`;
    case 'executeBelowPct':
      return `HP ${v}% 미만 즉시 처치`;
    case 'growth':
      return '재제작 성장';
    case 'damageCapDeferred':
      return `받는 피해 상한 ${v} (초과분은 이후 턴에 ${effect.extra ?? 50}%씩)`;
    case 'skillKillRecastPct':
      return `스킬로 처치 시 ${v}% 확률 재시전`;
    case 'skillGuardPerAdjacentPct':
      return `스킬 시전 시 주위 적 1명당 받는 피해 -${v}%`;
    case 'skillDistractPct':
      return `스킬 적중 시 ${chance}분심(턴마다 공격력 ${v}% 고정 피해)`;
    case 'bleedHealPct':
      return `2칸 내 출혈 발동 시 그 피해의 ${v}% 회복`;
    case 'seasonGrowth':
      return '계절마다 HP 또는 공격력 성장';
    case 'knockbackAtMaxRange':
      return '최대 사거리의 대상 1칸 격퇴';
    case 'bannerDrop':
      return `전사 시 HP ${Math.round(v)} 군기 드롭(주변 2칸 아군 피해 +20%·적 -20%)`;
    default:
      return `${effect.kind} ${sign}${v}`;
  }
}
