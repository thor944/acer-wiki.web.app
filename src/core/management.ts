import { resourceBuildingProduction } from './territory';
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
  PolicyState,
  Resources,
  SquadUnit,
  TrainingOrder,
} from './types';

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
  return scaleCost(def.cost as Cost, Math.pow(MGMT.build.costPerLevelMul, Math.max(0, targetLevel - 1)));
}

export function buildMinutes(state: GameState, targetLevel: number): number {
  const raw = MGMT.build.minutesBase + MGMT.build.minutesPerLevel * targetLevel;
  const mul = Math.max(0.2, 1 - buildTimeReductionPct(state) / 100);
  return Math.max(1, Math.round(raw * mul));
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
  };
  if (!def) return { ...base, reason: '알 수 없는 건물' };
  if (rule?.kind === 'multiplayer') return { ...base, reason: '싱글모드 범위 밖(연맹)입니다' };
  if (isConstructing(building)) return { ...base, reason: '이미 건설 중입니다' };
  if (building.level >= maxLevel) return { ...base, reason: '최대 레벨입니다' };
  if (rule?.kind !== 'core' && targetLevel > capitalLevel(state)) {
    return { ...base, reason: `거점 Lv.${targetLevel} 필요` };
  }
  if (activeBuilds(state).length >= MGMT.build.slots) {
    return { ...base, reason: `건설 슬롯 ${MGMT.build.slots}개가 모두 찼습니다` };
  }
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export interface ActionResult {
  ok: boolean;
  reason: string | null;
}

export function startConstruction(state: GameState, id: string): ActionResult {
  const check = canBuild(state, id);
  if (!check.ok) return { ok: false, reason: check.reason };
  const building = buildingOf(state, id);
  pay(state, check.cost);
  building.buildEndsAt = state.clockMinutes + check.minutes;
  state.log.push({
    at: state.clockMinutes,
    text: `${buildingDef(id)?.name ?? id} Lv.${check.targetLevel} 건설을 시작했습니다 (${check.minutes}분).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 시간이 지나면 완공된 건설을 반영한다(advanceTime 에서 호출). */
export function completeBuilds(state: GameState): void {
  for (const building of state.buildings) {
    if (building.buildEndsAt === null || building.buildEndsAt > state.clockMinutes) continue;
    building.level += 1;
    building.buildEndsAt = null;
    state.log.push({
      at: state.clockMinutes,
      text: `${buildingDef(building.id)?.name ?? building.id} Lv.${building.level} 완공.`,
      kind: 'info',
    });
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
  const base = specs.map.economy.storage.baseCap + specs.map.economy.storage.capPerBuildingLevel * level;
  return base + policyValue(state, 'policy_006');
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
  for (const tile of playerTiles(state)) {
    if (!tile.plot) continue;
    const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
    if (!def) continue;
    const scale = specs.map.plotLevelScale[String(tile.plot.level)] ?? 1;
    const key = def.resource as keyof ProductionRates;
    if (!(key in rates)) continue;
    rates[key] += def.yieldPerHour * scale;
  }
  // v6: 본성 자원 건물(현재 없음) + 외부 영토 자원 건물(농장·벌목장·채석장, 영토 레벨 보너스)
  const extra = resourceBuildingProduction(state);
  for (const key of Object.keys(rates) as (keyof ProductionRates)[]) rates[key] += extra[key];
  return rates;
}

/** 시간당 생산량. 자원지 산출 + 정책(기본 생산 +N, 생산 +N%). */
export function hourlyProduction(state: GameState): ProductionRates {
  const rates = baseProduction(state);
  for (const resource of Object.keys(rates) as (keyof ProductionRates)[]) {
    rates[resource] += policyValueByKind(state, 'productionFlat', resource);
    rates[resource] *= 1 + policyValueByKind(state, 'productionPct', resource) / 100;
  }
  // M4 대체 효과: 넘치는 자원(보유량 임계 초과 시 +%), 농사·채석 달인(자원지 부산물 기댓값)
  for (const own of state.policies) {
    if (own.level < 1) continue;
    const effect = policyEffect(own.id);
    const key = effect?.resource as keyof ProductionRates | undefined;
    if (!effect || !key || !(key in rates)) continue;
    const value = policyValue(state, own.id);
    if (effect.kind === 'productionPctIfAbove' && resourceOf(state, key) > (effect.threshold ?? 0)) {
      rates[key] *= 1 + value / 100;
    }
    if (effect.kind === 'byproductPct' && effect.sourceResource) {
      const plots = playerTiles(state).filter(
        (tile) => tile.plot && specs.map.plots.find((p) => p.id === tile.plot?.kind)?.resource === effect.sourceResource,
      ).length;
      rates[key] += plots * (value / 100) * (specs.policyEffects.byproductUnit ?? 0);
    }
  }
  return rates;
}

export function armyUpkeepPerHour(state: GameState): number {
  return [...state.army, ...state.reserve].reduce((sum, squad) => {
    const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
    return sum + (soldier?.stats.foodUpkeep ?? 2) * squad.count;
  }, 0);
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

/** 군영/마구간/공방 레벨표에서 병사 최대 레벨을 읽는다. */
export function soldierLevelCap(state: GameState, soldierId: string): number {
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
  return out;
}

export function recruitMinutes(count: number): number {
  return Math.max(1, Math.round((MGMT.recruit.minutesPerSoldier * count) * 1));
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

export function canRecruit(state: GameState, soldierId: string, count: number): RecruitCheck {
  const soldier: Soldier | null = specs.soldiers.soldiers.find((s) => s.id === soldierId) ?? null;
  const building = recruitBuildingFor(state, soldierId);
  const levelCap = soldierLevelCap(state, soldierId);
  const base: RecruitCheck = {
    ok: false,
    reason: null,
    cost: recruitCost(soldierId, Math.max(1, count)),
    minutes: recruitMinutes(Math.max(1, count)),
    queue: state.recruits.length,
    queueLimit: recruitQueueLimit(state),
    levelCap,
  };
  if (!soldier) return { ...base, reason: '알 수 없는 병종' };
  if (!building) return { ...base, reason: '모집할 수 있는 건물이 없습니다' };
  if (building.level < 1) return { ...base, reason: `${buildingDef(building.id)?.name ?? building.id}을(를) 먼저 건설하세요` };
  if (soldier.isSiege && building.level < 1) return { ...base, reason: '공방이 필요합니다' };
  if (!Number.isFinite(count) || count < 1) return { ...base, reason: '수량이 올바르지 않습니다' };
  if (count > MGMT.recruit.batchMax) return { ...base, reason: `한 번에 최대 ${MGMT.recruit.batchMax}기까지 모집합니다` };
  if (state.recruits.length >= base.queueLimit) return { ...base, reason: `모집 대기열이 가득 찼습니다 (${base.queueLimit})` };
  const reserveCount = state.reserve.reduce((n, s) => n + (s.soldierId === soldierId ? s.count : 0), 0);
  if (reserveCount + count > MGMT.party.reserveMax) return { ...base, reason: `예비 병력 상한 ${MGMT.party.reserveMax}기` };
  if (state.freebies.recruit > 0) return { ...base, cost: {}, free: true, ok: true };
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function recruitSoldiers(state: GameState, soldierId: string, count: number): ActionResult {
  const check = canRecruit(state, soldierId, count);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (check.free) state.freebies.recruit = Math.max(0, state.freebies.recruit - 1);
  else pay(state, check.cost);
  const chance = policyValueByKind(state, 'recruitLevelChance');
  const lucky = chance > 0 && recruitRoll(state, soldierId, count) < chance / 100;
  const level = lucky ? Math.min(2, check.levelCap) : 1;
  state.recruits.push({
    id: `recruit:${state.seed}:${state.clockMinutes}:${state.recruits.length}`,
    soldierId,
    count,
    level,
    endsAt: state.clockMinutes + Math.max(1, Math.round(check.minutes * Math.max(0.15, 1 - recruitTimeReductionPct(state) / 100))),
  });
  state.log.push({
    at: state.clockMinutes,
    text: `${soldierById(soldierId).name} ${count}기 모집을 시작했습니다${lucky ? ' (Lv.2 모집 성공)' : ''}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

function recruitRoll(state: GameState, soldierId: string, count: number): number {
  let h = state.seed ^ (state.clockMinutes * 2654435761) ^ count;
  for (const ch of soldierId) h = Math.imul(h ^ ch.charCodeAt(0), 2246822519) >>> 0;
  return (h % 1000) / 1000 + 0.0001;
}

export function completeRecruits(state: GameState): void {
  const done = state.recruits.filter((r) => r.endsAt <= state.clockMinutes);
  if (done.length === 0) return;
  state.recruits = state.recruits.filter((r) => r.endsAt > state.clockMinutes);
  for (const order of done) addReserve(state, order.soldierId, order.count, order.level);
}

export function addReserve(state: GameState, soldierId: string, count: number, level: number): void {
  const found = state.reserve.find((s) => s.soldierId === soldierId && s.level === level);
  if (found) found.count += count;
  else state.reserve.push({ soldierId, level, count, heroId: null, equipmentIds: [] });
}

export function squadOf(state: GameState, soldierId: string): SquadUnit | undefined {
  return state.army.find((s) => s.soldierId === soldierId);
}

export function armyCap(state: GameState): number {
  return MGMT.party.maxSquads + policyValueByKind(state, 'armyCap');
}

export function squadCap(_state: GameState): number {
  return MGMT.party.soldiersPerSquad;
}

export function deploySquad(state: GameState, soldierId: string, count: number): ActionResult {
  const reserve = state.reserve.find((s) => s.soldierId === soldierId);
  if (!reserve || reserve.count < count) return { ok: false, reason: '예비 병력이 부족합니다' };
  const squad = squadOf(state, soldierId);
  if (!squad && state.army.length >= armyCap(state)) return { ok: false, reason: `부대 상한 ${armyCap(state)}` };
  if ((squad?.count ?? 0) + count > squadCap(state)) return { ok: false, reason: `부대당 최대 ${squadCap(state)}기` };
  reserve.count -= count;
  if (reserve.count <= 0) state.reserve = state.reserve.filter((s) => s !== reserve);
  if (squad) squad.count += count;
  else state.army.push({ soldierId, level: reserve.level, count, heroId: null, equipmentIds: [] });
  return { ok: true, reason: null };
}

export function recallSquad(state: GameState, soldierId: string, count: number): ActionResult {
  const squad = squadOf(state, soldierId);
  if (!squad || squad.count < count) return { ok: false, reason: '부대 병력이 부족합니다' };
  squad.count -= count;
  addReserve(state, soldierId, count, squad.level);
  if (squad.count <= 0) state.army = state.army.filter((s) => s !== squad);
  return { ok: true, reason: null };
}

/** 훈련 시간(분) = trainMinutesPerLevel × 목표 레벨, 모집 시간 감소(훈련장·정책)를 함께 받는다. */
export function trainMinutes(state: GameState, targetLevel: number): number {
  const raw = MGMT.recruit.trainMinutesPerLevel * targetLevel;
  return Math.max(1, Math.round(raw * Math.max(0.15, 1 - recruitTimeReductionPct(state) / 100)));
}

export function trainingOf(state: GameState, soldierId: string): TrainingOrder | undefined {
  return (state.trainings ?? []).find((t) => t.soldierId === soldierId);
}

/** 훈련: 비용을 내면 훈련 시간 뒤 부대/예비 병력의 레벨이 1 오른다(군영·마구간 레벨표까지). */
export function canTrain(state: GameState, soldierId: string): { ok: boolean; reason: string | null; cost: Cost; level: number; cap: number; free?: boolean; minutes: number } {
  const squad = squadOf(state, soldierId) ?? state.reserve.find((s) => s.soldierId === soldierId);
  const cap = soldierLevelCap(state, soldierId);
  const minutes = trainMinutes(state, (squad?.level ?? 1) + 1);
  if (!squad) return { ok: false, reason: '해당 병종이 없습니다', cost: {}, level: 1, cap, minutes };
  if (trainingOf(state, soldierId)) return { ok: false, reason: '훈련 중입니다', cost: {}, level: squad.level, cap, minutes };
  if (squad.level >= cap) return { ok: false, reason: `훈련 상한 Lv.${cap} (군영/마구간 레벨 필요)`, cost: {}, level: squad.level, cap, minutes };
  if (state.freebies.train > 0) return { ok: true, reason: null, cost: {}, level: squad.level, cap, free: true, minutes };
  const cost = recruitCost(soldierId, squad.count, squad.level + 1);
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: `자원 부족: ${Object.keys(lack).join('·')}`, cost, level: squad.level, cap, minutes };
  return { ok: true, reason: null, cost, level: squad.level, cap, minutes };
}

function startTraining(state: GameState, soldierId: string, level: number, how: string): void {
  const minutes = trainMinutes(state, level + 1);
  state.trainings = state.trainings ?? [];
  state.trainings.push({ soldierId, toLevel: level + 1, endsAt: state.clockMinutes + minutes });
  state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierId).name} ${how}을(를) 시작했습니다 — ${minutes}분 뒤 Lv.${level + 1}.`, kind: 'info' });
}

export function trainSquad(state: GameState, soldierId: string): ActionResult {
  const check = canTrain(state, soldierId);
  if (!check.ok) return { ok: false, reason: check.reason };
  if (check.free) state.freebies.train = Math.max(0, state.freebies.train - 1);
  else pay(state, check.cost);
  startTraining(state, soldierId, check.level, '훈련');
  return { ok: true, reason: null };
}

function setSoldierLevel(state: GameState, soldierId: string, level: number): void {
  for (const squad of [...state.army, ...state.reserve]) {
    if (squad.soldierId === soldierId) squad.level = Math.max(squad.level, level);
  }
}

/** 끝난 훈련을 반영한다. */
export function completeTrainings(state: GameState): void {
  const list = state.trainings ?? [];
  const done = list.filter((t) => t.endsAt <= state.clockMinutes);
  if (done.length === 0) return;
  state.trainings = list.filter((t) => t.endsAt > state.clockMinutes);
  for (const order of done) {
    setSoldierLevel(state, order.soldierId, order.toLevel);
    state.log.push({ at: state.clockMinutes, text: `${soldierById(order.soldierId).name} 훈련 완료 — Lv.${order.toLevel}.`, kind: 'info' });
  }
}

/** 두루마리 훈련 비용: 목표 레벨 L 에 scrollsPerLevel × (L-1) 개(management.json scrollTraining). */
export function scrollTrainCost(targetLevel: number): number {
  return MGMT.scrollTraining.scrollsPerLevel * Math.max(1, targetLevel - 1);
}

type ItemLevelCheck = { ok: boolean; reason: string | null; cost: Cost; level: number; cap: number };

function itemLevelBase(state: GameState, soldierId: string): ItemLevelCheck | { squad: SquadUnit; cap: number } {
  const squad = squadOf(state, soldierId) ?? state.reserve.find((s) => s.soldierId === soldierId);
  const cap = soldierLevelCap(state, soldierId);
  if (!squad) return { ok: false, reason: '해당 병종이 없습니다', cost: {}, level: 1, cap };
  if (trainingOf(state, soldierId)) return { ok: false, reason: '훈련 중입니다', cost: {}, level: squad.level, cap };
  if (squad.level >= cap) return { ok: false, reason: `훈련 상한 Lv.${cap} (군영/마구간 레벨 필요)`, cost: {}, level: squad.level, cap };
  return { squad, cap };
}

/** 경험치 두루마리로 훈련(자원 대신 두루마리를 낸다). */
export function canTrainWithScroll(state: GameState, soldierId: string): ItemLevelCheck {
  const base = itemLevelBase(state, soldierId);
  if ('ok' in base) return base;
  const cost: Cost = { scroll: scrollTrainCost(base.squad.level + 1) };
  if (!canPay(state, cost)) return { ok: false, reason: `경험치 두루마리 ${cost.scroll}개 필요`, cost, level: base.squad.level, cap: base.cap };
  return { ok: true, reason: null, cost, level: base.squad.level, cap: base.cap };
}

/** 승급패: 훈련 없이 레벨 +1(1개 소모). */
export function canPromote(state: GameState, soldierId: string): ItemLevelCheck {
  const base = itemLevelBase(state, soldierId);
  if ('ok' in base) return base;
  const cost: Cost = { levelUp: 1 };
  if (!canPay(state, cost)) return { ok: false, reason: '승급패가 없습니다', cost, level: base.squad.level, cap: base.cap };
  return { ok: true, reason: null, cost, level: base.squad.level, cap: base.cap };
}

export function trainSquadWithScroll(state: GameState, soldierId: string): ActionResult {
  const check = canTrainWithScroll(state, soldierId);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  startTraining(state, soldierId, check.level, '경험치 두루마리 훈련');
  return { ok: true, reason: null };
}

/** 승급패: 훈련 시간 없이 바로 레벨 +1. */
export function promoteSquad(state: GameState, soldierId: string): ActionResult {
  const check = canPromote(state, soldierId);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  setSoldierLevel(state, soldierId, check.level + 1);
  state.log.push({ at: state.clockMinutes, text: `${soldierById(soldierId).name}을(를) 승급패로 Lv.${check.level + 1}로 올렸습니다.`, kind: 'info' });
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

export function canEmbody(state: GameState, heroId: string, soldierId: string): { ok: boolean; reason: string | null } {
  const hero = heroDef(heroId);
  if (!hero) return { ok: false, reason: '알 수 없는 영웅' };
  if (!heroOf(state, heroId)) return { ok: false, reason: '보유하지 않은 영웅' };
  const squad = squadOf(state, soldierId);
  if (!squad) return { ok: false, reason: '출전 부대에 그 병종이 없습니다' };
  if (hero.boundSoldierId !== soldierId) return { ok: false, reason: `빙의 병종이 다릅니다 (${hero.boundSoldierName})` };
  if (state.army.some((s) => s.heroId === heroId && s.soldierId !== soldierId)) return { ok: false, reason: '이미 다른 부대에 빙의 중' };
  return { ok: true, reason: null };
}

export function embodyHero(state: GameState, heroId: string, soldierId: string): ActionResult {
  const check = canEmbody(state, heroId, soldierId);
  if (!check.ok) return { ok: false, reason: check.reason };
  for (const squad of state.army) if (squad.heroId === heroId) squad.heroId = null;
  const squad = squadOf(state, soldierId);
  if (!squad) return { ok: false, reason: '부대가 없습니다' };
  squad.heroId = heroId;
  state.log.push({
    at: state.clockMinutes,
    text: `${heroDef(heroId)?.name ?? heroId}이(가) ${soldierById(soldierId).name} 부대에 빙의했습니다.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

export function releaseHero(state: GameState, soldierId: string): void {
  const squad = squadOf(state, soldierId);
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
  return scaleCost(MGMT.craft.baseCost, mul);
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
  const cost = free ? {} : { ...MGMT.craft.recraftCost };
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
    inst.effects = rollPoolEffects(state, rng);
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
  const cost: Cost = { iron: MGMT.refine.ironPerLevel * next, coin: MGMT.refine.coinPerLevel * next };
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

/** 장비 인스턴스의 전투 효과(굴림값·병사 레벨을 풀어서). 성장 장비는 성장치가 정적 효과가 된다. */
export function equipmentCombatEffects(inst: EquipmentInst, level: number): CombatEffect[] {
  const out: CombatEffect[] = [];
  for (const ref of inst.effects ?? []) {
    const entry = equipmentEffectEntry(ref.itemId);
    for (const effect of entry?.effects ?? []) {
      if (effect.kind === 'growth') continue;
      out.push(resolveEffect(effect, ref.roll, level));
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

export function policyState(state: GameState, policyId: string): PolicyState | undefined {
  return state.policies.find((p) => p.id === policyId);
}

export function policyLevelCap(state: GameState): number {
  const rule = buildingRule('research');
  let cap = 0;
  for (const [unlockLevel, level] of Object.entries(rule?.policyLevelUnlock ?? { '1': 1 })) {
    if (buildingLevel(state, 'research') >= Number(unlockLevel)) cap = Math.max(cap, level);
  }
  return cap;
}

/** 거점 내정으로 반포한 정책의 효과 레벨(반포하지 않았으면 0). */
export function governancePolicyLevel(state: GameState, policyId: string): number {
  return state.governance?.slots.includes(policyId) ? MGMT.governance.policyLevel : 0;
}

/** 정책의 실제 효과 레벨: 연구소 반포 레벨과 내정 반포 레벨 중 높은 쪽. */
export function effectivePolicyLevel(state: GameState, policyId: string): number {
  return Math.max(policyState(state, policyId)?.level ?? 0, governancePolicyLevel(state, policyId));
}

/** 효과가 켜진 정책 id(연구소·내정, 중복 없음). */
export function activePolicyIds(state: GameState): string[] {
  const ids = new Set<string>();
  for (const own of state.policies) if (own.level > 0) ids.add(own.id);
  for (const id of state.governance?.slots ?? []) if (id) ids.add(id);
  return [...ids];
}

export function policyValue(state: GameState, policyId: string): number {
  const level = effectivePolicyLevel(state, policyId);
  if (level < 1) return 0;
  const def = policyDef(policyId);
  return def ? policyLevelValue(def, level) : 0;
}

/** 같은 종류의 정책 효과 합계(생산 +N 등). 연구소·내정 반포를 모두 센다. */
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

export function policyResearchMinutes(state: GameState, level: number): number {
  const rule = buildingRule('research');
  const raw = MGMT.policy.minutesPerLevel * level;
  const mul = Math.max(rule?.minTimeMul ?? 0.4, 1 - (rule?.timeMulPerLevel ?? 0) * buildingLevel(state, 'research'));
  return Math.max(1, Math.round(raw * mul));
}

export interface PolicyCheck {
  ok: boolean;
  reason: string | null;
  level: number;
  cost: Cost;
  minutes: number;
  cap: number;
  effectKind: string;
}

export function canEnact(state: GameState, policyId: string): PolicyCheck {
  const def = policyDef(policyId);
  const cap = policyLevelCap(state);
  const own = policyState(state, policyId);
  const effect = policyEffect(policyId);
  const nextLevel = (own?.level ?? 0) + 1;
  const cost: Cost = {};
  for (const [key, value] of Object.entries(MGMT.policy.costPerLevel)) cost[key] = value * nextLevel;
  const base: PolicyCheck = {
    ok: false,
    reason: null,
    level: own?.level ?? 0,
    cost,
    minutes: policyResearchMinutes(state, nextLevel),
    cap,
    effectKind: effect?.kind ?? 'inert',
  };
  if (!def) return { ...base, reason: '알 수 없는 정책' };
  if (cap < 1) return { ...base, reason: '연구소 Lv.1 필요' };
  if (nextLevel > cap) return { ...base, reason: `연구소 레벨로 정책 Lv.${cap}까지 반포할 수 있습니다` };
  if (nextLevel > 3) return { ...base, reason: '정책 최대 Lv.3' };
  if (own?.researchingUntil) return { ...base, reason: '이미 연구 중입니다' };
  if (!own || own.level === 0) {
    const active = state.policies.filter((p) => p.level > 0).length;
    if (active >= MGMT.policy.maxActive) return { ...base, reason: `동시 반포 ${MGMT.policy.maxActive}개까지` };
  }
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function enactPolicy(state: GameState, policyId: string): ActionResult {
  const check = canEnact(state, policyId);
  if (!check.ok) return { ok: false, reason: check.reason };
  pay(state, check.cost);
  const own = policyState(state, policyId);
  if (own) own.researchingUntil = state.clockMinutes + check.minutes;
  else state.policies.push({ id: policyId, level: 0, researchingUntil: state.clockMinutes + check.minutes });
  state.log.push({
    at: state.clockMinutes,
    text: `${policyDef(policyId)?.name ?? policyId} 반포를 시작했습니다 (${check.minutes}분).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

export function completePolicies(state: GameState): void {
  for (const own of state.policies) {
    if (own.researchingUntil !== null && own.researchingUntil <= state.clockMinutes) {
      const before = effectivePolicyLevel(state, own.id);
      own.level += 1;
      own.researchingUntil = null;
      grantPolicyTokens(state, own.id, before, effectivePolicyLevel(state, own.id));
      state.log.push({
        at: state.clockMinutes,
        text: `${policyDef(own.id)?.name ?? own.id} Lv.${own.level} 반포 완료.`,
        kind: 'info',
      });
    }
  }
  state.policies = state.policies.filter((p) => p.level > 0 || p.researchingUntil !== null);
}

const TOKEN_KINDS: Record<string, keyof GameState['freebies']> = {
  freeCraftTokens: 'craft',
  freeRecruitTokens: 'recruit',
  freeTrainTokens: 'train',
  freeHealTokens: 'heal',
};

/**
 * 무료 사용권 정책(천추백련·전쟁 준비·군웅 집결·뛰어난 의술): 효과 레벨이 fromLevel → toLevel 로
 * 오를 때 늘어난 만큼 지급한다(연구소·내정으로 같은 정책을 반포해도 두 번 받지 않는다).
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
  researchingUntil: number | null;
  inert: boolean;
  reason: string | null;
}

export function policyViews(state: GameState): PolicyView[] {
  return specs.policies.policies.map((policy) => {
    const own = policyState(state, policy.id);
    const effect = policyEffect(policy.id);
    const level = effectivePolicyLevel(state, policy.id);
    return {
      id: policy.id,
      level,
      value: policyValue(state, policy.id),
      active: level > 0,
      researchingUntil: own?.researchingUntil ?? null,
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

  // 정책: 전투에 직접 닿는 것만
  const classId = soldierClassOf(squad.soldierId);
  for (const own of state.policies) {
    if (own.level < 1) continue;
    const effect = policyEffect(own.id);
    if (!effect) continue;
    const value = policyValue(state, own.id);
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
  for (const inst of equipmentFor(state, squad.soldierId)) out.push(...equipmentCombatEffects(inst, squad.level));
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
    id: squad.soldierId,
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
