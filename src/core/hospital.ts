import { buildingRule, soldierById, specs } from '../spec';
import { addReserve, buildingDef, buildingLevel, missingCost, pay, policyValueByKind, type ActionResult, type Cost } from './management';
import { hashSeed, mulberry32 } from './rng';
import type { GameState, HealOrder, HospitalState, TroopStack } from './types';
import { econCost } from './economy';

/**
 * 병원(부상병·치료).
 *
 * - 원작 설명: 병사가 전패한 후 일정 확률로 병원에 돌아오며, 치료를 마친 후 다시 전장에 나갈 수 있다.
 *   병원 레벨이 높을수록 치료 시간이 단축된다(캡처: Lv.1 0% → Lv.2 4%).
 * - 입원: 병원을 지은 뒤 잃은 병사 1기마다 `hospital.woundChanceByLevel` 확률(Lv.1 30%, Lv.2+ 50%)로 부상병이 된다(결정적 난수).
 *   부상병 수는 병원 레벨 × `capacityPerLevel` 을 넘지 못하고, 넘친 병사는 전사한다.
 * - 치료: 부상병을 골라 치료 대기열에 넣는다(비용·시간). 끝나면 같은 레벨로 예비 병력에 돌아온다.
 * - 정책: 발달한 교통(치료 대기열 +N), 묘수회춘(치료 시간 -N%), 뛰어난 의술(무료 치료권).
 *
 * 수치는 `data/specs/management.json` 의 `hospital`·`buildings.hospital` 에서만 읽는다.
 */
const RULES = specs.management.hospital;
export const HOSPITAL_ID = 'hospital';

export function emptyHospital(): HospitalState {
  return { wounded: [], heals: [], rolls: 0, seq: 1 };
}

/** 세이브 값 정리: 필드가 없거나 깨졌으면 빈 병원. */
export function normalizeHospital(raw: unknown): HospitalState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<HospitalState>;
  const known = (id: unknown): id is string => typeof id === 'string' && specs.soldiers.soldiers.some((s) => s.id === id);
  const posInt = (n: unknown, min: number): number => (Number.isInteger(n) && (n as number) >= min ? (n as number) : min);
  const wounded = (Array.isArray(src.wounded) ? src.wounded : [])
    .filter((w) => w && known(w.soldierId) && posInt(w.count, 0) > 0)
    .map((w) => ({ soldierId: w.soldierId, level: posInt(w.level, 1), count: w.count }));
  const heals = (Array.isArray(src.heals) ? src.heals : [])
    .filter((h) => h && known(h.soldierId) && posInt(h.count, 0) > 0 && typeof h.endsAt === 'number')
    .map((h) => ({ id: String(h.id), soldierId: h.soldierId, level: posInt(h.level, 1), count: h.count, endsAt: h.endsAt }));
  return { wounded, heals, rolls: posInt(src.rolls, 0), seq: posInt(src.seq, 1) };
}

/** 상태가 없으면(예전 세이브·테스트용 상태) 빈 병원을 만든다. */
export function hospitalOf(state: GameState): HospitalState {
  if (!state.hospital) state.hospital = emptyHospital();
  return state.hospital;
}

export function hospitalLevel(state: GameState): number {
  return buildingLevel(state, HOSPITAL_ID);
}

/** 병원 레벨에 따른 병원 진입 확률(0~1): 레벨 키 이하 중 가장 큰 키의 값. 병원이 없으면 0. */
export function woundChanceFor(level: number): number {
  let best = -1;
  let chance = 0;
  for (const [key, value] of Object.entries(RULES.woundChanceByLevel)) {
    const need = Number(key);
    if (level >= need && need > best) {
      best = need;
      chance = value;
    }
  }
  return level >= 1 ? chance : 0;
}

/** 부상병 수용량(병원 레벨 × capacityPerLevel). 병원이 없으면 0. */
export function woundedCapacity(state: GameState): number {
  return hospitalLevel(state) * RULES.capacityPerLevel;
}

/** 치료를 기다리는 부상병 + 치료 중인 병사 수(둘 다 병상을 쓴다). */
export function woundedCount(state: GameState): number {
  const h = hospitalOf(state);
  return h.wounded.reduce((n, w) => n + w.count, 0) + h.heals.reduce((n, o) => n + o.count, 0);
}

/** 병원 레벨에 따른 치료 시간 감소율(%) — Lv.1 0%, 레벨당 timeMulPerLevel. */
export function hospitalTimeReductionPct(level: number): number {
  const rule = buildingRule(HOSPITAL_ID);
  const per = rule?.timeMulPerLevel ?? 0;
  const cap = 1 - (rule?.minTimeMul ?? 0.4);
  return Math.round(Math.min(cap, per * Math.max(0, level - 1)) * 1000) / 10;
}

/** 지금 치료 시간 감소율(%): 병원 레벨 + 정책 묘수회춘. */
export function healTimeReductionPct(state: GameState): number {
  return Math.min((1 - RULES.minTimeMul) * 100, hospitalTimeReductionPct(hospitalLevel(state)) + policyValueByKind(state, 'healTimePct'));
}

export function healQueueLimit(state: GameState): number {
  return RULES.queueBase + policyValueByKind(state, 'hospitalQueue');
}

export function healCost(count: number, level = 1): Cost {
  const mul = Math.pow(RULES.levelCostMul, Math.max(0, level - 1));
  const out: Cost = {};
  for (const [key, value] of Object.entries(RULES.costPerSoldier)) out[key] = Math.ceil(value * count * mul);
  return econCost(out);
}

export function healMinutes(state: GameState, count: number): number {
  const raw = RULES.minutesPerSoldier * Math.max(1, count);
  return Math.max(1, Math.round(raw * (1 - healTimeReductionPct(state) / 100)));
}

function addStack(list: TroopStack[], soldierId: string, level: number, count: number): void {
  const found = list.find((s) => s.soldierId === soldierId && s.level === level);
  if (found) found.count += count;
  else list.push({ soldierId, level, count });
}

/**
 * 잃은 병사를 병원에 받는다. 1기마다 woundChanceFor(병원 레벨) 확률(결정적 난수)로 부상병이 되고,
 * 수용량을 넘으면 받지 않는다. 받은 수를 돌려준다.
 */
export function admitWounded(state: GameState, lost: readonly TroopStack[]): number {
  const total = lost.reduce((n, s) => n + Math.max(0, s.count), 0);
  if (total <= 0 || hospitalLevel(state) < 1) return 0;
  const h = hospitalOf(state);
  let room = woundedCapacity(state) - woundedCount(state);
  if (room <= 0) return 0;
  const chance = woundChanceFor(hospitalLevel(state));
  const rng = mulberry32((state.seed ^ hashSeed(`wound:${h.rolls}`)) >>> 0);
  h.rolls += 1;
  let admitted = 0;
  for (const stack of lost) {
    let hit = 0;
    for (let i = 0; i < stack.count && room > 0; i += 1) {
      if (rng() < chance) {
        hit += 1;
        room -= 1;
      }
    }
    if (hit > 0) addStack(h.wounded, stack.soldierId, stack.level, hit);
    admitted += hit;
  }
  if (admitted > 0) {
    state.log.push({ at: state.clockMinutes, text: `전사자 ${total}기 중 ${admitted}기가 병원에 실려 왔습니다.`, kind: 'battle' });
  }
  return admitted;
}

export interface HealCheck extends ActionResult {
  cost: Cost;
  minutes: number;
  queue: number;
  queueLimit: number;
  /** 무료 치료권으로 비용이 면제되는가 */
  free: boolean;
}

export function canHeal(state: GameState, soldierId: string, level: number, count: number): HealCheck {
  const h = hospitalOf(state);
  const n = Math.max(1, Math.floor(count));
  const base: HealCheck = {
    ok: false,
    reason: null,
    cost: healCost(n, level),
    minutes: healMinutes(state, n),
    queue: h.heals.length,
    queueLimit: healQueueLimit(state),
    free: false,
  };
  if (hospitalLevel(state) < 1) return { ...base, reason: `${buildingDef(HOSPITAL_ID)?.name ?? '병원'}을(를) 먼저 건설하세요` };
  if (!Number.isFinite(count) || count < 1) return { ...base, reason: '수량이 올바르지 않습니다' };
  if (count > RULES.batchMax) return { ...base, reason: `한 번에 최대 ${RULES.batchMax}기까지 치료합니다` };
  const stack = h.wounded.find((w) => w.soldierId === soldierId && w.level === level);
  if (!stack || stack.count < count) return { ...base, reason: '부상병이 부족합니다' };
  if (h.heals.length >= base.queueLimit) return { ...base, reason: `치료 대기열이 가득 찼습니다 (${base.queueLimit})` };
  if ((state.freebies.heal ?? 0) > 0) return { ...base, cost: {}, free: true, ok: true };
  const lack = missingCost(state, base.cost);
  if (Object.keys(lack).length > 0) return { ...base, reason: `자원 부족: ${Object.keys(lack).join('·')}` };
  return { ...base, ok: true };
}

export function startHeal(state: GameState, soldierId: string, level: number, count: number): ActionResult {
  const check = canHeal(state, soldierId, level, count);
  if (!check.ok) return { ok: false, reason: check.reason };
  const h = hospitalOf(state);
  if (check.free) state.freebies.heal = Math.max(0, (state.freebies.heal ?? 0) - 1);
  else pay(state, check.cost);
  const stack = h.wounded.find((w) => w.soldierId === soldierId && w.level === level);
  if (stack) stack.count -= count;
  h.wounded = h.wounded.filter((w) => w.count > 0);
  h.heals.push({ id: `heal:${h.seq}`, soldierId, level, count, endsAt: state.clockMinutes + check.minutes });
  h.seq += 1;
  state.log.push({
    at: state.clockMinutes,
    text: `${soldierById(soldierId).name} ${count}기 치료를 시작했습니다${check.free ? ' (무료 치료권)' : ''}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 끝난 치료를 예비 병력으로 돌려보낸다. */
export function completeHeals(state: GameState): void {
  const h = state.hospital;
  if (!h || h.heals.length === 0) return;
  const done = h.heals.filter((o) => o.endsAt <= state.clockMinutes);
  if (done.length === 0) return;
  h.heals = h.heals.filter((o) => o.endsAt > state.clockMinutes);
  for (const order of done) {
    addReserve(state, order.soldierId, order.count, order.level);
    state.log.push({ at: state.clockMinutes, text: `${soldierById(order.soldierId).name} ${order.count}기 치료 완료 — 예비 병력에 합류했습니다.`, kind: 'info' });
  }
}

export interface HospitalView {
  level: number;
  /** 지금 레벨의 치료 시간 감소율(%) */
  reductionPct: number;
  /** 다음 레벨의 치료 시간 감소율(%) */
  nextReductionPct: number;
  /** 전패 후 병원 진입 확률(%) */
  woundChancePct: number;
  /** 다음 레벨의 병원 진입 확률(%) */
  nextWoundChancePct: number;
  capacity: number;
  used: number;
  wounded: TroopStack[];
  /** 치료 대기열(먼저 끝나는 것부터) */
  heals: HealOrder[];
  queueLimit: number;
  freeHeals: number;
}

/** 병원 창(건물 정보·부상병 치료 탭)에 보일 값. */
export function hospitalView(state: GameState): HospitalView {
  const h = hospitalOf(state);
  const level = hospitalLevel(state);
  return {
    level,
    reductionPct: hospitalTimeReductionPct(level),
    nextReductionPct: hospitalTimeReductionPct(level + 1),
    woundChancePct: Math.round(woundChanceFor(level) * 100),
    nextWoundChancePct: Math.round(woundChanceFor(level + 1) * 100),
    capacity: woundedCapacity(state),
    used: woundedCount(state),
    wounded: h.wounded.map((w) => ({ ...w })),
    heals: [...h.heals].sort((a, b) => a.endsAt - b.endsAt),
    queueLimit: healQueueLimit(state),
    freeHeals: state.freebies.heal ?? 0,
  };
}
