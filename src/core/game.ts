import { specs } from '../spec';
import type { DifficultyDef, MapSpec } from '../spec/types';
import { generateMap, neighbors } from './mapgen';
import { mulberry32, rint, shuffle, type Rng } from './rng';
import { makeUnit, simulateBattle } from './battle';
import type {
  BattleReport,
  Faction,
  GameState,
  Resources,
  SquadUnit,
  Tile,
  LordSize,
} from './types';

export const STATE_VERSION = 1;
export const PLAYER_ID = 'player';

const AI_COLORS = ['#c0554a', '#a8763a', '#6b5ea8', '#3a8f7a', '#a83a78', '#4a6fc0'];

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
  const usable = tiles.filter((t) => passable(spec, t) && !t.structure && !t.beast);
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

  const startCandidates = pickStartCandidates(mapSpec, tiles, difficulty, rng);

  const forbidden = new Set<number>(startCandidates);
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
    },
  ];
  const tilesCopy = tiles.map((t) => ({ ...t }));
  let lordNo = 1;
  for (const plan of plans) {
    const range = specs.difficulty.aiLords[plan.size];
    const targetSize = rint(rng, range.tiles[0], range.tiles[1]);
    let capital = -1;
    for (const candidate of pool) {
      if (forbidden.has(candidate)) continue;
      // 기존 영지·후보와 최소 간격 확보
      const tooClose = [...forbidden].some((f) => distance(tilesCopy, f, candidate) < 2);
      if (!tooClose) {
        capital = candidate;
        break;
      }
    }
    if (capital < 0) continue;
    const id = `ai:${lordNo}`;
    const territory = growTerritory(mapSpec, tilesCopy, capital, targetSize, forbidden);
    if (territory.length === 0) continue;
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
    rewardPoint: (mapSpec.economy.startResources.rewardPoint ?? 0) + difficulty.playerBonus.rewardPoint,
  };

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
    army: [{ soldierId: 'long_spear', level: 1, count: difficulty.playerBonus.startSoldiers }],
    selectedTile: null,
    log: [{ at: 0, text: `${difficulty.name} 난이도로 새 대전을 시작했습니다. 시작 거점을 고르세요.`, kind: 'info' }],
    lastReport: null,
    difficulty,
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
  rewardCost: number;
}

/** 영토 확장 가능 여부. 인접·통행 가능·무주(無主) 땅만 점령할 수 있다. */
export function canClaim(state: GameState, index: number, mapSpec: MapSpec = specs.map): ClaimCheck {
  const tile = state.tiles[index];
  const foodCost = claimFoodCost(tile, mapSpec);
  const rewardCost = mapSpec.capture.rewardPointCostPerTile;
  if (!tile) return { ok: false, reason: '없는 타일', foodCost, rewardCost };
  if (!passable(mapSpec, tile)) return { ok: false, reason: '지나갈 수 없는 지형', foodCost, rewardCost };
  if (tile.owner === state.playerId) return { ok: false, reason: '이미 내 영지', foodCost, rewardCost };
  if (tile.owner !== null) return { ok: false, reason: '다른 세력의 영지', foodCost, rewardCost };
  if (!isAdjacentToFaction(state, index)) return { ok: false, reason: '내 영지와 맞닿아 있지 않음', foodCost, rewardCost };
  if (state.resources.food < foodCost) return { ok: false, reason: '식량 부족', foodCost, rewardCost };
  if (state.resources.rewardPoint < rewardCost) return { ok: false, reason: '보상 포인트 부족', foodCost, rewardCost };
  return { ok: true, reason: null, foodCost, rewardCost };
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
  state.tiles[index].owner = state.playerId;
  state.tiles[index].protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  state.phase = 'playing';
  state.log.push({ at: state.clockMinutes, text: `거점을 세웠습니다 (${state.tiles[index].x}, ${state.tiles[index].y}).`, kind: 'capture' });
  return state;
}

/** 인접 타일 점령: 야수가 있으면 오토배틀을 먼저 치른다. */
export function claimTile(state: GameState, index: number, seed = state.seed): { state: GameState; report: BattleReport | null; claimed: boolean } {
  const check = canClaim(state, index);
  if (!check.ok) {
    state.log.push({ at: state.clockMinutes, text: `점령 실패: ${check.reason}`, kind: 'error' });
    return { state, report: null, claimed: false };
  }
  const tile = state.tiles[index];
  let report: BattleReport | null = null;

  if (tile.beast) {
    const beastName = tile.beast.name;
    const attackers = expandArmy(state.army, 'attacker');
    const defenders = [
      makeUnit('long_spear', 1, 'defender', `beast:${tile.index}`),
    ].map((u) => ({
      ...u,
      name: tile.beast ? tile.beast.name : u.name,
      hp: tile.beast ? tile.beast.hp : u.hp,
      hpMax: tile.beast ? tile.beast.hp : u.hpMax,
      atk: tile.beast ? tile.beast.atk : u.atk,
      attackSpeed: 2,
      rage: null,
      rageMax: null,
    }));
    report = simulateBattle(attackers, defenders, specs.battle, mulberry32(seed + index));
    state.lastReport = report;
    // 아군 손실 반영
    applyLosses(state, report.attackerLosses);
    if (!report.won) {
      state.log.push({ at: state.clockMinutes, text: `${tile.beast.name}에게 패배했습니다. 부대를 재정비하세요.`, kind: 'battle' });
      return { state, report, claimed: false };
    }
    tile.beast = null;
    state.log.push({ at: state.clockMinutes, text: `${beastName}를 몰아냈습니다.`, kind: 'battle' });
  }

  state.resources.food -= check.foodCost;
  state.resources.rewardPoint -= check.rewardCost;
  tile.owner = state.playerId;
  tile.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  state.log.push({
    at: state.clockMinutes,
    text: `${tile.plot ? plotName(tile) : '땅'} 점령 (${tile.x}, ${tile.y})`,
    kind: 'capture',
  });
  return { state, report, claimed: true };
}

function plotName(tile: Tile): string {
  const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
  return def ? `${def.name} Lv.${tile.plot?.level}` : '땅';
}

function expandArmy(army: SquadUnit[], side: 'attacker' | 'defender') {
  const units = [];
  for (const squad of army) {
    for (let i = 0; i < squad.count; i += 1) {
      units.push(makeUnit(squad.soldierId, squad.level, side, `${squad.soldierId}-${i}`));
    }
  }
  return units;
}

function applyLosses(state: GameState, losses: number): void {
  let remaining = losses;
  state.army = state.army
    .map((squad) => {
      if (remaining <= 0) return squad;
      const take = Math.min(squad.count, remaining);
      remaining -= take;
      return { ...squad, count: squad.count - take };
    })
    .filter((squad) => squad.count > 0);
}

export function storageCap(mapSpec: MapSpec = specs.map): number {
  return mapSpec.economy.storage.baseCap + mapSpec.economy.storage.capPerBuildingLevel * 1;
}

export interface ProductionRates {
  food: number;
  wood: number;
  stone: number;
  iron: number;
}

/** 점령한 자원지의 시간당 생산량(HUD 진행바의 `현재량 +/h` 표시용). 수치는 스펙에서만 온다. */
export function hourlyProduction(state: GameState, mapSpec: MapSpec = specs.map): ProductionRates {
  const rates: ProductionRates = { food: 0, wood: 0, stone: 0, iron: 0 };
  for (const tile of ownedTiles(state)) {
    if (!tile.plot) continue;
    const def = mapSpec.plots.find((p) => p.id === tile.plot?.kind);
    if (!def) continue;
    const scale = mapSpec.plotLevelScale[String(tile.plot.level)] ?? 1;
    const key = def.resource as keyof ProductionRates;
    if (!(key in rates)) continue;
    rates[key] += def.yieldPerHour * scale;
  }
  return rates;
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

/** 시간 경과: 자원 생산 → 식량 소비 → AI 성장. */
export function advanceTime(state: GameState, minutes: number, mapSpec: MapSpec = specs.map): GameState {
  const cap = storageCap(mapSpec);
  const rates = hourlyProduction(state, mapSpec);
  const hours = minutes / 60;
  const upkeep = armyUpkeepPerHour(state) * hours;
  state.resources.food = Math.min(cap, state.resources.food + rates.food * hours - upkeep);
  state.resources.wood = Math.min(cap, state.resources.wood + rates.wood * hours);
  state.resources.stone = Math.min(cap, state.resources.stone + rates.stone * hours);
  state.resources.iron = Math.min(cap, state.resources.iron + rates.iron * hours);
  if (state.resources.food < 0) state.resources.food = 0;
  state.clockMinutes += minutes;

  aiExpand(state, minutes, mapSpec);
  return state;
}

export function armyUpkeepPerHour(state: GameState): number {
  return state.army.reduce((sum, squad) => {
    const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
    const upkeep = soldier?.stats.foodUpkeep ?? 2;
    return sum + upkeep * squad.count;
  }, 0);
}

/** AI 세력은 시간이 지나면 인접 무주지로 조금씩 자란다(공격성·성장 배율 반영). */
export function aiExpand(state: GameState, minutes: number, mapSpec: MapSpec = specs.map): void {
  const width = mapSpec.grid.mvpWidth;
  const height = mapSpec.grid.mvpHeight;
  for (const faction of state.factions.filter((f) => f.kind === 'ai')) {
    const gain = (faction.growthPerHour * (minutes / 60)) * (0.5 + faction.aggression);
    if (gain < 1) continue;
    const claimCount = Math.floor(gain);
    for (let n = 0; n < claimCount; n += 1) {
      const frontier: number[] = [];
      for (const tile of state.tiles) {
        if (tile.owner !== faction.id) continue;
        for (const nb of neighbors(tile.index, width, height)) {
          const t = state.tiles[nb];
          if (t.owner === null && t.beast === null && passable(mapSpec, t)) frontier.push(nb);
        }
      }
      if (frontier.length === 0) break;
      const target = frontier[(state.clockMinutes + n) % frontier.length];
      state.tiles[target].owner = faction.id;
    }
  }
}

export function factionTerritoryCount(state: GameState, factionId: string): number {
  return state.tiles.filter((t) => t.owner === factionId).length;
}
