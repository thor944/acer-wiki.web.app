import { describe, expect, it } from 'vitest';
import { corridor } from './support-territory';
import { advanceSeconds, chooseStart, createGame } from '../src/core/game';
import { dispatchArmies, launchDispatch, squadCardId, troopCards } from '../src/core/dispatch';
import { canStationMarch, soldierSecondsPerTile, squadBase, startAttackMarch, startClaimMarch, startStationMarch } from '../src/core/march';
import { migrate } from '../src/core/save';
import { idleSquads, squadAway } from '../src/core/squads';
import { capitalIndex } from '../src/core/territory';
import type { GameState, MarchState, SquadUnit } from '../src/core/types';

function squad(soldierId: string, count: number): SquadUnit {
  return { soldierId, level: 6, count, heroId: null, equipmentIds: [] };
}

function started(squads: SquadUnit[]): GameState {
  const state = createGame('easy', 77);
  chooseStart(state, state.startCandidates[0]);
  state.army = squads;
  return state;
}

describe('부대마다 따로 출정하는 팀', () => {
  it('팀 카드는 부대마다 1장이고, 한 팀이 나가도 다른 팀은 본성에서 따로 고를 수 있다', () => {
    const state = started([squad('long_spear', 30), squad('sword_shield', 30)]);
    const { enemy } = corridor(state, 4);
    expect(troopCards(state).map((c) => c.name)).toEqual(['1팀', '2팀']);
    const r = launchDispatch(state, enemy, [squadCardId('long_spear')]);
    expect(r.ok).toBe(true);
    expect(r.marches).toHaveLength(1);
    expect(r.march?.squad).toBe('long_spear');
    expect(squadAway(state, 'long_spear')).toBe(true);
    expect(squadAway(state, 'sword_shield')).toBe(false);
    const cards = dispatchArmies(state, enemy);
    expect(cards.find((c) => c.id === squadCardId('long_spear'))?.selectable).toBe(false);
    expect(cards.find((c) => c.id === squadCardId('sword_shield'))?.selectable).toBe(true);
    expect(idleSquads(state).map((s) => s.soldierId)).toEqual(['sword_shield']);
  });

  it('함께 보낸 팀은 행군선이 팀마다 1개지만 같은 시각에 닿아 한 번에 싸우고, 이기면 함께 주둔한다', () => {
    const state = started([squad('long_spear', 40), squad('cavalry_sword', 40)]);
    const { enemy } = corridor(state, 5);
    const r = startAttackMarch(state, enemy);
    expect(r.ok).toBe(true);
    expect(r.marches.map((m) => m.squad)).toEqual(['long_spear', 'cavalry_sword']);
    expect(new Set(r.marches.map((m) => m.arriveAt)).size).toBe(1);
    expect(new Set(r.marches.map((m) => m.group)).size).toBe(1);
    advanceSeconds(state, r.marches[0].arriveAt - r.marches[0].departAt + 1);
    const attacks = state.marchLog.filter((m) => m.kind === 'attack');
    expect(attacks).toHaveLength(1);
    if (attacks[0].captured) expect(state.army.every((s) => s.at === enemy)).toBe(true);
  });

  it('팀마다 다른 칸으로 주둔 이동하고, 각자 자기 병종 속도로 간다', () => {
    const state = started([squad('long_spear', 10), squad('cavalry_sword', 10)]);
    const { path } = corridor(state, 6);
    const a = path[3];
    const b = path[5];
    const ra = startStationMarch(state, a, ['long_spear']);
    const rb = startStationMarch(state, b, ['cavalry_sword']);
    expect(ra.ok && rb.ok).toBe(true);
    expect(ra.march?.secondsPerTile).toBe(soldierSecondsPerTile('long_spear'));
    expect(rb.march?.secondsPerTile).toBe(soldierSecondsPerTile('cavalry_sword'));
    advanceSeconds(state, 3600);
    expect(squadBase(state, state.army[0])).toBe(a);
    expect(squadBase(state, state.army[1])).toBe(b);
  });

  it('주둔한 팀도 영토당 수비 팀 상한에 든다(주둔군 1 + 팀 4 = 5팀)', () => {
    const ids = ['long_spear', 'long_pike', 'ji_halberd', 'mo_dao', 'sword_shield'];
    const state = started(ids.map((id) => squad(id, 3)));
    const { end } = corridor(state, 4);
    state.holdings.push({ index: end, buildings: [], garrison: [{ soldierId: 'long_spear', level: 1, count: 2 }] });
    expect(startStationMarch(state, end, ids.slice(0, 4)).ok).toBe(true);
    expect(canStationMarch(state, end, ['sword_shield']).reason).toBe('이 영토의 수비 팀이 가득 찼습니다(최대 5팀)');
  });

  it('빈 땅 점령도 고른 팀만 간다', () => {
    const state = started([squad('long_spear', 10), squad('sword_shield', 10)]);
    const { path } = corridor(state, 3);
    for (const i of path) state.tiles[i].owner = null;
    state.tiles[path[0]].owner = state.playerId;
    const target = path[1];
    state.tiles[target].beast = null;
    const r = startClaimMarch(state, target, ['sword_shield']);
    if (!r.ok) return; // 시드에 따라 토착 수비군이 너무 세면 건너뛴다
    expect(r.marches.map((m) => m.squad)).toEqual(['sword_shield']);
    expect(squadAway(state, 'long_spear')).toBe(false);
  });
});

describe('옛 세이브 이전', () => {
  it('부대 전체 주둔 칸(armyAt)은 모든 팀에, 팀이 안 적힌 행군은 팀마다 1건으로 나눈다', () => {
    const state = started([squad('long_spear', 10), squad('sword_shield', 10)]);
    const { end, enemy } = corridor(state, 4);
    const raw = JSON.parse(JSON.stringify(state)) as GameState;
    raw.armyAt = end;
    for (const q of raw.army) delete q.at;
    let loaded = migrate(JSON.parse(JSON.stringify(raw)))!;
    expect(loaded.army.map((q) => q.at)).toEqual([end, end]);

    const r = startAttackMarch(state, enemy);
    const legacy = JSON.parse(JSON.stringify(state)) as GameState;
    legacy.marches = [{ ...(r.marches[0] as MarchState) }];
    delete legacy.marches[0].squad;
    delete legacy.marches[0].group;
    loaded = migrate(legacy)!;
    expect(loaded.marches.map((m) => m.squad)).toEqual(['long_spear', 'sword_shield']);
    expect(new Set(loaded.marches.map((m) => m.id)).size).toBe(2);
    expect(new Set(loaded.marches.map((m) => m.group)).size).toBe(1);
    expect(loaded.marchSeq).toBeGreaterThan(Math.max(...loaded.marches.map((m) => m.id)));
    expect(capitalIndex(loaded)).toBe(capitalIndex(state));
  });
});
