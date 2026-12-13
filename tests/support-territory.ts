import { expect } from 'vitest';
import { specs } from '../src/spec';
import { neighbors } from '../src/core/mapgen';
import { planRoute } from '../src/core/march';
import { capitalIndex } from '../src/core/territory';
import type { GameState } from '../src/core/types';

/** 테스트 도우미: 본성에서 BFS 로 n칸 떨어진 길을 내 영지로 만들고, 그 끝 다음 칸을 적 영지로 둔다. */
export function corridor(state: GameState, length: number): { path: number[]; enemy: number; end: number } {
  const capital = capitalIndex(state);
  const { mvpWidth: w, mvpHeight: h } = state.mapSpec.grid;
  const passableAt = (i: number) => !!specs.map.terrain.find((x) => x.id === state.tiles[i].terrain)?.passable;
  // 본성에서 한 번 BFS 해 length+1 칸 떨어진 칸을 찾는다.
  const dist = new Map<number, number>([[capital, 0]]);
  const queue = [capital];
  let target = -1;
  while (queue.length > 0 && target < 0) {
    const cur = queue.shift()!;
    for (const nb of neighbors(cur, w, h)) {
      if (dist.has(nb) || !passableAt(nb)) continue;
      dist.set(nb, dist.get(cur)! + 1);
      if (dist.get(nb) === length + 1) {
        target = nb;
        break;
      }
      queue.push(nb);
    }
  }
  const plan = planRoute(state, capital, target, 58);
  expect(plan.tiles).toBe(length + 1);
  const path = plan.path;
  for (const idx of path.slice(0, -1)) {
    state.tiles[idx].owner = state.playerId;
    state.tiles[idx].beast = null;
  }
  const enemy = path[path.length - 1];
  const ai = state.factions.find((f) => f.kind === 'ai')!;
  state.tiles[enemy].owner = ai.id;
  state.tiles[enemy].protectionUntil = 0;
  state.tiles[enemy].beast = null;
  return { path, enemy, end: path[path.length - 2] };
}

