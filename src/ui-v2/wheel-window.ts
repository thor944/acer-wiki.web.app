/**
 * v2 랜덤 돌림판 창. 규칙은 `core/wheel.ts`(이 파일은 화면만).
 *
 *   돌림판 · 1일째                    ×
 *              ▼
 *        ( 9칸 원판, 칸마다 그림 + 수량 )
 *   결과: 식량 +450 · 목재 +450 · 석재 +450
 *   [ 돌리기  9/10 ]
 */
import { specs } from '../spec';
import { rewardText } from '../core/treasure';
import { canSpinWheel, wheelDay, wheelOf, wheelSlotAmount, wheelSlots, wheelSpinsLeft, type WheelResult } from '../core/wheel';
import type { GameState } from '../core/types';
import type { WheelSlotSpec } from '../spec/types';
import { rewardLabels, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon } from '../ui/icons';

export const WHEEL_SPIN_MS = 3000;
const TURNS = 5;

/** 화면 상태(저장하지 않음). spin 이 있으면 도는 중. */
export const wheelUi: { angle: number; spin: { from: number; to: number; startedAt: number } | null; result: WheelResult | null } = { angle: 0, spin: null, result: null };

export function resetWheelUi(): void {
  wheelUi.angle = 0;
  wheelUi.spin = null;
  wheelUi.result = null;
}

/** from 에서 시계 방향으로 TURNS 바퀴 이상 돌아 slot 이 바늘(위쪽)에 오는 각도. */
export function wheelAngle(from: number, slot: number): number {
  const step = 360 / wheelSlots().length;
  const base = Math.ceil(from / 360) * 360 + TURNS * 360;
  return base - slot * step;
}

export interface WheelSlotModel {
  id: string;
  kind: WheelSlotSpec['kind'];
  /** 그림(없으면 글자만) */
  icons: string[];
  text: string;
  /** 낭독용 이름 */
  label: string;
}

export interface WheelWindowModel {
  title: string;
  slots: WheelSlotModel[];
  left: number;
  max: number;
  boosted: boolean;
  multiplier: number;
  /** 도는 중이 아니고 결과가 있을 때 */
  result: { slot: number; text: string } | null;
  spinning: boolean;
  reason: string | null;
  note: string;
}

export function wheelWindowModel(skin: Skin, state: GameState): WheelWindowModel {
  const day = wheelDay(state.clockMinutes);
  const labels = rewardLabels(skin);
  const { multiplier, resources, spinsPerDay } = specs.wheel;
  const tripleText = `${t(skin, 'wheelNext', '다음 보상')} ×${multiplier}`;
  const randomText = t(skin, 'wheelRandom', '랜덤보상');
  const slots = wheelSlots().map((slot): WheelSlotModel => {
    const base = { id: slot.id, kind: slot.kind };
    if (slot.kind === 'multiplier') return { ...base, icons: [], text: `×${multiplier}`, label: tripleText };
    if (slot.kind === 'random') return { ...base, icons: [], text: '?', label: randomText };
    const keys = slot.kind === 'resource' ? resources : [slot.item ?? ''];
    const amount = wheelSlotAmount(slot, day).toLocaleString('ko-KR');
    return { ...base, icons: keys, text: amount, label: `${keys.map((k) => labels[k] ?? k).join('·')} ${amount}` };
  });
  const spinning = wheelUi.spin !== null;
  const r = spinning ? null : wheelUi.result;
  const prefix = r ? `${slots[r.slot].kind === 'random' ? `${randomText} · ` : ''}${r.multiplier > 1 ? `×${r.multiplier} · ` : ''}` : '';
  return {
    title: `${t(skin, 'wheel', '돌림판')} · ${day}일째`,
    slots,
    left: wheelSpinsLeft(state),
    max: spinsPerDay,
    // 도는 동안에는 결과를 미리 보여 주지 않는다.
    boosted: !spinning && wheelOf(state).boosted,
    multiplier,
    result: r ? { slot: r.slot, text: r.rewardSlot === null ? tripleText : `${prefix}${rewardText(r.rewards, labels)}` } : null,
    spinning,
    reason: canSpinWheel(state).reason,
    note: `자원 칸은 ${resources.map((k) => labels[k] ?? k).join('·')}을 적힌 수만큼 모두 줍니다. 수량은 날마다 늘어납니다.`,
  };
}

export interface WheelWindowHandlers {
  spin(): void;
  close(): void;
}

export function buildWheelWindow(skin: Skin, m: WheelWindowModel, handlers: WheelWindowHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-pol-overlay v2-wheel-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: 'v2-pol v2-wheel' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', m.title);
  const close = el('button', { className: 'v2-pol-x', type: 'button', textContent: '×' });
  close.setAttribute('aria-label', t(skin, 'close', '닫기'));
  close.addEventListener('click', () => handlers.close());
  box.append(el('div', { className: 'v2-pol-head' }, [el('h3', { className: 'v2-pol-title', textContent: m.title }), close]));

  const disc = el('div', { className: 'v2-wheel-disc' });
  const step = 360 / m.slots.length;
  m.slots.forEach((slot, i) => {
    const cell = el('div', { className: `v2-wheel-slot is-${slot.kind}${m.result?.slot === i ? ' is-hit' : ''}` });
    cell.dataset.slot = slot.id;
    cell.setAttribute('role', 'img');
    cell.setAttribute('aria-label', slot.label);
    cell.style.setProperty('--at', `${i * step}deg`);
    const icons = el('span', { className: 'v2-wheel-icons' });
    for (const id of slot.icons) if (hasIcon(id)) icons.append(icon(id, 'v2-icon'));
    if (slot.icons.length > 0) cell.append(icons);
    cell.append(span(slot.text, 'v2-wheel-num'));
    disc.append(cell);
  });
  const spin = wheelUi.spin;
  disc.style.setProperty('--to', `${wheelUi.angle}deg`);
  if (spin) {
    // 도는 중에 화면을 다시 그려도 이어서 돌게, 지난 시간만큼 앞당겨 시작한다.
    disc.classList.add('is-spinning');
    disc.style.setProperty('--from', `${spin.from}deg`);
    disc.style.animationDuration = `${WHEEL_SPIN_MS}ms`;
    disc.style.animationDelay = `${Math.min(0, spin.startedAt - Date.now())}ms`;
  }
  box.append(el('div', { className: 'v2-wheel-stage' }, [el('i', { className: 'v2-wheel-pin' }), disc]));

  const status = m.spinning ? t(skin, 'wheelSpinning', '돌리는 중…') : (m.result?.text ?? t(skin, 'wheelReady', '돌리기를 누르세요.'));
  const line = el('p', { className: `v2-wheel-result${m.result ? ' is-done' : ''}`, textContent: status });
  line.setAttribute('role', 'status');
  box.append(line);
  if (m.boosted) box.append(el('p', { className: 'v2-wheel-boost', textContent: `${t(skin, 'wheelNext', '다음 보상')} ×${m.multiplier} 대기 중` }));

  const go = el('button', { className: 'v2-wheel-go', type: 'button', textContent: `${t(skin, 'wheelSpin', '돌리기')} ${m.left}/${m.max}` });
  go.dataset.action = 'wheel:spin';
  go.disabled = m.spinning || m.reason !== null;
  go.addEventListener('click', () => handlers.spin());
  box.append(go);
  if (!m.spinning && m.reason) box.append(el('p', { className: 'v2-wheel-note is-reason', textContent: m.reason }));
  box.append(el('p', { className: 'v2-wheel-note', textContent: m.note }));
  overlay.append(box);
  return overlay;
}
