/**
 * v2 월드맵 캔버스 렌더러.
 * 따뜻한 주황 황토 바탕(칸보다 잘게 번지는 얼룩) 위에 호수·큰 바위산·가을 숲 무리·돌무더기·건초·
 * 여러 칸 크기의 거점 성을 도트로 그린다. 자원지를 지키는 짐승은 고른 칸에만 띄운다.
 * 지형 데이터는 읽기만 하고, 같은 지형이 넓게 이어져도 바둑판처럼 보이지 않게 잡음으로 장식을 흩뿌린다.
 * 스킨 스프라이트·계절 팔레트에 기대지 않으므로 default·korea·steppe 어느 스킨에서도 같은 모습이다.
 */
import { landArmySummary } from '../core/lands';
import { tileGuards } from '../core/territory';
import { tileToScreen, visibleTileRange, type Camera, type Viewport } from '../core/view';
import type { GameState, Tile } from '../core/types';
import { V2_MAP, V2_TOKENS } from './tokens';
import { sideColors } from './palette';
import { Grid, OUTLINE, type Pattern } from './pixel-grid';
import { monsterPattern } from './monster-art';
import { LORD_CASTLE_ROWS, OUTPOST_COLORS, OUTPOST_ROWS } from './outpost-art';
import { specs } from '../spec';
import { constructionSites, drawConstructionSite, type ConstructionSite } from './build-motion';
import { HOLDING_IMAGE_IDS, holdingImageUrl } from './building-images';
import { marchColumn, type ColumnPoint } from './march-column';
import { drawClash } from './battle-mark';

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
  /** 성 그림이 늦게 불러와지면 다시 그리도록 부르는 함수 */
  onArtReady?: () => void;
  /** 세력 이름을 스킨 이름으로 바꾼다(반란군 이름에는 영웅 이름이 들어간다). */
  label?: (text: string) => string;
}

/** 이 칸 크기(px)보다 작으면 세부 도트(나무·산·건물)를 생략한다. */
export const DETAIL_MIN_PX = 14;
/** 바탕 얼룩 색(어두운 → 밝은). 칸보다 잘게 번지는 부드러운 잡음으로 고른다. */
export const GROUND = ['#CEA263', '#D6A26B', '#D6AE63', '#DEB273'] as const;
/** 바탕 얼룩을 그리는 칸당 잘게 나눈 수(3 → 칸 하나를 3×3으로). */
const GROUND_SUB = 3;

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

/**
 * 바탕색: 두 겹 잡음으로 GROUND 4색 중 하나(시드 고정).
 * 좌표는 칸 단위이며 소수(칸 안의 잘게 나눈 자리)도 받는다.
 */
export function groundColor(x: number, y: number, seed = 0): string {
  const v = smooth(x, y, seed, 2.6) * 0.7 + smooth(x, y, seed + 7, 0.9) * 0.3;
  if (v < 0.4) return GROUND[0];
  if (v < 0.55) return GROUND[1];
  if (v < 0.68) return GROUND[2];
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

// ── 도트 스프라이트(한 글자 = 한 도트, '.' = 투명) ──

const TREE: Pattern = {
  rows: [
    '...oooo...',
    '..oOOoooo.',
    '.oOOoooood',
    '.oOooooodd',
    'oooooooddd',
    'oooooodddd',
    '.oooddddd.',
    '..dddddd..',
    '....tt....',
    '....tt....',
  ],
  colors: { o: '#E0913E', O: '#F4B868', d: '#B4642E', t: '#6E4628' },
};
const TREE_GOLD: Pattern = { rows: TREE.rows, colors: { o: '#D9A63C', O: '#F0CE6A', d: '#A47A2A', t: '#6E4628' } };
const TREE_RUST: Pattern = { rows: TREE.rows, colors: { o: '#C9713A', O: '#E89A5C', d: '#94502A', t: '#6E4628' } };
const PINE: Pattern = {
  rows: ['...gg...', '...gG...', '..gGgd..', '..gggd..', '.gGggdd.', '.ggggdd.', 'gGgggddd', 'ggggdddd', '.ggdddd.', '...tt...', '...tt...'],
  colors: { g: '#5E9A48', G: '#86BE5A', d: '#3E6E36', t: '#6E4628' },
};
const BUSH: Pattern = { rows: ['.oOoo.', 'oOoood', '.oddd.'], colors: { o: '#B9A642', O: '#D8C860', d: '#8A7A30' } };
const PEBBLES: Pattern = {
  rows: ['.ww.....', 'wWwl..w.', '.lll.wWw', '......ll'],
  colors: { w: '#EEE8DC', W: '#FFFFFF', l: '#B5AFA3' },
};
const ROCKPILE: Pattern = {
  rows: ['...ww.....', '..wWwl....', '.wwwwllw..', 'wWwwlwWwl.', 'wwwllwwwll', '.llll.lll.'],
  colors: { w: '#E4DED2', W: '#FFFFFF', l: '#A9A397' },
};
const HAY: Pattern = {
  rows: ['yyyyyyy', 'yYyyYyy', 'yyyyyyy', 'yYyyYyy', 'ddddddd'],
  colors: { y: '#EBCB6A', Y: '#D9B254', d: '#B58A3E' },
};
const LOG: Pattern = {
  rows: ['.bbbbbo', 'bBbbbbo', 'bbbbbbo', '.bbbbbo'],
  colors: { b: '#9A6B43', B: '#C08A5A', o: '#E2C08C' },
};
const ORE: Pattern = {
  rows: ['..ii..', '.iIii.', 'iiiiid', 'iiiddd'],
  colors: { i: '#6C6A72', I: '#A7B4C4', d: '#45434A' },
};
const TOWER: Pattern = {
  rows: ['.kkk.', '.www.', '.wWw.', '.www.', 'kkkkk'],
  colors: { k: V2_TOKENS.ink, w: '#E9DDBF', W: '#A9967A' },
};

/** 초소·성주성(내 외부 영토) — outpost-art.ts 와 같은 도트. */
const OUTPOST_P: Pattern = { rows: [...OUTPOST_ROWS], colors: OUTPOST_COLORS };
const LORD_CASTLE_P: Pattern = { rows: [...LORD_CASTLE_ROWS], colors: OUTPOST_COLORS };

/** 초소 칸 → 초소 레벨(내 초소와 다른 세력 초소, 짓는 중인 Lv.0 은 빼고). */
export function outpostLevels(state: GameState): Map<number, number> {
  const out = new Map<number, number>();
  for (const h of state.holdings ?? []) {
    if (state.tiles[h.index]?.owner !== state.playerId) continue;
    const level = h.buildings.find((b) => b.id === 'outpost')?.level ?? 0;
    if (level > 0) out.set(h.index, level);
  }
  // 다른 세력(AI) 초소·성주성
  for (const f of state.factions) {
    for (const o of f.outposts ?? []) {
      if (o.level > 0 && state.tiles[o.index]?.owner === f.id) out.set(o.index, o.level);
    }
  }
  return out;
}

/**
 * 내 외부 영토 칸 → 다 지은 자원 건물 id(농장·벌목장·채석장, 레벨 1 이상, 칸 번호 순).
 * 월드맵에서 그 칸에 건물 그림(`sprites/v2/holding/<id>.png`)을 앉힌다. 짓는 중(Lv.0)은 건설 현장이 대신 보인다.
 */
export function holdingResourceBuildings(state: GameState): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const h of state.holdings ?? []) {
    if (state.tiles[h.index]?.owner !== state.playerId) continue;
    const ids = h.buildings
      .filter((b) => b.level > 0 && HOLDING_IMAGE_IDS.includes(b.id))
      .sort((a, b) => a.cell - b.cell)
      .map((b) => b.id);
    if (ids.length > 0) out.set(h.index, ids);
  }
  return out;
}

const MOUNTAIN_COLORS = { L: '#E6CDA2', D: '#C7A77D', m: '#CDB089', n: '#A98B66', r: '#F3E2C2', k: '#8A6C4E' };
const STONE_COLORS = { L: '#D4D0C8', D: '#A8A39A', m: '#BDB8AE', n: '#8C877E', r: '#F2EFE8', k: '#6E6A62' };

/** 여러 봉우리가 겹친 큰 바위산(약 3칸 폭). `flip`이면 좌우를 뒤집는다. */
function buildMountain(peaks: [number, number, number][], w: number, h: number, colors: Record<string, string> = MOUNTAIN_COLORS): Pattern {
  const g = new Grid(w, h);
  for (const [cx, tall, half] of peaks) {
    for (let y = h - tall; y < h; y += 1) {
      const t = (y - (h - tall)) / tall;
      const hw = Math.max(0, Math.round(half * t));
      for (let x = cx - hw; x <= cx + hw; x += 1) {
        const lit = x < cx;
        // 기슭 쪽은 한 단계 어둡게(봉우리 아래가 그늘)
        const low = y > h - tall * 0.35 && (x + y) % 2 === 0;
        g.set(x, y, lit ? (low ? 'm' : 'L') : low ? 'n' : 'D');
      }
      if (y < h - tall * 0.55) g.set(cx, y, 'r');
    }
  }
  return g.outline().pattern(colors);
}
const MOUNTAIN_A = buildMountain(
  [
    [26, 20, 12],
    [14, 26, 14],
    [33, 11, 7],
    [7, 13, 7],
    [20, 9, 6],
  ],
  41,
  28,
);
const MOUNTAIN_B = buildMountain(
  [
    [13, 18, 11],
    [26, 24, 13],
    [6, 10, 6],
    [34, 13, 6],
  ],
  41,
  28,
);

/** 거점 성(약 2칸 폭): 연녹색 성벽 안에 푸른 기와 2층 전각, 오른쪽 위 세력 깃발. */
function buildPalace(): Pattern {
  const g = new Grid(34, 38);
  // 성벽과 안뜰
  g.rect(2, 14, 31, 37, 'g');
  g.rect(4, 16, 29, 37, 's');
  g.rect(2, 14, 31, 14, 'G');
  for (let x = 2; x <= 31; x += 3) g.set(x, 13, 'g');
  // 성문
  g.rect(14, 33, 19, 37, 'b');
  g.rect(15, 34, 18, 37, 'd');
  // 아래층 전각
  g.rect(8, 24, 25, 32, 'w');
  g.rect(8, 32, 25, 32, 'W');
  for (const x of [9, 12, 21, 24]) g.rect(x, 25, x, 31, 'b');
  g.rect(14, 26, 19, 31, 'b');
  g.rect(15, 27, 18, 31, 'y');
  g.trap(17, 18, 23, 9, 13, 'R');
  g.trap(17, 18, 18, 9, 9, 'r');
  g.trap(17, 23, 23, 13, 13, 'q');
  // 위층 전각
  g.rect(11, 12, 22, 17, 'w');
  for (const x of [12, 15, 18, 21]) g.rect(x, 13, x, 16, 'b');
  g.trap(17, 5, 11, 4, 10, 'R');
  g.trap(17, 5, 5, 4, 4, 'r');
  g.trap(17, 11, 11, 10, 10, 'q');
  g.rect(15, 3, 18, 4, 'q');
  // 깃발
  g.rect(29, 1, 29, 13, 'p');
  g.rect(30, 1, 33, 4, 'F');
  return g.outline().pattern({
    g: '#B7C89A',
    G: '#8FA676',
    s: '#EFE6CC',
    w: '#F4EBD2',
    W: '#CFC3A3',
    b: '#6E4A34',
    d: '#C0392B',
    y: '#E8B84A',
    R: '#6F9AAA',
    r: '#A6CAD3',
    q: '#4C7180',
    p: '#5A3E2E',
    F: '#C0392B',
    k: OUTLINE,
  });
}
const PALACE = buildPalace();


const spriteCache = new Map<Pattern, HTMLCanvasElement | null>();

/** 도트 하나 = 1px 인 작은 캔버스로 한 번만 그려 두고, 확대해서 찍는다(칸 수백 개를 매 프레임 fillRect 하지 않게). */
function spriteCanvas(p: Pattern): HTMLCanvasElement | null {
  if (spriteCache.has(p)) return spriteCache.get(p) ?? null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
    const c = canvas?.getContext('2d') ?? null;
    if (!canvas || !c) canvas = null;
    else {
      canvas.width = p.rows[0].length;
      canvas.height = p.rows.length;
      p.rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x += 1) {
          const col = p.colors[row[x]];
          if (!col) continue;
          c.fillStyle = col;
          c.fillRect(x, y, 1, 1);
        }
      });
    }
  } catch {
    canvas = null;
  }
  spriteCache.set(p, canvas);
  return canvas;
}

/** 스프라이트를 아래 가운데(cx, bottom) 기준으로 도트 크기 unit 으로 찍는다. */
function drawPattern(ctx: CanvasRenderingContext2D, p: Pattern, cx: number, bottom: number, unit: number, flip = false): void {
  const h = p.rows.length;
  const w = p.rows[0].length;
  const x0 = Math.round(cx - (w * unit) / 2);
  const y0 = Math.round(bottom - h * unit);
  const sprite = spriteCanvas(p);
  if (sprite && typeof ctx.drawImage === 'function') {
    // 뒤집을 때만 save/restore(변환 행렬). 안 뒤집으면 보간 끄기만 잠깐 바꾼다 — 화면당 수백 번이라 save/restore 를 아낀다(M6 ⑤).
    if (flip) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.translate(x0 + Math.round(w * unit), y0);
      ctx.scale(-1, 1);
      ctx.drawImage(sprite, 0, 0, Math.round(w * unit), Math.round(h * unit));
      ctx.restore();
      return;
    }
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sprite, x0, y0, Math.round(w * unit), Math.round(h * unit));
    ctx.imageSmoothingEnabled = smoothing;
    return;
  }
  const u = Math.max(1, Math.ceil(unit));
  for (let ry = 0; ry < h; ry += 1) {
    const row = p.rows[ry];
    for (let rx = 0; rx < w; rx += 1) {
      const c = p.colors[row[flip ? w - 1 - rx : rx]];
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(x0 + Math.floor(rx * unit), y0 + Math.floor(ry * unit), u, u);
    }
  }
}

/** 벼 한 포기: 가는 잎 다발 위로 금빛 이삭이 고개를 숙인다(오른쪽으로 휨, 왼쪽에 작은 이삭). */
const RICE: Pattern = {
  rows: [
    '....yy.......',
    '...yYYy......',
    '..g.yYYy.....',
    '..g..yYYy....',
    '.g.g...YYy...',
    '.g.g....Yy...',
    'g..g.g...y...',
    '...g.g.......',
    '.y.ggg.g.....',
    'yYgggg.g..g..',
    'Y..gGg.g.g...',
    '..gggGggg....',
    '.g.gGGGg.....',
    '...gGGGg.....',
    '....GGG......',
  ],
  colors: { y: '#F4CE5A', Y: '#CD9628', g: '#7EAA4E', G: '#4E7E34' },
};
/** 작은 돌산(약 1칸) · 큰 돌산(약 1.6칸): 회색 바위 봉우리. */
const STONE_HILL_S = buildMountain(
  [
    [9, 13, 8],
    [15, 9, 5],
  ],
  21,
  14,
  STONE_COLORS,
);
const STONE_HILL_L = buildMountain(
  [
    [10, 16, 9],
    [19, 20, 10],
    [27, 12, 6],
  ],
  33,
  21,
  STONE_COLORS,
);

export type PlotArt = 'rice' | 'paddy' | 'tree' | 'treeGold' | 'log' | 'pile' | 'pebbles' | 'hillS' | 'hillL' | 'ore';
/** 자원지 그림 배치 한 조각: 칸 가운데 기준 가로 dx·바닥 dy(칸 비율), 크기 scale(칸 폭 비율). */
export interface PlotPiece {
  art: PlotArt;
  dx: number;
  dy: number;
  scale: number;
}

/**
 * 자원지 종류·레벨(1~5) → 그림 배치. 레벨이 오를수록 크고 많아진다.
 * - 식량: 벼 포기가 1→6포기로 늘고 커진다. 3레벨부터 논 바탕.
 * - 석재: 1 돌무더기 · 2 큰 돌무더기 · 3 작은 돌산 · 4~5 큰 돌산(5는 돌무더기 추가).
 * - 목재: 나무가 1→6그루로 늘고 커진다. 4레벨부터 통나무 더미.
 * - 철광: 광석 무더기가 커진다.
 * 스펙의 레벨이 1~3뿐이어도 그대로 그리고, 4~5가 생기면 같은 표로 그린다.
 */
export function plotLayout(kind: string, level: number): PlotPiece[] {
  const lv = Math.max(1, Math.min(5, Math.round(level) || 1));
  const spots: [number, number][] = [
    [0, 0.82],
    [-0.22, 0.62],
    [0.22, 0.66],
    [-0.24, 0.92],
    [0.24, 0.94],
    [0, 0.5],
  ];
  if (kind === 'crop') {
    const count = [1, 2, 3, 5, 6][lv - 1];
    const size = 0.46 + lv * 0.06;
    const out: PlotPiece[] = lv >= 3 ? [{ art: 'paddy', dx: 0, dy: 0.96, scale: 0.62 + lv * 0.06 }] : [];
    const order = [5, 1, 2, 0, 3, 4];
    for (let i = 0; i < count; i += 1) {
      const [dx, dy] = spots[count === 1 ? 0 : order[i]];
      out.push({ art: 'rice', dx: dx * (0.8 + lv * 0.08), dy, scale: size });
    }
    return out.sort((a, b) => (a.art === 'paddy' ? -1 : b.art === 'paddy' ? 1 : a.dy - b.dy));
  }
  if (kind === 'stone') {
    if (lv === 1) return [{ art: 'pile', dx: 0, dy: 0.8, scale: 0.42 }];
    if (lv === 2)
      return [
        { art: 'pebbles', dx: -0.22, dy: 0.62, scale: 0.36 },
        { art: 'pile', dx: 0.06, dy: 0.86, scale: 0.6 },
      ];
    if (lv === 3) return [{ art: 'hillS', dx: 0, dy: 0.92, scale: 0.92 }];
    if (lv === 4) return [{ art: 'hillL', dx: 0, dy: 0.96, scale: 1.3 }];
    return [
      { art: 'hillL', dx: -0.06, dy: 0.9, scale: 1.55 },
      { art: 'pile', dx: 0.34, dy: 0.98, scale: 0.46 },
    ];
  }
  if (kind === 'wood') {
    const count = [1, 2, 3, 4, 6][lv - 1];
    const size = 0.42 + lv * 0.05;
    const out: PlotPiece[] = [];
    const order = [5, 1, 2, 0, 3, 4];
    for (let i = 0; i < count; i += 1) {
      const [dx, dy] = spots[count === 1 ? 0 : order[i]];
      out.push({ art: i % 3 === 1 ? 'treeGold' : 'tree', dx: dx * (0.9 + lv * 0.08), dy, scale: size });
    }
    if (lv >= 4) out.push({ art: 'log', dx: 0.3, dy: 0.98, scale: 0.34 + (lv - 4) * 0.08 });
    return out.sort((a, b) => a.dy - b.dy);
  }
  if (kind === 'iron') return [{ art: 'ore', dx: 0, dy: 0.82, scale: 0.36 + lv * 0.1 }];
  return [];
}

const PLOT_ART: Record<Exclude<PlotArt, 'paddy'>, Pattern> = {
  rice: RICE,
  tree: TREE,
  treeGold: TREE_GOLD,
  log: LOG,
  pile: ROCKPILE,
  pebbles: PEBBLES,
  hillS: STONE_HILL_S,
  hillL: STONE_HILL_L,
  ore: ORE,
};

/** 논: 물 고인 초록 바탕 + 두렁. */
function drawPaddy(ctx: CanvasRenderingContext2D, cx: number, bottom: number, w: number): void {
  const h = w * 0.62;
  const x = Math.round(cx - w / 2);
  const y = Math.round(bottom - h);
  ctx.fillStyle = '#B58A3E';
  ctx.fillRect(x - 1, y - 1, Math.round(w) + 2, Math.round(h) + 2);
  ctx.fillStyle = '#8FB86A';
  ctx.fillRect(x, y, Math.round(w), Math.round(h));
  ctx.fillStyle = '#A9D0C4';
  for (let i = 1; i < 4; i += 1) ctx.fillRect(x + 1, Math.round(y + (h * i) / 4), Math.round(w) - 2, 1);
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

/** 이름표: 건물 위 어두운 알약(왼쪽 흰 네모 아이콘 + 이름). icon 'home' = 빨간 지붕 집, 'den' = 해골. */
function drawPlate(ctx: CanvasRenderingContext2D, name: string, cx: number, bottom: number, icon: 'home' | 'den', roof: string): void {
  ctx.font = "700 10px 'Noto Sans KR', system-ui, sans-serif";
  const text = name.length > 9 ? `${name.slice(0, 9)}…` : name;
  const w = Math.ceil((ctx.measureText?.(text).width ?? text.length * 7) + 26);
  const h = 17;
  const x = Math.round(cx - w / 2);
  const y = Math.round(bottom - h);
  ctx.fillStyle = 'rgba(52, 40, 32, 0.82)';
  roundRect(ctx, x, y, w, h, 4);
  ctx.fill();
  ctx.fillStyle = '#FFFFF7';
  ctx.fillRect(x + 2, y + 2, 13, 13);
  if (icon === 'home') {
    ctx.fillStyle = roof;
    ctx.fillRect(x + 5, y + 4, 7, 2);
    ctx.fillRect(x + 4, y + 6, 9, 2);
    ctx.fillStyle = '#F4EBD2';
    ctx.fillRect(x + 5, y + 8, 7, 5);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x + 5, y + 12, 7, 1);
    ctx.fillRect(x + 8, y + 10, 1, 2);
  } else {
    ctx.fillStyle = '#E0703A';
    ctx.fillRect(x + 3, y + 3, 11, 11);
    ctx.fillStyle = '#F2EBDC';
    ctx.fillRect(x + 5, y + 5, 7, 6);
    ctx.fillStyle = '#3A2A22';
    ctx.fillRect(x + 6, y + 7, 2, 2);
    ctx.fillRect(x + 9, y + 7, 2, 2);
  }
  ctx.fillStyle = '#FFFFF7';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 19, y + h / 2 + 0.5);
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

// ── 거점 성 그림(사용자 제공 그림을 도트 격자로 다듬은 PNG, 크기별) ──
const CAPITAL_SIZES = [40, 56, 72, 96] as const;
const capitalImages = new Map<number, HTMLImageElement | null>();
let artReady: (() => void) | null = null;

function capitalImage(size: number): HTMLImageElement | null {
  if (capitalImages.has(size)) {
    const img = capitalImages.get(size) ?? null;
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }
  if (typeof Image === 'undefined') {
    capitalImages.set(size, null);
    return null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.addEventListener('load', () => artReady?.());
  img.addEventListener('error', () => capitalImages.set(size, null));
  img.src = `sprites/v2/capital-${size}.png`;
  capitalImages.set(size, img);
  return null;
}

// ── 외부 영토 자원 건물 그림(농장·벌목장·채석장 PNG) ──
const holdingImages = new Map<string, HTMLImageElement | null>();

function holdingImage(id: string): HTMLImageElement | null {
  if (holdingImages.has(id)) {
    const img = holdingImages.get(id) ?? null;
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }
  const url = holdingImageUrl(id);
  if (!url || typeof Image === 'undefined') {
    holdingImages.set(id, null);
    return null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.addEventListener('load', () => artReady?.());
  img.addEventListener('error', () => holdingImages.set(id, null));
  img.src = url;
  holdingImages.set(id, img);
  return null;
}

/**
 * 거점이 아닌 건물(초소·성주성·농장·벌목장·채석장)은 월드맵에서 딱 1칸 안에 그 칸을 채워 그린다.
 * 한 칸에 건물이 하나면 칸을 꽉 채우고, 둘이면 좌우 반씩, 셋·넷이면 2×2 로 나눠 채운다(넷까지).
 * dx = 칸 가운데 기준 가로 오프셋, dy = 칸 위 기준 바닥선, size = 폭(모두 칸 크기 비율).
 */
export function holdingBuildingSlots(count: number): { dx: number; dy: number; size: number }[] {
  if (count <= 0) return [];
  if (count === 1) return [{ dx: 0, dy: 0.97, size: 0.94 }];
  if (count === 2)
    return [
      { dx: -0.245, dy: 0.74, size: 0.48 },
      { dx: 0.245, dy: 0.74, size: 0.48 },
    ];
  const cells = [
    { dx: -0.245, dy: 0.49, size: 0.47 },
    { dx: 0.245, dy: 0.49, size: 0.47 },
    { dx: -0.245, dy: 0.98, size: 0.47 },
    { dx: 0.245, dy: 0.98, size: 0.47 },
  ];
  return cells.slice(0, Math.min(4, count));
}

/**
 * 화면 폭 targetCss(px)에 가장 가까운, 기기 픽셀 기준 정수 배율로 찍을 수 있는 그림을 고른다
 * (줄여도 도트가 뭉개지지 않게 한 도트 = 정확히 k 기기 픽셀).
 */
export function pickIntegerScale(targetDevice: number, widths: readonly number[]): { index: number; k: number } | null {
  let best: { index: number; k: number; err: number } | null = null;
  widths.forEach((w, index) => {
    for (let k = 1; k <= 8; k += 1) {
      const err = Math.abs(w * k - targetDevice);
      if (!best || err < best.err) best = { index, k, err };
    }
  });
  return best ? { index: (best as { index: number }).index, k: (best as { k: number }).k } : null;
}

function capitalFit(targetCss: number, dpr: number): { img: HTMLImageElement; w: number; h: number } | null {
  const loaded = CAPITAL_SIZES.map((size) => capitalImage(size));
  const ready = loaded.map((img, i) => (img ? i : -1)).filter((i) => i >= 0);
  if (ready.length === 0) return null;
  const pick = pickIntegerScale(
    targetCss * dpr,
    ready.map((i) => loaded[i]!.naturalWidth),
  );
  if (!pick) return null;
  const img = loaded[ready[pick.index]]!;
  return { img, w: (img.naturalWidth * pick.k) / dpr, h: (img.naturalHeight * pick.k) / dpr };
}

/** 거점이 모서리인 2×2 같은 세력 땅을 찾는다(없으면 거점 칸 하나). */
export function capitalSquare(state: GameState, tile: Tile, owner: string, mapW: number, mapH: number): { x: number; y: number; size: 1 | 2 } {
  const own = (x: number, y: number) => x >= 0 && y >= 0 && x < mapW && y < mapH && state.tiles[y * mapW + x]?.owner === owner;
  for (const [dx, dy] of [
    [0, 0],
    [-1, 0],
    [0, -1],
    [-1, -1],
  ]) {
    const x = tile.x + dx;
    const y = tile.y + dy;
    if (own(x, y) && own(x + 1, y) && own(x, y + 1) && own(x + 1, y + 1)) return { x, y, size: 2 };
  }
  return { x: tile.x, y: tile.y, size: 1 };
}

/** 성 오른쪽 위 세력 깃발. */
function drawFlag(ctx: CanvasRenderingContext2D, x: number, top: number, s: number, color: string): void {
  const h = Math.max(10, s * 0.55);
  const fw = Math.max(7, s * 0.32);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(Math.round(x), Math.round(top - h * 0.5), 2, Math.round(h));
  ctx.fillRect(Math.round(x + 1), Math.round(top - h * 0.5) - 1, Math.round(fw) + 2, Math.round(fw * 0.7) + 2);
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x + 2), Math.round(top - h * 0.5), Math.round(fw), Math.round(fw * 0.7));
}

type Sprite = { bottom: number; draw: () => void };

function solidRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.fillRect(x, y, w, h);
}

/** 긴 변을 따라 4등분해 1·3번째 조각만 칠한 점선 막대 */
export function dashedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w >= h) {
    const d = w / 4;
    ctx.fillRect(x, y, d, h);
    ctx.fillRect(x + 2 * d, y, d, h);
  } else {
    const d = h / 4;
    ctx.fillRect(x, y, w, d);
    ctx.fillRect(x, y + 2 * d, w, d);
  }
}

/**
 * 바탕(땅 얼룩·호수·물가선)을 칠한다. 칸 소유와 상관없는 고정 그림이라 덩어리 캐시(groundChunk)가 이 함수로 미리 그린다.
 * corner 는 칸 (x, y) 의 왼쪽 위 화면 좌표다.
 */
function paintGround(
  ctx: CanvasRenderingContext2D,
  at: (x: number, y: number) => Tile | undefined,
  range: { x0: number; y0: number; x1: number; y1: number },
  s: number,
  seed: number,
  corner: (x: number, y: number) => { left: number; top: number },
): void {
  const detail = s >= DETAIL_MIN_PX;
  const isWater = (x: number, y: number) => {
    const t = at(x, y);
    return !t || t.terrain === 'water';
  };
  // 1) 바탕: 칸을 3×3으로 잘게 나눠 얼룩을 번지게 칠하고, 호수는 물가선과 잔물결
  const sub = s / GROUND_SUB;
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const tile = at(x, y);
      if (!tile) continue;
      const { left, top } = corner(x, y);
      if (tile.terrain === 'water') {
        const size = Math.ceil(s) + 1;
        ctx.fillStyle = V2_MAP.waterDeep;
        ctx.fillRect(Math.floor(left), Math.floor(top), size, size);
        if (!detail) continue;
        const r = hash(x, y, seed);
        const unit = s / 12;
        ctx.fillStyle = V2_MAP.waterLight;
        ctx.fillRect(left + s * (0.15 + r * 0.4), top + s * 0.3, unit * 3, unit);
        ctx.fillRect(left + s * (0.45 - r * 0.25), top + s * 0.68, unit * 2, unit);
        continue;
      }
      if (!detail) {
        ctx.fillStyle = groundColor(x, y, seed);
        ctx.fillRect(Math.floor(left), Math.floor(top), Math.ceil(s) + 1, Math.ceil(s) + 1);
        continue;
      }
      for (let j = 0; j < GROUND_SUB; j += 1)
        for (let i = 0; i < GROUND_SUB; i += 1) {
          ctx.fillStyle = groundColor(x + (i + 0.5) / GROUND_SUB - 0.5, y + (j + 0.5) / GROUND_SUB - 0.5, seed);
          ctx.fillRect(Math.floor(left + i * sub), Math.floor(top + j * sub), Math.ceil(sub) + 1, Math.ceil(sub) + 1);
        }
    }
  }
  // 물가: 땅과 닿은 변에 밝은 얕은 물 + 짙은 물가선
  if (detail) {
    const edge = Math.max(1.5, s * 0.06);
    const shallow = Math.max(2, s * 0.14);
    for (let y = range.y0; y <= range.y1; y += 1)
      for (let x = range.x0; x <= range.x1; x += 1) {
        if (!isWater(x, y) || !at(x, y)) continue;
        const { left, top } = corner(x, y);
        const sides: [boolean, number, number, number, number][] = [
          [!isWater(x, y - 1), left, top, s, 0],
          [!isWater(x, y + 1), left, top + s, s, 0],
          [!isWater(x - 1, y), left, top, 0, s],
          [!isWater(x + 1, y), left + s, top, 0, s],
        ];
        for (const [land, sx, sy, w, h] of sides) {
          if (!land) continue;
          const inward = h === 0 ? (sy === top ? 1 : -1) : sx === left ? 1 : -1;
          ctx.fillStyle = V2_MAP.waterLight;
          if (h === 0) ctx.fillRect(sx, inward > 0 ? sy : sy - shallow - edge, w, shallow + edge);
          else ctx.fillRect(inward > 0 ? sx : sx - shallow - edge, sy, shallow + edge, h);
          ctx.fillStyle = V2_MAP.edge;
          if (h === 0) ctx.fillRect(sx, inward > 0 ? sy : sy - edge, w, edge);
          else ctx.fillRect(inward > 0 ? sx : sx - edge, sy, edge, h);
        }
      }
  }

}

// ── 바탕 덩어리 캐시(M6 ⑤ 성능)
// 바탕은 칸마다 3×3 얼룩(fillStyle 9번 + fillRect 9번)이라 지도를 끌 때마다 다시 칠하면 화면당 수천 번이 된다.
// 같은 배율이 두 프레임 이어지면 8×8칸 덩어리를 화면 밖 캔버스에 한 번 칠해 두고, 다음부터는 덩어리마다 drawImage 1번으로 끝낸다.
// 핀치 중처럼 배율이 매 프레임 바뀌면 캐시를 만들지 않고 직접 칠한다(만들자마자 버리게 되므로).
export const GROUND_CHUNK = 8;
const GROUND_CACHE_MAX = 192;
type ChunkCanvas = { width: number; height: number; getContext(id: '2d'): CanvasRenderingContext2D | null };
let groundCanvasFactory: (w: number, h: number) => ChunkCanvas | null = (w, h) => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d') ? c : null;
};
const groundCache = new Map<string, ChunkCanvas>();
let groundScale = -1;
let groundKey = '';

/** 테스트용: 화면 밖 캔버스 만드는 함수를 바꾸고 캐시를 비운다. */
export function setGroundCanvasFactory(factory: (w: number, h: number) => ChunkCanvas | null): void {
  groundCanvasFactory = factory;
  resetGroundCache();
}

export function resetGroundCache(): void {
  groundCache.clear();
  groundScale = -1;
  groundKey = '';
}

export function groundCacheSize(): number {
  return groundCache.size;
}

/** 캐시로 바탕을 그렸으면 true. false 면 부르는 쪽이 직접 칠한다. */
function drawGroundCached(
  ctx: CanvasRenderingContext2D,
  at: (x: number, y: number) => Tile | undefined,
  range: { x0: number; y0: number; x1: number; y1: number },
  s: number,
  seed: number,
  camera: Camera,
  viewport: Viewport,
  tilePx: number,
): boolean {
  if (typeof ctx.drawImage !== 'function') return false;
  // 다른 대전(시드·지도)이면 비운다.
  const key = `${seed}:${at(0, 0)?.terrain ?? ''}`;
  if (key !== groundKey) {
    groundCache.clear();
    groundKey = key;
  }
  const scale = Math.round(s * 1000) / 1000;
  if (scale !== groundScale) {
    groundCache.clear();
    groundScale = scale;
    return false;
  }
  const n = GROUND_CHUNK;
  const size = Math.ceil(n * s) + 1;
  const cx0 = Math.floor(range.x0 / n);
  const cy0 = Math.floor(range.y0 / n);
  const cx1 = Math.floor(range.x1 / n);
  const cy1 = Math.floor(range.y1 / n);
  const prevSmoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  for (let cy = cy0; cy <= cy1; cy += 1)
    for (let cx = cx0; cx <= cx1; cx += 1) {
      const id = `${cx},${cy}`;
      let chunk = groundCache.get(id);
      if (!chunk) {
        const made = groundCanvasFactory(size, size);
        const c = made?.getContext('2d');
        if (!made || !c) {
          ctx.imageSmoothingEnabled = prevSmoothing;
          return false;
        }
        const X0 = cx * n;
        const Y0 = cy * n;
        c.fillStyle = GROUND[0];
        c.fillRect(0, 0, size, size);
        paintGround(c, at, { x0: X0, y0: Y0, x1: X0 + n - 1, y1: Y0 + n - 1 }, s, seed, (x, y) => ({ left: (x - X0) * s, top: (y - Y0) * s }));
        if (groundCache.size >= GROUND_CACHE_MAX) groundCache.delete(groundCache.keys().next().value as string);
        groundCache.set(id, made);
        chunk = made;
      }
      const p = tileToScreen(cx * n, cy * n, camera, viewport, tilePx);
      ctx.drawImage(chunk as unknown as CanvasImageSource, Math.round(p.x - s / 2), Math.round(p.y - s / 2));
    }
  ctx.imageSmoothingEnabled = prevSmoothing;
  return true;
}

export function renderWorld(ctx: CanvasRenderingContext2D, state: GameState, opts: WorldRenderOptions): void {
  const { camera, viewport, tilePx, mapW, mapH } = opts;
  const s = tilePx * camera.zoom;
  ctx.fillStyle = GROUND[0];
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  const range = visibleTileRange(camera, viewport, tilePx, mapW, mapH);
  const at = (x: number, y: number): Tile | undefined => (x < 0 || y < 0 || x >= mapW || y >= mapH ? undefined : state.tiles[y * mapW + x]);
  const capitals = new Map(state.factions.filter((f) => f.capital >= 0).map((f) => [f.capital, f]));
  const detail = s >= DETAIL_MIN_PX;
  const seed = state.seed | 0;
  const corner = (x: number, y: number) => {
    const p = tileToScreen(x, y, camera, viewport, tilePx);
    return { cx: p.x, cy: p.y, left: p.x - s / 2, top: p.y - s / 2 };
  };

  // 1) 바탕: 고정 그림이라 같은 배율이면 8×8칸 덩어리 그림을 재사용한다(성능, M6 ⑤).
  if (!drawGroundCached(ctx, at, range, s, seed, camera, viewport, tilePx)) paintGround(ctx, at, range, s, seed, corner);

  const sides = sideColors();
  // 2) 영토: 안쪽은 밝은 노랑으로 칠하고, 바깥 경계에만 한 줄(내 땅 초록, 동맹 파랑, 남의 땅 빨강)
  const allied = new Set(Object.values(state.diplomacy?.relations ?? {}).filter((r) => r.allied).map((r) => r.factionId));
  const claimed = (x: number, y: number): string | null => {
    const t = at(x, y);
    if (!t) return null;
    return t.owner ?? null;
  };
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const key = claimed(x, y);
      if (!key) continue;
      const { left, top } = corner(x, y);
      ctx.fillStyle = V2_MAP.landFill;
      ctx.fillRect(left, top, s, s);
      if (detail) {
        // 안쪽 칠에 성긴 도트 결(캡처의 디더 느낌)
        ctx.fillStyle = '#E7C76B';
        const d = s / 8;
        for (let k = 0; k < 4; k += 1) {
          const r = hash(x * 4 + k, y, seed + 21);
          ctx.fillRect(left + r * (s - d), top + hash(x, y * 4 + k, seed + 22) * (s - d), d, d * 0.6);
        }
      }
    }
  }
  for (let y = range.y0; y <= range.y1; y += 1) {
    for (let x = range.x0; x <= range.x1; x += 1) {
      const key = claimed(x, y);
      if (!key) continue;
      const { left, top } = corner(x, y);
      const enemy = key !== state.playerId && !allied.has(key);
      const color = key === state.playerId ? sides.mine : allied.has(key) ? sides.ally : sides.enemy;
      const bw = Math.max(1.5, s * 0.055);
      ctx.fillStyle = color;
      // 색약 안전: 남의 땅 경계는 점선(칸 변을 4등분해 2칸만 칠한다) — 색 말고도 편이 구별된다.
      const edge = enemy && sides.enemyDashed ? dashedRect : solidRect;
      if (claimed(x, y - 1) !== key) edge(ctx, left - bw / 2, top - bw / 2, s + bw, bw);
      if (claimed(x, y + 1) !== key) edge(ctx, left - bw / 2, top + s - bw / 2, s + bw, bw);
      if (claimed(x - 1, y) !== key) edge(ctx, left - bw / 2, top - bw / 2, bw, s + bw);
      if (claimed(x + 1, y) !== key) edge(ctx, left + s - bw / 2, top - bw / 2, bw, s + bw);
    }
  }

  // 3) 지형 장식·건물: 화면 밖 두 칸까지 모아 아래쪽(앞)부터 늦게 그린다
  const sprites: Sprite[] = [];
  const push = (p: Pattern, cx: number, bottom: number, unit: number, flip = false) =>
    sprites.push({ bottom, draw: () => drawPattern(ctx, p, cx, bottom, unit, flip) });
  const pad = 2;
  const x0 = Math.max(0, range.x0 - pad);
  const x1 = Math.min(mapW - 1, range.x1 + pad);
  const y0 = Math.max(0, range.y0 - pad);
  const y1 = Math.min(mapH - 1, range.y1 + pad + 1);
  const small = s / 16;
  const posts = outpostLevels(state);
  const resourceBlds = holdingResourceBuildings(state);
  if (opts.onArtReady) artReady = opts.onArtReady;
  // 짓는 중인 칸은 건설 현장(행군 캔버스, 칸 크기)이 대신 차지한다.
  const building = new Set(constructionSites(state).map((c) => c.index));
  const buildingSprites: Sprite[] = [];
  const pushImage = (id: string, x: number, bottom: number, w: number) => {
    const img = holdingImage(id);
    if (!img) return;
    buildingSprites.push({
      bottom,
      draw: () => {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, Math.round(x - w / 2), Math.round(bottom - w), Math.round(w), Math.round(w));
        ctx.restore();
      },
    });
  };
  const castleAt = specs.territory.outpost.lordCastle.level;
  const plotDpr = typeof ctx.getTransform === 'function' ? ctx.getTransform().a || 1 : 1;
  if (detail) {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const tile = at(x, y);
        if (!tile || tile.terrain === 'water' || capitals.has(tile.index)) continue;
        const { cx, left, top } = corner(x, y);
        const r = hash(x, y, seed + 3);
        const r2 = hash(x, y, seed + 4);
        // 짓는 중인 칸은 비워 둔다(건설 현장이 행군 캔버스에서 칸을 채운다).
        if (building.has(tile.index)) continue;
        // 초소·성주성·자원 건물: 1칸 안에 칸을 채워 그린다(여럿이면 나눠 채움).
        const post = posts.get(tile.index);
        const items: string[] = [...(post === undefined ? [] : [post >= castleAt ? 'castle' : 'outpost']), ...(resourceBlds.get(tile.index) ?? [])];
        if (items.length > 0) {
          const slots = holdingBuildingSlots(items.length);
          slots.forEach((slot, i) => {
            const id = items[i];
            const x = cx + s * slot.dx;
            const bottom = top + s * slot.dy;
            const w = s * slot.size;
            const pattern = id === 'castle' ? LORD_CASTLE_P : id === 'outpost' ? OUTPOST_P : null;
            if (pattern) buildingSprites.push({ bottom, draw: () => drawPattern(ctx, pattern, x, bottom, w / pattern.rows[0].length) });
            else pushImage(id, x, bottom, w);
          });
          continue;
        }
        if (tile.structure) {
          push(TOWER, cx, top + s * 0.85, s / 10);
          continue;
        }
        if (tile.plot) {
          const { kind, level } = tile.plot;
          sprites.push({ bottom: top + s * 0.96, draw: () => drawPlot(ctx, kind, level, cx, top, s, plotDpr) });
          continue;
        }
        if (tile.owner) {
          // 영토 안은 거의 비우고 건초만 가끔
          if (r < 0.08) push(HAY, left + s * (0.3 + r2 * 0.4), top + s * 0.8, small * 1.2);
          continue;
        }
        if (tile.terrain === 'forest') {
          // 숲: 잡음으로 무리를 지어 1~3그루(빈 땅도 남긴다)
          const dense = smooth(x, y, seed + 5, 2.2) * 0.8 + r * 0.2;
          const n = dense > 0.7 ? 3 : dense > 0.6 ? 2 : dense > 0.5 ? 1 : 0;
          for (let k = 0; k < n; k += 1) {
            const jx = hash(x * 3 + k, y, seed + 6);
            const jy = hash(x, y * 3 + k, seed + 7);
            const kind = hash(x + k, y - k, seed + 8);
            const tree = kind < 0.12 ? PINE : kind < 0.4 ? TREE_GOLD : kind < 0.55 ? TREE_RUST : TREE;
            push(tree, left + s * (0.2 + jx * 0.6), top + s * (0.45 + jy * 0.5), small * (0.9 + jx * 0.25));
          }
          if (n === 0 && r2 < 0.12) push(BUSH, left + s * (0.25 + r * 0.5), top + s * 0.75, small);
        } else if (tile.terrain === 'hill') {
          if (r < 0.14) push(PEBBLES, left + s * (0.25 + r2 * 0.5), top + s * (0.5 + r * 1.5), small * 1.1);
          else if (r < 0.2) push(ROCKPILE, cx, top + s * 0.8, small * 1.2);
          else if (r < 0.26) push(BUSH, left + s * (0.25 + r2 * 0.5), top + s * 0.7, small);
          else if (r < 0.3) push(TREE_GOLD, left + s * (0.3 + r2 * 0.4), top + s * 0.85, small);
        } else if (tile.terrain === 'mountain') {
          // 산 칸은 3×3 묶음마다 큰 바위산 하나 + 기슭에 나무
          const bx = Math.floor(x / 3);
          const by = Math.floor(y / 3);
          const start = Math.floor(hash(bx, by, seed + 9) * 9);
          let anchor = -1;
          for (let k = 0; k < 9 && anchor < 0; k += 1) {
            const o = (start + k) % 9;
            const t = at(bx * 3 + (o % 3), by * 3 + Math.floor(o / 3));
            if (t?.terrain === 'mountain') anchor = t.index;
          }
          if (anchor === tile.index) {
            const flip = r2 < 0.5;
            push(r < 0.5 ? MOUNTAIN_A : MOUNTAIN_B, cx, top + s * 1.0, (s * 2.7) / 41, flip);
          } else if (r < 0.35) {
            push(r < 0.12 ? PINE : r < 0.24 ? TREE : TREE_RUST, left + s * (0.2 + r2 * 0.6), top + s * (0.6 + r * 0.8), small);
          }
        } else if (r < 0.035) push(HAY, left + s * (0.3 + r2 * 0.4), top + s * 0.75, small * 1.2);
        else if (r < 0.09) push(PEBBLES, left + s * (0.25 + r2 * 0.5), top + s * 0.7, small);
        else if (r < 0.13) push(BUSH, left + s * (0.25 + r2 * 0.5), top + s * 0.72, small);
        else if (r < 0.145) push(TREE, left + s * (0.3 + r2 * 0.4), top + s * 0.85, small);
      }
    }
  }
  // 거점 성: 시작 2×2 영지가 있으면 그 네 칸 가운데에 앉히고, 없으면 거점 칸에 맞춘다. 이름표·깃발로 세력 구분.
  const dpr = typeof ctx.getTransform === 'function' ? ctx.getTransform().a || 1 : 1;
  for (const [index, capital] of capitals) {
    const tile = state.tiles[index];
    if (!tile || tile.x < x0 - 1 || tile.x > x1 + 1 || tile.y < y0 - 1 || tile.y > y1 + 1) continue;
    const sq = capitalSquare(state, tile, capital.id, mapW, mapH);
    const c = corner(sq.x + (sq.size - 1) / 2, sq.y + (sq.size - 1) / 2);
    const cx = c.cx;
    const bottom = c.cy + (s * sq.size) / 2 - s * 0.04;
    const fit = capitalFit(s * (sq.size === 2 ? 1.95 : 1.3), dpr);
    const mine = capital.id === state.playerId;
    sprites.push({
      bottom,
      draw: () => {
        if (!detail) {
          ctx.fillStyle = capital.color;
          ctx.fillRect(cx - s * 0.3, bottom - s * 0.8, s * 0.6, s * 0.6);
          return;
        }
        let artTop: number;
        if (fit) {
          const left = Math.round((cx - fit.w / 2) * dpr) / dpr;
          artTop = Math.round((bottom - fit.h) * dpr) / dpr;
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(fit.img, left, artTop, fit.w, fit.h);
          ctx.restore();
        } else {
          const unit = (s * 1.82) / 34;
          drawPattern(ctx, { rows: PALACE.rows, colors: { ...PALACE.colors, F: capital.color } }, cx, bottom, unit);
          artTop = bottom - 38 * unit;
        }
        const w = fit ? fit.w : s * 1.82;
        drawFlag(ctx, cx + w * 0.36, artTop + w * 0.02, s, capital.color);
        drawPlate(ctx, opts.label?.(capital.name) ?? capital.name, cx, artTop + 4, 'home', mine ? '#C0392B' : capital.color);
      },
    });
  }
  sprites.sort((a, b) => a.bottom - b.bottom);
  for (const sp of sprites) sp.draw();
  // 거점 밖 건물은 자기 칸 하나를 온전히 차지한다: 이웃 칸 장식(산·나무)이 넘어와도 그 위에 다시 그린다.
  buildingSprites.sort((a, b) => a.bottom - b.bottom);
  for (const sp of buildingSprites) sp.draw();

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

  // 5) 선택 칸 코너 하이라이트. 자원지를 지키는 짐승은 지도에 늘 그리지 않고, 고른 칸에만 그 위에 띄운다.
  const sel = opts.selected !== null ? state.tiles[opts.selected] : undefined;
  if (sel) {
    const p = tileToScreen(sel.x, sel.y, camera, viewport, tilePx);
    const wild = detail ? (sel.beast ? (landArmySummary(state, sel.index)?.lead.name ?? sel.beast.name) : state.phase === 'playing' ? tileGuards(state, sel.index)?.name : null) : null;
    if (wild) {
      const art = monsterPattern(wild);
      drawPattern(ctx, art, p.x, p.y + s * 0.42, (s * 0.92) / art.rows[0].length);
    }
    // 거점이면 2×2 전체를 한 칸처럼 감싼다(대표 요청 2026-12-26: 거점 4칸 = 1칸).
    const capOwner = state.factions.find((f) => f.capital === sel.index && sel.owner === f.id);
    const sq = capOwner ? capitalSquare(state, sel, capOwner.id, mapW, mapH) : { x: sel.x, y: sel.y, size: 1 as const };
    const c = sq.size > 1 ? tileToScreen(sq.x + 0.5, sq.y + 0.5, camera, viewport, tilePx) : p;
    const side = s * sq.size;
    const lw = Math.max(2, Math.round(s * 0.09));
    ctx.strokeStyle = V2_MAP.select;
    ctx.lineWidth = lw;
    ctx.strokeRect(c.x - side / 2 + lw / 2 + 1, c.y - side / 2 + lw / 2 + 1, side - lw - 2, side - lw - 2);
    const rects = cornerBrackets(c.x - side / 2, c.y - side / 2, side);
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
    const cap = capitals.get(team.index);
    let cx = p.x;
    let base = p.y - s / 2;
    if (cap) {
      // 거점은 성 그림 가운데, 이름표 바로 아래부터 쌓는다.
      const sq = capitalSquare(state, tile, cap.id, mapW, mapH);
      const c = tileToScreen(sq.x + (sq.size - 1) / 2, sq.y + (sq.size - 1) / 2, camera, viewport, tilePx);
      cx = c.x;
      base = c.y - (s * sq.size) / 2 + s * 0.95;
    }
    drawBubble(ctx, team.label, cx + (k % 2 === 0 ? 0 : s * 0.3), base + k * 18);
  }
}

// ── 행군: 초록 점선 + 이동 타이머 (공동 공격 동맹 군대는 파란색) ──

export interface MarchLine {
  id: number;
  /** 지금 위치(타일 좌표, 소수) */
  pos: { x: number; y: number };
  /** 아직 지나지 않은 경유 칸(마지막 = 도착 칸) */
  ahead: { x: number; y: number }[];
  timer: string;
  /** 'ally' = 공동 공격으로 가는 동맹 군대(파란색). 없으면 내 군대(초록). */
  tone?: 'own' | 'ally';
  /** 출발 칸 → … → 지금 위치(지나온 길). 있으면 그 길을 따라 병사 대열을 그린다. */
  trail?: ColumnPoint[];
  /** 대열 병력(줄 수를 정한다). 0·없음이면 대열 없이 선두 표식만. */
  troops?: number;
  /** 도착 칸에서 싸운다(공격·점령·공동 공격): 도착 표시 대신 칼·도끼가 맞부딪친다. */
  battle?: boolean;
}

/** 대열 투구(5×4): 위가 둥근 투구 + 검은 테두리. c = 몸색, C = 밝은 줄. */
const HELMET_ROWS = ['.kkk.', 'kCcCk', 'kcccc', 'kkkkk'];

function helmetColors(tone: MarchLine['tone']): { c: string; C: string } {
  return tone === 'ally' ? { c: '#5d9be0', C: '#a9d1ff' } : { c: '#8fcf3e', C: '#d7f27a' };
}

function drawHelmet(ctx: CanvasRenderingContext2D, x: number, y: number, u: number, colors: { c: string; C: string }): void {
  const x0 = Math.round(x - (5 * u) / 2);
  const y0 = Math.round(y - 4 * u);
  HELMET_ROWS.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx += 1) {
      const ch = row[rx];
      if (ch === '.') continue;
      ctx.fillStyle = ch === 'k' ? V2_TOKENS.ink : ch === 'C' ? colors.C : colors.c;
      ctx.fillRect(x0 + rx * u, y0 + ry * u, Math.ceil(u), Math.ceil(u));
    }
  });
}

/** 행군 선·표식 색: 내 군대 초록, 동맹 군대 파랑(동맹 땅 테두리와 같은 색). */
export function marchColor(tone: MarchLine['tone']): string {
  const c = sideColors();
  return tone === 'ally' ? c.ally : c.march;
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
    const color = marchColor(m.tone);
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
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
    // 도착 칸 표시
    const goal = scr(end.x, end.y);
    if (m.battle) drawClash(ctx, goal.x, goal.y, tilePx * camera.zoom * 0.62, opts.timeMs);
    else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(goal.x, goal.y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 병사 대열: 지나온 길을 따라 투구 줄이 이어 걷는다(뒤쪽 줄부터 그려 앞줄이 위에 온다).
    let lead: ColumnPoint | null = null;
    if (m.trail && m.trail.length > 0 && (m.troops ?? 0) > 0) {
      const col = marchColumn(m.trail, m.ahead, m.troops ?? 0, opts.timeMs);
      lead = col.dir;
      const u = Math.max(1, (tilePx * camera.zoom) / 30);
      const hc = helmetColors(m.tone);
      const sorted = [...col.soldiers].sort((a, b) => a.y - b.y);
      for (const sd of sorted) {
        const p = scr(sd.x, sd.y);
        drawHelmet(ctx, p.x, p.y + u * 2 - sd.lift * u, u, hc);
      }
    }
    // 행군 부대 표식(선두)
    ctx.fillStyle = color;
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
    // 대열이 있으면 줄을 가리지 않게 진행 방향 쪽(앞)에 띄운다.
    if (lead && lead.y > 0.3) drawTimer(ctx, m.timer, here.x, here.y + 11, color);
    else if (lead) drawTimer(ctx, m.timer, here.x + (Math.abs(lead.x) > 0.7 ? lead.x * 30 : 0), here.y - 29, color);
    else drawTimer(ctx, m.timer, here.x, here.y + 11, color);
  }
}

/** 위탁 경로(찍는 중·실행 중): 순서 번호를 단 지점과 그 사이 점선. */
export interface RouteLine {
  /** 첫 지점으로 이어지는 출발 칸(실행 중이면 행군 선이 대신한다) */
  from: { x: number; y: number } | null;
  points: { x: number; y: number; no: number; label?: string; bad?: boolean }[];
}

const ROUTE_COLOR = '#C4691A';

export function renderRoutes(ctx: CanvasRenderingContext2D, routes: readonly RouteLine[], opts: { camera: Camera; viewport: Viewport; tilePx: number }): void {
  const scr = (p: { x: number; y: number }) => tileToScreen(p.x, p.y, opts.camera, opts.viewport, opts.tilePx);
  for (const route of routes) {
    const spots = route.points.map(scr);
    const line = route.from ? [scr(route.from), ...spots] : spots;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash?.([3, 7]);
    ctx.beginPath();
    line.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = ROUTE_COLOR;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
    const placed: { x: number; y: number; w: number }[] = [];
    route.points.forEach((point, i) => {
      const p = spots[i];
      ctx.fillStyle = point.bad ? '#A1282F' : ROUTE_COLOR;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = "800 13px 'Noto Sans KR', system-ui, sans-serif";
      ctx.fillText(String(point.no), p.x, p.y + 0.5);
      if (!point.label) return;
      ctx.font = "700 11px 'Noto Sans KR', system-ui, sans-serif";
      const w = Math.ceil((ctx.measureText?.(point.label).width ?? point.label.length * 11) + 10);
      // 이웃 지점 글자와 겹치면 번호 위쪽에 적는다.
      const hit = (y: number) => placed.some((o) => Math.abs(o.x - p.x) < (o.w + w) / 2 && Math.abs(o.y - y) < 18);
      const top = hit(p.y + 14) ? p.y - 31 : p.y + 14;
      placed.push({ x: p.x, y: top, w });
      ctx.fillStyle = V2_TOKENS.paper;
      ctx.strokeStyle = point.bad ? '#A1282F' : ROUTE_COLOR;
      roundRect(ctx, Math.round(p.x - w / 2), top, w, 17, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = V2_TOKENS.ink;
      ctx.fillText(point.label, p.x, top + 9);
    });
  }
}

function drawTimer(ctx: CanvasRenderingContext2D, text: string, cx: number, top: number, color: string = V2_TOKENS.green): void {
  ctx.font = "700 11px 'Noto Sans KR', system-ui, sans-serif";
  const label = `⏱ ${text}`;
  const w = Math.ceil((ctx.measureText?.(label).width ?? label.length * 7) + 12);
  const h = 18;
  const x = Math.round(cx - w / 2);
  ctx.fillStyle = V2_TOKENS.paper;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  roundRect(ctx, x, top, w, h, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = V2_TOKENS.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, top + h / 2 + 0.5);
}

/** 자원지 그림 조각을 (cx, top) 칸에 바로 그린다. */
function drawPlotPieces(ctx: CanvasRenderingContext2D, kind: string, level: number, cx: number, top: number, s: number): void {
  for (const piece of plotLayout(kind, level)) {
    const bottom = top + s * piece.dy;
    const px = cx + s * piece.dx;
    if (piece.art === 'paddy') {
      drawPaddy(ctx, px, bottom, s * piece.scale);
      continue;
    }
    const art = PLOT_ART[piece.art];
    drawPattern(ctx, art, px, bottom, (s * piece.scale) / art.rows[0].length, piece.art === 'rice' && piece.dx < 0);
  }
}

/** 합친 자원지 그림의 여백(칸 비율): 큰 돌산이 칸 밖으로 넘치는 만큼 왼쪽·위로 남긴다. */
const PLOT_PAD_X = 0.5;
const PLOT_PAD_TOP = 0.75;
const plotSprites = new Map<string, HTMLCanvasElement | null>();
let plotSpriteScale = '';

/**
 * 종류·레벨별 자원지 그림 한 장(칸 2×2 크기, 기기 픽셀 해상도). 원작 비율 지도는 화면의 80%가 자원지라
 * 조각(최대 7개)을 칸마다 찍지 않고 합쳐 둔 그림을 한 번만 찍는다. 배율이 바뀌면 다시 만든다.
 */
function plotSprite(kind: string, level: number, s: number, dpr: number): HTMLCanvasElement | null {
  const scaleKey = `${s}:${dpr}`;
  if (scaleKey !== plotSpriteScale) {
    plotSprites.clear();
    plotSpriteScale = scaleKey;
  }
  const key = `${kind}:${level}`;
  if (plotSprites.has(key)) return plotSprites.get(key) ?? null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
    const c = canvas?.getContext('2d') ?? null;
    if (!canvas || !c) canvas = null;
    else {
      canvas.width = Math.ceil(s * 2 * dpr);
      canvas.height = Math.ceil(s * 2 * dpr);
      c.scale(dpr, dpr);
      drawPlotPieces(c, kind, level, s * (PLOT_PAD_X + 0.5), s * PLOT_PAD_TOP, s);
    }
  } catch {
    canvas = null;
  }
  plotSprites.set(key, canvas);
  return canvas;
}

function drawPlot(ctx: CanvasRenderingContext2D, kind: string, level: number, cx: number, top: number, s: number, dpr: number): void {
  const sprite = plotSprite(kind, level, s, dpr);
  if (!sprite || typeof ctx.drawImage !== 'function') {
    drawPlotPieces(ctx, kind, level, cx, top, s);
    return;
  }
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  // 기기 픽셀에 맞춰 놓아야 도트가 뭉개지지 않는다.
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  ctx.drawImage(sprite, snap(cx - s * (PLOT_PAD_X + 0.5)), snap(top - s * PLOT_PAD_TOP), sprite.width / dpr, sprite.height / dpr);
  ctx.imageSmoothingEnabled = smoothing;
}

/**
 * 자원지 작은 그림(생산량 정보 표 등): 월드맵과 같은 배치(plotLayout)·도트로 size×size 칸 하나를 그린다.
 * 칸 바닥은 영토 모래색 네모.
 */
export function drawPlotIcon(ctx: CanvasRenderingContext2D, kind: string, level: number, size: number): void {
  const s = size;
  ctx.clearRect(0, 0, s, s);
  ctx.imageSmoothingEnabled = false;
  const inset = Math.round(s * 0.06);
  ctx.fillStyle = '#B58A3E';
  ctx.fillRect(inset, inset + Math.round(s * 0.12), s - inset * 2, s - inset * 2 - Math.round(s * 0.12));
  ctx.fillStyle = '#EBD08A';
  ctx.fillRect(inset + 1, inset + Math.round(s * 0.12) + 1, s - inset * 2 - 2, s - inset * 2 - Math.round(s * 0.12) - 2);
  drawPlotPieces(ctx, kind, level, s / 2, 0, s);
}

// ── 건설 현장: 나무 상자 + 망치질 + 초록 남은 시간 ──

export function renderConstructionSites(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  sites: ConstructionSite[],
  opts: { camera: Camera; viewport: Viewport; tilePx: number; timeMs: number },
): void {
  const { camera, viewport } = opts;
  const tilePx = opts.tilePx * camera.zoom;
  for (const site of sites) {
    const tile = state.tiles[site.index];
    if (!tile) continue;
    const p = tileToScreen(tile.x, tile.y, camera, viewport, opts.tilePx);
    if (p.x < -tilePx || p.y < -tilePx || p.x > viewport.width + tilePx || p.y > viewport.height + tilePx) continue;
    // 건물 그림과 같은 크기: 칸 하나를 채운다(그 칸의 건물·자원지 그림은 짓는 동안 그리지 않는다).
    const size = tilePx * 0.94;
    drawConstructionSite(ctx, p.x, p.y + tilePx * 0.47, size, opts.timeMs + site.index * 97, site.timer);
  }
}
