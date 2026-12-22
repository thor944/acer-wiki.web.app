/**
 * v2 건물 도트(자체 제작, 20×20 도트) — `building-images.ts` 의 사용자 제공 이미지가 없거나 못 불러올 때 쓰는 대체 그림.
 *
 * 거점 성 그림(`public/sprites/v2/capital-*.png`)과 어울리게 짙은 청회색 기와 · 붉은 기둥 · 단청 초록 ·
 * 회백 벽 · 초가를 쓰고, 건물마다 용도가 보이는 모양(곳간·막사·대장간 굴뚝·봉수대 연기 …)으로 그렸다.
 * 캡처에서 잘라 쓰지 않았다.
 */
import { parsePixelArt, type PixelArt } from '../skins/assets/pixel';

export const BUILDING_ART_SIZE = 20;

const PAL: Record<string, string> = {
  k: '#2b2020', // 외곽선
  R: '#2f3e52', // 기와 짙음
  r: '#45597a', // 기와
  q: '#7a93b0', // 기와 밝은 선(용마루·처마)
  T: '#c9a45a', // 초가
  t: '#9c7a3a', // 초가 그늘
  U: '#e6c983', // 초가 밝음
  W: '#efe6cf', // 회벽
  w: '#cdbf9f', // 회벽 그늘
  P: '#b03c2e', // 붉은 기둥
  p: '#74241c', // 짙은 빨강
  G: '#3f8f7a', // 단청 초록
  g: '#7cc2a8', // 단청 밝음
  B: '#8a5a34', // 나무
  b: '#5e3b20', // 짙은 나무
  L: '#c08a52', // 밝은 나무
  S: '#d3cab3', // 돌
  s: '#a39a84', // 돌 그늘
  Y: '#f0c24f', // 노랑·금
  y: '#c8902c', // 짙은 노랑
  F: '#f06a2a', // 불
  f: '#ffd25a', // 불 밝음
  N: '#2a2a3a', // 문 안
  M: '#a9b2bb', // 쇠
  m: '#5f6770', // 짙은 쇠
  C: '#c8402f', // 붉은 천
  c: '#f6f1e6', // 흰 천
  V: '#5aa043', // 잎
  v: '#3a7a2e', // 짙은 잎
  X: '#62b0cf', // 물·푸른 천
  x: '#2f6f8f', // 짙은 푸른 천
  o: '#8c8c8c', // 연기
  O: '#c4c4c4', // 연기 밝음
  h: '#7a4a2a', // 말
  H: '#a86a3a', // 말 밝음
};

class Grid {
  readonly g: string[][];
  constructor(readonly w = BUILDING_ART_SIZE, readonly h = BUILDING_ART_SIZE) {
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
  box(x: number, y: number, w: number, h: number, fill: string, line = 'k'): this {
    this.rect(x, y, w, h, line);
    if (w > 2 && h > 2) this.rect(x + 1, y + 1, w - 2, h - 2, fill);
    return this;
  }
  stamp(rows: readonly string[], x: number, y: number): this {
    rows.forEach((row, j) => [...row].forEach((c, i) => c !== '.' && this.set(x + i, y + j, c)));
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(''));
  }
}

/** 기와지붕(앞에서 본 팔작): 용마루 · 기왓골 줄무늬 · 밝은 처마 · 들린 추녀. */
function tileRoof(p: Grid, x: number, y: number, w: number, h: number, tone: { a?: string; b?: string; hi?: string } = {}): void {
  const a = tone.a ?? 'R';
  const b = tone.b ?? 'r';
  const hi = tone.hi ?? 'q';
  for (let j = 0; j < h; j += 1) {
    const inset = Math.max(0, 2 - j);
    const l = x + inset;
    const r = x + w - 1 - inset;
    for (let i = l; i <= r; i += 1) p.set(i, y + j, (i - x) % 2 === 0 ? a : b);
    p.set(l, y + j, 'k');
    p.set(r, y + j, 'k');
  }
  p.rect(x + 2, y, w - 4, 1, 'k');
  p.rect(x + 2, y + 1, w - 4, 1, hi);
  p.rect(x + 1, y + h - 1, w - 2, 1, hi);
  p.rect(x + 1, y + h, w - 2, 1, 'k');
  // 들린 추녀
  p.set(x, y + h - 2, 'k').set(x + w - 1, y + h - 2, 'k').set(x - 1, y + h - 3, 'k').set(x + w, y + h - 3, 'k');
  p.set(x, y + h - 1, 'k').set(x + w - 1, y + h - 1, 'k');
}

/** 초가지붕: 둥근 볏짚 더미 + 새끼줄. */
function thatchRoof(p: Grid, x: number, y: number, w: number, h: number): void {
  for (let j = 0; j < h; j += 1) {
    const inset = j === 0 ? 3 : j === 1 ? 1 : 0;
    const l = x + inset;
    const r = x + w - 1 - inset;
    for (let i = l; i <= r; i += 1) p.set(i, y + j, j === h - 1 ? 't' : (i + j) % 3 === 0 ? 'U' : 'T');
    p.set(l, y + j, 'k');
    p.set(r, y + j, 'k');
  }
  p.rect(x + 3, y - 1, w - 6, 1, 'k');
  for (let i = x + 2; i < x + w - 2; i += 3) p.set(i, y + Math.floor(h / 2), 't');
  p.rect(x, y + h, w, 1, 'k');
}

/** 벽체: 회벽 + 붉은 기둥(양끝·가운데) + 아래 기단. */
function body(p: Grid, x: number, y: number, w: number, h: number, opts: { pillars?: number[]; wall?: string } = {}): void {
  p.box(x, y, w, h, opts.wall ?? 'W');
  p.rect(x + 1, y + 1, w - 2, 1, 'w');
  for (const px of opts.pillars ?? [x + 1, x + w - 2]) p.rect(px, y + 1, 1, h - 2, 'P');
  p.rect(x - 1, y + h - 1, w + 2, 1, 'k');
  p.rect(x, y + h - 2, w, 1, 's');
}

function door(p: Grid, x: number, y: number, w = 4, h = 4, fill = 'N'): void {
  p.box(x, y, w, h + 1, fill);
  p.rect(x + 1, y + 1, w - 2, 1, 'b');
}

/** 기단(돌 받침). */
function plinth(p: Grid, x: number, y: number, w: number): void {
  p.rect(x, y, w, 2, 'S');
  p.rect(x, y + 1, w, 1, 's');
  p.rect(x, y + 2, w, 1, 'k');
  p.set(x - 1, y, 'k').set(x - 1, y + 1, 'k').set(x + w, y, 'k').set(x + w, y + 1, 'k');
}

function flag(p: Grid, x: number, y: number, color = 'C', len = 4): void {
  p.rect(x, y, 1, 8, 'b');
  p.rect(x + 1, y, len, 3, color);
  p.rect(x + 1, y + 3, len - 1, 1, color);
  p.set(x, y - 1, 'Y');
}

function smoke(p: Grid, x: number, y: number): void {
  p.stamp(['.oO.', 'oOOo', '.oo.', '..O.', '.Oo.'], x, y);
}

// ── 건물별 ──

function barn(): Grid {
  // 식량 창고: 다리 위 둥근 초가 곳간 + 볏섬
  const p = new Grid();
  thatchRoof(p, 2, 3, 16, 6);
  p.box(4, 9, 12, 5, 'L');
  for (let i = 6; i < 15; i += 3) p.rect(i, 10, 1, 3, 'B');
  p.box(8, 10, 4, 4, 'b');
  p.rect(9, 11, 2, 2, 'Y');
  for (const lx of [4, 8, 11, 15]) p.rect(lx, 14, 1, 3, 'b');
  p.rect(3, 17, 14, 1, 'k');
  // 볏섬
  p.stamp(['.kkk.', 'kYyYk', 'kyYyk', '.kkk.'], 0, 14);
  p.stamp(['.kkk.', 'kYyYk', 'kyYyk', '.kkk.'], 15, 15);
  return p;
}

function warehouse(): Grid {
  // 창고: 기와 곳집 + 큰 두짝 문 + 통나무·돌 더미
  const p = new Grid();
  tileRoof(p, 2, 2, 16, 6);
  body(p, 3, 9, 14, 8, { pillars: [4, 15] });
  p.box(7, 11, 6, 6, 'B');
  p.rect(10, 12, 1, 5, 'b');
  p.set(9, 14, 'Y').set(11, 14, 'Y');
  plinth(p, 2, 16, 16);
  p.stamp(['.kkk', 'kLLk', 'kBLk', 'kkkk'], 0, 15);
  p.stamp(['.kk.', 'kSsk', 'ksSk', 'kkkk'], 16, 15);
  return p;
}

function barracks(): Grid {
  // 군영: 흰 바탕 붉은 줄 군막 둘 + 깃발 + 창 거치대
  const p = new Grid();
  p.stamp(
    [
      '.......kk.......',
      '......kCCk......',
      '.....kcCCck.....',
      '....kccCCcck....',
      '...kcccCCccck...',
      '..kCccccccccCk..',
      '.kcCcccCCcccCck.',
      'kccCccCNNCcccCck',
      'kccCccNNNNccCcck',
      'kccCccNNNNccCcck',
      'kkkkkkkkkkkkkkkk',
    ],
    2,
    7,
  );
  flag(p, 9, 0, 'C', 4);
  for (const sx of [0, 18]) {
    p.rect(sx, 7, 1, 10, 'b');
    p.set(sx, 6, 'M').set(sx, 5, 'M');
  }
  p.rect(0, 17, 20, 1, 'k');
  return p;
}

function stable(): Grid {
  // 마방: 초가 마구간 + 칸막이 + 내다보는 말 + 건초 · 물통
  const p = new Grid();
  thatchRoof(p, 1, 2, 18, 5);
  p.box(2, 7, 16, 10, 'L');
  p.rect(3, 8, 14, 5, 'b');
  for (const px of [2, 10, 17]) p.rect(px, 7, 1, 10, 'B');
  p.rect(3, 13, 14, 1, 'k').rect(3, 14, 14, 2, 'L').rect(3, 15, 14, 1, 'B');
  // 말 머리(옆모습)
  p.stamp(['...kk...', '..kHk...', '.kHHHkk.', 'kHHkHHHk', 'kHHHHHHk', '.kkhHHHk', '...khHHk', '...khhHk', '...khHk.'], 3, 6);
  p.stamp(['.kk..', 'kHk..', 'kHHk.', 'kHkHk', 'kHHHk', '.khHk', '.khhk'], 11, 7);
  p.stamp(['.kkkk.', 'kUTUTk', 'kTUTUk', 'kkkkkk'], 0, 15);
  p.stamp(['kkkk', 'kXXk', 'kkkk'], 16, 16);
  return p;
}

function smithy(): Grid {
  // 대장간: 굴뚝 연기 · 화덕 불빛 · 모루
  const p = new Grid();
  p.rect(14, 3, 3, 6, 's').rect(14, 3, 1, 6, 'k').rect(16, 3, 1, 6, 'k').rect(14, 3, 3, 1, 'k');
  smoke(p, 13, 0);
  thatchRoof(p, 1, 6, 15, 4);
  p.box(2, 10, 13, 6, 'w');
  p.box(4, 11, 6, 5, 'N');
  p.rect(5, 13, 4, 2, 'F').rect(6, 14, 2, 1, 'f');
  p.rect(1, 16, 18, 1, 'k');
  // 모루 + 망치
  p.stamp(['kkkkk.', 'kMMMMk', '.kmmk.', '.kmmk.', 'kkkkkk'], 13, 12);
  p.stamp(['kk', 'Mb', '.b'], 11, 11);
  return p;
}

function research(): Grid {
  // 연구소(서원): 기와집 + 현판 + 책더미 + 두루마리
  const p = new Grid();
  tileRoof(p, 1, 2, 18, 6);
  p.box(7, 2, 6, 3, 'Y');
  p.rect(8, 3, 4, 1, 'y');
  body(p, 3, 9, 14, 7, { pillars: [4, 9, 10, 15] });
  p.rect(5, 10, 4, 4, 'g').rect(11, 10, 4, 4, 'g');
  p.rect(5, 12, 4, 1, 'G').rect(11, 12, 4, 1, 'G');
  plinth(p, 2, 15, 16);
  // 책더미
  p.stamp(['kkkk', 'kXXk', 'kCCk', 'kYYk', 'kkkk'], 0, 13);
  p.stamp(['.kkk.', 'kcccy', '.kkk.'], 15, 17);
  return p;
}

function drill(): Grid {
  // 훈련장: 짚 허수아비 · 과녁 · 울타리
  const p = new Grid();
  // 울타리
  p.rect(0, 13, 20, 1, 'B').rect(0, 15, 20, 1, 'B');
  for (let i = 0; i < 20; i += 4) p.rect(i, 12, 1, 5, 'b');
  // 허수아비
  p.stamp(['..kkk..', '.kUTUk.', '.kTkTk.', '..kUk..', 'kkbkbkk', 'kTTTTTk', '.kTTTk.', '..kTk..', '..kbk..', '..kbk..', '..kbk..'], 2, 4);
  // 과녁
  p.stamp(['..kkkk..', '.kccccck', 'kcCCCCck', 'kcCYYCck', 'kcCYYCck', 'kcCCCCck', '.kccccck', '..kkkk..', '...kb...', '...kb...', '..kbbk..'], 11, 2);
  p.rect(0, 17, 20, 1, 'k');
  return p;
}

function heroHall(): Grid {
  // 영웅 전당(사당): 겹처마 기와 + 붉은 문 + 단청 + 돌계단
  const p = new Grid();
  tileRoof(p, 4, 0, 12, 4);
  p.rect(6, 5, 8, 1, 'G');
  tileRoof(p, 1, 5, 18, 5);
  p.rect(2, 11, 16, 1, 'G').rect(3, 11, 1, 1, 'g').rect(16, 11, 1, 1, 'g');
  body(p, 3, 12, 14, 5, { pillars: [4, 8, 11, 15] });
  p.rect(9, 13, 2, 3, 'p');
  p.rect(5, 13, 3, 3, 'P').rect(12, 13, 3, 3, 'P');
  plinth(p, 2, 16, 16);
  p.rect(8, 16, 4, 2, 'W').rect(8, 17, 4, 1, 's');
  return p;
}

function embassy(): Grid {
  // 대사관(객사): 기와집 + 양쪽 깃발(청·적)
  const p = new Grid();
  flag(p, 1, 2, 'X', 3);
  flag(p, 17, 2, 'C', 2);
  tileRoof(p, 3, 4, 14, 5);
  body(p, 4, 10, 12, 6, { pillars: [5, 14] });
  door(p, 8, 11, 4, 4, 'p');
  p.rect(9, 11, 2, 4, 'P');
  plinth(p, 3, 15, 14);
  return p;
}

function frontier(): Grid {
  // 국경 수비대: 돌 관문 + 문루 + 창 든 깃발
  const p = new Grid();
  tileRoof(p, 4, 1, 12, 4);
  body(p, 5, 6, 10, 3, { pillars: [6, 13] });
  p.box(0, 8, 20, 10, 'S');
  for (let i = 1; i < 19; i += 3) p.rect(i, 11, 2, 1, 's');
  for (let i = 2; i < 19; i += 3) p.rect(i, 14, 2, 1, 's');
  p.box(7, 11, 6, 7, 'N');
  p.rect(8, 11, 4, 1, 'k');
  p.set(7, 11, 'S').set(12, 11, 'S');
  for (let i = 0; i < 20; i += 3) p.set(i, 8, '.');
  return p;
}

function watchtower(): Grid {
  // 봉수대: 계단식 돌 축대 위 굴뚝 다섯, 가운데서 불·연기
  const p = new Grid();
  smoke(p, 8, 0);
  p.stamp(['.f.', 'fFf'], 9, 5);
  for (const cx of [1, 5, 9, 13, 16]) {
    p.box(cx, 7, 3, 4, 'S');
    p.rect(cx + 1, 7, 1, 1, cx === 9 ? 'F' : 'N');
  }
  p.box(0, 10, 20, 3, 'S');
  p.rect(1, 11, 18, 1, 'W');
  p.box(0, 12, 20, 6, 'S');
  for (let i = 1; i < 19; i += 4) p.rect(i, 14, 3, 1, 's');
  for (let i = 3; i < 19; i += 4) p.rect(i, 16, 3, 1, 's');
  p.box(8, 13, 4, 5, 'N');
  return p;
}

function factory(): Grid {
  // 공방: 초가 작업장 + 투석기 + 바퀴
  const p = new Grid();
  thatchRoof(p, 0, 5, 11, 4);
  p.box(1, 9, 9, 7, 'w');
  door(p, 3, 11, 4, 4);
  p.rect(0, 16, 20, 1, 'k');
  // 투석기
  p.stamp(['.....kk', '....kMk', '...kBk.', '..kBk..', '.kBk...', 'kBk....'], 12, 2);
  p.stamp(['kkkkkkkk', 'kLLLLLLk', 'kkBkkBkk', '.kbk.kbk'], 11, 8);
  p.stamp(['.kkk.', 'kbLbk', 'kLkLk', 'kbLbk', '.kkk.'], 10, 12);
  p.stamp(['.kkk.', 'kbLbk', 'kLkLk', 'kbLbk', '.kkk.'], 15, 12);
  return p;
}

function unionMarket(): Grid {
  // 연맹 시장: 줄무늬 차양 노점 + 물건
  const p = new Grid();
  for (let i = 1; i < 19; i += 1) for (let j = 4; j < 8; j += 1) p.set(i, j, Math.floor((i - 1) / 2) % 2 === 0 ? 'C' : 'c');
  p.rect(1, 3, 18, 1, 'k').rect(0, 4, 1, 4, 'k').rect(19, 4, 1, 4, 'k');
  for (let i = 1; i < 19; i += 2) p.set(i, 8, 'k');
  p.rect(2, 8, 1, 8, 'b').rect(17, 8, 1, 8, 'b');
  p.box(1, 12, 18, 5, 'L');
  p.rect(2, 13, 16, 1, 'B');
  // 물건: 항아리 · 보따리 · 과일
  p.stamp(['.kk.', 'kyyk', 'kYyk', '.kk.'], 3, 9);
  p.stamp(['.kkk.', 'kXXXk', 'kXxXk', 'kkkkk'], 8, 8);
  p.stamp(['.k.k.', 'kCkVk', 'kCCCk', '.kkk.'], 13, 9);
  p.rect(1, 17, 18, 1, 'k');
  return p;
}

function castleWall(): Grid {
  // 성벽: 성가퀴 + 문 (영지 성벽과 같은 청회 녹색)
  const p = new Grid();
  for (let i = 0; i < 20; i += 1) {
    const m = i % 5 < 3;
    p.set(i, 3, m ? 'k' : '.');
    p.set(i, 4, m ? 'a' : 'k');
  }
  p.box(0, 4, 20, 14, 'e');
  for (let i = 1; i < 19; i += 1) if (i % 5 < 3) p.set(i, 4, 'a');
  p.rect(1, 5, 18, 2, 'a');
  p.rect(1, 7, 18, 1, 'd');
  for (let i = 2; i < 18; i += 4) p.rect(i, 10, 3, 1, 'd');
  for (let i = 0; i < 18; i += 4) p.rect(i + 1, 13, 2, 1, 'd');
  p.box(7, 11, 6, 7, 'B');
  p.box(8, 12, 4, 6, 'N');
  return p;
}

function hospital(): Grid {
  // 병원(의원): 초가집 + 약초 깃발 + 약탕기 · 약초 바구니
  const p = new Grid();
  p.rect(16, 1, 1, 9, 'b');
  p.box(12, 1, 4, 4, 'c');
  p.rect(13, 2, 2, 2, 'V').set(14, 2, 'v');
  thatchRoof(p, 1, 5, 15, 4);
  body(p, 2, 9, 13, 7, { pillars: [3, 13], wall: 'W' });
  door(p, 6, 11, 4, 4);
  p.rect(4, 11, 1, 2, 'V').rect(11, 11, 1, 2, 'V');
  plinth(p, 1, 15, 15);
  // 약탕기(불)
  p.stamp(['.oO.', '.kk.', 'kmmk', 'kmmk', '.FF.'], 16, 11);
  // 약초 바구니
  p.stamp(['.VvV.', 'kVVvk', 'kLBLk', '.kkk.'], 15, 16);
  return p;
}

const WALL_PAL = { a: '#eff3ce', e: '#bdc39c', d: '#84926b' };

const BUILDERS: Record<string, () => Grid> = {
  barn,
  warehouse,
  barracks,
  stable,
  smithy,
  research,
  drill,
  heroHall,
  embassy,
  frontier,
  watchtower,
  factory,
  unionMarket,
  castleWall,
  hospital,
};

/** 그림이 있는 건물 id(거점은 성 그림을 쓴다). */
export const BUILDING_ART_IDS = Object.keys(BUILDERS);

export function buildingArtRows(id: string): string[] | null {
  const make = BUILDERS[id];
  return make ? make().rows() : null;
}

const cache = new Map<string, PixelArt>();

/** 건물 도트(없는 id 는 null). */
export function v2BuildingArt(id: string): PixelArt | null {
  const hit = cache.get(id);
  if (hit) return hit;
  const rows = buildingArtRows(id);
  if (!rows) return null;
  const art = parsePixelArt(rows, { ...PAL, ...WALL_PAL });
  cache.set(id, art);
  return art;
}
