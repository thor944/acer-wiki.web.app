/**
 * v2 저잣거리 `거래` 탭(건물 정보 | 거래). 동맹과 자원·아이템을 맞바꾼다.
 *
 *   [건물 정보][거래]
 *   ▶ 동맹 거래 ······················ 오늘 남은 거래량 4,000/5,000
 *   저잣거리 Lv.5 · 기본 수수료 26%
 *   ┌ 거래할 동맹 ───────────────────────┐
 *   │ [● 동맹A 교역형 21%] [● 동맹B 26%]   │
 *   ├ 내는 품목 ─────────────────────────┤
 *   │ [식량][목재][석재][철][동전][고정기][두루마리][승급패]  ← 가진 양
 *   ├ 받는 품목 ─────────────────────────┤
 *   │ [ ... ]                              ← 상대 오늘 재고
 *   ├ 수량  [−] [ 1000 ] [+] [최대]        │
 *   │ 내는 양 · 수수료 · 받는 양 · 거래 후 남은 거래량 │
 *   │                        [ 거래 ]     │  ← 못 하면 회색 + 이유
 *   └────────────────────────────────────┘
 *
 * 규칙은 `core/market.ts`(견적·거래)에서 읽는다(이 파일은 화면만).
 */
import { ensureDiplomacy, isPlayerAlly } from '../core/embassy';
import { ECON_RESOURCES } from '../core/economy';
import { allyStockLeft, itemName, itemValue, marketFeePct, marketLevel, marketOf, merchantTripMinutes, merchantWaitMinutes, quoteAllyTrade, tradeLimitOf, tradeableItems, type TradeQuote } from '../core/market';
import { resourceOf } from '../core/management';
import { playerAllies } from '../core/diplomacy';
import type { GameState } from '../core/types';
import { specs } from '../spec';
import { resourceName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon } from '../ui/icons';
import { shell, type BuildingWindowHandlers } from './building-window';

/** 화면 안 선택(저장하지 않음). amount 가 null 이면 기본 수량. */
export const marketUi: { ally: string | null; give: string; want: string; amount: number | null } = { ally: null, give: 'food', want: 'wood', amount: null };

export function resetMarketUi(): void {
  marketUi.ally = null;
  marketUi.give = 'food';
  marketUi.want = 'wood';
  marketUi.amount = null;
}

// ── 모델 ──

export interface MarketAllyChip {
  id: string;
  name: string;
  color: string;
  personalityName: string;
  feePct: number;
  selected: boolean;
}

export interface MarketItemCell {
  id: string;
  name: string;
  /** 내는 쪽: 가진 양 / 받는 쪽: 상대 오늘 재고 */
  amount: number;
  selected: boolean;
  /** 같은 품목이라 고를 수 없음 */
  disabled: boolean;
}

export interface MarketWindowModel {
  level: number;
  /** 기본 수수료(교역형 할인 전). 저잣거리가 없으면 null */
  baseFeePct: number | null;
  limit: number;
  used: number;
  left: number;
  /** 거래 뒤 상인이 돌아오는 시간·지금 남은 대기(게임 분) */
  tripMinutes: number;
  waitMinutes: number;
  /** 저잣거리가 없을 때·동맹이 없을 때 안내 */
  gate: string | null;
  noAlly: string | null;
  allies: MarketAllyChip[];
  give: MarketItemCell[];
  want: MarketItemCell[];
  giveId: string;
  wantId: string;
  amount: number;
  /** 수량 −/+ 한 번에 움직이는 양 */
  step: number;
  /** 지금 낼 수 있는 최대 수량(0 이면 못 냄) */
  max: number;
  quote: TradeQuote | null;
  /** 거래 후 남는 오늘 거래량 */
  leftAfter: number;
  /** `mkt:go:<give>:<amount>:<want>:<ally>` (세력 id 에 `:` 가 있어 맨 뒤, 못 하면 null) */
  action: string | null;
  reason: string | null;
}

/** 내는 품목 가치에 맞춘 −/+ 단위: 자원 100, 철 50, 동전 20, 아이템 1. */
export function marketStep(item: string): number {
  // 자원(경제 배율 1/10)은 10 단위, 철처럼 비싼 자원은 5, 동전은 20, 아이템은 1.
  if (ECON_RESOURCES.includes(item)) return itemValue(item) >= 4 ? 5 : 10;
  if (item === 'coin') return 20;
  return 1;
}

const BLOCKING = new Set(['가진 양이 부족합니다', '오늘 거래량을 넘었습니다', '상대 재고가 부족합니다', '창고가 부족합니다']);

/** 낼 수 있는 최대 수량: 가진 양·하루 거래량·상대 재고·창고 안에서 가장 큰 값(이분 탐색, 위 조건은 수량에 단조). 거래가 아예 안 되면 0. */
export function maxTradeAmount(state: GameState, allyId: string, give: string, want: string): number {
  const remaining = Math.max(0, tradeLimitOf(state) - marketOf(state).usedValue);
  let hi = Math.min(Math.floor(resourceOf(state, give)), Math.floor(remaining / Math.max(1e-9, itemValue(give)) + 1e-9));
  let lo = 0;
  const fits = (n: number) => {
    const q = quoteAllyTrade(state, allyId, give, n, want);
    return q.ok || !BLOCKING.has(q.reason ?? '');
  };
  if (hi <= 0) return 0;
  if (!fits(hi)) {
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
  }
  // 막히지 않는 가장 큰 수량에서도 받을 양이 1 미만이면 어떤 수량도 거래할 수 없다.
  return hi > 0 && quoteAllyTrade(state, allyId, give, hi, want).ok ? hi : 0;
}

export function marketWindowModel(skin: Skin, state: GameState): MarketWindowModel {
  const d = ensureDiplomacy(state);
  const level = marketLevel(state);
  const limit = tradeLimitOf(state);
  const used = marketOf(state).usedValue;
  const left = Math.max(0, limit - used);
  const items = tradeableItems();
  if (!items.includes(marketUi.give)) marketUi.give = items[0];
  if (!items.includes(marketUi.want) || marketUi.want === marketUi.give) marketUi.want = items.find((i) => i !== marketUi.give) ?? items[0];

  const allyIds = playerAllies(d).filter((id) => {
    const f = state.factions.find((x) => x.id === id);
    return f && !f.eliminatedAt && isPlayerAlly(state, id);
  });
  if (!marketUi.ally || !allyIds.includes(marketUi.ally)) marketUi.ally = allyIds[0] ?? null;
  const allies: MarketAllyChip[] = allyIds.map((id) => {
    const f = state.factions.find((x) => x.id === id)!;
    const p = d.relations[id].personality;
    return {
      id,
      name: f.name,
      color: f.color,
      personalityName: specs.diplomacy.personalities[p].name,
      feePct: marketFeePct(level, p) ?? 0,
      selected: id === marketUi.ally,
    };
  });

  const stock = marketUi.ally ? allyStockLeft(state, marketUi.ally) : {};
  const name = (id: string) => resourceName(skin, id, itemName(id));
  const give = items.map((id) => ({ id, name: name(id), amount: Math.floor(resourceOf(state, id)), selected: id === marketUi.give, disabled: false }));
  const want = items.map((id) => ({ id, name: name(id), amount: stock[id] ?? 0, selected: id === marketUi.want, disabled: id === marketUi.give }));

  const step = marketStep(marketUi.give);
  const max = marketUi.ally && level >= 1 ? maxTradeAmount(state, marketUi.ally, marketUi.give, marketUi.want) : 0;
  const fallback = max > 0 ? Math.min(max, step * (step === 1 ? 1 : 10)) : step;
  const amount = Math.max(1, Math.floor(marketUi.amount ?? fallback));
  const quote = marketUi.ally ? quoteAllyTrade(state, marketUi.ally, marketUi.give, amount, marketUi.want) : null;

  const gate = level < 1 ? t(skin, 'mktGate', '저잣거리를 먼저 지어야 거래할 수 있습니다.') : null;
  const noAlly = allyIds.length === 0 ? t(skin, 'mktNoAlly', '동맹이 없습니다. 예조에서 동맹을 맺으면 거래할 수 있습니다.') : null;
  const reason = gate ?? noAlly ?? quote?.reason ?? null;
  const ok = !!quote?.ok && !gate && !noAlly;
  return {
    level,
    baseFeePct: marketFeePct(level),
    limit,
    used,
    left,
    tripMinutes: merchantTripMinutes(state),
    waitMinutes: merchantWaitMinutes(state),
    gate,
    noAlly,
    allies,
    give,
    want,
    giveId: marketUi.give,
    wantId: marketUi.want,
    amount,
    step,
    max,
    quote,
    leftAfter: Math.max(0, left - (quote?.valueOut ?? 0)),
    action: ok && marketUi.ally ? `mkt:go:${marketUi.give}:${amount}:${marketUi.want}:${marketUi.ally}` : null,
    reason: ok ? null : reason,
  };
}

// ── DOM ──

const fmt = (n: number) => Math.floor(n).toLocaleString('ko-KR');

function ribbonHead(text: string, right?: string): HTMLElement {
  const head = el('div', { className: 'rw-head' }, [el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]), el('i', { className: 'rw-dots' })]);
  if (right !== undefined) head.append(span(right, 'rw-count'));
  return head;
}

function label(text: string, right?: string): HTMLElement {
  const node = el('div', { className: 'rw-label' }, [span(text, 'rw-label-text'), el('i', { className: 'rw-dash' })]);
  if (right) node.append(span(right, 'mk-label-right'));
  return node;
}

function itemIcon(skin: Skin, id: string, className: string): HTMLElement {
  if (hasIcon(id)) {
    const node = icon(id, 'v2-px');
    node.classList.add(className);
    return node;
  }
  return span(resourceName(skin, id, itemName(id)).slice(0, 1), `${className} is-text`);
}

function itemGrid(skin: Skin, cells: MarketItemCell[], side: 'give' | 'want', handlers: BuildingWindowHandlers): HTMLElement {
  const grid = el('div', { className: `mk-items is-${side}` });
  for (const c of cells) {
    const act = `mkt:${side}:${c.id}`;
    const b = el('button', { className: `mk-item${c.selected ? ' is-selected' : ''}${c.amount <= 0 ? ' is-empty' : ''}`, type: 'button' });
    b.dataset.action = act;
    b.dataset.item = c.id;
    b.setAttribute('aria-pressed', String(c.selected));
    b.setAttribute('aria-label', `${c.name} ${fmt(c.amount)}`);
    b.title = `${c.name} — ${side === 'give' ? '가진 양' : '상대 재고'} ${fmt(c.amount)}`;
    b.append(itemIcon(skin, c.id, 'mk-item-icon'), span(c.name, 'mk-item-name'), span(fmt(c.amount), 'mk-item-num'));
    if (c.disabled) b.disabled = true;
    else b.addEventListener('click', () => handlers.act(act));
    grid.append(b);
  }
  return grid;
}

export function buildMarketWindow(skin: Skin, m: MarketWindowModel, tabs: { id: string; label: string; badge?: string | null }[], handlers: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'mktTab', '거래'), tabs, 'trade', handlers);
  body.classList.add('is-mkt');
  overlay.querySelector('.bw-window')?.classList.add('is-tall');
  body.dataset.building = 'unionMarket';

  body.append(ribbonHead(t(skin, 'mktTitle', '동맹 거래'), `${t(skin, 'mktLeft', '오늘 남은 거래량')} ${fmt(m.left)}/${fmt(m.limit)}`));
  const info = el('div', { className: 'dp-info' }, [span(`저잣거리 Lv.${m.level}`, 'dp-info-item')]);
  if (m.baseFeePct !== null) info.append(span(`기본 수수료 ${m.baseFeePct}%`, 'dp-info-item'));
  info.append(span(m.waitMinutes > 0 ? `상인 복귀까지 ${m.waitMinutes}분` : `거래 후 대기 ${m.tripMinutes}분`, 'dp-info-item mk-merchant'));
  info.append(span('거래량은 내는 품목 가치로 셉니다', 'dp-info-item'));
  body.append(info);

  if (m.gate || m.noAlly) {
    body.append(el('p', { className: 'dp-gate', textContent: m.gate ?? m.noAlly ?? '' }));
    if (!m.gate && m.noAlly) {
      const go = el('button', { className: 'dp-btn is-green mk-to-embassy', type: 'button' }, [span(t(skin, 'mktToEmbassy', '예조로 가기'), 'dp-btn-label')]);
      go.dataset.action = 'mkt:embassy';
      go.addEventListener('click', () => handlers.act('mkt:embassy'));
      body.append(go);
    }
  }

  const box = el('div', { className: 'rw-box mk-box' });
  box.append(label(t(skin, 'mktAlly', '거래할 동맹')));
  const allies = el('div', { className: 'mk-allies' });
  for (const a of m.allies) {
    const act = `mkt:ally:${a.id}`;
    const dot = el('i', { className: 'dp-dot' });
    dot.style.background = a.color;
    const b = el('button', { className: `mk-ally${a.selected ? ' is-selected' : ''}`, type: 'button' }, [dot, span(a.name, 'mk-ally-name'), span(`${a.personalityName} · 수수료 ${a.feePct}%`, 'mk-ally-fee')]);
    b.dataset.action = act;
    b.dataset.faction = a.id;
    b.setAttribute('aria-pressed', String(a.selected));
    b.addEventListener('click', () => handlers.act(act));
    allies.append(b);
  }
  if (m.allies.length === 0) allies.append(span('—', 'mk-none'));
  box.append(allies);

  box.append(label(t(skin, 'mktGive', '내는 품목'), t(skin, 'mktHave', '가진 양')), itemGrid(skin, m.give, 'give', handlers));
  box.append(label(t(skin, 'mktWant', '받는 품목'), t(skin, 'mktStock', '상대 오늘 재고')), itemGrid(skin, m.want, 'want', handlers));

  // 수량
  const less = el('button', { className: 'hw-step is-less', type: 'button', textContent: '−' });
  less.dataset.action = 'mkt:less';
  less.setAttribute('aria-label', `${m.step} 줄이기`);
  if (m.amount <= 1) less.disabled = true;
  else less.addEventListener('click', () => handlers.act('mkt:less'));
  const more = el('button', { className: 'hw-step is-more', type: 'button', textContent: '+' });
  more.dataset.action = 'mkt:more';
  more.setAttribute('aria-label', `${m.step} 늘리기`);
  more.addEventListener('click', () => handlers.act('mkt:more'));
  const input = el('input', { className: 'mk-amount', type: 'number', min: '1', step: String(m.step), value: String(m.amount), inputMode: 'numeric' });
  input.setAttribute('aria-label', t(skin, 'mktAmount', '내는 수량'));
  input.addEventListener('change', () => handlers.act(`mkt:amt:${Math.max(1, Math.floor(Number(input.value) || 1))}`));
  const maxBtn = el('button', { className: 'mk-max', type: 'button', textContent: `${t(skin, 'mktMax', '최대')} ${fmt(m.max)}` });
  maxBtn.dataset.action = 'mkt:max';
  if (m.max <= 0) maxBtn.disabled = true;
  else maxBtn.addEventListener('click', () => handlers.act('mkt:max'));
  box.append(label(t(skin, 'mktAmount', '내는 수량')), el('div', { className: 'mk-amount-row' }, [el('div', { className: 'hw-stepper' }, [less, input, more]), maxBtn]));

  // 견적
  const q = m.quote;
  const giveName = m.give.find((c) => c.id === m.giveId)?.name ?? m.giveId;
  const wantName = m.want.find((c) => c.id === m.wantId)?.name ?? m.wantId;
  const sum = el('div', { className: 'mk-quote' }, [
    el('div', { className: 'mk-q-line' }, [itemIcon(skin, m.giveId, 'mk-q-icon'), span(`${giveName} ${fmt(m.amount)}`, 'mk-q-give'), span('→', 'mk-q-arrow'), itemIcon(skin, m.wantId, 'mk-q-icon'), span(`${wantName} ${fmt(q?.receive ?? 0)}`, `mk-q-get${q && q.receive > 0 ? '' : ' is-zero'}`)]),
    el('div', { className: 'mk-q-meta' }, [
      span(`${t(skin, 'mktFee', '수수료')} ${q?.feePct ?? m.baseFeePct ?? 0}%`, 'mk-q-fee'),
      span(`${t(skin, 'mktLeftAfter', '거래 후 남은 거래량')} ${fmt(m.leftAfter)}`, 'mk-q-left'),
    ]),
  ]);
  const go = el('button', { className: 'rw-go mk-go', type: 'button', textContent: t(skin, 'mktGo', '거래') });
  if (m.action) {
    const act = m.action;
    go.dataset.action = act;
    go.addEventListener('click', () => handlers.act(act));
  } else {
    go.disabled = true;
    if (m.reason) go.title = m.reason;
  }
  box.append(el('div', { className: 'rw-cost-wrap mk-foot' }, [sum, go]));
  if (m.reason) box.append(el('p', { className: 'hw-reason mk-reason', textContent: m.reason }));
  body.append(box);
  return overlay;
}
