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
  // 영웅 재능 ④-1 일반 조건(2026-12-27)
  /** 기병(창) 재능: 공격받아 고정 피해를 받으면 그 고정 피해의 value% 회복 */
  'healOnFixedTakenPct',
  /** 도끼&방패 재능: 잃은 HP extra% 마다 흡혈 +value% */
  'lifestealPerMissingHp',
  /** 기병(도끼) 재능: everyRounds 번째 공격마다 그 공격 피해 +value% */
  'everyNthAttackDealtPct',
  /** 칼&방패 재능: 보호막이 있는 동안 받는 피해 value% */
  'takenWhileShieldedPct',
  /** 기병(활) 재능: 분노가 가득 찬 뒤 다음 공격(액티브 스킬) 피해 +value% */
  'dealtOnFullRagePct',
  /** 주변(1칸)에 아군이 없는 대상에게 주는 피해 +value% */
  'dealtVsIsolatedPct',
  /** 자신 주변(1칸)에 아군이 없을 때 받는 피해 value% */
  'takenWhenIsolatedPct',
  /** 자신 주변(1칸)에 아군이 없을 때 주는 피해 value% */
  'dealtWhenIsolatedPct',
  /** 적이 전사하면 그 자리 extra칸 내 아군 최대 targets 명 공격력 +value(최대 maxStacks 회) */
  'enemyDeathAtkFlat',
  /** 적이 전사하면 그 자리 extra칸 내 HP(%) 가장 낮은 아군이 최대 HP value% 회복 */
  'enemyDeathHealLowestPct',
  /** 아군이 전사하면 그 자리 extra칸 내 아군 최대 targets 명 최대 HP +value(최대 maxStacks 회) */
  'allyDeathHpFlat',
  /** 1칸 이동할 때마다 공격력 +value%(최대 maxStacks 회) */
  'atkPctPerMove',
  /** 분노를 상한보다 더 모을 수 있다(스킬 뒤 넘친 분노를 남긴다, 최대 상한의 2배) */
  'rageOverflow',
  /** 건물(성벽·봉수대·국경 수비대)의 공격을 value% 확률로 회피 */
  'evadeBuildingPct',
  /** 대상 보호막에 준 피해의 value% 만큼 보호막 획득 */
  'shieldStealPct',
  /** 보호막을 깨뜨리면 대상 extra칸 내 적 최대 targets 명에게 깨진 보호막의 value% 고정 피해 */
  'shieldBreakSplashPct',
  /** 병과 압도의 공격력 ±% 를 value% 로 바꾼다(맥도) */
  'counterAtkPctSet',
  // 영웅 재능 ④-2 창병 스킬(2026-12-27)
  /** 장창 찌르기 회복을 이미 잃은 HP 의 value% 로 바꾼다 */
  'skillHealMissingPct',
  /** 액티브 스킬 시전 시 HP(%) 가장 낮은 아군이 잃은 HP 의 value% 회복 */
  'skillHealLowestAlly',
  /** 병종 스킬 사거리(투사 범위·난무 돌진 범위) +value 칸 */
  'skillReachBonus',
  /** 액티브 스킬로 처치하면 분노 +value */
  'skillKillRage',
  /** 긴창 전용 장비(아군 수 × 레벨)를 아군 value 명 기준으로 고정 */
  'skillAlliesFixed',
  /** 액티브 스킬 피해 +value% */
  'skillDealtPct',
  /** 무장 해제된 대상에게 주는 피해 +value% */
  'dealtVsDisarmedPct',
  /** 양손검 출혈 회복 비율을 value% 로 바꾼다 */
  'bleedHealPctSet',
  /** 출혈 대상의 HP 회복 -value% */
  'bleedHealCutPct',
  /** 난무 공격 단계 +value(대상마다 타격 횟수) */
  'skillHitsBonus',
  /** 난무 받아넘기기 확률 +value% */
  'parryPctBonus',
  /** 받아넘기기 후 분노 +value */
  'rageOnParry',
  // 영웅 재능 ④-3 방패병 스킬(2026-12-27)
  /** 병종 스킬 지속 +value 턴(방어 자세·침묵) */
  'skillRoundsBonus',
  /** 방어 자세가 끝나면 잃은 HP 의 value% 회복 */
  'stanceEndHealPct',
  /** 돌격 뒤 막아내는 공격 횟수 +value */
  'blockBonus',
  /** 지진 해머 대상의 현재 분노 -value% */
  'skillRageCutPct',
  /** 돌파가 최대 스택이면 공격력 +value%, HP +extra% */
  'breakthroughFullPct',
  /** 검&방패 전용 장비(피격마다 다음 공격 +%) 를 value% 로 바꾼다 */
  'nextAttackOnHitTakenSet',
  /** 손도끼 튕김 +value 회 */
  'skillBounceBonus',
  // 영웅 재능 ④-4 궁병 스킬(2026-12-27)
  /** 강화 쇠뇌(전용 무기): 최대 사거리의 대상을 1칸 격퇴(방어 자세·병기 제외) */
  'knockbackAtMaxRange',
  /** 격퇴한 대상은 value 턴 동안 이동 불가 */
  'knockbackRootRounds',
  /** 강화 쇠뇌 활시위를 당긴 뒤 value 턴 사격 */
  'drawShots',
  /** 끝까지 당기기를 항상 최대 사거리 기준으로 계산 */
  'drawMaxDistance',
  /** 격려 시 아군마다 value% 확률로 디버프 1개 제거 */
  'cleanseOnEncouragePct',
  /** 중독된 대상에게 주는 피해 +value% */
  'dealtVsPoisonedPct',
  /** 중독 피해 +value% */
  'poisonDmgPct',
  /** 중독 대상 회복 감소 +value% */
  'poisonHealCutPct',
  /** 전용 장비 마비(기절) 확률 +value%(장비가 있을 때만) */
  'gearStunBonusPct',
  /** 연사 시 value% 확률로 1발 더 */
  'extraShotPct',
  /** everyRounds 발마다 대상 최대 HP value% 추가 피해 */
  'everyNthShotMaxHpPct',
  /** 전용 장비 회피 확률 +value%(장비가 있을 때만) */
  'gearEvasionBonusPct',
  /** 분산 사격 시 value% 확률로 대상 1명 추가 */
  'extraTargetPct',
  /** 불길 최고 레벨 +value */
  'fireMaxLevelBonus',
  /** 화염(불길) 피해 +value% */
  'fireDmgPct',
  /** 불화살이 value% 확률로 대상 옆(1칸) 적에게도 번진다 */
  'fireSpreadPct',
  /** 불길 안의 대상에게 주는 피해 +value% */
  'dealtVsBurningPct',
  // 영웅 재능 ④-5 기병 스킬(2026-12-27)
  /** 대도 찍기 피해 +value% */
  'chopDmgPct',
  /** 언월도(전용 무기) 찍기 비축 +value%(장비가 있을 때만) */
  'gearChopReserveBonusPct',
  /** 스위프 범위 안 가장 먼 대상 피해 +value% */
  'sweepFarDealtPct',
  // 군기(일반 장비, 2026-12-27 토르 기획안 #233)
  /** 군기: 전사하면 그 칸에 HP value(제작 굴림 [2-4]) 군기를 떨어뜨린다. 주변 2칸 아군 주는 피해 +20%, 적 주는 피해 -20% */
  'bannerDrop',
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
  /** 런타임 출처 표시(데이터 JSON 에는 없다): 장비 효과면 'equipment' — 회피는 장비 판정 → 스킬 판정 순서. */
  origin?: 'equipment';
}
