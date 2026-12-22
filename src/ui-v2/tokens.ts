/**
 * 《아사달 연대기》 v2 UI 디자인 토큰(1단계).
 * `tokens.css` 의 CSS 변수와 같은 값을 캔버스 렌더러·테스트가 쓰도록 TS 로도 둔다.
 * 값을 바꿀 때는 두 파일을 함께 고친다(tests/ui-v2-tokens.test.ts 가 일치 여부를 검사한다).
 */
export const V2_TOKENS = {
  /** 패널 양피지 배경 */
  paper: '#F4ECD8',
  /** 안쪽 카드 */
  card: '#EFE4C6',
  /** 테두리·진한 갈색 */
  ink: '#6E5037',
  /** 비활성 탭 갈색 */
  tabIdle: '#8A6546',
  /** 점선 구분선 */
  dash: '#C7B694',
  /** 강조 버튼(골드) */
  gold: '#F5CA5C',
  /** 골드 버튼 하단 음영 */
  goldShade: '#D4A238',
  /** 선택/확인(그린) */
  green: '#6AB04C',
  /** 위험/부족(레드) */
  red: '#D64541',
  /** 주황 액션 */
  orange: '#F2A65A',
  /** 월드맵 토지 체커 밝은 칸 */
  sandLight: '#EAD99E',
  /** 월드맵 토지 체커 어두운 칸 */
  sandDark: '#DFCC8E',
} as const;

export type V2TokenId = keyof typeof V2_TOKENS;

/** 토큰 id → CSS 변수 이름(`gold` → `--v2-gold`, `sandLight` → `--v2-sand-light`). */
export function tokenVar(id: V2TokenId): string {
  return `--v2-${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** 패널 모서리 반경(px). 8~10px 범위. */
export const V2_RADIUS = { panel: 10, chip: 8 } as const;
/** 모바일 세로 프레임 최대 폭(px). */
export const V2_FRAME_MAX_WIDTH = 480;

/** 월드맵 지형 보조 색(토큰 팔레트에 맞춘 도트 톤). */
export const V2_MAP = {
  waterDeep: '#6FB7C9',
  waterLight: '#9AD3DD',
  bank: '#CDB778',
  hill: '#D9BF80',
  hillShade: '#C2A466',
  mountain: '#9C8466',
  mountainShade: '#7A6450',
  snow: '#F6F0E0',
  tree: '#5E9A48',
  treeDark: '#3F7536',
  trunk: '#7A5638',
  grid: 'rgba(110, 80, 55, 0.10)',
  block: 'rgba(110, 80, 55, 0.22)',
} as const;
