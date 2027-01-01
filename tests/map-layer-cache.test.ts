import { beforeEach, describe, expect, it, vi } from 'vitest';

// 지형 레이어용 오프스크린 캔버스를 기록용 가짜로 바꾼다(jsdom 에는 2D 캔버스가 없다).
vi.mock('../src/skins/default/ground', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/skins/default/ground')>();
  return {
    ...actual,
    makeSurface: (width: number, height: number) => ({
      canvas: { width, height },
      ctx: new Proxy({}, { get: (_t, prop) => (prop === 'canvas' ? undefined : () => undefined) }),
    }),
  };
});

import {
  drawCachedTerrainLayer,
  invalidateTerrainLayer,
  nextLayerRange,
  rangeCovers,
  resetTerrainLayer,
  terrainSignature,
  uncoveredStrips,
  wrapSegments,
  type TerrainLayerParams,
  type TileRange,
} from '../src/skins/default/terrain-layer';
import { buildGroundPixels, clearGroundChunks, composeGroundPixels, groundChunkStats, type GroundTile } from '../src/skins/default/ground';
import { createGame, chooseStart } from '../src/core/game';

/** 범위의 칸 수 */
const area = (r: TileRange) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

describe('지형 레이어: 범위 계산(순수 함수)', () => {
  it('rangeCovers 는 안쪽 범위를 다 덮을 때만 true', () => {
    expect(rangeCovers({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 2, y0: 3, x1: 10, y1: 9 })).toBe(true);
    expect(rangeCovers({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 2, y0: 3, x1: 11, y1: 9 })).toBe(false);
  });

  it('uncoveredStrips: 새 범위에서 옛 범위에 없는 부분만, 겹치지 않게 나눈다', () => {
    const prev = { x0: 10, y0: 10, x1: 20, y1: 30 };
    const next = { x0: 13, y0: 8, x1: 24, y1: 28 };
    const strips = uncoveredStrips(prev, next);
    // 칸 하나하나가 정확히 한 조각에 들어가고, 옛 범위 칸은 어느 조각에도 없다
    for (let y = next.y0; y <= next.y1; y += 1) {
      for (let x = next.x0; x <= next.x1; x += 1) {
        const inPrev = x >= prev.x0 && x <= prev.x1 && y >= prev.y0 && y <= prev.y1;
        const hits = strips.filter((s) => x >= s.x0 && x <= s.x1 && y >= s.y0 && y <= s.y1).length;
        expect(hits).toBe(inPrev ? 0 : 1);
      }
    }
    // 겹치지 않으면 새 범위 전체
    expect(uncoveredStrips(prev, { x0: 40, y0: 40, x1: 50, y1: 50 })).toEqual([{ x0: 40, y0: 40, x1: 50, y1: 50 }]);
    expect(uncoveredStrips(prev, prev)).toEqual([]);
  });

  it('wrapSegments: 버퍼 경계에서 자르고, 음수 좌표도 이어진다', () => {
    expect(wrapSegments(5, 25, 10)).toEqual([
      { from: 5, to: 10, k: 0 },
      { from: 10, to: 20, k: 1 },
      { from: 20, to: 25, k: 2 },
    ]);
    expect(wrapSegments(-3, 4, 10)).toEqual([
      { from: -3, to: 0, k: -1 },
      { from: 0, to: 4, k: 0 },
    ]);
    expect(wrapSegments(4, 4, 10)).toEqual([]);
  });

  it('nextLayerRange: 나간 쪽으로만 여백만큼 넓히고, 반대쪽은 용량 안에서 남긴다', () => {
    const prev = { x0: 10, y0: 10, x1: 25, y1: 40 };
    const cap = { cols: 22, rows: 40 };
    const margin = { x: 3, y: 5 };
    // 오른쪽으로 2칸 끌었다
    const next = nextLayerRange(prev, { x0: 12, y0: 10, x1: 27, y1: 40 }, margin, cap, 300, 300);
    expect(next).toEqual({ x0: 10, y0: 10, x1: 30, y1: 40 });
    // 다시 오른쪽으로: 용량(22칸)을 넘지 않게 왼쪽을 버린다
    const next2 = nextLayerRange(next, { x0: 16, y0: 10, x1: 31, y1: 40 }, margin, cap, 300, 300);
    expect(next2).toEqual({ x0: 13, y0: 10, x1: 34, y1: 40 });
    expect(next2.x1 - next2.x0 + 1).toBeLessThanOrEqual(cap.cols);
    // 위로, 지도 끝에서는 0 에서 멈춘다
    expect(nextLayerRange(prev, { x0: 10, y0: 2, x1: 25, y1: 32 }, margin, cap, 300, 300)).toEqual({ x0: 10, y0: 0, x1: 25, y1: 39 });
    // 새 범위는 언제나 보이는 범위를 덮는다
    const visible = { x0: 50, y0: 60, x1: 65, y1: 90 };
    expect(rangeCovers(nextLayerRange(prev, visible, margin, cap, 300, 300), visible)).toBe(true);
  });

  it('terrainSignature: 자원지·구조물·수도가 바뀌면 달라지고, 영토 주인은 상관없다', () => {
    const state = createGame('easy', 33);
    chooseStart(state, state.startCandidates[0]);
    const W = state.mapSpec.grid.mvpWidth;
    const range = { x0: 0, y0: 0, x1: 20, y1: 20 };
    const before = terrainSignature(state.tiles, W, range, new Map());
    state.tiles[5 * W + 5].owner = 'someone';
    expect(terrainSignature(state.tiles, W, range, new Map())).toBe(before);
    expect(terrainSignature(state.tiles, W, range, new Map([[5 * W + 5, true]]))).not.toBe(before);
    const other = state.tiles[6 * W + 6];
    other.plot = other.plot ? null : { kind: 'crop', level: 1 };
    expect(terrainSignature(state.tiles, W, range, new Map())).not.toBe(before);
  });
});

describe('지형 레이어: 언제 다시 그리나', () => {
  const viewport = { width: 400, height: 600 };
  const scale = 34;
  const draws: unknown[][] = [];
  const screen = {
    getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }),
    drawImage: (...args: unknown[]) => draws.push(args),
    save: () => undefined,
    restore: () => undefined,
    setTransform: () => undefined,
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
  let signature = 1;
  const painted: TileRange[] = [];
  const paint = (_ctx: CanvasRenderingContext2D, r: TileRange) => painted.push(r);
  /** 카메라 (cx,cy) 에서 보이는 범위(대략)와 화면 좌표 */
  const params = (cx: number, cy: number, key = 'k'): TerrainLayerParams => {
    const hw = viewport.width / scale / 2;
    const hh = viewport.height / scale / 2;
    return {
      key,
      range: { x0: Math.floor(cx - hw) - 1, y0: Math.floor(cy - hh) - 1, x1: Math.ceil(cx + hw) + 1, y1: Math.ceil(cy + hh) + 1 },
      viewport,
      scale,
      mapW: 300,
      mapH: 300,
      screenOrigin: (tx, ty) => ({ x: (tx - cx) * scale + viewport.width / 2 - scale / 2, y: (ty - cy) * scale + viewport.height / 2 - scale / 2 }),
      signature: () => signature,
    };
  };

  beforeEach(() => {
    resetTerrainLayer();
    draws.length = 0;
    painted.length = 0;
    signature = 1;
  });

  it('배율이 처음 바뀐 프레임은 바로 그리게 하고, 다음 프레임에 보이는 범위만큼 만든다', () => {
    expect(drawCachedTerrainLayer(screen, params(100, 100), paint)).toBeNull();
    expect(painted.length).toBe(0);
    const shift = drawCachedTerrainLayer(screen, params(100, 100), paint);
    expect(shift).not.toBeNull();
    expect(Math.abs(shift!.x) * 2).toBeLessThanOrEqual(0.5);
    // 보이는 범위를 한 번 그렸다(버퍼 경계에 걸치면 조각 여러 개)
    const total = painted.reduce((n, r) => n + area(r), 0);
    expect(total).toBeGreaterThanOrEqual(area(params(100, 100).range));
    expect(draws.length).toBeGreaterThan(0);
  });

  it('조금 끌면 다시 그리지 않고 붙이기만, 범위를 벗어나면 새로 드러난 띠만 그린다', () => {
    drawCachedTerrainLayer(screen, params(100, 100), paint);
    drawCachedTerrainLayer(screen, params(100, 100), paint);
    painted.length = 0;
    drawCachedTerrainLayer(screen, params(101.2, 100), paint);
    expect(painted.length).toBeGreaterThan(0);
    // 띠는 화면 전체보다 훨씬 좁다(오른쪽 여백 몇 칸 + 둘레 1칸)
    for (const r of painted) expect(r.x1 - r.x0 + 1).toBeLessThanOrEqual(8);
    // 넓혀 둔 여백 안에서 움직이면 다시 그리지 않는다
    painted.length = 0;
    drawCachedTerrainLayer(screen, params(102, 100), paint);
    drawCachedTerrainLayer(screen, params(101.5, 100), paint);
    expect(painted.length).toBe(0);
  });

  it('칸 지문·키가 바뀌거나 invalidate 하면 처음부터 다시 그린다', () => {
    drawCachedTerrainLayer(screen, params(100, 100), paint);
    drawCachedTerrainLayer(screen, params(100, 100), paint);
    const full = painted.length;
    painted.length = 0;
    signature = 2;
    drawCachedTerrainLayer(screen, params(100, 100), paint);
    expect(painted.length).toBe(full);
    painted.length = 0;
    drawCachedTerrainLayer(screen, params(100, 100, 'other-season'), paint);
    expect(painted.length).toBe(full);
    painted.length = 0;
    invalidateTerrainLayer();
    drawCachedTerrainLayer(screen, params(100, 100, 'other-season'), paint);
    expect(painted.length).toBe(full);
  });

  it('회전·기울임이 들어간 변환이면 레이어를 쓰지 않는다', () => {
    const rotated = { ...screen, getTransform: () => ({ a: 1, b: 0.2, c: -0.2, d: 1, e: 0, f: 0 }) } as unknown as CanvasRenderingContext2D;
    drawCachedTerrainLayer(rotated, params(100, 100), paint);
    expect(drawCachedTerrainLayer(rotated, params(100, 100), paint)).toBeNull();
  });
});

describe('바닥 텍스처 구역 캐시', () => {
  const colors: Record<string, [number, number, number]> = { p: [190, 210, 130], f: [140, 180, 90], h: [170, 160, 110] };
  const tileAt = (x: number, y: number): GroundTile | null => {
    if (x < 0 || y < 0 || x > 60 || y > 60) return null;
    const k = (x * 7 + y * 13) % 11;
    if (k === 0) return { color: [150, 195, 220], water: true, painted: false };
    return { color: colors[k < 4 ? 'p' : k < 8 ? 'f' : 'h'], water: false, painted: k === 5 };
  };

  it('구역으로 나눠 이어 붙여도 한 번에 만든 그림과 같다(반올림 ±1 이내)', () => {
    clearGroundChunks();
    const range = { x0: 7, y0: 13, x1: 40, y1: 35 };
    const whole = buildGroundPixels(5, range, 3, tileAt);
    const chunked = composeGroundPixels('t', 5, range, 3, tileAt);
    expect(chunked.width).toBe(whole.width);
    expect(chunked.height).toBe(whole.height);
    let maxDiff = 0;
    for (let i = 0; i < whole.data.length; i += 1) maxDiff = Math.max(maxDiff, Math.abs(whole.data[i] - chunked.data[i]));
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it('범위를 조금 옮기면 이미 만든 구역은 다시 계산하지 않는다', () => {
    clearGroundChunks();
    composeGroundPixels('t', 5, { x0: 16, y0: 16, x1: 30, y1: 30 }, 3, tileAt);
    expect(groundChunkStats().chunks).toBe(1);
    composeGroundPixels('t', 5, { x0: 18, y0: 17, x1: 33, y1: 30 }, 3, tileAt);
    // 오른쪽 구역 하나만 새로 생긴다
    expect(groundChunkStats().chunks).toBe(2);
  });
});
