/** 캔버스 카메라. 화면 좌표 ↔ 타일 좌표 변환만 담당하는 순수 계산(테스트 대상). */

export interface Camera {
  /** 화면 중심이 가리키는 월드 좌표(타일 단위) */
  x: number;
  y: number;
  /** 1 타일 = zoom * tilePx 픽셀 */
  zoom: number;
}

export interface Viewport {
  width: number;
  height: number;
}

/** 줌 배율 한계(핀치·휠·버튼 공통). 0.35 면 96칸 맵의 약 1/3, 3 이면 화면에 3~4칸이 들어온다. */
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 3;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** 화면 좌표 → 월드(타일 단위 실수) 좌표 */
export function screenToWorld(point: ScreenPoint, camera: Camera, view: Viewport, tilePx: number): ScreenPoint {
  const scale = tilePx * camera.zoom;
  return { x: camera.x + (point.x - view.width / 2) / scale, y: camera.y + (point.y - view.height / 2) / scale };
}

/**
 * `anchor`(화면 좌표) 아래의 월드 지점을 그대로 둔 채 `factor` 배 확대/축소한다.
 * 휠은 커서 위치, 버튼은 화면 가운데를 앵커로 쓴다.
 */
export function zoomAt(camera: Camera, view: Viewport, tilePx: number, factor: number, anchor: ScreenPoint): Camera {
  const zoom = clampZoom(camera.zoom * factor);
  const world = screenToWorld(anchor, camera, view, tilePx);
  const scale = tilePx * zoom;
  return {
    x: world.x - (anchor.x - view.width / 2) / scale,
    y: world.y - (anchor.y - view.height / 2) / scale,
    zoom,
  };
}

export interface PinchStart {
  camera: Camera;
  mid: ScreenPoint;
  dist: number;
}

export function midpoint(a: ScreenPoint, b: ScreenPoint): ScreenPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function distance(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * 두 손가락 핀치: 시작할 때 두 손가락 중간점 아래에 있던 월드 지점이
 * 지금 중간점 아래에 오도록 카메라를 옮긴다(확대 + 두 손가락 이동을 한 번에 처리).
 */
export function pinchCamera(start: PinchStart, mid: ScreenPoint, dist: number, view: Viewport, tilePx: number): Camera {
  const ratio = start.dist > 0 ? dist / start.dist : 1;
  const zoom = clampZoom(start.camera.zoom * ratio);
  const world = screenToWorld(start.mid, start.camera, view, tilePx);
  const scale = tilePx * zoom;
  return {
    x: world.x - (mid.x - view.width / 2) / scale,
    y: world.y - (mid.y - view.height / 2) / scale,
    zoom,
  };
}

/** 화면상 타일 크기(px)에 따른 장식 밀도: far 는 장식 없음, mid 는 절반, near 는 전부. */
export type DetailLevel = 'far' | 'mid' | 'near';

export function detailLevel(tileScreenPx: number): DetailLevel {
  if (tileScreenPx < 16) return 'far';
  if (tileScreenPx < 26) return 'mid';
  return 'near';
}

export function clampCamera(camera: Camera, view: Viewport, mapW: number, mapH: number, tilePx: number): Camera {
  const zoom = clampZoom(camera.zoom);
  const halfW = view.width / (2 * tilePx * zoom);
  const halfH = view.height / (2 * tilePx * zoom);
  const x = halfW * 2 >= mapW ? mapW / 2 : Math.min(mapW - halfW, Math.max(halfW, camera.x));
  const y = halfH * 2 >= mapH ? mapH / 2 : Math.min(mapH - halfH, Math.max(halfH, camera.y));
  return { x, y, zoom };
}

export function screenToTile(
  screenX: number,
  screenY: number,
  camera: Camera,
  view: Viewport,
  tilePx: number,
): { x: number; y: number } {
  const scale = tilePx * camera.zoom;
  const worldX = camera.x + (screenX - view.width / 2) / scale;
  const worldY = camera.y + (screenY - view.height / 2) / scale;
  // 렌더러는 타일 (x,y) 의 **가운데**를 월드 좌표 (x,y) 에 그린다(칸 = x−0.5 ~ x+0.5).
  // 그래서 내림이 아니라 반올림해야 눌린 칸과 그려진 칸이 같다.
  return { x: Math.floor(worldX + 0.5), y: Math.floor(worldY + 0.5) };
}

export function tileToScreen(
  tx: number,
  ty: number,
  camera: Camera,
  view: Viewport,
  tilePx: number,
): { x: number; y: number } {
  const scale = tilePx * camera.zoom;
  return {
    x: view.width / 2 + (tx - camera.x) * scale,
    y: view.height / 2 + (ty - camera.y) * scale,
  };
}

export function visibleTileRange(
  camera: Camera,
  view: Viewport,
  tilePx: number,
  mapW: number,
  mapH: number,
): { x0: number; y0: number; x1: number; y1: number } {
  const scale = tilePx * camera.zoom;
  const halfW = view.width / (2 * scale);
  const halfH = view.height / (2 * scale);
  return {
    x0: Math.max(0, Math.floor(camera.x - halfW) - 1),
    y0: Math.max(0, Math.floor(camera.y - halfH) - 1),
    x1: Math.min(mapW - 1, Math.ceil(camera.x + halfW) + 1),
    y1: Math.min(mapH - 1, Math.ceil(camera.y + halfH) + 1),
  };
}

/**
 * 지도 위에 HUD·하단 바·우측 아이콘 바가 덮는 만큼의 안전 여백(px).
 * 이 여백 안쪽에 있는 칸만 "편하게 보이는" 칸으로 친다.
 */
export interface SafeInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 뷰포트 크기에 비례한 기본 안전 여백.
 * - 왼쪽: 화면 폭의 20%(48~140px).
 * - 오른쪽: 화면 폭의 24%(64~160px). 우측 아이콘 바가 덮는 만큼 조금 더 둔다.
 * 팝업 자체가 잘리지 않는 것은 revealTileCamera 의 `reach`(실제 팝업 크기)로 따로 맞춘다.
 * - 위: HUD 아래 140px(화면 높이의 22% 이내), 아래: 하단 바 위 150px(화면 높이의 24% 이내).
 * 여백이 화면을 다 먹지 않도록 가운데에 최소 `minInner` px 은 남긴다.
 */
export function defaultSafeInsets(view: Viewport, minInner = 64): SafeInsets {
  let left = clampNum(view.width * 0.2, 48, 140);
  let right = clampNum(view.width * 0.24, 64, 160);
  let top = Math.min(140, view.height * 0.22);
  let bottom = Math.min(150, view.height * 0.24);
  const fit = (a: number, b: number, size: number): [number, number] => {
    const room = size - minInner;
    if (a + b <= room) return [a, b];
    const k = Math.max(0, room) / (a + b);
    return [a * k, b * k];
  };
  [left, right] = fit(left, right, view.width);
  [top, bottom] = fit(top, bottom, view.height);
  return { left, right, top, bottom };
}

/** 칸 가운데에서 팝업 같은 딸린 UI 가 뻗는 거리(px). 이만큼도 화면 안에 들어와야 한다. */
export interface Reach {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const NO_REACH: Reach = { left: 0, right: 0, top: 0, bottom: 0 };

/**
 * 칸 (tx,ty) 의 가운데가 안전 영역(`insets`) 안에 들어오고, 칸에 붙은 팝업(`reach`)도
 * `bounds`(화면 가장자리·HUD 가 덮는 띠, 기본은 사방 8px) 안쪽에 들어오도록 카메라를 **최소한만** 옮긴 목표 카메라.
 * 이미 안쪽이면 카메라를 그대로(같은 좌표) 돌려준다. 맵 끝에서는 clampCamera 로 묶인다.
 */
export function revealTileCamera(
  camera: Camera,
  view: Viewport,
  tilePx: number,
  tx: number,
  ty: number,
  mapW: number,
  mapH: number,
  insets: SafeInsets = defaultSafeInsets(view),
  reach: Reach = NO_REACH,
  bounds: SafeInsets = { left: 8, right: 8, top: 8, bottom: 8 },
): Camera {
  const p = tileToScreen(tx, ty, camera, view, tilePx);
  const scale = tilePx * camera.zoom;
  const shift = (pos: number, lo: number, hi: number): number => {
    if (hi < lo) return pos - (lo + hi) / 2; // 들어갈 자리가 없으면 가운데로
    if (pos < lo) return pos - lo;
    if (pos > hi) return pos - hi;
    return 0;
  };
  const dx = shift(
    p.x,
    Math.max(insets.left, bounds.left + reach.left),
    Math.min(view.width - insets.right, view.width - bounds.right - reach.right),
  );
  const dy = shift(
    p.y,
    Math.max(insets.top, bounds.top + reach.top),
    Math.min(view.height - insets.bottom, view.height - bounds.bottom - reach.bottom),
  );
  if (dx === 0 && dy === 0) return clampCamera(camera, view, mapW, mapH, tilePx);
  return clampCamera({ x: camera.x + dx / scale, y: camera.y + dy / scale, zoom: camera.zoom }, view, mapW, mapH, tilePx);
}

/** 감속 곡선(ease-out cubic). t 는 0~1 로 묶는다. */
export function easeOutCubic(t: number): number {
  const u = 1 - clampNum(t, 0, 1);
  return 1 - u * u * u;
}

/** 두 카메라 사이를 t(0~1, 이미 감속 적용) 만큼 보간한다. 줌은 목표 쪽 값을 그대로 쓴다. */
export function lerpCamera(from: Camera, to: Camera, t: number): Camera {
  const k = clampNum(t, 0, 1);
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, zoom: from.zoom + (to.zoom - from.zoom) * k };
}

/** 두 카메라가 화면에서 반 픽셀 안쪽으로 같은 자리면 true(패닝할 필요 없음). */
export function sameCameraSpot(a: Camera, b: Camera, tilePx: number): boolean {
  const scale = tilePx * b.zoom;
  return Math.abs(a.x - b.x) * scale < 0.5 && Math.abs(a.y - b.y) * scale < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-6;
}
