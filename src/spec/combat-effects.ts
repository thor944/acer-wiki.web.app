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
  // 원작 동일화 장비 12종(2026-12-26)
  /** 금 사슬갑옷: 한 번에 받는 피해 상한 value, 초과분은 다음 턴부터 턴마다 extra% 씩 */
  'damageCapDeferred',
  /** 대검: 액티브 스킬로 처치하면 value% 확률로 1번 더 시전 */
  'skillKillRecastPct',
  /** 무거운 방패: 액티브 스킬 시전 시 주위(1칸) 적 1명당 받는 피해 -value% (다음 행동까지) */
  'skillGuardPerAdjacentPct',
  /** 분심계: 스킬 적중 시 chancePct% 로 분심(턴마다 공격력 value% 고정 피해, rounds 턴). 그 피해의 extra% 를 1칸 내 targets 명에게 확산 */
  'skillDistractPct',
  /** 양손검: 2칸 내 적의 출혈(폭풍참)이 터질 때 그 피해의 value% 만큼 회복 */
  'bleedHealPct',
  /** 시간 깃발: 계절마다 성장(굴림값 < 0.5 면 HP (3+레벨)×10, 아니면 공격력 3+레벨) — 장비 인스턴스가 정적 효과로 바꾼다 */
  'seasonGrowth',
  /** 쌍극: 난무 받아넘기기 지속 +value 턴 */
  'parryRoundsBonus',
  /** 언월도: 찍기 대상을 바꿀 때 중첩 피해의 value% 를 비축 */
  'chopReservePct',
  /** 화궁 요원: 화염이 터질 때 주변(1칸) 화염도 추가로 터지고, 추가될 때마다 그 회차 피해 +value% */
  'fireChainPct',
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
