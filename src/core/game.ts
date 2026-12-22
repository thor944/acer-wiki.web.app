import { specs } from '../spec';
import type { DifficultyDef, MapSpec } from '../spec/types';
import { generateMap, neighbors } from './mapgen';
import { mulberry32, shuffle, type Rng } from './rng';
import { addBeastRewards, resolveBattle } from './combat';
import { aiTick, emptyInvasionState } from './ai';
import { assignAlliances, ensureMinRuins, initVictoryState, victoryTick } from './victory';
import {
  armyUpkeepPerHour,
  completeBuilds,
  completePolicies,
  completeRecruits,
  completeTrainings,
  hourlyProduction,
  storageCapFor,
} from './management';
import { completeHoldingBuilds, emptyCastle, startSquare, syncCastleLayout, tileGuards, tileLevel, tileLevelLabel } from './territory';
import { armyAway, resolveMarches } from './march';
import { grantCaptureChest, harvestChests } from './treasure';
import { aiInterval } from './pace';
import type {
  BattleReport,
  ChestResult,
  Faction,
  GameState,
  Resources,
  Tile,
  LordSize,
} from './types';

export const STATE_VERSION = 6;
export const PLAYER_ID = 'player';

const AI_COLORS = [
  '#c0554a', '#a8763a', '#6b5ea8', '#3a8f7a', '#a83a78', '#4a6fc0',
  '#8a9a2e', '#c07a2e', '#2e8ab0', '#7a4a2e', '#b03a5a', '#4e7a4e',
];

export function passable(spec: MapSpec, tile: Tile): boolean {
  const t = spec.terrain.find((x) => x.id === tile.terrain);
  return !!t && t.passable;
}

function distance(tiles: Tile[], a: number, b: number): number {
  return Math.abs(tiles[a].x - tiles[b].x) + Math.abs(tiles[a].y - tiles[b].y);
}

/** 시작 후보: 넓게 흩어진 통행 가능 타일. 난이도가 높을수록 후보가 줄어든다. */
export function pickStartCandidates(
  spec: MapSpec,
  tiles: Tile[],
  difficulty: DifficultyDef,
  rng: Rng,
): number[] {
  const width = spec.grid.mvpWidth;
  // v6: 시작 영지(2×2 정사각형)를 놓을 수 있는 칸을 우선한다.
  const free = tiles.filter((t) => passable(spec, t) && !t.structure && !t.beast);
  const squareOk = free.filter((t) => startSquare(spec, tiles, t.index) !== null);
  const usable = squareOk.length >= difficulty.startCandidates ? squareOk : free;
  const plotsFirst = usable.filter((t) => t.plot !== null);
  const pool = shuffle(rng, plotsFirst.length >= difficulty.startCandidates * 3 ? plotsFirst : usable);
  const minGap = Math.max(3, Math.floor(Math.min(width, spec.grid.mvpHeight) / 6));
  const chosen: number[] = [];
  for (const tile of pool) {
    if (chosen.every((c) => distance(tiles, c, tile.index) >= minGap)) chosen.push(tile.index);
    if (chosen.length >= difficulty.startCandidates) break;
  }
  // 간격 조건 때문에 모자라면 조건을 풀어 채운다.
  for (const tile of pool) {
    if (chosen.length >= difficulty.startCandidates) break;
    if (!chosen.includes(tile.index)) chosen.push(tile.index);
  }
  return chosen;
}

interface LordPlan {
  size: LordSize;
  index: number;
}

/** 소형·중형·대형 AI 영지를 만든다. 각 영지는 자기 수도에서 BFS 로 자란 연결 영토다. */
export function growTerritory(
  spec: MapSpec,
  tiles: Tile[],
  capital: number,
  targetSize: number,
  forbidden: Set<number>,
): number[] {
  const width = spec.grid.mvpWidth;
  const height = spec.grid.mvpHeight;
  const owned: number[] = [];
  const seen = new Set<number>([capital]);
  const queue: number[] = [capital];
  while (queue.length > 0 && owned.length < targetSize) {
    const cur = queue.shift() as number;
    if (forbidden.has(cur)) continue;
    if (!passable(spec, tiles[cur])) continue;
    owned.push(cur);
    const nbs = neighbors(cur, width, height);
    for (const nb of nbs) {
      if (!seen.has(nb)) {
        seen.add(nb);
        queue.push(nb);
      }
    }
  }
  return owned;
}

/**
 * AI 세력의 시작 거점과 2×2 정사각형 영지를 고른다.
 * 1순위: 정사각형 전체가 다른 영지·시작 후보와 맞닿지 않는 자리(맨해튼 거리 2 이상).
 * 2순위: 맞닿아도 겹치지만 않는 자리. 정사각형을 놓을 데가 없으면 거점에서 BFS 로 4칸을 키운다.
 */
export function placeAiStart(
  spec: MapSpec,
  tiles: Tile[],
  pool: number[],
  forbidden: Set<number>,
): { capital: number; territory: number[] } | null {
  const size = specs.territory.start.squareSize;
  const blocked = [...forbidden];
  const clear = (idx: number) => !forbidden.has(idx) && blocked.every((f) => distance(tiles, f, idx) >= 2);
  const usable = (sq: number[] | null): sq is number[] => !!sq && sq.every((idx) => !forbidden.has(idx));
  for (const candidate of pool) {
    if (!clear(candidate)) continue;
    const square = startSquare(spec, tiles, candidate, size);
    if (usable(square) && square.every(clear)) return { capital: candidate, territory: square };
  }
  for (const candidate of pool) {
    if (forbidden.has(candidate)) continue;
    const square = startSquare(spec, tiles, candidate, size);
    if (usable(square)) return { capital: candidate, territory: square };
  }
  for (const candidate of pool) {
    if (!clear(candidate)) continue;
    const territory = growTerritory(spec, tiles, candidate, size * size, forbidden);
    if (territory.length > 0) return { capital: candidate, territory };
  }
  return null;
}

export function createGame(
  difficultyId: string,
  seed: number,
  mapSpec: MapSpec = specs.map,
  difficultyList: DifficultyDef[] = specs.difficulty.difficulties,
): GameState {
  const difficulty = difficultyList.find((d) => d.id === difficultyId);
  if (!difficulty) throw new Error(`unknown difficulty: ${difficultyId}`);
  const rng = mulberry32(seed);
  const width = mapSpec.grid.mvpWidth;
  const height = mapSpec.grid.mvpHeight;
  const beastNames = specs.monsters.monsters.map((m) => m.name);
  const tiles = generateMap(mapSpec, { width, height, seed, beastNames });
  // M5: 유적(고도 터)이 너무 적으면 빈 평지에 더 세운다(승리 조건이 성립하도록).
  ensureMinRuins(tiles, seed, new Set());

  const startCandidates = pickStartCandidates(mapSpec, tiles, difficulty, rng);

  // 시작 후보와 그 정사각형 영지는 AI 영지가 차지하지 않는다.
  const forbidden = new Set<number>(startCandidates);
  for (const candidate of startCandidates) for (const idx of startSquare(mapSpec, tiles, candidate) ?? []) forbidden.add(idx);
  const pool = shuffle(
    rng,
    tiles.filter((t) => passable(mapSpec, t) && !t.structure && !t.beast && t.plot === null).map((t) => t.index),
  );

  const plans: LordPlan[] = [];
  (['small', 'medium', 'large'] as LordSize[]).forEach((size) => {
    const count = difficulty.aiLordCount[size];
    for (let i = 0; i < count; i += 1) plans.push({ size, index: i });
  });

  const factions: Faction[] = [
    {
      id: PLAYER_ID,
      name: '플레이어',
      kind: 'player',
      size: 'player',
      capital: -1,
      aggression: 1,
      growthPerHour: 1,
      hpMul: 1,
      atkMul: 1,
      color: '#4f9dde',
      troops: 0,
      food: 0,
      truceUntil: 0,
      nextInvasionAt: 0,
      nextSkirmishAt: 0,
    },
  ];
  const tilesCopy = tiles.map((t) => ({ ...t }));
  let lordNo = 1;
  for (const plan of plans) {
    const range = specs.difficulty.aiLords[plan.size];
    // 다른 세력도 플레이어처럼 거점을 한 모서리로 하는 2×2(4칸) 정사각형 영지로 시작한다.
    const placed = placeAiStart(mapSpec, tilesCopy, pool, forbidden);
    if (!placed) continue;
    const { capital, territory } = placed;
    const id = `ai:${lordNo}`;
    for (const idx of territory) {
      tilesCopy[idx].owner = id;
      forbidden.add(idx);
    }
    forbidden.add(capital);
    factions.push({
      id,
      name: `세력 ${lordNo}`,
      kind: 'ai',
      size: plan.size,
      capital,
      aggression: difficulty.aiAggression,
      growthPerHour: difficulty.aiGrowthPerHour,
      hpMul: range.hpMul,
      atkMul: range.atkMul,
      color: AI_COLORS[(lordNo - 1) % AI_COLORS.length],
      // M3: 자기 영지 규모만큼 병력을 들고 시작하고, 난이도별 첫 침공 시각을 잡는다.
      troops: Math.round(territory.length * specs.invasion.growth.troopCapPerTile * 0.4),
      food: specs.invasion.growth.expansionFoodCost * 2,
      truceUntil: 0,
      nextInvasionAt: aiInterval(specs.invasion.invasion.firstInvasionMinutes) + lordNo * 10,
      nextSkirmishAt: aiInterval(specs.invasion.invasion.aiVsAiDelayMinutes) + lordNo * 15,
    });
    lordNo += 1;
  }

  const startResources: Resources = {
    food: mapSpec.economy.startResources.food ?? 0,
    wood: mapSpec.economy.startResources.wood ?? 0,
    stone: mapSpec.economy.startResources.stone ?? 0,
    iron: mapSpec.economy.startResources.iron ?? 0,
    ingot: mapSpec.economy.startResources.ingot ?? 0,
    coin: mapSpec.economy.startResources.coin ?? 0,
    scroll: mapSpec.economy.startResources.scroll ?? 0,
    levelUp: mapSpec.economy.startResources.levelUp ?? 0,
    fixer: mapSpec.economy.startResources.fixer ?? 0,
  };

  // M5: 대형 세력 = 맹주, 나머지는 가장 가까운 맹주의 연맹원
  assignAlliances(factions, tilesCopy);

  return {
    version: STATE_VERSION,
    seed,
    difficultyId,
    mapSpec: { grid: mapSpec.grid },
    tiles: tilesCopy,
    factions,
    playerId: PLAYER_ID,
    resources: startResources,
    clockMinutes: 0,
    phase: 'choose-start',
    startCandidates,
    // 위키 확인: 게임 시작 시 장창 2마리를 준다.
    army: [{ soldierId: 'long_spear', level: 1, count: difficulty.playerBonus.startSoldiers, heroId: null, equipmentIds: [] }],
    reserve: [],
    // 거점은 시작과 함께 Lv.1 로 서 있고, 나머지 건물은 미건설(0)이다.
    buildings: specs.map.buildings.map((b) => ({ id: b.id, level: b.id === 'capital' ? 1 : 0, buildEndsAt: null })),
    recruits: [],
    trainings: [],
    heroes: [],
    equipment: [],
    policies: [],
    selectedTile: null,
    log: [{ at: 0, text: `${difficulty.name} 난이도로 새 대전을 시작했습니다. 시작 거점을 고르세요.`, kind: 'info' }],
    lastReport: null,
    difficulty,
    invasion: emptyInvasionState(),
    freebies: { craft: 0, recruit: 0, train: 0 },
    victory: initVictoryState(tilesCopy),
    subSeconds: 0,
    castle: emptyCastle(),
    holdings: [],
    marches: [],
    marchLog: [],
    marchSeq: 1,
    armyAt: null,
    chests: [],
    chestSeq: 1,
    battleLog: [],
    battleSeq: 1,
  };
}

export function playerFaction(state: GameState): Faction {
  const f = state.factions.find((x) => x.id === state.playerId);
  if (!f) throw new Error('player faction missing');
  return f;
}

export function ownedTiles(state: GameState, factionId = state.playerId): Tile[] {
  return state.tiles.filter((t) => t.owner === factionId);
}

export function isAdjacentToFaction(state: GameState, index: number, factionId = state.playerId): boolean {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  return neighbors(index, width, height).some((nb) => state.tiles[nb].owner === factionId);
}

export interface ClaimCheck {
  ok: boolean;
  reason: string | null;
  foodCost: number;
}

/** 영토 확장 가능 여부. 인접·통행 가능·무주(無主) 땅만 점령할 수 있다. */
export function canClaim(state: GameState, index: number, mapSpec: MapSpec = specs.map): ClaimCheck {
  const tile = state.tiles[index];
  const foodCost = tile ? claimFoodCost(tile, mapSpec) + (tileLevel(state, index) - 1) * specs.territory.tileLevel.claimFoodPerLevel : 0;
  if (!tile) return { ok: false, reason: '없는 타일', foodCost };
  if (!passable(mapSpec, tile)) return { ok: false, reason: '지나갈 수 없는 지형', foodCost };
  if (tile.owner === state.playerId) return { ok: false, reason: '이미 내 영지', foodCost };
  if (tile.owner !== null) return { ok: false, reason: '다른 세력의 영지', foodCost };
  if (!isAdjacentToFaction(state, index)) return { ok: false, reason: '내 영지와 맞닿아 있지 않음', foodCost };
  if (state.resources.food < foodCost) return { ok: false, reason: '식량 부족', foodCost };
  return { ok: true, reason: null, foodCost };
}

export function claimFoodCost(tile: Tile, mapSpec: MapSpec = specs.map): number {
  const cost = mapSpec.economy.claimCost;
  const plotLevel = tile.plot ? tile.plot.level : 0;
  return cost.foodPerTile + plotLevel * cost.foodPerPlotLevel + (tile.structure ? cost.foodPerStructure : 0);
}

export function chooseStart(state: GameState, index: number): GameState {
  if (state.phase !== 'choose-start') throw new Error('이미 시작했습니다');
  if (!state.startCandidates.includes(index)) throw new Error('시작 후보가 아닙니다');
  const faction = playerFaction(state);
  faction.capital = index;
  // v6: 거점을 한 모서리로 하는 2×2(4칸) 정사각형 영지로 시작한다. 놓을 수 없으면 거점 1칸.
  const square = startSquare({ ...specs.map, grid: state.mapSpec.grid }, state.tiles, index) ?? [index];
  for (const idx of square) {
    state.tiles[idx].owner = state.playerId;
    state.tiles[idx].protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  }
  state.phase = 'playing';
  state.log.push({
    at: state.clockMinutes,
    text: `거점을 세웠습니다 (${state.tiles[index].x}, ${state.tiles[index].y}) — 시작 영지 ${square.length}칸.`,
    kind: 'capture',
  });
  return state;
}

export interface ClaimResult {
  state: GameState;
  report: BattleReport | null;
  claimed: boolean;
  /** 점령하면 받는 보물상자 */
  chest?: ChestResult | null;
}

/** 인접 타일 점령: 야수·토착 수비군이 있으면 오토배틀을 먼저 치르고, 점령하면 보물상자를 받는다. */
export function claimTile(state: GameState, index: number, seed = state.seed): ClaimResult {
  const check = canClaim(state, index);
  if (!check.ok) {
    state.log.push({ at: state.clockMinutes, text: `점령 실패: ${check.reason}`, kind: 'error' });
    return { state, report: null, claimed: false };
  }
  const tile = state.tiles[index];
  let report: BattleReport | null = null;

  // 영토 레벨 2 이상 무주지는 토착 수비군을 이겨야 얻는다.
  const guards = tileGuards(state, index);
  if (guards) {
    if (armyAway(state)) {
      state.log.push({ at: state.clockMinutes, text: '부대가 행군 중이라 수비군과 싸울 수 없습니다.', kind: 'error' });
      return { state, report: null, claimed: false };
    }
    if (state.army.length === 0) {
      state.log.push({ at: state.clockMinutes, text: `${tileLevelLabel(tileLevel(state, index))} 땅은 수비군 ${guards.count}기가 지킵니다. 출전 부대가 필요합니다.`, kind: 'error' });
      return { state, report: null, claimed: false };
    }
    report = resolveBattle(state, tile, seed);
    if (!report.won) {
      state.log.push({ at: state.clockMinutes, text: `${tileLevelLabel(tileLevel(state, index))} 땅의 수비군에게 패배했습니다.`, kind: 'battle' });
      return { state, report, claimed: false };
    }
    if (state.victory) state.victory.battlesWon += 1;
  }

  if (tile.beast) {
    const beastName = tile.beast.name;
    if (armyAway(state)) {
      state.log.push({ at: state.clockMinutes, text: '부대가 행군 중이라 야수와 싸울 수 없습니다.', kind: 'error' });
      return { state, report: null, claimed: false };
    }
    if (state.army.length === 0) {
      state.log.push({ at: state.clockMinutes, text: '출전 부대가 없어 야수와 싸울 수 없습니다.', kind: 'error' });
      return { state, report: null, claimed: false };
    }
    report = resolveBattle(state, tile, seed);
    if (!report.won) {
      state.log.push({ at: state.clockMinutes, text: `${beastName}에게 패배했습니다. 부대를 재정비하세요.`, kind: 'battle' });
      return { state, report, claimed: false };
    }
    report.rewards = addBeastRewards(state);
    tile.beast = null;
    state.log.push({ at: state.clockMinutes, text: `${beastName}를 몰아냈습니다.`, kind: 'battle' });
  }

  state.resources.food -= check.foodCost;
  tile.owner = state.playerId;
  tile.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  if (report) report.captured = true;
  state.log.push({
    at: state.clockMinutes,
    text: `${tile.plot ? plotName(tile) : '땅'} 점령 (${tile.x}, ${tile.y})`,
    kind: 'capture',
  });
  const chest = grantCaptureChest(state, index);
  if (report && chest) report.chest = chest;
  return { state, report, claimed: true, chest };
}

function plotName(tile: Tile): string {
  const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
  return def ? `${def.name} Lv.${tile.plot?.level}` : '땅';
}

/** 점령한 자원지 수(레벨별). HUD 목표 표시에 쓴다. */
export function plotCounts(state: GameState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const tile of ownedTiles(state)) {
    if (!tile.plot) continue;
    out[tile.plot.kind] = (out[tile.plot.kind] ?? 0) + 1;
  }
  return out;
}
/** 레벨 0 기준 저장 상한(건물 레벨별 상한은 `management.storageCapFor`). */
export function storageCap(mapSpec: MapSpec = specs.map): number {
  return mapSpec.economy.storage.baseCap;
}

export type ProductionRates = import('./management').ProductionRates;

/** 점령한 자원지의 시간당 생산량(정책 보정 포함). 수치는 스펙에서만 온다. */
export function hourlyProductionOf(state: GameState): ProductionRates {
  return hourlyProduction(state);
}

export { hourlyProduction, armyUpkeepPerHour };

/** 시간 경과: 건설·모집·정책 완료 → 자원 생산 → 식량 소비 → AI 성장. */
export function advanceTime(state: GameState, minutes: number, _mapSpec: MapSpec = specs.map): GameState {
  completeBuilds(state);
  completeRecruits(state);
  completeTrainings(state);
  completePolicies(state);

  const rates = hourlyProduction(state);
  const hours = minutes / 60;
  const upkeep = armyUpkeepPerHour(state) * hours;
  const cap = (resource: string) => storageCapFor(state, resource);
  state.resources.food = Math.min(cap('food'), state.resources.food + rates.food * hours - upkeep);
  state.resources.wood = Math.min(cap('wood'), state.resources.wood + rates.wood * hours);
  state.resources.stone = Math.min(cap('stone'), state.resources.stone + rates.stone * hours);
  state.resources.iron = Math.min(cap('iron'), state.resources.iron + rates.iron * hours);
  if (state.resources.food < 0) state.resources.food = 0;
  // 자원지 정기 수확: 매 수확 시각마다 확률로 보물상자(저장 상한 적용)
  if (state.phase === 'playing') harvestChests(state, state.clockMinutes, state.clockMinutes + minutes, cap);
  state.clockMinutes += minutes;

  // 시간이 흐르는 동안 끝난 건설·모집·정책도 반영한다(긴 턴에서도 완공이 밀리지 않게).
  completeBuilds(state);
  completeRecruits(state);
  completeTrainings(state);
  completePolicies(state);
  completeHoldingBuilds(state);
  syncCastleLayout(state);
  // v6: 이 시간 동안 도착한 행군(공격 → 전투 → 귀환)을 처리한다.
  resolveMarches(state);

  aiTick(state, minutes);
  victoryTick(state, minutes);
  return state;
}

/**
 * v6: 초 단위로 시간을 보낸다(행군 실시간 진행). 1분이 차면 advanceTime 으로 넘기고,
 * 그 전에는 행군 도착만 확인한다.
 */
export function advanceSeconds(state: GameState, seconds: number): GameState {
  if (seconds <= 0) return state;
  const total = (state.subSeconds ?? 0) + seconds;
  const whole = Math.floor(total / 60);
  state.subSeconds = total - whole * 60;
  if (whole > 0) advanceTime(state, whole);
  else resolveMarches(state);
  return state;
}

export { aiTick };

export function factionTerritoryCount(state: GameState, factionId: string): number {
  return state.tiles.filter((t) => t.owner === factionId).length;
}
