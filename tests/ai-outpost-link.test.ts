import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { defenderSide } from '../src/core/combat';
import { aiOutpostCost, aiOutpostDefense, aiOutpostTarget, aiOutpostTick } from '../src/core/ai-outpost';
import { baseLinkSpeedMul, planRoute } from '../src/core/march';
import { capitalIndex, ensureHolding } from '../src/core/territory';
import type { Faction, GameState, Tile } from '../src/core/types';

function started(): GameState {
  const state = createGame('normal', 515);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function aiFaction(state: GameState): Faction {
  return state.factions.find((f) => f.kind === 'ai' && f.capital >= 0)!;
}

/** AI 거점 주변 칸을 그 세력 땅으로 만든다(거점에서 체비쇼프 r 칸 안). */
function growAround(state: GameState, faction: Faction, r: number): Tile[] {
  const cap = state.tiles[faction.capital];
  const tiles = state.tiles.filter((t) => Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y)) <= r);
  for (const t of tiles) t.owner = faction.id;
  return tiles;
}

/** AI 시간을 흘린다(분 단위, 자재 수입 · 완공). */
function run(state: GameState, faction: Faction, minutes: number, step = 30): void {
  for (let t = 0; t < minutes; t += step) {
    state.clockMinutes += step;
    aiOutpostTick(state, faction, step);
  }
}

function setOutpost(state: GameState, index: number, level: number): void {
  state.tiles[index].owner = state.playerId;
  const h = ensureHolding(state, index);
  h.buildings.push({ id: 'outpost', cell: specs.territory.holding.layout.outpost, level, buildEndsAt: null });
}

describe('다른 세력(AI) 초소·성주성', () => {
  it('스펙: AI 초소 규칙과 거점·초소 연결 4배', () => {
    expect(specs.territory.outpost.linkSpeedMul).toBe(4);
    expect(specs.territory.outpost.ai).toEqual({ materialsPerHourPerTile: 2, tilesPerOutpost: 6, minSpacing: 5 });
    // 비용은 플레이어와 같다(목재+석재 합): Lv.1 360, Lv.5 ×1.6⁴
    expect(aiOutpostCost(1)).toBe(360);
    expect(aiOutpostCost(5)).toBe(1049 + 1311);
  });

  it('AI 가 자재를 모아 초소를 짓고, 다 채우면 Lv.5 성주성까지 올린다', () => {
    const state = started();
    const f = aiFaction(state);
    growAround(state, f, 6);
    const target = aiOutpostTarget(state, f);
    expect(target).toBeGreaterThan(0);
    expect(target).toBeLessThanOrEqual(specs.territory.outpost.limit);
    run(state, f, 60 * 24 * 30);
    const list = f.outposts ?? [];
    expect(list.length).toBe(Math.min(target, list.length));
    expect(list.length).toBeGreaterThan(0);
    // 초소 간 · 거점과 최소 거리
    const cap = state.tiles[f.capital];
    for (const o of list) {
      const t = state.tiles[o.index];
      expect(t.owner).toBe(f.id);
      expect(Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y))).toBeGreaterThanOrEqual(5);
    }
    expect(list.some((o) => o.level === 5)).toBe(true);
    const castle = list.find((o) => o.level === 5)!;
    expect(aiOutpostDefense(state, castle.index)).toBeCloseTo(0.4);
  });

  it('AI 초소 칸을 치면 수비 피해 감소가 붙고, 빼앗으면 초소가 사라진다', () => {
    const state = started();
    const f = aiFaction(state);
    growAround(state, f, 6);
    const tile = state.tiles.find((t) => t.owner === f.id && t.index !== f.capital && !t.structure && !t.beast && (t.terrain === 'plain' || t.terrain === 'forest' || t.terrain === 'hill'))!;
    const before = defenderSide(state, tile).defense;
    f.outposts = [{ index: tile.index, level: 3, buildEndsAt: null }];
    expect(defenderSide(state, tile).defense).toBeCloseTo(before + 0.15);
    tile.owner = state.playerId;
    aiOutpostTick(state, f, 1);
    expect(f.outposts).toEqual([]);
  });

  it('20곳 제한: 영지가 넓어도 목표는 20을 넘지 않는다', () => {
    const state = started();
    const f = aiFaction(state);
    growAround(state, f, 30);
    expect(aiOutpostTarget(state, f)).toBe(20);
  });
});

describe('거점·초소·성주성 사이 행군 4배', () => {
  /** 거점 가속 구역 밖 같은 줄의 두 칸(사이 길을 평지로 만든다). */
  function farPair(state: GameState): [number, number] {
    const cap = state.tiles[capitalIndex(state)];
    const W = state.mapSpec.grid.mvpWidth;
    const r = specs.territory.march.nearCapital!.radius;
    const dir = cap.x + r + 16 < W ? 1 : -1;
    for (let k = 0; k <= r + 16; k += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const t = state.tiles[(cap.y + dy) * W + cap.x + dir * k];
        if (t && t.index !== capitalIndex(state)) {
          t.terrain = 'plain';
          t.structure = null;
        }
      }
    }
    return [cap.y * W + cap.x + dir * (r + 4), cap.y * W + cap.x + dir * (r + 10)];
  }

  it('초소 ↔ 초소는 일반 영토 대비 4배 빠르다', () => {
    const state = started();
    const [a, b] = farPair(state);
    const plain = planRoute(state, a, b, 48);
    setOutpost(state, a, 1);
    setOutpost(state, b, 2);
    const fast = planRoute(state, a, b, 48);
    expect(fast.ok).toBe(true);
    expect(fast.speedMul).toBe(baseLinkSpeedMul());
    expect(fast.seconds).toBe(Math.max(1, Math.round(plain.seconds / 4)));
    const back = planRoute(state, b, a, 48);
    expect(back.seconds).toBe(fast.seconds);
  });

  it('본성 ↔ 초소는 초소 레벨 배율이 4배보다 크면 그대로(느려지지 않는다)', () => {
    const state = started();
    const [a] = farPair(state);
    setOutpost(state, a, 3);
    const out = planRoute(state, capitalIndex(state), a, 48);
    const back = planRoute(state, a, capitalIndex(state), 48);
    expect(out.speedMul).toBe(6);
    expect(back.speedMul).toBe(6);
  });

  it('초소에서 일반 칸으로 갈 때 다른 초소를 거치면 그 구간만 빨라진다', () => {
    const state = started();
    const [a, b] = farPair(state);
    setOutpost(state, a, 1);
    setOutpost(state, b, 1);
    const beyond = b + (b > a ? 2 : -2) + state.mapSpec.grid.mvpWidth;
    const plan = planRoute(state, a, beyond, 48);
    expect(plan.via).toBe(b);
    expect(plan.seconds).toBeLessThan(plan.baseSeconds);
  });
});

describe('AI 초소 저장', () => {
  it('세이브에 AI 초소·자재가 그대로 남는다', async () => {
    const { MemoryStorage, loadGame, saveGame } = await import('../src/core/save');
    const state = started();
    const f = aiFaction(state);
    const tile = state.tiles.find((t) => t.owner === f.id && t.index !== f.capital)!;
    f.outposts = [{ index: tile.index, level: 5, buildEndsAt: null }];
    f.materials = 123;
    const storage = new MemoryStorage();
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    const g = loaded.factions.find((x) => x.id === f.id)!;
    expect(g.outposts).toEqual([{ index: tile.index, level: 5, buildEndsAt: null }]);
    expect(g.materials).toBe(123);
  });
});
