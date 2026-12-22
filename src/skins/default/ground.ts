/**
 * 지도 바닥을 칸 경계가 드러나지 않게 칠하는 도구(기본 렌더러 전용).
 *
 * - 연속 value noise(fbm): 월드 좌표(칸 단위 실수)로 샘플링하므로 칸과 칸 사이에 이음매가 없다.
 *   예전의 3×3 칸 단위 명암 패치(바둑판 느낌의 원인)를 대신한다.
 * - 바닥 텍스처: 칸마다 R×R 개 샘플로 지형색을 부드럽게 섞고(칸 가운데는 제 색, 가장자리 근처만 섞임),
 *   노이즈로 밝기를 조금씩 흔든 저해상도 그림을 만든 뒤, 캔버스가 매끈하게 늘려 그린다.
 * - 물 칸은 비워 둔다(물빛이 땅으로 번지지 않게). 해안선은 렌더러가 따로 그린다.
 *
 * 순수 계산(`fbm`, `buildGroundPixels`)과 캔버스 그리기(`drawGroundLayer`)를 나눠 테스트할 수 있게 했다.
 */

/** 정수 격자점 해시 → 0~1 */
function lattice(seed: number, x: number, y: number): number {
  let h = (seed >>> 0) ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** 연속 value noise (0~1). 격자점 사이를 smoothstep 으로 보간해 어디서나 이어진다. */
export function valueNoise(seed: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const a = lattice(seed, x0, y0);
  const b = lattice(seed, x0 + 1, y0);
  const c = lattice(seed, x0, y0 + 1);
  const d = lattice(seed, x0 + 1, y0 + 1);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

/** 3옥타브 fbm (0~1). */
export function fbm(seed: number, x: number, y: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < 3; o += 1) {
    sum += valueNoise(seed + o * 1013, x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** 바닥 밝기 흔들림(-1~1): 넓은 얼룩 + 잔 결. 칸 크기와 무관하게 월드 좌표로만 정해진다. */
export function groundShade(seed: number, x: number, y: number): number {
  const broad = fbm(seed, x / 6.5, y / 6.5);
  const fine = valueNoise(seed + 77, x / 1.7, y / 1.7);
  return (broad * 0.75 + fine * 0.25) * 2 - 1;
}

export type Rgb = [number, number, number];

/** '#rgb' / '#rrggbb' / 'rgb(r,g,b)' → [r,g,b]. 읽지 못하면 null. */
export function parseColor(color: string): Rgb | null {
  const c = color.trim();
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3) return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)) as Rgb;
    if (hex.length >= 6) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
    return null;
  }
  const m = /rgba?\(([^)]+)\)/i.exec(c);
  if (!m) return null;
  const parts = m[1].split(',').map((v) => parseFloat(v));
  return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : null;
}

export interface GroundTile {
  /** 칸의 바닥색(읽을 수 있는 색). 물이면 water=true */
  color: Rgb;
  water: boolean;
  /** 스킨 지형 스프라이트로 이미 칠한 칸: 색은 덮지 않고 명암만 아주 옅게 얹는다 */
  painted: boolean;
}

export interface GroundPixels {
  width: number;
  height: number;
  /** RGBA, width*height*4 */
  data: Uint8ClampedArray;
}

/**
 * 보이는 칸 범위(x0..x1, y0..y1)의 바닥 텍스처 픽셀. 칸 하나 = res×res 픽셀.
 * 칸 (x,y) 의 가운데가 월드 (x,y) 이므로 픽셀 (i,j) 의 월드 좌표는 x0 − 0.5 + (i + 0.5)/res.
 */
export function buildGroundPixels(
  seed: number,
  range: { x0: number; y0: number; x1: number; y1: number },
  res: number,
  tileAt: (x: number, y: number) => GroundTile | null,
): GroundPixels {
  const cols = range.x1 - range.x0 + 1;
  const rows = range.y1 - range.y0 + 1;
  const width = Math.max(1, cols * res);
  const height = Math.max(1, rows * res);
  const data = new Uint8ClampedArray(width * height * 4);
  // 칸 정보는 범위 + 테두리 1칸만 미리 모아 둔다.
  const cache = new Map<number, GroundTile | null>();
  const get = (x: number, y: number): GroundTile | null => {
    const key = (y + 1) * 100003 + (x + 1);
    if (!cache.has(key)) cache.set(key, tileAt(x, y));
    return cache.get(key) ?? null;
  };
  // 칸 가운데 30%는 제 색, 경계 쪽 35%씩만 이웃과 섞는다.
  const blend = (f: number): number => {
    const t = (f - 0.35) / 0.3;
    return t <= 0 ? 0 : t >= 1 ? 1 : smooth(t);
  };
  for (let j = 0; j < height; j += 1) {
    const v = range.y0 - 0.5 + (j + 0.5) / res;
    const nearY = Math.round(v);
    for (let i = 0; i < width; i += 1) {
      const u = range.x0 - 0.5 + (i + 0.5) / res;
      const own = get(Math.round(u), nearY);
      const o = (j * width + i) * 4;
      if (!own || own.water) continue; // 물·맵 밖은 투명(밑에 칠한 칸 색이 그대로 보인다)
      const shade = groundShade(seed, u, v);
      if (own.painted) {
        // 스프라이트 위에는 명암만: 밝은 곳은 흰빛, 어두운 곳은 초록 그늘
        const a = Math.abs(shade) * 0.11;
        if (shade >= 0) {
          data[o] = 255; data[o + 1] = 255; data[o + 2] = 235;
        } else {
          data[o] = 24; data[o + 1] = 48; data[o + 2] = 18;
        }
        data[o + 3] = Math.round(a * 255);
        continue;
      }
      // 지형색 경계를 칸 선에서 조금 비틀어(±0.4칸) 큰 지형 덩어리의 곧은 변을 물결치게 한다.
      const wu = u + (valueNoise(seed + 501, u / 2.6, v / 2.6) - 0.5) * 0.8;
      const wv = v + (valueNoise(seed + 907, u / 2.6, v / 2.6) - 0.5) * 0.8;
      const tx = Math.floor(wu);
      const fx = blend(wu - tx);
      const ty = Math.floor(wv);
      const fy = blend(wv - ty);
      const pick = (x: number, y: number): Rgb => {
        const t = get(x, y);
        // 물·맵 밖·스프라이트 칸 색은 섞지 않는다(가까운 땅 색으로 대신)
        return t && !t.water && !t.painted ? t.color : own.color;
      };
      const c00 = pick(tx, ty);
      const c10 = pick(tx + 1, ty);
      const c01 = pick(tx, ty + 1);
      const c11 = pick(tx + 1, ty + 1);
      const k = 1 + shade * 0.065;
      for (let ch = 0; ch < 3; ch += 1) {
        const top = c00[ch] + (c10[ch] - c00[ch]) * fx;
        const bottom = c01[ch] + (c11[ch] - c01[ch]) * fx;
        data[o + ch] = (top + (bottom - top) * fy) * k;
      }
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

interface Surface {
  canvas: CanvasImageSource & { width: number; height: number };
  ctx: { createImageData(w: number, h: number): ImageData; putImageData(d: ImageData, x: number, y: number): void };
}

/** 오프스크린 캔버스(브라우저). jsdom·노드 테스트처럼 캔버스가 없으면 null — 바닥 텍스처 없이 칸 색만 칠한다. */
function makeSurface(width: number, height: number): Surface | null {
  try {
    if (typeof OffscreenCanvas === 'function') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      return ctx ? { canvas, ctx } : null;
    }
    if (typeof document === 'undefined' || (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

let cached: { key: string; surface: Surface } | null = null;

/**
 * 바닥 텍스처를 그린다. `dest` 는 범위 왼쪽 위 칸의 화면 좌상단과 칸 크기(px).
 * 끌기 중에는 범위가 바뀔 때만 다시 만든다(같은 key 면 캐시 재사용). 그렸으면 true.
 */
export function drawGroundLayer(
  ctx: CanvasRenderingContext2D,
  key: string,
  build: () => GroundPixels,
  dest: { x: number; y: number; cell: number; cols: number; rows: number },
): boolean {
  if (typeof ctx.drawImage !== 'function') return false;
  let surface = cached?.key === key ? cached.surface : null;
  if (!surface) {
    const pixels = build();
    surface = makeSurface(pixels.width, pixels.height);
    if (!surface) return false;
    const image = surface.ctx.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    surface.ctx.putImageData(image, 0, 0);
    cached = { key, surface };
  }
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(surface.canvas, dest.x, dest.y, dest.cols * dest.cell + 0.5, dest.rows * dest.cell + 0.5);
  ctx.imageSmoothingEnabled = smoothing;
  return true;
}
