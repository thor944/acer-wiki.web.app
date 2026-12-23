import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { beastFor, generateMap, plotBeastNames, plotBeastPower, settlePlotBeasts } from '../src/core/mapgen';
import { createGame } from '../src/core/game';
import { migrate } from '../src/core/save';
import type { Tile } from '../src/core/types';

const beastNames = specs.monsters.monsters.map((m) => m.name);

function gen(seed: number): Tile[] {
  return generateMap(specs.map, { width: specs.map.grid.mvpWidth, height: specs.map.grid.mvpHeight, seed, beastNames });
}

describe('자원지 수비 짐승', () => {
  it('짐승·산적은 자원지에만 있고, 따로 칸을 차지하는 짐승·산적 소굴은 없다', () => {
    const tiles = gen(31);
    const beasts = tiles.filter((t) => t.beast);
    expect(beasts.length).toBeGreaterThan(100);
    expect(beasts.every((t) => t.plot !== null)).toBe(true);
    expect(tiles.some((t) => t.structure && t.beast)).toBe(false);
  });

  it('chance 1 이면 모든 자원지를 짐승이 지키고, 종류는 그 레벨 표에서 나온다', () => {
    expect(specs.map.plotBeasts?.chance).toBe(1);
    const game = createGame('easy', 77);
    const plots = game.tiles.filter((t) => t.plot && t.owner === null);
    expect(plots.every((t) => t.beast)).toBe(true);
    for (const t of plots) expect(plotBeastNames(specs.map, t.plot!)).toContain(t.beast!.name);
    // 고레벨(Lv.4~5)로 올린 자원지도 그 레벨 짐승으로 바뀐다
    expect(plots.some((t) => t.plot!.level >= 4)).toBe(true);
  });

  it('레벨이 높을수록 강한 짐승 표: 쥐·염소·도마뱀은 낮은 레벨, 호랑이·곰은 4~5, 사자는 5레벨', () => {
    const table = specs.map.plotBeasts!.byLevel;
    for (const level of Object.keys(table)) for (const e of table[level]) expect(beastNames, e.name).toContain(e.name);
    const levelsOf = (name: string) => Object.keys(table).filter((l) => table[l].some((e) => e.name === name)).map(Number);
    for (const name of ['쥐', '염소', '도마뱀']) expect(Math.max(...levelsOf(name)), name).toBeLessThanOrEqual(2);
    for (const name of ['호랑이', '곰']) expect(Math.min(...levelsOf(name)), name).toBeGreaterThanOrEqual(4);
    expect(levelsOf('사자')).toEqual([5]);
    expect(plotBeastNames(specs.map, { kind: 'crop', level: 1 })).toContain('쥐');
    expect(plotBeastNames(specs.map, { kind: 'wood', level: 1 })).not.toContain('쥐');
    expect(plotBeastNames(specs.map, { kind: 'stone', level: 2 })).toContain('도마뱀');
    expect(plotBeastNames(specs.map, { kind: 'crop', level: 3 })).toContain('들소');
    expect(plotBeastNames(specs.map, { kind: 'crop', level: 3 })).not.toContain('고릴라');
    expect(plotBeastNames(specs.map, { kind: 'wood', level: 4 })).toEqual(['곰', '호랑이', '멧돼지 기사']);
    expect(plotBeastNames(specs.map, { kind: 'stone', level: 5 })).toEqual(['사자', '곰', '호랑이', '도적 두목']);
    expect(plotBeastNames(specs.map, { kind: 'iron', level: 1 })).toEqual(['멧돼지', '늑대', '졸개']);
    // 표보다 높은 레벨은 가장 높은 줄
    expect(plotBeastNames(specs.map, { kind: 'iron', level: 9 })).toContain('사자');
  });

  it('같은 레벨이어도 사자가 다른 짐승보다 세다(power 배율)', () => {
    const plot = { kind: 'stone' as const, level: 5 };
    expect(plotBeastPower(specs.map, plot, '사자')).toBeGreaterThan(1);
    expect(plotBeastPower(specs.map, plot, '곰')).toBe(1);
    // 같은 난수로 뽑으면 사자는 HP·공격력이 배율만큼 크다
    const seq = (first: number) => {
      const xs = [0.5, 0.5, first];
      let i = 0;
      return () => xs[i++ % xs.length];
    };
    const lion = beastFor(seq(0), specs.map, plot, 0.5, beastNames);
    const bear = beastFor(seq(0.3), specs.map, plot, 0.5, beastNames);
    expect(lion.name).toBe('사자');
    expect(bear.name).toBe('곰');
    expect(lion.hp).toBeGreaterThan(bear.hp);
    expect(lion.atk).toBeGreaterThan(bear.atk);
    expect(lion.hp / bear.hp).toBeCloseTo(plotBeastPower(specs.map, plot, '사자'), 1);
  });

  it('같은 자원지 레벨이면 HP·공격력은 레벨이 오를수록 커진다', () => {
    const tiles = gen(5).filter((t) => t.beast);
    const avg = (lv: number) => {
      const xs = tiles.filter((t) => t.plot!.level === lv).map((t) => t.beast!.hp);
      return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    };
    expect(avg(2)).toBeGreaterThan(avg(1));
    expect(avg(3)).toBeGreaterThan(avg(2));
  });

  it('예전 세이브: 자원지 밖 짐승(짐승 칸·산적 소굴)은 없애고, 표에 없는 자원지 짐승은 이름만 바꾼다', () => {
    const tiles: Tile[] = [
      { index: 0, x: 0, y: 0, terrain: 'plain', plot: null, structure: null, beast: { name: '도적 두목', level: 2, hp: 100, atk: 10, moveRange: 3, attackRange: 1 }, owner: null, protectionUntil: 0 },
      { index: 1, x: 1, y: 0, terrain: 'plain', plot: null, structure: 'ruin', beast: { name: '곰', level: 2, hp: 100, atk: 10, moveRange: 3, attackRange: 1 }, owner: null, protectionUntil: 0 },
      { index: 2, x: 2, y: 0, terrain: 'plain', plot: { kind: 'crop', level: 1 }, structure: null, beast: { name: '사자', level: 1, hp: 90, atk: 9, moveRange: 3, attackRange: 1 }, owner: null, protectionUntil: 0 },
      { index: 3, x: 3, y: 0, terrain: 'plain', plot: { kind: 'wood', level: 1 }, structure: null, beast: { name: '늑대', level: 1, hp: 80, atk: 8, moveRange: 3, attackRange: 1 }, owner: null, protectionUntil: 0 },
    ];
    expect(settlePlotBeasts(specs.map, tiles)).toBe(3);
    expect(tiles[0].beast).toBeNull();
    expect(tiles[1].beast).toBeNull();
    expect(tiles[1].structure).toBe('ruin');
    expect(plotBeastNames(specs.map, tiles[2].plot!)).toContain(tiles[2].beast!.name);
    expect(tiles[2].beast).toMatchObject({ hp: 90, atk: 9 });
    expect(tiles[3].beast!.name).toBe('늑대');
  });

  it('migrate 가 예전 세이브의 짐승 칸을 일반 땅으로 정리한다(초기화 없이 이어서)', () => {
    const state = createGame('easy', 3);
    const free = state.tiles.find((t) => !t.plot && !t.structure && !t.owner && t.terrain === 'plain')!;
    free.beast = { name: '도적 두목', level: 2, hp: 100, atk: 10, moveRange: 3, attackRange: 1 };
    const loaded = migrate(JSON.parse(JSON.stringify(state)));
    expect(loaded).not.toBeNull();
    expect(loaded!.tiles[free.index].beast).toBeNull();
  });
});
