import { aiInterval } from '../src/core/pace';
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, canClaim, claimTile, chooseStart, createGame, isAdjacentToFaction } from '../src/core/game';

function started(difficultyId = 'easy', seed = 2468) {
  const state = createGame(difficultyId, seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 거점 주변에서 점령 가능한(야수 없는) 이웃 타일을 찾는다. */
function findOpenNeighbor(state: ReturnType<typeof started>): number {
  const w = specs.map.grid.mvpWidth;
  const capital = state.tiles.find((t) => t.owner === state.playerId)!.index;
  const x = capital % w;
  const y = Math.floor(capital / w);
  const cands = [capital - w, capital + w, capital - 1, capital + 1].filter((i) => {
    if (i < 0 || i >= state.tiles.length) return false;
    const t = state.tiles[i];
    if (!t.beast && t.owner === null) return true;
    void x;
    void y;
    return false;
  });
  if (cands.length === 0) throw new Error('no open neighbor');
  return cands[0];
}

describe('영토 인접 확장', () => {
  it('내 영지와 맞닿지 않은 타일은 점령할 수 없다', () => {
    const state = started();
    const far = state.tiles.findIndex((t) => t.owner === null && !isAdjacentToFaction(state, t.index));
    const check = canClaim(state, far);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('맞닿');
  });

  it('이미 내 땅이거나 다른 세력 땅이면 점령할 수 없다', () => {
    const state = started();
    const capital = state.tiles.find((t) => t.owner === state.playerId)!.index;
    expect(canClaim(state, capital).reason).toContain('이미 내 영지');
    const enemy = state.tiles.find((t) => t.owner?.startsWith('ai:'));
    if (enemy) expect(canClaim(state, enemy.index).reason).toContain('다른 세력');
  });

  it('물·산 같은 통행 불가 타일은 점령할 수 없다', () => {
    const state = started();
    const blocked = state.tiles.findIndex((t) => !specs.map.terrain.find((x) => x.id === t.terrain)?.passable);
    const check = canClaim(state, blocked);
    expect(check.ok).toBe(false);
    if (!isAdjacentToFaction(state, blocked)) {
      expect(check.reason).toBe('지나갈 수 없는 지형');
    }
  });

  it('점령하면 식량·보상 포인트가 빠지고 내 영지가 1칸 늘어난다', () => {
    const state = started();
    const target = findOpenNeighbor(state);
    const before = { food: state.resources.food, rp: state.resources.rewardPoint, tiles: state.tiles.filter((t) => t.owner === state.playerId).length };
    const cost = canClaim(state, target).foodCost; // 기본 + 영토 레벨 몫
    const result = claimTile(state, target);
    expect(result.claimed).toBe(true);
    expect(state.resources.food).toBeCloseTo(before.food - cost);
    expect(state.resources.rewardPoint).toBe(before.rp - specs.map.capture.rewardPointCostPerTile);
    expect(state.tiles.filter((t) => t.owner === state.playerId)).toHaveLength(before.tiles + 1);
    expect(state.tiles[target].protectionUntil).toBeGreaterThan(state.clockMinutes);
  });

  it('식량이 모자라면 점령이 거부되고 로그에 남는다', () => {
    const state = started();
    state.resources.food = 0;
    const target = findOpenNeighbor(state);
    const result = claimTile(state, target);
    expect(result.claimed).toBe(false);
    expect(state.tiles[target].owner).toBeNull();
    expect(state.log[state.log.length - 1].kind).toBe('error');
  });

  it('야수가 있는 타일은 오토배틀을 치르고, 이기면 점령·지면 손실만 남는다', () => {
    const state = started('easy', 1357);
    const w = specs.map.grid.mvpWidth;
    const capital = state.tiles.find((t) => t.owner === state.playerId)!.index;
    const beastIdx = [capital - w, capital + w, capital - 1, capital + 1].find((i) => i >= 0 && state.tiles[i]?.beast);
    if (beastIdx === undefined) return; // 이 seed 는 수도 주변에 야수가 없다
    const result = claimTile(state, beastIdx);
    expect(result.report).not.toBeNull();
    expect(result.report!.lines.length).toBeGreaterThan(0);
    if (result.claimed) {
      expect(state.tiles[beastIdx].beast).toBeNull();
      expect(state.tiles[beastIdx].owner).toBe(state.playerId);
    } else {
      expect(state.tiles[beastIdx].owner).toBeNull();
    }
  });

  it('점령한 자원지에서 시간이 지나면 자원이 생산된다', () => {
    const state = started();
    // 자원지가 있는 인접 타일을 찾아 점령 (없으면 아무 땅이나)
    const w = specs.map.grid.mvpWidth;
    const capital = state.tiles.find((t) => t.owner === state.playerId)!.index;
    const around = [capital - w, capital + w, capital - 1, capital + 1].filter((i) => i >= 0 && i < state.tiles.length);
    const plotTile = around.find((i) => state.tiles[i].plot && !state.tiles[i].beast && state.tiles[i].owner === null);
    const target = plotTile ?? findOpenNeighbor(state);
    state.resources.food = 500;
    claimTile(state, target);
    const woodBefore = state.resources.wood;
    const foodBefore = state.resources.food;
    advanceTime(state, 120);
    expect(state.clockMinutes).toBe(120);
    expect(state.resources.wood + state.resources.food + state.resources.stone).toBeGreaterThan(woodBefore + foodBefore);
  });

  it('시간이 지나면 AI 영지도 늘어난다', () => {
    const state = started('normal');
    const before = state.factions.filter((f) => f.kind === 'ai').map((f) => state.tiles.filter((t) => t.owner === f.id).length);
    advanceTime(state, aiInterval(600)); // AI 쪽 10시간(대전 속도 반영)
    const after = state.factions.filter((f) => f.kind === 'ai').map((f) => state.tiles.filter((t) => t.owner === f.id).length);
    expect(after.reduce((a, b) => a + b, 0)).toBeGreaterThan(before.reduce((a, b) => a + b, 0));
  });
});
