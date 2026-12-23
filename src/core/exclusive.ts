import { equipmentDef, equipmentOf, missingCost, pay, smithyLevel, type ActionResult, type Cost } from './management';
import { optionDef, optionLabel, optionRng, optionRules, rollOptions } from './exclusive-options';
import type { EquipmentInst, ExclusiveOption, GameState } from './types';
import { econCost } from './economy';

/**
 * 전용 무기 옵션 리롤·고정기 잠금(대장간).
 * - 리롤: 철·동전(exclusiveOptions.rerollCost)을 내고 잠기지 않은 옵션만 다시 뽑는다.
 * - 잠금: 옵션 1개를 잠글 때마다 고정기(Resources.fixer) lockFixerCost 개. 풀 때는 돌려주지 않는다.
 * 기존 제련(refine)과는 독립이다.
 */
export interface OptionCheck {
  ok: boolean;
  reason: string | null;
  cost: Cost;
}

function exclusiveInst(state: GameState, instId: string): { inst: EquipmentInst | null; reason: string | null } {
  const inst = equipmentOf(state, instId);
  if (!inst) return { inst: null, reason: '알 수 없는 장비' };
  if (equipmentDef(inst.itemId)?.kind !== 'exclusive') return { inst: null, reason: '전용 무기만 옵션이 있습니다' };
  if (smithyLevel(state) < 1) return { inst: null, reason: '대장간이 필요합니다' };
  return { inst, reason: null };
}

function lackReason(lack: Cost): string {
  if (lack.fixer) return `고정기 ${lack.fixer}개 부족`;
  return `자원 부족: ${Object.keys(lack).join('·')}`;
}

export function exclusiveOptionsOf(inst: EquipmentInst): ExclusiveOption[] {
  return inst.options ?? [];
}

export function lockedCount(inst: EquipmentInst): number {
  return exclusiveOptionsOf(inst).filter((o) => o.locked).length;
}

export function rerollCost(): Cost {
  return econCost({ ...optionRules().rerollCost });
}

export function canRerollOptions(state: GameState, instId: string): OptionCheck {
  const cost = rerollCost();
  const { inst, reason } = exclusiveInst(state, instId);
  if (!inst) return { ok: false, reason, cost };
  const options = exclusiveOptionsOf(inst);
  if (options.length > 0 && options.every((o) => o.locked)) return { ok: false, reason: '모든 옵션이 고정되어 있습니다', cost };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: lackReason(lack), cost };
  return { ok: true, reason: null, cost };
}

/** 잠기지 않은 옵션만 다시 뽑는다. */
export function rerollOptions(state: GameState, instId: string): ActionResult {
  const check = canRerollOptions(state, instId);
  if (!check.ok) return { ok: false, reason: check.reason };
  const inst = equipmentOf(state, instId);
  if (!inst) return { ok: false, reason: '알 수 없는 장비' };
  pay(state, check.cost);
  inst.optionRerolls = (inst.optionRerolls ?? 0) + 1;
  inst.options = rollOptions(exclusiveOptionsOf(inst), optionRng(state.seed, inst.id, inst.optionRerolls));
  state.log.push({
    at: state.clockMinutes,
    text: `${equipmentDef(inst.itemId)?.name ?? inst.itemId} 옵션 리롤 ${inst.optionRerolls}회: ${inst.options.map((o) => `${optionLabel(o)}${o.locked ? '(고정)' : ''}`).join(' · ')}.`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

export function lockCost(): Cost {
  return { fixer: optionRules().lockFixerCost };
}

export function canLockOption(state: GameState, instId: string, slot: number): OptionCheck {
  const cost = lockCost();
  const { inst, reason } = exclusiveInst(state, instId);
  if (!inst) return { ok: false, reason, cost };
  const opt = exclusiveOptionsOf(inst)[slot];
  if (!opt) return { ok: false, reason: '옵션이 없습니다', cost };
  if (opt.locked) return { ok: false, reason: '이미 고정된 옵션입니다', cost };
  const max = optionRules().maxLocked;
  if (lockedCount(inst) >= max) return { ok: false, reason: `옵션은 최대 ${max}개까지 고정합니다`, cost };
  const lack = missingCost(state, cost);
  if (Object.keys(lack).length > 0) return { ok: false, reason: lackReason(lack), cost };
  return { ok: true, reason: null, cost };
}

/** 옵션 1개를 고정기로 잠근다(다음 리롤에서 유지). */
export function lockOption(state: GameState, instId: string, slot: number): ActionResult {
  const check = canLockOption(state, instId, slot);
  if (!check.ok) return { ok: false, reason: check.reason };
  const inst = equipmentOf(state, instId);
  const opt = inst?.options?.[slot];
  if (!inst || !opt) return { ok: false, reason: '옵션이 없습니다' };
  pay(state, check.cost);
  opt.locked = true;
  state.log.push({
    at: state.clockMinutes,
    text: `${equipmentDef(inst.itemId)?.name ?? inst.itemId} 옵션 고정: ${optionLabel(opt)} (고정기 -${check.cost.fixer}).`,
    kind: 'info',
  });
  return { ok: true, reason: null };
}

/** 잠금을 푼다(고정기는 돌려주지 않는다). */
export function unlockOption(state: GameState, instId: string, slot: number): ActionResult {
  const { inst, reason } = exclusiveInst(state, instId);
  if (!inst) return { ok: false, reason };
  const opt = inst.options?.[slot];
  if (!opt) return { ok: false, reason: '옵션이 없습니다' };
  if (!opt.locked) return { ok: false, reason: '고정되지 않은 옵션입니다' };
  opt.locked = false;
  return { ok: true, reason: null };
}

/** 🔒 토글: 잠겨 있으면 풀고, 아니면 고정기를 써서 잠근다. */
export function toggleOptionLock(state: GameState, instId: string, slot: number): ActionResult {
  const opt = equipmentOf(state, instId)?.options?.[slot];
  return opt?.locked ? unlockOption(state, instId, slot) : lockOption(state, instId, slot);
}

export { optionDef, optionLabel };
