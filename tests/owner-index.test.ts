import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { territoryCount } from '../src/core/management';
import { beginOwnerIndex, endOwnerIndex, invalidateOwnerIndex, noteOwnerChange, ownedIndexes, ownedTilesOf } from '../src/core/owner-index';

/** 5단계 선행 최적화: AI 턴 동안 쓰는 세력별 영지 색인. */
describe('세력별 영지 색인', () => {
  it('켜져 있을 때만 색인을 쓰고, 전체를 훑은 결과와 같다', () => {
    const state = createGame('normal', 4242);
    chooseStart(state, state.startCandidates[0]);
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    const scan = state.tiles.filter((t) => t.owner === ai.id).map((t) => t.index);
    expect(ownedIndexes(state, ai.id)).toBeNull();
    beginOwnerIndex(state);
    try {
      expect([...ownedIndexes(state, ai.id)!].sort((a, b) => a - b)).toEqual(scan);
      expect(territoryCount(state, ai.id)).toBe(scan.length);
      const free = state.tiles.find((t) => t.owner === null)!;
      free.owner = ai.id;
      noteOwnerChange(free.index, null, ai.id);
      expect(territoryCount(state, ai.id)).toBe(scan.length + 1);
      free.owner = null;
      invalidateOwnerIndex();
      expect(ownedTilesOf(state, ai.id).map((t) => t.index).sort((a, b) => a - b)).toEqual(scan);
    } finally {
      endOwnerIndex();
    }
    expect(ownedIndexes(state, ai.id)).toBeNull();
  });
});
