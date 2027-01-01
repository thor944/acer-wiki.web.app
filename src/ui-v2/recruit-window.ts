/**
 * v2 `병사 모집` 창(건물 정보 | 병사 모집 탭).
 *
 *   [건물 정보][병사 모집]                       ← 어두운 창틀 위 탭
 *   ▶ 군대 선택 ·········· (N/상한)              ← 리본 제목 + 점선 + 개수 알약
 *   [ + ] [팀 1 ⛑ n ✓] [팀 2 ⛑ n 외출]           ← 군대 카드(선택 = 초록 테두리 + 체크). [+] = 군대 추가(병종 골라 모집 → 새 부대)
 *   [병종 해제 n]                                ← 군영 Lv.1·2·5·7·10·12 에 닿아 해제가 남았을 때만. 누르면 3지선다 상자
 *   ┌ 부대 실루엣 3개
 *   │ 병사 선택 - - - - -  [병종][🔒][🔒][🔒][🔒]
 *   │ 모집 비용 - - - - -  식량 · 인구 · 시간      [모집]
 *   └
 *   ▶ 모집 대기열(n/6)  [1][2][3][4🔒][5🔒][6🔒]
 *
 * 그림은 우리 도트 리소스(병종 스프라이트·icons.ts)와 이 파일의 자체 도트만 쓴다.
 * 화면 안 선택은 기존 `recruitUi`(rui:*)를 그대로 쓰고, 모집은 `recruit:<병종>:<수>` 액션으로 보낸다.
 */
import { specs } from '../spec';
import { armyCap, squadCap } from '../core/management';
import { draftPicksLeft } from '../core/draft';
import { armyTabs, canAddArmy, releaseView, fmtCountdown, recruitPlan, recruitQueueView, soldierSlots, recruitTeam, clampRecruitCount, recruitCountMax, DEFAULT_RECRUIT_COUNT } from '../core/recruit-view';
import type { GameState } from '../core/types';
import { parsePixelArt, pixelArtSvg } from '../skins/assets/pixel';
import { soldierName, soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { recruitUi, resolvedSoldier, resolvedSquad } from '../ui/recruit-panel';
import { releaseBoxModel } from './soldier-model';
import { buildReleaseBox, releaseUi } from './soldier-window';
import type { PanelContext } from '../ui/panels';
import { unitThumb } from '../ui/sprites';

/** 대기열 칸 수(화면, 최소). 한도를 넘는 칸은 잠금으로, 정책으로 한도가 늘면 그만큼 더 그린다. */
export const QUEUE_SLOTS = 6;
/** 병사 선택 한 줄 칸 수. */
export const SOLDIER_SLOTS = 5;

// ── 자체 도트 ──

export const LOCK = parsePixelArt(
  ['...kkkk...', '..kwllwk..', '.kl....lk.', '.kl....lk.', 'kkkkkkkkkk', 'kyyyyyyyYk', 'kyyyYYyyYk', 'kyyyYYyyYk', 'kyyyyyyyYk', 'kYYYYYYYYk', 'kkkkkkkkkk'],
  { y: '#FFD352', Y: '#DE9A52', l: '#B9B4AA', w: '#F4F1EA', k: '#523C39' },
);
const SILHOUETTE = parsePixelArt(
  ['....ss....', '...ssss...', '..ssssss..', '..ssssss..', 'ssssssssss', '...ssss...', '..ssssss..', '.ssssssss.', '.ssssssss.', '.ssssssss.'],
  { s: '#CEBEAD' },
);
export const CHECK = parsePixelArt(['.......w', '......ww', 'w....ww.', 'ww..ww..', '.wwww...', '..ww....'], { w: '#FFFFFF' });
const SOLDIER = parsePixelArt(
  ['....rr....', '...llll...', '..llllll..', '.llllllll.', '...wwww...', '...wkwk...', '...wwww...', '..rrrrrr..', '..rrrrrr..', '...N..N...'],
  { r: '#C0392B', l: '#A7A29A', w: '#F2D3B1', k: '#3b2a1e', N: '#6E4628' },
);

export function pixel(art: ReturnType<typeof parsePixelArt>, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}

export function portrait(skin: Skin, soldierId: string, className: string): HTMLElement {
  const url = soldierSpriteUrl(skin, soldierId);
  const img = unitThumb(url, `${className} v2-sprite`, spriteScale(skin, soldierSpriteKey(soldierId)));
  return img ?? pixel(SOLDIER, className);
}

export function nameOf(skin: Skin, id: string): string {
  const s = specs.soldiers.soldiers.find((x) => x.id === id);
  return s ? soldierName(skin, s) : id;
}

// ── 모델 ──

export interface ArmyCardModel {
  /** 'new' = `+` 카드 */
  key: number | 'new';
  label: string;
  count: number;
  selected: boolean;
  disabled: boolean;
  /** 외출·가득 참 */
  badge: string | null;
  soldierId: string | null;
}

export interface QueueSlotModel {
  no: number;
  locked: boolean;
  soldierId: string | null;
  /** 늘 1명. 예전 세이브의 여러 명 주문만 2 이상이다 */
  count: number;
  left: string;
}

export interface RecruitWindowModel {
  armyUsed: number;
  armyCap: number;
  /** 팀당 인원 상한(거점 레벨) */
  squadCap: number;
  cards: ArmyCardModel[];
  squad: number | 'new';
  soldierId: string | null;
  slots: { soldierId: string | null; locked: boolean; selected: boolean; unlockLevel: number }[];
  /** 부대 실루엣(최대 3): 채워진 수만큼 병종 그림, 나머지는 빈 실루엣 */
  silhouettes: (string | null)[];
  cost: { food: string; population: string; time: string; short: boolean };
  /** 모집 수(1명 단위)와 고를 수 있는 최대(빈 칸·팀 빈 자리) = [최대]를 눌렀을 때의 수 */
  count: number;
  countMax: number;
  action: string | null;
  canRecruit: boolean;
  reason: string | null;
  free: boolean;
  queueUsed: number;
  queueLimit: number;
  queue: QueueSlotModel[];
  /** 남은 병종 해제 횟수(0 이면 [병종 해제] 버튼을 숨긴다) */
  releaseLeft: number;
  /** 해제 3지선다 상자를 보여 주는가 */
  releaseOpen: boolean;
}

/** 군대 카드 순서: 충원 가능한 팀이 먼저, 그다음 가득 참·외출(같은 상태면 최근 팀부터). */
export function armyCardOrder(tabs: { index: number; status: string }[]): number[] {
  const rank = (s: string) => (s === 'ready' ? 0 : s === 'full' ? 1 : 2);
  return [...tabs].sort((a, b) => rank(a.status) - rank(b.status) || b.index - a.index).map((x) => x.index);
}

export function recruitWindowModel(skin: Skin, state: GameState): RecruitWindowModel {
  const squad = resolvedSquad(state);
  const tabs = armyTabs(state);
  const cards: ArmyCardModel[] = [
    { key: 'new', label: '+', count: 0, selected: squad === 'new', disabled: !canAddArmy(state), badge: null, soldierId: null },
  ];
  for (const index of armyCardOrder(tabs)) {
    const tab = tabs[index];
    cards.push({
      key: tab.index,
      label: `${t(skin, 'v2Team', '팀')} ${tab.index + 1}`,
      count: tab.count,
      selected: squad === tab.index,
      disabled: tab.status === 'out',
      badge: tab.status === 'out' ? t(skin, 'armyOut', '외출') : tab.status === 'full' ? t(skin, 'armyFull', '가득 참') : null,
      soldierId: tab.soldierId,
    });
  }
  const soldierId = resolvedSoldier(state, squad);
  const all = soldierSlots(state);
  const shown = [...all.filter((x) => !x.locked), ...all.filter((x) => x.locked)].slice(0, Math.max(SOLDIER_SLOTS, all.filter((x) => !x.locked).length));
  const slots: RecruitWindowModel['slots'] = shown.map((s) => ({ soldierId: s.soldierId, locked: s.locked, selected: !s.locked && s.soldierId === soldierId, unlockLevel: s.unlockLevel }));
  while (slots.length < SOLDIER_SLOTS) slots.push({ soldierId: null, locked: true, selected: false, unlockLevel: 0 });

  const squadState = typeof squad === 'number' ? state.army[squad] : undefined;
  const filled = squadState ? Math.min(3, Math.ceil((squadState.count / Math.max(1, tabs[squad as number]?.cap ?? 1)) * 3)) : 0;
  const silhouettes = [0, 1, 2].map((i) => (squadState && i < filled ? squadState.soldierId : null));

  let count = DEFAULT_RECRUIT_COUNT;
  let cost = { food: '-', population: '-', time: '-', short: false };
  let action: string | null = null;
  let canRecruit = false;
  let reason: string | null = null;
  let free = false;
  let team: string | undefined;
  if (soldierId) {
    team = recruitTeam(state, squad, soldierId);
    count = clampRecruitCount(state, recruitUi.count, team);
    const plan = recruitPlan(state, soldierId, count, team);
    const food = plan.lines.find((l) => l.key === 'food');
    cost = {
      food: food ? String(Math.ceil(food.amount)) : '0',
      population: String(plan.population),
      time: fmtCountdown(plan.seconds),
      short: plan.lines.some((l) => l.short),
    };
    // 끝나면 고른 팀에 바로 넣는다([+] 면 새 팀).
    action = `recruit:${soldierId}:${plan.count}:army:${team}`;
    canRecruit = plan.ok && plan.count > 0;
    reason = plan.ok ? null : plan.reason;
    free = plan.free;
  }

  const view = recruitQueueView(state);
  const queue: QueueSlotModel[] = [];
  for (let i = 0; i < Math.max(QUEUE_SLOTS, view.limit); i += 1) {
    const card = view.cards[i];
    queue.push({
      no: i + 1,
      locked: i >= view.limit,
      soldierId: card?.soldierId ?? null,
      count: card?.count ?? 0,
      left: card ? fmtCountdown(card.secondsLeft) : '',
    });
  }

  return {
    armyUsed: state.army.length,
    armyCap: armyCap(state),
    squadCap: squadCap(state),
    cards,
    squad,
    soldierId,
    slots,
    silhouettes,
    cost,
    count,
    countMax: recruitCountMax(state, team),
    action,
    canRecruit,
    reason,
    free,
    queueUsed: view.used,
    queueLimit: view.limit,
    queue,
    releaseLeft: draftPicksLeft(state),
    releaseOpen: recruitUi.releaseOpen && draftPicksLeft(state) > 0,
  };
}

// ── DOM ──

export interface RecruitWindowHandlers {
  act(action: string): void;
  tab(id: 'building' | 'recruit'): void;
  close(): void;
  /** 아직 없는 기능(병사 도감 등) 안내 */
  soon?(): void;
}

function ribbon(text: string, sub?: string): HTMLElement {
  const node = el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]);
  if (sub) node.append(span(sub, 'rw-ribbon-sub'));
  return node;
}

function sectionHead(text: string, sub?: string, right?: string): HTMLElement {
  const head = el('div', { className: 'rw-head' }, [ribbon(text, sub), el('i', { className: 'rw-dots' })]);
  if (right !== undefined) head.append(span(right, 'rw-count'));
  return head;
}

function label(text: string): HTMLElement {
  return el('div', { className: 'rw-label' }, [span(text, 'rw-label-text'), el('i', { className: 'rw-dash' })]);
}

function armyCard(skin: Skin, card: ArmyCardModel, cap: number, handlers: RecruitWindowHandlers): HTMLElement {
  const btn = el('button', { className: 'rw-card', type: 'button' });
  btn.classList.toggle('is-add', card.key === 'new');
  btn.classList.toggle('is-selected', card.selected);
  btn.classList.toggle('is-out', card.disabled && card.key !== 'new');
  btn.dataset.squad = String(card.key);
  const action = `rui:squad:${card.key}`;
  btn.dataset.action = action;
  btn.setAttribute('aria-pressed', String(card.selected));
  if (card.key === 'new') {
    btn.setAttribute('aria-label', t(skin, 'addArmy', '군대 추가'));
    btn.append(span('+', 'rw-plus'));
  } else {
    btn.setAttribute('aria-label', `${card.label} ${card.count}${card.badge ? ` ${card.badge}` : ''}`);
    btn.append(
      span(card.label, 'rw-card-name'),
      el('span', { className: 'rw-card-row' }, [icon('helmet', 'v2-px'), el('span', { className: 'rw-card-count' }, [span(String(card.count), 'rw-card-now'), span(`/${cap}`, 'rw-card-cap')])]),
    );
    if (card.badge) btn.append(span(card.badge, 'rw-card-badge'));
    if (card.selected) btn.append(pixel(CHECK, 'rw-check'));
  }
  if (card.disabled && card.key === 'new') btn.disabled = true;
  else btn.addEventListener('click', () => handlers.act(action));
  return btn;
}

/** 후보가 바뀌면(해제·초기화) 고른 카드와 미리 보기 레벨을 잊는다. */
function releaseBox(ctx: PanelContext, handlers: RecruitWindowHandlers): HTMLElement {
  const { skin, state } = ctx;
  releaseView(state, null); // 후보를 먼저 만들어 둔다(첫 화면에서 묶음 키가 바뀌지 않게)
  const key = `${state.draft?.round ?? 0}:${(state.draft?.choices ?? []).join(',')}`;
  if (releaseUi.key !== key) {
    releaseUi.key = key;
    releaseUi.picked = false;
    releaseUi.level = null;
  }
  const m = releaseBoxModel(skin, state, releaseUi.picked ? recruitUi.release : null, releaseUi.level);
  return buildReleaseBox(skin, m, {
    select: (index) => {
      if (recruitUi.release !== index) releaseUi.level = null;
      releaseUi.picked = true;
      handlers.act(`rui:release:${index}`);
    },
    level: (level) => {
      releaseUi.level = level;
      handlers.act(`rui:release:${recruitUi.release}`);
    },
    reset: () => handlers.act('draft:reroll'),
    pick: (action) => handlers.act(action),
    soon: () => handlers.soon?.(),
  });
}

export function buildRecruitWindow(ctx: PanelContext, handlers: RecruitWindowHandlers): HTMLElement {
  const { skin, state } = ctx;
  const m = recruitWindowModel(skin, state);

  const overlay = el('div', { className: 'v2-recruit-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const win = el('section', { className: 'rw-window' });
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-label', t(skin, 'recruitTab', '병사 모집'));

  // 탭
  const tabs = el('div', { className: 'rw-tabs', role: 'tablist' });
  for (const [id, text] of [
    ['building', t(skin, 'tabBuilding', '건물 정보')],
    ['recruit', t(skin, 'recruitTab', '병사 모집')],
  ] as const) {
    const tab = el('button', { className: `rw-tab${id === 'recruit' ? ' is-active' : ''}`, type: 'button', textContent: text });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(id === 'recruit'));
    tab.dataset.tab = id;
    tab.addEventListener('click', () => handlers.tab(id));
    tabs.append(tab);
  }

  const body = el('div', { className: 'rw-body' });
  body.dataset.squad = String(m.squad);

  // 군대 선택
  const cards = el('div', { className: `rw-cards${m.cards.length > 3 ? ' is-many' : ''}` });
  for (const card of m.cards) cards.append(armyCard(skin, card, m.squadCap, handlers));
  body.append(sectionHead(t(skin, 'armySelect', '군대 선택'), undefined, `${m.armyUsed}/${m.armyCap}`), cards);

  // 군영 해제 레벨에 닿았을 때만: [병종 해제 n] → 3지선다 상자(군대 선택과 따로)
  if (m.releaseLeft > 0) {
    const open = m.releaseOpen;
    const action = `rui:releaseOpen:${open ? 0 : 1}`;
    const toggle = el('button', { className: `rw-release-toggle${open ? ' is-open' : ''}`, type: 'button' });
    toggle.dataset.action = action;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.append(span(open ? t(skin, 'releaseClose', '모집으로 돌아가기') : t(skin, 'releaseSoldierBtn', '새 병종 해제'), 'rw-release-text'), span(String(m.releaseLeft), 'rw-release-left'));
    toggle.addEventListener('click', () => handlers.act(action));
    body.append(toggle);
  }

  if (m.releaseOpen) {
    body.append(el('div', { className: 'rw-box rw-release is-v2' }, [releaseBox(ctx, handlers)]));
  } else {
    const box = el('div', { className: 'rw-box' });
    const sil = el('div', { className: 'rw-silhouettes' });
    for (const id of m.silhouettes) sil.append(id ? portrait(skin, id, 'rw-sil is-filled') : pixel(SILHOUETTE, 'rw-sil'));
    box.append(sil, label(t(skin, 'soldierSelect', '병사 선택')));

    const slots = el('div', { className: 'rw-slots' });
    for (const slot of m.slots) {
      if (slot.locked || !slot.soldierId) {
        const lock = el('div', { className: 'rw-slot is-locked' });
        if (slot.soldierId) {
          lock.dataset.soldier = slot.soldierId;
          lock.title = `Lv.${slot.unlockLevel}`;
        }
        lock.append(pixel(LOCK, 'rw-lock'));
        slots.append(lock);
        continue;
      }
      const action = `rui:soldier:${slot.soldierId}`;
      const btn = el('button', { className: `rw-slot${slot.selected ? ' is-selected' : ''}`, type: 'button' });
      btn.dataset.action = action;
      btn.dataset.soldier = slot.soldierId;
      btn.setAttribute('aria-label', nameOf(skin, slot.soldierId));
      btn.setAttribute('aria-pressed', String(slot.selected));
      btn.append(portrait(skin, slot.soldierId, 'rw-slot-art'));
      btn.addEventListener('click', () => handlers.act(action));
      slots.append(btn);
    }
    box.append(slots, label(t(skin, 'recruitCost', '모집 비용')));

    const costs = el('div', { className: `rw-costs${m.cost.short ? ' is-short' : ''}` }, [
      el('div', { className: 'rw-cost-row' }, [
        el('span', { className: 'rw-cost' }, [icon('food', 'v2-px'), span(m.cost.food, 'rw-cost-num')]),
        el('span', { className: 'rw-cost' }, [icon('helmet', 'v2-px'), span(m.cost.population, 'rw-cost-num')]),
      ]),
      el('div', { className: 'rw-cost-row' }, [el('span', { className: 'rw-cost' }, [icon('hourglass', 'v2-px'), span(m.cost.time, 'rw-cost-num')])]),
    ]);
    // 1명 단위 수량: − n명 + · 최대
    const step = (text: string, aria: string, next: number, off: boolean, cls = 'hw-step') => {
      const b = el('button', { className: cls, type: 'button', textContent: text });
      b.dataset.action = `rui:count:${next}`;
      b.setAttribute('aria-label', aria);
      b.disabled = off || !m.soldierId;
      b.addEventListener('click', () => handlers.act(`rui:count:${next}`));
      return b;
    };
    const amount = el('div', { className: 'hw-stepper rw-stepper' }, [
      step('−', t(skin, 'recruitLess', '1명 줄이기'), m.count - 1, m.count <= 1),
      span(`${m.count}${t(skin, 'personCount', '명')}`, 'hw-count'),
      step('+', t(skin, 'recruitMore', '1명 늘리기'), m.count + 1, m.count >= m.countMax),
      step(t(skin, 'max', '최대'), `${t(skin, 'max', '최대')} ${m.countMax}${t(skin, 'personCount', '명')}`, m.countMax, m.count === m.countMax, 'hw-step rw-max'),
    ]);
    const go = el('button', { className: `rw-go${m.free ? ' is-free' : ''}`, type: 'button', textContent: m.free ? t(skin, 'freeRecruit', '무료 모집') : t(skin, 'recruit', '모집') });
    if (m.action) go.dataset.action = m.action;
    if (!m.canRecruit || !m.action) {
      go.disabled = true;
      if (m.reason) go.title = m.reason;
    } else {
      const action = m.action;
      go.addEventListener('click', () => handlers.act(action));
    }
    box.append(el('div', { className: 'rw-cost-wrap' }, [costs, el('div', { className: 'rw-go-col' }, [amount, go])]));
    if (m.reason) box.append(el('p', { className: 'rw-reason', textContent: m.reason }));
    body.append(box);
  }

  // 모집 대기열
  const queue = el('div', { className: 'rw-queue' });
  for (const slot of m.queue) {
    const cell = el('div', { className: `rw-q${slot.no === 1 ? ' is-first' : ''}${slot.locked ? ' is-locked' : ''}${slot.soldierId ? ' is-busy' : ''}` });
    cell.dataset.no = String(slot.no);
    if (slot.soldierId) {
      cell.append(portrait(skin, slot.soldierId, 'rw-q-art'), span(slot.left, 'rw-q-left'));
      if (slot.count > 1) cell.append(span(`×${slot.count}`, 'rw-q-count'));
      cell.title = `${nameOf(skin, slot.soldierId)}${slot.count > 1 ? ` ×${slot.count}` : ''}`;
    } else if (slot.locked) {
      cell.append(pixel(LOCK, 'rw-lock rw-q-lock'));
    }
    cell.append(span(String(slot.no), 'rw-q-no'));
    queue.append(cell);
  }
  body.append(sectionHead(t(skin, 'recruitQueue', '모집 대기열'), `(${m.queueUsed}/${m.queueLimit})`), queue);

  win.append(tabs, body);
  const back = el('button', { className: 'rw-back', type: 'button' });
  back.setAttribute('aria-label', t(skin, 'back', '뒤로'));
  back.append(el('i'));
  back.addEventListener('click', () => handlers.close());
  overlay.append(el('div', { className: 'rw-frame' }, [win, back]));
  return overlay;
}
