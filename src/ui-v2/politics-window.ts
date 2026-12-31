/**
 * v2 정치 창(영주 분봉 1단계, 아사달 전용 확장).
 *
 *   정치                                       [x]
 *   직할 14 / 20   왕권 65            (초과면 빨강: 세수 −6% · 왕권 −0.9/턴)
 *   ┌ 임명 건의 ─────────────────────────────┐
 *   │ 강유  공적 120 · 영지 1칸 (12,30)        │
 *   │ [수락]  [보류]  [거부]                   │
 *   └────────────────────────────────────────┘
 *   영주   이름 · 영지 · 충성 · 야망 · 공적
 *   신하   이름 · 공적 게이지(n/100) · 충성
 *
 * 모델(`politicsWindowModel`)은 순수 함수, DOM 은 모델만 그린다. 버튼은 `pol:*` 액션 문자열을 돌려준다.
 */
import { heroById } from '../spec';
import { heroName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import {
  authoritySummary,
  canResolveSuccession,
  directSummary,
  ensurePolitics,
  founderHeroId,
  lordPower,
  lordTroops,
  politicsTurnOf,
  POLITICS_RULES,
  rebellionTaxPct,
  treatyTaxMul,
  type LordState,
  type MemoryTag,
  type RebellionStage,
} from '../core/politics';
import { canGrant, canMarry, canPardon, canTakeHostage, ensureRebellion, secessionPct } from '../core/rebellion';
import { regentLord } from '../core/marriage';
import type { GameState } from '../core/types';

export interface PoliticsRow {
  heroId: string;
  name: string;
  loyalty: number;
  ambition: number;
  merit: number;
  faction: string;
  /** 기억 태그(한국어 라벨) */
  memories: string[];
}

export interface PoliticsWindowModel {
  title: string;
  direct: number;
  cap: number;
  over: boolean;
  /** 초과 시 벌칙 한 줄(없으면 '') */
  penalty: string;
  /** 2단계 왕권: 왕실 권력 vs 파벌 권력 · 반란 위험도(%) */
  royal: number;
  faction: number;
  rebelRisk: number;
  /** 숙청 확인 중인 영주 id(없으면 null) */
  confirmPurge: string | null;
  authority: number;
  pending: { heroId: string; name: string; merit: number; estates: string; reason: string } | null;
  /** 상속 재확인(없으면 null) */
  succession: SuccessionModel | null;
  /** 사망한 영주(최근 순) — 영웅은 남지만 다시 영주가 될 수 없다 */
  deadLords: string[];
  /** 3단계 반란 */
  rebellion: RebellionModel;
  /** 4단계: 권신(없으면 null) · 외부 혼인 수 · 혼인·권신 세수 보정 % */
  regent: { name: string; text: string } | null;
  marriages: number;
  treatyTaxPct: number;
  lords: (PoliticsRow & { id: string; estates: number; power: number; troops: number; inFaction: boolean; inLaw: boolean; hostage: boolean; regent: boolean; actions: LordAction[] })[];
  retainers: (PoliticsRow & { gauge: number })[];
  meritThreshold: number;
}

/** 화면 상태(숙청 확인). 정치 창을 닫으면 초기화한다. */
export const politicsUi: { confirmPurge: string | null } = { confirmPurge: null };

export function resetPoliticsUi(): void {
  politicsUi.confirmPurge = null;
}

const MEMORY_LABEL: Record<MemoryTag, [string, string]> = {
  appointed: ['polMemAppointed', '임명받음'],
  deferred: ['polMemDeferred', '임명 보류당함'],
  rejected: ['polMemRejected', '임명 거부당함'],
  purged: ['polMemPurged', '숙청당함'],
  purgeWitness: ['polMemWitness', '숙청 목격'],
  demandConceded: ['polMemConceded', '요구 수용받음'],
  demandRefused: ['polMemRefused', '요구 거절당함'],
  married: ['polMemMarried', '정략혼'],
  hostage: ['polMemHostage', '숙위 보냄'],
  granted: ['polMemGranted', '하사받음'],
  rebelled: ['polMemRebelled', '거병'],
  pardoned: ['polMemPardoned', '사면받음'],
  foreignMarriage: ['polMemForeign', '외국 혼인 반발'],
  regent: ['polMemRegent', '권신'],
  succeeded: ['polMemSucceeded', '가문 계승'],
  familyDisinherited: ['polMemDisinherited', '같은 파벌 가문 몰수'],
};

const STAGE_LABEL: Record<RebellionStage, [string, string]> = {
  calm: ['polStageCalm', '평온'],
  unrest: ['polStageUnrest', '동요'],
  demand: ['polStageDemand', '파벌 요구'],
  ultimatum: ['polStageUltimatum', '거병 직전'],
  civil_war: ['polStageWar', '내전'],
};

export function rebellionStageLabel(skin: Skin, stage: RebellionStage): string {
  return t(skin, STAGE_LABEL[stage][0], STAGE_LABEL[stage][1]);
}

/** 영주 행 버튼(하사·정략혼·숙위·토벌). disabled 면 reason 을 title 로 보여 준다. */
export interface LordAction {
  id: 'grant' | 'marry' | 'hostage' | 'purge';
  label: string;
  action: string;
  disabled: boolean;
  reason: string;
}

export interface RebellionModel {
  stage: RebellionStage;
  stageLabel: string;
  /** 세수 감소(동요·감세 수용) % */
  taxPct: number;
  /** 거병 직전 남은 턴(아니면 null)과 주동 영주 이름 */
  countdown: number | null;
  ringleader: string;
  demand: { names: string[]; causes: string[]; canMarry: boolean; marryReason: string } | null;
  war: {
    name: string;
    troops: number;
    tiles: number;
    secession: number;
    rebels: { id: string; name: string; ringleader: boolean; amnesty: boolean; amnestyReason: string; bribe: boolean; bribeReason: string }[];
  } | null;
  /** 패배 경고: 왕권 0 n/5턴 · 이탈 n/3턴 */
  dethrone: string;
  secede: string;
}

function memoryLabels(skin: Skin, tags: readonly MemoryTag[] | undefined): string[] {
  return (tags ?? []).map((tag) => t(skin, MEMORY_LABEL[tag][0], MEMORY_LABEL[tag][1]));
}

export interface SuccessionModel {
  name: string;
  estates: string;
  turnsLeft: number;
  /** 외척이었으면 혼인 처리까지 고른다 */
  royalMarriage: boolean;
  choices: { label: string; action: string; effect: string; tone: '' | 'is-yes' | 'is-no'; disabled: boolean; reason: string }[];
}

export interface PoliticsWindowHandlers {
  act(action: string): void;
  close(): void;
}

function nameOf(skin: Skin, heroId: string): string {
  try {
    return heroName(skin, heroById(heroId));
  } catch {
    return heroId;
  }
}

/** 영주 이름: 후계 영주는 영웅 카드가 없어 `시조 가문 n대` 로 보여 준다. */
export function lordNameOf(skin: Skin, lord: Pick<LordState, 'heroId' | 'familyId' | 'generation'>): string {
  const generation = lord.generation ?? 1;
  if (generation <= 1) return nameOf(skin, lord.heroId);
  return `${nameOf(skin, founderHeroId(lord.familyId))} ${t(skin, 'polFamily', '가문')} ${generation}${t(skin, 'polGeneration', '대')}`;
}

function factionLabel(skin: Skin, id: string): string {
  if (id === 'reformer') return t(skin, 'polFactionReformer', '개혁파');
  if (id === 'rebel') return t(skin, 'polFactionRebel', '반역파');
  return t(skin, 'polFactionLoyalist', '충신파');
}

function lordActions(skin: Skin, state: GameState, lord: LordState, atWar: boolean): LordAction[] {
  const grant = canGrant(state, lord.id);
  const marry = canMarry(state, lord.id);
  const hostage = canTakeHostage(state, lord.id);
  const troops = lordTroops(state, lord);
  const isRegent = state.politics?.regent?.lordId === lord.id;
  const purgeReason = atWar
    ? t(skin, 'polNoPurgeWar', '내전 중에는 토벌을 명할 수 없습니다')
    : isRegent
      ? t(skin, 'polNoPurgeRegent', `권신은 숙청할 수 없습니다(왕권 ${POLITICS_RULES.regent.dismissAtAuthority} 이상이면 물러납니다)`)
      : '';
  const r = POLITICS_RULES.remedies;
  return [
    { id: 'grant', label: t(skin, 'polGrant', '하사'), action: `pol:grant:${lord.id}`, disabled: !grant.ok, reason: grant.ok ? `${t(skin, 'gold', '엽전')} ${r.grant.coin} → ${t(skin, 'polLoyalty', '충성')} +${r.grant.loyalty}` : (grant.reason ?? '') },
    { id: 'marry', label: t(skin, 'polMarry', '정략혼'), action: `pol:marry:${lord.id}`, disabled: !marry.ok, reason: marry.ok ? `${t(skin, 'polLoyalty', '충성')} +${r.marriage.loyalty} · ${r.marriage.noRebelTurns}${t(skin, 'polTurn', '턴')} ${t(skin, 'polNoRebel', '반란 금지')}` : (marry.reason ?? '') },
    { id: 'hostage', label: t(skin, 'polHostage', '숙위'), action: `pol:hostage:${lord.id}`, disabled: !hostage.ok, reason: hostage.ok ? t(skin, 'polHostageHint', '반란 불가 · 왕권 +1/턴') : (hostage.reason ?? '') },
    {
      id: 'purge',
      label: troops > 0 ? t(skin, 'polSuppress', '토벌') : t(skin, 'polPurge', '숙청'),
      action: `pol:purge:${lord.id}`,
      disabled: atWar || isRegent,
      reason: purgeReason || (troops > 0 ? t(skin, 'polSuppressHint', '영지 병력이 맞서 토벌전이 벌어집니다') : t(skin, 'polPurgeHint', '영지를 거두고 왕권 +10')),
    },
  ];
}

function rebellionModel(skin: Skin, state: GameState): RebellionModel {
  const p = ensurePolitics(state);
  const r = ensureRebellion(p);
  const rules = POLITICS_RULES.rebellion;
  const turn = politicsTurnOf(state.clockMinutes);
  const lordName = (id: string) => {
    const l = p.lords.find((x) => x.id === id) ?? r.war?.lords.find((x) => x.id === id);
    return l ? lordNameOf(skin, l) : id;
  };
  const demandLords = r.demand ? p.lords.filter((l) => r.demand!.lordIds.includes(l.id)) : [];
  const marryTarget = [...demandLords].sort((a, b) => lordPower(state, b).power - lordPower(state, a).power)[0];
  const marry = marryTarget ? canMarry(state, marryTarget.id) : { ok: false, reason: '' };
  const faction = r.war ? state.factions.find((f) => f.id === r.war!.factionId) : undefined;
  return {
    stage: r.stage,
    stageLabel: rebellionStageLabel(skin, r.stage),
    taxPct: rebellionTaxPct(state),
    countdown: r.ultimatum ? Math.max(0, r.ultimatum.endsTurn - turn) : null,
    ringleader: r.ultimatum ? lordName(r.ultimatum.lordId) : r.war ? lordName(r.war.ringleaderId) : '',
    demand: r.demand
      ? {
          names: demandLords.map((l) => lordNameOf(skin, l)),
          causes: memoryLabels(skin, r.demand.causes),
          canMarry: marry.ok,
          marryReason: marry.ok ? '' : (marry.reason ?? ''),
        }
      : null,
    war: r.war
      ? {
          name: faction?.name ?? r.war.factionId,
          troops: Math.round(faction?.troops ?? 0),
          tiles: faction ? state.tiles.filter((x) => x.owner === faction.id).length : 0,
          secession: secessionPct(state),
          rebels: r.war.lords.map((l) => {
            const amnesty = canPardon(state, l.id, 'amnesty');
            const bribe = canPardon(state, l.id, 'bribe');
            return {
              id: l.id,
              name: lordNameOf(skin, l),
              ringleader: l.id === r.war!.ringleaderId,
              amnesty: amnesty.ok,
              amnestyReason: amnesty.ok ? `${t(skin, 'polAuthority', '왕권')} −${rules.amnesty.authority}` : (amnesty.reason ?? ''),
              bribe: bribe.ok,
              bribeReason: bribe.ok ? `${t(skin, 'gold', '엽전')} ${rules.bribe.coin}` : (bribe.reason ?? ''),
            };
          }),
        }
      : null,
    dethrone: r.zeroAuthorityTurns > 0 ? `${t(skin, 'polDethrone', '왕권 0')} ${r.zeroAuthorityTurns}/${rules.defeat.dethroneTurns}${t(skin, 'polTurn', '턴')}` : '',
    secede: r.secessionTurns > 0 ? `${t(skin, 'polSecede', '영지 이탈')} ${r.secessionTurns}/${rules.defeat.secessionTurns}${t(skin, 'polTurn', '턴')}` : '',
  };
}

function successionModel(skin: Skin, state: GameState, tileLabel: (i: number) => string): SuccessionModel | null {
  const s = state.politics?.pendingSuccession;
  if (!s) return null;
  const rules = POLITICS_RULES.succession;
  const authority = t(skin, 'polAuthority', '왕권');
  const heirLoyalty = t(skin, 'polHeirLoyalty', '후계 충성');
  const others = t(skin, 'polOthersLoyalty', '다른 영주 충성');
  const noRebel = t(skin, 'polNoRebel', '반란 금지');
  const turns = t(skin, 'polTurn', '턴');
  const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
  const { keep, dissolve, renegotiate } = rules.marriage;
  const again = canResolveSuccession(state, 'inherit', 'renegotiate');
  const inherit: SuccessionModel['choices'] = s.hadRoyalMarriage
    ? [
        {
          label: t(skin, 'polInheritKeep', '계승 · 혼인 유지'),
          action: 'pol:succession:inherit:keep',
          effect: `${heirLoyalty} ${rules.heirLoyalty + keep.heirLoyalty} · ${keep.noRebelTurns}${turns} ${noRebel} · ${others} ${signed(keep.othersLoyalty)}`,
          tone: 'is-yes',
          disabled: false,
          reason: '',
        },
        {
          label: t(skin, 'polInheritRenegotiate', '계승 · 혼인 재협상'),
          action: 'pol:succession:inherit:renegotiate',
          effect: `${t(skin, 'gold', '엽전')} −${renegotiate.coin} · ${heirLoyalty} ${rules.heirLoyalty + renegotiate.heirLoyalty} · ${renegotiate.noRebelTurns}${turns} ${noRebel} · ${authority} ${signed(renegotiate.authority)}`,
          tone: '',
          disabled: !again.ok,
          reason: again.reason ?? '',
        },
        {
          label: t(skin, 'polInheritDissolve', '계승 · 혼인 파기'),
          action: 'pol:succession:inherit:dissolve',
          effect: `${heirLoyalty} ${rules.heirLoyalty + dissolve.heirLoyalty} · ${authority} ${signed(dissolve.authority)} · ${others} ${signed(dissolve.othersLoyalty)}`,
          tone: '',
          disabled: false,
          reason: '',
        },
      ]
    : [
        {
          label: t(skin, 'polInherit', '가문 후계자 계승'),
          action: 'pol:succession:inherit',
          effect: `${heirLoyalty} ${rules.heirLoyalty}`,
          tone: 'is-yes',
          disabled: false,
          reason: '',
        },
      ];
  return {
    name: lordNameOf(skin, s.deadLord),
    estates: `${s.estateIds.length}${t(skin, 'polTiles', '칸')} ${s.estateIds.slice(0, 4).map(tileLabel).join(' ')}`,
    turnsLeft: Math.max(0, s.expiresTurn - politicsTurnOf(state.clockMinutes)),
    royalMarriage: s.hadRoyalMarriage,
    choices: [
      ...inherit,
      {
        label: t(skin, 'polReclaim', '직할 환수'),
        action: 'pol:succession:reclaim',
        effect: `${authority} ${signed(rules.reclaim.authority)} · ${t(skin, 'polSameFactionLoyalty', '같은 파벌 영주 충성')} ${signed(rules.reclaim.sameFactionLoyalty)}`,
        tone: 'is-no',
        disabled: false,
        reason: '',
      },
    ],
  };
}

function treatyModel(skin: Skin, state: GameState): Pick<PoliticsWindowModel, 'regent' | 'marriages' | 'treatyTaxPct'> {
  const regent = regentLord(state);
  const g = POLITICS_RULES.regent;
  const marriages = Object.values(state.diplomacy?.relations ?? {}).filter((r) => r.allied && r.treaty?.kind === 'marriage').length;
  return {
    regent: regent
      ? {
          name: lordNameOf(skin, regent),
          text: `${t(skin, 'polTax', '세수')} −${g.taxPct}% · ${t(skin, 'polRegentHint', '인사 간섭 · 숙청 불가')} · ${t(skin, 'polAuthority', '왕권')} ${g.dismissAtAuthority}${t(skin, 'polRegentDismiss', ' 이상이면 물러남')}`,
        }
      : null,
    marriages,
    treatyTaxPct: Math.round((treatyTaxMul(state) - 1) * 10000) / 100,
  };
}

export function politicsWindowModel(skin: Skin, state: GameState): PoliticsWindowModel {
  const p = ensurePolitics(state);
  const d = directSummary(state);
  const threshold = POLITICS_RULES.appointment.meritThreshold;
  const pending = p.pending;
  const tileLabel = (i: number) => {
    const tile = state.tiles[i];
    return tile ? `(${tile.x},${tile.y})` : `#${i}`;
  };
  const a = authoritySummary(state);
  const factionBelow = POLITICS_RULES.power.factionLoyaltyBelow;
  const heroIds = new Set(state.heroes.map((h) => h.id));
  return {
    title: t(skin, 'polTitle', '정치'),
    direct: d.direct,
    cap: d.cap,
    over: d.overflow > 0,
    penalty:
      d.overflow > 0
        ? `${t(skin, 'polOverflow', '직할 초과')} ${d.overflow}${t(skin, 'polTiles', '칸')} · ${t(skin, 'polTax', '세수')} −${d.taxPenaltyPct}% · ${t(skin, 'polAuthority', '왕권')} −${d.authorityDrain}/${t(skin, 'polTurn', '턴')}`
        : '',
    authority: Math.round(p.authority),
    royal: a.royal,
    faction: a.faction,
    rebelRisk: a.rebelRisk,
    confirmPurge: politicsUi.confirmPurge && p.lords.some((l) => l.id === politicsUi.confirmPurge) ? politicsUi.confirmPurge : null,
    pending: pending
      ? {
          heroId: pending.heroId,
          name: nameOf(skin, pending.heroId),
          merit: p.retainers[pending.heroId]?.merit ?? 0,
          estates: `${pending.estateIds.length}${t(skin, 'polTiles', '칸')} ${pending.estateIds.slice(0, 4).map(tileLabel).join(' ')}`,
          reason: pending.reason === 'vacant' ? t(skin, 'polReasonVacant', '빈 영지가 있습니다') : t(skin, 'polReasonOverflow', '직할 땅이 너무 많습니다'),
        }
      : null,
    deadLords: [...(p.deadLords ?? [])].reverse().map((d) => lordNameOf(skin, d)),
    succession: successionModel(skin, state, tileLabel),
    rebellion: rebellionModel(skin, state),
    ...treatyModel(skin, state),
    lords: p.lords.map((l) => ({
      id: l.id,
      heroId: l.heroId,
      name: lordNameOf(skin, l),
      loyalty: Math.round(l.loyalty),
      ambition: Math.round(l.ambition),
      merit: l.merit,
      faction: factionLabel(skin, l.factionId),
      estates: l.estateIds.length,
      power: lordPower(state, l).power,
      troops: lordPower(state, l).troops,
      inFaction: l.loyalty < factionBelow,
      inLaw: !!l.marriageLink,
      hostage: l.hostageAtCapital,
      regent: p.regent?.lordId === l.id,
      actions: lordActions(skin, state, l, !!p.rebellion?.war),
      memories: memoryLabels(skin, l.memories),
    })),
    retainers: Object.values(p.retainers)
      .filter((r) => heroIds.has(r.heroId))
      .sort((a, b) => b.merit - a.merit || a.heroId.localeCompare(b.heroId))
      .map((r) => ({
        heroId: r.heroId,
        name: nameOf(skin, r.heroId),
        loyalty: Math.round(r.loyalty),
        ambition: Math.round(r.ambition),
        merit: r.merit,
        memories: memoryLabels(skin, r.memories),
        faction: factionLabel(skin, r.factionId),
        gauge: Math.min(1, r.merit / threshold),
      })),
    meritThreshold: threshold,
  };
}

function button(label: string, action: string, handlers: PoliticsWindowHandlers, className: string): HTMLButtonElement {
  const btn = el('button', { className, type: 'button', textContent: label });
  btn.dataset.action = action;
  btn.addEventListener('click', () => handlers.act(action));
  return btn;
}

/** 반란 배지(4단계 + 카운트다운) · 파벌 요구 카드 · 내전 카드. */
function rebellionBlock(skin: Skin, r: RebellionModel, handlers: PoliticsWindowHandlers): HTMLElement[] {
  const out: HTMLElement[] = [];
  const badge = el('div', { className: `v2-pol-rebel is-${r.stage}` });
  badge.dataset.stage = r.stage;
  badge.append(span(r.stageLabel, 'v2-pol-rebel-stage'));
  if (r.countdown !== null) badge.append(span(`${r.ringleader} · ${r.countdown}${t(skin, 'polTurnsLeft', '턴 남음')}`, 'v2-pol-rebel-count'));
  else if (r.stage === 'civil_war' && r.ringleader) badge.append(span(`${t(skin, 'polRingleader', '주동')} ${r.ringleader}`, 'v2-pol-rebel-count'));
  if (r.taxPct > 0) badge.append(span(`${t(skin, 'polTax', '세수')} −${r.taxPct}%`, 'v2-pol-rebel-tax'));
  for (const warn of [r.dethrone, r.secede]) if (warn) badge.append(span(warn, 'v2-pol-rebel-warn'));
  out.push(badge);

  if (r.demand) {
    const card = el('div', { className: 'v2-pol-pending is-demand' });
    const marry = button(t(skin, 'polDemandMarry', '혼인 제안'), 'pol:demand:marry', handlers, 'v2-pol-btn');
    marry.disabled = !r.demand.canMarry;
    marry.title = r.demand.marryReason;
    card.append(
      el('p', { className: 'v2-pol-pending-title', textContent: `${t(skin, 'polDemand', '파벌 요구')} — ${r.demand.names.join(', ')}` }),
      el('p', { className: 'v2-pol-pending-text', textContent: t(skin, 'polDemandText', '불만 영주들이 세금을 낮추라고 요구합니다.') }),
      el('div', { className: 'v2-pol-tags is-causes' }, [span(t(skin, 'polCauses', '원인'), 'v2-pol-k'), ...r.demand.causes.map((c) => span(c, 'v2-pol-tag'))]),
      el('div', { className: 'v2-pol-pending-foot' }, [
        button(t(skin, 'polConcede', '감세 수용'), 'pol:demand:concede', handlers, 'v2-pol-btn is-yes'),
        marry,
        button(t(skin, 'polRefuse', '거절'), 'pol:demand:refuse', handlers, 'v2-pol-btn is-no'),
      ]),
    );
    out.push(card);
  }

  if (r.war) {
    const card = el('div', { className: 'v2-pol-pending is-war' });
    card.append(
      el('p', { className: 'v2-pol-pending-title', textContent: `${t(skin, 'polStageWar', '내전')} — ${r.war.name}` }),
      el('p', {
        className: 'v2-pol-pending-text',
        textContent: `${t(skin, 'polTroops', '병력')} ${r.war.troops} · ${t(skin, 'polEstate', '영지')} ${r.war.tiles}${t(skin, 'polTiles', '칸')} · ${t(skin, 'polSecede', '영지 이탈')} ${r.war.secession}%`,
      }),
      el('p', { className: 'v2-pol-pending-text', textContent: t(skin, 'polWarHint', '지도에서 반란 영지를 되찾거나 주동 영주의 본거지를 함락하면 진압됩니다.') }),
    );
    for (const rebel of r.war.rebels) {
      const row = el('div', { className: 'v2-pol-row is-faction' }, [span(rebel.name, 'v2-pol-name')]);
      row.dataset.lord = rebel.id;
      if (rebel.ringleader) row.append(span(t(skin, 'polRingleader', '주동'), 'v2-pol-mark'));
      else {
        const amnesty = button(t(skin, 'polAmnesty', '사면'), `pol:amnesty:${rebel.id}`, handlers, 'v2-pol-btn is-small');
        amnesty.disabled = !rebel.amnesty;
        amnesty.title = rebel.amnestyReason;
        const bribe = button(t(skin, 'polBribe', '매수'), `pol:bribe:${rebel.id}`, handlers, 'v2-pol-btn is-small');
        bribe.disabled = !rebel.bribe;
        bribe.title = rebel.bribeReason;
        row.append(el('span', { className: 'v2-pol-acts' }, [amnesty, bribe]));
      }
      card.append(row);
    }
    out.push(card);
  }
  return out;
}

/** 상속 재확인 카드: 선택지마다 효과를 함께 적는다. */
function successionCard(skin: Skin, s: SuccessionModel, handlers: PoliticsWindowHandlers): HTMLElement {
  const card = el('div', { className: 'v2-pol-pending is-succession' });
  card.append(
    el('p', { className: 'v2-pol-pending-title', textContent: `${t(skin, 'polSuccession', '상속 재확인')} — ${s.name} ${t(skin, 'polDied', '사망')}` }),
    el('p', { className: 'v2-pol-pending-text', textContent: `${t(skin, 'polEstate', '영지')} ${s.estates} · ${s.turnsLeft}${t(skin, 'polTurnsLeft', '턴 남음')}` }),
    el('p', {
      className: 'v2-pol-pending-text',
      textContent: s.royalMarriage
        ? t(skin, 'polSuccessionDefaultRoyal', '답이 없으면 후계자가 잇고 혼인은 유지됩니다.')
        : t(skin, 'polSuccessionDefault', '답이 없으면 가문 후계자가 잇습니다.'),
    }),
  );
  for (const c of s.choices) {
    const btn = button(c.label, c.action, handlers, `v2-pol-btn ${c.tone}`.trim());
    btn.disabled = c.disabled;
    btn.title = c.reason;
    card.append(el('div', { className: 'v2-pol-choice' }, [btn, span(c.disabled ? c.reason : c.effect, 'v2-pol-choice-effect')]));
  }
  return card;
}

export function buildPoliticsWindow(skin: Skin, m: PoliticsWindowModel, handlers: PoliticsWindowHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-pol-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: 'v2-pol' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', m.title);
  const close = el('button', { className: 'v2-pol-x', type: 'button', textContent: '×' });
  close.setAttribute('aria-label', t(skin, 'close', '닫기'));
  close.addEventListener('click', () => handlers.close());
  box.append(el('div', { className: 'v2-pol-head' }, [el('h3', { className: 'v2-pol-title', textContent: m.title }), close]));

  const stats = el('div', { className: 'v2-pol-stats' }, [
    el('span', { className: `v2-pol-direct${m.over ? ' is-over' : ''}` }, [span(t(skin, 'polDirect', '직할'), 'v2-pol-k'), span(`${m.direct} / ${m.cap}`, 'v2-pol-v')]),
    el('span', { className: 'v2-pol-authority' }, [span(t(skin, 'polAuthority', '왕권'), 'v2-pol-k'), span(String(m.authority), 'v2-pol-v')]),
  ]);
  box.append(stats);
  if (m.penalty) box.append(el('p', { className: 'v2-pol-penalty', textContent: m.penalty }));

  // 왕권 게이지 · 왕실 권력 vs 파벌 권력 · 반란 위험도
  const gauge = el('div', { className: 'v2-pol-auth' }, [el('i', { className: 'v2-pol-auth-fill' })]);
  (gauge.firstChild as HTMLElement).style.width = `${Math.max(0, Math.min(100, m.authority))}%`;
  gauge.setAttribute('aria-label', `${t(skin, 'polAuthority', '왕권')} ${m.authority}/100`);
  const risk = m.rebelRisk >= 45 ? 'is-high' : m.rebelRisk >= 30 ? 'is-mid' : '';
  box.append(
    gauge,
    el('div', { className: 'v2-pol-power' }, [
      span(`${t(skin, 'polRoyal', '왕실')} ${m.royal}`, 'v2-pol-royal'),
      span('vs', 'v2-pol-vs'),
      span(`${t(skin, 'polFaction', '파벌')} ${m.faction}`, 'v2-pol-faction'),
      span(`${t(skin, 'polRisk', '반란 위험')} ${m.rebelRisk}%`, `v2-pol-risk ${risk}`.trim()),
    ]),
  );

  box.append(...rebellionBlock(skin, m.rebellion, handlers));
  if (m.succession) box.append(successionCard(skin, m.succession, handlers));
  // 4단계: 권신 · 외부 혼인 세수
  if (m.regent) {
    box.append(el('p', { className: 'v2-pol-regent', textContent: `${t(skin, 'polRegent', '권신')} ${m.regent.name} — ${m.regent.text}` }));
  }
  if (m.marriages > 0) {
    box.append(
      el('p', {
        className: 'v2-pol-treaty',
        textContent: `${t(skin, 'polForeignMarriage', '외부 혼인')} ${m.marriages} · ${t(skin, 'polTax', '세수')} ${m.treatyTaxPct >= 0 ? '+' : ''}${m.treatyTaxPct}%`,
      }),
    );
  }

  if (m.pending) {
    const card = el('div', { className: 'v2-pol-pending' });
    card.dataset.hero = m.pending.heroId;
    card.append(
      el('p', { className: 'v2-pol-pending-title', textContent: `${t(skin, 'polProposal', '영주 임명 건의')} — ${m.pending.reason}` }),
      el('p', { className: 'v2-pol-pending-text', textContent: `${m.pending.name} · ${t(skin, 'polMerit', '공적')} ${m.pending.merit} · ${t(skin, 'polEstate', '영지')} ${m.pending.estates}` }),
      el('div', { className: 'v2-pol-pending-foot' }, [
        button(t(skin, 'polAccept', '수락'), 'pol:accept', handlers, 'v2-pol-btn is-yes'),
        button(t(skin, 'polDefer', '보류'), 'pol:defer', handlers, 'v2-pol-btn'),
        button(t(skin, 'polReject', '거부'), 'pol:reject', handlers, 'v2-pol-btn is-no'),
      ]),
    );
    box.append(card);
  }

  const lords = el('div', { className: 'v2-pol-list is-lords' }, [el('h4', { className: 'v2-pol-sub', textContent: t(skin, 'polLords', '영주') })]);
  for (const l of m.lords) {
    const row = el('div', { className: `v2-pol-row${l.inFaction ? ' is-faction' : ''}` }, [
      span(l.name, 'v2-pol-name'),
      span(`${t(skin, 'polPower', '권력')} ${l.power}`, 'v2-pol-cell is-power'),
      span(`${t(skin, 'polLoyalty', '충성')} ${l.loyalty}`, 'v2-pol-cell'),
      span(`${t(skin, 'polAmbition', '야망')} ${l.ambition}`, 'v2-pol-cell'),
      span(l.faction, 'v2-pol-cell is-faction'),
    ]);
    row.dataset.hero = l.heroId;
    row.title = `${t(skin, 'polEstate', '영지')} ${l.estates} · ${t(skin, 'polTroops', '병력')} ${l.troops}`;
    if (l.inLaw) row.firstChild?.appendChild(span(t(skin, 'polInLaw', '외척'), 'v2-pol-mark'));
    if (l.hostage) row.firstChild?.appendChild(span(t(skin, 'polHostage', '숙위'), 'v2-pol-mark'));
    if (l.regent) row.firstChild?.appendChild(span(t(skin, 'polRegent', '권신'), 'v2-pol-mark is-regent'));
    if (m.confirmPurge === l.id) {
      const purge = l.actions.find((a) => a.id === 'purge');
      row.append(
        button(purge?.label ?? t(skin, 'polPurgeYes', '숙청'), `pol:purge-yes:${l.id}`, handlers, 'v2-pol-btn is-no is-small'),
        button(t(skin, 'cancel', '취소'), 'pol:purge-no', handlers, 'v2-pol-btn is-small'),
      );
    } else {
      const acts = el('span', { className: 'v2-pol-acts' });
      for (const a of l.actions) {
        const b = button(a.label, a.action, handlers, 'v2-pol-btn is-small');
        b.disabled = a.disabled;
        b.title = a.reason;
        b.dataset.kind = a.id;
        acts.append(b);
      }
      row.append(acts);
    }
    lords.append(row);
    if (l.memories.length > 0) lords.append(el('div', { className: 'v2-pol-tags' }, l.memories.map((tag) => span(tag, 'v2-pol-tag'))));
  }
  if (m.lords.length === 0) lords.append(el('p', { className: 'v2-pol-empty', textContent: t(skin, 'polNoLords', '아직 영주가 없습니다.') }));
  box.append(lords);

  const rets = el('div', { className: 'v2-pol-list is-retainers' }, [el('h4', { className: 'v2-pol-sub', textContent: t(skin, 'polRetainers', '신하') })]);
  for (const r of m.retainers) {
    const gauge = el('span', { className: 'v2-pol-gauge' }, [el('i', { className: 'v2-pol-gauge-fill' })]);
    (gauge.firstChild as HTMLElement).style.width = `${Math.round(r.gauge * 100)}%`;
    gauge.setAttribute('aria-label', `${t(skin, 'polMerit', '공적')} ${r.merit}/${m.meritThreshold}`);
    const row = el('div', { className: 'v2-pol-row' }, [
      span(r.name, 'v2-pol-name'),
      gauge,
      span(`${r.merit}/${m.meritThreshold}`, 'v2-pol-cell'),
      span(`${t(skin, 'polLoyalty', '충성')} ${r.loyalty}`, 'v2-pol-cell'),
      span(r.faction, 'v2-pol-cell is-faction'),
    ]);
    row.dataset.hero = r.heroId;
    rets.append(row);
  }
  if (m.retainers.length === 0) rets.append(el('p', { className: 'v2-pol-empty', textContent: t(skin, 'polNoRetainers', '공을 세운 신하가 아직 없습니다.') }));
  box.append(rets);
  if (m.deadLords.length > 0) {
    const names = m.deadLords.slice(0, 5).join(', ');
    box.append(
      el('p', {
        className: 'v2-pol-dead',
        textContent: `${t(skin, 'polDeadLords', '사망한 영주')} ${names}${m.deadLords.length > 5 ? ' …' : ''} — ${t(skin, 'polDeadHint', '다시 영주로 임명할 수 없습니다')}`,
      }),
    );
  }

  overlay.append(box);
  return overlay;
}
