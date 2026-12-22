import { specs } from '../spec';
import { button, el, span } from './dom';
import { rewardLabels, soldierName, t, type Skin } from '../skins';
import type { BattleRewards, GameState, TroopStack } from '../core/types';
import { troopCards, type TroopCard } from '../core/dispatch';
import { battleCard, battleLog, type BattleCardModel } from '../core/battle-log';
import { pendingChests, rewardText, sumRewards } from '../core/treasure';
import { formatBattleClock } from '../core/battle-field';
import { unitSpriteScaleFor, unitSpriteUrlFor, unitThumb } from './sprites';
import { fmtClock, tileInfo } from './model';
import type { ModalTabModel } from './modal';
import type { PanelContext, PanelResult } from './panels';

/**
 * `[모든 군대] | [영지] | [전투 보고]` 군대 창.
 * - 모든 군대: `모든 군대` / `현재 지역의 군대` 필터, 팀 카드(팀명·위치·유닛 아이콘·상태) + `보물상자*N 획득` 링크.
 * - 영지: 다른 작업(영지 수량·토지 레벨표)이 채운다. 여기서는 자리만 잡는다.
 * - 전투 보고: 전투 카드(승리/패배·시각·좌표·소요 시간·참전 군대·처치·사망) + [통계]·[다시보기].
 * 버튼은 ctx.act 로 앱에 넘긴다: `troops-filter:<all|local>` · `chest:popup` · `report:stats:<id>` · `report:replay:<id>`.
 */
export type TroopsTab = 'armies' | 'territory' | 'reports';
export type ArmyFilter = 'all' | 'local';

export const TROOPS_TABS: ModalTabModel[] = [
  { id: 'armies', label: '모든 군대' },
  { id: 'territory', label: '영지' },
  { id: 'reports', label: '전투 보고' },
];

/** 탭 문자열 → 탭·필터(`armies:local` = 모든 군대 탭의 현재 지역 필터). */
export function parseTroopsTab(tab: string | undefined): { tab: TroopsTab; filter: ArmyFilter } {
  const [head, sub] = (tab ?? 'armies').split(':');
  const id: TroopsTab = head === 'territory' || head === 'reports' ? head : 'armies';
  return { tab: id, filter: sub === 'local' ? 'local' : 'all' };
}

export function filterTroops(cards: readonly TroopCard[], filter: ArmyFilter): TroopCard[] {
  return filter === 'local' ? cards.filter((c) => c.local) : [...cards];
}

const STATUS_LABEL: Record<TroopCard['status'], string> = {
  idle: '본성 대기',
  stationed: '주둔',
  marching: '외출',
  garrison: '수비',
  empty: '병력 없음',
};

function soldierLabel(skin: Skin, soldierId: string): string {
  const soldier = specs.soldiers.soldiers.find((s) => s.id === soldierId);
  return soldier ? soldierName(skin, soldier) : soldierId;
}

/** 유닛 아이콘 줄(그림이 없으면 이름 첫 글자 배지). */
export function unitIcons(skin: Skin, units: readonly TroopStack[]): HTMLElement {
  const row = el('div', { className: 'troop-units' });
  for (const unit of units) {
    const name = soldierLabel(skin, unit.soldierId);
    const cell = el('div', { className: 'troop-unit', title: `${name} Lv.${unit.level} ×${unit.count}` });
    cell.dataset.soldier = unit.soldierId;
    const art = unitThumb(unitSpriteUrlFor(skin, unit.soldierId), 'troop-unit-art', unitSpriteScaleFor(skin, unit.soldierId));
    cell.append(art ?? span(name.slice(0, 1), 'troop-unit-glyph'), span(String(unit.count), 'troop-unit-count'));
    row.append(cell);
  }
  if (units.length === 0) row.append(span('병력 없음', 'troop-units-empty'));
  return row;
}

function troopCardNode(ctx: PanelContext, card: TroopCard): HTMLElement {
  const node = el('article', { className: `troop-card status-${card.status}` });
  node.dataset.troop = card.id;
  const total = card.units.reduce((n, u) => n + u.count, 0);
  node.append(
    el('header', { className: 'troop-head' }, [
      el('b', { className: 'troop-name', textContent: card.name }),
      span(STATUS_LABEL[card.status], 'troop-status'),
      span(`${total}기`, 'troop-total'),
    ]),
    el('div', { className: 'troop-loc', textContent: card.location }),
    unitIcons(ctx.skin, card.units),
  );
  if (card.chests > 0) {
    node.append(
      button(`보물상자*${card.chests} 획득`, () => ctx.act('chest:popup'), {
        class: 'chest-link',
        dataset: { action: 'chest:popup', count: String(card.chests) },
      }),
    );
  }
  return node;
}

function armiesBody(ctx: PanelContext, filter: ArmyFilter): HTMLElement {
  const body = el('div', { className: 'panel-body troops-body' });
  const chips = el('div', { className: 'troops-filter', role: 'tablist' });
  for (const [id, label] of [
    ['all', '모든 군대'],
    ['local', '현재 지역의 군대'],
  ] as const) {
    chips.append(
      button(label, () => ctx.act(`troops-filter:${id}`), {
        class: `troops-chip${filter === id ? ' active' : ''}`,
        dataset: { action: `troops-filter:${id}`, filter: id },
        aria: { 'aria-selected': String(filter === id) },
      }),
    );
  }
  body.append(chips);
  const cards = filterTroops(troopCards(ctx.state), filter);
  const list = el('div', { className: 'troop-list' });
  for (const card of cards) list.append(troopCardNode(ctx, card));
  if (cards.length === 0) list.append(el('p', { className: 'panel-note', textContent: '이 지역에 있는 군대가 없습니다.' }));
  body.append(list);
  return body;
}

/** 영지 탭 자리(영지 수량·토지 레벨표는 별도 작업에서 채운다). */
export function territoryTabPlaceholder(_ctx: PanelContext): HTMLElement {
  return el('div', { className: 'panel-body troops-territory empty', textContent: '영지 정보를 준비 중입니다.' });
}

export function reportCardNode(ctx: PanelContext, card: BattleCardModel): HTMLElement {
  const info = tileInfo(ctx.skin, ctx.state, card.index);
  const node = el('article', { className: `report-card ${card.won ? 'won' : 'lost'}` });
  node.dataset.report = String(card.id);
  const stat = (label: string, value: string, cls: string) =>
    el('div', { className: `report-stat ${cls}` }, [span(label, 'report-stat-label'), el('b', { textContent: value })]);
  node.append(
    el('header', { className: 'report-head' }, [
      span(card.won ? '승리' : '패배', `report-badge ${card.won ? 'won' : 'lost'}`),
      span(card.defense ? '방어전' : '출정', 'report-kind'),
      span(fmtClock(card.at), 'report-time'),
    ]),
    el('div', { className: 'report-where', textContent: info?.title ?? `(${card.x},${card.y})` }),
    el('div', { className: 'report-stats' }, [
      stat('전투 소요 시간', formatBattleClock(card.durationMs), 'duration'),
      stat('참전 군대 수', String(card.armies), 'armies'),
      stat('처치 수', String(card.kills), 'kills'),
      stat('사망 수', String(card.deaths), 'deaths'),
    ]),
    el('div', { className: 'report-actions' }, [
      button('통계', () => ctx.act(`report:stats:${card.id}`), {
        class: 'report-btn stats',
        dataset: { action: 'report-stats', report: String(card.id) },
      }),
      button('다시보기', () => ctx.act(`report:replay:${card.id}`), {
        class: 'report-btn replay primary',
        dataset: { action: 'report-replay', report: String(card.id) },
        ...(card.replayable ? {} : { disabled: true, title: '출전 명단이 없는 예전 기록입니다' }),
      }),
    ]),
  );
  return node;
}

function reportsBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body reports-body' });
  const entries = battleLog(ctx.state);
  if (entries.length === 0) {
    body.append(el('p', { className: 'panel-note', textContent: '아직 전투 기록이 없습니다.' }));
    return body;
  }
  const list = el('div', { className: 'report-list' });
  for (const entry of entries) list.append(reportCardNode(ctx, battleCard(ctx.state, entry)));
  body.append(list);
  return body;
}

export function troopsPanel(ctx: PanelContext, rawTab?: string): PanelResult {
  const { tab, filter } = parseTroopsTab(rawTab);
  const body = tab === 'reports' ? reportsBody(ctx) : tab === 'territory' ? territoryTabPlaceholder(ctx) : armiesBody(ctx, filter);
  return {
    title: t(ctx.skin, 'troops', '군대'),
    tabs: TROOPS_TABS,
    activeTab: tab,
    body,
  };
}

// ── 보물상자 2단계 팝업 ────────────────────────────────────────────────────

export interface ChestPopupHandlers {
  open(): void;
  claim(): void;
  close(): void;
}

/** 미수령 상자 요약: 상자 수, 아직 안 연 수, 연 상자의 보상 합. */
export function chestSummary(state: GameState): { total: number; unopened: number; opened: number; rewards: BattleRewards } {
  const list = pendingChests(state);
  const opened = list.filter((c) => c.opened);
  return { total: list.length, unopened: list.length - opened.length, opened: opened.length, rewards: sumRewards(opened.map((c) => c.chest.rewards)) };
}

/** 1단계: 상자 목록 + [열기]. 2단계(연 상자가 있으면): 획득 자원 + [수령]. */
export function buildChestPopup(skin: Skin, state: GameState, handlers: ChestPopupHandlers): HTMLElement {
  const summary = chestSummary(state);
  const step = summary.unopened > 0 ? 'closed' : 'opened';
  const overlay = el('div', { className: 'chest-popup-backdrop' });
  const box = el('div', { className: `chest-popup step-${step}`, role: 'dialog' });
  box.dataset.step = step;
  box.setAttribute('aria-label', '보물상자');
  const close = button('✕', () => handlers.close(), { class: 'chest-close', dataset: { action: 'chest-close' }, aria: { 'aria-label': '닫기' } });
  box.append(el('h3', { textContent: '보물상자' }), close);
  if (summary.total === 0) {
    box.append(el('p', { className: 'panel-note', textContent: '받을 보물상자가 없습니다.' }));
  } else if (step === 'closed') {
    const grid = el('div', { className: 'chest-grid' });
    for (const entry of pendingChests(state)) {
      const tile = state.tiles[entry.index];
      const cell = el('div', { className: `chest-cell chest-${entry.chest.grade}${entry.opened ? ' opened' : ''}` }, [
        el('i', { className: 'chest-glyph' }),
        span(entry.chest.name, 'chest-name'),
        span(`(${tile?.x ?? 0},${tile?.y ?? 0})`, 'chest-from'),
      ]);
      cell.dataset.grade = entry.chest.grade;
      grid.append(cell);
    }
    box.append(
      el('p', { className: 'chest-count', textContent: `보물상자 ${summary.unopened}개` }),
      grid,
      button('열기', () => handlers.open(), { class: 'chest-btn primary', dataset: { action: 'chest-open' } }),
    );
  } else {
    const labels = rewardLabels(skin);
    const list = el('ul', { className: 'chest-rewards' });
    for (const [key, value] of Object.entries(summary.rewards)) {
      if (typeof value !== 'number' || value === 0) continue;
      const item = el('li', { className: 'chest-reward' }, [span(labels[key] ?? key, 'chest-reward-name'), el('b', { textContent: `+${value}` })]);
      item.dataset.reward = key;
      list.append(item);
    }
    if (list.childElementCount === 0) list.append(el('li', { className: 'chest-reward empty', textContent: rewardText(summary.rewards, labels) }));
    box.append(
      el('p', { className: 'chest-count', textContent: `획득 자원 (상자 ${summary.opened}개)` }),
      list,
      button('수령', () => handlers.claim(), { class: 'chest-btn primary', dataset: { action: 'chest-claim' } }),
    );
  }
  overlay.append(box);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) handlers.close();
  });
  return overlay;
}
