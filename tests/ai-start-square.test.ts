import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { boxGap, boxOf, placeAiStart } from '../src/core/game';
import { startSquare } from '../src/core/territory';
import type { Tile } from '../src/core/types';
import type { MapSpec } from '../src/spec/types';

const W = 30;
const H = 30;
const spec: MapSpec = { ...specs.map, grid: { ...specs.map.grid, mvpWidth: W, mvpHeight: H } };
const GAP = specs.territory.start.minFactionGap ?? 2;

type Mark = [number, number, 'water' | 'mountain' | 'beast'];

function grid(marks: Mark[] = []): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      tiles.push({ index: y * W + x, x, y, terrain: 'plain', plot: null, structure: null, beast: null, owner: null, protectionUntil: 0 });
    }
  }
  for (const [x, y, kind] of marks) {
    const t = tiles[y * W + x];
    if (kind === 'beast') t.beast = { name: '늑대', level: 1 } as Tile['beast'];
    else t.terrain = kind;
  }
  return tiles;
}

const at = (x: number, y: number) => y * W + x;
const coords = (tiles: Tile[], idx: number[]) => idx.map((i) => `${tiles[i].x},${tiles[i].y}`).sort();

describe('시작 정사각형과 큰 그림 여유 칸 (startSquare)', () => {
  it('스펙: 둘레 1칸 비움, 세력 간격 15칸', () => {
    expect(specs.territory.start.clearRing).toBe(1);
    expect(GAP).toBe(15);
  });

  it('지도 오른쪽 아래 모서리 거점은 안쪽으로 2×2 를 잡는다', () => {
    const tiles = grid();
    expect(coords(tiles, startSquare(spec, tiles, at(W - 1, H - 1), 2, true)!)).toEqual(['28,28', '28,29', '29,28', '29,29']);
  });

  it('바위산이 바로 옆에 있으면 산에서 먼 방향으로 잡는다', () => {
    // (12,11) 산은 오른쪽으로 펼친 정사각형 둘레에 걸린다 → 왼쪽(아래) 방향으로
    const tiles = grid([[12, 11, 'mountain']]);
    expect(coords(tiles, startSquare(spec, tiles, at(10, 10), 2, true)!)).toEqual(['10,10', '10,11', '9,10', '9,11']);
  });

  it('사방 둘레에 산·소굴이 있으면 strict 는 null, 기본은 둘레 조건을 풀어 2×2 를 준다', () => {
    const tiles = grid([
      [8, 10, 'mountain'],
      [12, 10, 'mountain'],
      [10, 8, 'beast'],
      [10, 12, 'beast'],
    ]);
    expect(startSquare(spec, tiles, at(10, 10), 2, true)).toBeNull();
    expect(startSquare(spec, tiles, at(10, 10))).toHaveLength(4);
  });
});

describe('AI 시작 자리 (placeAiStart)', () => {
  it('다른 세력과 간격이 모자란 후보는 건너뛰고 떨어진 자리를 고른다', () => {
    const tiles = grid();
    const placed = [boxOf(tiles, [at(0, 0), at(1, 0), at(0, 1), at(1, 1)])];
    const site = placeAiStart(spec, tiles, [at(5, 5), at(20, 20)], placed);
    expect(site?.capital).toBe(at(20, 20));
    expect(site!.territory).toHaveLength(4);
    expect(boxGap(boxOf(tiles, site!.territory), placed[0])).toBeGreaterThanOrEqual(GAP);
  });

  it('간격을 채울 자리가 없으면 간격을 줄이되 항상 4칸 정사각형으로 잡는다', () => {
    const tiles = grid();
    const placed = [boxOf(tiles, [at(0, 0), at(1, 0), at(0, 1), at(1, 1)])];
    const site = placeAiStart(spec, tiles, [at(5, 5)], placed);
    expect(site?.capital).toBe(at(5, 5));
    expect(site!.territory).toHaveLength(4);
    expect(boxGap(boxOf(tiles, site!.territory), placed[0])).toBeGreaterThanOrEqual(2);
  });

  it('2×2 를 놓을 수 없는 후보(물로 둘러싸임)는 쓰지 않는다', () => {
    const tiles = grid([
      [11, 10, 'water'],
      [9, 10, 'water'],
      [10, 11, 'water'],
      [10, 9, 'water'],
    ]);
    const site = placeAiStart(spec, tiles, [at(10, 10), at(25, 25)], []);
    expect(site?.capital).toBe(at(25, 25));
    expect(site!.territory).toHaveLength(4);
  });

  it('놓을 곳이 전혀 없으면 null', () => {
    const tiles = grid([[11, 10, 'water'], [9, 10, 'water'], [10, 11, 'water'], [10, 9, 'water']]);
    expect(placeAiStart(spec, tiles, [at(10, 10)], [])).toBeNull();
  });
});
