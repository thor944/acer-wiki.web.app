/**
 * v2 연구소(관청) `정책 연구` 탭(건물 정보 | 정책 연구).
 *
 * 원작 캡처에는 이 탭 화면이 없어 `병사 모집` 창·거점 `내정` 창과 같은 모양으로 만들었다:
 *
 *   [건물 정보][정책 연구]
 *   ▶ 정책 연구 ····················· 최고 Lv.2
 *   ┌ 연구 시간 감소 8% · 연구소 Lv.8 달성 시 정책 Lv.3
 *   │ 반포한 정책 - - - -  [정책 Lv.1][정책 Lv.2][ ][ ][ ][ ]   ← 내정 칸 6개, 고르면 초록 테두리
 *   │ ┌ 이름  Lv.1 → Lv.2
 *   │ │ 지금: …  /  연구 후: …
 *   │ 연구 비용 - - - -  금화 · 시간                     [연구]
 *   └
 *   ▶ 연구 중(n)  [정책 ⏳][ ]…
 *
 * 규칙은 모두 `core/policy-research.ts` 에서 읽는다(이 파일은 화면만).
 */
import { governanceOf, policyTextAtLevel } from '../core/governance';
import { buildingLevel, policyDef } from '../core/management';
import {
  RESEARCH_ID,
  canResearchPolicy,
  nextCapUnlockLevel,
  policyLevelCap,
  researchTimeMul,
  researchingPolicies,
} from '../core/policy-research';
import { fmtCountdown } from '../core/recruit-view';
import type { GameState } from '../core/types';
import { t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { shell, type BuildingWindowHandlers } from './building-window';
import { nameOfBuilding } from './interior-model';
import { policyIcon } from './policy-art';

/** 화면 안 선택(저장하지 않음): 고른 정책. */
export const researchUi: { pick: string | null } = { pick: null };

export function resetResearchUi(): void {
  researchUi.pick = null;
}

// ── 모델 ──

export interface ResearchSlotModel {
  index: number;
  policyId: string | null;
  name: string | null;
  level: number;
  researching: boolean;
  selected: boolean;
}

export interface ResearchPickModel {
  id: string;
  name: string;
  level: number;
  nextLevel: number;
  nowText: string;
  nextText: string | null;
  coin: string;
  time: string;
  short: boolean;
  /** 연구 중이면 남은 시간 */
  left: string | null;
  /** `research:start:<id>` */
  action: string;
  ok: boolean;
  reason: string | null;
}

export interface ResearchWindowModel {
  buildingName: string;
  level: number;
  cap: number;
  timeCutPct: number;
  /** `연구소 Lv.8 달성 시 정책 Lv.3` (더 없으면 null) */
  nextUnlock: string | null;
  slots: ResearchSlotModel[];
  picked: ResearchPickModel | null;
  hint: string | null;
  running: { id: string; name: string; toLevel: number; left: string }[];
}

export function researchWindowModel(skin: Skin, state: GameState): ResearchWindowModel {
  const g = governanceOf(state);
  const running = researchingPolicies(state);
  const enacted = g.slots.filter((id): id is string => !!id);
  if (researchUi.pick && !enacted.includes(researchUi.pick)) researchUi.pick = null;
  // 고르지 않았으면 연구할 수 있는 첫 정책(없으면 첫 정책)을 고른 것으로 본다.
  const pick = researchUi.pick ?? enacted.find((id) => canResearchPolicy(state, id).ok) ?? enacted[0] ?? null;

  const slots: ResearchSlotModel[] = g.slots.map((policyId, index) => ({
    index,
    policyId,
    name: policyId ? (policyDef(policyId)?.name ?? policyId) : null,
    level: policyId ? canResearchPolicy(state, policyId).level : 0,
    researching: !!policyId && running.some((r) => r.id === policyId),
    selected: !!policyId && policyId === pick,
  }));

  let picked: ResearchPickModel | null = null;
  if (pick) {
    const def = policyDef(pick);
    const check = canResearchPolicy(state, pick);
    const run = running.find((r) => r.id === pick);
    const maxed = check.reason === `정책 최대 Lv.${check.level}` || check.reason === '레벨에 따라 효과가 달라지지 않는 정책입니다';
    picked = {
      id: pick,
      name: def?.name ?? pick,
      level: check.level,
      nextLevel: check.nextLevel,
      nowText: def ? policyTextAtLevel(def, Math.max(1, check.level)) : '',
      nextText: def && !maxed ? policyTextAtLevel(def, check.nextLevel) : null,
      coin: String(Math.ceil(check.cost.coin ?? 0)),
      time: fmtCountdown(check.minutes * 60),
      short: !check.ok && (check.reason ?? '').startsWith('자원 부족'),
      left: run ? fmtCountdown(run.minutesLeft * 60) : null,
      action: `research:start:${pick}`,
      ok: check.ok,
      reason: check.reason,
    };
  }

  const at = nextCapUnlockLevel(state);
  const cap = policyLevelCap(state);
  return {
    buildingName: nameOfBuilding(skin, RESEARCH_ID),
    level: buildingLevel(state, RESEARCH_ID),
    cap,
    timeCutPct: Math.round((1 - researchTimeMul(state)) * 100),
    nextUnlock: at !== null ? `${nameOfBuilding(skin, RESEARCH_ID)} Lv.${at} ${t(skin, 'researchUnlockHint', '달성 시')} ${t(skin, 'policy', '정책')} Lv.${cap + 1}` : null,
    slots,
    picked,
    hint: enacted.length === 0 ? t(skin, 'researchNoPolicy', '거점 내정에서 정책을 반포하면 여기서 레벨을 올릴 수 있습니다.') : null,
    running: running.map((r) => ({ id: r.id, name: policyDef(r.id)?.name ?? r.id, toLevel: r.toLevel, left: fmtCountdown(r.minutesLeft * 60) })),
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

export function buildResearchWindow(skin: Skin, m: ResearchWindowModel, tabs: { id: string; label: string }[], handlers: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'researchTab', '정책 연구'), tabs, 'research', handlers);
  body.classList.add('is-research');
  body.dataset.building = RESEARCH_ID;

  body.append(sectionHead(t(skin, 'researchTab', '정책 연구'), undefined, m.cap > 0 ? `${t(skin, 'researchCap', '최고')} Lv.${m.cap}` : `${m.buildingName} Lv.1 ${t(skin, 'needed', '필요')}`));
  const box = el('div', { className: 'rw-box hw-box rs-box' });
  const info = el('p', { className: 'hw-info' }, [span(`${t(skin, 'researchTimeCut', '연구 시간 감소')} ${m.timeCutPct}%`, 'hw-info-item')]);
  if (m.nextUnlock) info.append(span(m.nextUnlock, 'hw-info-item'));
  box.append(info, label(t(skin, 'researchEnacted', '반포한 정책')));

  const slots = el('div', { className: 'rw-slots rs-slots' });
  for (const s of m.slots) {
    if (!s.policyId) {
      slots.append(el('div', { className: 'rw-slot rs-slot is-empty' }));
      continue;
    }
    const action = `research:pick:${s.policyId}`;
    const btn = el('button', { className: `rw-slot rs-slot${s.selected ? ' is-selected' : ''}${s.researching ? ' is-busy' : ''}`, type: 'button' });
    btn.dataset.action = action;
    btn.dataset.policy = s.policyId;
    btn.setAttribute('aria-label', `${s.name ?? ''} Lv.${s.level}`);
    btn.setAttribute('aria-pressed', String(s.selected));
    btn.append(policyIcon(s.policyId, 'gv-picon', skin), span(`Lv.${s.level}`, 'hw-slot-lv'));
    if (s.researching) btn.append(el('span', { className: 'rs-busy' }, [icon('hourglass', 'v2-px')]));
    btn.addEventListener('click', () => handlers.act(action));
    slots.append(btn);
  }
  box.append(slots);
  if (m.hint) box.append(el('p', { className: 'hw-empty', textContent: m.hint }));

  const p = m.picked;
  if (p) {
    const lv = p.nextText ? `Lv.${p.level} → Lv.${p.nextLevel}` : `Lv.${p.level}`;
    const desc = el('div', { className: 'gv-desc rs-desc' }, [
      el('h4', { className: 'gv-desc-name' }, [span(p.name), span(lv, 'rs-lv')]),
      el('p', { className: 'gv-desc-text rs-now', textContent: p.nowText }),
    ]);
    if (p.nextText) desc.append(el('p', { className: 'gv-desc-text rs-next', textContent: `${t(skin, 'researchAfter', '연구 후')}: ${p.nextText}` }));
    box.append(desc, label(t(skin, 'researchCost', '연구 비용')));
    const costs = el('div', { className: `rw-costs${p.short ? ' is-short' : ''}` }, [
      el('div', { className: 'rw-cost-row' }, [el('span', { className: 'rw-cost' }, [icon('coin', 'v2-px'), span(p.coin, 'rw-cost-num')])]),
      el('div', { className: 'rw-cost-row' }, [el('span', { className: 'rw-cost' }, [icon('hourglass', 'v2-px'), span(p.left ?? p.time, 'rw-cost-num')])]),
    ]);
    const go = el('button', { className: 'rw-go', type: 'button', textContent: p.left ? t(skin, 'researching', '연구 중') : t(skin, 'researchStart', '연구') });
    go.dataset.action = p.action;
    if (!p.ok) {
      go.disabled = true;
      if (p.reason) go.title = p.reason;
    } else go.addEventListener('click', () => handlers.act(p.action));
    box.append(el('div', { className: 'rw-cost-wrap' }, [costs, el('div', { className: 'hw-act' }, [go])]));
    if (!p.ok && p.reason && !p.left) box.append(el('p', { className: 'hw-reason', textContent: p.reason }));
  }
  body.append(box);

  const queue = el('div', { className: 'rw-queue rs-queue' });
  for (const r of m.running) {
    const cell = el('div', { className: 'rw-q is-busy' }, [policyIcon(r.id, 'rw-q-art gv-picon', skin), span(`Lv.${r.toLevel}`, 'rw-q-count'), span(r.left, 'rw-q-left')]);
    cell.dataset.policy = r.id;
    cell.title = `${r.name} Lv.${r.toLevel}`;
    queue.append(cell);
  }
  if (m.running.length === 0) queue.append(el('p', { className: 'hw-empty', textContent: t(skin, 'researchIdle', '진행 중인 연구가 없습니다.') }));
  body.append(sectionHead(t(skin, 'researchRunning', '연구 중'), `(${m.running.length})`), queue);
  return overlay;
}
