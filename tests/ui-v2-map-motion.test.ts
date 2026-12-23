// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import type { GameState } from '../src/core/types';
import {
  CRATE_ROWS,
  HAMMER_CYCLE_MS,
  HAMMER_DOWN_DEG,
  HAMMER_ROWS,
  HAMMER_UP_DEG,
  buildHammer,
  constructionSites,
  hammerAngle,
  hammerDust,
} from '../src/ui-v2/build-motion';
import { AXE_ROWS, CLASH_CYCLE_MS, CLASH_HIT_DEG, CLASH_OPEN_DEG, SWORD_ROWS, clashPose } from '../src/ui-v2/battle-mark';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { HOLDING_IMAGE_IDS, holdingImageUrl } from '../src/ui-v2/building-images';
import { buildingPicture } from '../src/ui-v2/building-window';
import { holdingBuildingSlots, holdingResourceBuildings } from '../src/ui-v2/world-renderer';
import { COLUMN, columnRows, marchColumn, pointBehind } from '../src/ui-v2/march-column';

/** 영상 참고: 건설 중 망치질 · 행군 병사 대열. */

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('망치질(건설 모션)', () => {
  it('도트 격자 줄 길이가 고르다', () => {
    for (const art of [HAMMER_ROWS, CRATE_ROWS]) expect(new Set(art.map((r) => r.length)).size).toBe(1);
  });

  it('들고 멈춤 → 빠르게 내려찍기 → 멈춤 → 다시 들기, 주기마다 같다', () => {
    expect(hammerAngle(0)).toBe(HAMMER_UP_DEG);
    expect(hammerAngle(HAMMER_CYCLE_MS * 0.2)).toBe(HAMMER_UP_DEG);
    const mid = hammerAngle(HAMMER_CYCLE_MS * 0.32);
    expect(mid).toBeLessThan(HAMMER_UP_DEG);
    expect(mid).toBeGreaterThan(HAMMER_DOWN_DEG);
    expect(hammerAngle(HAMMER_CYCLE_MS * 0.5)).toBe(HAMMER_DOWN_DEG);
    const back = hammerAngle(HAMMER_CYCLE_MS * 0.8);
    expect(back).toBeGreaterThan(HAMMER_DOWN_DEG);
    expect(back).toBeLessThan(HAMMER_UP_DEG);
    for (const t of [0, 123, 400, 700]) expect(hammerAngle(t + HAMMER_CYCLE_MS * 3)).toBeCloseTo(hammerAngle(t), 6);
    // 끝에서 다시 처음 각으로 이어진다(끊김 없음)
    expect(hammerAngle(HAMMER_CYCLE_MS - 0.01)).toBeCloseTo(HAMMER_UP_DEG, 1);
  });

  it('먼지는 내려찍은 직후에만', () => {
    expect(hammerDust(HAMMER_CYCLE_MS * 0.1)).toBe(0);
    expect(hammerDust(HAMMER_CYCLE_MS * 0.39)).toBeGreaterThan(0.8);
    expect(hammerDust(HAMMER_CYCLE_MS * 0.9)).toBe(0);
  });

  it('DOM 망치는 aria-hidden 장식 + 망치 SVG + 먼지', () => {
    const node = buildHammer();
    expect(node.getAttribute('aria-hidden')).toBe('true');
    expect(node.querySelector('.v2-build-hammer svg')).not.toBeNull();
    expect(node.querySelector('.v2-build-dust')).not.toBeNull();
  });

  it('월드맵 건설 현장: 내 외부 영토에서 짓는 중인 칸만, 남은 시간은 분 단위 buildEndsAt 기준', () => {
    const state = playing();
    expect(constructionSites(state)).toEqual([]);
    const capital = state.factions.find((f) => f.id === state.playerId)?.capital;
    const index = state.tiles.findIndex((t, i) => i !== capital && t.owner === null);
    state.tiles[index].owner = state.playerId;
    state.holdings = [{ index, buildings: [{ id: 'farm', cell: 0, level: 0, buildEndsAt: state.clockMinutes + 2 }], garrison: [] }];
    const sites = constructionSites(state);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ index, owner: 'own' });
    expect(sites[0].timer).toMatch(/^\d+:\d\d$/);
    // 다 지으면(buildEndsAt null) 사라진다
    state.holdings[0].buildings[0].buildEndsAt = null;
    expect(constructionSites(state)).toEqual([]);
  });
});

describe('행군 병사 대열', () => {
  it('병력에 따라 줄 수가 늘고 범위 안에 머문다', () => {
    expect(columnRows(0)).toBe(0);
    expect(columnRows(1)).toBe(COLUMN.minRows);
    expect(columnRows(COLUMN.troopsPerRow * 6)).toBe(6);
    expect(columnRows(100_000)).toBe(COLUMN.maxRows);
  });

  it('pointBehind: 꺾인 길을 거슬러 따라간다', () => {
    const trail = [
      { x: 0, y: 0 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ];
    const a = pointBehind(trail, 0.5)!;
    expect(a.p.x).toBeCloseTo(0.5);
    expect(a.p.y).toBeCloseTo(2);
    expect(a.dir).toEqual({ x: 1, y: 0 });
    const b = pointBehind(trail, 1.5)!;
    expect(b.p.x).toBeCloseTo(0);
    expect(b.p.y).toBeCloseTo(1.5);
    expect(b.dir).toEqual({ x: 0, y: 1 });
    expect(pointBehind(trail, 3.5)).toBeNull();
  });

  it('줄은 선두 뒤에 진행 방향과 수직으로 늘어서고, 출발 칸 밖으로 나온 줄만 그린다', () => {
    // 위(−y)로 가는 중: 출발 (5,10) → 지금 (5,7)
    const col = marchColumn([{ x: 5, y: 10 }, { x: 5, y: 7 }], [{ x: 5, y: 2 }], COLUMN.troopsPerRow * 4, 0);
    expect(col.head).toEqual({ x: 5, y: 7 });
    expect(col.dir.x).toBeCloseTo(0);
    expect(col.dir.y).toBeCloseTo(-1);
    expect(col.soldiers).toHaveLength(4 * COLUMN.perRow);
    for (const s of col.soldiers) expect(s.y).toBeGreaterThan(7); // 모두 선두 뒤(아래)
    const row0 = col.soldiers.filter((s) => s.row === 0);
    expect(new Set(row0.map((s) => s.y.toFixed(6))).size).toBe(1); // 한 줄은 같은 높이(가로로 벌림)
    // 막 출발: 지나온 길이 짧으면 앞줄 몇 개만 나와 있다
    const leaving = marchColumn([{ x: 5, y: 10 }, { x: 5, y: 9.4 }], [{ x: 5, y: 2 }], COLUMN.troopsPerRow * 8, 0);
    expect(leaving.soldiers.length).toBeGreaterThan(0);
    expect(leaving.soldiers.length).toBeLessThan(8 * COLUMN.perRow);
  });

  it('걸음: 반 걸음마다 줄의 들썩임이 바뀌고 이웃 줄은 엇갈린다', () => {
    const trail = [{ x: 0, y: 5 }, { x: 0, y: 0 }];
    const a = marchColumn(trail, [], 100, 0);
    const b = marchColumn(trail, [], 100, COLUMN.stepMs / 2);
    const lift = (c: typeof a, row: number) => c.soldiers.find((s) => s.row === row)!.lift;
    expect(lift(a, 0)).not.toBe(lift(b, 0));
    expect(lift(a, 0)).not.toBe(lift(a, 1));
  });
});

describe('맵 전투 표현(칼·도끼 맞부딪침)', () => {
  it('도트 격자 줄 길이가 고르다', () => {
    for (const art of [SWORD_ROWS, AXE_ROWS]) expect(new Set(art.map((r) => r.length)).size).toBe(1);
  });

  it('벌어짐 → 휘둘러 엇갈림(불꽃) → 다시 벌어짐, 주기마다 같다', () => {
    expect(clashPose(0)).toEqual({ sword: CLASH_OPEN_DEG, spark: 0 });
    const hit = clashPose(CLASH_CYCLE_MS * 0.4);
    expect(hit.sword).toBe(CLASH_HIT_DEG);
    expect(hit.spark).toBeGreaterThan(0.5);
    const back = clashPose(CLASH_CYCLE_MS * 0.85);
    expect(back.spark).toBe(0);
    expect(back.sword).toBeGreaterThan(CLASH_HIT_DEG);
    expect(back.sword).toBeLessThan(CLASH_OPEN_DEG);
    expect(clashPose(CLASH_CYCLE_MS * 5 + 77)).toEqual(clashPose(77));
    expect(clashPose(CLASH_CYCLE_MS - 0.01).sword).toBeCloseTo(CLASH_OPEN_DEG, 1);
  });
});

describe('외부 영토 자원 건물 그림(농장=목장·벌목장·채석장)', () => {
  it('초소 안·건설 목록: 농장·벌목장·채석장은 PNG, 영지 안 이미지 목록은 그대로', () => {
    expect(holdingImageUrl('farm')).toBe('sprites/v2/holding/farm.png');
    expect(holdingImageUrl('lumberMill')).toBe('sprites/v2/holding/lumberMill.png');
    expect(holdingImageUrl('quarry')).toBe('sprites/v2/holding/quarry.png');
    expect(holdingImageUrl('outpost')).toBeNull();
    for (const id of HOLDING_IMAGE_IDS) {
      expect(existsSync(resolve('public', holdingImageUrl(id)!))).toBe(true);
      const img = buildingPicture(id, 'v2-bld-art').querySelector('img');
      expect(img?.getAttribute('src')).toBe(holdingImageUrl(id));
    }
  });

  it('월드맵: 다 지은 자원 건물만 칸 순서대로, 건물 그림은 1칸 안을 채운다', () => {
    const state = playing();
    const capital = state.factions.find((f) => f.id === state.playerId)?.capital;
    const index = state.tiles.findIndex((t, i) => i !== capital && t.owner === null);
    state.tiles[index].owner = state.playerId;
    state.holdings = [
      {
        index,
        buildings: [
          { id: 'quarry', cell: 2, level: 1, buildEndsAt: null },
          { id: 'farm', cell: 0, level: 2, buildEndsAt: null },
          { id: 'lumberMill', cell: 1, level: 0, buildEndsAt: state.clockMinutes + 3 },
          { id: 'outpost', cell: 4, level: 1, buildEndsAt: null },
        ],
        garrison: [],
      },
    ];
    expect(holdingResourceBuildings(state).get(index)).toEqual(['farm', 'quarry']);
    expect(holdingBuildingSlots(0)).toEqual([]);
    // 거점 밖 건물은 딱 1칸 안: 하나면 칸을 꽉 채우고, 여럿이면 나눠 채운다(칸 밖으로 안 나간다).
    expect(holdingBuildingSlots(1)[0].size).toBeGreaterThan(0.9);
    for (const n of [1, 2, 3, 4, 6]) {
      const slots = holdingBuildingSlots(n);
      expect(slots).toHaveLength(Math.min(4, n));
      for (const sl of slots) {
        expect(sl.dx - sl.size / 2).toBeGreaterThanOrEqual(-0.5);
        expect(sl.dx + sl.size / 2).toBeLessThanOrEqual(0.5);
        expect(sl.dy).toBeLessThanOrEqual(1);
        expect(sl.dy - sl.size).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
