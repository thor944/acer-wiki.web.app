/**
 * v2 병원 `부상병 치료` 탭(건물 정보 | 부상병 치료).
 *
 * 원작 캡처에는 이 탭 화면이 없어 `병사 모집` 창(recruit-window.ts)과 같은 모양으로 만들었다:
 *
 *   [건물 정보][부상병 치료]
 *   ▶ 부상병 ··················· (used/capacity)
 *   ┌ 전패 후 병원 진입 30% · 치료 시간 감소 0%
 *   │ 부상병 선택 - - - - -  [병종×n][병종×n][ ][ ][ ]    ← 고르면 초록 테두리
 *   │ 치료 비용 - - - - -  식량 · 금화 · 시간   [−] n [+]   [치료]
 *   └
 *   ▶ 치료 대기열(n/3)  [1][2][3][4🔒][5🔒][6🔒]           ← 한도 = queueBase + 정책 발달한 교통
 *
 * 규칙은 모두 `core/hospital.ts` 에서 읽는다(이 파일은 화면만).
 */
import { nowMinutes } from '../core/economy';
import { fmtCountdown } from '../core/recruit-view';
import { canHeal, hospitalView } from '../core/hospital';
import { specs } from '../spec';
import type { GameState } from '../core/types';
import { parsePixelArt, pixelArtSvg } from '../skins/assets/pixel';
import { soldierName, soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { unitThumb } from '../ui/sprites';
import { shell, type BuildingWindowHandlers } from './building-window';

/** 치료 대기열 칸 수(화면). 지금 한도를 넘는 칸은 잠금. */
export const HEAL_QUEUE_SLOTS = 6;
/** 부상병 선택 한 줄 최소 칸 수. */
export const WOUNDED_SLOTS = 5;

/** 화면 안 선택(저장하지 않음): 고른 부상병 묶음(`병종:레벨`) · 치료 수량. */
export const hospitalUi: { pick: string | null; count: number | null } = { pick: null, count: null };

export function resetHospitalUi(): void {
  hospitalUi.pick = null;
  hospitalUi.count = null;
}

const LOCK = parsePixelArt(
  ['...kkkk...', '..kwllwk..', '.kl....lk.', '.kl....lk.', 'kkkkkkkkkk', 'kyyyyyyyYk', 'kyyyYYyyYk', 'kyyyYYyyYk', 'kyyyyyyyYk', 'kYYYYYYYYk', 'kkkkkkkkkk'],
  { y: '#FFD352', Y: '#DE9A52', l: '#B9B4AA', w: '#F4F1EA', k: '#523C39' },
);
/** 붕대 감은 병사(그림이 없는 병종 대신). */
const WOUNDED = parsePixelArt(
  ['....rr....', '...llll...', '..wwwwww..', '.wwrwwwww.', '...wwww...', '...wkwk...', '...wwww...', '..rrwwrr..', '..rrrrrr..', '...N..N...'],
  { r: '#C0392B', l: '#A7A29A', w: '#F4F1EA', k: '#3b2a1e', N: '#6E4628' },
);

function pixel(art: ReturnType<typeof parsePixelArt>, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}

function portrait(skin: Skin, soldierId: string, className: string): HTMLElement {
  const img = unitThumb(soldierSpriteUrl(skin, soldierId), `${className} v2-sprite`, spriteScale(skin, soldierSpriteKey(soldierId)));
  return img ?? pixel(WOUNDED, className);
}

function nameOf(skin: Skin, id: string): string {
  const s = specs.soldiers.soldiers.find((x) => x.id === id);
  return s ? soldierName(skin, s) : id;
}

// ── 모델 ──

export interface WoundedSlotModel {
  key: string;
  soldierId: string;
  level: number;
  count: number;
  selected: boolean;
}

export interface HealQueueSlotModel {
  no: number;
  locked: boolean;
  soldierId: string | null;
  count: number;
  left: string;
}

export interface HospitalWindowModel {
  level: number;
  used: number;
  capacity: number;
  woundChancePct: number;
  reductionPct: number;
  wounded: WoundedSlotModel[];
  picked: WoundedSlotModel | null;
  count: number;
  maxCount: number;
  cost: { food: string; coin: string; time: string; short: boolean };
  /** `heal:<병종>:<레벨>:<수>` (고른 부상병이 없으면 null) */
  action: string | null;
  canHeal: boolean;
  reason: string | null;
  free: boolean;
  freeHeals: number;
  queueUsed: number;
  queueLimit: number;
  queue: HealQueueSlotModel[];
}

export function hospitalWindowModel(state: GameState): HospitalWindowModel {
  const view = hospitalView(state);
  const batchMax = specs.management.hospital.batchMax;
  if (hospitalUi.pick && !view.wounded.some((w) => `${w.soldierId}:${w.level}` === hospitalUi.pick)) {
    hospitalUi.pick = null;
    hospitalUi.count = null;
  }
  // 고르지 않았으면 첫 묶음을 고른 것으로 본다(모집 창이 첫 병종을 고른 상태로 열리는 것과 같다).
  const pick = hospitalUi.pick ?? (view.wounded[0] ? `${view.wounded[0].soldierId}:${view.wounded[0].level}` : null);
  const wounded: WoundedSlotModel[] = view.wounded.map((w) => {
    const key = `${w.soldierId}:${w.level}`;
    return { key, soldierId: w.soldierId, level: w.level, count: w.count, selected: key === pick };
  });
  const picked = wounded.find((w) => w.selected) ?? null;
  const maxCount = picked ? Math.min(picked.count, batchMax) : 0;
  const count = picked ? Math.max(1, Math.min(maxCount, hospitalUi.count ?? maxCount)) : 0;

  let cost = { food: '-', coin: '-', time: '-', short: false };
  let action: string | null = null;
  let ok = false;
  let reason: string | null = picked ? null : '치료할 부상병이 없습니다.';
  let free = false;
  if (picked) {
    const check = canHeal(state, picked.soldierId, picked.level, count);
    const full = check.free ? {} : check.cost;
    cost = {
      food: String(Math.ceil(full.food ?? 0)),
      coin: String(Math.ceil(full.coin ?? 0)),
      time: fmtCountdown(check.minutes * 60),
      short: !check.ok && (check.reason ?? '').startsWith('자원 부족'),
    };
    action = `heal:${picked.soldierId}:${picked.level}:${count}`;
    ok = check.ok;
    reason = check.reason;
    free = check.free;
  }

  const queue: HealQueueSlotModel[] = [];
  for (let i = 0; i < Math.max(HEAL_QUEUE_SLOTS, view.queueLimit); i += 1) {
    const order = view.heals[i];
    queue.push({
      no: i + 1,
      locked: i >= view.queueLimit,
      soldierId: order?.soldierId ?? null,
      count: order?.count ?? 0,
      left: order ? fmtCountdown(Math.max(0, order.endsAt - nowMinutes(state)) * 60) : '',
    });
  }

  return {
    level: view.level,
    used: view.used,
    capacity: view.capacity,
    woundChancePct: view.woundChancePct,
    reductionPct: view.reductionPct,
    wounded,
    picked,
    count,
    maxCount,
    cost,
    action,
    canHeal: ok,
    reason,
    free,
    freeHeals: view.freeHeals,
    queueUsed: view.heals.length,
    queueLimit: view.queueLimit,
    queue,
  };
}

// ── DOM ──

function sectionHead(text: string, sub?: string, right?: string): HTMLElement {
  const ribbon = el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]);
  if (sub) ribbon.append(span(sub, 'rw-ribbon-sub'));
  const head = el('div', { className: 'rw-head' }, [ribbon, el('i', { className: 'rw-dots' })]);
  if (right !== undefined) head.append(span(right, 'rw-count'));
  return head;
}

function label(text: string): HTMLElement {
  return el('div', { className: 'rw-label' }, [span(text, 'rw-label-text'), el('i', { className: 'rw-dash' })]);
}

export function buildHospitalWindow(skin: Skin, m: HospitalWindowModel, tabs: { id: string; label: string }[], handlers: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'healTab', '부상병 치료'), tabs, 'heal', handlers);
  body.classList.add('is-heal');
  body.dataset.building = 'hospital';

  body.append(sectionHead(t(skin, 'wounded', '부상병'), undefined, `${m.used}/${m.capacity}`));
  const box = el('div', { className: 'rw-box hw-box' });
  box.append(
    el('p', { className: 'hw-info' }, [
      span(`${t(skin, 'woundChance', '전패 후 병원 진입 확률')} ${m.woundChancePct}%`, 'hw-info-item'),
      span(`${t(skin, 'healTimeCut', '치료 시간 감소')} ${m.reductionPct}%`, 'hw-info-item'),
    ]),
    label(t(skin, 'woundedSelect', '부상병 선택')),
  );

  const slots = el('div', { className: 'rw-slots hw-slots' });
  for (const w of m.wounded) {
    const action = `heal:pick:${w.key}`;
    const btn = el('button', { className: `rw-slot hw-slot${w.selected ? ' is-selected' : ''}`, type: 'button' });
    btn.dataset.action = action;
    btn.dataset.soldier = w.soldierId;
    btn.setAttribute('aria-label', `${nameOf(skin, w.soldierId)} Lv.${w.level} ×${w.count}`);
    btn.setAttribute('aria-pressed', String(w.selected));
    btn.append(portrait(skin, w.soldierId, 'rw-slot-art'), span(`×${w.count}`, 'hw-slot-count'), span(`Lv.${w.level}`, 'hw-slot-lv'));
    btn.addEventListener('click', () => handlers.act(action));
    slots.append(btn);
  }
  for (let i = m.wounded.length; i < WOUNDED_SLOTS; i += 1) slots.append(el('div', { className: 'rw-slot hw-slot is-empty' }));
  box.append(slots);
  if (m.wounded.length === 0) box.append(el('p', { className: 'hw-empty', textContent: t(skin, 'noWounded', '치료할 부상병이 없습니다.') }));

  box.append(label(t(skin, 'healCost', '치료 비용')));
  const costs = el('div', { className: `rw-costs${m.cost.short ? ' is-short' : ''}` }, [
    el('div', { className: 'rw-cost-row' }, [
      el('span', { className: 'rw-cost' }, [icon('food', 'v2-px'), span(m.cost.food, 'rw-cost-num')]),
      el('span', { className: 'rw-cost' }, [icon('coin', 'v2-px'), span(m.cost.coin, 'rw-cost-num')]),
    ]),
    el('div', { className: 'rw-cost-row' }, [el('span', { className: 'rw-cost' }, [icon('hourglass', 'v2-px'), span(m.cost.time, 'rw-cost-num')])]),
  ]);
  const step = (dir: 'less' | 'more', text: string, disabled: boolean): HTMLElement => {
    const b = el('button', { className: `hw-step is-${dir}`, type: 'button', textContent: text });
    b.dataset.action = `heal:${dir}`;
    b.setAttribute('aria-label', dir === 'less' ? '하나 줄이기' : '하나 늘리기');
    if (disabled) b.disabled = true;
    else b.addEventListener('click', () => handlers.act(`heal:${dir}`));
    return b;
  };
  const stepper = el('div', { className: 'hw-stepper' }, [step('less', '−', m.count <= 1), span(String(m.count), 'hw-count'), step('more', '+', m.count >= m.maxCount)]);
  const go = el('button', { className: `rw-go${m.free ? ' is-free' : ''}`, type: 'button', textContent: m.free ? t(skin, 'freeHeal', '무료 치료') : t(skin, 'healStart', '치료') });
  if (m.action) go.dataset.action = m.action;
  if (!m.canHeal || !m.action) {
    go.disabled = true;
    if (m.reason) go.title = m.reason;
  } else {
    const action = m.action;
    go.addEventListener('click', () => handlers.act(action));
  }
  box.append(el('div', { className: 'rw-cost-wrap' }, [costs, el('div', { className: 'hw-act' }, [stepper, go])]));
  if (m.reason && m.picked && !m.canHeal) box.append(el('p', { className: 'hw-reason', textContent: m.reason }));
  body.append(box);

  const queue = el('div', { className: 'rw-queue' });
  for (const slot of m.queue) {
    const cell = el('div', { className: `rw-q${slot.no === 1 ? ' is-first' : ''}${slot.locked ? ' is-locked' : ''}${slot.soldierId ? ' is-busy' : ''}` });
    cell.dataset.no = String(slot.no);
    if (slot.soldierId) {
      cell.append(portrait(skin, slot.soldierId, 'rw-q-art'), span(`×${slot.count}`, 'rw-q-count'), span(slot.left, 'rw-q-left'));
      cell.title = `${nameOf(skin, slot.soldierId)} ×${slot.count}`;
    } else if (slot.locked) cell.append(pixel(LOCK, 'rw-lock rw-q-lock'));
    cell.append(span(String(slot.no), 'rw-q-no'));
    queue.append(cell);
  }
  body.append(sectionHead(t(skin, 'healQueue', '치료 대기열'), `(${m.queueUsed}/${m.queueLimit})`), queue);
  return overlay;
}
