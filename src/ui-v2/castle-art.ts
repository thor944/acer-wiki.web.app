/**
 * v2 영지 안(본성) 자체 도트 그림. 1 도트 = 프레임 2px(445px 폭 기준 화면 실측).
 *
 * - 성 한 장(성벽·탑·성문·풀 테두리·마당)을 통째로 그리고, 건물·빈 부지·배지는 그 위에 DOM 으로 얹는다.
 * - 크기·자리 상수(`CASTLE`)는 화면 배치(interior-view)와 테스트가 같이 쓴다.
 * 캡처에서 잘라 쓰지 않고 색만 재서 새로 그렸다.
 */
import { parsePixelArt, type PixelArt } from '../skins/assets/pixel';

const PAL: Record<string, string> = {
  k: '#4a3c31', // 외곽선
  L: '#eff3ce', // 밝은 성돌
  M: '#bdc39c', // 성돌
  D: '#84926b', // 성돌 그늘 선
  E: '#94a273', // 성벽 위 길
  F: '#a9b48a', // 성돌 중간
  n: '#292839', // 창·문 안
  b: '#946142', // 문틀
  g: '#9cbe5a', // 풀(짙음)
  h: '#adcb63', // 풀
  y: '#d6dbad', // 마당
  Y: '#ced39c', // 마당 얼룩
  t: '#5d9a3a', // 덤불 짙음
  T: '#86c24e', // 덤불
};

class Grid {
  readonly g: string[][];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.g = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'));
  }
  set(x: number, y: number, c: string): this {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.g[y][x] = c;
    return this;
  }
  rect(x: number, y: number, w: number, h: number, c: string): this {
    for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) this.set(i, j, c);
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(''));
  }
}

/** 성 그림의 도트 치수와 마당 격자(도트 단위). 화면 px = 도트 × `CASTLE.px`. */
export const CASTLE = {
  /** 도트 하나 = 프레임 px */
  px: 2,
  /** 성 전체(도트) */
  w: 131,
  h: 135,
  /** 마당(풀 테두리 안쪽까지 포함) — 건물 격자가 놓이는 자리 */
  yard: { x: 14, y: 18, w: 103, h: 100 },
  /** 성문(아래 가운데) */
  gate: { x: 56, y: 115, w: 19, h: 20 },
  /** 성 왼쪽 위 모서리의 프레임 좌표(445px 폭 기준) */
  frameLeft: 92,
} as const;

const TOWER_W = 16;
const TOWER_H = 20;

/** 가로 성벽 한 줄(15도트 높이): 바깥 성가퀴 · 성벽 위 길 · 안쪽 성가퀴 · 성벽 면. */
function wallH(p: Grid, x0: number, x1: number, y: number): void {
  for (let x = x0; x <= x1; x += 1) {
    const m = (x - x0) % 8 < 5;
    p.set(x, y, m ? 'k' : '.');
    p.set(x, y + 1, m ? 'L' : 'k');
    p.set(x, y + 2, m ? 'L' : 'M');
    p.set(x, y + 3, m ? 'F' : 'M');
    p.set(x, y + 4, 'M');
    p.set(x, y + 5, 'D');
    p.set(x, y + 6, 'E');
    p.set(x, y + 7, 'E');
    p.set(x, y + 8, m ? 'L' : 'E');
    p.set(x, y + 9, m ? 'L' : 'D');
    p.set(x, y + 10, m ? 'F' : 'M');
    for (let j = 11; j < 15; j += 1) p.set(x, y + j, 'M');
  }
}

/** 세로 성벽(12도트 폭): 외곽선 · 성가퀴 줄 · 길 · 성가퀴 줄 · 외곽선. */
function wallV(p: Grid, x: number, y0: number, y1: number): void {
  for (let y = y0; y <= y1; y += 1) {
    const m = (y - y0) % 8 < 5;
    const cols = ['k', m ? 'L' : 'M', m ? 'L' : 'F', 'D', 'E', 'E', 'E', 'E', 'D', m ? 'L' : 'F', m ? 'L' : 'M', 'k'];
    cols.forEach((c, i) => p.set(x + i, y, c));
  }
}

/** 탑 한 채(16×20): 지붕 위 성가퀴 고리 · 안쪽 길 · 앞 성가퀴 · 벽면 창. `door` 면 창 대신 성문. */
function tower(p: Grid, x: number, y: number, door = false, w = TOWER_W): void {
  const h = TOWER_H;
  p.rect(x, y + 1, w, h - 1, 'M');
  // 꼭대기 외곽선(성가퀴 홈)
  for (let i = 1; i < w - 1; i += 1) p.set(x + i, y, (i - 1) % 5 === 4 ? '.' : 'k');
  for (let i = 1; i < w - 1; i += 1) if ((i - 1) % 5 === 4) p.set(x + i, y + 1, 'k');
  for (let j = 1; j < h; j += 1) {
    p.set(x, y + j, 'k');
    p.set(x + w - 1, y + j, 'k');
  }
  // 성가퀴 고리
  p.rect(x + 1, y + 2, w - 2, 1, 'L');
  for (let i = 1; i < w - 1; i += 1) if ((i - 1) % 5 !== 4) p.set(x + i, y + 1, 'L');
  p.rect(x + 1, y + 3, w - 2, 8, 'L');
  p.rect(x + 3, y + 3, w - 6, 6, 'D');
  p.rect(x + 4, y + 4, w - 8, 4, 'E');
  p.rect(x + 3, y + 9, w - 6, 1, 'F');
  // 앞 성가퀴
  for (let i = 1; i < w - 1; i += 1) p.set(x + i, y + 10, (i - 1) % 5 === 4 ? 'F' : 'L');
  p.rect(x + 1, y + 11, w - 2, 1, 'F');
  if (door) {
    const dx = x + Math.floor(w / 2) - 3;
    p.rect(dx, y + 13, 6, h - 13, 'b');
    p.rect(dx + 1, y + 14, 4, h - 14, 'n');
  } else {
    const wx = x + Math.floor(w / 2) - 2;
    p.rect(wx, y + 13, 4, 2, 'n');
  }
  p.rect(x, y + h - 1, w, 1, 'k');
}

/** 풀 덤불 한 포기(모서리 장식). */
function bush(p: Grid, x: number, y: number): void {
  p.rect(x + 1, y, 3, 1, 'T').rect(x, y + 1, 5, 2, 'T').rect(x + 1, y + 3, 3, 1, 't');
  p.set(x + 3, y + 1, 't').set(x + 4, y + 2, 't');
}

/** 성 한 장(131×135 도트). */
export function castleRows(): string[] {
  const { w: W, h: H, yard: Y } = CASTLE;
  const p = new Grid(W, H);
  // 마당 + 풀 테두리(바깥 1줄 짙은 풀, 안쪽 3줄 풀)
  p.rect(Y.x, Y.y - 2, Y.w, Y.h + 2, 'g');
  p.rect(Y.x + 1, Y.y - 1, Y.w - 2, Y.h, 'h');
  p.rect(Y.x + 4, Y.y + 2, Y.w - 8, Y.h - 6, 'y');
  // 모서리 둥글게
  for (const [cx, cy] of [
    [Y.x + 4, Y.y + 2],
    [Y.x + Y.w - 5, Y.y + 2],
    [Y.x + 4, Y.y + Y.h - 5],
    [Y.x + Y.w - 5, Y.y + Y.h - 5],
  ] as const) p.set(cx, cy, 'h');
  // 마당 얼룩(흙빛 점)
  for (const [sx, sy] of [
    [30, 40],
    [86, 48],
    [52, 78],
    [96, 90],
    [24, 96],
    [70, 104],
  ] as const) p.rect(sx, sy, 3, 1, 'Y').rect(sx + 1, sy + 1, 2, 1, 'Y');
  // 성벽
  wallH(p, TOWER_W - 1, W - TOWER_W, 3);
  wallH(p, TOWER_W - 1, W - TOWER_W, H - 17);
  p.rect(TOWER_W - 1, H - 17 + 15, W - 2 * TOWER_W + 2, 2, 'M');
  p.rect(TOWER_W - 1, H - 1, W - 2 * TOWER_W + 2, 1, 'k');
  wallV(p, 2, TOWER_H - 2, H - TOWER_H);
  wallV(p, W - 14, TOWER_H - 2, H - TOWER_H);
  // 모서리 덤불
  bush(p, Y.x + 1, Y.y - 1);
  bush(p, Y.x + Y.w - 6, Y.y - 1);
  bush(p, Y.x + 1, Y.y + Y.h - 5);
  bush(p, Y.x + Y.w - 6, Y.y + Y.h - 5);
  // 탑: 네 모서리 · 좌우 가운데 · 위 가운데 · 성문
  const midY = Math.round((H - TOWER_H) / 2);
  tower(p, 0, 0);
  tower(p, W - TOWER_W, 0);
  tower(p, 0, midY);
  tower(p, W - TOWER_W, midY);
  tower(p, Math.round((W - TOWER_W) / 2), 0);
  tower(p, 0, H - TOWER_H);
  tower(p, W - TOWER_W, H - TOWER_H);
  tower(p, CASTLE.gate.x, CASTLE.gate.y, true, CASTLE.gate.w);
  return p.rows();
}

let castleCache: PixelArt | null = null;
export function castleArt(): PixelArt {
  castleCache ??= parsePixelArt(castleRows(), PAL);
  return castleCache;
}

/** 빈 부지(16×17): 밝은 노란 판석 넷. */
export const LOT_ROWS = [
  '..cccccccccccc..',
  '.cpppppcpppppppc',
  'cppPpppcppPppppc',
  'cpppppccpppppppc',
  'cpppppcccccccccc',
  'cpPpppcppppppPpc',
  'cppppcpppppppppc',
  'cccccpppppPppppc',
  'cpppcpppppppppcc',
  'cpPpcpppppppppcc',
  'cpppcccccccccccc',
  'cppppppPpcppppPc',
  'cpppppppppcppppc',
  'cpPppppppppcpppc',
  'cpppppppppppcppc',
  '.cppppppppppcpc.',
  '..cccccccccccc..',
] as const;

export const LOT_ART: PixelArt = parsePixelArt(LOT_ROWS, { c: '#e7d77b', p: '#f7f3b5', P: '#efe69c' });

/** 건설 중 비계(16×15): 흰 천으로 덮은 집 + 푸른 꼭지 + 나무 다리. */
export const SCAFFOLD_ROWS = [
  '.......kk.......',
  '......kbbk......',
  '...kkkkbbkkkk...',
  '..kwwwwwwwwwwk..',
  '.kwwwwwwwwwwwwk.',
  'kwwwwwwwwwwwwwlk',
  'kwwwwwwwwwwwwwlk',
  'kwlwwwwwwwwwwwlk',
  'kwlwwwwwwwwwwwlk',
  'kwllwwwwwwwwwllk',
  '.kllllllllllllk.',
  '..kkkkkkkkkkkk..',
  '..kNk......kNk..',
  '..kNk......kNk..',
  '..kkk......kkk..',
] as const;

export const SCAFFOLD_ART: PixelArt = parsePixelArt(SCAFFOLD_ROWS, { k: '#4a3c31', w: '#f4f1ea', l: '#d8d2c4', b: '#8cb6bd', N: '#946142' });

/** 레벨 방패 배지(9×10): 흰 바탕 + 검은 외곽선 + 아래 뾰족. */
export const TAG_ROWS = [
  'kkkkkkkkk',
  'kwwwwwwwk',
  'kwwwwwwwk',
  'kwwwwwwwk',
  'kwwwwwwwk',
  'kwwwwwwwk',
  'kllllllk.',
  '.kkwwwkk.',
  '...kwk...',
  '....k....',
] as const;

export const TAG_ART: PixelArt = parsePixelArt(TAG_ROWS, { k: '#1c1816', w: '#ffffff', l: '#d6d3d0' });
