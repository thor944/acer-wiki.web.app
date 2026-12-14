import type { Camera, Viewport } from '../../core/view';
import { detailLevel, tileToScreen, visibleTileRange } from '../../core/view';
import type { GameState, Tile } from '../../core/types';
import type { SeasonId, Skin } from '../types';
import { seasonTileColor } from '../season/defs';
import { drawPixelArt } from '../assets/pixel';
import { FIELD_SPRITES, type FieldSpriteId } from './field-sprites';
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
  /** 진행 중 행군: 경로(칸 좌표)와 지금 위치(소수 칸 좌표) */
  marches?: MarchOverlay[];
  /** 초소가 있는 내 영토 타일 */
  outposts?: number[];
  /** 난이도 보기: 칸마다 단계 색과 세부 단계(없으면 칠하지 않음) */
  tierOverlay?: (index: number) => { color: string; sub: number; label: string; short: string } | null;
}

export interface MarchOverlay {
  id: number;
  kind: 'attack' | 'return' | 'transfer' | 'recall';
  points: { x: number; y: number }[];
  pos: { x: number; y: number };
  /** 초소 가속 구간을 지나는 중인가 */
  fast?: boolean;
}

const MARCH_COLOR: Record<MarchOverlay['kind'], string> = {
  attack: '#e0473a',
  return: '#f2c14e',
  transfer: '#4f9dde',
  recall: '#8fd16a',
};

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

/** 빈 땅 장식(약 절반은 비워 둔다). */
const DECOS: (FieldSpriteId | null)[] = ['tuft', 'tuftLight', 'pebbles', 'tuft', 'flower', null, null, 'tuftLight', null, null];
const PLOT_ART: Record<string, FieldSpriteId> = { crop: 'crop', wood: 'wood', stone: 'stone', iron: 'iron' };

function hash2(seed: number, x: number, y: number): number {
  let h = (seed >>> 0) ^ Math.imul(x + 7, 0x9e3779b1) ^ Math.imul(y + 13, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 13;
  return h >>> 0;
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

  const terrainSprites = skin.field?.terrainSprites !== false;
  // 줌아웃할수록 장식을 줄인다(far: 장식 없음, mid: 절반)
  const detail = detailLevel(scale);
  const ownerAt = (x: number, y: number): string | null => {
    if (x < 0 || y < 0 || x >= mapW || y >= mapH) return null;
    return state.tiles[y * mapW + x]?.owner ?? null;
  };
  const capitals = new Map<number, boolean>();
  for (const f of state.factions) if (f.capital !== undefined && f.capital !== null) capitals.set(f.capital, f.id === state.playerId);

  // 1패스: 바닥·지형·장식·자원지
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      const variant = tileVariant(state.seed, tile.x, tile.y, season ?? 'spring');
      const h = hash2(state.seed, tile.x, tile.y);

      // 1) 바닥: (스킨이 허용하면) 계절 스프라이트 → 계절 타일 색 + 넓은 얼룩
      const painted =
        season && terrainSprites
          ? drawSprite(ctx, opts.sprites, tileKey(tile.terrain, season, variant), variant, p.x, p.y, w, 1)
          : false;
      if (!painted) {
        ctx.fillStyle = seasonTileColor(skin, season, tile.terrain);
        ctx.fillRect(p.x, p.y, w + 0.5, w + 0.5);
        const patch = hash2(state.seed, Math.floor(tile.x / 3), Math.floor(tile.y / 3)) % 3;
        if (patch !== 1) {
          ctx.fillStyle = patch === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(20,40,10,0.07)';
          ctx.fillRect(p.x, p.y, w + 0.5, w + 0.5);
        }
        if (tile.terrain === 'water') {
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fillRect(p.x + w * 0.18, p.y + w * 0.3, w * 0.22, Math.max(1, w * 0.05));
          ctx.fillRect(p.x + w * 0.55, p.y + w * 0.62, w * 0.25, Math.max(1, w * 0.05));
        }
      }

      const occupied = !!tile.plot || !!tile.structure || capitals.has(tile.index);
      // 2) 지형 장식(숲·산) / 빈 땅 장식(풀·조약돌·꽃)
      if (tile.terrain === 'forest' && !occupied && detail === 'far') {
        if (h % 3 === 0) drawPixelArt(ctx, FIELD_SPRITES.tree, p.x + w * 0.2, p.y + w * 0.15, w * 0.6);
      } else if (tile.terrain === 'forest' && !occupied) {
        // 숲: 나무 1~2그루를 흩어 심는다(빽빽하지 않게)
        const ox = ((h >>> 4) % 40) / 100;
        const oy = ((h >>> 10) % 40) / 100;
        if (h % 4 === 0 && detail === 'near') {
          drawPixelArt(ctx, FIELD_SPRITES.tree, p.x + w * 0.04, p.y + w * 0.06, w * 0.46);
          drawPixelArt(ctx, FIELD_SPRITES.tree, p.x + w * 0.48, p.y + w * 0.44, w * 0.46);
        } else if (h % 4 === 3) {
          drawPixelArt(ctx, FIELD_SPRITES.tuft, p.x + w * (0.15 + ox), p.y + w * (0.2 + oy), w * 0.3);
        } else {
          drawPixelArt(ctx, FIELD_SPRITES.tree, p.x + w * (0.08 + ox), p.y + w * (0.08 + oy), w * 0.5);
        }
      } else if (tile.terrain === 'mountain' && !occupied) {
        drawPixelArt(ctx, FIELD_SPRITES.mountain, p.x + w * 0.08, p.y + w * 0.1, w * 0.84);
      } else if (tile.terrain !== 'water' && !occupied && detail !== 'far' && (detail === 'near' || (h >>> 3) % 2 === 0)) {
        const deco = DECOS[h % DECOS.length];
        if (deco) {
          const ox = ((h >>> 4) % 50) / 100;
          const oy = ((h >>> 10) % 50) / 100;
          drawPixelArt(ctx, FIELD_SPRITES[deco], p.x + w * (0.1 + ox * 0.7), p.y + w * (0.12 + oy * 0.7), w * 0.3);
        }
      }

      // 3) 자원지: 스프라이트 → 픽셀 아트 + 레벨 배지
      if (tile.plot) {
        const plotPainted = season
          ? drawSprite(ctx, opts.sprites, plotKey(tile.plot.kind, season, variant), variant, p.x, p.y, w, 0.86)
          : false;
        if (!plotPainted) {
          const art = FIELD_SPRITES[PLOT_ART[tile.plot.kind] ?? 'stone'];
          const size = w * (0.5 + Math.min(tile.plot.level, 5) * 0.04);
          drawPixelArt(ctx, art, p.x + (w - size) / 2, p.y + (w - size) / 2, size);
        }
        if (scale > 18) {
          const r = scale * 0.14;
          const cx = p.x + w - r - 1;
          const cy = p.y + w - r - 1;
          ctx.fillStyle = theme.plot[tile.plot.kind] ?? theme.structure;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.round(scale * 0.2)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(tile.plot.level), cx, cy + 0.5);
        }
      }

      // 4) 영토: 옅은 색 + 이웃과 소유가 다른 변에만 경계선
      if (tile.owner) {
        const color = ownerColor.get(tile.owner) ?? '#ffffff';
        ctx.fillStyle = `${color}26`;
        ctx.fillRect(p.x, p.y, w + 0.5, w + 0.5);
        const t = Math.max(2, scale * 0.07);
        ctx.fillStyle = color;
        if (ownerAt(x, y - 1) !== tile.owner) ctx.fillRect(p.x, p.y, w + 0.5, t);
        if (ownerAt(x, y + 1) !== tile.owner) ctx.fillRect(p.x, p.y + w - t, w + 0.5, t);
        if (ownerAt(x - 1, y) !== tile.owner) ctx.fillRect(p.x, p.y, t, w + 0.5);
        if (ownerAt(x + 1, y) !== tile.owner) ctx.fillRect(p.x + w - t, p.y, t, w + 0.5);
      }

      if (tile.owner === state.playerId && tile.protectionUntil > state.clockMinutes) {
        ctx.fillStyle = theme.protection;
        ctx.fillRect(p.x, p.y, w, w);
      }

      // 5) 구조물: 스프라이트 → 픽셀 아트
      if (tile.structure) {
        const structurePainted = drawSprite(ctx, opts.sprites, structureKey(tile.structure), 1, p.x, p.y, w, 0.92);
        if (!structurePainted) {
          const art =
            tile.structure === 'ruin'
              ? FIELD_SPRITES.ruin
              : tile.structure === 'fortress'
                ? FIELD_SPRITES.fortress
                : FIELD_SPRITES.watchtower;
          drawPixelArt(ctx, art, p.x + w * 0.14, p.y + w * 0.12, w * 0.72);
          if (scale <= 12) {
            ctx.fillStyle = theme.structure;
            ctx.font = `bold ${Math.round(scale * 0.36)}px system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(structureGlyph(skin, tile), p.x + w / 2, p.y + w * 0.74);
          }
        }
      }

      if (tile.beast) {
        drawPixelArt(ctx, FIELD_SPRITES.beast, p.x + w * 0.56, p.y + w * 0.04, w * 0.4);
      }

      if (capitals.has(tile.index)) {
        const capitalPainted = drawSprite(ctx, opts.sprites, buildingKey('capital'), 1, p.x, p.y, w, 0.9);
        if (!capitalPainted) {
          ctx.fillStyle = theme.text;
          ctx.font = `bold ${Math.round(scale * 0.44)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            capitals.get(tile.index) ? skin.glyphs.playerCapital : skin.glyphs.aiCapital,
            p.x + w / 2,
            p.y + w * (scale > 18 ? 0.3 : 0.5),
          );
        }
      }
    }
  }

  // 난이도 보기: 내 땅이 아닌 칸을 단계 색으로 옅게 칠하고, 크게 보면 단계 이름(입문3), 중간 배율이면 줄임(입3)을 적는다.
  if (opts.tierOverlay) {
    const showText = scale >= 22;
    const full = scale >= 46;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.min(15, Math.max(8, Math.round(scale * (full ? 0.24 : 0.3))))}px sans-serif`;
    for (let y = range.y0; y <= range.y1; y += 1) {
      for (let x = range.x0; x <= range.x1; x += 1) {
        const index = y * mapW + x;
        const tier = opts.tierOverlay(index);
        if (!tier) continue;
        const p = origin(x, y);
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = tier.color;
        ctx.fillRect(p.x, p.y, scale, scale);
        if (showText) {
          const text = full ? tier.label : tier.short;
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = 'rgba(40, 28, 20, 0.85)';
          ctx.fillText(text, p.x + scale / 2 + 1, p.y + scale / 2 + 1);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(text, p.x + scale / 2, p.y + scale / 2);
        }
      }
    }
    ctx.restore();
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

  // 초소: 칸 위쪽에 작은 망루 표시
  for (const idx of opts.outposts ?? []) {
    const tile = state.tiles[idx];
    if (!tile || tile.x < range.x0 - 1 || tile.x > range.x1 + 1 || tile.y < range.y0 - 1 || tile.y > range.y1 + 1) continue;
    const p = origin(tile.x, tile.y);
    const s = scale;
    ctx.fillStyle = 'rgba(59, 42, 30, 0.85)';
    ctx.fillRect(p.x + s * 0.62, p.y + s * 0.08, s * 0.3, s * 0.34);
    ctx.fillStyle = '#f2c14e';
    ctx.fillRect(p.x + s * 0.66, p.y + s * 0.12, s * 0.22, s * 0.12);
    ctx.fillStyle = '#4f9dde';
    ctx.fillRect(p.x + s * 0.66, p.y + s * 0.26, s * 0.22, s * 0.12);
  }

  // 행군: 경로 점선 + 지금 위치 표식
  for (const march of opts.marches ?? []) {
    if (march.points.length < 2) continue;
    const color = MARCH_COLOR[march.kind] ?? '#ffffff';
    const at = (pt: { x: number; y: number }) => tileToScreen(pt.x, pt.y, camera, viewport, tilePx);
    ctx.beginPath();
    const first = at(march.points[0]);
    ctx.moveTo(first.x, first.y);
    for (const pt of march.points.slice(1)) {
      const q = at(pt);
      ctx.lineTo(q.x, q.y);
    }
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([Math.max(3, scale * 0.18), Math.max(3, scale * 0.14)]);
    ctx.strokeStyle = 'rgba(59, 42, 30, 0.55)';
    ctx.lineWidth = Math.max(3, scale * 0.12);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, scale * 0.07);
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    const m = at(march.pos);
    const r = Math.max(5, scale * 0.26);
    ctx.beginPath();
    ctx.arc(m.x, m.y, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(59, 42, 30, 0.85)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (march.fast) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // 선택 타일
  if (opts.selected !== null) {
    const tile = state.tiles[opts.selected];
    if (tile) {
      // 흰 코너 브래킷(시작 위치 고르기용. 대전 중 선택은 UI 레이어 .tile-highlight 가 깜빡이며 맡는다)
      const p = origin(tile.x, tile.y);
      const w = Math.max(2, scale * 0.08);
      const len = Math.max(5, scale * 0.32);
      const x0 = p.x + w / 2;
      const y0 = p.y + w / 2;
      const x1 = p.x + scale - w / 2;
      const y1 = p.y + scale - w / 2;
      ctx.lineCap = 'square';
      ctx.lineJoin = 'miter';
      ctx.beginPath();
      ctx.moveTo(x0, y0 + len); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0);
      ctx.moveTo(x1 - len, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + len);
      ctx.moveTo(x1, y1 - len); ctx.lineTo(x1, y1); ctx.lineTo(x1 - len, y1);
      ctx.moveTo(x0 + len, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - len);
      ctx.strokeStyle = 'rgba(59, 42, 30, 0.6)';
      ctx.lineWidth = w + 2;
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = w;
      ctx.stroke();
    }
  }
  ctx.restore();
}
