import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { createGame, growTerritory } from '../src/core/game';
import { startSquare } from '../src/core/territory';
import { passable } from '../src/core/game';
import { neighbors } from '../src/core/mapgen';

function connected(indices: number[]): boolean {
  const w = specs.map.grid.mvpWidth;
  const h = specs.map.grid.mvpHeight;
  const set = new Set(indices);
  const seen = new Set<number>([indices[0]]);
  const stack = [indices[0]];
  while (stack.length) {
    const cur = stack.pop() as number;
    for (const nb of neighbors(cur, w, h)) {
      if (set.has(nb) && !seen.has(nb)) {
        seen.add(nb);
        stack.push(nb);
      }
    }
  }
  return seen.size === set.size;
}

describe('AI 적군 영지 생성', () => {
  it('난이도 스펙의 소형/중형/대형 세력 수만큼 AI 가 만들어진다', () => {
    for (const d of specs.difficulty.difficulties) {
      const state = createGame(d.id, 5150);
      const ai = state.factions.filter((f) => f.kind === 'ai');
      const expected = d.aiLordCount.small + d.aiLordCount.medium + d.aiLordCount.large;
      expect(ai.length, `${d.id}: ${ai.map((f) => f.size).join(',')}`).toBe(expected);
      expect(ai.filter((f) => f.size === 'small')).toHaveLength(d.aiLordCount.small);
      expect(ai.filter((f) => f.size === 'medium')).toHaveLength(d.aiLordCount.medium);
      expect(ai.filter((f) => f.size === 'large')).toHaveLength(d.aiLordCount.large);
    }
  });

  it('모든 AI 세력은 플레이어처럼 거점을 한 모서리로 하는 2×2(4칸) 정사각형으로 시작한다', () => {
    for (const d of specs.difficulty.difficulties) {
      const state = createGame(d.id, 1004);
      for (const f of state.factions.filter((x) => x.kind === 'ai')) {
        const owned = state.tiles.filter((t) => t.owner === f.id);
        expect(owned, `${d.id} ${f.id}`).toHaveLength(4);
        const xs = owned.map((t) => t.x);
        const ys = owned.map((t) => t.y);
        expect(Math.max(...xs) - Math.min(...xs), f.id).toBe(1);
        expect(Math.max(...ys) - Math.min(...ys), f.id).toBe(1);
        const cap = state.tiles[f.capital];
        expect([Math.min(...xs), Math.max(...xs)]).toContain(cap.x);
        expect([Math.min(...ys), Math.max(...ys)]).toContain(cap.y);
      }
    }
  });

  it('여유가 있으면 AI 시작 영지는 다른 세력·시작 후보 영지와 맞닿지 않는다', () => {
    const state = createGame('brutal', 2024);
    const w = specs.map.grid.mvpWidth;
    const h = specs.map.grid.mvpHeight;
    const reserved = new Set<number>();
    for (const c of state.startCandidates) for (const idx of startSquare(specs.map, state.tiles, c) ?? [c]) reserved.add(idx);
    for (const t of state.tiles.filter((x) => x.owner?.startsWith('ai:'))) {
      for (const nb of neighbors(t.index, w, h)) {
        const o = state.tiles[nb].owner;
        expect(o === null || o === t.owner, `${t.owner} ↔ ${o}`).toBe(true);
        expect(reserved.has(nb), `${t.owner} 이 시작 후보 영지에 붙음`).toBe(false);
      }
    }
  });

  it('각 AI 영지는 수도에서 이어진 하나의 덩어리다', () => {
    const state = createGame('normal', 88);
    for (const f of state.factions.filter((x) => x.kind === 'ai')) {
      const owned = state.tiles.filter((t) => t.owner === f.id).map((t) => t.index);
      expect(owned).toContain(f.capital);
      expect(connected(owned), f.id).toBe(true);
    }
  });

  it('AI 영지는 서로 겹치지 않고, 시작 후보 자리를 침범하지 않는다', () => {
    const state = createGame('hard', 606);
    const owners = new Map<number, number>();
    for (const f of state.factions.filter((x) => x.kind === 'ai')) {
      for (const idx of state.tiles.filter((t) => t.owner === f.id).map((t) => t.index)) {
        owners.set(idx, (owners.get(idx) ?? 0) + 1);
      }
    }
    expect([...owners.values()].every((n) => n === 1)).toBe(true);
    for (const cand of state.startCandidates) {
      expect(state.tiles[cand].owner).toBeNull();
    }
  });

  it('AI 영지는 지나갈 수 있는 땅에만 놓인다', () => {
    const state = createGame('easy', 123);
    for (const t of state.tiles.filter((x) => x.owner?.startsWith('ai:'))) {
      expect(passable(specs.map, t), `${t.x},${t.y} ${t.terrain}`).toBe(true);
    }
  });

  it('크기를 지정하면 그 크기만큼 자란다 (growTerritory)', () => {
    const state = createGame('normal', 9);
    const start = state.startCandidates[0];
    const blob = growTerritory(specs.map, state.tiles, start, 6, new Set<number>());
    expect(blob).toHaveLength(6);
    expect(blob[0]).toBe(start);
  });

  it('어려울수록 AI 가 많다', () => {
    const easy = createGame('easy', 3).factions.filter((f) => f.kind === 'ai').length;
    const brutal = createGame('brutal', 3).factions.filter((f) => f.kind === 'ai').length;
    expect(brutal).toBeGreaterThan(easy);
  });
});
