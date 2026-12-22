import { aiInterval } from '../src/core/pace';
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame, STATE_VERSION } from '../src/core/game';
import { defenderSide } from '../src/core/combat';
import { migrate } from '../src/core/save';
import { autoplay } from '../src/core/autoplay';
import {
  buildRuin,
  canBuildRuin,
  instantWinner,
  leaders,
  matchCalendar,
  nextMilestone,
  rankings,
  ruinAt,
  ruinBuildCost,
  victoryTick,
} from '../src/core/victory';
import type { GameState } from '../src/core/types';

const V = specs.victory;
const SEASON = V.calendar.minutesPerSeason;

function started(difficultyId = 'normal', seed = 501): GameState {
  const state = createGame(difficultyId, seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 플레이어에게 유적 하나를 준다(가장 앞의 무주 유적). */
function giveRuin(state: GameState, level = 1): number {
  const ruin = state.victory.ruins.find((r) => state.tiles[r.index].owner === null) ?? state.victory.ruins[0];
  state.tiles[ruin.index].owner = state.playerId;
  ruin.owner = state.playerId;
  ruin.level = level;
  return ruin.index;
}

function richen(state: GameState): void {
  Object.assign(state.resources, { wood: 50000, stone: 50000, food: 50000 });
}

describe('대전 달력', () => {
  it('계절 2일(2880분) × 4 — 겨울은 6일 경과 후 시작, 결산은 8일 경과 시', () => {
    expect(matchCalendar(0)).toMatchObject({ season: 'spring', year: 1, winterStartsAt: SEASON * 3, settlementAt: SEASON * 4 });
    expect(matchCalendar(SEASON * 3).season).toBe('winter');
    expect(matchCalendar(SEASON * 4)).toMatchObject({ season: 'spring', year: 2 });
    expect(SEASON).toBe(2 * 1440);
    expect(SEASON * 4).toBe(8 * 1440);
  });

  it('다음 이정표는 겨울 진입 → 겨울 결산 순이다', () => {
    const state = started();
    expect(nextMilestone(state)).toMatchObject({ label: '겨울 진입', minutesLeft: SEASON * 3 });
    state.clockMinutes = SEASON * 3 + 10;
    expect(nextMilestone(state)).toMatchObject({ label: '겨울 결산', minutesLeft: SEASON - 10 });
  });
});

describe('맵 300×300 · 세력 · 유적 배치', () => {
  it('새 대전은 300×300 맵이고 난이도가 높을수록 AI 세력이 많다', () => {
    const counts = specs.difficulty.difficulties.map((d) => {
      const state = createGame(d.id, 7);
      expect(state.mapSpec.grid.mvpWidth).toBe(300);
      expect(state.tiles).toHaveLength(300 * 300);
      return state.factions.filter((f) => f.kind === 'ai').length;
    });
    for (let i = 1; i < counts.length; i += 1) expect(counts[i]).toBeGreaterThan(counts[i - 1]);
    expect(counts[0]).toBeGreaterThanOrEqual(12);
  });

  it(`유적은 최소 ${V.ruins.minRuins}곳이고 모두 victory 상태에 등록된다`, () => {
    const state = createGame('easy', 3);
    const ruinTiles = state.tiles.filter((t) => t.structure === 'ruin').map((t) => t.index);
    expect(ruinTiles.length).toBeGreaterThanOrEqual(V.ruins.minRuins);
    expect(state.victory.ruins.map((r) => r.index).sort((a, b) => a - b)).toEqual(ruinTiles);
    expect(state.victory.ruins.every((r) => r.level === V.ruins.startLevel)).toBe(true);
  });

  it('대형 세력이 맹주이고 나머지 AI 는 모두 어느 맹주의 연맹원이다', () => {
    const state = createGame('hard', 11);
    const ls = leaders(state);
    expect(ls.length).toBe(specs.difficulty.difficulties.find((d) => d.id === 'hard')!.aiLordCount.large);
    expect(ls.every((l) => l.size === 'large')).toBe(true);
    for (const f of state.factions.filter((x) => x.kind === 'ai')) {
      expect(ls.map((l) => l.id)).toContain(f.leaderId);
    }
    expect(state.factions.find((f) => f.id === state.playerId)!.leaderId).toBeNull();
  });
});

describe('유적 건설 · 재점령', () => {
  it('내 유적만 건설하고, 비용을 내고 시간이 지나면 레벨이 오른다', () => {
    const state = started();
    richen(state);
    const index = giveRuin(state, 1);
    const other = state.victory.ruins.find((r) => r.index !== index)!;
    expect(canBuildRuin(state, other.index).ok).toBe(false);
    const before = state.resources.wood;
    const check = buildRuin(state, index);
    expect(check.ok).toBe(true);
    expect(before - state.resources.wood).toBe(ruinBuildCost(1).wood);
    expect(canBuildRuin(state, index).reason).toBe('건설 중입니다');
    advanceTime(state, check.minutes);
    expect(ruinAt(state, index)!.level).toBe(2);
  });

  it(`이미 점령된 유적을 빼앗으면 레벨이 ${V.ruins.recaptureLevelLoss} 떨어진다(최소 1)`, () => {
    const state = started();
    const index = giveRuin(state, 10);
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    state.tiles[index].owner = ai.id;
    victoryTick(state, 0);
    expect(ruinAt(state, index)!.level).toBe(10 - V.ruins.recaptureLevelLoss);
    state.tiles[index].owner = state.playerId;
    ruinAt(state, index)!.level = 2;
    victoryTick(state, 0);
    expect(ruinAt(state, index)!.level).toBe(1);
  });

  it('AI 는 자기 유적을 시간이 지나며 키운다', () => {
    const state = started('hard', 5);
    const ai = state.factions.find((f) => f.size === 'large')!;
    const ruin = state.victory.ruins[0];
    state.tiles[ruin.index].owner = ai.id;
    ruin.owner = ai.id;
    advanceTime(state, aiInterval(60)); // AI 쪽 1시간(대전 속도 반영)
    expect(ruin.level).toBeGreaterThan(V.ruins.startLevel);
  });
});

describe('승리·패배 조건', () => {
  it('유적 Lv.20 을 먼저 완성하면 즉시 승리한다', () => {
    const state = started();
    richen(state);
    const index = giveRuin(state, V.ruins.winLevel - 1);
    const check = buildRuin(state, index);
    advanceTime(state, check.minutes);
    expect(state.phase).toBe('victory');
    expect(state.victory.result).toMatchObject({ outcome: 'victory', reason: 'ruinMaxLevel', winnerId: state.playerId, playerRank: 1 });
  });

  it('AI 가 Lv.12 이상 유적 3개를 가지면 패배한다', () => {
    const state = started();
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    for (const ruin of state.victory.ruins.slice(0, V.ruins.tripleCount)) {
      state.tiles[ruin.index].owner = ai.id;
      ruin.owner = ai.id;
      ruin.level = V.ruins.tripleLevel;
    }
    expect(instantWinner(state)).toEqual({ winnerId: ai.id, reason: 'ruinTriple' });
    advanceTime(state, 10);
    expect(state.phase).toBe('defeat');
    expect(state.victory.result).toMatchObject({ outcome: 'defeat', reason: 'ruinTriple', winnerId: ai.id });
    expect(state.victory.result!.playerRank).toBeGreaterThan(1);
  });

  it('겨울 진입 시 유적을 가진 세력이 플레이어뿐이면 승리한다', () => {
    const state = started();
    for (const ruin of state.victory.ruins) state.tiles[ruin.index].owner = null;
    giveRuin(state, 3);
    state.clockMinutes = SEASON * 3 - 10;
    // AI 가 그사이 유적을 차지하지 못하게 확률을 0 으로 둔다
    const chance = V.ruins.aiClaimChancePerHour;
    (V.ruins as { aiClaimChancePerHour: number }).aiClaimChancePerHour = 0;
    try {
      advanceTime(state, 10);
    } finally {
      (V.ruins as { aiClaimChancePerHour: number }).aiClaimChancePerHour = chance;
    }
    expect(state.victory.result).toMatchObject({ outcome: 'victory', reason: 'winterSoleHolder' });
  });

  it('겨울이 끝나면 결산 순위(유적 최고 레벨 → 합 → 영지) 1위가 승리한다', () => {
    const state = started();
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    const [a, b] = state.victory.ruins;
    for (const ruin of state.victory.ruins) state.tiles[ruin.index].owner = null;
    state.tiles[a.index].owner = state.playerId;
    a.owner = state.playerId;
    a.level = 9;
    state.tiles[b.index].owner = ai.id;
    b.owner = ai.id;
    b.level = 8;
    state.victory.winterCheckedYear = 1;
    state.clockMinutes = SEASON * 4;
    victoryTick(state, 0);
    expect(state.victory.result).toMatchObject({ outcome: 'victory', reason: 'winterSettlement', playerRank: 1 });
    const rows = state.victory.result!.rankings;
    expect(rows[0].factionId).toBe(state.playerId);
    expect(rows[0].maxRuinLevel).toBe(9);
    expect(rankings(state)[1].maxRuinLevel).toBeGreaterThanOrEqual(8);
  });

  it('최후 혈전: 모든 맹주 거점을 함락하면 승리한다', () => {
    const state = started();
    for (const leader of leaders(state)) state.tiles[leader.capital].owner = state.playerId;
    advanceTime(state, 10);
    expect(state.victory.result).toMatchObject({ outcome: 'victory', reason: 'finalBattle' });
    expect(state.victory.result!.summary.leadersDefeated).toBe(leaders(state).length);
  });

  it('맹주 거점이 함락되면 연맹원은 이탈하고 영지는 무주지가 된다', () => {
    const state = started('hard', 8);
    // 연맹원이 있는 맹주를 고른다(시드·지도에 따라 첫 맹주가 홀로일 수 있다).
    const leader = leaders(state).find((l) => state.factions.some((f) => f.leaderId === l.id && f.id !== l.id))!;
    const members = state.factions.filter((f) => f.leaderId === leader.id && f.id !== leader.id);
    expect(members.length).toBeGreaterThan(0);
    state.tiles[leader.capital].owner = state.playerId;
    victoryTick(state, 0);
    for (const m of members) {
      expect(m.eliminatedAt).toBe(state.clockMinutes);
      expect(state.tiles.some((t) => t.owner === m.id)).toBe(false);
    }
  });

  it('맹주 거점은 수비 병력이 더 많다(최후 혈전 배율)', () => {
    const state = started();
    const [leader] = leaders(state);
    const seatTile = state.tiles[leader.capital];
    const seat = defenderSide(state, seatTile);
    // 같은 칸(같은 영토 레벨)을 거점이 아닐 때 지키는 수비대와 비교한다.
    const other = state.tiles.find((t) => t.owner === leader.id && t.index !== leader.capital)!;
    leader.capital = other.index;
    const field = defenderSide(state, seatTile);
    expect(seat.units.length).toBe(Math.round(field.units.length * V.finalBattle.leaderGarrisonMul));
  });

  it('플레이어 거점이 함락되면 패배 결과가 남는다', () => {
    const state = started();
    state.phase = 'defeat';
    victoryTick(state, 0);
    expect(state.victory.result).toMatchObject({ outcome: 'defeat', reason: 'capitalLost' });
  });

  it('대전이 끝나면 더 진행해도 결과가 바뀌지 않는다', () => {
    const state = started();
    for (const leader of leaders(state)) state.tiles[leader.capital].owner = state.playerId;
    advanceTime(state, 10);
    const result = state.victory.result;
    advanceTime(state, 600);
    expect(state.victory.result).toBe(result);
    expect(canBuildRuin(state, state.victory.ruins[0].index).ok).toBe(false);
  });
});

describe('세이브 v4 → v5', () => {
  it('v4 세이브를 불러오면 유적·연맹 상태가 생기고 그 시각부터 대전 달력이 시작된다', () => {
    const state = started();
    state.clockMinutes = 2000;
    const legacy = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    delete legacy.victory;
    legacy.version = 4;
    for (const f of legacy.factions as Record<string, unknown>[]) delete f.leaderId;
    const migrated = migrate(legacy as unknown as GameState)!;
    expect(migrated.version).toBe(STATE_VERSION);
    expect(STATE_VERSION).toBe(6);
    expect(migrated.victory.startedAt).toBe(2000);
    expect(migrated.victory.ruins.length).toBe(state.victory.ruins.length);
    expect(leaders(migrated).length).toBeGreaterThan(0);
    advanceTime(migrated, 10);
    expect(migrated.victory.result).toBeNull();
  });

  it('v5 세이브는 그대로 왕복한다', () => {
    const state = started();
    giveRuin(state, 4);
    const back = migrate(JSON.parse(JSON.stringify(state)) as GameState)!;
    expect(back.victory).toEqual(state.victory);
  });
});

describe('대전 1년(8일) 자동 플레이(수용 기준)', () => {
  // 8일 대전이라 봇은 1시간마다 판단한다(테스트 시간 절약).
  const runs = ['easy', 'brutal'].flatMap((d) => [1, 2, 3, 4, 5, 6].map((seed) => autoplay({ difficultyId: d, seed, stepMinutes: 60 }).report));

  it('모든 세션이 대전 1년(8일) 안에 승패가 난다', () => {
    for (const r of runs) {
      expect(r.outcome).not.toBe('ongoing');
      expect(r.endedAtMinutes).toBeLessThanOrEqual(SEASON * 4);
    }
  });

  it('승리와 패배가 모두 발생하고, 쉬움이 매우 어려움보다 많이 이긴다', () => {
    const wins = (d: string) => runs.filter((r) => r.difficultyId === d && r.outcome === 'victory').length;
    expect(runs.some((r) => r.outcome === 'victory')).toBe(true);
    expect(runs.some((r) => r.outcome === 'defeat')).toBe(true);
    expect(wins('easy')).toBeGreaterThan(wins('brutal'));
  });
});
