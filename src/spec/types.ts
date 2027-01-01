import type { CombatEffect, CombatEffectKind } from './combat-effects';

/**
 * data/specs/*.json 의 타입. 스펙 JSON 이 유일한 수치 원천이며 코드에는 수치를 하드코딩하지 않는다.
 */

export interface Range {
  min: number;
  max: number;
}

export interface SoldierStats {
  rageStart: number | null;
  rageMax: number | null;
  moveRange: number | null;
  attackRange: number | null;
  attackSpeed: number | null;
  marchSpeed: number | null;
  foodUpkeep: number | null;
}

export interface SoldierLevel {
  level: number;
  hp: number;
  atk: number;
}

export interface SkillLevelRow {
  [column: string]: string;
}

export interface SoldierSkill {
  id: string;
  name: string;
  type: string;
  description: string;
  notes: string[];
  levels: SkillLevelRow[] | null;
  raw_text: string;
}

export interface Soldier {
  id: string;
  name: string;
  classId: string;
  className: string;
  isSiege: boolean;
  stats: SoldierStats;
  levels: SoldierLevel[];
  skills: SoldierSkill[];
  heroesAllowed: string[];
  exclusiveWeaponName: string;
}

export interface SoldierClass {
  id: string;
  name: string;
  marchSpeed: number;
  description: string;
}

export interface SoldiersSpec {
  specVersion: string;
  classes: SoldierClass[];
  soldiers: Soldier[];
}

export interface HeroTalent {
  text: string;
  maxStack: number | null;
}

export interface Hero {
  id: string;
  name: string;
  boundSoldierName: string | null;
  boundSoldierId: string | null;
  stats: { hp: Range | null; atk: Range | null };
  skill: { name: string; description: string; ranges?: (Range | null)[] } | null;
  talents: { basic: HeroTalent[]; intermediate: HeroTalent[]; advanced: HeroTalent[] };
}

export interface HeroesSpec {
  specVersion: string;
  heroes: Hero[];
}

export interface Equipment {
  id: string;
  name: string;
  kind: 'general' | 'exclusive';
  slot: string;
  forSoldierId: string | null;
  unlock: { smithyLevel: number | null; note?: string | null };
  stats: { hp: Range | null; atk: Range | null };
  effectText: string;
  effectRanges: (Range | null)[];
}

export interface EquipmentSpec {
  specVersion: string;
  counts: { general: number; exclusive: number };
  equipment: Equipment[];
}

export interface Policy {
  id: string;
  code: string;
  name: string;
  effectText: string;
  levelValues: (number | string)[] | null;
  requires: string;
  /** 위키에 없는 설계 정책(policy_052~)은 'design' */
  provenance?: 'wiki' | 'secondary' | 'design';
}

export interface PoliciesSpec {
  specVersion: string;
  policies: Policy[];
}

export interface Monster {
  name: string;
  appearsIn?: string;
  moveRange?: number;
  attackRange?: number;
  rageStart?: number;
  rageMax?: number;
  traits: string[];
  raw_lines: string[];
}

export interface MonstersSpec {
  specVersion: string;
  monsters: Monster[];
}

/** 원작 pawnAttr 짐승·산적 한 종(data/specs/lands.json). */
export interface LandPawn {
  id: number;
  name: string;
  attackRange: number;
  moveRange: number;
  rageMax: number;
  rageStart: number;
  /** 모든 레벨 skill 의 합집합(보고용). 전투는 levels[].skills 를 쓴다. */
  skills: number[];
  /** 레벨별 HP·공격·skill(호박벌은 레벨마다 11501/11502/11503) */
  levels: Array<{ level: number; hp: number; atk: number; skills: number[] }>;
}

/** 원작 pawnSkill 한 행(짐승·산적 사용분). use_type 0 = 상시(패시브), 1 = 분노가 차면 시전. */
export interface PawnSkillDef {
  id: number;
  name: string;
  type: number;
  useType: number;
  target: number | null;
  value: number | null;
  params: number[];
  descParams: string[];
  desc: string;
}

/** 원작 landAttr 편성 한 칸: 짐승·산적 id, 9×9 전장 좌표(1~9), 레벨. */
export interface LandArmyEntry {
  pawn: number;
  x: number;
  y: number;
  level: number;
}

/** 원작 landAttr 한 행(자원지 레벨 = id 천의 자리). */
export interface LandRow {
  id: number;
  plotLevel: number;
  /** 원작 땅 HP(-1 = 보스 땅). 지금 구조에는 쓰는 곳이 없다(보고용). */
  hp: number;
  size: string;
  uiLv: number;
  /** 원작 체력 소모. 지금 구조에는 쓰는 곳이 없다(보고용). */
  stamina: number;
  /** 원작 둔전 시간(초). 지금 구조에는 쓰는 곳이 없다(보고용). */
  garrisonSeconds: number;
  /** armys_3·4·5 */
  armys: Partial<Record<'3' | '4' | '5', LandArmyEntry[]>>;
}

export interface LandsSpec {
  specVersion: string;
  armyByPlotKind: Record<string, '3' | '4' | '5'>;
  pawns: LandPawn[];
  skillDefs: PawnSkillDef[];
  lands: LandRow[];
}

/** 병과 압도 한 줄(`battle.json design.affinity`). 계산은 `src/core/classCounter.ts`. */
export interface AffinityRule {
  /** 우위 쪽이 공격할 때 공격력 % (+40) */
  atkPct?: number;
  /** 우위 쪽이 공격할 때 무시하는 대상 피해 감소 %p (20) */
  ignoreReductionPct?: number;
  /** 우위 쪽이 열세 쪽에게 공격받을 때 공격자 공격력 % (-40) */
  incomingAtkPct?: number;
  /** 건물 공격 시 고정 공격력(투석차 +2) */
  flatAtk?: number;
}

export interface BattleSpec {
  specVersion: string;
  verified: {
    rageGainOnAttack: number;
    rageGainOnHit: number;
    activeAtRageMax: boolean;
    unitsWithoutRage: string[];
  };
  design: {
    gridMovement: { metric: string; blockedByTerrain: string[]; attackLine?: 'orthogonal' | 'any'; note?: string };
    damage: { formula: string; critable: boolean; minDamage: number };
    turnOrder: { by: string; tieBreak: string };
    affinity: Record<string, AffinityRule>;
    maxTargetsPerSkill: number;
    battleTimeoutTurns: number;
    retreatAllowedDuringBattle: boolean;
  };
}

export interface TerrainDef {
  id: string;
  name: string;
  moveCost: number;
  passable: boolean;
  defenseMod: number;
}

export interface PlotDef {
  id: string;
  name: string;
  resource: string;
  yieldPerHour: number;
  levels: number[];
  rewardItem: string;
  defenseBase: number;
}

export interface BuildingDef {
  id: string;
  name: string;
  maxLevel: number;
  cost: Record<string, number>;
  effect: string;
}

export interface LandMixSpec {
  id: string;
  referenceTiles: number;
  plotTilesByLevel: Record<string, number>;
  ironShare: number;
  waterShare: number;
  mountainShare: number;
  hillShare: number;
  forestShare: number;
  structureChance: number;
  clearingSize: number;
  /** 물·산을 빼고 구조물·빈터로 쓸 수 있게 남아야 하는 최소 비율(모자라면 지형을 다시 뽑는다) */
  minSpareShare: number;
  note?: string;
}

export interface MapSpec {
  specVersion: string;
  grid: {
    width: number;
    height: number;
    mvpWidth: number;
    mvpHeight: number;
    tilePx: number;
    /** 원작 비율 지도(map.json landMix)로 만든 대전. 없으면 예전 300×300 규칙. */
    landMix?: string;
    /** AI 가 짐승이 지키는 자원지로 넓힐 수 있는 최고 레벨(없으면 짐승 칸은 못 넓힌다). */
    aiClaimPlotMaxLevel?: number;
  };
  /** 원작 지도 칸 비율 */
  landMix?: LandMixSpec;
  terrain: TerrainDef[];
  plots: PlotDef[];
  plotLevelScale: Record<string, number>;
  /** Lv.4~5 고레벨 자원지(지도 생성 뒤 시작 후보에서 먼 곳에 드물게) */
  highPlots?: {
    baseMaxLevel: number;
    kinds: string[];
    levels: { level: number; chance: number; minStartDistance: number; tileLevelBonus: number }[];
    note?: string;
  };
  /** 자원지 수비 짐승: 레벨별 후보(kinds 가 있으면 그 자원지에서만). 짐승은 자원지에만 있다. */
  plotBeasts?: {
    chance: number;
    /** power: 같은 레벨 다른 짐승 대비 HP·공격력 배율(없으면 1) */
    byLevel: Record<string, { name: string; kinds?: string[]; power?: number }[]>;
    note?: string;
  };
  levelDistanceScale: number;
  resources: { id: string; name: string; premium?: boolean; item?: boolean }[];
  buildings: BuildingDef[];
  structures: { id: string; name: string; maxLevel: number }[];
  capture: { protectionMinutesAfterCapture: number; neutralBeastRespawnHours: number };
  economy: {
    startResources: Record<string, number>;
    tickMinutes: number;
    storage: { baseCap: number; capPerBuildingLevel: number };
    claimCost: { foodPerTile: number; foodPerPlotLevel: number; foodPerStructure: number };
  };
}

export interface DifficultyDef {
  id: string;
  name: string;
  startCandidates: number;
  aiLordCount: { small: number; medium: number; large: number };
  aiAggression: number;
  aiGrowthPerHour: number;
  playerBonus: { startSoldiers: number };
}

export interface DifficultySpec {
  specVersion: string;
  difficulties: DifficultyDef[];
  aiLords: Record<'small' | 'medium' | 'large', { tiles: [number, number]; hpMul: number; atkMul: number }>;
}

/* ── M2 경영 스펙 (data/specs/management.json) ─────────────────────────── */

export interface BuildRule {
  /** 동시에 진행하는 본성 건설 수 */
  slots: number;
  /** 그 뒤에 대기시킬 수 있는 건설 수 */
  queueSlots: number;
  /** 건설 시간(초) = secondsBase × 목표 레벨^secondsLevelPow */
  secondsBase: number;
  secondsLevelPow: number;
  costPerLevelMul: number;
  /** 거점 레벨 → 그 레벨에 해금되는 본성 건물 id. 표에 없는 건물은 처음부터 지을 수 있다. */
  unlockByCapitalLevel?: Record<string, string[]>;
  note?: string;
}

export interface RecruitRule {
  minutesPerSoldier: number;
  /** 병사 1명(대기열 1칸) 모집 시간(분): 가장 약한 병종 ~ 가장 강한 병종 */
  orderMinutesMin: number;
  orderMinutesMax: number;
  /** 병사 1기 시간당 식량 유지비(경제 배율 없음) */
  upkeepFoodPerSoldier: number;
  queueBase: number;
  costPerSoldier: Record<string, number>;
  levelCostMul: number;
  trainMinutesPerLevel: number;
  /** 동시에 걸 수 있는 훈련 수(연병장 훈련 대기열) */
  trainQueueSize: number;
  note?: string;
}

export interface BuildingRule {
  kind: 'core' | 'storage' | 'recruit' | 'craft' | 'policy' | 'train' | 'hero' | 'defense' | 'multiplayer' | 'hospital' | 'diplomacy' | 'market';
  levelGate?: boolean;
  resources?: string[];
  classes?: string[];
  soldierLevelUnlock?: Record<string, number>;
  /** 군영 레벨(키) → 그 레벨에서 새로 해금되는 병종 id(부대 편성 랜덤 모집 풀) */
  soldierUnlock?: Record<string, string[]>;
  refineUnlockLevel?: number;
  exclusiveUnlockLevels?: number[];
  policyLevelUnlock?: Record<string, number>;
  timeMulPerLevel?: number;
  minTimeMul?: number;
  recruitTimeMulPerLevel?: number;
  heroSlots?: Record<string, number>;
  defensePerLevel?: number;
  /** 수비 보정이 붙는 곳: 'capital' = 내성 칸, 그 밖 = 내가 가진 그 구조물 칸(예: fortress). */
  defenseOn?: string[];
}

/** 전용 무기 랜덤 옵션 1종(management.json exclusiveOptions.pool). */
export interface ExclusiveOptionDef {
  id: string;
  name: string;
  /** 전투 효과 kind(effects 어휘) */
  kind: CombatEffectKind;
  /** 수치 범위 [최소, 최대] */
  range: [number, number];
  /** 추첨 가중치(기본 1) */
  weight?: number;
}

export interface ExclusiveOptionRules {
  slots: number;
  maxLocked: number;
  rerollCost: Record<string, number>;
  lockFixerCost: number;
  pool: ExclusiveOptionDef[];
  rules?: string[];
}

/** 부대 편성 랜덤 모집 규칙(management.json draft). */
export interface DraftRules {
  /** 한 번에 보여 줄 선택지 수 */
  choices: number;
  /** 모집 1회당 무료 다시 뽑기 횟수 */
  freeRerolls: number;
  /** 무료 횟수를 다 쓴 뒤 다시 뽑기 비용 */
  rerollCost: Record<string, number>;
  /** 선택지 하나를 고르면 모집되는 병사 수 */
  batch: number;
  /** 병종 1종을 해제할 수 있는 군영 레벨 */
  unlockLevels: number[];
  rules?: string[];
}

/** 병원 규칙(management.json hospital). 치료 시간 감소율은 buildings.hospital.timeMulPerLevel. */
export interface HospitalRules {
  /** 병원 레벨(키) 이상에서 잃은 병사 1기가 부상병이 될 확률(0~1). 키 이하 중 가장 큰 값을 쓴다 */
  woundChanceByLevel: Record<string, number>;
  /** 병원 레벨당 부상병 수용량 */
  capacityPerLevel: number;
  /** 치료 대기열 기본 칸 수 */
  queueBase: number;
  /** 한 번에 치료하는 최대 수 */
  batchMax: number;
  /** 1기 치료 시간(분) */
  minutesPerSoldier: number;
  /** 1기 치료 비용(Lv.1) */
  costPerSoldier: Record<string, number>;
  /** 레벨당 비용 배율 */
  levelCostMul: number;
  /** 치료 시간 최소 배율 */
  minTimeMul: number;
  rules?: string[];
}

/** 거점 내정 규칙(management.json governance). */
export interface GovernanceRules {
  /** 정책 칸 i 가 열리는 거점 레벨(칸 수 = 배열 길이) */
  slotUnlockCapitalLevels: number[];
  /** 후보 수 */
  choices: number;
  /** 칸마다 무료 초기화 횟수 */
  freeResets: number;
  /** 무료 횟수를 다 쓴 뒤 초기화 비용 */
  resetCost: Record<string, number>;
  /** 내정으로 반포한 정책의 효과 레벨 */
  policyLevel: number;
  /** policies.json requires 의 건물 이름 → 건물 id(map.json 이름과 다른 것만) */
  requiresAliases?: Record<string, string>;
  rules?: string[];
}

export interface LandSystemsSpec {
  note: string;
  stamina: { max: number; regenMinutesPerPoint: number; provenance: string; note: string };
  landHp: { damagePerSurvivingUnit: number; provenance: string; note: string };
  garrison: { provenance: string; note: string };
}

export interface BattlefieldSpec {
  note: string;
  scene: {
    id: number;
    type: number;
    cols: number;
    rows: number;
    origin: [number, number];
    obstacles: Array<{ point: [number, number]; size: [number, number] }>;
    walls: Array<[number, number]>;
    appliesTo: string;
  };
  /** 수비 건물 유닛(성벽 7003·변새막사 7002·이정속 7001) */
  buildingPawns: BuildingPawnSpec[];
  buildingPawnsNote: string;
}

export interface BuildingPawnSpec {
    pawn: number;
    building: string;
    buildBase: number;
    name: string;
    attackRange: number;
    moveRange: number;
    rageMax: number;
    hpBase: number;
    hpPerLevel: number;
    atkBase: number;
    atkPerLevel: number;
    maxLevel: number;
    provenance: string;
    mappingNote?: string;
}

export interface ManagementSpec {
  /** 원작 전장 장애물·벽(scene grid)과 성벽 수비 유닛(4단계) */
  battlefield: BattlefieldSpec;
  /** 원작 땅 hp·체력 소모·둔전 시간을 쓰는 최소 시스템(3단계) */
  landSystems: LandSystemsSpec;
  specVersion: string;
  provenance: string;
  source: { derivedFrom: string[]; note?: string };
  build: BuildRule;
  recruit: RecruitRule;
  buildings: Record<string, BuildingRule>;
  craft: {
    baseCost: Record<string, number>;
    costMulByKind: Record<string, number>;
    effectPoolSize: number;
    effectsPerItem: number;
    recraftCost: Record<string, number>;
    growthMaxRecrafts: number;
    growthPctPerRecraft: number;
    growthStats: Record<string, ('atkPct' | 'hpPct' | 'lifestealPct' | 'damageReductionPct')[]>;
    exclusiveRefineCaps: Record<string, number>;
    rules?: string[];
    note?: string;
  };
  talent: TalentRules;
  refine: { maxLevel: number; ironPerLevel: number; coinPerLevel: number; fixerPerRefine: number; atkMulPerLevel: number; hpMulPerLevel: number };
  hero: { cost: Record<string, number>; maxStacks: number; note?: string };
  /** 전용 무기 랜덤 옵션(리롤·고정기 잠금) */
  exclusiveOptions: ExclusiveOptionRules;
  /** 연구소(관청) 정책 연구: 내정으로 반포한 정책을 Lv.2·3 으로 올린다. */
  policy: { maxLevel: number; costPerLevel: Record<string, number>; minutesPerLevel: number; rules?: string[] };
  party: { maxSquads: number; squadsByCapitalLevel: number[]; soldiersByCapitalLevel: number[]; reserveMax: number; note?: string };
  /** 부대 편성 랜덤 모집(3지선다·무료 다시 뽑기) */
  draft: DraftRules;
  /** 병원: 부상병 입원·치료 */
  hospital: HospitalRules;
  /** 거점 내정: 정책 칸·3지선다 반포 */
  governance: GovernanceRules;
  battle: {
    frontDistance: number;
    rowSpacing: number;
    terrainDefenseScale: number;
    structureDefense: Record<string, number>;
    /** 수비 피해 감소 층(층별 상한·최종 상한) */
    defenseLayers: { layerCap: number; totalCap: number; rules?: string[] };
    skillCooldownRounds: number;
    monster: { rageStart: number; rageMax: number; attackSpeed: number; level: number };
    aiDefender: {
      soldierBySize: Record<string, string>;
      soldiersPerTile: number;
      minSoldiers: number;
      maxSoldiers: number;
      level: number;
    };
    note?: string;
  };
  scrollTraining: { scrollsPerLevel: number; note?: string };
  rewards: { captureCoin: number; beastCoin: number; beastFood: number; capitalCoin: number };
}

export type TalentTier = 'basic' | 'intermediate' | 'advanced';

/** 영웅 초상화 급수·다시 그리기·재능 해금 규칙(M4, management.json talent). */
export interface TalentRules {
  provenance?: string;
  grades: string[];
  firstDrawOdds: Record<string, number>;
  promoteOdds: Record<string, Record<string, number>>;
  pityRedraws: Record<string, number>;
  fragmentsPerRedraw: Record<string, number>;
  coinPerFragment: number;
  tierUnlockGrade: Record<TalentTier, string>;
  fateExtraAdvanced: number;
  slotsPerTier: Record<TalentTier, number>;
  enhanceGrades: string[];
  statPctPerEnhance: number;
  rules?: string[];
}

/* ── 재능·장비 전투 효과 해석표 (M4) ──────────────────────────────────────── */

export interface TalentEffectRow {
  text: string;
  maxStack: number;
  effects: CombatEffect[];
  inert?: string;
}

export interface TalentEffectEntry {
  id: string;
  name: string;
  boundSoldierId: string | null;
  tiers: Record<TalentTier, TalentEffectRow[]>;
}

export interface TalentEffectsSpec {
  specVersion: string;
  provenance: string;
  notes?: string[];
  coverage: { total: number; mapped: number };
  heroes: TalentEffectEntry[];
}

export interface EquipmentEffectEntry {
  id: string;
  name: string;
  kind: 'general' | 'exclusive';
  source?: string;
  effects: CombatEffect[];
  inert?: string;
}

export interface EquipmentEffectsSpec {
  specVersion: string;
  provenance: string;
  notes?: string[];
  coverage: { total: number; mapped: number };
  items: EquipmentEffectEntry[];
}

/* ── 정책 효과 해석표 (data/specs/policy-effects.json) ──────────────────── */

export type PolicyEffectKind =
  | 'productionFlat'
  | 'productionPct'
  | 'buildTimePct'
  | 'recruitTimePct'
  | 'storageFlat'
  | 'recruitLevelChance'
  | 'recruitQueue'
  | 'armyCap'
  | 'captureRewardPct'
  | 'captureLootPct'
  | 'defenderHpPct'
  | 'attackerAtkPct'
  | 'hpFlatAll'
  | 'atkFlatAll'
  | 'level1StatPct'
  | 'monsterDamagePct'
  | 'regenPerTurn'
  | 'maxLevelDamagePct'
  | 'levelGapDamagePct'
  | 'classLifestealPct'
  | 'classDamageTakenPct'
  | 'classDamagePct'
  | 'classStatPct'
  | 'recraftFreeChance'
  | 'freeCraftTokens'
  | 'freeRecruitTokens'
  | 'freeTrainTokens'
  | 'hospitalQueue'
  | 'healTimePct'
  | 'freeHealTokens'
  | 'productionPctIfAbove'
  | 'byproductPct'
  | 'diplomacy'
  | 'marchTimePct'
  | 'outpostLinkMul'
  | 'lumberScrollChance'
  | 'outpostLimitFlat'
  | 'marketFeeDiscountPct'
  | 'merchantTripPct'
  | 'capitalFallReward'
  | 'garrisonChestFlat'
  | 'seasonScroll'
  | 'seasonFixer'
  | 'outpostLevelFlat'
  | 'buildingDamageChance'
  | 'siegeUnlock'
  | 'structureRampPct'
  | 'inert';

export interface PolicyEffectDef {
  kind: PolicyEffectKind;
  resource?: string;
  classId?: string;
  stats?: ('hp' | 'atk')[];
  reason?: string;
  /** M4 대체 효과: 부산물의 원천 자원지 자원 */
  sourceResource?: string;
  /** M4 대체 효과: 보유량 임계 */
  threshold?: number;
  /** 외교 정책(kind=diplomacy) 보정값 — src/core/diplomacy.ts DiplomacyModifiers 와 같은 키 */
  diplomacy?: Partial<
    Record<
      | 'giftGainPct'
      | 'thresholdShift'
      | 'trustRecoveryMul'
      | 'extraAllianceSlots'
      | 'jointAttackAcceptPct'
      | 'reinforcePct'
      | 'casusBelliReductionPct'
      | 'allyMarchSpeedPct'
      | 'rumorAccelerationTurns',
      number
    >
  >;
  note?: string;
}

export interface PolicyEffectsSpec {
  specVersion: string;
  provenance: string;
  note?: string;
  /** 부산물 기댓값 단위(정책 019·020 대체 효과) */
  byproductUnit?: number;
  effects: Record<string, PolicyEffectDef>;
}

/* ── 영웅 스킬 수치 효과 해석표 (data/specs/hero-effects.json) ────────────── */

/** 엔진이 계산하는 영웅 스킬 효과 종류(M3). */
export type HeroEffectKind =
  | 'atkPct'
  | 'hpPct'
  | 'atkFlat'
  | 'hpFlat'
  | 'damageReductionPct'
  | 'damageDealtPct'
  | 'damageTakenPct'
  | 'lifestealPct'
  | 'regenFlat'
  | 'regenPctMaxHp'
  | 'rangeBonus'
  | 'shieldPct'
  | 'shieldStartFlat'
  | 'selfHpCostPct'
  | 'rampOnHitTaken'
  | 'hpPerHitTaken'
  | 'atkPerKill'
  | 'rampOnSkill'
  | 'rampOnMove'
  | 'rampOnRageGain'
  | 'vulnerabilityOnHit'
  | 'shredMaxHpOnHit'
  | 'burstEvery'
  | 'atkPctDecay'
  | 'missingHpDamagePct'
  | 'executeBelow'
  | 'maxHpDamageOnHit'
  | 'stunEvery'
  | 'healEvery'
  | 'aoeEvery'
  | 'debuffEnemyAtkEvery';

/** 언제 적용되는가. */
export type HeroEffectTrigger =
  | 'passive'
  | 'battleStart'
  | 'hpAbove'
  | 'hpBelow'
  | 'roundsBefore'
  | 'afterRounds';

/** 효과가 닿는 범위: self = 영웅이 빙의한 부대, squad = 같은 편 전체(대상 수 제한). */
export type HeroEffectScope = 'self' | 'squad';

export interface HeroEffectDef {
  kind: HeroEffectKind;
  trigger: HeroEffectTrigger;
  scope: HeroEffectScope;
  /** 해석한 대표 수치(범위는 중간값) */
  value?: number;
  /** 원문 범위 [min,max] */
  range?: [number, number];
  thresholdPct?: number;
  rounds?: number;
  everyRounds?: number;
  durationRounds?: number;
  maxStacks?: number;
  chancePct?: number;
  targets?: number;
  /** burstEvery: 매 발동 시 잃는 최대 HP % */
  selfHpCostPct?: number;
  /** burstEvery: 다음 공격 피해 증가 % */
  nextAttackPct?: number;
  atkFlatPerStack?: number;
  damageReductionPctPerStack?: number;
  damageDealtPctPerStack?: number;
  healLostHpPct?: number;
  resetAtStacks?: boolean;
  healPctOfDamage?: number;
  healPctMaxHpAtMax?: number;
  decayPerRoundPct?: number;
  /** executeBelow: 즉시 처치 판정 대상 HP % */
  hpPct?: number;
  /** executeBelow: 그 아래에서는 확률 2배 */
  doubleBelowPct?: number;
  source?: string;
  note?: string;
}

export interface HeroEffectEntry {
  id: string;
  name: string;
  skillName: string | null;
  effects: HeroEffectDef[];
  notes: string[];
}

export interface HeroEffectsSpec {
  specVersion: string;
  provenance: string;
  source: { derivedFrom: string[]; note?: string };
  rangePolicy?: string;
  heroes: HeroEffectEntry[];
}

/* ── AI 침공·방어 규칙 (data/specs/invasion.json) ─────────────────────────── */

export interface InvasionSpec {
  specVersion: string;
  provenance: string;
  source: { derivedFrom: string[]; note?: string };
  growth: {
    troopsPerHourPerTile: number;
    troopCapPerTile: number;
    foodPerHourPerTile: number;
    foodUpkeepPerTroopPerHour: number;
    expansionFoodCost: number;
    maxExpansionsPerTick: number;
    starveTroopLossPct: number;
    note?: string;
  };
  invasion: {
    firstInvasionMinutes: number;
    intervalMinutes: number;
    minTroops: number;
    commitFraction: number;
    maxInvaders: number;
    travelMinutes: number;
    defeatTruceMinutes: number;
    captureProtectionMinutes: number;
    aiVsAiDelayMinutes: number;
    note?: string;
  };
  beacon: {
    warnMinutesPerLevel: number;
    maxWarnMinutes: number;
    note?: string;
  };
  difficulty: Record<
    string,
    { troopsMul: number; intervalMul: number; truceMul: number }
  >;
}

/* ── 승리 조건 (data/specs/victory.json, M5) ─────────────────────────── */

export type SeasonKey = 'spring' | 'summer' | 'autumn' | 'winter';
export type SettlementKey = 'maxRuinLevel' | 'totalRuinLevel' | 'territory';

export interface VictorySpec {
  specVersion: string;
  provenance: string;
  source: { rules: string; note?: string };
  calendar: {
    minutesPerSeason: number;
    /** AI·유적 성장·침공 주기를 맞춘 기준 계절 길이(분). 계절이 길면 AI 쪽이 그만큼 느리게 흐른다. */
    paceBaseMinutesPerSeason?: number;
    order: SeasonKey[];
    note?: string;
  };
  ruins: {
    startLevel: number;
    maxLevel: number;
    winLevel: number;
    tripleLevel: number;
    tripleCount: number;
    recaptureLevelLoss: number;
    minRuins: number;
    build: {
      baseMinutes: number;
      minutesPerLevel: number;
      cost: Record<string, [number, number]>;
      /** 난이도별 건설 시간 배율(없으면 1) */
      timeByDifficulty?: Record<string, number>;
      note?: string;
    };
    aiGrowthPerHour: Record<string, number>;
    aiGrowthByDifficulty: Record<string, number>;
    aiClaimChancePerHour: number;
    aiClaimRadius: number;
    aiRuinTargetBonus: number;
    note?: string;
  };
  victory: { winterSoleHolder: boolean; settlementOrder: SettlementKey[]; note?: string };
  finalBattle: {
    leaderSize: string;
    leaderGarrisonMul: number;
    leaderHpMul: number;
    membersLeaveOnLeaderFall: boolean;
    note?: string;
  };
}

/* ── 영지·행군 (data/specs/territory.json) ─────────────────────────── */

export interface TerritoryBuildingDef extends BuildingDef {
  /** 본성 성벽: 레벨당 수비 피해 감소 */
  defensePerLevel?: number;
  /** 자원 건물: 생산 자원 */
  resource?: 'food' | 'wood' | 'stone' | 'iron';
  /** 외부 자원 건물: 지을 수 있는 자원지 종류(map.plots id) */
  plotKind?: string;
  /** 본성 자원 건물(지금 없음): 레벨당 시간 생산량 */
  yieldPerLevel?: number;
  /** 외부 영토: 영토당 하나만(초소) */
  unique?: boolean;
  /** 보급소: 레벨당 주둔 상한 */
  garrisonPerLevel?: number;
  /** 레벨당 비용 배율(없으면 holding.costPerLevelMul) */
  costPerLevelMul?: number;
}

export interface TileLevelTier {
  id: string;
  name: string;
  /** 지도 난이도 보기 색 */
  color: string;
}

export interface TileLevelSpec {
  /** tiers.length × subLevels */
  maxLevel: number;
  /** 단계마다 세부 단계 수(쉬움1~쉬움5) */
  subLevels: number;
  tiers: TileLevelTier[];
  /** 거점 주변 이 칸(체비쇼프) 안은 safeMaxLevel 이하 */
  safeRadius: number;
  safeMaxLevel: number;
  /** 단계(tiers 순) 비중: 거점 근처 near → farDistance 칸부터 far */
  tierWeights: { near: number[]; far: number[]; farDistance: number };
  /** 자원지·구조물 추가 레벨 */
  plotBonus: number;
  structureBonus: number;
  claimFoodPerLevel: number;
  enemyDefenderPerLevel: number;
  guards: {
    fromLevel: number;
    /** 초소(토착 수비군) 수비 피해 감소: 영토 레벨당, 상한 */
    defensePerLevel?: number;
    defenseMax?: number;
    soldiersPerLevel: number;
    maxSoldiers: number;
    levelStep: number;
    /** 영토 레벨 구간별 짐승·산적(lands.json pawns id). 칸마다 이 가운데 한 종류가 정해진다. */
    pawnsByLevel: Array<{ minLevel: number; pawns: number[] }>;
  };
  note?: string;
}

export interface TerritorySpec {
  specVersion: string;
  provenance: string;
  source: { rules: string; note?: string };
  start: {
    squareSize: number;
    /** 시작 정사각형 둘레에 큰 그림(산·소굴·구조물)이 없어야 하는 칸 수 */
    clearRing?: number;
    /** 서로 다른 세력의 시작 정사각형 사이 최소 간격(체비쇼프 거리, 칸) */
    minFactionGap?: number;
    note?: string;
  };
  castle: {
    cols: number;
    rows: number;
    keepCells: number[];
    note?: string;
    /** 건물별 고정 마당 자리(칸 번호 = 행×cols+열) */
    layout: Record<string, number>;
    wall: TerritoryBuildingDef;
    resourceBuildings: TerritoryBuildingDef[];
  };
  holding: {
    cols: number;
    rows: number;
    coreCell: number;
    baseGarrisonCap: number;
    buildMinutesBase: number;
    buildMinutesPerLevel: number;
    costPerLevelMul: number;
    note?: string;
    buildings: TerritoryBuildingDef[];
    /** 건물별 고정 자리(3×3 칸 번호) */
    layout: Record<string, number>;
  };
  /** 시간당 생산 규칙(모두 scale 배) */
  production: {
    note?: string;
    scale: number;
    /** 식량·목재·석재·철로 매기는 비용·보상·용량·유지비 배율(생산 규모에 맞춘다) */
    costScale: number;
    costScaleNote?: string;
    /** 일반 영토(자원지가 아닌 내 땅) 1칸 */
    generalTile: { food: number; wood: number; stone: number };
    /** 거점 기본 생산(시간당, 경제 배율 없음) */
    baseFlat?: { food: number; wood: number; stone: number };
    baseFlatNote?: string;
    /** 자원지: 레벨당 */
    plotPerLevel: number;
    /** 자원 건물 Lv.b 가 있는 자원지 칸 합계 = buildingBase + buildingPerLevel × b */
    buildingBase: number;
    buildingPerLevel: number;
  };
  tileLevel: TileLevelSpec;
  outpost: {
    speedMulByLevel: number[];
    /** 초소 수 상한(성주성 포함, 거점 레벨과 무관) */
    limit: number;
    /** 초소가 이 레벨에 이르면 성주성: 수비 피해 감소·주둔 상한 추가 */
    lordCastle: { level: number; name: string; defenseBonus: number; garrisonBonus: number };
    /** 같은 세력의 거점·초소·성주성 사이 구간 배율(일반 영토 대비) */
    linkSpeedMul?: number;
    /** AI 세력 초소: 자재 수입(칸당/시간), 초소 1곳당 영지 칸 수, 초소 간 최소 거리(체비쇼프) */
    ai?: { materialsPerHourPerTile: number; tilesPerOutpost: number; minSpacing: number };
    note?: string;
  };
  march: {
    speedOptions: number[];
    /** 병과별 행군 속도(칸/시간, 설계값). 없으면 soldiers.json marchSpeed */
    tilesPerHourByClass?: Record<string, number>;
    /** 거점 주변 가속 구역: 체비쇼프 radius 칸 이내는 speedMul 배 빠르다 */
    nearCapital?: { radius: number; speedMul: number };
    /** 거점이 아닌 한 영토에 동시에 들어갈 수 있는 공격·수비 팀 수(거점은 무제한) */
    teamsPerTile?: { attack: number; defense: number; note?: string };
    /** 군대 위탁 대기열: 대기열 수 · 팀 수 · 경로 지점 수 · 내구도가 남은 땅 재공격 횟수 · 기록 수 */
    delegation: { queues: number; teams: number; points: number; retries: number; records: number; note?: string };
    note?: string;
  };
}

export interface SpecSet {
  soldiers: SoldiersSpec;
  heroes: HeroesSpec;
  equipment: EquipmentSpec;
  policies: PoliciesSpec;
  monsters: MonstersSpec;
  lands: LandsSpec;
  battle: BattleSpec;
  map: MapSpec;
  difficulty: DifficultySpec;
  management: ManagementSpec;
  policyEffects: PolicyEffectsSpec;
  heroEffects: HeroEffectsSpec;
  invasion: InvasionSpec;
  talentEffects: TalentEffectsSpec;
  equipmentEffects: EquipmentEffectsSpec;
  victory: VictorySpec;
  territory: TerritorySpec;
  treasure: TreasureSpec;
  wheel: WheelSpec;
  diplomacy: DiplomacySpec;
  politics: PoliticsSpec;
}

export type ChestGradeId = 'low' | 'mid' | 'high';
export type TreasureItemId = 'iron' | 'fixer' | 'scroll' | 'levelUp';

export interface TreasureDrop {
  item: TreasureItemId;
  chance: number;
  amount: [number, number];
}

/** 자원지 레벨로만 정해지는 보상: 그 자원지 레벨이 minLevel~maxLevel 이면 chance 확률로 나온다(영토 레벨·상자 등급 무관). */
export interface PlotLevelDrop extends TreasureDrop {
  minLevel: number;
  /** 없으면 상한 없음 */
  maxLevel?: number;
}

/** wheel.json — 랜덤 돌림판 한 칸. 수량은 첫날 start, 날마다 +perDay, 최대 max. */
export interface WheelSlotSpec {
  id: string;
  kind: 'multiplier' | 'resource' | 'rare' | 'random';
  /** 희귀자원 칸의 아이템 */
  item?: TreasureItemId;
  start?: number;
  perDay?: number;
  max?: number;
}

/** wheel.json — 랜덤 돌림판(설계값). */
export interface WheelSpec {
  specVersion: string;
  provenance: string;
  source: { basis: string; note?: string };
  /** 하루(게임 날짜) 최대 횟수 */
  spinsPerDay: number;
  /** 다음 보상 배수 */
  multiplier: number;
  /** 자원 칸 하나에 모두 들어가는 자원 */
  resources: string[];
  slots: WheelSlotSpec[];
}

/** treasure.json — 영토 점령 보물상자(설계값). */
export interface TreasureSpec {
  specVersion: string;
  provenance: string;
  source: { basis: string; note?: string };
  chestsPerCapture: number;
  /** 상자 자원·동전 수량 단위(최소값) */
  chestUnit?: number;
  chestUnitNote?: string;
  grades: { id: ChestGradeId; name: string }[];
  /** 영토 단계(easy~hell)별 [하급, 중급, 상급] 가중치 */
  gradeWeightsByTier: Record<string, [number, number, number]>;
  /** 등급별 기본 자원 범위 */
  resources: Record<ChestGradeId, Record<string, [number, number]>>;
  /** 영토 레벨 1 당 자원 +% */
  resourcePerLevelPct: number;
  /** 점령한 자원지의 자원은 이만큼 더 준다 */
  plotResourceMul: number;
  /** 자원지 종류 → 등급 → 특수 보상 */
  specialDrops: Record<string, Partial<Record<ChestGradeId, TreasureDrop[]>>>;
  /** 자원지 종류 → 자원지 레벨 조건 보상(영토 레벨·상자 등급과 무관) */
  plotLevelDrops?: Record<string, PlotLevelDrop[]>;
  /** 영토 레벨 1 당 특수 보상 확률 +% (곱) */
  specialChancePerLevelPct: number;
  specialChanceMax: number;
  items: Record<'scroll' | 'levelUp' | 'fixer', { name: string; use: string }>;
  /** 정기 수확: 이 주기(분)마다 내 자원지마다 harvestChestChance 확률로 보물상자 1개 */
  harvestIntervalMinutes: number;
  harvestChestChance: number;
  /** 영지 점수(보유 토지 단계별 점수 합)에 따른 보물상자 보너스 */
  territoryScore: {
    /** 단계(쉬움~지옥)별 토지 1곳 점수 */
    pointsPerTier: number[];
    /** minScore 오름차순. 점수가 넘은 가장 높은 단계가 적용된다 */
    bonusSteps: { minScore: number; resourcePct: number; highWeight: number }[];
    note?: string;
  };
}

/* ── 외교·예조·저잣거리 (data/specs/diplomacy.json) ─────────────────── */

export type PersonalityId = 'aggressive' | 'moderate' | 'merchant' | 'treacherous';

export interface DiplomacyRulesSpec {
  relationMin: number;
  relationMax: number;
  relationInitial: number;
  trustMin: number;
  trustMax: number;
  trustInitial: number;
  hostileAtOrBelow: number;
  nonAggressionAtOrAbove: number;
  allianceAtOrAbove: number;
  trustForTreaty: number;
  trustForAlliance: number;
  trustForNonAggression: number;
  maxAlliances: number;
  nonAggressionMinutes: number;
  giftRelationGain: number;
  giftCost: number;
  jointEnemyGain: number;
  attackTargetDrop: number;
  attackAllyDrop: number;
  betrayalTrustLoss: number;
  betrayalRelationDrop: number;
  betrayalDisgraceTurns: number;
  rumorTrustLoss: number;
  rumorRelationDrop: number;
  casusBelliNone: number;
  casusBelliJust: number;
  betrayalStep: number;
  betrayalCap: number;
  rumorDelayNeighbor: number;
  rumorDelayAlly: number;
  rumorDelayFar: number;
  trustRecoverPerTurn: number;
  reinforceBase: number;
  reinforcePerRelationOver60: number;
  reinforceMarriageBonus: number;
  reinforceHeirBonus: number;
  reinforceBranchBonus: number;
  reinforceCap: number;
  reinforceFinalRivalryMul: number;
  finalRivalryTrustLoss: number;
  jointAttackAcceptBase: number;
  jointAttackAcceptCap: number;
  coalitionShare: number;
  coalitionRatio: number;
  coalitionHostility: number;
}

export interface PersonalitySpec {
  name: string;
  gift: number;
  jointEnemy: number;
  attacked: number;
  reinforce: number;
}

/** diplomacy.json — 외교·동맹 규칙, 예조 레벨표, 저잣거리 거래(설계값). */
export interface DiplomacySpec {
  specVersion: string;
  provenance: string;
  source: { basis: string; note?: string };
  rules: DiplomacyRulesSpec;
  personalities: Record<PersonalityId, PersonalitySpec>;
  game: {
    turnMinutes: number;
    dayMinutes: number;
    coalitionCheckTurns: number;
    casusBelliMinutes: number;
    reinforceTroopShare: number;
    reinforceMaxCutPct: number;
    maxTurnsPerTick: number;
    note?: string;
  };
  embassy: { allianceSlotsByLevel: Record<string, number>; treatyLevel: number; note?: string };
  market: {
    feeBasePct: number;
    feeStepPct: number;
    merchantDiscountPct: number;
    dailyValuePerLevel: number;
    relationPerTrade: number;
    relationPerDayMax: number;
    minTradeValueForRelation: number;
    /** 거래 가치(식량 1 기준) */
    values: Record<string, number>;
    /** 상대 하루 재고: 영지 1칸당 자원 */
    stockPerTile: Record<string, number>;
    /** 상대 하루 재고: 영지 N칸당 아이템 1개 */
    tilesPerItem: Record<string, number>;
    /** 재고를 셀 때 영지 수의 최솟값(작은 세력도 거래가 되게) */
    stockMinTiles: number;
    excluded: string[];
    /** 상인(무역 증시): 상인 수·거래 뒤 대기 시간은 원작에서 확인되지 않은 가정값, 1명당 운수량은 원작 값 */
    merchants: { count: number; tripMinutes: number; policyCapacityPerMerchant: number; note?: string };
    note?: string;
  };
  /** 공동 공격: 동맹이 보내는 병력·도착 시간·요청 간격·수비 피해 이어짐 */
  jointAttack: {
    commitFraction: number;
    minTroops: number;
    maxTroops: number;
    travelMinutes: number;
    cooldownMinutes: number;
    carryOverMinutes: number;
    note?: string;
  };
}

/* ── 정치: 영주 분봉 (data/specs/politics.json, 아사달 전용 확장) ───────── */

export type PoliticalFactionId = 'loyalist' | 'reformer' | 'rebel';

/** politics.json — 왕권·직할 한도·공적·영주 임명 수치(설계값). */
export interface PoliticsSpec {
  specVersion: string;
  provenance: 'wiki' | 'secondary' | 'design';
  source: { rules: string; note?: string };
  authority: { initial: number; min: number; max: number };
  direct: {
    baseCap: number;
    capPerCapitalLevel: number;
    taxPenaltyPctPerTile: number;
    taxPenaltyPctMax: number;
    authorityDrainPerTile: number;
    authorityDrainMax: number;
  };
  merit: {
    wild: number;
    plotLow: number;
    plotHigh: number;
    plotHighMinLevel: number;
    bandit: number;
    defense: number;
    enemyTile: number;
    enemyCapital: number;
  };
  appointment: {
    meritThreshold: number;
    overflowTrigger: number;
    maxEstateTiles: number;
    deferCooldownTurns: number;
    retainerLoyalty: number;
    retainerAmbition: number;
    accept: { loyalty: number; authority: number; merit: number; estateProductionPct: number };
    defer: { loyalty: number; ambition: number };
    reject: { loyalty: number; ambition: number; factionJoinBelowLoyalty: number; joinFaction: PoliticalFactionId };
  };
  /** 2단계 왕권: 영주·왕실 권력 가중치 */
  power: {
    lord: { perEstate: number; perTile: number; troopMul: number; inLaw: number; ambitionBonus: number; ambitionBonusMin: number };
    royal: { perCapitalLevel: number; troopMul: number; authorityMul: number };
    /** 충성이 이 값 미만인 영주의 권력이 파벌 권력에 들어간다 */
    factionLoyaltyBelow: number;
  };
  /** 3단계 반란: 동요 → 파벌 요구 → 거병 직전 → 내전 */
  rebellion: {
    unrest: { riskPct: number; loyaltyBelow: number; taxPct: number };
    demand: {
      riskPct: number;
      sustainTurns: number;
      cooldownTurns: number;
      concede: { taxPct: number; turns: number; loyalty: number };
      refuse: { loyalty: number; authority: number };
    };
    ultimatum: { riskPct: number; loyaltyBelow: number; countdownTurns: number };
    civilWar: {
      authorityAtMost: number;
      levyPerTile: number;
      color: string;
      secretSupport: { relationAtMost: number; troopShare: number };
    };
    amnesty: { authority: number; loyalty: number };
    bribe: { coin: number; loyalty: number };
    defeat: { dethroneTurns: number; secessionPct: number; secessionTurns: number };
  };
  /** 반란 해소 수단(하사·정략혼·숙위) */
  remedies: {
    grant: { coin: number; loyalty: number };
    marriage: { minPower: number; loyalty: number; ambition: number; authority: number; noRebelTurns: number; othersLoyalty: number };
    hostage: { minAuthority: number; minLoyalty: number; authorityPerTurn: number; othersLoyalty: number };
  };
  /** 영주 자동 수비: 침공받은 영지에 영주가 징집병을 보탠다 */
  autoDefense: { levyPerTile: number; maxLevy: number; minLoyalty: number; loyaltyOnDefend: number };
  /** 4단계 외부 혼인·인질 동맹(외교 조약 위에 얹는 정치 효과) */
  treaties: {
    /** 외국 혼인에 반발하는 보수파 */
    conservativeFaction: PoliticalFactionId;
    marriage: {
      minRelation: number;
      minTrust: number;
      coin: number;
      taxPct: number;
      relationPerTurn: number;
      authority: number;
      conservativeLoyalty: number;
      break: { trust: number; allRelation: number; disgraceTurns: number; authority: number; conservativeLoyalty: number };
    };
    hostage: {
      minRelation: number;
      minPowerRatio: number;
      tributeCoin: number;
      tributeFood: number;
      break: { trust: number; heirGrudge: number };
    };
  };
  /** 외척 → 권신(섭정) 승격 */
  regent: { authorityBelow: number; minMarriages: number; dismissAtAuthority: number; taxPct: number };
  /** 사망·계승: 진압된 주동 영주의 영지를 누가 잇는가(상속 재확인) */
  succession: {
    /** 이 턴 수가 지나도록 답이 없으면 기본값(계승 + 혼인 유지)으로 확정 */
    confirmTurns: number;
    deadLordsKept: number;
    heirLoyalty: number;
    heirAmbitionDelta: number;
    heirMerit: number;
    reclaim: { authority: number; sameFactionLoyalty: number };
    marriage: {
      keep: { noRebelTurns: number; heirLoyalty: number; othersLoyalty: number };
      dissolve: { authority: number; heirLoyalty: number; othersLoyalty: number };
      renegotiate: { coin: number; noRebelTurns: number; heirLoyalty: number; heirAmbition: number; authority: number };
    };
  };
  /** 토벌·숙청: 영지 회수, 왕권 +, 충성 낮은 영주 전원 충성 − */
  purge: { authority: number; witnessLoyaltyBelow: number; witnessLoyalty: number };
}
