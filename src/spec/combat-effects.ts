/**
 * 전투 효과(combat effect) 어휘 — M4.
 *
 * 영웅 재능(`talent-effects.json`)·장비 효과(`equipment-effects.json`)가 같은 kind 어휘를 쓴다.
 * 스펙 계층에 두어 data → spec → core 방향을 지킨다(엔진 해석은 `src/core/effects.ts`).
 * `data/schema/{talent,equipment}-effects.schema.json` 의 kind enum 과 같아야 한다(테스트로 고정).
 */

export const STATIC_EFFECT_KINDS = [
  'atkFlat',
  'atkPct',
  'hpFlat',
  'hpPct',
  'rangeBonus',
  'lifestealPct',
  'damageReductionPct',
] as const;

export const DYNAMIC_EFFECT_KINDS = [
  // 피해 증감
  'dealtPct',
  'takenPct',
  'attackerAtkPct',
  'dealtVsMonsterPct',
  'dealtVsStunnedPct',
  'dealtVsHeroPct',
  'dealtAtFullHpPct',
  'dealtVsHighHpPct',
  'dealtVsLowerAtkPct',
  'dealtWhenOutnumberedPct',
  'dealtAfterRoundPct',
  'firstAttacksDealtPct',
  'missingHpDealtPct',
  'distanceDealtPct',
  'newTargetDealtPct',
  'vsMeleeAtkPct',
  'targetAtkBonusPct',
  'takenBeforeRoundPct',
  'takenAfterRoundPct',
  'takenVsHigherAtkPct',
  'meleeTakenPct',
  'rangedTakenPct',
  'flatDamageTaken',
  'ignoreReductionPct',
  'critChancePct',
  'fixedConvertPct',
  // 추가 피해
  'procFixedAtkPct',
  'currentHpBonusPct',
  'maxHpFixedPct',
  'newTargetMaxHpFixedPct',
  'executeBelowPct',
  'splashAtkPct',
  'killSplashAtkPct',
  'turnStartAoeMaxHpPct',
  'reflectMaxHpPct',
  'reflectFlat',
  // 회피
  'evasionPct',
  'ignoreEvasionPct',
  'evasionOnHitPct',
  'healOnEvadePct',
  'rageOnEvade',
  // 회복·보호막
  'regenFlat',
  'regenPctMaxHp',
  'regenPctCurrentHp',
  'regenBelowPctMaxHp',
  'healReceivedPct',
  'healOnAttack',
  'firstBelowHeal',
  'firstBelowBoost',
  'startShieldPctMaxHp',
  'startShieldAlliesPctMaxHp',
  'shieldEvery',
  'shieldBonusPct',
  'shieldOnHitMaxHpPct',
  'lifestealToShield',
  'healAlliesEvery',
  // 피격 중첩
  'nextAttackOnHitTakenPct',
  'lifestealPerHitTaken',
  'reductionPerHitTaken',
  'stunOnFixedTakenPct',
  'rageOnHitTakenPct',
  // 분노
  'rageOnAttack',
  'rageRetainOnSkill',
  'rageMaxDelta',
  'rageMaxPct',
  'rageStartFull',
  // 처치
  'atkPerKill',
  // 행동
  'extraActionPct',
  'moveBonus',
  'debuffImmunityPct',
  // 액티브 스킬 강화(전용 무기)
  'skillLifestealPct',
  'skillShieldPerTarget',
  'skillBonusMaxHpPct',
  'skillExtraPerAllyLevel',
  'skillStunChancePct',
  'skillDisarmPct',
  'skillHealArmyFlat',
  'skillHealSelf',
  'skillRageRefundPct',
  'skillRageAllies',
  'skillTargetsBonus',
  // 재제작 성장(명광 갑옷·백참도) — 인스턴스 성장치가 정적 효과로 바뀐다
  'growth',
] as const;

export type StaticEffectKind = (typeof STATIC_EFFECT_KINDS)[number];
export type DynamicEffectKind = (typeof DYNAMIC_EFFECT_KINDS)[number];
export type CombatEffectKind = StaticEffectKind | DynamicEffectKind;

export const COMBAT_EFFECT_KINDS: readonly CombatEffectKind[] = [...STATIC_EFFECT_KINDS, ...DYNAMIC_EFFECT_KINDS];

export interface CombatEffect {
  kind: CombatEffectKind;
  value: number;
  /** unit = 이 효과를 가진 부대, army = 조건에 맞는 출전 부대 전체 */
  scope: 'unit' | 'army';
  soldierId?: string;
  classId?: string;
  chancePct?: number;
  thresholdPct?: number;
  rounds?: number;
  everyRounds?: number;
  targets?: number;
  extra?: number;
  maxStacks?: number;
  /** 값 = value + perLevel × 병사 레벨 */
  perLevel?: number;
  /** 제작 굴림값(0~1)으로 보간하는 범위 */
  range?: [number, number];
  chanceRange?: [number, number];
  extraRange?: [number, number];
  note?: string;
}
