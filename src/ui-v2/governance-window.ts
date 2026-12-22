/**
 * v2 거점 `내정` 탭(건물 정보 | 내정).
 *
 *   [건물 정보][내정 NEW]
 *   ▶ 정책 선택 ··························
 *   [NEW][🔒][🔒][🔒][🔒][🔒]              ← 정책 칸 6개(거점 Lv.3·5·7·10·15·20 에 열림)
 *   ┌ 정책 효과 ─────────────────────┐      ← 반포한 정책의 효과 목록
 *   └───────────────────────────────┘
 *
 *   빈 칸이 열려 있으면 그 위에 반포 팝업(창 본문은 어둡게):
 *   ┌ 반포할 정책 선택:                    ◢┐
 *   │ [정책][정책][정책]   [ 무료 초기화 ]   │  ← 후보 3개(고르면 초록 테두리 + 체크), 초기화는 3개 모두 새로
 *   │ ┌ 이름 / 효과 문장 ───────────────┐   │
 *   │        [ 반포 ]                 [⌄]   │  ← ⌄ = 팝업 접기(칸·효과를 보고 다시 열기)
 *
 * 규칙은 모두 `core/governance.ts` 에서 읽는다(이 파일은 화면만). 캡처의 `평가 조회`(별점)는 도감 단계에서 다룬다.
 */
import { capitalLevel } from '../core/management';
import { governanceView } from '../core/governance';
import { costLines, type CostLine } from '../core/recruit-view';
import type { GameState } from '../core/types';
import { parsePixelArt, pixelArtSvg } from '../skins/assets/pixel';
import { resourceName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon } from '../ui/icons';
import { shell, type BuildingWindowHandlers } from './building-window';
import { policyIcon } from './policy-art';

/** 화면 안 선택(저장하지 않음): 고른 후보 · 팝업 접힘. */
export const governanceUi: { selected: string | null; folded: boolean } = { selected: null, folded: false };

export function resetGovernanceUi(): void {
  governanceUi.selected = null;
  governanceUi.folded = false;
}

const LOCK = parsePixelArt(
  ['...kkkk...', '..kwllwk..', '.kl....lk.', '.kl....lk.', 'kkkkkkkkkk', 'kyyyyyyyYk', 'kyyyYYyyYk', 'kyyyYYyyYk', 'kyyyyyyyYk', 'kYYYYYYYYk', 'kkkkkkkkkk'],
  { y: '#FFD352', Y: '#DE9A52', l: '#B9B4AA', w: '#F4F1EA', k: '#523C39' },
);
const CHECK = parsePixelArt(['.......w', '......ww', 'w....ww.', 'ww..ww..', '.wwww...', '..ww....'], { w: '#FFFFFF' });
/** 접기 버튼: 초록 갈매기(⌄). */
const FOLD = parsePixelArt(['kk.....kk', 'kgk...kgk', 'kggk.kggk', '.kggkggk.', '..kgggk..', '...kgk...', '....k....'], { g: '#B5E655', k: '#4E6B1F' });

function pixel(art: ReturnType<typeof parsePixelArt>, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}

// ── 모델 ──

export interface GovSlotModel {
  index: number;
  unlockLevel: number;
  /** locked = 거점 레벨 미달, open = 지금 채울 칸(NEW), filled = 반포함, waiting = 열렸지만 앞 칸 먼저 */
  status: 'locked' | 'open' | 'filled' | 'waiting';
  policyId: string | null;
  name: string | null;
}

export interface GovChoiceModel {
  id: string;
  name: string;
  text: string;
  selected: boolean;
}

export interface GovPopupModel {
  choices: GovChoiceModel[];
  /** 고른 후보(없으면 null → `정책을(를) 하나 선택하세요.`) */
  picked: GovChoiceModel | null;
  reset: { label: string; free: boolean; costs: CostLine[]; ok: boolean; reason: string | null };
  /** `gov:proclaim:<id>` (고르지 않았으면 null) */
  proclaim: string | null;
}

export interface GovernanceWindowModel {
  capitalLevel: number;
  slots: GovSlotModel[];
  effects: { id: string; name: string; text: string }[];
  /** 효과가 없을 때 안내(`거점 Lv.3 달성 시 새로운 정책 해제` 등) */
  hint: string | null;
  /** 열린 빈 칸이 있으면 팝업 */
  popup: GovPopupModel | null;
  folded: boolean;
  /** 탭 NEW 배지 */
  isNew: boolean;
}

export function governanceWindowModel(skin: Skin, state: GameState): GovernanceWindowModel {
  const view = governanceView(state);
  const slots: GovSlotModel[] = view.slots.map((s) => ({
    index: s.index,
    unlockLevel: s.unlockLevel,
    status: s.policyId ? 'filled' : s.open ? 'open' : s.unlocked ? 'waiting' : 'locked',
    policyId: s.policyId,
    name: s.policyId ? (view.enacted.find((e) => e.id === s.policyId)?.name ?? null) : null,
  }));
  if (governanceUi.selected && !view.choices.some((c) => c.id === governanceUi.selected)) governanceUi.selected = null;
  let popup: GovPopupModel | null = null;
  if (view.choices.length > 0) {
    const choices = view.choices.map((c) => ({ id: c.id, name: c.name, text: c.text, selected: c.id === governanceUi.selected }));
    const r = view.reset;
    popup = {
      choices,
      picked: choices.find((c) => c.selected) ?? null,
      reset: {
        label: r.free ? t(skin, 'govFreeReset', '무료 초기화') : t(skin, 'govReset', '초기화'),
        free: r.free,
        costs: r.free ? [] : costLines(state, r.cost),
        ok: r.ok,
        reason: r.reason,
      },
      proclaim: governanceUi.selected ? `gov:proclaim:${governanceUi.selected}` : null,
    };
  } else governanceUi.folded = false;
  let hint: string | null = null;
  if (view.enacted.length === 0) {
    hint =
      view.nextUnlockLevel !== null && slots.every((s) => s.status === 'locked')
        ? `거점 Lv.${view.nextUnlockLevel} ${t(skin, 'govUnlockHint', '달성 시 새로운 정책 해제')}`
        : popup
          ? t(skin, 'govPickHint', '반포할 정책을 골라 빈 칸에 넣으세요.')
          : null;
  }
  return {
    capitalLevel: capitalLevel(state),
    slots,
    effects: view.enacted.map((e) => ({ id: e.id, name: e.name, text: e.text })),
    hint,
    popup,
    folded: governanceUi.folded,
    isNew: popup !== null,
  };
}

// ── DOM ──

function ribbonHead(text: string): HTMLElement {
  return el('div', { className: 'rw-head' }, [el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]), el('i', { className: 'rw-dots' })]);
}

function costChip(skin: Skin, line: CostLine): HTMLElement {
  const item = el('span', { className: `gv-reset-cost${line.short ? ' is-short' : ''}` });
  if (hasIcon(line.key)) item.append(icon(line.key, 'v2-px'));
  else item.append(span(resourceName(skin, line.key, line.key)));
  item.append(span(String(Math.ceil(line.amount))));
  return item;
}

function slotNode(skin: Skin, s: GovSlotModel, handlers: BuildingWindowHandlers): HTMLElement {
  const cell = el(s.status === 'open' ? 'button' : 'div', { className: `gv-slot is-${s.status}` });
  cell.dataset.slot = String(s.index);
  cell.dataset.unlock = String(s.unlockLevel);
  if (s.status === 'locked') {
    cell.append(pixel(LOCK, 'gv-lock'));
    cell.title = `거점 Lv.${s.unlockLevel} ${t(skin, 'govUnlockHint', '달성 시 새로운 정책 해제')}`;
  } else if (s.status === 'filled' && s.policyId) {
    cell.append(policyIcon(s.policyId, 'gv-picon', skin));
    cell.title = s.name ?? '';
  } else if (s.status === 'open') {
    cell.append(span('NEW', 'gv-new'));
    (cell as HTMLButtonElement).type = 'button';
    cell.setAttribute('aria-label', t(skin, 'govPick', '반포할 정책 선택'));
    cell.dataset.action = 'gov:unfold';
    cell.addEventListener('click', () => handlers.act('gov:unfold'));
  }
  return cell;
}

function popupNode(skin: Skin, p: GovPopupModel, handlers: BuildingWindowHandlers): HTMLElement {
  const box = el('div', { className: 'gv-pop' });
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t(skin, 'govPick', '반포할 정책 선택'));
  box.append(el('i', { className: 'gv-pop-fold' }), el('p', { className: 'gv-pop-title', textContent: `${t(skin, 'govPick', '반포할 정책 선택')}:` }));

  const row = el('div', { className: 'gv-choices' });
  for (const c of p.choices) {
    const action = `gov:pick:${c.id}`;
    const btn = el('button', { className: `gv-choice${c.selected ? ' is-selected' : ''}`, type: 'button' });
    btn.dataset.action = action;
    btn.dataset.policy = c.id;
    btn.setAttribute('aria-label', c.name);
    btn.setAttribute('aria-pressed', String(c.selected));
    btn.append(policyIcon(c.id, 'gv-picon', skin));
    if (c.selected) btn.append(pixel(CHECK, 'gv-check'));
    btn.addEventListener('click', () => handlers.act(action));
    row.append(btn);
  }
  const reset = el('button', { className: `gv-reset${p.reset.free ? ' is-free' : ''}`, type: 'button' }, [span(p.reset.label, 'gv-reset-label')]);
  reset.dataset.action = 'gov:reset';
  if (p.reset.costs.length > 0) reset.append(el('span', { className: 'gv-reset-costs' }, p.reset.costs.map((l) => costChip(skin, l))));
  if (p.reset.ok) reset.addEventListener('click', () => handlers.act('gov:reset'));
  else {
    reset.disabled = true;
    if (p.reset.reason) reset.title = p.reset.reason;
  }
  row.append(reset);
  box.append(row);

  const desc = el('div', { className: `gv-desc${p.picked ? '' : ' is-empty'}` });
  if (p.picked) desc.append(el('h4', { className: 'gv-desc-name', textContent: p.picked.name }), el('p', { className: 'gv-desc-text', textContent: p.picked.text }));
  else desc.append(el('p', { className: 'gv-desc-hint', textContent: t(skin, 'govPickOne', '정책을(를) 하나 선택하세요.') }));
  box.append(desc);

  const go = el('button', { className: 'gv-go', type: 'button', textContent: t(skin, 'govProclaim', '반포') });
  go.dataset.action = p.proclaim ?? 'gov:proclaim';
  // 캡처처럼 고르기 전에도 노란 버튼: 누르면 `정책을(를) 하나 선택하세요.` 안내
  go.addEventListener('click', () => handlers.act(p.proclaim ?? 'gov:proclaim'));
  const fold = el('button', { className: 'gv-fold', type: 'button' });
  fold.dataset.action = 'gov:fold';
  fold.setAttribute('aria-label', t(skin, 'govFold', '접기'));
  fold.append(pixel(FOLD, 'gv-fold-art'));
  fold.addEventListener('click', () => handlers.act('gov:fold'));
  box.append(el('div', { className: 'gv-pop-foot' }, [go, fold]));
  return box;
}

export function buildGovernanceWindow(skin: Skin, m: GovernanceWindowModel, tabs: { id: string; label: string; badge?: string | null }[], handlers: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'govTab', '내정'), tabs, 'policy', handlers);
  body.classList.add('is-gov');
  body.dataset.building = 'capital';

  body.append(ribbonHead(t(skin, 'govSlots', '정책 선택')));
  const row = el('div', { className: 'gv-slots' });
  for (const s of m.slots) row.append(slotNode(skin, s, handlers));
  body.append(row);

  const effects = el('div', { className: 'gv-effects' }, [el('div', { className: 'gv-effects-head', textContent: t(skin, 'govEffects', '정책 효과') })]);
  const list = el('ul', { className: 'gv-effect-list' });
  for (const e of m.effects) {
    const li = el('li', { className: 'gv-effect' }, [policyIcon(e.id, 'gv-picon is-small', skin), el('div', { className: 'gv-effect-text' }, [span(e.name, 'gv-effect-name'), span(e.text, 'gv-effect-desc')])]);
    li.dataset.policy = e.id;
    list.append(li);
  }
  effects.append(list);
  if (m.hint) effects.append(el('p', { className: 'gv-hint', textContent: m.hint }));
  body.append(effects);

  if (m.popup && !m.folded) {
    body.classList.add('has-pop');
    body.append(el('div', { className: 'gv-dim' }), popupNode(skin, m.popup, handlers));
  }
  return overlay;
}
