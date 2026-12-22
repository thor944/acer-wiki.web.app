import { describe, expect, it } from 'vitest';
import { attackTile, defenderSide } from '../src/core/combat';
import { ensureDiplomacy } from '../src/core/embassy';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  activeJointOn,
  canRequestJoint,
  jointAttacksOf,
  jointMarchPosition,
  jointOriginIndex,
  jointTroopsFor,
  marchingJoints,
  requestJointAttack,
} from '../src/core/joint-attack';
import { buildingOf } from '../src/core/management';
import { neighbors } from '../src/core/mapgen';
import { loadGame, MemoryStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { specs } from '../src/spec';
import { marchColor } from '../src/ui-v2/world-renderer';
import { V2_MAP, V2_TOKENS } from '../src/ui-v2/tokens';

/** 공동 공격: 동맹 군대와 내 군대가 도착 순서대로 따로 싸우고, 마지막 수비군을 쓰러뜨린 쪽이 땅을 가진다. */

const J = specs.diplomacy.jointAttack;

interface Setup {
  state: GameState;
  ally: string;
  target: number;
  owner: string;
}

/** 내 영지와 맞닿은 적 칸(거점 아님) + 동맹 하나 + 예조 Lv.1. */
function setup(seed = 4242): Setup {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  buildingOf(state, 'capital').level = 5;
  buildingOf(state, 'embassy').level = 1;
  const W = state.mapSpec.grid.mvpWidth;
  const H = state.mapSpec.grid.mvpHeight;
  const capitals = new Set(state.factions.map((f) => f.capital));
  const tile = state.tiles.find((t) => t.owner && t.owner !== state.playerId && !capitals.has(t.index) && !t.beast)!;
  const nb = neighbors(tile.index, W, H).find((i) => state.tiles[i].owner !== tile.owner)!;
  state.tiles[nb].owner = state.playerId;
  state.tiles[nb].beast = null;
  tile.protectionUntil = 0;
  const owner = tile.owner!;
  const ally = state.factions.find((f) => f.kind === 'ai' && f.id !== owner && !f.eliminatedAt)!;
  ally.troops = 20;
  const d = ensureDiplomacy(state);
  d.relations[ally.id] = { ...d.relations[ally.id], relation: 80, trust: 100, allied: true };
  return { state, ally: ally.id, target: tile.index, owner };
}

/** 결정적 난수로 수락될 때까지 시각을 옮겨 요청한다(쿨다운은 거절마다 풀어 준다). */
function acceptJoint(s: Setup): void {
  for (let k = 0; k < 200; k += 1) {
    s.state.jointCooldowns = {};
    const r = requestJointAttack(s.state, s.ally, s.target);
    expect(r.ok).toBe(true);
    if (r.accepted) return;
    s.state.clockMinutes += 1;
  }
  throw new Error('수락되지 않음');
}

const faction = (state: GameState, id: string) => state.factions.find((f) => f.id === id)!;
const defenders = (s: Setup) => defenderSide(s.state, s.state.tiles[s.target]).units.length;

describe('요청 조건', () => {
  it('예조·동맹·대상 땅·쿨다운을 확인하고, 보낼 병력은 동맹 병력 × 0.6(최대 12, 4 미만이면 못 보냄)', () => {
    const s = setup();
    const ok = canRequestJoint(s.state, s.ally, s.target);
    expect(ok).toMatchObject({ ok: true, troops: 12 });
    expect(ok.chance).toBeGreaterThan(0);
    faction(s.state, s.ally).troops = 6;
    expect(jointTroopsFor(faction(s.state, s.ally))).toBe(0);
    faction(s.state, s.ally).troops = 8;
    expect(jointTroopsFor(faction(s.state, s.ally))).toBe(4);

    buildingOf(s.state, 'embassy').level = 0;
    expect(canRequestJoint(s.state, s.ally, s.target).reason).toBe('예조를 먼저 지어야 합니다');
    buildingOf(s.state, 'embassy').level = 1;
    expect(canRequestJoint(s.state, s.owner, s.target).reason).toBe('동맹에게만 요청할 수 있습니다');
    s.state.jointCooldowns = { [s.ally]: s.state.clockMinutes + 120 };
    expect(canRequestJoint(s.state, s.ally, s.target).reason).toMatch(/2시간 뒤/);
  });

  it('거절돼도 그 동맹에 쿨다운(240분)이 걸린다, 수락되면 병력이 빠지고 60분 뒤 도착', () => {
    const s = setup();
    acceptJoint(s);
    const j = jointAttacksOf(s.state)[0];
    expect(j).toMatchObject({ allyId: s.ally, targetIndex: s.target, targetOwner: s.owner, troops: 12, marching: true, defendersLeft: null });
    expect(j.arriveAt - j.requestedAt).toBe(J.travelMinutes * 60);
    expect(faction(s.state, s.ally).troops).toBe(8);
    expect(s.state.jointCooldowns?.[s.ally]).toBe(s.state.clockMinutes + J.cooldownMinutes);
    expect(canRequestJoint(s.state, s.ally, s.target).ok).toBe(false);
  });
});

describe('일반 전투는 그대로', () => {
  it('공동 공격이 없는 칸은 매번 수비군 전체와 싸운다(피해가 이어지지 않음)', () => {
    const s = setup();
    s.state.army = [{ soldierId: 'long_spear', level: 1, count: 1, heroId: null, equipmentIds: [] }];
    const full = defenders(s);
    const first = attackTile(s.state, s.target);
    expect(first.report?.won).toBe(false);
    expect(first.report?.defenderUnits).toBe(full);
    s.state.army = [{ soldierId: 'long_spear', level: 1, count: 1, heroId: null, equipmentIds: [] }];
    s.state.tiles[s.target].protectionUntil = 0;
    expect(attackTile(s.state, s.target).report?.defenderUnits).toBe(full);
  });
});

describe('도착 순서대로 따로 싸우고 피해가 이어진다', () => {
  it('동맹이 먼저 와서 지면 남은 수비군 수만큼만 내가 싸운다', () => {
    const s = setup();
    const ally = faction(s.state, s.ally);
    ally.atkMul = 0.05; // 약한 동맹: 일부만 쓰러뜨리고 진다
    ally.hpMul = 0.3;
    acceptJoint(s);
    const full = defenders(s);
    advanceTime(s.state, J.travelMinutes);
    const j = jointAttacksOf(s.state)[0];
    expect(j.marching).toBe(false);
    expect(j.capturedBy).toBeNull();
    expect(j.defendersLeft).not.toBeNull();
    expect(j.defendersLeft!).toBeLessThanOrEqual(full);
    expect(s.state.tiles[s.target].owner).toBe(s.owner);
    // 내 공격: 남은 수비군만
    s.state.tiles[s.target].protectionUntil = 0;
    const left = j.defendersLeft!;
    const r = attackTile(s.state, s.target);
    expect(r.report?.defenderUnits).toBe(left);
  });

  it('내가 먼저 지고 동맹이 마무리하면 동맹 땅 · 뒤이은 내 공격은 싸우지 않고 배신도 아니다', () => {
    const s = setup();
    const ally = faction(s.state, s.ally);
    ally.atkMul = 50;
    acceptJoint(s);
    s.state.army = [{ soldierId: 'long_spear', level: 1, count: 1, heroId: null, equipmentIds: [] }];
    const mine = attackTile(s.state, s.target);
    expect(mine.report?.won).toBe(false);
    const left = mine.report!.defenderSurvivors;
    expect(activeJointOn(s.state, s.target)?.defendersLeft).toBe(left);
    advanceTime(s.state, J.travelMinutes);
    const j = jointAttacksOf(s.state)[0];
    expect(j.capturedBy).toBe(s.ally);
    expect(s.state.tiles[s.target].owner).toBe(s.ally);
    // 동맹 땅이 된 칸에 내 군대가 도착해도 싸우지 않는다
    s.state.army = [{ soldierId: 'long_spear', level: 1, count: 30, heroId: null, equipmentIds: [] }];
    const after = attackTile(s.state, s.target);
    expect(after).toMatchObject({ ok: false, reason: '공동 공격으로 동맹이 먼저 차지했습니다' });
    const d = ensureDiplomacy(s.state);
    expect(d.betrayalCount).toBe(0);
    expect(d.relations[s.ally].allied).toBe(true);
  });

  it('내가 먼저 차지하면 동맹은 도착해서 싸우지 않고 병력을 데리고 돌아간다', () => {
    const s = setup();
    acceptJoint(s);
    s.state.army = [{ soldierId: 'heavy_cavalry', level: 5, count: 40, heroId: null, equipmentIds: [] }];
    const mine = attackTile(s.state, s.target);
    expect(mine.captured).toBe(true);
    expect(jointAttacksOf(s.state)[0].capturedBy).toBe(s.state.playerId);
    advanceTime(s.state, J.travelMinutes);
    expect(s.state.tiles[s.target].owner).toBe(s.state.playerId);
    const j = jointAttacksOf(s.state)[0];
    expect(j).toMatchObject({ marching: false, troops: 12, capturedBy: s.state.playerId });
    expect(s.state.log.some((l) => l.text.includes('이미 주인이 바뀌어 돌아갑니다'))).toBe(true);
  });

  it('수비 피해는 결판 뒤 carryOverMinutes 가 지나면 사라진다', () => {
    const s = setup();
    faction(s.state, s.ally).atkMul = 0.05;
    acceptJoint(s);
    advanceTime(s.state, J.travelMinutes);
    expect(activeJointOn(s.state, s.target)).not.toBeNull();
    advanceTime(s.state, J.carryOverMinutes + 1);
    expect(activeJointOn(s.state, s.target)).toBeNull();
    expect(jointAttacksOf(s.state)).toHaveLength(0);
  });
});

describe('세이브', () => {
  it('공동 공격 필드가 없는 세이브도 열리고(빈 목록), 진행 중인 공동 공격은 그대로 이어진다', async () => {
    const s = setup();
    const storage = new MemoryStorage();
    delete s.state.jointAttacks;
    delete s.state.jointCooldowns;
    await saveGame(s.state, storage);
    const old = await loadGame(storage);
    expect(old?.jointAttacks).toEqual([]);
    expect(old?.jointCooldowns).toEqual({});

    acceptJoint(s);
    await saveGame(s.state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded.jointAttacks).toEqual(s.state.jointAttacks);
    advanceTime(loaded, J.travelMinutes);
    expect(loaded.jointAttacks![0].marching).toBe(false);
  });
});

describe('지도 표시: 동맹 군대 행군', () => {
  it('목표에 가장 가까운 동맹 땅에서 떠나, 도착 시각까지 목표 칸으로 곧게 움직인다', () => {
    const s = setup();
    const goal = s.state.tiles[s.target];
    const allyTiles = s.state.tiles.filter((t) => t.owner === s.ally);
    const dist = (i: number) => (s.state.tiles[i].x - goal.x) ** 2 + (s.state.tiles[i].y - goal.y) ** 2;
    const origin = jointOriginIndex(s.state, s.ally, s.target);
    expect(s.state.tiles[origin].owner).toBe(s.ally);
    expect(Math.min(...allyTiles.map((t) => dist(t.index)))).toBe(dist(origin));

    acceptJoint(s);
    const j = jointAttacksOf(s.state).find((x) => x.marching)!;
    expect(j.fromIndex).toBe(jointOriginIndex(s.state, s.ally, s.target));
    expect(marchingJoints(s.state)).toEqual([j]);
    const from = s.state.tiles[j.fromIndex!];
    const start = jointMarchPosition(s.state, j)!;
    expect(start).toMatchObject({ x: from.x, y: from.y, progress: 0 });
    s.state.subSeconds = (s.state.subSeconds ?? 0) + (j.arriveAt - j.requestedAt) / 2;
    const mid = jointMarchPosition(s.state, j)!;
    expect(mid.progress).toBeCloseTo(0.5);
    expect(mid.x).toBeCloseTo((from.x + goal.x) / 2);
    expect(mid.y).toBeCloseTo((from.y + goal.y) / 2);
  });

  it('떠난 칸이 없는 예전 기록은 목표 칸에 그리고, 도착하면 지도에서 사라진다', () => {
    const s = setup();
    acceptJoint(s);
    const j = jointAttacksOf(s.state).find((x) => x.marching)!;
    delete j.fromIndex;
    const goal = s.state.tiles[s.target];
    expect(jointMarchPosition(s.state, j)).toMatchObject({ x: goal.x, y: goal.y });
    advanceTime(s.state, J.travelMinutes + 1);
    expect(marchingJoints(s.state)).toEqual([]);
    expect(jointMarchPosition(s.state, j)).toBeNull();
  });

  it('동맹 행군은 파란색(동맹 땅 테두리 색), 내 행군은 초록', () => {
    expect(marchColor('ally')).toBe(V2_MAP.allyLine);
    expect(marchColor('own')).toBe(V2_TOKENS.green);
    expect(marchColor(undefined)).toBe(V2_TOKENS.green);
  });
});
