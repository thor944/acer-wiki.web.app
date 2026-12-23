import { describe, expect, it } from 'vitest';
import { corridor } from './support-territory';
import { advanceSeconds, advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  armyAway,
  armyBase,
  armyGarrisoned,
  canMarchAttack,
  canReturnArmy,
  canStationMarch,
  isArmyStationedAt,
  sortieTargets,
  planRoute,
  startAttackMarch,
  startReturnArmy,
  startStationMarch,
} from '../src/core/march';
import { capitalIndex } from '../src/core/territory';
import { tileInfo } from '../src/ui/model';
import { getSkin } from '../src/skins';
import { MemoryStorage, loadGame, migrate, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { useLegacyMarchSpeeds } from './support-legacy-march';

useLegacyMarchSpeeds();

function started(seed = 77): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 50_000, wood: 50_000, stone: 50_000 });
  return state;
}

/** 이기는 부대로 corridor 끝 적 칸을 점령시켜 그 칸에 주둔시킨다. */
function captureAndStation(state: GameState, length = 6): { path: number[]; enemy: number; end: number } {
  state.army[0].count = 40;
  state.army[0].level = 6;
  const c = corridor(state, length);
  const r = startAttackMarch(state, c.enemy);
  expect(r.ok).toBe(true);
  advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
  expect(state.tiles[c.enemy].owner).toBe(state.playerId);
  return c;
}

/** index 와 맞닿은 칸 하나를 적 영지로 만든다(이미 내 땅이 아닌 통행 칸). */
function enemyNextTo(state: GameState, index: number, avoid: number[]): number {
  const { mvpWidth: w } = state.mapSpec.grid;
  const ai = state.factions.find((f) => f.kind === 'ai')!;
  for (const nb of [index + 1, index - 1, index + w, index - w]) {
    const tile = state.tiles[nb];
    if (!tile || avoid.includes(nb) || tile.owner === state.playerId) continue;
    if (!planRoute(state, index, nb, 58).ok) continue;
    tile.owner = ai.id;
    tile.protectionUntil = 0;
    tile.beast = null;
    return nb;
  }
  throw new Error('맞닿은 칸이 없습니다');
}

describe('점령 후 주둔', () => {
  it('공격으로 점령하면 귀환 행군 없이 점령한 칸에 주둔한다', () => {
    const state = started();
    const { enemy } = captureAndStation(state);
    expect(state.marches).toHaveLength(0);
    expect(armyAway(state)).toBe(false);
    expect(state.army[0]?.at ?? null).toBe(enemy);
    expect(armyGarrisoned(state)).toBe(true);
    expect(isArmyStationedAt(state, enemy)).toBe(true);
    expect(armyBase(state)).toBe(enemy);
    expect(state.marchLog[0].text).toContain('주둔');
  });

  it('주둔지에서 다시 출정하면 거리·시간을 주둔 칸에서 잰다', () => {
    const state = started();
    const { enemy, path } = captureAndStation(state);
    const next = enemyNextTo(state, enemy, path);
    const check = canMarchAttack(state, next);
    expect(check.ok).toBe(true);
    expect(check.plan!.from).toBe(enemy);
    expect(check.plan!.tiles).toBe(1);
    // 본성에서 쟀다면 훨씬 멀다.
    const fromCapital = planRoute(state, capitalIndex(state), next, check.plan!.secondsPerTile);
    expect(fromCapital.tiles).toBeGreaterThan(check.plan!.tiles);
    const r = startAttackMarch(state, next);
    expect(r.march!.from).toBe(enemy);
    // 행군 중에는 주둔 칸이 비어 있다.
    expect(state.army[0]?.at ?? null).toBeNull();
    expect(armyGarrisoned(state)).toBe(false);
    advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
    if (state.tiles[next].owner === state.playerId) expect(state.army[0]?.at ?? null).toBe(next);
  });

  it('[본성 귀환]: 주둔 부대가 본성으로 돌아가면 다시 본성에서 출정한다', () => {
    const state = started();
    const { enemy } = captureAndStation(state);
    const check = canReturnArmy(state);
    expect(check.ok).toBe(true);
    expect(check.plan!.from).toBe(enemy);
    expect(check.plan!.to).toBe(capitalIndex(state));
    const r = startReturnArmy(state);
    expect(r.march!.kind).toBe('return');
    expect(armyAway(state)).toBe(true);
    expect(canReturnArmy(state).reason).toBe('부대가 행군 중');
    advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
    expect(armyAway(state)).toBe(false);
    expect(state.army[0]?.at ?? null).toBeNull();
    expect(armyBase(state)).toBe(capitalIndex(state));
    expect(canReturnArmy(state).reason).toBe('부대가 이미 본성에 있습니다');
  });

  it('주둔지에서 다른 내 땅으로 옮겨 주둔할 수 있다', () => {
    const state = started();
    const { enemy, end } = captureAndStation(state);
    expect(canStationMarch(state, enemy).reason).toBe('이미 이곳에 주둔 중');
    expect(canStationMarch(state, capitalIndex(state)).ok).toBe(false);
    const r = startStationMarch(state, end);
    expect(r.ok).toBe(true);
    expect(r.march!.kind).toBe('station');
    expect(r.march!.from).toBe(enemy);
    advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
    expect(state.army[0]?.at ?? null).toBe(end);
    expect(armyAway(state)).toBe(false);
  });

  it('패배하면 그 칸에 주둔하지 않고, 주둔지에서 나갔던 부대도 본성 기준으로 돌아간다', () => {
    const state = started();
    state.army[0].count = 1;
    state.army[0].level = 1;
    const { enemy } = corridor(state, 4);
    const r = startAttackMarch(state, enemy);
    advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
    expect(state.lastReport?.won).toBe(false);
    expect(state.tiles[enemy].owner).not.toBe(state.playerId);
    expect(state.army[0]?.at ?? null).toBeNull();
    expect(armyGarrisoned(state)).toBe(false);
    expect(armyBase(state)).toBe(capitalIndex(state));
  });

  it('후퇴(도착했지만 점령하지 못함)하면 주둔지가 아니라 본성으로 귀환한다', () => {
    const state = started();
    const { enemy, path } = captureAndStation(state);
    const next = enemyNextTo(state, enemy, path);
    const r = startAttackMarch(state, next);
    // 가는 동안 휴전이 걸려 공격하지 못한다.
    state.tiles[next].protectionUntil = state.clockMinutes + 600;
    advanceSeconds(state, r.march!.arriveAt - r.march!.departAt);
    expect(state.marchLog[0].text).toContain('공격 취소');
    expect(state.marches.map((m) => m.kind)).toEqual(['return']);
    expect(state.marches[0].from).toBe(next);
    expect(state.marches[0].to).toBe(capitalIndex(state));
    advanceTime(state, 120);
    expect(state.marchLog[0].kind).toBe('return');
    expect(armyAway(state)).toBe(false);
    expect(state.army[0]?.at ?? null).toBeNull();
  });

  it('주둔지를 잃으면 부대가 그 칸에서 본성으로 물러난다', () => {
    const state = started();
    const { enemy } = captureAndStation(state);
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    state.tiles[enemy].owner = ai.id;
    advanceSeconds(state, 1);
    expect(state.army[0]?.at ?? null).toBeNull();
    expect(state.marches.map((m) => m.kind)).toEqual(['return']);
    expect(state.marches[0].from).toBe(enemy);
    expect(state.log.some((l) => l.text.includes('주둔지'))).toBe(true);
  });
});

describe('주둔지 팝업·출정 칸', () => {
  it('주둔 칸 팝업에 [이 위치에서 출정]·[본성 귀환]이, 다른 내 땅에는 [부대 이동]이 뜬다', () => {
    const state = started();
    const skin = getSkin('default');
    const { enemy, end } = captureAndStation(state);
    const here = tileInfo(skin, state, enemy)!;
    const ids = here.actions.map((a) => a.id);
    expect(ids).toContain('sortie');
    expect(ids).toContain('return-army');
    expect(here.actions.find((a) => a.id === 'return-army')!.disabled).toBeFalsy();
    expect(here.rows.find((r) => r.id === 'garrison')!.value).toContain('×40');
    const other = tileInfo(skin, state, end)!;
    expect(other.actions.find((a) => a.id === 'station')?.disabled).toBeFalsy();
    // 본성 팝업은 부대가 주둔지에 있다고 알려 주고 귀환을 부를 수 있다.
    const cap = tileInfo(skin, state, capitalIndex(state))!;
    expect(cap.rows.find((r) => r.id === 'garrison')!.value).toContain('주둔지');
    expect(cap.actions.some((a) => a.id === 'return-army')).toBe(true);
  });

  it('출정 칸은 주둔지와 맞닿은, 공격·점령할 수 있는 칸뿐이다', () => {
    const state = started();
    expect(sortieTargets(state)).toEqual([]); // 본성에 있으면 없음
    const { enemy, path } = captureAndStation(state);
    const next = enemyNextTo(state, enemy, path);
    const targets = sortieTargets(state);
    expect(targets).toContain(next);
    const { mvpWidth: w } = state.mapSpec.grid;
    for (const idx of targets) {
      const t = state.tiles[idx];
      const e = state.tiles[enemy];
      expect(Math.abs(t.x - e.x) + Math.abs(t.y - e.y)).toBe(1);
      expect(t.owner).not.toBe(state.playerId);
      expect(Math.abs(idx - enemy) === 1 || Math.abs(idx - enemy) === w).toBe(true);
    }
  });
});

describe('주둔 세이브 호환', () => {
  it('주둔 좌표가 없는 예전 세이브는 본성에 있는 것으로 불러온다', () => {
    const state = started();
    const raw = JSON.parse(JSON.stringify(state)) as GameState;
    delete (raw as Partial<GameState>).armyAt;
    for (const q of raw.army) delete q.at;
    const loaded = migrate(raw)!;
    expect(loaded.army.every((q) => q.at === null)).toBe(true);
    expect(armyBase(loaded)).toBe(capitalIndex(loaded));
  });

  it('내 땅이 아닌 칸을 가리키는 주둔 좌표는 본성으로 되돌린다', () => {
    const state = started();
    const raw = JSON.parse(JSON.stringify(state)) as GameState;
    raw.armyAt = raw.tiles.findIndex((t) => t.owner === null);
    for (const q of raw.army) delete q.at;
    expect(migrate(raw)!.army.every((q) => q.at === null)).toBe(true);
  });

  it('주둔 상태가 저장·불러오기 후에도 이어진다', async () => {
    const state = started();
    const { enemy } = captureAndStation(state);
    const storage = new MemoryStorage();
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded.army[0]?.at ?? null).toBe(enemy);
    expect(armyGarrisoned(loaded)).toBe(true);
    expect(canReturnArmy(loaded).plan!.from).toBe(enemy);
  });
});
