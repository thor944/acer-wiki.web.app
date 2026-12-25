import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { playerDefenseBonus } from '../src/core/combat';
import { MemoryStorage, loadGame, saveGame } from '../src/core/save';
import {
  canBuildHolding,
  completeHoldingBuilds,
  ensureHolding,
  garrisonCap,
  holdingAt,
  holdingBuildCost,
  holdingBuildMinutes,
  holdingLevel,
  isLordCastle,
  lordCastleCount,
  mergePalisadeIntoOutpost,
  outpostCount,
  outpostDefense,
  outpostLimit,
  startHoldingBuild,
} from '../src/core/territory';
import type { GameState, Tile } from '../src/core/types';

function started(): GameState {
  const state = createGame('normal', 515);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 1e6, wood: 1e6, stone: 1e6, iron: 1e6, coin: 1e6 });
  return state;
}

/** 내 땅으로 삼은 평지 칸 n 개(내성 제외, 지형·구조물 보정 없음). */
function ownPlains(state: GameState, n: number): Tile[] {
  const cap = state.factions.find((f) => f.id === state.playerId)!.capital!;
  const tiles = state.tiles.filter((t) => t.index !== cap && t.terrain === 'plain' && !t.structure && !t.beast && t.owner === null).slice(0, n);
  for (const t of tiles) t.owner = state.playerId;
  return tiles;
}

function setOutpost(state: GameState, index: number, level: number): void {
  const h = ensureHolding(state, index);
  const b = h.buildings.find((x) => x.id === 'outpost');
  if (b) b.level = level;
  else h.buildings.push({ id: 'outpost', cell: specs.territory.holding.layout.outpost, level, buildEndsAt: null });
}

describe('초소 → 성주성', () => {
  it('스펙: 초소 최고 Lv.5, 20곳, Lv.5 성주성, 목책은 없다', () => {
    const def = specs.territory.holding.buildings.find((b) => b.id === 'outpost')!;
    expect(def.maxLevel).toBe(5);
    expect(specs.territory.holding.buildings.some((b) => b.id === 'palisade')).toBe(false);
    expect(specs.territory.outpost).toMatchObject({ limit: 20, lordCastle: { level: 5, name: '성주성' } });
    expect(specs.territory.outpost.speedMulByLevel).toEqual([4, 5, 6, 7, 8]);
  });

  it('초소에 진입해 Lv.5 까지 올리면 성주성이 되고, 수비·주둔 상한이 뚜렷하게 오른다', () => {
    const state = started();
    const [tile] = ownPlains(state, 1);
    for (let lv = 1; lv <= 5; lv += 1) {
      expect(startHoldingBuild(state, tile.index, 'outpost').ok).toBe(true);
      advanceTime(state, holdingBuildMinutes(lv));
      completeHoldingBuilds(state);
      if (lv === 4) {
        expect(isLordCastle(holdingAt(state, tile.index))).toBe(false);
        expect(outpostDefense(holdingAt(state, tile.index))).toBeCloseTo(0.2);
      }
    }
    const h = holdingAt(state, tile.index);
    expect(holdingLevel(h, 'outpost')).toBe(5);
    expect(isLordCastle(h)).toBe(true);
    expect(lordCastleCount(state)).toBe(1);
    expect(outpostDefense(h)).toBeCloseTo(0.25 + 0.15);
    expect(garrisonCap(h)).toBe(specs.territory.holding.baseGarrisonCap + 60);
    expect(state.log.some((l) => l.text.includes('성주성으로 승격'))).toBe(true);
    expect(canBuildHolding(state, tile.index, 'outpost').reason).toBe('최대 레벨입니다');
  });

  it('레벨업 비용·시간은 외부 영토 공통 규칙(×1.6/레벨, 10초 × 레벨²)', () => {
    // 스펙 비용 × 경제 배율(1/10, 올림)
    expect(holdingBuildCost('outpost', 1)).toEqual({ wood: 16, stone: 20 });
    expect(holdingBuildCost('outpost', 5)).toEqual({ wood: Math.ceil(Math.ceil(160 * 1.6 ** 4) / 10), stone: Math.ceil(Math.ceil(200 * 1.6 ** 4) / 10) });
    expect([1, 2, 3, 4, 5].map((l) => Math.round(holdingBuildMinutes(l) * 60))).toEqual([10, 40, 90, 160, 250]);
  });

  it('초소는 거점 레벨과 상관없이 성주성을 합쳐 20곳까지', () => {
    const state = started();
    const tiles = ownPlains(state, 21);
    tiles.slice(0, 19).forEach((t) => setOutpost(state, t.index, 1));
    setOutpost(state, tiles[19].index, 5);
    expect(outpostCount(state)).toBe(outpostLimit(state));
    expect(canBuildHolding(state, tiles[20].index, 'outpost').reason).toBe('초소는 20곳까지(성주성 포함)');
  });

  it('봉수대는 초소·성주성 모두에 붙는다', () => {
    const state = started();
    const [post, castle] = ownPlains(state, 2);
    setOutpost(state, post.index, 1);
    setOutpost(state, castle.index, 5);
    const before = [playerDefenseBonus(state, post), playerDefenseBonus(state, castle)];
    for (const id of ['capital', 'watchtower']) {
      const b = state.buildings.find((x) => x.id === id);
      if (b) b.level = 10;
      else state.buildings.push({ id, level: 10, buildEndsAt: null });
    }
    expect(playerDefenseBonus(state, post)).toBeCloseTo(1 - (1 - before[0]) * 0.7);
    expect(playerDefenseBonus(state, castle)).toBeCloseTo(1 - (1 - before[1]) * 0.7);
  });

  it('영토를 빼앗기면 초소·성주성과 주둔이 사라지고 자리가 비며, 다시 지을 수 있다', () => {
    const state = started();
    const [tile] = ownPlains(state, 1);
    setOutpost(state, tile.index, 5);
    ensureHolding(state, tile.index).garrison.push({ soldierId: 'long_spear', level: 1, count: 5 });
    tile.owner = 'ai:1';
    completeHoldingBuilds(state);
    expect(holdingAt(state, tile.index)).toBeUndefined();
    expect(outpostCount(state)).toBe(0);
    tile.owner = state.playerId;
    expect(canBuildHolding(state, tile.index, 'outpost')).toMatchObject({ ok: true, targetLevel: 1 });
  });
});

describe('예전 세이브: 목책을 초소 레벨로 합친다', () => {
  it('초소 레벨 = max(초소, 목책), 초소가 없으면 목책 레벨의 초소', () => {
    const a = { index: 1, garrison: [], buildings: [{ id: 'outpost', cell: 0, level: 2, buildEndsAt: null }, { id: 'palisade', cell: 1, level: 4, buildEndsAt: null }] };
    mergePalisadeIntoOutpost(a);
    expect(a.buildings).toEqual([{ id: 'outpost', cell: 0, level: 4, buildEndsAt: null }]);
    const b = { index: 2, garrison: [], buildings: [{ id: 'palisade', cell: 1, level: 3, buildEndsAt: null }] };
    mergePalisadeIntoOutpost(b);
    expect(b.buildings).toEqual([{ id: 'outpost', cell: 0, level: 3, buildEndsAt: null }]);
    const c = { index: 3, garrison: [], buildings: [{ id: 'outpost', cell: 0, level: 3, buildEndsAt: null }, { id: 'palisade', cell: 1, level: 0, buildEndsAt: 99 }] };
    mergePalisadeIntoOutpost(c);
    expect(c.buildings).toEqual([{ id: 'outpost', cell: 0, level: 3, buildEndsAt: null }]);
  });

  it('목책이 있는 v7 세이브를 불러오면 합쳐지고, 세이브는 지워지지 않는다', async () => {
    const storage = new MemoryStorage();
    const state = started();
    const [tile] = ownPlains(state, 1);
    ensureHolding(state, tile.index).buildings.push(
      { id: 'outpost', cell: 0, level: 1, buildEndsAt: null },
      { id: 'palisade', cell: 1, level: 5, buildEndsAt: null },
    );
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded).not.toBeNull();
    const h = loaded.holdings.find((x) => x.index === tile.index)!;
    expect(h.buildings.map((b) => [b.id, b.level])).toEqual([['outpost', 5]]);
    expect(isLordCastle(h)).toBe(true);
  });
});
