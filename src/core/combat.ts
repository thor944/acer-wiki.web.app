import { specs, soldierById } from '../spec';
import type { BattleRewards, BattleReport, BattleSummaryUnit, GameState, Tile, TroopStack } from './types';
import { admitWounded } from './hospital';
import { makeBeastUnit, makeUnit, simulateBattle, type Unit } from './battle';
import { attachRoster } from './battle-replay';
import { mulberry32 } from './rng';
import { grantCaptureChest } from './treasure';
import { recordBattle } from './battle-log';
import { neighbors } from './mapgen';
import { onPlayerAttackFaction } from './embassy';
import { activeJointOn, jointCapturedByAlly, limitDefenders, notePlayerJointBattle } from './joint-attack';
import { isLeader, victoryTick } from './victory';
import { guardOutpostDefense, guardSoldierLevel, holdingAt, holdingBuildingDef, holdingLevel, outpostDefense, tileGuards, tileLevel, wallDefense } from './territory';
import { aiOutpostDefense } from './ai-outpost';
import { landArmySummary, landArmyUnits } from './lands';
import { fightingSquads } from './squads';
import { awardMerit, meritSourceForTile } from './politics';
import {
  buildingLevel,
  policyValueByKind,
  squadBattleMods,
  squadCombatEffects,
  squadSummary,
  territoryCount,
  playerTiles,
} from './management';
import { econ } from './economy';

/**
 * 전투 결판(전장).
 *
 * - 공격 측: 싸우는 팀(`fightingSquads`)의 부대를 유닛으로 펼친다(영웅·장비·정책 보정 포함).
 * - 수비 측: 야수는 타일의 야수 1개체, AI 세력은 영지 규모·난이도 배율로 만든 수비대.
 * - 지형·구조물 방어는 `map.json`·`management.json` 값으로 계산한다.
 * - 결과(손실·보상·점령)는 이 모듈이 상태에 반영하고 `BattleReport` 로 돌려준다.
 */

export interface BattleSide {
  units: Unit[];
  squads: BattleSummaryUnit[];
  label: string;
  /** 수비 측이 받는 지형·건물 피해 감소(0~) */
  defense: number;
}

export function playerArmySide(
  state: GameState,
  nameOf?: (soldierId: string) => string,
  side: Unit['side'] = 'attacker',
): BattleSide {
  const units: Unit[] = [];
  const squads: BattleSummaryUnit[] = [];
  let slot = 0;
  for (const squad of fightingSquads(state)) {
    const mods = squadBattleMods(state, squad, side);
    const effects = squadCombatEffects(state, squad);
    squads.push(squadSummary(state, squad, nameOf));
    for (let i = 0; i < squad.count; i += 1) {
      units.push(
        makeUnit(squad.soldierId, squad.level, side, `${slot}-${i}`, {
          mods,
          pos: squads.length - 1,
          heroId: squad.heroId ?? undefined,
          effects,
        }),
      );
    }
    slot += 1;
  }
  return { units, squads, label: '내 부대', defense: 0 };
}

/** v6: 외부 영토 주둔 병력(영웅·장비 없음)을 수비 유닛으로 펼친다. */
export function garrisonSide(state: GameState, index: number, nameOf?: (soldierId: string) => string): BattleSide {
  const holding = holdingAt(state, index);
  const units: Unit[] = [];
  const squads: BattleSummaryUnit[] = [];
  for (const stack of holding?.garrison ?? []) {
    if (stack.count <= 0) continue;
    squads.push({
      id: `garrison:${stack.soldierId}`,
      name: nameOf ? nameOf(stack.soldierId) : soldierById(stack.soldierId).name,
      level: stack.level,
      count: stack.count,
      heroId: null,
      heroName: null,
      equipmentNames: [],
    });
    for (let i = 0; i < stack.count; i += 1) {
      units.push(makeUnit(stack.soldierId, stack.level, 'defender', `g${squads.length}-${i}`, { pos: squads.length - 1 }));
    }
  }
  return { units, squads, label: '주둔 부대', defense: 0 };
}

export function defenderSide(state: GameState, tile: Tile, nameOf?: (soldierId: string) => string): BattleSide {
  const defense = terrainDefense(tile) + structureDefense(tile);
  // 원작 동일화 2단계: 자원지 수비는 원작 landAttr 편성(짐승·산적 여러 부대, 원작 좌표·레벨·수치).
  const land = tile.beast ? landArmyUnits(state, tile.index) : [];
  if (land.length > 0) {
    const squads = new Map<string, BattleSide['squads'][number]>();
    for (const u of land) {
      const id = `${u.soldierId}:${u.level}`;
      const prev = squads.get(id);
      if (prev) prev.count += 1;
      else squads.set(id, { id, name: u.name, level: u.level, count: 1, heroId: null, heroName: null, equipmentNames: [] });
    }
    const lead = landArmySummary(state, tile.index)?.lead.name ?? tile.beast!.name;
    return { units: land, squads: [...squads.values()], label: lead, defense };
  }
  if (tile.beast) {
    const beast = tile.beast;
    return {
      units: [makeBeastUnit(beast, 'defender', `${tile.index}`, 0)],
      squads: [
        {
          id: `beast:${beast.name}`,
          name: beast.name,
          level: beast.level,
          count: 1,
          heroId: null,
          heroName: null,
          equipmentNames: [],
        },
      ],
      label: beast.name,
      defense,
    };
  }
  const faction = state.factions.find((f) => f.id === tile.owner);
  if (!faction || faction.kind === 'player') {
    // 영토 레벨 2 이상 무주지: 토착 수비군
    const guards = faction ? null : tileGuards(state, tile.index);
    if (!guards) return { units: [], squads: [], label: '무주지', defense };
    const units: Unit[] = [];
    for (let i = 0; i < guards.count; i += 1) {
      units.push(makeUnit(guards.soldierId, guards.level, 'defender', `guard-${tile.index}-${i}`, { pos: Math.floor(i / 4) }));
    }
    return {
      units,
      squads: [
        {
          id: guards.soldierId,
          name: nameOf ? nameOf(guards.soldierId) : soldierById(guards.soldierId).name,
          level: guards.level,
          count: guards.count,
          heroId: null,
          heroName: null,
          equipmentNames: [],
        },
      ],
      label: '초소 수비군',
      // 대표 요청(2026-12-26): 모든 무주지에 초소, 초소 방어력은 영토 레벨마다 다르다.
      defense: defense + guardOutpostDefense(state, tile.index),
    };
  }
  const rule = specs.management.battle.aiDefender;
  const soldierId = rule.soldierBySize[faction.size] ?? 'long_spear';
  const tiles = territoryCount(state, faction.id);
  const base = Math.max(rule.minSoldiers, Math.min(rule.maxSoldiers, Math.round(tiles * rule.soldiersPerTile)));
  // M5 최후 혈전: 맹주 거점은 더 많은·더 단단한 수비대가 지킨다.
  const fb = specs.victory.finalBattle;
  const leaderSeat = isLeader(faction) && faction.capital === tile.index;
  // 영토 레벨: 멀고 값진 땅일수록 수비대가 많고(레벨당 +n%) 병사 레벨도 오른다.
  const level = tileLevel(state, tile.index);
  const levelMul = 1 + specs.territory.tileLevel.enemyDefenderPerLevel * (level - 1);
  const scaled = Math.round(base * levelMul);
  const count = leaderSeat ? Math.round(scaled * fb.leaderGarrisonMul) : scaled;
  const unitLevel = Math.max(rule.level, guardSoldierLevel(level));
  const hpMul = faction.hpMul * (leaderSeat ? fb.leaderHpMul : 1);
  const units: Unit[] = [];
  for (let i = 0; i < count; i += 1) {
    units.push(
      makeUnit(soldierId, unitLevel, 'defender', `${faction.id}-${i}`, {
        pos: Math.floor(i / 4),
        mods: { atkMul: faction.atkMul, hpMul },
      }),
    );
  }
  const soldier = soldierById(soldierId);
  return {
    units,
    squads: [
      {
        id: soldierId,
        name: nameOf ? nameOf(soldierId) : soldier.name,
        level: unitLevel,
        count,
        heroId: null,
        heroName: null,
        equipmentNames: [],
      },
    ],
    label: faction.name,
    // AI 초소·성주성: 플레이어 초소와 같은 수비 피해 감소
    defense: defense + aiOutpostDefense(state, tile.index),
  };
}

export function terrainDefense(tile: Tile): number {
  const terrain = specs.map.terrain.find((t) => t.id === tile.terrain);
  return (terrain?.defenseMod ?? 0) * specs.management.battle.terrainDefenseScale;
}

export function structureDefense(tile: Tile): number {
  if (!tile.structure) return 0;
  const table = specs.management.battle.structureDefense;
  if (tile.structure === 'watchtower') return table['watchtowerStructure'] ?? 0;
  return table[tile.structure] ?? 0;
}

const DEFENSE_LAYERS = specs.management.battle.defenseLayers;
/**
 * 수비 측이 건물 안에서 싸우는 칸인가 — 투석차 '건물 압도'(+2) 대상.
 * 지도 구조물(요새·망루·성벽), 세력 본성(성벽), 내 거점 초소, AI 초소.
 */
export function tileFortified(state: GameState, tile: Tile): boolean {
  if (tile.structure) return true;
  if (state.factions.some((f) => f.capital === tile.index)) return true;
  if (holdingLevel(holdingAt(state, tile.index), 'outpost') > 0) return true;
  return aiOutpostDefense(state, tile.index) > 0;
}

/** 수비 건물(kind 'defense') — 봉수대·진관 등. 적용 대상은 스펙 `defenseOn`. */
const DEFENSE_BUILDINGS = Object.entries(specs.management.buildings).filter(([, rule]) => rule.kind === 'defense');

/** 내 내성(본성) 칸인가. */
function isPlayerCapital(state: GameState, tile: Tile): boolean {
  return state.factions.find((f) => f.id === state.playerId)?.capital === tile.index;
}

/** `defenseOn` 한 항목이 이 칸에 해당하는가('capital' = 내성, 그 밖 = 구조물 id). */
function defenseTargetMatches(state: GameState, tile: Tile, target: string): boolean {
  if (target === 'capital') return isPlayerCapital(state, tile);
  if (tile.owner !== state.playerId) return false;
  // 'outpost' = 초소(성주성 포함)를 세운 내 외부 영토.
  if (target === 'outpost') return holdingLevel(holdingAt(state, tile.index), 'outpost') > 0;
  if (!tile.structure) return false;
  // 지도 칸의 보루는 'watchtower', 스펙 구조물 id 는 'watchtowerStructure'.
  return tile.structure === target || (target === 'watchtowerStructure' && tile.structure === 'watchtower');
}

/**
 * 거점 수비 건물(봉수대·진관)의 이 칸 수비 보정. 건물마다 `defenseOn` 에 적힌 곳에서만 붙는다
 * (진·관 = 내성, 봉수대 = 초소를 세운 외부 영토). 칸 없이 부르면 내성 기준.
 */
export function buildingDefenseLayers(state: GameState, tile: Tile): { id: string; value: number }[] {
  const out: { id: string; value: number }[] = [];
  for (const [id, rule] of DEFENSE_BUILDINGS) {
    const per = rule.defensePerLevel ?? 0;
    const level = buildingLevel(state, id);
    if (per <= 0 || level <= 0) continue;
    if (!(rule.defenseOn ?? []).some((target) => defenseTargetMatches(state, tile, target))) continue;
    out.push({ id, value: Math.min(DEFENSE_LAYERS.layerCap, per * level) });
  }
  return out;
}

/** 외부 영토는 초소 레벨(성주성 보너스 포함)만큼 수비가 오른다(본성은 성벽 — 따로 곱하는 층). */
function outpostDefensePerLevel(): number {
  return holdingBuildingDef('outpost')?.defensePerLevel ?? 0;
}

export function territoryDefense(state: GameState, tile: Tile): number {
  if (isPlayerCapital(state, tile)) return 0;
  const holding = holdingAt(state, tile.index);
  const base = outpostDefense(holding);
  if (base <= 0) return 0;
  // 수호의 심장(정책): 초소 레벨 +N 만큼 수비가 더 오른다(레벨당 초소 수비 피해 감소).
  return base + outpostDefensePerLevel() * policyValueByKind(state, 'outpostLevelFlat');
}

/** 수비 층: 기본(지형+구조물+목책) · 성벽(내성) · 수비 건물. 층마다 layerCap. */
export function playerDefenseLayers(state: GameState, tile: Tile): { id: string; value: number }[] {
  const layers = [{ id: 'base', value: Math.min(DEFENSE_LAYERS.layerCap, terrainDefense(tile) + structureDefense(tile) + territoryDefense(state, tile)) }];
  if (isPlayerCapital(state, tile)) layers.push({ id: 'castleWall', value: Math.min(DEFENSE_LAYERS.layerCap, wallDefense(state)) });
  layers.push(...buildingDefenseLayers(state, tile));
  return layers.filter((l) => l.value > 0);
}

/** 층을 따로 곱한 최종 수비: 1 − Π(1 − 층), 최대 totalCap. */
export function combineDefenseLayers(values: readonly number[]): number {
  const through = values.reduce((acc, v) => acc * (1 - Math.max(0, Math.min(DEFENSE_LAYERS.layerCap, v))), 1);
  return Math.min(DEFENSE_LAYERS.totalCap, 1 - through);
}

/** 내 영지 타일을 지킬 때의 총 방어(층별 계산 — 성벽·진관·봉수대가 서로의 상한을 잡아먹지 않는다). */
export function playerDefenseBonus(state: GameState, tile: Tile): number {
  return combineDefenseLayers(playerDefenseLayers(state, tile).map((l) => l.value));
}

export interface BattleResult {
  report: BattleReport;
}

/** 야수·적 타일과의 전투를 치르고 손실을 상태에 반영한다. */
export function resolveBattle(
  state: GameState,
  tile: Tile,
  seed = state.seed,
  nameOf?: (soldierId: string) => string,
  /** 공동 공격: 앞 전투에서 살아남은 수비군 수(없으면 전부) */
  defendersLeft?: number | null,
): BattleReport {
  const attacker = playerArmySide(state, nameOf);
  const defender = limitDefenders(defenderSide(state, tile, nameOf), defendersLeft);
  const defense = Math.min(DEFENSE_LAYERS.layerCap, defender.defense);
  const report = simulateBattle(attacker.units, defender.units, specs.battle, mulberry32(seed + tile.index), {
    defenderDefense: defense,
    defenderFortified: tileFortified(state, tile),
    attackerLabel: attacker.label,
    defenderLabel: defender.label,
    attackerSquads: attacker.squads,
    defenderSquads: defender.squads,
  });
  // 리플레이용 출전 명단(기록 전용 — 전투 결과·난수 순서와 무관)
  attachRoster(report, attacker.units, defender.units);
  // 검&방패 견습 용사(위키): 멧돼지 기사를 처치할 때마다 돌파 1스택(모든 검&방패)
  const boarKills = defender.units.filter((u) => u.soldierId === BOAR_KNIGHT && report.lines.some((l) => l.killed && l.target === u.id)).length;
  if (boarKills > 0) state.breakthroughStacks = (state.breakthroughStacks ?? 0) + boarKills;
  applyAttackerLosses(state, report.attackerLosses);
  state.lastReport = report;
  recordBattle(state, report, tile.index);
  return report;
}

const BOAR_KNIGHT = 'beast:멧돼지 기사';

/** 앞 부대부터 손실을 반영한다(전장에서 앞줄이 먼저 쓰러진다). */
export function applyAttackerLosses(state: GameState, losses: number): void {
  let remaining = losses;
  const lost: TroopStack[] = [];
  for (const squad of fightingSquads(state)) {
    if (remaining <= 0) break;
    const take = Math.min(squad.count, remaining);
    squad.count -= take;
    remaining -= take;
    if (take > 0) lost.push({ soldierId: squad.soldierId, level: squad.level, count: take });
  }
  state.army = state.army.filter((squad) => squad.count > 0);
  // 병원: 잃은 병사 일부가 부상병으로 돌아온다.
  admitWounded(state, lost);
}

export function captureRewardPct(state: GameState): number {
  return policyValueByKind(state, 'captureRewardPct');
}

function addRewards(state: GameState, rewards: BattleRewards): void {
  state.resources.food += rewards.food ?? 0;
  state.resources.wood += rewards.wood ?? 0;
  state.resources.stone += rewards.stone ?? 0;
  state.resources.iron += rewards.iron ?? 0;
  state.resources.coin += rewards.coin ?? 0;
}

export interface AttackResult {
  ok: boolean;
  reason: string | null;
  report: BattleReport | null;
  captured: boolean;
  rewards: BattleRewards | null;
}

/** 적 세력 타일 공격. 인접해야 하며, 이기면 점령하고 보상을 받는다. */
export function attackTile(state: GameState, index: number, seed = state.seed): AttackResult {
  const tile = state.tiles[index];
  if (!tile) return { ok: false, reason: '없는 타일', report: null, captured: false, rewards: null };
  if (fightingSquads(state).length === 0) return { ok: false, reason: '출전 부대가 없습니다', report: null, captured: false, rewards: null };
  if (tile.owner === state.playerId) return { ok: false, reason: '내 영지입니다', report: null, captured: false, rewards: null };
  if (tile.owner === null) return { ok: false, reason: '무주지는 확장으로 점령합니다', report: null, captured: false, rewards: null };
  // 공동 공격으로 동맹이 먼저 차지한 땅: 동맹과 싸우지 않고(배신 아님) 돌아간다.
  if (jointCapturedByAlly(state, index)) {
    return { ok: false, reason: '공동 공격으로 동맹이 먼저 차지했습니다', report: null, captured: false, rewards: null };
  }
  if (tile.protectionUntil > state.clockMinutes) {
    return { ok: false, reason: '휴전 중인 타일입니다', report: null, captured: false, rewards: null };
  }
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const adjacent = neighbors(index, width, height).some((nb) => state.tiles[nb].owner === state.playerId);
  if (!adjacent) return { ok: false, reason: '내 영지와 맞닿아 있지 않음', report: null, captured: false, rewards: null };

  // 외교: 공격 자체가 우호도·배신(동맹·불가침 위반)·소문에 반영된다(승패와 무관).
  onPlayerAttackFaction(state, tile.owner);

  const wasCapital = state.factions.some((f) => f.capital === tile.index);
  // 공동 공격 칸이면 앞 전투에서 쓰러진 수비군은 빼고 싸운다(일반 전투는 그대로).
  const joint = activeJointOn(state, index);
  const report = resolveBattle(state, tile, seed, undefined, joint?.defendersLeft);
  if (joint) notePlayerJointBattle(state, index, report.won, report.defenderSurvivors);
  const lootPct = policyValueByKind(state, 'captureLootPct');
  const capitalLoot = wasCapital ? Math.round(specs.management.rewards.capitalCoin * (1 + lootPct / 100)) : 0;
  const rewards: BattleRewards | null = report.won
    ? {
        coin: Math.round((specs.management.rewards.captureCoin + capitalLoot) * (1 + captureRewardPct(state) / 100)),
      }
    : null;
  report.rewards = rewards;
  if (!report.won) {
    state.log.push({ at: state.clockMinutes, text: `${tile.owner} 공격에 실패했습니다.`, kind: 'battle' });
    return { ok: true, reason: null, report, captured: false, rewards: null };
  }

  const previousOwner = tile.owner;
  tile.owner = state.playerId;
  tile.beast = null;
  tile.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  report.captured = true;
  report.capitalCaptured = wasCapital;
  // 정치: 적 영토 +50 · 적 거점 함락 +100 공적
  awardMerit(state, fightingSquads(state).map((s) => s.heroId), meritSourceForTile(tile, { previousOwner, wasCapital, fought: null }));
  if (state.victory) state.victory.battlesWon += 1;
  if (rewards) addRewards(state, rewards);
  state.log.push({
    at: state.clockMinutes,
    text: `적 타일 (${tile.x}, ${tile.y})을(를) 점령했습니다${wasCapital ? ' — 적 거점 함락' : ''}.`,
    kind: 'capture',
  });
  const chest = grantCaptureChest(state, index);
  if (chest) report.chest = chest;
  if (previousOwner && wasCapital) {
    // 원작 §7.1: 거점을 함락하면 그 세력의 영지 전체를 얻는다.
    const faction = state.factions.find((f) => f.id === previousOwner);
    const rest = state.tiles.filter((t) => t.owner === previousOwner);
    for (const owned of rest) {
      owned.owner = state.playerId;
      owned.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
    }
    // 함락된 세력이 보내 둔 침공도 함께 취소한다.
    state.invasion.threats = state.invasion.threats.filter((threat) => threat.factionId !== previousOwner);
    if (faction) {
      faction.troops = 0;
      faction.food = 0;
      faction.truceUntil = state.clockMinutes + 1_000_000_000;
      state.log.push({
        at: state.clockMinutes,
        text: `${faction.name}의 거점을 함락해 영지 ${rest.length}칸을 모두 얻었습니다.`,
        kind: 'capture',
      });
    }
  } else if (previousOwner) {
    const faction = state.factions.find((f) => f.id === previousOwner);
    if (faction && territoryCount(state, faction.id) === 0) {
      state.log.push({ at: state.clockMinutes, text: `${faction.name}을(를) 모두 몰아냈습니다.`, kind: 'capture' });
    }
  }
  // 맹주 거점 함락·유적 점령은 시간을 보내지 않아도 바로 판정한다(최후 혈전).
  if (state.victory) victoryTick(state, 0);
  return { ok: true, reason: null, report, captured: true, rewards };
}

/** 야수 처치 보상. */
export function beastRewards(state: GameState): BattleRewards {
  const pct = 1 + captureRewardPct(state) / 100;
  return {
    food: Math.round(econ(specs.management.rewards.beastFood) * pct),
    coin: Math.round(specs.management.rewards.beastCoin * pct),
  };
}

export function addBeastRewards(state: GameState): BattleRewards {
  const rewards = beastRewards(state);
  addRewards(state, rewards);
  return rewards;
}

/** 플레이어 영지 목록(미니맵·영지 패널용). */
export function playerTileIndexes(state: GameState): number[] {
  return playerTiles(state).map((t) => t.index);
}

/**
 * 원작 수비 건물 유닛(4단계): 성벽(pawn 7003)·변새막사(7002 → 국경 수비대)·이정속(7001 → 봉수대).
 * 그 건물을 지은 내 본성을 지킬 때 건물마다 1기가 수비 편에 선다. 레벨 = 건물 레벨.
 * HP = hpBase + hpPerLevel×(레벨−1), 공격 = atkBase + atkPerLevel×(레벨−1), 사거리 6, 이동 0, 분노 0. 병사가 아니라 손실에 세지 않는다.
 */
export function defenseBuildingUnits(state: GameState, tile: Tile): Unit[] {
  if (!isPlayerCapital(state, tile)) return [];
  return specs.management.battlefield.buildingPawns.flatMap((spec) => {
    const unit = buildingPawnUnit(state, spec);
    return unit ? [unit] : [];
  });
}

/** 성벽 유닛(pawn 7003)만. */
export function wallDefenderUnit(state: GameState, tile: Tile): Unit | null {
  return defenseBuildingUnits(state, tile).find((u) => u.soldierId === 'wall:7003') ?? null;
}

function buildingPawnUnit(state: GameState, wall: import('../spec/types').BuildingPawnSpec): Unit | null {
  const level = Math.min(wall.maxLevel, buildingLevel(state, wall.building));
  if (level < 1) return null;
  const unit = makeBeastUnit(
    {
      name: wall.name,
      level,
      hp: wall.hpBase + wall.hpPerLevel * (level - 1),
      atk: wall.atkBase + wall.atkPerLevel * (level - 1),
      moveRange: wall.moveRange,
      attackRange: wall.attackRange,
    },
    'defender',
    'wall',
  );
  // 성루연봉(정책): 같은 대상을 연속으로 칠수록 피해 증가
  unit.mods = { ...unit.mods, sameTargetRampPct: policyValueByKind(state, 'structureRampPct') };
  unit.id = `wall:${wall.pawn}#0`;
  unit.soldierId = `wall:${wall.pawn}`;
  unit.classId = 'building';
  unit.rage = null;
  unit.rageMax = null;
  return unit;
}

/** 쓰러진 수비 건물 유닛 수(병사 손실 계산에서 뺀다). */
export function buildingLossOf(report: BattleReport, units: readonly Unit[]): number {
  return units.filter((u) => report.lines.some((l) => l.killed && l.target === u.id)).length;
}
