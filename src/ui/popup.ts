import { button, el, span } from './dom';
import { icon, type IconId } from './icons';
import type { TileInfoModel } from './model';

/**
 * 타일/거점 선택 팝업.
 * 위치는 무대 기준 픽셀 좌표(타일 중심)로 받는다.
 */
export interface PopupHandlers {
  action(id: string, index: number): void;
  close(): void;
}

export interface PopupPosition {
  /** 무대(stage) 좌상단 기준 타일 중심 x */
  x: number;
  y: number;
  /** 무대 위쪽에 여유가 없으면 말풍선을 타일 아래로 뒤집는다 */
  below?: boolean;
  /** 화면상 타일 한 변(px). 카드·버튼을 타일 좌우에 붙이는 데 쓴다 */
  tile?: number;
  /** 왼쪽에 카드 둘 자리가 없으면 카드↔버튼 좌우를 바꾼다 */
  flip?: boolean;
}

const ROW_ICON: Record<string, IconId> = {
  hp: 'heart',
  owner: 'flag',
  truce: 'shield',
  garrison: 'helmet',
  defense: 'capital',
  troops: 'army',
  ruin: 'ruin',
};

const ACTION_ICON: Record<string, IconId> = {
  enter: 'enter',
  march: 'march',
  attack: 'attack',
  expand: 'flag',
  'build-ruin': 'hammer',
  sortie: 'attack',
  'return-army': 'capital',
  station: 'march',
};

/**
 * 배치: 타일 위 말풍선(이름 / 좌표 두 줄), 타일 왼쪽 정보 카드(아이콘 + 값, 주둔 부대는 한 줄씩),
 * 타일 오른쪽 세로 액션 버튼(아이콘 + 이름). 레벨은 첫 줄 오른쪽에 `Lv.N` 으로 붙인다.
 */
export function buildTilePopup(info: TileInfoModel, position: PopupPosition, handlers: PopupHandlers): HTMLElement {
  const popup = el('div', { className: `popup${position.below ? ' below' : ''}${position.flip ? ' flip' : ''}` });
  popup.dataset.tile = String(info.index);
  popup.style.left = `${Math.round(position.x)}px`;
  popup.style.top = `${Math.round(position.y)}px`;
  popup.style.setProperty('--tile', `${Math.round(position.tile ?? 34)}px`);

  const bubble = el('div', { className: 'bubble' }, [
    el('b', { textContent: info.title }),
    span(' · ', 'sr'),
    span(info.coords, 'bubble-coords'),
  ]);
  if (info.accent) bubble.style.borderColor = info.accent;

  const rows = el('div', { className: 'popup-rows' });
  const level = info.rows.find((r) => r.id === 'level');
  for (const row of info.rows) {
    const label = el('span', { className: 'popup-label' });
    const iconId = row.id ? ROW_ICON[row.id] : undefined;
    if (iconId) label.append(icon(iconId, 'px-icon row-icon'));
    label.append(span(row.label, iconId || row.id === 'level' ? 'sr' : 'popup-label-text'));
    const value = el('span', { className: 'popup-value' });
    if (row.id === 'garrison' && row.value.includes(', ')) {
      for (const part of row.value.split(', ')) value.append(el('span', { className: 'team-line', textContent: part }));
    } else {
      value.textContent = row.value;
    }
    const line = el('div', { className: 'popup-row' }, [label, value]);
    line.dataset.row = row.label;
    if (row.id) line.dataset.rowId = row.id;
    if (row.id === 'hp' && level && level.value !== '—') {
      const badge = span(level.value, 'popup-level');
      if (level.accent) badge.style.setProperty('--tier', level.accent);
      line.append(badge);
    }
    rows.append(line);
  }

  const actions = el('div', { className: 'popup-actions' });
  // 진입/점령은 한 줄짜리 토글(세그먼트)로 묶는다.
  const toggle = el('div', { className: 'popup-toggle' });
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', '진입·점령·건설');
  for (const action of info.actions) {
    const btn = button('', () => handlers.action(action.id, info.index), {
      class: `popup-action${action.primary ? ' primary' : ''}`,
      dataset: { action: action.id },
      ...(action.disabled ? { disabled: true, title: action.reason ?? '' } : {}),
    });
    const iconId = ACTION_ICON[action.id];
    if (iconId) btn.append(icon(iconId, 'px-icon action-icon'));
    btn.append(span(action.label, 'action-label'));
    if (action.detail) btn.append(span(action.detail, 'action-detail'));
    if (action.disabled && action.reason) btn.append(span(action.reason, 'action-reason'));
    if (action.toggle) {
      btn.classList.add('toggle-btn');
      toggle.append(btn);
      if (!toggle.parentNode) actions.append(toggle);
    } else actions.append(btn);
  }

  const card = el('div', { className: 'popup-card' }, [rows]);
  const close = button('✕', () => handlers.close(), { class: 'popup-close', aria: { 'aria-label': '닫기' } });
  bubble.append(close);
  popup.append(bubble, card, actions);
  return popup;
}
