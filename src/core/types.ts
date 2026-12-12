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

/** 플레이어 부대: 병종 1종을 한 부대로 단순화한 MVP 표현. */
export interface SquadUnit {
  soldierId: string;
  level: number;
  count: number;
}

export interface LogEntry {
  at: number;
  text: string;
  kind: 'info' | 'battle' | 'capture' | 'error';
}

export interface BattleReportLine {
  round: number;
  attacker: string;
  target: string;
  damage: number;
  skill: string | null;
  killed: boolean;
}

export interface BattleReport {
  won: boolean;
  rounds: number;
  lines: BattleReportLine[];
  attackerLosses: number;
  defenderLosses: number;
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
  army: SquadUnit[];
  selectedTile: number | null;
  log: LogEntry[];
  lastReport: BattleReport | null;
  difficulty: DifficultyDef;
}
