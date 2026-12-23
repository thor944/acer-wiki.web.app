import type { MapSpec } from '../spec/types';
import { chance, pick, rint, valueNoise, type Rng } from './rng';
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
  const table = spec.plotBeasts?.byLevel;
  if (!table) return fallback;
  const levels = Object.keys(table)
    .map(Number)
    .filter((l) => l <= plot.level)
    .sort((a, b) => b - a);
  for (const l of levels) {
    const names = (table[String(l)] ?? []).filter((e) => !e.kinds || e.kinds.includes(plot.kind)).map((e) => e.name);
    if (names.length > 0) return names;
  }
  return fallback;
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

export function generateMap(spec: MapSpec, opts: MapGenOptions): Tile[] {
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
