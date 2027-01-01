/**
 * v2 건물 창: `건물 정보`(업그레이드) · `건물 목록`(빈 부지 → 새 건물 건설).
 *
 *   [건물 정보][병사 모집]          ← 두 번째 탭이 있는 건물만 탭, 없으면 가운데 제목
 *   ┌ 그림 · 이름 · Lv 배지 · (영지 수량)      ┐ ← 두루마리 카드 + 설명
 *   └──┬──────────────────────────────┬──┘
 *   │ Lv.1          │ Lv.2(노란 칸)  │     ← 비교표(바뀌는 값은 초록)
 *        (Lv.N 달성 시 … 해제)              ← 해금 알림(다음 레벨이면 초록, 더 위면 회색)
 *   ······· 업그레이드 비용 / 조건 ·······
 *          🪵 178  🪨 178  ⏱ 0:00:10
 *            [ 업그레이드 ]
 *
 * 창 틀(어두운 탭 바·뒤로 버튼)은 v2 `병사 모집` 창(recruit.css)과 같은 클래스를 쓴다.
 */
import type { CostLine } from '../core/recruit-view';
import { pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { SCENE_SPRITES } from '../skins/default/scene-sprites';
import { resourceName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon, type IconId } from '../ui/icons';
import { buildingArt } from '../ui/territory-scene';
import { v2BuildingArt } from './building-art';
import { buildingImageUrl, holdingImageUrl } from './building-images';
import type { BuildListCard, BuildingInfoModel } from './interior-model';

const UNLOCK_ICON: Record<string, IconId> = { soldier: 'helmet', policy: 'scroll', hero: 'heroes', gear: 'ingot', build: 'hammer' };

export interface BuildingWindowHandlers {
  /** 업그레이드·건설 (`build:<id>`) */
  act(action: string): void;
  tab(id: string): void;
  close(): void;
}

function pixel(art: PixelArt, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}

/** 창 머리 그림: 내성은 전각, 성벽은 탑, 나머지는 마당 건물 그림. */
export function buildingIcon(id: string, className: string): HTMLElement {
  if (id === 'capital') {
    // 거점은 월드맵과 같은 성 그림(사용자 제공 내성 이미지를 도트로 다듬은 것), 없으면 전각 도트
    const box = el('span', { className: `${className} is-capital` });
    box.setAttribute('aria-hidden', 'true');
    const fallback = pixel(SCENE_SPRITES.palace, 'v2-capital-px');
    const img = el('img', { className: 'v2-capital-img', src: 'sprites/v2/capital-56.png', alt: '' });
    img.addEventListener('error', () => {
      img.remove();
      fallback.style.display = '';
    });
    fallback.style.display = 'none';
    box.append(img, fallback);
    return box;
  }
  return buildingPicture(id, className);
}

/** 건물 그림: 사용자 제공 이미지가 있으면 그것을, 없거나 못 불러오면 도트를 쓴다. */
export function buildingPicture(id: string, className: string): HTMLElement {
  const url = buildingImageUrl(id) ?? holdingImageUrl(id);
  const fallback = pixel(v2BuildingArt(id) ?? buildingArt(id), className);
  if (!url) return fallback;
  const box = el('span', { className: `${className} is-image` });
  box.setAttribute('aria-hidden', 'true');
  const img = el('img', { className: 'v2-bld-img', src: url, alt: '', draggable: false });
  img.addEventListener('error', () => box.replaceWith(fallback));
  box.append(img);
  return box;
}

function costItem(skin: Skin, line: CostLine): HTMLElement {
  const item = el('span', { className: `bw-cost${line.short ? ' is-short' : ''}` });
  item.dataset.res = line.key;
  if (hasIcon(line.key)) item.append(icon(line.key, 'bw-cost-icon'));
  else item.append(span(resourceName(skin, line.key, line.key), 'bw-cost-name'));
  item.append(span(String(Math.ceil(line.amount)), 'bw-cost-num'));
  item.title = `${resourceName(skin, line.key, line.key)} ${Math.ceil(line.amount)} / ${Math.floor(line.have)}`;
  return item;
}

function clockItem(text: string, className = 'bw-time'): HTMLElement {
  return el('span', { className }, [el('i', { className: 'bw-clock' }), span(text, 'bw-time-num')]);
}

/** 창 틀: 오버레이 · 탭 바(또는 제목 바) · 본문 · 뒤로. 탭의 `badge`(예: NEW)는 탭 오른쪽 위에 붙는다. */
export function shell(
  skin: Skin,
  label: string,
  tabs: { id: string; label: string; badge?: string | null }[],
  active: string,
  handlers: BuildingWindowHandlers,
): { overlay: HTMLElement; body: HTMLElement } {
  const overlay = el('div', { className: 'v2-recruit-overlay v2-bw-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const win = el('section', { className: `rw-window bw-window${tabs.length > 0 ? ' has-tabs' : ''}` });
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-label', label);
  if (tabs.length > 0) {
    const bar = el('div', { className: 'rw-tabs', role: 'tablist' });
    for (const tab of tabs) {
      const btn = el('button', { className: `rw-tab${tab.id === active ? ' is-active' : ''}`, type: 'button', textContent: tab.label });
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(tab.id === active));
      btn.dataset.tab = tab.id;
      if (tab.badge) btn.append(span(tab.badge, 'rw-tab-new'));
      btn.addEventListener('click', () => handlers.tab(tab.id));
      bar.append(btn);
    }
    win.append(bar);
  } else {
    win.append(el('div', { className: 'bw-titlebar' }));
  }
  const body = el('div', { className: 'bw-body' });
  if (tabs.length === 0) body.append(el('h2', { className: 'bw-title', textContent: label }));
  win.append(body);
  const back = el('button', { className: 'rw-back', type: 'button' });
  back.setAttribute('aria-label', t(skin, 'back', '뒤로'));
  back.append(el('i'));
  back.addEventListener('click', () => handlers.close());
  overlay.append(el('div', { className: 'rw-frame' }, [win, back]));
  return { overlay, body };
}

export function buildBuildingInfoWindow(skin: Skin, m: BuildingInfoModel, handlers: BuildingWindowHandlers): HTMLElement {
  const title = t(skin, 'tabBuilding', '건물 정보');
  const { overlay, body } = shell(skin, `${title} · ${m.name}`, m.tabs, 'info', handlers);
  if (m.tabs.length === 0) body.querySelector('.bw-title')!.textContent = title;
  body.dataset.building = m.id;

  // 두루마리 카드
  const tags = el('div', { className: 'bw-tags' }, [span(`Lv.${m.level}`, 'bw-lv')]);
  if (m.chip) tags.append(span(m.chip, 'bw-chip'));
  const card = el('div', { className: 'bw-card' }, [
    el('div', { className: 'bw-card-head' }, [buildingIcon(m.id, 'bw-icon'), el('div', { className: 'bw-head-text' }, [el('h3', { className: 'bw-name', textContent: m.name }), tags])]),
    el('p', { className: 'bw-desc', textContent: m.description }),
    el('i', { className: 'bw-rope left' }),
    el('i', { className: 'bw-rope right' }),
  ]);
  body.append(card);

  // 비교표
  const table = el('div', { className: 'bw-table' });
  table.append(el('div', { className: 'bw-tr bw-th' }, [span(m.head.now, 'bw-td'), span(m.head.next ?? t(skin, 'maxLevel', '최대'), 'bw-td is-next')]));
  for (const r of m.rows) {
    const row = el('div', { className: 'bw-tr' }, [span(`${r.label}: ${r.now}`, 'bw-td'), span(r.next, `bw-td is-next${r.up ? ' is-up' : ''}`)]);
    table.append(row);
  }
  if (m.rows.length === 0) table.hidden = true;
  body.append(table);
  if (m.pill) {
    // 알약 버튼: 눌러서 설명을 펼치고 접는다(화면 상태 없음).
    const tip = el('p', { className: 'bw-pill-tip', textContent: m.pill.text });
    tip.hidden = true;
    const pill = el('button', { className: 'bw-pill', type: 'button', textContent: m.pill.label });
    pill.setAttribute('aria-expanded', 'false');
    pill.addEventListener('click', () => {
      tip.hidden = !tip.hidden;
      pill.setAttribute('aria-expanded', String(!tip.hidden));
    });
    body.append(el('div', { className: 'bw-pill-row' }, [pill, tip]));
  }

  const foot = el('div', { className: 'bw-foot' });
  if (m.unlock) {
    const ic = UNLOCK_ICON[m.unlock.icon];
    foot.append(el('div', { className: `bw-unlock${m.unlock.next ? ' is-next' : ''}` }, [icon(ic, 'bw-unlock-icon'), span(m.unlock.text, 'bw-unlock-text')]));
  }
  const u = m.upgrade;
  foot.append(el('div', { className: 'bw-sec' }, [el('i'), span(u.title, 'bw-sec-title'), el('i')]));
  if (u.condition) foot.append(el('p', { className: 'bw-cond', textContent: u.condition }));
  if (u.costs.length > 0) {
    const costs = el('div', { className: 'bw-costs' });
    for (const line of u.costs) costs.append(costItem(skin, line));
    foot.append(costs);
  }
  if (u.time) {
    const time = clockItem(u.time, `bw-time${u.title === '건설 중' ? ' is-busy' : ''}`);
    if (u.timeCut) time.append(span(u.timeCut, 'bw-time-cut'));
    foot.append(time);
  }
  if (u.note) foot.append(el('p', { className: 'bw-note', textContent: u.note }));
  const go = el('button', { className: `bw-go${u.ok ? ' is-ready' : ''}`, type: 'button', textContent: t(skin, 'upgrade', '업그레이드') });
  go.dataset.action = u.action;
  if (u.ok) go.addEventListener('click', () => handlers.act(u.action));
  else {
    go.disabled = true;
    if (u.condition ?? u.note) go.title = u.condition ?? u.note ?? '';
  }
  foot.append(go);
  body.append(foot);
  return overlay;
}

/** 건물 목록 창 바꿀 점(외부 영토 건물 목록: 제목·동작·버튼 문구). */
export interface BuildListOptions {
  title?: string;
  /** 카드 → 동작 id(기본 `build:<id>`) */
  action?: (id: string) => string;
  /** 카드 → 버튼 문구(기본 `건설`) */
  goLabel?: (card: BuildListCard) => string;
}

export function buildBuildListWindow(skin: Skin, cards: BuildListCard[], handlers: BuildingWindowHandlers, opts: BuildListOptions = {}): HTMLElement {
  const { overlay, body } = shell(skin, opts.title ?? t(skin, 'buildingList', '건물 목록'), [], '', handlers);
  body.classList.add('is-list');
  const list = el('div', { className: 'bl2-list' });
  for (const c of cards) {
    const card = el('article', { className: `bl2-card${c.ok ? '' : ' is-blocked'}${c.here ? ' is-here' : ''}` });
    card.dataset.building = c.id;
    const costs = el('div', { className: 'bl2-costs' });
    for (const line of c.costs) costs.append(costItem(skin, line));
    const go = el('button', { className: 'bl2-go', type: 'button', textContent: opts.goLabel?.(c) ?? t(skin, 'construct', '건설') });
    const action = opts.action ? opts.action(c.id) : `build:${c.id}`;
    go.dataset.action = action;
    if (c.ok) go.addEventListener('click', () => handlers.act(action));
    else {
      go.disabled = true;
      go.title = c.reason ?? '';
    }
    card.append(
      buildingIcon(c.id, 'bl2-icon'),
      el('div', { className: 'bl2-text' }, [el('h3', { className: 'bl2-name', textContent: c.name }), el('p', { className: 'bl2-desc', textContent: c.description })]),
      el('div', { className: 'bl2-foot' }, [
        el('div', { className: 'bl2-cost-box' }, [span(`${t(skin, 'buildCost', '건설 비용')}:`, 'bl2-cost-label'), costs, clockItem(c.time, 'bl2-time')]),
        el('div', { className: 'bl2-act' }, [go, ...(c.ok || !c.reason ? [] : [span(c.reason.startsWith('자원 부족') ? '자원 부족' : c.reason, 'bl2-reason')])]),
      ]),
    );
    list.append(card);
  }
  if (cards.length === 0) list.append(el('p', { className: 'bl2-empty', textContent: t(skin, 'allBuilt', '지을 수 있는 건물을 모두 지었습니다.') }));
  body.append(list);
  return overlay;
}
