import { beforeAll, describe, expect, it } from 'vitest';
import { aiExpand } from '../src/core/ai';
import { advanceTime, autoStart, createGame } from '../src/core/game';
import { generateMap } from '../src/core/mapgen';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import { boxGap, boxOf } from '../src/core/game';
import { capitalIndex, startSquare } from '../src/core/territory';
import { specs } from '../src/spec';
import type { GameState, Tile } from '../src/core/types';
import type { MapSpec } from '../src/spec/types';

/** 원작 maps_13 비율 600×600 지도(map.json landMix)와 예전 300×300 대전 호환. */

/** 전환 전 지도 규칙(300×300, 자원지 약 4%) — 예전 세이브가 갖고 있는 grid. */
const OLD: MapSpec = { ...specs.map, grid: { width: 300, height: 300, mvpWidth: 300, mvpHeight: 300, tilePx: specs.map.grid.tilePx } };

const count = (tiles: Tile[], f: (t: Tile) => boolean) => tiles.reduce((n, t) => n + (f(t) ? 1 : 0), 0);

/** 예전(v1) 세이브 형식으로 적는다: 자원지·짐승이 평평한 배열. */
function legacyRaw(state: GameState): string {
  const now = JSON.parse(serializeState(state));
  const kinds = ['crop', 'wood', 'stone', 'iron'];
  const names = [...new Set(state.tiles.flatMap((t) => (t.beast ? [t.beast.name] : [])))];
  const { width, height, terrain, structureIds, structures, ownerIds, owners, protection } = now.tilePack;
  now.tilePack = {
    v: 1, width, height, terrain, structureIds, structures, ownerIds, owners, protection,
    plots: state.tiles.flatMap((t) => (t.plot ? [t.index, kinds.indexOf(t.plot.kind), t.plot.level] : [])),
    beastNames: names,
    beasts: state.tiles.flatMap((t) => (t.beast ? [t.index, names.indexOf(t.beast.name), t.beast.level, t.beast.hp, t.beast.atk, t.beast.moveRange, t.beast.attackRange] : [])),
  };
  return JSON.stringify(now);
}

describe('600×600 원작 비율 지도', () => {
  let state: GameState;
  beforeAll(() => {
    state = createGame('normal', 20270101);
  });

  it('자원지 레벨별 칸 수가 원작 maps_13 표와 정확히 같고, 나머지 72,416칸은 비어 있다', () => {
    expect(state.tiles).toHaveLength(360_000);
    const got = Object.fromEntries([1, 2, 3, 4, 5].map((l) => [l, count(state.tiles, (t) => t.plot?.level === l)]));
    expect(got).toEqual({ 1: 143884, 2: 100564, 3: 23029, 4: 11535, 5: 8572 });
    expect(count(state.tiles, (t) => !t.plot)).toBe(72416);
  });

  it('식량·목재·석재는 같은 수이고, 철광은 예전 밀도(약 0.27%)로 Lv1~2 에만 있다', () => {
    const n = (k: string) => count(state.tiles, (t) => t.plot?.kind === k);
    expect(Math.max(n('crop'), n('wood'), n('stone')) - Math.min(n('crop'), n('wood'), n('stone'))).toBeLessThanOrEqual(1);
    expect(n('iron') / state.tiles.length).toBeGreaterThan(0.0022);
    expect(n('iron') / state.tiles.length).toBeLessThan(0.0032);
    expect(state.tiles.every((t) => t.plot?.kind !== 'iron' || t.plot.level <= 2)).toBe(true);
  });

  it('Lv.4~5 자원지는 모든 시작 후보에서 25·40칸 이상 떨어져 있다', () => {
    const spec = { ...specs.map, grid: state.mapSpec.grid };
    const boxes = state.startCandidates.map((c) => boxOf(state.tiles, startSquare(spec, state.tiles, c) ?? [c]));
    for (const { level, minStartDistance } of specs.map.highPlots!.levels) {
      let near = Infinity;
      for (const t of state.tiles) {
        if (t.plot?.level !== level) continue;
        for (const b of boxes) near = Math.min(near, boxGap({ x0: t.x, y0: t.y, x1: t.x, y1: t.y }, b));
      }
      expect(near, `Lv.${level}`).toBeGreaterThanOrEqual(minStartDistance);
    }
  });

  it('세력은 플레이어까지 61개이고, 최고 난이도도 모든 세력이 자리를 얻는다', () => {
    expect(state.factions).toHaveLength(61);
    const lords = specs.difficulty.difficulties.find((d) => d.id === 'brutal')!.aiLordCount;
    expect(createGame('brutal', 5).factions).toHaveLength(1 + lords.small + lords.medium + lords.large);
  });

  it('여러 시드에서도 레벨별 칸 수가 같고, 같은 시드는 같은 지도다', () => {
    const gen = (seed: number) => generateMap(specs.map, { width: 600, height: 600, seed });
    for (const seed of [1, 99, 4242]) expect(count(gen(seed), (t) => !!t.plot), `seed ${seed}`).toBe(287584);
    expect(gen(7)).toEqual(gen(7));
  });

  it('AI 는 Lv.2 이하 자원지로 넓히고(짐승은 사라진다) Lv.3 이상으로는 넓히지 않는다', () => {
    const s = createGame('normal', 11);
    autoStart(s);
    const ai = s.factions.find((f) => f.kind === 'ai')!;
    const before = new Set(s.tiles.filter((t) => t.owner === ai.id).map((t) => t.index));
    const levelBefore = new Map(s.tiles.filter((t) => t.beast).map((t) => [t.index, t.plot!.level]));
    for (let i = 0; i < 60; i += 1) {
      ai.food = 1000;
      ai.expandCarry = 2;
      s.clockMinutes += 7;
      aiExpand(s, ai, 60);
    }
    const gained = s.tiles.filter((t) => t.owner === ai.id && !before.has(t.index));
    expect(gained.length).toBeGreaterThan(60);
    expect(gained.some((t) => levelBefore.has(t.index))).toBe(true);
    for (const t of gained) {
      expect(t.beast).toBeNull();
      expect(levelBefore.get(t.index) ?? 0).toBeLessThanOrEqual(2);
    }
  });

  it('깎인 땅 hp 도 저장·불러오기 뒤에 남는다', () => {
    const s = createGame('easy', 3);
    const tile = s.tiles.find((t) => t.beast)!;
    tile.landHp = 1;
    expect(deserializeState(serializeState(s))!.tiles[tile.index].landHp).toBe(1);
  });
});

describe('시작 자리', () => {
  it('떨어진 땅이 많은 시드에서도 시작 자리·세력·자원지 칸 수가 제대로 나온다(3644055255 는 새 대전이 열리지 않던 시드)', () => {
    const state = createGame('easy', 3644055255);
    expect(state.startCandidates.length).toBeGreaterThan(0);
    expect(state.factions.length).toBeGreaterThan(20);
    expect(state.tiles.filter((t) => t.plot)).toHaveLength(287584);
  });
});

describe('예전 300×300 대전은 그대로 이어진다', () => {
  it('v1 세이브(평평한 배열)를 읽으면 300×300 과 모든 칸이 그대로이고, 다시 저장해도 같다', () => {
    const old = createGame('normal', 77, OLD);
    autoStart(old);
    const loaded = migrate(deserializeState(legacyRaw(old))!)!;
    expect(loaded.mapSpec.grid).toEqual(OLD.grid);
    expect(loaded.tiles).toEqual(old.tiles);
    const again = migrate(deserializeState(serializeState(loaded))!)!;
    expect(again.tiles).toEqual(old.tiles);
  });

  it('이어서 진행해도 300×300 이고, AI 는 예전처럼 짐승 칸으로 넓히지 않는다', () => {
    const old = createGame('normal', 78, OLD);
    autoStart(old);
    const s = migrate(deserializeState(legacyRaw(old))!)!;
    const beasts = s.tiles.filter((t) => t.beast).map((t) => t.index);
    const ai = s.factions.filter((f) => f.kind === 'ai').slice(0, 10);
    for (let i = 0; i < 20; i += 1) {
      for (const f of ai) {
        f.food = 1000;
        f.expandCarry = 2;
        aiExpand(s, f, 60);
      }
      s.clockMinutes += 13;
    }
    expect(beasts.every((i) => s.tiles[i].owner === null && s.tiles[i].beast)).toBe(true);
    advanceTime(s, 30);
    expect(s.tiles).toHaveLength(90_000);
    expect(s.tiles[capitalIndex(s)].owner).toBe(s.playerId);
  });
});
