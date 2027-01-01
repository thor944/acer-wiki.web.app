import { specs } from '../spec';
import { neighbors } from './mapgen';
import {
  authoritySummary,
  ensurePolitics,
  lordDies,
  lordOfTile,
  lordPower,
  lordTroops,
  POLITICS_RULES,
  politicsTurnOf,
  purgeLord,
  purgeWitness,
  remember,
  resolveSuccession,
  returnAsRetainer,
  type AppointmentResult,
  type CivilWarState,
  type LordState,
  type MemoryTag,
  type PoliticsState,
  type RebellionStage,
  type RebellionState,
  type SuccessionChoice,
  type SuccessionMarriage,
} from './politics';
import type { Faction, GameState, HoldingState } from './types';

/**
 * 정치 3단계 — 반란 (아사달 연대기 전용 확장, 원작 《9만 에이커》에는 없음).
 * 기준: asadal_politics_diplomacy_spec.md · 수치는 `data/specs/politics.json` rebellion·remedies·autoDefense.
 *
 * 매 턴(외교 턴) 상태를 판정한다.
 *   1) 동요   — 반란 위험 ≥30% 또는 충성 45 미만 영주가 있으면. 세수 −10%.
 *   2) 파벌 요구 — 반란 위험 ≥45% 가 3턴 이어지면. [감세 수용 | 혼인 제안 | 거절]
 *   3) 거병 직전 — 반란 위험 ≥60% 또는 충성 20 미만 영주. 3턴 카운트다운(정략혼·숙위·하사·토벌로 해소).
 *   4) 내전   — 카운트다운이 끝나거나 왕권 ≤10. 주동 영주와 같은 파벌의 불충 영주 영지가 반란군 세력이 되어 수도로 진군.
 * 반란군 병력 = 넘어간 영지의 실제 주둔 병력 + 영지 칸 × 징집 + 인접 AI(우호도 ≤−20)의 비밀 지원. 늘어나지 않는다.
 * 패배: 수도 함락(ai.ts) / 왕권 0 이 5턴 / 이탈 영지 ≥60% 가 3턴.
 * 역전: 동맹 원군(기존 침공 지원), 사면·매수(반란 영주 복귀), 주동 영주 본거지 함락(영지 전체 회복).
 *
 * 난수는 쓰지 않는다(결정론).
 */

const R = () => POLITICS_RULES.rebellion;
const M = () => POLITICS_RULES.remedies;
const pct = (v: number) => Math.min(100, Math.max(0, Math.round(v * 100) / 100));

export function newRebellion(): RebellionState {
  return {
    stage: 'calm',
    highRiskTurns: 0,
    demand: null,
    demandCooldownUntil: 0,
    concessionUntil: 0,
    ultimatum: null,
    war: null,
    zeroAuthorityTurns: 0,
    secessionTurns: 0,
    seq: 0,
  };
}

export function ensureRebellion(p: PoliticsState): RebellionState {
  p.rebellion ??= newRebellion();
  return p.rebellion;
}

function turnOf(state: GameState): number {
  return politicsTurnOf(state.clockMinutes);
}

/** 이 영주가 반란에 가담할 수 있는가(숙위로 인질을 보냈거나 정략혼 보호 중이면 불가). */
export function canRebel(lord: LordState, turn: number): boolean {
  return !lord.hostageAtCapital && (lord.noRebelUntilTurn ?? 0) <= turn;
}

/** 반란 후보 = 가담할 수 있고 충성이 동요 기준(45) 미만인 영주, 권력 큰 순 → 충성 낮은 순 → id. */
export function rebelCandidates(state: GameState): LordState[] {
  const p = state.politics;
  if (!p) return [];
  const turn = turnOf(state);
  const below = R().unrest.loyaltyBelow;
  return p.lords
    .filter((l) => canRebel(l, turn) && l.loyalty < below)
    .map((l) => ({ l, power: lordPower(state, l).power }))
    .sort((a, b) => b.power - a.power || a.l.loyalty - b.l.loyalty || a.l.id.localeCompare(b.l.id))
    .map((e) => e.l);
}

function ultimatumTriggered(state: GameState, risk: number): boolean {
  const turn = turnOf(state);
  return risk >= R().ultimatum.riskPct || (state.politics?.lords ?? []).some((l) => canRebel(l, turn) && l.loyalty < R().ultimatum.loyaltyBelow);
}

/** 카운트다운 없이 지금 상태로 단계만 다시 정한다(조치 직후 배지 갱신용). */
export function refreshStage(state: GameState): RebellionStage {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const risk = authoritySummary(state).rebelRisk;
  calmUltimatum(state, r, risk);
  if (r.demand) r.demand.lordIds = r.demand.lordIds.filter((id) => p.lords.some((l) => l.id === id));
  if (r.demand && r.demand.lordIds.length === 0) r.demand = null;
  r.stage = stageNow(state, r, risk);
  return r.stage;
}

/** 해소 조치로 주동 영주가 빠졌거나(숙위·정략혼·숙청) 조건이 풀렸으면 카운트다운을 멈춘다. */
function calmUltimatum(state: GameState, r: RebellionState, risk: number): void {
  if (!r.ultimatum) return;
  const leader = state.politics?.lords.find((l) => l.id === r.ultimatum!.lordId);
  if (leader && canRebel(leader, turnOf(state)) && leader.loyalty < R().unrest.loyaltyBelow && ultimatumTriggered(state, risk)) return;
  r.ultimatum = null;
  state.log.push({ at: state.clockMinutes, text: '거병 위기가 가라앉았습니다.', kind: 'info' });
}

function stageNow(state: GameState, r: RebellionState, risk: number): RebellionStage {
  if (r.war) return 'civil_war';
  if (r.ultimatum) return 'ultimatum';
  if (r.demand) return 'demand';
  const restless = (state.politics?.lords ?? []).some((l) => l.loyalty < R().unrest.loyaltyBelow);
  return risk >= R().unrest.riskPct || restless ? 'unrest' : 'calm';
}

/* ── 턴 진행 ── */

/** advanceTime 이 politicsTick 다음에 부른다: 지난 턴마다(최대 maxTurnsPerTick) 반란 판정을 한 번씩 돌린다. */
export function rebellionTick(state: GameState): void {
  if (state.phase !== 'playing') return;
  const r = ensureRebellion(ensurePolitics(state));
  const turn = turnOf(state);
  const last = r.lastTurn ?? turn;
  r.lastTurn = turn;
  const from = Math.max(last + 1, turn - specs.diplomacy.game.maxTurnsPerTick + 1);
  for (let t = from; t <= turn && state.phase === 'playing'; t += 1) rebellionTurn(state, t);
  // 지도에서 반란군 땅을 다 되찾았으면 턴을 기다리지 않고 바로 진압으로 본다.
  settleCivilWar(state);
}

/** 반란군이 본거지나 땅을 모두 잃었으면 내전·토벌전을 바로 끝낸다(행군이 도착한 직후에도 부른다). */
export function settleCivilWar(state: GameState): void {
  const war = state.politics?.rebellion?.war;
  if (state.phase === 'playing' && war && warOver(state, war)) endCivilWar(state);
}

/** 반란 판정 1턴분. */
export function rebellionTurn(state: GameState, turn: number): void {
  if (state.phase !== 'playing') return;
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const rules = R();

  // 숙위: 인질을 보낸 영주마다 왕권 +1/턴
  const hostages = p.lords.filter((l) => l.hostageAtCapital).length;
  if (hostages > 0) p.authority = pct(p.authority + hostages * M().hostage.authorityPerTurn);

  if (r.war) {
    if (warOver(state, r.war)) endCivilWar(state);
    else {
      const seceded = secessionPct(state);
      r.secessionTurns = seceded >= rules.defeat.secessionPct ? r.secessionTurns + 1 : 0;
      if (r.secessionTurns >= rules.defeat.secessionTurns) {
        defeat(state, `영지 ${Math.round(seceded)}%가 ${rules.defeat.secessionTurns}턴 동안 돌아오지 않아 나라가 무너졌습니다.`);
        return;
      }
    }
  }

  r.zeroAuthorityTurns = p.authority <= 0 ? r.zeroAuthorityTurns + 1 : 0;
  if (r.zeroAuthorityTurns >= rules.defeat.dethroneTurns) {
    defeat(state, `왕권이 ${rules.defeat.dethroneTurns}턴 동안 바닥나 폐위되었습니다.`);
    return;
  }

  if (!r.war) {
    const risk = authoritySummary(state).rebelRisk;
    r.highRiskTurns = risk >= rules.demand.riskPct ? r.highRiskTurns + 1 : 0;
    const candidates = rebelCandidates(state);

    // 거병 직전: 조건이 풀렸으면 멈추고, 아니면 카운트다운 시작·만료
    calmUltimatum(state, r, risk);
    if (r.ultimatum && turn >= r.ultimatum.endsTurn) {
      const leader = p.lords.find((l) => l.id === r.ultimatum!.lordId);
      r.ultimatum = null;
      if (leader && canRebel(leader, turn)) startCivilWar(state, leader, false);
    } else if (!r.ultimatum && ultimatumTriggered(state, risk) && candidates.length > 0) {
      // 주동 영주: 충성 20 미만 영주가 있으면 그중 가장 불충한 영주, 아니면 권력이 가장 큰 불만 영주
      const desperate = candidates.filter((l) => l.loyalty < rules.ultimatum.loyaltyBelow).sort((a, b) => a.loyalty - b.loyalty || a.id.localeCompare(b.id));
      const leader = desperate[0] ?? candidates[0];
      r.ultimatum = { lordId: leader.id, endsTurn: turn + rules.ultimatum.countdownTurns };
      state.log.push({
        at: state.clockMinutes,
        text: `${leader.name}이(가) 거병을 준비합니다 — ${rules.ultimatum.countdownTurns}턴 안에 정략혼·숙위·하사·토벌로 막으세요.`,
        kind: 'invasion',
      });
    }

    // 왕권이 바닥나면 카운트다운 없이 내전
    if (!r.war && p.authority <= rules.civilWar.authorityAtMost) {
      const leader = rebelCandidates(state)[0];
      if (leader) startCivilWar(state, leader, false);
    }

    // 파벌 요구
    if (!r.war && !r.demand && r.highRiskTurns >= rules.demand.sustainTurns && turn >= r.demandCooldownUntil) {
      const lords = rebelCandidates(state);
      if (lords.length > 0) {
        const causes = [...new Set(lords.flatMap((l) => l.memories ?? []))] as MemoryTag[];
        r.demand = { lordIds: lords.map((l) => l.id), turn, causes };
        state.log.push({ at: state.clockMinutes, text: `불만 영주 ${lords.length}명이 파벌을 이루어 요구를 올렸습니다.`, kind: 'invasion' });
      }
    }
  }
  r.stage = stageNow(state, r, authoritySummary(state).rebelRisk);
}

function defeat(state: GameState, text: string): void {
  state.phase = 'defeat';
  state.log.push({ at: state.clockMinutes, text, kind: 'error' });
}

/* ── 파벌 요구 ── */

export type DemandChoice = 'concede' | 'marry' | 'refuse';

export function answerDemand(state: GameState, choice: DemandChoice): AppointmentResult {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const d = r.demand;
  if (!d) return { ok: false, reason: '파벌 요구가 없습니다' };
  const rules = R().demand;
  const lords = p.lords.filter((l) => d.lordIds.includes(l.id));
  const turn = turnOf(state);
  if (choice === 'marry') {
    const target = lords.sort((a, b) => lordPower(state, b).power - lordPower(state, a).power)[0];
    if (!target) return { ok: false, reason: '혼인할 영주가 없습니다' };
    const res = arrangeMarriage(state, target.id);
    if (!res.ok) return res;
  } else if (choice === 'concede') {
    r.concessionUntil = turn + rules.concede.turns;
    for (const l of lords) {
      l.loyalty = pct(l.loyalty + rules.concede.loyalty);
      remember(l, 'demandConceded');
    }
    state.log.push({ at: state.clockMinutes, text: `파벌 요구를 받아들여 ${rules.concede.turns}턴 동안 세금을 낮춥니다.`, kind: 'info' });
  } else {
    for (const l of lords) {
      l.loyalty = pct(l.loyalty + rules.refuse.loyalty);
      remember(l, 'demandRefused');
    }
    p.authority = pct(p.authority + rules.refuse.authority);
    state.log.push({ at: state.clockMinutes, text: '파벌 요구를 거절했습니다.', kind: 'info' });
  }
  r.demand = null;
  r.highRiskTurns = 0;
  r.demandCooldownUntil = turn + rules.cooldownTurns;
  refreshStage(state);
  return { ok: true, reason: null };
}

/* ── 해소 수단: 하사 · 정략혼 · 숙위 · 토벌 ── */

function lordById(state: GameState, lordId: string): LordState | null {
  return state.politics?.lords.find((l) => l.id === lordId) ?? null;
}

export function canGrant(state: GameState, lordId: string): AppointmentResult {
  if (!lordById(state, lordId)) return { ok: false, reason: '없는 영주입니다' };
  if (state.resources.coin < M().grant.coin) return { ok: false, reason: `엽전 ${M().grant.coin}이 필요합니다` };
  return { ok: true, reason: null };
}

/** 하사: 엽전을 내려 충성을 올린다. */
export function grantLord(state: GameState, lordId: string): AppointmentResult {
  const check = canGrant(state, lordId);
  if (!check.ok) return check;
  const lord = lordById(state, lordId)!;
  state.resources.coin -= M().grant.coin;
  lord.loyalty = pct(lord.loyalty + M().grant.loyalty);
  remember(lord, 'granted');
  state.log.push({ at: state.clockMinutes, text: `${lord.name}에게 엽전 ${M().grant.coin}을 하사했습니다.`, kind: 'info' });
  refreshStage(state);
  return { ok: true, reason: null };
}

export function canMarry(state: GameState, lordId: string): AppointmentResult {
  const lord = lordById(state, lordId);
  if (!lord) return { ok: false, reason: '없는 영주입니다' };
  if (lord.marriageLink) return { ok: false, reason: '이미 혼인한 영주입니다' };
  if (lordPower(state, lord).power < M().marriage.minPower) return { ok: false, reason: `권력 ${M().marriage.minPower} 이상인 영주만 정략혼할 수 있습니다` };
  return { ok: true, reason: null };
}

/** 내부 정략혼: 충성 +35·야망 −15·왕권 +6, 15턴 반란 금지. 외척이 되어 권력 +15, 다른 영주 충성 −5. */
export function arrangeMarriage(state: GameState, lordId: string): AppointmentResult {
  const check = canMarry(state, lordId);
  if (!check.ok) return check;
  const p = ensurePolitics(state);
  const m = M().marriage;
  const lord = lordById(state, lordId)!;
  lord.marriageLink = 'royal';
  lord.loyalty = pct(lord.loyalty + m.loyalty);
  lord.ambition = pct(lord.ambition + m.ambition);
  lord.noRebelUntilTurn = turnOf(state) + m.noRebelTurns;
  remember(lord, 'married');
  p.internalMarriages = (p.internalMarriages ?? 0) + 1;
  p.authority = pct(p.authority + m.authority);
  for (const other of p.lords) if (other.id !== lord.id) other.loyalty = pct(other.loyalty + m.othersLoyalty);
  state.log.push({ at: state.clockMinutes, text: `왕실과 ${lord.name} 가문이 정략혼을 맺었습니다.`, kind: 'info' });
  refreshStage(state);
  return { ok: true, reason: null };
}

export function canTakeHostage(state: GameState, lordId: string): AppointmentResult {
  const lord = lordById(state, lordId);
  if (!lord) return { ok: false, reason: '없는 영주입니다' };
  if (lord.hostageAtCapital) return { ok: false, reason: '이미 숙위를 보낸 영주입니다' };
  const h = M().hostage;
  if ((state.politics?.authority ?? 0) < h.minAuthority && lord.loyalty < h.minLoyalty) {
    return { ok: false, reason: `왕권 ${h.minAuthority} 이상이거나 충성 ${h.minLoyalty} 이상이어야 합니다` };
  }
  return { ok: true, reason: null };
}

/** 중앙 숙위(내부 인질): 그 영주는 반란할 수 없고 매 턴 왕권 +1. 다른 영주 충성 −3. */
export function takeHostage(state: GameState, lordId: string): AppointmentResult {
  const check = canTakeHostage(state, lordId);
  if (!check.ok) return check;
  const p = ensurePolitics(state);
  const lord = lordById(state, lordId)!;
  lord.hostageAtCapital = true;
  remember(lord, 'hostage');
  for (const other of p.lords) if (other.id !== lord.id) other.loyalty = pct(other.loyalty + M().hostage.othersLoyalty);
  state.log.push({ at: state.clockMinutes, text: `${lord.name}이(가) 자식을 도성에 숙위로 보냈습니다.`, kind: 'info' });
  refreshStage(state);
  return { ok: true, reason: null };
}

/**
 * 토벌: 영지에 병력이 없으면 바로 숙청(2단계 purgeLord). 병력이 있으면 영주가 맞서 토벌전(그 영주 혼자 일으킨 내전)이
 * 시작된다 — 지도에서 영지를 되찾거나 본거지를 함락하면 진압(왕권 +10).
 */
export function suppressLord(state: GameState, lordId: string): AppointmentResult {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const lord = lordById(state, lordId);
  if (!lord) return { ok: false, reason: '없는 영주입니다' };
  if (r.war) return { ok: false, reason: '내전 중에는 토벌을 명할 수 없습니다' };
  if (p.regent?.lordId === lordId) return { ok: false, reason: `권신은 토벌할 수 없습니다(왕권 ${POLITICS_RULES.regent.dismissAtAuthority} 이상이면 물러납니다)` };
  if (lordTroops(state, lord) <= 0) {
    const res = purgeLord(state, lordId);
    refreshStage(state);
    return res;
  }
  purgeWitness(state, lord.id);
  const war = startCivilWar(state, lord, true);
  return war ? { ok: true, reason: null } : { ok: false, reason: '토벌할 영지가 없습니다' };
}

/* ── 내전 ── */

function rebelFaction(state: GameState, war: CivilWarState | null | undefined): Faction | null {
  return war ? state.factions.find((f) => f.id === war.factionId) ?? null : null;
}

function rebelTileCount(state: GameState, factionId: string): number {
  let n = 0;
  for (const t of state.tiles) if (t.owner === factionId) n += 1;
  return n;
}

/**
 * 이탈 영지 %: 반란군 땅 / (직할 + 충성 영주 영지 + 반란군 땅) — 기획서 5절 "전체 영지의 60%".
 * 직할(본성·거점 포함)과 충성 영주 영지 = 지금 내 땅 전체.
 */
export function secessionPct(state: GameState): number {
  const war = state.politics?.rebellion?.war;
  if (!war) return 0;
  const rebel = rebelTileCount(state, war.factionId);
  let mine = 0;
  for (const t of state.tiles) if (t.owner === state.playerId) mine += 1;
  return Math.round((rebel / Math.max(1, rebel + mine)) * 10000) / 100;
}

function warOver(state: GameState, war: CivilWarState): boolean {
  const faction = rebelFaction(state, war);
  if (!faction) return true;
  return rebelTileCount(state, faction.id) === 0 || state.tiles[faction.capital]?.owner !== faction.id;
}

/**
 * 내전 시작: 주동 영주(+같은 파벌의 불충 영주) 영지가 반란군 세력이 된다.
 * 넘어간 외부 영토의 건물은 보관하고(되찾으면 돌려준다) 주둔 병력은 반란군 병력이 된다.
 */
export function startCivilWar(state: GameState, ringleader: LordState, suppression: boolean): CivilWarState | null {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  if (r.war) return null;
  const turn = turnOf(state);
  const rules = R().civilWar;
  const followers = suppression
    ? []
    : p.lords.filter(
        (l) => l.id !== ringleader.id && canRebel(l, turn) && l.loyalty < R().unrest.loyaltyBelow && l.factionId === ringleader.factionId,
      );
  const rebels = [ringleader, ...followers];
  const capitalIdx = state.factions.find((f) => f.id === state.playerId)?.capital ?? -1;
  const owned = (i: number) => state.tiles[i]?.owner === state.playerId && i !== capitalIdx;
  const tiles = [...new Set(rebels.flatMap((l) => l.estateIds).filter(owned))].sort((a, b) => a - b);
  r.ultimatum = null;
  r.demand = null;
  if (tiles.length === 0) {
    // 땅이 없는 주동 영주는 거병하지 못하고 떠난다.
    p.lords = p.lords.filter((l) => l.id !== ringleader.id);
    returnAsRetainer(state, ringleader, 'rebelled');
    state.log.push({ at: state.clockMinutes, text: `${ringleader.name}이(가) 거병하지 못하고 영주 자리에서 물러났습니다.`, kind: 'info' });
    r.stage = stageNow(state, r, authoritySummary(state).rebelRisk);
    return null;
  }
  const tileSet = new Set(tiles);
  const holdings = (state.holdings ?? []).filter((h) => tileSet.has(h.index));
  const garrison = holdings.reduce((n, h) => n + h.garrison.reduce((m, s) => m + Math.max(0, s.count), 0), 0);
  const levy = Math.round(tiles.length * rules.levyPerTile);
  const seized: HoldingState[] = holdings.map((h) => ({ index: h.index, buildings: h.buildings.map((b) => ({ ...b, buildEndsAt: null })), garrison: [] }));
  state.holdings = (state.holdings ?? []).filter((h) => !tileSet.has(h.index));
  const holdingSet = new Set(holdings.map((h) => h.index));
  const capital =
    ringleader.estateIds.find((i) => tileSet.has(i) && holdingSet.has(i)) ?? ringleader.estateIds.find((i) => tileSet.has(i)) ?? tiles[0];

  r.seq += 1;
  const id = `rebels-${r.seq}`;
  const support = secretSupport(state, tileSet, id);
  const faction: Faction = {
    id,
    name: `${ringleader.name}의 반란군`,
    kind: 'ai',
    size: 'medium',
    capital,
    aggression: 1,
    growthPerHour: 0,
    hpMul: 1,
    atkMul: 1,
    color: rules.color,
    troops: garrison + levy + support,
    food: 0,
    truceUntil: 0,
    nextInvasionAt: state.clockMinutes,
    nextSkirmishAt: Number.MAX_SAFE_INTEGER,
    leaderId: null,
    eliminatedAt: null,
    rebel: true,
    outposts: [],
  };
  state.factions.push(faction);
  for (const i of tiles) {
    const tile = state.tiles[i];
    tile.owner = id;
    tile.beast = null;
    tile.protectionUntil = 0;
  }
  const estatesAtStart = p.lords.reduce((n, l) => n + l.estateIds.length, 0);
  const rebelIds = new Set(rebels.map((l) => l.id));
  p.lords = p.lords.filter((l) => !rebelIds.has(l.id));
  for (const l of rebels) remember(l, 'rebelled');
  if (p.pending && rebels.some((l) => l.heroId === p.pending!.heroId)) p.pending = null;
  r.war = { factionId: id, ringleaderId: ringleader.id, lords: rebels, estatesAtStart, seized, startedTurn: turn, suppression };
  r.secessionTurns = 0;
  r.stage = 'civil_war';
  state.log.push({
    at: state.clockMinutes,
    text: suppression
      ? `토벌전: ${ringleader.name}이(가) 영지 ${tiles.length}칸의 병력 ${faction.troops}기로 맞섭니다.`
      : `내전! ${ringleader.name} 등 영주 ${rebels.length}명이 영지 ${tiles.length}칸을 들고 일어나 병력 ${faction.troops}기로 수도를 향합니다.`,
    kind: 'invasion',
  });
  return r.war;
}

/** 반란군 영지와 맞닿은 AI 가 나와 사이가 나쁘면(우호도 ≤−20) 병력 일부를 몰래 보낸다. */
function secretSupport(state: GameState, rebelTiles: Set<number>, rebelId: string): number {
  const rule = R().civilWar.secretSupport;
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const touching = new Set<string>();
  for (const i of rebelTiles) {
    for (const nb of neighbors(i, width, height)) {
      const owner = state.tiles[nb]?.owner;
      if (owner && owner !== state.playerId && owner !== rebelId) touching.add(owner);
    }
  }
  let total = 0;
  for (const f of state.factions) {
    if (f.kind !== 'ai' || f.rebel || f.eliminatedAt || !touching.has(f.id)) continue;
    const rel = state.diplomacy?.relations?.[f.id]?.relation;
    if (typeof rel !== 'number' || rel > rule.relationAtMost) continue;
    const sent = Math.floor(f.troops * rule.troopShare);
    if (sent < 1) continue;
    f.troops -= sent;
    total += sent;
    state.log.push({ at: state.clockMinutes, text: `${f.name}이(가) 반란군에 병력 ${sent}기를 몰래 보냈다는 소문이 돕니다.`, kind: 'invasion' });
  }
  return total;
}

/** 보관해 둔 외부 영토 건물을 되찾은 칸에 돌려준다(주둔은 비어 있다). */
function restoreSeized(state: GameState, war: CivilWarState, only?: Set<number>): void {
  const existing = new Set((state.holdings ?? []).map((h) => h.index));
  const keep: HoldingState[] = [];
  for (const h of war.seized) {
    const back = state.tiles[h.index]?.owner === state.playerId && !existing.has(h.index) && (!only || only.has(h.index));
    if (back) state.holdings.push({ index: h.index, buildings: h.buildings.map((b) => ({ ...b })), garrison: [] });
    else keep.push(h);
  }
  war.seized = keep;
}

/** 반란군이 땅을 모두 잃거나 본거지를 잃으면 진압: 남은 반란 영지는 돌아오고, 주동 영주는 사망하며(상속 재확인), 따르던 영주는 반역파 신하가 된다. */
export function endCivilWar(state: GameState): void {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const war = r.war;
  if (!war) return;
  const faction = rebelFaction(state, war);
  let recovered = 0;
  if (faction) {
    for (const t of state.tiles) {
      if (t.owner !== faction.id) continue;
      t.owner = state.playerId;
      recovered += 1;
    }
    faction.troops = 0;
    faction.eliminatedAt = state.clockMinutes;
    state.invasion.threats = state.invasion.threats.filter((th) => th.factionId !== faction.id);
  }
  restoreSeized(state, war);
  for (const lord of war.lords) if (lord.id !== war.ringleaderId) returnAsRetainer(state, lord, 'purged');
  p.authority = pct(p.authority + POLITICS_RULES.purge.authority);
  r.war = null;
  r.secessionTurns = 0;
  r.highRiskTurns = 0;
  state.log.push({
    at: state.clockMinutes,
    text: `${faction?.name ?? '반란군'}을(를) 진압했습니다${recovered > 0 ? ` — 영지 ${recovered}칸이 돌아왔습니다` : ''}. 왕권 +${POLITICS_RULES.purge.authority}.`,
    kind: 'capture',
  });
  const ringleader = war.lords.find((l) => l.id === war.ringleaderId);
  if (ringleader) lordDies(state, ringleader, war.suppression ? 'suppression' : 'civil_war');
  r.stage = stageNow(state, r, authoritySummary(state).rebelRisk);
}

/** 상속 재확인에 답하고 반란 단계를 다시 정한다. */
export function answerSuccession(state: GameState, choice: SuccessionChoice, marriage?: SuccessionMarriage): AppointmentResult {
  const result = resolveSuccession(state, choice, marriage);
  if (result.ok) refreshStage(state);
  return result;
}

export type PardonVia = 'amnesty' | 'bribe';

export function canPardon(state: GameState, lordId: string, via: PardonVia): AppointmentResult {
  const war = state.politics?.rebellion?.war;
  if (!war) return { ok: false, reason: '내전 중이 아닙니다' };
  const lord = war.lords.find((l) => l.id === lordId);
  if (!lord) return { ok: false, reason: '반란 영주가 아닙니다' };
  if (lord.id === war.ringleaderId) return { ok: false, reason: '주동 영주는 사면할 수 없습니다' };
  const faction = rebelFaction(state, war);
  if (faction && lord.estateIds.includes(faction.capital)) return { ok: false, reason: '반란군 본거지를 가진 영주입니다' };
  const rules = R();
  if (via === 'amnesty' && (state.politics?.authority ?? 0) < rules.amnesty.authority) return { ok: false, reason: `왕권 ${rules.amnesty.authority}이 필요합니다` };
  if (via === 'bribe' && state.resources.coin < rules.bribe.coin) return { ok: false, reason: `엽전 ${rules.bribe.coin}이 필요합니다` };
  return { ok: true, reason: null };
}

/** 사면(왕권을 쓴다)·매수(엽전을 쓴다): 반란 영주가 충성 50으로 돌아오고, 그 영지와 몫의 병력이 반란군에서 빠진다. */
export function pardonRebel(state: GameState, lordId: string, via: PardonVia): AppointmentResult {
  const check = canPardon(state, lordId, via);
  if (!check.ok) return check;
  const p = ensurePolitics(state);
  const war = p.rebellion!.war!;
  const rules = R();
  const lord = war.lords.find((l) => l.id === lordId)!;
  const faction = rebelFaction(state, war);
  if (via === 'amnesty') p.authority = pct(p.authority - rules.amnesty.authority);
  else state.resources.coin -= rules.bribe.coin;
  const mine = new Set(lord.estateIds.filter((i) => faction && state.tiles[i]?.owner === faction.id));
  if (faction) {
    const before = rebelTileCount(state, faction.id);
    faction.troops = Math.max(0, Math.round(faction.troops * (1 - mine.size / Math.max(1, before))));
    for (const i of mine) {
      state.tiles[i].owner = state.playerId;
      state.tiles[i].protectionUntil = 0;
    }
  }
  restoreSeized(state, war, mine);
  lord.estateIds = [...mine].sort((a, b) => a - b);
  lord.loyalty = pct(Math.max(lord.loyalty, via === 'amnesty' ? rules.amnesty.loyalty : rules.bribe.loyalty));
  remember(lord, 'pardoned');
  war.lords = war.lords.filter((l) => l.id !== lord.id);
  p.lords.push(lord);
  state.log.push({
    at: state.clockMinutes,
    text: `${lord.name}을(를) ${via === 'amnesty' ? '사면' : '매수'}해 영지 ${mine.size}칸과 함께 돌아오게 했습니다.`,
    kind: 'info',
  });
  if (warOver(state, war)) endCivilWar(state);
  return { ok: true, reason: null };
}

/** 반란군 세력(내전 중이 아니면 null). ai.ts 가 진군 대상을 정할 때 쓴다. */
export function isRebelFaction(faction: Pick<Faction, 'rebel'> | null | undefined): boolean {
  return !!faction?.rebel;
}

/* ── 영주 자동 수비 ── */

/**
 * 침공받은 칸이 충성(45 이상) 영주의 영지면, 영주가 징집병을 보탠다:
 * min(최대, 영지 칸 × levyPerTile). 충성이 낮은 영주는 나서지 않는다.
 */
export function lordLevy(state: GameState, tileIndex: number): { lord: LordState; count: number } | null {
  const lord = lordOfTile(state, tileIndex);
  if (!lord) return null;
  const a = POLITICS_RULES.autoDefense;
  if (lord.loyalty < a.minLoyalty) return null;
  const count = Math.min(a.maxLevy, Math.round(lord.estateIds.length * a.levyPerTile));
  return count > 0 ? { lord, count } : null;
}

/** 영주 수비군이 지켜 냈으면 영주 충성이 조금 오른다. */
export function lordDefended(lord: LordState): void {
  lord.loyalty = pct(lord.loyalty + POLITICS_RULES.autoDefense.loyaltyOnDefend);
}
