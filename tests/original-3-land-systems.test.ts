import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceSeconds, chooseStart, claimTile, createGame, isAdjacentToFaction, passable } from '../src/core/game';
import { canMarchClaim, startClaimMarch } from '../src/core/march';
import {
  hitLandHp,
  landGarrisonSeconds,
  landHpLeft,
  landRowAt,
  landStaminaCost,
  spendStamina,
  staminaMax,
  staminaNow,
} from '../src/core/lands';
import type { GameState } from '../src/core/types';

/** 3단계(2/2): 원작 땅 hp·체력 소모·둔전 시간. */

function started(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [{ soldierId: 'heavy_shield', level: 6, count: 30, heroId: null, equipmentIds: [] }];
  return state;
}

/** 내 땅과 맞닿은 빈 칸에 Lv.1 짐승 자원지를 옮겨 놓는다. */
function landNextToMe(state: GameState): number {
  const src = state.tiles.find((t) => t.plot?.level === 1 && t.beast)!;
  const idx = state.tiles.findIndex(
    (t) => t.owner === null && !t.structure && passable(specs.map, t) && isAdjacentToFaction(state, t.index),
  );
  const tile = state.tiles[idx];
  tile.plot = { ...src.plot! };
  tile.beast = { ...src.beast! };
  return idx;
}

describe('체력(원작 체력 소모)', () => {
  it('가득에서 쓰고, 30분마다 1 회복, 모자라면 못 쓴다', () => {
    const state = started();
    expect(staminaNow(state)).toBe(staminaMax());
    expect(spendStamina(state, 3)).toBe(true);
    expect(staminaNow(state)).toBe(staminaMax() - 3);
    state.clockMinutes += specs.management.landSystems.stamina.regenMinutesPerPoint;
    expect(staminaNow(state)).toBe(staminaMax() - 2);
    expect(spendStamina(state, 99)).toBe(false);
    expect(staminaNow(state)).toBe(staminaMax() - 2);
  });

  it('짐승 자원지 점령 행군은 원작 체력 소모만큼 쓰고, 모자라면 막힌다', () => {
    const state = started();
    const idx = landNextToMe(state);
    const cost = landStaminaCost(state, idx);
    expect(cost).toBe(landRowAt(state, idx)!.stamina);
    state.stamina = { value: cost - 1, atMinute: state.clockMinutes };
    expect(canMarchClaim(state, idx).reason).toContain('체력 부족');
    state.stamina = { value: cost, atMinute: state.clockMinutes };
    expect(startClaimMarch(state, idx).ok).toBe(true);
    expect(staminaNow(state)).toBe(0);
  });
});

describe('땅 hp(내구도)', () => {
  it('살아남은 유닛만큼 깎고, 0 이하면 점령 가능', () => {
    const state = started();
    const idx = landNextToMe(state);
    const full = landRowAt(state, idx)!.hp;
    expect(landHpLeft(state, idx)).toBe(full);
    state.tiles[idx].landHp = 5;
    expect(hitLandHp(state, idx, 2)).toEqual({ cleared: false, left: 3 });
    expect(hitLandHp(state, idx, 3)).toEqual({ cleared: true, left: 0 });
    expect(state.tiles[idx].landHp).toBeUndefined();
  });

  it('이겨도 내구도가 남으면 점령되지 않고 짐승이 남는다', () => {
    const state = started();
    const idx = landNextToMe(state);
    state.tiles[idx].landHp = 1000;
    const result = claimTile(state, idx);
    expect(result.report?.won).toBe(true);
    expect(result.claimed).toBe(false);
    expect(result.landHpLeft).toBeLessThan(1000);
    expect(state.tiles[idx].beast).not.toBeNull();
    expect(state.tiles[idx].owner).toBeNull();
  });
});

describe('둔전 시간', () => {
  it('행군 점령은 이긴 뒤 원작 둔전 시간만큼 머물고 나서 점령한다', () => {
    const state = started();
    const idx = landNextToMe(state);
    const garrison = landGarrisonSeconds(state, idx);
    expect(garrison).toBe(landRowAt(state, idx)!.garrisonSeconds);
    expect(startClaimMarch(state, idx).ok).toBe(true);
    let guard = 0;
    while (!state.marches.some((m) => m.garrison) && guard < 20000) {
      advanceSeconds(state, 1);
      guard += 1;
    }
    const stay = state.marches.find((m) => m.garrison)!;
    expect(stay).toBeTruthy();
    expect(stay.arriveAt - stay.departAt).toBe(garrison);
    expect(state.tiles[idx].owner).toBeNull();
    for (let s = 0; s < garrison + 2; s += 1) advanceSeconds(state, 1);
    expect(state.tiles[idx].owner).toBe(state.playerId);
    expect(state.marches.some((m) => m.garrison)).toBe(false);
  });
});
