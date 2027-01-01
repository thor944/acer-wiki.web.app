import { beforeEach, describe, expect, it } from 'vitest';
import {
  canAddTarget,
  delegationQueues,
  delegationTeams,
  forecastOf,
  remainingRoutes,
  routePoint,
  runDelegations,
  setDelegationAutoChest,
  setDelegationTeams,
  startDelegation,
  stopDelegation,
} from '../src/core/delegation';
import { clockRuns } from '../src/core/clock';
import { advanceSeconds, advanceTime, autoStart, createGame } from '../src/core/game';
import { spendStamina, staminaMax } from '../src/core/lands';
import { neighbors } from '../src/core/mapgen';
import { nowSec } from '../src/core/march';
import { settleOffline } from '../src/core/offline';
import { deserializeState, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';

/** 대표 지시(2027-01-01): 대기열에 팀을 넣고 지역을 찍으면 경로를 돌며 자동으로 점령한다. */
const base = autoStart(createGame('easy', 4242));
const SPEAR = 'long_spear';
let state: GameState;

function fresh(level = 6, count = 20): GameState {
  const s = deserializeState(serializeState(base))!;
  s.army = [{ soldierId: SPEAR, level, count, heroId: null, equipmentIds: [] }];
  return s;
}

/** 내 땅에서 바깥으로 이어지는 빈 땅 n 칸(짐승·산적이 지킨다). */
function chain(s: GameState, n: number): number[] {
  const { mvpWidth, mvpHeight } = s.mapSpec.grid;
  const out: number[] = [];
  const near = (i: number) => neighbors(i, mvpWidth, mvpHeight);
  const free = (i: number) => s.tiles[i].owner === null && canAddTarget(s, out, i).ok;
  let from = s.tiles.filter((t) => t.owner === s.playerId).map((t) => t.index);
  while (out.length < n) {
    const next = from.flatMap(near).find(free);
    if (next === undefined) throw new Error('이어진 빈 땅이 없다');
    out.push(next);
    from = [next, ...from];
  }
  return out;
}

const run = (s: GameState, seconds: number, chunk = 30) => {
  for (let t = 0; t < seconds && delegationQueues(s)[0].running; t += chunk) advanceSeconds(s, chunk);
};

beforeEach(() => {
  state = fresh();
});

describe('팀 고르기', () => {
  it('팀마다 위치와 대기·훈련·행군 상태를 보여 주고, 한 팀은 한 대기열에만 들어간다', () => {
    state.army.push({ soldierId: 'longbow', level: 1, count: 5, heroId: null, equipmentIds: [] });
    state.trainings = [{ soldierId: 'longbow', toLevel: 2, endsAt: state.clockMinutes + 3 }];
    expect(delegationTeams(state).map((x) => [x.soldierId, x.no, x.status, x.secondsLeft, x.home])).toEqual([
      [SPEAR, 1, 'idle', null, true],
      ['longbow', 2, 'training', 180, true],
    ]);
    expect(setDelegationTeams(state, 0, [SPEAR]).ok).toBe(true);
    expect(setDelegationTeams(state, 1, [SPEAR]).ok).toBe(false);
    expect(setDelegationTeams(state, 1, ['longbow']).ok).toBe(true);
    expect(setDelegationTeams(state, 2, ['nope']).ok).toBe(false);
    expect(setDelegationTeams(state, 3, []).ok).toBe(false);
    expect(delegationQueues(state)).toHaveLength(3);
  });
});

describe('경로 고르기', () => {
  it('내 땅이나 앞 지점과 맞닿은 칸만, 6곳까지 찍는다', () => {
    const path = chain(state, 6);
    expect(canAddTarget(state, [], path[0]).ok).toBe(true);
    expect(canAddTarget(state, [path[0]], path[0]).reason).toContain('이미 찍은');
    expect(canAddTarget(state, path, chain(state, 1)[0]).ok).toBe(false);
    const mine = state.tiles.find((t) => t.owner === state.playerId)!.index;
    expect(canAddTarget(state, [], mine).ok).toBe(false);
    const far = state.tiles.find((t) => t.owner === null && Math.abs(t.index - mine) > 20000 && t.terrain === 'plain')!.index;
    expect(canAddTarget(state, [], far).reason).toContain('맞닿은');
    const enemy = state.tiles.find((t) => t.owner && t.owner !== state.playerId)!;
    state.diplomacy!.relations[enemy.owner!].nonAggressionUntil = 1e9;
    expect(canAddTarget(state, [], enemy.index).reason).toContain('동맹·불가침');
  });

  it('지점마다 예상 시간과 결과를 계산하고 상태는 바꾸지 않는다', () => {
    const [a, b] = chain(state, 2);
    // 통째 비교는 실패할 때 너무 커서, 칸과 나머지를 나눠 참·거짓으로만 본다.
    const snap = (): string[] => [JSON.stringify(state.tiles), ...Object.entries(state).filter(([k]) => k !== 'tiles').map(([k, v]) => `${k}:${JSON.stringify(v)}`)];
    routePoint(state, [SPEAR], null, a); // 비어 있던 공동 공격 목록 등 첫 사용 때 만드는 칸을 먼저 채운다.
    const before = snap();
    const p1 = routePoint(state, [SPEAR], null, a);
    const p2 = routePoint(state, [SPEAR], a, b);
    expect(p1.seconds).toBeGreaterThan(0);
    expect(p2.seconds).toBeGreaterThan(0);
    expect(['crush', 'minor']).toContain(p1.forecast);
    expect(snap().filter((x, i) => x !== before[i]).map((x) => x.slice(0, 200))).toEqual([]);
    expect(forecastOf(1, 0, 10)).toBe('crush');
    expect(forecastOf(1, 2, 10)).toBe('minor');
    expect(forecastOf(1, 6, 10)).toBe('costly');
    expect(forecastOf(0.5, 1, 10)).toBe('even');
    expect(forecastOf(0.1, 1, 10)).toBe('lose');
    expect(routePoint(fresh(1, 1), [], null, a)).toMatchObject({ seconds: null, forecast: 'lose' });
  });
});

describe('자동 점령', () => {
  it('찍은 순서대로 차지하고, 모두 마치면 멈추며 기록을 남긴다', () => {
    const path = chain(state, 3);
    expect(startDelegation(state, 0, path).reason).toBe('팀을 먼저 고르세요');
    setDelegationTeams(state, 0, [SPEAR]);
    expect(startDelegation(state, 0, [])).toMatchObject({ ok: false });
    expect(startDelegation(state, 0, path).ok).toBe(true);
    expect(state.marches[0]).toMatchObject({ to: path[0], squad: SPEAR, kind: 'claim' });
    expect(clockRuns(state)).toBe(true);
    expect(remainingRoutes(state)).toEqual([{ queue: 0, points: path.map((index, i) => ({ index, no: i + 1 })) }]);
    run(state, 3600 * 4);
    const q = delegationQueues(state)[0];
    expect(q.note).toBe('모두 마쳤습니다 — 3곳');
    expect(path.map((i) => state.tiles[i].owner)).toEqual(path.map(() => state.playerId));
    expect(q.records.filter((r) => r.text.endsWith('점령')).map((r) => r.index)).toEqual([...path].reverse());
    expect(state.army[0].at).toBe(path[2]);
    expect(remainingRoutes(state)).toEqual([]);
  });

  it('30분을 한 번에 보내도 도착한 시각에 이어서 떠난다', () => {
    const path = chain(state, 3);
    const slow = fresh();
    for (const s of [state, slow]) {
      setDelegationTeams(s, 0, [SPEAR]);
      expect(startDelegation(s, 0, path).ok).toBe(true);
    }
    advanceTime(state, 30);
    for (let i = 0; i < 1800; i += 1) advanceSeconds(slow, 1);
    const owned = (s: GameState) => path.filter((i) => s.tiles[i].owner === s.playerId).length;
    expect(owned(slow)).toBeGreaterThan(1);
    expect(owned(state)).toBe(owned(slow));
  });

  it('지면 그 자리에서 멈추고 다음 지점으로 가지 않는다', () => {
    state = fresh(1, 1);
    const path = chain(state, 2);
    state.tiles[path[0]].beast = structuredClone(state.tiles.filter((t) => t.beast).sort((a, b) => b.beast!.level - a.beast!.level)[0].beast);
    setDelegationTeams(state, 0, [SPEAR]);
    expect(startDelegation(state, 0, path).ok).toBe(true);
    run(state, 3600 * 2);
    const q = delegationQueues(state)[0];
    expect(q.running).toBe(false);
    expect(q.note).toContain('패배');
    expect(state.tiles[path[1]].owner).toBeNull();
  });

  it('체력이 모자라면 멈추지 않고 기다렸다가 찰 때 떠난다', () => {
    const plot = (() => {
      const { mvpWidth, mvpHeight } = state.mapSpec.grid;
      const mine = new Set(state.tiles.filter((t) => t.owner === state.playerId).map((t) => t.index));
      const near = [...mine].flatMap((i) => neighbors(i, mvpWidth, mvpHeight)).find((i) => state.tiles[i].owner === null && canAddTarget(state, [], i).ok)!;
      const src = state.tiles.find((t) => t.owner === null && t.plot?.level === 1 && t.beast)!;
      Object.assign(state.tiles[near], { plot: structuredClone(src.plot), beast: structuredClone(src.beast), structure: null });
      return near;
    })();
    spendStamina(state, staminaMax());
    setDelegationTeams(state, 0, [SPEAR]);
    expect(startDelegation(state, 0, [plot]).ok).toBe(true);
    const q = delegationQueues(state)[0];
    expect(q.note).toContain('체력을 기다립니다');
    expect(state.marches).toHaveLength(0);
    expect(clockRuns(state)).toBe(true);
    run(state, 3600 * 24, 60);
    expect(state.tiles[plot].owner).toBe(state.playerId);
  });

  it('땅 주인이 바뀌면 싸우지 않고 멈춘다. 직접 멈추면 떠난 행군은 그대로 도착한다', () => {
    const path = chain(state, 2);
    setDelegationTeams(state, 0, [SPEAR]);
    startDelegation(state, 0, path);
    state.tiles[path[1]].owner = state.factions.find((f) => f.id !== state.playerId)!.id;
    run(state, 3600 * 2);
    expect(delegationQueues(state)[0].note).toContain('주인이 바뀌었습니다');
    const other = fresh();
    setDelegationTeams(other, 0, [SPEAR]);
    startDelegation(other, 0, path);
    expect(setDelegationTeams(other, 0, []).ok).toBe(false);
    expect(stopDelegation(other, 0).ok).toBe(true);
    for (let i = 0; i < 120; i += 1) advanceSeconds(other, 30);
    expect(other.tiles[path[0]].owner).toBe(other.playerId);
    expect(other.tiles[path[1]].owner).toBeNull();
  });

  it('저장·불러오기 뒤에도 이어지고, 비운 동안에는 새로 출정하지 않는다', () => {
    const path = chain(state, 3);
    setDelegationTeams(state, 0, [SPEAR]);
    startDelegation(state, 0, path);
    const loaded = deserializeState(serializeState(state))!;
    expect(loaded.delegation![0]).toEqual(state.delegation![0]);
    settleOffline(loaded, 3600 * 3);
    expect(path.filter((i) => loaded.tiles[i].owner === loaded.playerId)).toHaveLength(0);
    run(loaded, 3600 * 4);
    expect(path.every((i) => loaded.tiles[i].owner === loaded.playerId)).toBe(true);
    const old = JSON.parse(JSON.stringify(state)) as GameState;
    delete old.delegation;
    expect(() => runDelegations(old, nowSec(old))).not.toThrow();
  });

  it('자동 보물상자 수령: 켜면 바로 수령, 창고가 가득하면 남긴다', () => {
    for (const [on, full] of [[true, false], [true, true], [false, false]] as const) {
      const s = fresh();
      const path = chain(s, 1);
      setDelegationTeams(s, 0, [SPEAR]);
      setDelegationAutoChest(s, 0, on);
      if (full) Object.assign(s.resources, { food: 1e5, wood: 1e5, stone: 1e5, iron: 1e5 });
      s.wheel = { day: 1, used: 0, boosted: false, held: full ? { food: 1e5, wood: 1e5, stone: 1e5, iron: 1e5 } : {} };
      startDelegation(s, 0, path);
      run(s, 3600 * 2);
      expect(s.tiles[path[0]].owner).toBe(s.playerId);
      expect((s.chests ?? []).filter((c) => c.index === path[0]).length > 0, `${on}/${full}`).toBe(!on || full);
    }
  });
});
