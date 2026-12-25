import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame, isAdjacentToFaction, passable } from '../src/core/game';
import { startConstruction, storageCapFor } from '../src/core/management';
import { startClaimMarch } from '../src/core/march';
import { tileGuards } from '../src/core/territory';
import { INVASION_GRACE_MINUTES, OFFLINE_MAX_CHUNKS, offlineSeconds, settleOffline } from '../src/core/offline';
import { offlineSummaryLines } from '../src/ui/offline-summary';
import type { GameState } from '../src/core/types';

/** 오프라인 정산(대표 결정 #140·#143·#144·#146): 상한 없음, 창고 한도까지, 교전 대기, 복귀 요약. */

function started(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('비운 시간', () => {
  it('저장 시각과 지금으로 초를 구하고, 시계가 거꾸로 가면 0', () => {
    expect(offlineSeconds(1_000_000, 1_090_500)).toBe(90);
    expect(offlineSeconds(2_000_000, 1_000_000)).toBe(0);
    expect(offlineSeconds(undefined, 1_000_000)).toBe(0);
    expect(offlineSeconds(Number.NaN, 1_000_000)).toBe(0);
  });

  it('0초면 아무것도 안 한다', () => {
    const state = started();
    expect(settleOffline(state, 0)).toBeNull();
  });
});

describe('정산', () => {
  it('게임 시간이 비운 만큼 흐르고 자원이 쌓인다', () => {
    const state = started();
    const from = state.clockMinutes;
    const food = state.resources.food;
    const s = settleOffline(state, 2 * 3600 + 30)!;
    expect(state.clockMinutes).toBe(from + 120);
    expect(state.subSeconds).toBe(30);
    expect(s.seconds).toBe(2 * 3600 + 30);
    expect(s.resources.find((r) => r.id === 'food')!.after).toBe(state.resources.food);
    expect(state.resources.food).not.toBe(food);
  });

  it('상한 없이 오래 비워도 창고 한도까지만 쌓이고, 구간 수가 제한돼 금방 끝난다', () => {
    const state = started();
    const t0 = Date.now();
    const s = settleOffline(state, 365 * 24 * 3600)!;
    expect(Date.now() - t0).toBeLessThan(60_000);
    for (const id of ['wood', 'stone', 'iron'] as const) {
      expect(state.resources[id]).toBeLessThanOrEqual(storageCapFor(state, id));
    }
    expect(s.resources.some((r) => r.full)).toBe(true);
    expect(OFFLINE_MAX_CHUNKS).toBeGreaterThan(0);
  });

  it('건설 타이머가 끝나면 완공된다', () => {
    const state = started();
    expect(startConstruction(state, 'barracks').ok).toBe(true);
    const b = state.buildings.find((x) => x.id === 'barracks')!;
    expect(b.buildEndsAt).not.toBeNull();
    settleOffline(state, 3600);
    expect(b.buildEndsAt).toBeNull();
    expect(b.level).toBeGreaterThan(0);
  });

  it('교전이 필요한 점령 행군은 싸우지 않고 돌아온 시각에 도착 대기한다', () => {
    const state = started();
    state.army = [{ soldierId: 'heavy_shield', level: 6, count: 30, heroId: null, equipmentIds: [] }];
    const idx = state.tiles.findIndex(
      (t) => t.owner === null && !t.beast && !t.structure && passable(specs.map, t) && isAdjacentToFaction(state, t.index) && !!tileGuards(state, t.index),
    );
    const target = idx >= 0 ? idx : state.tiles.findIndex((t) => t.owner === null && passable(specs.map, t) && isAdjacentToFaction(state, t.index));
    expect(startClaimMarch(state, target).ok).toBe(true);
    const s = settleOffline(state, 6 * 3600)!;
    expect(s.heldMarches).toBeGreaterThan(0);
    expect(state.tiles[target].owner).toBeNull();
    const nowS = state.clockMinutes * 60 + state.subSeconds;
    expect(state.marches.every((m) => m.arriveAt <= nowS)).toBe(true);
    expect(offlineSummaryLines(s).some((l) => l.includes('교전 대기'))).toBe(true);
  });

  it('나를 노린 침공은 비운 동안 도착하지 않고, 돌아온 뒤 유예 시간 뒤에 온다', () => {
    const state = started();
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    state.invasion.threats.push({
      id: 999, factionId: ai.id, targetIndex: ai.capital, troops: 50, createdAt: state.clockMinutes,
      detectedAt: state.clockMinutes, arrivesAt: state.clockMinutes + 10, against: 'player', alerted: true,
    });
    const s = settleOffline(state, 3 * 3600)!;
    const threat = state.invasion.threats.find((t) => t.id === 999)!;
    expect(threat).toBeTruthy();
    expect(threat.arrivesAt).toBe(state.clockMinutes + INVASION_GRACE_MINUTES);
    expect(s.heldInvasions).toBe(1);
  });
});
