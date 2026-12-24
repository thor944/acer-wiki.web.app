import { specs } from '../spec';
import { adjustRelation, adjustTrust, type DiplomacyState, type HostageRank, type Treaty, type TreatyKind } from './diplomacy';
import {
  directTroops,
  ensurePolitics,
  lordPower,
  lordTroops,
  POLITICS_RULES,
  politicsTurnOf,
  remember,
  type AppointmentResult,
  type LordState,
} from './politics';
import type { GameState } from './types';

/**
 * 정치 4단계 — 혼인/인질 (아사달 연대기 전용 확장, 원작 《9만 에이커》에는 없음).
 * 기준: asadal_politics_diplomacy_spec.md 4단계 · 수치는 `data/specs/politics.json` treaties·regent.
 *
 * 혼인·인질 동맹 체결 자체는 외교 코어(diplomacy.ts proposeTreaty — 동맹 위 심화 조약)가 맡고,
 * 여기서는 기획서 4단계의 정치 조건·효과를 얹는다.
 *   - 외부 혼인: 우호도 ≥60 · 신뢰 ≥65 · 오명 0 · 엽전 300 → 세수 +10%, 매 턴 우호도 +2, 왕권 +8(보수파 영주 충성 −5).
 *     파혼: 그 세력 신뢰 −35, 전 세력 우호도 −15, 오명 20턴, 왕권 −10, 보수파 충성 −5.
 *   - 외부 인질: (우호도 ≥40 또는 전력비 ≥1.5) · 오명 0 → 불가침(동맹) + 매 턴 공물(엽전 20 / 식량 40).
 *     파기: 신뢰 −30, 적장자 인질이었으면 영구 원한(우호도 −60, 다시는 혼인·인질 불가).
 *   - 외척 → 권신: 내부 정략혼 2회 이상 · 왕권 <40 이면 가장 강한 외척 영주가 권신(섭정)이 된다.
 *     조세 간섭(세수 −10%) · 인사권 간섭(새 영주는 권신 파벌) · 숙청·토벌 불가. 왕권 60 이상이면 물러난다.
 * 난수는 쓰지 않는다(결정론).
 */

const T = () => POLITICS_RULES.treaties;
const pct = (v: number) => Math.min(100, Math.max(0, Math.round(v * 100) / 100));

function rel(state: GameState, factionId: string) {
  return state.diplomacy?.relations?.[factionId] ?? null;
}

function factionName(state: GameState, id: string): string {
  return state.factions.find((f) => f.id === id)?.name ?? id;
}

/** 전력비 = 내 병력(직할 + 영주 영지) ÷ 그 세력 병력. */
export function powerRatio(state: GameState, factionId: string): number {
  const mine = directTroops(state) + (state.politics?.lords ?? []).reduce((n, l) => n + lordTroops(state, l), 0);
  const theirs = state.factions.find((f) => f.id === factionId)?.troops ?? 0;
  return Math.round((mine / Math.max(1, theirs)) * 100) / 100;
}

export function hasGrudge(state: GameState, factionId: string): boolean {
  return (state.politics?.grudges ?? []).includes(factionId);
}

/** 기획서 4단계 체결 조건(외교 코어의 동맹·신뢰 60 조건에 더해서 본다). */
export function treatyCheck(state: GameState, factionId: string, kind: TreatyKind): AppointmentResult {
  const r = rel(state, factionId);
  if (!r) return { ok: false, reason: '외교할 수 없는 세력입니다' };
  if ((state.diplomacy?.disgraceTurns ?? 0) > 0) return { ok: false, reason: `오명 ${state.diplomacy!.disgraceTurns}턴 동안은 혼인·인질을 맺을 수 없습니다` };
  if (hasGrudge(state, factionId)) return { ok: false, reason: '인질을 해친 원한이 남아 있습니다' };
  if (kind === 'marriage') {
    const m = T().marriage;
    if (r.relation < m.minRelation) return { ok: false, reason: `우호도 ${m.minRelation} 이상이어야 합니다` };
    if (r.trust < m.minTrust) return { ok: false, reason: `신뢰 ${m.minTrust} 이상이어야 합니다` };
    if (state.resources.coin < m.coin) return { ok: false, reason: `엽전 ${m.coin}이 필요합니다` };
    return { ok: true, reason: null };
  }
  const h = T().hostage;
  if (r.relation < h.minRelation && powerRatio(state, factionId) < h.minPowerRatio) {
    return { ok: false, reason: `우호도 ${h.minRelation} 이상이거나 전력비 ${h.minPowerRatio}배 이상이어야 합니다` };
  }
  return { ok: true, reason: null };
}

function conservativeLoyalty(state: GameState, delta: number): number {
  const p = ensurePolitics(state);
  let n = 0;
  for (const lord of p.lords) {
    if (lord.factionId !== T().conservativeFaction) continue;
    lord.loyalty = pct(lord.loyalty + delta);
    remember(lord, 'foreignMarriage');
    n += 1;
  }
  return n;
}

/** 조약을 맺은 직후(embassy.proposeTreatyTo): 혼인이면 엽전 300·왕권 +8·보수파 충성 −5. */
export function onTreatySigned(state: GameState, factionId: string, kind: TreatyKind): void {
  if (kind !== 'marriage') return;
  const m = T().marriage;
  const p = ensurePolitics(state);
  state.resources.coin = Math.max(0, state.resources.coin - m.coin);
  p.authority = pct(p.authority + m.authority);
  const n = conservativeLoyalty(state, m.conservativeLoyalty);
  state.log.push({
    at: state.clockMinutes,
    text: `${factionName(state, factionId)} 왕실과 혼인했습니다 — 왕권 +${m.authority}${n > 0 ? `, 보수파 영주 ${n}명 충성 ${m.conservativeLoyalty}` : ''}.`,
    kind: 'info',
  });
}

/** 조약이 끝날 때의 정치·외교 대가. betrayal = 공격으로 깨짐(신뢰·오명은 외교 코어의 배신 처리가 이미 매겼다). */
function treatyEnded(state: GameState, factionId: string, treaty: Treaty, betrayal: boolean): void {
  const p = ensurePolitics(state);
  let d = state.diplomacy as DiplomacyState;
  if (treaty.kind === 'marriage') {
    const b = T().marriage.break;
    if (!betrayal) {
      d = adjustTrust(d, factionId, b.trust);
      for (const id of Object.keys(d.relations)) d = adjustRelation(d, id, b.allRelation);
      d = { ...d, disgraceTurns: Math.max(d.disgraceTurns, b.disgraceTurns) };
    }
    p.authority = pct(p.authority + b.authority);
    conservativeLoyalty(state, b.conservativeLoyalty);
    state.log.push({ at: state.clockMinutes, text: `${factionName(state, factionId)}과(와) 파혼했습니다 — 왕권 ${b.authority}${betrayal ? '' : `, 오명 ${b.disgraceTurns}턴`}.`, kind: 'error' });
  } else {
    const b = T().hostage.break;
    if (!betrayal) d = adjustTrust(d, factionId, b.trust);
    if (treaty.hostageRank === 'heir') {
      d = adjustRelation(d, factionId, b.heirGrudge);
      p.grudges = [...new Set([...(p.grudges ?? []), factionId])];
    }
    state.log.push({
      at: state.clockMinutes,
      text: `${factionName(state, factionId)}의 인질을 돌려보내지 않고 조약을 깼습니다${treaty.hostageRank === 'heir' ? ' — 적장자를 잃은 원한이 영원히 남습니다' : ''}.`,
      kind: 'error',
    });
  }
  state.diplomacy = d;
}

/** [파기] 혼인·인질 조약만 깬다(동맹은 남지만 우호도가 떨어지면 동맹도 풀릴 수 있다). */
export function breakTreaty(state: GameState, factionId: string): AppointmentResult {
  const r = rel(state, factionId);
  if (!r?.treaty) return { ok: false, reason: '맺은 혼인·인질 조약이 없습니다' };
  const treaty = r.treaty;
  state.diplomacy = { ...state.diplomacy!, relations: { ...state.diplomacy!.relations, [factionId]: { ...r, treaty: null } } };
  treatyEnded(state, factionId, treaty, false);
  return { ok: true, reason: null };
}

/** 동맹 파기로 조약도 함께 끝날 때(embassy.dissolveAllianceWith 가 동맹을 풀기 전에 부른다). */
export function onTreatyDissolved(state: GameState, factionId: string): void {
  const treaty = rel(state, factionId)?.treaty;
  if (treaty) treatyEnded(state, factionId, treaty, false);
}

/** 조약 상대를 공격해 조약이 깨졌을 때(embassy.onPlayerAttackFaction). */
export function onTreatyBetrayed(state: GameState, factionId: string, treaty: Treaty | null | undefined): void {
  if (treaty) treatyEnded(state, factionId, treaty, true);
}

/** 혼인·인질 조약 표시용 요약(외교 창). */
export function treatyEffectText(kind: TreatyKind, rank?: HostageRank): string {
  if (kind === 'marriage') {
    const m = T().marriage;
    return `엽전 ${m.coin} · 세수 +${m.taxPct}% · 매 턴 우호도 +${m.relationPerTurn} · 왕권 +${m.authority}(보수파 충성 ${m.conservativeLoyalty})`;
  }
  const h = T().hostage;
  return `매 턴 공물 엽전 ${h.tributeCoin}·식량 ${h.tributeFood}${rank === 'heir' ? ' · 적장자(파기하면 영구 원한)' : ''}`;
}

/* ── 턴 진행 ── */

/** advanceTime 이 반란 턴 다음에 부른다: 지난 턴마다 혼인 우호도·인질 공물, 외척 → 권신 판정. */
export function treatyTick(state: GameState): void {
  if (state.phase !== 'playing') return;
  const p = ensurePolitics(state);
  const turn = politicsTurnOf(state.clockMinutes);
  const last = p.treatyTurn ?? turn;
  p.treatyTurn = turn;
  const turns = Math.min(Math.max(0, turn - last), specs.diplomacy.game.maxTurnsPerTick);
  for (let i = 0; i < turns; i += 1) treatyTurn(state);
}

function treatyTurn(state: GameState): void {
  const d0 = state.diplomacy;
  if (d0) {
    let d = d0;
    const h = T().hostage;
    for (const r of Object.values(d0.relations)) {
      if (!r.allied || !r.treaty) continue;
      if (r.treaty.kind === 'marriage') d = adjustRelation(d, r.factionId, T().marriage.relationPerTurn);
      else {
        state.resources.coin += h.tributeCoin;
        state.resources.food += h.tributeFood;
      }
    }
    state.diplomacy = d;
  }
  regentTurn(state);
}

/** 외척 → 권신 승격·퇴진. */
export function regentTurn(state: GameState): void {
  const p = ensurePolitics(state);
  const g = POLITICS_RULES.regent;
  if (p.regent) {
    const lord = p.lords.find((l) => l.id === p.regent!.lordId);
    if (!lord || !lord.marriageLink || p.authority >= g.dismissAtAuthority) {
      p.regent = null;
      state.log.push({ at: state.clockMinutes, text: lord ? `왕권이 회복되어 권신 ${lord.name}이(가) 물러났습니다.` : '권신이 자리를 잃었습니다.', kind: 'info' });
    }
    return;
  }
  if (p.authority >= g.authorityBelow || (p.internalMarriages ?? 0) < g.minMarriages) return;
  const inLaws = p.lords.filter((l) => !!l.marriageLink);
  if (inLaws.length === 0) return;
  const lord = inLaws.sort((a, b) => lordPower(state, b).power - lordPower(state, a).power || a.id.localeCompare(b.id))[0];
  p.regent = { lordId: lord.id, since: politicsTurnOf(state.clockMinutes) };
  remember(lord, 'regent');
  state.log.push({
    at: state.clockMinutes,
    text: `외척 ${lord.name}이(가) 권신(섭정)이 되었습니다 — 세수 −${g.taxPct}%, 인사에 간섭합니다. 왕권 ${g.dismissAtAuthority} 이상이면 물러납니다.`,
    kind: 'invasion',
  });
}

export function regentLord(state: GameState): LordState | null {
  const id = state.politics?.regent?.lordId;
  return id ? state.politics!.lords.find((l) => l.id === id) ?? null : null;
}
