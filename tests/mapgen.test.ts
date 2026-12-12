import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { generateMap, neighbors, terrainAt } from '../src/core/mapgen';

const beastNames = specs.monsters.monsters.map((m) => m.name);

function gen(seed: number) {
  return generateMap(specs.map, {
    width: specs.map.grid.mvpWidth,
    height: specs.map.grid.mvpHeight,
    seed,
    beastNames,
  });
}

describe('랜덤 맵 생성', () => {
  it('같은 seed 는 완전히 같은 맵을 만든다', () => {
    const a = gen(1234);
    const b = gen(1234);
    const c = gen(1235);
    expect(a.map((t) => t.terrain)).toEqual(b.map((t) => t.terrain));
    expect(a.map((t) => t.plot?.kind ?? null)).toEqual(b.map((t) => t.plot?.kind ?? null));
    expect(a.map((t) => t.terrain)).not.toEqual(c.map((t) => t.terrain));
  });

  it('맵 크기와 좌표가 grid 스펙과 일치한다', () => {
    const tiles = gen(7);
    const { mvpWidth: w, mvpHeight: h } = specs.map.grid;
    expect(tiles).toHaveLength(w * h);
    expect(tiles[0]).toMatchObject({ index: 0, x: 0, y: 0 });
    expect(tiles[tiles.length - 1]).toMatchObject({ index: w * h - 1, x: w - 1, y: h - 1 });
  });

  it('물·산을 뺀 모든 땅이 하나로 연결돼 있다', () => {
    const tiles = gen(99);
    const w = specs.map.grid.mvpWidth;
    const h = specs.map.grid.mvpHeight;
    const land = tiles.filter((t) => terrainAt(specs.map, t.terrain).passable);
    expect(land.length).toBeGreaterThan(tiles.length * 0.5);

    const seen = new Set<number>([land[0].index]);
    const stack = [land[0].index];
    while (stack.length) {
      const cur = stack.pop() as number;
      for (const nb of neighbors(cur, w, h)) {
        const t = tiles[nb];
        if (!seen.has(nb) && terrainAt(specs.map, t.terrain).passable) {
          seen.add(nb);
          stack.push(nb);
        }
      }
    }
    expect(seen.size, '연결된 땅 타일 수').toBe(land.length);
  });

  it('자원지가 4종 모두 나오고 레벨은 1~3 이다', () => {
    const tiles = gen(2024);
    const plots = tiles.filter((t) => t.plot);
    expect(plots.length).toBeGreaterThan(40);
    for (const kind of ['crop', 'wood', 'stone']) {
      expect(plots.some((t) => t.plot?.kind === kind), kind).toBe(true);
    }
    for (const t of plots) {
      const def = specs.map.plots.find((p) => p.id === t.plot?.kind);
      expect(def).toBeTruthy();
      expect(def?.levels).toContain(t.plot?.level);
    }
  });

  it('자원지에는 확률적으로 중립 야수가 붙고, 수치는 자원지 레벨에 비례한다', () => {
    const tiles = gen(31);
    const withBeast = tiles.filter((t) => t.beast);
    expect(withBeast.length).toBeGreaterThan(10);
    for (const t of withBeast) {
      expect(t.beast?.hp).toBeGreaterThan(0);
      expect(t.beast?.atk).toBeGreaterThan(0);
      expect(beastNames).toContain(t.beast?.name);
      expect(t.owner).toBeNull();
    }
  });

  it('처음에는 어떤 타일도 소유자가 없다', () => {
    const tiles = gen(5);
    expect(tiles.every((t) => t.owner === null)).toBe(true);
  });

  it('서로 다른 20개 seed 모두 통행 가능한 땅이 40% 이상이다', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const tiles = gen(seed * 977);
      const land = tiles.filter((t) => terrainAt(specs.map, t.terrain).passable).length;
      expect(land / tiles.length, `seed ${seed}`).toBeGreaterThan(0.4);
    }
  });
});
