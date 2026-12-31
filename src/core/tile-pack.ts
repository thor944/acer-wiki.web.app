import type { Beast, PlotId, TerrainId, Tile } from './types';

/**
 * 타일 배열 압축(세이브 전용).
 *
 * 300×300 지도는 타일이 9만 칸이라 객체 그대로 JSON 으로 쓰면 11MB 가 넘는다(localStorage 한도 약 5MB).
 * 지형은 칸마다 글자 하나, 나머지(자원지·구조물·야수·소유·보호 시각)는 값이 있는 칸만 평평한 배열로 적는다.
 * 좌표는 `index = y * width + x` 에서 다시 계산한다. 보통 300~500KB 로 줄어든다.
 *
 * v2(600×600 원작 비율 지도): 자원지·짐승이 29만 칸이라 평평한 배열이면 8MB 가 넘는다. 자원지와 짐승도 칸마다
 * 글자 하나로 적는다. 짐승은 (이름·레벨·수치) 종류 표를 만들고, 종류가 글자 수보다 많으면(예전 지도) 나머지만 배열에 적는다.
 * v1 세이브도 계속 읽는다.
 */
export interface TilePackV2 {
  v: 2;
  width: number;
  height: number;
  terrain: string;
  /** 칸마다 자원지 한 글자: 없으면 '.', 아니면 CODES[종류 × PLOT_LEVELS + 레벨 - 1] */
  plotCodes: string;
  /** 짐승 종류 표 [이름, level, hp, atk, moveRange, attackRange] 와 칸마다 한 글자('.' = 없음) */
  beastKinds: [string, number, number, number, number, number][];
  beastCodes: string;
  /** 글자가 모자란 짐승: [index, 이름 번호, level, hp, atk, moveRange, attackRange] 반복 */
  beastNames: string[];
  beasts: number[];
  structureIds: string[];
  structures: number[];
  ownerIds: string[];
  owners: number[];
  protection: number[];
  /** [index, 남은 땅 hp] 반복 */
  landHp: number[];
}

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

/** JSON 에서 이스케이프되지 않는 글자(따옴표·역슬래시·빈칸 표시 '.' 제외) */
const CODES = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => c !== '"' && c !== '\\' && c !== '.');
const CODE_INDEX = new Map(CODES.map((c, i) => [c, i]));
const PLOT_LEVELS = 20;

export function packTiles(tiles: readonly Tile[], width: number, height: number): TilePackV2 {
  const terrain: string[] = new Array(tiles.length);
  const plotCodes: string[] = new Array(tiles.length);
  const beastCodes: string[] = new Array(tiles.length);
  const beastKinds: TilePackV2['beastKinds'] = [];
  const kindIndex = new Map<string, number>();
  const landHp: number[] = [];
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
    plotCodes[i] = tile.plot ? CODES[Math.max(0, PLOT_KINDS.indexOf(tile.plot.kind)) * PLOT_LEVELS + tile.plot.level - 1] : '.';
    beastCodes[i] = '.';
    if (tile.structure) structureRows.push(i, structures.of(tile.structure));
    if (tile.beast) {
      const b = tile.beast;
      const key = `${b.name}|${b.level}|${b.hp}|${b.atk}|${b.moveRange}|${b.attackRange}`;
      let kind = kindIndex.get(key);
      if (kind === undefined && beastKinds.length < CODES.length) {
        kind = beastKinds.length;
        kindIndex.set(key, kind);
        beastKinds.push([b.name, b.level, b.hp, b.atk, b.moveRange, b.attackRange]);
      }
      if (kind !== undefined) beastCodes[i] = CODES[kind];
      else beastRows.push(i, beasts.of(b.name), b.level, b.hp, b.atk, b.moveRange, b.attackRange);
    }
    if (tile.landHp !== undefined) landHp.push(i, tile.landHp);
    if (tile.owner) ownerRows.push(i, owners.of(tile.owner));
    if (tile.protectionUntil) protection.push(i, tile.protectionUntil);
  }
  return {
    v: 2,
    width,
    height,
    terrain: terrain.join(''),
    plotCodes: plotCodes.join(''),
    beastKinds,
    beastCodes: beastCodes.join(''),
    landHp,
    structureIds: structures.ids,
    structures: structureRows,
    beastNames: beasts.ids,
    beasts: beastRows,
    ownerIds: owners.ids,
    owners: ownerRows,
    protection,
  };
}

export function unpackTiles(pack: TilePack | TilePackV2): Tile[] {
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
  if (pack.v === 2) {
    // 같은 종류의 짐승은 얼린 객체 하나를 나눠 쓴다(29만 칸 메모리)
    const kinds = pack.beastKinds.map(([name, level, hp, atk, moveRange, attackRange]): Beast =>
      Object.freeze({ name, level, hp, atk, moveRange, attackRange }),
    );
    for (let i = 0; i < tiles.length; i += 1) {
      const p = CODE_INDEX.get(pack.plotCodes[i]);
      if (p !== undefined) tiles[i].plot = { kind: PLOT_KINDS[Math.floor(p / PLOT_LEVELS)] ?? 'crop', level: (p % PLOT_LEVELS) + 1 };
      const b = CODE_INDEX.get(pack.beastCodes[i]);
      if (b !== undefined) tiles[i].beast = kinds[b] ?? null;
    }
    for (let k = 0; k + 1 < pack.landHp.length; k += 2) {
      const tile = tiles[pack.landHp[k]];
      if (tile) tile.landHp = pack.landHp[k + 1];
    }
  } else {
    for (let k = 0; k + 2 < pack.plots.length; k += 3) {
      const tile = tiles[pack.plots[k]];
      if (tile) tile.plot = { kind: PLOT_KINDS[pack.plots[k + 1]] ?? 'crop', level: pack.plots[k + 2] };
    }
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

export function isTilePack(value: unknown): value is TilePack | TilePackV2 {
  return !!value && typeof value === 'object' && [1, 2].includes((value as TilePack).v) && typeof (value as TilePack).terrain === 'string';
}
