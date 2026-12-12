import { button, el, span } from './dom';
import type { TileInfoModel } from './model';

/**
 * 타일/거점 선택 팝업.
 * 선택 타일 바로 위에 `이름 · (x,y)` 말풍선을 띄우고, 그 아래 정보 카드(체력·레벨·소속·휴전·주둔)와
 * 액션 버튼(진입·행군·공격·확장)을 붙인다. 위치는 무대 기준 픽셀 좌표로 받는다.
 */
export interface PopupHandlers {
  action(id: string, index: number): void;
  close(): void;
}

export interface PopupPosition {
  /** 무대(stage) 좌상단 기준 타일 중심 x */
  x: number;
  y: number;
  /** 무대 위쪽에 여유가 없으면 타일 아래로 뒤집는다 */
  below?: boolean;
}

export function buildTilePopup(info: TileInfoModel, position: PopupPosition, handlers: PopupHandlers): HTMLElement {
  const popup = el('div', { className: `popup${position.below ? ' below' : ''}` });
  popup.dataset.tile = String(info.index);
  popup.style.left = `${Math.round(position.x)}px`;
  popup.style.top = `${Math.round(position.y)}px`;

  const bubble = el('div', { className: 'bubble' }, [
    el('b', { textContent: info.title }),
    span(` · ${info.coords}`, 'bubble-coords'),
  ]);
  if (info.accent) bubble.style.borderColor = info.accent;

  const rows = el('div', { className: 'popup-rows' });
  for (const row of info.rows) {
    const line = el('div', { className: 'popup-row' }, [span(row.label, 'popup-label'), span(row.value, 'popup-value')]);
    line.dataset.row = row.label;
    rows.append(line);
  }

  const actions = el('div', { className: 'popup-actions' });
  for (const action of info.actions) {
    const btn = button(action.label, () => handlers.action(action.id, info.index), {
      class: `popup-action${action.primary ? ' primary' : ''}`,
      dataset: { action: action.id },
      ...(action.disabled ? { disabled: true, title: action.reason ?? '' } : {}),
    });
    if (action.disabled && action.reason) btn.append(span(action.reason, 'action-reason'));
    actions.append(btn);
  }

  const card = el('div', { className: 'popup-card' }, [rows, actions]);
  const close = button('✕', () => handlers.close(), { class: 'popup-close', aria: { 'aria-label': '닫기' } });
  popup.append(bubble, close, card);
  return popup;
}
