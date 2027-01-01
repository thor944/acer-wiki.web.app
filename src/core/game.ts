import { wheelStorageCap } from './wheel';
import { specs } from '../spec';
import type { DifficultyDef, MapSpec } from '../spec/types';
import { beastFor, generateMap, landMixBeast, landMixCounts, landMixOf, neighbors, plotBeastNames } from './mapgen';
import { mulberry32, pick, shuffle, type Rng } from './rng';
import { addBeastRewards, resolveBattle } from './combat';
import { aiTick, emptyInvasionState } from './ai';
import { assignAlliances, ensureMinRuins, initVictoryState, victoryTick } from './victory';
import {
  armyUpkeepPerHour,
  completeBuilds,
  completeRecruits,
  completeTrainings,
  hourlyProduction,
  storageCapFor,
  policyValueByKind,
} from './management';
import { completeHoldingBuilds, emptyCastle, startSquare, syncCastleLayout, tileGuards, tileLevel, tileLevelLabel } from './territory';
import { resolveMarches } from './march';
import { hitLandHp, landGarrisonSeconds } from './lands';
import { fightingSquads } from './squads';
import { pruneJointAttacks } from './joint-attack';
import { grantCaptureChest, harvestChests } from './treasure';
import { policyExtrasTick, primePolicyExtras } from './policy-extras';
import { aiInterval } from './pace';
import { completeHeals, emptyHospital } from './hospital';
import { completePolicyResearch } from './policy-research';
import { emptyGovernance } from './governance';
import { diplomacyTick, ensureDiplomacy } from './embassy';
import { awardMerit, meritSourceForTile, politicsTick } from './politics';
import { rebellionTick, settleCivilWar } from './rebellion';
import { treatyTick } from './marriage';
import { emptyMarket } from './market';
import type {
  BattleReport,
  ChestResult,
  Faction,
  GameState,
  Resources,
  Tile,
  LordSize,
} from './types';
import { econ, econInt, econPrice } from './economy';

/**
 * 세이브 형식 버전. v7: 마구간·공방·연구소를 없애고 군영 통합 모집·거점 내정 정책만 남긴 판.
 * 올릴 때는 save.ts `SAVE_MIGRATIONS` 에 이전 버전 → 새 버전 단계를 더한다. 사슬로 옮길 수 없는 세이브는
 * 이어받지 않고 `save:backup` 으로 옮긴다(save.ts loadGame).
 */
export const STATE_VERSION = 7;
export const PLAYER_ID = 'player';

const AI_COLORS = [
  '#c0554a', '#a8763a', '#6b5ea8', '#3a8f7a', '#a83a78', '#4a6fc0',
  '#8a9a2e', '#c07a2e', '#2e8ab0', '#7a4a2e', '#b03a5a', '#4e7a4e',
];

function hslHex(h: number, sat: number, light: number): string {
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * n 번째(1부터) AI 세력 색. 앞 12개는 고정 팔레트, 그 뒤는 황금각으로 색상을 돌리며
 * 채도·밝기를 단계별로 바꿔 서로 다른 색을 만든다. 플레이어 파랑(색상 190~225°)은 피한다.
 */
export function aiColor(n: number): string {
  if (n <= AI_COLORS.length) return AI_COLORS[n - 1];
  const k = n - AI_COLORS.length - 1;
  let hue = (k * 137.508 + 17) % 360;
  if (hue >= 190 && hue <= 225) hue = (hue + 40) % 360;
  const band = k % 3;
  const sat = [0.5, 0.42, 0.58][band];
  const light = [0.46, 0.36, 0.56][Math.floor(k / 3) % 3];
  return hslHex(hue, sat, light);
}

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
  const squareOk = free.filter((t) => startSquare(spec, tiles, t.index, undefined, true) !== null);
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

/** 정사각형 영지의 테두리 상자 */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function boxOf(tiles: Tile[], indices: number[]): Box {
  const xs = indices.map((i) => tiles[i].x);
  const ys = indices.map((i) => tiles[i].y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** 두 상자 사이 체비쇼프 거리(맞닿으면 1, 겹치면 0). */
export function boxGap(a: Box, b: Box): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.max(dx, dy);
}

/**
 * AI 세력의 시작 거점과 2×2 정사각형 영지를 고른다. 플레이어와 같은 규칙:
 * 정사각형 둘레에 큰 그림(산·소굴·구조물)이 없고, 다른 세력(`placed`: 시작 후보 포함)과
 * `start.minFactionGap` 칸 이상 떨어진 자리. 자리가 모자라면 간격을 줄여 가며 찾고,
 * 그래도 없으면 둘레 조건을 푼다. 4칸보다 작게 잡지는 않는다.
 */
export function placeAiStart(
  spec: MapSpec,
  tiles: Tile[],
  pool: number[],
  placed: Box[],
): { capital: number; territory: number[] } | null {
  const size = specs.territory.start.squareSize;
  const want = specs.territory.start.minFactionGap ?? 2;
  const gaps = [...new Set([want, Math.ceil(want / 2), 2])].filter((g) => g <= want);
  for (const strict of [true, false]) {
    for (const gap of gaps) {
      for (const candidate of pool) {
        const tile = tiles[candidate];
        // 거점 칸만으로 먼저 거른다(정사각형은 거점에서 size-1 칸 안).
        const near = { x0: tile.x, y0: tile.y, x1: tile.x, y1: tile.y };
        if (placed.some((b) => boxGap(near, b) < gap)) continue;
        const square = startSquare(spec, tiles, candidate, size, strict);
        if (!square || square.length !== size * size) continue;
        const box = boxOf(tiles, square);
        if (placed.some((b) => boxGap(box, b) < gap)) continue;
        return { capital: candidate, territory: square };
      }
    }
  }
  return null;
}

/**
 * Lv.4~5 자원지: 플레이어 시작 후보 정사각형에서 충분히 먼 식량·목재·석재 자원지를
 * 시드 고정 확률로 올린다(map.json highPlots). 야수가 있으면 새 레벨에 맞춰 강해진다.
 * 올린 자원지 수를 레벨별로 돌려준다.
 */
export function upgradeHighPlots(spec: MapSpec, tiles: Tile[], startCandidates: number[], seed: number): Record<number, number> {
  const rule = spec.highPlots;
  const counts: Record<number, number> = {};
  if (!rule) return counts;
  const width = spec.grid.mvpWidth;
  const height = spec.grid.mvpHeight;
  const boxes = startCandidates.map((c) => boxOf(tiles, startSquare(spec, tiles, c) ?? [c]));
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxDist = Math.hypot(cx, cy);
  const levels = [...rule.levels].sort((a, b) => b.level - a.level);
  const mix = landMixOf(spec);
  if (mix) {
    // 원작 비율: Lv.3 자원지 중 시작 후보에서 충분히 먼 칸을 무작위로 골라 원작 칸 수만큼 정확히 올린다.
    const target = landMixCounts(mix, tiles.length);
    const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    const pool = shuffle(rng, tiles.filter((t) => t.plot?.level === rule.baseMaxLevel && rule.kinds.includes(t.plot.kind)));
    const used = new Set<number>();
    for (const l of levels) {
      let left = target[l.level] ?? 0;
      for (const tile of pool) {
        if (left <= 0) break;
        if (!tile.plot || used.has(tile.index)) continue;
        const at = { x0: tile.x, y0: tile.y, x1: tile.x, y1: tile.y };
        if (boxes.some((b) => boxGap(at, b) < l.minStartDistance)) continue;
        used.add(tile.index);
        tile.plot = { kind: tile.plot.kind, level: l.level };
        if (tile.beast) tile.beast = landMixBeast(spec, tile.plot, pick(rng, plotBeastNames(spec, tile.plot, [tile.beast.name])));
        counts[l.level] = (counts[l.level] ?? 0) + 1;
        left -= 1;
      }
    }
    return counts;
  }
  for (const tile of tiles) {
    const plot = tile.plot;
    if (!plot || !rule.kinds.includes(plot.kind)) continue;
    const def = spec.plots.find((p) => p.id === plot.kind);
    const here = { x0: tile.x, y0: tile.y, x1: tile.x, y1: tile.y };
    const far = boxes.length === 0 ? Infinity : Math.min(...boxes.map((b) => boxGap(here, b)));
    const rng = mulberry32((seed ^ Math.imul(tile.index + 1, 2246822519)) >>> 0);
    const roll = rng();
    let acc = 0;
    for (const l of levels) {
      if (def && !def.levels.includes(l.level)) continue;
      if (far < l.minStartDistance) continue;
      acc += l.chance;
      if (roll < acc) {
        plot.level = l.level;
        counts[l.level] = (counts[l.level] ?? 0) + 1;
        if (tile.beast) {
          const ratio = Math.hypot(tile.x - cx, tile.y - cy) / maxDist;
          // 종류도 새 레벨의 짐승 표(map.json plotBeasts)에서 다시 고른다.
          tile.beast = { ...beastFor(rng, spec, plot, ratio, [tile.beast.name]) };
        }
        break;
      }
    }
  }
  return counts;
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
  upgradeHighPlots(mapSpec, tiles, startCandidates, seed);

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
  // 플레이어 시작 후보의 정사각형도 다른 세력이 떨어져야 하는 자리다.
  const placedBoxes = startCandidates.map((c) => boxOf(tiles, startSquare(mapSpec, tiles, c) ?? [c]));
  let lordNo = 1;
  for (const plan of plans) {
    const range = specs.difficulty.aiLords[plan.size];
    // 다른 세력도 플레이어처럼 거점을 한 모서리로 하는 2×2(4칸) 정사각형 영지로 시작한다.
    const site = placeAiStart(mapSpec, tilesCopy, pool, placedBoxes);
    if (!site) continue;
    const { capital, territory } = site;
    placedBoxes.push(boxOf(tilesCopy, territory));
    const id = `ai:${lordNo}`;
    for (const idx of territory) tilesCopy[idx].owner = id;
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
      color: aiColor(lordNo),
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
    food: econInt(mapSpec.economy.startResources.food ?? 0),
    wood: econInt(mapSpec.economy.startResources.wood ?? 0),
    stone: econInt(mapSpec.economy.startResources.stone ?? 0),
    iron: econInt(mapSpec.economy.startResources.iron ?? 0),
    ingot: mapSpec.economy.startResources.ingot ?? 0,
    coin: mapSpec.economy.startResources.coin ?? 0,
    scroll: mapSpec.economy.startResources.scroll ?? 0,
    levelUp: mapSpec.economy.startResources.levelUp ?? 0,
    fixer: mapSpec.economy.startResources.fixer ?? 0,
  };

  // M5: 대형 세력 = 맹주, 나머지는 가장 가까운 맹주의 연맹원
  assignAlliances(factions, tilesCopy);

  const state: GameState = {
    version: STATE_VERSION,
    econVersion: ECON_VERSION,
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
    // 시작 지급은 창병(장창) 2명뿐이다(모든 난이도, 대표 지시 2027-01-01).
    army: [{ soldierId: 'long_spear', level: 1, count: difficulty.playerBonus.startSoldiers, heroId: null, equipmentIds: [] }],
    reserve: [],
    // 거점은 시작과 함께 Lv.1 로 서 있고, 나머지 건물은 미건설(0)이다.
    buildings: specs.map.buildings.map((b) => ({ id: b.id, level: b.id === 'capital' ? 1 : 0, buildEndsAt: null })),
    recruits: [],
    trainings: [],
    heroes: [],
    equipment: [],
    hospital: emptyHospital(),
    governance: emptyGovernance(),
    policyResearch: [],
    selectedTile: null,
    log: [{ at: 0, text: `${difficulty.name} 난이도로 새 대전을 시작했습니다. 시작 거점을 고르세요.`, kind: 'info' }],
    lastReport: null,
    difficulty,
    invasion: emptyInvasionState(),
    freebies: { craft: 0, recruit: 0, train: 0, heal: 0 },
    victory: initVictoryState(tilesCopy),
    subSeconds: 0,
    castle: emptyCastle(),
    holdings: [],
    marches: [],
    marchLog: [],
    marchSeq: 1,
    chests: [],
    chestSeq: 1,
    battleLog: [],
    battleSeq: 1,
    market: emptyMarket(),
  };
  // 외교: 모든 AI 세력과 우호도 0·신뢰 70 으로 시작(성격은 대전 시드로 결정)
  ensureDiplomacy(state);
  return state;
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
  const foodCost = tile ? claimFoodCost(tile, mapSpec) + Math.round(econ((tileLevel(state, index) - 1) * specs.territory.tileLevel.claimFoodPerLevel)) : 0;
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
  return econPrice(cost.foodPerTile + plotLevel * cost.foodPerPlotLevel + (tile.structure ? cost.foodPerStructure : 0));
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
  state.startTiles = [...square];
  state.phase = 'playing';
  state.log.push({
    at: state.clockMinutes,
    text: `거점을 세웠습니다 (${state.tiles[index].x}, ${state.tiles[index].y}) — 시작 영지 ${square.length}칸.`,
    kind: 'capture',
  });
  return state;
}

/**
 * 대표 지시(2026-12-26): 거점은 플레이어가 고르지 않고 시작할 때 랜덤 위치에 자동으로 세운다.
 * 시작 후보(2×2 를 놓을 수 있게 고른 칸) 중 하나를 시드로 고른다 — 같은 시드면 같은 자리.
 */
export function autoStart(state: GameState): GameState {
  if (state.phase !== 'choose-start' || state.startCandidates.length === 0) return state;
  const rng = mulberry32((state.seed ^ 0x5bd1e995) >>> 0);
  const pick = state.startCandidates[Math.floor(rng() * state.startCandidates.length)] ?? state.startCandidates[0];
  return chooseStart(state, pick);
}

export interface ClaimResult {
  state: GameState;
  report: BattleReport | null;
  claimed: boolean;
  /** 점령하면 받는 보물상자 */
  chest?: ChestResult | null;
  /** 이겼지만 둔전 중(이 게임 초 뒤에 점령이 끝난다) — deferGarrison 일 때만 */
  garrisonSeconds?: number;
  /** 이겼지만 땅 hp 가 남았다(원작 내구도) */
  landHpLeft?: number;
}

export interface ClaimOptions {
  /** 원작 둔전: 이기면 바로 점령하지 않고 garrisonSeconds 를 돌려준다(행군 점령). */
  deferGarrison?: boolean;
  /** 둔전이 끝났다: 이미 이긴 땅이라 싸우지 않고 점령을 마친다. */
  garrisonDone?: boolean;
}

/** 인접 타일 점령: 야수·토착 수비군이 있으면 오토배틀을 먼저 치르고, 점령하면 보물상자를 받는다. */
export function claimTile(state: GameState, index: number, seed = state.seed, opts: ClaimOptions = {}): ClaimResult {
  const check = canClaim(state, index);
  if (!check.ok) {
    state.log.push({ at: state.clockMinutes, text: `점령 실패: ${check.reason}`, kind: 'error' });
    return { state, report: null, claimed: false };
  }
  const tile = state.tiles[index];
  let report: BattleReport | null = null;
  let fought: 'beast' | 'guards' | null = null;
  // 원작 둔전 시간(짐승·산적 땅만 — 짐승을 몰아내기 전에 읽는다)
  const garrisonSec = opts.deferGarrison && !opts.garrisonDone ? landGarrisonSeconds(state, index) : 0;

  // 무주지는 지키는 짐승·산적을 이겨야 얻는다.
  const guards = opts.garrisonDone ? null : tileGuards(state, index);
  if (guards) {
    if (fightingSquads(state).length === 0 && state.army.length > 0) {
      state.log.push({ at: state.clockMinutes, text: `부대가 행군 중이라 ${guards.name}와(과) 싸울 수 없습니다.`, kind: 'error' });
      return { state, report: null, claimed: false };
    }
    if (state.army.length === 0) {
      state.log.push({ at: state.clockMinutes, text: `${tileLevelLabel(tileLevel(state, index))} 땅은 ${guards.name} ${guards.count}기가 지킵니다. 출전 부대가 필요합니다.`, kind: 'error' });
      return { state, report: null, claimed: false };
    }
    report = resolveBattle(state, tile, seed);
    if (!report.won) {
      state.log.push({ at: state.clockMinutes, text: `${tileLevelLabel(tileLevel(state, index))} 땅의 ${guards.name}에게 패배했습니다.`, kind: 'battle' });
      return { state, report, claimed: false };
    }
    fought = 'guards';
    if (state.victory) state.victory.battlesWon += 1;
  }

  if (tile.beast && !opts.garrisonDone) {
    const beastName = tile.beast.name;
    if (fightingSquads(state).length === 0 && state.army.length > 0) {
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
    fought = 'beast';
    // 원작 땅 hp: 살아남은 유닛만큼 깎고, 남으면 짐승이 다시 지킨다(다음에 또 쳐야 한다).
    const hp = hitLandHp(state, index, report.attackerSurvivors);
    if (!hp.cleared) {
      report.captured = false;
      state.log.push({ at: state.clockMinutes, text: `${beastName}에게 이겼지만 자원지 내구도가 ${hp.left} 남았습니다.`, kind: 'battle' });
      return { state, report, claimed: false, landHpLeft: hp.left };
    }
    tile.beast = null;
    state.log.push({ at: state.clockMinutes, text: `${beastName}를 몰아냈습니다.`, kind: 'battle' });
  }

  if (garrisonSec > 0) {
    state.log.push({ at: state.clockMinutes, text: `(${tile.x}, ${tile.y}) 둔전 시작 — 끝나면 점령합니다.`, kind: 'capture' });
    return { state, report, claimed: false, garrisonSeconds: garrisonSec };
  }
  state.resources.food -= check.foodCost;
  tile.owner = state.playerId;
  tile.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  if (report) report.captured = true;
  // 정치: 땅을 얻은 부대의 영웅에게 공적(싸움이 없었으면 본성 대기 부대 영웅)
  awardMerit(state, fightingSquads(state).map((s) => s.heroId), meritSourceForTile(tile, { previousOwner: null, wasCapital: false, fought }));
  state.log.push({
    at: state.clockMinutes,
    text: `${tile.plot ? plotName(tile) : '땅'} 점령 (${tile.x}, ${tile.y})`,
    kind: 'capture',
  });
  // 하늘의 은총(정책): 둔전을 마치고 점령하면 보물상자 +N
  const chest = grantCaptureChest(state, index, opts.garrisonDone ? policyValueByKind(state, 'garrisonChestFlat') : 0);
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
  return econInt(mapSpec.economy.storage.baseCap);
}

export type ProductionRates = import('./management').ProductionRates;

/** 점령한 자원지의 시간당 생산량(정책 보정 포함). 수치는 스펙에서만 온다. */
/** 경제 규모 개편 판(생산 1/h 단위 · 비용 1/10). 세이브 이전은 save.ts `migrateEconomy`. */
export const ECON_VERSION = 1;

export function hourlyProductionOf(state: GameState): ProductionRates {
  return hourlyProduction(state);
}

export { hourlyProduction, armyUpkeepPerHour };

/** 시간 경과: 건설·모집·정책 완료 → 자원 생산 → 식량 소비 → AI 성장. */
export function advanceTime(state: GameState, minutes: number, _mapSpec: MapSpec = specs.map): GameState {
  if (state.phase === 'playing') primePolicyExtras(state);
  completeBuilds(state);
  completeRecruits(state);
  completeTrainings(state);
  completeHeals(state);
  completePolicyResearch(state);

  const rates = hourlyProduction(state);
  const hours = minutes / 60;
  const upkeep = armyUpkeepPerHour(state) * hours;
  const cap = (resource: string) => storageCapFor(state, resource);
  // 돌림판 보상으로 한도를 넘긴 만큼은 깎지 않는다(wheelStorageCap). 그 밖에는 창고 한도에서 자른다.
  const limit = (resource: string) => wheelStorageCap(state, resource, cap(resource));
  state.resources.food = Math.min(limit('food'), state.resources.food + rates.food * hours - upkeep);
  state.resources.wood = Math.min(limit('wood'), state.resources.wood + rates.wood * hours);
  state.resources.stone = Math.min(limit('stone'), state.resources.stone + rates.stone * hours);
  state.resources.iron = Math.min(limit('iron'), state.resources.iron + rates.iron * hours);
  if (state.resources.food < 0) state.resources.food = 0;
  // 자원지 정기 수확: 매 수확 시각마다 확률로 보물상자(저장 상한 적용)
  if (state.phase === 'playing') harvestChests(state, state.clockMinutes, state.clockMinutes + minutes, cap);
  state.clockMinutes += minutes;

  // 시간이 흐르는 동안 끝난 건설·모집·정책도 반영한다(긴 턴에서도 완공이 밀리지 않게).
  completeBuilds(state);
  completeRecruits(state);
  completeTrainings(state);
  completeHeals(state);
  completePolicyResearch(state);
  completeHoldingBuilds(state);
  syncCastleLayout(state);
  // v6: 이 시간 동안 도착한 행군(공격 → 전투 → 귀환)을 처리한다.
  resolveMarches(state);
  pruneJointAttacks(state);
  // 정책 시간 보상(일타쌍피·튼튼한 기틀·벌목 달인·어부지리)
  policyExtrasTick(state);

  aiTick(state, minutes);
  // 외교 턴(소문·오명·신뢰 회복·견제 연합·최후 경쟁)
  diplomacyTick(state);
  // 정치 턴(직할 초과 왕권 감소·영주 임명 건의)
  politicsTick(state);
  // 반란 턴(동요·파벌 요구·거병 직전·내전, 폐위·이탈 패배)
  rebellionTick(state);
  // 혼인·인질 턴(혼인 우호도·인질 공물, 외척 → 권신)
  treatyTick(state);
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
  else {
    // 건설은 10초 단위로도 끝나므로(대표 요청 2026-12-26) 1분이 차기 전에도 완공을 반영한다.
    completeBuilds(state);
    completeHoldingBuilds(state);
    syncCastleLayout(state);
    resolveMarches(state);
    settleCivilWar(state);
  }
  return state;
}

export { aiTick };

export function factionTerritoryCount(state: GameState, factionId: string): number {
  return state.tiles.filter((t) => t.owner === factionId).length;
}
