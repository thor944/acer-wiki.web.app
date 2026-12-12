import type { Camera, Viewport } from '../../core/view';
import { tileToScreen, visibleTileRange } from '../../core/view';
import type { GameState } from '../../core/types';
import type { Skin } from '../types';

/**
 * 기본 스킨의 Canvas 렌더러.
 * 타일·소유 표시·자원지·야수·시작 후보를 도형과 글리프로 그린다(외부 이미지 의존 없음).
 * 다른 스킨을 쓰려면 이 파일을 복제해 같은 시그니처로 구현하고 skins/index.ts 에 등록한다.
 */
export interface RenderOptions {
  camera: Camera;
  viewport: Viewport;
  tilePx: number;
  selected: number | null;
  candidates?: number[];
}

export function renderMap(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  skin: Skin,
  opts: RenderOptions,
): void {
  const { camera, viewport, tilePx } = opts;
  const theme = skin.theme;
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

  const range = visibleTileRange(camera, viewport, tilePx, mapW, mapH);
  const ownerColor = new Map<string, string>();
  for (const f of state.factions) ownerColor.set(f.id, f.color);

  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      ctx.fillStyle = theme.terrain[tile.terrain] ?? theme.terrain.plain;
      ctx.fillRect(p.x, p.y, w, w);

      if (tile.plot) {
        ctx.fillStyle = theme.plot[tile.plot.kind] ?? theme.structure;
        const r = w * (0.12 + tile.plot.level * 0.05);
        ctx.beginPath();
        ctx.arc(p.x + w / 2, p.y + w / 2, r, 0, Math.PI * 2);
        ctx.fill();
        if (scale > 18) {
          ctx.fillStyle = theme.background;
          ctx.font = `bold ${Math.round(scale * 0.26)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(tile.plot.level), p.x + w / 2, p.y + w / 2);
        }
      }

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

      if (tile.structure) {
        ctx.fillStyle = theme.structure;
        ctx.font = `bold ${Math.round(scale * 0.36)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const glyph =
          tile.structure === 'ruin'
            ? skin.glyphs.ruin
            : tile.structure === 'fortress'
              ? skin.glyphs.fortress
              : skin.glyphs.watchtower;
        ctx.fillText(glyph, p.x + w / 2, p.y + w * 0.74);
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
