import type { LandMixSpec, MapSpec } from '../spec/types';
import { chance, mulberry32, pick, rint, shuffle, valueNoise, type Rng } from './rng';
import type { Beast, Plot, PlotId, TerrainId, Tile } from './types';

export interface MapGenOptions {
  width: number;
  height: number;
  seed: number;
  /** 중립 야수 이름 후보 (specs.monsters 에서 전달). */
  beastNames?: string[];
}

const PLOT_WEIGHTS: { id: PlotId; weight: number }[] = [
  { id: 'crop', weight: 42 },
  { id: 'wood', weight: 32 },
  { id: 'stone', weight: 20 },
  { id: 'iron', weight: 6 },
];

function weightedPlot(rng: Rng): PlotId {
  const total = PLOT_WEIGHTS.reduce((n, p) => n + p.weight, 0);
  let roll = rng() * total;
  for (const p of PLOT_WEIGHTS) {
    roll -= p.weight;
    if (roll <= 0) return p.id;
  }
  return 'crop';
}

export function terrainAt(spec: MapSpec, id: TerrainId) {
  const t = spec.terrain.find((x) => x.id === id);
  if (!t) throw new Error(`unknown terrain: ${id}`);
  return t;
}

/** 지형 노이즈 → 타일. 같은 seed 는 항상 같은 맵을 만든다. */
function buildTerrain(rng: Rng, width: number, height: number): TerrainId[] {
  const n = valueNoise(rng, width, height, 6);
  const detail = valueNoise(rng, width, height, 14);
  const out: TerrainId[] = [];
  for (let i = 0; i < width * height; i += 1) {
    const v = n[i] * 0.75 + detail[i] * 0.25;
    if (v < 0.26) out.push('water');
    else if (v < 0.33) out.push('mountain');
    else if (v > 0.72) out.push('hill');
    else if (v > 0.56) out.push('forest');
    else out.push('plain');
  }
  return out;
}

function neighbors(index: number, width: number, height: number): number[] {
  const x = index % width;
  const y = Math.floor(index / width);
  const out: number[] = [];
  if (x > 0) out.push(index - 1);
  if (x < width - 1) out.push(index + 1);
  if (y > 0) out.push(index - width);
  if (y < height - 1) out.push(index + width);
  return out;
}

/**
 * 고립된 땅덩어리를 물로 바꿔 모든 통행 가능 타일을 하나의 대륙으로 만든다.
 * (AI 영지·시작 후보가 서로 갈라지지 않도록)
 */
function keepMainLandmass(terrain: TerrainId[], width: number, height: number, spec: MapSpec): TerrainId[] {
  const walkable = (t: TerrainId) => terrainAt(spec, t).passable;
  const out = [...terrain];
  const seen = new Array<boolean>(terrain.length).fill(false);
  const components: number[][] = [];
  for (let i = 0; i < terrain.length; i += 1) {
    if (seen[i] || !walkable(terrain[i])) continue;
    const stack = [i];
    const comp: number[] = [];
    seen[i] = true;
    while (stack.length) {
      const cur = stack.pop() as number;
      comp.push(cur);
      for (const nb of neighbors(cur, width, height)) {
        if (!seen[nb] && walkable(terrain[nb])) {
          seen[nb] = true;
          stack.push(nb);
        }
      }
    }
    components.push(comp);
  }
  if (components.length <= 1) return out;
  components.sort((a, b) => b.length - a.length);
  for (let c = 1; c < components.length; c += 1) {
    for (const idx of components[c]) out[idx] = 'water';
  }
  return out;
}

/**
 * 자원지 레벨·종류에 맞는 수비 짐승 후보(map.json plotBeasts). 표가 없거나 비면 fallback.
 * 레벨이 표보다 높으면 가장 높은 레벨 줄을 쓴다.
 */
export function plotBeastNames(spec: MapSpec, plot: Plot, fallback: string[] = []): string[] {
  // 원작 비율 지도는 자원지가 29만 칸이라 종류·레벨마다 한 번만 계산한다.
  let cache = beastNameCache.get(spec);
  if (!cache) beastNameCache.set(spec, (cache = new Map()));
  const key = `${plot.kind}:${plot.level}`;
  let names = cache.get(key);
  if (!names) cache.set(key, (names = lookupBeastNames(spec, plot)));
  return names.length > 0 ? names : fallback;
}

const beastNameCache = new WeakMap<MapSpec, Map<string, string[]>>();

function lookupBeastNames(spec: MapSpec, plot: Plot): string[] {
  const table = spec.plotBeasts?.byLevel;
  if (!table) return [];
  const levels = Object.keys(table)
    .map(Number)
    .filter((l) => l <= plot.level)
    .sort((a, b) => b - a);
  for (const l of levels) {
    const names = (table[String(l)] ?? []).filter((e) => !e.kinds || e.kinds.includes(plot.kind)).map((e) => e.name);
    if (names.length > 0) return names;
  }
  return [];
}

/** 그 자원지 레벨 표에서 짐승의 HP·공격력 배율(map.json plotBeasts power, 없으면 1). */
export function plotBeastPower(spec: MapSpec, plot: Plot, name: string): number {
  const table = spec.plotBeasts?.byLevel;
  if (!table) return 1;
  const levels = Object.keys(table)
    .map(Number)
    .filter((l) => l <= plot.level)
    .sort((a, b) => b - a);
  for (const l of levels) {
    const row = table[String(l)] ?? [];
    if (row.some((e) => !e.kinds || e.kinds.includes(plot.kind))) return row.find((e) => e.name === name)?.power ?? 1;
  }
  return 1;
}

/** 자원지 수비 짐승. 종류는 자원지 레벨 표(plotBeastNames)에서, 수치는 레벨·중앙 거리로 정한다. */
export function beastFor(rng: Rng, spec: MapSpec, plot: Plot, distanceRatio: number, names: string[]): Beast {
  const levelScale = spec.plotLevelScale[String(plot.level)] ?? 1;
  const base = 60 + 40 * levelScale;
  const dist = 1 + spec.levelDistanceScale * distanceRatio * 8;
  const hp = Math.round(base * dist * (0.9 + rng() * 0.2));
  const atk = Math.round((6 + plot.level * 3) * dist * (0.9 + rng() * 0.2));
  const candidates = plotBeastNames(spec, plot, names);
  const name = pick(rng, candidates.length > 0 ? candidates : names);
  const power = plotBeastPower(spec, plot, name);
  return {
    name,
    level: plot.level,
    hp: Math.round(hp * power),
    atk: Math.round(atk * power),
    moveRange: 3,
    attackRange: 1,
  };
}

/**
 * 예전 세이브 정리: 짐승·산적은 이제 자원지 안에만 있다.
 * 자원지가 아닌 칸(짐승 칸·산적 소굴)의 짐승은 없애 일반 땅으로 두고,
 * 자원지 짐승 이름이 그 레벨 표에 없으면 표 안의 짐승으로 바꾼다(HP·공격력은 그대로). 바뀐 칸 수를 돌려준다.
 */
export function settlePlotBeasts(spec: MapSpec, tiles: Tile[]): number {
  let changed = 0;
  for (const tile of tiles) {
    if (!tile.beast) continue;
    if (!tile.plot) {
      tile.beast = null;
      changed += 1;
      continue;
    }
    const names = plotBeastNames(spec, tile.plot);
    if (names.length === 0 || names.includes(tile.beast.name)) continue;
    tile.beast = { ...tile.beast, name: names[tile.index % names.length] };
    changed += 1;
  }
  return changed;
}

/** 이 대전이 원작 비율 지도(map.json landMix)를 쓰면 그 표, 아니면 null(예전 지도). */
export function landMixOf(spec: MapSpec): LandMixSpec | null {
  return spec.landMix && spec.grid.landMix === spec.landMix.id ? spec.landMix : null;
}

/** 원작 비율 지도에서 자원지 레벨별 칸 수(지도 크기에 맞춰 줄이거나 늘린다). */
export function landMixCounts(mix: LandMixSpec, total: number): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [level, n] of Object.entries(mix.plotTilesByLevel)) out[Number(level)] = Math.round((n * total) / mix.referenceTiles);
  return out;
}

/**
 * 원작 비율 지도의 자원지 짐승. 수비 편성은 lands.json 원작 표가 정하므로 여기 수치는 표시·예비용이고,
 * 종류·레벨마다 값이 하나라 객체를 나눠 쓴다(29만 칸, 얼려 두어 고칠 수 없다).
 */
export function landMixBeast(spec: MapSpec, plot: Plot, name: string): Beast {
  let cache = mixBeastCache.get(spec);
  if (!cache) mixBeastCache.set(spec, (cache = new Map()));
  const key = `${plot.kind}:${plot.level}:${name}`;
  let beast = cache.get(key);
  if (!beast) {
    const dist = 1 + spec.levelDistanceScale * 0.5 * 8;
    const power = plotBeastPower(spec, plot, name);
    const base = 60 + 40 * (spec.plotLevelScale[String(plot.level)] ?? 1);
    beast = Object.freeze({
      name,
      level: plot.level,
      hp: Math.round(base * dist * power),
      atk: Math.round((6 + plot.level * 3) * dist * power),
      moveRange: 3,
      attackRange: 1,
    });
    cache.set(key, beast);
  }
  return beast;
}

const mixBeastCache = new WeakMap<MapSpec, Map<string, Beast>>();

/**
 * 원작 비율 지도(600×600): 지형은 비율(순위)로 자르고, 자원지 칸 수를 원작 표에 정확히 맞춘다.
 * Lv.4~5 몫은 여기서 Lv.3 으로 두고, 시작 후보를 고른 뒤 upgradeHighPlots 가 먼 곳부터 올린다.
 */
function generateLandMix(spec: MapSpec, mix: LandMixSpec, opts: MapGenOptions): Tile[] {
  const { width, height } = opts;
  const total = width * height;
  const rng = mulberry32(opts.seed);
  // 지형 덩어리 크기는 300×300 때와 같게(칸 수에 맞춰 노이즈 격자를 늘린다)
  const cells = (per300: number) => Math.max(1, Math.round((per300 * Math.max(width, height)) / 300));
  const counts = landMixCounts(mix, total);
  const notPlots = total - Object.values(counts).reduce((a, b) => a + b, 0);
  const drawTerrain = (): TerrainId[] => {
    const coarse = valueNoise(rng, width, height, cells(6));
    const detail = valueNoise(rng, width, height, cells(14));
    const value = new Float64Array(total);
    for (let i = 0; i < total; i += 1) value[i] = coarse[i] * 0.75 + detail[i] * 0.25;
    const sorted = Float64Array.from(value).sort();
    const cut = (share: number) => sorted[Math.min(total - 1, Math.max(0, Math.floor(share * total)))];
    const water = cut(mix.waterShare);
    const mountain = cut(mix.waterShare + mix.mountainShare);
    const forest = cut(1 - mix.hillShare - mix.forestShare);
    const hill = cut(1 - mix.hillShare);
    const rough: TerrainId[] = new Array(total);
    for (let i = 0; i < total; i += 1) {
      const v = value[i];
      rough[i] = v < water ? 'water' : v < mountain ? 'mountain' : v >= hill ? 'hill' : v >= forest ? 'forest' : 'plain';
    }
    return keepMainLandmass(rough, width, height, spec);
  };
  // 떨어진 땅을 물로 바꾸다 보면(keepMainLandmass) 드물게 물이 너무 많아져 구조물·빈터를 놓을 칸이 남지 않는다.
  // 그러면 시작 자리가 없어 대전을 열 수 없으므로, 남는 칸이 minSpareShare 이상인 지형이 나올 때까지 이어서 다시 뽑는다.
  const spareOf = (list: TerrainId[]) => notPlots - list.reduce((n, id) => n + (id === 'water' || id === 'mountain' ? 1 : 0), 0);
  let terrain = drawTerrain();
  for (let tries = 1; tries < TERRAIN_TRIES && spareOf(terrain) < mix.minSpareShare * total; tries += 1) {
    const next = drawTerrain();
    if (spareOf(next) > spareOf(terrain)) terrain = next;
  }

  // 0 = 자원지가 될 땅, 1 = 비워 둘 칸(물·산·구조물·빈터)
  const empty = new Uint8Array(total);
  const structures = new Map<number, string>();
  let spare = notPlots;
  const land: number[] = [];
  for (let i = 0; i < total; i += 1) {
    if (terrain[i] === 'water' || terrain[i] === 'mountain') {
      empty[i] = 1;
      spare -= 1;
    } else land.push(i);
  }
  const order = shuffle(rng, land);
  for (const i of order) {
    if (spare <= 0) break;
    const r = rng();
    if (r >= mix.structureChance) continue;
    // 유적 : 요새 : 감시탑 = 1 : 2 : 2 (예전 지도와 같은 비율)
    const share = r / mix.structureChance;
    structures.set(i, share < 0.2 ? 'ruin' : share < 0.6 ? 'fortress' : 'watchtower');
    empty[i] = 1;
    spare -= 1;
  }
  // 빈터: 세력이 시작할 수 있는(짐승·산·구조물이 없는) 정사각형 땅
  const size = mix.clearingSize;
  for (const i of order) {
    if (spare < size * size) break;
    const x = i % width;
    const y = Math.floor(i / width);
    if (x + size > width || y + size > height) continue;
    const block: number[] = [];
    for (let dy = 0; dy < size; dy += 1) for (let dx = 0; dx < size; dx += 1) block.push(i + dy * width + dx);
    if (block.some((k) => empty[k] === 1)) continue;
    for (const k of block) empty[k] = 1;
    spare -= block.length;
  }
  for (const i of order) {
    if (spare <= 0) break;
    if (empty[i]) continue;
    empty[i] = 1;
    spare -= 1;
  }

  // 자원지: 무작위 순서로 레벨별 칸 수를 채운다(Lv.3 몫에 Lv.4~5 몫을 합쳐 둔다).
  const plotTiles = shuffle(rng, order.filter((i) => empty[i] === 0));
  const baseMax = spec.highPlots?.baseMaxLevel ?? 3;
  const levels = Object.keys(counts).map(Number).sort((a, b) => a - b);
  const quota = levels.filter((l) => l <= baseMax).map((level) => ({
    level,
    left: level === baseMax ? levels.filter((l) => l >= baseMax).reduce((n, l) => n + counts[l], 0) : counts[level],
  }));
  const ironMax = Math.max(0, ...(spec.plots.find((p) => p.id === 'iron')?.levels ?? []));
  const lowTotal = quota.filter((q) => q.level <= ironMax).reduce((n, q) => n + q.left, 0);
  const ironChance = lowTotal > 0 ? (mix.ironShare * total) / lowTotal : 0;
  const plots = new Map<number, Plot>();
  let q = 0;
  let turn = 0;
  for (const i of plotTiles) {
    while (q < quota.length - 1 && quota[q].left <= 0) q += 1;
    quota[q].left -= 1;
    const level = quota[q].level;
    const kind: PlotId = level <= ironMax && chance(rng, ironChance) ? 'iron' : MIX_KINDS[turn++ % MIX_KINDS.length];
    plots.set(i, { kind, level });
  }

  const tiles: Tile[] = new Array(total);
  const beastChance = spec.plotBeasts?.chance ?? 1;
  const fallback = opts.beastNames && opts.beastNames.length > 0 ? opts.beastNames : ['멧돼지'];
  // 종류·레벨마다 짐승 후보를 한 번만 만든다(29만 칸)
  const beastPool = new Map<PlotId, Beast[][]>();
  const poolOf = (plot: Plot): Beast[] => {
    let byLevel = beastPool.get(plot.kind);
    if (!byLevel) beastPool.set(plot.kind, (byLevel = []));
    return (byLevel[plot.level] ??= plotBeastNames(spec, plot, fallback).map((name) => landMixBeast(spec, plot, name)));
  };
  for (let i = 0; i < total; i += 1) {
    const plot = plots.get(i) ?? null;
    tiles[i] = {
      index: i,
      x: i % width,
      y: Math.floor(i / width),
      terrain: terrain[i],
      plot,
      structure: structures.get(i) ?? null,
      beast: plot && chance(rng, beastChance) ? pick(rng, poolOf(plot)) : null,
      owner: null,
      protectionUntil: 0,
    };
  }
  return tiles;
}

/** 지형을 다시 뽑아 보는 최대 횟수 */
const TERRAIN_TRIES = 12;
const MIX_KINDS: PlotId[] = ['crop', 'wood', 'stone'];

export function generateMap(spec: MapSpec, opts: MapGenOptions): Tile[] {
  const mix = landMixOf(spec);
  if (mix) return generateLandMix(spec, mix, opts);
  const { width, height } = opts;
  const rng = (() => {
    let a = opts.seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })();
  const terrain = keepMainLandmass(buildTerrain(rng, width, height), width, height, spec);
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const maxDist = Math.hypot(centerX, centerY);
  const beastNames = opts.beastNames && opts.beastNames.length > 0 ? opts.beastNames : ['멧돼지', '늑대', '고슴도치', '들소', '호랑이', '사자'];

  const tiles: Tile[] = [];
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width;
    const y = Math.floor(i / width);
    const t = terrain[i];
    const distanceRatio = Math.hypot(x - centerX, y - centerY) / maxDist;
    const passable = terrainAt(spec, t).passable;

    let plot: Plot | null = null;
    if (passable && (t === 'plain' || t === 'forest' || t === 'hill') && chance(rng, 0.055)) {
      const kind = weightedPlot(rng);
      const def = spec.plots.find((p) => p.id === kind);
      // Lv.4~5 는 지도 생성 뒤 시작 후보에서 먼 곳에만 올린다(game.ts upgradeHighPlots).
      const baseMax = spec.highPlots?.baseMaxLevel ?? Infinity;
      const levels = def ? def.levels.filter((l) => l <= baseMax) : [1];
      const level = distanceRatio > 0.6 ? pick(rng, levels) : rint(rng, levels[0], Math.min(2, levels[levels.length - 1]));
      plot = { kind, level };
    }

    let structure: string | null = null;
    if (plot === null && passable) {
      const r = rng();
      if (r < 0.004) structure = 'ruin';
      else if (r < 0.012) structure = 'fortress';
      else if (r < 0.02) structure = 'watchtower';
    }

    // 짐승·산적은 자원지 안의 수비군으로만 둔다(따로 칸을 차지하는 짐승·산적 소굴 없음).
    let beast: Beast | null = null;
    if (plot && chance(rng, spec.plotBeasts?.chance ?? 0.55)) beast = beastFor(rng, spec, plot, distanceRatio, beastNames);

    tiles.push({
      index: i,
      x,
      y,
      terrain: t,
      plot,
      structure,
      beast,
      owner: null,
      protectionUntil: 0,
    });
  }
  return tiles;
}

export { neighbors };
