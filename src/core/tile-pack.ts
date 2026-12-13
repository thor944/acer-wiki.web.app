import type { Beast, PlotId, TerrainId, Tile } from './types';

/**
 * 타일 배열 압축(세이브 전용).
 *
 * 300×300 지도는 타일이 9만 칸이라 객체 그대로 JSON 으로 쓰면 11MB 가 넘는다(localStorage 한도 약 5MB).
 * 지형은 칸마다 글자 하나, 나머지(자원지·구조물·야수·소유·보호 시각)는 값이 있는 칸만 평평한 배열로 적는다.
 * 좌표는 `index = y * width + x` 에서 다시 계산한다. 보통 300~500KB 로 줄어든다.
 */
export interface TilePack {
  v: 1;
  width: number;
  height: number;
  /** 칸마다 지형 한 글자(TERRAIN_CODES) */
  terrain: string;
  /** [index, plotKind 번호, level] 반복 */
  plots: number[];
  /** 구조물 id 표와 [index, 표 번호] 반복 */
  structureIds: string[];
  structures: number[];
  /** 몹 이름 표와 [index, 이름 번호, level, hp, atk, moveRange, attackRange] 반복 */
  beastNames: string[];
  beasts: number[];
  /** 세력 id 표와 [index, 표 번호] 반복 */
  ownerIds: string[];
  owners: number[];
  /** [index, protectionUntil] 반복(0 이 아닌 칸만) */
  protection: number[];
}

const TERRAIN_CODES: Record<TerrainId, string> = { plain: 'p', forest: 'f', hill: 'h', water: 'w', mountain: 'm' };
const TERRAIN_BY_CODE: Record<string, TerrainId> = Object.fromEntries(
  Object.entries(TERRAIN_CODES).map(([id, code]) => [code, id as TerrainId]),
) as Record<string, TerrainId>;
const PLOT_KINDS: PlotId[] = ['crop', 'wood', 'stone', 'iron'];

function table(): { ids: string[]; of(id: string): number } {
  const ids: string[] = [];
  const index = new Map<string, number>();
  return {
    ids,
    of(id: string): number {
      let n = index.get(id);
      if (n === undefined) {
        n = ids.length;
        ids.push(id);
        index.set(id, n);
      }
      return n;
    },
  };
}

export function packTiles(tiles: readonly Tile[], width: number, height: number): TilePack {
  const terrain: string[] = new Array(tiles.length);
  const plots: number[] = [];
  const structures = table();
  const structureRows: number[] = [];
  const beasts = table();
  const beastRows: number[] = [];
  const owners = table();
  const ownerRows: number[] = [];
  const protection: number[] = [];
  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i];
    terrain[i] = TERRAIN_CODES[tile.terrain] ?? 'p';
    if (tile.plot) plots.push(i, Math.max(0, PLOT_KINDS.indexOf(tile.plot.kind)), tile.plot.level);
    if (tile.structure) structureRows.push(i, structures.of(tile.structure));
    if (tile.beast) {
      const b = tile.beast;
      beastRows.push(i, beasts.of(b.name), b.level, b.hp, b.atk, b.moveRange, b.attackRange);
    }
    if (tile.owner) ownerRows.push(i, owners.of(tile.owner));
    if (tile.protectionUntil) protection.push(i, tile.protectionUntil);
  }
  return {
    v: 1,
    width,
    height,
    terrain: terrain.join(''),
    plots,
    structureIds: structures.ids,
    structures: structureRows,
    beastNames: beasts.ids,
    beasts: beastRows,
    ownerIds: owners.ids,
    owners: ownerRows,
    protection,
  };
}

export function unpackTiles(pack: TilePack): Tile[] {
  const tiles: Tile[] = new Array(pack.terrain.length);
  for (let i = 0; i < pack.terrain.length; i += 1) {
    tiles[i] = {
      index: i,
      x: i % pack.width,
      y: Math.floor(i / pack.width),
      terrain: TERRAIN_BY_CODE[pack.terrain[i]] ?? 'plain',
      plot: null,
      structure: null,
      beast: null,
      owner: null,
      protectionUntil: 0,
    };
  }
  for (let k = 0; k + 2 < pack.plots.length; k += 3) {
    const tile = tiles[pack.plots[k]];
    if (tile) tile.plot = { kind: PLOT_KINDS[pack.plots[k + 1]] ?? 'crop', level: pack.plots[k + 2] };
  }
  for (let k = 0; k + 1 < pack.structures.length; k += 2) {
    const tile = tiles[pack.structures[k]];
    if (tile) tile.structure = pack.structureIds[pack.structures[k + 1]] ?? null;
  }
  for (let k = 0; k + 6 < pack.beasts.length; k += 7) {
    const tile = tiles[pack.beasts[k]];
    if (!tile) continue;
    const beast: Beast = {
      name: pack.beastNames[pack.beasts[k + 1]] ?? '',
      level: pack.beasts[k + 2],
      hp: pack.beasts[k + 3],
      atk: pack.beasts[k + 4],
      moveRange: pack.beasts[k + 5],
      attackRange: pack.beasts[k + 6],
    };
    tile.beast = beast;
  }
  for (let k = 0; k + 1 < pack.owners.length; k += 2) {
    const tile = tiles[pack.owners[k]];
    if (tile) tile.owner = pack.ownerIds[pack.owners[k + 1]] ?? null;
  }
  for (let k = 0; k + 1 < pack.protection.length; k += 2) {
    const tile = tiles[pack.protection[k]];
    if (tile) tile.protectionUntil = pack.protection[k + 1];
  }
  return tiles;
}

export function isTilePack(value: unknown): value is TilePack {
  return !!value && typeof value === 'object' && (value as TilePack).v === 1 && typeof (value as TilePack).terrain === 'string';
}
