/**
 * v2 대장간 `장비` · `전용` 탭(건물 정보 | 장비 | 전용, 대표 지시 2027-01-02).
 *
 *   [건물 정보][장비][전용]
 *   장비: ▶ 장비 선택 n/39 → 아이콘 줄(잠긴 장비는 자물쇠 + Lv.N)
 *         고른 장비 이름 · 수치와 범위 `공격력 +5 [2-8]` · 효과 설명
 *         제작/재제작 비용(자원 · 시간) · 보유 자원 · [되돌리기][재제작]
 *   전용: ▶ 전용 장비 → 칸(잠긴 칸은 `Lv.18 달성 시 병사 전용 장비 해제`)
 *         고른 전용 장비의 수치 · 효과 · 옵션(고정·리롤) · [전용 장비 속성 확인]
 *
 * 규칙은 모두 core(management.ts · exclusive.ts)에서 읽는다(이 파일은 화면만).
 */
import {
  canCraft,
  canRecraft,
  canRefine,
  canUndoRecraft,
  equipmentDef,
  equipmentEffectSummary,
  equipmentEffectTexts,
  equipmentStats,
  equipmentUnlockLevel,
  isGrowthItem,
  ownedSoldierIds,
  smithyLevel,
  unlockedPoolEffects,
  type Cost,
} from '../core/management';
import { optionRules } from '../core/exclusive-options';
import type { EquipmentInst, GameState } from '../core/types';
import { equipmentName, resourceName, t, type Skin } from '../skins';
import { specs } from '../spec';
import type { Equipment } from '../spec/types';
import { el, span } from '../ui/dom';
import { exclusiveOptionsModel, type ExclusiveOptionsModel } from '../ui/model';
import { shell, type BuildingWindowHandlers } from './building-window';
import { equipmentIcon } from './equipment-art';
import { costBox, costLines, haveLines, label, pageButton, sectionHead, type CostModel, type PageButton, type ResLine } from './page-parts';
import { LOCK, nameOf, pixel } from './recruit-window';

/** 화면 안 선택(저장하지 않음). `scroll` 은 아이콘 줄의 스크롤 위치(다시 그려도 그대로). */
export const smithyUi: { item: string | null; copy: number; slot: number; exclusive: string | null; attrs: boolean; scroll: number } = {
  item: null,
  copy: -1,
  slot: 0,
  exclusive: null,
  attrs: false,
  scroll: 0,
};

export function resetSmithyUi(): void {
  Object.assign(smithyUi, { item: null, copy: -1, slot: 0, exclusive: null, attrs: false, scroll: 0 });
}

/** `smithy:item:<장비>` · `smithy:copy:<순번>` · `smithy:slot:<칸>` · `smithy:ex:<장비>` · `smithy:attrs` */
export function smithyUiAction(op: string, arg: string): void {
  if (op === 'item') {
    smithyUi.item = arg;
    smithyUi.copy = -1;
  } else if (op === 'copy') smithyUi.copy = Number(arg);
  else if (op === 'slot') smithyUi.slot = Number(arg);
  else if (op === 'ex') smithyUi.exclusive = arg;
  else if (op === 'attrs') smithyUi.attrs = !smithyUi.attrs;
}

// ── 모델 ──

export interface GearIcon {
  id: string;
  name: string;
  unlockLevel: number;
  locked: boolean;
  owned: number;
  selected: boolean;
}

/** `공격력 +5 [2-8]`. 아직 만들지 않았으면 값 없이 범위만. */
export interface StatLine {
  label: string;
  value: string | null;
  range: string;
}

export interface GearDetail {
  item: Equipment;
  name: string;
  stats: StatLine[];
  effects: string[];
  /** `장착: 장창`(없으면 null) */
  equipped: string | null;
  costLabel: string;
  cost: CostModel;
  have: ResLine[];
  buttons: PageButton[];
  reason: string | null;
}

export interface GearWindowModel {
  level: number;
  icons: GearIcon[];
  unlocked: number;
  copies: { index: number; label: string; selected: boolean }[];
  detail: GearDetail;
}

function statLines(skin: Skin, item: Equipment, inst: EquipmentInst | null): StatLine[] {
  const now = inst ? equipmentStats(inst) : null;
  const out: StatLine[] = [];
  for (const [key, text] of [
    ['atk', t(skin, 'statAtk', '공격력')],
    ['hp', t(skin, 'statHp', '체력')],
  ] as const) {
    const r = item.stats[key];
    if (r) out.push({ label: text, value: now ? `+${now[key]}` : null, range: r.min === r.max ? `[${r.min}]` : `[${r.min}-${r.max}]` });
  }
  return out;
}

function craftCostModel(skin: Skin, state: GameState, cost: Cost, free: boolean): CostModel {
  return { lines: costLines(state, cost), time: t(skin, 'instant', '즉시'), timeCut: null, free };
}

function refineButton(skin: Skin, state: GameState, inst: EquipmentInst): PageButton {
  const check = canRefine(state, inst.id);
  const cost = Object.values(check.cost).length > 0 ? ` (${costLines(state, check.cost).map((l) => `${resourceName(skin, l.key, l.key)} ${Math.ceil(l.amount)}`).join('·')})` : '';
  return { label: `${t(skin, 'refine', '제련')} +${inst.refine}${check.ok ? ` → +${inst.refine + 1}${cost}` : ''}`, action: `refine:${inst.id}`, ok: check.ok, reason: check.reason };
}

function craftDetail(skin: Skin, state: GameState, item: Equipment, effects: string[]): GearDetail {
  const check = canCraft(state, item.id);
  return {
    item,
    name: equipmentName(skin, item),
    stats: statLines(skin, item, null),
    effects,
    equipped: null,
    costLabel: t(skin, 'craftCost', '제작 비용'),
    cost: craftCostModel(skin, state, check.cost, check.free),
    have: haveLines(state, ['wood', 'iron', 'coin']),
    buttons: [{ label: t(skin, 'craft', '제작'), action: `craft:${item.id}`, ok: check.ok, reason: check.reason }],
    reason: check.reason,
  };
}

function ownedDetail(skin: Skin, state: GameState, item: Equipment, inst: EquipmentInst): GearDetail {
  const check = canRecraft(state, inst.id);
  const undo = canUndoRecraft(state, inst.id);
  return {
    item,
    name: `${equipmentName(skin, item)}${inst.refine > 0 ? ` +${inst.refine}` : ''}`,
    stats: statLines(skin, item, inst),
    effects: isGrowthItem(item.id)
      ? equipmentEffectSummary(inst)
      : equipmentEffectTexts(inst).map((e) => `${equipmentName(skin, smithyItem(e.itemId))}: ${e.text}`),
    equipped: inst.equippedSoldierId ? `${t(skin, 'equipped', '장착')}: ${nameOf(skin, inst.equippedSoldierId)}` : t(skin, 'unequipped', '미장착'),
    costLabel: t(skin, 'recraftCost', '재제작 비용'),
    cost: craftCostModel(skin, state, check.cost, check.free),
    have: haveLines(state, ['iron', 'coin']),
    buttons: [
      { label: t(skin, 'undoRecraft', '되돌리기'), action: `recraftUndo:${inst.id}`, ok: undo.ok, reason: undo.reason },
      { label: t(skin, 'recraft', '재제작'), action: `recraft:${inst.id}`, ok: check.ok, reason: check.reason },
      refineButton(skin, state, inst),
    ],
    reason: check.reason,
  };
}

export function gearWindowModel(skin: Skin, state: GameState): GearWindowModel {
  const level = smithyLevel(state);
  const items = specs.equipment.equipment
    .filter((e) => e.kind !== 'exclusive')
    .sort((a, b) => equipmentUnlockLevel(a) - equipmentUnlockLevel(b));
  const ownedOf = (id: string) => state.equipment.filter((e) => e.itemId === id);
  // 고르지 않았으면 가진 장비, 없으면 첫 장비를 고른 것으로 본다.
  const item = items.find((e) => e.id === smithyUi.item) ?? items.find((e) => ownedOf(e.id).length > 0) ?? items[0];
  const copies = ownedOf(item.id);
  // 방금 만든 것(마지막)이 기본
  const copy = smithyUi.copy >= 0 && smithyUi.copy < copies.length ? smithyUi.copy : copies.length - 1;
  const inst = copies[copy];
  const pool = unlockedPoolEffects(state).length;
  const before = isGrowthItem(item.id)
    ? [item.effectText]
    : [`${t(skin, 'craftEffects', '제작하면 이번 대전 효과 가운데 2가지가 무작위로 붙습니다')} (${t(skin, 'unlocked', '해제')} ${pool}${t(skin, 'kindUnit', '종')})`];
  const detail = inst ? ownedDetail(skin, state, item, inst) : craftDetail(skin, state, item, before);
  if (inst) {
    // 같은 장비를 하나 더 만들 수도 있다.
    const again = canCraft(state, item.id);
    detail.buttons.push({ label: t(skin, 'craftMore', '하나 더 제작'), action: `craft:${item.id}`, ok: again.ok, reason: again.reason });
  }
  return {
    level,
    icons: items.map((e) => ({ id: e.id, name: equipmentName(skin, e), unlockLevel: equipmentUnlockLevel(e), locked: level < equipmentUnlockLevel(e), owned: ownedOf(e.id).length, selected: e.id === item.id })),
    unlocked: items.filter((e) => level >= equipmentUnlockLevel(e)).length,
    copies: copies.length > 1 ? copies.map((c, i) => ({ index: i, label: `${i + 1}${c.equippedSoldierId ? ` · ${nameOf(skin, c.equippedSoldierId)}` : ''}`, selected: i === copy })) : [],
    detail,
  };
}

export interface ExclusiveSlot {
  index: number;
  item: Equipment | null;
  /** `Lv.18 달성 시 병사 전용 장비 해제`(열린 칸은 null) */
  lockText: string | null;
  selected: boolean;
}

export interface ExclusiveWindowModel {
  slots: ExclusiveSlot[];
  used: number;
  /** 빈 칸을 골랐을 때 만들 수 있는 전용 장비(가진 병종 것이 먼저) */
  choices: { id: string; name: string; soldier: string; have: boolean; selected: boolean }[];
  detail: GearDetail | null;
  options: ExclusiveOptionsModel | null;
  hint: string | null;
  attrsOpen: boolean;
  /** 전용 장비에 붙을 수 있는 속성과 범위 */
  attrs: { name: string; range: string }[];
}

export function exclusiveWindowModel(skin: Skin, state: GameState): ExclusiveWindowModel {
  const level = smithyLevel(state);
  const unlocks = specs.management.buildings.smithy?.exclusiveUnlockLevels ?? [];
  const owned = state.equipment.filter((e) => equipmentDef(e.itemId)?.kind === 'exclusive');
  const count = Math.max(unlocks.length, owned.length);
  const pick = Math.min(Math.max(0, smithyUi.slot), count - 1);
  const slots: ExclusiveSlot[] = Array.from({ length: count }, (_, i) => ({
    index: i,
    item: owned[i] ? equipmentDef(owned[i].itemId) : null,
    lockText: !owned[i] && level < (unlocks[i] ?? 0) ? `Lv.${unlocks[i]} ${t(skin, 'exclusiveUnlockHint', '달성 시 병사 전용 장비 해제')}` : null,
    selected: i === pick,
  }));
  const slot = slots[pick];
  const inst = owned[pick] ?? null;
  let choices: ExclusiveWindowModel['choices'] = [];
  let detail: GearDetail | null = null;
  if (inst && slot.item) {
    const item = slot.item;
    detail = {
      ...craftDetail(skin, state, item, [`${item.forSoldierId ? nameOf(skin, item.forSoldierId) : ''} ${t(skin, 'exclusiveOnly', '전용')}`, item.effectText]),
      name: `${equipmentName(skin, item)}${inst.refine > 0 ? ` +${inst.refine}` : ''}`,
      stats: statLines(skin, item, inst),
      equipped: inst.equippedSoldierId ? `${t(skin, 'equipped', '장착')}: ${nameOf(skin, inst.equippedSoldierId)}` : t(skin, 'unequipped', '미장착'),
      buttons: [refineButton(skin, state, inst)],
      reason: null,
    };
  } else if (!slot.lockText) {
    const mine = new Set(ownedSoldierIds(state));
    const has = (e: Equipment) => !!e.forSoldierId && mine.has(e.forSoldierId);
    const items = specs.equipment.equipment.filter((e) => e.kind === 'exclusive').sort((a, b) => Number(has(b)) - Number(has(a)));
    const item = items.find((e) => e.id === smithyUi.exclusive) ?? items[0];
    choices = items.map((e) => ({ id: e.id, name: equipmentName(skin, e), soldier: e.forSoldierId ? nameOf(skin, e.forSoldierId) : '', have: has(e), selected: e.id === item.id }));
    detail = craftDetail(skin, state, item, [`${item.forSoldierId ? nameOf(skin, item.forSoldierId) : ''} ${t(skin, 'exclusiveOnly', '전용')}`, item.effectText]);
  }
  return {
    slots,
    used: owned.length,
    choices,
    detail,
    options: inst ? exclusiveOptionsModel(skin, state, inst.id) : null,
    hint: slot.lockText,
    attrsOpen: smithyUi.attrs,
    attrs: optionRules().pool.map((o) => ({ name: t(skin, `option.${o.id}`, o.name), range: `[${o.range[0]}-${o.range[1]}]` })),
  };
}

// ── DOM ──

function detailNodes(d: GearDetail): HTMLElement {
  const stats = el('p', { className: 'pg-stats' });
  for (const s of d.stats) stats.append(el('span', { className: 'pg-stat' }, [span(`${s.label} `), ...(s.value ? [span(`${s.value} `, 'pg-up')] : []), span(s.range, 'pg-range')]));
  const box = el('div', { className: 'gv-desc pg-desc' }, [el('h4', { className: 'gv-desc-name' }, [span(d.name), ...(d.equipped ? [span(d.equipped, 'pg-side')] : [])]), stats]);
  for (const line of d.effects) if (line.trim()) box.append(el('p', { className: 'gv-desc-text', textContent: line }));
  return el('div', { className: 'pg-detail' }, [equipmentIcon(d.item, 'pg-big'), box]);
}

function actionRow(d: GearDetail, h: BuildingWindowHandlers): HTMLElement {
  const main = d.buttons.slice(0, 2);
  const rest = d.buttons.slice(2);
  const wrap = el('div', { className: 'pg-actions' });
  const row = el('div', { className: 'pg-btns' });
  main.forEach((b, i) => row.append(pageButton(b, h.act, `rw-go${main.length > 1 && i === 0 ? ' is-plain' : ''}`)));
  wrap.append(row);
  if (rest.length > 0) wrap.append(el('div', { className: 'pg-btns is-small' }, rest.map((b) => pageButton(b, h.act, 'pg-small'))));
  return wrap;
}

function choiceButton(action: string, selected: boolean, name: string, h: BuildingWindowHandlers, children: HTMLElement[], className = ''): HTMLButtonElement {
  const btn = el('button', { className: `rw-slot pg-slot${className}${selected ? ' is-selected' : ''}`, type: 'button' }, children);
  btn.dataset.action = action;
  btn.title = name;
  btn.setAttribute('aria-label', name);
  btn.setAttribute('aria-pressed', String(selected));
  btn.addEventListener('click', () => h.act(action));
  return btn;
}

/** 다시 그려도 아이콘 줄이 같은 자리에 머문다. */
function strip(className: string): HTMLElement {
  const box = el('div', { className: `rw-slots pg-strip ${className}` });
  box.addEventListener('scroll', () => {
    smithyUi.scroll = box.scrollTop;
  });
  const top = smithyUi.scroll;
  if (top > 0) queueMicrotask(() => (box.scrollTop = top));
  return box;
}

export function buildGearWindow(skin: Skin, m: GearWindowModel, tabs: { id: string; label: string }[], h: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'gearTab', '장비'), tabs, 'gear', h);
  body.classList.add('is-page');
  body.dataset.building = 'smithy';
  const icons = strip('');
  for (const e of m.icons) {
    const kids: HTMLElement[] = [equipmentIcon(smithyItem(e.id), 'pg-gear')];
    if (e.locked) kids.push(pixel(LOCK, 'pg-lock'), span(`Lv.${e.unlockLevel}`, 'hw-slot-lv'));
    if (e.owned > 0) kids.push(span(String(e.owned), 'hw-slot-count'));
    icons.append(choiceButton(`smithy:item:${e.id}`, e.selected, e.locked ? `${e.name} Lv.${e.unlockLevel}` : e.name, h, kids, e.locked ? ' is-off' : ''));
  }
  body.append(sectionHead(t(skin, 'gearSelect', '장비 선택'), `${m.unlocked}/${m.icons.length}`), icons);
  const box = el('div', { className: 'rw-box hw-box' });
  if (m.copies.length > 0) {
    const row = el('div', { className: 'pg-chips' });
    for (const c of m.copies) row.append(pageButton({ label: c.label, action: `smithy:copy:${c.index}`, ok: true, reason: null }, h.act, `pg-chip${c.selected ? ' is-on' : ''}`));
    box.append(row);
  }
  const d = m.detail;
  box.append(detailNodes(d), label(d.costLabel), costBox(skin, d.cost, d.have), actionRow(d, h));
  if (d.reason) box.append(el('p', { className: 'hw-reason', textContent: d.reason }));
  body.append(box);
  return overlay;
}

function smithyItem(id: string): Equipment {
  const item = equipmentDef(id);
  if (!item) throw new Error(`알 수 없는 장비 ${id}`);
  return item;
}

export function buildExclusiveWindow(skin: Skin, m: ExclusiveWindowModel, tabs: { id: string; label: string }[], h: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'exclusiveTab', '전용'), tabs, 'exclusive', h);
  body.classList.add('is-page');
  body.dataset.building = 'smithy';
  const slots = el('div', { className: 'pg-ex-slots' });
  for (const s of m.slots) {
    const kids = s.item ? [equipmentIcon(s.item, 'pg-gear')] : s.lockText ? [pixel(LOCK, 'rw-lock')] : [span('+', 'rw-plus')];
    const text = s.item ? equipmentName(skin, s.item) : (s.lockText ?? t(skin, 'exclusiveEmpty', '전용 장비 선택'));
    const cell = el('div', { className: 'pg-ex' }, [choiceButton(`smithy:slot:${s.index}`, s.selected, text, h, kids, s.lockText ? ' is-off' : ''), span(text, `pg-ex-text${s.lockText ? ' is-locked' : ''}`)]);
    cell.dataset.slot = String(s.index);
    slots.append(cell);
  }
  body.append(sectionHead(t(skin, 'exclusiveSelect', '전용 장비'), `${m.used}/${m.slots.length}`), slots);

  const box = el('div', { className: 'rw-box hw-box' });
  if (m.choices.length > 0) {
    const list = strip('');
    for (const c of m.choices) list.append(choiceButton(`smithy:ex:${c.id}`, c.selected, `${c.name} · ${c.soldier}`, h, [equipmentIcon(smithyItem(c.id), 'pg-gear'), span(c.soldier, 'pg-slot-name')], c.have ? '' : ' is-off'));
    box.append(list);
  }
  const d = m.detail;
  if (d) {
    box.append(detailNodes(d));
    if (m.options) {
      const o = m.options;
      box.append(label(`${t(skin, 'exclusiveOptions', '전용 무기 옵션')} · ${t(skin, 'optionLocked', '고정됨')} ${o.lockedCount}/${o.maxLocked}`));
      for (const r of o.rows) {
        const lock = pageButton({ label: r.locked ? t(skin, 'optionUnlock', '고정 풀기') : `${t(skin, 'optionLock', '고정')} (${o.lockCostText})`, action: r.action, ok: !r.disabledReason, reason: r.disabledReason }, h.act, 'pg-small');
        box.append(el('div', { className: `pg-option${r.locked ? ' is-locked' : ''}` }, [span(r.label), lock]));
      }
      const reroll: PageButton = { label: `${t(skin, 'optionReroll', '옵션 리롤')} (${o.rerollCostText})`, action: o.rerollAction, ok: !o.rerollDisabledReason, reason: o.rerollDisabledReason };
      box.append(el('div', { className: 'pg-btns is-small' }, [pageButton(reroll, h.act, 'pg-small'), ...d.buttons.map((b) => pageButton(b, h.act, 'pg-small'))]));
    } else {
      box.append(label(d.costLabel), costBox(skin, d.cost, d.have), actionRow(d, h));
      if (d.reason) box.append(el('p', { className: 'hw-reason', textContent: d.reason }));
    }
  } else if (m.hint) box.append(el('p', { className: 'hw-empty', textContent: m.hint }));
  const link = pageButton({ label: t(skin, 'exclusiveAttrs', '전용 장비 속성 확인'), action: 'smithy:attrs', ok: true, reason: null }, h.act, 'pg-link');
  link.setAttribute('aria-expanded', String(m.attrsOpen));
  box.append(link);
  if (m.attrsOpen) box.append(el('ul', { className: 'pg-attrs' }, m.attrs.map((a) => el('li', {}, [span(a.name), span(a.range, 'pg-range')]))));
  body.append(box);
  return overlay;
}
