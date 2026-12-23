/**
 * v2 타일 정보 팝업(DOM). 고른 칸에 붙어 뜬다.
 *   - 칸 위: 이름 + `(x,y)` 말풍선
 *   - 칸 왼쪽: 정보 상자(♥ 내구도 · 난이도 · +N/시간 · 점령 식량 · 주둔 팀)
 *   - 칸 오른쪽: 버튼 1~2개([진입]·[점령] / [진입]·[행군] / [점령])
 * 컨테이너(.popup)는 칸 가운데에 놓인 0×0 기준점이고, 자식들이 상하좌우로 뻗는다
 * (기존 App 의 popupReach/revealTile 이 이 뻗은 거리를 재서 카메라를 옮긴다).
 */
import { el, span } from '../ui/dom';
import { icon, type IconId } from '../ui/icons';
import type { TileCardButton, TileCardConfirm, TileCardModel } from './world-model';

export interface TileCardHandlers {
  action(button: TileCardButton, index: number): void;
  close(): void;
}

export interface TileCardAnchor {
  /** 칸 가운데(무대 기준 px) */
  x: number;
  y: number;
  /** 칸 한 변(px) */
  cell: number;
}

const BUTTON_ICON: Record<TileCardButton['id'], IconId> = { enter: 'enter', claim: 'attack', march: 'march', diplo: 'alliance', lord: 'capital' };
const RES_ICON: Record<string, IconId> = { food: 'food', wood: 'wood', stone: 'stone', iron: 'iron' };

function actionButton(b: TileCardButton, index: number, handlers: TileCardHandlers): HTMLElement {
  const btn = el('button', { className: `v2-act v2-act-${b.id}`, type: 'button' });
  btn.dataset.card = b.id;
  btn.dataset.action = b.action;
  btn.append(icon(BUTTON_ICON[b.id], 'v2-icon'), span(b.label, 'v2-act-label'));
  if (b.disabled) {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
    if (b.reason) btn.title = b.reason;
  } else if (b.confirm) {
    // 배신이 되는 점령: 카드 아래에 확인 창을 한 번 띄우고, 확인해야 실행한다.
    const confirm = b.confirm;
    btn.dataset.confirm = 'true';
    btn.addEventListener('click', () => {
      const pop = btn.closest<HTMLElement>('.v2-popup');
      if (!pop || pop.querySelector('.v2-pop-confirm')) return;
      pop.append(confirmBox(confirm, () => handlers.action(b, index)));
    });
  } else btn.addEventListener('click', () => handlers.action(b, index));
  const wrap = el('div', { className: 'v2-act-wrap' }, [btn]);
  if (b.disabled && b.reason) wrap.append(span(b.reason, 'v2-act-reason'));
  return wrap;
}

function confirmBox(c: TileCardConfirm, yes: () => void): HTMLElement {
  const box = el('div', { className: 'v2-pop-confirm' });
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-label', c.title);
  const no = el('button', { className: 'v2-pop-confirm-no', type: 'button', textContent: c.no });
  no.addEventListener('click', () => box.remove());
  const go = el('button', { className: 'v2-pop-confirm-yes', type: 'button', textContent: c.yes });
  go.addEventListener('click', () => {
    box.remove();
    yes();
  });
  box.append(el('p', { className: 'v2-pop-confirm-title', textContent: c.title }), el('p', { className: 'v2-pop-confirm-text', textContent: c.text }), el('div', { className: 'v2-pop-confirm-foot' }, [no, go]));
  return box;
}

function row(className: string, children: (Node | string)[]): HTMLElement {
  return el('div', { className: `v2-pop-row ${className}` }, children);
}

export function buildTileCard(model: TileCardModel, anchor: TileCardAnchor, handlers: TileCardHandlers): HTMLElement {
  const pop = el('div', { className: 'popup v2-popup' });
  pop.dataset.kind = model.kind;
  pop.dataset.tile = String(model.index);
  pop.style.left = `${anchor.x}px`;
  pop.style.top = `${anchor.y}px`;
  pop.style.setProperty('--cell', `${anchor.cell}px`);
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', model.heading);

  const title = el('div', { className: 'v2-pop-title' }, [span(model.name, 'v2-pop-name'), span(model.coords, 'v2-pop-coords')]);
  title.setAttribute('aria-hidden', 'true');
  // 화면 낭독·테스트용 한 줄 머리말
  pop.append(el('h3', { className: 'v2-sr', textContent: model.heading }));

  const info = el('div', { className: 'v2-pop-info' });
  if (model.portrait) {
    const box = el('div', { className: 'v2-pop-portrait' });
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', model.portrait.alt);
    if ('url' in model.portrait) {
      const img = document.createElement('img');
      img.src = model.portrait.url;
      img.alt = '';
      img.className = 'v2-portrait-art';
      box.append(img);
    } else box.innerHTML = model.portrait.svg;
    info.append(box);
  }
  const hp = row('v2-pop-hp', [icon('heart', 'v2-icon'), span(model.hp ?? '—', 'v2-pop-num')]);
  if (model.difficulty) {
    const diff = span(model.difficulty.label, 'v2-pop-diff');
    diff.dataset.tier = model.difficulty.tier;
    hp.append(diff);
  }
  info.append(hp, el('hr', { className: 'v2-pop-sep' }));
  info.append(row('v2-pop-yield', [icon(RES_ICON[model.yieldRes] ?? 'food', 'v2-icon'), span(model.yieldText, 'v2-pop-num')]));
  if (model.claimCost !== null) {
    info.append(row('v2-pop-cost', [icon('food', 'v2-icon'), span(`-${model.claimCost}`, 'v2-pop-num'), icon('archive', 'v2-icon v2-pop-chest')]));
  }
  if (model.teams.length > 0) {
    info.append(el('hr', { className: 'v2-pop-sep' }));
    const teams = el('ul', { className: 'v2-pop-teams' });
    for (const team of model.teams) teams.append(el('li', {}, [icon('helmet', 'v2-icon'), span(team)]));
    info.append(teams);
  }

  const actions = el('div', { className: 'v2-pop-actions' });
  for (const b of model.buttons) actions.append(actionButton(b, model.index, handlers));
  if (model.extra) {
    const extra = actionButton(model.extra, model.index, handlers);
    extra.classList.add('v2-act-extra');
    actions.append(extra);
  }

  pop.append(title, info, actions);
  return pop;
}
