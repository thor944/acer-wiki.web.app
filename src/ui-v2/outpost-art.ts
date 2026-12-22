/**
 * 초소·성주성 자체 도트(월드맵·초소 안 화면 공용). 캡처에서 잘라 쓰지 않고 새로 그렸다.
 *
 * - 초소(Lv.1~4): 나무 말뚝 울타리 위 망루 + 붉은 깃발. 작고 가벼운 나무 건물.
 * - 성주성(Lv.5): 돌 성벽 + 양쪽 망대 + 가운데 기와 누각 + 노란 깃발. 초소보다 크고 단단해 보인다.
 */
import { parsePixelArt, type PixelArt } from '../skins/assets/pixel';

export const OUTPOST_COLORS: Record<string, string> = {
  k: '#2b2020', // 외곽선
  B: '#8a5a34', // 나무
  b: '#5e3b20', // 짙은 나무
  L: '#c08a52', // 밝은 나무
  T: '#c9a45a', // 초가
  t: '#9c7a3a', // 초가 그늘
  C: '#c8402f', // 붉은 깃발
  N: '#2a2a3a', // 창
  S: '#d3cab3', // 돌
  s: '#a39a84', // 돌 그늘
  R: '#2f3e52', // 기와 짙음
  r: '#45597a', // 기와
  q: '#7a93b0', // 기와 밝은 선
  W: '#efe6cf', // 회벽
  P: '#b03c2e', // 기둥
  Y: '#f0c24f', // 노란 깃발
  y: '#c8902c', // 노란 깃발 그늘
};

/** 초소: 16×16 */
export const OUTPOST_ROWS: readonly string[] = [
  '..........kC....',
  '..........kCC...',
  '..........kCCC..',
  '.....kkkkkkk....',
  '....kTTTTTTTk...',
  '...kTtTtTtTtTk..',
  '...kkkkkkkkkkk..',
  '....kLBNNBLk....',
  '....kLBBBBLk....',
  '....kbk..kbk....',
  'k.k.kbk.kkbkk.k.',
  'kLkLkbkLkLbkLkLk',
  'kBkBkBkBkBkBkBkB',
  'kBkBkbkBkBbkBkBk',
  'kbkbkbkbkbkbkbkb',
  'kkkkkkkkkkkkkkkk',
];

/** 성주성: 22×18 */
export const LORD_CASTLE_ROWS: readonly string[] = [
  '..........kY..........',
  '..........kYY.........',
  '..........kYyY........',
  '......kkkkkkkkkk......',
  '.....kqqqqqqqqqqk.....',
  '....krRrRrRrRrRrRk....',
  '....kkkkkkkkkkkkkk....',
  'kkkk.kPWWNNNNWWPk.kkkk',
  'kSSk.kPWWNNNNWWPk.kSSk',
  'kSNkkkkkkkkkkkkkkkkNSk',
  'kSSkSkSkSkSkSkSkSkkSSk',
  'kSSkSSSSSSSSSSSSSSkSSk',
  'kSskSsSSSSNNSSSSsSkSsk',
  'kSSkSSSSSkNNkSSSSSkSSk',
  'kSSkSSsSSkNNkSSsSSkSSk',
  'kSskSSSSSkNNkSSSSSkSsk',
  'ksskssssskNNksssssksss',
  'kkkkkkkkkkkkkkkkkkkkkk',
];

let outpostArt: PixelArt | null = null;
let castleArt: PixelArt | null = null;

export function outpostPixelArt(): PixelArt {
  outpostArt ??= parsePixelArt([...OUTPOST_ROWS], OUTPOST_COLORS);
  return outpostArt;
}

export function lordCastlePixelArt(): PixelArt {
  castleArt ??= parsePixelArt([...LORD_CASTLE_ROWS], OUTPOST_COLORS);
  return castleArt;
}
