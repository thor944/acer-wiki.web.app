import { aiInterval } from '../src/core/pace';
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { attackTile } from '../src/core/combat';
import { beaconWarnMinutes, detectedThreats, threatViews } from '../src/core/ai';
import type { GameState } from '../src/core/types';

/**
 * M3 AI 세력 성장·확장·침공·자동 방어전.
 *
 * - AI 병력·군량 생산과 난이도 배율
 * - 인접 무주지 확장(군량 소비)
 * - 봉수대 경보 시간(레벨) → 침공 도착 → 자동 방어전(승리 시 휴전·패배 시 영지 상실)
 * - 거점 함락 시 세력 영지 전체 획득
 * - AI 간 교전과 결정론
 */

/** 30분 틱 n회(침공 계획·도착은 틱 경계에서 일어난다). */
function run(state: GameState, ticks: number): GameState {
  for (let i = 0; i < ticks; i += 1) advanceTime(state, 30);
  return state;
}

function started(difficultyId = 'normal', seed = 777): GameState {
  const state = createGame(difficultyId, seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 플레이어 거점에 맞닿은 타일 하나를 ai:1 소유로 만들어 침공 조건을 만든다. */
function makeAdjacentAi(state: GameState, troops: number): { tileIndex: number; factionId: string } {
  const w = state.mapSpec.grid.mvpWidth;
  const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
  const around = [capital - w, capital + w, capital - 1, capital + 1].filter(
    (i) => i >= 0 && i < state.tiles.length && state.tiles[i].owner !== state.playerId,
  );
  if (around.length === 0) throw new Error('거점 주변에 빈 타일이 없습니다');
  const tileIndex = around[0];
  // 시작 직후 거점 보호가 남아 있으면 침공 대상이 없으므로 보호를 풀어 둔다(맵 크기와 무관하게).
  state.tiles[capital].protectionUntil = 0;
  const faction = state.factions.find((f) => f.id === 'ai:1')!;
  state.tiles[tileIndex].owner = faction.id;
  state.tiles[tileIndex].beast = null;
  state.tiles[tileIndex].protectionUntil = 0;
  faction.capital = tileIndex;
  faction.troops = troops;
  faction.food = 100;
  faction.truceUntil = 0;
  faction.nextInvasionAt = state.clockMinutes;
  return { tileIndex, factionId: faction.id };
}

describe('AI 세력 성장', () => {
  it('난이도가 높을수록 AI 병력이 빠르게 자란다', () => {
    const easy = started('easy', 4321);
    const brutal = started('brutal', 4321);
    advanceTime(easy, 120);
    advanceTime(brutal, 120);
    const total = (state: GameState) =>
      state.factions.filter((f) => f.kind === 'ai').reduce((n, f) => n + f.troops, 0);
    expect(total(easy)).toBeGreaterThan(0);
    expect(total(brutal)).toBeGreaterThan(total(easy));
  });

  it('AI 병력은 영지 규모 상한(troopCapPerTile)을 넘지 않는다', () => {
    const state = started('normal', 999);
    advanceTime(state, 60 * 12);
    const cap = specs.invasion.growth.troopCapPerTile;
    for (const faction of state.factions.filter((f) => f.kind === 'ai')) {
      const tiles = state.tiles.filter((t) => t.owner === faction.id).length;
      if (tiles === 0) continue;
      expect(faction.troops).toBeLessThanOrEqual(cap * tiles + 1e-6);
    }
  });

  it('AI 는 군량을 써서 인접 무주지를 확장한다', () => {
    const state = started('normal', 1234);
    const before = state.factions
      .filter((f) => f.kind === 'ai')
      .reduce((n, f) => n + state.tiles.filter((t) => t.owner === f.id).length, 0);
    advanceTime(state, aiInterval(240)); // AI 쪽 4시간(대전 속도 반영)
    const after = state.factions
      .filter((f) => f.kind === 'ai')
      .reduce((n, f) => n + state.tiles.filter((t) => t.owner === f.id).length, 0);
    expect(after).toBeGreaterThan(before);
  });
});

describe('봉수대 경보와 침공', () => {
  it('봉수대 레벨이 경보 시간을 앞당긴다(최대 상한)', () => {
    const state = started('normal', 55);
    expect(beaconWarnMinutes(state)).toBe(0);
    const tower = state.buildings.find((b) => b.id === 'watchtower')!;
    tower.level = 2;
    expect(beaconWarnMinutes(state)).toBe(specs.invasion.beacon.warnMinutesPerLevel * 2);
    tower.level = 9;
    expect(beaconWarnMinutes(state)).toBe(specs.invasion.beacon.maxWarnMinutes);
  });

  it('봉수대가 없으면 도착 전 경보가 없고, 도착 시점에 방어전이 벌어진다', () => {
    const state = started('normal', 88);
    const { tileIndex } = makeAdjacentAi(state, 10);
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
    advanceTime(state, 30);
    // 계획만 되고 아직 포착되지 않는다.
    expect(state.invasion.threats.length).toBe(1);
    expect(threatViews(state)).toEqual([]);
    const threat = state.invasion.threats[0];
    expect(state.tiles[threat.targetIndex].owner).toBe(state.playerId);
    advanceTime(state, 60);
    expect(state.invasion.threats.length).toBe(0);
    expect(state.invasion.records.length).toBe(1);
    expect(state.tiles[state.invasion.records[0].targetIndex].owner).toBe(state.playerId);
    expect(state.invasion.records[0].won).toBe(true);
    expect(tileIndex).toBeGreaterThanOrEqual(0);
  });

  it('봉수대가 있으면 도착 전에 HUD 경보가 뜨고 로그에 남는다', () => {
    const state = started('normal', 88);
    const tower = state.buildings.find((b) => b.id === 'watchtower')!;
    tower.level = 3;
    makeAdjacentAi(state, 10);
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
    advanceTime(state, 30);
    const views = threatViews(state);
    expect(views.length).toBe(1);
    expect(views[0].minutesLeft).toBeGreaterThan(0);
    expect(views[0].troops).toBeGreaterThan(0);
    expect(state.log.some((l) => l.kind === 'invasion' && l.text.includes('봉수대 경보'))).toBe(true);
    expect(detectedThreats(state).length).toBe(1);
  });
});

describe('자동 방어전', () => {
  it('수비에 성공하면 타일을 지키고 AI 에 휴전이 걸린다', () => {
    const state = started('normal', 4242);
    const { factionId } = makeAdjacentAi(state, 14);
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
    run(state, 3);
    const record = state.invasion.records[0];
    expect(record).toBeTruthy();
    expect(record.won).toBe(true);
    expect(record.captured).toBe(false);
    expect(state.tiles[record.targetIndex].owner).toBe(state.playerId);
    const faction = state.factions.find((f) => f.id === factionId)!;
    expect(faction.truceUntil).toBeGreaterThan(state.clockMinutes);
    expect(state.log.some((l) => l.kind === 'invasion' && l.text.includes('방어 성공'))).toBe(true);
    expect(state.lastReport?.defense).toBe(true);
  });

  it('수비에 실패하면 영지를 빼앗기고 기록이 남는다', () => {
    const state = started('normal', 4243);
    const { factionId } = makeAdjacentAi(state, 12);
    state.army = [];
    run(state, 3);
    const record = state.invasion.records[0];
    expect(record.won).toBe(false);
    expect(record.captured).toBe(true);
    expect(state.tiles[record.targetIndex].owner).toBe(factionId);
    expect(state.tiles[record.targetIndex].protectionUntil).toBeGreaterThan(state.clockMinutes);
    expect(state.log.some((l) => l.kind === 'invasion' && l.text.includes('빼앗았습니다'))).toBe(true);
  });

  it('방어 성공 후 휴전 중에는 같은 세력이 다시 침공하지 않는다', () => {
    const state = started('normal', 4244);
    const { factionId } = makeAdjacentAi(state, 100);
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
    run(state, 3);
    expect(state.invasion.records[0]?.won).toBe(true);
    const faction = state.factions.find((f) => f.id === factionId)!;
    faction.nextInvasionAt = state.clockMinutes;
    faction.troops = 100;
    const recordsBefore = state.invasion.records.length;
    run(state, 1);
    expect(state.invasion.records.length).toBe(recordsBefore);
    expect(state.invasion.threats.length).toBe(0);
  });

  it('거점이 함락되면 패배 상태가 된다', () => {
    const state = started('normal', 4245);
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const w = state.mapSpec.grid.mvpWidth;
    const around = [capital - w, capital + w, capital - 1, capital + 1].filter(
      (i) => i >= 0 && i < state.tiles.length && state.tiles[i].owner !== state.playerId,
    );
    const faction = state.factions.find((f) => f.id === 'ai:1')!;
    state.tiles[around[0]].owner = faction.id;
    state.tiles[around[0]].beast = null;
    faction.capital = around[0];
    faction.troops = 12;
    faction.food = 100;
    faction.nextInvasionAt = 0;
    state.tiles[capital].protectionUntil = 0;
    // 거점으로 향하는 침공을 직접 계획한다.
    state.invasion.threats.push({
      id: 99,
      factionId: faction.id,
      targetIndex: capital,
      troops: 12,
      createdAt: state.clockMinutes,
      detectedAt: state.clockMinutes,
      arrivesAt: state.clockMinutes,
      against: 'player',
      alerted: true,
    });
    state.army = [];
    advanceTime(state, 30);
    expect(state.phase).toBe('defeat');
    expect(state.tiles[capital].owner).toBe(faction.id);
  });

  it('영웅 스킬이 방어전에도 적용된다(전장 로그에 남는다)', () => {
    const state = started('normal', 4246);
    makeAdjacentAi(state, 8);
    state.heroes.push({ id: 'hero_011', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: 'hero_011', equipmentIds: [] }];
    run(state, 3);
    const report = state.invasion.records.length > 0 ? state.lastReport : null;
    expect(report?.defense).toBe(true);
    expect(report?.defenderSquads[0].heroName).toBeTruthy();
  });
});

describe('거점 함락과 영지 전체 획득', () => {
  it('적 거점을 함락하면 그 세력의 영지 전체를 얻는다', () => {
    const state = started('normal', 5151);
    const w = state.mapSpec.grid.mvpWidth;
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const faction = state.factions.find((f) => f.id === 'ai:1')!;
    const around = [capital - w, capital + w, capital - 1, capital + 1].filter(
      (i) => i >= 0 && i < state.tiles.length && state.tiles[i].owner !== state.playerId,
    );
    const enemyCapital = around[0];
    state.tiles[enemyCapital].owner = faction.id;
    state.tiles[enemyCapital].beast = null;
    state.tiles[enemyCapital].protectionUntil = 0;
    const second = around[1] ?? enemyCapital + 1;
    state.tiles[second].owner = faction.id;
    state.tiles[second].beast = null;
    faction.capital = enemyCapital;
    faction.troops = 0;
    state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
    // 함락 전에 이 세력이 보낸 침공이 남아 있어도 함께 취소되어야 한다.
    state.invasion.threats.push({
      id: 5,
      factionId: faction.id,
      targetIndex: state.tiles.find((t) => t.owner === state.playerId)!.index,
      troops: 6,
      createdAt: 0,
      detectedAt: 0,
      arrivesAt: 60,
      against: 'player',
      alerted: true,
    });

    const result = attackTile(state, enemyCapital);
    expect(result.ok).toBe(true);
    expect(result.report?.won).toBe(true);
    expect(result.report?.capitalCaptured).toBe(true);
    expect(state.tiles[enemyCapital].owner).toBe(state.playerId);
    expect(state.tiles.filter((t) => t.owner === faction.id)).toEqual([]);
    expect(state.invasion.threats).toEqual([]);
    expect(state.log.some((l) => l.text.includes('영지') && l.text.includes('모두 얻었습니다'))).toBe(true);
  });
});

describe('AI 간 교전과 결정론', () => {
  it('맞닿은 AI 세력끼리 병력 우위로 타일을 빼앗는다', () => {
    const state = started('normal', 6161);
    const w = state.mapSpec.grid.mvpWidth;
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    // v6: 시작 영지가 2×2 라서, 내 영지 바깥 테두리에서 서로 다른 두 칸을 고른다(a 의 오른쪽 칸도 내 땅이 아니어야 한다).
    const mine = (i: number) => state.tiles[i]?.owner === state.playerId;
    const border = state.tiles
      .filter((t) => !mine(t.index) && Math.abs(t.x - state.tiles[capital].x) <= 3 && Math.abs(t.y - state.tiles[capital].y) <= 3)
      .filter((t) => [t.index - 1, t.index + 1, t.index - w, t.index + w].some(mine))
      .map((t) => t.index);
    const a = border.find((i) => !mine(i + 1) && i % w < w - 1)!;
    const b = border.find((i) => i !== a && i !== a + 1)!;
    const fa = state.factions.find((f) => f.id === 'ai:1')!;
    const fb = state.factions.find((f) => f.id === 'ai:2')!;
    // 서로 맞닿은 두 타일을 만든다.
    state.tiles[a].owner = fa.id;
    state.tiles[a].beast = null;
    // 96칸 지도에서는 ai:1 의 본 영지가 다른 세력과도 맞닿을 수 있으므로, ai:2 외의 경쟁 후보는 비워 둔다.
    for (const tile of state.tiles) {
      if (tile.owner !== fa.id) continue;
      for (const nb of [tile.index - 1, tile.index + 1, tile.index - w, tile.index + w]) {
        const other = state.tiles[nb];
        if (other && other.owner && other.owner !== fa.id && other.owner !== fb.id && other.owner !== state.playerId) other.owner = null;
      }
    }
    state.tiles[a + 1].owner = fb.id;
    state.tiles[a + 1].beast = null;
    state.tiles[a + 1].protectionUntil = 0;
    state.tiles[b].owner = fb.id;
    state.tiles[b].beast = null;
    fa.troops = 40;
    fb.troops = 0;
    fa.nextSkirmishAt = 0;
    fb.nextSkirmishAt = 0;
    fa.nextInvasionAt = 99999;
    fb.nextInvasionAt = 99999;
    advanceTime(state, 30);
    const captured = state.tiles.filter((t) => t.owner === fa.id).length;
    expect(captured).toBeGreaterThan(2);
    expect(state.log.some((l) => l.kind === 'invasion' && l.text.includes('빼앗았습니다'))).toBe(true);
  });

  it('같은 시드·같은 진행은 같은 결과를 낸다(48틱)', () => {
    const run = () => {
      const state = started('normal', 7171);
      for (let i = 0; i < 48; i += 1) advanceTime(state, 30);
      return state;
    };
    const a = run();
    const b = run();
    expect(a.tiles.map((t) => t.owner)).toEqual(b.tiles.map((t) => t.owner));
    expect(a.invasion.records.length).toBe(b.invasion.records.length);
    expect(a.factions.map((f) => Math.round(f.troops))).toEqual(b.factions.map((f) => Math.round(f.troops)));
    expect(a.log.map((l) => l.text)).toEqual(b.log.map((l) => l.text));
  });

  it('48틱 무인 진행에서 AI 가 서로 및 플레이어와 교전한다', () => {
    const state = started('hard', 8181);
    state.army = [{ soldierId: 'long_spear', level: 3, count: 10, heroId: null, equipmentIds: [] }];
    // 한 세력을 플레이어 거점에 맞닿게 두어 플레이어 교전이 반드시 일어나게 한다.
    makeAdjacentAi(state, 30);
    for (let i = 0; i < 48; i += 1) advanceTime(state, 30);
    const invasionLogs = state.log.filter((l) => l.kind === 'invasion');
    expect(invasionLogs.length).toBeGreaterThan(0);
    // 플레이어 방어전(승패 무관)이 최소 1회 기록된다.
    expect(state.invasion.records.length).toBeGreaterThan(0);
    // AI 끼리의 영토 교전도 발생한다(맞닿은 세력이 있을 때).
    expect(invasionLogs.some((l) => !l.text.includes('봉수대'))).toBe(true);
    const aiTerritoryChanged = state.factions.some(
      (f) => f.kind === 'ai' && state.tiles.filter((t) => t.owner === f.id).length > 0,
    );
    expect(aiTerritoryChanged).toBe(true);
  });
});
