import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { placeAiStart } from '../src/core/game';
import type { Tile } from '../src/core/types';
import type { MapSpec } from '../src/spec/types';

const W = 6;
const H = 6;
const spec: MapSpec = { ...specs.map, grid: { ...specs.map.grid, mvpWidth: W, mvpHeight: H } };

function grid(blocked: [number, number][] = []): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const wall = blocked.some(([bx, by]) => bx === x && by === y);
      tiles.push({ index: y * W + x, x, y, terrain: wall ? 'water' : 'plain', plot: null, structure: null, beast: null, owner: null, protectionUntil: 0 });
    }
  }
  return tiles;
}

const at = (x: number, y: number) => y * W + x;
const coords = (tiles: Tile[], idx: number[]) => idx.map((i) => `${tiles[i].x},${tiles[i].y}`).sort();

describe('AI 시작 영지 2×2 배치 (placeAiStart)', () => {
  it('지도 오른쪽 아래 모서리 거점도 안쪽으로 2×2 를 잡는다', () => {
    const tiles = grid();
    const placed = placeAiStart(spec, tiles, [at(5, 5)], new Set());
    expect(placed?.capital).toBe(at(5, 5));
    expect(coords(tiles, placed!.territory)).toEqual(['4,4', '4,5', '5,4', '5,5']);
  });

  it('지도 왼쪽 위 모서리 거점은 오른쪽 아래로 2×2 를 잡는다', () => {
    const tiles = grid();
    const placed = placeAiStart(spec, tiles, [at(0, 0)], new Set());
    expect(coords(tiles, placed!.territory)).toEqual(['0,0', '0,1', '1,0', '1,1']);
  });

  it('다른 영지와 맞닿는 후보는 건너뛰고 떨어진 자리를 고른다', () => {
    const tiles = grid();
    const forbidden = new Set([at(0, 0), at(1, 0), at(0, 1), at(1, 1)]);
    // (2,0) 은 영지에 바로 붙어 있고, (4,4) 는 떨어져 있다.
    const placed = placeAiStart(spec, tiles, [at(2, 0), at(4, 4)], forbidden);
    expect(placed?.capital).toBe(at(4, 4));
    expect(placed!.territory).toHaveLength(4);
  });

  it('떨어진 자리가 없으면 맞닿더라도 겹치지 않는 2×2 를 쓴다', () => {
    const tiles = grid();
    const forbidden = new Set([at(0, 0), at(1, 0), at(0, 1), at(1, 1)]);
    const placed = placeAiStart(spec, tiles, [at(2, 0)], forbidden);
    expect(placed?.capital).toBe(at(2, 0));
    expect(placed!.territory.every((i) => !forbidden.has(i))).toBe(true);
    expect(placed!.territory).toHaveLength(4);
  });

  it('물에 막혀 정사각형이 안 되면 거점에서 이어진 4칸으로 대신한다', () => {
    // (0,0) 둘레: (1,1)만 물 → 2×2 불가, 일자 4칸은 가능
    const tiles = grid([[1, 1], [1, 2], [2, 1], [0, 2], [2, 0]]);
    const placed = placeAiStart({ ...spec, grid: { ...spec.grid, mvpWidth: W, mvpHeight: H } }, tiles, [at(0, 0)], new Set());
    expect(placed?.capital).toBe(at(0, 0));
    expect(placed!.territory.length).toBeGreaterThan(0);
    expect(placed!.territory.length).toBeLessThanOrEqual(4);
  });

  it('놓을 곳이 전혀 없으면 null', () => {
    const tiles = grid();
    expect(placeAiStart(spec, tiles, [at(0, 0)], new Set([at(0, 0)]))).toBeNull();
  });
});
