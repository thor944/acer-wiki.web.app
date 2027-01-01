import { specs } from '../spec';
import type { MapSpec, TerritoryBuildingDef, TileLevelTier } from '../spec/types';
import type { CastleState, GameState, HoldingBuilding, HoldingState, Tile, TroopStack } from './types';
import {
  addReserve,
  buildingLevel,
  missingCost,
  pay,
  policyValueByKind,
  scaleCost,
  type ActionResult,
  type Cost,
} from './management';
import { buildDurationMinutes, durationText, econCost, nowMinutes } from './economy';

/**
 * 영지 구조(v6).
 *
 * - 시작 영지: 거점을 모서리로 하는 N×N 정사각형(기본 2×2 = 4칸).
 * - 본성(거점 타일): 사각 성벽 안 격자 마당. 내성(거점 건물)·성벽은 고정이고, 빈 칸에 건물을 세운다.
 * - 외부 영토(거점이 아닌 내 타일): 3×3 칸의 정해진 자리에 초소·목책·보급소·자원 건물(농장·벌목장·채석장, 전체 한도)을 짓고 수비 부대를 주둔시킨다.
 * - 영토 레벨: 거점에서의 거리·자원지·구조물로 정해지고, 점령 난이도(수비군 규모·레벨)를 가른다.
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

/** 큰 그림(바위산·짐승 소굴·구조물)이 그려져 옆 칸까지 넘치는 칸인가. */
export function bigArtTile(tile: Tile | undefined): boolean {
  return !!tile && (tile.terrain === 'mountain' || !!tile.beast || !!tile.structure);
}

function squareAt(
  spec: MapSpec,
  tiles: Tile[],
  index: number,
  size: number,
  sx: number,
  sy: number,
  ring: number,
): number[] | null {
  const width = spec.grid.mvpWidth;
  const height = spec.grid.mvpHeight;
  const origin = tiles[index];
  const out: number[] = [];
  for (let dy = 0; dy < size; dy += 1) {
    for (let dx = 0; dx < size; dx += 1) {
      const x = origin.x + dx * sx;
      const y = origin.y + dy * sy;
      if (x < 0 || y < 0 || x >= width || y >= height) return null;
      const idx = y * width + x;
      if (idx !== index && !freeStartTile(spec, tiles[idx])) return null;
      out.push(idx);
    }
  }
  if (ring > 0) {
    // 정사각형 둘레 ring 칸 안에 큰 그림이 있으면 성·영지 그림과 겹친다(지도 밖은 괜찮다).
    const x0 = Math.min(origin.x, origin.x + (size - 1) * sx) - ring;
    const y0 = Math.min(origin.y, origin.y + (size - 1) * sy) - ring;
    for (let y = y0; y < y0 + size + ring * 2; y += 1) {
      for (let x = x0; x < x0 + size + ring * 2; x += 1) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        if (bigArtTile(tiles[y * width + x])) return null;
      }
    }
  }
  return out;
}

const SQUARE_DIRS: [number, number][] = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

/**
 * `index` 를 한 모서리로 하는 size×size 정사각형 타일 목록(거점이 첫 칸).
 * 둘레 `start.clearRing` 칸까지 큰 그림(산·소굴·구조물)이 없는 방향을 먼저 쓰고,
 * `strict` 가 아니면 둘레 조건 없이 처음으로 모두 비어 있는 방향을 쓴다. 없으면 null.
 */
export function startSquare(
  spec: MapSpec,
  tiles: Tile[],
  index: number,
  size = T().start.squareSize,
  strict = false,
): number[] | null {
  if (!tiles[index]) return null;
  if (size <= 1) return [index];
  const ring = T().start.clearRing ?? 0;
  for (const [sx, sy] of SQUARE_DIRS) {
    const sq = squareAt(spec, tiles, index, size, sx, sy, ring);
    if (sq) return sq;
  }
  if (strict) return null;
  for (const [sx, sy] of SQUARE_DIRS) {
    const sq = squareAt(spec, tiles, index, size, sx, sy, 0);
    if (sq) return sq;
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

/** 건물의 고정 마당 자리(스펙 `castle.layout`). 마당 건물이 아니면 null. */
export function castleCellOf(id: string): number | null {
  const cell = T().castle.layout[id];
  return cell === undefined ? null : cell;
}

/** 마당에 서 있는 건물인가(지었거나 건설 중). */
function standsInYard(state: GameState, id: string): boolean {
  const b = state.buildings.find((x) => x.id === id);
  return !!b && (b.level > 0 || b.buildEndsAt !== null);
}

/**
 * 마당 배치 = 고정 자리. 지었거나 짓는 중인 건물만 자기 자리에 놓는다.
 * 예전 세이브(직접 고른 칸)도 불러올 때 고정 자리로 옮긴다.
 */
export function syncCastleLayout(state: GameState): void {
  state.castle = state.castle ?? emptyCastle();
  const cells: Record<string, number> = {};
  for (const id of yardBuildingIds()) {
    const cell = castleCellOf(id);
    if (cell !== null && standsInYard(state, id)) cells[id] = cell;
  }
  state.castle.cells = cells;
}

// ── 시간당 생산(territory.production) ─────────────────────────────────────

export type YieldRates = Record<'food' | 'wood' | 'stone' | 'iron', number>;

const PROD = () => T().production;

function zeroRates(): YieldRates {
  return { food: 0, wood: 0, stone: 0, iron: 0 };
}

/** 자원지 종류(map.plots id) → 그 칸에 지을 수 있는 자원 건물 id. 철광 등 맞는 건물이 없으면 null. */
export function resourceBuildingForPlot(kind: string | undefined): string | null {
  if (!kind) return null;
  return T().holding.buildings.find((d) => d.resource && d.plotKind === kind)?.id ?? null;
}

/** 그 칸에 다 지은 자원 건물 레벨(없으면 0). 종류가 자원지와 맞는 건물만 센다. */
export function plotBuildingLevel(state: GameState, index: number): number {
  const id = resourceBuildingForPlot(state.tiles[index]?.plot?.kind);
  if (!id) return 0;
  return holdingAt(state, index)?.buildings.find((b) => b.id === id)?.level ?? 0;
}

/** 자원지 칸 하나의 시간당 생산(그 자원). 건물 Lv.b 가 있으면 buildingBase + buildingPerLevel × b, 없으면 plotPerLevel × 자원지 레벨. */
export function plotYield(plotLevel: number, buildingLevel: number): number {
  const P = PROD();
  const plot = P.plotPerLevel * plotLevel;
  const total = buildingLevel > 0 ? Math.max(plot, P.buildingBase + P.buildingPerLevel * buildingLevel) : plot;
  return total * P.scale;
}

/** 내 땅 한 칸의 시간당 생산. 자원지가 아니면 일반 영토(식량·목재·석재 각 generalTile). */
export function tileYield(state: GameState, index: number): YieldRates {
  const out = zeroRates();
  const tile = state.tiles[index];
  if (!tile) return out;
  // 거점 2×2 는 한 칸(거점)으로 친다: 따로 생산하지 않고 기본 생산량(production.baseFlat)으로 낸다.
  if (tile.owner === state.playerId && capitalTiles(state).includes(index)) return out;
  const P = PROD();
  if (!tile.plot) {
    out.food += P.generalTile.food * P.scale;
    out.wood += P.generalTile.wood * P.scale;
    out.stone += P.generalTile.stone * P.scale;
    return out;
  }
  const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
  const key = def?.resource as keyof YieldRates | undefined;
  if (!key || !(key in out)) return out;
  out[key] += plotYield(tile.plot.level, plotBuildingLevel(state, index));
  return out;
}

/** 자원 건물 몫(자원지만 있을 때보다 늘어난 양) + 본성 자원 건물(지금 스펙엔 없음). */
export function resourceBuildingProduction(state: GameState): YieldRates {
  const out = zeroRates();
  for (const def of T().castle.resourceBuildings) {
    if (!def.resource) continue;
    out[def.resource] += (def.yieldPerLevel ?? 0) * buildingLevel(state, def.id);
  }
  for (const holding of state.holdings ?? []) {
    const tile = state.tiles[holding.index];
    if (tile?.owner !== state.playerId || !tile.plot) continue;
    const level = plotBuildingLevel(state, holding.index);
    if (level <= 0) continue;
    const key = specs.map.plots.find((p) => p.id === tile.plot?.kind)?.resource as keyof YieldRates | undefined;
    if (!key || !(key in out)) continue;
    out[key] += plotYield(tile.plot.level, level) - plotYield(tile.plot.level, 0);
  }
  return out;
}

// ── 영토 레벨 ─────────────────────────────────────────────────────────────

/** (seed, x, y) → [0,1) 결정론적 해시. */
function hash01(seed: number, x: number, y: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(x + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(y + 0x27d4eb2f, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * 거점에서 d 칸 떨어진 곳의 단계(쉬움·입문·일반·어려움·지옥) 몫(합 1).
 * 거점 주변 safeRadius 칸은 쉬움만, 그 밖은 near → far 비중으로 farDistance 칸까지 서서히 바뀐다.
 */
export function tileTierShares(d: number): number[] {
  const L = T().tileLevel;
  const W = L.tierWeights;
  if (d <= L.safeRadius) return L.tiers.map((_, i) => (i === 0 ? 1 : 0));
  const t = Math.min(1, (d - L.safeRadius) / Math.max(1, W.farDistance - L.safeRadius));
  const w = L.tiers.map((_, i) => (W.near[i] ?? 0) + ((W.far[i] ?? 0) - (W.near[i] ?? 0)) * t);
  const sum = w.reduce((x, y) => x + y, 0) || 1;
  return w.map((x) => x / sum);
}

/** 레벨 1~25 의 몫(합 1): 단계 몫을 세부 단계 1~5 에 고르게 나눈다. */
export function tileLevelShares(d: number): number[] {
  const L = T().tileLevel;
  return tileTierShares(d).flatMap((share) => Array.from({ length: L.subLevels }, () => share / L.subLevels));
}

/**
 * 영토 레벨(1~25 = 쉬움1~5 · 입문1~5 · 일반1~5 · 어려움1~5 · 지옥1~5). 칸마다 무작위(시드 고정)로 뽑는다.
 * - 단계 몫(tierWeights)은 입문·일반이 가장 많고, 쉬움은 그보다 적으며, 어려움·지옥이 가장 적다.
 * - 거점 주변 safeRadius 칸은 쉬움만, 멀어질수록 near → far 비중으로 높은 단계가 늘어난다.
 * - 자원지·구조물은 레벨이 조금 더 높다.
 * 점령 난이도(토착 수비군·적 수비대 규모와 병사 레벨, 확장 식량)가 이 레벨을 따른다.
 */
export function tileLevel(state: GameState, index: number): number {
  const L = T().tileLevel;
  const tile = state.tiles[index];
  if (!tile) return 1;
  const capital = state.tiles[capitalIndex(state)];
  if (!capital) return 1;
  const d = Math.max(Math.abs(tile.x - capital.x), Math.abs(tile.y - capital.y));
  const seed = (state.seed ^ Math.imul(capital.index + 1, 2654435761)) >>> 0;
  const u = hash01(seed, tile.x, tile.y);
  const shares = tileLevelShares(d);
  let level = shares.length;
  let acc = 0;
  for (let i = 0; i < shares.length; i += 1) {
    acc += shares[i];
    if (u < acc) {
      level = i + 1;
      break;
    }
  }
  level += (tile.plot ? L.plotBonus : 0) + (tile.structure ? L.structureBonus : 0);
  // Lv.4~5 자원지는 수비가 더 강하다(map.json highPlots.levels[].tileLevelBonus).
  if (tile.plot) level += specs.map.highPlots?.levels.find((l) => l.level === tile.plot?.level)?.tileLevelBonus ?? 0;
  return Math.max(1, Math.min(d <= L.safeRadius ? L.safeMaxLevel : L.maxLevel, level));
}

/** 레벨이 속한 단계와 세부 단계: 7 → 입문2. */
export function tileLevelTier(level: number): { tier: TileLevelTier; tierIndex: number; sub: number } {
  const L = T().tileLevel;
  const clamped = Math.max(1, Math.min(L.maxLevel, Math.round(level)));
  const tierIndex = Math.min(L.tiers.length - 1, Math.floor((clamped - 1) / L.subLevels));
  return { tier: L.tiers[tierIndex], tierIndex, sub: clamped - tierIndex * L.subLevels };
}

/** 표시 이름: "쉬움3", "지옥5". */
export function tileLevelLabel(level: number): string {
  const { tier, sub } = tileLevelTier(level);
  return `${tier.name}${sub}`;
}

/** 레벨에 따른 병사 레벨(1~6). */
export function guardSoldierLevel(level: number): number {
  return Math.min(6, 1 + Math.floor((level - 1) / T().tileLevel.guards.levelStep));
}

/** 무주지를 지키는 짐승·산적 무리(한 종류). */
export interface TileGuards {
  /** lands.json pawns id */
  pawn: number;
  /** 짐승·산적 이름(monsters.json) */
  name: string;
  level: number;
  count: number;
}

/**
 * 무주지 초소 방어력(수비 피해 감소): 영토 레벨 × guards.defensePerLevel(상한 defenseMax).
 * 예: 쉬움1 2% · 입문1 12% · 일반1 22% · 어려움1 32% · 지옥1 42% · 지옥5 50%.
 */
export function guardOutpostDefense(state: GameState, index: number): number {
  const G = T().tileLevel.guards;
  if (!tileGuards(state, index)) return 0;
  return Math.min(G.defenseMax ?? 0.5, (G.defensePerLevel ?? 0) * tileLevel(state, index));
}

/**
 * 무주지를 지키는 무리: 짐승·산적만 나온다(대표 지시 2027-01-01, 전에는 사람 병사였다).
 * 마릿수·레벨은 영토 레벨을 따르고, 종류는 레벨 구간의 후보 중 칸마다 하나로 정해진다(같은 대전이면 늘 같다).
 * 자원지는 여기 대신 원작 편성(lands.ts)을 쓴다.
 */
export function tileGuards(state: GameState, index: number): TileGuards | null {
  const tile = state.tiles[index];
  if (!tile || tile.owner !== null || tile.beast) return null;
  const G = T().tileLevel.guards;
  const level = tileLevel(state, index);
  if (level < G.fromLevel) return null;
  const count = Math.min(G.maxSoldiers, Math.max(1, Math.round((level - 1) * G.soldiersPerLevel)));
  const pawns = ([...G.pawnsByLevel].reverse().find((x) => level >= x.minLevel) ?? G.pawnsByLevel[0]).pawns;
  const pawn = pawns[Math.floor(hash01((state.seed ^ 0x5bd1e995) >>> 0, tile.x, tile.y) * pawns.length)];
  return { pawn, name: specs.lands.pawns.find((p) => p.id === pawn)?.name ?? '졸개', level: guardSoldierLevel(level), count };
}

/** 본성 성벽 수비 피해 감소. */
export function wallDefense(state: GameState): number {
  return (T().castle.wall.defensePerLevel ?? 0) * buildingLevel(state, T().castle.wall.id);
}

// ── 외부 영토 ──────────────────────────────────────────────────────────────

export function capitalIndex(state: GameState): number {
  return state.factions.find((f) => f.id === state.playerId)?.capital ?? -1;
}

/**
 * 세력 거점 칸들: 거점을 한 모서리로 하는 같은 세력 2×2(시작 정사각형). 대표 요청(2026-12-26): 4칸을 거점 1칸으로 친다.
 * 2×2 가 깨졌으면(일부를 잃음) 거점 1칸. 거점이 없으면 빈 목록.
 */
export function capitalTiles(state: GameState, factionId = state.playerId): number[] {
  const faction = state.factions.find((f) => f.id === factionId);
  const cap = faction?.capital ?? -1;
  const tile = cap >= 0 ? state.tiles[cap] : undefined;
  if (!tile || tile.owner !== factionId) return [];
  const w = state.mapSpec.grid.mvpWidth;
  const h = state.mapSpec.grid.mvpHeight;
  const own = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && state.tiles[y * w + x]?.owner === factionId;
  for (const [dx, dy] of [
    [0, 0],
    [-1, 0],
    [0, -1],
    [-1, -1],
  ]) {
    const x = tile.x + dx;
    const y = tile.y + dy;
    if (own(x, y) && own(x + 1, y) && own(x, y + 1) && own(x + 1, y + 1)) return [y * w + x, y * w + x + 1, (y + 1) * w + x, (y + 1) * w + x + 1];
  }
  return [cap];
}

/** 어느 세력 거점 2×2 에 속한 칸이면 그 거점 칸, 아니면 그대로. 지도에서 4칸 중 어디를 눌러도 거점을 고르게 한다. */
export function capitalAnchor(state: GameState, index: number): number {
  const owner = state.tiles[index]?.owner;
  if (!owner) return index;
  const faction = state.factions.find((f) => f.id === owner);
  if (!faction || faction.capital === index || faction.capital < 0) return index;
  return capitalTiles(state, owner).includes(index) ? faction.capital : index;
}

/** 영지 칸 수: 거점 2×2 는 1칸으로 센다(첫 퀘스트·HUD 영지 수). */
export function territoryTileCount(state: GameState, factionId = state.playerId): number {
  const owned = state.tiles.reduce((n, t) => n + (t.owner === factionId ? 1 : 0), 0);
  const square = capitalTiles(state, factionId).length;
  return square > 1 ? owned - (square - 1) : owned;
}

/** 첫 퀘스트([영지] 10칸으로 확장) 진행도: 거점 2×2(4칸)는 아예 세지 않는다(대표 지시 2026-12-26, 시작 0/10). */
export function expansionTileCount(state: GameState, factionId = state.playerId): number {
  const owned = state.tiles.reduce((n, t) => n + (t.owner === factionId ? 1 : 0), 0);
  return Math.max(0, owned - capitalTiles(state, factionId).length);
}

/** 내 타일이면서 본성(거점 2×2)이 아닌가(외부 영토). */
export function isHoldingTile(state: GameState, index: number): boolean {
  const tile = state.tiles[index];
  return !!tile && tile.owner === state.playerId && index !== capitalIndex(state) && !capitalTiles(state).includes(index);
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

/** 외부 영토 건물의 고정 자리(3×3 칸 번호). */
export function holdingCellOf(id: string): number | null {
  const cell = T().holding.layout[id];
  return cell === undefined ? null : cell;
}

export function isResourceHoldingBuilding(id: string): boolean {
  return !!holdingBuildingDef(id)?.resource;
}

/** 내 외부 영토 전체에 있는 그 자원 건물 수(지었거나 짓는 중). */
export function resourceBuildingCount(state: GameState, id: string): number {
  let n = 0;
  for (const h of state.holdings) {
    if (state.tiles[h.index]?.owner !== state.playerId) continue;
    n += h.buildings.filter((b) => b.id === id && (b.level > 0 || b.buildEndsAt !== null)).length;
  }
  return n;
}

/** 자원 건물 3종 id */
export function resourceBuildingIds(): string[] {
  return T().holding.buildings.filter((d) => !!d.resource).map((d) => d.id);
}

/**
 * 예전 세이브: 목책(없앤 건물)은 초소 레벨로 합친다 — 초소 레벨 = max(초소, 목책), 초소가 없으면 목책 레벨의 초소.
 * 짓는 중이던 목책은 버린다. 초소 레벨은 최대 레벨을 넘지 않는다.
 */
export function mergePalisadeIntoOutpost(holding: HoldingState): void {
  const palisade = holding.buildings.find((b) => b.id === 'palisade');
  if (!palisade) return;
  holding.buildings = holding.buildings.filter((b) => b !== palisade);
  if (palisade.level <= 0) return;
  const max = holdingBuildingDef('outpost')?.maxLevel ?? palisade.level;
  const outpost = holding.buildings.find((b) => b.id === 'outpost');
  if (outpost) outpost.level = Math.min(max, Math.max(outpost.level, palisade.level));
  else holding.buildings.push({ id: 'outpost', cell: holdingCellOf('outpost') ?? 0, level: Math.min(max, palisade.level), buildEndsAt: null });
}

/** 예전 세이브: 외부 영토 건물을 고정 자리로 옮기고, 모르는 건물은 뺀다. */
export function syncHoldingLayout(state: GameState): void {
  for (const h of state.holdings) mergePalisadeIntoOutpost(h);
  for (const h of state.holdings) {
    h.buildings = h.buildings.filter((b) => holdingCellOf(b.id) !== null);
    for (const b of h.buildings) b.cell = holdingCellOf(b.id)!;
  }
}

export function holdingLevel(holding: HoldingState | undefined, id: string): number {
  return holding?.buildings.find((b) => b.id === id)?.level ?? 0;
}

/** 완공된 초소가 있는 내 영토(타일 번호). */
export function outposts(state: GameState): HoldingState[] {
  return state.holdings.filter((h) => state.tiles[h.index]?.owner === state.playerId && holdingLevel(h, 'outpost') > 0);
}

/** 초소 수 상한(성주성 포함). 거점 레벨과 상관없다. */
export function outpostLimit(state?: GameState): number {
  // 장인 정신(정책): 필드 건물(초소·요새) 상한 +N
  return T().outpost.limit + (state ? policyValueByKind(state, 'outpostLimitFlat') : 0);
}

/** 초소가 성주성이 되는 레벨. */
export function lordCastleLevel(): number {
  return T().outpost.lordCastle.level;
}

/** 이 외부 영토가 성주성인가(초소 Lv.5). */
export function isLordCastle(holding: HoldingState | undefined): boolean {
  return holdingLevel(holding, 'outpost') >= lordCastleLevel();
}

/** 성주성 수(완공된 것). */
export function lordCastleCount(state: GameState): number {
  return outposts(state).filter((h) => isLordCastle(h)).length;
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
  const castle = isLordCastle(holding) ? T().outpost.lordCastle.garrisonBonus : 0;
  return T().holding.baseGarrisonCap + (depot?.garrisonPerLevel ?? 0) * holdingLevel(holding, 'depot') + castle;
}

export function garrisonCount(holding: HoldingState | undefined): number {
  return (holding?.garrison ?? []).reduce((n, s) => n + s.count, 0);
}

/** 이 영토로 오는 중인 이동 병력(상한 계산에 포함). */
export function incomingTroops(state: GameState, index: number): number {
  return state.marches.filter((m) => m.kind === 'transfer' && m.to === index).reduce((n, m) => n + m.troops.reduce((k, s) => k + s.count, 0), 0);
}

/** 초소·성주성의 영토 수비 피해 감소: 초소 레벨 × defensePerLevel(+ 성주성 보너스). 예전 목책을 합쳤다. */
export function outpostDefense(holding: HoldingState | undefined): number {
  const level = holdingLevel(holding, 'outpost');
  if (level <= 0) return 0;
  const per = holdingBuildingDef('outpost')?.defensePerLevel ?? 0;
  return per * level + (isLordCastle(holding) ? T().outpost.lordCastle.defenseBonus : 0);
}

/** 스펙 그대로의 비용(경제 배율 전). AI 세력 내부 자재 계산용. */
export function holdingBuildCostRaw(id: string, targetLevel: number): Cost {
  const def = holdingBuildingDef(id);
  if (!def) return {};
  return scaleCost(def.cost as Cost, Math.pow(def.costPerLevelMul ?? T().holding.costPerLevelMul, Math.max(0, targetLevel - 1)));
}

export function holdingBuildCost(id: string, targetLevel: number): Cost {
  return econCost(holdingBuildCostRaw(id, targetLevel));
}

/** 내 외부 영토 건설 시간(분, 소수 가능): 본성 건물과 같은 식(Lv.1 10초 × 레벨²). */
export function holdingBuildMinutes(targetLevel: number): number {
  return buildDurationMinutes(targetLevel);
}

/** AI 세력 초소 건설 시간(분): 예전 식 그대로(대전 속도 유지). */
export function aiOutpostBuildMinutes(targetLevel: number): number {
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

/** 외부 영토 건설·업그레이드 가능 여부. 건물 자리는 스펙(`holding.layout`)에 정해져 있다. */
export function canBuildHolding(state: GameState, index: number, id: string): HoldingBuildCheck {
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
  if (!def || holdingCellOf(id) === null) return { ...base, reason: '알 수 없는 건물' };
  if (!isHoldingTile(state, index)) return { ...base, reason: '본성이 아닌 내 영토에만 짓습니다' };
  if (existing && existing.buildEndsAt !== null) return { ...base, reason: '이미 건설 중입니다' };
  if (holding?.buildings.some((b) => b.buildEndsAt !== null)) return { ...base, reason: '이 영토에서 다른 건물을 짓는 중입니다' };
  if (existing && existing.level >= def.maxLevel) return { ...base, reason: '최대 레벨입니다' };
  // 자원 건물: 초소와 별개로, 종류가 맞는 자원지 칸에만 하나씩. 레벨은 자원지 레벨까지.
  if (def.resource) {
    const plot = state.tiles[index]?.plot;
    if (!plot || resourceBuildingForPlot(plot.kind) !== id) {
      const kind = specs.map.plots.find((p) => p.id === def.plotKind)?.name ?? '맞는 자원지';
      return { ...base, reason: `${kind}에만 짓습니다` };
    }
    if (targetLevel > plot.level) return { ...base, reason: `자원지 Lv.${plot.level} 까지만 올립니다` };
  }
  if (!existing) {
    if (id === 'outpost' && outpostCount(state) >= outpostLimit(state)) {
      return { ...base, reason: `초소는 ${outpostLimit(state)}곳까지(성주성 포함)` };
    }
  }
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function startHoldingBuild(state: GameState, index: number, id: string): ActionResult {
  const check = canBuildHolding(state, index, id);
  if (!check.ok) return { ok: false, reason: check.reason };
  const holding = ensureHolding(state, index);
  let building = holding.buildings.find((b) => b.id === id);
  if (!building) {
    building = { id, cell: holdingCellOf(id)!, level: 0, buildEndsAt: null };
    holding.buildings.push(building);
  }
  pay(state, check.cost);
  building.buildEndsAt = nowMinutes(state) + check.minutes;
  const tile = state.tiles[index];
  state.log.push({
    at: state.clockMinutes,
    text: `(${tile.x},${tile.y}) ${holdingBuildingDef(id)?.name ?? id} Lv.${check.targetLevel} 건설을 시작했습니다 (${durationText(check.minutes)}).`,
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
  const now = nowMinutes(state) + 1e-9;
  for (const holding of state.holdings) {
    for (const building of holding.buildings) {
      if (building.buildEndsAt === null || building.buildEndsAt > now) continue;
      building.level += 1;
      building.buildEndsAt = null;
      const tile = state.tiles[holding.index];
      const castle = building.id === 'outpost' && building.level === lordCastleLevel();
      state.log.push({
        at: state.clockMinutes,
        text: castle
          ? `(${tile.x},${tile.y}) 초소 Lv.${building.level} 완공 — ${T().outpost.lordCastle.name}으로 승격했습니다.`
          : `(${tile.x},${tile.y}) ${holdingBuildingDef(building.id)?.name ?? building.id} Lv.${building.level} 완공.`,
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
export function applyGarrisonLosses(holding: HoldingState | undefined, losses: number, lost?: TroopStack[]): number {
  if (!holding) return 0;
  let remaining = losses;
  let applied = 0;
  for (const stack of holding.garrison) {
    if (remaining <= 0) break;
    const take = Math.min(stack.count, remaining);
    stack.count -= take;
    remaining -= take;
    applied += take;
    if (take > 0) lost?.push({ soldierId: stack.soldierId, level: stack.level, count: take });
  }
  holding.garrison = holding.garrison.filter((s) => s.count > 0);
  return applied;
}
