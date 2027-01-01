import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { ensureBuilding } from '../src/core/management';
import { DIPLOMACY_RULES, PERSONALITY_MODS, adjustRelation, adjustTrust } from '../src/core/diplomacy';
import {
  aiMayAttackPlayer,
  allianceSlots,
  allianceSlotsForLevel,
  allyStepSpeedMul,
  applyAllyReinforcements,
  dayKeyOf,
  diplomacyTick,
  diplomacyTurnOf,
  dissolveAllianceWith,
  ensureDiplomacy,
  giftToFaction,
  hasCasusBelli,
  onPlayerAttackFaction,
  proposeAllianceTo,
  proposePactTo,
  proposeTreatyTo,
  soleVictoryCheck,
} from '../src/core/embassy';
import {
  allyStockLeft,
  dailyTradeLimit,
  factionDailyStock,
  itemValue,
  marketFeePct,
  marketOf,
  quoteTrade,
  tradeableItems,
  tradeWithAlly,
} from '../src/core/market';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import { instantWinner } from '../src/core/victory';
import type { GameState, PendingInvasion } from '../src/core/types';

const MK = specs.diplomacy.market;

function started(seed = 4242, difficulty = 'easy'): GameState {
  const state = createGame(difficulty, seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function ais(state: GameState) {
  return state.factions.filter((f) => f.kind === 'ai' && !f.eliminatedAt);
}

/** 예조·저잣거리 레벨을 정하고, 자원을 넉넉히 준다. */
function withBuildings(state: GameState, embassy: number, market = 0): GameState {
  ensureBuilding(state, 'embassy').level = embassy;
  ensureBuilding(state, 'unionMarket').level = market;
  // 창고 상한(경제 배율 1/10)보다 적게
  state.resources.food = 200;
  state.resources.wood = 200;
  state.resources.stone = 200;
  return state;
}

/** 우호도를 올려 동맹을 맺는다(예조 레벨 상한 안에서). */
function makeAlly(state: GameState, id: string): void {
  state.diplomacy = adjustRelation(ensureDiplomacy(state), id, 80);
  const r = proposeAllianceTo(state, id);
  expect(r, r.reason ?? '').toMatchObject({ ok: true });
}

describe('diplomacy.json 단일 원천', () => {
  it('외교 규칙·성격 배율은 data/specs/diplomacy.json 에서 온다', () => {
    const raw = JSON.parse(readFileSync(join(process.cwd(), 'data/specs/diplomacy.json'), 'utf8'));
    expect(DIPLOMACY_RULES).toEqual(raw.rules);
    expect(PERSONALITY_MODS).toEqual(raw.personalities);
    expect(DIPLOMACY_RULES.trustInitial).toBe(70);
    expect(DIPLOMACY_RULES.allianceAtOrAbove).toBe(60);
  });

  it('예조·저잣거리는 외교 건물 종류로 바뀌었다', () => {
    expect(specs.management.buildings.embassy.kind).toBe('diplomacy');
    expect(specs.management.buildings.unionMarket.kind).toBe('market');
  });
});

describe('예조', () => {
  it('레벨표: 0→0, 1~4→1, 5~9→2, 10↑→3곳, 혼인·인질은 10레벨부터', () => {
    expect([0, 1, 4, 5, 9, 10, 20].map(allianceSlotsForLevel)).toEqual([0, 1, 1, 2, 2, 3, 3]);
    expect(specs.diplomacy.embassy.treatyLevel).toBe(10);
  });

  it('새 대전은 모든 AI 세력과 우호도 0·신뢰 70 으로 시작한다', () => {
    const state = started();
    const d = ensureDiplomacy(state);
    expect(Object.keys(d.relations).sort()).toEqual(ais(state).map((f) => f.id).sort());
    for (const r of Object.values(d.relations)) expect([r.relation, r.trust, r.allied]).toEqual([0, 70, false]);
  });

  it('예조가 없으면 선물·불가침·동맹을 할 수 없다', () => {
    const state = withBuildings(started(), 0);
    const id = ais(state)[0].id;
    state.diplomacy = adjustRelation(ensureDiplomacy(state), id, 80);
    for (const r of [giftToFaction(state, id, 'food'), proposePactTo(state, id), proposeAllianceTo(state, id)]) {
      expect(r).toEqual({ ok: false, reason: '예조를 먼저 지어야 합니다' });
    }
    expect(allianceSlots(state)).toBe(0);
  });

  it('선물: 자원을 내고 하루 1회만, 다음 날 다시', () => {
    const state = withBuildings(started(), 1);
    const id = ais(state)[0].id;
    const food = state.resources.food;
    expect(giftToFaction(state, id, 'food').ok).toBe(true);
    expect(state.resources.food).toBe(food - Math.ceil(DIPLOMACY_RULES.giftCost * specs.territory.production.costScale));
    expect(ensureDiplomacy(state).relations[id].relation).toBeGreaterThan(0);
    expect(giftToFaction(state, id, 'wood')).toEqual({ ok: false, reason: '오늘은 이미 선물했습니다' });
    expect(giftToFaction(state, ais(state)[1].id, 'wood').ok).toBe(true);
    advanceTime(state, specs.diplomacy.game.dayMinutes);
    expect(giftToFaction(state, id, 'stone').ok).toBe(true);
  });

  it('동맹 수는 예조 레벨표를 따르고, 합종연횡은 1곳을 더한다', () => {
    const state = withBuildings(started(), 1);
    const [a, b, c, d, e] = ais(state).map((f) => f.id);
    makeAlly(state, a);
    state.diplomacy = adjustRelation(ensureDiplomacy(state), b, 80);
    expect(proposeAllianceTo(state, b).reason).toContain('동맹 수가 가득');
    ensureBuilding(state, 'embassy').level = 5;
    makeAlly(state, b);
    ensureBuilding(state, 'embassy').level = 10;
    makeAlly(state, c);
    expect(allianceSlots(state)).toBe(3);
    state.diplomacy = adjustRelation(ensureDiplomacy(state), d, 80);
    expect(proposeAllianceTo(state, d).ok).toBe(false);
    state.governance!.slots[0] = 'policy_053';
    expect(allianceSlots(state)).toBe(4);
    makeAlly(state, d);
    state.diplomacy = adjustRelation(ensureDiplomacy(state), e, 80);
    expect(proposeAllianceTo(state, e).ok).toBe(false);
  });

  it('혼인·인질 동맹은 예조 Lv.10 부터', () => {
    const state = withBuildings(started(), 9);
    const id = ais(state)[0].id;
    makeAlly(state, id);
    expect(proposeTreatyTo(state, id, 'marriage').reason).toBe('예조 Lv.10부터 맺을 수 있습니다');
    ensureBuilding(state, 'embassy').level = 10;
    expect(proposeTreatyTo(state, id, 'hostage', 'heir').ok).toBe(true);
    expect(ensureDiplomacy(state).relations[id].treaty).toEqual({ kind: 'hostage', hostageRank: 'heir' });
  });

  it('불가침·동맹 세력은 플레이어를 침공하지 않고, 맺는 순간 보낸 침공도 거둔다', () => {
    const state = withBuildings(started(), 1);
    const id = ais(state)[0].id;
    state.invasion.threats.push({ id: 99, factionId: id, targetIndex: 0, troops: 10, createdAt: 0, detectedAt: 0, arrivesAt: 9999, against: 'player', alerted: false });
    expect(aiMayAttackPlayer(state, id)).toBe(true);
    state.diplomacy = adjustRelation(ensureDiplomacy(state), id, 35);
    expect(proposePactTo(state, id).ok).toBe(true);
    expect(aiMayAttackPlayer(state, id)).toBe(false);
    expect(state.invasion.threats.some((t) => t.factionId === id)).toBe(false);
    advanceTime(state, 24 * 60);
    expect(aiMayAttackPlayer(state, id)).toBe(true);
  });

  it('동맹 공격 = 배신: 무명분이면 배신 누적·소문, 최근 침공을 받았으면 정당 명분', () => {
    const state = withBuildings(started(), 1);
    const [a, b] = ais(state).map((f) => f.id);
    makeAlly(state, a);
    onPlayerAttackFaction(state, a);
    const d = ensureDiplomacy(state);
    expect(d.betrayalCount).toBe(1);
    expect(d.relations[a].allied).toBe(false);
    expect(d.rumorQueue.length).toBeGreaterThan(0);
    expect(state.log.at(-1)?.text).toContain('배신 소문');

    state.diplomacy = adjustRelation(ensureDiplomacy(state), b, 200);
    state.diplomacy = adjustTrust(state.diplomacy, b, 30);
    expect(proposeAllianceTo(state, b).ok).toBe(true);
    state.invasion.records.push({ at: state.clockMinutes, factionId: b, targetIndex: 0, won: true, attackerTroops: 1, attackerLosses: 1, defenderLosses: 0, captured: false, rounds: 1 });
    expect(hasCasusBelli(state, b)).toBe(true);
    onPlayerAttackFaction(state, b);
    expect(ensureDiplomacy(state).betrayalCount).toBe(1); // 명분이 있어 늘지 않음
  });

  it('외교 턴: 시간이 흐르면 소문이 도착하고 오명이 줄어든다', () => {
    const state = withBuildings(started(), 1);
    const [a] = ais(state).map((f) => f.id);
    makeAlly(state, a);
    onPlayerAttackFaction(state, a);
    const queued = ensureDiplomacy(state).rumorQueue.length;
    const disgrace = ensureDiplomacy(state).disgraceTurns;
    expect(queued).toBeGreaterThan(0);
    advanceTime(state, 4 * specs.diplomacy.game.turnMinutes);
    const d = ensureDiplomacy(state);
    expect(d.rumorQueue).toHaveLength(0);
    expect(d.disgraceTurns).toBeLessThan(disgrace);
    expect(d.lastTurn).toBe(diplomacyTurnOf(state.clockMinutes));
  });

  it('지원군: 동맹이 확률로 침공군을 줄이고(최대 50%), 그만큼 동맹 병력도 준다', () => {
    const state = withBuildings(started(), 10);
    const allies = ais(state).slice(0, 3).map((f) => f.id);
    for (const id of allies) makeAlly(state, id);
    for (const f of ais(state)) f.troops = 1000;
    state.governance!.slots[0] = 'policy_053'; // 지원군 +20%p
    let totalCut = 0;
    for (let i = 0; i < 20; i++) {
      const threat: PendingInvasion = { id: 1000 + i, factionId: ais(state)[5].id, targetIndex: 0, troops: 100, createdAt: 0, detectedAt: 0, arrivesAt: 0, against: 'player', alerted: false };
      const before = allies.reduce((s, id) => s + state.factions.find((f) => f.id === id)!.troops, 0);
      const cut = applyAllyReinforcements(state, threat);
      const after = allies.reduce((s, id) => s + state.factions.find((f) => f.id === id)!.troops, 0);
      expect(cut).toBeLessThanOrEqual(50);
      expect(threat.troops).toBe(100 - cut);
      expect(before - after).toBe(cut);
      totalCut += cut;
    }
    expect(totalCut).toBeGreaterThan(0);
  });

  it('원교근공: 동맹 영지를 지나는 칸만 빨라진다', () => {
    const state = withBuildings(started(), 1);
    const a = ais(state)[0];
    makeAlly(state, a.id);
    ensureDiplomacy(state);
    expect(allyStepSpeedMul(state, a.capital)).toBe(1);
    state.governance!.slots[0] = 'policy_054';
    ensureDiplomacy(state);
    expect(allyStepSpeedMul(state, a.capital)).toBeCloseTo(1.2);
    expect(allyStepSpeedMul(state, ais(state)[1].capital)).toBe(1);
  });
});

describe('단독 승리', () => {
  it('맹주 거점을 다 가져도 동맹이 남아 있으면 최후 혈전 승리가 아니다(최후 경쟁)', () => {
    const state = withBuildings(started(), 1);
    const leaders = state.factions.filter((f) => f.kind === 'ai' && f.leaderId === f.id);
    const ally = state.factions.find((f) => f.kind === 'ai' && f.leaderId !== f.id)!;
    makeAlly(state, ally.id);
    for (const f of state.factions) {
      if (f.kind !== 'ai' || f.id === ally.id) continue;
      f.eliminatedAt = 1;
      for (const t of state.tiles) if (t.owner === f.id) t.owner = state.playerId;
    }
    for (const l of leaders) state.tiles[l.capital].owner = state.playerId;
    const check = soleVictoryCheck(state);
    expect(check.victory).toBe(false);
    expect(check.isFinalRivalry).toBe(true);
    expect(instantWinner(state)?.reason).not.toBe('finalBattle');

    // 다음 외교 턴에 "천하의 주인은 하나" — 동맹 신뢰가 떨어진다
    const trust = ensureDiplomacy(state).relations[ally.id].trust;
    advanceTime(state, specs.diplomacy.game.turnMinutes);
    expect(ensureDiplomacy(state).finalRivalry).toBe(true);
    expect(ensureDiplomacy(state).relations[ally.id].trust).toBeLessThan(trust);

    // 동맹까지 이탈하면 승리
    ally.eliminatedAt = state.clockMinutes;
    for (const t of state.tiles) if (t.owner === ally.id) t.owner = state.playerId;
    expect(soleVictoryCheck(state).victory).toBe(true);
    expect(instantWinner(state)?.reason).toBe('finalBattle');
  });
});

describe('저잣거리 규칙', () => {
  it('거래 품목: 위안바오·장비 제외, 자원 4종 + 동전 + 고정기·두루마리·승급패', () => {
    expect(tradeableItems().sort()).toEqual(['coin', 'fixer', 'food', 'iron', 'levelUp', 'scroll', 'stone', 'wood'].sort());
    expect(tradeableItems()).not.toContain('ingot');
    for (const item of tradeableItems()) expect(itemValue(item)).toBeGreaterThan(0);
  });

  it('수수료: Lv.1 30% → 레벨마다 -1%p → Lv.20 11%, 교역형 -5%p, Lv.0 거래 불가', () => {
    expect(marketFeePct(0)).toBeNull();
    expect(marketFeePct(1)).toBe(30);
    expect(marketFeePct(2)).toBe(29);
    expect(marketFeePct(20)).toBe(11);
    expect(marketFeePct(1, 'merchant')).toBe(25);
    expect(marketFeePct(20, 'merchant')).toBe(6);
  });

  it('하루 거래량 = 레벨 × 1000 × 경제 배율(1/10) (내는 쪽 가치)', () => {
    expect(dailyTradeLimit(1)).toBeCloseTo(100, 9);
    expect(dailyTradeLimit(7)).toBeCloseTo(700, 9);
    expect(quoteTrade({ level: 1, giveItem: 'food', giveAmount: 100, wantItem: 'wood' }).ok).toBe(true);
    expect(quoteTrade({ level: 1, giveItem: 'food', giveAmount: 101, wantItem: 'wood' }).reason).toBe('오늘 거래량을 넘었습니다');
    expect(quoteTrade({ level: 1, giveItem: 'food', giveAmount: 50, wantItem: 'wood', usedValue: 60 }).ok).toBe(false);
  });

  it('받는 양 = ⌊내는 양 × 내는 가치 × (1-수수료) ÷ 받는 가치⌋', () => {
    const q = quoteTrade({ level: 1, giveItem: 'stone', giveAmount: 100, wantItem: 'iron' });
    expect(q.receive).toBe(Math.floor((100 * 1.7 * 0.7) / 4)); // 29
    expect(q.valueOut).toBeCloseTo(170);
    // 아이템 가치도 경제 배율을 받는다(두루마리 320 → 32)
    const scroll = quoteTrade({ level: 5, giveItem: 'food', giveAmount: 100, wantItem: 'scroll' });
    expect(scroll.receive).toBe(Math.floor((100 * 0.74) / 32)); // 2
    expect(quoteTrade({ level: 1, giveItem: 'food', giveAmount: 10, wantItem: 'levelUp' }).reason).toBe('받을 수 있는 양이 1 미만입니다');
    expect(quoteTrade({ level: 1, giveItem: 'ingot', giveAmount: 1, wantItem: 'food' }).ok).toBe(false);
    expect(quoteTrade({ level: 1, giveItem: 'food', giveAmount: 1, wantItem: 'food' }).ok).toBe(false);
  });

  it('차익 없음: 모든 레벨·성격·품목 쌍에서 사고 되팔면 항상 손해', () => {
    const items = tradeableItems();
    for (const level of [1, 5, 10, 20]) {
      for (const personality of ['moderate', 'merchant'] as const) {
        for (const a of items) {
          for (const b of items) {
            if (a === b) continue;
            const start = Math.ceil(itemValue(b) / itemValue(a)) * 50;
            const go = quoteTrade({ level, personality, giveItem: a, giveAmount: start, wantItem: b });
            if (go.receive < 1) continue;
            const back = quoteTrade({ level, personality, giveItem: b, giveAmount: go.receive, wantItem: a });
            expect(back.receive, `${level} ${personality} ${a}→${b}→${a}`).toBeLessThan(start);
          }
        }
      }
    }
  });

  it('차익 없음: 무작위 거래 3000번을 이어도 총가치가 늘지 않는다', () => {
    const items = tradeableItems();
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const bag: Record<string, number> = Object.fromEntries(items.map((i) => [i, 0]));
    bag.food = 1_000_000;
    const total = () => items.reduce((s, i) => s + bag[i] * itemValue(i), 0);
    let prev = total();
    for (let n = 0; n < 3000; n++) {
      const give = items[Math.floor(rnd() * items.length)];
      const want = items[Math.floor(rnd() * items.length)];
      if (give === want || bag[give] < 1) continue;
      const amount = Math.max(1, Math.floor(bag[give] * rnd()));
      const q = quoteTrade({ level: 20, personality: 'merchant', giveItem: give, giveAmount: amount, wantItem: want });
      if (q.receive < 1) continue;
      bag[give] -= amount;
      bag[want] += q.receive;
      const now = total();
      expect(now).toBeLessThan(prev + 1e-6);
      prev = now;
    }
  });

  it('상대 재고: 영지 수 비례(자원)·N칸당 1개(아이템)', () => {
    const stock = factionDailyStock(60);
    const k = specs.territory.production.costScale;
    expect(stock.food).toBe(Math.floor(60 * MK.stockPerTile.food * k));
    expect(stock.coin).toBe(60 * MK.stockPerTile.coin);
    expect(stock.scroll).toBe(Math.floor(60 / MK.tilesPerItem.scroll));
    expect(stock.fixer).toBe(Math.floor(60 / MK.tilesPerItem.fixer));
    expect(stock.levelUp).toBe(Math.floor(60 / MK.tilesPerItem.levelUp));
    expect(factionDailyStock(0).food).toBe(0);
    // 작은 세력도 최소 stockMinTiles 칸으로 센다
    expect(factionDailyStock(4).food).toBe(Math.floor(MK.stockMinTiles * MK.stockPerTile.food * k));
  });
});

describe('저잣거리 게임 연결', () => {
  function tradingState() {
    const state = withBuildings(started(), 1, 3);
    const ally = ais(state)[0];
    makeAlly(state, ally.id);
    return { state, ally };
  }

  it('동맹과만 거래하고, 주고받은 만큼 자원·장부·재고가 바뀐다', () => {
    const { state, ally } = tradingState();
    const other = ais(state)[1];
    expect(tradeWithAlly(state, other.id, 'food', 100, 'wood')).toEqual({ ok: false, reason: '동맹과만 거래할 수 있습니다' });
    const food = state.resources.food;
    const iron = state.resources.iron;
    const stockBefore = allyStockLeft(state, ally.id).iron;
    const fee = marketFeePct(3, ensureDiplomacy(state).relations[ally.id].personality)!;
    expect(tradeWithAlly(state, ally.id, 'food', 40, 'iron').ok).toBe(true);
    const got = Math.floor((40 * (1 - fee / 100)) / 4);
    expect(state.resources.food).toBe(food - 40);
    expect(state.resources.iron).toBe(iron + got);
    expect(marketOf(state).usedValue).toBe(40);
    expect(allyStockLeft(state, ally.id).iron).toBe(stockBefore - got);
  });

  it('고정기·두루마리 같은 아이템도 맞바꾼다', () => {
    const { state, ally } = tradingState();
    ensureBuilding(state, 'unionMarket').level = 10;
    const before = state.resources.scroll;
    expect(tradeWithAlly(state, ally.id, 'stone', 50, 'scroll')).toEqual({ ok: true, reason: null });
    expect(state.resources.scroll).toBeGreaterThan(before);
    state.resources.fixer = 3;
    state.clockMinutes += MK.merchants.tripMinutes; // 상인이 돌아온 뒤
    expect(tradeWithAlly(state, ally.id, 'fixer', 3, 'stone')).toEqual({ ok: true, reason: null });
    expect(state.resources.fixer).toBe(0);
  });

  it('하루 거래량을 넘으면 막히고, 날이 바뀌면 다시 열린다', () => {
    const { state, ally } = tradingState();
    expect(tradeWithAlly(state, ally.id, 'food', 150, 'wood')).toEqual({ ok: true, reason: null });
    expect(tradeWithAlly(state, ally.id, 'food', 160, 'wood').reason).toBe('오늘 거래량을 넘었습니다');
    const day = dayKeyOf(state.clockMinutes);
    advanceTime(state, specs.diplomacy.game.dayMinutes);
    expect(marketOf(state).day).not.toBe(day);
    expect(marketOf(state).usedValue).toBe(0);
    state.resources.food = 200;
    state.resources.wood = 0;
    expect(tradeWithAlly(state, ally.id, 'food', 100, 'wood')).toEqual({ ok: true, reason: null });
  });

  it('거래마다 우호도 +1, 하루 +3 까지', () => {
    const { state, ally } = tradingState();
    const rel = () => ensureDiplomacy(state).relations[ally.id].relation;
    const start = rel();
    for (let i = 0; i < 5; i++) {
      expect(tradeWithAlly(state, ally.id, 'food', 20, 'wood').ok).toBe(true);
      state.clockMinutes += MK.merchants.tripMinutes;
    }
    expect(rel()).toBe(Math.min(100, start + 3));
  });

  it('창고가 넘치면 거래하지 않고, 동맹이 깨지면 거래가 끊긴다', () => {
    const { state, ally } = tradingState();
    state.resources.wood = 1_000_000;
    expect(tradeWithAlly(state, ally.id, 'food', 100, 'wood').reason).toBe('창고가 부족합니다');
    expect(dissolveAllianceWith(state, ally.id).ok).toBe(true);
    expect(tradeWithAlly(state, ally.id, 'food', 100, 'stone').reason).toBe('동맹과만 거래할 수 있습니다');
  });

  it('저잣거리가 없으면 거래할 수 없다', () => {
    const { state, ally } = tradingState();
    ensureBuilding(state, 'unionMarket').level = 0;
    expect(tradeWithAlly(state, ally.id, 'food', 100, 'wood').reason).toBe('저잣거리를 먼저 지어야 합니다');
  });
});

describe('세이브', () => {
  it('외교·장부가 저장·불러오기 뒤에도 그대로이고, 없는 v7 세이브는 기본값으로 채운다', () => {
    const state = withBuildings(started(), 1, 1);
    const id = ais(state)[0].id;
    makeAlly(state, id);
    tradeWithAlly(state, id, 'food', 20, 'wood');
    const loaded = migrate(deserializeState(serializeState(state))!)!;
    expect(loaded.diplomacy!.relations[id].allied).toBe(true);
    expect(loaded.diplomacy!.relations[id].relation).toBe(state.diplomacy!.relations[id].relation);
    expect(loaded.market!.usedValue).toBe(20);

    const old = JSON.parse(serializeState(state));
    delete old.diplomacy;
    delete old.market;
    const filled = migrate(deserializeState(JSON.stringify(old))!)!;
    expect(Object.keys(filled.diplomacy!.relations)).toHaveLength(ais(state).length);
    expect(filled.diplomacy!.relations[id].allied).toBe(false);
    expect(filled.market).toEqual({ day: 'd0', usedValue: 0, bought: {}, relationGained: {} });
  });
});

describe('규모', () => {
  it('세력이 가장 많은 난이도에서도 외교 턴 48번이 빠르다', () => {
    const hardest = specs.difficulty.difficulties.at(-1)!.id;
    const state = withBuildings(started(7, hardest), 10, 20);
    expect(ais(state).length).toBeGreaterThanOrEqual(42);
    for (const f of ais(state).slice(0, 3)) makeAlly(state, f.id);
    onPlayerAttackFaction(state, ais(state)[0].id);
    const t0 = performance.now();
    for (let i = 0; i < 48; i++) {
      state.clockMinutes += specs.diplomacy.game.turnMinutes;
      diplomacyTick(state);
    }
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000);
    expect(ensureDiplomacy(state).rumorQueue).toHaveLength(0);
  });
});
