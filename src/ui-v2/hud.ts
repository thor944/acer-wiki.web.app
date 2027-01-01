/**
 * v2 월드맵 HUD(DOM). 모델(`worldHudModel`)만 받아 그리고, 누르면 액션 문자열을 돌려준다.
 * - 상단(고정): 좌상단 자원 알약 3줄 + 우측 엽전·선물, 우상단 세로 아이콘(2×2 메뉴·프로필)
 * - 우측 중간: 세로 큐 아이콘(건설·모집·보상 배지)
 * - 하단(월드맵 전용): 좌 `영지로` · 우 행군/군대/건설 · 가운데 토스트 슬롯
 */
import { el, span } from '../ui/dom';
import { icon, type IconId } from '../ui/icons';
import { badgeLabel, compactNumber, type HudItem, type WorldHudModel } from './world-model';

export interface V2HudHandlers {
  action(id: string): void;
}

const RES_ICON: Record<string, IconId> = { food: 'food', wood: 'wood', stone: 'stone' };
const ITEM_ICON: Record<string, IconId> = {
  settings: 'menu',
  help: 'help',
  shop: 'shop',
  time: 'hourglass',
  save: 'scroll',
  title: 'flag',
  profile: 'alliance',
  build: 'hammer',
  recruit: 'helmet',
  reward: 'event',
  wheel: 'wheel',
  delegate: 'flag',
  quest: 'scroll',
  home: 'capital',
  march: 'march',
  army: 'army',
  map: 'minimap',
  politics: 'capital',
};

function iconButton(item: HudItem, handlers: V2HudHandlers, className: string): HTMLButtonElement {
  const btn = el('button', { className, type: 'button' });
  btn.dataset.action = item.action;
  btn.dataset.item = item.id;
  btn.setAttribute('aria-label', item.count ? `${item.label} ${item.count}` : item.label);
  const id = ITEM_ICON[item.id];
  if (id) btn.append(icon(id, 'v2-icon'));
  btn.append(span(item.label, 'v2-btn-label'));
  if (item.count !== null) {
    const badge = span(badgeLabel(item.count), 'v2-badge');
    badge.hidden = !badgeLabel(item.count);
    badge.setAttribute('aria-hidden', 'true');
    btn.append(badge);
  }
  if (item.sub !== undefined) {
    const sub = span(item.sub, 'v2-btn-sub');
    sub.hidden = !item.sub;
    btn.append(sub);
  }
  btn.addEventListener('click', () => handlers.action(item.action));
  return btn;
}

export function buildTopHud(model: WorldHudModel, handlers: V2HudHandlers, menuOpen = false): HTMLElement {
  const top = el('header', { className: 'v2-top' });

  const res = el('div', { className: 'v2-res' });
  for (const r of model.resources) {
    const pill = el('button', { className: `v2-pill v2-res-pill${r.full ? ' is-full' : ''}`, type: 'button' });
    pill.dataset.res = r.id;
    pill.dataset.action = r.action;
    pill.setAttribute('aria-label', `${r.label} ${r.amount} 시간당 ${r.perHour}`);
    const bar = el('i', { className: 'v2-bar' }, [el('b')]);
    (bar.firstChild as HTMLElement).style.width = `${Math.round(r.fraction * 100)}%`;
    pill.append(icon(RES_ICON[r.id], 'v2-icon'), el('span', { className: 'v2-res-text' }, [span(compactNumber(r.amount), 'v2-num'), span(`+${compactNumber(r.perHour)}`, 'v2-rate')]), bar);
    pill.addEventListener('click', () => handlers.action(r.action));
    res.append(pill);
  }
  const extras = el('div', { className: 'v2-extras' });
  for (const x of model.extras) {
    const pill = el('button', { className: `v2-pill v2-extra-pill`, type: 'button' });
    pill.dataset.extra = x.id;
    pill.setAttribute('aria-label', `${x.label} ${x.value}`);
    pill.append(icon(x.id === 'coin' ? 'coin' : 'event', 'v2-icon'), span(compactNumber(x.value), 'v2-num'));
    if (x.action) {
      const action = x.action;
      pill.dataset.action = action;
      pill.addEventListener('click', () => handlers.action(action));
    } else pill.disabled = true;
    extras.append(pill);
  }

  // 정치: 직할/한도 (초과면 빨강, 임명 건의가 있으면 점)
  const pol = model.politics;
  const polPill = el('button', { className: `v2-pill v2-pol-pill${pol.over ? ' is-over' : ''}${pol.pending ? ' is-pending' : ''}`, type: 'button' });
  polPill.dataset.action = pol.action;
  polPill.setAttribute('aria-label', `${pol.label} ${pol.direct}/${pol.cap}${pol.badge ? ` · ${pol.badge}` : ''}`);
  polPill.append(span(pol.label, 'v2-pol-pill-k'), span(`${pol.direct}/${pol.cap}`, 'v2-num'));
  // 반란 단계 배지(동요·파벌 요구·거병 직전 n·내전)
  if (pol.badge) {
    const badge = span(pol.badge, `v2-pol-pill-badge is-${pol.stage}`);
    badge.dataset.stage = pol.stage;
    polPill.append(badge);
  }
  polPill.addEventListener('click', () => handlers.action(pol.action));
  extras.append(polPill);

  const side = el('div', { className: 'v2-top-right' });
  const menuBtn = el('button', { className: `v2-square v2-menu-btn${menuOpen ? ' on' : ''}`, type: 'button' });
  menuBtn.dataset.action = 'v2:menu';
  menuBtn.setAttribute('aria-label', '메뉴');
  menuBtn.setAttribute('aria-expanded', menuOpen ? 'true' : 'false');
  menuBtn.append(el('span', { className: 'v2-grid4' }, [el('i'), el('i'), el('i'), el('i')]));
  menuBtn.addEventListener('click', () => handlers.action('v2:menu'));
  side.append(menuBtn, iconButton(model.profile, handlers, 'v2-square v2-profile'), iconButton(model.map, handlers, 'v2-square v2-map-btn'));
  if (menuOpen) {
    const drop = el('div', { className: 'v2-dropdown' });
    drop.setAttribute('role', 'menu');
    for (const item of model.menu) {
      const b = iconButton(item, handlers, 'v2-drop-item');
      b.setAttribute('role', 'menuitem');
      drop.append(b);
    }
    side.append(drop);
  }

  top.append(el('div', { className: 'v2-top-left' }, [res, extras]), side);
  return top;
}

export function buildQueueRail(model: WorldHudModel, handlers: V2HudHandlers): HTMLElement {
  const rail = el('nav', { className: 'v2-queue' });
  rail.setAttribute('aria-label', '진행 알림');
  for (const item of model.queue) rail.append(iconButton(item, handlers, 'v2-queue-btn'));
  return rail;
}

export function buildBottomHud(model: WorldHudModel, handlers: V2HudHandlers): HTMLElement {
  const bottom = el('footer', { className: 'v2-bottom' });
  const left = el('div', { className: 'v2-bottom-left' });
  for (const item of model.bottomLeft) left.append(iconButton(item, handlers, 'v2-dock-btn v2-home'));
  const toast = el('div', { className: 'v2-toast-slot' });
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  const right = el('div', { className: 'v2-bottom-right' });
  // 행군 중 표시(아이콘 + 남은 시간)
  if (model.march) right.append(iconButton(model.march, handlers, 'v2-march-ind'));
  if (model.quest) {
    const quest = el('button', { className: 'v2-quest', type: 'button' });
    quest.dataset.action = model.quest.action;
    quest.append(span(model.quest.label, 'v2-quest-text'), icon('scroll', 'v2-icon v2-quest-icon'));
    const action = model.quest.action;
    quest.addEventListener('click', () => handlers.action(action));
    right.append(quest);
  }
  const dock = el('div', { className: 'v2-bottom-dock' });
  for (const item of model.bottomRight) dock.append(iconButton(item, handlers, 'v2-dock-btn'));
  right.append(dock);
  bottom.append(left, toast, right);
  return bottom;
}

/** 1초마다: 다시 만들지 않고 숫자·배지만 고친다. */
export function patchHud(root: ParentNode, model: WorldHudModel): void {
  for (const r of model.resources) {
    const pill = root.querySelector<HTMLElement>(`.v2-res-pill[data-res="${r.id}"]`);
    if (!pill) continue;
    pill.classList.toggle('is-full', r.full);
    const num = pill.querySelector('.v2-num');
    const rate = pill.querySelector('.v2-rate');
    const fill = pill.querySelector<HTMLElement>('.v2-bar b');
    if (fill) fill.style.width = `${Math.round(r.fraction * 100)}%`;
    if (num) num.textContent = compactNumber(r.amount);
    if (rate) rate.textContent = `+${compactNumber(r.perHour)}`;
  }
  for (const x of model.extras) {
    const num = root.querySelector(`.v2-extra-pill[data-extra="${x.id}"] .v2-num`);
    if (num) num.textContent = compactNumber(x.value);
  }
  for (const item of [...model.queue, ...model.bottomRight, ...(model.march ? [model.march] : [])]) {
    for (const btn of root.querySelectorAll<HTMLElement>(`[data-item="${item.id}"]`)) {
      const badge = btn.querySelector<HTMLElement>('.v2-badge');
      if (badge) {
        badge.textContent = badgeLabel(item.count);
        badge.hidden = !badgeLabel(item.count);
      }
      const sub = btn.querySelector<HTMLElement>('.v2-btn-sub');
      if (sub && item.sub !== undefined) {
        sub.textContent = item.sub;
        sub.hidden = !item.sub;
      }
    }
  }
}
