import { specs } from '../spec';
import type { GameState } from './types';
import { armyUpkeepPerHour, buildingLevel, hourlyProduction, playerTiles, storageCapFor, type ProductionRates } from './management';
import { holdingBuildingDef, tileLevel } from './territory';

/**
 * 좌상단 자원바 → `생산량 정보` 팝업의 표(순수 계산).
 * - 행: 자원지(종류·레벨별)와 자원 건물(본성·외부 영토)마다 1칸 `생산량`(시간당)과 `수량`.
 * - 합계: 기본 생산량(건물·정책 등 자원지 밖 몫) + 자원지 생산량 − 병사 식량 소비 = 총 생산량/시간.
 *   총 생산량은 실제 시간 경과(advanceTime)에 쓰는 hourlyProduction − 유지비와 같다.
 */
export type ProductionResource = 'food' | 'wood' | 'stone';
export const PRODUCTION_TABS: readonly ProductionResource[] = ['food', 'wood', 'stone'];

export interface ProductionRow {
  id: string;
  kind: 'plot' | 'building';
  name: string;
  level: number;
  /** 1칸(1채)의 시간당 생산량 */
  perUnit: number;
  /** 수량 */
  count: number;
  /** perUnit × count (영토 레벨 보너스가 다른 건물은 실제 합) */
  total: number;
}

export interface ProductionInfo {
  resource: ProductionResource;
  rows: ProductionRow[];
  /** 자원지 밖 몫: 건물 + 정책 보정 */
  baseRate: number;
  /** 자원지 산출 합 */
  plotRate: number;
  /** 병사 식량 소비(식량 탭만, 양수로 적는다) */
  upkeep: number;
  /** 총 생산량/시간 = baseRate + plotRate − upkeep */
  totalRate: number;
  amount: number;
  cap: number;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function productionInfo(state: GameState, resource: ProductionResource): ProductionInfo {
  const rows = new Map<string, ProductionRow>();
  const add = (row: Omit<ProductionRow, 'count' | 'total'>, total: number) => {
    const prev = rows.get(row.id);
    if (prev) {
      prev.count += 1;
      prev.total += total;
    } else rows.set(row.id, { ...row, count: 1, total });
  };
  let plotRate = 0;
  for (const tile of playerTiles(state)) {
    if (!tile.plot) continue;
    const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
    if (!def || def.resource !== resource) continue;
    const perUnit = def.yieldPerHour * (specs.map.plotLevelScale[String(tile.plot.level)] ?? 1);
    plotRate += perUnit;
    add({ id: `plot:${def.id}:${tile.plot.level}`, kind: 'plot', name: def.name, level: tile.plot.level, perUnit }, perUnit);
  }
  for (const def of specs.territory.castle.resourceBuildings) {
    if (def.resource !== resource) continue;
    const level = buildingLevel(state, def.id);
    if (level <= 0) continue;
    const perUnit = (def.yieldPerLevel ?? 0) * level;
    add({ id: `castle:${def.id}:${level}`, kind: 'building', name: def.name, level, perUnit }, perUnit);
  }
  for (const holding of state.holdings ?? []) {
    if (state.tiles[holding.index]?.owner !== state.playerId) continue;
    const bonus = 1 + specs.territory.holding.resourceYieldPerTileLevel * (tileLevel(state, holding.index) - 1);
    for (const b of holding.buildings) {
      const def = holdingBuildingDef(b.id);
      if (!def || def.resource !== resource || b.level <= 0) continue;
      const total = Math.round((def.yieldPerLevel ?? 0) * b.level * bonus);
      add({ id: `holding:${def.id}:${b.level}`, kind: 'building', name: def.name, level: b.level, perUnit: total }, total);
    }
  }
  const list = [...rows.values()].map((row) => ({ ...row, perUnit: row.count > 0 ? round1(row.total / row.count) : 0, total: round1(row.total) }));
  list.sort((a, b) => (a.kind === b.kind ? b.level - a.level || a.name.localeCompare(b.name) : a.kind === 'plot' ? -1 : 1));

  const hourly: ProductionRates = hourlyProduction(state);
  const totalProduced = hourly[resource];
  const upkeep = resource === 'food' ? armyUpkeepPerHour(state) : 0;
  return {
    resource,
    rows: list,
    baseRate: round1(totalProduced - plotRate),
    plotRate: round1(plotRate),
    upkeep: round1(upkeep),
    totalRate: round1(totalProduced - upkeep),
    amount: Math.floor(state.resources[resource]),
    cap: storageCapFor(state, resource),
  };
}
