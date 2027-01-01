import { capitalTiles, tileYield } from './territory';
import { estateProductionMul, taxMultiplier } from './politics';
import { buildingRule, classById, equipmentEffectEntry, policyEffect, policyLevelValue, soldierById, specs } from '../spec';
import type { BuildingDef, Equipment, Hero, Policy, Soldier } from '../spec/types';
import { mergeMods, type UnitMods } from './battle';
import { effectAppliesTo, effectLabel, resolveEffect, type CombatEffect } from './effects';
import { hashSeed, mulberry32, shuffle } from './rng';
import { initialOptions, optionCombatEffects } from './exclusive-options';
import { firstDraw, gradeName, heroStatMul, heroTalentEffects, redrawCoinCost, redrawResult, maxGrade } from './talents';
import type {
  BattleSummaryUnit,
  BuildingState,
  EquipmentEffectRef,
  EquipmentInst,
  GameState,
  HeroState,
  Resources,
  SquadUnit,
  TrainingOrder,
} from './types';
import { buildDurationMinutes, durationText, econ, econCost, econInt, nowMinutes } from './economy';
import { newTeamKey, soldierOfTeam, teamKey } from './squads';
import { ownedIndexes } from './owner-index';

/**
 * 영지 경영(M2) — 건물·생산·저장·징집·영웅·장비·정책.
 *
 * 이 모듈은 `src/core` 안에서 게임 상태만 읽고 쓴다(스킨·UI 를 모른다).
 * 모든 수치는 `data/specs/{map,management,policies,equipment,heroes}.json` 에서 온다.
 */
const MGMT = specs.management;

export type Cost = Record<string, number>;

const RESOURCE_IDS = ['food', 'wood', 'stone', 'iron', 'ingot', 'coin', 'scroll', 'levelUp', 'fixer'] as const;

export function zeroCost(): Cost {
  return {};
}

export function addCost(dst: Cost, src: Cost | undefined, mul = 1): Cost {
  if (!src) return dst;
  for (const [key, value] of Object.entries(src)) {
    if (!RESOURCE_IDS.includes(key as (typeof RESOURCE_IDS)[number])) continue;
    dst[key] = (dst[key] ?? 0) + value * mul;
  }
  return dst;
}

export function scaleCost(src: Cost, mul: number): Cost {
  const out: Cost = {};
  for (const [key, value] of Object.entries(src)) out[key] = Math.ceil(value * mul);
  return out;
}

export function canPay(state: GameState, cost: Cost): boolean {
  return Object.entries(cost).every(([key, value]) => resourceOf(state, key) >= value - 1e-9);
}

export function pay(state: GameState, cost: Cost): void {
  for (const [key, value] of Object.entries(cost)) setResource(state, key, resourceOf(state, key) - value);
}

export function resourceOf(state: GameState, key: string): number {
  return (state.resources as unknown as Record<string, number>)[key] ?? 0;
}

export function setResource(state: GameState, key: string, value: number): void {
  (state.resources as unknown as Record<string, number>)[key] = Math.max(0, value);
}

export function missingCost(state: GameState, cost: Cost): Cost {
  const out: Cost = {};
  for (const [key, value] of Object.entries(cost)) {
    const lack = value - resourceOf(state, key);
    if (lack > 0.0001) out[key] = Math.ceil(lack);
  }
  return out;
}

// ── 점유 타일 ────────────────────────────────────────────────────────────────

export function playerTiles(state: GameState) {
  return state.tiles.filter((t) => t.owner === state.playerId);
}

export function territoryCount(state: GameState, factionId = state.playerId): number {
  // AI 턴 중에는 세력별 영지 색인을 쓴다(owner-index).
  const indexed = ownedIndexes(state, factionId);
  if (indexed) return indexed.length;
  return state.tiles.reduce((n, t) => (t.owner === factionId ? n + 1 : n), 0);
}

// ── 건물 ────────────────────────────────────────────────────────────────────

/** 본성 전용 건물(성벽·자원 건물, territory.json). 마당 배치 화면에서 짓는다. */
function yardOnlyDef(id: string): BuildingDef | null {
  const castle = specs.territory.castle;
  if (id === castle.wall.id) return castle.wall;
  return castle.resourceBuildings.find((b) => b.id === id) ?? null;
}

export function buildingDef(id: string): BuildingDef | null {
  return specs.map.buildings.find((b) => b.id === id) ?? yardOnlyDef(id);
}

export function ensureBuilding(state: GameState, id: string): BuildingState {
  let found = state.buildings.find((b) => b.id === id);
  if (!found) {
    const isCapital = id === 'capital';
    found = { id, level: isCapital ? 1 : 0, buildEndsAt: null };
    state.buildings.push(found);
  }
  return found;
}

export function buildingOf(state: GameState, id: string): BuildingState {
  return ensureBuilding(state, id);
}

export function buildingLevel(state: GameState, id: string): number {
  return buildingOf(state, id).level;
}

export function capitalLevel(state: GameState): number {
  return buildingLevel(state, 'capital');
}

export function isConstructing(building: BuildingState): boolean {
  return building.buildEndsAt !== null;
}

export function activeBuilds(state: GameState): BuildingState[] {
  return state.buildings.filter(isConstructing).sort((a, b) => (a.buildEndsAt ?? 0) - (b.buildEndsAt ?? 0));
}

/** 대기 중인 본성 건설(넣은 순서). */
export function queuedBuilds(state: GameState): BuildingState[] {
  return (state.buildQueue ?? []).map((id) => buildingOf(state, id));
}

export function buildTimeReductionPct(state: GameState): number {
  let pct = 0;
  for (const policy of ['policy_002', 'policy_012']) pct += policyValue(state, policy);
  return Math.min(80, pct);
}

export function buildTargetLevel(state: GameState, id: string): number {
  return buildingLevel(state, id) + 1;
}

export function buildCost(state: GameState, id: string, targetLevel = buildTargetLevel(state, id)): Cost {
  const def = buildingDef(id);
  if (!def) return {};
  return econCost(scaleCost(def.cost as Cost, Math.pow(MGMT.build.costPerLevelMul, Math.max(0, targetLevel - 1))));
}

/** 건설 시간(분, 소수 가능): Lv.1 10초에서 레벨 제곱으로 늘어난다(economy.buildDurationMinutes). */
export function buildMinutes(state: GameState, targetLevel: number): number {
  const mul = Math.max(0.2, 1 - buildTimeReductionPct(state) / 100);
  return buildDurationMinutes(targetLevel, mul);
}

/** 그 건물을 새로 지을 수 있게 되는 거점 레벨(management.json build.unlockByCapitalLevel). 표에 없으면 1. */
export function buildingUnlockLevel(id: string): number {
  for (const [level, ids] of Object.entries(MGMT.build.unlockByCapitalLevel ?? {})) if (ids.includes(id)) return Number(level);
  return 1;
}

export interface BuildCheck {
  ok: boolean;
  reason: string | null;
  id: string;
  targetLevel: number;
  maxLevel: number;
  cost: Cost;
  minutes: number;
  available: boolean;
  /** 진행 슬롯이 차 있어, 지으면 대기열로 들어간다 */
  queued: boolean;
}

export function canBuild(state: GameState, id: string): BuildCheck {
  const def = buildingDef(id);
  const building = buildingOf(state, id);
  const targetLevel = building.level + 1;
  // 성벽·자원 건물은 management 규칙표에 없지만 거점 레벨 상한을 따르는 일반 건물로 다룬다.
  const rule = buildingRule(id) ?? (yardOnlyDef(id) ? { kind: 'storage' as const } : null);
  const maxLevel = def?.maxLevel ?? 0;
  const base: BuildCheck = {
    ok: false,
    reason: null,
    id,
    targetLevel,
    maxLevel,
    cost: buildCost(state, id, targetLevel),
    minutes: buildMinutes(state, targetLevel),
    available: !!def && !!rule && rule.kind !== 'multiplayer',
    queued: activeBuilds(state).length >= MGMT.build.slots,
  };
  if (!def) return { ...base, reason: '알 수 없는 건물' };
  if (rule?.kind === 'multiplayer') return { ...base, reason: '싱글모드 범위 밖(연맹)입니다' };
  if (isConstructing(building)) return { ...base, reason: '이미 건설 중입니다' };
  if (state.buildQueue?.includes(id)) return { ...base, reason: '이미 건설 대기 중입니다' };
  if (building.level >= maxLevel) return { ...base, reason: '최대 레벨입니다' };
  const unlockAt = buildingUnlockLevel(id);
  if (building.level < 1 && capitalLevel(state) < unlockAt) return { ...base, reason: `거점 Lv.${unlockAt} 필요` };
  if (rule?.kind !== 'core' && targetLevel > capitalLevel(state)) {
    return { ...base, reason: `거점 Lv.${targetLevel} 필요` };
  }
  if (base.queued && (state.buildQueue?.length ?? 0) >= MGMT.build.queueSlots) {
    return { ...base, reason: `건설 슬롯이 모두 찼습니다(진행 ${MGMT.build.slots} · 대기 ${MGMT.build.queueSlots})` };
  }
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export interface ActionResult {
  ok: boolean;
  reason: string | null;
}

/** 건설 시작. 진행 슬롯이 차 있으면 비용을 내고 대기열에 넣는다(앞 건설이 끝나면 자동으로 시작). */
export function startConstruction(state: GameState, id: string): ActionResult {
  const check = canBuild(state, id);
  if (!check.ok) return { ok: false, reason: check.reason };
  const building = buildingOf(state, id);
  pay(state, check.cost);
  if (check.queued) {
    state.buildQueue = [...(state.buildQueue ?? []), id];
    state.log.push({
      at: state.clockMinutes,
      text: `${buildingDef(id)?.name ?? id} Lv.${check.targetLevel} 건설을 대기열에 넣었습니다 (대기 ${state.buildQueue.length}/${MGMT.build.queueSlots}).`,
      kind: 'info',
    });
    return { ok: true, reason: null };
  }
  building.buildEndsAt = nowMinutes(state) + check.minutes;
  state.log.push({
    at: state.clockMinutes,
    text: `${buildingDef(id)?.name ?? id} Lv.${check.targetLevel} 건설을 시작했습니다 (${durationText(check.minutes)}).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 진행 슬롯이 비었으면 대기 건설을 넣은 순서대로 `at`(게임 분)에 시작한다. 시간은 시작할 때의 정책으로 계산한다. */
export function startQueuedBuilds(state: GameState, at: number): void {
  while (state.buildQueue?.length && activeBuilds(state).length < MGMT.build.slots) {
    const building = buildingOf(state, state.buildQueue.shift()!);
    const minutes = buildMinutes(state, building.level + 1);
    building.buildEndsAt = at + minutes;
    state.log.push({
      at: state.clockMinutes,
      text: `대기하던 ${buildingDef(building.id)?.name ?? building.id} Lv.${building.level + 1} 건설을 시작했습니다 (${durationText(minutes)}).`,
      kind: 'info',
    });
  }
}

/**
 * 시간이 지나면 완공된 건설을 반영한다(advanceTime 에서 호출). 먼저 끝난 것부터 처리하고, 대기 건설은
 * 앞 건설이 끝난 그 시각에 이어서 시작한다(한 번에 오래 지나도 대기 시간이 밀리지 않는다).
 */
export function completeBuilds(state: GameState): void {
  const now = nowMinutes(state) + 1e-9;
  for (let building = activeBuilds(state)[0]; building && building.buildEndsAt! <= now; building = activeBuilds(state)[0]) {
    const endedAt = building.buildEndsAt!;
    building.level += 1;
    building.buildEndsAt = null;
    state.log.push({
      at: state.clockMinutes,
      text: `${buildingDef(building.id)?.name ?? building.id} Lv.${building.level} 완공.`,
      kind: 'info',
    });
    startQueuedBuilds(state, endedAt);
  }
}

/** 건물 효과 문장(스펙)과 현재 레벨. */
export function buildingEffectText(id: string): string {
  return buildingDef(id)?.effect ?? '';
}

// ── 저장 상한 ────────────────────────────────────────────────────────────────

export function storageCapFor(state: GameState, resource: string): number {
  const def = specs.map.resources.find((r) => r.id === resource);
  const capBuildingId = (def as { capBuilding?: string } | undefined)?.capBuilding;
  const level = capBuildingId ? buildingLevel(state, capBuildingId) : 0;
  const base = econInt(specs.map.economy.storage.baseCap + specs.map.economy.storage.capPerBuildingLevel * level);
  return base + econInt(policyValue(state, 'policy_006'));
}

export function storageCaps(state: GameState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const res of specs.map.resources) out[res.id] = storageCapFor(state, res.id);
  return out;
}

// ── 생산 ────────────────────────────────────────────────────────────────────

export interface ProductionRates {
  food: number;
  wood: number;
  stone: number;
  iron: number;
}

export function baseProduction(state: GameState): ProductionRates {
  const rates: ProductionRates = { food: 0, wood: 0, stone: 0, iron: 0 };
  // 내 땅 칸마다: 일반 영토 +식량·목재·석재, 자원지 +그 자원(자원 건물이 있으면 건물 몫 포함). territory.production 참고.
  for (const tile of playerTiles(state)) {
    const y = tileYield(state, tile.index);
    // 정치: 영주 영지 칸은 생산 +10%
    const estateMul = estateProductionMul(state, tile.index);
    for (const key of Object.keys(rates) as (keyof ProductionRates)[]) rates[key] += y[key] * estateMul;
  }
  // 거점 기본 생산(대표 요청 2026-12-26: 초반 120 고정). 거점이 서 있을 때만.
  const flat = specs.territory.production.baseFlat;
  if (flat && state.phase === 'playing' && capitalTiles(state).length > 0) {
    rates.food += flat.food;
    rates.wood += flat.wood;
    rates.stone += flat.stone;
  }
  // 본성 자원 건물(지금 스펙엔 없음)
  for (const def of specs.territory.castle.resourceBuildings) {
    if (!def.resource) continue;
    rates[def.resource] += (def.yieldPerLevel ?? 0) * buildingLevel(state, def.id);
  }
  return rates;
}

/** 시간당 생산량. 자원지 산출 + 정책(기본 생산 +N, 생산 +N%). */
export function hourlyProduction(state: GameState): ProductionRates {
  const rates = baseProduction(state);
  // 정치: 직할 한도 초과 칸마다 세수 −2%(최대 −40%)
  const tax = taxMultiplier(state);
  for (const resource of Object.keys(rates) as (keyof ProductionRates)[]) {
    rates[resource] += econ(policyValueByKind(state, 'productionFlat', resource));
    rates[resource] *= 1 + policyValueByKind(state, 'productionPct', resource) / 100;
    rates[resource] *= tax;
  }
  // M4 대체 효과: 넘치는 자원(보유량 임계 초과 시 +%), 농사·채석 달인(자원지 부산물 기댓값)
  for (const id of activePolicyIds(state)) {
    const effect = policyEffect(id);
    const key = effect?.resource as keyof ProductionRates | undefined;
    if (!effect || !key || !(key in rates)) continue;
    const value = policyValue(state, id);
    if (effect.kind === 'productionPctIfAbove' && resourceOf(state, key) > (effect.threshold ?? 0)) {
      rates[key] *= 1 + value / 100;
    }
    if (effect.kind === 'byproductPct' && effect.sourceResource) {
      const plots = playerTiles(state).filter(
        (tile) => tile.plot && specs.map.plots.find((p) => p.id === tile.plot?.kind)?.resource === effect.sourceResource,
      ).length;
      rates[key] += plots * (value / 100) * econ(specs.policyEffects.byproductUnit ?? 0);
    }
  }
  return rates;
}

/** 병사 1기 시간당 식량 유지비(대표 요청 2026-12-26: 병사 1명 시간당 곡물 5). */
export function upkeepPerSoldier(): number {
  return MGMT.recruit.upkeepFoodPerSoldier;
}

/** 시간당 식량 유지비 = 부대·예비 병사 수 × upkeepPerSoldier. */
export function armyUpkeepPerHour(state: GameState): number {
  const soldiers = [...state.army, ...state.reserve].reduce((sum, squad) => sum + squad.count, 0);
  return soldiers * upkeepPerSoldier();
}

// ── 징집·부대 ────────────────────────────────────────────────────────────────

export function soldierClassOf(soldierId: string): string {
  try {
    return soldierById(soldierId).classId;
  } catch {
    return '';
  }
}

export function recruitBuildingFor(state: GameState, soldierId: string): BuildingState | null {
  const classId = soldierClassOf(soldierId);
  for (const [id, rule] of Object.entries(MGMT.buildings)) {
    if (rule.kind === 'recruit' && rule.classes?.includes(classId)) return buildingOf(state, id);
  }
  return null;
}

/** 처음부터 모집할 수 있는 병종(새 대전 시작 부대 장창). 나머지는 군영 레벨마다 해제(draft.ts). */
export const START_SOLDIERS: readonly string[] = ['long_spear'];

/** 그 병종을 모집할 수 있게 해제했는가(시작 병종 또는 state.draft.unlocked). */
export function soldierReleased(state: GameState, soldierId: string): boolean {
  return START_SOLDIERS.includes(soldierId) || (state.draft?.unlocked ?? []).includes(soldierId);
}

/** 모집 건물의 병종 해금표(soldierUnlock)에서 그 병종이 열리는 건물 레벨. 표에 없으면 null(제한 없음). */
export function soldierUnlockLevelOf(buildingId: string, soldierId: string): number | null {
  const table = buildingRule(buildingId)?.soldierUnlock ?? {};
  for (const [level, ids] of Object.entries(table)) if (ids.includes(soldierId)) return Number(level);
  return null;
}

/** 레벨이 있는 병종인가. 병기(isSiege)는 레벨업이 없다(늘 Lv.1, 훈련·두루마리·승급패 대상 아님). */
export function soldierHasLevels(soldierId: string): boolean {
  return !specs.soldiers.soldiers.find((s) => s.id === soldierId)?.isSiege;
}

/** 군영 레벨표에서 병사 최대 레벨을 읽는다(모든 병종을 군영에서 모집한다). 병기는 늘 1. */
export function soldierLevelCap(state: GameState, soldierId: string): number {
  if (!soldierHasLevels(soldierId)) return 1;
  const classId = soldierClassOf(soldierId);
  let best = 1;
  for (const [id, rule] of Object.entries(MGMT.buildings)) {
    if (rule.kind !== 'recruit' || !rule.classes?.includes(classId) || !rule.soldierLevelUnlock) continue;
    const level = buildingLevel(state, id);
    for (const [unlockLevel, soldierLevel] of Object.entries(rule.soldierLevelUnlock)) {
      if (level >= Number(unlockLevel)) best = Math.max(best, soldierLevel);
    }
  }
  return best;
}

export function recruitQueueLimit(state: GameState): number {
  return MGMT.recruit.queueBase + policyValueByKind(state, 'recruitQueue');
}

/** 비어 있는 모집 칸 수. 1칸 = 병사 1명(대표 결정 2027-01-01)이므로 지금 더 모집할 수 있는 인원과 같다. */
export function recruitSlotsFree(state: GameState): number {
  return Math.max(0, recruitQueueLimit(state) - state.recruits.length);
}

export function recruitTimeReductionPct(state: GameState): number {
  const policy = policyValueByKind(state, 'recruitTimePct');
  const drill = buildingLevel(state, 'drill');
  const drillRule = buildingRule('drill');
  const drillPct = Math.min(1 - (drillRule?.minTimeMul ?? 0.5), (drillRule?.recruitTimeMulPerLevel ?? 0) * drill) * 100;
  return Math.min(85, policy + drillPct);
}

export function recruitCost(_soldierId: string, count: number, level = 1): Cost {
  const mul = Math.pow(MGMT.recruit.levelCostMul, Math.max(0, level - 1));
  const out: Cost = {};
  for (const [key, value] of Object.entries(MGMT.recruit.costPerSoldier)) out[key] = Math.ceil(value * count * mul);
  return econCost(out);
}

/**
 * 병사 1명(대기열 1칸) 모집 시간(분). 대표 요청(2026-12-26): 5분 내외, 성능이 좋을수록 오래·안 좋을수록 빠르게.
 * 병종 평가 점수(Lv.1)를 전체 병종 최저~최고 사이에서 0~1 로 놓고 orderMinutesMin~orderMinutesMax 로 옮긴다. 칸끼리는 동시에 진행한다.
 */
export function recruitMinutes(soldierId: string): number {
  const { orderMinutesMin: lo, orderMinutesMax: hi } = MGMT.recruit;
  const t = soldierStrength01(soldierId);
  return Math.max(1, Math.round(lo + (hi - lo) * t));
}

let strengthRange: { lo: number; hi: number } | null = null;

/** 병종 평가 점수(표시용 soldierScore 와 같은 식, Lv.1). */
export function soldierPower(soldier: Soldier): number {
  const row = soldier.levels.find((l) => l.level === 1) ?? soldier.levels[0];
  const s = soldier.stats;
  return Math.round((row?.hp ?? 0) / 10 + (row?.atk ?? 0) * 2 + Math.max(0, (s.attackRange ?? 1) - 1) * 4 + (s.attackSpeed ?? 0) * 3 + (s.marchSpeed ?? 0) / 10);
}

/** 병종 강함 0(가장 약함)~1(가장 강함). 모르는 병종은 0.5. */
export function soldierStrength01(soldierId: string): number {
  const soldier = specs.soldiers.soldiers.find((s) => s.id === soldierId);
  if (!soldier) return 0.5;
  if (!strengthRange) {
    const all = specs.soldiers.soldiers.map(soldierPower);
    strengthRange = { lo: Math.min(...all), hi: Math.max(...all) };
  }
  const { lo, hi } = strengthRange;
  return hi > lo ? Math.max(0, Math.min(1, (soldierPower(soldier) - lo) / (hi - lo))) : 0.5;
}

export interface RecruitCheck {
  ok: boolean;
  reason: string | null;
  cost: Cost;
  minutes: number;
  queue: number;
  queueLimit: number;
  levelCap: number;
  /** 무료 모집권(정책 전쟁 준비)으로 비용이 면제되는가 */
  free?: boolean;
}

/** `team` 을 주면 그 팀의 정원·팀 상한도 확인한다(없는 열쇠면 새 팀). */
export function canRecruit(state: GameState, soldierId: string, count: number, team?: string): RecruitCheck {
  const soldier: Soldier | null = specs.soldiers.soldiers.find((s) => s.id === soldierId) ?? null;
  const building = recruitBuildingFor(state, soldierId);
  const levelCap = soldierLevelCap(state, soldierId);
  const base: RecruitCheck = {
    ok: false,
    reason: null,
    cost: recruitCost(soldierId, Math.max(1, count)),
    minutes: recruitMinutes(soldierId),
    queue: state.recruits.length,
    queueLimit: recruitQueueLimit(state),
    levelCap,
  };
  if (!soldier) return { ...base, reason: '알 수 없는 병종' };
  if (!building) return { ...base, reason: '모집할 수 있는 건물이 없습니다' };
  if (building.level < 1) return { ...base, reason: `${buildingDef(building.id)?.name ?? building.id}을(를) 먼저 건설하세요` };
  // 대표 요청(2026-12-26): 군영 레벨 1·2·5·7·10·12 에서 한 종씩 해제한 병종만 모집한다.
  if (!soldierReleased(state, soldierId)) return { ...base, reason: `${buildingDef(building.id)?.name ?? building.id}에서 먼저 해제하세요` };
  if (!Number.isFinite(count) || count < 1) return { ...base, reason: '수량이 올바르지 않습니다' };
  if (team) {
    const full = teamFullReason(state, soldierId, count, team);
    if (full) return { ...base, reason: full };
  }
  const free = recruitSlotsFree(state);
  if (free === 0) return { ...base, reason: `모집 대기열이 가득 찼습니다 (${base.queueLimit})` };
  if (count > free) return { ...base, reason: `모집 대기열 빈 칸이 ${free}개입니다(1칸에 1명)` };
  const reserveCount = state.reserve.reduce((n, s) => n + (s.soldierId === soldierId ? s.count : 0), 0);
  if (reserveCount + count > MGMT.party.reserveMax) return { ...base, reason: `예비 병력 상한 ${MGMT.party.reserveMax}기` };
  // 무료 모집권 1장 = 1칸(1명). 모자라는 인원만 비용을 낸다.
  const paid = Math.max(0, count - state.freebies.recruit);
  if (paid === 0) return { ...base, cost: {}, free: true, ok: true };
  base.cost = recruitCost(soldierId, paid);
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

function teamFullReason(state: GameState, soldierId: string, count: number, team: string): string | null {
  if (soldierOfTeam(team) !== soldierId) return '이 팀과 병종이 다릅니다';
  const known = state.army.some((s) => teamKey(s) === team) || pendingTeams(state).includes(team);
  if (!known && !teamSlotFree(state)) return `팀 상한 ${armyCap(state)}팀`;
  const room = teamRecruitRoom(state, team);
  if (count <= room) return null;
  const next = nextSquadCap(state);
  const hint = next ? ` · 거점 Lv.${next.level}에 ${next.cap}명` : '';
  return room === 0 ? `팀 정원 ${squadCap(state)}명이 찼습니다${hint}` : `이 팀에는 ${room}명만 더 모집할 수 있습니다${hint}`;
}

/**
 * 모집 시작: 고른 인원만큼 빈 칸을 하나씩 쓴다(1칸 = 1명). `intoArmy` 면 끝날 때 예비 대신 부대에 넣는다(v2 모집 창: [+] 군대 추가 → 병종 고르기 → 모집 = 새 부대).
 */
export function recruitSoldiers(state: GameState, soldierId: string, count: number, opts: { intoArmy?: boolean; team?: string } = {}): ActionResult {
  const check = canRecruit(state, soldierId, count, opts.team);
  if (!check.ok) return { ok: false, reason: check.reason };
  state.freebies.recruit = Math.max(0, state.freebies.recruit - count);
  pay(state, check.cost);
  const chance = policyValueByKind(state, 'recruitLevelChance');
  const endsAt = state.clockMinutes + Math.max(1, Math.round(check.minutes * Math.max(0.15, 1 - recruitTimeReductionPct(state) / 100)));
  let lucky = 0;
  for (let i = 0; i < count; i += 1) {
    const slot = state.recruits.length;
    const up = chance > 0 && recruitRoll(state, soldierId, slot + 1) < chance / 100;
    if (up) lucky += 1;
    state.recruits.push({
      id: `recruit:${state.seed}:${state.clockMinutes}:${slot}`,
      soldierId,
      count: 1,
      level: up ? Math.min(2, check.levelCap) : 1,
      endsAt,
      ...(opts.intoArmy ? { intoArmy: true } : {}),
      ...(opts.team ? { team: opts.team } : {}),
    });
  }
  state.log.push({
    at: state.clockMinutes,
    text: `${soldierById(soldierId).name} ${count}기 모집을 시작했습니다${lucky > 0 ? ` (Lv.2 모집 성공 ${lucky}기)` : ''}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

function recruitRoll(state: GameState, soldierId: string, slotNo: number): number {
  let h = state.seed ^ (state.clockMinutes * 2654435761) ^ slotNo;
  for (const ch of soldierId) h = Math.imul(h ^ ch.charCodeAt(0), 2246822519) >>> 0;
  return (h % 1000) / 1000 + 0.0001;
}

export function completeRecruits(state: GameState): void {
  const done = state.recruits.filter((r) => r.endsAt <= state.clockMinutes);
  if (done.length === 0) return;
  state.recruits = state.recruits.filter((r) => r.endsAt > state.clockMinutes);
  for (const order of done) {
    if (order.intoArmy) placeIntoArmy(state, order.soldierId, order.count, order.level, order.team);
    else addReserve(state, order.soldierId, order.count, order.level);
  }
}

/**
 * 모집이 끝난 병사를 부대에 넣는다.
 * - `team` 이 있으면 그 팀(없는 열쇠면 새 팀)에 넣는다. 훈련한 팀에도 들어간다(예비 병력을 배치할 때와 같다).
 * - 남으면(또는 팀이 안 적힌 예전 주문이면) 같은 병종·레벨 팀의 빈 자리 → 새 팀 → 예비 병력 순으로 간다.
 */
export function placeIntoArmy(state: GameState, soldierId: string, count: number, level: number, team?: string): void {
  let left = count;
  const cap = squadCap(state);
  const fill = (squad: SquadUnit | undefined): void => {
    if (!squad || left <= 0) return;
    const add = Math.min(left, Math.max(0, cap - squad.count));
    squad.count += add;
    left -= add;
  };
  const open = (key: string): void => {
    if (left <= 0 || state.army.length >= armyCap(state)) return;
    const add = Math.min(left, cap);
    state.army.push(newSquad(key, level, add));
    left -= add;
  };
  if (team) {
    const target = state.army.find((s) => teamKey(s) === team);
    if (target) fill(target);
    else open(team);
  }
  for (const squad of state.army) if (squad.soldierId === soldierId && squad.level === level) fill(squad);
  while (left > 0 && state.army.length < armyCap(state)) open(newTeamKey(state, soldierId, pendingTeams(state)));
  if (left > 0) addReserve(state, soldierId, left, level);
}

function newSquad(key: string, level: number, count: number): SquadUnit {
  const soldierId = soldierOfTeam(key);
  return { ...(key === soldierId ? {} : { id: key }), soldierId, level, count, heroId: null, equipmentIds: [] };
}

/** 모집 중인 병사가 들어갈 팀 열쇠(예비로 가는 주문은 null). */
function orderTeam(order: { soldierId: string; intoArmy?: boolean; team?: string }): string | null {
  return order.team ?? (order.intoArmy ? order.soldierId : null);
}

/** 이 팀으로 모집 중인 병사 수. */
export function pendingRecruits(state: GameState, key: string): number {
  return state.recruits.reduce((n, r) => n + (orderTeam(r) === key ? r.count : 0), 0);
}

/** 모집이 끝나면 새로 생길 팀들(아직 부대가 없는 열쇠). */
export function pendingTeams(state: GameState): string[] {
  const live = new Set(state.army.map(teamKey));
  return [...new Set(state.recruits.map(orderTeam).filter((k): k is string => k !== null && !live.has(k)))];
}

/** 이 팀(아직 없는 열쇠면 새 팀)에 더 모집할 수 있는 인원. 모집 중인 병사도 자리를 차지한다. */
export function teamRecruitRoom(state: GameState, key: string): number {
  const squad = state.army.find((s) => teamKey(s) === key);
  return Math.max(0, squadCap(state) - (squad?.count ?? 0) - pendingRecruits(state, key));
}

/** 팀을 하나 더 만들 수 있는가(모집 중인 새 팀 포함). */
export function teamSlotFree(state: GameState): boolean {
  return state.army.length + pendingTeams(state).length < armyCap(state);
}

export function addReserve(state: GameState, soldierId: string, count: number, level: number): void {
  const found = state.reserve.find((s) => s.soldierId === soldierId && s.level === level);
  if (found) found.count += count;
  else state.reserve.push({ soldierId, level, count, heroId: null, equipmentIds: [] });
}

/** 팀 열쇠로 팀을 찾는다. 병종 id 를 주면 그 병종의 첫 팀. */
export function squadOf(state: GameState, key: string): SquadUnit | undefined {
  return state.army.find((s) => teamKey(s) === key) ?? state.army.find((s) => s.soldierId === key);
}

/** 거점 레벨표 값(배열의 n번째 = Lv.n, 넘으면 마지막 값). */
function byCapitalLevel(table: readonly number[], level: number): number {
  return table[Math.max(0, Math.min(table.length, Math.floor(level)) - 1)];
}

/** 팀 수 상한: 거점 레벨표 + 정책. `party.maxSquads`(10팀)를 넘지 않는다. */
export function armyCap(state: GameState, level = capitalLevel(state)): number {
  return Math.min(MGMT.party.maxSquads, byCapitalLevel(MGMT.party.squadsByCapitalLevel, level) + policyValueByKind(state, 'armyCap'));
}

/** 팀당 인원 상한: 거점 레벨표(3→9명). 이미 더 많은 팀은 줄이지 않고, 새로 넣지만 못한다. */
export function squadCap(state: GameState, level = capitalLevel(state)): number {
  return byCapitalLevel(MGMT.party.soldiersByCapitalLevel, level);
}

/** 팀 정원이 다음에 늘어나는 거점 레벨(더 없으면 null). */
export function nextSquadCap(state: GameState): { level: number; cap: number } | null {
  const now = squadCap(state);
  for (let level = capitalLevel(state) + 1; level <= MGMT.party.soldiersByCapitalLevel.length; level += 1) {
    if (squadCap(state, level) > now) return { level, cap: squadCap(state, level) };
  }
  return null;
}

/** 예비 병력을 한 번에 배치할 수 있는 인원: 같은 병종 팀의 가장 큰 빈 자리, 없으면 새 팀 정원. 0 이면 자리가 없다. */
export function deployRoom(state: GameState, soldierId: string, have: number): number {
  const cap = squadCap(state);
  const room = Math.max(0, ...state.army.filter((s) => s.soldierId === soldierId).map((s) => cap - s.count));
  return Math.min(have, room > 0 ? room : teamSlotFree(state) ? cap : 0);
}

export function deploySquad(state: GameState, soldierId: string, count: number): ActionResult {
  const reserve = state.reserve.find((s) => s.soldierId === soldierId);
  if (!reserve || reserve.count < count) return { ok: false, reason: '예비 병력이 부족합니다' };
  // 같은 병종 팀 중 자리가 있는 팀 → 없으면 새 팀
  const same = state.army.filter((s) => s.soldierId === soldierId);
  const squad = same.find((s) => s.count + count <= squadCap(state)) ?? (teamSlotFree(state) ? undefined : same[0]);
  if (!squad && !teamSlotFree(state)) return { ok: false, reason: `부대 상한 ${armyCap(state)}` };
  if ((squad?.count ?? 0) + count > squadCap(state)) return { ok: false, reason: `부대당 최대 ${squadCap(state)}기` };
  reserve.count -= count;
  if (reserve.count <= 0) state.reserve = state.reserve.filter((s) => s !== reserve);
  if (squad) squad.count += count;
  else state.army.push(newSquad(newTeamKey(state, soldierId, pendingTeams(state)), reserve.level, count));
  return { ok: true, reason: null };
}

export function recallSquad(state: GameState, key: string, count: number): ActionResult {
  const squad = squadOf(state, key);
  if (!squad || squad.count < count) return { ok: false, reason: '부대 병력이 부족합니다' };
  squad.count -= count;
  addReserve(state, squad.soldierId, count, squad.level);
  if (squad.count <= 0) state.army = state.army.filter((s) => s !== squad);
  return { ok: true, reason: null };
}

/** 훈련 시간(분) = trainMinutesPerLevel × 목표 레벨, 모집 시간 감소(훈련장·정책)를 함께 받는다. */
export function trainMinutes(state: GameState, targetLevel: number): number {
  const raw = MGMT.recruit.trainMinutesPerLevel * targetLevel;
  return Math.max(1, Math.round(raw * Math.max(0.15, 1 - recruitTimeReductionPct(state) / 100)));
}

/** 레벨을 올릴 대상: 팀 열쇠면 그 팀, 팀이 없는 병종 id 면 예비 병력. */
function levelTarget(state: GameState, key: string): { unit: SquadUnit | undefined; key: string; soldierId: string } {
  const squad = squadOf(state, key);
  const soldierId = soldierOfTeam(key);
  return { unit: squad ?? state.reserve.find((s) => s.soldierId === soldierId), key: squad ? teamKey(squad) : soldierId, soldierId };
}

export function trainingOf(state: GameState, team: string): TrainingOrder | undefined {
  const { key } = levelTarget(state, team);
  return (state.trainings ?? []).find((t) => t.soldierId === key);
}

/** 훈련: 비용을 내면 훈련 시간 뒤 그 팀의 레벨이 1 오른다(군영 레벨표까지). 병종의 첫 팀은 같은 병종 예비 병력도 함께 오른다. */
const NO_LEVEL_REASON = '병기는 레벨이 없습니다';

export function canTrain(state: GameState, team: string): { ok: boolean; reason: string | null; cost: Cost; level: number; cap: number; free?: boolean; minutes: number } {
  const { unit: squad, key, soldierId } = levelTarget(state, team);
  const cap = soldierLevelCap(state, soldierId);
  const minutes = trainMinutes(state, (squad?.level ?? 1) + 1);
  if (!squad) return { ok: false, reason: '해당 병종이 없습니다', cost: {}, level: 1, cap, minutes };
  if (!soldierHasLevels(soldierId)) return { ok: false, reason: NO_LEVEL_REASON, cost: {}, level: 1, cap, minutes };
  if (trainingOf(state, key)) return { ok: false, reason: '훈련 중입니다', cost: {}, level: squad.level, cap, minutes };
  if (squad.level >= cap) return { ok: false, reason: `훈련 상한 Lv.${cap} (군영 레벨 필요)`, cost: {}, level: squad.level, cap, minutes };
  const cost = recruitCost(soldierId, squad.count, squad.level + 1);
  if ((state.trainings ?? []).length >= trainQueueLimit()) return { ok: false, reason: `훈련 대기열 ${trainQueueLimit()}칸이 가득 찼습니다`, cost, level: squad.level, cap, minutes };
  if (state.freebies.train > 0) return { ok: true, reason: null, cost: {}, level: squad.level, cap, free: true, minutes };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost, level: squad.level, cap, minutes };
  return { ok: true, reason: null, cost, level: squad.level, cap, minutes };
}

/** 동시에 걸 수 있는 훈련 수. */
export function trainQueueLimit(): number {
  return MGMT.recruit.trainQueueSize;
}

function startTraining(state: GameState, team: string, level: number, how: string): void {
  const minutes = trainMinutes(state, level + 1);
  state.trainings = state.trainings ?? [];
  const { key, soldierId } = levelTarget(state, team);
  state.trainings.push({ soldierId: key, toLevel: level + 1, endsAt: state.clockMinutes + minutes });
  state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierId).name} ${how}을(를) 시작했습니다 — ${minutes}분 뒤 Lv.${level + 1}.`, kind: 'info' });
}

export function trainSquad(state: GameState, team: string): ActionResult {
  const check = canTrain(state, team);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (check.free) state.freebies.train = Math.max(0, state.freebies.train - 1);
  else pay(state, check.cost);
  startTraining(state, team, check.level, '훈련');
  return { ok: true, reason: null };
}

function setTeamLevel(state: GameState, team: string, level: number): void {
  const { key } = levelTarget(state, team);
  for (const squad of state.army) if (teamKey(squad) === key) squad.level = Math.max(squad.level, level);
  // 병종 id 가 열쇠인 첫 팀은 같은 병종 예비 병력과 함께 오른다.
  for (const stack of state.reserve) if (stack.soldierId === key) stack.level = Math.max(stack.level, level);
}

/** 끝난 훈련을 반영한다. */
export function completeTrainings(state: GameState): void {
  const list = state.trainings ?? [];
  const done = list.filter((t) => t.endsAt <= state.clockMinutes);
  if (done.length === 0) return;
  state.trainings = list.filter((t) => t.endsAt > state.clockMinutes);
  for (const order of done) {
    setTeamLevel(state, order.soldierId, order.toLevel);
    state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierOfTeam(order.soldierId)).name} 훈련 완료 — Lv.${order.toLevel}.`, kind: 'info' });
  }
}

/** 두루마리 레벨업 비용: 1레벨 올릴 때마다 scrollsPerLevel 개(management.json scrollTraining, 기본 1개). */
export function scrollTrainCost(_targetLevel: number): number {
  return MGMT.scrollTraining.scrollsPerLevel;
}

type ItemLevelCheck = { ok: boolean; reason: string | null; cost: Cost; level: number; cap: number };

function itemLevelBase(state: GameState, team: string): ItemLevelCheck | { squad: SquadUnit; cap: number } {
  const { unit: squad, key, soldierId } = levelTarget(state, team);
  const cap = soldierLevelCap(state, soldierId);
  if (!squad) return { ok: false, reason: '해당 병종이 없습니다', cost: {}, level: 1, cap };
  if (!soldierHasLevels(soldierId)) return { ok: false, reason: NO_LEVEL_REASON, cost: {}, level: 1, cap };
  if (trainingOf(state, key)) return { ok: false, reason: '훈련 중입니다', cost: {}, level: squad.level, cap };
  if (squad.level >= cap) return { ok: false, reason: `훈련 상한 Lv.${cap} (군영 레벨 필요)`, cost: {}, level: squad.level, cap };
  return { squad, cap };
}

/** 경험치 두루마리로 바로 레벨업(자원·훈련 시간 없이 두루마리만 낸다). */
export function canTrainWithScroll(state: GameState, team: string): ItemLevelCheck {
  const base = itemLevelBase(state, team);
  if ('ok' in base) return base;
  const cost: Cost = { scroll: scrollTrainCost(base.squad.level + 1) };
  if (!canPay(state, cost)) return { ok: false, reason: `경험치 두루마리 ${cost.scroll}개 필요`, cost, level: base.squad.level, cap: base.cap };
  return { ok: true, reason: null, cost, level: base.squad.level, cap: base.cap };
}

/** 승급패: 훈련 없이 레벨 +1(1개 소모). */
export function canPromote(state: GameState, team: string): ItemLevelCheck {
  const base = itemLevelBase(state, team);
  if ('ok' in base) return base;
  const cost: Cost = { levelUp: 1 };
  if (!canPay(state, cost)) return { ok: false, reason: '승급패가 없습니다', cost, level: base.squad.level, cap: base.cap };
  return { ok: true, reason: null, cost, level: base.squad.level, cap: base.cap };
}

export function trainSquadWithScroll(state: GameState, team: string): ActionResult {
  const check = canTrainWithScroll(state, team);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  setTeamLevel(state, team, check.level + 1);
  state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierOfTeam(team)).name}을(를) 경험치 두루마리로 Lv.${check.level + 1}로 올렸습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

/** 승급패: 훈련 시간 없이 바로 레벨 +1. */
export function promoteSquad(state: GameState, team: string): ActionResult {
  const check = canPromote(state, team);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  setTeamLevel(state, team, check.level + 1);
  state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierOfTeam(team)).name}을(를) 승급패로 Lv.${check.level + 1}로 올렸습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

// ── 영웅 ────────────────────────────────────────────────────────────────────

export function heroOf(state: GameState, heroId: string): HeroState | undefined {
  return state.heroes.find((h) => h.id === heroId);
}

export function heroDef(heroId: string): Hero | null {
  return specs.heroes.heroes.find((h) => h.id === heroId) ?? null;
}

export function heroSlots(state: GameState): number {
  const rule = buildingRule('heroHall');
  let slots = 0;
  const level = buildingLevel(state, 'heroHall');
  for (const [unlockLevel, count] of Object.entries(rule?.heroSlots ?? { '1': 1 })) {
    if (level >= Number(unlockLevel)) slots = Math.max(slots, count);
  }
  return slots;
}

export function ownedSoldierIds(state: GameState): string[] {
  return [...new Set([...state.army, ...state.reserve].map((s) => s.soldierId))];
}

/** 공봉 후보: 아직 보유하지 않았고, 보유 병종에 빙의할 수 있는 영웅. */
export function availableHeroes(state: GameState): Hero[] {
  const owned = new Set(state.heroes.map((h) => h.id));
  const soldiers = new Set(ownedSoldierIds(state));
  return specs.heroes.heroes.filter((h) => !owned.has(h.id) && h.boundSoldierId && soldiers.has(h.boundSoldierId));
}

/** 영웅 HP·공격력(스펙 범위 중간값). grade 를 주면 초상화 강화 배율(5·3·1급·운명)을 곱한다. */
export function heroBattleBonus(heroId: string, grade?: number): { hp: number; atk: number } {
  const hero = heroDef(heroId);
  if (!hero) return { hp: 0, atk: 0 };
  const mul = grade === undefined ? 1 : heroStatMul(grade);
  const hp = hero.stats.hp ? Math.round(((hero.stats.hp.min + hero.stats.hp.max) / 2) * mul) : 0;
  const atk = hero.stats.atk ? Math.round(((hero.stats.atk.min + hero.stats.atk.max) / 2) * mul) : 0;
  return { hp, atk };
}

export function canAcquireHero(state: GameState, heroId: string): { ok: boolean; reason: string | null; cost: Cost } {
  const hero = heroDef(heroId);
  const cost = { ...MGMT.hero.cost };
  if (!hero) return { ok: false, reason: '알 수 없는 영웅', cost };
  if (heroOf(state, heroId)) return { ok: false, reason: '이미 보유한 영웅', cost };
  if (state.heroes.length >= heroSlots(state)) return { ok: false, reason: `영웅 슬롯 ${heroSlots(state)}명 가득 (영웅 전당 레벨 필요)`, cost };
  if (!hero.boundSoldierId || !ownedSoldierIds(state).includes(hero.boundSoldierId)) {
    return { ok: false, reason: '빙의할 병종을 먼저 보유하세요', cost };
  }
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost };
  return { ok: true, reason: null, cost };
}

export function acquireHero(state: GameState, heroId: string): ActionResult {
  const check = canAcquireHero(state, heroId);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  const draw = firstDraw(state.seed, heroId);
  state.heroes.push({ id: heroId, level: 1, acquiredAt: state.clockMinutes, ...draw });
  state.log.push({
    at: state.clockMinutes,
    text: `${heroDef(heroId)?.name ?? heroId}을(를) 공봉했습니다 (초상화 ${gradeName(draw.grade)}).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

// ── 영웅 초상화 다시 그리기(M4) ──

export function canRedrawHero(state: GameState, heroId: string): { ok: boolean; reason: string | null; cost: Cost } {
  const hero = heroOf(state, heroId);
  if (!hero) return { ok: false, reason: '보유하지 않은 영웅', cost: {} };
  const cost: Cost = { coin: redrawCoinCost(hero.grade) };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost };
  return { ok: true, reason: null, cost };
}

/** 초상화를 다시 그린다: 급수 승급(확률·천장)과 재능 재추첨. */
export function redrawHero(state: GameState, heroId: string): ActionResult {
  const check = canRedrawHero(state, heroId);
  if (!check.ok) return { ok: false, reason: check.reason };
  const hero = heroOf(state, heroId);
  if (!hero) return { ok: false, reason: '보유하지 않은 영웅' };
  pay(state, check.cost);
  const before = hero.grade;
  Object.assign(hero, redrawResult(state.seed, hero));
  const promoted = hero.grade > before;
  state.log.push({
    at: state.clockMinutes,
    text: `${heroDef(heroId)?.name ?? heroId} 초상화를 다시 그렸습니다${promoted ? ` — ${gradeName(before)} → ${gradeName(hero.grade)} 승급!` : ` (${gradeName(hero.grade)}, 재능 변경)`}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 다음 승급까지 남은 다시 그리기(천장). 운명이면 null. */
export function redrawsToPity(hero: HeroState): number | null {
  if (hero.grade >= maxGrade()) return null;
  const pity = specs.management.talent.pityRedraws[gradeName(hero.grade)];
  return pity === undefined ? null : Math.max(1, pity - hero.redraws);
}

/** `team`: 팀 열쇠(병종 id 면 그 병종의 첫 팀). */
export function canEmbody(state: GameState, heroId: string, team: string): { ok: boolean; reason: string | null } {
  const hero = heroDef(heroId);
  if (!hero) return { ok: false, reason: '알 수 없는 영웅' };
  if (!heroOf(state, heroId)) return { ok: false, reason: '보유하지 않은 영웅' };
  const soldierId = soldierOfTeam(team);
  const squad = squadOf(state, team);
  if (!squad) return { ok: false, reason: '출전 부대에 그 병종이 없습니다' };
  if (hero.boundSoldierId !== soldierId) return { ok: false, reason: `빙의 병종이 다릅니다 (${hero.boundSoldierName})` };
  if (state.army.some((s) => s.heroId === heroId && s.soldierId !== soldierId)) return { ok: false, reason: '이미 다른 부대에 빙의 중' };
  return { ok: true, reason: null };
}

export function embodyHero(state: GameState, heroId: string, team: string): ActionResult {
  const check = canEmbody(state, heroId, team);
  if (!check.ok) return { ok: false, reason: check.reason };
  for (const squad of state.army) if (squad.heroId === heroId) squad.heroId = null;
  const squad = squadOf(state, team);
  if (!squad) return { ok: false, reason: '부대가 없습니다' };
  squad.heroId = heroId;
  state.log.push({
    at: state.clockMinutes,
    text: `${heroDef(heroId)?.name ?? heroId}이(가) ${soldierById(squad.soldierId).name} 부대에 빙의했습니다.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

export function releaseHero(state: GameState, team: string): void {
  const squad = squadOf(state, team);
  if (squad) squad.heroId = null;
}

// ── 장비 ────────────────────────────────────────────────────────────────────

export function equipmentDef(itemId: string): Equipment | null {
  return specs.equipment.equipment.find((e) => e.id === itemId) ?? null;
}

export function smithyLevel(state: GameState): number {
  return buildingLevel(state, 'smithy');
}

export function equipmentUnlockLevel(item: Equipment): number {
  if (item.kind === 'exclusive') return MGMT.buildings.smithy?.exclusiveUnlockLevels?.[0] ?? 10;
  return item.unlock.smithyLevel ?? MGMT.buildings.smithy?.refineUnlockLevel ?? 1;
}

/** 재제작마다 자라는 장비(명광 갑옷·백참도)인가. */
export function isGrowthItem(itemId: string): boolean {
  return itemId in MGMT.craft.growthStats;
}

/** 일반 장비 효과 풀의 후보: 수치화된 일반 장비 효과(성장 장비 제외). */
function poolCandidates(): string[] {
  return specs.equipmentEffects.items
    .filter((e) => e.kind === 'general' && e.effects.length > 0 && !isGrowthItem(e.id))
    .map((e) => e.id);
}

/**
 * 이번 대전에 등장하는 일반 장비 효과 8종(원작 규칙). 대전 시드로 정해져 세이브에 따로 두지 않는다.
 */
export function craftEffectPool(state: GameState): string[] {
  const rng = mulberry32((state.seed ^ hashSeed('craft-effect-pool')) >>> 0);
  return shuffle(rng, poolCandidates()).slice(0, MGMT.craft.effectPoolSize);
}

/** 풀 중 지금 대장간 레벨로 해금된 효과. */
export function unlockedPoolEffects(state: GameState): string[] {
  const level = smithyLevel(state);
  return craftEffectPool(state).filter((id) => {
    const item = equipmentDef(id);
    return item ? level >= equipmentUnlockLevel(item) : false;
  });
}

/** 전용 무기 제작 가능 수(대장간 Lv.10·18 에 하나씩). */
export function exclusiveCraftLimit(state: GameState): number {
  const levels = MGMT.buildings.smithy?.exclusiveUnlockLevels ?? [10];
  return levels.filter((lv) => smithyLevel(state) >= lv).length;
}

export function exclusiveOwned(state: GameState): number {
  return state.equipment.filter((e) => equipmentDef(e.itemId)?.kind === 'exclusive').length;
}

export function craftableEquipment(state: GameState): Equipment[] {
  const level = smithyLevel(state);
  return specs.equipment.equipment.filter((item) => level >= equipmentUnlockLevel(item));
}

export function craftCost(item: Equipment): Cost {
  const mul = MGMT.craft.costMulByKind[item.kind] ?? 1;
  return econCost(scaleCost(MGMT.craft.baseCost, mul));
}

export function canCraft(state: GameState, itemId: string): { ok: boolean; reason: string | null; cost: Cost; free: boolean } {
  const item = equipmentDef(itemId);
  const free = state.freebies.craft > 0;
  if (!item) return { ok: false, reason: '알 수 없는 장비', cost: {}, free };
  const cost = free ? {} : craftCost(item);
  if (smithyLevel(state) < equipmentUnlockLevel(item)) {
    return { ok: false, reason: `대장간 Lv.${equipmentUnlockLevel(item)} 필요`, cost: craftCost(item), free };
  }
  if (item.kind === 'exclusive' && exclusiveOwned(state) >= exclusiveCraftLimit(state)) {
    const next = (MGMT.buildings.smithy?.exclusiveUnlockLevels ?? []).find((lv) => smithyLevel(state) < lv);
    return { ok: false, reason: next ? `전용 무기는 대장간 Lv.${next}에 하나 더 해금됩니다` : '전용 무기를 더 만들 수 없습니다', cost, free };
  }
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost, free };
  return { ok: true, reason: null, cost, free };
}

function equipmentRng(state: GameState, salt: string): () => number {
  return mulberry32((state.seed ^ hashSeed(salt)) >>> 0);
}

/** 일반 장비 효과 2개를 해금된 풀에서 무작위로 고른다(원작: 제작 시 8종 중 2가지). */
function rollPoolEffects(state: GameState, rng: () => number): EquipmentEffectRef[] {
  const pool = unlockedPoolEffects(state);
  return shuffle(rng, pool)
    .slice(0, MGMT.craft.effectsPerItem)
    .map((id) => ({ itemId: id, roll: Math.round(rng() * 1000) / 1000 }));
}

function initialEffects(state: GameState, item: Equipment, rng: () => number): EquipmentEffectRef[] {
  if (item.kind === 'exclusive' || isGrowthItem(item.id)) {
    const mapped = (equipmentEffectEntry(item.id)?.effects.length ?? 0) > 0;
    return mapped ? [{ itemId: item.id, roll: Math.round(rng() * 1000) / 1000 }] : [];
  }
  return rollPoolEffects(state, rng);
}

function useCraftCost(state: GameState, cost: Cost, free: boolean): void {
  if (free) state.freebies.craft = Math.max(0, state.freebies.craft - 1);
  else pay(state, cost);
}

export function craftEquipment(state: GameState, itemId: string): { ok: boolean; reason: string | null; inst: EquipmentInst | null } {
  const check = canCraft(state, itemId);
  if (!check.ok) return { ok: false, reason: check.reason, inst: null };
  const item = equipmentDef(itemId);
  if (!item) return { ok: false, reason: '알 수 없는 장비', inst: null };
  useCraftCost(state, check.cost, check.free);
  const id = `eq:${state.seed}:${state.clockMinutes}:${state.equipment.length}`;
  const inst: EquipmentInst = {
    id,
    itemId,
    refine: 0,
    hp: rollStat(state, itemId, 'hp'),
    atk: rollStat(state, itemId, 'atk'),
    equippedSoldierId: null,
    effects: initialEffects(state, item, equipmentRng(state, `craft:${id}`)),
    recrafts: 0,
    growth: (MGMT.craft.growthStats[itemId] ?? []).map(() => 0),
    effectsRolledAt: state.clockMinutes,
  };
  if (item.kind === 'exclusive') {
    inst.options = initialOptions(state.seed, id);
    inst.optionRerolls = 0;
  }
  state.equipment.push(inst);
  const names = inst.effects.map((e) => equipmentDef(e.itemId)?.name ?? e.itemId).join('·');
  state.log.push({
    at: state.clockMinutes,
    text: `${item.name}을(를) 제작했습니다${names && item.kind === 'general' && !isGrowthItem(itemId) ? ` (효과: ${names})` : ''}${check.free ? ' — 무료 제작권 사용' : ''}.`,
    kind: 'info',
  });
  return { ok: true, reason: null, inst };
}

function rollStat(state: GameState, itemId: string, key: 'hp' | 'atk', salt = 0): number {
  const item = equipmentDef(itemId);
  const range = item?.stats[key];
  if (!range) return 0;
  let h = state.seed ^ (state.equipment.length + 1) * 2654435761 ^ Math.imul(salt, 0x85ebca6b);
  for (const ch of itemId + key) h = Math.imul(h ^ ch.charCodeAt(0), 2246822519) >>> 0;
  const t = (h % 10000) / 10000;
  return Math.round(range.min + (range.max - range.min) * t);
}

export function equipmentOf(state: GameState, instId: string): EquipmentInst | undefined {
  return state.equipment.find((e) => e.id === instId);
}

// ── 재제작 ──

export function canRecraft(state: GameState, instId: string): { ok: boolean; reason: string | null; cost: Cost; free: boolean } {
  const inst = equipmentOf(state, instId);
  const free = state.freebies.craft > 0;
  if (!inst) return { ok: false, reason: '알 수 없는 장비', cost: {}, free };
  const item = equipmentDef(inst.itemId);
  if (!item) return { ok: false, reason: '알 수 없는 장비', cost: {}, free };
  const cost = free ? {} : econCost({ ...MGMT.craft.recraftCost });
  if (item.kind === 'exclusive') return { ok: false, reason: '전용 무기는 재제작하지 않습니다', cost, free };
  if (smithyLevel(state) < equipmentUnlockLevel(item)) return { ok: false, reason: `대장간 Lv.${equipmentUnlockLevel(item)} 필요`, cost, free };
  if (isGrowthItem(inst.itemId) && inst.recrafts >= MGMT.craft.growthMaxRecrafts) {
    return { ok: false, reason: `재제작 최대 ${MGMT.craft.growthMaxRecrafts}회`, cost, free };
  }
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost, free };
  return { ok: true, reason: null, cost, free };
}

/**
 * 재제작: 일반 장비는 효과 2개·능력치를 다시 굴리고, 명광 갑옷·백참도는 두 속성 중 하나가 +1% 자란다.
 * 정책 `재점화` 가 있으면 확률로 무료 재제작권을 1장 얻는다.
 */
export function recraftEquipment(state: GameState, instId: string): ActionResult {
  const check = canRecraft(state, instId);
  if (!check.ok) return { ok: false, reason: check.reason };
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  useCraftCost(state, check.cost, check.free);
  inst.recrafts += 1;
  const rng = equipmentRng(state, `recraft:${inst.id}:${inst.recrafts}`);
  const name = equipmentDef(inst.itemId)?.name ?? inst.itemId;
  let detail: string;
  if (isGrowthItem(inst.itemId)) {
    const stats = MGMT.craft.growthStats[inst.itemId];
    while (inst.growth.length < stats.length) inst.growth.push(0);
    const index = Math.floor(rng() * stats.length);
    inst.growth[index] += MGMT.craft.growthPctPerRecraft;
    detail = `${growthLabel(stats[index])} +${MGMT.craft.growthPctPerRecraft}%`;
  } else {
    inst.before = { hp: inst.hp, atk: inst.atk, effects: inst.effects, effectsRolledAt: inst.effectsRolledAt };
    inst.effects = rollPoolEffects(state, rng);
    inst.effectsRolledAt = state.clockMinutes;
    inst.hp = rollStat(state, inst.itemId, 'hp', inst.recrafts);
    inst.atk = rollStat(state, inst.itemId, 'atk', inst.recrafts);
    detail = `효과: ${inst.effects.map((e) => equipmentDef(e.itemId)?.name ?? e.itemId).join('·') || '없음'}`;
  }
  const refund = policyValueByKind(state, 'recraftFreeChance');
  const lucky = refund > 0 && rng() * 100 < refund;
  if (lucky) state.freebies.craft += 1;
  state.log.push({
    at: state.clockMinutes,
    text: `${name} 재제작 ${inst.recrafts}회 (${detail})${lucky ? ' — 재점화: 무료 재제작권 +1' : ''}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 되돌리기: 마지막 재제작 직전의 효과·능력치로 한 번 되돌린다. 쓴 자원은 돌려받지 않는다. */
export function canUndoRecraft(state: GameState, instId: string): ActionResult {
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  if (!inst.before) return { ok: false, reason: '되돌릴 재제작이 없습니다' };
  return { ok: true, reason: null };
}

export function undoRecraft(state: GameState, instId: string): ActionResult {
  const check = canUndoRecraft(state, instId);
  if (!check.ok) return check;
  const inst = equipmentOf(state, instId);
  if (!inst?.before) return { ok: false, reason: '되돌릴 재제작이 없습니다' };
  const { hp, atk, effects, effectsRolledAt } = inst.before;
  Object.assign(inst, { hp, atk, effects, effectsRolledAt });
  delete inst.before;
  state.log.push({ at: state.clockMinutes, text: `${equipmentDef(inst.itemId)?.name ?? inst.itemId}을(를) 재제작 전으로 되돌렸습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

function growthLabel(stat: string): string {
  switch (stat) {
    case 'atkPct':
      return '공격력';
    case 'hpPct':
      return '최대 HP';
    case 'lifestealPct':
      return '흡혈률';
    case 'damageReductionPct':
      return '피해 감소율';
    default:
      return stat;
  }
}

// ── 제련 ──

/** 이 장비의 제련 상한(전용 무기는 대장간 Lv.14·18 단계). */
export function refineCap(state: GameState, inst: EquipmentInst): number {
  const item = equipmentDef(inst.itemId);
  if (item?.kind !== 'exclusive') return MGMT.refine.maxLevel;
  let cap = 0;
  for (const [lv, max] of Object.entries(MGMT.craft.exclusiveRefineCaps)) {
    if (smithyLevel(state) >= Number(lv)) cap = Math.max(cap, max);
  }
  return Math.min(MGMT.refine.maxLevel, cap);
}

export function canRefine(state: GameState, instId: string): { ok: boolean; reason: string | null; cost: Cost; refine: number } {
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비', cost: {}, refine: 0 };
  const next = inst.refine + 1;
  if (inst.refine >= MGMT.refine.maxLevel) return { ok: false, reason: `제련 최대 Lv.${MGMT.refine.maxLevel}`, cost: {}, refine: inst.refine };
  if (smithyLevel(state) < (MGMT.buildings.smithy?.refineUnlockLevel ?? 1)) {
    return { ok: false, reason: '대장간이 필요합니다', cost: {}, refine: inst.refine };
  }
  const cap = refineCap(state, inst);
  if (inst.refine >= cap) {
    const nextLv = Object.keys(MGMT.craft.exclusiveRefineCaps).map(Number).sort((a, b) => a - b).find((lv) => smithyLevel(state) < lv);
    return { ok: false, reason: nextLv ? `전용 무기 제련은 대장간 Lv.${nextLv} 필요` : `제련 최대 Lv.${cap}`, cost: {}, refine: inst.refine };
  }
  const cost: Cost = econCost({ iron: MGMT.refine.ironPerLevel * next, coin: MGMT.refine.coinPerLevel * next });
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost, refine: inst.refine };
  return { ok: true, reason: null, cost, refine: inst.refine };
}

/** 고정기 제련: 철 대신 고정기를 쓴다(동전은 그대로). */
export function canRefineWithFixer(state: GameState, instId: string): { ok: boolean; reason: string | null; cost: Cost; refine: number } {
  const base = canRefine(state, instId);
  if (base.reason && Object.keys(base.cost).length === 0) return base;
  const cost: Cost = { fixer: MGMT.refine.fixerPerRefine, coin: base.cost.coin ?? 0 };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: lack.fixer ? `고정기 ${cost.fixer}개 필요` : `자원 부족: ${Object.keys(lack).join('·')}`, cost, refine: base.refine };
  return { ok: true, reason: null, cost, refine: base.refine };
}

export function refineEquipmentWithFixer(state: GameState, instId: string): ActionResult {
  return applyRefine(state, instId, canRefineWithFixer(state, instId), ' (고정기)');
}

export function refineEquipment(state: GameState, instId: string): ActionResult {
  return applyRefine(state, instId, canRefine(state, instId), '');
}

function applyRefine(state: GameState, instId: string, check: { ok: boolean; reason: string | null; cost: Cost }, suffix: string): ActionResult {
  if (!check.ok) return { ok: false, reason: check.reason };
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  pay(state, check.cost);
  inst.refine += 1;
  state.log.push({
    at: state.clockMinutes,
    text: `${equipmentDef(inst.itemId)?.name ?? inst.itemId}을(를) Lv.${inst.refine}로 제련했습니다${suffix}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 제련 보정을 포함한 장비 능력치. */
export function equipmentStats(inst: EquipmentInst): { hp: number; atk: number } {
  const mul = 1 + MGMT.refine.atkMulPerLevel * inst.refine;
  const hpMul = 1 + MGMT.refine.hpMulPerLevel * inst.refine;
  return { hp: Math.round(inst.hp * hpMul), atk: Math.round(inst.atk * mul) };
}

/** 시간 깃발: 효과를 굴린 뒤 지난 계절 수(계절이 바뀔 때마다 1). */
export function seasonsHeld(state: GameState, inst: EquipmentInst): number {
  const len = specs.victory.calendar.minutesPerSeason;
  return Math.max(0, Math.floor(state.clockMinutes / len) - Math.floor((inst.effectsRolledAt ?? 0) / len));
}

/**
 * 장비 인스턴스의 전투 효과(굴림값·병사 레벨을 풀어서). 성장 장비는 성장치가 정적 효과가 된다.
 * @param seasons 시간 깃발 성장에 쓸 지난 계절 수(seasonsHeld)
 */
export function equipmentCombatEffects(inst: EquipmentInst, level: number, seasons = 0): CombatEffect[] {
  const out: CombatEffect[] = [];
  for (const ref of inst.effects ?? []) {
    const entry = equipmentEffectEntry(ref.itemId);
    for (const effect of entry?.effects ?? []) {
      if (effect.kind === 'growth') continue;
      if (effect.kind === 'seasonGrowth') {
        // 위키: HP 형(계절당 HP (3+레벨)×10) 또는 공격력 형(계절당 공격력 3+레벨) 중 하나 — 굴림값으로 정한다.
        const per = effect.value + level;
        if (seasons > 0) out.push(ref.roll < 0.5 ? { kind: 'hpFlat', value: per * 10 * seasons, scope: 'unit' } : { kind: 'atkFlat', value: per * seasons, scope: 'unit' });
        continue;
      }
      out.push({ ...resolveEffect(effect, ref.roll, level), origin: 'equipment' });
    }
  }
  const stats = MGMT.craft.growthStats[inst.itemId] ?? [];
  stats.forEach((kind, i) => {
    const value = inst.growth?.[i] ?? 0;
    if (value > 0) out.push({ kind, value, scope: 'unit' });
  });
  out.push(...optionCombatEffects(inst.options));
  return out;
}

/** 패널 표시용 장비 효과 요약. */
export function equipmentEffectSummary(inst: EquipmentInst, level = 1): string[] {
  // 전용 무기 랜덤 옵션은 옵션 목록에 따로 보여 주므로 여기서는 뺀다.
  const lines = equipmentCombatEffects({ ...inst, options: undefined }, level).map((e) => effectLabel(e));
  if (isGrowthItem(inst.itemId)) lines.unshift(`재제작 ${inst.recrafts}/${MGMT.craft.growthMaxRecrafts}`);
  return lines;
}

/**
 * 장비에 붙은 효과 문장(장비마다 한 줄). 문장의 `[20-50]` 범위는 이 장비에 굴려진 값으로 바꾼다.
 * 엔진이 굴리지 않는 범위는 원문 그대로 둔다.
 */
export function equipmentEffectTexts(inst: EquipmentInst): { itemId: string; text: string }[] {
  return (inst.effects ?? []).flatMap((ref) => {
    const item = equipmentDef(ref.itemId);
    if (!item) return [];
    const rolled = (equipmentEffectEntry(ref.itemId)?.effects ?? []).flatMap((e) => {
      const r = resolveEffect(e, ref.roll, 0);
      return [
        { range: e.range, value: r.value },
        { range: e.chanceRange, value: r.chancePct },
        { range: e.extraRange, value: r.extra },
      ];
    });
    const text = item.effectText.replace(/\[(\d+)-(\d+)\]/g, (raw, a: string, b: string) => {
      const hit = rolled.find(({ range }) => range && Math.min(...range.map(Math.abs)) === Number(a) && Math.max(...range.map(Math.abs)) === Number(b));
      return hit?.value === undefined ? raw : String(Math.round(Math.abs(hit.value) * 10) / 10);
    });
    return [{ itemId: ref.itemId, text }];
  });
}

export function canEquip(state: GameState, instId: string, soldierId: string): { ok: boolean; reason: string | null } {
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  const item = equipmentDef(inst.itemId);
  if (!item) return { ok: false, reason: '알 수 없는 장비' };
  if (!squadOf(state, soldierId)) return { ok: false, reason: '출전 부대에 그 병종이 없습니다' };
  if (item.forSoldierId && item.forSoldierId !== soldierId) {
    return { ok: false, reason: `${soldierById(item.forSoldierId).name} 전용 장비` };
  }
  const occupant = state.equipment.find((e) => e.equippedSoldierId === soldierId && equipmentDef(e.itemId)?.slot === item.slot);
  if (occupant && occupant.id !== inst.id) return { ok: false, reason: '같은 슬롯에 장비가 있습니다' };
  return { ok: true, reason: null };
}

export function equipItem(state: GameState, instId: string, soldierId: string): ActionResult {
  const check = canEquip(state, instId, soldierId);
  if (!check.ok) return { ok: false, reason: check.reason };
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  inst.equippedSoldierId = soldierId;
  return { ok: true, reason: null };
}

export function unequipItem(state: GameState, instId: string): void {
  const inst = equipmentOf(state, instId);
  if (inst) inst.equippedSoldierId = null;
}

export function equipmentFor(state: GameState, soldierId: string): EquipmentInst[] {
  return state.equipment.filter((e) => e.equippedSoldierId === soldierId);
}

// ── 정책 ────────────────────────────────────────────────────────────────────

export function policyDef(policyId: string): Policy | null {
  return specs.policies.policies.find((p) => p.id === policyId) ?? null;
}

/** 거점 내정으로 반포한 정책의 효과 레벨(반포하지 않았으면 0). */
export function governancePolicyLevel(state: GameState, policyId: string): number {
  return state.governance?.slots.includes(policyId) ? MGMT.governance.policyLevel : 0;
}

/** 연구소에서 올린 정책 연구 레벨(없으면 0). */
export function researchedPolicyLevel(state: GameState, policyId: string): number {
  return state.policyResearch?.find((r) => r.id === policyId)?.level ?? 0;
}

/**
 * 정책의 실제 효과 레벨. 정책은 거점 내정으로 얻고(1레벨), 연구소에서 2·3레벨로 올린다.
 * 내정 칸에 없는 정책은 연구 레벨이 남아 있어도 0이다.
 */
export function effectivePolicyLevel(state: GameState, policyId: string): number {
  const base = governancePolicyLevel(state, policyId);
  if (base < 1) return 0;
  return Math.min(MGMT.policy.maxLevel, Math.max(base, researchedPolicyLevel(state, policyId)));
}

/** 효과가 켜진 정책 id(내정 정책 칸, 중복 없음). */
export function activePolicyIds(state: GameState): string[] {
  return [...new Set((state.governance?.slots ?? []).filter((id): id is string => !!id))];
}

export function policyValue(state: GameState, policyId: string): number {
  const level = effectivePolicyLevel(state, policyId);
  if (level < 1) return 0;
  const def = policyDef(policyId);
  return def ? policyLevelValue(def, level) : 0;
}

/** 같은 종류의 정책 효과 합계(생산 +N 등). */
export function policyValueByKind(state: GameState, kind: string, resource?: string): number {
  let total = 0;
  for (const id of activePolicyIds(state)) {
    const effect = policyEffect(id);
    if (!effect || effect.kind !== kind) continue;
    if (resource && effect.resource && effect.resource !== resource) continue;
    total += policyValue(state, id);
  }
  return total;
}

const TOKEN_KINDS: Record<string, keyof GameState['freebies']> = {
  freeCraftTokens: 'craft',
  freeRecruitTokens: 'recruit',
  freeTrainTokens: 'train',
  freeHealTokens: 'heal',
};

/**
 * 무료 사용권 정책(천추백련·전쟁 준비·군웅 집결·뛰어난 의술): 효과 레벨이 fromLevel → toLevel 로
 * 오를 때 늘어난 만큼 지급한다.
 */
export function grantPolicyTokens(state: GameState, policyId: string, fromLevel: number, toLevel: number): void {
  const kind = policyEffect(policyId)?.kind;
  const slot = kind ? TOKEN_KINDS[kind] : undefined;
  const def = policyDef(policyId);
  if (!slot || !def || toLevel <= fromLevel) return;
  const gained = policyLevelValue(def, toLevel) - (fromLevel > 0 ? policyLevelValue(def, fromLevel) : 0);
  if (gained <= 0) return;
  state.freebies[slot] = (state.freebies[slot] ?? 0) + gained;
  state.log.push({ at: state.clockMinutes, text: `${def.name}: 무료 사용권 +${gained}.`, kind: 'info' });
}

export interface PolicyView {
  id: string;
  level: number;
  value: number;
  active: boolean;
  inert: boolean;
  reason: string | null;
}

export function policyViews(state: GameState): PolicyView[] {
  return specs.policies.policies.map((policy) => {
    const effect = policyEffect(policy.id);
    const level = effectivePolicyLevel(state, policy.id);
    return {
      id: policy.id,
      level,
      value: policyValue(state, policy.id),
      active: level > 0,
      inert: effect?.kind === 'inert',
      reason: effect?.reason ?? null,
    };
  });
}

// ── 전투 보정(영웅·장비·정책·병과) ─────────────────────────────────────────

export interface SquadBattleInfo {
  mods: UnitMods;
  summary: BattleSummaryUnit;
}

/** 검&방패 돌파(위키 견습 용사 레벨 표): 스택당 공격력 +0.5·HP +5, 레벨별 최대 스택. */
export function breakthroughOf(state: GameState, squad: SquadUnit): Partial<UnitMods> | null {
  if (squad.soldierId !== 'greatsword_shield') return null;
  const skill = soldierById(squad.soldierId).skills.find((s) => s.name === '견습 용사');
  const rows = (skill?.levels ?? []) as Array<Record<string, string>>;
  const row = rows[Math.min(rows.length, Math.max(1, squad.level)) - 1];
  const text = row ? Object.values(row).join(' ') : '';
  const per = /공격력 \+([\d.]+), HP \+(\d+)/.exec(text);
  const cap = /최대 (\d+)스택/.exec(text);
  if (!per || !cap) return null;
  const stacks = Math.min(Number(cap[1]), state.breakthroughStacks ?? 0);
  if (stacks <= 0) return null;
  const out: Partial<UnitMods> = { atkFlat: Number(per[1]) * stacks, hpFlat: Number(per[2]) * stacks };
  if (stacks >= Number(cap[1])) {
    const full = squadCombatEffects(state, squad).find((e) => e.kind === 'breakthroughFullPct');
    if (full) {
      out.atkMul = 1 + full.value / 100;
      out.hpMul = 1 + (full.extra ?? full.value) / 100;
    }
  }
  return out;
}

export function squadBattleMods(state: GameState, squad: SquadUnit, side: 'attacker' | 'defender'): UnitMods {
  const parts: Partial<UnitMods>[] = [];

  // 영웅
  if (squad.heroId) {
    const bonus = heroBattleBonus(squad.heroId, heroOf(state, squad.heroId)?.grade);
    parts.push({ hpFlat: bonus.hp, atkFlat: bonus.atk });
  }
  // 장비
  let hp = 0;
  let atk = 0;
  for (const inst of equipmentFor(state, squad.soldierId)) {
    const st = equipmentStats(inst);
    hp += st.hp;
    atk += st.atk;
  }
  if (hp || atk) parts.push({ hpFlat: hp, atkFlat: atk });

  // 검&방패 견습 용사: 돌파 스택(스택당 공격력·HP, 레벨별 상한) — 재능: 최대 스택이면 공격력·HP +%
  const bt = breakthroughOf(state, squad);
  if (bt) parts.push(bt);

  // 정책: 전투에 직접 닿는 것만
  const classId = soldierClassOf(squad.soldierId);
  for (const id of activePolicyIds(state)) {
    const effect = policyEffect(id);
    if (!effect) continue;
    const value = policyValue(state, id);
    switch (effect.kind) {
      case 'defenderHpPct':
        if (side === 'defender') parts.push({ hpMul: 1 + value / 100 });
        break;
      case 'attackerAtkPct':
        if (side === 'attacker') parts.push({ atkMul: 1 + value / 100 });
        break;
      case 'hpFlatAll':
        parts.push({ hpFlat: value });
        break;
      case 'atkFlatAll':
        parts.push({ atkFlat: value });
        break;
      case 'buildingDamageChance':
        if (side === 'attacker') parts.push({ buildingAtkChancePct: value });
        break;
      case 'siegeUnlock':
        if (side === 'attacker' && squad.soldierId === 'catapult') parts.push({ buildingAtkFlat: value });
        break;
      case 'level1StatPct':
        if (squad.level === 1) parts.push({ hpMul: 1 + value / 100, atkMul: 1 + value / 100 });
        break;
      case 'monsterDamagePct':
        parts.push({ damageVsMonsterPct: value });
        break;
      case 'regenPerTurn':
        parts.push({ regenPerLevel: value });
        break;
      case 'maxLevelDamagePct':
        parts.push({ damageAtMaxLevelPct: value, damageReduction: value / 100 });
        break;
      case 'levelGapDamagePct':
        parts.push({ damageVsLowerLevelPct: value });
        break;
      case 'classLifestealPct':
        if (effect.classId === classId) parts.push({ lifesteal: value / 100 });
        break;
      case 'classDamageTakenPct':
        if (effect.classId === classId) parts.push({ damageReduction: value / 100 });
        break;
      case 'classDamagePct':
        if (effect.classId === classId) parts.push({ atkMul: 1 + value / 100 });
        break;
      case 'classStatPct':
        if (effect.classId === classId) {
          const stats = effect.stats ?? [];
          parts.push({
            hpMul: stats.includes('hp') ? 1 + value / 100 : 1,
            atkMul: stats.includes('atk') ? 1 + value / 100 : 1,
          });
        }
        break;
      default:
        break;
    }
  }

  const mods = mergeMods(...parts);
  return mods;
}

/**
 * 부대의 재능·장비 전투 효과(M4).
 * - 장비: 그 부대에 장착된 장비의 효과(굴림값·레벨 반영).
 * - 재능: 출전 부대에 빙의한 모든 영웅의 재능 중, scope=unit 은 영웅의 부대에만,
 *   scope=army 는 soldierId/classId 조건에 맞는 부대에 붙는다.
 */
export function squadCombatEffects(state: GameState, squad: SquadUnit): CombatEffect[] {
  const out: CombatEffect[] = [];
  for (const inst of equipmentFor(state, squad.soldierId)) out.push(...equipmentCombatEffects(inst, squad.level, seasonsHeld(state, inst)));
  const classId = soldierClassOf(squad.soldierId);
  for (const leader of state.army) {
    if (!leader.heroId) continue;
    const hero = heroOf(state, leader.heroId);
    if (!hero) continue;
    for (const effect of heroTalentEffects(hero)) {
      if (effect.scope === 'unit' && leader !== squad) continue;
      if (effect.scope === 'army' && !effectAppliesTo(effect, squad.soldierId, classId)) continue;
      out.push(resolveEffect(effect, null, squad.level));
    }
  }
  return out;
}

export function squadSummary(state: GameState, squad: SquadUnit, nameOf?: (soldierId: string) => string): BattleSummaryUnit {
  const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
  const hero = squad.heroId ? heroDef(squad.heroId) : null;
  const equipmentNames = equipmentFor(state, squad.soldierId).map((inst) => equipmentDef(inst.itemId)?.name ?? inst.itemId);
  return {
    id: teamKey(squad),
    name: nameOf ? nameOf(squad.soldierId) : (soldier?.name ?? squad.soldierId),
    level: squad.level,
    count: squad.count,
    heroId: squad.heroId,
    heroName: hero?.name ?? null,
    equipmentNames,
  };
}

export function classLabel(classId: string): string {
  return classById(classId)?.name ?? classId;
}

export function soldierNameOf(soldierId: string): string {
  try {
    return soldierById(soldierId).name;
  } catch {
    return soldierId;
  }
}

export function resourcesFrom(cost: Cost): Partial<Resources> {
  return cost as Partial<Resources>;
}
