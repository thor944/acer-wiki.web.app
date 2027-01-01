import { heroById, specs } from '../spec';
import type { PoliticalFactionId, PoliticsSpec } from '../spec/types';
import { capitalTiles } from './territory';
import type { GameState, HoldingState, Tile } from './types';

/**
 * 정치 1단계 — 영주 분봉 (아사달 연대기 전용 확장, 원작 《9만 에이커》에는 없음).
 * 기준: asadal_politics_diplomacy_spec.md · 수치는 `data/specs/politics.json` 이 단일 원천.
 *
 * - 신하 = 내 영웅. 영웅이 이끈 부대가 땅을 얻거나 지키면 공적(merit)이 쌓인다.
 * - 직할 한도 = 12 + 본성 레벨 × 4. 영주에게 나눠 준 땅(영지)은 직할에서 빠진다.
 *   시작 영지(거점 2×2, 4칸)는 직할 1칸으로 센다(대표 지시 2027-01-01, startEstate).
 *   한도를 넘긴 칸마다 생산(세수) −2%(최대 −40%), 왕권 −0.3/턴(최대 −3/턴).
 * - 공적 100 이상 신하가 있고 (빈 영지가 있거나 초과 3칸 이상)이면 임명 건의가 올라온다 → 수락·보류·거부.
 * - 턴은 외교 턴(diplomacy.json game.turnMinutes)과 같다.
 *
 * 순수 계산 함수는 state 를 바꾸지 않는다. `ensurePolitics`·`awardMerit`·`resolveAppointment`·`politicsTick` 만
 * state.politics 를 고친다. 난수는 쓰지 않는다(결정론).
 */

export const POLITICS_RULES: Readonly<PoliticsSpec> = specs.politics;

/** 아직 영주가 아닌 신하(영웅)의 정치 기록. */
export interface RetainerState {
  heroId: string;
  merit: number;
  loyalty: number;
  ambition: number;
  factionId: PoliticalFactionId;
  /** 보류 뒤 다시 건의할 수 있는 턴 */
  nextEligibleTurn: number;
  /** 기억 태그(임명 보류·거부·숙청 목격 등 — 2단계 UI 에 보인다) */
  memories?: MemoryTag[];
}

/** 영주 1명. 기획서 필드 그대로(혼인·인질은 4단계에서 쓴다). */
export interface LordState {
  id: string;
  heroId: string;
  name: string;
  familyId: string;
  /** 영지 = 나눠 준 내 땅 칸 번호 */
  estateIds: number[];
  troopCount: number;
  loyalty: number;
  ambition: number;
  merit: number;
  factionId: PoliticalFactionId;
  marriageLink: string | null;
  hostageAtCapital: boolean;
  appointedAt: number;
  /** 기억 태그 */
  memories?: MemoryTag[];
  /** 3단계: 정략혼 뒤 이 턴 전까지는 반란에 가담하지 않는다 */
  noRebelUntilTurn?: number;
  /** 사망한 영주를 이은 가문 후계자(영웅 카드가 없다 — heroId 는 `heir:` 로 시작하는 가상 id) */
  isHeir?: boolean;
  parentLordId?: string;
  /** 가문 대수(시조 1대, 없으면 1) */
  generation?: number;
}

/** 사망한 영주 기록(최근 deadLordsKept 건). */
export interface DeadLordRecord {
  lordId: string;
  heroId: string;
  name: string;
  familyId: string;
  factionId: PoliticalFactionId;
  ambition: number;
  generation: number;
  turn: number;
  cause: 'civil_war' | 'suppression';
}

/** 상속 재확인(모달): 사망한 주동 영주의 영지를 후계자가 잇거나 직할로 거둔다. */
export interface PendingSuccession {
  deadLord: DeadLordRecord;
  estateIds: number[];
  hadRoyalMarriage: boolean;
  turn: number;
  /** 이 턴이 되면 기본값(계승 + 외척이면 혼인 유지)으로 자동 확정 */
  expiresTurn: number;
}

/** 임명 건의(모달). */
export interface AppointmentProposal {
  heroId: string;
  estateIds: number[];
  /** 건의가 올라온 이유 */
  reason: 'vacant' | 'overflow';
  turn: number;
}

export interface PoliticsState {
  authority: number;
  retainers: Record<string, RetainerState>;
  lords: LordState[];
  pending: AppointmentProposal | null;
  lordSeq: number;
  lastTurn?: number;
  /** 3단계 반란 상태(없으면 평온) */
  rebellion?: RebellionState;
  /** 4단계: 내부 정략혼 횟수(외척 → 권신 승격 조건) */
  internalMarriages?: number;
  /** 4단계: 권신(섭정)이 된 외척 영주 — 인사권·조세 간섭 */
  regent?: { lordId: string; since: number } | null;
  /** 4단계: 적장자 인질을 해친 세력(영구 원한, 혼인·인질 불가) */
  grudges?: string[];
  /** 4단계: 혼인·인질 동맹 턴 효과를 마지막으로 처리한 턴 */
  treatyTurn?: number;
  /** 사망·계승: 사망해 다시 영주가 될 수 없는 영웅(영웅 카드는 남는다) */
  deceasedLordHeroIds?: string[];
  deadLords?: DeadLordRecord[];
  pendingSuccession?: PendingSuccession | null;
}

/** 반란 4단계(+평온). 매 턴 rebellion.ts 가 판정한다. */
export type RebellionStage = 'calm' | 'unrest' | 'demand' | 'ultimatum' | 'civil_war';

/** 파벌 요구(모달). causes = 요구한 영주들의 기억 태그(원인). */
export interface FactionDemand {
  lordIds: string[];
  turn: number;
  causes: MemoryTag[];
}

/** 진행 중인 내전. 반란 영주는 lords 에서 빠져 여기로 온다. */
export interface CivilWarState {
  factionId: string;
  ringleaderId: string;
  lords: LordState[];
  /** 내전 시작 때 영지 칸 수(이탈 비율 분모) */
  estatesAtStart: number;
  /** 반란군에 넘어간 외부 영토의 건물(되찾으면 주둔 없이 돌려준다) */
  seized: HoldingState[];
  startedTurn: number;
  /** 토벌(숙청) 명령으로 시작된 토벌전이면 true */
  suppression: boolean;
}

export interface RebellionState {
  stage: RebellionStage;
  /** 반란 위험도가 파벌 요구 기준 이상인 연속 턴 */
  highRiskTurns: number;
  demand: FactionDemand | null;
  demandCooldownUntil: number;
  /** 감세 수용 효과가 이 턴 전까지(세수 감소) */
  concessionUntil: number;
  /** 거병 직전: 주동 영주와 카운트다운이 끝나는 턴 */
  ultimatum: { lordId: string; endsTurn: number } | null;
  war: CivilWarState | null;
  /** 왕권 0 연속 턴(폐위) */
  zeroAuthorityTurns: number;
  /** 이탈 영지가 기준 이상인 연속 턴 */
  secessionTurns: number;
  seq: number;
  lastTurn?: number;
}

/** 영주·신하가 기억하는 일(왕권 화면 태그, 3단계 파벌 요구 원인으로도 쓴다). */
export type MemoryTag =
  | 'appointed'
  | 'deferred'
  | 'rejected'
  | 'purged'
  | 'purgeWitness'
  | 'demandConceded'
  | 'demandRefused'
  | 'married'
  | 'hostage'
  | 'granted'
  | 'rebelled'
  | 'pardoned'
  | 'foreignMarriage'
  | 'regent'
  | 'succeeded'
  | 'familyDisinherited';

export type MeritSource = keyof PoliticsSpec['merit'];
export type AppointmentChoice = 'accept' | 'defer' | 'reject';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pct = (v: number) => clamp(Math.round(v * 100) / 100, 0, 100);

/* ── 순수 계산 ── */

/** 직할 한도 = baseCap + 본성 레벨 × capPerCapitalLevel. */
export function directCap(capitalLevel: number, rules: PoliticsSpec = POLITICS_RULES): number {
  return rules.direct.baseCap + Math.max(0, capitalLevel) * rules.direct.capPerCapitalLevel;
}

export function overflowOf(directTiles: number, cap: number): number {
  return Math.max(0, directTiles - cap);
}

/** 초과 칸에 따른 세수(생산) 감소 % (최대 40). */
export function taxPenaltyPct(overflow: number, rules: PoliticsSpec = POLITICS_RULES): number {
  return Math.min(rules.direct.taxPenaltyPctMax, overflow * rules.direct.taxPenaltyPctPerTile);
}

/** 초과 칸에 따른 턴당 왕권 감소(최대 3). */
export function authorityDrainPerTurn(overflow: number, rules: PoliticsSpec = POLITICS_RULES): number {
  return Math.min(rules.direct.authorityDrainMax, Math.round(overflow * rules.direct.authorityDrainPerTile * 100) / 100);
}

/** 영지(땅 칸)의 공적 종류. 적 거점·적 영토·산적(야수)·자원지 레벨 순으로 본다. */
export function meritSourceForTile(
  tile: Pick<Tile, 'plot'>,
  opts: { previousOwner: string | null; wasCapital: boolean; fought: 'beast' | 'guards' | null },
  rules: PoliticsSpec = POLITICS_RULES,
): MeritSource {
  if (opts.previousOwner) return opts.wasCapital ? 'enemyCapital' : 'enemyTile';
  if (opts.fought === 'beast') return 'bandit';
  if (tile.plot) return tile.plot.level >= rules.merit.plotHighMinLevel ? 'plotHigh' : 'plotLow';
  return 'wild';
}

/* ── 상태 ── */

export function newPolitics(rules: PoliticsSpec = POLITICS_RULES): PoliticsState {
  return { authority: rules.authority.initial, retainers: {}, lords: [], pending: null, lordSeq: 0 };
}

export function ensurePolitics(state: GameState): PoliticsState {
  if (!state.politics) state.politics = newPolitics();
  const p = state.politics;
  p.retainers ??= {};
  p.lords ??= [];
  p.pending ??= null;
  p.lordSeq ??= p.lords.length;
  if (typeof p.authority !== 'number') p.authority = POLITICS_RULES.authority.initial;
  return p;
}

export function politicsTurnOf(clockMinutes: number): number {
  return Math.floor(Math.max(0, clockMinutes) / specs.diplomacy.game.turnMinutes);
}

function playerCapital(state: GameState): number | null {
  return state.factions.find((f) => f.id === state.playerId)?.capital ?? null;
}

/** 본성 레벨(management.capitalLevel 과 같은 값 — 순환 import 를 피하려고 직접 읽는다). */
function capitalLevelOf(state: GameState): number {
  return state.buildings.find((b) => b.id === 'capital')?.level ?? 1;
}

/** 영주에게 나눠 준 땅 칸. */
export function estateTiles(state: GameState): Set<number> {
  const out = new Set<number>();
  for (const lord of state.politics?.lords ?? []) for (const i of lord.estateIds) out.add(i);
  return out;
}

/**
 * 시작 영지 칸. 대전을 시작할 때 받은 칸 그대로라, 옆에 새로 얻은 땅은 들어가지 않는다.
 * 칸 번호가 없는 예전 세이브는 지금의 거점 2×2(깨졌으면 거점 1칸)로 본다.
 */
export function startEstate(state: GameState): readonly number[] {
  return state.startTiles ?? capitalTiles(state);
}

export interface DirectSummary {
  /** 직할 칸 수(영지 제외, 시작 영지는 남은 칸 수와 상관없이 1칸) */
  direct: number;
  cap: number;
  overflow: number;
  taxPenaltyPct: number;
  authorityDrain: number;
  /** 영주에게 나눠 준 칸 수 */
  estates: number;
}

export function directSummary(state: GameState): DirectSummary {
  const estates = estateTiles(state);
  const square = new Set(startEstate(state));
  let squareDirect = 0;
  let direct = 0;
  let estateCount = 0;
  for (const t of state.tiles) {
    if (t.owner !== state.playerId) continue;
    if (estates.has(t.index)) estateCount += 1;
    else if (square.has(t.index)) squareDirect = 1;
    else direct += 1;
  }
  direct += squareDirect;
  const cap = directCap(capitalLevelOf(state));
  const overflow = overflowOf(direct, cap);
  return {
    direct,
    cap,
    overflow,
    taxPenaltyPct: taxPenaltyPct(overflow),
    authorityDrain: authorityDrainPerTurn(overflow),
    estates: estateCount,
  };
}

/** 임명으로 나눠 줄 수 없는 칸: 이미 영지이거나, 상속 재확인을 기다리는 칸. */
function takenTiles(state: GameState): Set<number> {
  const out = estateTiles(state);
  for (const i of state.politics?.pendingSuccession?.estateIds ?? []) out.add(i);
  return out;
}

/** 영주가 없는 외부 영토(빈 영지) 칸 — 본성과 상속 대기 칸 제외, 내 땅인 것만. */
export function vacantEstates(state: GameState): number[] {
  const estates = takenTiles(state);
  const capital = playerCapital(state);
  return (state.holdings ?? [])
    .map((h) => h.index)
    .filter((i) => i !== capital && state.tiles[i]?.owner === state.playerId && !estates.has(i))
    .sort((a, b) => a - b);
}

/** 생산 배율: 직할 초과 세수 감소 × (영지 칸이면 +10%). management.hourlyProduction 이 칸별로 쓴다. */
export function estateProductionMul(state: GameState, tileIndex: number): number {
  return estateTiles(state).has(tileIndex) ? 1 + POLITICS_RULES.appointment.accept.estateProductionPct / 100 : 1;
}

export function taxMultiplier(state: GameState): number {
  if (!state.politics) return 1;
  return (1 - directSummary(state).taxPenaltyPct / 100) * (1 - rebellionTaxPct(state) / 100) * treatyTaxMul(state);
}

/** 4단계: 외부 혼인 동맹마다 세수 +10%, 권신이 있으면 조세 간섭 −10%. */
export function treatyTaxMul(state: GameState): number {
  const marriages = Object.values(state.diplomacy?.relations ?? {}).filter((r) => r.allied && r.treaty?.kind === 'marriage').length;
  const regent = state.politics?.regent ? POLITICS_RULES.regent.taxPct : 0;
  return (1 + (marriages * POLITICS_RULES.treaties.marriage.taxPct) / 100) * (1 - regent / 100);
}

/** 3단계: 동요 이상이면 세수 −10%, 감세 수용 중이면 −20% 를 더 곱한다. 합친 감소 %. */
export function rebellionTaxPct(state: GameState): number {
  const r = state.politics?.rebellion;
  if (!r) return 0;
  const rules = POLITICS_RULES.rebellion;
  const unrest = r.stage !== 'calm' ? rules.unrest.taxPct : 0;
  const concede = r.concessionUntil > politicsTurnOf(state.clockMinutes) ? rules.demand.concede.taxPct : 0;
  return Math.round((1 - (1 - unrest / 100) * (1 - concede / 100)) * 10000) / 100;
}

function retainerOf(p: PoliticsState, heroId: string): RetainerState {
  const a = POLITICS_RULES.appointment;
  p.retainers[heroId] ??= {
    heroId,
    merit: 0,
    loyalty: a.retainerLoyalty,
    ambition: a.retainerAmbition,
    factionId: 'loyalist',
    nextEligibleTurn: 0,
  };
  return p.retainers[heroId];
}

/** 영웅들에게 공적을 준다(영주가 된 영웅은 영주 공적으로 쌓인다). */
export function awardMerit(state: GameState, heroIds: readonly (string | null | undefined)[], source: MeritSource): number {
  const amount = POLITICS_RULES.merit[source];
  const p = ensurePolitics(state);
  // 사망한 영주의 영웅은 싸울 수는 있어도 신하로 돌아오지 않는다.
  const ids = [...new Set(heroIds.filter((id): id is string => !!id && !isDeceasedHero(p, id)))];
  if (ids.length === 0 || amount <= 0) return 0;
  for (const id of ids) {
    const lord = p.lords.find((l) => l.heroId === id);
    if (lord) lord.merit += amount;
    else retainerOf(p, id).merit += amount;
  }
  return amount;
}

/** 직할 칸 중 본성에서 가장 먼 칸부터(같으면 번호순) n 칸. 시작 영지는 나눠 주지 않는다. */
function farthestDirectTiles(state: GameState, n: number): number[] {
  const estates = takenTiles(state);
  const capital = playerCapital(state);
  const square = new Set(startEstate(state));
  const c = capital === null ? null : state.tiles[capital];
  return state.tiles
    .filter((t) => t.owner === state.playerId && t.index !== capital && !square.has(t.index) && !estates.has(t.index))
    .map((t) => ({ i: t.index, d: c ? Math.abs(t.x - c.x) + Math.abs(t.y - c.y) : 0 }))
    .sort((a, b) => b.d - a.d || a.i - b.i)
    .slice(0, n)
    .map((e) => e.i);
}

function isDeceasedHero(p: PoliticsState, heroId: string): boolean {
  return (p.deceasedLordHeroIds ?? []).includes(heroId);
}

/** 영주로 임명할 수 있는 신하(공적은 보지 않는다): 내 영웅이고, 영주·반란 중인 영주·사망한 영주가 아니다. 공적 높은 순. */
function appointableRetainers(state: GameState, p: PoliticsState): RetainerState[] {
  const heroIds = new Set(state.heroes.map((h) => h.id));
  const taken = new Set([...p.lords, ...(p.rebellion?.war?.lords ?? [])].map((l) => l.heroId));
  return Object.values(p.retainers)
    .filter((r) => heroIds.has(r.heroId) && !taken.has(r.heroId) && !isDeceasedHero(p, r.heroId))
    .sort((x, y) => y.merit - x.merit || x.heroId.localeCompare(y.heroId));
}

/**
 * 임명 건의를 찾는다(상태는 바꾸지 않는다). 공적이 가장 높은 미임명 신하(같으면 id 순),
 * 영지는 빈 영지 1칸, 없으면 직할 초과분(최대 maxEstateTiles 칸)을 본성에서 먼 칸부터.
 */
export function findAppointment(state: GameState, turn: number): AppointmentProposal | null {
  const a = POLITICS_RULES.appointment;
  const p = state.politics;
  if (!p) return null;
  const candidates = appointableRetainers(state, p).filter((r) => r.merit >= a.meritThreshold && r.nextEligibleTurn <= turn);
  if (candidates.length === 0) return null;
  const vacant = vacantEstates(state);
  if (vacant.length > 0) return { heroId: candidates[0].heroId, estateIds: [vacant[0]], reason: 'vacant', turn };
  const { overflow } = directSummary(state);
  if (overflow >= a.overflowTrigger) {
    const tiles = farthestDirectTiles(state, Math.min(overflow, a.maxEstateTiles));
    if (tiles.length > 0) return { heroId: candidates[0].heroId, estateIds: tiles, reason: 'overflow', turn };
  }
  return null;
}

export interface AppointmentResult {
  ok: boolean;
  reason: string | null;
  lord?: LordState;
}

/** 임명 건의에 답한다. 거부(reject)는 '다른 사람을 임명'한 경우에도 같은 반응이다. */
export function resolveAppointment(state: GameState, choice: AppointmentChoice): AppointmentResult {
  const p = ensurePolitics(state);
  const pending = p.pending;
  if (!pending) return { ok: false, reason: '임명 건의가 없습니다' };
  const a = POLITICS_RULES.appointment;
  const r = retainerOf(p, pending.heroId);
  const name = heroName(pending.heroId);
  p.pending = null;
  if (choice === 'accept') {
    const estates = estateTiles(state);
    const estateIds = pending.estateIds.filter((i) => state.tiles[i]?.owner === state.playerId && !estates.has(i));
    if (estateIds.length === 0) return { ok: false, reason: '나눠 줄 영지가 없습니다' };
    p.lordSeq += 1;
    const lord: LordState = {
      id: `lord-${p.lordSeq}`,
      heroId: r.heroId,
      name,
      familyId: `family-${r.heroId}`,
      estateIds,
      troopCount: 0,
      loyalty: pct(r.loyalty + a.accept.loyalty),
      ambition: pct(r.ambition),
      merit: Math.max(0, r.merit + a.accept.merit),
      factionId: r.factionId,
      marriageLink: null,
      hostageAtCapital: false,
      appointedAt: state.clockMinutes,
      memories: [...(r.memories ?? []), 'appointed'],
    };
    // 4단계 권신의 인사권 간섭: 새 영주는 권신의 파벌로 들어간다.
    const regent = p.regent ? p.lords.find((l) => l.id === p.regent!.lordId) : undefined;
    if (regent) lord.factionId = regent.factionId;
    p.lords.push(lord);
    delete p.retainers[r.heroId];
    p.authority = pct(p.authority + a.accept.authority);
    state.log.push({ at: state.clockMinutes, text: `${name}을(를) 영주로 임명했습니다(영지 ${estateIds.length}칸).`, kind: 'info' });
    return { ok: true, reason: null, lord };
  }
  if (choice === 'defer') {
    r.loyalty = pct(r.loyalty + a.defer.loyalty);
    r.ambition = pct(r.ambition + a.defer.ambition);
    remember(r, 'deferred');
    r.nextEligibleTurn = pending.turn + a.deferCooldownTurns;
    state.log.push({ at: state.clockMinutes, text: `${name}의 영주 임명을 보류했습니다.`, kind: 'info' });
    return { ok: true, reason: null };
  }
  r.loyalty = pct(r.loyalty + a.reject.loyalty);
  r.ambition = pct(r.ambition + a.reject.ambition);
  if (r.loyalty < a.reject.factionJoinBelowLoyalty) r.factionId = a.reject.joinFaction;
  remember(r, 'rejected');
  r.nextEligibleTurn = pending.turn + a.deferCooldownTurns;
  state.log.push({ at: state.clockMinutes, text: `${name}의 영주 임명을 거부했습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

/** 기억 태그를 하나 더한다(같은 태그는 한 번만, 최근 6개까지). */
export function remember(who: { memories?: MemoryTag[] }, tag: MemoryTag): void {
  const list = (who.memories ?? []).filter((m) => m !== tag);
  list.push(tag);
  who.memories = list.slice(-6);
}

export function heroName(heroId: string): string {
  try {
    return heroById(heroId).name;
  } catch {
    return heroId;
  }
}

/** 잃은 땅은 영지에서 빼고, 영지가 모두 사라진 영주는 남겨 둔다(2단계 왕권에서 다룬다). */
function pruneEstates(state: GameState, p: PoliticsState): void {
  for (const lord of p.lords) lord.estateIds = lord.estateIds.filter((i) => state.tiles[i]?.owner === state.playerId);
}

/** advanceTime 끝에 부른다: 지난 턴마다 직할 초과 왕권 감소, 마지막에 임명 건의 확인. */
export function politicsTick(state: GameState): void {
  if (state.phase !== 'playing') return;
  const p = ensurePolitics(state);
  pruneEstates(state, p);
  syncLordTroops(state);
  const turn = politicsTurnOf(state.clockMinutes);
  const last = p.lastTurn ?? turn;
  if (turn > last) {
    const drain = directSummary(state).authorityDrain;
    const turns = Math.min(turn - last, specs.diplomacy.game.maxTurnsPerTick);
    if (drain > 0) p.authority = pct(p.authority - drain * turns);
  }
  p.lastTurn = turn;
  successionTick(state, p, turn);
  if (!p.pending) {
    const proposal = findAppointment(state, turn);
    if (proposal) {
      p.pending = proposal;
      state.log.push({
        at: state.clockMinutes,
        text: `${heroName(proposal.heroId)}이(가) 영주 임명을 건의합니다(공적 ${p.retainers[proposal.heroId]?.merit ?? 0}).`,
        kind: 'info',
      });
    }
  }
}

/** 이 칸을 영지로 가진 영주(없으면 null). */
export function lordOfTile(state: GameState, index: number): LordState | null {
  return state.politics?.lords.find((l) => l.estateIds.includes(index)) ?? null;
}

/** 임명할 수 있는 신하 중 공적 1위(없으면 null)와, 아무도 없을 때 보여 줄 최고 공적. */
export function topRetainer(state: GameState): { eligible: RetainerState | null; bestMerit: number } {
  const p = state.politics;
  if (!p) return { eligible: null, bestMerit: 0 };
  const turn = politicsTurnOf(state.clockMinutes);
  const list = appointableRetainers(state, p);
  const eligible = list.find((r) => r.merit >= POLITICS_RULES.appointment.meritThreshold && r.nextEligibleTurn <= turn) ?? null;
  return { eligible, bestMerit: list[0]?.merit ?? 0 };
}

/** 칸 카드 [영주 임명]: 이 칸을 영지로 하는 임명 건의를 바로 올린다(공적 1위 신하). */
export function proposeAppointment(state: GameState, index: number): AppointmentResult {
  const p = ensurePolitics(state);
  if (p.pending) return { ok: false, reason: '먼저 올라온 임명 건의에 답하세요' };
  const tile = state.tiles[index];
  if (!tile || tile.owner !== state.playerId) return { ok: false, reason: '내 땅이 아닙니다' };
  if (playerCapital(state) === index || startEstate(state).includes(index)) return { ok: false, reason: '본성은 나눠 줄 수 없습니다' };
  if (lordOfTile(state, index)) return { ok: false, reason: '이미 영주가 있는 영지입니다' };
  if (p.pendingSuccession?.estateIds.includes(index)) return { ok: false, reason: '상속 재확인을 기다리는 영지입니다' };
  const { eligible } = topRetainer(state);
  if (!eligible) return { ok: false, reason: `공적 ${POLITICS_RULES.appointment.meritThreshold} 이상인 신하가 없습니다` };
  p.pending = { heroId: eligible.heroId, estateIds: [index], reason: 'vacant', turn: politicsTurnOf(state.clockMinutes) };
  return { ok: true, reason: null };
}

/* ── 2단계: 왕권 ── */

function stackCount(stacks: readonly { count: number }[] | undefined): number {
  return (stacks ?? []).reduce((n, s) => n + Math.max(0, s.count), 0);
}

/** 영주 병력 = 그 영주 영지(외부 영토)에 주둔한 병력. */
export function lordTroops(state: GameState, lord: LordState): number {
  const estates = new Set(lord.estateIds);
  return (state.holdings ?? []).filter((h) => estates.has(h.index)).reduce((n, h) => n + stackCount(h.garrison), 0);
}

/** 직할 병력 = 출전 부대 + 대기 병력 + 영지가 아닌 외부 영토 주둔 병력. */
export function directTroops(state: GameState): number {
  const estates = estateTiles(state);
  const garrisons = (state.holdings ?? []).filter((h) => !estates.has(h.index)).reduce((n, h) => n + stackCount(h.garrison), 0);
  return stackCount(state.army) + stackCount(state.reserve) + garrisons;
}

export interface LordPower {
  /** 영지 수(외부 영토가 있는 영지 칸) */
  estates: number;
  /** 관할 칸 수(영지 전체) */
  tiles: number;
  troops: number;
  inLaw: boolean;
  ambitious: boolean;
  power: number;
}

/**
 * 영주 권력 = 영지 × 15 + 관할 칸 × 2 + ⌊병력 × 0.5⌋ + (외척이면 +15) + (야망 70 이상이면 +10).
 * 외척 = 혼인으로 왕실과 이어진 영주(marriageLink, 4단계에서 생긴다).
 */
export function lordPower(state: GameState, lord: LordState, rules: PoliticsSpec = POLITICS_RULES): LordPower {
  const w = rules.power.lord;
  const holdings = new Set((state.holdings ?? []).map((h) => h.index));
  const estates = lord.estateIds.filter((i) => holdings.has(i)).length;
  const tiles = lord.estateIds.length;
  const troops = lordTroops(state, lord);
  const inLaw = !!lord.marriageLink;
  const ambitious = lord.ambition >= w.ambitionBonusMin;
  const power = estates * w.perEstate + tiles * w.perTile + Math.floor(troops * w.troopMul) + (inLaw ? w.inLaw : 0) + (ambitious ? w.ambitionBonus : 0);
  return { estates, tiles, troops, inLaw, ambitious, power };
}

/** 왕실 권력 = 본성 레벨 × 20 + ⌊직할 병력 × 0.5⌋ + ⌊왕권 × 0.8⌋. */
export function royalPower(state: GameState, rules: PoliticsSpec = POLITICS_RULES): number {
  const w = rules.power.royal;
  const authority = state.politics?.authority ?? rules.authority.initial;
  return capitalLevelOf(state) * w.perCapitalLevel + Math.floor(directTroops(state) * w.troopMul) + Math.floor(authority * w.authorityMul);
}

/** 파벌 권력 = 충성 45 미만 영주 권력의 합. */
export function factionPower(state: GameState, rules: PoliticsSpec = POLITICS_RULES): number {
  return (state.politics?.lords ?? [])
    .filter((l) => l.loyalty < rules.power.factionLoyaltyBelow)
    .reduce((n, l) => n + lordPower(state, l, rules).power, 0);
}

/** 반란 위험도(%) = 파벌 권력 / max(1, 왕실 + 파벌) × 100. */
export function rebelRiskPct(royal: number, faction: number): number {
  return Math.round((faction / Math.max(1, royal + faction)) * 10000) / 100;
}

export interface AuthoritySummary {
  authority: number;
  royal: number;
  faction: number;
  rebelRisk: number;
}

export function authoritySummary(state: GameState): AuthoritySummary {
  const royal = royalPower(state);
  const faction = factionPower(state);
  return { authority: state.politics?.authority ?? POLITICS_RULES.authority.initial, royal, faction, rebelRisk: rebelRiskPct(royal, faction) };
}

/** 영주 병력을 영지 주둔 병력으로 맞춘다(화면·권력 계산용). */
export function syncLordTroops(state: GameState): void {
  for (const lord of state.politics?.lords ?? []) lord.troopCount = lordTroops(state, lord);
}

/** 영주에서 물러난 영웅을 공적 0의 반역파 신하로 되돌린다(3턴 동안 다시 건의하지 않는다). 영웅 카드가 없는 후계 영주는 그냥 떠난다. */
export function returnAsRetainer(state: GameState, lord: LordState, tag: MemoryTag): RetainerState | null {
  const p = ensurePolitics(state);
  if (lord.isHeir) return null;
  const back: RetainerState = {
    heroId: lord.heroId,
    merit: 0,
    loyalty: pct(lord.loyalty),
    ambition: pct(lord.ambition),
    factionId: 'rebel',
    nextEligibleTurn: politicsTurnOf(state.clockMinutes) + POLITICS_RULES.appointment.deferCooldownTurns,
    memories: lord.memories ? [...lord.memories] : [],
  };
  remember(back, tag);
  p.retainers[lord.heroId] = back;
  if (p.pending?.heroId === lord.heroId) p.pending = null;
  return back;
}

/** 숙청 목격: 충성이 기준 미만인 다른 영주는 충성이 깎인다. */
export function purgeWitness(state: GameState, exceptId: string | null = null): void {
  const g = POLITICS_RULES.purge;
  for (const other of ensurePolitics(state).lords) {
    if (other.id === exceptId || other.loyalty >= g.witnessLoyaltyBelow) continue;
    other.loyalty = pct(other.loyalty + g.witnessLoyalty);
    remember(other, 'purgeWitness');
  }
}

/**
 * 토벌·숙청: 영주를 내쫓고 영지를 거둔다(직할로 돌아온다). 왕권 +10,
 * 충성 50 미만인 다른 영주는 모두 충성 −15(숙청을 목격). 내쫓긴 영웅은 공적 0의 신하(반역파)로 돌아간다.
 */
export function purgeLord(state: GameState, lordId: string): AppointmentResult {
  const p = ensurePolitics(state);
  const lord = p.lords.find((l) => l.id === lordId);
  if (!lord) return { ok: false, reason: '없는 영주입니다' };
  if (p.regent?.lordId === lordId) return { ok: false, reason: `권신은 숙청할 수 없습니다(왕권 ${POLITICS_RULES.regent.dismissAtAuthority} 이상이면 물러납니다)` };
  const g = POLITICS_RULES.purge;
  p.lords = p.lords.filter((l) => l.id !== lordId);
  p.authority = pct(p.authority + g.authority);
  purgeWitness(state);
  returnAsRetainer(state, lord, 'purged');
  state.log.push({ at: state.clockMinutes, text: `${lord.name}을(를) 숙청하고 영지 ${lord.estateIds.length}칸을 거두었습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

/* ── 사망·계승 (명세 v1.0) ── */

export type SuccessionChoice = 'inherit' | 'reclaim';
export type SuccessionMarriage = 'keep' | 'dissolve' | 'renegotiate';

/** 왕실과의 혼인이 끝났다: 외척 → 권신 승격 조건에 쓰는 정략혼 횟수에서 뺀다. */
function endInternalMarriage(p: PoliticsState): void {
  p.internalMarriages = Math.max(0, (p.internalMarriages ?? 0) - 1);
}

/**
 * 내전·토벌전에서 진압된 주동 영주가 사망한다(rebellion.endCivilWar 가 땅을 되찾은 뒤 부른다).
 * 영웅 카드는 남지만 다시 영주가 될 수 없다. 돌아온 영지가 있으면 상속 재확인이 올라오고, 없으면 그대로 끝난다.
 */
export function lordDies(state: GameState, lord: LordState, cause: DeadLordRecord['cause']): void {
  const p = ensurePolitics(state);
  const rules = POLITICS_RULES.succession;
  const turn = politicsTurnOf(state.clockMinutes);
  const deadLord: DeadLordRecord = {
    lordId: lord.id,
    heroId: lord.heroId,
    name: lord.name,
    familyId: lord.familyId,
    factionId: lord.factionId,
    ambition: lord.ambition,
    generation: lord.generation ?? 1,
    turn,
    cause,
  };
  p.deadLords = [...(p.deadLords ?? []), deadLord].slice(-rules.deadLordsKept);
  if (!lord.isHeir) {
    p.deceasedLordHeroIds = [...new Set([...(p.deceasedLordHeroIds ?? []), lord.heroId])];
    delete p.retainers[lord.heroId];
    if (p.pending?.heroId === lord.heroId) p.pending = null;
  }
  if (p.regent?.lordId === lord.id) p.regent = null;
  state.log.push({ at: state.clockMinutes, text: `주동 영주 ${lord.name}이(가) 사망했습니다.`, kind: 'info' });

  // 앞선 재확인이 남아 있으면 기본값으로 먼저 확정한다.
  if (p.pendingSuccession) confirmDefaultSuccession(state, p.pendingSuccession);

  const estates = estateTiles(state);
  const estateIds = lord.estateIds.filter((i) => state.tiles[i]?.owner === state.playerId && !estates.has(i));
  const hadRoyalMarriage = lord.marriageLink === 'royal';
  if (estateIds.length === 0) {
    if (hadRoyalMarriage) endInternalMarriage(p);
    return;
  }
  p.pendingSuccession = { deadLord, estateIds, hadRoyalMarriage, turn, expiresTurn: turn + rules.confirmTurns };
  // 내전 중 되찾은 칸으로 올라와 있던 임명 건의는 물린다(상속이 먼저다).
  if (p.pending?.estateIds.some((i) => estateIds.includes(i))) p.pending = null;
  state.log.push({
    at: state.clockMinutes,
    text: `${lord.name}의 영지 ${estateIds.length}칸을 누가 이을지 정하세요 — ${rules.confirmTurns}턴 안에 답이 없으면 가문 후계자가 잇습니다.`,
    kind: 'invasion',
  });
}

export function canResolveSuccession(state: GameState, choice: SuccessionChoice, marriage?: SuccessionMarriage): AppointmentResult {
  const s = state.politics?.pendingSuccession;
  if (!s) return { ok: false, reason: '상속 재확인이 없습니다' };
  if (choice === 'reclaim' || !s.hadRoyalMarriage) return { ok: true, reason: null };
  if (!marriage) return { ok: false, reason: '왕실과의 혼인을 어떻게 할지 먼저 고르세요' };
  const { coin } = POLITICS_RULES.succession.marriage.renegotiate;
  if (marriage === 'renegotiate' && state.resources.coin < coin) return { ok: false, reason: `엽전 ${coin}이 필요합니다` };
  return { ok: true, reason: null };
}

/** 상속 재확인에 답한다. marriage 는 외척이던 영주를 후계자가 이을 때만 쓴다. */
export function resolveSuccession(state: GameState, choice: SuccessionChoice, marriage?: SuccessionMarriage): AppointmentResult {
  const check = canResolveSuccession(state, choice, marriage);
  if (!check.ok) return check;
  const p = ensurePolitics(state);
  const s = p.pendingSuccession!;
  const rules = POLITICS_RULES.succession;
  const dead = s.deadLord;
  const estates = estateTiles(state);
  const estateIds = s.estateIds.filter((i) => state.tiles[i]?.owner === state.playerId && !estates.has(i));
  if (estateIds.length === 0) {
    dropSuccession(state, p, s);
    return { ok: false, reason: '이을 영지가 남아 있지 않습니다' };
  }
  p.pendingSuccession = null;

  if (choice === 'reclaim') {
    if (s.hadRoyalMarriage) endInternalMarriage(p);
    p.authority = pct(p.authority + rules.reclaim.authority);
    for (const other of p.lords) {
      if (other.factionId !== dead.factionId) continue;
      other.loyalty = pct(other.loyalty + rules.reclaim.sameFactionLoyalty);
      remember(other, 'familyDisinherited');
    }
    state.log.push({ at: state.clockMinutes, text: `${dead.name}의 영지 ${estateIds.length}칸을 직할로 거두었습니다 — 왕권 +${rules.reclaim.authority}.`, kind: 'info' });
    return { ok: true, reason: null };
  }

  p.lordSeq += 1;
  const id = `lord-${p.lordSeq}`;
  const generation = dead.generation + 1;
  const heir: LordState = {
    id,
    heroId: `heir:${id}`,
    name: `${heroName(founderHeroId(dead.familyId))} 가문 ${generation}대`,
    familyId: dead.familyId,
    estateIds,
    troopCount: 0,
    loyalty: pct(rules.heirLoyalty),
    ambition: pct(dead.ambition + rules.heirAmbitionDelta),
    merit: rules.heirMerit,
    factionId: dead.factionId,
    marriageLink: null,
    hostageAtCapital: false,
    appointedAt: state.clockMinutes,
    memories: ['succeeded', 'purgeWitness'],
    isHeir: true,
    parentLordId: dead.lordId,
    generation,
  };
  const others = [...p.lords];
  p.lords.push(heir);
  let note = '';
  if (s.hadRoyalMarriage && marriage) {
    const turn = politicsTurnOf(state.clockMinutes);
    const shift = (delta: number) => {
      for (const other of others) other.loyalty = pct(other.loyalty + delta);
    };
    if (marriage === 'dissolve') {
      const m = rules.marriage.dissolve;
      endInternalMarriage(p);
      p.authority = pct(p.authority + m.authority);
      heir.loyalty = pct(heir.loyalty + m.heirLoyalty);
      shift(m.othersLoyalty);
      note = '(혼인 파기)';
    } else {
      heir.marriageLink = 'royal';
      if (marriage === 'keep') {
        const m = rules.marriage.keep;
        heir.noRebelUntilTurn = turn + m.noRebelTurns;
        heir.loyalty = pct(heir.loyalty + m.heirLoyalty);
        shift(m.othersLoyalty);
        note = '(혼인 유지)';
      } else {
        const m = rules.marriage.renegotiate;
        state.resources.coin -= m.coin;
        heir.noRebelUntilTurn = turn + m.noRebelTurns;
        heir.loyalty = pct(heir.loyalty + m.heirLoyalty);
        heir.ambition = pct(heir.ambition + m.heirAmbition);
        p.authority = pct(p.authority + m.authority);
        note = `(혼인 재협상 · 엽전 −${m.coin})`;
      }
    }
  }
  syncLordTroops(state);
  state.log.push({ at: state.clockMinutes, text: `${heir.name}이(가) 영지 ${estateIds.length}칸을 이었습니다${note}.`, kind: 'info' });
  return { ok: true, reason: null, lord: heir };
}

/** 가문 시조 영웅 id(`family-<heroId>`). */
export function founderHeroId(familyId: string): string {
  return familyId.replace(/^family-/, '');
}

/** 기본값(계승, 외척이면 혼인 유지)으로 확정한다. */
function confirmDefaultSuccession(state: GameState, s: PendingSuccession): void {
  const result = resolveSuccession(state, 'inherit', s.hadRoyalMarriage ? 'keep' : undefined);
  if (result.ok) state.log.push({ at: state.clockMinutes, text: `답이 없어 ${s.deadLord.name}의 상속을 기본값(가문 계승)으로 확정했습니다.`, kind: 'info' });
}

/** 기다리는 동안 영지를 모두 잃었다: 이을 것이 없어 끝난다. */
function dropSuccession(state: GameState, p: PoliticsState, s: PendingSuccession): void {
  p.pendingSuccession = null;
  if (s.hadRoyalMarriage) endInternalMarriage(p);
  state.log.push({ at: state.clockMinutes, text: `${s.deadLord.name}의 영지를 모두 잃어 상속이 없던 일이 되었습니다.`, kind: 'info' });
}

/** politicsTick 이 부른다: 잃은 영지를 빼고, 기한이 지났으면 기본값으로 확정한다. */
function successionTick(state: GameState, p: PoliticsState, turn: number): void {
  const s = p.pendingSuccession;
  if (!s) return;
  s.estateIds = s.estateIds.filter((i) => state.tiles[i]?.owner === state.playerId);
  if (s.estateIds.length === 0) dropSuccession(state, p, s);
  else if (turn >= s.expiresTurn) confirmDefaultSuccession(state, s);
}
