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

export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 2.5;

export function clampCamera(camera: Camera, view: Viewport, mapW: number, mapH: number, tilePx: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom));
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
  return { x: Math.floor(worldX), y: Math.floor(worldY) };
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
