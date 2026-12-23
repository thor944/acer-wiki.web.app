/**
 * v2 병사 화면 모델(순수 함수).
 *
 * - 병사 상태 창: 초상·이름·병과·레벨 · 능력치 6칸(체력·분노·이동·공격·사거리·식량 유지비) · 스킬 · 장비 · 소속 군대 · [훈련][경험치 두루마리]
 * - 해제할 병사 선택: 후보 3명 · 무료 초기화 · 고른 병사의 레벨별 능력치(◁ ▷) · 행군 속도 · 비용 계수 · 평가(별)
 * - 점령 성공: 새 땅이 늘린 시간당 생산량 + 받은 보물상자
 *
 * 수치는 모두 `data/specs`(soldiers.json) · `src/core` 결과를 그대로 쓴다.
 */
import { specs } from '../spec';
import { canRerollDraft, canPickDraft } from '../core/draft';
import { hourlyProductionOf } from '../core/game';
import { canTrain, canTrainWithScroll, equipmentDef, equipmentFor, squadCap, trainingOf } from '../core/management';
import { releaseView, soldierDetail, soldierScore } from '../core/recruit-view';
import type { GameState } from '../core/types';
import type { Soldier } from '../spec/types';
import { classLabel, resourceName, soldierName, t, type Skin } from '../skins';
import { econ } from '../core/economy';
import { dominanceText } from '../core/classCounter';

export function soldierById(id: string): Soldier | undefined {
  return specs.soldiers.soldiers.find((s) => s.id === id);
}

export function soldierLevels(soldier: Soldier): { min: number; max: number } {
  const levels = soldier.levels.map((l) => l.level);
  return { min: Math.min(...levels), max: Math.max(...levels) };
}

export type StatKey = 'hp' | 'rage' | 'move' | 'atk' | 'range' | 'upkeep';

export interface StatCell {
  key: StatKey;
  label: string;
  value: string;
}

/** 능력치 6칸(캡처 순서): 체력 · 분노(시작/최대) · 이동 칸 / 공격력 · 사거리 · 식량 유지비. */
export function statCells(skin: Skin, soldier: Soldier, level: number): StatCell[] {
  const d = soldierDetail(soldier, level);
  const s = soldier.stats;
  const tiles = t(skin, 'tilesShort', '칸');
  return [
    { key: 'hp', label: t(skin, 'statHp', '체력'), value: `${d.hp}/${d.hp}` },
    { key: 'rage', label: t(skin, 'statRage', '분노'), value: `${s.rageStart ?? 0}/${s.rageMax ?? 0}` },
    { key: 'move', label: t(skin, 'statMove', '이동'), value: `${s.moveRange ?? 0}${tiles}` },
    { key: 'atk', label: t(skin, 'statAtk', '공격력'), value: String(d.atk) },
    { key: 'range', label: t(skin, 'statRange', '사거리'), value: `${s.attackRange ?? 1}${tiles}` },
    { key: 'upkeep', label: t(skin, 'statUpkeep', '식량 유지비'), value: String(Math.round(econ(s.foodUpkeep ?? 0) * 100) / 100) },
  ];
}

export interface SkillChip {
  id: string;
  name: string;
  type: string;
  passive: boolean;
}

/** 패시브 `○○ 압도` 설명 한 줄(병과 이름은 스킨 표기). 압도가 없는 병사는 null. */
export interface DominanceLine {
  name: string;
  text: string;
}

export function dominanceLine(skin: Skin, soldier: Soldier): DominanceLine | null {
  return dominanceText(soldier, undefined, (id) => classLabel(skin, id, specs.soldiers.classes.find((c) => c.id === id)?.name ?? id));
}

export function skillChips(soldier: Soldier): SkillChip[] {
  return soldierDetail(soldier, 1).skills.map((k) => ({ ...k, passive: k.type === '패시브' }));
}

// ── 병사 상태 창 ──

export interface TrainButton {
  ok: boolean;
  reason: string | null;
  /** 확인 창 문장: `🪙…을(를) 사용해 Lv.1에서 Lv.2까지 업그레이드 하시겠습니까?` 의 비용 부분 */
  costText: string;
  from: number;
  to: number;
}

export interface SoldierCardModel {
  soldierId: string;
  name: string;
  classLabel: string;
  level: number;
  attackSpeed: number;
  count: number;
  stats: StatCell[];
  skills: SkillChip[];
  dominance: DominanceLine | null;
  /** 소속: `팀 1` · `예비 병력` */
  team: string;
  /** 남의 병사면 그 주인(`소속 플레이어`), 내 병사면 null */
  owner: string | null;
  /** 훈련 중이면 `Lv.3 훈련 중` */
  training: string | null;
  equipped: { id: string; name: string }[];
  /** 이 병사에게 끼울 수 있는(아무도 안 쓰는) 장비 */
  spare: { id: string; name: string }[];
  train: TrainButton;
  scroll: TrainButton;
}

function costText(skin: Skin, cost: Record<string, number | undefined>): string {
  return Object.entries(cost)
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .map(([k, v]) => `${k === 'scroll' ? t(skin, 'expScroll', '경험치 두루마리') : resourceName(skin, k, k)} ${Math.ceil(v as number)}`)
    .join(', ');
}

export function soldierCardModel(skin: Skin, state: GameState, soldierId: string): SoldierCardModel | null {
  const soldier = soldierById(soldierId);
  if (!soldier) return null;
  const teamIndex = state.army.findIndex((s) => s.soldierId === soldierId);
  const squad = teamIndex >= 0 ? state.army[teamIndex] : undefined;
  const reserve = state.reserve.find((s) => s.soldierId === soldierId);
  const unit = squad ?? reserve;
  const level = unit?.level ?? 1;
  const train = canTrain(state, soldierId);
  const scroll = canTrainWithScroll(state, soldierId);
  const order = trainingOf(state, soldierId);
  const equipped = equipmentFor(state, soldierId).map((e) => ({ id: e.id, name: equipmentDef(e.itemId)?.name ?? e.itemId }));
  const spare = state.equipment
    .filter((e) => !e.equippedSoldierId)
    .filter((e) => {
      const def = equipmentDef(e.itemId);
      return !!def && (!def.forSoldierId || def.forSoldierId === soldierId);
    })
    .map((e) => ({ id: e.id, name: equipmentDef(e.itemId)?.name ?? e.itemId }));
  return {
    soldierId,
    name: soldierName(skin, soldier),
    classLabel: classLabel(skin, soldier.classId, soldier.className),
    level,
    attackSpeed: soldier.stats.attackSpeed ?? 0,
    count: unit?.count ?? 0,
    stats: statCells(skin, soldier, level),
    skills: skillChips(soldier),
    dominance: dominanceLine(skin, soldier),
    team: squad ? teamLabel(skin, teamIndex) : t(skin, 'reserve', '예비 병력'),
    owner: null,
    training: order ? `Lv.${order.toLevel} ${t(skin, 'training', '훈련 중')}` : null,
    equipped,
    spare,
    train: { ok: train.ok, reason: train.reason, costText: train.free ? t(skin, 'freeTrain', '무료 훈련권') : costText(skin, train.cost), from: level, to: level + 1 },
    // 경험치 두루마리: 훈련 시간·자원 없이 바로 레벨업(확인 창은 `📜1을(를) 사용해 …`)
    scroll: { ok: scroll.ok, reason: scroll.reason, costText: String(scroll.cost.scroll ?? 0), from: level, to: level + 1 },
  };
}

export function teamLabel(skin: Skin, index: number): string {
  return `${t(skin, 'teamWord', '팀')} ${index + 1}`;
}

/** 소속 군대 ▽ 목록: `팀 N (병력/정원)` */
export function teamOptions(skin: Skin, state: GameState, soldierId: string): { label: string; count: string; current: boolean }[] {
  const cap = squadCap(state);
  return state.army.map((s, i) => ({ label: teamLabel(skin, i), count: `(${s.count}/${cap})`, current: s.soldierId === soldierId }));
}

// ── 해제할 병사 선택 ──

export interface ReleaseCardModel {
  index: number;
  soldierId: string;
  selected: boolean;
}

export interface ReleaseDetailModel {
  soldierId: string;
  name: string;
  classLabel: string;
  level: number;
  minLevel: number;
  maxLevel: number;
  stats: StatCell[];
  skills: SkillChip[];
  dominance: DominanceLine | null;
  marchSpeed: string;
  costFactorPct: number;
  /** 별 0~5(평가 점수 기준) */
  stars: number;
  score: number;
}

export interface ReleaseBoxModel {
  cards: ReleaseCardModel[];
  /** 고른 후보(없으면 null → `병사을(를) 하나 선택하세요.`) */
  detail: ReleaseDetailModel | null;
  reset: { label: string; ok: boolean; reason: string | null; free: boolean; costText: string };
  pick: { ok: boolean; reason: string | null; action: string | null };
  empty: string | null;
}

/** 평가 별: 같은 회차 후보 중이 아니라 병종 전체 점수 분포(최저~최고)를 1~5로 나눈다. */
export function scoreStars(score: number): number {
  const all = specs.soldiers.soldiers.map((s) => soldierScore(s, 1));
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  if (hi <= lo) return 3;
  return Math.max(1, Math.min(5, Math.round(1 + ((score - lo) / (hi - lo)) * 4)));
}

export function releaseBoxModel(skin: Skin, state: GameState, selected: number | null, previewLevel: number | null): ReleaseBoxModel {
  const view = releaseView(state, selected);
  const reroll = canRerollDraft(state);
  const pickIndex = selected !== null && selected >= 0 && selected < view.choices.length ? selected : null;
  const cards = view.choices.map((soldierId, index) => ({ index, soldierId, selected: index === pickIndex }));
  let detail: ReleaseDetailModel | null = null;
  const soldier = pickIndex !== null ? soldierById(view.choices[pickIndex]) : undefined;
  if (soldier) {
    const { min, max } = soldierLevels(soldier);
    const level = Math.max(min, Math.min(max, previewLevel ?? min));
    const d = soldierDetail(soldier, level);
    const score = soldierScore(soldier, 1);
    detail = {
      soldierId: soldier.id,
      name: soldierName(skin, soldier),
      classLabel: classLabel(skin, soldier.classId, soldier.className),
      level,
      minLevel: min,
      maxLevel: max,
      stats: statCells(skin, soldier, level),
      skills: skillChips(soldier),
      dominance: dominanceLine(skin, soldier),
      marchSpeed: `${d.marchSpeed ?? '—'}${t(skin, 'tilesPerHour', '칸/시간')}`,
      costFactorPct: d.costFactorPct,
      stars: scoreStars(score),
      score,
    };
  }
  const pick = pickIndex !== null ? canPickDraft(state, pickIndex) : null;
  return {
    cards,
    detail,
    reset: {
      label: reroll.free ? t(skin, 'freeReset', '무료 초기화') : t(skin, 'reset', '초기화'),
      ok: reroll.ok,
      reason: reroll.reason,
      free: reroll.free,
      costText: reroll.free ? `${view.freeResetLeft}/${view.freeResetTotal}` : costText(skin, reroll.cost as Record<string, number>),
    },
    pick: pick ? { ok: pick.ok, reason: pick.reason, action: `draft:pick:${pickIndex}` } : { ok: false, reason: null, action: null },
    empty: view.choices.length === 0 ? t(skin, 'draftNeedBarracksShort', '군영을 건설하면 해제할 병사 후보가 나옵니다.') : null,
  };
}

// ── 점령 성공 ──

export interface CaptureGainModel {
  index: number;
  lines: { resource: 'food' | 'wood' | 'stone'; text: string }[];
  chest: boolean;
}

/** 점령한 칸이 늘린 시간당 생산량: 그 칸을 뺀 생산량과 비교한다(상태는 바꾸지 않고 되돌린다). */
export function captureGainModel(skin: Skin, state: GameState, index: number): CaptureGainModel {
  const tile = state.tiles[index];
  const now = hourlyProductionOf(state);
  let before = now;
  if (tile && tile.owner === state.playerId) {
    const owner = tile.owner;
    tile.owner = null;
    try {
      before = hourlyProductionOf(state);
    } finally {
      tile.owner = owner;
    }
  }
  const hour = t(skin, 'hourShort', '시간');
  const lines = (['food', 'wood', 'stone'] as const)
    .map((resource) => ({ resource, gain: Math.round((now[resource] ?? 0) - (before[resource] ?? 0)) }))
    .filter((x) => x.gain !== 0)
    .map((x) => ({ resource: x.resource, text: `${x.gain > 0 ? '+' : ''}${x.gain}/${hour}` }));
  return { index, lines, chest: (state.chests ?? []).some((c) => c.index === index && !c.opened) };
}
