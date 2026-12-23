import { describe, expect, it } from 'vitest';
import { chooseStart, createGame, ECON_VERSION } from '../src/core/game';
import { costScale, econCost, econPrice } from '../src/core/economy';
import { itemValue } from '../src/core/market';
import { migrateEconomy } from '../src/core/save';
import { canBuildHolding, resourceBuildingForPlot } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { specs } from '../src/spec';

/** 생산 1/h 단위 개편 + 비용 1/10(경제 배율) · 예전 세이브 옮기기. */

function started(seed = 7): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('경제 배율', () => {
  it('비용은 식량·목재·석재·철만 1/10 올림(최소 1), 동전·아이템은 그대로', () => {
    expect(costScale()).toBe(0.1);
    expect(econCost({ food: 30, wood: 8, stone: 0, coin: 4, scroll: 2 })).toEqual({ food: 3, wood: 1, stone: 0, coin: 4, scroll: 2 });
    expect(econCost({ wood: 160 })).toEqual({ wood: 16 });
    expect(econPrice(15)).toBe(2);
  });

  it('거래 가치: 자원은 그대로, 동전·아이템은 1/10', () => {
    const v = specs.diplomacy.market.values;
    expect(itemValue('food')).toBe(v.food);
    expect(itemValue('iron')).toBe(v.iron);
    expect(itemValue('scroll')).toBeCloseTo(v.scroll * 0.1, 9);
  });

  it('새 판은 econVersion 이 붙고, 시작 자원은 1/10', () => {
    const state = createGame('easy', 3);
    expect(state.econVersion).toBe(ECON_VERSION);
    expect(state.resources.wood).toBe(Math.round(specs.map.economy.startResources.wood * 0.1));
    expect(state.resources.coin).toBe(specs.map.economy.startResources.coin);
  });
});

describe('자원 건물은 자원지 전용', () => {
  it('식량 자원지 → 농장, 목재 → 벌목장, 석재 → 채석장, 철광·일반 땅 → 없음', () => {
    expect(resourceBuildingForPlot('crop')).toBe('farm');
    expect(resourceBuildingForPlot('wood')).toBe('lumberMill');
    expect(resourceBuildingForPlot('stone')).toBe('quarry');
    expect(resourceBuildingForPlot('iron')).toBeNull();
    expect(resourceBuildingForPlot(undefined)).toBeNull();
  });

  it('초소 없이도 짓는다(종류가 맞는 자원지면)', () => {
    const state = started();
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const index = state.tiles.findIndex((t, i) => i !== capital && t.owner === null && t.terrain !== 'water');
    state.tiles[index].owner = state.playerId;
    state.tiles[index].plot = { kind: 'stone', level: 3 } as NonNullable<GameState['tiles'][number]['plot']>;
    state.resources.wood = 200;
    state.resources.stone = 200;
    expect(canBuildHolding(state, index, 'quarry').ok).toBe(true);
    expect(canBuildHolding(state, index, 'farm').ok).toBe(false);
  });
});

describe('예전 세이브(econVersion 없음) 옮기기', () => {
  it('자원 1/10, 맞지 않는 칸의 자원 건물은 없애고 레벨은 자원지 레벨까지, 초소는 그대로', () => {
    const state = started();
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const free = state.tiles.map((_, i) => i).filter((i) => i !== capital && state.tiles[i].owner === null && state.tiles[i].terrain !== 'water');
    const [a, b] = free;
    state.tiles[a].owner = state.playerId;
    state.tiles[a].plot = { kind: 'crop', level: 2 } as NonNullable<GameState['tiles'][number]['plot']>;
    state.tiles[b].owner = state.playerId;
    state.tiles[b].plot = null;
    state.holdings = [
      { index: a, buildings: [{ id: 'farm', cell: 6, level: 7, buildEndsAt: null }, { id: 'quarry', cell: 8, level: 3, buildEndsAt: null }, { id: 'outpost', cell: 0, level: 2, buildEndsAt: null }], garrison: [] },
      { index: b, buildings: [{ id: 'lumberMill', cell: 7, level: 4, buildEndsAt: null }], garrison: [] },
    ];
    delete state.econVersion;
    state.resources.food = 5000;
    state.resources.coin = 777;
    migrateEconomy(state);
    expect(state.econVersion).toBe(ECON_VERSION);
    expect(state.resources.food).toBe(500);
    expect(state.resources.coin).toBe(777);
    expect(state.holdings[0].buildings.map((x) => [x.id, x.level])).toEqual([
      ['farm', 2],
      ['outpost', 2],
    ]);
    expect(state.holdings[1].buildings).toEqual([]);
    // 두 번 불러도 다시 줄지 않는다
    migrateEconomy(state);
    expect(state.resources.food).toBe(500);
  });
});
