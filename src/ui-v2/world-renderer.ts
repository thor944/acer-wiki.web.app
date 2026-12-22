/**
 * v2 월드맵 캔버스 렌더러.
 * 따뜻한 주황 황토 바탕(몇 칸 단위로 밝기가 바뀌는 얼룩) 위에 강·호수·산·가을 숲·돌무더기·건초·거점·자원지·산적 소굴을 도트로 그린다.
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
/** 바탕 얼룩 색(어두운 → 밝은). 몇 칸 크기의 부드러운 잡음으로 고른다. */
export const GROUND = ['#CEA263', '#D6A26B', '#D6AE63', '#DEBA7B'] as const;

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(x: number, y: number, seed: number, scale: number): number {
  const fx = x / scale;
  const fy = y / scale;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash(x0, y0, seed);
  const b = hash(x0 + 1, y0, seed);
  const c = hash(x0, y0 + 1, seed);
  const d = hash(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** 칸 바탕색: 3칸 크기 잡음 + 칸별 잡음을 섞어 GROUND 4색 중 하나(시드 고정). */
export function groundColor(x: number, y: number, seed = 0): string {
  const v = smooth(x, y, seed, 4) * 0.85 + hash(x, y, seed + 11) * 0.15;
  if (v < 0.42) return GROUND[0];
  if (v < 0.58) return GROUND[1];
  if (v < 0.72) return GROUND[2];
  return GROUND[3];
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
  colors: { g: '#D98A3A', G: '#F0B060', d: '#A85E2A', t: '#6E4628' },
};
const TREE_OLIVE: Pattern = { rows: TREE.rows, colors: { g: '#A3A23E', G: '#C9C25A', d: '#6F7430', t: '#6E4628' } };
const PEBBLE: Pattern = { rows: ['.ww..', 'wwWl.', '.lll.', '...ww', '..wll'], colors: { w: '#EEE8DC', W: '#FFFFFF', l: '#B5AFA3' } };
const TUFT: Pattern = { rows: ['g.g.g', '.ggg.', 'GGGGG'], colors: { g: '#B9A642', G: '#8C8A36' } };
const HAY: Pattern = { rows: ['yyyyyy', 'YyyyyY', 'yyyyyy', 'YyyyyY', 'dddddd'], colors: { y: '#EFD27A', Y: '#D9B254', d: '#B58A3E' } };
const MOUNTAIN: Pattern = {
  rows: ['....ss....', '...sSms...', '..mmmMmm..', '.mmMmmmMd.', 'mmmmmMmddd', 'mmMmmmmddd'],
  colors: { s: '#E9CFA4', S: '#F6E4C4', m: '#B88A5A', M: '#D2A878', d: '#8A6040' },
};
const HILL: Pattern = {
  rows: ['...hhh....', '.hhHhhhh..', 'hhhhhhhdd.'],
  colors: { h: '#C6BEB5', H: '#EEE8DC', d: '#8E8579' },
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

/** 거점 이름표: 칸 위 어두운 알약(작은 깃발 + 이름). */
function drawPlate(ctx: CanvasRenderingContext2D, name: string, cx: number, bottom: number): void {
  ctx.font = "700 10px 'Noto Sans KR', system-ui, sans-serif";
  const text = name.length > 8 ? `${name.slice(0, 8)}…` : name;
  const w = Math.ceil((ctx.measureText?.(text).width ?? text.length * 7) + 24);
  const h = 15;
  const x = Math.round(cx - w / 2);
  const y = Math.round(bottom - h);
  ctx.fillStyle = 'rgba(58, 44, 36, 0.88)';
  roundRect(ctx, x, y, w, h, 3);
  ctx.fill();
  ctx.fillStyle = '#FFFFF7';
  ctx.fillRect(x + 2, y + 2, 11, 11);
  ctx.fillStyle = '#C0392B';
  ctx.fillRect(x + 4, y + 3, 7, 3);
  ctx.fillStyle = '#FFFFF7';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 17, y + h / 2 + 0.5);
}

/** 말풍선(`팀 1`): 칸 위 가운데, 꼬리가 칸을 가리킨다. */
export function drawBubble(ctx: CanvasRenderingContext2D, text: string, cx: number, tipY: number, fill: string = V2_MAP.popFill): void {
  ctx.font = "700 10px 'Noto Sans KR', system-ui, sans-serif";
  const w = Math.ceil((ctx.measureText?.(text).width ?? text.length * 7) + 16);
  const h = 16;
  const x = Math.round(cx - w / 2);
  const y = Math.round(tipY - h - 2);
  ctx.fillStyle = fill;
  ctx.strokeStyle = V2_MAP.popLine;
  ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = V2_TOKENS.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y + h / 2 + 0.5);
}

export function renderWorld(ctx: CanvasRenderingContext2D, state: GameState, opts: WorldRenderOptions): void {
  const { camera, viewport, tilePx, mapW, mapH } = opts;
  const s = tilePx * camera.zoom;
  ctx.fillStyle = GROUND[0];
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  const range = visibleTileRange(camera, viewport, tilePx, mapW, mapH);
  const owner = (x: number, y: number): string | null =>
    x < 0 || y < 0 || x >= mapW || y >= mapH ? null : (state.tiles[y * mapW + x]?.owner ?? null);
  const factionColor = new Map(state.factions.map((f) => [f.id, f.color]));
  const capitals = new Map(state.factions.filter((f) => f.capital >= 0).map((f) => [f.capital, f]));
  const detail = s >= DETAIL_MIN_PX;
  const unit = s / 12;
  const seed = state.seed | 0;
  const isWater = (x: number, y: number) => x < 0 || y < 0 || x >= mapW || y >= mapH || state.tiles[y * mapW + x]?.terrain === 'water';

  // 1) 바탕: 주황 황토 얼룩 · 강/호수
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
          const r = hash(x, y, seed);
          ctx.fillStyle = V2_MAP.waterLight;
          ctx.fillRect(left + Math.floor(s * (0.15 + r * 0.4)), top + Math.floor(s * 0.3), Math.ceil(unit * 3), Math.ceil(unit));
          ctx.fillRect(left + Math.floor(s * (0.45 - r * 0.25)), top + Math.floor(s * 0.68), Math.ceil(unit * 2), Math.ceil(unit));
          // 물가: 이웃이 땅이면 그 변에 짙은 물가선 + 얕은 물
          const edge = Math.max(1, Math.round(unit * 0.7));
          const shallow = Math.max(1, Math.round(unit * 1.4));
          const sides: [boolean, number, number, number, number][] = [
            [!isWater(x, y - 1), left, top, size, 0],
            [!isWater(x, y + 1), left, top + size - 1, size, 0],
            [!isWater(x - 1, y), left, top, 0, size],
            [!isWater(x + 1, y), left + size - 1, top, 0, size],
          ];
          for (const [land, sx, sy, w, h] of sides) {
            if (!land) continue;
            const horizontal = h === 0;
            const back = horizontal ? (sy === top ? 0 : -shallow - edge + 1) : sx === left ? 0 : -shallow - edge + 1;
            ctx.fillStyle = V2_MAP.edge;
            if (horizontal) ctx.fillRect(sx, sy + (sy === top ? 0 : -edge + 1), w, edge);
            else ctx.fillRect(sx + (sx === left ? 0 : -edge + 1), sy, edge, h);
            ctx.fillStyle = V2_MAP.shallow;
            if (horizontal) ctx.fillRect(sx, sy + (sy === top ? edge : back), w, shallow);
            else ctx.fillRect(sx + (sx === left ? edge : back), sy, shallow, h);
          }
        }
        continue;
      }
      ctx.fillStyle = groundColor(x, y, seed);
      ctx.fillRect(left, top, size, size);
    }
  }

  // 2) 영토: 내 땅은 밝은 황토로 칠하고 바깥 경계에 세력색 선(내 땅 초록)
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile?.owner) continue;
      const p = tileToScreen(x, y, camera, viewport, tilePx);
      const left = p.x - s / 2;
      const top = p.y - s / 2;
      const mine = tile.owner === state.playerId;
      const color = mine ? V2_MAP.mineLine : (factionColor.get(tile.owner) ?? V2_TOKENS.red);
      ctx.fillStyle = mine ? V2_MAP.mineFill : color;
      ctx.globalAlpha = mine ? 1 : 0.16;
      ctx.fillRect(left, top, s, s);
      ctx.globalAlpha = 1;
      const bw = Math.max(1.5, s * 0.05);
      ctx.fillStyle = color;
      if (owner(x, y - 1) !== tile.owner) ctx.fillRect(left, top, s, bw);
      if (owner(x, y + 1) !== tile.owner) ctx.fillRect(left, top + s - bw, s, bw);
      if (owner(x - 1, y) !== tile.owner) ctx.fillRect(left, top, bw, s);
      if (owner(x + 1, y) !== tile.owner) ctx.fillRect(left + s - bw, top, bw, s);
    }
  }

  // 3) 지형·장식·구조물 도트
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = state.tiles[y * mapW + x];
      if (!tile || tile.terrain === 'water') continue;
      const p = tileToScreen(x, y, camera, viewport, tilePx);
      const left = p.x - s / 2;
      const top = p.y - s / 2;
      if (capitals.has(tile.index)) continue;
      if (!detail) {
        if (tile.beast) {
          ctx.fillStyle = V2_TOKENS.red;
          ctx.fillRect(p.x - s * 0.2, p.y - s * 0.2, s * 0.4, s * 0.4);
        }
        continue;
      }
      const r = hash(x, y, seed + 3);
      if (tile.terrain === 'forest') {
        drawPattern(ctx, r < 0.5 ? TREE : TREE_OLIVE, left + s * 0.32, top + s * 0.62, unit);
        drawPattern(ctx, r < 0.25 || r > 0.75 ? TREE_OLIVE : TREE, left + s * 0.68, top + s * 0.92, unit);
      } else if (tile.terrain === 'mountain') {
        drawPattern(ctx, MOUNTAIN, p.x, top + s * 0.92, unit * 1.15);
      } else if (tile.terrain === 'hill') {
        drawPattern(ctx, HILL, p.x, top + s * 0.82, unit);
      } else if (!tile.beast && !tile.structure && !tile.plot) {
        // 평지 장식: 조약돌 · 풀 · 건초
        if (r < 0.06) drawPattern(ctx, PEBBLE, left + s * (0.3 + r * 3), top + s * (0.5 + r * 3), unit);
        else if (r < 0.16) drawPattern(ctx, TUFT, left + s * (0.2 + (r - 0.06) * 4), top + s * 0.7, unit);
        else if (r < 0.19) drawPattern(ctx, HAY, p.x, top + s * 0.8, unit * 1.3);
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

  // 3b) 거점(칸보다 커서 이웃 칸 장식 위에 그린다)
  for (const [index, capital] of capitals) {
    const tile = state.tiles[index];
    if (!tile || tile.x < range.x0 - 1 || tile.x > range.x1 + 1 || tile.y < range.y0 - 1 || tile.y > range.y1 + 1) continue;
    const p = tileToScreen(tile.x, tile.y, camera, viewport, tilePx);
    const top = p.y - s / 2;
    const flag = { ...CASTLE, colors: { ...CASTLE.colors, f: capital.color } };
    const cu = (s * 1.7) / 10;
    drawPattern(ctx, flag, p.x, top + s * 0.98, cu);
    if (detail) drawPlate(ctx, capital.name, p.x, top + s * 0.98 - cu * 8 - 2);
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
    const lw = Math.max(2, Math.round(s * 0.09));
    ctx.strokeStyle = V2_MAP.select;
    ctx.lineWidth = lw;
    ctx.strokeRect(p.x - s / 2 + lw / 2 + 1, p.y - s / 2 + lw / 2 + 1, s - lw - 2, s - lw - 2);
    const rects = cornerBrackets(p.x - s / 2, p.y - s / 2, s);
    ctx.fillStyle = V2_TOKENS.ink;
    for (const [x, y, w, h] of rects) ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = '#FFFFFF';
    for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);
  }

  // 6) 주둔 팀 말풍선
  const stacked = new Map<number, number>();
  for (const team of opts.teams) {
    const tile = state.tiles[team.index];
    if (!tile) continue;
    const p = tileToScreen(tile.x, tile.y, camera, viewport, tilePx);
    if (p.x < -40 || p.y < -40 || p.x > viewport.width + 40 || p.y > viewport.height + 40) continue;
    // 한 칸에 여러 팀이면 아래로 엇갈려 쌓는다(거점은 이름표 아래부터).
    const k = stacked.get(team.index) ?? 0;
    stacked.set(team.index, k + 1);
    const base = capitals.has(team.index) ? p.y - s * 0.05 : p.y - s / 2;
    drawBubble(ctx, team.label, p.x + (k % 2 === 0 ? 0 : s * 0.3), base + k * 18);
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
