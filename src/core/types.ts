import type { DifficultyDef, MapSpec } from '../spec/types';

export type TerrainId = 'plain' | 'forest' | 'hill' | 'water' | 'mountain';
export type PlotId = 'crop' | 'wood' | 'stone' | 'iron';
export type FactionKind = 'player' | 'ai';
export type LordSize = 'small' | 'medium' | 'large';
export type GamePhase = 'choose-start' | 'playing' | 'victory' | 'defeat';

export interface Plot {
  kind: PlotId;
  level: number;
}

export interface Beast {
  name: string;
  level: number;
  hp: number;
  atk: number;
  moveRange: number;
  attackRange: number;
}

export interface Tile {
  index: number;
  x: number;
  y: number;
  terrain: TerrainId;
  plot: Plot | null;
  structure: string | null;
  beast: Beast | null;
  owner: string | null;
  protectionUntil: number;
}

export interface Faction {
  id: string;
  name: string;
  kind: FactionKind;
  size: LordSize | 'player';
  capital: number;
  aggression: number;
  growthPerHour: number;
  hpMul: number;
  atkMul: number;
  color: string;
}

export interface Resources {
  food: number;
  wood: number;
  stone: number;
  iron: number;
  ingot: number;
  coin: number;
  rewardPoint: number;
}

/**
 * 부대(편성 단위). 병종 1종이 한 부대이며, 영웅 1명이 빙의하고 장비를 장착한다.
 * `army` 는 출전 부대, `reserve` 는 징집해 대기 중인 병력이다.
 */
export interface SquadUnit {
  soldierId: string;
  level: number;
  count: number;
  heroId: string | null;
  equipmentIds: string[];
}

/** 거점 건물. level 0 = 미건설, buildEndsAt 이 있으면 건설/업그레이드 진행 중. */
export interface BuildingState {
  id: string;
  level: number;
  buildEndsAt: number | null;
}

/** 징집 대기열. 끝나면 reserve 로 들어간다. */
export interface RecruitOrder {
  id: string;
  soldierId: string;
  count: number;
  level: number;
  endsAt: number;
}

/** 보유 영웅. */
export interface HeroState {
  id: string;
  level: number;
  acquiredAt: number;
}

/** 보유 장비 1개(인스턴스). 능력치는 스펙 범위에서 뽑아 고정한다. */
export interface EquipmentInst {
  id: string;
  itemId: string;
  refine: number;
  hp: number;
  atk: number;
  equippedSoldierId: string | null;
}

/** 반포했거나 연구 중인 정책. */
export interface PolicyState {
  id: string;
  level: number;
  researchingUntil: number | null;
}

export interface LogEntry {
  at: number;
  text: string;
  kind: 'info' | 'battle' | 'capture' | 'error';
}

export type BattleAction = 'attack' | 'skill' | 'move' | 'heal';

export interface BattleReportLine {
  round: number;
  /** 유닛 id (`long_spear#a0`) */
  attacker: string;
  attackerName: string;
  target: string;
  targetName: string;
  damage: number;
  skill: string | null;
  killed: boolean;
  action: BattleAction;
}

export interface BattleRewards {
  food?: number;
  wood?: number;
  stone?: number;
  iron?: number;
  coin?: number;
  rewardPoint?: number;
}

export interface BattleSummaryUnit {
  id: string;
  name: string;
  level: number;
  count: number;
  heroId: string | null;
  heroName: string | null;
  equipmentNames: string[];
}

export interface BattleReport {
  won: boolean;
  rounds: number;
  lines: BattleReportLine[];
  attackerLosses: number;
  defenderLosses: number;
  attackerUnits: number;
  defenderUnits: number;
  attackerSurvivors: number;
  defenderSurvivors: number;
  attackerLabel: string;
  defenderLabel: string;
  /** 출전 부대 요약(영웅·장비 포함) */
  attackerSquads: BattleSummaryUnit[];
  defenderSquads: BattleSummaryUnit[];
  /** 승리 시 점령/보상, 패배 시 null */
  rewards: BattleRewards | null;
  captured: boolean;
  /** 지형·건물 방어 보정(적 측) */
  defenderDefense: number;
}

export interface GameState {
  version: number;
  seed: number;
  difficultyId: string;
  mapSpec: Pick<MapSpec, 'grid'>;
  tiles: Tile[];
  factions: Faction[];
  playerId: string;
  resources: Resources;
  clockMinutes: number;
  phase: GamePhase;
  startCandidates: number[];
  /** 출전 부대 */
  army: SquadUnit[];
  /** 징집 후 대기 중인 병력 */
  reserve: SquadUnit[];
  buildings: BuildingState[];
  recruits: RecruitOrder[];
  heroes: HeroState[];
  equipment: EquipmentInst[];
  policies: PolicyState[];
  selectedTile: number | null;
  log: LogEntry[];
  lastReport: BattleReport | null;
  difficulty: DifficultyDef;
}
