/**
 * v2 월드맵 화면 모델(순수 함수). DOM·캔버스 없이 게임 상태에서 HUD·타일 카드에 보일 값만 뽑는다.
 * 게임 규칙 판단(점령 가능 여부 등)은 `src/core` 와 기존 `tileInfo` 결과를 그대로 따른다.
 */
import { wheelSpinsLeft } from '../core/wheel';
import { landArmySummary } from '../core/lands';
import { betrayalMultiplier, casusBelliFactor, isAttackForbidden } from '../core/diplomacy';
import { hasCasusBelli } from '../core/embassy';
import { canClaim } from '../core/game';
import { directSummary, ensurePolitics, lordOfTile, politicsTurnOf, POLITICS_RULES, topRetainer, type RebellionStage } from '../core/politics';
import { lordNameOf, rebellionStageLabel } from './politics-window';
import { specs } from '../spec';
import { nowSec, fmtDuration, squadBase } from '../core/march';
import { marchCarries, squadAway, teamKey } from '../core/squads';
import { tileGuards, tileLevel, tileLevelTier } from '../core/territory';
import type { GameState } from '../core/types';
import { t, type Skin } from '../skins';
import { parsePixelArt, pixelArtSvg } from '../skins/assets/pixel';
import { monsterSpriteUrl } from '../skins/assets/units';
import { monsterPattern } from './monster-art';
import { tileInfo, tilePerHour, type HudModel, type TileActionModel, type TileInfoModel } from '../ui/model';

// ── 주둔 팀 ──

export interface GarrisonTeam {
  /** 1부터: 1 = 출전 부대, 2~ = 외부 영토 주둔군(좌표 순) */
  no: number;
  label: string;
  index: number;
  troops: number;
}

/** 지도 위에 머무는 내 팀(행군 중인 출전 부대는 빠진다). */
export function garrisonTeams(state: GameState): GarrisonTeam[] {
  if (state.phase !== 'playing') return [];
  const teams: GarrisonTeam[] = [];
  // 출전 부대의 팀: 행군 중이 아닌 팀마다 1장(팀 번호는 부대 순서).
  state.army.forEach((squad, i) => {
    if (squad.count <= 0) return;
    // 이긴 땅에서 둔전 중인 팀: 행군 목록에 있지만 그 칸에 서 있으므로 남은 시간과 함께 보인다.
    const stay = (state.marches ?? []).find((m) => m.garrison && marchCarries(m, teamKey(squad)));
    if (stay) {
      teams.push({ no: i + 1, label: `팀 ${i + 1} 둔전 ${fmtDuration(Math.max(0, stay.arriveAt - nowSec(state)))}`, index: stay.to, troops: squad.count });
      return;
    }
    if (squadAway(state, teamKey(squad))) return;
    const at = squadBase(state, squad);
    if (at >= 0 && state.tiles[at]) teams.push({ no: i + 1, label: `팀 ${i + 1}`, index: at, troops: squad.count });
  });
  const firstGarrisonNo = state.army.length + 1;
  const holdings = [...(state.holdings ?? [])]
    .filter((h) => state.tiles[h.index]?.owner === state.playerId)
    .map((h) => ({ index: h.index, troops: h.garrison.reduce((n, s) => n + s.count, 0) }))
    .filter((h) => h.troops > 0)
    .sort((a, b) => a.index - b.index);
  for (const [k, h] of holdings.entries()) {
    const no = firstGarrisonNo + k;
    teams.push({ no, label: `팀 ${no}`, index: h.index, troops: h.troops });
  }
  return teams;
}

// ── 타일 정보 카드 ──

export type TileCardKind = 'my-capital' | 'mine' | 'bandit' | 'enemy' | 'neutral';

export interface TileCardButton {
  id: 'enter' | 'claim' | 'march' | 'diplo' | 'lord';
  label: string;
  /** App 의 타일 액션 id(`enter`·`expand`·`attack`·`sortie`·`return-army`·`station`) 또는 HUD 액션(`open:troops`) */
  action: string;
  disabled: boolean;
  reason?: string;
  detail?: string;
  tone: 'gold' | 'green' | 'orange' | 'blue';
  /** 누르기 전에 한 번 더 묻는 확인 창(동맹·불가침 세력 영지 점령 = 배신) */
  confirm?: TileCardConfirm;
}

export interface TileCardConfirm {
  title: string;
  text: string;
  yes: string;
  no: string;
}

/** 자원지를 지키는 짐승·산적 팝업 그림: 스킨 PNG 가 있으면 url, 없으면 자체 도트 svg. */
export type TileCardPortrait = { url: string; alt: string } | { svg: string; alt: string };

/** 짐승 이름 → 팝업 그림. */
export function monsterPortrait(skin: Skin, name: string): TileCardPortrait {
  const url = monsterSpriteUrl(skin, name);
  if (url) return { url, alt: name };
  const p = monsterPattern(name);
  return { svg: pixelArtSvg(parsePixelArt(p.rows, p.colors), 'v2-portrait-art'), alt: name };
}

/** `식량 자원지 Lv.2` → `Lv.2 식량 자원지`(캡처 표기). 레벨이 없으면 그대로. */
export function plotTitle(title: string): string {
  const m = /^(.*) Lv\.(\d+)$/.exec(title);
  return m ? `Lv.${m[2]} ${m[1]}` : title;
}

export interface TileCardModel {
  index: number;
  kind: TileCardKind;
  name: string;
  /** 짐승·산적이 지키는 땅이면 그 그림 */
  portrait: TileCardPortrait | null;
  coords: string;
  /** `황야 (26,24)` */
  heading: string;
  /** 내구도(없으면 null) */
  hp: string | null;
  difficulty: { label: string; tier: string; sub: number; color: string } | null;
  /** `+120/시간` (자원지가 아니면 `+0/시간`) */
  yieldText: string;
  /** 생산 자원(아이콘용) */
  yieldRes: string;
  /** 점령에 드는 식량(`-N`, 점령할 수 없는 칸이면 null) */
  claimCost: number | null;
  teams: string[];
  buttons: TileCardButton[];
  /** 유적 건설처럼 두 버튼 밖의 보조 동작(있을 때만) */
  extra: TileCardButton | null;
}

export function tileCardKind(state: GameState, index: number): TileCardKind {
  const tile = state.tiles[index];
  const capital = state.factions.find((f) => f.capital === index);
  if (capital && capital.id === state.playerId) return 'my-capital';
  if (tile?.beast) return 'bandit';
  if (tile?.owner === state.playerId) return 'mine';
  if (tile?.owner) return 'enemy';
  return 'neutral';
}

function findAction(info: TileInfoModel, ...ids: string[]): TileActionModel | undefined {
  for (const id of ids) {
    const hit = info.actions.find((a) => a.id === id);
    if (hit) return hit;
  }
  return undefined;
}

function fromAction(id: TileCardButton['id'], label: string, a: TileActionModel, tone: TileCardButton['tone']): TileCardButton {
  return {
    id,
    label,
    action: a.id,
    disabled: !!a.disabled,
    tone,
    ...(a.reason ? { reason: a.reason } : {}),
    ...(a.detail ? { detail: a.detail } : {}),
  };
}

/** 내 땅의 [행군]: 주둔지면 출정, 다른 곳에 주둔 중이면 귀환, 옮길 수 있으면 부대 이동, 아니면 군대 목록. */
function marchButton(skin: Skin, info: TileInfoModel): TileCardButton {
  const label = t(skin, 'v2March', '행군');
  const sortie = findAction(info, 'sortie');
  if (sortie && !sortie.disabled) return fromAction('march', label, sortie, 'orange');
  const back = findAction(info, 'return-army');
  if (back && !back.disabled) return fromAction('march', label, back, 'orange');
  const station = findAction(info, 'station');
  if (station) return fromAction('march', label, station, 'orange');
  return { id: 'march', label, action: 'open:troops', disabled: false, tone: 'orange', detail: t(skin, 'troops', '군대') };
}

/** 다른 세력(AI) 영지면 [외교] — 예조 `외교` 탭에서 그 세력을 고른 채로 연다. */
export function diploButton(skin: Skin, state: GameState, index: number): TileCardButton | null {
  const owner = state.tiles[index]?.owner;
  const faction = owner ? state.factions.find((f) => f.id === owner) : undefined;
  if (!faction || faction.kind !== 'ai' || faction.eliminatedAt) return null;
  return { id: 'diplo', label: t(skin, 'v2Diplo', '외교'), action: `diplo:${faction.id}`, disabled: false, tone: 'blue' };
}

/** 동맹 세력 영지인가(지도 파란 테두리·카드 표시). */
export function isAllyTile(state: GameState, index: number): boolean {
  const owner = state.tiles[index]?.owner;
  return !!owner && state.diplomacy?.relations[owner]?.allied === true;
}

/**
 * 동맹·불가침 세력 영지를 점령하면 조약을 깨는 배신이 된다 → 확인 창 문구.
 * 점령은 막지 않고, 패널티는 core(onPlayerAttack)와 같은 식으로 미리 계산해 보여 준다(규칙·수치는 그대로).
 */
export function betrayalConfirm(skin: Skin, state: GameState, index: number): TileCardConfirm | null {
  const owner = state.tiles[index]?.owner;
  const d = state.diplomacy;
  const rel = owner ? d?.relations[owner] : undefined;
  if (!d || !rel || !owner || !isAttackForbidden(rel, state.clockMinutes)) return null;
  const name = state.factions.find((f) => f.id === owner)?.name ?? owner;
  const pact = rel.allied ? (rel.treaty ? '동맹·조약' : '동맹') : '불가침 조약';
  const justified = hasCasusBelli(state, owner);
  const count = d.betrayalCount + (justified ? 0 : 1);
  const mul = betrayalMultiplier(count) * casusBelliFactor(justified, d.modifiers ?? {});
  const R = specs.diplomacy.rules;
  const trust = Math.round(R.betrayalTrustLoss * mul);
  const disgrace = Math.round(R.betrayalDisgraceTurns * mul);
  const head = justified
    ? `정당한 명분이 있어 패널티가 줄어듭니다(×${Math.round(mul * 100) / 100}).`
    : `명분 없는 배신입니다(배신 ${count}회째, 패널티 ×${Math.round(mul * 100) / 100}).`;
  return {
    title: `${name}과(와)의 ${pact}을 깨고 점령할까요?`,
    text: `${head} ${name}의 신의 -${trust}, 오명 ${disgrace}턴, 다른 세력에도 소문이 퍼집니다.${rel.allied ? ' 동맹·저잣거리 거래·지원군이 끊깁니다.' : ''}`,
    yes: t(skin, 'v2BetrayClaim', '배신하고 점령'),
    no: t(skin, 'cancel', '취소'),
  };
}

/**
 * 타일 카드 버튼 분기.
 * - 내 거점·내 영토: [진입] + [행군]
 * - 짐승·산적이 지키는 자원지: [점령]만
 * - 무주지: [진입] + [점령]
 * - 다른 세력 영토: [진입] + [점령] + [외교]
 */
export function tileCardButtons(skin: Skin, state: GameState, info: TileInfoModel): TileCardButton[] {
  const kind = tileCardKind(state, info.index);
  const enterAction = findAction(info, 'enter');
  const enter: TileCardButton = enterAction
    ? fromAction('enter', t(skin, 'v2Enter', '진입'), { ...enterAction, detail: undefined }, 'gold')
    : { id: 'enter', label: t(skin, 'v2Enter', '진입'), action: 'enter', disabled: false, tone: 'gold' };
  const claimAction = findAction(info, 'attack', 'expand');
  const claim: TileCardButton = claimAction
    ? fromAction('claim', t(skin, 'v2Claim', '점령'), claimAction, 'green')
    : { id: 'claim', label: t(skin, 'v2Claim', '점령'), action: 'expand', disabled: true, tone: 'green' };
  if (kind === 'my-capital' || kind === 'mine') return [enter, marchButton(skin, info)];
  if (kind === 'bandit') return [claim];
  const confirm = claim.disabled ? null : betrayalConfirm(skin, state, info.index);
  if (confirm) claim.confirm = confirm;
  const diplo = diploButton(skin, state, info.index);
  return diplo ? [enter, claim, diplo] : [enter, claim];
}

/** 내 땅 카드 [영주 임명](공적 게이지) — 이미 영지면 영주 이름을 보여 준다. */
export function lordButton(skin: Skin, state: GameState, index: number): TileCardButton {
  const lord = lordOfTile(state, index);
  if (lord) {
    const name = lordNameOf(skin, lord);
    return { id: 'lord', label: `${t(skin, 'polLord', '영주')} ${name}`, action: 'v2:politics', disabled: false, tone: 'blue', detail: `${t(skin, 'polLoyalty', '충성')} ${Math.round(lord.loyalty)}` };
  }
  const threshold = POLITICS_RULES.appointment.meritThreshold;
  const { eligible, bestMerit } = topRetainer(state);
  const merit = eligible?.merit ?? bestMerit;
  return {
    id: 'lord',
    label: t(skin, 'polAppoint', '영주 임명'),
    action: `pol:appoint:${index}`,
    disabled: !eligible || !!state.politics?.pending,
    tone: 'blue',
    detail: `${t(skin, 'polMerit', '공적')} ${Math.min(merit, threshold)}/${threshold}`,
    ...(eligible ? {} : { reason: `${t(skin, 'polNeedMerit', '공적')} ${threshold} ${t(skin, 'polNeedMeritTail', '이상 신하가 필요합니다')}` }),
  };
}

export function tileCardModel(skin: Skin, state: GameState, index: number | null): TileCardModel | null {
  const info = tileInfo(skin, state, index);
  if (!info) return null;
  const tile = state.tiles[info.index];
  const kind = tileCardKind(state, info.index);
  const hpRow = info.rows.find((r) => r.id === 'hp')?.value ?? '—';
  const levelNum = state.phase === 'playing' && kind !== 'my-capital' ? tileLevel(state, info.index) : 0;
  const tier = levelNum > 0 ? tileLevelTier(levelNum) : null;
  const perHour = tilePerHour(tile);
  const plotRes = tile.plot ? specs.map.plots.find((p) => p.id === tile.plot?.kind)?.resource : undefined;
  const teams = garrisonTeams(state)
    .filter((team) => team.index === info.index)
    .map((team) => team.label);
  const ruin = info.actions.find((a) => a.id === 'build-ruin' && a.detail);
  const name = tile.plot ? plotTitle(info.title) : info.title;
  // 주인 없는 땅을 지키는 짐승·산적(자원지는 원작 편성의 대표)
  const wild = tile.beast ? (landArmySummary(state, tile.index)?.lead.name ?? tile.beast.name) : state.phase === 'playing' ? (tileGuards(state, tile.index)?.name ?? null) : null;
  return {
    index: info.index,
    kind,
    name,
    portrait: wild ? monsterPortrait(skin, wild) : null,
    coords: info.coords,
    heading: `${name} ${info.coords}`,
    hp: hpRow === '—' ? null : hpRow,
    difficulty: tier ? { label: `${tier.tier.name} ${tier.sub}`, tier: tier.tier.name, sub: tier.sub, color: tier.tier.color } : null,
    yieldText: `+${perHour}/${t(skin, 'hourShort', '시간')}`,
    yieldRes: plotRes ?? 'food',
    claimCost: kind === 'neutral' || kind === 'bandit' ? canClaim(state, info.index).foodCost : null,
    teams,
    buttons: tileCardButtons(skin, state, info),
    extra: ruin ? fromAction('march', ruin.detail ?? ruin.label, ruin, 'gold') : kind === 'mine' ? lordButton(skin, state, info.index) : null,
  };
}

// ── HUD ──

export interface HudItem {
  id: string;
  label: string;
  action: string;
  /** 배지 숫자(0이면 숨김, null 이면 배지 없음) */
  count: number | null;
  /** 보조 표시(행군 남은 시간 등) */
  sub?: string;
}

export interface WorldHudModel {
  resources: { id: 'food' | 'wood' | 'stone'; label: string; amount: number; perHour: number; full: boolean; fraction: number; action: string }[];
  /** 정치: 직할/한도 알약(누르면 정치 창). 초과면 over, 임명 건의가 있으면 pending */
  politics: {
    label: string;
    direct: number;
    cap: number;
    over: boolean;
    authority: number;
    pending: boolean;
    action: string;
    /** 3단계 반란 단계(평온이면 calm)와 배지 글자(거병 직전이면 남은 턴 포함) */
    stage: RebellionStage;
    badge: string;
  };
  /** 우측 2개: 엽전(금화) · 선물(보물상자) */
  extras: { id: 'coin' | 'gift'; label: string; value: number; action: string | null }[];
  /** 2×2 메뉴 드롭다운 */
  menu: HudItem[];
  profile: HudItem;
  /** 우측 세로 알림: 보상(보물상자)·모집·건설 — 진행 중인 것만 */
  queue: HudItem[];
  /** 행군 중이면 행군 아이콘 + 가장 짧은 남은 시간(없으면 null) */
  march: HudItem | null;
  /** 하단 오른쪽 위 퀘스트 한 줄(없으면 null) */
  quest: HudItem | null;
  /** 우상단 세로 줄: 전체 지도 */
  map: HudItem;
  /** 좌하단: 영지로 */
  bottomLeft: HudItem[];
  /** 우하단: 군대 */
  bottomRight: HudItem[];
}

/** 월드맵 하단에 두면 안 되는 액션(영웅·상점·부대 편성은 영지 화면 전용). */
export const FIELD_BOTTOM_FORBIDDEN = ['open:heroes', 'open:shop', 'open:army'] as const;

export function worldHudModel(skin: Skin, state: GameState, hud: HudModel): WorldHudModel {
  const chests = (state.chests ?? []).length;
  const recruits = (state.recruits ?? []).length + (state.trainings ?? []).length;
  const quest = hud.quests.find((q) => !q.done) ?? null;
  const queue: HudItem[] = [{ id: 'reward', label: t(skin, 'v2QueueReward', '보상'), action: 'chest:popup', count: chests }];
  if (state.phase === 'playing') queue.push({ id: 'wheel', label: t(skin, 'wheel', '돌림판'), action: 'v2:wheel', count: wheelSpinsLeft(state) });
  if (state.phase === 'playing') queue.push({ id: 'delegate', label: t(skin, 'dlgQueue', '대기열'), action: 'v2:delegate', count: (state.delegation ?? []).filter((q) => q.running).length });
  if (recruits > 0) queue.push({ id: 'recruit', label: t(skin, 'v2QueueRecruit', '모집'), action: 'v2:recruit', count: recruits });
  if (hud.buildCount > 0) queue.push({ id: 'build', label: t(skin, 'v2QueueBuild', '건설'), action: 'v2:builds', count: hud.buildCount });
  const politics = ensurePolitics(state);
  const direct = directSummary(state);
  const rebellion = politics.rebellion;
  const stage = rebellion?.stage ?? 'calm';
  const urgent = !!rebellion && (!!rebellion.demand || !!rebellion.ultimatum || !!rebellion.war);
  const succession = !!politics.pendingSuccession;
  if (politics.pending || urgent || succession) {
    queue.push({ id: 'politics', label: urgent ? rebellionStageLabel(skin, stage) : succession ? t(skin, 'polQueueSuccession', '상속') : t(skin, 'polQueue', '임명'), action: 'v2:politics', count: 1 });
  }
  const countdown = rebellion?.ultimatum ? Math.max(0, rebellion.ultimatum.endsTurn - politicsTurnOf(state.clockMinutes)) : null;
  const badge = stage === 'calm' ? '' : countdown !== null ? `${rebellionStageLabel(skin, stage)} ${countdown}` : rebellionStageLabel(skin, stage);
  return {
    resources: hud.resources.map((r) => ({
      id: r.id,
      label: r.label,
      amount: r.amount,
      perHour: r.perHour,
      full: r.cap > 0 && r.amount >= r.cap,
      fraction: r.fraction,
      action: `production:${r.id}`,
    })),
    politics: {
      label: t(skin, 'polDirect', '직할'),
      direct: direct.direct,
      cap: direct.cap,
      over: direct.overflow > 0,
      authority: Math.round(politics.authority),
      pending: !!politics.pending || succession,
      action: 'v2:politics',
      stage,
      badge,
    },
    extras: [
      { id: 'coin', label: t(skin, 'v2Coin', t(skin, 'gold', '엽전')), value: Math.round(state.resources.coin), action: null },
      { id: 'gift', label: t(skin, 'v2Gift', '선물'), value: chests, action: 'chest:popup' },
    ],
    menu: [
      { id: 'settings', label: t(skin, 'settings', '설정'), action: 'open:menu', count: null },
      { id: 'help', label: t(skin, 'v2Guide', '안내'), action: 'open:help', count: null },
      { id: 'shop', label: t(skin, 'shop', '상점'), action: 'open:shop', count: null },
      { id: 'recruit', label: t(skin, 'recruitTab', '병사 모집'), action: 'v2:recruit', count: null },
      { id: 'time', label: t(skin, 'endTurn', '시간 보내기'), action: 'v2:advance', count: null },
      { id: 'save', label: t(skin, 'save', '저장'), action: 'v2:save', count: null },
      { id: 'title', label: t(skin, 'newGame', '새 게임'), action: 'v2:title', count: null },
    ],
    profile: { id: 'profile', label: t(skin, 'alliance', '연맹·세력'), action: 'open:alliance', count: null },
    queue,
    march:
      state.marches.length > 0
        ? { id: 'march', label: t(skin, 'marching', '행군'), action: 'toggle-march', count: state.marches.length, sub: hud.marchNext }
        : null,
    map: { id: 'map', label: t(skin, 'worldMap', '전체 지도'), action: 'v2:worldmap', count: null },
    quest: quest ? { id: 'quest', label: quest.text, action: 'open:quest', count: null } : null,
    bottomLeft: [{ id: 'home', label: t(skin, 'v2Home', '영지로'), action: 'toggle-view', count: null }],
    bottomRight: [{ id: 'army', label: t(skin, 'troops', '군대'), action: 'open:troops', count: null }],
  };
}

// ── 행군 표시 ──

export interface MarchBadge {
  id: number;
  /** 남은 시간 `m:ss` */
  timer: string;
  secondsLeft: number;
}

export function marchBadges(state: GameState): MarchBadge[] {
  const now = nowSec(state);
  return state.marches.map((m) => {
    const left = Math.max(0, m.arriveAt - now);
    return { id: m.id, timer: fmtDuration(left), secondsLeft: left };
  });
}

/** 숫자 배지 표기(99 초과는 `99+`, 0 은 빈 문자열). */
export function badgeLabel(count: number | null): string {
  if (count === null || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

/** 큰 수를 HUD 알약에 맞게 줄인다(12,345 → `12.3K`). */
export function compactNumber(n: number): string {
  const v = Math.round(n);
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (Math.abs(v) >= 10_000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return v.toLocaleString('en-US');
}
