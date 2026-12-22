import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { boxGap, boxOf, chooseStart, createGame } from '../src/core/game';
import { startSquare, tileLevel } from '../src/core/territory';

const rule = specs.map.highPlots!;

describe('Lv.4~5 자원지', () => {
  it('식량·목재·석재는 1~5레벨, 철광은 1~2레벨 그대로', () => {
    for (const id of ['crop', 'wood', 'stone']) expect(specs.map.plots.find((p) => p.id === id)?.levels).toEqual([1, 2, 3, 4, 5]);
    expect(specs.map.plots.find((p) => p.id === 'iron')?.levels).toEqual([1, 2]);
  });

  it('생산 배율은 1~3레벨 증가 폭을 이어 커진다(+0.6, +1.0, +1.4, +2.0)', () => {
    const s = [1, 2, 3, 4, 5].map((l) => specs.map.plotLevelScale[String(l)]);
    const steps = s.slice(1).map((v, i) => +(v - s[i]).toFixed(2));
    expect(steps).toEqual([0.6, 1.0, 1.4, 2.0]);
  });

  it('드물게, 시작 후보에서 먼 곳에만 나오고 철광은 오르지 않는다', () => {
    for (const d of specs.difficulty.difficulties) {
      for (const seed of [3, 77]) {
        const state = createGame(d.id, seed);
        const boxes = state.startCandidates.map((c) => boxOf(state.tiles, startSquare(specs.map, state.tiles, c)!));
        const plots = state.tiles.filter((t) => t.plot);
        const high = plots.filter((t) => t.plot!.level >= 4);
        expect(high.length, `${d.id}/${seed}`).toBeGreaterThan(0);
        expect(high.length / plots.length, `${d.id}/${seed}`).toBeLessThan(0.1);
        for (const t of high) {
          expect(rule.kinds).toContain(t.plot!.kind);
          const min = rule.levels.find((l) => l.level === t.plot!.level)!.minStartDistance;
          const here = { x0: t.x, y0: t.y, x1: t.x, y1: t.y };
          for (const b of boxes) expect(boxGap(here, b)).toBeGreaterThanOrEqual(min);
        }
      }
    }
  });

  it('수비가 더 강하다: 영토 레벨 보너스, 야수는 새 레벨 기준', () => {
    const state = createGame('normal', 5);
    chooseStart(state, state.startCandidates[0]);
    const lv5 = state.tiles.find((t) => t.plot?.level === 5)!;
    const bonus = rule.levels.find((l) => l.level === 5)!.tileLevelBonus;
    expect(tileLevel(state, lv5.index)).toBeGreaterThanOrEqual(Math.min(specs.territory.tileLevel.maxLevel, 1 + bonus));
    const beasts = state.tiles.filter((t) => t.plot && t.plot.level >= 4 && t.beast);
    for (const t of beasts) expect(t.beast!.level).toBe(t.plot!.level);
  });
});
