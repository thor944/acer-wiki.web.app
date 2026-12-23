import { specs } from '../spec';
import type { GameState } from './types';
import { armyUpkeepPerHour, buildingLevel, hourlyProduction, playerTiles, storageCapFor, type ProductionRates } from './management';
import { holdingBuildingDef, plotBuildingLevel, plotYield, resourceBuildingForPlot, tileYield } from './territory';

/**
 * 좌상단 자원바 → `생산량 정보` 팝업의 표(순수 계산).
 * - 행: 일반 영토, 자원지(종류·레벨별)와 자원 건물(자원지 칸)마다 1칸 `생산량`(시간당)과 `수량`.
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
    if (!tile.plot) {
      // 일반 영토: 식량·목재·석재 각 generalTile
      const perUnit = tileYield(state, tile.index)[resource];
      if (perUnit <= 0) continue;
      plotRate += perUnit;
      add({ id: 'general', kind: 'plot', name: '일반 영토', level: 0, perUnit }, perUnit);
      continue;
    }
    const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
    if (!def || def.resource !== resource) continue;
    const perUnit = plotYield(tile.plot.level, 0);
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
  // 자원 건물(농장·벌목장·채석장): 자원지만 있을 때보다 늘어난 몫
  for (const holding of state.holdings ?? []) {
    const tile = state.tiles[holding.index];
    if (tile?.owner !== state.playerId || !tile.plot) continue;
    const level = plotBuildingLevel(state, holding.index);
    const def = holdingBuildingDef(resourceBuildingForPlot(tile.plot.kind) ?? '');
    if (!def || def.resource !== resource || level <= 0) continue;
    const total = plotYield(tile.plot.level, level) - plotYield(tile.plot.level, 0);
    add({ id: `holding:${def.id}:${level}`, kind: 'building', name: def.name, level, perUnit: total }, total);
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
