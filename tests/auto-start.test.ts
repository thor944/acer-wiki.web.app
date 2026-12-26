import { describe, expect, it } from 'vitest';
import { autoStart, createGame } from '../src/core/game';
import { capitalTiles, expansionTileCount } from '../src/core/territory';
import { buildQuests } from '../src/ui/model';
import { TUTORIAL_STEPS } from '../src/ui/tutorial';

describe('시작 거점 자동 배치(대표 지시 2026-12-26)', () => {
  it('시작하면 바로 거점 2×2 가 세워지고 같은 시드면 같은 자리다', () => {
    const a = autoStart(createGame('normal', 12345));
    const b = autoStart(createGame('normal', 12345));
    expect(a.phase).toBe('playing');
    expect(capitalTiles(a)).toHaveLength(4);
    const capA = a.factions.find((f) => f.id === a.playerId)?.capital;
    const capB = b.factions.find((f) => f.id === b.playerId)?.capital;
    expect(capA).toBe(capB);
  });

  it('영지 퀘스트는 거점 4칸을 세지 않아 0 에서 시작한다', () => {
    const state = autoStart(createGame('normal', 777));
    expect(expansionTileCount(state)).toBe(0);
    const quest = buildQuests(state).find((q) => q.id === 'territory');
    expect(quest).toMatchObject({ current: 0, goal: 10, done: false });
  });

  it("튜토리얼에 '거점 세우기' 단계가 없다", () => {
    expect(TUTORIAL_STEPS.some((s) => s.id === 'start')).toBe(false);
  });
});
