import { parsePixelArt, type PixelArt } from '../assets/pixel';

/**
 * 영토 진입 화면용 픽셀 스프라이트(자체 제작).
 *
 * - 본성: 성벽 탑·성문·본청(겹지붕 전각)·화분 나무·마당 건물(지붕 색으로 분류)
 * - 외부 영토: 망루(영토 표식)·초소·목책·보급소·적 진영 천막
 * - 병사: 병과(창·방패·활·기병·병기)별 모습, 팀 색(T 밝은 / U 어두운)만 바꿔 아군·적군을 구분
 *
 * 문자 하나가 픽셀 하나(`.` 투명). 팔레트는 `PIXEL_PALETTE` + 아래 `SCENE_PALETTE`.
 */

export const SCENE_PALETTE: Record<string, string> = {
  f: '#f3c9a0', // 피부
  c: '#e6c27a', // 밀짚
  C: '#a8803c', // 짙은 밀짚
  q: '#d23a2e', // 붉은 깔개
  v: '#6c9cc4', // 기와(밝은 청)
  V: '#3d6489', // 기와(짙은 청)
  m: '#efe6c8', // 성돌 밝음
  M: '#cbbf9b', // 성돌 그늘
  T: '#3f73b5', // 팀 색(기본: 아군)
  U: '#264a78', // 팀 색 어두운
};

export const TEAM_COLORS = {
  ally: { T: '#3f73b5', U: '#264a78' },
  enemy: { T: '#c0473a', U: '#6e2a20' },
} as const;
export type Team = keyof typeof TEAM_COLORS;

/** 작은 픽셀 캔버스: 사각형 몇 개로 스프라이트를 짓는다(줄 길이 실수를 없애려고). */
class Px {
  private readonly g: string[][];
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
  /** 테두리(k) 있는 사각형 */
  box(x: number, y: number, w: number, h: number, fill: string, line = 'k'): this {
    this.rect(x, y, w, h, line);
    if (w > 2 && h > 2) this.rect(x + 1, y + 1, w - 2, h - 2, fill);
    return this;
  }
  /** 문자열 격자를 (x,y) 에 찍는다('.' 은 건너뜀). */
  stamp(rows: readonly string[], x = 0, y = 0): this {
    rows.forEach((row, j) => [...row].forEach((c, i) => c !== '.' && this.set(x + i, y + j, c)));
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(''));
  }
}

const art = (p: Px | readonly string[], palette: Record<string, string> = {}): PixelArt =>
  parsePixelArt(p instanceof Px ? p.rows() : p, { ...SCENE_PALETTE, ...palette });

// ── 본성 ────────────────────────────────────────────────────────────────

/** 성가퀴(톱니) 한 줄 */
function merlons(p: Px, x: number, y: number, w: number): void {
  for (let i = x; i < x + w; i += 1) p.set(i, y, (i - x) % 4 === 2 ? '.' : 'k');
  for (let i = x; i < x + w; i += 1) if ((i - x) % 4 !== 2) p.set(i, y + 1, (i - x) % 4 === 3 || (i - x) % 4 === 1 ? 'k' : 'm');
}

function tower(): Px {
  const p = new Px(16, 16);
  p.box(0, 1, 16, 10, 'm');
  merlons(p, 0, 0, 16);
  p.rect(2, 3, 12, 6, 'M').rect(3, 4, 10, 4, 'l');
  p.box(0, 10, 16, 6, 'm');
  p.rect(1, 11, 14, 1, 'M');
  p.rect(14, 2, 1, 13, 'M');
  p.rect(7, 12, 2, 3, 'k');
  return p;
}

function gate(): Px {
  const p = new Px(32, 16);
  p.box(0, 1, 32, 9, 'm');
  merlons(p, 0, 0, 32);
  p.rect(2, 3, 28, 5, 'M').rect(3, 4, 26, 3, 'l');
  p.box(0, 9, 32, 7, 'm');
  p.rect(1, 10, 30, 1, 'M');
  // 문: 나무문 + 어두운 틈
  p.box(12, 10, 8, 6, 'N');
  p.rect(14, 11, 4, 5, 'k').rect(15, 12, 2, 4, 'R');
  return p;
}

/** 가로 성벽(위: 성가퀴·걷는 길, 아래: 성벽 앞면) */
function wallH(): Px {
  const p = new Px(16, 16);
  p.rect(0, 3, 16, 11, 'm');
  merlons(p, 0, 2, 16);
  p.rect(0, 4, 16, 1, 'k').rect(0, 5, 16, 3, 'M').rect(0, 6, 16, 1, 'l').rect(0, 8, 16, 1, 'k');
  for (const [x, y] of [
    [3, 10],
    [11, 10],
    [7, 12],
    [15, 12],
  ] as const)
    p.set(x, y, 'M');
  p.rect(0, 13, 16, 1, 'k');
  return p;
}

/** 세로 성벽 */
function wallV(): Px {
  const p = new Px(16, 16);
  p.rect(3, 0, 10, 16, 'm');
  p.rect(3, 0, 1, 16, 'k').rect(12, 0, 1, 16, 'k');
  p.rect(6, 0, 4, 16, 'M').rect(7, 0, 2, 16, 'l');
  p.rect(5, 0, 1, 16, 'k').rect(10, 0, 1, 16, 'k');
  for (let y = 1; y < 16; y += 4) p.set(2, y, 'k').set(2, y + 1, 'k').set(13, y, 'k').set(13, y + 1, 'k');
  return p;
}

/** 겹지붕 본청(2칸 폭, 위로 성벽을 살짝 덮는다). */
function palace(): Px {
  const p = new Px(32, 26);
  // 기단과 계단
  p.box(3, 18, 26, 6, 's');
  p.rect(4, 19, 24, 1, 'm');
  p.box(11, 18, 10, 8, 'm');
  for (let y = 20; y < 26; y += 2) p.rect(12, y, 8, 1, 'M');
  p.rect(15, 18, 2, 8, 'q');
  // 몸채: 붉은 기둥
  p.box(7, 12, 18, 7, 'w');
  for (const x of [8, 12, 19, 23]) p.rect(x, 13, 1, 5, 'r');
  p.rect(14, 14, 4, 5, 'k').rect(15, 15, 2, 4, 'q');
  // 아래 지붕
  p.rect(3, 8, 26, 5, 'v');
  for (let x = 4; x < 28; x += 2) p.rect(x, 9, 1, 3, 'V');
  p.rect(3, 12, 26, 1, 'k').rect(3, 8, 26, 1, 'k');
  p.set(2, 11, 'k').set(2, 12, 'k').set(29, 11, 'k').set(29, 12, 'k').set(1, 12, 'k').set(30, 12, 'k');
  // 윗층 몸채 + 윗지붕
  p.box(10, 5, 12, 4, 'r');
  p.rect(12, 6, 8, 2, 'y');
  p.rect(7, 1, 18, 4, 'v');
  for (let x = 8; x < 24; x += 2) p.rect(x, 2, 1, 2, 'V');
  p.rect(7, 0, 18, 1, 'k').rect(7, 4, 18, 1, 'k').rect(9, 1, 14, 1, 'V');
  p.set(6, 3, 'k').set(6, 4, 'k').set(25, 3, 'k').set(25, 4, 'k').set(5, 4, 'k').set(26, 4, 'k');
  return p;
}

/** 화분에 심은 나무 */
const POT_TREE = [
  '...kkkk...',
  '..kghggk..',
  '.kghhgggk.',
  '.kggggGgk.',
  'kgGgggggGk',
  'kgggGggggk',
  '.kgggggGk.',
  '.kGgGggGk.',
  '..kGGGGk..',
  '...kNNk...',
  '..kkNNkk..',
  '.kwwwwwwk.',
  '.kwgggGwk.',
  '.kwGgggwk.',
  '.kwwwwwwk.',
  '.kkkkkkkk.',
];

/** 마당 건물: 기와집. 지붕 색(R)으로 분류(군사·경제·문화·특수). */
const HOUSE = [
  '................',
  '.......kk.......',
  '.....kkRRkk.....',
  '...kkRRRRRRkk...',
  '.kkRRrRRRRrRRkk.',
  'kRRRRRRRRRRRRRRk',
  'kkkkkkkkkkkkkkkk',
  '.kwwwwwwwwwwwwk.',
  '.kwnnwwwwwwnnwk.',
  '.kwnnwwkkwwnnwk.',
  '.kwwwwwkkwwwwwk.',
  '.kwwwwwkkwwwwwk.',
  '.kkkkkkkkkkkkkk.',
  '..SSSSSSSSSSSS..',
];

export const ROOF_COLORS = {
  military: '#c0473a',
  economy: '#a0693a',
  culture: '#4f7fa8',
  special: '#5d8a3a',
} as const;
export type RoofKind = keyof typeof ROOF_COLORS;

const houseArt = (kind: RoofKind): PixelArt => art(HOUSE, { R: ROOF_COLORS[kind], r: '#f6e3a8' });

// ── 외부 영토 ────────────────────────────────────────────────────────────

const WATCHTOWER = [
  '.....kkkkkk.....',
  '...kkvvvvvvkk...',
  '.kkvvVvvVvvVvkk.',
  'kVVVVVVVVVVVVVVk',
  '.kkkkkkkkkkkkkk.',
  '..knNnnnnnnNnk..',
  '..knNkkkkkkNnk..',
  '..kkkkkkkkkkkk..',
  '...kNk....kNk...',
  '...kNkk..kkNk...',
  '...kNk.kk.kNk...',
  '...kNkk..kkNk...',
  '...kNk....kNk...',
  '..kkNkk..kkNkk..',
  '..kNNNk..kNNNk..',
  '..kkkkk..kkkkk..',
];

function palisade(): Px {
  const p = new Px(16, 16);
  for (const x of [0, 4, 8, 12]) {
    p.box(x, 3, 4, 12, 'n');
    p.rect(x + 1, 3, 2, 1, 'k').set(x + 1, 2, 'k').set(x + 2, 2, 'k');
    p.rect(x + 2, 4, 1, 10, 'N');
  }
  p.rect(0, 6, 16, 2, 'N').rect(0, 11, 16, 2, 'N');
  return p;
}

function depot(): Px {
  const p = new Px(16, 16);
  p.box(4, 2, 8, 7, 'n');
  p.box(0, 8, 8, 8, 'n');
  p.box(8, 8, 8, 8, 'n');
  for (const [x, y, w, h] of [
    [4, 2, 8, 7],
    [0, 8, 8, 8],
    [8, 8, 8, 8],
  ] as const) {
    for (let i = 1; i < Math.min(w, h) - 1; i += 1) {
      p.set(x + i, y + i, 'N');
      p.set(x + w - 1 - i, y + i, 'N');
    }
  }
  return p;
}

const CAMP = [
  '.......kk.......',
  '.......kqk......',
  '.......kqqk.....',
  '.......kk.......',
  '.......kk.......',
  '......kTTk......',
  '.....kTTTTk.....',
  '....kTTUTTTk....',
  '...kTTTUTTTTk...',
  '..kTTTTUUTTTTk..',
  '.kTTTTkUUkTTTTk.',
  'kTTTTkUkkUkTTTTk',
  'kTTTkUkkkkUkTTTk',
  'kkkkkkkkkkkkkkkk',
];

// ── 병사 ────────────────────────────────────────────────────────────────

/** 보병 몸통(삿갓·얼굴·옷). 무기는 병과별로 덧그린다. */
const FOOT = [
  '................',
  '.......kk.......',
  '......kTTk......',
  '....kkTTTTkk....',
  '..kkTTTTTTTTkk..',
  '.kUUUUUUUUUUUUk.',
  '..kffffffffffk..',
  '..kfkffffffkfk..',
  '..kffffffffffk..',
  '...kTTTTTTTTk...',
  '..kTTTwwwwTTTk..',
  '..kTTTTTTTTTTk..',
  '...kUUUUUUUUk...',
  '...kNNk..kNNk...',
  '...kkkk..kkkk...',
  '................',
];

function spear(): Px {
  const p = new Px(16, 16).stamp(FOOT);
  p.rect(14, 2, 1, 13, 'n').set(14, 0, 'l').set(14, 1, 'l').set(13, 1, 'k').set(15, 1, 'k').set(14, 15, 'k');
  p.set(13, 10, 'f');
  return p;
}

function bow(): Px {
  const p = new Px(16, 16).stamp(FOOT);
  for (const [x, y] of [
    [13, 4],
    [14, 5],
    [15, 6],
    [15, 7],
    [15, 8],
    [15, 9],
    [15, 10],
    [14, 11],
    [13, 12],
  ] as const)
    p.set(x, y, 'N');
  p.rect(13, 5, 1, 7, 'w');
  p.set(12, 9, 'f');
  return p;
}

function shield(): Px {
  const p = new Px(16, 16).stamp(FOOT);
  p.rect(14, 3, 1, 8, 's').set(14, 2, 'w').set(13, 10, 'N').set(15, 10, 'N');
  p.box(0, 8, 6, 7, 'l');
  p.rect(1, 9, 4, 1, 'w').rect(2, 11, 2, 2, 'y');
  return p;
}

const CAVALRY = [
  '................',
  '.......kk.......',
  '.....kkTTkk.....',
  '....kUUUUUUk....',
  '.....kffffk..k..',
  '.....kfkfkk.kl..',
  '....kTTTTTTkn...',
  '..kkkTTTTTTkkk..',
  '.kNNNNNNNNNNNNkk',
  'kNNnNNNNNNNNNNNk',
  'kNNNNNNNNNNNkNk.',
  '.kNNNNNNNNNNk.k.',
  '..kNk.kNk.kNk...',
  '..kNk.kNk.kNk...',
  '..kkk.kkk.kkk...',
  '................',
];

const SIEGE = [
  '...........kkk..',
  '..........kNNNk.',
  '.........kNNk.k.',
  '........kNNk....',
  '.......kNNk.....',
  '......kNNk......',
  '.....kNNk.......',
  '..kkkkNNkkkkkk..',
  '.kTTTTTTTTTTTTk.',
  '.kUUUUUUUUUUUUk.',
  '.kNNNNNNNNNNNNk.',
  '..kkkkkkkkkkkk..',
  '.kSSk......kSSk.',
  'kSllSk....kSllSk',
  '.kSSk......kSSk.',
  '..kk........kk..',
];

const SOLDIER_ROWS: Record<string, () => string[]> = {
  spear: () => spear().rows(),
  bow: () => bow().rows(),
  shield: () => shield().rows(),
  cavalry: () => CAVALRY,
  siege: () => SIEGE,
};

const soldierCache = new Map<string, PixelArt>();

/** 병과·팀별 병사 스프라이트(16×16). 모르는 병과는 창병 모습. */
export function soldierArt(classId: string, team: Team): PixelArt {
  const key = `${classId}:${team}`;
  let hit = soldierCache.get(key);
  if (!hit) {
    hit = art((SOLDIER_ROWS[classId] ?? SOLDIER_ROWS.spear)(), TEAM_COLORS[team]);
    soldierCache.set(key, hit);
  }
  return hit;
}

export const SOLDIER_CLASSES = Object.keys(SOLDIER_ROWS);

export const SCENE_SPRITES = {
  tower: art(tower()),
  wallH: art(wallH()),
  wallV: art(wallV()),
  gate: art(gate()),
  palace: art(palace()),
  potTree: art(POT_TREE),
  houseMilitary: houseArt('military'),
  houseEconomy: houseArt('economy'),
  houseCulture: houseArt('culture'),
  houseSpecial: houseArt('special'),
  watchtower: art(WATCHTOWER),
  outpost: art(WATCHTOWER, { v: '#d9473a', V: '#8e2b22' }),
  palisade: art(palisade()),
  depot: art(depot()),
  campEnemy: art(CAMP, TEAM_COLORS.enemy),
} as const;

export type SceneSpriteId = keyof typeof SCENE_SPRITES;

/** 원본 문자열 격자(테스트: 줄 길이가 고르게 맞는지 확인). */
export const SCENE_SOURCE_ROWS: Record<string, readonly string[]> = {
  potTree: POT_TREE,
  house: HOUSE,
  watchtower: WATCHTOWER,
  camp: CAMP,
  foot: FOOT,
  cavalry: CAVALRY,
  siege: SIEGE,
};
