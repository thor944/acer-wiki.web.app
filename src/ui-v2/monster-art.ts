/**
 * 월드맵·팝업용 짐승·산적 도트 그림(자체 제작).
 * 몹 스펙 이름(`data/specs/monsters.json`)으로 고르며, 표에 없는 이름은 몸 색만 다른 기본 짐승으로 그린다.
 * 그림만 고를 뿐 수치·판정에는 관여하지 않는다.
 */
import { Grid, OUTLINE, type Pattern } from './pixel-grid';

/** 산적 계열(사람) 몹. 지도에서는 짐승이 아니라 산적 소굴로 보인다. */
export const BANDIT_NAMES = ['졸개', '자객', '칼잡이 산적', '궁수 산적', '멧돼지 기사', '도적 두목'] as const;

export function isBandit(name: string): boolean {
  return (BANDIT_NAMES as readonly string[]).includes(name);
}

type Feature = 'stripes' | 'spots' | 'mane' | 'tusks' | 'horns' | 'quills' | 'skunk' | 'trunk' | 'longtail' | 'pointy' | 'hump';

interface BeastLook {
  main: string;
  dark: string;
  belly: string;
  features: Feature[];
  /** 몸 길이(도트), 기본 12 */
  len?: number;
  /** 몸 높이(도트), 기본 6 */
  tall?: number;
}

const LOOKS: Record<string, BeastLook> = {
  멧돼지: { main: '#8A5A3C', dark: '#5E3A26', belly: '#B08060', features: ['tusks'], len: 11 },
  늑대: { main: '#9A9AA2', dark: '#6A6A74', belly: '#D8D6D0', features: ['pointy', 'longtail'], len: 12, tall: 5 },
  치타: { main: '#E2B04E', dark: '#3A2A22', belly: '#F4E2B0', features: ['spots', 'longtail'], len: 13, tall: 5 },
  스컹크: { main: '#3A3440', dark: '#221E26', belly: '#FFFFFF', features: ['skunk'], len: 9, tall: 5 },
  고슴도치: { main: '#A07850', dark: '#5E4430', belly: '#E8CFA8', features: ['quills'], len: 8, tall: 5 },
  들소: { main: '#6E4A30', dark: '#45301F', belly: '#9A7050', features: ['horns', 'hump'], len: 13, tall: 7 },
  호랑이: { main: '#E8892E', dark: '#2E2420', belly: '#FFF2DC', features: ['stripes', 'longtail'], len: 13 },
  사자: { main: '#D9A752', dark: '#8A5A2A', belly: '#F2D9A0', features: ['mane', 'longtail'], len: 13 },
  코끼리: { main: '#9EA2AA', dark: '#6C7078', belly: '#C4C8CE', features: ['trunk'], len: 14, tall: 8 },
  곰: { main: '#6E4A34', dark: '#45301F', belly: '#9A7458', features: [], len: 12, tall: 7 },
  쥐: { main: '#A9A4A0', dark: '#77726E', belly: '#E8D8D0', features: ['longtail'], len: 7, tall: 4 },
  염소: { main: '#EFE8DA', dark: '#A69C88', belly: '#FFFFFF', features: ['horns'], len: 10 },
};

/** 네발짐승: 몸·머리·다리를 도형으로 놓고 특징(줄무늬·갈기·엄니·뿔…)을 얹는다. 22×16 격자. */
function quadruped(look: BeastLook): Pattern {
  const g = new Grid(22, 16);
  const len = look.len ?? 12;
  const tall = look.tall ?? 6;
  const has = (f: Feature) => look.features.includes(f);
  const bx1 = 15;
  const bx0 = bx1 - len + 1;
  const by1 = 11;
  const by0 = by1 - tall + 1;
  // 다리
  for (const lx of [bx0 + 1, bx0 + 3, bx1 - 3, bx1 - 1]) g.rect(lx, by1 + 1, lx, by1 + 3, 'd');
  // 몸
  g.rect(bx0, by0 + 1, bx1, by1, 'a');
  g.rect(bx0 + 1, by0, bx1 - 1, by0, 'a');
  g.rect(bx0 + 1, by1, bx1 - 1, by1, 'b');
  if (has('hump')) g.rect(bx1 - 4, by0 - 2, bx1 - 1, by0, 'a');
  // 머리(오른쪽)
  const hy = by0 - 1;
  g.rect(bx1 - 1, hy, bx1 + 3, hy + 4, 'a');
  g.rect(bx1 + 4, hy + 2, bx1 + 5, hy + 4, 'a');
  g.set(bx1 + 5, hy + 2, 'd');
  g.set(bx1 + 1, hy + 1, 'e');
  // 귀
  if (has('pointy')) {
    g.set(bx1 - 1, hy - 2, 'a');
    g.rect(bx1 - 1, hy - 1, bx1, hy - 1, 'a');
  } else g.set(bx1, hy - 1, 'a');
  // 꼬리(왼쪽)
  if (has('longtail')) {
    g.rect(bx0 - 3, by0 + 1, bx0 - 1, by0 + 1, 'a');
    g.set(bx0 - 4, by0, 'd');
  } else g.set(bx0 - 1, by0 + 1, 'a');
  if (has('stripes')) for (let x = bx0 + 1; x <= bx1 - 1; x += 3) g.rect(x, by0, x, by0 + Math.max(2, tall - 3), 'd');
  if (has('spots'))
    for (let x = bx0 + 1; x <= bx1 - 1; x += 2) g.set(x, by0 + ((x * 3) % Math.max(2, tall - 2)) + 1, 'd');
  if (has('mane')) {
    g.rect(bx1 - 2, hy - 2, bx1 + 1, hy + 6, 'm');
    g.rect(bx1 + 2, hy - 1, bx1 + 2, hy + 5, 'm');
    g.set(bx1 + 1, hy + 1, 'e');
    g.rect(bx1 + 3, hy, bx1 + 3, hy + 4, 'a');
  }
  if (has('tusks')) {
    g.set(bx1 + 5, hy + 5, 'w');
    g.set(bx1 + 4, hy + 5, 'w');
  }
  if (has('horns')) {
    g.rect(bx1 + 2, hy - 3, bx1 + 2, hy - 1, 'w');
    g.rect(bx1 + 3, hy - 3, bx1 + 4, hy - 3, 'w');
  }
  if (has('quills')) {
    for (let x = bx0; x <= bx1; x += 2) {
      g.set(x, by0 - 1, 'd');
      g.set(x + 1, by0 - 2, 'd');
    }
    g.rect(bx0, by0, bx1 - 1, by0 + 2, 'd');
  }
  if (has('skunk')) {
    g.rect(bx0 + 1, by0, bx1, by0, 'w');
    g.rect(bx0 - 3, by0 - 3, bx0 - 1, by0 + 1, 'a');
    g.rect(bx0 - 2, by0 - 3, bx0 - 2, by0 + 1, 'w');
  }
  if (has('trunk')) {
    g.rect(bx1 + 4, hy + 2, bx1 + 5, hy + 7, 'a');
    g.set(bx1 + 5, hy + 8, 'd');
    g.rect(bx1 - 2, hy, bx1, hy + 4, 'd');
    g.set(bx1 + 3, hy + 5, 'w');
  }
  return g.outline().pattern({ a: look.main, d: look.dark, b: look.belly, m: look.dark, e: '#1E1612', w: '#FFF7E3', k: OUTLINE });
}

/** 벌: 노랑·검정 줄무늬 둥근 몸 + 날개. */
function bee(): Pattern {
  const g = new Grid(16, 14);
  g.rect(3, 5, 12, 11, 'y');
  g.rect(4, 4, 11, 12, 'y');
  for (const x of [5, 8, 11]) g.rect(x, 4, x, 12, 'd');
  g.rect(12, 6, 14, 10, 'd');
  g.set(13, 7, 'e');
  g.rect(5, 0, 8, 3, 'w');
  g.rect(9, 1, 11, 3, 'w');
  g.set(2, 8, 'd');
  return g.outline().pattern({ y: '#F4C542', d: '#2E2420', e: '#FFFFFF', w: '#DDF2F6', k: OUTLINE });
}

/** 도마뱀: 납작하고 긴 초록 몸. */
function lizard(): Pattern {
  const g = new Grid(22, 12);
  g.rect(5, 5, 15, 8, 'g');
  g.rect(16, 4, 19, 7, 'g');
  g.set(18, 5, 'e');
  g.rect(0, 7, 4, 7, 'g');
  g.rect(1, 8, 2, 8, 'g');
  for (const x of [6, 13]) g.rect(x, 9, x + 1, 10, 'G');
  for (let x = 6; x <= 14; x += 2) g.set(x, 5, 'G');
  return g.outline().pattern({ g: '#7CBF4E', G: '#3F7F35', e: '#1E1612', k: OUTLINE });
}

/** 고릴라: 선 자세, 짙은 털과 회색 얼굴. */
function gorilla(): Pattern {
  const g = new Grid(18, 18);
  g.rect(5, 2, 12, 7, 'a');
  g.rect(7, 4, 10, 7, 'f');
  g.set(7, 5, 'e');
  g.set(10, 5, 'e');
  g.rect(3, 8, 14, 14, 'a');
  g.rect(6, 9, 11, 13, 'f');
  g.rect(1, 9, 2, 16, 'a');
  g.rect(15, 9, 16, 16, 'a');
  g.rect(4, 15, 6, 17, 'a');
  g.rect(11, 15, 13, 17, 'a');
  return g.outline().pattern({ a: '#3E3A40', f: '#8A8490', e: '#1E1612', k: OUTLINE });
}

/** 산적(사람): 두건 색과 무기로 갈래를 나눈다. */
function bandit(hood: string, weapon: 'sword' | 'bow' | 'dagger' | 'club' | 'axe', big = false): Pattern {
  const g = new Grid(18, 20);
  g.rect(6, 2, 11, 7, 's');
  g.rect(6, 1, 11, 3, 'h');
  g.rect(6, 6, 11, 7, 'h');
  g.set(7, 4, 'e');
  g.set(10, 4, 'e');
  g.rect(5, 8, 12, 14, big ? 'R' : 'c');
  g.rect(5, 11, 12, 11, 'b');
  g.rect(3, 9, 4, 13, 's');
  g.rect(13, 9, 14, 13, 's');
  g.rect(6, 15, 7, 18, 'p');
  g.rect(10, 15, 11, 18, 'p');
  if (weapon === 'sword') g.rect(15, 3, 15, 13, 'i');
  if (weapon === 'dagger') g.rect(15, 9, 15, 13, 'i');
  if (weapon === 'club') g.rect(15, 5, 16, 13, 'n');
  if (weapon === 'axe') {
    g.rect(15, 3, 15, 13, 'n');
    g.rect(16, 3, 17, 6, 'i');
  }
  if (weapon === 'bow') {
    for (let y = 3; y <= 14; y += 1) g.set(y < 6 || y > 11 ? 16 : 17, y, 'n');
    g.rect(15, 3, 15, 14, 'w');
  }
  if (big) {
    g.rect(5, 0, 12, 0, 'y');
    g.set(6, -1, 'y');
  }
  return g.outline().pattern({
    s: '#E8C9A0',
    h: hood,
    e: '#1E1612',
    c: '#6E5A48',
    R: '#8E2B22',
    b: '#3A2A22',
    p: '#4A3A30',
    i: '#C9D2DA',
    n: '#8A5A3C',
    w: '#FFF7E3',
    y: '#F4C542',
    k: OUTLINE,
  });
}

const cache = new Map<string, Pattern>();

/** 몹 이름 → 도트 그림(캐시). */
export function monsterPattern(name: string): Pattern {
  const hit = cache.get(name);
  if (hit) return hit;
  let p: Pattern;
  switch (name) {
    case '호박벌':
      p = bee();
      break;
    case '도마뱀':
      p = lizard();
      break;
    case '고릴라':
      p = gorilla();
      break;
    case '졸개':
      p = bandit('#7A6A58', 'club');
      break;
    case '자객':
      p = bandit('#2E2A30', 'dagger');
      break;
    case '칼잡이 산적':
      p = bandit('#B8452E', 'sword');
      break;
    case '궁수 산적':
      p = bandit('#5E8A48', 'bow');
      break;
    case '멧돼지 기사':
      p = bandit('#8A5A3C', 'axe');
      break;
    case '도적 두목':
      p = bandit('#C0392B', 'sword', true);
      break;
    default:
      p = quadruped(LOOKS[name] ?? { main: '#8A6A50', dark: '#5E4430', belly: '#C4A484', features: [] });
  }
  cache.set(name, p);
  return p;
}
