import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { startSquare } from '../src/core/territory';
import { createGame, chooseStart, pickStartCandidates } from '../src/core/game';
import { passable, isAdjacentToFaction } from '../src/core/game';

describe('난이도별 시작 거점 선택', () => {
  it('난이도 스펙대로 후보 수가 만들어진다 (쉬움 5 / 보통 3 / 어려움 2 / 매우 어려움 1)', () => {
    for (const d of specs.difficulty.difficulties) {
      for (const seed of [11, 22, 303]) {
        const state = createGame(d.id, seed);
        expect(state.startCandidates.length, `${d.id} seed ${seed}`).toBe(d.startCandidates);
      }
    }
  });

  it('후보는 지나갈 수 있는 무주지이고 서로 겹치지 않는다', () => {
    const state = createGame('easy', 4242);
    expect(new Set(state.startCandidates).size).toBe(state.startCandidates.length);
    for (const idx of state.startCandidates) {
      const tile = state.tiles[idx];
      expect(passable(specs.map, tile)).toBe(true);
      expect(tile.owner).toBeNull();
      expect(tile.structure).toBeNull();
      expect(tile.beast).toBeNull();
    }
  });

  it('후보끼리 최소 간격을 두고 흩어져 있다', () => {
    const state = createGame('easy', 777);
    const pts = state.startCandidates.map((i) => state.tiles[i]);
    for (let i = 0; i < pts.length; i += 1) {
      for (let j = i + 1; j < pts.length; j += 1) {
        const dist = Math.abs(pts[i].x - pts[j].x) + Math.abs(pts[i].y - pts[j].y);
        expect(dist).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('후보를 고르면 그 자리에 거점이 서고 게임이 시작된다', () => {
    const state = createGame('normal', 31);
    const pick = state.startCandidates[1];
    expect(state.phase).toBe('choose-start');
    chooseStart(state, pick);
    const capital = state.tiles[pick];
    expect(capital.owner).toBe(state.playerId);
    expect(capital.protectionUntil).toBeGreaterThan(state.clockMinutes);
    expect(state.phase).toBe('playing');
    expect(state.factions.find((f) => f.id === state.playerId)?.capital).toBe(pick);
  });

  it('후보가 아닌 타일로는 시작할 수 없다', () => {
    const state = createGame('normal', 32);
    const other = state.tiles.findIndex((t) => !state.startCandidates.includes(t.index) && passable(specs.map, t));
    expect(() => chooseStart(state, other)).toThrow();
  });

  it('시작 직후 내 영지는 거점을 한 모서리로 하는 2×2 정사각형(4칸)이고, 그 바깥이 확장의 기준점이 된다', () => {
    const state = createGame('hard', 808);
    const pick = state.startCandidates[0];
    chooseStart(state, pick);
    const mine = state.tiles.filter((t) => t.owner === state.playerId);
    expect(mine).toHaveLength(4);
    expect(mine.map((t) => t.index)).toContain(pick);
    const xs = new Set(mine.map((t) => t.x));
    const ys = new Set(mine.map((t) => t.y));
    expect(xs.size).toBe(2);
    expect(ys.size).toBe(2);
    expect(Math.max(...xs) - Math.min(...xs)).toBe(1);
    expect(Math.max(...ys) - Math.min(...ys)).toBe(1);
    const w = specs.map.grid.mvpWidth;
    const outside = state.tiles.find(
      (t) => t.owner === null && [t.index - 1, t.index + 1, t.index - w, t.index + w].some((i) => state.tiles[i]?.owner === state.playerId),
    )!;
    expect(isAdjacentToFaction(state, outside.index)).toBe(true);
  });

  it('모든 난이도·여러 seed 에서 시작 후보는 2×2 영지를 놓을 수 있다', () => {
    for (const diff of specs.difficulty.difficulties) {
      for (const seed of [1, 7, 42]) {
        const state = createGame(diff.id, seed);
        for (const c of state.startCandidates) expect(startSquare(specs.map, state.tiles, c)).not.toBeNull();
      }
    }
  });

  it('어려울수록 시작 후보가 적다 (같은 seed 비교)', () => {
    const easy = createGame('easy', 5);
    const hard = createGame('hard', 5);
    expect(easy.startCandidates.length).toBeGreaterThan(hard.startCandidates.length);
    expect(pickStartCandidates(specs.map, easy.tiles, specs.difficulty.difficulties[3], () => 0.5)).toHaveLength(1);
  });
});
