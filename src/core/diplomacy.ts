import { policyEffect } from '../spec';
import { hashSeed } from './rng';

/**
 * 외교·동맹 코어 (순수 함수 + 결정론적).
 *
 * - 플레이어 ↔ AI 세력 관계는 `DiplomacyState.relations[factionId]` 에 둔다.
 * - AI ↔ AI 관계는 희소 맵(`aiRelations`, 기본 0)과 동맹 인접 목록(`aiAlliances`)으로 둔다.
 *   세력 96개여도 쌍은 4,560개라 전부 채워도 가볍다.
 * - 모든 함수는 입력 state 를 바꾸지 않고 새 state 를 돌려준다. 난수는 쓰지 않는다
 *   (확률은 값만 돌려주고 굴림은 호출 측 RNG 가 한다).
 * - 시간 단위: `now` 는 게임 분(min), `turn` 은 외교 턴(호출 측이 정함), `dayKey` 는 하루를 가리키는 문자열.
 *
 * 수치는 모두 `DIPLOMACY_RULES` / `PERSONALITY_MODS` 한곳에 모았다. 이후 `data/specs/diplomacy.json` 로 옮길 대상.
 */

/* ── 수치 (나중에 data/specs 로 이전) ── */

export const DIPLOMACY_RULES = {
  relationMin: -100,
  relationMax: 100,
  relationInitial: 0,
  trustMin: 0,
  trustMax: 100,
  trustInitial: 70,

  /** 관계 단계 임계값 */
  hostileAtOrBelow: -30,
  nonAggressionAtOrAbove: 30,
  allianceAtOrAbove: 60,

  /** 신뢰 임계값: 미만이면 해당 제안 거절 */
  trustForTreaty: 60,
  trustForAlliance: 40,
  trustForNonAggression: 20,

  /** 플레이어 동맹 상한 / AI 세력 하나당 동맹 상한 */
  maxAlliances: 3,
  /** 불가침 조약 지속(게임 분) = 24시간 */
  nonAggressionMinutes: 24 * 60,

  /** 선물: 하루 1회, 세력당 우호도 상승량 */
  giftRelationGain: 8,
  /** 선물 1회에 드는 자원량(차감은 호출 측) */
  giftCost: 500,

  /** 공동 적(그 세력이 적대하는 세력) 공격 시 우호도 상승 */
  jointEnemyGain: 6,
  /** 해당 세력 영토 공격 시 우호도 하락 */
  attackTargetDrop: 40,
  /** 해당 세력의 동맹 영토 공격 시 우호도 하락 */
  attackAllyDrop: 25,

  /** 조약(동맹·불가침) 위반 기본 패널티 — 배율(배신 누적 × 명분)을 곱한다 */
  betrayalTrustLoss: 40,
  betrayalRelationDrop: 30,
  betrayalDisgraceTurns: 6,
  /** 소문으로 다른 세력이 잃는 신뢰/우호도(배율 곱함) */
  rumorTrustLoss: 15,
  rumorRelationDrop: 5,
  /** 명분 배율: 무명분 1.0, 정당 명분 0.3 */
  casusBelliNone: 1.0,
  casusBelliJust: 0.3,
  /** 배신 누적 배율 min(cap, 1 + step*(count-1)) */
  betrayalStep: 0.5,
  betrayalCap: 2.5,

  /** 소문 지연(턴): 인접 → 동맹국 → 먼 세력 */
  rumorDelayNeighbor: 1,
  rumorDelayAlly: 2,
  rumorDelayFar: 3,

  /** 오명 없는 턴마다 신뢰 회복량(초기값까지만) */
  trustRecoverPerTurn: 1,

  /** 지원군 확률: 동맹 기본 + 우호도 초과분 비례 + 조약 보너스, 상한 */
  reinforceBase: 0.3,
  reinforcePerRelationOver60: 0.3 / 40,
  reinforceMarriageBonus: 0.1,
  reinforceHeirBonus: 0.15,
  reinforceBranchBonus: 0.05,
  reinforceCap: 0.9,
  /** 최후 경쟁(동맹만 남음) 상태의 지원 확률 배율 */
  reinforceFinalRivalryMul: 0.5,
  /** 최후 경쟁 진입 시 동맹 신뢰 하락 */
  finalRivalryTrustLoss: 20,

  /** 동맹이 공동 공격 요청을 받아들일 기본 확률(× 신뢰/100) */
  jointAttackAcceptBase: 0.5,
  jointAttackAcceptCap: 0.95,

  /** 대세력 견제: 전체 세력의 share 이상 + 2위의 ratio 배 이상이면 연합 */
  coalitionShare: 0.3,
  coalitionRatio: 1.5,
  /** 연합 결성 시 연합원 → 대세력 우호도 하락 */
  coalitionHostility: 20,
} as const;

export type Personality = 'aggressive' | 'moderate' | 'merchant' | 'treacherous';

export const PERSONALITIES: readonly Personality[] = ['aggressive', 'moderate', 'merchant', 'treacherous'];

export interface PersonalityMods {
  /** 선물 우호도 배율 */
  gift: number;
  /** 공동 적 공격 우호도 배율 */
  jointEnemy: number;
  /** 피격(본인·동맹) 우호도 하락 배율 */
  attacked: number;
  /** 지원군 확률 배율 */
  reinforce: number;
}

export const PERSONALITY_MODS: Record<Personality, PersonalityMods> = {
  aggressive: { gift: 0.75, jointEnemy: 1.5, attacked: 1.25, reinforce: 1.1 },
  moderate: { gift: 1, jointEnemy: 1, attacked: 1, reinforce: 1 },
  merchant: { gift: 1.5, jointEnemy: 0.75, attacked: 1, reinforce: 0.9 },
  treacherous: { gift: 1, jointEnemy: 1, attacked: 1, reinforce: 0.5 },
};

/* ── 정책 보정 (policy_052~054) ── */

/**
 * 외교 정책이 주는 보정. 값이 없으면 보정 없음.
 * 게임은 반포한 정책으로 `diplomacyPolicyModifiers` 를 만들어 `state.modifiers` 에 넣는다.
 */
export interface DiplomacyModifiers {
  /** 교린 외교: 선물 우호도 +% */
  giftGainPct?: number;
  /** 교린 외교: 불가침·동맹 우호도 문턱 이동(음수면 낮아짐) */
  thresholdShift?: number;
  /** 교린 외교: 신뢰 자연 회복 배율 */
  trustRecoveryMul?: number;
  /** 합종연횡: 최대 동맹 수 +N */
  extraAllianceSlots?: number;
  /** 합종연횡: 공동 공격 요청 수락률 +%p */
  jointAttackAcceptPct?: number;
  /** 합종연횡: 지원군 출병 확률 +%p */
  reinforcePct?: number;
  /** 원교근공: 정당 명분 배신 패널티 추가 감면 % */
  casusBelliReductionPct?: number;
  /** 원교근공: 동맹 영토 통과 행군 속도 +% */
  allyMarchSpeedPct?: number;
  /** 원교근공(리스크): 무명분 배신 소문이 이만큼 턴 빨리 퍼진다 */
  rumorAccelerationTurns?: number;
}

const MOD_KEYS: readonly (keyof DiplomacyModifiers)[] = [
  'giftGainPct',
  'thresholdShift',
  'trustRecoveryMul',
  'extraAllianceSlots',
  'jointAttackAcceptPct',
  'reinforcePct',
  'casusBelliReductionPct',
  'allyMarchSpeedPct',
  'rumorAccelerationTurns',
];

/** 반포한 정책 id 들의 외교 보정을 합친다(policy-effects.json kind=diplomacy). 배율은 곱, 나머지는 합. */
export function diplomacyPolicyModifiers(policyIds: readonly string[]): DiplomacyModifiers {
  const out: DiplomacyModifiers = {};
  for (const id of [...new Set(policyIds)]) {
    const effect = policyEffect(id);
    if (effect?.kind !== 'diplomacy' || !effect.diplomacy) continue;
    for (const key of MOD_KEYS) {
      const v = effect.diplomacy[key];
      if (typeof v !== 'number') continue;
      if (key === 'trustRecoveryMul') out[key] = (out[key] ?? 1) * v;
      else out[key] = (out[key] ?? 0) + v;
    }
  }
  return out;
}

function modsOf(state: DiplomacyState): DiplomacyModifiers {
  return state.modifiers ?? {};
}

/** 보정 반영 불가침 문턱 */
export function nonAggressionThreshold(mods: DiplomacyModifiers = {}): number {
  return R.nonAggressionAtOrAbove + (mods.thresholdShift ?? 0);
}

/** 보정 반영 동맹 문턱 */
export function allianceThreshold(mods: DiplomacyModifiers = {}): number {
  return R.allianceAtOrAbove + (mods.thresholdShift ?? 0);
}

/** 플레이어 최대 동맹 수. base 는 예조 레벨 등 호출 측 상한(없으면 기본 3). */
export function maxPlayerAlliances(mods: DiplomacyModifiers = {}, base: number = R.maxAlliances): number {
  return base + (mods.extraAllianceSlots ?? 0);
}

/** 동맹 영토 통과 행군 속도 배율 */
export function allyMarchSpeedMul(mods: DiplomacyModifiers = {}): number {
  return 1 + (mods.allyMarchSpeedPct ?? 0) / 100;
}

/* ── 타입 ── */

export type RelationStage = 'hostile' | 'neutral' | 'non_aggression' | 'alliance';
export type TreatyKind = 'marriage' | 'hostage';
export type HostageRank = 'heir' | 'branch';
export type GiftResource = 'food' | 'wood' | 'stone';

export interface Treaty {
  kind: TreatyKind;
  /** hostage 일 때만: 적장자(heir) / 방계(branch) */
  hostageRank?: HostageRank;
}

/** 플레이어 기준, 한 AI 세력과의 관계 */
export interface FactionRelation {
  factionId: string;
  personality: Personality;
  /** -100 ~ +100 */
  relation: number;
  /** 0 ~ 100: 이 세력이 플레이어를 믿는 정도 */
  trust: number;
  /** 정식 동맹 체결 여부(우호도 60 이상 + 체결 필요) */
  allied: boolean;
  /** 이 시각(게임 분)까지 불가침 — 상호 공격 금지 */
  nonAggressionUntil: number;
  /** 동맹 위에 얹는 심화 조약 */
  treaty: Treaty | null;
  /** 마지막으로 선물 효과가 적용된 날 */
  lastGiftDay: string | null;
}

export interface Rumor {
  /** 소문을 듣는 세력 */
  factionId: string;
  /** 배신 당한 세력 */
  victimId: string;
  deliverTurn: number;
  trustLoss: number;
  relationDrop: number;
}

export interface Coalition {
  leaderId: string;
  members: string[];
  formedTurn: number;
}

export interface DiplomacyState {
  playerId: string;
  relations: Record<string, FactionRelation>;
  /** 플레이어 배신 누적(무명분 조약 위반 횟수) */
  betrayalCount: number;
  /** 오명 남은 턴: 0 보다 크면 신뢰가 회복되지 않는다 */
  disgraceTurns: number;
  rumorQueue: Rumor[];
  /** AI↔AI 우호도. 키는 pairKey(a,b). 없으면 0 */
  aiRelations: Record<string, number>;
  /** AI↔AI 동맹(대칭 인접 목록) */
  aiAlliances: Record<string, string[]>;
  coalition: Coalition | null;
  /** 동맹국만 남은 "천하의 주인은 하나" 상태 */
  finalRivalry: boolean;
  /** 반포한 외교 정책 보정(없으면 보정 없음) */
  modifiers?: DiplomacyModifiers;
}

export type RefuseReason =
  | 'unknown_faction'
  | 'trust_too_low'
  | 'relation_too_low'
  | 'alliance_limit'
  | 'not_allied'
  | 'already';

export type ProposalResult =
  | { accepted: true; state: DiplomacyState }
  | { accepted: false; reason: RefuseReason; state: DiplomacyState };

/* ── 기초 헬퍼 ── */

const R = DIPLOMACY_RULES;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function clampRelation(v: number): number {
  return clamp(Math.round(v), R.relationMin, R.relationMax);
}

export function clampTrust(v: number): number {
  return clamp(Math.round(v), R.trustMin, R.trustMax);
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 세력 id 와 시드로 성격을 결정론적으로 고른다. */
export function assignPersonality(factionId: string, seed: number | string = 0): Personality {
  return PERSONALITIES[hashSeed(`${seed}:${factionId}:personality`) % PERSONALITIES.length];
}

export function createRelation(factionId: string, personality: Personality): FactionRelation {
  return {
    factionId,
    personality,
    relation: R.relationInitial,
    trust: R.trustInitial,
    allied: false,
    nonAggressionUntil: 0,
    treaty: null,
    lastGiftDay: null,
  };
}

export function createDiplomacyState(
  playerId: string,
  factions: readonly { id: string; personality?: Personality }[],
  seed: number | string = 0,
): DiplomacyState {
  const relations: Record<string, FactionRelation> = {};
  for (const f of factions) {
    if (f.id === playerId) continue;
    relations[f.id] = createRelation(f.id, f.personality ?? assignPersonality(f.id, seed));
  }
  return {
    playerId,
    relations,
    betrayalCount: 0,
    disgraceTurns: 0,
    rumorQueue: [],
    aiRelations: {},
    aiAlliances: {},
    coalition: null,
    finalRivalry: false,
  };
}

function updateRelation(
  state: DiplomacyState,
  factionId: string,
  fn: (rel: FactionRelation) => FactionRelation,
): DiplomacyState {
  const cur = state.relations[factionId];
  if (!cur) return state;
  const floor = allianceThreshold(modsOf(state));
  return { ...state, relations: { ...state.relations, [factionId]: normalize(fn(cur), floor) } };
}

/** 값 범위 정리 + 우호도가 동맹 문턱 아래로 떨어지면 동맹·심화 조약 해제 */
function normalize(rel: FactionRelation, allianceFloor: number = R.allianceAtOrAbove): FactionRelation {
  const relation = clampRelation(rel.relation);
  const trust = clampTrust(rel.trust);
  const allied = rel.allied && relation >= allianceFloor;
  return { ...rel, relation, trust, allied, treaty: allied ? rel.treaty : null };
}

/* ── 관계 단계 ── */

/** 우호도만으로 본 관계 단계(임계값 판정). mods 의 문턱 이동(교린 외교)을 반영한다. */
export function relationStage(relation: number, mods: DiplomacyModifiers = {}): RelationStage {
  if (relation >= allianceThreshold(mods)) return 'alliance';
  if (relation >= nonAggressionThreshold(mods)) return 'non_aggression';
  if (relation <= R.hostileAtOrBelow) return 'hostile';
  return 'neutral';
}

/**
 * 실제 외교 상태. 'alliance' 는 정식 동맹을 맺었을 때만(상한 3곳),
 * 우호도가 60 이상이어도 동맹을 안 맺었으면 'non_aggression' 으로 본다.
 */
export function diplomaticStatus(rel: FactionRelation, mods: DiplomacyModifiers = {}): RelationStage {
  const stage = relationStage(rel.relation, mods);
  if (stage === 'alliance' && !rel.allied) return 'non_aggression';
  return stage;
}

/** 이 세력과 서로 공격할 수 없는가(동맹 또는 불가침 기간). */
export function isAttackForbidden(rel: FactionRelation, now: number): boolean {
  return rel.allied || now < rel.nonAggressionUntil;
}

export function playerAllies(state: DiplomacyState): string[] {
  return Object.values(state.relations)
    .filter((r) => r.allied)
    .map((r) => r.factionId)
    .sort();
}

export function adjustRelation(state: DiplomacyState, factionId: string, delta: number): DiplomacyState {
  return updateRelation(state, factionId, (r) => ({ ...r, relation: r.relation + delta }));
}

export function adjustTrust(state: DiplomacyState, factionId: string, delta: number): DiplomacyState {
  return updateRelation(state, factionId, (r) => ({ ...r, trust: r.trust + delta }));
}

/* ── 선물 ── */

export interface GiftResult {
  state: DiplomacyState;
  /** 실제 오른 우호도(오늘 이미 줬으면 0) */
  gained: number;
  /** 오늘 첫 선물이라 효과가 있었는가 */
  effective: boolean;
  /** 호출 측이 차감할 자원 */
  resource: GiftResource;
  cost: number;
}

/** 식량·목재·석재 선물. 세력마다 같은 dayKey 에는 1회만 우호도가 오른다(merchant 보너스). */
export function sendGift(
  state: DiplomacyState,
  factionId: string,
  resource: GiftResource,
  dayKey: string,
): GiftResult {
  const rel = state.relations[factionId];
  if (!rel || rel.lastGiftDay === dayKey) {
    return { state, gained: 0, effective: false, resource, cost: R.giftCost };
  }
  const gain = Math.round(
    R.giftRelationGain * PERSONALITY_MODS[rel.personality].gift * (1 + (modsOf(state).giftGainPct ?? 0) / 100),
  );
  const before = rel.relation;
  const next = updateRelation(state, factionId, (r) => ({
    ...r,
    relation: r.relation + gain,
    lastGiftDay: dayKey,
  }));
  return {
    state: next,
    gained: next.relations[factionId].relation - before,
    effective: true,
    resource,
    cost: R.giftCost,
  };
}

/* ── 공격·배신 ── */

/** 배신 누적 배율 min(2.5, 1 + 0.5*(count-1)). count 0 이하는 1. */
export function betrayalMultiplier(betrayalCount: number): number {
  if (betrayalCount <= 1) return 1;
  return Math.min(R.betrayalCap, 1 + R.betrayalStep * (betrayalCount - 1));
}

/** 명분 배율: 무명분 1.0, 정당 명분 0.3 × (1 - 원교근공 추가 감면%). */
export function casusBelliFactor(casusBelli: boolean, mods: DiplomacyModifiers = {}): number {
  if (!casusBelli) return R.casusBelliNone;
  return R.casusBelliJust * (1 - clamp(mods.casusBelliReductionPct ?? 0, 0, 100) / 100);
}

export interface AttackContext {
  /** 지금 게임 분(불가침 판정) */
  now: number;
  /** 지금 외교 턴(소문 전달 예약) */
  turn: number;
  /** 정당한 명분이 있는가 */
  casusBelli?: boolean;
  /** 피해 세력과 인접한 세력 id(소문 1턴) */
  neighbors?: readonly string[];
}

export interface AttackResult {
  state: DiplomacyState;
  /** 동맹·불가침 영토 무단 점령이었는가 */
  treatyBroken: boolean;
  /** 이번 위반에 적용된 배율(배신 누적 × 명분). 위반이 아니면 0 */
  penaltyMul: number;
}

/**
 * 플레이어가 targetId 영토를 공격(점령)했다.
 * - 대상: 우호도 대폭 하락. 대상의 AI 동맹: 하락. 대상을 적대하던 세력(공동 적): 상승.
 * - 대상이 동맹 또는 불가침 상태였다면 조약 위반: 무명분이면 배신 누적 +1.
 *   패널티 = 기본값 × 배신 누적 배율 × 명분 배율(무명분 1.0 / 정당 0.3).
 *   조약은 깨지고, 오명 턴이 쌓이며, 소문이 인접 → 동맹국 → 먼 세력 순(1~3턴)으로 퍼진다.
 */
export function onPlayerAttack(state: DiplomacyState, targetId: string, ctx: AttackContext): AttackResult {
  const target = state.relations[targetId];
  const treatyBroken = !!target && isAttackForbidden(target, ctx.now);
  const justified = !!ctx.casusBelli;

  let next = state;
  if (treatyBroken && !justified) next = { ...next, betrayalCount: next.betrayalCount + 1 };
  const penaltyMul = treatyBroken ? betrayalMultiplier(next.betrayalCount) * casusBelliFactor(justified, modsOf(state)) : 0;

  // 우호도: 대상 / 대상의 동맹 / 공동 적
  const targetAllies = new Set(next.aiAlliances[targetId] ?? []);
  const relations: Record<string, FactionRelation> = {};
  for (const rel of Object.values(next.relations)) {
    const mods = PERSONALITY_MODS[rel.personality];
    let delta = 0;
    if (rel.factionId === targetId) {
      delta = -R.attackTargetDrop * mods.attacked - R.betrayalRelationDrop * penaltyMul;
    } else if (targetAllies.has(rel.factionId)) {
      delta = -R.attackAllyDrop * mods.attacked;
    } else if (getAiRelation(next, rel.factionId, targetId) <= R.hostileAtOrBelow) {
      delta = R.jointEnemyGain * mods.jointEnemy;
    }
    let updated: FactionRelation = delta === 0 ? rel : { ...rel, relation: rel.relation + delta };
    if (rel.factionId === targetId && treatyBroken) {
      updated = {
        ...updated,
        trust: updated.trust - R.betrayalTrustLoss * penaltyMul,
        allied: false,
        treaty: null,
        nonAggressionUntil: 0,
      };
    }
    relations[rel.factionId] = updated === rel ? rel : normalize(updated, allianceThreshold(modsOf(next)));
  }
  next = { ...next, relations };

  if (treatyBroken) {
    next = {
      ...next,
      disgraceTurns: next.disgraceTurns + Math.round(R.betrayalDisgraceTurns * penaltyMul),
      rumorQueue: [...next.rumorQueue, ...scheduleRumors(next, targetId, ctx, penaltyMul, justified)],
    };
  }
  return { state: next, treatyBroken, penaltyMul };
}

function scheduleRumors(
  state: DiplomacyState,
  victimId: string,
  ctx: AttackContext,
  penaltyMul: number,
  justified: boolean,
): Rumor[] {
  // 원교근공 리스크: 무명분 배신이면 소문이 N턴 빨리 퍼진다(0턴 = 같은 턴에 도착)
  const accel = justified ? 0 : Math.max(0, modsOf(state).rumorAccelerationTurns ?? 0);
  const neighbors = new Set(ctx.neighbors ?? []);
  const allies = new Set([...(state.aiAlliances[victimId] ?? []), ...playerAllies(state)]);
  const trustLoss = R.rumorTrustLoss * penaltyMul;
  const relationDrop = R.rumorRelationDrop * penaltyMul;
  const out: Rumor[] = [];
  for (const id of Object.keys(state.relations).sort()) {
    if (id === victimId) continue;
    const delay = neighbors.has(id)
      ? R.rumorDelayNeighbor
      : allies.has(id)
        ? R.rumorDelayAlly
        : R.rumorDelayFar;
    out.push({ factionId: id, victimId, deliverTurn: ctx.turn + Math.max(0, delay - accel), trustLoss, relationDrop });
  }
  return out;
}

/** 도착한 소문을 반영한다(deliverTurn <= turn). */
export function processRumors(state: DiplomacyState, turn: number): DiplomacyState {
  if (state.rumorQueue.length === 0) return state;
  const due: Rumor[] = [];
  const rest: Rumor[] = [];
  for (const r of state.rumorQueue) (r.deliverTurn <= turn ? due : rest).push(r);
  if (due.length === 0) return state;
  const relations = { ...state.relations };
  for (const r of due) {
    const rel = relations[r.factionId];
    if (!rel) continue;
    relations[r.factionId] = normalize({
      ...rel,
      trust: rel.trust - r.trustLoss,
      relation: rel.relation - r.relationDrop,
    }, allianceThreshold(modsOf(state)));
  }
  return { ...state, relations, rumorQueue: rest };
}

/**
 * 턴당 신뢰 회복량(정수). 배율이 소수면 턴마다 나눠 준다(×1.5 → 1,2,1,2…, 누적이 정확히 1.5배).
 */
export function trustRecoveryAt(turn: number, mods: DiplomacyModifiers = {}): number {
  const rate = R.trustRecoverPerTurn * (mods.trustRecoveryMul ?? 1);
  const t = Math.max(0, Math.floor(turn));
  return Math.floor(rate * (t + 1) + 1e-9) - Math.floor(rate * t + 1e-9);
}

/** 외교 턴 진행: 소문 도착 → 오명 감소 → (오명 없으면) 신뢰 조금 회복(초기값까지, 교린 외교 ×1.5). */
export function tickDiplomacyTurn(state: DiplomacyState, turn: number): DiplomacyState {
  let next = processRumors(state, turn);
  if (next.disgraceTurns > 0) return { ...next, disgraceTurns: next.disgraceTurns - 1 };
  const gain = trustRecoveryAt(turn, modsOf(next));
  if (gain <= 0) return next;
  const relations: Record<string, FactionRelation> = {};
  let changed = false;
  for (const [id, rel] of Object.entries(next.relations)) {
    if (rel.trust < R.trustInitial) {
      relations[id] = { ...rel, trust: Math.min(R.trustInitial, rel.trust + gain) };
      changed = true;
    } else relations[id] = rel;
  }
  if (changed) next = { ...next, relations };
  return next;
}

/* ── 제안: 불가침 / 동맹 / 심화 조약 ── */

function refuse(state: DiplomacyState, reason: RefuseReason): ProposalResult {
  return { accepted: false, reason, state };
}

/** 불가침(24시간 상호 공격 금지). 우호도 30 이상(교린 외교 20), 신뢰 20 이상. */
export function proposeNonAggression(state: DiplomacyState, factionId: string, now: number): ProposalResult {
  const rel = state.relations[factionId];
  if (!rel) return refuse(state, 'unknown_faction');
  if (rel.trust < R.trustForNonAggression) return refuse(state, 'trust_too_low');
  if (rel.relation < nonAggressionThreshold(modsOf(state))) return refuse(state, 'relation_too_low');
  return {
    accepted: true,
    state: updateRelation(state, factionId, (r) => ({ ...r, nonAggressionUntil: now + R.nonAggressionMinutes })),
  };
}

/**
 * 동맹. 우호도 60 이상(교린 외교 50), 신뢰 40 이상, 동맹 수 상한 미만.
 * 상한 = baseSlots(기본 3, 예조 레벨표가 들어올 자리) + 합종연횡 추가 칸.
 */
export function proposeAlliance(
  state: DiplomacyState,
  factionId: string,
  baseSlots: number = R.maxAlliances,
): ProposalResult {
  const rel = state.relations[factionId];
  if (!rel) return refuse(state, 'unknown_faction');
  if (rel.allied) return refuse(state, 'already');
  if (rel.trust < R.trustForAlliance) return refuse(state, 'trust_too_low');
  if (rel.relation < allianceThreshold(modsOf(state))) return refuse(state, 'relation_too_low');
  if (playerAllies(state).length >= maxPlayerAlliances(modsOf(state), baseSlots)) {
    return refuse(state, 'alliance_limit');
  }
  return { accepted: true, state: updateRelation(state, factionId, (r) => ({ ...r, allied: true })) };
}

/** 동맹 해제(합의 해제 — 배신이 아니다). */
export function dissolveAlliance(state: DiplomacyState, factionId: string): DiplomacyState {
  return updateRelation(state, factionId, (r) => ({ ...r, allied: false, treaty: null }));
}

/** 혼인·인질 동맹. 정식 동맹 위에서만, 신뢰 60 이상. */
export function proposeTreaty(
  state: DiplomacyState,
  factionId: string,
  kind: TreatyKind,
  hostageRank: HostageRank = 'branch',
): ProposalResult {
  const rel = state.relations[factionId];
  if (!rel) return refuse(state, 'unknown_faction');
  if (!rel.allied) return refuse(state, 'not_allied');
  if (rel.trust < R.trustForTreaty) return refuse(state, 'trust_too_low');
  if (rel.treaty) return refuse(state, 'already');
  const treaty: Treaty = kind === 'hostage' ? { kind, hostageRank } : { kind };
  return { accepted: true, state: updateRelation(state, factionId, (r) => ({ ...r, treaty })) };
}

/* ── 동맹 혜택 ── */

/** 동맹이 공동 공격 요청을 받아들일 확률(합종연횡 +25%p). 요청 자체가 불가하면 0. */
export function getJointAttackAcceptChance(
  ally: FactionRelation,
  targetId: string,
  state: DiplomacyState,
): number {
  if (!canRequestJointAttack(ally, targetId, state)) return 0;
  const p = R.jointAttackAcceptBase * (ally.trust / 100) + (modsOf(state).jointAttackAcceptPct ?? 0) / 100;
  return clamp(p, 0, R.jointAttackAcceptCap);
}

/** 동맹 영토를 지나 행군할 수 있는가. */
export function canMarchThrough(ally: FactionRelation): boolean {
  return ally.allied;
}

/** 동맹에게 targetId 공동 공격을 요청할 수 있는가(동맹 자신·그 동맹은 불가). */
export function canRequestJointAttack(ally: FactionRelation, targetId: string, state: DiplomacyState): boolean {
  if (!ally.allied) return false;
  if (targetId === ally.factionId || targetId === state.playerId) return false;
  return !(state.aiAlliances[ally.factionId] ?? []).includes(targetId);
}

/** 동맹 지원군이 올 확률(0~cap). 합종연횡 +20%p 는 신뢰·성격 보정 뒤에 더한다. 굴림은 호출 측 RNG. */
export function getReinforcementChance(
  ally: FactionRelation,
  finalRivalry = false,
  mods: DiplomacyModifiers = {},
): number {
  if (!ally.allied) return 0;
  let p = R.reinforceBase + Math.max(0, ally.relation - allianceThreshold(mods)) * R.reinforcePerRelationOver60;
  if (ally.treaty?.kind === 'marriage') p += R.reinforceMarriageBonus;
  if (ally.treaty?.kind === 'hostage') {
    p += ally.treaty.hostageRank === 'heir' ? R.reinforceHeirBonus : R.reinforceBranchBonus;
  }
  p *= PERSONALITY_MODS[ally.personality].reinforce;
  p *= ally.trust / 100;
  p += (mods.reinforcePct ?? 0) / 100;
  if (finalRivalry) p *= R.reinforceFinalRivalryMul;
  return clamp(p, 0, R.reinforceCap);
}

/* ── AI ↔ AI ── */

export function getAiRelation(state: DiplomacyState, a: string, b: string): number {
  if (a === b) return 0;
  return state.aiRelations[pairKey(a, b)] ?? R.relationInitial;
}

export function adjustAiRelation(state: DiplomacyState, a: string, b: string, delta: number): DiplomacyState {
  if (a === b) return state;
  const key = pairKey(a, b);
  const value = clampRelation((state.aiRelations[key] ?? R.relationInitial) + delta);
  let next: DiplomacyState = { ...state, aiRelations: { ...state.aiRelations, [key]: value } };
  // 동맹 임계 아래로 떨어지면 AI 동맹도 깨진다
  if (value < R.allianceAtOrAbove && areAiAllied(next, a, b)) next = breakAiAlliance(next, a, b);
  return next;
}

export function areAiAllied(state: DiplomacyState, a: string, b: string): boolean {
  return (state.aiAlliances[a] ?? []).includes(b);
}

/** AI 끼리 동맹. 서로 우호도 60 이상, 각자 동맹 3곳 미만. 최후 경쟁 중엔 맺지 않는다. */
export function formAiAlliance(state: DiplomacyState, a: string, b: string): ProposalResult {
  if (a === b || a === state.playerId || b === state.playerId) return refuse(state, 'unknown_faction');
  if (areAiAllied(state, a, b)) return refuse(state, 'already');
  if (getAiRelation(state, a, b) < R.allianceAtOrAbove) return refuse(state, 'relation_too_low');
  const la = state.aiAlliances[a] ?? [];
  const lb = state.aiAlliances[b] ?? [];
  if (la.length >= R.maxAlliances || lb.length >= R.maxAlliances) return refuse(state, 'alliance_limit');
  return {
    accepted: true,
    state: {
      ...state,
      aiAlliances: { ...state.aiAlliances, [a]: [...la, b].sort(), [b]: [...lb, a].sort() },
    },
  };
}

export function breakAiAlliance(state: DiplomacyState, a: string, b: string): DiplomacyState {
  if (!areAiAllied(state, a, b)) return state;
  return {
    ...state,
    aiAlliances: {
      ...state.aiAlliances,
      [a]: (state.aiAlliances[a] ?? []).filter((x) => x !== b),
      [b]: (state.aiAlliances[b] ?? []).filter((x) => x !== a),
    },
  };
}

export interface CoalitionThreat {
  threatened: boolean;
  leaderId: string | null;
  /** 1위 세력의 전체 대비 비중 */
  share: number;
  /** 견제 연합에 들 세력(1위와 그 동맹은 제외) */
  members: string[];
}

/**
 * 대세력 견제 연합 판정. powers 는 세력별 국력(영지 수 등, 생존 세력만).
 * 1위가 전체의 30% 이상이고 2위의 1.5배 이상이면 나머지가 연합한다.
 * 1위가 플레이어면 플레이어 동맹은 빠진다(최후 경쟁 중이면 동맹도 가담).
 */
export function checkCoalitionThreat(
  state: DiplomacyState,
  powers: Readonly<Record<string, number>>,
): CoalitionThreat {
  const ranked = Object.entries(powers)
    .filter(([, p]) => p > 0)
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  const total = ranked.reduce((s, [, p]) => s + p, 0);
  if (ranked.length < 3 || total <= 0) return { threatened: false, leaderId: null, share: 0, members: [] };
  const [leaderId, leaderPower] = ranked[0];
  const share = leaderPower / total;
  const threatened = share >= R.coalitionShare && leaderPower >= ranked[1][1] * R.coalitionRatio;
  if (!threatened) return { threatened, leaderId, share, members: [] };
  const exclude = new Set<string>([leaderId]);
  if (leaderId === state.playerId) {
    if (!state.finalRivalry) for (const id of playerAllies(state)) exclude.add(id);
  } else {
    for (const id of state.aiAlliances[leaderId] ?? []) exclude.add(id);
    if (state.relations[leaderId]?.allied) exclude.add(state.playerId);
  }
  const members = ranked.map(([id]) => id).filter((id) => !exclude.has(id));
  return { threatened, leaderId, share, members };
}

/** 견제 연합 결성: 연합원 → 대세력 우호도 하락(플레이어가 대세력이면 relations 에 반영). */
export function applyCoalition(state: DiplomacyState, threat: CoalitionThreat, turn: number): DiplomacyState {
  if (!threat.threatened || !threat.leaderId) return state;
  const leaderId = threat.leaderId;
  let next = state;
  for (const m of threat.members) {
    if (m === state.playerId) {
      next = adjustRelation(next, leaderId, -R.coalitionHostility);
    } else if (leaderId === state.playerId) {
      next = adjustRelation(next, m, -R.coalitionHostility);
    } else {
      next = adjustAiRelation(next, m, leaderId, -R.coalitionHostility);
    }
  }
  return { ...next, coalition: { leaderId, members: [...threat.members], formedTurn: turn } };
}

/* ── 단독 승리 ── */

export interface SoleVictoryCheck {
  /** 플레이어 외 생존 세력이 하나도 없을 때만 true(동맹 포함) */
  victory: boolean;
  /** 살아남은 다른 세력이 전부 플레이어 동맹 — "천하의 주인은 하나" */
  isFinalRivalry: boolean;
  survivors: string[];
}

/**
 * 단독 승리 판정. 동맹을 포함해 다른 생존 세력이 하나라도 남으면 승리가 아니다.
 * 동맹국만 남았으면 isFinalRivalry = true. 동맹 여부는 factions[].allied 또는 diplomacy 로 판단.
 */
export function checkSoleVictory(
  factions: readonly { id: string; alive: boolean; allied?: boolean }[],
  playerId: string,
  diplomacy?: DiplomacyState,
): SoleVictoryCheck {
  const others = factions.filter((f) => f.id !== playerId && f.alive);
  const survivors = others.map((f) => f.id);
  const playerAlive = factions.some((f) => f.id === playerId && f.alive);
  if (!playerAlive) return { victory: false, isFinalRivalry: false, survivors };
  if (others.length === 0) return { victory: true, isFinalRivalry: false, survivors };
  const isAlly = (f: { id: string; allied?: boolean }) => !!(f.allied ?? diplomacy?.relations[f.id]?.allied);
  return { victory: false, isFinalRivalry: others.every(isAlly), survivors };
}

/** 최후 경쟁 진입: 플래그를 켜고 동맹들의 신뢰를 깎는다(한 번만). */
export function enterFinalRivalry(state: DiplomacyState): DiplomacyState {
  if (state.finalRivalry) return state;
  let next: DiplomacyState = { ...state, finalRivalry: true };
  for (const id of playerAllies(state)) next = adjustTrust(next, id, -R.finalRivalryTrustLoss);
  return next;
}
