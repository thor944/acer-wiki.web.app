import { specs } from '../spec';
import type { Personality } from './diplomacy';
import { adjustRelation } from './diplomacy';
import { dayKeyOf, ensureDiplomacy, isPlayerAlly } from './embassy';
import { buildingLevel, policyValueByKind, resourceOf, setResource, storageCapFor, type ActionResult } from './management';
import type { GameState, MarketState } from './types';
import { ECON_RESOURCES, econ } from './economy';

/**
 * 저잣거리(건물 id `unionMarket`): 동맹과 자원·아이템을 맞바꾼다.
 *
 * - 거래 품목: diplomacy.json market.values 의 키(식량·목재·석재·철·동전·고정기·두루마리·승급패).
 *   위안바오(유료 재화)와 장비·전용 무기(개별 옵션이 붙은 인스턴스)는 거래하지 않는다.
 * - 받는 양 = ⌊내는 양 × 내는 가치 × (1 − 수수료) ÷ 받는 가치⌋. 내림 + 수수료라 어떤 순서로 사고팔아도 가치가 늘지 않는다.
 * - 수수료 = 30% − 1%p × (레벨 − 1) (Lv.20 11%), 교역형 세력 −5%p.
 * - 하루 거래량 = 레벨 × 1000(내는 쪽 가치 합, 플레이어 전체).
 * - 상대 재고(하루) = 상대 영지 수(최소 stockMinTiles) × stockPerTile(자원), 영지 tilesPerItem 칸당 1개(아이템). 그날 산 만큼 줄어든다.
 * - 거래하면 상인이 떠나 merchants.tripMinutes(가정값) 뒤에 돌아오고, 그동안 다음 거래를 못 한다.
 *   무역 증시(정책): 돌아오는 시간 -[20/40/60]%, 하루 거래량 + 상인 수 × 1000.
 * - 거래할 때마다(가치 100 이상) 우호도 +1, 세력마다 하루 +3 까지. 동맹이 아니면 거래할 수 없다.
 */

export const MARKET_ID = 'unionMarket';
const M = () => specs.diplomacy.market;

export function tradeableItems(): string[] {
  const excluded = new Set(M().excluded);
  return Object.keys(M().values).filter((id) => !excluded.has(id));
}

export function itemName(item: string): string {
  return specs.map.resources.find((r) => r.id === item)?.name ?? item;
}

/**
 * 가치(식량 1 기준). 식량·목재·석재·철은 스펙 그대로, 동전·아이템은 경제 배율(costScale)을 곱한다 —
 * 자원이 1/10 로 줄었으니 아이템 한 개가 자원 몇 개와 맞먹는지도 같이 줄어야 비율이 맞다.
 */
export function itemValue(item: string): number {
  const raw = M().values[item] ?? 0;
  return ECON_RESOURCES.includes(item) ? raw : econ(raw);
}

/** 수수료(%). 레벨 0 이면 null(거래 불가). */
export function marketFeePct(level: number, personality?: Personality): number | null {
  if (level < 1) return null;
  const base = M().feeBasePct - M().feeStepPct * (level - 1);
  const discount = personality === 'merchant' ? M().merchantDiscountPct : 0;
  return Math.max(0, base - discount);
}

/** 하루 거래량 상한(가치). */
export function dailyTradeLimit(level: number): number {
  return Math.max(0, level) * econ(M().dailyValuePerLevel);
}

/** 정책으로 늘어나는 하루 거래량(가치): 환상 할인 = 1레벨분, 무역 증시 = 상인 수 × 1000. */
function limitBonusOf(state: GameState): number {
  const discount = policyValueByKind(state, 'marketFeeDiscountPct') > 0 ? econ(M().dailyValuePerLevel) : 0;
  const merchants = policyValueByKind(state, 'merchantTripPct') > 0 ? econ(M().merchants.count * M().merchants.policyCapacityPerMerchant) : 0;
  return discount + merchants;
}

/** 지금 내 하루 거래량 상한(가치, 정책 포함). 저잣거리가 없으면 0. */
export function tradeLimitOf(state: GameState): number {
  const level = marketLevel(state);
  return level < 1 ? 0 : dailyTradeLimit(level) + limitBonusOf(state);
}

/** 거래 뒤 상인이 돌아올 때까지 걸리는 게임 분(정책 포함). */
export function merchantTripMinutes(state: GameState): number {
  const cut = Math.min(100, policyValueByKind(state, 'merchantTripPct'));
  return Math.round(M().merchants.tripMinutes * (1 - cut / 100));
}

/** 상인이 돌아오기까지 남은 게임 분(0 = 거래 가능). */
export function merchantWaitMinutes(state: GameState): number {
  return Math.max(0, Math.ceil((state.market?.merchantBackAt ?? 0) - state.clockMinutes));
}

/** 영지 수로 정해지는 상대 세력의 하루 재고. */
export function factionDailyStock(territory: number): Record<string, number> {
  const out: Record<string, number> = {};
  const tiles = territory > 0 ? Math.max(territory, M().stockMinTiles) : 0;
  for (const item of tradeableItems()) {
    const raw = M().stockPerTile[item];
    // 자원 재고는 경제 규모 배율을 받는다.
    const perTile = raw === undefined ? undefined : ECON_RESOURCES.includes(item) ? econ(raw) : raw;
    const per = M().tilesPerItem[item];
    out[item] = perTile !== undefined ? Math.floor(tiles * perTile) : per ? Math.floor(tiles / per) : 0;
  }
  return out;
}

export interface TradeInput {
  level: number;
  personality?: Personality;
  giveItem: string;
  giveAmount: number;
  wantItem: string;
  /** 오늘 이미 쓴 거래량(가치) */
  usedValue?: number;
  /** 상대가 오늘 남긴 받을 품목 재고 */
  stockLeft?: number;
  /** 환상 할인(정책) 수수료 감소 % */
  feeDiscountPct?: number;
  /** 정책으로 늘어난 하루 거래량(가치) */
  limitBonus?: number;
}

export interface TradeQuote {
  ok: boolean;
  reason: string | null;
  receive: number;
  /** 내는 쪽 가치(하루 거래량에 세는 값) */
  valueOut: number;
  /** 받는 쪽 가치 */
  valueIn: number;
  feePct: number;
}

/** 순수 견적: 받는 양·가치·수수료와 거절 사유. */
export function quoteTrade(input: TradeInput): TradeQuote {
  const baseFee = marketFeePct(input.level, input.personality);
  // 환상 할인(정책): 수수료 -N%(비율). 늘어난 하루 거래량은 limitBonus 로 받는다(limitBonusOf).
  const discount = input.feeDiscountPct ?? 0;
  const fee = baseFee === null ? null : Math.round(baseFee * Math.max(0, 1 - discount / 100) * 100) / 100;
  const limitBonus = input.limitBonus ?? 0;
  const amount = Math.floor(input.giveAmount);
  const fail = (reason: string): TradeQuote => ({ ok: false, reason, receive: 0, valueOut: 0, valueIn: 0, feePct: fee ?? 0 });
  if (fee === null) return fail('저잣거리를 먼저 지어야 합니다');
  const items = tradeableItems();
  if (!items.includes(input.giveItem) || !items.includes(input.wantItem)) return fail('거래할 수 없는 품목입니다');
  if (input.giveItem === input.wantItem) return fail('같은 품목은 바꿀 수 없습니다');
  if (!(amount > 0)) return fail('수량을 정하세요');
  const valueOut = amount * itemValue(input.giveItem);
  const receive = Math.floor((valueOut * (1 - fee / 100)) / itemValue(input.wantItem) + 1e-9);
  const valueIn = receive * itemValue(input.wantItem);
  const base = { receive, valueOut, valueIn, feePct: fee };
  if (receive < 1) return { ok: false, reason: '받을 수 있는 양이 1 미만입니다', ...base };
  if ((input.usedValue ?? 0) + valueOut > dailyTradeLimit(input.level) + limitBonus + 1e-9) {
    return { ok: false, reason: '오늘 거래량을 넘었습니다', ...base };
  }
  if (input.stockLeft !== undefined && receive > input.stockLeft) return { ok: false, reason: '상대 재고가 부족합니다', ...base };
  return { ok: true, reason: null, ...base };
}

/* ── 게임 연결 ── */

export function emptyMarket(dayKey = 'd0'): MarketState {
  return { day: dayKey, usedValue: 0, bought: {}, relationGained: {} };
}

export function normalizeMarket(raw: unknown): MarketState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<MarketState>;
  return {
    day: typeof src.day === 'string' ? src.day : 'd0',
    usedValue: typeof src.usedValue === 'number' ? src.usedValue : 0,
    bought: src.bought && typeof src.bought === 'object' ? src.bought : {},
    relationGained: src.relationGained && typeof src.relationGained === 'object' ? src.relationGained : {},
    ...(typeof src.merchantBackAt === 'number' ? { merchantBackAt: src.merchantBackAt } : {}),
  };
}

/** 오늘의 거래 장부(날이 바뀌면 비운다). */
export function marketOf(state: GameState): MarketState {
  const today = dayKeyOf(state.clockMinutes);
  if (!state.market || state.market.day !== today) {
    // 장부는 날마다 비우지만, 떠난 상인은 자정을 넘겨도 돌아올 때까지 기다린다.
    const backAt = state.market?.merchantBackAt;
    state.market = emptyMarket(today);
    if (backAt !== undefined && backAt > state.clockMinutes) state.market.merchantBackAt = backAt;
  }
  return state.market;
}

export function marketLevel(state: GameState): number {
  return buildingLevel(state, MARKET_ID);
}

function territoryOf(state: GameState, factionId: string): number {
  let n = 0;
  for (const t of state.tiles) if (t.owner === factionId) n += 1;
  return n;
}

/** 상대 세력의 오늘 남은 재고. */
export function allyStockLeft(state: GameState, factionId: string): Record<string, number> {
  const stock = factionDailyStock(territoryOf(state, factionId));
  const bought = marketOf(state).bought[factionId] ?? {};
  for (const item of Object.keys(stock)) stock[item] = Math.max(0, stock[item] - (bought[item] ?? 0));
  return stock;
}

const CAPPED = new Set(['food', 'wood', 'stone', 'iron']);

export function quoteAllyTrade(state: GameState, factionId: string, giveItem: string, giveAmount: number, wantItem: string): TradeQuote {
  const rel = ensureDiplomacy(state).relations[factionId];
  const quote = quoteTrade({
    level: marketLevel(state),
    personality: rel?.personality,
    giveItem,
    giveAmount,
    wantItem,
    usedValue: marketOf(state).usedValue,
    feeDiscountPct: policyValueByKind(state, 'marketFeeDiscountPct'),
    limitBonus: limitBonusOf(state),
    stockLeft: allyStockLeft(state, factionId)[wantItem] ?? 0,
  });
  if (!quote.ok) return quote;
  const faction = state.factions.find((f) => f.id === factionId);
  if (!faction || faction.eliminatedAt || !isPlayerAlly(state, factionId)) return { ...quote, ok: false, reason: '동맹과만 거래할 수 있습니다' };
  if (resourceOf(state, giveItem) < Math.floor(giveAmount)) return { ...quote, ok: false, reason: '가진 양이 부족합니다' };
  if (CAPPED.has(wantItem) && resourceOf(state, wantItem) + quote.receive > storageCapFor(state, wantItem)) {
    return { ...quote, ok: false, reason: '창고가 부족합니다' };
  }
  const wait = merchantWaitMinutes(state);
  if (wait > 0) return { ...quote, ok: false, reason: `상인이 돌아오는 중입니다 (${wait}분)` };
  return quote;
}

/** 동맹과 맞바꾸기. 성공하면 자원·아이템을 주고받고, 하루 거래량·상대 재고를 쓰고, 우호도가 조금 오른다. */
export function tradeWithAlly(state: GameState, factionId: string, giveItem: string, giveAmount: number, wantItem: string): ActionResult {
  const quote = quoteAllyTrade(state, factionId, giveItem, giveAmount, wantItem);
  if (!quote.ok) return { ok: false, reason: quote.reason };
  const amount = Math.floor(giveAmount);
  setResource(state, giveItem, resourceOf(state, giveItem) - amount);
  setResource(state, wantItem, resourceOf(state, wantItem) + quote.receive);
  const market = marketOf(state);
  market.usedValue += quote.valueOut;
  const trip = merchantTripMinutes(state);
  if (trip > 0) market.merchantBackAt = state.clockMinutes + trip;
  const bought = (market.bought[factionId] = market.bought[factionId] ?? {});
  bought[wantItem] = (bought[wantItem] ?? 0) + quote.receive;
  const faction = state.factions.find((f) => f.id === factionId);
  if (faction && giveItem === 'food') faction.food += amount;
  const gained = market.relationGained[factionId] ?? 0;
  if (quote.valueOut >= econ(M().minTradeValueForRelation) && gained < M().relationPerDayMax) {
    state.diplomacy = adjustRelation(ensureDiplomacy(state), factionId, M().relationPerTrade);
    market.relationGained[factionId] = gained + M().relationPerTrade;
  }
  state.log.push({
    at: state.clockMinutes,
    text: `${faction?.name ?? factionId}과(와) 거래했습니다 — ${itemName(giveItem)} ${amount} → ${itemName(wantItem)} ${quote.receive} (수수료 ${quote.feePct}%).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}
