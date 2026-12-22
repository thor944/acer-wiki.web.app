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

export function beastFor(rng: Rng, spec: MapSpec, plot: Plot, distanceRatio: number, names: string[]): Beast {
  const levelScale = spec.plotLevelScale[String(plot.level)] ?? 1;
  const base = 60 + 40 * levelScale;
  const dist = 1 + spec.levelDistanceScale * distanceRatio * 8;
  const hp = Math.round(base * dist * (0.9 + rng() * 0.2));
  const atk = Math.round((6 + plot.level * 3) * dist * (0.9 + rng() * 0.2));
  return {
    name: pick(rng, names),
    level: plot.level,
    hp,
    atk,
    moveRange: 3,
    attackRange: 1,
  };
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

    let beast: Beast | null = null;
    if (plot && chance(rng, 0.55)) beast = beastFor(rng, spec, plot, distanceRatio, beastNames);
    else if (structure && chance(rng, 0.7)) {
      beast = beastFor(rng, spec, { kind: 'crop', level: 2 }, distanceRatio, beastNames);
    }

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
