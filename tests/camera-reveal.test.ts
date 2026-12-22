import { describe, expect, it } from 'vitest';
import {
  clampCamera,
  defaultSafeInsets,
  easeOutCubic,
  lerpCamera,
  revealTileCamera,
  sameCameraSpot,
  NO_REACH,
  tileToScreen,
  type Camera,
} from '../src/core/view';

/** 선택한 칸이 화면 끝(HUD·하단 바·아이콘 바 근처)에 걸리면 카메라를 최소한만 옮기는 계산. */
const VIEW = { width: 420, height: 860 };
const TILE = 34;
const MAP = 300;
const center: Camera = { x: 150, y: 150, zoom: 1 };
const insets = defaultSafeInsets(VIEW);

function screenOf(cam: Camera, tx: number, ty: number) {
  return tileToScreen(tx, ty, cam, VIEW, TILE);
}

describe('안전 여백', () => {
  it('세로 화면 기본값: 왼쪽 20%, 오른쪽 24%(팝업 토글·아이콘 바), 위 140px, 아래 150px', () => {
    expect(insets.left).toBeCloseTo(420 * 0.2);
    expect(insets.right).toBeCloseTo(420 * 0.24);
    expect(insets.top).toBe(140);
    expect(insets.bottom).toBe(150);
  });

  it('작은 화면에서도 가운데 공간을 남기도록 줄어든다', () => {
    const tiny = defaultSafeInsets({ width: 120, height: 200 });
    expect(120 - tiny.left - tiny.right).toBeGreaterThanOrEqual(63.9);
    expect(200 - tiny.top - tiny.bottom).toBeGreaterThanOrEqual(63.9);
    expect(tiny.left).toBeGreaterThan(0);
  });
});

describe('revealTileCamera', () => {
  it('안전 영역 안쪽 칸은 카메라를 움직이지 않는다', () => {
    const next = revealTileCamera(center, VIEW, TILE, 150, 150, MAP, MAP, insets);
    expect(sameCameraSpot(center, next, TILE)).toBe(true);
  });

  it('왼쪽 끝 칸은 왼쪽 여백 경계까지만 들어온다(최소 이동)', () => {
    const tx = 150 - 5; // 화면 x = 210 - 170 = 40px (여백 84px 바깥)
    expect(screenOf(center, tx, 150).x).toBeLessThan(insets.left);
    const next = revealTileCamera(center, VIEW, TILE, tx, 150, MAP, MAP, insets);
    expect(screenOf(next, tx, 150).x).toBeCloseTo(insets.left, 5);
    expect(next.y).toBe(center.y);
    expect(next.zoom).toBe(center.zoom);
  });

  it('오른쪽 아이콘 바·하단 바 근처 칸은 오른쪽 위로 끌어올린다', () => {
    const tx = 150 + 5;
    const ty = 150 + 11; // 화면 y = 430 + 374 = 804px (하단 바 영역)
    const next = revealTileCamera(center, VIEW, TILE, tx, ty, MAP, MAP, insets);
    const p = screenOf(next, tx, ty);
    expect(p.x).toBeCloseTo(VIEW.width - insets.right, 5);
    expect(p.y).toBeCloseTo(VIEW.height - insets.bottom, 5);
  });

  it('상단 HUD 아래로 내려 준다', () => {
    const ty = 150 - 10; // 화면 y = 430 - 340 = 90px
    const next = revealTileCamera(center, VIEW, TILE, 150, ty, MAP, MAP, insets);
    expect(screenOf(next, 150, ty).y).toBeCloseTo(insets.top, 5);
  });

  it('줌 배율이 달라도 같은 화면 여백을 지킨다', () => {
    const zoomed: Camera = { x: 150, y: 150, zoom: 2 };
    const next = revealTileCamera(zoomed, VIEW, TILE, 152, 150, MAP, MAP, insets);
    expect(screenOf(next, 152, 150).x).toBeCloseTo(VIEW.width - insets.right, 5);
    expect(next.zoom).toBe(2);
  });

  it('맵 가장자리에서는 clampCamera 를 넘지 않는다', () => {
    const corner = clampCamera({ x: 0, y: 0, zoom: 1 }, VIEW, MAP, MAP, TILE);
    const next = revealTileCamera(corner, VIEW, TILE, 0, 0, MAP, MAP, insets);
    expect(next).toEqual(clampCamera(next, VIEW, MAP, MAP, TILE));
    expect(next.x).toBeCloseTo(corner.x);
    expect(next.y).toBeCloseTo(corner.y);
  });
});

describe('팝업까지 화면 안에(reach)', () => {
  // 진입·점령 토글이 칸 오른쪽으로 135px, 정보 카드가 왼쪽으로 159px 뻗는 팝업
  const reach = { left: 159, right: 135, top: 60, bottom: 110 };

  it('안전 영역 안쪽이어도 팝업이 화면 밖으로 나가면 그만큼 더 옮긴다', () => {
    const tx = 152; // 화면 x = 278 (오른쪽 여백 안쪽이지만 토글 끝 = 413 > 420 − 8)
    expect(revealTileCamera(center, VIEW, TILE, tx, 150, MAP, MAP, insets, NO_REACH)).toEqual(center);
    const next = revealTileCamera(center, VIEW, TILE, tx, 150, MAP, MAP, insets, reach);
    expect(screenOf(next, tx, 150).x + reach.right).toBeCloseTo(VIEW.width - 8, 5);
  });

  it('양쪽 다 들어갈 자리가 없으면 가운데로 맞춘다', () => {
    const wide = { left: 300, right: 300, top: 0, bottom: 0 };
    const next = revealTileCamera(center, VIEW, TILE, 155, 150, MAP, MAP, insets, wide);
    const lo = Math.max(insets.left, 8 + 300);
    const hi = Math.min(VIEW.width - insets.right, VIEW.width - 8 - 300);
    expect(screenOf(next, 155, 150).x).toBeCloseTo((lo + hi) / 2, 5);
  });
});

describe('패닝 보간', () => {
  it('ease-out: 0→0, 1→1, 앞쪽이 빠르다', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(-1)).toBe(0);
  });

  it('lerpCamera 는 시작·끝을 정확히 지난다', () => {
    const a: Camera = { x: 10, y: 20, zoom: 1 };
    const b: Camera = { x: 14, y: 12, zoom: 1 };
    expect(lerpCamera(a, b, 0)).toEqual(a);
    expect(lerpCamera(a, b, 1)).toEqual(b);
    expect(lerpCamera(a, b, 0.5)).toEqual({ x: 12, y: 16, zoom: 1 });
  });
});
