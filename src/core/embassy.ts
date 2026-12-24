import { specs } from '../spec';
import {
  applyCoalition,
  checkCoalitionThreat,
  checkSoleVictory,
  createDiplomacyState,
  createRelation,
  diplomacyPolicyModifiers,
  dissolveAlliance,
  enterFinalRivalry,
  getReinforcementChance,
  isAttackForbidden,
  maxPlayerAlliances,
  onPlayerAttack,
  PERSONALITIES,
  playerAllies,
  proposeAlliance,
  proposeNonAggression,
  proposeTreaty,
  sendGift,
  tickDiplomacyTurn,
  allyMarchSpeedMul,
  assignPersonality,
  type DiplomacyState,
  type FactionRelation,
  type GiftResource,
  type HostageRank,
  type ProposalResult,
  type RefuseReason,
  type TreatyKind,
} from './diplomacy';
import { activePolicyIds, buildingLevel, canPay, pay, type ActionResult } from './management';
import { hashSeed, mulberry32 } from './rng';
import { neighbors } from './mapgen';
import type { Faction, GameState, PendingInvasion } from './types';
import { econPrice } from './economy';
import { onTreatyBetrayed, onTreatyDissolved, onTreatySigned, treatyCheck } from './marriage';

/**
 * 예조(건물 id `embassy`)와 외교 코어(`diplomacy.ts`)를 게임 상태에 잇는다.
 *
 * - 예조 Lv.0 이면 선물·불가침·동맹·조약 제안을 할 수 없다.
 * - 동맹 수 상한 = 예조 레벨표(diplomacy.json embassy.allianceSlotsByLevel: 1/5/10레벨 1/2/3곳) + 합종연횡 추가 칸.
 * - 혼인·인질 동맹은 예조 Lv.treatyLevel(10)부터.
 * - 외교 턴 = 게임 turnMinutes(60)분. advanceTime 끝에 `diplomacyTick` 이 소문·오명·신뢰 회복·견제 연합·최후 경쟁을 처리한다.
 * - 플레이어 공격(`attackTile`)은 `onPlayerAttackFaction` 으로 우호도·배신·소문에 반영된다.
 * - 동맹·불가침 세력은 플레이어를 침공하지 않고, 내 영지가 침공당하면 동맹이 확률로 지원군을 보낸다.
 */

const DIP = () => specs.diplomacy;

export const EMBASSY_ID = 'embassy';

const REFUSE_TEXT: Record<RefuseReason, string> = {
  unknown_faction: '외교할 수 없는 세력입니다',
  trust_too_low: '신의도가 낮아 거절당했습니다',
  relation_too_low: '우호도가 부족합니다',
  alliance_limit: '동맹 수가 가득 찼습니다(예조 레벨을 올리세요)',
  not_allied: '먼저 동맹을 맺어야 합니다',
  already: '이미 맺은 상태입니다',
};

export function refuseText(reason: RefuseReason): string {
  return REFUSE_TEXT[reason];
}

/* ── 시간 ── */

export function diplomacyTurnOf(clockMinutes: number): number {
  return Math.floor(Math.max(0, clockMinutes) / DIP().game.turnMinutes);
}

export function dayKeyOf(clockMinutes: number): string {
  return `d${Math.floor(Math.max(0, clockMinutes) / DIP().game.dayMinutes)}`;
}

/* ── 예조 레벨 ── */

export function embassyLevel(state: GameState): number {
  return buildingLevel(state, EMBASSY_ID);
}

/** 예조 레벨표의 동맹 수(레벨 0 = 0곳). */
export function allianceSlotsForLevel(level: number): number {
  let slots = 0;
  for (const [lv, n] of Object.entries(DIP().embassy.allianceSlotsByLevel)) {
    if (level >= Number(lv)) slots = Math.max(slots, n);
  }
  return slots;
}

/** 지금 맺을 수 있는 동맹 수(예조 레벨표 + 합종연횡). 예조가 없으면 0. */
export function allianceSlots(state: GameState): number {
  const level = embassyLevel(state);
  if (level < 1) return 0;
  return maxPlayerAlliances(ensureDiplomacy(state).modifiers ?? {}, allianceSlotsForLevel(level));
}

export function treatyUnlocked(state: GameState): boolean {
  return embassyLevel(state) >= DIP().embassy.treatyLevel;
}

/* ── 상태 ── */

function aiFactions(state: GameState): Faction[] {
  // 반란군(정치 3단계)은 외교 상대가 아니다.
  return (state.factions ?? []).filter((f) => f.kind === 'ai' && !f.rebel);
}

/** 외교 상태가 없으면 만든다(새 대전·예전 v7 세이브). 반포한 외교 정책 보정도 맞춘다. */
export function ensureDiplomacy(state: GameState): DiplomacyState {
  if (!state.diplomacy) {
    state.diplomacy = {
      ...createDiplomacyState(
        state.playerId,
        aiFactions(state).map((f) => ({ id: f.id })),
        state.seed,
      ),
      lastTurn: diplomacyTurnOf(state.clockMinutes),
    };
  }
  state.diplomacy.modifiers = diplomacyPolicyModifiers(activePolicyIds(state));
  return state.diplomacy;
}

/** 세이브 값 정리: 빠진 필드를 채우고, 모르는 세력은 버리고, 새 AI 세력은 기본 관계로 넣는다. */
export function normalizeDiplomacy(state: GameState): DiplomacyState {
  const raw = state.diplomacy as Partial<DiplomacyState> | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.relations !== 'object' || raw.relations === null) {
    state.diplomacy = undefined;
    return ensureDiplomacy(state);
  }
  const relations: Record<string, FactionRelation> = {};
  for (const f of aiFactions(state)) {
    const r = (raw.relations as Record<string, Partial<FactionRelation>>)[f.id];
    const base = createRelation(f.id, assignPersonality(f.id, state.seed));
    if (!r || typeof r !== 'object') {
      relations[f.id] = base;
      continue;
    }
    relations[f.id] = {
      ...base,
      personality: PERSONALITIES.includes(r.personality as never) ? (r.personality as FactionRelation['personality']) : base.personality,
      relation: typeof r.relation === 'number' ? r.relation : base.relation,
      trust: typeof r.trust === 'number' ? r.trust : base.trust,
      allied: r.allied === true,
      nonAggressionUntil: typeof r.nonAggressionUntil === 'number' ? r.nonAggressionUntil : 0,
      treaty: r.treaty && typeof r.treaty === 'object' ? r.treaty : null,
      lastGiftDay: typeof r.lastGiftDay === 'string' ? r.lastGiftDay : null,
    };
  }
  state.diplomacy = {
    playerId: state.playerId,
    relations,
    betrayalCount: typeof raw.betrayalCount === 'number' ? raw.betrayalCount : 0,
    disgraceTurns: typeof raw.disgraceTurns === 'number' ? raw.disgraceTurns : 0,
    rumorQueue: Array.isArray(raw.rumorQueue) ? raw.rumorQueue.filter((q) => q && relations[q.factionId]) : [],
    aiRelations: raw.aiRelations && typeof raw.aiRelations === 'object' ? raw.aiRelations : {},
    aiAlliances: raw.aiAlliances && typeof raw.aiAlliances === 'object' ? raw.aiAlliances : {},
    coalition: raw.coalition ?? null,
    finalRivalry: raw.finalRivalry === true,
    lastTurn: typeof raw.lastTurn === 'number' ? raw.lastTurn : diplomacyTurnOf(state.clockMinutes),
  };
  return ensureDiplomacy(state);
}

export function relationOf(state: GameState, factionId: string): FactionRelation | null {
  return ensureDiplomacy(state).relations[factionId] ?? null;
}

export function isPlayerAlly(state: GameState, factionId: string | null | undefined): boolean {
  return !!factionId && relationOf(state, factionId)?.allied === true;
}

/** 이 AI 세력이 지금 플레이어를 공격할 수 있는가(동맹·불가침이면 불가). */
export function aiMayAttackPlayer(state: GameState, factionId: string): boolean {
  const rel = relationOf(state, factionId);
  return !rel || !isAttackForbidden(rel, state.clockMinutes);
}

/* ── 예조 행동 ── */

function liveFaction(state: GameState, factionId: string): Faction | null {
  const f = aiFactions(state).find((x) => x.id === factionId);
  return f && !f.eliminatedAt ? f : null;
}

function embassyGate(state: GameState, factionId: string): ActionResult | null {
  if (embassyLevel(state) < 1) return { ok: false, reason: '예조를 먼저 지어야 합니다' };
  if (!liveFaction(state, factionId)) return { ok: false, reason: '외교할 수 없는 세력입니다' };
  return null;
}

function applyProposal(state: GameState, result: ProposalResult, okText: string): ActionResult {
  if (!result.accepted) return { ok: false, reason: refuseText(result.reason) };
  state.diplomacy = result.state;
  state.log.push({ at: state.clockMinutes, text: okText, kind: 'info' });
  return { ok: true, reason: null };
}

function cancelThreatsFrom(state: GameState, factionId: string): void {
  state.invasion.threats = state.invasion.threats.filter((t) => t.factionId !== factionId);
}

function factionName(state: GameState, id: string): string {
  return state.factions.find((f) => f.id === id)?.name ?? id;
}

export const GIFT_RESOURCES: readonly GiftResource[] = ['food', 'wood', 'stone'];

/** 선물: 식량·목재·석재 giftCost 만큼. 같은 세력에는 하루 1회만 효과가 있으므로 두 번째는 막는다. */
export function canGift(state: GameState, factionId: string, resource: GiftResource): ActionResult {
  const gate = embassyGate(state, factionId);
  if (gate) return gate;
  if (!GIFT_RESOURCES.includes(resource)) return { ok: false, reason: '선물할 수 없는 자원입니다' };
  if (relationOf(state, factionId)?.lastGiftDay === dayKeyOf(state.clockMinutes)) {
    return { ok: false, reason: '오늘은 이미 선물했습니다' };
  }
  if (!canPay(state, { [resource]: econPrice(DIP().rules.giftCost) })) return { ok: false, reason: '자원이 부족합니다' };
  return { ok: true, reason: null };
}

export function giftToFaction(state: GameState, factionId: string, resource: GiftResource): ActionResult {
  const check = canGift(state, factionId, resource);
  if (!check.ok) return check;
  const result = sendGift(ensureDiplomacy(state), factionId, resource, dayKeyOf(state.clockMinutes));
  pay(state, { [resource]: result.cost });
  const faction = liveFaction(state, factionId);
  if (faction && resource === 'food') faction.food += result.cost;
  state.diplomacy = result.state;
  state.log.push({
    at: state.clockMinutes,
    text: `${factionName(state, factionId)}에 선물을 보냈습니다 — 우호도 +${result.gained}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

export function proposePactTo(state: GameState, factionId: string): ActionResult {
  const gate = embassyGate(state, factionId);
  if (gate) return gate;
  const res = applyProposal(
    state,
    proposeNonAggression(ensureDiplomacy(state), factionId, state.clockMinutes),
    `${factionName(state, factionId)}과(와) 불가침 조약을 맺었습니다(24시간).`,
  );
  if (res.ok) cancelThreatsFrom(state, factionId);
  return res;
}

export function proposeAllianceTo(state: GameState, factionId: string): ActionResult {
  const gate = embassyGate(state, factionId);
  if (gate) return gate;
  const d = ensureDiplomacy(state);
  const res = applyProposal(
    state,
    proposeAlliance(d, factionId, allianceSlotsForLevel(embassyLevel(state))),
    `${factionName(state, factionId)}과(와) 동맹을 맺었습니다.`,
  );
  if (res.ok) cancelThreatsFrom(state, factionId);
  return res;
}

export function proposeTreatyTo(
  state: GameState,
  factionId: string,
  kind: TreatyKind,
  hostageRank: HostageRank = 'branch',
): ActionResult {
  const gate = embassyGate(state, factionId);
  if (gate) return gate;
  if (!treatyUnlocked(state)) return { ok: false, reason: `예조 Lv.${DIP().embassy.treatyLevel}부터 맺을 수 있습니다` };
  const label = kind === 'marriage' ? '혼인 동맹' : `인질 동맹(${hostageRank === 'heir' ? '적장자' : '방계'})`;
  const proposal = proposeTreaty(ensureDiplomacy(state), factionId, kind, hostageRank);
  // 정치 4단계 조건(우호도·신뢰·오명·엽전·전력비·원한)은 외교 코어 조건을 통과한 뒤에 본다.
  if (proposal.accepted) {
    const check = treatyCheck(state, factionId, kind);
    if (!check.ok) return check;
  }
  const res = applyProposal(state, proposal, `${factionName(state, factionId)}과(와) ${label}을 맺었습니다.`);
  if (res.ok) onTreatySigned(state, factionId, kind);
  return res;
}

export function dissolveAllianceWith(state: GameState, factionId: string): ActionResult {
  if (!isPlayerAlly(state, factionId)) return { ok: false, reason: refuseText('not_allied') };
  // 혼인·인질 조약도 함께 끝난다(파혼·인질 조약 파기 대가)
  onTreatyDissolved(state, factionId);
  state.diplomacy = dissolveAlliance(ensureDiplomacy(state), factionId);
  state.log.push({ at: state.clockMinutes, text: `${factionName(state, factionId)}과(와) 동맹을 풀었습니다.`, kind: 'info' });
  return { ok: true, reason: null };
}

/* ── 공격·침공 연결 ── */

/** 그 세력의 영지와 맞닿은 다른 세력 id(소문 1턴 대상). */
export function factionNeighbors(state: GameState, factionId: string): string[] {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const out = new Set<string>();
  state.tiles.forEach((tile, index) => {
    if (tile.owner !== factionId) return;
    for (const nb of neighbors(index, width, height)) {
      const owner = state.tiles[nb]?.owner;
      if (owner && owner !== factionId && owner !== state.playerId) out.add(owner);
    }
  });
  return [...out].sort();
}

/** 명분: 그 세력이 최근 casusBelliMinutes 안에 내 영지를 침공했거나, 지금 침공군을 보내 놓았다. */
export function hasCasusBelli(state: GameState, factionId: string): boolean {
  const since = state.clockMinutes - DIP().game.casusBelliMinutes;
  return (
    state.invasion.records.some((r) => r.factionId === factionId && r.at >= since) ||
    state.invasion.threats.some((t) => t.factionId === factionId)
  );
}

/** 플레이어가 AI 세력 영지를 공격했다(attackTile 이 전투 전에 부른다). */
export function onPlayerAttackFaction(state: GameState, factionId: string): void {
  if (!liveFaction(state, factionId)) return;
  const d = ensureDiplomacy(state);
  const treaty = d.relations[factionId]?.treaty ?? null;
  const casusBelli = hasCasusBelli(state, factionId);
  const result = onPlayerAttack(d, factionId, {
    now: state.clockMinutes,
    turn: diplomacyTurnOf(state.clockMinutes),
    casusBelli,
    neighbors: factionNeighbors(state, factionId),
  });
  state.diplomacy = result.state;
  // 정치 4단계: 혼인 상대를 치면 파혼(왕권·보수파), 적장자 인질 상대면 영구 원한
  if (result.treatyBroken && treaty) onTreatyBetrayed(state, factionId, treaty);
  if (result.treatyBroken) {
    state.log.push({
      at: state.clockMinutes,
      text: `${factionName(state, factionId)}과(와)의 조약을 깨고 공격했습니다${casusBelli ? '(정당한 명분)' : ' — 배신 소문이 퍼집니다'}.`,
      kind: 'invasion',
    });
  }
}

/**
 * 내 영지 침공에 동맹 지원군: 동맹마다 확률을 굴려 출병하면 그 동맹 병력의 reinforceTroopShare 만큼
 * 침공군을 줄인다(합계 reinforceMaxCutPct% 까지). 결정적 난수(대전 시드·침공 id·동맹 id).
 */
export function applyAllyReinforcements(state: GameState, threat: PendingInvasion): number {
  const d = ensureDiplomacy(state);
  const g = DIP().game;
  const maxCut = Math.floor((threat.troops * g.reinforceMaxCutPct) / 100);
  let cut = 0;
  for (const id of playerAllies(d)) {
    if (cut >= maxCut || id === threat.factionId) continue;
    const ally = liveFaction(state, id);
    if (!ally || ally.troops < 1) continue;
    const chance = getReinforcementChance(d.relations[id], d.finalRivalry, d.modifiers ?? {});
    const roll = mulberry32(hashSeed(`${state.seed}:reinforce:${threat.id}:${id}`))();
    if (roll >= chance) continue;
    const sent = Math.min(maxCut - cut, Math.floor(ally.troops * g.reinforceTroopShare));
    if (sent < 1) continue;
    ally.troops -= sent;
    cut += sent;
    state.log.push({ at: state.clockMinutes, text: `동맹 ${ally.name}이(가) 지원군 ${sent}기를 보냈습니다.`, kind: 'invasion' });
  }
  threat.troops = Math.max(0, threat.troops - cut);
  return cut;
}

/** 행군 한 칸의 동맹 영토 가속(원교근공). 동맹 영지가 아니면 1. */
export function allyStepSpeedMul(state: GameState, index: number): number {
  const d = state.diplomacy;
  if (!d?.modifiers?.allyMarchSpeedPct) return 1;
  return isPlayerAlly(state, state.tiles[index]?.owner) ? allyMarchSpeedMul(d.modifiers) : 1;
}

/* ── 턴 진행 ── */

function territoryCounts(state: GameState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of state.tiles) if (t.owner) counts[t.owner] = (counts[t.owner] ?? 0) + 1;
  return counts;
}

/** 살아 있는 세력(대전 이탈 전 + 영지 1칸 이상). */
function aliveFlags(state: GameState, counts: Record<string, number>): { id: string; alive: boolean }[] {
  return state.factions.map((f) => ({ id: f.id, alive: !f.eliminatedAt && (counts[f.id] ?? 0) > 0 }));
}

/**
 * 단독 승리 가능 여부: 플레이어 외 생존 세력(동맹 포함)이 없어야 한다.
 * 동맹만 남았으면 isFinalRivalry.
 */
export function soleVictoryCheck(state: GameState) {
  const counts = territoryCounts(state);
  return checkSoleVictory(aliveFlags(state, counts), state.playerId, ensureDiplomacy(state));
}

/** advanceTime 끝에 부른다: 지난 외교 턴마다 소문·오명·신뢰 회복, coalitionCheckTurns 마다 견제 연합, 최후 경쟁. */
export function diplomacyTick(state: GameState): void {
  if (state.phase !== 'playing') return;
  let d = ensureDiplomacy(state);
  const g = DIP().game;
  const turn = diplomacyTurnOf(state.clockMinutes);
  const last = d.lastTurn ?? turn;
  if (turn <= last) return;
  const from = Math.max(last + 1, turn - g.maxTurnsPerTick + 1);
  let checkCoalition = false;
  for (let t = from; t <= turn; t += 1) {
    d = tickDiplomacyTurn(d, t);
    if (t % g.coalitionCheckTurns === 0) checkCoalition = true;
  }
  const counts = territoryCounts(state);
  if (checkCoalition) {
    const powers: Record<string, number> = {};
    for (const f of aliveFlags(state, counts)) if (f.alive) powers[f.id] = counts[f.id] ?? 0;
    const threat = checkCoalitionThreat(d, powers);
    if (!threat.threatened) d = { ...d, coalition: null };
    else if (d.coalition?.leaderId !== threat.leaderId) {
      d = applyCoalition(d, threat, turn);
      state.log.push({
        at: state.clockMinutes,
        text: `${factionName(state, threat.leaderId ?? '')}을(를) 견제하는 연합이 맺어졌습니다(${threat.members.length}곳).`,
        kind: 'info',
      });
    }
  }
  if (!d.finalRivalry && checkSoleVictory(aliveFlags(state, counts), state.playerId, d).isFinalRivalry) {
    d = enterFinalRivalry(d);
    state.log.push({ at: state.clockMinutes, text: '천하의 주인은 하나 — 남은 동맹들이 경계하기 시작했습니다.', kind: 'info' });
  }
  state.diplomacy = { ...d, lastTurn: turn };
}
