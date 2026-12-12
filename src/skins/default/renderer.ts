import type { Camera, Viewport } from '../../core/view';
import { tileToScreen, visibleTileRange } from '../../core/view';
import type { GameState, Tile } from '../../core/types';
import type { SeasonId, Skin } from '../types';
import { seasonTileColor } from '../season/defs';
import { buildingKey, plotKey, structureKey, tileKey, tileVariant, type SpriteAsset, type SpriteImage, type SpriteSource } from '../assets/registry';

/**
 * 기본 스킨의 Canvas 렌더러.
 *
 * - 타일·자원지·구조물은 1순위로 스킨 스프라이트(`assets` 매니페스트)를 그리고,
 *   등록되지 않았거나 아직 로드되지 않았으면 기존 벡터/픽셀 드로잉으로 폴백한다.
 * - 계절이 주어지면 계절 타일맵 색·계절 스프라이트를 쓴다.
 * - 다른 스킨을 쓰려면 이 파일을 복제해 같은 시그니처로 구현하고 skins/index.ts 에 등록한다.
 */
export interface RenderOptions {
  camera: Camera;
  viewport: Viewport;
  tilePx: number;
  selected: number | null;
  candidates?: number[];
  /** 계절 타일맵 (없으면 스킨 기본 지형색) */
  season?: SeasonId;
  /** 스프라이트 소스 (없으면 전부 벡터) */
  sprites?: SpriteSource;
}

function drawable(ctx: CanvasRenderingContext2D, img: SpriteImage | null): boolean {
  if (!img) return false;
  if (typeof ctx.drawImage !== 'function') return false;
  if (img.naturalWidth !== undefined && img.naturalWidth <= 0) return false;
  return true;
}

/** 이미지가 있으면 그리고 true, 없으면 false(호출부가 벡터로 폴백). */
function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprites: SpriteSource | undefined,
  key: string,
  variant: number,
  x: number,
  y: number,
  w: number,
  defaultScale: number,
): boolean {
  if (!sprites) return false;
  const img = sprites.image(key, variant);
  if (!drawable(ctx, img)) return false;
  const asset: SpriteAsset | null = sprites.asset?.(key, variant) ?? null;
  const scale = asset?.scale ?? defaultScale;
  const size = w * scale;
  const dx = x + (w - size) / 2;
  const dy = asset?.anchor === 'bottom' ? y + w - size : y + (w - size) / 2;
  const frame = asset?.frame;
  if (frame) {
    ctx.drawImage(img as CanvasImageSource, frame.x, frame.y, frame.w, frame.h, dx, dy, size, size);
  } else {
    ctx.drawImage(img as CanvasImageSource, dx, dy, size, size);
  }
  return true;
}

function structureGlyph(skin: Skin, tile: Tile): string {
  if (tile.structure === 'ruin') return skin.glyphs.ruin;
  if (tile.structure === 'fortress') return skin.glyphs.fortress;
  return skin.glyphs.watchtower;
}

export function renderMap(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  skin: Skin,
  opts: RenderOptions,
): void {
  const { camera, viewport, tilePx } = opts;
  const theme = skin.theme;
  const season = opts.season;
  const scale = tilePx * camera.zoom;
  const mapW = state.mapSpec.grid.mvpWidth;
  const mapH = state.mapSpec.grid.mvpHeight;

  /** 타일 (tx,ty) 사각형의 화면 좌상단 */
  const origin = (tx: number, ty: number) => {
    const c = tileToScreen(tx, ty, camera, viewport, tilePx);
    return { x: c.x - scale / 2, y: c.y - scale / 2 };
  };

  ctx.save();
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = scale > 24;

  const range = visibleTileRange(camera, viewport, tilePx, mapW, mapH);
  const ownerColor = new Map<string, string>();
  for (const f of state.factions) ownerColor.set(f.id, f.color);

  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      const variant = tileVariant(state.seed, tile.x, tile.y, season ?? 'spring');

      // 1) 바닥: 계절 스프라이트 → 계절 타일 색 → 기본 지형색
      const painted = season
        ? drawSprite(ctx, opts.sprites, tileKey(tile.terrain, season, variant), variant, p.x, p.y, w, 1)
        : false;
      if (!painted) {
        ctx.fillStyle = seasonTileColor(skin, season, tile.terrain);
        ctx.fillRect(p.x, p.y, w, w);
      }

      // 2) 자원지
      if (tile.plot) {
        const plotPainted = season
        ? drawSprite(ctx, opts.sprites, plotKey(tile.plot.kind, season, variant), variant, p.x, p.y, w, 0.86)
        : false;
        if (!plotPainted) {
          ctx.fillStyle = theme.plot[tile.plot.kind] ?? theme.structure;
          const r = w * (0.12 + tile.plot.level * 0.05);
          ctx.beginPath();
          ctx.arc(p.x + w / 2, p.y + w / 2, r, 0, Math.PI * 2);
          ctx.fill();
        }
        if (scale > 18) {
          ctx.fillStyle = theme.background;
          ctx.font = `bold ${Math.round(scale * 0.26)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(tile.plot.level), p.x + w / 2, p.y + w / 2);
        }
      }

      // 3) 소유 표시(영토 경계: 아군/적군 색 외곽선)
      if (tile.owner) {
        ctx.fillStyle = `${ownerColor.get(tile.owner) ?? '#ffffff'}55`;
        ctx.fillRect(p.x, p.y, w, w);
        ctx.strokeStyle = ownerColor.get(tile.owner) ?? '#ffffff';
        ctx.lineWidth = Math.max(1, scale * 0.04);
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, w - 1, w - 1);
      }

      if (tile.owner === state.playerId && tile.protectionUntil > state.clockMinutes) {
        ctx.fillStyle = theme.protection;
        ctx.fillRect(p.x, p.y, w, w);
      }

      // 4) 구조물: 스프라이트 → 글리프
      if (tile.structure) {
        const structurePainted = drawSprite(ctx, opts.sprites, structureKey(tile.structure), 1, p.x, p.y, w, 0.92);
        if (!structurePainted) {
          ctx.fillStyle = theme.structure;
          ctx.font = `bold ${Math.round(scale * 0.36)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(structureGlyph(skin, tile), p.x + w / 2, p.y + w * 0.74);
        }
      }

      if (tile.beast) {
        ctx.fillStyle = theme.beast;
        ctx.font = `bold ${Math.round(scale * 0.4)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(skin.glyphs.beast, p.x + w * 0.78, p.y + w * 0.24);
      }

      const faction = tile.owner ? state.factions.find((f) => f.id === tile.owner) : undefined;
      if (faction && faction.capital === tile.index) {
        const capitalPainted = drawSprite(ctx, opts.sprites, buildingKey('capital'), 1, p.x, p.y, w, 0.9);
        if (!capitalPainted) {
          ctx.fillStyle = theme.text;
          ctx.font = `bold ${Math.round(scale * 0.44)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            tile.owner === state.playerId ? skin.glyphs.playerCapital : skin.glyphs.aiCapital,
            p.x + w / 2,
            p.y + w * (scale > 18 ? 0.3 : 0.5),
          );
        }
      }
    }
  }

  // 격자
  if (scale > 10) {
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1;
    const start = origin(range.x0, range.y0);
    const cols = range.x1 - range.x0 + 2;
    const rows = range.y1 - range.y0 + 2;
    for (let i = 0; i < cols; i += 1) {
      const px = start.x + i * scale;
      ctx.beginPath();
      ctx.moveTo(px, start.y);
      ctx.lineTo(px, start.y + rows * scale);
      ctx.stroke();
    }
    for (let j = 0; j < rows; j += 1) {
      const py = start.y + j * scale;
      ctx.beginPath();
      ctx.moveTo(start.x, py);
      ctx.lineTo(start.x + cols * scale, py);
      ctx.stroke();
    }
  }

  // 시작 후보
  for (const idx of opts.candidates ?? []) {
    const tile = state.tiles[idx];
    if (!tile) continue;
    const p = origin(tile.x, tile.y);
    ctx.strokeStyle = theme.candidate;
    ctx.lineWidth = Math.max(2, scale * 0.08);
    ctx.strokeRect(p.x + 2, p.y + 2, scale - 4, scale - 4);
    ctx.fillStyle = theme.candidate;
    ctx.font = `bold ${Math.round(scale * 0.4)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', p.x + scale / 2, p.y + scale * 0.4);
  }

  // 선택 타일
  if (opts.selected !== null) {
    const tile = state.tiles[opts.selected];
    if (tile) {
      const p = origin(tile.x, tile.y);
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = Math.max(2, scale * 0.1);
      ctx.strokeRect(p.x, p.y, scale, scale);
    }
  }
  ctx.restore();
}
