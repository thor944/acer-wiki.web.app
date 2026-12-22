import { makeSurface } from './ground';

/**
 * 가장자리가 흐려지는 둥근 그늘 방울(숲·산 옆 평지의 식생 전이).
 * 예전에는 방울마다 방사형 그라디언트를 새로 만들어 칠했다. 색마다 한 번만 그려 둔 그림을 크기만 바꿔 찍는다.
 * 오프스크린 캔버스가 없으면(테스트) 예전처럼 그라디언트로 칠한다.
 */
const BLOB_PX = 64;
const blobs = new Map<string, CanvasImageSource | null>();

function paintGradient(ctx: CanvasRenderingContext2D, tint: string, cx: number, cy: number, rad: number): void {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
  g.addColorStop(0, `rgba(${tint}, 0.13)`);
  g.addColorStop(1, `rgba(${tint}, 0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.fill();
}

function blobImage(tint: string): CanvasImageSource | null {
  if (blobs.has(tint)) return blobs.get(tint) ?? null;
  const surface = makeSurface(BLOB_PX, BLOB_PX);
  if (surface) paintGradient(surface.ctx, tint, BLOB_PX / 2, BLOB_PX / 2, BLOB_PX / 2);
  const image = surface?.canvas ?? null;
  blobs.set(tint, image);
  return image;
}

/** tint 는 'r, g, b'. 중심 (cx,cy), 반지름 rad 인 그늘 방울을 칠한다. */
export function drawShadeBlob(ctx: CanvasRenderingContext2D, tint: string, cx: number, cy: number, rad: number): void {
  const image = typeof ctx.drawImage === 'function' ? blobImage(tint) : null;
  if (!image) {
    paintGradient(ctx, tint, cx, cy, rad);
    return;
  }
  // 작은 배율에서는 렌더러가 smoothing 을 끄므로(픽셀 아트용), 방울만은 매끈하게 줄여 찍는다.
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(image, cx - rad, cy - rad, rad * 2, rad * 2);
  ctx.imageSmoothingEnabled = smoothing;
}
