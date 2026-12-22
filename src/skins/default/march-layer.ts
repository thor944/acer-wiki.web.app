import type { Camera, Viewport } from '../../core/view';
import { tileToScreen } from '../../core/view';
import { soldierKey, type SpriteAsset, type SpriteImage, type SpriteSource } from '../assets/registry';
import {
  DEFAULT_MARCH_SOLDIER,
  marchArrowHead,
  marchBadgeText,
  marchDashOffset,
  marchDust,
  marchGait,
  marchPose,
  type MarchPose,
} from './march-motion';

/**
 * 지도 위 행군 그리기: 흐르는 경로 점선 + 목적지 화살촉 → 그림자·먼지 → 걷는 병종 스프라이트 → 부대 이름표·남은 시간·병력 배지.
 *
 * 지형 레이어 캐시(`terrain-layer.ts`)와 무관한 별도 층이다. UI 는 지도 캔버스 위에 겹친 투명 캔버스에
 * 이 함수만 매 프레임 다시 그려, 행군이 움직이는 동안에도 지도 본체는 다시 그리지 않는다.
 * 스프라이트가 없거나(벡터 스킨·로드 전) 칸이 너무 작으면 기존 원형 표식으로 폴백한다.
 */
export interface MarchOverlay {
  id: number;
  kind: 'attack' | 'return' | 'transfer' | 'recall';
  points: { x: number; y: number }[];
  pos: { x: number; y: number };
  /** 초소 가속 구간을 지나는 중인가 */
  fast?: boolean;
  /** points[i] 에 닿는 게임 시각(초). 있으면 `now` 로 위치를 다시 계산해 부드럽게 움직인다. */
  times?: number[];
  /** 도착 게임 시각(초) — 배지의 남은 시간 */
  arriveAt?: number;
  /** 대표 병종 id(없으면 기본 보병) */
  soldierId?: string;
  /** 부대 규모(머릿수) */
  troops?: number;
  /** 부대 이름표(출정·귀환·이동·소환 등). 배지 맨 앞에 붙는다. */
  label?: string;
}

export interface MarchLayerOptions {
  camera: Camera;
  viewport: Viewport;
  tilePx: number;
  sprites?: SpriteSource;
  /** 화면용 게임 시각(초). 없으면 overlay.pos 를 그대로 쓴다. */
  now?: number;
  /** 애니메이션 시계(ms, performance.now 등) */
  timeMs?: number;
  /** 동작 줄이기: 바운스·기울임·먼지·점선 흐름을 끈다 */
  reduced?: boolean;
}

export const MARCH_COLOR: Record<MarchOverlay['kind'], string> = {
  attack: '#e0473a',
  return: '#f2c14e',
  transfer: '#4f9dde',
  recall: '#8fd16a',
};

/** 이 칸 크기(px) 미만이면 스프라이트 대신 원형 표식만 그린다. */
export const MARCH_SPRITE_MIN_PX = 12;
/** 이 칸 크기(px) 이상에서만 배지를 띄운다. */
export const MARCH_BADGE_MIN_PX = 16;

function canDraw(ctx: CanvasRenderingContext2D, img: SpriteImage | null): img is SpriteImage {
  if (!img) return false;
  if (typeof ctx.drawImage !== 'function') return false;
  if (img.naturalWidth !== undefined && img.naturalWidth <= 0) return false;
  return true;
}

function hasTransform(ctx: CanvasRenderingContext2D): boolean {
  return typeof ctx.translate === 'function' && typeof ctx.rotate === 'function' && typeof ctx.scale === 'function';
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number): void {
  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') ctx.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
  else ctx.arc(x, y, Math.max(0.5, rx), 0, Math.PI * 2);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - r);
  ctx.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + r);
  ctx.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
}

function strokePath(ctx: CanvasRenderingContext2D, march: MarchOverlay, opts: MarchLayerOptions, scale: number, color: string): void {
  const at = (pt: { x: number; y: number }) => tileToScreen(pt.x, pt.y, opts.camera, opts.viewport, opts.tilePx);
  ctx.beginPath();
  const first = at(march.points[0]);
  ctx.moveTo(first.x, first.y);
  for (const pt of march.points.slice(1)) {
    const q = at(pt);
    ctx.lineTo(q.x, q.y);
  }
  const dash = Math.max(3, scale * 0.18);
  const gap = Math.max(3, scale * 0.14);
  const dashed = typeof ctx.setLineDash === 'function';
  if (dashed) {
    ctx.setLineDash([dash, gap]);
    ctx.lineDashOffset = marchDashOffset(opts.timeMs ?? 0, dash + gap, opts.reduced);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(59, 42, 30, 0.55)';
  ctx.lineWidth = Math.max(3, scale * 0.12);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, scale * 0.07);
  ctx.stroke();
  if (dashed) {
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  }
  // 목적지 쪽 화살촉: 점선이 어디로 향하는지 한눈에 보이게
  if (march.points.length >= 2) {
    const head = marchArrowHead(at(march.points[march.points.length - 2]), at(march.points[march.points.length - 1]), Math.max(7, scale * 0.34));
    if (head) {
      ctx.beginPath();
      ctx.moveTo(head.tip.x, head.tip.y);
      ctx.lineTo(head.left.x, head.left.y);
      ctx.lineTo(head.right.x, head.right.y);
      ctx.lineTo(head.tip.x, head.tip.y);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(59, 42, 30, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

function drawMarker(ctx: CanvasRenderingContext2D, m: { x: number; y: number }, scale: number, color: string, fast: boolean): void {
  const r = Math.max(5, scale * 0.26);
  ctx.beginPath();
  ctx.arc(m.x, m.y, r + 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(59, 42, 30, 0.85)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (fast) {
    ctx.beginPath();
    ctx.arc(m.x, m.y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

/** 병종 그림과 메타데이터(없으면 기본 보병, 그것도 없으면 null). */
function soldierImage(sprites: SpriteSource | undefined, soldierId: string | undefined): { img: SpriteImage; asset: SpriteAsset | null } | null {
  if (!sprites) return null;
  for (const id of [soldierId ?? DEFAULT_MARCH_SOLDIER, DEFAULT_MARCH_SOLDIER]) {
    const key = soldierKey(id);
    const img = sprites.image(key, 1);
    if (img && (img.naturalWidth === undefined || img.naturalWidth > 0)) return { img, asset: sprites.asset?.(key, 1) ?? null };
  }
  return null;
}

function drawWalker(
  ctx: CanvasRenderingContext2D,
  march: MarchOverlay,
  pose: MarchPose,
  m: { x: number; y: number },
  scale: number,
  color: string,
  opts: MarchLayerOptions,
): boolean {
  const found = soldierImage(opts.sprites, march.soldierId);
  if (!found || !canDraw(ctx, found.img)) return false;
  const time = opts.timeMs ?? 0;
  const gait = marchGait(time, march.id, pose.moving, opts.reduced);
  const size = scale * (found.asset?.scale ?? 0.8) * 1.05;
  const footX = m.x;
  const footY = m.y + scale * 0.28;

  // 발밑 그림자 + 행군 종류 색 테
  ctx.fillStyle = 'rgba(30, 20, 12, 0.32)';
  ellipse(ctx, footX, footY, size * 0.3 * gait.shadow, size * 0.09 * gait.shadow);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, scale * 0.05);
  ellipse(ctx, footX, footY, size * 0.34, size * 0.11);
  ctx.stroke();
  if (march.fast) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ellipse(ctx, footX, footY, size * 0.42, size * 0.15);
    ctx.stroke();
  }

  // 뒤쪽 먼지
  for (const puff of marchDust(time, pose.facing, 3, pose.moving, opts.reduced)) {
    ctx.fillStyle = `rgba(196, 172, 132, ${puff.alpha.toFixed(3)})`;
    ellipse(ctx, footX + puff.dx * scale, footY + puff.dy * scale, puff.r * scale, puff.r * scale * 0.7);
    ctx.fill();
  }

  // 걷는 스프라이트(하단 중앙 기준, 진행 방향으로 좌우 반전)
  const frame = found.asset?.frame;
  const source = found.img as CanvasImageSource;
  if (hasTransform(ctx)) {
    ctx.save();
    ctx.translate(footX, footY + gait.bob * scale);
    ctx.rotate(gait.rock * pose.facing);
    ctx.scale(pose.facing, 1);
    if (frame) ctx.drawImage(source, frame.x, frame.y, frame.w, frame.h, -size / 2, -size, size, size);
    else ctx.drawImage(source, -size / 2, -size, size, size);
    ctx.restore();
  } else if (frame) {
    ctx.drawImage(source, frame.x, frame.y, frame.w, frame.h, footX - size / 2, footY - size, size, size);
  } else {
    ctx.drawImage(source, footX - size / 2, footY - size, size, size);
  }
  return true;
}

function drawBadge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, color: string): void {
  if (!text || typeof ctx.fillText !== 'function') return;
  const font = Math.max(9, Math.min(14, Math.round(scale * 0.26)));
  ctx.font = `bold ${font}px system-ui, sans-serif`;
  const width = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * font * 0.6;
  const dot = font * 0.55;
  const padX = font * 0.45;
  const h = font + 6;
  const w = width + padX * 2 + dot + 3;
  const bx = x - w / 2;
  const by = y - h;
  ctx.fillStyle = 'rgba(40, 28, 18, 0.82)';
  roundRect(ctx, bx, by, w, h, h / 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(bx + padX + dot / 2, by + h / 2, dot / 2, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#fff6e0';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX + dot + 3, by + h / 2 + 0.5);
}

/** 행군 전부를 그린다. ctx 는 지도와 같은 화면 좌표(CSS px)라고 본다. */
export function drawMarchLayer(ctx: CanvasRenderingContext2D, marches: readonly MarchOverlay[] | undefined, opts: MarchLayerOptions): void {
  if (!marches || marches.length === 0) return;
  const scale = opts.tilePx * opts.camera.zoom;
  const margin = scale * 2;
  ctx.save();
  for (const march of marches) {
    if (march.points.length < 2) continue;
    const color = MARCH_COLOR[march.kind] ?? '#ffffff';
    strokePath(ctx, march, opts, scale, color);
    const now = opts.now;
    const pose = marchPose(march.points, now === undefined ? undefined : march.times, now ?? 0, march.pos);
    const m = tileToScreen(pose.x, pose.y, opts.camera, opts.viewport, opts.tilePx);
    if (m.x < -margin || m.y < -margin || m.x > opts.viewport.width + margin || m.y > opts.viewport.height + margin) continue;
    const walked = scale >= MARCH_SPRITE_MIN_PX && drawWalker(ctx, march, pose, m, scale, color, opts);
    if (!walked) drawMarker(ctx, m, scale, color, !!march.fast);
    if (scale >= MARCH_BADGE_MIN_PX) {
      const remain = march.arriveAt !== undefined && now !== undefined ? march.arriveAt - now : undefined;
      const top = walked ? m.y + scale * 0.28 - scale * 0.9 : m.y - Math.max(5, scale * 0.26) - 4;
      drawBadge(ctx, marchBadgeText(remain, march.troops, march.label), m.x, top, scale, color);
    }
  }
  ctx.restore();
}
