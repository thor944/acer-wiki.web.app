import { specs } from '../spec';
import type { MapSpec, TerritoryBuildingDef } from '../spec/types';
import type { CastleState, GameState, HoldingBuilding, HoldingState, Tile, TroopStack } from './types';
import {
  addReserve,
  buildingLevel,
  capitalLevel,
  missingCost,
  pay,
  scaleCost,
  type ActionResult,
  type Cost,
} from './management';

/**
 * 영지 구조(v6).
 *
 * - 시작 영지: 거점을 모서리로 하는 N×N 정사각형(기본 2×2 = 4칸).
 * - 본성(거점 타일): 사각 성벽 안 격자 마당. 내성(거점 건물)·성벽은 고정이고, 빈 칸에 건물을 세운다.
 * - 외부 영토(거점이 아닌 내 타일): 3×3 배치 칸에 초소·목책·보급소를 짓고 수비 부대를 주둔시킨다.
 * 수치는 `data/specs/territory.json`.
 */

const T = () => specs.territory;

// ── 시작 정사각형 ──────────────────────────────────────────────────────────

function passableTerrain(spec: MapSpec, tile: Tile): boolean {
  return !!spec.terrain.find((x) => x.id === tile.terrain)?.passable;
}

/** 시작 칸으로 쓸 수 있는가: 통행 가능하고, 야수·구조물·주인이 없다. */
function freeStartTile(spec: MapSpec, tile: Tile | undefined): tile is Tile {
  return !!tile && passableTerrain(spec, tile) && !tile.beast && !tile.structure && tile.owner === null;
}

/**
 * `index` 를 한 모서리로 하는 size×size 정사각형 타일 목록(거점이 첫 칸).
 * 네 방향 중 처음으로 모두 비어 있는 방향을 쓰고, 없으면 null.
 */
export function startSquare(spec: MapSpec, tiles: Tile[], index: number, size = T().start.squareSize): number[] | null {
  const width = spec.grid.mvpWidth;
  const height = spec.grid.mvpHeight;
  const origin = tiles[index];
  if (!origin) return null;
  if (size <= 1) return [index];
  const dirs: [number, number][] = [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];
  for (const [sx, sy] of dirs) {
    const out: number[] = [];
    let ok = true;
    for (let dy = 0; dy < size && ok; dy += 1) {
      for (let dx = 0; dx < size && ok; dx += 1) {
        const x = origin.x + dx * sx;
        const y = origin.y + dy * sy;
        if (x < 0 || y < 0 || x >= width || y >= height) {
          ok = false;
          break;
        }
        const idx = y * width + x;
        if (idx !== index && !freeStartTile(spec, tiles[idx])) ok = false;
        else out.push(idx);
      }
    }
    if (ok) return out;
  }
  return null;
}

// ── 본성 마당 ──────────────────────────────────────────────────────────────

/** 마당에 세울 수 있는 건물(거점 제외 본성 건물 + 자원 건물). 성벽은 마당 밖 테두리다. */
export function yardBuildingIds(): string[] {
  return [...specs.map.buildings.filter((b) => b.id !== 'capital').map((b) => b.id), ...T().castle.resourceBuildings.map((b) => b.id)];
}

export function castleCellCount(): number {
  return T().castle.cols * T().castle.rows;
}

export function isKeepCell(cell: number): boolean {
  return T().castle.keepCells.includes(cell);
}

/** 본성 전용 건물 정의(성벽·자원 건물). 일반 건물은 map.json. */
export function territoryBuildingDef(id: string): TerritoryBuildingDef | null {
  if (id === T().castle.wall.id) return T().castle.wall;
  return T().castle.resourceBuildings.find((b) => b.id === id) ?? null;
}

export function holdingBuildingDef(id: string): TerritoryBuildingDef | null {
  return T().holding.buildings.find((b) => b.id === id) ?? null;
}

export function emptyCastle(): CastleState {
  return { cells: {} };
}

/** 마당 칸에 놓인 건물 id(내성 칸은 'capital'). */
export function castleBuildingAt(state: GameState, cell: number): string | null {
  if (isKeepCell(cell)) return 'capital';
  for (const [id, at] of Object.entries(state.castle.cells)) if (at === cell) return id;
  return null;
}

export function freeCastleCells(state: GameState): number[] {
  const out: number[] = [];
  for (let cell = 0; cell < castleCellCount(); cell += 1) if (castleBuildingAt(state, cell) === null) out.push(cell);
  return out;
}

/** 빈 칸에 세울 수 있는 건물(아직 배치되지 않은 것). */
export function placeableBuildings(state: GameState): string[] {
  return yardBuildingIds().filter((id) => state.castle.cells[id] === undefined);
}

/**
 * 예전 세이브·새 대전: 이미 지은(레벨 > 0 또는 건설 중) 건물이 마당에 없으면 빈 칸에 차례로 놓는다.
 */
export function syncCastleLayout(state: GameState): void {
  state.castle = state.castle ?? emptyCastle();
  state.castle.cells = state.castle.cells ?? {};
  for (const [id, cell] of Object.entries(state.castle.cells)) {
    if (!yardBuildingIds().includes(id) || isKeepCell(cell) || cell < 0 || cell >= castleCellCount()) delete state.castle.cells[id];
  }
  for (const building of state.buildings) {
    if (building.id === 'capital' || !yardBuildingIds().includes(building.id)) continue;
    if (state.castle.cells[building.id] !== undefined) continue;
    if (building.level <= 0 && building.buildEndsAt === null) continue;
    const free = freeCastleCells(state)[0];
    if (free === undefined) break;
    state.castle.cells[building.id] = free;
  }
}

/** 빈 마당 칸에 건물을 배치한다(건설 시작은 management.startConstruction). */
export function placeBuilding(state: GameState, id: string, cell: number): ActionResult {
  if (!yardBuildingIds().includes(id)) return { ok: false, reason: '마당에 세울 수 없는 건물' };
  if (cell < 0 || cell >= castleCellCount()) return { ok: false, reason: '없는 칸' };
  if (castleBuildingAt(state, cell) !== null) return { ok: false, reason: '이미 건물이 있는 칸' };
  if (state.castle.cells[id] !== undefined) return { ok: false, reason: '이미 마당에 있는 건물' };
  state.castle.cells[id] = cell;
  return { ok: true, reason: null };
}

/** 배치만 하고 아직 짓지 않은(레벨 0·건설 전) 건물을 마당에서 치운다. */
export function unplaceIfUnbuilt(state: GameState, id: string): void {
  const building = state.buildings.find((b) => b.id === id);
  if (!building || (building.level === 0 && building.buildEndsAt === null)) delete state.castle.cells[id];
}

/** 자원 건물 시간 생산량. */
export function resourceBuildingProduction(state: GameState): Record<'food' | 'wood' | 'stone' | 'iron', number> {
  const out = { food: 0, wood: 0, stone: 0, iron: 0 };
  for (const def of T().castle.resourceBuildings) {
    if (!def.resource) continue;
    out[def.resource] += (def.yieldPerLevel ?? 0) * buildingLevel(state, def.id);
  }
  return out;
}

/** 본성 성벽 수비 피해 감소. */
export function wallDefense(state: GameState): number {
  return (T().castle.wall.defensePerLevel ?? 0) * buildingLevel(state, T().castle.wall.id);
}

// ── 외부 영토 ──────────────────────────────────────────────────────────────

export function capitalIndex(state: GameState): number {
  return state.factions.find((f) => f.id === state.playerId)?.capital ?? -1;
}

/** 내 타일이면서 본성이 아닌가(외부 영토). */
export function isHoldingTile(state: GameState, index: number): boolean {
  const tile = state.tiles[index];
  return !!tile && tile.owner === state.playerId && index !== capitalIndex(state);
}

export function holdingAt(state: GameState, index: number): HoldingState | undefined {
  return state.holdings.find((h) => h.index === index);
}

export function ensureHolding(state: GameState, index: number): HoldingState {
  let found = holdingAt(state, index);
  if (!found) {
    found = { index, buildings: [], garrison: [] };
    state.holdings.push(found);
  }
  return found;
}

export function holdingCellCount(): number {
  return T().holding.cols * T().holding.rows;
}

export function holdingBuildingAt(holding: HoldingState | undefined, cell: number): HoldingBuilding | null {
  return holding?.buildings.find((b) => b.cell === cell) ?? null;
}

export function holdingLevel(holding: HoldingState | undefined, id: string): number {
  return holding?.buildings.find((b) => b.id === id)?.level ?? 0;
}

/** 완공된 초소가 있는 내 영토(타일 번호). */
export function outposts(state: GameState): HoldingState[] {
  return state.holdings.filter((h) => state.tiles[h.index]?.owner === state.playerId && holdingLevel(h, 'outpost') > 0);
}

/** 초소 수 상한 = 기본 + 거점 레벨 / N, 최대 M. */
export function outpostLimit(state: GameState): number {
  const o = T().outpost;
  return Math.min(o.limitMax, o.limitBase + Math.floor(capitalLevel(state) / o.limitPerCapitalLevels));
}

/** 초소(지었거나 짓는 중) 수 */
export function outpostCount(state: GameState): number {
  return state.holdings.filter((h) => h.buildings.some((b) => b.id === 'outpost' && (b.level > 0 || b.buildEndsAt !== null))).length;
}

/** 초소 레벨의 행군 가속 배율(없으면 1). */
export function outpostSpeedMul(holding: HoldingState | undefined): number {
  const level = holdingLevel(holding, 'outpost');
  if (level <= 0) return 1;
  const table = T().outpost.speedMulByLevel;
  return table[Math.min(level, table.length) - 1] ?? 1;
}

export function garrisonCap(holding: HoldingState | undefined): number {
  const depot = holdingBuildingDef('depot');
  return T().holding.baseGarrisonCap + (depot?.garrisonPerLevel ?? 0) * holdingLevel(holding, 'depot');
}

export function garrisonCount(holding: HoldingState | undefined): number {
  return (holding?.garrison ?? []).reduce((n, s) => n + s.count, 0);
}

/** 이 영토로 오는 중인 이동 병력(상한 계산에 포함). */
export function incomingTroops(state: GameState, index: number): number {
  return state.marches.filter((m) => m.kind === 'transfer' && m.to === index).reduce((n, m) => n + m.troops.reduce((k, s) => k + s.count, 0), 0);
}

export function palisadeDefense(holding: HoldingState | undefined): number {
  return (holdingBuildingDef('palisade')?.defensePerLevel ?? 0) * holdingLevel(holding, 'palisade');
}

export function holdingBuildCost(id: string, targetLevel: number): Cost {
  const def = holdingBuildingDef(id);
  if (!def) return {};
  return scaleCost(def.cost as Cost, Math.pow(T().holding.costPerLevelMul, Math.max(0, targetLevel - 1)));
}

export function holdingBuildMinutes(targetLevel: number): number {
  return Math.max(1, Math.round(T().holding.buildMinutesBase + T().holding.buildMinutesPerLevel * targetLevel));
}

export interface HoldingBuildCheck {
  ok: boolean;
  reason: string | null;
  id: string;
  targetLevel: number;
  maxLevel: number;
  cost: Cost;
  minutes: number;
}

/**
 * 외부 영토 건설·업그레이드 가능 여부.
 * `cell` 은 새로 지을 때만 쓴다(이미 있는 건물은 제자리에서 레벨을 올린다).
 */
export function canBuildHolding(state: GameState, index: number, id: string, cell?: number): HoldingBuildCheck {
  const def = holdingBuildingDef(id);
  const holding = holdingAt(state, index);
  const existing = holding?.buildings.find((b) => b.id === id);
  const targetLevel = (existing?.level ?? 0) + 1;
  const base: HoldingBuildCheck = {
    ok: false,
    reason: null,
    id,
    targetLevel,
    maxLevel: def?.maxLevel ?? 0,
    cost: holdingBuildCost(id, targetLevel),
    minutes: holdingBuildMinutes(targetLevel),
  };
  if (!def) return { ...base, reason: '알 수 없는 건물' };
  if (!isHoldingTile(state, index)) return { ...base, reason: '본성이 아닌 내 영토에만 짓습니다' };
  if (existing && existing.buildEndsAt !== null) return { ...base, reason: '이미 건설 중입니다' };
  if (holding?.buildings.some((b) => b.buildEndsAt !== null)) return { ...base, reason: '이 영토에서 다른 건물을 짓는 중입니다' };
  if (existing && existing.level >= def.maxLevel) return { ...base, reason: '최대 레벨입니다' };
  if (!existing) {
    if (cell === undefined) return { ...base, reason: '지을 칸을 고르세요' };
    if (cell < 0 || cell >= holdingCellCount() || cell === T().holding.coreCell) return { ...base, reason: '지을 수 없는 칸' };
    if (holdingBuildingAt(holding, cell)) return { ...base, reason: '이미 건물이 있는 칸' };
    if (id === 'outpost' && outpostCount(state) >= outpostLimit(state)) {
      return { ...base, reason: `초소는 ${outpostLimit(state)}곳까지(거점 레벨로 늘어남)` };
    }
  }
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function startHoldingBuild(state: GameState, index: number, id: string, cell?: number): ActionResult {
  const check = canBuildHolding(state, index, id, cell);
  if (!check.ok) return { ok: false, reason: check.reason };
  const holding = ensureHolding(state, index);
  let building = holding.buildings.find((b) => b.id === id);
  if (!building) {
    building = { id, cell: cell as number, level: 0, buildEndsAt: null };
    holding.buildings.push(building);
  }
  pay(state, check.cost);
  building.buildEndsAt = state.clockMinutes + check.minutes;
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `(${tile.x},${tile.y}) ${holdingBuildingDef(id)?.name ?? id} Lv.${check.targetLevel} 건설을 시작했습니다 (${check.minutes}분).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 외부 영토 건설 완공(advanceTime). 영토를 잃었으면 배치·주둔을 지운다. */
export function completeHoldingBuilds(state: GameState): void {
  const lost = state.holdings.filter((h) => state.tiles[h.index]?.owner !== state.playerId || h.index === capitalIndex(state));
  for (const holding of lost) {
    const count = garrisonCount(holding);
    if (count > 0) {
      const tile = state.tiles[holding.index];
      state.log.push({ at: state.clockMinutes, text: `(${tile?.x},${tile?.y}) 영토를 잃어 주둔 ${count}기가 흩어졌습니다.`, kind: 'error' });
    }
  }
  state.holdings = state.holdings.filter((h) => !lost.includes(h));
  for (const holding of state.holdings) {
    for (const building of holding.buildings) {
      if (building.buildEndsAt === null || building.buildEndsAt > state.clockMinutes) continue;
      building.level += 1;
      building.buildEndsAt = null;
      const tile = state.tiles[holding.index];
      state.log.push({
        at: state.clockMinutes,
        text: `(${tile.x},${tile.y}) ${holdingBuildingDef(building.id)?.name ?? building.id} Lv.${building.level} 완공.`,
        kind: 'info',
      });
    }
  }
}

// ── 병력 묶음 ──────────────────────────────────────────────────────────────

export function addStack(list: TroopStack[], stack: TroopStack): void {
  const found = list.find((s) => s.soldierId === stack.soldierId && s.level === stack.level);
  if (found) found.count += stack.count;
  else if (stack.count > 0) list.push({ ...stack });
}

/** 징집 대기(reserve)에서 병력을 떼어 낸다. 모자라면 null. */
export function takeFromReserve(state: GameState, soldierId: string, count: number): TroopStack | null {
  const squad = state.reserve.find((s) => s.soldierId === soldierId && s.count > 0);
  if (!squad || count <= 0 || squad.count < count) return null;
  squad.count -= count;
  const stack = { soldierId, level: squad.level, count };
  state.reserve = state.reserve.filter((s) => s.count > 0);
  return stack;
}

export function returnToReserve(state: GameState, stacks: TroopStack[]): void {
  for (const stack of stacks) addReserve(state, stack.soldierId, stack.count, stack.level);
}

/** 주둔 병력 손실을 앞 묶음부터 반영한다. 반영한 수를 돌려준다. */
export function applyGarrisonLosses(holding: HoldingState | undefined, losses: number): number {
  if (!holding) return 0;
  let remaining = losses;
  let applied = 0;
  for (const stack of holding.garrison) {
    if (remaining <= 0) break;
    const take = Math.min(stack.count, remaining);
    stack.count -= take;
    remaining -= take;
    applied += take;
  }
  holding.garrison = holding.garrison.filter((s) => s.count > 0);
  return applied;
}
