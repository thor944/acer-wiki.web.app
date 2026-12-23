/**
 * v2 군대 화면 모델(순수 함수). DOM 없이 게임 상태에서 화면에 보일 값만 뽑는다.
 *
 * - 군대 선택(출정): 목표 칸 머리띠 · 팀 카드(체크 순번 · 위치 · 유닛 · 행군 시간/가속) · 선택함 N/5
 * - 현재 지역의 군대: [수비측] 이 칸을 지키는 팀 · [공격측] 이 칸으로 오는 적
 * - 군대 창 3탭: 모든 군대(보유 군대) · 영지(토지 단계별 수량·점수) · 전투 보고
 * - 보물상자 카드(열기 → 수령) · 생산량 정보(자원지/건물 표 + 합계)
 *
 * 규칙(출정 가능 여부·행군 시간·생산량·점수)은 모두 `src/core` 결과를 그대로 쓴다.
 */
import { specs } from '../spec';
import { DISPATCH_MAX, difficultyBadge, dispatchArmies, dispatchCheck, dispatchKind, troopCards, type TroopCard, type TroopStatus } from '../core/dispatch';
import { battleCard, battleLog } from '../core/battle-log';
import { formatBattleClock } from '../core/battle-field';
import { nearCapitalMul, nowSec, secondsPerTileFor } from '../core/march';
import { productionInfo, type ProductionResource } from '../core/production';
import { territorySummary } from '../core/recruit-view';
import { capitalIndex, holdingBuildingDef } from '../core/territory';
import { pendingChests, sumRewards } from '../core/treasure';
import type { BattleRewards, GameState, TroopStack } from '../core/types';
import { classLabel, resourceName, t, type Skin } from '../skins';
import { fmtClock, tileInfo } from '../ui/model';
import { clock3 } from './interior-model';
import { defenderSide } from '../core/combat';
import { summarizeMatchup } from '../core/classCounter';

// ── 공통 ──

/** 칸 이름 + 좌표: `황야(26,24)`. */
export function placeLabel(skin: Skin, state: GameState, index: number | null): string {
  if (index === null || index < 0) return '';
  const tile = state.tiles[index];
  if (!tile) return '';
  const title = tileInfo(skin, state, index)?.title ?? '';
  return `${title}(${tile.x},${tile.y})`;
}

/** 유닛 구성의 행군 속도(칸/시간) — 가장 느린 병종 기준. */
export function tilesPerHour(units: readonly TroopStack[]): number {
  if (units.length === 0) return 0;
  return Math.round(3600 / secondsPerTileFor(units.map((u) => u.soldierId)));
}

export const STATUS_TEXT: Record<TroopStatus, string> = {
  idle: '대기 중',
  stationed: '주둔 중',
  marching: '행군 중',
  garrison: '수비 중',
  empty: '병력 없음',
};

/** 군대 카드 한 장(모든 군대 · 현재 지역의 군대 공통). */
export interface TeamCardModel {
  id: string;
  name: string;
  /** 오른쪽 위 밑줄 글자: 위치(`황야(26,24)`) 또는 속도(`62칸/시간`) */
  corner: string;
  /** 위치 칸(누르면 그 칸으로 이동), 없으면 null */
  cornerIndex: number | null;
  units: TroopStack[];
  /** 유닛 대신 보일 글(적 병력 등) */
  unitsText: string | null;
  status: string;
  statusId: TroopStatus | 'enemy';
  chests: number;
}

function teamName(_card: TroopCard, i: number): string {
  return `팀 ${i + 1}`;
}

function teamCard(skin: Skin, state: GameState, card: TroopCard, i: number, corner: 'place' | 'speed'): TeamCardModel {
  const speed = tilesPerHour(card.units);
  return {
    id: card.id,
    name: teamName(card, i),
    corner: corner === 'speed' ? (speed > 0 ? `${speed}${t(skin, 'tilesPerHour', '칸/시간')}` : '') : card.at === null ? STATUS_TEXT.marching : placeLabel(skin, state, card.at),
    cornerIndex: corner === 'place' ? card.at : null,
    units: card.units,
    unitsText: null,
    status: STATUS_TEXT[card.status],
    statusId: card.status,
    chests: card.chests,
  };
}

// ── 군대 선택(출정) ──

export interface DispatchCardModel {
  id: string;
  name: string;
  place: string;
  placeIndex: number | null;
  units: TroopStack[];
  /** `0:00:07`, 행군 중이면 null */
  time: string | null;
  /** `(거점 주변 4배 가속)` 같은 덧말 */
  boost: string | null;
  /** 시간 대신 보일 글(`행군 중` · 출정 불가 사유) */
  note: string | null;
  checked: boolean;
  /** 고른 순서(1부터), 안 골랐으면 null */
  order: number | null;
  selectable: boolean;
  /** 이 팀과 지키는 적의 병과 상성(무관이면 null) */
  counter: CounterBadge | null;
}

export type CounterTone = 'advantage' | 'disadvantage' | 'mixed';

/** 상성 배지: `▲ 우위` · `▼ 열세` · `▲▼ 상성 혼재` */
export interface CounterBadge {
  tone: CounterTone;
  text: string;
}

const COUNTER_TEXT: Record<CounterTone, string> = { advantage: '▲ 우위', disadvantage: '▼ 열세', mixed: '▲▼ 상성 혼재' };

function classesOf(soldierIds: readonly string[]): string[] {
  const out = new Set<string>();
  for (const id of soldierIds) {
    const cls = specs.soldiers.soldiers.find((s) => s.id === id)?.classId;
    if (cls) out.add(cls);
  }
  return [...out];
}

/** 내 병사 무리 vs 적 병과 → 배지(무관이면 null). */
export function counterBadge(mine: readonly string[], foeClasses: readonly string[]): CounterBadge | null {
  const tone = summarizeMatchup(classesOf(mine), foeClasses);
  return tone === 'neutral' ? null : { tone, text: COUNTER_TEXT[tone] };
}

/** 칸을 지키는 적의 병과(야수·빈 땅이면 빈 목록). */
function foeOf(skin: Skin, state: GameState, index: number): { classes: string[]; label: string | null } {
  const tile = state.tiles[index];
  if (!tile || tile.owner === state.playerId) return { classes: [], label: null };
  const units = defenderSide(state, tile).units;
  const classes = [...new Set(units.map((u) => u.classId))].filter((c) => specs.soldiers.classes.some((k) => k.id === c));
  if (classes.length === 0) return { classes, label: null };
  const names = classes.map((c) => classLabel(skin, c, specs.soldiers.classes.find((k) => k.id === c)?.name ?? c));
  return { classes, label: names.join('·') };
}

export interface DispatchWindowModel {
  index: number;
  /** 머리띠 제목(칸 이름) */
  title: string;
  /** attack = 적 땅 공격(칼), claim = 빈 땅 점령(깃발) */
  kind: 'attack' | 'claim';
  /** 난이도 배지(`쉬움 1`), 주인 있는 땅이면 null */
  badge: { label: string; color: string } | null;
  /** 주인 표기(`본인의 영지` · `○○의 영지`) */
  owner: string | null;
  cards: DispatchCardModel[];
  count: number;
  max: number;
  /** 지키는 적 병과 표기(`창병·궁병`), 없으면 null */
  foeClasses: string | null;
  /** 고른 팀 전체와 적의 상성(전투 예측 카드) */
  selectedCounter: CounterBadge | null;
}

function boostText(skin: Skin, state: GameState, index: number): string | null {
  const plan = dispatchCheck(state, index).plan;
  if (!plan || !plan.ok) return null;
  if (plan.via !== null && plan.speedMul > 1) return `(${t(skin, 'outpost', '초소')} ${plan.speedMul}${t(skin, 'boostTimes', '배 가속')})`;
  const near = nearCapitalMul(state, capitalIndex(state));
  if (plan.nearTiles > 0 && near > 1) return `(${t(skin, 'nearCapital', '거점 주변')} ${near}${t(skin, 'boostTimes', '배 가속')})`;
  return null;
}

export function dispatchWindowModel(skin: Skin, state: GameState, index: number, selected: readonly string[]): DispatchWindowModel {
  const tile = state.tiles[index];
  const info = tileInfo(skin, state, index);
  const owner = tile?.owner ? state.factions.find((f) => f.id === tile.owner) : undefined;
  const badge = difficultyBadge(state, index);
  const boost = boostText(skin, state, index);
  const foe = foeOf(skin, state, index);
  const armies = dispatchArmies(state, index);
  const cards = armies.map((c, i): DispatchCardModel => {
    const order = selected.indexOf(c.id);
    const marching = c.at === null && c.units.length > 0;
    return {
      id: c.id,
      name: `팀 ${i + 1}`,
      place: marching ? placeLabel(skin, state, index) : placeLabel(skin, state, c.at),
      placeIndex: marching ? index : c.at,
      units: c.units,
      time: !marching && c.marchSeconds !== null ? clock3(c.marchSeconds) : null,
      boost: c.selectable && c.marchSeconds !== null ? boost : null,
      note: marching ? STATUS_TEXT.marching : c.selectable || c.marchSeconds !== null ? null : c.reason,
      checked: order >= 0,
      order: order >= 0 ? order + 1 : null,
      selectable: c.selectable,
      counter: counterBadge(
        c.units.map((u) => u.soldierId),
        foe.classes,
      ),
    };
  });
  // 고른 카드가 위로(캡처: 선택한 팀이 맨 위 노란 카드)
  cards.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  return {
    index,
    title: info?.title ?? `(${tile?.x ?? 0},${tile?.y ?? 0})`,
    kind: dispatchKind(state, index),
    badge: owner ? null : { label: badge.label, color: badge.color },
    owner: owner ? (owner.id === state.playerId ? t(skin, 'myLand', '본인의 영지') : `${owner.name}${t(skin, 'ownersLand', '의 영지')}`) : null,
    cards,
    count: selected.length,
    max: DISPATCH_MAX,
    foeClasses: foe.label,
    selectedCounter: counterBadge(
      armies.filter((c) => selected.includes(c.id)).flatMap((c) => c.units.map((u) => u.soldierId)),
      foe.classes,
    ),
  };
}

// ── 현재 지역의 군대 ──

export type LocalSide = 'defense' | 'attack';

export interface LocalArmyModel {
  index: number;
  side: LocalSide;
  /** 리본 글: `수비군` · `공격군` */
  ribbon: string;
  count: number;
  max: number;
  cards: TeamCardModel[];
}

export function localArmyModel(skin: Skin, state: GameState, index: number, side: LocalSide): LocalArmyModel {
  if (side === 'defense') {
    const cards = troopCards(state)
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.at === index && c.units.length > 0)
      .map(({ c, i }) => teamCard(skin, state, c, i, 'speed'));
    return { index, side, ribbon: t(skin, 'defenders', '수비군'), count: cards.length, max: DISPATCH_MAX, cards };
  }
  const now = state.clockMinutes;
  const cards = state.invasion.threats
    .filter((th) => th.against === 'player' && th.targetIndex === index && th.detectedAt <= now)
    .map((th): TeamCardModel => {
      const faction = state.factions.find((f) => f.id === th.factionId);
      return {
        id: `threat:${th.id}`,
        name: faction?.name ?? th.factionId,
        corner: clock3(Math.max(0, th.arrivesAt * 60 - nowSec(state))),
        cornerIndex: null,
        units: [],
        unitsText: `${t(skin, 'troopsCount', '병력')} ${th.troops}${t(skin, 'unitsShort', '기')}`,
        status: t(skin, 'incoming', '진격 중'),
        statusId: 'enemy',
        chests: 0,
      };
    });
  return { index, side, ribbon: t(skin, 'attackers', '공격군'), count: cards.length, max: DISPATCH_MAX, cards };
}

// ── 군대 창: 모든 군대 ──

export interface AllArmiesModel {
  count: number;
  cards: TeamCardModel[];
}

export function allArmiesModel(skin: Skin, state: GameState): AllArmiesModel {
  const cards = troopCards(state).map((c, i) => teamCard(skin, state, c, i, 'place'));
  return { count: cards.length, cards };
}

// ── 군대 창: 영지 ──

export interface TerritoryRowModel {
  tierId: string;
  /** `쉬움(Lv.1~5) 토지 수량: 2` */
  label: string;
  /** `(1개당 +2 포인트)` */
  sub: string;
  points: number;
  count: number;
  color: string;
}

export interface TerritoryTabModel {
  total: number;
  score: number;
  /** 거점 휴전: 남은 시간(`0:12:00`) 또는 `종료됨` */
  truce: string;
  truceActive: boolean;
  desc: string;
  rows: TerritoryRowModel[];
}

export function territoryTabModel(skin: Skin, state: GameState): TerritoryTabModel {
  const sum = territorySummary(state);
  const capital = state.tiles[capitalIndex(state)];
  const left = capital && capital.protectionUntil > state.clockMinutes ? Math.max(0, capital.protectionUntil * 60 - nowSec(state)) : 0;
  const active = left > 0;
  const bonus = sum.bonus.step > 0 ? ` ${t(skin, 'chestBonus', '보물상자 보너스')}: ${t(skin, 'resources', '자원')} +${sum.bonus.resourcePct}%.` : '';
  return {
    total: sum.total,
    score: sum.score,
    truce: active ? clock3(left) : t(skin, 'truceEnded', '종료됨'),
    truceActive: active,
    desc: active
      ? `${t(skin, 'capitalTruceOn', '거점 휴전 중에는 적이 거점을 공격하지 않습니다.')}${bonus}`
      : `${t(skin, 'capitalTruceOff', '거점 휴전 시간이 종료되었습니다. 거점이 적군에게 함락되면 패배합니다.')}${bonus}`,
    rows: sum.tiers.map((r) => ({
      tierId: r.tierId,
      label: `${r.name} ${t(skin, 'landCountShort', '토지 수량')}: ${r.count}`,
      sub: `(Lv.${r.fromLevel}~${r.toLevel}: ${t(skin, 'perLand', '1개당')} +${r.pointsPerLand} ${t(skin, 'points', '포인트')})`,
      points: r.points,
      count: r.count,
      color: r.color,
    })),
  };
}

// ── 군대 창: 전투 보고 ──

export interface ReportCardModel {
  id: number;
  won: boolean;
  badge: string;
  time: string;
  lines: string[];
  replayable: boolean;
}

export function reportCards(skin: Skin, state: GameState): ReportCardModel[] {
  return battleLog(state).map((entry) => {
    const c = battleCard(state, entry);
    const where = placeLabel(skin, state, c.index) || `(${c.x},${c.y})`;
    return {
      id: c.id,
      won: c.won,
      badge: c.won ? t(skin, 'victory', '승리') : t(skin, 'defeatShort', '패배'),
      time: fmtClock(c.at),
      lines: [
        `${where}${t(skin, 'battleHappened', '에서 전투가 일어났습니다.')}${c.defense ? ` (${t(skin, 'defenseBattle', '방어전')})` : ''}`,
        `${t(skin, 'battleDuration', '전투 소요 시간')}: ${clock3(Math.round(c.durationMs / 1000))}`,
        `${t(skin, 'battleArmies', '참전 군대 수')}: ${c.armies}`,
        `${t(skin, 'kills', '처치 수')}: ${c.kills}`,
        `${t(skin, 'deaths', '사망 수')}: ${c.deaths}`,
      ],
      replayable: c.replayable,
    };
  });
}

/** 전투 소요 시간 원래 표기(전투 화면과 같은 `m:ss.s`) — 테스트·툴팁용. */
export function battleClock(ms: number): string {
  return formatBattleClock(ms);
}

// ── 보물상자 카드 ──

export interface ChestCardModel {
  /** closed = [열기], opened = 보상 + [수령], none = 받을 상자 없음 */
  step: 'closed' | 'opened' | 'none';
  /** `보물상자(나무)` 또는 `보물상자(나무) 외 2개` */
  title: string;
  grade: string;
  count: number;
  rewards: { key: string; amount: number }[];
}

export function chestCardModel(skin: Skin, state: GameState): ChestCardModel {
  const list = pendingChests(state);
  if (list.length === 0) return { step: 'none', title: t(skin, 'chest', '보물상자'), grade: 'wood', count: 0, rewards: [] };
  const unopened = list.filter((c) => !c.opened);
  const step = unopened.length > 0 ? 'closed' : 'opened';
  const shown = step === 'closed' ? unopened : list;
  const first = shown[0];
  const more = shown.length > 1 ? ` ${t(skin, 'andMore', '외')} ${shown.length - 1}${t(skin, 'countShort', '개')}` : '';
  const rewards: BattleRewards = step === 'opened' ? sumRewards(list.map((c) => c.chest.rewards)) : {};
  return {
    step,
    title: `${t(skin, 'chest', '보물상자')}(${first.chest.name.replace(/\s*보물상자$/, '')})${more}`,
    grade: first.chest.grade,
    count: shown.length,
    rewards: Object.entries(rewards)
      .filter(([, v]) => typeof v === 'number' && v !== 0)
      .map(([key, v]) => ({ key, amount: v as number })),
  };
}

// ── 생산량 정보 ──

export interface ProductionRowModel {
  id: string;
  kind: 'building' | 'plot';
  name: string;
  /** `+120` 또는 `-` */
  amount: string;
  /** `2` 또는 `-` */
  count: string;
  /** 그림: 영지 건물 id(`farm`) 또는 자원지 종류·레벨 */
  art: { building: string } | { plot: string; level: number } | null;
}

export interface ProductionWindowModel {
  resource: ProductionResource;
  rows: ProductionRowModel[];
  sums: { key: string; label: string; value: string; total?: boolean }[];
  stock: string;
}

const fmt1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** 표: 그 자원을 내는 자원 건물(농장·벌목장·채석장) 한 줄 + 일반 영토 + 자원지 Lv.5 → Lv.1. 없으면 `-`. */
export function productionWindowModel(skin: Skin, state: GameState, resource: ProductionResource): ProductionWindowModel {
  const info = productionInfo(state, resource);
  const rows: ProductionRowModel[] = [];
  const holdingDefs = specs.territory.holding.buildings.filter((b) => b.resource === resource);
  for (const def of holdingDefs) {
    const hits = info.rows.filter((r) => r.kind === 'building' && r.id.startsWith(`holding:${def.id}:`));
    const total = hits.reduce((n, r) => n + r.total, 0);
    const count = hits.reduce((n, r) => n + r.count, 0);
    rows.push({ id: `holding:${def.id}`, kind: 'building', name: holdingBuildingDef(def.id)?.name ?? def.name, amount: count > 0 ? `+${fmt1(total)}` : '-', count: count > 0 ? String(count) : '-', art: { building: def.id } });
  }
  // 거점 자원 건물(지금 스펙엔 없음)도 같은 방식으로 붙인다.
  for (const r of info.rows.filter((x) => x.kind === 'building' && !x.id.startsWith('holding:'))) {
    rows.push({ id: r.id, kind: 'building', name: `${r.name} Lv.${r.level}`, amount: `+${fmt1(r.total)}`, count: String(r.count), art: null });
  }
  // 일반 영토(자원지가 아닌 내 땅): 식량·목재·석재 각각
  const general = info.rows.find((r) => r.id === 'general');
  rows.push({ id: 'general', kind: 'plot', name: t(skin, 'generalTile', '일반 영토'), amount: general ? `+${fmt1(general.total)}` : '-', count: general ? String(general.count) : '-', art: null });
  const levels = Object.keys(specs.map.plotLevelScale)
    .map(Number)
    .sort((a, b) => b - a);
  for (const plot of specs.map.plots.filter((p) => p.resource === resource)) {
    for (const level of levels) {
      const hit = info.rows.find((r) => r.id === `plot:${plot.id}:${level}`);
      rows.push({ id: `plot:${plot.id}:${level}`, kind: 'plot', name: `Lv.${level} ${plot.name}`, amount: hit ? `+${fmt1(hit.total)}` : '-', count: hit ? String(hit.count) : '-', art: { plot: plot.id, level } });
    }
  }
  const sums: ProductionWindowModel['sums'] = [
    { key: 'base', label: t(skin, 'baseProduction', '기본 생산량'), value: fmt1(info.baseRate) },
    { key: 'plot', label: t(skin, 'plotProduction', '자원지 생산량'), value: fmt1(info.plotRate) },
  ];
  if (resource === 'food') sums.push({ key: 'upkeep', label: t(skin, 'soldierUpkeep', '병사 식량 소비'), value: `-${fmt1(info.upkeep)}` });
  sums.push({ key: 'total', label: t(skin, 'totalPerHour', '총 생산량/시간'), value: fmt1(info.totalRate), total: true });
  return {
    resource,
    rows,
    sums,
    stock: `${t(skin, 'stockCap', '현재 자원/수용량')}: ${info.amount}/${info.cap}`,
  };
}

export const PRODUCTION_TAB_LABEL: Record<ProductionResource, string> = { food: '식량', wood: '목재', stone: '석재' };

export function productionTabLabel(skin: Skin, id: ProductionResource): string {
  return resourceName(skin, id, PRODUCTION_TAB_LABEL[id]);
}
