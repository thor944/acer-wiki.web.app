import { describe, expect, it } from 'vitest';
import { BANDIT_NAMES, isBandit, monsterPattern } from '../src/ui-v2/monster-art';
import { plotLayout } from '../src/ui-v2/world-renderer';
import { plotTitle } from '../src/ui-v2/world-model';
import { specs } from '../src/spec';

/** 자원지 레벨별 그림 배치 · 짐승/산적 그림. */
describe('v2 자원지 레벨 그림', () => {
  const area = (kind: string, lv: number) => plotLayout(kind, lv).reduce((sum, p) => sum + p.scale * p.scale, 0);

  it.each(['crop', 'wood', 'stone', 'iron'])('%s: 레벨이 오를수록 그림이 커진다(1~5)', (kind) => {
    for (let lv = 2; lv <= 5; lv += 1) expect(area(kind, lv)).toBeGreaterThan(area(kind, lv - 1));
  });

  it('식량은 벼 포기가 늘고 3레벨부터 논, 석재는 돌무더기 → 작은 돌산 → 큰 돌산', () => {
    const rice = (lv: number) => plotLayout('crop', lv).filter((p) => p.art === 'rice').length;
    expect([1, 2, 3, 4, 5].map(rice)).toEqual([1, 2, 3, 5, 6]);
    expect(plotLayout('crop', 2).some((p) => p.art === 'paddy')).toBe(false);
    expect(plotLayout('crop', 3).some((p) => p.art === 'paddy')).toBe(true);
    expect(plotLayout('stone', 1).map((p) => p.art)).toEqual(['pile']);
    expect(plotLayout('stone', 3).map((p) => p.art)).toEqual(['hillS']);
    expect(plotLayout('stone', 4).map((p) => p.art)).toEqual(['hillL']);
    expect(plotLayout('stone', 5)[0].art).toBe('hillL');
    // 범위 밖 레벨은 1~5로 자른다
    expect(plotLayout('stone', 9)).toEqual(plotLayout('stone', 5));
    expect(plotLayout('stone', 0)).toEqual(plotLayout('stone', 1));
  });

  it('스펙의 자원지 레벨은 모두 그릴 수 있다', () => {
    for (const plot of specs.map.plots) for (const lv of plot.levels) expect(plotLayout(plot.id, lv).length).toBeGreaterThan(0);
  });

  it('팝업 이름은 캡처처럼 `Lv.N 이름`', () => {
    expect(plotTitle('식량 자원지 Lv.2')).toBe('Lv.2 식량 자원지');
    expect(plotTitle('황야')).toBe('황야');
  });

  it('스펙의 모든 몹에 그림이 있고, 산적은 따로 구분한다', () => {
    for (const m of specs.monsters.monsters) {
      const p = monsterPattern(m.name);
      expect(p.rows.length).toBeGreaterThan(5);
      expect(p.rows.every((r) => r.length === p.rows[0].length)).toBe(true);
    }
    expect(BANDIT_NAMES.every((n) => isBandit(n))).toBe(true);
    expect(isBandit('호랑이')).toBe(false);
    expect(monsterPattern('호랑이')).not.toEqual(monsterPattern('사자'));
  });
});
