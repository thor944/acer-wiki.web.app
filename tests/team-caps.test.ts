// @vitest-environment jsdom
/** 읍성 레벨별 팀 수·팀당 인원, 같은 병종 여러 팀(대표 지시 2027-01-01). */
import { beforeEach, describe, expect, it } from 'vitest';
import { autoStart, createGame } from '../src/core/game';
import { armyCap, canRecruit, canTrain, completeRecruits, completeTrainings, deployRoom, deploySquad, recruitSoldiers, squadCap, trainSquad } from '../src/core/management';
import { recruitTeam } from '../src/core/recruit-view';
import { playerArmySide } from '../src/core/combat';
import { dispatchArmies, squadCardId } from '../src/core/dispatch';
import { canMarchClaim, startClaimMarch } from '../src/core/march';
import { groupKeyOf } from '../src/core/battle-grid';
import { idleSquads, newTeamKey, soldierOfTeam, squadAway, teamKey } from '../src/core/squads';
import { deserializeState, serializeState } from '../src/core/save';
import type { GameState, SquadUnit } from '../src/core/types';
import { recruitWindowModel } from '../src/ui-v2/recruit-window';
import { applyRecruitUi, resetRecruitUi } from '../src/ui/recruit-panel';
import { skins } from '../src/skins';

const skin = skins.default;
const team = (soldierId: string, count: number, id?: string): SquadUnit => ({ ...(id ? { id } : {}), soldierId, level: 1, count, heroId: null, equipmentIds: [] });

function game(capital = 1): GameState {
  const state = autoStart(createGame('easy', 4242));
  state.buildings.find((b) => b.id === 'capital')!.level = capital;
  state.buildings.find((b) => b.id === 'barracks')!.level = 1;
  state.resources.food = 10_000;
  state.freebies.recruit = 0;
  return state;
}
function finish(state: GameState): void {
  state.clockMinutes = Math.max(...state.recruits.map((r) => r.endsAt));
  completeRecruits(state);
}

beforeEach(() => resetRecruitUi());

describe('읍성 레벨별 상한', () => {
  it('팀당 3→9명, 팀 2→10팀을 Lv.10 전에 모두 채우고, 정책을 더해도 10팀을 넘지 않는다', () => {
    const state = game();
    const caps = Array.from({ length: 20 }, (_, i) => [armyCap(state, i + 1), squadCap(state, i + 1)]);
    expect(caps[0]).toEqual([2, 3]);
    expect(caps[8]).toEqual([10, 9]);
    expect(caps[19]).toEqual([10, 9]);
    for (let i = 1; i < caps.length; i += 1) {
      expect(caps[i][0]).toBeGreaterThanOrEqual(caps[i - 1][0]);
      expect(caps[i][1]).toBeGreaterThanOrEqual(caps[i - 1][1]);
    }
  });

  it('정원이 찬 팀·상한을 넘는 새 팀은 모집할 수 없고, 모집 중인 병사도 자리를 차지한다', () => {
    const state = game();
    state.army = [team('long_spear', 2)];
    const first = recruitTeam(state, 0, 'long_spear');
    expect(recruitSoldiers(state, 'long_spear', 1, { intoArmy: true, team: first }).ok).toBe(true);
    expect(canRecruit(state, 'long_spear', 1, first).reason).toContain('팀 정원 3명');
    expect(canRecruit(state, 'long_spear', 1, first).reason).toContain('Lv.2에 4명');
    const second = recruitTeam(state, 'new', 'long_spear');
    expect(second).toBe('long_spear~2');
    expect(recruitSoldiers(state, 'long_spear', 2, { intoArmy: true, team: second }).ok).toBe(true);
    // 모집 중인 새 팀까지 2팀 → 셋째 팀은 못 만든다
    expect(canRecruit(state, 'long_spear', 1, 'long_spear~3').reason).toContain('팀 상한 2팀');
    finish(state);
    expect(state.army.map((s) => [teamKey(s), s.count])).toEqual([['long_spear', 3], ['long_spear~2', 2]]);
    expect(state.reserve).toEqual([]);
  });

  it('예전 세이브에서 정원보다 많은 팀은 그대로 두고 더 넣지만 못한다', () => {
    const state = game();
    state.army = [team('long_spear', 8), team('longbow', 6)];
    const back = deserializeState(serializeState(state))!;
    expect(back.army.map((s) => s.count)).toEqual([8, 6]);
    expect(canRecruit(back, 'long_spear', 1, 'long_spear').ok).toBe(false);
  });

  it('모집 창: 고른 팀·[+]에 맞는 팀 열쇠를 보내고, 수량은 팀의 빈 자리까지다', () => {
    const state = game();
    state.army = [team('long_spear', 2)];
    applyRecruitUi('squad', '0');
    applyRecruitUi('count', '9');
    expect(recruitWindowModel(skin, state)).toMatchObject({ action: 'recruit:long_spear:1:army:long_spear', countMax: 1, armyCap: 2, squadCap: 3 });
    applyRecruitUi('squad', 'new');
    applyRecruitUi('count', '9');
    expect(recruitWindowModel(skin, state)).toMatchObject({ action: 'recruit:long_spear:3:army:long_spear~2', countMax: 3 });
  });
});

describe('같은 병종 여러 팀', () => {
  it('열쇠는 겹치지 않고, 팀마다 따로 행군한다', () => {
    const state = game(9);
    state.army = [team('long_spear', 9), team('long_spear', 9, 'long_spear~2')];
    expect(newTeamKey(state, 'long_spear')).toBe('long_spear~3');
    expect(soldierOfTeam('long_spear~2')).toBe('long_spear');
    const target = state.tiles.findIndex((t) => canMarchClaim(state, t.index, ['long_spear~2']).ok);
    expect(target).toBeGreaterThanOrEqual(0);
    expect(dispatchArmies(state, target).map((c) => c.id)).toEqual([squadCardId('long_spear'), squadCardId('long_spear~2')]);
    expect(startClaimMarch(state, target, ['long_spear~2']).ok).toBe(true);
    expect(squadAway(state, 'long_spear~2')).toBe(true);
    expect(squadAway(state, 'long_spear')).toBe(false);
    expect(idleSquads(state).map(teamKey)).toEqual(['long_spear']);
  });

  it('전투에서 서로 다른 부대로 선다', () => {
    const state = game(9);
    state.army = [team('long_spear', 2), team('long_spear', 2, 'long_spear~2')];
    const side = playerArmySide(state);
    expect(side.units).toHaveLength(4);
    expect(new Set(side.units.map((u) => groupKeyOf('attacker', u.id))).size).toBe(2);
    expect(side.squads.map((s) => s.id)).toEqual(['long_spear', 'long_spear~2']);
  });

  it('훈련은 고른 팀만 오르고, 예비 병력은 자리 있는 팀 → 새 팀 순으로 배치한다', () => {
    const state = game(2);
    state.buildings.find((b) => b.id === 'barracks')!.level = 5;
    state.army = [team('long_spear', 4), team('long_spear', 2, 'long_spear~2')];
    state.trainings = [];
    expect(trainSquad(state, 'long_spear~2').ok).toBe(true);
    expect(canTrain(state, 'long_spear~2').reason).toBe('훈련 중입니다');
    expect(canTrain(state, 'long_spear').ok).toBe(true);
    state.clockMinutes = state.trainings![0].endsAt;
    completeTrainings(state);
    expect(state.army.map((s) => s.level)).toEqual([1, 2]);

    state.reserve = [team('long_spear', 9)];
    expect(deployRoom(state, 'long_spear', 9)).toBe(2);
    expect(deploySquad(state, 'long_spear', 2).ok).toBe(true);
    expect(deployRoom(state, 'long_spear', 7)).toBe(4);
    expect(deploySquad(state, 'long_spear', 4).ok).toBe(true);
    expect(state.army.map((s) => [teamKey(s), s.count])).toEqual([['long_spear', 4], ['long_spear~2', 4], ['long_spear~3', 4]]);
    expect(deployRoom(state, 'long_spear', 3)).toBe(0);
  });
});
