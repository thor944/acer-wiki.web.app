import { specs } from '../spec';
import type { Soldier } from '../spec/types';
import { canPickDraft, canRerollDraft } from '../core/draft';
import { buildingDef, buildingLevel } from '../core/management';
import {
  armyTabs,
  canAddArmy,
  costLines,
  fmtCountdown,
  recruitPlan,
  recruitQueueView,
  releaseView,
  soldierDetail,
  soldierSlots,
  suggestedRecruitCount,
  type CostLine,
} from '../core/recruit-view';
import { buildingName, classLabel, resourceName, soldierName, soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import type { GameState } from '../core/types';
import { button, el, span } from './dom';
import { hasIcon, icon } from './icons';
import { unitThumb } from './sprites';
import type { PanelContext } from './panels';

/**
 * 건물 정보 모달의 `[병사 모집]` 탭(《9만 에이커》 배치).
 *
 *   군대 선택 탭(`+` · 팀별 아이콘·인원·외출/가득 참)
 *   ├─ `+` 를 고르면: 해제할 병사 선택(후보 3명 · 무료 초기화 · 상세 · [해제])
 *   └─ 부대를 고르면: 병사 선택 슬롯(해금 병종 + 🔒) → 모집 비용(식량·인구·시간·무료 버프) → [모집]/[무료 모집]
 *   하단: 모집 대기열 (N/한도) 카드 + 남은 시간
 *
 * 화면 안 선택(고른 부대·병종·후보·수량)은 저장하지 않는 UI 상태로 이 모듈이 들고 있고,
 * 버튼은 `rui:<키>:<값>` 으로 바꾼 뒤 다시 그린다(app.ts → applyRecruitUi). 규칙은 core 함수만 부른다.
 */

export interface RecruitUiState {
  /** 고른 부대 인덱스, 'new' = `+`(군대 추가: 병종 골라 모집 → 새 부대), null = 기본(첫 부대, 없으면 'new') */
  squad: number | 'new' | null;
  /** 병사 선택 슬롯에서 고른 병종(null = 부대 병종 → 첫 해금 병종) */
  soldier: string | null;
  /** 해제 후보 선택 인덱스 */
  release: number;
  /** 모집 수(null = 부대를 채우는 수) */
  count: number | null;
  /** 병종 해제(3지선다) 상자를 펼쳤는가. 군영 해제 레벨에 닿았을 때 [병종 해제] 버튼으로만 연다. */
  releaseOpen: boolean;
}

export const recruitUi: RecruitUiState = { squad: null, soldier: null, release: 0, count: null, releaseOpen: false };

export function resetRecruitUi(): void {
  recruitUi.squad = null;
  recruitUi.soldier = null;
  recruitUi.release = 0;
  recruitUi.count = null;
  recruitUi.releaseOpen = false;
}

/** `rui:<키>:<값>` 을 UI 상태에 반영한다. 처리했으면 true. */
export function applyRecruitUi(key: string, value: string | undefined): boolean {
  switch (key) {
    case 'squad':
      recruitUi.squad = value === 'new' ? 'new' : Number.isInteger(Number(value)) ? Number(value) : null;
      recruitUi.soldier = null;
      recruitUi.count = null;
      recruitUi.releaseOpen = false;
      return true;
    case 'releaseOpen':
      recruitUi.releaseOpen = value === '1';
      return true;
    case 'soldier':
      recruitUi.soldier = value ?? null;
      recruitUi.count = null;
      return true;
    case 'release':
      recruitUi.release = Math.max(0, Number(value) || 0);
      return true;
    case 'count': {
      const n = Number(value);
      recruitUi.count = Number.isFinite(n) ? Math.max(1, Math.min(specs.management.recruit.batchMax, Math.round(n))) : null;
      return true;
    }
    default:
      return false;
  }
}

/** 지금 화면에 보일 부대 선택(범위 밖이면 기본값으로). */
export function resolvedSquad(state: GameState): number | 'new' {
  const s = recruitUi.squad;
  if (s === 'new') return canAddArmy(state) || state.army.length === 0 ? 'new' : 0;
  if (typeof s === 'number' && s >= 0 && s < state.army.length) return s;
  return state.army.length > 0 ? 0 : 'new';
}

/** 지금 모집할 병종: 슬롯에서 고른 해금 병종 → 부대 병종(해금돼 있으면) → 첫 해금 병종. */
export function resolvedSoldier(state: GameState, squad: number | 'new'): string | null {
  const unlocked = soldierSlots(state).filter((s) => !s.locked).map((s) => s.soldierId);
  if (recruitUi.soldier && unlocked.includes(recruitUi.soldier)) return recruitUi.soldier;
  const own = typeof squad === 'number' ? state.army[squad]?.soldierId : undefined;
  if (own) return own;
  // 새 부대([+])면 아직 부대가 없는 병종을 먼저 고른다.
  if (squad === 'new') return unlocked.find((id) => !state.army.some((s) => s.soldierId === id)) ?? unlocked[0] ?? null;
  return unlocked[0] ?? null;
}

function soldierOf(id: string): Soldier | undefined {
  return specs.soldiers.soldiers.find((s) => s.id === id);
}

function nameOfSoldier(skin: Skin, id: string): string {
  const s = soldierOf(id);
  return s ? soldierName(skin, s) : id;
}

function portrait(skin: Skin, soldierId: string, cls: string): HTMLElement {
  const art = unitThumb(soldierSpriteUrl(skin, soldierId), cls, spriteScale(skin, soldierSpriteKey(soldierId)));
  return art ?? span(nameOfSoldier(skin, soldierId).slice(0, 1), `${cls} glyph`);
}

function title(text: string, sub?: string): HTMLElement {
  const node = el('div', { className: 'rc-title' }, [span(text, 'rc-title-text')]);
  if (sub) node.append(span(sub, 'rc-title-sub'));
  return node;
}

/** 자원 아이콘 + 수량(부족하면 붉게). */
export function costChip(skin: Skin, line: CostLine): HTMLElement {
  const chip = el('span', { className: `rc-cost${line.short ? ' short' : ''}` });
  chip.dataset.res = line.key;
  if (hasIcon(line.key)) chip.append(icon(line.key, 'px-icon rc-cost-icon'));
  else chip.append(span(resourceName(skin, line.key, line.key), 'rc-cost-name'));
  chip.append(span(String(Math.ceil(line.amount)), 'rc-cost-num'));
  chip.title = `${resourceName(skin, line.key, line.key)} ${Math.ceil(line.amount)} / ${Math.floor(line.have)}`;
  return chip;
}

// ── 군대 선택 ───────────────────────────────────────────────────────────────

function armySelect(ctx: PanelContext, current: number | 'new'): HTMLElement {
  const { skin, state } = ctx;
  const wrap = el('div', { className: 'rc-army-tabs', role: 'tablist' });
  const add = button('+', () => ctx.act('rui:squad:new'), {
    class: `rc-army-tab add${current === 'new' ? ' active' : ''}`,
    dataset: { action: 'rui:squad:new' },
    aria: { 'aria-label': t(skin, 'releaseSoldier', '해제할 병사 선택'), 'aria-selected': String(current === 'new') },
    ...(canAddArmy(state) ? {} : { disabled: true, title: t(skin, 'armyFullCap', '부대 상한에 도달했습니다') }),
  });
  wrap.append(add);
  for (const tab of armyTabs(state)) {
    const action = `rui:squad:${tab.index}`;
    const node = button('', () => ctx.act(action), {
      class: `rc-army-tab status-${tab.status}${current === tab.index ? ' active' : ''}`,
      dataset: { action, soldier: tab.soldierId },
      aria: { 'aria-selected': String(current === tab.index) },
    });
    node.append(
      portrait(skin, tab.soldierId, 'rc-army-icon'),
      span(`${tab.index + 1}`, 'rc-army-no'),
      span(`${tab.count}/${tab.cap}`, 'rc-army-count'),
    );
    if (tab.status !== 'ready') node.append(span(tab.status === 'out' ? t(skin, 'armyOut', '외출') : t(skin, 'armyFull', '가득 참'), `rc-army-badge ${tab.status}`));
    wrap.append(node);
  }
  return el('div', { className: 'rc-section rc-army' }, [title(t(skin, 'armySelect', '군대 선택')), wrap]);
}

// ── 병사 선택 + 모집 비용 ────────────────────────────────────────────────────

/** 🔒 잠금 슬롯은 다음 해금분부터 이만큼만 보여 준다(26종 전부 깔면 모집 비용이 화면 밖으로 밀린다). */
export const LOCKED_PREVIEW = 4;

/** `자원 부족: wood·iron` 같은 원문 사유를 짧게(어떤 자원인지는 붉은 숫자가 보여 준다). */
export function shortReason(reason: string | null): string {
  if (!reason) return '';
  return reason.startsWith('자원 부족') ? '자원 부족' : reason;
}

function soldierSelect(ctx: PanelContext, picked: string | null): HTMLElement {
  const { skin, state } = ctx;
  const barracks = buildingDef('barracks');
  const barracksText = barracks ? buildingName(skin, barracks) : '군영';
  const grid = el('div', { className: 'rc-soldier-slots' });
  const all = soldierSlots(state);
  const shown = [...all.filter((x) => !x.locked), ...all.filter((x) => x.locked).slice(0, LOCKED_PREVIEW)];
  for (const slot of shown) {
    if (slot.locked) {
      const lock = el('div', { className: 'rc-slot locked' });
      lock.dataset.soldier = slot.soldierId;
      lock.title = `${barracksText} Lv.${slot.unlockLevel}`;
      lock.append(span('🔒', 'rc-lock'), span(`Lv.${slot.unlockLevel}`, 'rc-slot-lv'));
      grid.append(lock);
      continue;
    }
    const action = `rui:soldier:${slot.soldierId}`;
    const node = button('', () => ctx.act(action), {
      class: `rc-slot${picked === slot.soldierId ? ' active' : ''}`,
      dataset: { action, soldier: slot.soldierId },
      aria: { 'aria-label': nameOfSoldier(skin, slot.soldierId), 'aria-pressed': String(picked === slot.soldierId) },
    });
    node.append(portrait(skin, slot.soldierId, 'rc-slot-art'), span(nameOfSoldier(skin, slot.soldierId), 'rc-slot-name'));
    grid.append(node);
  }
  return el('div', { className: 'rc-section rc-soldiers' }, [
    title(t(skin, 'soldierSelect', '병사 선택'), `${barracksText} Lv.${buildingLevel(state, 'barracks')}`),
    grid,
  ]);
}

function recruitCostBox(ctx: PanelContext, soldierId: string, squad: number | 'new'): HTMLElement {
  const { skin, state } = ctx;
  const count = recruitUi.count ?? suggestedRecruitCount(state, typeof squad === 'number' ? squad : null);
  const plan = recruitPlan(state, soldierId, count);
  const box = el('div', { className: `rc-section rc-cost-box${plan.free ? ' free' : ''}` });
  box.append(title(t(skin, 'recruitCost', '모집 비용')));
  const row = el('div', { className: 'rc-cost-row' });
  for (const line of plan.lines) row.append(costChip(skin, line));
  row.append(
    el('span', { className: 'rc-cost pop' }, [span(t(skin, 'population', '인구'), 'rc-cost-name'), span(String(plan.population), 'rc-cost-num')]),
    el('span', { className: 'rc-cost time' }, [icon('hourglass', 'px-icon rc-cost-icon'), span(fmtCountdown(plan.seconds), 'rc-cost-num')]),
  );
  if (plan.free) row.append(span(`${plan.discountPct}%`, 'rc-buff'));
  box.append(row);
  const max = specs.management.recruit.batchMax;
  const stepper = el('div', { className: 'rc-stepper' }, [
    button('−', () => ctx.act(`rui:count:${plan.count - 1}`), { class: 'rc-step', dataset: { action: `rui:count:${plan.count - 1}` }, ...(plan.count <= 1 ? { disabled: true } : {}) }),
    span(`×${plan.count}`, 'rc-step-count'),
    button('+', () => ctx.act(`rui:count:${plan.count + 1}`), { class: 'rc-step', dataset: { action: `rui:count:${plan.count + 1}` }, ...(plan.count >= max ? { disabled: true } : {}) }),
  ]);
  const action = `recruit:${soldierId}:${plan.count}`;
  const go = button(plan.free ? t(skin, 'freeRecruit', '무료 모집') : t(skin, 'recruit', '모집'), () => ctx.act(action), {
    class: `rc-go${plan.free ? ' free' : ''}`,
    dataset: { action },
    ...(plan.ok ? {} : { disabled: true, title: plan.reason ?? '' }),
  });
  box.append(el('div', { className: 'rc-cost-actions' }, [stepper, go]));
  if (!plan.ok && plan.reason) box.append(span(shortReason(plan.reason), 'rc-reason'));
  return box;
}

// ── 모집 대기열 ─────────────────────────────────────────────────────────────

function queueBox(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const view = recruitQueueView(state);
  const list = el('div', { className: 'rc-queue' });
  for (const card of view.cards) {
    const node = el('div', { className: 'rc-queue-card' });
    node.dataset.soldier = card.soldierId;
    node.dataset.seconds = String(Math.ceil(card.secondsLeft));
    node.append(
      portrait(skin, card.soldierId, 'rc-queue-art'),
      span(`${nameOfSoldier(skin, card.soldierId)} ×${card.count}`, 'rc-queue-name'),
      span(fmtCountdown(card.secondsLeft), 'rc-queue-left'),
    );
    list.append(node);
  }
  for (let i = view.cards.length; i < view.limit; i += 1) list.append(el('div', { className: 'rc-queue-card empty' }));
  return el('div', { className: 'rc-section rc-queue-box' }, [title(`${t(skin, 'recruitQueue', '모집 대기열')} (${view.used}/${view.limit})`), list]);
}

// ── 해제할 병사 선택 ────────────────────────────────────────────────────────

const STAT_LABELS: Array<[keyof ReturnType<typeof soldierDetail>, string]> = [
  ['hp', '체력'],
  ['rage', '분노'],
  ['range', '사거리'],
  ['atk', '공격'],
  ['def', '방어'],
  ['attackSpeed', '공속'],
];

export function releaseSection(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const view = releaseView(state, recruitUi.release);
  const box = el('div', { className: 'rc-section rc-release' });
  box.append(title(t(skin, 'releaseSoldier', '해제할 병사 선택'), `${view.poolSize}${t(skin, 'kindsShort', '종')}`));
  const head = el('div', { className: 'rc-release-head' });
  const cards = el('div', { className: 'rc-release-cards' });
  view.choices.forEach((id, i) => {
    const action = `rui:release:${i}`;
    const selected = i === view.selected;
    const card = button('', () => ctx.act(action), {
      class: `rc-release-card${selected ? ' selected' : ''}`,
      dataset: { action, soldier: id },
      aria: { 'aria-pressed': String(selected), 'aria-label': nameOfSoldier(skin, id) },
    });
    card.append(portrait(skin, id, 'rc-release-art'), span(nameOfSoldier(skin, id), 'rc-release-name'));
    if (selected) card.append(span('✓', 'rc-check'));
    cards.append(card);
  });
  const reroll = canRerollDraft(state);
  const resetLabel = reroll.free
    ? `${t(skin, 'freeReset', '무료 초기화')} (${view.freeResetLeft}/${view.freeResetTotal})`
    : `${t(skin, 'reset', '초기화')}`;
  const reset = button(resetLabel, () => ctx.act('draft:reroll'), {
    class: `rc-reset${reroll.free ? ' free' : ''}`,
    dataset: { action: 'draft:reroll' },
    ...(reroll.ok ? {} : { disabled: true, title: reroll.reason ?? '' }),
  });
  const resetWrap = el('div', { className: 'rc-reset-wrap' }, [reset]);
  if (!reroll.free) resetWrap.append(el('span', { className: 'rc-reset-cost' }, costLines(state, reroll.cost).map((line) => costChip(skin, line))));
  head.append(cards, resetWrap);
  box.append(head);

  const id = view.choices[view.selected];
  const soldier = id ? soldierOf(id) : undefined;
  if (!id || !soldier) {
    box.append(span(t(skin, 'draftNeedBarracksShort', '군영을 건설하면 해제할 병사 후보가 나옵니다.'), 'rc-reason'));
    return box;
  }
  const d = soldierDetail(soldier, 1);
  const detail = el('div', { className: 'rc-detail' });
  detail.dataset.soldier = id;
  detail.append(
    el('div', { className: 'rc-detail-head' }, [
      span(nameOfSoldier(skin, id), 'rc-detail-name'),
      span(`Lv.${d.level}`, 'rc-detail-lv'),
      span(classLabel(skin, soldier.classId, soldier.className), 'rc-detail-class'),
      span(`${t(skin, 'score', '평가')} ${d.score}`, 'rc-score'),
    ]),
  );
  const stats = el('div', { className: 'rc-stats' });
  for (const [key, label] of STAT_LABELS) {
    const value = d[key];
    stats.append(el('div', { className: 'rc-stat' }, [span(label, 'rc-stat-label'), span(value === null || value === undefined ? '—' : String(value), 'rc-stat-value')]));
  }
  detail.append(stats);
  const skills = el('div', { className: 'rc-skills' });
  for (const k of d.skills) {
    const chip = el('span', { className: `rc-skill${k.type === '패시브' ? ' passive' : ''}` });
    chip.title = `${k.name} (${k.type})`;
    chip.append(span(k.name.slice(0, 1), 'rc-skill-glyph'), span(k.name, 'rc-skill-name'));
    skills.append(chip);
  }
  detail.append(skills);
  detail.append(
    el('div', { className: 'rc-detail-foot' }, [
      span(`${t(skin, 'marchSpeed', '행군 속도')} ${d.marchSpeed ?? '—'}`, 'rc-foot'),
      span(`${t(skin, 'costFactor', '비용 계수')} ${d.costFactorPct}%`, 'rc-foot'),
    ]),
  );
  const pick = canPickDraft(state, view.selected);
  const action = `draft:pick:${view.selected}`;
  detail.append(
    el('div', { className: 'rc-release-actions' }, [
      button(t(skin, 'release', '해제'), () => ctx.act(action), {
        class: 'rc-go release',
        dataset: { action },
        ...(pick.ok ? {} : { disabled: true, title: pick.reason ?? '' }),
      }),
      pick.ok ? null : span(pick.reason ?? '', 'rc-reason'),
    ].filter((x): x is HTMLElement => x !== null)),
  );
  box.append(detail);
  return box;
}

// ── 탭 본문 ─────────────────────────────────────────────────────────────────

export function recruitTabBody(ctx: PanelContext): HTMLElement {
  const { state } = ctx;
  const body = el('div', { className: 'panel-body recruit-tab' });
  const squad = resolvedSquad(state);
  body.dataset.squad = String(squad);
  body.append(armySelect(ctx, squad));
  if (squad === 'new') {
    body.append(releaseSection(ctx));
  } else {
    const soldierId = resolvedSoldier(state, squad);
    body.append(soldierSelect(ctx, soldierId));
    if (soldierId) body.append(recruitCostBox(ctx, soldierId, squad));
  }
  body.append(queueBox(ctx));
  return body;
}
