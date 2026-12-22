/**
 * v2 타일 정보 카드(DOM). 타일을 누르면 화면 우하단에 겹치는 컴팩트 팝업.
 * 상단 `타일명 (x,y)`, 좌측 정보 박스(♥ 내구도 · 난이도 배지 · +N/시간 · 주둔 팀), 우측 버튼 1~2개.
 */
import { el, span } from '../ui/dom';
import type { TileCardButton, TileCardModel } from './world-model';

export interface TileCardHandlers {
  action(button: TileCardButton, index: number): void;
  close(): void;
}

function actionButton(b: TileCardButton, index: number, handlers: TileCardHandlers): HTMLButtonElement {
  const btn = el('button', { className: `v2-act v2-act-${b.tone}`, type: 'button' });
  btn.dataset.card = b.id;
  btn.dataset.action = b.action;
  btn.append(span(b.label, 'v2-act-label'));
  const note = b.disabled ? b.reason : b.detail;
  if (note) btn.append(span(note, b.disabled ? 'v2-act-reason' : 'v2-act-detail'));
  if (b.disabled) {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
  } else btn.addEventListener('click', () => handlers.action(b, index));
  return btn;
}

export function buildTileCard(model: TileCardModel, handlers: TileCardHandlers): HTMLElement {
  const card = el('section', { className: 'v2-tile-card' });
  card.dataset.kind = model.kind;
  card.dataset.tile = String(model.index);
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', model.heading);

  const head = el('div', { className: 'v2-card-head' }, [
    el('h3', { className: 'v2-card-title' }, [span(model.name, 'v2-card-name'), span(` ${model.coords}`, 'v2-card-coords')]),
  ]);
  const close = el('button', { className: 'v2-card-close', type: 'button', textContent: '×' });
  close.setAttribute('aria-label', '닫기');
  close.addEventListener('click', () => handlers.close());
  head.append(close);

  const info = el('div', { className: 'v2-card-info' });
  const stats = el('div', { className: 'v2-card-stats' });
  if (model.hp) stats.append(span(`♥ ${model.hp}`, 'v2-stat v2-hp'));
  if (model.difficulty) {
    const badge = span(model.difficulty.label, 'v2-stat v2-diff');
    badge.style.setProperty('--tier', model.difficulty.color);
    badge.dataset.tier = model.difficulty.tier;
    stats.append(badge);
  }
  if (model.yieldText) stats.append(span(model.yieldText, 'v2-stat v2-yield'));
  info.append(stats);
  if (model.teams.length > 0) {
    const teams = el('ul', { className: 'v2-card-teams' });
    for (const team of model.teams) teams.append(el('li', { textContent: team }));
    info.append(teams);
  } else {
    info.append(span('주둔 팀 없음', 'v2-card-empty'));
  }

  const actions = el('div', { className: 'v2-card-actions' });
  for (const b of model.buttons) actions.append(actionButton(b, model.index, handlers));
  if (model.extra) {
    const extra = actionButton(model.extra, model.index, handlers);
    extra.classList.add('v2-act-extra');
    actions.append(extra);
  }

  card.append(head, el('div', { className: 'v2-card-body' }, [info, actions]));
  return card;
}
