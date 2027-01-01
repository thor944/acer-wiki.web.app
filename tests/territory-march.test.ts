import { describe, expect, it } from 'vitest';
import { neighbors } from '../src/core/mapgen';
import { specs } from '../src/spec';
import { corridor } from './support-territory';
import { advanceSeconds, advanceTime, chooseStart, claimTile, createGame, passable } from '../src/core/game';
import {
  armyAway,
  canMarchAttack,
  canTransfer,
  marchPosition,
  nowSec,
  planRoute,
  secondsPerTileFor,
  soldierSecondsPerTile,
  startAttackMarch,
  startRecall,
  startTransfer,
} from '../src/core/march';
import {
  canBuildHolding,
  castleBuildingAt,
  capitalIndex,
  capitalTiles,
  guardOutpostDefense,
  ensureHolding,
  garrisonCap,
  holdingAt,
  isKeepCell,
  outpostLimit,
  outpostSpeedMul,
  castleCellOf,
  plotYield,
  tileYield,
  resourceBuildingIds,
  guardSoldierLevel,
  tileGuards,
  tileLevel,
  tileLevelLabel,
  tileLevelShares,
  tileTierShares,
  tileLevelTier,
  yardBuildingIds as yardIds,
  startHoldingBuild,
  syncCastleLayout,
} from '../src/core/territory';
import { addReserve, baseProduction, canBuild, startConstruction } from '../src/core/management';
import { playerDefenseBonus } from '../src/core/combat';
import { aiTick } from '../src/core/ai';
import { MemoryStorage, deserializeState, loadGame, migrate, saveGame, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { useLegacyMarchSpeeds } from './support-legacy-march';

useLegacyMarchSpeeds();

function started(seed = 77, difficultyId = 'easy'): GameState {
  const state = createGame(difficultyId, seed);
  chooseStart(state, state.startCandidates[0]);
  state.resources.wood = 50_000;
  state.resources.stone = 50_000;
  state.resources.food = 50_000;
  state.resources.iron = 5_000;
  return state;
}

/** 영토에 초소를 지어 완공한다. */
function buildOutpost(state: GameState, index: number, level = 1): void {
  for (let lv = 0; lv < level; lv += 1) {
    const holding = holdingAt(state, index);
    const r = startHoldingBuild(state, index, 'outpost');
    void holding;
    expect(r).toEqual({ ok: true, reason: null });
    advanceTime(state, 60);
  }
}

describe('행군 1칸 이동시간', () => {
  it('병종 속도(칸/시간)에서 1칸 초를 정한다: 보병 58 · 기병 49 · 병기 78', () => {
    expect(soldierSecondsPerTile('long_spear')).toBe(58);
    expect(soldierSecondsPerTile('cavalry_sword')).toBe(49);
    expect(soldierSecondsPerTile('catapult')).toBe(78);
    // 섞이면 가장 느린 병종을 따른다.
    expect(secondsPerTileFor(['cavalry_sword', 'long_spear'])).toBe(58);
    expect(secondsPerTileFor(['cavalry_sword', 'catapult'])).toBe(78);
  });

  it('경로 시간 = 칸 수 × 1칸 초, 경로는 통행 가능한 칸만 지난다', () => {
    const state = started();
    const { enemy, path } = corridor(state, 12);
    const plan = planRoute(state, capitalIndex(state), enemy, 58);
    expect(plan.ok).toBe(true);
    expect(plan.tiles).toBe(path.length - 1);
    expect(plan.seconds).toBe(plan.tiles * 58);
    expect(plan.via).toBeNull();
    for (const idx of plan.path) expect(specs.map.terrain.find((t) => t.id === state.tiles[idx].terrain)?.passable).toBe(true);
  });
});

describe('공격 행군 — 실시간 진행·도착 전투·귀환', () => {
  it('출정하면 부대가 행군 중이 되고, 초 단위로 다가가다가 도착 시 전투 후 귀환한다', () => {
    const state = started();
    // 목표 영지 레벨(무작위)에 상관없이 살아 돌아오도록 넉넉한 부대
    state.army[0].count = 40;
    state.army[0].level = 6;
    const { enemy } = corridor(state, 6);
    const check = canMarchAttack(state, enemy);
    expect(check.ok).toBe(true);
    const r = startAttackMarch(state, enemy);
    expect(r.march).not.toBeNull();
    const march = r.march!;
    expect(armyAway(state)).toBe(true);
    expect(march.arriveAt - march.departAt).toBe(7 * 58);
    // 두 번째 출정은 막힌다.
    expect(canMarchAttack(state, enemy).reason).toBe('부대가 행군 중');

    // 1분 30초: 아직 가는 중이고 위치가 출발점과 목표 사이에 있다.
    advanceSeconds(state, 90);
    expect(state.marches).toHaveLength(1);
    const pos = marchPosition(state, march);
    expect(pos.progress).toBeCloseTo(90 / (7 * 58), 5);
    expect(state.clockMinutes * 60 + state.subSeconds).toBe(nowSec(state));

    // 도착: 전투에 이기면 본성으로 돌아가지 않고 점령한 칸에 주둔한다.
    advanceSeconds(state, 7 * 58 - 90);
    expect(state.marchLog[0].kind).toBe('attack');
    expect(state.marchLog[0].captured).toBe(true);
    expect(state.lastReport).not.toBeNull();
    expect(state.marches).toHaveLength(0);
    expect(armyAway(state)).toBe(false);
    expect(state.army[0]?.at ?? null).toBe(enemy);
  });

  it('긴 시간 보내기 한 번에 도착·전투·귀환이 순서대로 처리된다', () => {
    const state = started(91);
    state.army[0].count = 12;
    const { enemy } = corridor(state, 4);
    startAttackMarch(state, enemy);
    advanceTime(state, 30);
    expect(state.marches).toHaveLength(0);
    // 이기면 그 칸에 주둔, 지면 본성으로 귀환까지 끝나 있다.
    if (state.marchLog[0].kind === 'attack') {
      expect(state.marchLog[0].captured).toBe(true);
      expect(state.army[0]?.at ?? null).toBe(enemy);
    } else {
      expect(state.marchLog.map((r) => r.kind)).toEqual(['return', 'attack']);
      expect(state.army[0]?.at ?? null).toBeNull();
    }
  });
});

describe('외부 영토 — 초소(성주성)·보급소', () => {
  it('본성이 아닌 내 영토에만 짓고, 초소는 거점 레벨과 상관없이 20곳까지, 레벨별 ×4 → ×8 가속', () => {
    const state = started();
    const capital = capitalIndex(state);
    expect(canBuildHolding(state, capital, 'outpost').reason).toBe('본성이 아닌 내 영토에만 짓습니다');
    const { end, path } = corridor(state, 10);
    expect(outpostLimit(state)).toBe(20);
    buildOutpost(state, end, 1);
    expect(outpostSpeedMul(holdingAt(state, end))).toBe(4);
    // 거점 Lv.1 이어도 두 번째 초소를 지을 수 있다.
    expect(canBuildHolding(state, path[3], 'outpost').ok).toBe(true);
    buildOutpost(state, end, 4);
    expect(outpostSpeedMul(holdingAt(state, end))).toBe(8);
    expect(canBuildHolding(state, end, 'outpost').reason).toBe('최대 레벨입니다');
  });

  it('한 영토에서는 한 번에 하나만 짓고, 보급소가 주둔 상한을, 초소 레벨이 수비를 올린다', () => {
    const state = started();
    const { end } = corridor(state, 5);
    expect(startHoldingBuild(state, end, 'outpost').ok).toBe(true);
    expect(canBuildHolding(state, end, 'depot').reason).toBe('이 영토에서 다른 건물을 짓는 중입니다');
    const before = playerDefenseBonus(state, state.tiles[end]);
    advanceTime(state, 60);
    // 초소 Lv.1: 초소 5%(기본 층) + 봉수대 층(봉수대가 없으면 0)
    expect(playerDefenseBonus(state, state.tiles[end])).toBeGreaterThan(before);
    const cap = garrisonCap(holdingAt(state, end));
    expect(startHoldingBuild(state, end, 'depot').ok).toBe(true);
    advanceTime(state, 60);
    expect(garrisonCap(holdingAt(state, end))).toBe(cap + 20);
  });

  it('영토를 잃으면 배치·주둔이 사라진다', () => {
    const state = started();
    const { end } = corridor(state, 5);
    const holding = ensureHolding(state, end);
    holding.garrison.push({ soldierId: 'long_spear', level: 1, count: 3 });
    state.tiles[end].owner = 'ai:1';
    advanceTime(state, 1);
    expect(holdingAt(state, end)).toBeUndefined();
  });
});

describe('본성 ↔ 초소 이동 가속', () => {
  it('초소로 보내는 병력은 초소 배율만큼 빨리 도착하고, 단축 전 시간도 함께 알려 준다', () => {
    const state = started();
    const { end } = corridor(state, 14);
    addReserve(state, 'long_spear', 10, 1);
    const plain = canTransfer(state, end, 'long_spear', 5).plan!;
    expect(plain.speedMul).toBe(1);
    expect(plain.seconds).toBe(plain.tiles * 58);
    buildOutpost(state, end, 1);
    const fast = canTransfer(state, end, 'long_spear', 5).plan!;
    expect(fast.speedMul).toBe(4);
    expect(fast.via).toBe(end);
    expect(fast.baseSeconds).toBe(plain.seconds);
    expect(fast.seconds).toBe(Math.round(plain.seconds / 4));
  });

  it('주둔 이동 → 도착하면 주둔, 소환하면 대기 병력으로 돌아온다(상한 확인 포함)', () => {
    const state = started();
    const { end } = corridor(state, 8);
    addReserve(state, 'long_spear', 30, 1);
    expect(canTransfer(state, end, 'long_spear', 25).reason).toBe('주둔 상한 20기 초과');
    const r = startTransfer(state, end, 'long_spear', 8);
    expect(r.ok).toBe(true);
    expect(state.reserve.find((s) => s.soldierId === 'long_spear')?.count).toBe(22);
    // 오는 중인 병력도 상한에 들어간다.
    expect(canTransfer(state, end, 'long_spear', 13).reason).toBe('주둔 상한 20기 초과');
    advanceTime(state, 30);
    expect(holdingAt(state, end)?.garrison).toEqual([{ soldierId: 'long_spear', level: 1, count: 8 }]);
    const recall = startRecall(state, end);
    expect(recall.ok).toBe(true);
    expect(holdingAt(state, end)?.garrison).toEqual([]);
    advanceTime(state, 30);
    expect(state.reserve.find((s) => s.soldierId === 'long_spear')?.count).toBe(30);
  });

  it('공격은 "본성 → 초소(가속) → 목표" 가 더 빠르면 초소를 자동 경유하고, 귀환도 초소로 단축된다', () => {
    const state = started();
    state.army[0].count = 12;
    const { enemy, path } = corridor(state, 16);
    const direct = canMarchAttack(state, enemy).plan!;
    expect(direct.via).toBeNull();
    const post = path[path.length - 3];
    buildOutpost(state, post, 1);
    const via = canMarchAttack(state, enemy).plan!;
    expect(via.via).toBe(post);
    expect(via.seconds).toBeLessThan(direct.seconds);
    expect(via.baseSeconds).toBe(direct.seconds);
    expect(via.fastTiles).toBe(via.tiles - 2);
    expect(via.seconds).toBe(Math.round((via.fastTiles * 58) / 4 + 2 * 58));
    const r = startAttackMarch(state, enemy);
    // 경로 시각: 가속 구간은 1칸 14.5초, 마지막 두 칸은 58초
    const wps = r.march!.path;
    expect(wps[wps.length - 1].at - wps[wps.length - 2].at).toBe(58);
    expect(wps[1].at - wps[0].at).toBeLessThan(20);
    advanceSeconds(state, via.seconds);
    const ret = state.marches.find((m) => m.kind === 'return');
    if (ret) expect(ret.via).toBe(post);
  });
});

describe('수비 — 출정 중에는 주둔 병력이 막는다', () => {
  it('부대가 나가 있으면 침공은 주둔 병력하고만 싸운다', () => {
    const state = started();
    state.army[0].count = 30;
    const { end, enemy } = corridor(state, 6);
    ensureHolding(state, end).garrison.push({ soldierId: 'long_spear', level: 1, count: 4 });
    startAttackMarch(state, enemy);
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    state.tiles[end].protectionUntil = 0;
    state.invasion.threats.push({
      id: 999,
      factionId: ai.id,
      targetIndex: end,
      troops: 3,
      createdAt: state.clockMinutes,
      detectedAt: state.clockMinutes,
      arrivesAt: state.clockMinutes,
      against: 'player',
    });
    ai.troops = 50;
    aiTick(state, 0);
    const report = state.lastReport!;
    expect(report.defense).toBe(true);
    expect(report.defenderSquads.map((s) => s.id)).toEqual(['garrison:long_spear']);
    expect(report.defenderUnits).toBe(4);
  });
});

describe('본성 마당', () => {
  it('내성 칸은 거점이고, 마당 건물은 저마다 정해진 자리에 지으면 선다', () => {
    const state = started();
    const C = specs.territory.castle;
    for (const cell of C.keepCells) {
      expect(isKeepCell(cell)).toBe(true);
      expect(castleBuildingAt(state, cell)).toBe('capital');
    }
    // 모든 마당 건물에 자리가 있고, 자리는 서로 다르며 내성·마당 밖이 아니다.
    const cells = yardIds().map((id) => castleCellOf(id));
    for (const cell of cells) {
      expect(cell).not.toBeNull();
      expect(isKeepCell(cell!)).toBe(false);
      expect(cell!).toBeLessThan(C.cols * C.rows);
    }
    expect(new Set(cells).size).toBe(cells.length);
    // 짓기 전에는 빈 터, 짓기 시작하면 자기 자리에 선다.
    const drillCell = castleCellOf('drill')!;
    expect(castleBuildingAt(state, drillCell)).toBeNull();
    state.buildings.find((b) => b.id === 'capital')!.level = 2;
    expect(startConstruction(state, 'drill')).toEqual({ ok: true, reason: null });
    syncCastleLayout(state);
    expect(castleBuildingAt(state, drillCell)).toBe('drill');
    // 자원 건물은 본성 마당에 없다(외부 영토 전용).
    for (const id of ['farm', 'lumberMill', 'quarry', 'ironworks']) expect(castleCellOf(id)).toBeNull();
  });

  it('성벽도 건물이다: 거점 레벨을 넘지 못하고, 올리면 본성 수비가 오른다', () => {
    const state = started();
    const capital = capitalIndex(state);
    // 숲·구릉 거점이면 지형 방어와 곱으로 겹치므로 성벽 몫만 보게 평지로 둔다.
    state.tiles[capital].terrain = 'plain';
    expect(canBuild(state, 'castleWall').reason).toBe('거점 Lv.2 필요');
    state.buildings.find((b) => b.id === 'capital')!.level = 2;
    expect(canBuild(state, 'castleWall').ok).toBe(true);
    const before = playerDefenseBonus(state, state.tiles[capital]);
    startConstruction(state, 'castleWall');
    advanceTime(state, 60);
    expect(playerDefenseBonus(state, state.tiles[capital])).toBeCloseTo(Math.min(0.8, before + 0.02), 5);
    state.buildings.find((b) => b.id === 'castleWall')!.level = 2;
    expect(canBuild(state, 'castleWall').reason).toBe('거점 Lv.3 필요');
  });

  it('건물 화면에서 바로 지은 건물도, 예전 세이브의 직접 고른 칸도 고정 자리로 간다', () => {
    const state = started();
    startConstruction(state, 'barracks');
    state.castle.cells = { barracks: 29, quarry: 0 };
    syncCastleLayout(state);
    expect(state.castle.cells).toEqual({ ...Object.fromEntries(Object.entries(state.castle.cells).filter(([id]) => id !== 'barracks')), barracks: castleCellOf('barracks') });
    expect(state.castle.cells.quarry).toBeUndefined();
  });
});

describe('세이브 호환', () => {
  it('예전(v5) 세이브는 이어받지 않는다', () => {
    const legacy = JSON.parse(JSON.stringify(started())) as Record<string, unknown>;
    legacy.version = 5;
    expect(migrate(legacy as unknown as GameState)).toBeNull();
  });

  it('진행 중인 행군·주둔·초소가 저장·불러오기 후에도 그대로 이어진다', async () => {
    const state = started();
    state.army[0].count = 10;
    const { end, enemy } = corridor(state, 9);
    buildOutpost(state, end, 1);
    ensureHolding(state, end).garrison.push({ soldierId: 'long_spear', level: 1, count: 2 });
    startAttackMarch(state, enemy);
    advanceSeconds(state, 45);
    const storage = new MemoryStorage();
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded.marches).toEqual(state.marches);
    expect(loaded.subSeconds).toBe(state.subSeconds);
    expect(loaded.holdings).toEqual(state.holdings);
    expect(deserializeState(serializeState(loaded))!.marches).toEqual(state.marches);
    advanceTime(loaded, 60);
    expect(loaded.marches.filter((m) => m.kind === 'attack')).toHaveLength(0);
  });
});

describe('외부 영토 — 자원 건물(농장·벌목장·채석장) · 생산 · 영토 레벨', () => {
  it('자원 건물은 초소와 별개로 종류가 맞는 자원지 칸에만 하나씩, 레벨은 자원지 레벨까지', () => {
    const state = started();
    expect(resourceBuildingIds()).toEqual(['farm', 'lumberMill', 'quarry']);
    expect(yardIds()).not.toContain('farm');
    expect(yardIds()).not.toContain('ironworks');
    const { end } = corridor(state, 10);
    expect(canBuildHolding(state, capitalIndex(state), 'farm').reason).toBe('본성이 아닌 내 영토에만 짓습니다');
    // 일반 땅에는 자원 건물을 못 짓는다
    state.tiles[end].plot = null;
    expect(canBuildHolding(state, end, 'farm').ok).toBe(false);
    // Lv.2 식량 자원지: 농장만, Lv.2 까지
    state.tiles[end].plot = { kind: 'crop', level: 2 } as typeof state.tiles[number]['plot'];
    expect(canBuildHolding(state, end, 'quarry').ok).toBe(false);
    expect(canBuildHolding(state, end, 'lumberMill').ok).toBe(false);
    state.resources.wood = 10_000;
    state.resources.stone = 10_000;
    const food = baseProduction(state).food;
    expect(startHoldingBuild(state, end, 'farm')).toEqual({ ok: true, reason: null });
    expect(holdingAt(state, end)?.buildings.find((b) => b.id === 'farm')?.cell).toBe(specs.territory.holding.layout.farm);
    advanceTime(state, 60);
    // 자원지만: 2×2 = 4, 농장 Lv.1: 10 + 10×1 = 20 → +16
    expect(baseProduction(state).food).toBeCloseTo(food + 16, 6);
    expect(startHoldingBuild(state, end, 'farm').ok).toBe(true);
    advanceTime(state, 60);
    expect(canBuildHolding(state, end, 'farm').reason).toBe('자원지 Lv.2 까지만 올립니다');
  });

  it('생산: 일반 영토 식량·목재·석재 각 +1, 자원지 Lv.L = 2L, 건물 최대(Lv.L)면 10 + 10L (Lv.1 20 ~ Lv.5 60)', () => {
    expect([1, 2, 3, 4, 5].map((l) => plotYield(l, 0))).toEqual([2, 4, 6, 8, 10]);
    expect([1, 2, 3, 4, 5].map((l) => plotYield(l, l))).toEqual([20, 30, 40, 50, 60]);
    expect(plotYield(5, 1)).toBe(20);
    const state = started();
    // 거점 2×2 는 따로 생산하지 않는다(기본 생산 120 으로 낸다). 거점 밖 일반 영토 1칸은 +1.
    const square = capitalTiles(state);
    expect(square).toHaveLength(4);
    for (const idx of square) expect(tileYield(state, idx)).toEqual({ food: 0, wood: 0, stone: 0, iron: 0 });
    const plain = state.tiles.find((t) => t.owner === null && !t.plot && isAdjacentToMe(state, t.index))!;
    plain.owner = state.playerId;
    expect(tileYield(state, plain.index)).toEqual({ food: 1, wood: 1, stone: 1, iron: 0 });
  });

  it('영토 레벨은 쉬움·입문·일반·어려움·지옥 5단계 × 세부 5단계(1~25)다', () => {
    const L = specs.territory.tileLevel;
    expect(L.maxLevel).toBe(L.tiers.length * L.subLevels);
    expect(L.tiers.map((x) => x.name)).toEqual(['쉬움', '입문', '일반', '어려움', '지옥']);
    expect(tileLevelLabel(1)).toBe('쉬움1');
    expect(tileLevelLabel(3)).toBe('쉬움3');
    expect(tileLevelLabel(5)).toBe('쉬움5');
    expect(tileLevelLabel(6)).toBe('입문1');
    expect(tileLevelLabel(13)).toBe('일반3');
    expect(tileLevelLabel(20)).toBe('어려움5');
    expect(tileLevelLabel(25)).toBe('지옥5');
    expect(tileLevelTier(21).tier.id).toBe('hell');
    // 레벨이 오를수록 토착 수비군이 늘고 병사 레벨·병종이 강해진다
    let prev = { count: 0, level: 0 };
    for (let lv = 2; lv <= L.maxLevel; lv += 1) {
      const count = Math.min(L.guards.maxSoldiers, Math.max(1, Math.round((lv - 1) * L.guards.soldiersPerLevel)));
      expect(count).toBeGreaterThanOrEqual(prev.count);
      expect(guardSoldierLevel(lv)).toBeGreaterThanOrEqual(prev.level);
      prev = { count, level: guardSoldierLevel(lv) };
    }
    expect(prev.count).toBeGreaterThan(5);
  });

  it('무작위 생성: 입문·일반이 가장 많고 어려움·지옥도 넉넉하며 쉬움이 가장 적다 · 거점 주변 4칸은 쉬움 · 멀수록 어렵다', () => {
    const L = specs.territory.tileLevel;
    for (const seed of [77, 5, 123]) {
      const state = started(seed);
      const cap = state.tiles[capitalIndex(state)];
      const tierCounts = new Array<number>(L.tiers.length).fill(0);
      const levelCounts = new Array<number>(L.maxLevel + 1).fill(0);
      const hardShare = (lo: number, hi: number) => {
        const band = state.tiles.filter((t) => {
          const d = Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y));
          return d >= lo && d < hi && !t.plot && !t.structure;
        });
        return band.filter((t) => tileLevel(state, t.index) > 2 * L.subLevels).length / band.length;
      };
      for (const t of state.tiles) {
        if (!passable(specs.map, t)) continue;
        const lv = tileLevel(state, t.index);
        const d = Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y));
        if (d <= L.safeRadius) expect(lv).toBeLessThanOrEqual(L.safeMaxLevel);
        levelCounts[lv] += 1;
        tierCounts[tileLevelTier(lv).tierIndex] += 1;
      }
      const [easy, novice, normal, hard, hell] = tierCounts;
      expect(Math.min(novice, normal)).toBeGreaterThan(Math.max(easy, hard, hell)); // 입문·일반 최다
      expect(Math.min(hard, hell)).toBeGreaterThan(easy); // 어려움·지옥 > 쉬움(쉬움이 가장 적다)
      expect(hard + hell).toBeGreaterThan((novice + normal) / 2); // 어려움·지옥도 넉넉하다
      for (let lv = 1; lv <= L.maxLevel; lv += 1) expect(levelCounts[lv]).toBeGreaterThan(0); // 쉬움1 … 지옥5 모두 나온다
      // 멀수록 일반 이상 땅의 비율이 늘어난다
      expect(hardShare(5, 15)).toBeLessThan(hardShare(25, 35));
      expect(hardShare(25, 35)).toBeLessThan(hardShare(60, 80));
    }
    // 단계 몫: 거점 주변은 쉬움만, 먼 곳은 입문·일반 최다
    expect(tileTierShares(L.safeRadius)[0]).toBe(1);
    const far = tileTierShares(200);
    expect(Math.min(far[1], far[2])).toBeGreaterThan(Math.max(far[0], far[3], far[4]));
    expect(far[0]).toBeLessThan(Math.min(far[3], far[4]));
    expect(tileLevelShares(200)).toHaveLength(L.maxLevel);
  });

  it('모든 무주지에 초소가 있고(쉬움 땅도), 초소 수비군을 이겨야 얻으며 지면 부대만 잃는다', () => {
    const state = started();
    const cap = state.tiles[capitalIndex(state)];
    const L = specs.territory.tileLevel;
    // 내 땅에 붙은 무주지를 어려운 땅으로 만든다(자원지 + 구조물, 거점에서 먼 것처럼 레벨을 본다)
    const target = state.tiles.find((t) => t.owner === null && !t.beast && Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y)) === 2 && isAdjacentToMe(state, t.index))!;
    const near = tileLevel(state, target.index);
    expect(near).toBeLessThanOrEqual(L.subLevels);
    // 멀리 있는 입문 이상 땅은 수비군이 지킨다
    const far = state.tiles.find(
      (t) => t.owner === null && !t.beast && Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y)) >= 40 && tileLevel(state, t.index) >= 2 * L.subLevels,
    )!;
    const farLv = tileLevel(state, far.index);
    expect(farLv).toBeGreaterThan(near);
    const g = tileGuards(state, far.index)!;
    expect(g.count).toBe(Math.min(L.guards.maxSoldiers, Math.max(1, Math.round((farLv - 1) * L.guards.soldiersPerLevel))));
    expect(g.level).toBe(guardSoldierLevel(farLv));
    // 대표 요청(2026-12-26): 쉬움 땅(거점 주변)도 초소가 지킨다. 초소 방어는 영토 레벨마다 다르다.
    expect(tileGuards(state, target.index)).not.toBeNull();
    expect(guardOutpostDefense(state, far.index)).toBeGreaterThan(guardOutpostDefense(state, target.index));
    // 수비군이 있는 먼 땅을 1기로 치면 진다(옆 칸을 내 땅으로 만들어 닿게 한다)
    const side = state.tiles.find((t) => t.y === far.y && Math.abs(t.x - far.x) === 1)!;
    side.owner = state.playerId;
    state.army = [{ ...state.army[0], count: 1, level: 1 }];
    const res = claimTile(state, far.index);
    expect(res.report).not.toBeNull();
    expect(res.claimed).toBe(false);
    expect(far.owner).toBeNull();
  });
});

function isAdjacentToMe(state: GameState, index: number): boolean {
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  return neighbors(index, mvpWidth, mvpHeight).some((nb) => state.tiles[nb].owner === state.playerId);
}
