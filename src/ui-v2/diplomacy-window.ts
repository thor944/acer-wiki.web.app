/**
 * v2 예조 `외교` 탭(건물 정보 | 외교).
 *
 *   [건물 정보][외교]
 *   ▶ 외교 ······························ 동맹 1/3
 *   예조 Lv.5 · 배신 0회                          ← 예조가 없으면 빨간 안내
 *   [전체 42][동맹 1][불가침 0][이웃 5][적대 2]  🔍 세력 이름
 *   ┌ ● 세력 이름   교역형   동맹 ───────── 우호 72 · 신의 70 ┐  ← 목록(스크롤, 최대 95곳)
 *   └──────────────────────────────────────────────────┘
 *   ┌ 고른 세력: 우호도 막대 · 신의 · 성격 설명 · 조약 ┐
 *   │ 선물  [식량 500][목재 500][석재 500]            │
 *   │ 조약  [불가침 제안][동맹 제안][혼인][인질 ▸]     │  ← 못 하면 회색 + 이유
 *   │ 공동 공격 요청 · 지도에서 보기                   │
 *   └────────────────────────────────────────────┘
 *
 *   동맹 파기는 확인 팝업을 한 번 더 띄운다.
 * 규칙은 모두 `core/embassy.ts`·`core/diplomacy.ts` 에서 읽는다(이 파일은 화면만, 제안 가능 여부는 순수 함수로 미리 본다).
 */
import {
  allianceThreshold,
  getJointAttackAcceptChance,
  nonAggressionThreshold,
  playerAllies,
  proposeAlliance,
  proposeNonAggression,
  proposeTreaty,
  relationStage,
  type FactionRelation,
  type GiftResource,
  type HostageRank,
  type Personality,
  type ProposalResult,
} from '../core/diplomacy';
import {
  allianceSlots,
  allianceSlotsForLevel,
  canGift,
  embassyLevel,
  ensureDiplomacy,
  factionNeighbors,
  GIFT_RESOURCES,
  refuseText,
  treatyUnlocked,
} from '../core/embassy';
import { canRequestJoint } from '../core/joint-attack';
import { treatyCheck } from '../core/marriage';
import { fmtDuration } from '../core/march';
import type { GameState } from '../core/types';
import { specs } from '../spec';
import { resourceName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { shell, type BuildingWindowHandlers } from './building-window';
import { econPrice } from '../core/economy';

export type DipFilter = 'all' | 'ally' | 'pact' | 'near' | 'hostile';
export const DIP_FILTERS: readonly DipFilter[] = ['all', 'ally', 'pact', 'near', 'hostile'];

/** 화면 안 선택(저장하지 않음): 목록 필터 · 검색어 · 고른 세력 · 확인 팝업. */
export const diplomacyUi: { filter: DipFilter; query: string; selected: string | null; confirm: string | null; confirmKind: 'dissolve' | 'break'; target: number | null } = {
  filter: 'all',
  query: '',
  selected: null,
  confirm: null,
  confirmKind: 'dissolve',
  target: null,
};

export function resetDiplomacyUi(): void {
  diplomacyUi.filter = 'all';
  diplomacyUi.query = '';
  diplomacyUi.selected = null;
  diplomacyUi.confirm = null;
  diplomacyUi.confirmKind = 'dissolve';
  diplomacyUi.target = null;
}

// ── 모델 ──

export type DipStatus = 'ally' | 'pact' | 'hostile' | 'neutral';

export interface DipRow {
  id: string;
  name: string;
  color: string;
  personality: Personality;
  personalityName: string;
  relation: number;
  trust: number;
  status: DipStatus;
  statusLabel: string;
  /** 혼인·인질 동맹이면 그 이름 */
  treaty: string | null;
  /** 내 영지와 맞닿음 */
  near: boolean;
  /** 내 거점에서 그 세력 거점까지 칸 수(거점이 없으면 큰 값) */
  distance: number;
  selected: boolean;
}

export interface DipAction {
  id: string;
  label: string;
  action: string;
  ok: boolean;
  reason: string | null;
  tone: 'gold' | 'green' | 'blue' | 'red';
}

export interface DipJoint {
  allyId: string;
  allyName: string;
  /** 받아들일 확률(%) */
  chancePct: number;
  /** 보낼 병력 */
  troops: number;
  ok: boolean;
  reason: string | null;
  /** `dip:joint:<칸>|<동맹 id>` */
  action: string;
}

/** 진행 중·최근 공동 공격 한 줄 */
export interface DipJointStatus {
  text: string;
  tone: 'march' | 'won' | 'lost' | 'back';
}

export interface DipDetail {
  id: string;
  name: string;
  color: string;
  personalityName: string;
  personalityText: string;
  relation: number;
  trust: number;
  status: DipStatus;
  statusLabel: string;
  /** `불가침 23:10 남음`·`우호도 30 이상이면 불가침 제안 가능` 등 한 줄 */
  statusText: string;
  treaty: string | null;
  /** 동맹 문턱(교린 외교 반영) — 막대 눈금 */
  marks: { pact: number; alliance: number; hostile: number };
  gifts: DipAction[];
  giftNote: string;
  treaties: DipAction[];
  /** 동맹 파기(동맹일 때만) */
  dissolve: DipAction | null;
  /** 이 세력을 함께 치자고 내 동맹에게 요청(동맹 세력이면 빈 목록) */
  joint: DipJoint[];
  /** 함께 칠 땅(내 땅에서 가장 가까운 그 세력의 칸, 지도에서 고른 칸이 있으면 그 칸) */
  jointTarget: { index: number; label: string } | null;
  jointStatus: DipJointStatus[];
  capital: number | null;
}

export interface DipConfirm {
  factionId: string;
  title: string;
  text: string;
  yes: string;
  no: string;
  /** 확인 버튼 동작(기본 동맹 파기) */
  yesAction: string;
}

export interface DiplomacyWindowModel {
  level: number;
  /** 동맹 수 / 상한 */
  allies: number;
  slots: number;
  /** 다음 칸이 열리는 예조 레벨(없으면 null) */
  nextSlotLevel: number | null;
  treatyLevel: number;
  /** 예조가 없을 때 안내 */
  gate: string | null;
  betrayal: number;
  disgraceTurns: number;
  /** `천하의 주인은 하나`·견제 연합 알림 */
  alerts: string[];
  filter: DipFilter;
  query: string;
  counts: Record<DipFilter, number>;
  rows: DipRow[];
  detail: DipDetail | null;
  confirm: DipConfirm | null;
}

const STATUS_LABEL: Record<DipStatus, string> = { ally: '동맹', pact: '불가침', hostile: '적대', neutral: '중립' };
const FILTER_LABEL: Record<DipFilter, string> = { all: '전체', ally: '동맹', pact: '불가침', near: '이웃', hostile: '적대' };
const GIFT_ICON: Record<GiftResource, 'food' | 'wood' | 'stone'> = { food: 'food', wood: 'wood', stone: 'stone' };

export function filterLabel(skin: Skin, f: DipFilter): string {
  return t(skin, `dipFilter_${f}`, FILTER_LABEL[f]);
}

function personalityText(p: Personality): string {
  const mods = specs.diplomacy.personalities[p];
  const merchantCut = specs.diplomacy.market.merchantDiscountPct;
  switch (p) {
    case 'aggressive':
      return `선물 효과 ×${mods.gift}, 공동의 적을 치면 크게 기뻐하고 공격당하면 크게 노한다.`;
    case 'merchant':
      return `선물 효과 ×${mods.gift}, 저잣거리 수수료 ${merchantCut}%p 할인.`;
    case 'treacherous':
      return `지원군을 잘 보내지 않는다(×${mods.reinforce}).`;
    default:
      return '모든 반응이 보통이다.';
  }
}

function treatyLabel(rel: FactionRelation): string | null {
  if (!rel.treaty) return null;
  if (rel.treaty.kind === 'marriage') return '혼인 동맹';
  return `인질 동맹(${rel.treaty.hostageRank === 'heir' ? '적장자' : '방계'})`;
}

function statusOf(rel: FactionRelation, now: number): DipStatus {
  if (rel.allied) return 'ally';
  if (now < rel.nonAggressionUntil) return 'pact';
  return relationStage(rel.relation) === 'hostile' ? 'hostile' : 'neutral';
}

/** 정치 4단계 조약 파기 대가 한 줄. */
function treatyBreakText(rel: FactionRelation): string {
  const tr = specs.politics.treaties;
  if (rel.treaty?.kind === 'marriage') {
    const b = tr.marriage.break;
    return `파혼: 신의 ${b.trust} · 모든 세력 우호도 ${b.allRelation} · 오명 ${b.disgraceTurns}턴 · 왕권 ${b.authority}`;
  }
  const b = tr.hostage.break;
  return `인질 조약 파기: 신의 ${b.trust}${rel.treaty?.hostageRank === 'heir' ? ` · 적장자 — 영구 원한(우호도 ${b.heirGrudge}, 다시는 혼인·인질 불가)` : ''}`;
}

function preview(result: ProposalResult, rel: FactionRelation, need: { relation?: number; trust?: number }): string | null {
  if (result.accepted) return null;
  if (result.reason === 'relation_too_low' && need.relation !== undefined) return `우호도 부족(${rel.relation}/${need.relation})`;
  if (result.reason === 'trust_too_low' && need.trust !== undefined) return `신의 부족(${rel.trust}/${need.trust})`;
  return refuseText(result.reason);
}

function action(id: string, label: string, act: string, reason: string | null, tone: DipAction['tone']): DipAction {
  return { id, label, action: act, ok: reason === null, reason, tone };
}

function distanceBetween(state: GameState, a: number, b: number): number {
  const ta = state.tiles[a];
  const tb = state.tiles[b];
  if (!ta || !tb) return 9999;
  return Math.max(Math.abs(ta.x - tb.x), Math.abs(ta.y - tb.y));
}

/** 함께 칠 땅: 지도에서 고른 칸이 그 세력 땅이면 그 칸, 아니면 내 거점에서 가장 가까운 그 세력의 칸. */
export function jointTargetFor(state: GameState, factionId: string): number | null {
  const picked = diplomacyUi.target;
  if (picked !== null && state.tiles[picked]?.owner === factionId) return picked;
  const me = state.factions.find((f) => f.id === state.playerId);
  let best: number | null = null;
  let bestD = Infinity;
  for (const tile of state.tiles) {
    if (tile.owner !== factionId) continue;
    const dist = me && me.capital >= 0 ? distanceBetween(state, me.capital, tile.index) : 0;
    if (dist < bestD) {
      bestD = dist;
      best = tile.index;
    }
  }
  return best;
}

function jointStatusFor(state: GameState, factionId: string): DipJointStatus[] {
  const now = state.clockMinutes * 60 + (state.subSeconds ?? 0);
  const name = (id: string) => state.factions.find((f) => f.id === id)?.name ?? id;
  const out: DipJointStatus[] = [];
  for (const j of state.jointAttacks ?? []) {
    if (j.allyId !== factionId && j.targetOwner !== factionId) continue;
    const tile = state.tiles[j.targetIndex];
    const at = `(${tile?.x ?? 0},${tile?.y ?? 0})`;
    if (j.marching) out.push({ text: `${name(j.allyId)} ${j.troops}기 → ${name(j.targetOwner)} ${at} · ${fmtDuration(Math.max(0, j.arriveAt - now))} 뒤 도착${j.defendersLeft !== null ? ` · 남은 수비군 ${j.defendersLeft}기` : ''}`, tone: 'march' });
    else if (j.capturedBy === state.playerId) out.push({ text: `${at} 공동 공격 — 내가 차지했습니다`, tone: 'won' });
    else if (j.capturedBy) out.push({ text: `${at} 공동 공격 — ${name(j.capturedBy)}이(가) 차지했습니다`, tone: 'won' });
    else if (j.defendersLeft !== null) out.push({ text: `${at} 공동 공격 — 남은 수비군 ${j.defendersLeft}기(지금 치면 그만큼만 싸웁니다)`, tone: 'lost' });
    else out.push({ text: `${at} 공동 공격 — ${name(j.allyId)} 군대가 돌아갔습니다`, tone: 'back' });
  }
  return out;
}

function detailOf(skin: Skin, state: GameState, row: DipRow): DipDetail {
  const d = ensureDiplomacy(state);
  const rel = d.relations[row.id];
  const mods = d.modifiers ?? {};
  const now = state.clockMinutes;
  const R = specs.diplomacy.rules;
  const level = embassyLevel(state);
  const gate = level < 1 ? '예조를 먼저 지어야 합니다' : null;
  const pactNeed = nonAggressionThreshold(mods);
  const allyNeed = allianceThreshold(mods);

  const gifts = GIFT_RESOURCES.map((res) => {
    const check = canGift(state, row.id, res);
    return action(`gift-${res}`, `${resourceName(skin, res, res)} ${econPrice(R.giftCost)}`, `dip:gift:${res}:${row.id}`, check.ok ? null : check.reason, 'gold');
  });
  const gifted = rel.lastGiftDay !== null && gifts.every((g) => g.reason === '오늘은 이미 선물했습니다');
  const giftNote = gifted ? '오늘은 이미 선물했습니다(세력마다 하루 1번).' : `우호도 +${Math.round(R.giftRelationGain * specs.diplomacy.personalities[rel.personality].gift)} · 세력마다 하루 1번`;

  const treaties: DipAction[] = [];
  let dissolve: DipAction | null = null;
  if (!rel.allied) {
    const pactLeft = rel.nonAggressionUntil - now;
    const pactReason = gate ?? (pactLeft > 0 ? `불가침 중(${fmtDuration(pactLeft * 60)} 남음)` : preview(proposeNonAggression(d, row.id, now), rel, { relation: pactNeed, trust: R.trustForNonAggression }));
    treaties.push(action('pact', t(skin, 'dipPact', '불가침 제안'), `dip:pact:${row.id}`, pactReason, 'blue'));
    const slotsHere = allianceSlotsForLevel(level);
    const allyReason = gate ?? preview(proposeAlliance(d, row.id, slotsHere), rel, { relation: allyNeed, trust: R.trustForAlliance });
    treaties.push(action('ally', t(skin, 'dipAlly', '동맹 제안'), `dip:ally:${row.id}`, allyReason, 'green'));
  } else {
    const lock = gate ?? (treatyUnlocked(state) ? null : `예조 Lv.${specs.diplomacy.embassy.treatyLevel}부터`);
    // 외교 코어 조건(동맹·신의 60) → 정치 4단계 조건(우호도·신뢰 65·오명·엽전·전력비·원한)
    const treatyReason = (kind: 'marriage' | 'hostage', rank?: HostageRank) => {
      const base = lock ?? preview(proposeTreaty(d, row.id, kind, rank), rel, { trust: R.trustForTreaty });
      if (base) return base;
      const check = treatyCheck(state, row.id, kind);
      return check.ok ? null : check.reason;
    };
    treaties.push(action('marriage', t(skin, 'dipMarriage', '혼인 동맹'), `dip:marriage:${row.id}`, treatyReason('marriage'), 'gold'));
    treaties.push(action('hostage-heir', t(skin, 'dipHostageHeir', '인질(적장자)'), `dip:hostage:heir:${row.id}`, treatyReason('hostage', 'heir'), 'gold'));
    treaties.push(action('hostage-branch', t(skin, 'dipHostageBranch', '인질(방계)'), `dip:hostage:branch:${row.id}`, treatyReason('hostage', 'branch'), 'gold'));
    if (rel.treaty) treaties.push(action('break', t(skin, 'dipBreakTreaty', '조약 파기'), `dip:break:${row.id}`, null, 'red'));
    dissolve = action('dissolve', t(skin, 'dipDissolve', '동맹 파기'), `dip:dissolve:${row.id}`, null, 'red');
  }

  const joint: DipJoint[] = [];
  let jointTarget: DipDetail['jointTarget'] = null;
  if (!rel.allied && playerAllies(d).length > 0) {
    const index = jointTargetFor(state, row.id);
    if (index !== null) {
      const tile = state.tiles[index];
      const isCapital = state.factions.some((f) => f.capital === index);
      jointTarget = { index, label: `${isCapital ? '거점 ' : ''}(${tile.x},${tile.y})` };
      for (const allyId of playerAllies(d)) {
        const check = canRequestJoint(state, allyId, index);
        joint.push({
          allyId,
          allyName: state.factions.find((f) => f.id === allyId)?.name ?? allyId,
          chancePct: Math.round((check.ok ? check.chance : getJointAttackAcceptChance(d.relations[allyId], row.id, d)) * 100),
          troops: check.troops,
          ok: check.ok,
          reason: check.reason,
          action: `dip:joint:${index}|${allyId}`,
        });
      }
    }
  }
  const jointStatus = jointStatusFor(state, row.id);

  let statusText: string;
  if (rel.allied) {
    statusText = rel.personality === 'merchant' ? '동맹 · 저잣거리 거래 가능(교역형 수수료 할인)' : '동맹 · 저잣거리 거래 가능';
  } else if (row.status === 'pact') statusText = `불가침 ${fmtDuration((rel.nonAggressionUntil - now) * 60)} 남음 · 서로 공격 금지`;
  else if (rel.relation >= allyNeed) statusText = '동맹을 제안할 수 있는 우호도입니다';
  else if (rel.relation >= pactNeed) statusText = `불가침을 제안할 수 있습니다 · 동맹은 우호도 ${allyNeed}부터`;
  else if (row.status === 'hostile') statusText = `적대 · 먼저 노립니다 · 우호도 ${R.hostileAtOrBelow + 1} 이상이면 중립`;
  else statusText = `불가침은 우호도 ${pactNeed}부터 · 선물로 올리세요`;

  const capital = state.factions.find((f) => f.id === row.id)?.capital ?? -1;
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    personalityName: row.personalityName,
    personalityText: personalityText(rel.personality),
    relation: rel.relation,
    trust: rel.trust,
    status: row.status,
    statusLabel: row.statusLabel,
    statusText,
    treaty: row.treaty,
    marks: { pact: pactNeed, alliance: allyNeed, hostile: R.hostileAtOrBelow },
    gifts,
    giftNote,
    treaties,
    dissolve,
    joint,
    jointTarget,
    jointStatus,
    capital: capital >= 0 ? capital : null,
  };
}

export function diplomacyWindowModel(skin: Skin, state: GameState): DiplomacyWindowModel {
  const d = ensureDiplomacy(state);
  const level = embassyLevel(state);
  const now = state.clockMinutes;
  const near = new Set(factionNeighbors(state, state.playerId));
  const me = state.factions.find((f) => f.id === state.playerId);
  const all: DipRow[] = [];
  for (const f of state.factions) {
    if (f.kind !== 'ai' || f.eliminatedAt || f.rebel) continue;
    const rel = d.relations[f.id];
    if (!rel) continue;
    const status = statusOf(rel, now);
    all.push({
      id: f.id,
      name: f.name,
      color: f.color,
      personality: rel.personality,
      personalityName: specs.diplomacy.personalities[rel.personality].name,
      relation: rel.relation,
      trust: rel.trust,
      status,
      statusLabel: t(skin, `dipStatus_${status}`, STATUS_LABEL[status]),
      treaty: treatyLabel(rel),
      near: near.has(f.id),
      distance: me && me.capital >= 0 && f.capital >= 0 ? distanceBetween(state, me.capital, f.capital) : 9999,
      selected: false,
    });
  }
  // 동맹 → 불가침 → 가까운 순
  const rank: Record<DipStatus, number> = { ally: 0, pact: 1, hostile: 2, neutral: 2 };
  all.sort((a, b) => rank[a.status] - rank[b.status] || a.distance - b.distance || a.name.localeCompare(b.name));

  const match: Record<DipFilter, (r: DipRow) => boolean> = {
    all: () => true,
    ally: (r) => r.status === 'ally',
    pact: (r) => r.status === 'pact',
    near: (r) => r.near,
    hostile: (r) => r.status === 'hostile',
  };
  const counts = Object.fromEntries(DIP_FILTERS.map((f) => [f, all.filter(match[f]).length])) as Record<DipFilter, number>;
  const rows = all.filter(match[diplomacyUi.filter]);
  if (!diplomacyUi.selected || !all.some((r) => r.id === diplomacyUi.selected)) diplomacyUi.selected = rows[0]?.id ?? all[0]?.id ?? null;
  for (const r of all) r.selected = r.id === diplomacyUi.selected;
  const picked = all.find((r) => r.selected) ?? null;

  const slots = allianceSlots(state);
  let nextSlotLevel: number | null = null;
  for (const lv of Object.keys(specs.diplomacy.embassy.allianceSlotsByLevel).map(Number).sort((a, b) => a - b)) {
    if (lv > level) {
      nextSlotLevel = lv;
      break;
    }
  }
  const alerts: string[] = [];
  if (d.finalRivalry) alerts.push('천하의 주인은 하나 — 남은 동맹들이 경계합니다(지원군 확률 절반).');
  if (d.coalition) {
    const leader = state.factions.find((f) => f.id === d.coalition?.leaderId)?.name ?? d.coalition.leaderId;
    alerts.push(d.coalition.leaderId === state.playerId ? `나를 견제하는 연합(${d.coalition.members.length}곳)이 맺어져 있습니다.` : `${leader} 견제 연합(${d.coalition.members.length}곳)이 맺어져 있습니다.`);
  }

  let confirm: DipConfirm | null = null;
  if (diplomacyUi.confirm) {
    const rel = d.relations[diplomacyUi.confirm];
    const name = state.factions.find((f) => f.id === diplomacyUi.confirm)?.name ?? diplomacyUi.confirm;
    if (diplomacyUi.confirmKind === 'break' && rel?.treaty) {
      confirm = {
        factionId: diplomacyUi.confirm,
        title: `${name}과(와)의 ${treatyLabel(rel)}을 파기할까요?`,
        text: treatyBreakText(rel),
        yes: t(skin, 'dipBreakTreaty', '조약 파기'),
        no: t(skin, 'cancel', '취소'),
        yesAction: `dip:break-yes:${diplomacyUi.confirm}`,
      };
    } else if (diplomacyUi.confirmKind !== 'break' && rel?.allied) {
      confirm = {
        factionId: diplomacyUi.confirm,
        title: `${name}과(와) 동맹을 파기할까요?`,
        text: `${rel.treaty ? `${treatyLabel(rel)}도 함께 끝나고(${treatyBreakText(rel)}), ` : ''}저잣거리 거래와 지원군이 끊깁니다. 다시 맺으려면 우호도 ${allianceThreshold(d.modifiers ?? {})} 이상이 필요합니다.`,
        yes: t(skin, 'dipDissolve', '동맹 파기'),
        no: t(skin, 'cancel', '취소'),
        yesAction: `dip:dissolve-yes:${diplomacyUi.confirm}`,
      };
    } else diplomacyUi.confirm = null;
  }

  return {
    level,
    allies: playerAllies(d).length,
    slots,
    nextSlotLevel,
    treatyLevel: specs.diplomacy.embassy.treatyLevel,
    gate: level < 1 ? t(skin, 'dipGate', '예조를 먼저 지어야 선물·불가침·동맹을 할 수 있습니다.') : null,
    betrayal: d.betrayalCount,
    disgraceTurns: d.disgraceTurns,
    alerts,
    filter: diplomacyUi.filter,
    query: diplomacyUi.query,
    counts,
    rows,
    detail: picked ? detailOf(skin, state, picked) : null,
    confirm,
  };
}

// ── DOM ──

function ribbonHead(text: string, right?: string): HTMLElement {
  const head = el('div', { className: 'rw-head' }, [el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]), el('i', { className: 'rw-dots' })]);
  if (right !== undefined) head.append(span(right, 'rw-count'));
  return head;
}

/** 우호도 막대: -100 ~ +100, 가운데 0, 문턱 눈금. */
export function relationBar(relation: number, marks?: { pact: number; alliance: number; hostile: number }): HTMLElement {
  const pct = (v: number) => `${((Math.max(-100, Math.min(100, v)) + 100) / 2).toFixed(1)}%`;
  const bar = el('span', { className: `dp-bar${relation < 0 ? ' is-neg' : ''}` });
  const fill = el('i', { className: 'dp-bar-fill' });
  const from = relation < 0 ? pct(relation) : '50%';
  fill.style.left = from;
  fill.style.width = `${Math.abs(relation) / 2}%`;
  bar.append(fill, el('i', { className: 'dp-bar-zero' }));
  if (marks) {
    for (const [k, v] of Object.entries(marks)) {
      const m = el('i', { className: `dp-bar-mark is-${k}` });
      m.style.left = pct(v);
      bar.append(m);
    }
  }
  bar.setAttribute('aria-hidden', 'true');
  return bar;
}

function actButton(a: DipAction, handlers: BuildingWindowHandlers, extra?: HTMLElement): HTMLElement {
  const btn = el('button', { className: `dp-btn is-${a.tone}`, type: 'button' });
  btn.dataset.action = a.action;
  btn.dataset.id = a.id;
  if (extra) btn.append(extra);
  btn.append(span(a.label, 'dp-btn-label'));
  if (a.ok) btn.addEventListener('click', () => handlers.act(a.action));
  else {
    btn.disabled = true;
    if (a.reason) {
      btn.title = a.reason;
      btn.append(span(a.reason, 'dp-btn-reason'));
    }
  }
  return btn;
}

function rowNode(r: DipRow, handlers: BuildingWindowHandlers): HTMLElement {
  const act = `dip:select:${r.id}`;
  const btn = el('button', { className: `dp-row is-${r.status}${r.selected ? ' is-selected' : ''}`, type: 'button' });
  btn.dataset.action = act;
  btn.dataset.faction = r.id;
  btn.dataset.name = r.name;
  btn.setAttribute('aria-pressed', String(r.selected));
  const dot = el('i', { className: 'dp-dot' });
  dot.style.background = r.color;
  btn.append(
    dot,
    el('span', { className: 'dp-row-main' }, [
      el('span', { className: 'dp-row-top' }, [span(r.name, 'dp-row-name'), span(r.personalityName, 'dp-chip is-persona'), ...(r.near ? [span('이웃', 'dp-chip is-near')] : [])]),
      el('span', { className: 'dp-row-bot' }, [relationBar(r.relation), span(`우호 ${r.relation}`, 'dp-row-num'), span(`신의 ${r.trust}`, 'dp-row-num is-trust')]),
    ]),
    span(r.treaty ? (r.treaty.startsWith('혼인') ? '혼인' : '인질') : r.statusLabel, `dp-stat is-${r.status}`),
  );
  btn.addEventListener('click', () => handlers.act(act));
  return btn;
}

function detailNode(skin: Skin, m: DipDetail, handlers: BuildingWindowHandlers): HTMLElement {
  const box = el('div', { className: `dp-detail is-${m.status}` });
  box.dataset.faction = m.id;
  const dot = el('i', { className: 'dp-dot is-big' });
  dot.style.background = m.color;
  const head = el('div', { className: 'dp-d-head' }, [
    dot,
    el('div', { className: 'dp-d-title' }, [
      el('div', { className: 'dp-d-name-row' }, [span(m.name, 'dp-d-name'), span(m.treaty ?? m.statusLabel, `dp-stat is-${m.status}`)]),
      span(`${m.personalityName} · ${m.personalityText}`, 'dp-d-persona'),
    ]),
  ]);
  if (m.capital !== null) {
    const go = el('button', { className: 'dp-goto', type: 'button', title: t(skin, 'dipGoto', '지도에서 보기') });
    go.dataset.action = `dip:goto:${m.capital}`;
    go.setAttribute('aria-label', t(skin, 'dipGoto', '지도에서 보기'));
    go.append(icon('flag', 'v2-px'));
    go.addEventListener('click', () => handlers.act(`dip:goto:${m.capital}`));
    head.append(go);
  }
  box.append(head);

  box.append(
    el('div', { className: 'dp-d-meter' }, [
      span(`우호도 ${m.relation > 0 ? '+' : ''}${m.relation}`, 'dp-d-rel'),
      relationBar(m.relation, m.marks),
      span(`신의 ${m.trust}`, `dp-d-trust${m.trust < 40 ? ' is-low' : ''}`),
    ]),
    el('p', { className: 'dp-d-status', textContent: m.statusText }),
  );

  const gifts = el('div', { className: 'dp-d-line' }, [span(t(skin, 'dipGift', '선물'), 'dp-d-label')]);
  const giftRow = el('div', { className: 'dp-btns is-gift' });
  for (const g of m.gifts) giftRow.append(actButton(g, handlers, icon(GIFT_ICON[g.id.slice(5) as GiftResource], 'v2-px')));
  gifts.append(giftRow);
  box.append(gifts, el('p', { className: 'dp-d-note', textContent: m.giftNote }));

  const tr = el('div', { className: 'dp-d-line' }, [span(t(skin, 'dipTreaty', '조약'), 'dp-d-label')]);
  const trRow = el('div', { className: 'dp-btns' });
  for (const a of m.treaties) trRow.append(actButton(a, handlers));
  if (m.dissolve) trRow.append(actButton(m.dissolve, handlers));
  tr.append(trRow);
  box.append(tr);

  if (m.jointTarget) {
    const jt = el('div', { className: 'dp-d-line' }, [span(t(skin, 'dipJoint', '공동 공격'), 'dp-d-label')]);
    const jRow = el('div', { className: 'dp-btns' });
    for (const j of m.joint) {
      const act: DipAction = { id: `joint-${j.allyId}`, label: `${j.allyName} ${j.chancePct}%${j.ok ? ` · ${j.troops}기` : ''}`, action: j.action, ok: j.ok, reason: j.reason, tone: 'blue' };
      jRow.append(actButton(act, handlers));
    }
    jt.append(jRow);
    box.append(jt, el('p', { className: 'dp-d-note', textContent: `${t(skin, 'dipJointTarget', '함께 칠 땅')} ${m.jointTarget.label} · 마지막 수비군을 쓰러뜨린 쪽이 차지` }));
  }
  for (const st of m.jointStatus) box.append(el('p', { className: `dp-joint-status is-${st.tone}`, textContent: st.text }));
  return box;
}

function confirmNode(c: DipConfirm, handlers: BuildingWindowHandlers): HTMLElement {
  const box = el('div', { className: 'dp-confirm' });
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-label', c.title);
  const no = el('button', { className: 'dp-confirm-no', type: 'button', textContent: c.no });
  no.dataset.action = 'dip:cancel';
  no.addEventListener('click', () => handlers.act('dip:cancel'));
  const yes = el('button', { className: 'dp-confirm-yes', type: 'button', textContent: c.yes });
  yes.dataset.action = c.yesAction;
  yes.addEventListener('click', () => handlers.act(c.yesAction));
  box.append(el('h4', { className: 'dp-confirm-title', textContent: c.title }), el('p', { className: 'dp-confirm-text', textContent: c.text }), el('div', { className: 'dp-confirm-foot' }, [no, yes]));
  return box;
}

/** 검색어로 목록 줄을 숨긴다(다시 그리지 않아 입력 칸 초점이 유지된다). */
export function applyDipQuery(list: HTMLElement, query: string): number {
  const q = query.trim();
  let shown = 0;
  for (const row of Array.from(list.querySelectorAll<HTMLElement>('.dp-row'))) {
    const hit = !q || (row.dataset.name ?? '').includes(q);
    row.hidden = !hit;
    if (hit) shown += 1;
  }
  const empty = list.querySelector<HTMLElement>('.dp-empty');
  if (empty) empty.hidden = shown > 0;
  return shown;
}

export function buildDiplomacyWindow(skin: Skin, m: DiplomacyWindowModel, tabs: { id: string; label: string; badge?: string | null }[], handlers: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'dipTab', '외교'), tabs, 'diplo', handlers);
  body.classList.add('is-dip');
  overlay.querySelector('.bw-window')?.classList.add('is-tall');
  body.dataset.building = 'embassy';

  body.append(ribbonHead(t(skin, 'dipTab', '외교'), `${t(skin, 'dipAllies', '동맹')} ${m.allies}/${m.slots}`));
  const info = el('div', { className: 'dp-info' }, [span(`예조 Lv.${m.level}`, 'dp-info-item')]);
  if (m.nextSlotLevel !== null && m.level >= 1) info.append(span(`Lv.${m.nextSlotLevel}에 동맹 +1`, 'dp-info-item'));
  if (m.level < m.treatyLevel) info.append(span(`혼인·인질 Lv.${m.treatyLevel}`, 'dp-info-item'));
  info.append(span(`배신 ${m.betrayal}회`, `dp-info-item${m.betrayal > 0 ? ' is-bad' : ''}`));
  if (m.disgraceTurns > 0) info.append(span(`오명 ${m.disgraceTurns}턴`, 'dp-info-item is-bad'));
  body.append(info);
  if (m.gate) {
    // 예조가 없으면 버튼마다 같은 이유를 붙이지 않고 위 안내 한 줄로 알린다(버튼 title 에는 남김).
    body.classList.add('is-gated');
    body.append(el('p', { className: 'dp-gate', textContent: m.gate }));
  }
  for (const a of m.alerts) body.append(el('p', { className: 'dp-alert', textContent: a }));

  const filters = el('div', { className: 'dp-filters', role: 'tablist' });
  for (const f of DIP_FILTERS) {
    const act = `dip:filter:${f}`;
    const b = el('button', { className: `dp-filter${f === m.filter ? ' is-active' : ''}`, type: 'button' }, [span(filterLabel(skin, f)), span(String(m.counts[f]), 'dp-filter-n')]);
    b.dataset.action = act;
    b.setAttribute('aria-pressed', String(f === m.filter));
    b.addEventListener('click', () => handlers.act(act));
    filters.append(b);
  }
  body.append(filters);

  const list = el('div', { className: 'dp-list' });
  const search = el('input', { className: 'dp-search', type: 'search', placeholder: t(skin, 'dipSearch', '세력 이름 찾기'), value: m.query });
  search.setAttribute('aria-label', t(skin, 'dipSearch', '세력 이름 찾기'));
  search.addEventListener('input', () => {
    diplomacyUi.query = search.value;
    applyDipQuery(list, search.value);
  });
  body.append(el('div', { className: 'dp-search-row' }, [search]));

  for (const r of m.rows) list.append(rowNode(r, handlers));
  const empty = el('p', { className: 'dp-empty', textContent: t(skin, 'dipEmpty', '해당하는 세력이 없습니다.') });
  list.append(empty);
  body.append(list);
  applyDipQuery(list, m.query);
  // 고른 줄이 보이게
  queueMicrotask(() => list.querySelector<HTMLElement>('.dp-row.is-selected')?.scrollIntoView?.({ block: 'nearest' }));

  if (m.detail) body.append(detailNode(skin, m.detail, handlers));

  if (m.confirm) {
    body.classList.add('has-pop');
    body.append(el('div', { className: 'gv-dim' }), confirmNode(m.confirm, handlers));
  }
  return overlay;
}
