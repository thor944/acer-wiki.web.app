import { beforeEach, describe, expect, it } from 'vitest';
import { econ } from '../src/core/economy';
import { ensureDiplomacy } from '../src/core/embassy';
import { autoStart, createGame } from '../src/core/game';
import { governanceOf } from '../src/core/governance';
import { ensureBuilding } from '../src/core/management';
import { dailyTradeLimit, marketOf, merchantTripMinutes, merchantWaitMinutes, quoteAllyTrade, tradeLimitOf, tradeWithAlly } from '../src/core/market';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import { specs } from '../src/spec';
import type { GameState } from '../src/core/types';

/** 무역 증시(policy_009) A안: 즉시 거래 유지 + 하루 거래량 +상인 수×1000 · 상인 복귀 시간 -[20/40/60]%. */

const POLICY = 'policy_009';
const TRIP = specs.diplomacy.market.merchants.tripMinutes;
const BONUS = econ(1000);

let state: GameState;
let ally: string;
beforeEach(() => {
  state = autoStart(createGame('normal', 31));
  state.clockMinutes = 600;
  ensureBuilding(state, 'unionMarket').level = 1;
  ally = state.factions.find((f) => f.kind === 'ai')!.id;
  Object.assign(ensureDiplomacy(state).relations[ally], { relation: 70, allied: true });
  Object.assign(state.resources, { food: 500, wood: 0 });
});

function proclaim(level = 1): void {
  governanceOf(state).slots[0] = POLICY;
  if (level > 1) state.policyResearch = [{ id: POLICY, level, researchingUntil: null }];
}

describe('무역 증시', () => {
  it('정책 없이: 거래하면 기본 대기 동안 다음 거래가 막히고, 지나면 다시 된다', () => {
    expect(merchantTripMinutes(state)).toBe(TRIP);
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood').ok).toBe(true);
    expect(merchantWaitMinutes(state)).toBe(TRIP);
    const wood = state.resources.wood;
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood')).toEqual({ ok: false, reason: `상인이 돌아오는 중입니다 (${TRIP}분)` });
    expect(state.resources.wood).toBe(wood);
    state.clockMinutes += TRIP - 1;
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood').ok).toBe(false);
    state.clockMinutes += 1;
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood').ok).toBe(true);
  });

  it('반포하면 하루 거래량이 상인 1명 × 1000(경제 배율) 늘고, 그만큼 실제로 더 거래된다', () => {
    const base = dailyTradeLimit(1);
    expect(tradeLimitOf(state)).toBeCloseTo(base, 9);
    expect(quoteAllyTrade(state, ally, 'food', base + 1, 'wood').reason).toBe('오늘 거래량을 넘었습니다');
    proclaim();
    expect(tradeLimitOf(state)).toBeCloseTo(base + BONUS, 9);
    expect(quoteAllyTrade(state, ally, 'food', base + BONUS, 'wood').ok).toBe(true);
    expect(quoteAllyTrade(state, ally, 'food', base + BONUS + 1, 'wood').reason).toBe('오늘 거래량을 넘었습니다');
  });

  it.each([
    [1, 20],
    [2, 40],
    [3, 60],
  ])('정책 Lv.%i: 대기 시간 -%i%%', (level, cut) => {
    proclaim(level);
    expect(merchantTripMinutes(state)).toBe(Math.round(TRIP * (1 - cut / 100)));
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood').ok).toBe(true);
    expect(merchantWaitMinutes(state)).toBe(merchantTripMinutes(state));
  });

  it('저잣거리가 없으면 정책이 있어도 거래량은 0 이다', () => {
    proclaim();
    ensureBuilding(state, 'unionMarket').level = 0;
    expect(tradeLimitOf(state)).toBe(0);
  });

  it('자정을 넘겨도 남은 대기는 이어지고 하루 거래량만 새로 센다', () => {
    const day = specs.diplomacy.game.dayMinutes;
    state.clockMinutes = day - 5;
    expect(tradeWithAlly(state, ally, 'food', 20, 'wood').ok).toBe(true);
    state.clockMinutes = day + 5;
    expect(marketOf(state).usedValue).toBe(0);
    expect(merchantWaitMinutes(state)).toBe(TRIP - 10);
  });

  it('대기 시각은 저장되고, 대기 값이 없는 예전 세이브는 바로 거래할 수 있다', () => {
    tradeWithAlly(state, ally, 'food', 20, 'wood');
    const raw = serializeState(state);
    expect(merchantWaitMinutes(migrate(deserializeState(raw)!)!)).toBe(TRIP);
    const old = JSON.parse(raw);
    delete old.market.merchantBackAt;
    expect(merchantWaitMinutes(migrate(deserializeState(JSON.stringify(old))!)!)).toBe(0);
  });
});
