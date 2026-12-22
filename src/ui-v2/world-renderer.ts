/**
 * v2 월드맵 캔버스 렌더러.
 * 따뜻한 황토/모래 체커 바탕 위에 강·산·숲·황야(구릉)·거점·자원지·산적 소굴을 도트 패턴으로 그린다.
 * 스킨 스프라이트·계절 팔레트에 기대지 않으므로 default·korea·steppe 어느 스킨에서도 같은 모습이다.
 * 게임 규칙은 계산하지 않는다(상태를 읽기만 한다).
 */
import { tileToScreen, visibleTileRange, type Camera, type Viewport } from '../core/view';
import type { GameState, Tile } from '../core/types';
import { V2_MAP, V2_TOKENS } from './tokens';

export interface WorldRenderOptions {
  camera: Camera;
  viewport: Viewport;
  tilePx: number;
  mapW: number;
  mapH: number;
  selected: number | null;
  candidates: number[];
  sortieTargets: number[];
  teams: { index: number; label: string }[];
}

/** 이 칸 크기(px)보다 작으면 세부 도트(나무·산·건물)를 생략한다. */
export const DETAIL_MIN_PX = 14;
/** 이 칸 크기(px)보다 작으면 칸 격자선을 생략한다. */
export const GRID_MIN_PX = 10;
/** 굵은 블록 격자 간격(칸) — 11×11 칸마다 한 번. */
export const BLOCK_TILES = 11;

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 체커 바탕색: (x+y) 짝수 = 밝은 황토, 홀수 = 어두운 황토. */
export function sandColor(x: number, y: number): string {
  return (x + y) % 2 === 0 ? V2_TOKENS.sandLight : V2_TOKENS.sandDark;
}

/**
 * 선택 칸 네 모서리 브래킷(각 모서리 L 자 두 획). 칸 바깥으로 `out` 만큼 띄운다.
 * 반환: [x, y, w, h] 사각형 8개.
 */
export function cornerBrackets(left: number, top: number, size: number): [number, number, number, number][] {
  const out = Math.max(1, size * 0.06);
  const len = Math.max(6, size * 0.32);
  const th = Math.max(2, Math.round(size * 0.09));
  const l = left - out;
  const tp = top - out;
  const r = left + size + out;
  const b = top + size + out;
  return [
    [l, tp, len, th],
    [l, tp, th, len],
    [r - len, tp, len, th],
    [r - th, tp, th, len],
    [l, b - th, len, th],
    [l, b - len, th, len],
    [r - len, b - th, len, th],
    [r - th, b - len, th, len],
  ];
}

// ── 도트 패턴(한 글자 = 한 도트, '.' = 투명) ──

type Pattern = { rows: string[]; colors: Record<string, string> };

const TREE: Pattern = {
  rows: ['..gg..', '.gGggd', 'gGgggd', 'ggggdd', '.gddd.', '..tt..'],
  colors: { g: V2_MAP.tree, G: '#8CC46A', d: V2_MAP.treeDark, t: V2_MAP.trunk },
};
const MOUNTAIN: Pattern = {
  rows: ['....ss....', '...sSms...', '..mmmMmm..', '.mmMmmmMd.', 'mmmmmMmddd', 'mmMmmmmddd'],
  colors: { s: V2_MAP.snow, S: '#FFFFFF', m: V2_MAP.mountain, M: '#B09878', d: V2_MAP.mountainShade },
};
const HILL: Pattern = {
  rows: ['...hhh....', '.hhHhhhh..', 'hhhhhhhdd.'],
  colors: { h: V2_MAP.hill, H: '#E8D29A', d: V2_MAP.hillShade },
};
const CASTLE: Pattern = {
  rows: ['f.........', 'ff........', 'k.w.w.w.w.', 'kwwwwwwwww', 'kwWwwwwWww', '.wwwddwwww', '.wwwddwwww', '.iiiiiiiii'],
  colors: { f: '#C0392B', k: V2_TOKENS.ink, w: '#E9DDBF', W: '#A9967A', d: '#5B4030', i: V2_TOKENS.ink },
};
const TENT: Pattern = {
  rows: ['...r....', '...rr...', '...k....', '..kRk...', '.kRRRk..', 'kRRdRRk.', 'kkkdkkk.'],
  colors: { r: V2_TOKENS.red, R: '#B8553A', k: V2_TOKENS.ink, d: '#3A2A1E' },
};
const CROP: Pattern = {
  rows: ['y.y.y.', 'Y.Y.Y.', 'y.y.y.', 'gggggg'],
  colors: { y: '#F2C94C', Y: '#D9A520', g: '#7BA64A' },
};
const LOG: Pattern = {
  rows: ['.bbbbbo', 'bBbbbbo', 'bbbbbbo', '.bbbbbo'],
  colors: { b: '#9A6B43', B: '#C08A5A', o: '#E2C08C' },
};
const ROCK: Pattern = {
  rows: ['..ll..', '.lLll.', 'llllld', 'lllddd'],
  colors: { l: '#B8B2A6', L: '#DAD5CB', d: '#8A847A' },
};
const ORE: Pattern = {
  rows: ['..ii..', '.iIii.', 'iiiiid', 'iiiddd'],
  colors: { i: '#6C6A72', I: '#A7B4C4', d: '#45434A' },
};
const TOWER: Pattern = {
  rows: ['.kkk.', '.www.', '.wWw.', '.www.', 'kkkkk'],
  colors: { k: V2_TOKENS.ink, w: '#E9DDBF', W: '#A9967A' },
};

function drawPattern(ctx: CanvasRenderingContext2D, p: Pattern, cx: number, bottom: number, unit: number): void {
  const h = p.rows.length;
  const w = p.rows[0].length;
  const x0 = Math.round(cx - (w * unit) / 2);
  const y0 = Math.round(bottom - h * unit);
  const u = Math.max(1, Math.ceil(unit));
  for (let ry = 0; ry < h; ry += 1) {
    const row = p.rows[ry];
    for (let rx = 0; rx < w; rx += 1) {
      const c = p.colors[row[rx]];
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(x0 + Math.floor(rx * unit), y0 + Math.floor(ry * unit), u, u);
    }
  }
}

function plotPattern(tile: Tile): Pattern | null {
  switch (tile.plot?.kind) {
    case 'crop':
      return CROP;
    case 'wood':
      return LOG;
    case 'stone':
      return ROCK;
    case 'iron':
      return ORE;
    default:
      return null;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 말풍선(`팀 1`): 칸 위 가운데, 꼬리가 칸을 가리킨다. */
export function drawBubble(ctx: CanvasRenderingContext2D, text: string, cx: number, tipY: number, fill: string = V2_TOKENS.paper): void {
  ctx.font = "700 11px 'Noto Sans KR', system-ui, sans-serif";
  const w = Math.ceil((ctx.measureText?.(text).width ?? text.length * 7) + 14);
  const h = 20;
  const x = Math.round(cx - w / 2);
  const y = Math.round(tipY - h - 6);
  ctx.fillStyle = fill;
  ctx.strokeStyle = V2_TOKENS.ink;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 6);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 5, y + h - 1);
  ctx.lineTo(cx, y + h + 6);
  ctx.lineTo(cx + 5, y + h - 1);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - 5, y + h);
  ctx.lineTo(cx, y + h + 6);
  ctx.lineTo(cx + 5, y + h);
  ctx.stroke();
  ctx.fillStyle = V2_TOKENS.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y + h / 2 + 0.5);
}

export function renderWorld(ctx: CanvasRenderingContext2D, state: GameState, opts: WorldRenderOptions): void {
  const { camera, viewport, tilePx, mapW, mapH } = opts;
  const s = tilePx * camera.zoom;
  ctx.fillStyle = V2_TOKENS.sandDark;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  const range = visibleTileRange(camera, viewport, tilePx, mapW, mapH);
  const owner = (x: number, y: number): string | null =>
    x < 0 || y < 0 || x >= mapW || y >= mapH ? null : (state.tiles[y * mapW + x]?.owner ?? null);
  const factionColor = new Map(state.factions.map((f) => [f.id, f.color]));
  const capitals = new Map(state.factions.filter((f) => f.capital >= 0).map((f) => [f.capital, f]));
  const detail = s >= DETAIL_MIN_PX;
  const unit = s / 12;
  const seed = state.seed | 0;

  // 1) 바탕: 체커 황토 · 강 · 구릉 톤
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = tileToScreen(x, y, camera, viewport, tilePx);
      const left = Math.floor(p.x - s / 2);
      const top = Math.floor(p.y - s / 2);
      const size = Math.ceil(s) + 1;
      if (tile.terrain === 'water') {
        ctx.fillStyle = V2_MAP.waterDeep;
        ctx.fillRect(left, top, size, size);
        if (detail) {
          ctx.fillStyle = V2_MAP.waterLight;
          const r = hash(x, y, seed);
          ctx.fillRect(left + Math.floor(s * (0.15 + r * 0.4)), top + Math.floor(s * 0.3), Math.ceil(unit * 3), Math.ceil(unit));
          ctx.fillRect(left + Math.floor(s * (0.45 - r * 0.25)), top + Math.floor(s * 0.68), Math.ceil(unit * 2), Math.ceil(unit));
          // 강둑: 이웃이 물이 아니면 그 변에 모래 둑
          ctx.fillStyle = V2_MAP.bank;
          const bank = Math.max(1, Math.ceil(unit * 0.8));
          const isWater = (dx: number, dy: number) => state.tiles[(y + dy) * mapW + (x + dx)]?.terrain === 'water' || x + dx < 0 || y + dy < 0 || x + dx >= mapW || y + dy >= mapH;
          if (!isWater(0, -1)) ctx.fillRect(left, top, size, bank);
          if (!isWater(0, 1)) ctx.fillRect(left, top + size - bank - 1, size, bank);
          if (!isWater(-1, 0)) ctx.fillRect(left, top, bank, size);
          if (!isWater(1, 0)) ctx.fillRect(left + size - bank - 1, top, bank, size);
        }
        continue;
      }
      ctx.fillStyle = sandColor(x, y);
      ctx.fillRect(left, top, size, size);
      if (detail && tile.terrain === 'plain') {
        // 도트 질감: 칸마다 시드 고정 모래알 두 점
        const r = hash(x, y, seed + 7);
        ctx.fillStyle = 'rgba(110, 80, 55, 0.12)';
        ctx.fillRect(left + Math.floor(s * (0.2 + r * 0.5)), top + Math.floor(s * (0.25 + r * 0.3)), Math.ceil(unit), Math.ceil(unit));
        ctx.fillRect(left + Math.floor(s * (0.7 - r * 0.4)), top + Math.floor(s * (0.75 - r * 0.2)), Math.ceil(unit), Math.ceil(unit));
      }
    }
  }

  // 2) 격자: 칸 격자(옅게) + 11×11 블록 격자(진하게)
  if (s >= GRID_MIN_PX) {
    for (let x = range.x0; x <= range.x1 + 1; x += 1) {
      const sx = Math.round(tileToScreen(x - 0.5, 0, camera, viewport, tilePx).x);
      ctx.fillStyle = x % BLOCK_TILES === 0 ? V2_MAP.block : V2_MAP.grid;
      ctx.fillRect(sx, 0, 1, viewport.height);
    }
    for (let y = range.y0; y <= range.y1 + 1; y += 1) {
      const sy = Math.round(tileToScreen(0, y - 0.5, camera, viewport, tilePx).y);
      ctx.fillStyle = y % BLOCK_TILES === 0 ? V2_MAP.block : V2_MAP.grid;
      ctx.fillRect(0, sy, viewport.width, 1);
    }
  }

  // 3) 영토 색·경계, 지형·구조물 도트
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile) continue;
      const p = tileToScreen(x, y, camera, viewport, tilePx);
      const left = p.x - s / 2;
      const top = p.y - s / 2;
      const color = tile.owner ? factionColor.get(tile.owner) : undefined;
      if (color) {
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = color;
        ctx.fillRect(left, top, s, s);
        ctx.globalAlpha = 1;
        const bw = Math.max(2, Math.round(s * 0.07));
        ctx.fillStyle = color;
        if (owner(x, y - 1) !== tile.owner) ctx.fillRect(left, top, s, bw);
        if (owner(x, y + 1) !== tile.owner) ctx.fillRect(left, top + s - bw, s, bw);
        if (owner(x - 1, y) !== tile.owner) ctx.fillRect(left, top, bw, s);
        if (owner(x + 1, y) !== tile.owner) ctx.fillRect(left + s - bw, top, bw, s);
      }
      const capital = capitals.get(tile.index);
      if (capital) {
        const flag = { ...CASTLE, colors: { ...CASTLE.colors, f: capital.color } };
        drawPattern(ctx, flag, p.x, top + s * 0.9, Math.max(unit, s / 11));
        continue;
      }
      if (!detail) {
        if (tile.beast) {
          ctx.fillStyle = V2_TOKENS.red;
          ctx.fillRect(p.x - s * 0.2, p.y - s * 0.2, s * 0.4, s * 0.4);
        }
        continue;
      }
      if (tile.terrain === 'forest') {
        drawPattern(ctx, TREE, left + s * 0.32, top + s * 0.62, unit);
        drawPattern(ctx, TREE, left + s * 0.68, top + s * 0.9, unit);
      } else if (tile.terrain === 'mountain') {
        drawPattern(ctx, MOUNTAIN, p.x, top + s * 0.88, unit);
      } else if (tile.terrain === 'hill') {
        drawPattern(ctx, HILL, p.x, top + s * 0.82, unit);
      }
      if (tile.beast) {
        drawPattern(ctx, TENT, p.x, top + s * 0.9, unit * 1.05);
      } else if (tile.structure) {
        drawPattern(ctx, TOWER, p.x, top + s * 0.85, unit * 1.2);
      } else {
        const plot = plotPattern(tile);
        if (plot) drawPattern(ctx, plot, p.x, top + s * 0.86, unit * 1.1);
      }
    }
  }

  // 4) 시작 후보 · 출정 가능 칸
  const outline = (index: number, color: string, dash: number[]) => {
    const tile = state.tiles[index];
    if (!tile) return;
    const p = tileToScreen(tile.x, tile.y, camera, viewport, tilePx);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, s * 0.08);
    ctx.setLineDash?.(dash);
    ctx.strokeRect(p.x - s / 2 + 2, p.y - s / 2 + 2, s - 4, s - 4);
    ctx.restore();
  };
  for (const index of opts.candidates) outline(index, V2_TOKENS.gold, []);
  for (const index of opts.sortieTargets) outline(index, '#FFFFFF', [4, 3]);

  // 5) 선택 칸 코너 하이라이트
  const sel = opts.selected !== null ? state.tiles[opts.selected] : undefined;
  if (sel) {
    const p = tileToScreen(sel.x, sel.y, camera, viewport, tilePx);
    const rects = cornerBrackets(p.x - s / 2, p.y - s / 2, s);
    ctx.fillStyle = V2_TOKENS.ink;
    for (const [x, y, w, h] of rects) ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#FFFFFF';
    for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);
  }

  // 6) 주둔 팀 말풍선
  for (const team of opts.teams) {
    const tile = state.tiles[team.index];
    if (!tile) continue;
    const p = tileToScreen(tile.x, tile.y, camera, viewport, tilePx);
    if (p.x < -40 || p.y < -40 || p.x > viewport.width + 40 || p.y > viewport.height + 40) continue;
    drawBubble(ctx, team.label, p.x, p.y - s / 2);
  }
}

// ── 행군: 초록 점선 + 이동 타이머 ──

export interface MarchLine {
  id: number;
  /** 지금 위치(타일 좌표, 소수) */
  pos: { x: number; y: number };
  /** 아직 지나지 않은 경유 칸(마지막 = 도착 칸) */
  ahead: { x: number; y: number }[];
  timer: string;
}

export function renderMarches(
  ctx: CanvasRenderingContext2D,
  marches: MarchLine[],
  opts: { camera: Camera; viewport: Viewport; tilePx: number; timeMs: number },
): void {
  const { camera, viewport, tilePx } = opts;
  const scr = (x: number, y: number) => tileToScreen(x, y, camera, viewport, tilePx);
  for (const m of marches) {
    const end = m.ahead[m.ahead.length - 1];
    if (!end) continue;
    const here = scr(m.pos.x, m.pos.y);
    const rest = [here, ...m.ahead.map((p) => scr(p.x, p.y))];
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    rest.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = 'rgba(43, 32, 22, 0.35)';
    ctx.lineWidth = 6;
    ctx.setLineDash?.([7, 6]);
    if ('lineDashOffset' in ctx) ctx.lineDashOffset = -(opts.timeMs / 45) % 13;
    ctx.stroke();
    ctx.strokeStyle = V2_TOKENS.green;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
    // 도착 칸 표시
    const goal = scr(end.x, end.y);
    ctx.strokeStyle = V2_TOKENS.green;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(goal.x, goal.y, 6, 0, Math.PI * 2);
    ctx.stroke();
    // 행군 부대 표식
    ctx.fillStyle = V2_TOKENS.green;
    ctx.strokeStyle = V2_TOKENS.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(here.x, here.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(here.x - 1, here.y - 4, 2, 8);
    ctx.fillRect(here.x + 1, here.y - 4, 4, 3);
    // 이동 타이머 알약
    drawTimer(ctx, m.timer, here.x, here.y + 11);
  }
}

function drawTimer(ctx: CanvasRenderingContext2D, text: string, cx: number, top: number): void {
  ctx.font = "700 11px 'Noto Sans KR', system-ui, sans-serif";
  const label = `⏱ ${text}`;
  const w = Math.ceil((ctx.measureText?.(label).width ?? label.length * 7) + 12);
  const h = 18;
  const x = Math.round(cx - w / 2);
  ctx.fillStyle = V2_TOKENS.paper;
  ctx.strokeStyle = V2_TOKENS.green;
  ctx.lineWidth = 2;
  roundRect(ctx, x, top, w, h, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = V2_TOKENS.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, top + h / 2 + 0.5);
}
