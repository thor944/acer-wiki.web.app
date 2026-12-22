import type { Camera, Viewport } from '../../core/view';
import { detailLevel, tileToScreen, visibleTileRange } from '../../core/view';
import type { GameState, Tile } from '../../core/types';
import type { SeasonId, Skin } from '../types';
import { seasonTileColor } from '../season/defs';
import { drawPixelArt } from '../assets/pixel';
import { FIELD_SPRITES, type FieldSpriteId } from './field-sprites';
import { buildingKey, plotKey, structureKey, tileKey, tileVariant, type SpriteAsset, type SpriteImage, type SpriteSource } from '../assets/registry';
import { monsterSpriteKey } from '../assets/units';
import { composeGroundPixels, drawGroundLayer, fbm, parseColor, type GroundTile } from './ground';
import { drawCachedTerrainLayer, terrainSignature, type TileRange } from './terrain-layer';
import { drawShadeBlob } from './shade-blob';
import { drawMarchLayer, type MarchOverlay } from './march-layer';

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
  /** 점령 뒤 그 칸에 머무는 출전 부대(작은 깃발 + 병력 배지) */
  stationed?: { index: number; troops: number; color?: string } | null;
  /** 주둔지에서 출정할 수 있는 맞닿은 칸(점선 테두리) */
  sortieTargets?: number[];
  /** 난이도 보기: 칸마다 단계 색(없으면 칠하지 않음) */
  tierOverlay?: (index: number) => { color: string } | null;
}

export type { MarchOverlay } from './march-layer';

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

/**
 * 빈 땅 장식 고르기(약 절반은 비워 둔다).
 * 꽃은 넓은 노이즈가 높은 곳에 무리 지어 피고, 조약돌은 언덕에 많다. 칸마다 무작위로 섞이지 않아 덜 산만하다.
 */
function pickDeco(seed: number, tile: Tile, h: number): FieldSpriteId | null {
  const r = h % 100;
  if (r >= 54) return null;
  const meadow = fbm(seed + 31, tile.x / 4.5, tile.y / 4.5) > 0.6;
  if (meadow ? r < 26 : r === 53) return 'flower';
  if (tile.terrain === 'hill' ? r < 40 && r >= 26 : r < 4) return 'pebbles';
  return r % 3 === 0 ? 'tuft' : 'tuftLight';
}

type Side = 'n' | 's' | 'w' | 'e';
const SIDES: { side: Side; dx: number; dy: number }[] = [
  { side: 'n', dx: 0, dy: -1 },
  { side: 's', dx: 0, dy: 1 },
  { side: 'w', dx: -1, dy: 0 },
  { side: 'e', dx: 1, dy: 0 },
];

/** 칸의 한 변 안쪽으로 off 만큼 들어간 곳에 두께 th 의 띠를 칠한다. */
function edgeBand(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, w: number, side: Side, off: number, th: number): void {
  if (side === 'n') ctx.fillRect(p.x, p.y + off, w + 0.5, th);
  else if (side === 's') ctx.fillRect(p.x, p.y + w - off - th, w + 0.5, th);
  else if (side === 'w') ctx.fillRect(p.x + off, p.y, th, w + 0.5);
  else ctx.fillRect(p.x + w - off - th, p.y, th, w + 0.5);
}

/** 모서리(cx,cy)에서 칸 안쪽으로 반지름 r 인 사분원을 채운다. sx,sy 는 칸 안쪽 방향(+1/-1). */
function cornerDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sx: number, sy: number): void {
  const start = sx > 0 ? (sy > 0 ? 0 : 1.5 * Math.PI) : sy > 0 ? 0.5 * Math.PI : Math.PI;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, r, start, start + 0.5 * Math.PI);
  ctx.fill();
}

const SAND = 'rgba(232, 216, 164, 0.5)';
const SAND_SOLID = 'rgba(226, 210, 158, 0.92)';

/**
 * 지형 경계 보완(직각 끊김 완화):
 * - 물 칸: 땅과 닿는 변에 얕은 물 그늘 + 물거품 줄, 땅이 두 변을 감싼 모서리는 모래로 둥글게.
 * - 땅 칸: 물과 닿는 변에 모래 띠, 물이 두 변을 감싼 모서리는 둥글게 깎는다.
 * - 평지·언덕: 숲·산과 닿는 변에 계단식으로 옅어지는 그늘(식생 전이).
 */
function drawTerrainEdges(
  ctx: CanvasRenderingContext2D,
  p: { x: number; y: number },
  w: number,
  terrain: Tile['terrain'],
  terrainAt: (x: number, y: number) => Tile['terrain'] | null,
  x: number,
  y: number,
  waterColor: string,
): void {
  const near: Record<Side, Tile['terrain'] | null> = { n: null, s: null, w: null, e: null };
  for (const { side, dx, dy } of SIDES) near[side] = terrainAt(x + dx, y + dy);
  const land = (t: Tile['terrain'] | null) => t !== null && t !== 'water';
  const corners: { a: Side; b: Side; cx: number; cy: number; sx: number; sy: number }[] = [
    { a: 'n', b: 'w', cx: p.x, cy: p.y, sx: 1, sy: 1 },
    { a: 'n', b: 'e', cx: p.x + w, cy: p.y, sx: -1, sy: 1 },
    { a: 's', b: 'w', cx: p.x, cy: p.y + w, sx: 1, sy: -1 },
    { a: 's', b: 'e', cx: p.x + w, cy: p.y + w, sx: -1, sy: -1 },
  ];
  if (terrain === 'water') {
    for (const { side } of SIDES) {
      if (!land(near[side])) continue;
      ctx.fillStyle = 'rgba(30, 78, 108, 0.14)';
      edgeBand(ctx, p, w, side, 0, w * 0.16);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      edgeBand(ctx, p, w, side, w * 0.07, Math.max(1, w * 0.035));
    }
    ctx.fillStyle = SAND_SOLID;
    for (const c of corners) if (land(near[c.a]) && land(near[c.b])) cornerDisc(ctx, c.cx, c.cy, w * 0.2, c.sx, c.sy);
    return;
  }
  // 땅
  ctx.fillStyle = SAND;
  for (const { side } of SIDES) if (near[side] === 'water') edgeBand(ctx, p, w, side, 0, w * 0.08);
  for (const c of corners) {
    if (near[c.a] !== 'water' || near[c.b] !== 'water') continue;
    const r = w * 0.2;
    // 모서리 r×r 를 물빛으로 덮고, 안쪽 중심에서 모래 사분원을 다시 그려 둥근 곶을 만든다.
    ctx.fillStyle = waterColor;
    ctx.fillRect(c.sx > 0 ? c.cx : c.cx - r, c.sy > 0 ? c.cy : c.cy - r, r, r);
    ctx.fillStyle = SAND_SOLID;
    cornerDisc(ctx, c.cx + c.sx * r, c.cy + c.sy * r, r, -c.sx, -c.sy);
  }
  if (terrain !== 'plain' && terrain !== 'hill') return;
  // 숲·산과 닿는 변: 곧은 띠 대신 변을 따라 흩어진 옅은 그늘 방울 두세 개(덤불이 번진 듯한 전이)
  for (const { side, dx, dy } of SIDES) {
    const t = near[side];
    if (t !== 'forest' && t !== 'mountain') continue;
    const tint = t === 'forest' ? '28, 64, 24' : '70, 58, 46';
    // 가장자리가 흐려지는 방울(방사형 그라디언트). 그라디언트를 못 쓰는 환경에서는 건너뛴다.
    if (typeof ctx.createRadialGradient !== 'function') continue;
    const seed = (x * 73856093) ^ (y * 19349663) ^ ((dx + 2) * 83492791) ^ ((dy + 2) * 2971215073);
    for (let k = 0; k < 3; k += 1) {
      const hh = Math.imul(seed ^ (k * 0x9e3779b9), 0x85ebca6b) >>> 0;
      if (k === 2 && hh % 2 === 0) continue;
      const along = 0.12 + ((hh >>> 3) % 76) / 100; // 변을 따라 0.12~0.88
      const depth = ((hh >>> 11) % 10) / 100; // 변에서 안쪽으로 0~0.1
      const rad = w * (0.16 + ((hh >>> 17) % 10) / 100);
      const cx = side === 'w' ? p.x + w * depth : side === 'e' ? p.x + w * (1 - depth) : p.x + w * along;
      const cy = side === 'n' ? p.y + w * depth : side === 's' ? p.y + w * (1 - depth) : p.y + w * along;
      drawShadeBlob(ctx, tint, cx, cy, rad);
    }
  }
}

interface EdgeFlags {
  T: boolean;
  B: boolean;
  L: boolean;
  R: boolean;
  cNW: boolean;
  cNE: boolean;
  cSE: boolean;
  cSW: boolean;
}

function edgeFlags(same: (dx: number, dy: number) => boolean): EdgeFlags {
  const T = !same(0, -1);
  const B = !same(0, 1);
  const L = !same(-1, 0);
  const R = !same(1, 0);
  return {
    T, B, L, R,
    cNW: !T && !L && !same(-1, -1),
    cNE: !T && !R && !same(1, -1),
    cSE: !B && !R && !same(1, 1),
    cSW: !B && !L && !same(-1, 1),
  };
}

/** 영토 선 굵기·들여쓰기·모서리 반지름(칸 크기 기준). */
function territoryMetrics(w: number): { t: number; i: number; r: number } {
  const t = Math.max(1.5, w * 0.065);
  const i = t / 2 + Math.max(0.5, w * 0.015);
  return { t, i, r: Math.min(w * 0.22, w / 2 - i) };
}

/**
 * 영토 옅은 색: 칸 사각형 대신, 볼록한 바깥 모서리는 경계선과 같은 곡선으로 깎아 칠한다
 * (선 바깥으로 네모난 귀퉁이가 삐져나오지 않게). 오목한 안쪽 귀퉁이의 작은 틈은 선이 덮는다.
 */
function fillTerritoryTint(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, w: number, f: EdgeFlags): void {
  const { i, r } = territoryMetrics(w);
  const PI = Math.PI;
  // 경계 쪽 변은 선 한가운데까지만 칠해 선 밖으로 색이 새지 않게 한다.
  const x0 = p.x + (f.L ? i : 0);
  const y0 = p.y + (f.T ? i : 0);
  const x1 = p.x + w - (f.R ? i : -0.5);
  const y1 = p.y + w - (f.B ? i : -0.5);
  ctx.beginPath();
  if (f.T && f.L) { ctx.moveTo(x0, y0 + r); ctx.arc(x0 + r, y0 + r, r, PI, 1.5 * PI); } else ctx.moveTo(x0, y0);
  if (f.T && f.R) { ctx.lineTo(x1 - r, y0); ctx.arc(x1 - r, y0 + r, r, 1.5 * PI, 2 * PI); } else ctx.lineTo(x1, y0);
  if (f.B && f.R) { ctx.lineTo(x1, y1 - r); ctx.arc(x1 - r, y1 - r, r, 0, 0.5 * PI); } else ctx.lineTo(x1, y1);
  if (f.B && f.L) { ctx.lineTo(x0 + r, y1); ctx.arc(x0 + r, y1 - r, r, 0.5 * PI, PI); } else ctx.lineTo(x0, y1);
  ctx.fill();
}

/**
 * 영토 경계선 한 칸 몫을 **지금 경로에 덧붙인다**(stroke 는 세력별로 한 번에 — 이음매에 겹친 자국이 남지 않게).
 * 소유가 다른 변에만, 칸 안쪽으로 조금 들여 긋고, 볼록한 모서리는 둥글게,
 * 오목한 모서리는 이웃 선과 작은 호로 잇는다(딱딱한 사각 상자 느낌 완화). 덧붙인 게 있으면 true.
 */
function addTerritoryEdge(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, w: number, f: EdgeFlags): boolean {
  if (!f.T && !f.B && !f.L && !f.R && !f.cNW && !f.cNE && !f.cSE && !f.cSW) return false;
  const { i, r } = territoryMetrics(w);
  const a = p.x + i;
  const b = p.y + i;
  const c = p.x + w - i;
  const d = p.y + w - i;
  const PI = Math.PI;
  const arc = (cx: number, cy: number, rad: number, from: number, to: number) => {
    ctx.moveTo(cx + rad * Math.cos(from), cy + rad * Math.sin(from));
    ctx.arc(cx, cy, rad, from, to);
  };
  const { T, B, L, R } = f;
  if (T) { ctx.moveTo(L ? a + r : p.x, b); ctx.lineTo(R ? c - r : p.x + w, b); }
  if (R) { ctx.moveTo(c, T ? b + r : p.y); ctx.lineTo(c, B ? d - r : p.y + w); }
  if (B) { ctx.moveTo(R ? c - r : p.x + w, d); ctx.lineTo(L ? a + r : p.x, d); }
  if (L) { ctx.moveTo(a, B ? d - r : p.y + w); ctx.lineTo(a, T ? b + r : p.y); }
  if (T && L) arc(a + r, b + r, r, PI, 1.5 * PI);
  if (T && R) arc(c - r, b + r, r, 1.5 * PI, 2 * PI);
  if (B && R) arc(c - r, d - r, r, 0, 0.5 * PI);
  if (B && L) arc(a + r, d - r, r, 0.5 * PI, PI);
  if (f.cNW) arc(p.x, p.y, i, 0, 0.5 * PI);
  if (f.cNE) arc(p.x + w, p.y, i, 0.5 * PI, PI);
  if (f.cSE) arc(p.x + w, p.y + w, i, PI, 1.5 * PI);
  if (f.cSW) arc(p.x, p.y + w, i, 1.5 * PI, 2 * PI);
  return true;
}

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

/** 화면 좌표 계산: 타일 (tx,ty) 사각형의 좌상단 */
type Origin = (tx: number, ty: number) => { x: number; y: number };

/**
 * 움직이지 않는 지형 층을 그린다: 바닥(지형 스프라이트·계절 지형색), 바닥 텍스처, 지형 경계(해안선·그늘),
 * 물결과 숲·산·빈 땅 장식. 자원지·구조물·수도가 있는 칸은 장식을 비우므로 칸 상태도 읽는다.
 * 화면에 바로 그리거나(직접 경로) 지형 레이어 캐시에 한 번 그려 두는 데(`terrain-layer.ts`) 함께 쓴다.
 */
function drawTerrainLayer(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  skin: Skin,
  opts: RenderOptions,
  range: TileRange,
  origin: Origin,
  scale: number,
  capitals: Map<number, boolean>,
): void {
  const season = opts.season;
  const mapW = state.mapSpec.grid.mvpWidth;
  const mapH = state.mapSpec.grid.mvpHeight;
  const terrainSprites = skin.field?.terrainSprites !== false;
  // 줌아웃할수록 장식을 줄인다(far: 장식 없음, mid: 절반)
  const detail = detailLevel(scale);
  const terrainAt = (x: number, y: number): Tile['terrain'] | null => {
    if (x < 0 || y < 0 || x >= mapW || y >= mapH) return null;
    return state.tiles[y * mapW + x]?.terrain ?? null;
  };
  const cols = range.x1 - range.x0 + 1;
  /** 1패스에서 스킨 지형 스프라이트로 칠한 칸(바닥 텍스처는 그 위에 명암만 얹는다) */
  const painted = new Uint8Array(Math.max(0, cols * (range.y1 - range.y0 + 1)));
  const paintedAt = (x: number, y: number): boolean =>
    x >= range.x0 && x <= range.x1 && y >= range.y0 && y <= range.y1 && painted[(y - range.y0) * cols + (x - range.x0)] === 1;

  // 1패스: 바닥(스프라이트 또는 계절 지형색)
  let paintedCount = 0;
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      const variant = tileVariant(state.seed, tile.x, tile.y, season ?? 'spring');
      const done =
        season && terrainSprites
          ? drawSprite(ctx, opts.sprites, tileKey(tile.terrain, season, variant), variant, p.x, p.y, w, 1)
          : false;
      if (done) {
        painted[(y - range.y0) * cols + (x - range.x0)] = 1;
        paintedCount += 1;
      } else {
        ctx.fillStyle = seasonTileColor(skin, season, tile.terrain);
        ctx.fillRect(p.x, p.y, w + 0.5, w + 0.5);
      }
    }
  }

  // 1.5) 칸 경계가 드러나지 않는 바닥 텍스처(연속 노이즈 명암 + 이웃 지형색 섞기).
  // 예전의 3×3 칸 단위 명암 패치를 대신한다. 오프스크린 캔버스가 없으면(테스트) 건너뛴다.
  const res = scale >= 24 ? 4 : scale >= 12 ? 3 : 2;
  /** 1패스가 이 칸을 지형 스프라이트로 칠하는가(범위 밖 칸용, 그리지는 않는다) */
  const spriteReady = (x: number, y: number): boolean => {
    if (!season || !terrainSprites || !opts.sprites) return false;
    const terrain = terrainAt(x, y);
    if (!terrain) return false;
    const variant = tileVariant(state.seed, x, y, season);
    return drawable(ctx, opts.sprites.image(tileKey(terrain, season, variant), variant));
  };
  const groundColor = new Map<string, ReturnType<typeof parseColor>>();
  const colorOf = (terrain: Tile['terrain']) => {
    if (!groundColor.has(terrain)) groundColor.set(terrain, parseColor(seasonTileColor(skin, season, terrain)));
    return groundColor.get(terrain) ?? null;
  };
  drawGroundLayer(
    ctx,
    [skin.id, season ?? '-', state.seed, range.x0, range.y0, range.x1, range.y1, res, paintedCount].join(':'),
    () =>
      composeGroundPixels([skin.id, season ?? '-'].join(':'), state.seed, range, res, (x, y): GroundTile | null => {
        const terrain = terrainAt(x, y);
        const color = terrain ? colorOf(terrain) : null;
        if (!terrain || !color) return null;
        // 범위 밖 칸도 '스프라이트로 칠해질 칸인가'를 같은 규칙으로 정한다(구역 캐시가 보이는 범위에 따라 흔들리지 않게).
        return { color, water: terrain === 'water', painted: paintedAt(x, y) || spriteReady(x, y) };
      }),
    { ...origin(range.x0, range.y0), cell: scale, cols, rows: range.y1 - range.y0 + 1 },
  );

  const waterColor = seasonTileColor(skin, season, 'water');
  // 1.6) 지형 경계: 해안선(모래·물결·둥근 모서리), 숲·산 옆 바닥의 그늘·식생 전이
  if (scale >= 8) {
    for (let y = range.y0; y <= range.y1; y += 1) {
      for (let x = range.x0; x <= range.x1; x += 1) {
        const terrain = terrainAt(x, y);
        if (!terrain) continue;
        drawTerrainEdges(ctx, origin(x, y), scale, terrain, terrainAt, x, y, waterColor);
      }
    }
  }

  // 2패스(지형 몫): 물결, 숲·산, 빈 땅 장식
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      const h = hash2(state.seed, tile.x, tile.y);

      if (tile.terrain === 'water' && !paintedAt(x, y) && detail !== 'far') {
        // 물결: 칸마다 자리를 조금씩 흩는다(줄이 격자로 늘어서지 않게)
        const ox = ((h >>> 5) % 30) / 100;
        const oy = ((h >>> 11) % 30) / 100;
        ctx.fillStyle = 'rgba(255,255,255,0.32)';
        ctx.fillRect(p.x + w * (0.08 + ox), p.y + w * (0.22 + oy), w * 0.22, Math.max(1, w * 0.045));
        if (detail === 'near') ctx.fillRect(p.x + w * (0.42 + ox * 0.6), p.y + w * (0.55 + oy * 0.6), w * 0.18, Math.max(1, w * 0.045));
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
        // 빈 땅 장식: 꽃은 무리 지어(노이즈가 높은 곳), 조약돌은 언덕 쪽에, 나머지는 풀. 자리는 칸 안에서 넓게 흩는다.
        const deco = pickDeco(state.seed, tile, h);
        if (deco) {
          const ox = ((h >>> 4) % 100) / 100;
          const oy = ((h >>> 10) % 100) / 100;
          const size = w * (deco === 'flower' ? 0.26 : 0.28 + ((h >>> 17) % 5) * 0.012);
          drawPixelArt(ctx, FIELD_SPRITES[deco], p.x + w * 0.06 + (w * 0.88 - size) * ox, p.y + w * 0.06 + (w * 0.88 - size) * oy, size);
          // 가까이서는 풀이 가끔 한 포기 더(같은 칸 반대편)
          if (detail === 'near' && deco !== 'pebbles' && (h >>> 21) % 3 === 0) {
            const s2 = w * 0.2;
            drawPixelArt(ctx, FIELD_SPRITES.tuftLight, p.x + w * 0.06 + (w * 0.88 - s2) * (1 - ox), p.y + w * 0.06 + (w * 0.88 - s2) * (1 - oy * 0.8), s2);
          }
        }
      }

    }
  }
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

  const ownerAt = (x: number, y: number): string | null => {
    if (x < 0 || y < 0 || x >= mapW || y >= mapH) return null;
    return state.tiles[y * mapW + x]?.owner ?? null;
  };
  const capitals = new Map<number, boolean>();
  for (const f of state.factions) if (f.capital !== undefined && f.capital !== null) capitals.set(f.capital, f.id === state.playerId);

  // 1~2) 움직이지 않는 지형 층. 화면보다 조금 넓게 한 번 그려 둔 레이어를 1:1 로 붙이고(끌기 중엔 복사만),
  // 레이어를 쓸 수 없으면(오프스크린 캔버스 없음·회전 변환·줌 바뀌는 중) 지금 화면에 바로 그린다.
  // 레이어를 쓰면 지도 전체가 기기 픽셀 반 칸 이내로 맞춰질 뿐 그림은 같다.
  const layered = drawCachedTerrainLayer(
    ctx,
    {
      key: [skin.id, season ?? '-', skin.field?.terrainSprites === false ? 'flat' : 'sprite', state.seed, mapW, mapH].join(':'),
      range,
      viewport,
      scale,
      mapW,
      mapH,
      screenOrigin: origin,
      signature: (r) => terrainSignature(state.tiles, mapW, r, capitals),
    },
    (layerCtx, layerRange, layerOrigin) => {
      if ('imageSmoothingEnabled' in layerCtx) layerCtx.imageSmoothingEnabled = scale > 24;
      drawTerrainLayer(layerCtx, state, skin, opts, layerRange, layerOrigin, scale, capitals);
    },
  );
  if (layered) {
    // 레이어를 기기 픽셀에 맞춘 만큼 그 위 그림도 옮겨 칸과 어긋나지 않게 한다(±0.5 기기 픽셀 이내).
    if (layered.x !== 0 || layered.y !== 0) ctx.translate(layered.x, layered.y);
  } else {
    drawTerrainLayer(ctx, state, skin, opts, range, origin, scale, capitals);
  }

  // 2패스(바뀌는 몫): 자원지·영토·구조물·몹·수도
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = origin(x, y);
      const w = scale;
      const variant = tileVariant(state.seed, tile.x, tile.y, season ?? 'spring');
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

      // 4) 영토: 옅은 색(바깥 모서리는 둥글게 깎는다. 경계선은 3패스에서 세력별로 한꺼번에)
      if (tile.owner) {
        const owner = tile.owner;
        ctx.fillStyle = `${ownerColor.get(owner) ?? '#ffffff'}22`;
        fillTerritoryTint(ctx, p, w, edgeFlags((dx, dy) => ownerAt(x + dx, y + dy) === owner));
      }

      if (tile.owner === state.playerId && tile.protectionUntil > state.clockMinutes) {
        ctx.fillStyle = theme.protection;
        fillTerritoryTint(ctx, p, w, edgeFlags((dx, dy) => ownerAt(x + dx, y + dy) === tile.owner));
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
        // 몹 그림(멧돼지·곰·산적 두목)이 준비돼 있으면 그것을, 아니면 기존 픽셀 그림을 쓴다.
        const beastKey = monsterSpriteKey(tile.beast.name);
        const beastPainted = beastKey ? drawSprite(ctx, opts.sprites, beastKey, 1, p.x, p.y, w, 0.62) : false;
        if (!beastPainted) drawPixelArt(ctx, FIELD_SPRITES.beast, p.x + w * 0.56, p.y + w * 0.04, w * 0.4);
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



  // 3패스: 영토 경계선 — 세력마다 경로 하나로 모아 밑그림(어두운 테) → 색 선 순서로 한 번씩 긋는다.
  const { t: borderWidth } = territoryMetrics(scale);
  for (const [owner, color] of ownerColor) {
    ctx.beginPath();
    let any = false;
    for (let y = range.y0; y <= range.y1; y += 1) {
      for (let x = range.x0; x <= range.x1; x += 1) {
        if (state.tiles[y * mapW + x]?.owner !== owner) continue;
        any = addTerritoryEdge(ctx, origin(x, y), scale, edgeFlags((dx, dy) => ownerAt(x + dx, y + dy) === owner)) || any;
      }
    }
    if (!any) continue;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(40, 28, 18, 0.3)';
    ctx.lineWidth = borderWidth + 2;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = borderWidth;
    ctx.stroke();
  }

  // 난이도 보기: 내 땅이 아닌 칸을 단계 색으로 옅게 칠한다(글자는 적지 않는다).
  if (opts.tierOverlay) {
    ctx.save();
    ctx.globalAlpha = 0.42;
    for (let y = range.y0; y <= range.y1; y += 1) {
      for (let x = range.x0; x <= range.x1; x += 1) {
        const tier = opts.tierOverlay(y * mapW + x);
        if (!tier) continue;
        const p = origin(x, y);
        ctx.fillStyle = tier.color;
        ctx.fillRect(p.x, p.y, scale, scale);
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

  // 주둔지에서 출정할 수 있는 칸: 점선 테 + 가운데 작은 화살촉
  for (const idx of opts.sortieTargets ?? []) {
    const tile = state.tiles[idx];
    if (!tile) continue;
    const p = origin(tile.x, tile.y);
    ctx.strokeStyle = 'rgba(255, 236, 170, 0.95)';
    ctx.lineWidth = Math.max(1.5, scale * 0.06);
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([Math.max(2, scale * 0.14), Math.max(2, scale * 0.1)]);
    ctx.strokeRect(p.x + scale * 0.1, p.y + scale * 0.1, scale * 0.8, scale * 0.8);
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  }

  // 주둔 부대: 칸 왼쪽 아래에 세력색 깃발 + 병력 수 배지
  const st = opts.stationed;
  if (st) {
    const tile = state.tiles[st.index];
    if (tile && tile.x >= range.x0 - 1 && tile.x <= range.x1 + 1 && tile.y >= range.y0 - 1 && tile.y <= range.y1 + 1) {
      const p = origin(tile.x, tile.y);
      const s = scale;
      // 깃대와 깃발
      ctx.fillStyle = 'rgba(40, 28, 18, 0.9)';
      ctx.fillRect(p.x + s * 0.12, p.y + s * 0.18, Math.max(1, s * 0.05), s * 0.5);
      ctx.fillStyle = st.color ?? '#e04b3b';
      ctx.beginPath();
      ctx.moveTo(p.x + s * 0.17, p.y + s * 0.18);
      ctx.lineTo(p.x + s * 0.44, p.y + s * 0.27);
      ctx.lineTo(p.x + s * 0.17, p.y + s * 0.36);
      ctx.fill();
      if (s >= 14) {
        const label = st.troops >= 1000 ? `${Math.floor(st.troops / 100) / 10}k` : String(st.troops);
        const fs = Math.max(8, Math.round(s * 0.26));
        ctx.font = `bold ${fs}px system-ui, sans-serif`;
        const tw = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : fs * label.length * 0.6;
        const bw = tw + fs * 0.7;
        const bh = fs * 1.25;
        const bx = p.x + s * 0.06;
        const by = p.y + s * 0.94 - bh;
        ctx.fillStyle = 'rgba(40, 28, 18, 0.85)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#fff6dc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
      }
    }
  }

  // 행군: 경로 점선 + 걷는 병종(정지 화면). UI 는 보통 위 겹친 캔버스에 drawMarchLayer 로 따로 움직여 그린다.
  drawMarchLayer(ctx, opts.marches, { camera, viewport, tilePx, sprites: opts.sprites, reduced: true });

  // 선택 타일
  if (opts.selected !== null) {
    const tile = state.tiles[opts.selected];
    if (tile) {
      // 흰 코너 브래킷(시작 위치 고르기용. 대전 중 선택은 UI 레이어 .tile-highlight 가 깜빡이며 맡는다)
      // 칸 밖으로 조금 내어 영토 경계선과 겹치지 않게 테를 두른다.
      const o = Math.max(1, scale * 0.06);
      const p = origin(tile.x, tile.y);
      const w = Math.max(2, scale * 0.08);
      const len = Math.max(5, scale * 0.32);
      const x0 = p.x - o + w / 2;
      const y0 = p.y - o + w / 2;
      const x1 = p.x + scale + o - w / 2;
      const y1 = p.y + scale + o - w / 2;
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
