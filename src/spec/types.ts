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

export interface BattleSpec {
  specVersion: string;
  verified: {
    rageGainOnAttack: number;
    rageGainOnHit: number;
    activeAtRageMax: boolean;
    unitsWithoutRage: string[];
  };
  design: {
    gridMovement: { metric: string; blockedByTerrain: string[] };
    damage: { formula: string; critable: boolean; minDamage: number };
    turnOrder: { by: string; tieBreak: string };
    affinity: Record<string, { atkMul?: number; ignoreDamageReduction?: number; incomingAtkMul?: number; damageReduction?: number }>;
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

export interface MapSpec {
  specVersion: string;
  grid: { width: number; height: number; mvpWidth: number; mvpHeight: number; tilePx: number };
  terrain: TerrainDef[];
  plots: PlotDef[];
  plotLevelScale: Record<string, number>;
  levelDistanceScale: number;
  resources: { id: string; name: string; premium?: boolean }[];
  buildings: BuildingDef[];
  structures: { id: string; name: string; maxLevel: number }[];
  capture: { rewardPointCostPerTile: number; protectionMinutesAfterCapture: number; neutralBeastRespawnHours: number };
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
  playerBonus: { startSoldiers: number; rewardPoint: number };
}

export interface DifficultySpec {
  specVersion: string;
  difficulties: DifficultyDef[];
  aiLords: Record<'small' | 'medium' | 'large', { tiles: [number, number]; hpMul: number; atkMul: number }>;
}

/* ── M2 경영 스펙 (data/specs/management.json) ─────────────────────────── */

export interface BuildRule {
  slots: number;
  minutesBase: number;
  minutesPerLevel: number;
  costPerLevelMul: number;
  note?: string;
}

export interface RecruitRule {
  batchMax: number;
  minutesPerSoldier: number;
  queueBase: number;
  costPerSoldier: Record<string, number>;
  levelCostMul: number;
  trainMinutesPerLevel: number;
  note?: string;
}

export interface BuildingRule {
  kind: 'core' | 'storage' | 'recruit' | 'craft' | 'policy' | 'train' | 'hero' | 'defense' | 'multiplayer';
  levelGate?: boolean;
  resources?: string[];
  classes?: string[];
  soldierLevelUnlock?: Record<string, number>;
  refineUnlockLevel?: number;
  exclusiveUnlockLevels?: number[];
  policyLevelUnlock?: Record<string, number>;
  timeMulPerLevel?: number;
  minTimeMul?: number;
  recruitTimeMulPerLevel?: number;
  heroSlots?: Record<string, number>;
  defensePerLevel?: number;
}

export interface ManagementSpec {
  specVersion: string;
  provenance: string;
  source: { derivedFrom: string[]; note?: string };
  build: BuildRule;
  recruit: RecruitRule;
  buildings: Record<string, BuildingRule>;
  craft: { baseCost: Record<string, number>; costMulByKind: Record<string, number>; note?: string };
  refine: { maxLevel: number; ironPerLevel: number; coinPerLevel: number; atkMulPerLevel: number; hpMulPerLevel: number };
  hero: { cost: Record<string, number>; maxStacks: number; note?: string };
  policy: { maxActive: number; costPerLevel: Record<string, number>; minutesPerLevel: number };
  party: { maxSquads: number; soldiersPerSquad: number; reserveMax: number };
  battle: {
    frontDistance: number;
    rowSpacing: number;
    terrainDefenseScale: number;
    structureDefense: Record<string, number>;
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
  rewards: { captureCoin: number; captureRewardPoint: number; beastCoin: number; beastFood: number; capitalCoin: number };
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
  | 'inert';

export interface PolicyEffectDef {
  kind: PolicyEffectKind;
  resource?: string;
  classId?: string;
  stats?: ('hp' | 'atk')[];
  reason?: string;
}

export interface PolicyEffectsSpec {
  specVersion: string;
  provenance: string;
  note?: string;
  effects: Record<string, PolicyEffectDef>;
}

export interface SpecSet {
  soldiers: SoldiersSpec;
  heroes: HeroesSpec;
  equipment: EquipmentSpec;
  policies: PoliciesSpec;
  monsters: MonstersSpec;
  battle: BattleSpec;
  map: MapSpec;
  difficulty: DifficultySpec;
  management: ManagementSpec;
  policyEffects: PolicyEffectsSpec;
}
