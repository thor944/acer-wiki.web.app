/**
 * 지형 레이어 캐시(기본 렌더러 전용).
 *
 * 지도에서 움직이지 않는 부분(지형 스프라이트·바닥 텍스처·해안선·그늘·물결·나무·풀 장식)을
 * 화면보다 조금 넓은 오프스크린 캔버스에 그려 두고, 매 프레임에는 그 그림을 기기 픽셀 1:1 로 붙인다.
 * 끌기·카메라 패닝 중에는 복사만 하므로 칸 수와 무관하게 가볍다.
 *
 * 캔버스는 고리(링) 버퍼다: 월드 기기 픽셀 (X, Y) 는 캔버스 (X mod W, Y mod H) 에 산다.
 * 보이는 범위가 레이어 밖으로 나가면 레이어 범위를 옮기고 **새로 드러난 띠만** 그린다(나머지는 그대로 둔다).
 * 그래서 끌기 중 다시 그리는 양이 여백 띠 하나 정도로 작고, 캔버스 전체를 복사하지도 않는다.
 *
 * 처음부터 다시 그리는 때
 * - 배율·기기 픽셀 비율·화면 크기·스킨·계절·시드가 바뀔 때(`key`)
 * - 레이어 범위 안 칸의 지형·자원지·구조물·수도가 바뀔 때(`terrainSignature`) — 장식이 이 칸들을 비우기 때문
 * - 스프라이트 그림이 새로 로드될 때(`invalidateTerrainLayer`, 앱의 로더가 부른다)
 *
 * 줌이 바뀌는 중(핀치·휠)에는 매 프레임 배율이 달라 레이어가 소용없으므로 바로 그리고,
 * 배율이 그대로인 다음 프레임에 레이어를 만든다.
 */
import type { Viewport } from '../../core/view';
import type { Tile } from '../../core/types';
import { makeSurface, type Surface } from './ground';

export interface TileRange {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 레이어 한 장의 기기 픽셀 상한(약 64MB). 넘으면 캐시하지 않고 바로 그린다. */
export const MAX_LAYER_PIXELS = 4096 * 4096;

/** 레이어를 넓힐 때 보이는 범위 밖으로 더 그려 두는 여백(칸): 화면 크기의 15%, 적어도 2칸 */
export function layerMargin(viewport: Viewport, scale: number): { x: number; y: number } {
  return {
    x: Math.max(2, Math.ceil((viewport.width / scale) * 0.15)),
    y: Math.max(2, Math.ceil((viewport.height / scale) * 0.15)),
  };
}

/** 한 축에서 레이어 범위를 옮긴다(아래 `nextLayerRange`). */
function nextAxis(a0: number, a1: number, v0: number, v1: number, margin: number, cap: number, size: number): [number, number] {
  if (v0 >= a0 && v1 <= a1) return [a0, a1];
  if (v0 < a0) {
    const n0 = Math.max(0, v0 - margin);
    return [n0, Math.min(size - 1, Math.max(v1, Math.min(a1, n0 + cap - 1)))];
  }
  const n1 = Math.min(size - 1, v1 + margin);
  return [Math.max(0, Math.min(v0, Math.max(a0, n1 - cap + 1))), n1];
}

/**
 * 보이는 범위가 레이어 밖으로 나갔을 때의 새 레이어 범위.
 * 나간 쪽으로만 여백만큼 더 넓히고, 반대쪽은 버퍼 용량(cap 칸)이 허락하는 만큼 지금 그림을 그대로 남긴다.
 * 그래서 새로 그릴 띠가 여백 정도로 좁다.
 */
export function nextLayerRange(
  prev: TileRange,
  visible: TileRange,
  margin: { x: number; y: number },
  cap: { cols: number; rows: number },
  mapW: number,
  mapH: number,
): TileRange {
  const [x0, x1] = nextAxis(prev.x0, prev.x1, visible.x0, visible.x1, margin.x, cap.cols, mapW);
  const [y0, y1] = nextAxis(prev.y0, prev.y1, visible.y0, visible.y1, margin.y, cap.rows, mapH);
  return { x0, y0, x1, y1 };
}

export function rangeCovers(outer: TileRange, inner: TileRange): boolean {
  return outer.x0 <= inner.x0 && outer.y0 <= inner.y0 && outer.x1 >= inner.x1 && outer.y1 >= inner.y1;
}

/**
 * `next` 가운데 `prev` 에 없는 부분을 겹치지 않는 직사각형 조각들로 나눈다(위·아래 띠, 가운데 줄의 왼쪽·오른쪽 띠).
 * 둘이 겹치지 않으면 `next` 전체 한 조각.
 */
export function uncoveredStrips(prev: TileRange, next: TileRange): TileRange[] {
  const oy0 = Math.max(prev.y0, next.y0);
  const oy1 = Math.min(prev.y1, next.y1);
  const ox0 = Math.max(prev.x0, next.x0);
  const ox1 = Math.min(prev.x1, next.x1);
  if (oy0 > oy1 || ox0 > ox1) return [next];
  const out: TileRange[] = [];
  if (next.y0 < oy0) out.push({ x0: next.x0, y0: next.y0, x1: next.x1, y1: oy0 - 1 });
  if (next.y1 > oy1) out.push({ x0: next.x0, y0: oy1 + 1, x1: next.x1, y1: next.y1 });
  if (next.x0 < ox0) out.push({ x0: next.x0, y0: oy0, x1: ox0 - 1, y1: oy1 });
  if (next.x1 > ox1) out.push({ x0: ox1 + 1, y0: oy0, x1: next.x1, y1: oy1 });
  return out;
}

/** 정수 구간 [from, to) 를 길이 size 의 경계에서 자른 조각들. k 는 조각이 속한 칸(floor(from/size)). */
export function wrapSegments(from: number, to: number, size: number): { from: number; to: number; k: number }[] {
  const out: { from: number; to: number; k: number }[] = [];
  let s = from;
  while (s < to) {
    const k = Math.floor(s / size);
    const e = Math.min(to, (k + 1) * size);
    out.push({ from: s, to: e, k });
    s = e;
  }
  return out;
}

/**
 * 범위 안 칸들의 지형 레이어 지문(FNV-1a). 지형, 자원지·구조물 유무, 수도 여부가 같으면 같은 값.
 * 영토·몹·행군은 레이어에 그리지 않으므로 넣지 않는다.
 */
export function terrainSignature(tiles: readonly Tile[], mapW: number, range: TileRange, capitals: ReadonlyMap<number, unknown>): number {
  let h = 0x811c9dc5;
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = tiles[y * mapW + x];
      if (!tile) {
        h = Math.imul(h ^ 0xff, 0x01000193);
        continue;
      }
      const t = tile.terrain;
      const terrainCode = t.charCodeAt(0) * 31 + t.length;
      const occupancy = (tile.plot ? 1 : 0) | (tile.structure ? 2 : 0) | (capitals.has(tile.index) ? 4 : 0);
      h = Math.imul(h ^ ((terrainCode << 3) | occupancy), 0x01000193);
    }
  }
  return h >>> 0;
}

interface LayerCache {
  key: string;
  /** 지금 캔버스에 올바르게 그려져 있는 칸 범위 */
  range: TileRange;
  signature: number;
  surface: Surface;
}

let cached: LayerCache | null = null;
let version = 0;
let lastScale: number | null = null;

/** 스프라이트가 새로 로드됐을 때처럼, 그림은 같아도 결과가 달라질 수 있으면 부른다. */
export function invalidateTerrainLayer(): void {
  version += 1;
}

/** 테스트·진단용 */
export function terrainLayerInfo(): { range: TileRange; width: number; height: number } | null {
  return cached ? { range: cached.range, width: cached.surface.canvas.width, height: cached.surface.canvas.height } : null;
}

export function resetTerrainLayer(): void {
  cached = null;
  lastScale = null;
}

export interface TerrainLayerParams {
  /** 스킨·계절·시드처럼 바뀌면 레이어를 새로 그려야 하는 값 */
  key: string;
  /** 지금 보이는 칸 범위 */
  range: TileRange;
  viewport: Viewport;
  /** 칸 한 변의 화면 크기(CSS px) */
  scale: number;
  mapW: number;
  mapH: number;
  /** 화면에서 칸 (tx,ty) 의 좌상단(CSS px) */
  screenOrigin: (tx: number, ty: number) => { x: number; y: number };
  /** 범위 안 칸들의 지문(`terrainSignature`) */
  signature: (range: TileRange) => number;
}

type Paint = (layerCtx: CanvasRenderingContext2D, range: TileRange, origin: (tx: number, ty: number) => { x: number; y: number }) => void;

/**
 * 칸 범위 `strip` 을 고리 버퍼에 그린다. 버퍼 경계를 넘으면 조각마다 나눠 그리고,
 * 조각 밖은 칠하지 않되 둘레 1칸까지 함께 그려 경계(바닥 텍스처 번짐·이웃 칸 경계)가 이어지게 한다.
 */
function paintStrip(surface: Surface, strip: TileRange, scale: number, dpr: number, mapW: number, mapH: number, paint: Paint): void {
  const ctx = surface.ctx;
  const W = surface.canvas.width;
  const H = surface.canvas.height;
  const unit = scale * dpr;
  const origin = (tx: number, ty: number) => ({ x: tx * scale, y: ty * scale });
  for (const sx of wrapSegments(Math.floor(strip.x0 * unit), Math.ceil((strip.x1 + 1) * unit), W)) {
    for (const sy of wrapSegments(Math.floor(strip.y0 * unit), Math.ceil((strip.y1 + 1) * unit), H)) {
      const bx = sx.from - sx.k * W;
      const by = sy.from - sy.k * H;
      const bw = sx.to - sx.from;
      const bh = sy.to - sy.from;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(bx, by, bw, bh);
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();
      // 월드 CSS 좌표 → 버퍼 픽셀: x·dpr − k·W
      ctx.setTransform(dpr, 0, 0, dpr, -sx.k * W, -sy.k * H);
      paint(
        ctx,
        {
          x0: Math.max(0, Math.max(strip.x0, Math.floor(sx.from / unit)) - 1),
          y0: Math.max(0, Math.max(strip.y0, Math.floor(sy.from / unit)) - 1),
          x1: Math.min(mapW - 1, Math.min(strip.x1, Math.ceil(sx.to / unit)) + 1),
          y1: Math.min(mapH - 1, Math.min(strip.y1, Math.ceil(sy.to / unit)) + 1),
        },
        origin,
      );
      ctx.restore();
    }
  }
}

/**
 * 레이어를 (필요하면 그린 뒤) 화면에 붙인다. 레이어를 쓸 수 없으면 null — 호출부가 바로 그린다.
 * 붙였으면 레이어를 기기 픽셀에 맞추느라 옮긴 거리(CSS px, ±0.5 기기 픽셀 이내)를 돌려준다.
 * 호출부가 그 위에 그리는 영토·구조물도 같은 만큼 옮기면 레이어와 어긋나지 않는다.
 * `paint` 는 월드 좌표계(칸 (tx,ty) 의 좌상단 = (tx·scale, ty·scale))로 주어진 범위의 지형을 그린다.
 */
export function drawCachedTerrainLayer(ctx: CanvasRenderingContext2D, params: TerrainLayerParams, paint: Paint): { x: number; y: number } | null {
  if (typeof ctx.getTransform !== 'function' || typeof ctx.drawImage !== 'function') return null;
  const m = ctx.getTransform();
  // 기기 픽셀 비율만 곱한 변환일 때만 1:1 로 붙일 수 있다(회전·기울임·가로세로 다른 배율 제외).
  if (m.b !== 0 || m.c !== 0 || m.a <= 0 || Math.abs(m.a - m.d) > 1e-9) return null;
  const dpr = m.a;
  const { scale, viewport, mapW, mapH } = params;
  const unit = scale * dpr; // 칸 한 변의 기기 픽셀
  const key = `${params.key}|${scale}|${dpr}|${viewport.width}x${viewport.height}|${version}`;
  const zooming = lastScale !== scale;
  lastScale = scale;

  const valid = cached !== null && cached.key === key && cached.signature === params.signature(cached.range);
  if (!valid || !rangeCovers((cached as LayerCache).range, params.range)) {
    if (valid) {
      // 레이어 범위만 옮기고 새로 드러난 띠만 그린다. 범위 크기는 버퍼 용량 안이라 겹쳐 쓰지 않는다.
      const layer = cached as LayerCache;
      const cap = {
        cols: Math.floor((layer.surface.canvas.width - 2) / unit) - 1,
        rows: Math.floor((layer.surface.canvas.height - 2) / unit) - 1,
      };
      const next = nextLayerRange(layer.range, params.range, layerMargin(viewport, scale), cap, mapW, mapH);
      for (const strip of uncoveredStrips(layer.range, next)) paintStrip(layer.surface, strip, scale, dpr, mapW, mapH, paint);
      layer.range = next;
      layer.signature = params.signature(next);
    } else {
      // 줌이 바뀌는 중에는 바로 그리고, 배율이 그대로인 다음 프레임에 만든다.
      if (zooming) return null;
      // 버퍼 크기: 보이는 칸 수(+범위 끝수 여유 5칸) + 여백 양쪽 + 반올림 여유
      const margin = layerMargin(viewport, scale);
      const width = Math.ceil((Math.ceil(viewport.width / scale) + 5 + 2 * margin.x) * unit) + 2;
      const height = Math.ceil((Math.ceil(viewport.height / scale) + 5 + 2 * margin.y) * unit) + 2;
      if (width * height > MAX_LAYER_PIXELS) return null;
      const reuse = cached && cached.surface.canvas.width === width && cached.surface.canvas.height === height ? cached.surface : null;
      const surface = reuse ?? makeSurface(width, height);
      if (!surface) return null;
      // 처음엔 보이는 범위만 그린다(비용 ≈ 화면 한 번). 여백은 끌면서 그쪽으로만 넓힌다.
      const next = params.range;
      paintStrip(surface, next, scale, dpr, mapW, mapH, paint);
      cached = { key, range: next, signature: params.signature(next), surface };
    }
  }

  const layer = cached as LayerCache;
  const W = layer.surface.canvas.width;
  const H = layer.surface.canvas.height;
  // 월드 기기 픽셀 X 는 화면 기기 픽셀 X + shift 에 그려진다. shift 를 정수로 맞춰 1:1 로 붙인다.
  const at = params.screenOrigin(0, 0);
  const rawX = at.x * dpr + m.e;
  const rawY = at.y * dpr + m.f;
  const shiftX = Math.round(rawX);
  const shiftY = Math.round(rawY);
  // 붙일 월드 기기 픽셀 범위: 레이어에 그려진 범위 ∩ 화면
  const x0 = Math.max(Math.floor(layer.range.x0 * unit), -shiftX);
  const x1 = Math.min(Math.ceil((layer.range.x1 + 1) * unit), Math.ceil(viewport.width * dpr) - shiftX + 1);
  const y0 = Math.max(Math.floor(layer.range.y0 * unit), -shiftY);
  const y1 = Math.min(Math.ceil((layer.range.y1 + 1) * unit), Math.ceil(viewport.height * dpr) - shiftY + 1);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  for (const sx of wrapSegments(x0, x1, W)) {
    for (const sy of wrapSegments(y0, y1, H)) {
      const w = sx.to - sx.from;
      const h = sy.to - sy.from;
      ctx.drawImage(layer.surface.canvas, sx.from - sx.k * W, sy.from - sy.k * H, w, h, sx.from + shiftX, sy.from + shiftY, w, h);
    }
  }
  ctx.restore();
  return { x: (shiftX - rawX) / dpr, y: (shiftY - rawY) / dpr };
}
