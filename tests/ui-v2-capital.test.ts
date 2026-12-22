import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { capitalSquare, pickIntegerScale } from '../src/ui-v2/world-renderer';

/** 월드맵 거점 성: 정수 배율 고르기 · 2×2 시작 영지 찾기. */
describe('v2 거점 성 그림', () => {
  it('기기 픽셀 목표에 가장 가까운 (그림, 정수 배율)을 고른다', () => {
    expect(pickIntegerScale(140, [40, 55, 70, 93])).toEqual({ index: 2, k: 2 });
    expect(pickIntegerScale(93, [40, 55, 70, 93])).toEqual({ index: 3, k: 1 });
    expect(pickIntegerScale(205, [40, 55, 70, 93])).toEqual({ index: 0, k: 5 });
    expect(pickIntegerScale(10, [])).toBeNull();
  });

  it('거점이 모서리인 2×2 내 땅 가운데에 앉힌다', () => {
    const state = createGame('easy', 777);
    chooseStart(state, state.startCandidates[0]);
    const W = state.mapSpec.grid.mvpWidth;
    const H = state.tiles.length / W;
    const me = state.factions.find((f) => f.id === state.playerId)!;
    const cap = state.tiles[me.capital];
    const sq = capitalSquare(state, cap, me.id, W, H);
    const owned = state.tiles.filter((t) => t.owner === me.id).length;
    if (owned >= 4) {
      expect(sq.size).toBe(2);
      expect(cap.x - sq.x).toBeGreaterThanOrEqual(0);
      expect(cap.x - sq.x).toBeLessThanOrEqual(1);
      expect(cap.y - sq.y).toBeLessThanOrEqual(1);
    }
    // 다른 세력 땅이면 1칸으로 돌아간다
    expect(capitalSquare(state, cap, 'nobody', W, H)).toEqual({ x: cap.x, y: cap.y, size: 1 });
  });
});
