/** 결정론적 난수. 같은 seed 면 같은 맵·같은 AI 영지가 만들어진다(테스트·리플레이용). */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rint(rng: Rng, min: number, max: number): number {
  if (max < min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function chance(rng: Rng, p: number): boolean {
  return rng() < p;
}

export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 부드러운 2D 값 노이즈. 지형을 자연스럽게 뭉치게 만든다. */
export function valueNoise(rng: Rng, width: number, height: number, cells: number): number[] {
  const gridW = cells + 1;
  const gridH = cells + 1;
  const grid: number[] = [];
  for (let i = 0; i < gridW * gridH; i += 1) grid.push(rng());
  const out = new Array<number>(width * height).fill(0);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const fx = (x / Math.max(1, width - 1)) * cells;
      const fy = (y / Math.max(1, height - 1)) * cells;
      const x0 = Math.min(cells - 1, Math.floor(fx));
      const y0 = Math.min(cells - 1, Math.floor(fy));
      const tx = smooth(fx - x0);
      const ty = smooth(fy - y0);
      const a = grid[y0 * gridW + x0];
      const b = grid[y0 * gridW + x0 + 1];
      const c = grid[(y0 + 1) * gridW + x0];
      const d = grid[(y0 + 1) * gridW + x0 + 1];
      const top = a + (b - a) * tx;
      const bottom = c + (d - c) * tx;
      out[y * width + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}
