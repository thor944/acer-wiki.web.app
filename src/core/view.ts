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
