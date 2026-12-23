import { describe, expect, it } from 'vitest';
import { corridor } from './support-territory';
import { chooseStart, createGame } from '../src/core/game';
import { addReserve } from '../src/core/management';
import { canMarchAttack, canStationMarch, canTransfer, startTransfer } from '../src/core/march';
import { capitalIndex } from '../src/core/territory';
import { attackTeamsAt, defenseTeamsAt, teamLimit, teamRoomReason } from '../src/core/tile-teams';
import type { GameState, JointAttack } from '../src/core/types';

function started(): GameState {
  const state = createGame('easy', 77);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function allyMarch(id: number, targetIndex: number, owner: string): JointAttack {
  return {
    id,
    allyId: `ally${id}`,
    targetIndex,
    targetOwner: owner,
    troops: 10,
    requestedAt: 0,
    arriveAt: 1e9,
    marching: true,
    defendersLeft: null,
    capturedBy: null,
    expiresAt: 1e9,
  };
}

describe('영토당 팀 상한', () => {
  it('거점은 무제한, 그 밖의 영토는 공격·수비 각 5팀', () => {
    const state = started();
    const { end } = corridor(state, 4);
    expect(teamLimit(state, capitalIndex(state), 'attack')).toBe(Infinity);
    expect(teamLimit(state, capitalIndex(state), 'defense')).toBe(Infinity);
    expect(teamLimit(state, end, 'attack')).toBe(5);
    expect(teamLimit(state, end, 'defense')).toBe(5);
  });

  it('이동 중인 병력 이송 1건 = 수비 1팀, 5팀이 차면 더 보낼 수 없다(주둔 병력 상한은 그대로)', () => {
    const state = started();
    const { end } = corridor(state, 6);
    addReserve(state, 'long_spear', 30, 1);
    for (let k = 0; k < 5; k += 1) expect(startTransfer(state, end, 'long_spear', 1).ok).toBe(true);
    expect(defenseTeamsAt(state, end)).toBe(5);
    expect(canTransfer(state, end, 'long_spear', 1).reason).toBe('이 영토의 수비 팀이 가득 찼습니다(최대 5팀)');
    // 출전 부대도 그 칸으로 주둔하러 갈 수 없다.
    state.army[0].count = 10;
    expect(canStationMarch(state, end).reason).toBe('이 영토의 수비 팀이 가득 찼습니다(최대 5팀)');
    // 주둔 병력 상한(20기)은 팀 수와 따로 막는다.
    expect(canTransfer(state, end, 'long_spear', 25).reason).toBe('주둔 상한 20기 초과');
  });

  it('주둔군이 이미 있으면 1팀으로 센다', () => {
    const state = started();
    const { end } = corridor(state, 6);
    state.holdings.push({ index: end, buildings: [], garrison: [{ soldierId: 'long_spear', level: 1, count: 3 }] });
    expect(defenseTeamsAt(state, end)).toBe(1);
    expect(teamRoomReason(state, end, 'defense')).toBeNull();
  });

  it('같은 적 영지로 가는 공동 공격 동맹이 5팀이면 내 부대는 출정할 수 없다', () => {
    const state = started();
    const { enemy } = corridor(state, 3);
    state.army[0].count = 10;
    expect(canMarchAttack(state, enemy).ok).toBe(true);
    const owner = state.tiles[enemy].owner!;
    state.jointAttacks = [1, 2, 3, 4, 5].map((id) => allyMarch(id, enemy, owner));
    expect(attackTeamsAt(state, enemy)).toBe(5);
    expect(canMarchAttack(state, enemy).reason).toBe('이 영토의 공격 팀이 가득 찼습니다(최대 5팀)');
    state.jointAttacks[4].marching = false;
    expect(canMarchAttack(state, enemy).ok).toBe(true);
  });
});
