/**
 * v2 영지 안(본성) 화면 모델(순수 함수). DOM 없이 게임 상태에서 화면에 보일 값만 뽑는다.
 *
 * - 성 장면: 내성(거점) · 마당 건물 · 빈 부지 · 성벽 · 성문 밖 병사
 * - 하단 HUD: 좌 [월드맵으로] · 우 [생산량][건설][군대] · 그 위 진행 표시(행군·건설·모집)
 * - 건물 정보 창: 레벨 비교표 · 해금 알림 · 업그레이드 조건/비용
 * - 건물 목록 · 건설 대기열 · 행군 목록
 *
 * 규칙 판단(지을 수 있나, 비용, 시간)은 모두 `src/core` 함수 결과를 그대로 쓰고, 값은 `data/specs` 에서 읽는다.
 */
import { allianceSlotsForLevel } from '../core/embassy';
import { dailyTradeLimit, marketFeePct } from '../core/market';
import { specs } from '../spec';
import { activeBuilds, armyCap, squadCap, buildMinutes, buildTimeReductionPct, buildingDef, buildingLevel, canBuild, queuedBuilds, storageCapFor, territoryCount } from '../core/management';
import { nowSec, squadsAt } from '../core/march';
import { teamKey } from '../core/squads';
import { buildListEntries, costLines, type CostLine } from '../core/recruit-view';
import { openSlotIndex } from '../core/governance';
import { canResearchAny } from '../core/policy-research';
import { HOSPITAL_ID, hospitalTimeReductionPct, woundChanceFor } from '../core/hospital';
import { capitalIndex, castleBuildingAt, castleCellCount, isKeepCell, syncCastleLayout } from '../core/territory';
import type { GameState, MarchState } from '../core/types';
import { buildingName, t, type Skin } from '../skins';
import type { HudItem } from './world-model';
import { econInt } from '../core/economy';

// ── 시간 표기 ──

/** 초 → 늘 `h:mm:ss`(캡처의 대기열·목록 표기). */
export function clock3(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 초 → `m:ss`(한 시간 넘으면 `h:mm:ss`) — 건물 위 타이머. */
export function clockShort(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 3600) return clock3(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 건설이 끝날 때까지 남은 초(건설 중이 아니면 null). 건설 종료 시각은 게임 분 단위다. */
export function buildSecondsLeft(state: GameState, id: string): number | null {
  const b = state.buildings.find((x) => x.id === id);
  if (!b || b.buildEndsAt === null) return null;
  return Math.max(0, b.buildEndsAt * 60 - nowSec(state));
}

export function nameOfBuilding(skin: Skin, id: string): string {
  const def = buildingDef(id);
  return def ? buildingName(skin, def) : id;
}

// ── 성 장면 ──

export interface CastleCellModel {
  cell: number;
  col: number;
  row: number;
  /** building = 지었거나 건설 중, lot = 지을 수 있는 빈 부지, empty = 풀밭 */
  kind: 'building' | 'lot' | 'empty';
  /** 그 칸의 건물(빈 부지면 그 자리에 설 건물) */
  id: string | null;
  name: string;
  level: number;
  /** 건설 중이면 남은 시간 `m:ss` */
  timer: string | null;
}

export interface CastleSceneModel {
  cols: number;
  rows: number;
  keep: { id: 'capital'; name: string; level: number; timer: string | null; cells: number[] };
  cells: CastleCellModel[];
  wall: { id: string; name: string; level: number; timer: string | null };
  /** 성문 밖에 선 병사(최대 `CAMP_MAX`) */
  camp: { soldierId: string; level: number }[];
}

export const CAMP_MAX = 6;
/** 한 번에 보이는 빈 부지 수 = 동시에 진행하는 건설 슬롯 수 */
export const LOT_MAX = specs.management.build.slots;

function timerOf(state: GameState, id: string): string | null {
  const left = buildSecondsLeft(state, id);
  return left === null ? null : clockShort(left);
}

export function castleSceneModel(skin: Skin, state: GameState): CastleSceneModel {
  const C = specs.territory.castle;
  syncCastleLayout(state);
  const cells: CastleCellModel[] = [];
  // 빈 부지는 해금된 건물만, 건설 슬롯 수만큼 보인다. 건물 목록 순서(지을 수 있는 것 먼저)를 따른다.
  const lotOf = new Map<number, string>();
  for (const entry of buildListEntries(state)) {
    if (lotOf.size >= LOT_MAX) break;
    if (entry.unlockAt !== null) continue;
    const cell = (C.layout as Record<string, number | undefined>)[entry.id];
    if (cell !== undefined) lotOf.set(cell, entry.id);
  }
  for (let cell = 0; cell < castleCellCount(); cell += 1) {
    if (isKeepCell(cell)) continue;
    const col = cell % C.cols;
    const row = Math.floor(cell / C.cols);
    const id = castleBuildingAt(state, cell);
    if (id) {
      cells.push({ cell, col, row, kind: 'building', id, name: nameOfBuilding(skin, id), level: buildingLevel(state, id), timer: timerOf(state, id) });
      continue;
    }
    const lot = lotOf.get(cell) ?? null;
    cells.push({ cell, col, row, kind: lot ? 'lot' : 'empty', id: lot, name: lot ? nameOfBuilding(skin, lot) : '', level: 0, timer: null });
  }
  const camp: { soldierId: string; level: number }[] = [];
  for (const squad of [...squadsAt(state, capitalIndex(state)), ...state.reserve]) {
    if (squad.count <= 0 || camp.some((c) => c.soldierId === squad.soldierId)) continue;
    camp.push({ soldierId: squad.soldierId, level: squad.level });
  }
  return {
    cols: C.cols,
    rows: C.rows,
    keep: { id: 'capital', name: nameOfBuilding(skin, 'capital'), level: buildingLevel(state, 'capital'), timer: timerOf(state, 'capital'), cells: [...C.keepCells] },
    cells,
    wall: { id: C.wall.id, name: nameOfBuilding(skin, C.wall.id), level: buildingLevel(state, C.wall.id), timer: timerOf(state, C.wall.id) },
    camp: camp.slice(0, CAMP_MAX),
  };
}

// ── 하단 HUD ──

export interface InteriorHudModel {
  /** 좌하단: 월드맵으로 */
  back: HudItem;
  /** 우하단: 생산량 · 건설(건물 목록) · 군대 */
  dock: HudItem[];
  /** 우측 진행 표시: 행군 · 건설 · 모집(진행 중인 것만, 위에서 아래로) */
  progress: HudItem[];
  quest: HudItem | null;
}

/** 영지 안 하단 버튼. 월드맵 하단에는 두지 않는 `부대 편성`(군대)이 여기 들어간다. */
export function interiorHudModel(skin: Skin, state: GameState, quest: HudItem | null): InteriorHudModel {
  const progress: HudItem[] = [];
  if (state.marches.length > 0) {
    const next = Math.min(...state.marches.map((m) => m.arriveAt - nowSec(state)));
    progress.push({ id: 'march', label: t(skin, 'marchList', '행군 목록'), action: 'v2:marches', count: state.marches.length, sub: clockShort(next) });
  }
  const builds = activeBuilds(state);
  if (builds.length > 0) {
    const next = Math.min(...builds.map((b) => buildSecondsLeft(state, b.id) ?? 0));
    progress.push({ id: 'build', label: t(skin, 'buildQueue', '건설 대기열'), action: 'v2:builds', count: builds.length + queuedBuilds(state).length, sub: clockShort(next) });
  }
  const recruits = (state.recruits ?? []).length;
  if (recruits > 0) {
    const next = Math.min(...state.recruits.map((r) => r.endsAt * 60 - nowSec(state)));
    progress.push({ id: 'recruit', label: t(skin, 'recruitQueue', '모집 대기열'), action: 'v2:recruit', count: recruits, sub: clockShort(next) });
  }
  return {
    back: { id: 'back', label: t(skin, 'backToWorld', '월드맵으로'), action: 'toggle-view', count: null },
    dock: [
      { id: 'production', label: t(skin, 'productionInfo', '생산량 정보'), action: 'production:food', count: null },
      { id: 'build', label: t(skin, 'buildingList', '건물 목록'), action: 'v2:build-list', count: null },
      { id: 'army', label: t(skin, 'localArmy', '현재 지역의 군대'), action: 'v2:local-army', count: null },
    ],
    progress,
    quest,
  };
}

// ── 건물 정보 창 ──

/** 건물 창 두 번째 탭. `ready: false` 면 탭을 숨긴다(규칙·화면이 아직 없는 건물). */
export const BUILDING_SECOND_TAB: Record<string, { id: string; label: string; ready: boolean }> = {
  barracks: { id: 'recruit', label: '병사 모집', ready: true },
  stable: { id: 'recruit', label: '병사 모집', ready: true },
  factory: { id: 'recruit', label: '병사 모집', ready: true },
  capital: { id: 'policy', label: '내정', ready: true },
  hospital: { id: 'heal', label: '부상병 치료', ready: true },
  embassy: { id: 'diplo', label: '외교', ready: true },
  unionMarket: { id: 'trade', label: '거래', ready: true },
  research: { id: 'research', label: '정책 연구', ready: true },
  smithy: { id: 'gear', label: '장비', ready: true },
  drill: { id: 'train', label: '병사 훈련', ready: true },
  heroHall: { id: 'heroes', label: '공봉 영웅', ready: true },
};

/** 탭이 셋인 건물의 세 번째 탭(대장간 `전용`). */
export const BUILDING_THIRD_TAB: Record<string, { id: string; label: string }> = {
  smithy: { id: 'exclusive', label: '전용' },
};

/** 건물 창 탭. 상태를 주면 거점 `내정` 탭에 반포할 빈 칸이 있을 때 NEW 배지를 단다. */
export function buildingTabs(id: string, state?: GameState): { id: string; label: string; badge?: string | null }[] {
  const second = BUILDING_SECOND_TAB[id];
  if (!second?.ready) return [];
  const badge =
    (id === 'capital' && state && openSlotIndex(state) !== null) || (id === 'research' && state && canResearchAny(state)) ? 'NEW' : null;
  return [
    { id: 'info', label: '건물 정보' },
    { id: second.id, label: second.label, badge },
    ...(BUILDING_THIRD_TAB[id] ? [BUILDING_THIRD_TAB[id]] : []),
  ];
}

/** 건물 설명(캡처처럼 두세 줄). 스킨이 `bdesc_<id>` 로 바꿀 수 있고, 없으면 스펙 effect. */
const BUILDING_DESC: Record<string, string> = {
  capital: '거점 레벨을 올리면 모든 건물의 최대 레벨이 함께 오른다. 거점보다 높은 레벨의 건물은 지을 수 없다.',
  barn: '식량을 저장하는 곳. 레벨이 높을수록 더 많은 식량을 저장할 수 있다.',
  warehouse: '목재와 석재를 저장하는 곳. 레벨이 높을수록 더 많은 자원을 저장할 수 있다.',
  barracks: '군영에서는 보병을 모집할 수 있고, 군영 레벨이 높을수록 병사 레벨 상한이 오르고 더 많은 병종을 모집할 수 있게 된다.',
  stable: '기병을 모집하는 곳. 레벨이 높을수록 기병의 레벨 상한이 오른다.',
  factory: '공성 병기를 만드는 곳. 레벨이 높을수록 병기의 레벨 상한이 오른다.',
  smithy: '장비를 제작하고 정련하는 곳. 레벨이 오르면 더 좋은 장비와 전용 장비가 해금된다.',
  research: '거점 내정에서 반포한 정책의 레벨을 올리는 곳. 레벨이 높을수록 연구 시간이 줄고 더 높은 단계(Lv.2·3)까지 연구할 수 있다.',
  drill: '병사를 훈련하는 곳. 레벨이 높을수록 병사 모집·훈련 시간이 줄어든다.',
  heroHall: '영웅을 모시는 곳. 레벨이 오르면 함께할 수 있는 영웅 수가 늘어난다.',
  embassy: '다른 세력과 선물·불가침·동맹을 주고받는 곳. 레벨이 오르면 맺을 수 있는 동맹 수가 늘고, 10레벨부터 혼인·인질 동맹을 맺을 수 있다.',
  frontier: '내성을 지키는 수비대. 레벨이 높을수록 내성(본성)을 지킬 때 받는 피해가 줄어든다.',
  watchtower: '적의 침공을 미리 알리는 봉수대. 레벨이 높을수록 초소를 세운 외부 영토를 지킬 때 받는 피해가 줄어든다.',
  unionMarket: '동맹과 자원·아이템을 맞바꾸는 시장. 레벨이 높을수록 수수료가 줄고 하루 거래량이 늘어난다.',
  castleWall: '견고한 성벽은 적의 침입을 막아 낸다. 레벨이 높을수록 본성 수비 피해가 줄어든다.',
};

export function buildingDescription(skin: Skin, id: string): string {
  return t(skin, `bdesc_${id}`, BUILDING_DESC[id] ?? buildingDef(id)?.effect ?? '');
}

export interface CompareRow {
  label: string;
  now: string;
  next: string;
  /** 다음 레벨에서 값이 바뀌면 초록 */
  up: boolean;
}

interface Rule {
  kind: string;
  resources?: string[];
  soldierLevelUnlock?: Record<string, number>;
  soldierUnlock?: Record<string, string[]>;
  policyLevelUnlock?: Record<string, number>;
  timeMulPerLevel?: number;
  minTimeMul?: number;
  recruitTimeMulPerLevel?: number;
  heroSlots?: Record<string, number>;
  defenseOn?: string[];
  defensePerLevel?: number;
  refineUnlockLevel?: number;
  exclusiveUnlockLevels?: number[];
}

function ruleOf(id: string): Rule | null {
  return (specs.management.buildings as Record<string, Rule | undefined>)[id] ?? null;
}

/** 레벨표(`{"1": 2, "5": 3}`)에서 `level` 까지 받은 값(없으면 `fallback`). */
export function tableValue(table: Record<string, number> | undefined, level: number, fallback = 0): number {
  let best = fallback;
  let bestAt = -1;
  for (const [at, value] of Object.entries(table ?? {})) {
    const n = Number(at);
    if (level >= n && n > bestAt) {
      best = value;
      bestAt = n;
    }
  }
  return best;
}

function pct(n: number): string {
  return `${Math.round(n * 10) / 10}%`;
}

/** 레벨 `level` 일 때 건물 효과 줄(라벨 → 값). 값은 모두 스펙 레벨표·계수에서 계산한다. */
export function buildingStats(state: GameState, id: string, level: number): { label: string; value: string }[] {
  const rule = ruleOf(id);
  const storage = specs.map.economy.storage;
  if (id === 'capital') {
    return [
      { label: '건물 레벨 상한', value: String(level) },
      { label: '군대 상한', value: `${armyCap(state, level)}팀` },
      { label: '팀당 인원', value: `${squadCap(state, level)}명` },
    ];
  }
  if (id === specs.territory.castle.wall.id) {
    return [{ label: '수비 피해 감소', value: pct((specs.territory.castle.wall.defensePerLevel ?? 0) * level * 100) }];
  }
  if (!rule) return [];
  const current = buildingLevel(state, id);
  switch (rule.kind) {
    case 'storage': {
      const res = rule.resources?.[0] ?? 'food';
      const cap = storageCapFor(state, res) + econInt(storage.capPerBuildingLevel * (level - current));
      return [{ label: id === 'barn' ? '식량 저장량' : '목재·석재 저장량', value: String(cap) }];
    }
    case 'recruit': {
      const rows = [{ label: '병사 레벨 상한', value: String(tableValue(rule.soldierLevelUnlock, level, 1)) }];
      if (rule.soldierUnlock) {
        const kinds = Object.entries(rule.soldierUnlock)
          .filter(([at]) => level >= Number(at))
          .reduce((n, [, ids]) => n + ids.length, 0);
        rows.push({ label: '모집 가능 병종', value: String(kinds) });
      }
      return rows;
    }
    case 'train': {
      const cap = 1 - (rule.minTimeMul ?? 0.5);
      return [{ label: '모집 시간 감소', value: pct(Math.min(cap, (rule.recruitTimeMulPerLevel ?? 0) * level) * 100) }];
    }
    case 'policy': {
      const cap = 1 - (rule.minTimeMul ?? 0.4);
      return [
        { label: '연구 시간 감소', value: pct(Math.min(cap, (rule.timeMulPerLevel ?? 0) * level) * 100) },
        { label: '정책 연구 최고 단계', value: String(tableValue(rule.policyLevelUnlock, level, 0)) },
      ];
    }
    case 'hero':
      return [{ label: '영웅 자리', value: String(tableValue(rule.heroSlots, level, 0)) }];
    case 'defense':
      return [{ label: (rule.defenseOn ?? []).includes('capital') ? '내성 피해 감소' : '초소 피해 감소', value: pct((rule.defensePerLevel ?? 0) * level * 100) }];
    case 'craft':
      return [
        { label: '정련', value: level >= (rule.refineUnlockLevel ?? 1) ? '가능' : '불가' },
        { label: '전용 장비 단계', value: String((rule.exclusiveUnlockLevels ?? []).filter((at) => level >= at).length) },
      ];
    case 'multiplayer':
      return [{ label: '싱글모드', value: '사용 안 함' }];
    case 'diplomacy':
      return [
        { label: '동맹 수', value: String(allianceSlotsForLevel(level)) },
        { label: '혼인·인질 동맹', value: level >= specs.diplomacy.embassy.treatyLevel ? '가능' : '불가' },
      ];
    case 'market':
      return [
        { label: '수수료', value: pct(marketFeePct(level) ?? 0) },
        { label: '하루 거래량', value: String(dailyTradeLimit(level)) },
      ];
    case 'hospital':
      return [{ label: '치료 시간 감소', value: pct(hospitalTimeReductionPct(level)) }];
    default:
      return [];
  }
}

export interface UnlockNote {
  text: string;
  /** 알림 그림: soldier · policy · hero · gear · build */
  icon: 'soldier' | 'policy' | 'hero' | 'gear' | 'build';
  /** 다음 레벨에서 바로 해금되면 true(초록), 더 위 레벨이면 false(회색) */
  next: boolean;
}

/** 다음 해금 알림(없으면 null). */
export function unlockNote(id: string, level: number): UnlockNote | null {
  if (id === 'capital') {
    // 거점: 다음에 열리는 건물
    const next = Object.entries(specs.management.build.unlockByCapitalLevel ?? {})
      .map(([at, ids]) => ({ at: Number(at), ids }))
      .filter((x) => x.at > level)
      .sort((a, b) => a.at - b.at)[0];
    if (!next) return null;
    return { text: `Lv.${next.at} 달성 시 ${next.ids.map((b) => buildingDef(b)?.name ?? b).join('·')} 해금`, icon: 'build', next: next.at === level + 1 };
  }
  const rule = ruleOf(id);
  if (!rule) return null;
  const firstAbove = (levels: number[]): number | null => {
    const above = levels.filter((n) => n > level).sort((a, b) => a - b);
    return above[0] ?? null;
  };
  let at: number | null = null;
  let what = '';
  let kind: UnlockNote['icon'] = 'soldier';
  if (rule.soldierUnlock) {
    at = firstAbove(Object.keys(rule.soldierUnlock).map(Number));
    what = '새로운 병사 해제';
  } else if (rule.soldierLevelUnlock) {
    at = firstAbove(Object.keys(rule.soldierLevelUnlock).map(Number));
    what = '병사 레벨 상한 상승';
  } else if (rule.policyLevelUnlock) {
    at = firstAbove(Object.keys(rule.policyLevelUnlock).map(Number));
    what = '정책 연구 단계 상승';
    kind = 'policy';
  } else if (rule.heroSlots) {
    at = firstAbove(Object.keys(rule.heroSlots).map(Number));
    what = '영웅 자리 추가';
    kind = 'hero';
  } else if (rule.exclusiveUnlockLevels) {
    at = firstAbove(rule.exclusiveUnlockLevels);
    what = '전용 장비 해제';
    kind = 'gear';
  }
  if (at === null) return null;
  return { text: `Lv.${at} 달성 시 ${what}`, icon: kind, next: at === level + 1 };
}

export interface UpgradeSection {
  /** 업그레이드 비용 | 업그레이드 조건 | 건설 중 | 건설 대기 중 */
  title: string;
  /** 조건·사유(붉은 글씨) */
  condition: string | null;
  costs: CostLine[];
  /** `0:00:10` */
  time: string | null;
  /** `(-50%)` */
  timeCut: string | null;
  /** 비용이 보이는데 누를 수 없는 사유(슬롯 가득·자원 부족), 또는 대기열로 들어간다는 안내 */
  note: string | null;
  ok: boolean;
  action: string;
}

export interface BuildingInfoModel {
  id: string;
  name: string;
  level: number;
  maxLevel: number;
  description: string;
  /** 거점: `영지 수량: N` 초록 칩 */
  chip: string | null;
  tabs: { id: string; label: string; badge?: string | null }[];
  /** 비교표 아래 알약 버튼(눌러 펼치는 설명) — 병원: `전패 후 병원 진입 확률` */
  pill: { label: string; text: string } | null;
  /** 비교표 머리(`Lv.1` | `Lv.2`), 최대 레벨이면 next = null */
  head: { now: string; next: string | null };
  rows: CompareRow[];
  unlock: UnlockNote | null;
  upgrade: UpgradeSection;
}

export function upgradeSection(state: GameState, id: string): UpgradeSection {
  const check = canBuild(state, id);
  const action = `build:${id}`;
  const left = buildSecondsLeft(state, id);
  if (left !== null) {
    return { title: '건설 중', condition: null, costs: [], time: clock3(left), timeCut: null, note: null, ok: false, action };
  }
  const waiting = (state.buildQueue ?? []).indexOf(id);
  if (waiting >= 0) {
    return { title: '건설 대기 중', condition: null, costs: [], time: `대기 ${waiting + 1}번째`, timeCut: null, note: null, ok: false, action };
  }
  const gate = /거점 Lv\.(\d+) 필요/.exec(check.reason ?? '');
  if (gate) return { title: '업그레이드 조건', condition: `조건: 거점 Lv.${gate[1]} 달성`, costs: [], time: null, timeCut: null, note: null, ok: false, action };
  if (!check.available || check.reason === '최대 레벨입니다' || check.reason === '알 수 없는 건물') {
    return { title: '업그레이드 조건', condition: check.reason ?? '', costs: [], time: null, timeCut: null, note: null, ok: false, action };
  }
  const cut = buildTimeReductionPct(state);
  return {
    title: '업그레이드 비용',
    condition: null,
    costs: costLines(state, check.cost),
    time: clock3(check.minutes * 60),
    timeCut: cut > 0 ? `(-${Math.round(cut)}%)` : null,
    note: check.ok ? (check.queued ? '지금 누르면 대기열에 들어갑니다' : null) : (check.reason ?? null),
    ok: check.ok,
    action,
  };
}

export function buildingInfoModel(skin: Skin, state: GameState, id: string): BuildingInfoModel {
  const def = buildingDef(id);
  const level = buildingLevel(state, id);
  const maxLevel = def?.maxLevel ?? 0;
  const atMax = level >= maxLevel;
  const now = buildingStats(state, id, level);
  const next = atMax ? [] : buildingStats(state, id, level + 1);
  const rows: CompareRow[] = now.map((r, i) => {
    const n = next[i]?.value ?? '';
    return { label: r.label, now: r.value, next: atMax ? '' : n, up: !atMax && n !== r.value };
  });
  return {
    id,
    name: nameOfBuilding(skin, id),
    level,
    maxLevel,
    description: buildingDescription(skin, id),
    chip: id === 'capital' ? `${t(skin, 'territoryCount', '영지 수량')}: ${territoryCount(state)}` : null,
    tabs: buildingTabs(id, state),
    pill: id === HOSPITAL_ID ? hospitalPill(level, atMax) : null,
    head: { now: `Lv.${level}`, next: atMax ? null : `Lv.${level + 1}` },
    rows,
    unlock: atMax ? null : unlockNote(id, level),
    upgrade: upgradeSection(state, id),
  };
}

/** 병원 알약: `전패 후 병원 진입 확률` → `Lv.1: 30% → Lv.2: 50%` (병원이 없으면 Lv.1 값). */
export function hospitalPill(level: number, atMax: boolean): { label: string; text: string } {
  const shown = Math.max(1, level);
  const now = `Lv.${shown}: ${Math.round(woundChanceFor(shown) * 100)}%`;
  const next = atMax || level < 1 ? '' : ` → Lv.${shown + 1}: ${Math.round(woundChanceFor(shown + 1) * 100)}%`;
  return { label: '전패 후 병원 진입 확률', text: `잃은 병사 1기마다 ${now}${next}` };
}

// ── 건물 목록 ──

export interface BuildListCard {
  id: string;
  name: string;
  description: string;
  costs: CostLine[];
  time: string;
  ok: boolean;
  reason: string | null;
  here: boolean;
}

export function buildListModel(skin: Skin, state: GameState, cell: number | null): BuildListCard[] {
  return buildListEntries(state, cell).map((e) => ({
    id: e.id,
    name: nameOfBuilding(skin, e.id),
    description: buildingDescription(skin, e.id),
    costs: e.lines,
    time: clock3(e.seconds),
    ok: e.ok,
    reason: e.reason,
    here: e.here,
  }));
}

// ── 건설 대기열 ──

export interface BuildQueueModel {
  /** 동시에 진행하는 칸 수 · 대기 칸 수 */
  slots: number;
  queueSlots: number;
  /** 진행 중(먼저 끝나는 순) */
  rows: { id: string; label: string; level: string; time: string }[];
  /** 대기 중(시작할 순서) */
  waiting: { id: string; label: string; level: string; time: string }[];
}

export function buildQueueModel(skin: Skin, state: GameState): BuildQueueModel {
  return {
    slots: specs.management.build.slots,
    queueSlots: specs.management.build.queueSlots,
    rows: activeBuilds(state).map((b) => ({
      id: b.id,
      label: nameOfBuilding(skin, b.id),
      level: `Lv.${b.level + 1}`,
      time: clock3(buildSecondsLeft(state, b.id) ?? 0),
    })),
    waiting: queuedBuilds(state).map((b) => ({
      id: b.id,
      label: nameOfBuilding(skin, b.id),
      level: `Lv.${b.level + 1}`,
      time: clock3(buildMinutes(state, b.level + 1) * 60),
    })),
  };
}

// ── 행군 목록 ──

const KIND_TEXT: Record<string, string> = { attack: '공격', claim: '점령', return: '귀환', transfer: '이동', recall: '소환', station: '주둔' };

export interface MarchRowModel {
  id: number;
  team: string;
  kind: string;
  kindId: string;
  target: string;
  targetIndex: number;
  time: string;
}

/** 출전 부대 행군의 팀 이름(팀 N, 옛 행군은 팀 1). */
function teamLabelOf(state: GameState, m: MarchState): string {
  const i = m.squad !== undefined ? state.army.findIndex((q) => teamKey(q) === m.squad) : 0;
  return `팀 ${Math.max(0, i) + 1}`;
}

export function marchListModel(skin: Skin, state: GameState, terrainName: (index: number) => string): MarchRowModel[] {
  const now = nowSec(state);
  return [...state.marches]
    .sort((a, b) => a.arriveAt - b.arriveAt)
    .map((m) => {
      const to = state.tiles[m.to];
      return {
        id: m.id,
        team: m.usesArmy ? teamLabelOf(state, m) : t(skin, 'convoy', '수송대'),
        kind: t(skin, `v2MarchKind_${m.kind}`, KIND_TEXT[m.kind] ?? m.kind),
        kindId: m.kind,
        target: `${terrainName(m.to)}(${to?.x ?? 0},${to?.y ?? 0})`,
        targetIndex: m.to,
        time: clock3(m.arriveAt - now),
      };
    });
}
