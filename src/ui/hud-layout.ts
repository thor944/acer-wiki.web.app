/**
 * HUD 버튼 배치 규칙(화면 모드별)과 행군 드로어 열림 상태 전이.
 *
 * - 월드맵(field): 우하단 독에는 `행군`(드로어 토글)·`군대`([모든 군대]·[영지]·[전투 보고] 창)·`건설중인 내역`만 둔다.
 * - 영지 안(interior, 본성): `영웅`·`상점`·`부대 편성`만 둔다(우하단, 월드맵 복귀는 영지 화면 좌하단 버튼).
 *   외부 영토·정찰 화면에는 독을 두지 않는다.
 * DOM 과 떨어진 순수 함수라 테스트에서 그대로 검증한다.
 */
export type HudViewMode = 'field' | 'interior';

export type DockAction = 'toggle-march' | 'open:troops' | 'open:interior' | 'open:heroes' | 'open:shop' | 'open:army';

export const WORLD_DOCK: readonly DockAction[] = ['toggle-march', 'open:troops', 'open:interior'];
export const CASTLE_DOCK: readonly DockAction[] = ['open:heroes', 'open:shop', 'open:army'];

/**
 * 화면 모드에서 보이는 독 버튼(순서대로).
 * 영지 독은 본성(내 거점)에 들어갔을 때만 보인다. 외부 영토·정찰 화면(`inCastle=false`)에는 독이 없다.
 */
export function dockActions(mode: HudViewMode, inCastle = true): readonly DockAction[] {
  if (mode === 'field') return WORLD_DOCK;
  return inCastle ? CASTLE_DOCK : [];
}

export function isDockVisible(action: DockAction, mode: HudViewMode, inCastle = true): boolean {
  return dockActions(mode, inCastle).includes(action);
}

/** 배지 숫자. 0 이면 배지를 숨긴다. 99 를 넘으면 `99+`. */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

export type MarchDrawerEvent =
  | { type: 'toggle' }
  | { type: 'close' }
  /** 화면 아무 곳이나 눌렀다. `inside` 는 드로어나 행군 버튼 안을 눌렀는지. */
  | { type: 'pointer'; inside: boolean }
  /** 화면 모드가 바뀌었다(영지 진입·복귀). */
  | { type: 'view'; mode: HudViewMode }
  /** 진행 중 행군 수가 바뀌었다. */
  | { type: 'marches'; count: number };

/** 행군 드로어 열림 상태의 다음 값. 처음에는 접혀 있다(false). */
export function nextMarchDrawer(open: boolean, event: MarchDrawerEvent): boolean {
  switch (event.type) {
    case 'toggle':
      return !open;
    case 'close':
      return false;
    case 'pointer':
      return open && event.inside;
    case 'view':
      return event.mode === 'field' ? open : false;
    case 'marches':
      return event.count > 0 ? open : false;
  }
}
