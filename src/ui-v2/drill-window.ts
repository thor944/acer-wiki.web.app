/**
 * v2 연병장 `병사 훈련` 탭(건물 정보 | 병사 훈련, 대표 지시 2027-01-02).
 *
 *   ▶ 군대 선택 → 팀 카드 줄(팀 이름 · 병력 수 · 외출). 팀에 없는 예비 병력이 있으면 `예비 병력` 카드
 *   병사 아이콘 줄(레벨 숫자) → 업그레이드 효과(체력 86 +9 · 공격력 9 +2 · 스킬 Lv.2 +1)
 *   훈련 비용(자원 · 시간 할인율) · 보유 자원 · [훈련]
 *   ▶ 훈련 대기열 (0/6) → 6칸
 *
 * 한 팀은 같은 병종·같은 레벨이라 팀의 병사가 함께 오른다(core/management.ts canTrain).
 */
import { armyTabs, fmtCountdown, soldierDetail } from '../core/recruit-view';
import { canTrain, recruitTimeReductionPct, squadOf, trainQueueLimit, trainingOf } from '../core/management';
import { soldierOfTeam, teamKey } from '../core/squads';
import type { GameState } from '../core/types';
import { t, type Skin } from '../skins';
import { specs } from '../spec';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { shell, type BuildingWindowHandlers } from './building-window';
import { costBox, costLines, haveLines, label, pageButton, sectionHead, type CostModel, type PageButton, type ResLine } from './page-parts';
import { CHECK, nameOf, pixel, portrait } from './recruit-window';

/** 화면 안 선택(저장하지 않음): 팀 열쇠 또는 `reserve`, 예비 병력에서 고른 병종. */
export const drillUi: { team: string | null; soldier: string | null } = { team: null, soldier: null };

export function resetDrillUi(): void {
  drillUi.team = null;
  drillUi.soldier = null;
}

/** `drill:team:<팀 열쇠|reserve>` · `drill:soldier:<병종>` */
export function drillUiAction(op: string, arg: string): void {
  if (op === 'team') drillUi.team = arg;
  else if (op === 'soldier') drillUi.soldier = arg;
}

export interface DrillWindowModel {
  teams: { key: string; label: string; count: number; cap: number | null; out: boolean; selected: boolean }[];
  soldiers: { soldierId: string; level: number; count: number; selected: boolean; action: string | null }[];
  name: string | null;
  note: string | null;
  effects: { label: string; now: string; plus: string }[];
  cost: CostModel | null;
  have: ResLine[];
  go: PageButton | null;
  queue: { soldierId: string | null; level: number; left: string }[];
  queueUsed: number;
}

export function drillWindowModel(skin: Skin, state: GameState): DrillWindowModel {
  const tabs = armyTabs(state);
  const keys = state.army.map((s) => teamKey(s));
  // 훈련하면 팀과 함께 오르는 예비 병력은 팀 카드로 충분하다. 팀이 없는 병종만 따로 보인다.
  const spare = state.reserve.filter((s, i, all) => !squadOf(state, s.soldierId) && all.findIndex((x) => x.soldierId === s.soldierId) === i);
  const valid = drillUi.team === 'reserve' ? spare.length > 0 : !!drillUi.team && keys.includes(drillUi.team);
  const pick = valid ? drillUi.team : (keys.find((k) => canTrain(state, k).ok) ?? keys[0] ?? (spare.length > 0 ? 'reserve' : null));

  const teams: DrillWindowModel['teams'] = tabs.map((tab, i) => ({ key: keys[i], label: `${t(skin, 'v2Team', '팀')} ${i + 1}`, count: tab.count, cap: tab.cap, out: tab.status === 'out', selected: keys[i] === pick }));
  if (spare.length > 0) teams.push({ key: 'reserve', label: t(skin, 'reserve', '예비 병력'), count: spare.reduce((n, s) => n + s.count, 0), cap: null, out: false, selected: pick === 'reserve' });

  let soldiers: DrillWindowModel['soldiers'] = [];
  let target: string | null = null;
  let unit: { soldierId: string; level: number; count: number } | undefined;
  if (pick === 'reserve') {
    unit = spare.find((s) => s.soldierId === drillUi.soldier) ?? spare[0];
    target = unit.soldierId;
    soldiers = spare.map((s) => ({ soldierId: s.soldierId, level: s.level, count: s.count, selected: s === unit, action: `drill:soldier:${s.soldierId}` }));
  } else if (pick) {
    unit = squadOf(state, pick);
    target = pick;
    if (unit) {
      const { soldierId, level, count } = unit;
      soldiers = Array.from({ length: count }, () => ({ soldierId, level, count: 1, selected: true, action: null }));
    }
  }

  let effects: DrillWindowModel['effects'] = [];
  let cost: CostModel | null = null;
  let go: PageButton | null = null;
  if (unit && target) {
    const check = canTrain(state, target);
    const busy = trainingOf(state, target);
    const soldier = specs.soldiers.soldiers.find((s) => s.id === unit.soldierId);
    const next = soldier?.levels.find((l) => l.level === unit.level + 1);
    if (soldier && next) {
      const now = soldierDetail(soldier, unit.level);
      effects = [
        { label: t(skin, 'statHp', '체력'), now: String(now.hp), plus: `+${next.hp - now.hp}` },
        { label: t(skin, 'statAtk', '공격력'), now: String(now.atk), plus: `+${next.atk - now.atk}` },
        // 스킬은 병사 레벨을 따라 오른다. 레벨표가 없는 스킬(압도)은 오르지 않는다.
        ...soldier.skills.filter((k) => (k.levels?.length ?? 0) > 1).map((k) => ({ label: k.name, now: `Lv.${unit.level}`, plus: '+1' })),
      ];
    }
    const cut = Math.round(recruitTimeReductionPct(state));
    cost = { lines: costLines(state, check.cost), time: busy ? fmtCountdown((busy.endsAt - state.clockMinutes) * 60) : fmtCountdown(check.minutes * 60), timeCut: !busy && cut > 0 ? `-${cut}%` : null, free: check.free === true };
    go = { label: busy ? t(skin, 'training', '훈련 중') : t(skin, 'train', '훈련'), action: `train:${target}`, ok: check.ok, reason: check.reason };
  }

  const orders = state.trainings ?? [];
  return {
    teams,
    soldiers,
    name: unit ? nameOf(skin, unit.soldierId) : null,
    note: unit && pick !== 'reserve' ? `${t(skin, 'trainTogether', '팀의 병사가 함께 훈련합니다')} (${unit.count}${t(skin, 'personCount', '명')})` : null,
    effects,
    cost,
    have: haveLines(state, ['food']),
    go,
    queue: Array.from({ length: Math.max(trainQueueLimit(), orders.length) }, (_, i) => {
      const o = orders[i];
      return o ? { soldierId: soldierOfTeam(o.soldierId), level: o.toLevel, left: fmtCountdown((o.endsAt - state.clockMinutes) * 60) } : { soldierId: null, level: 0, left: '' };
    }),
    queueUsed: orders.length,
  };
}

// ── DOM ──

export function buildDrillWindow(skin: Skin, m: DrillWindowModel, tabs: { id: string; label: string }[], h: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'drillTab', '병사 훈련'), tabs, 'train', h);
  body.classList.add('is-page');
  body.dataset.building = 'drill';

  const cards = el('div', { className: `rw-cards${m.teams.length > 3 ? ' is-many' : ''}` });
  for (const c of m.teams) {
    const btn = el('button', { className: `rw-card${c.selected ? ' is-selected' : ''}${c.out ? ' is-out' : ''}`, type: 'button' }, [
      span(c.label, 'rw-card-name'),
      el('span', { className: 'rw-card-row' }, [icon('helmet', 'v2-px'), el('span', { className: 'rw-card-count' }, [span(String(c.count), 'rw-card-now'), ...(c.cap !== null ? [span(`/${c.cap}`, 'rw-card-cap')] : [])])]),
    ]);
    if (c.out) btn.append(span(t(skin, 'armyOut', '외출'), 'rw-card-badge'));
    if (c.selected) btn.append(pixel(CHECK, 'rw-check'));
    btn.dataset.action = `drill:team:${c.key}`;
    btn.setAttribute('aria-pressed', String(c.selected));
    btn.setAttribute('aria-label', `${c.label} ${c.count}${c.out ? ` ${t(skin, 'armyOut', '외출')}` : ''}`);
    btn.addEventListener('click', () => h.act(`drill:team:${c.key}`));
    cards.append(btn);
  }
  body.append(sectionHead(t(skin, 'armySelect', '군대 선택')), cards);

  const box = el('div', { className: 'rw-box hw-box' });
  if (!m.name) box.append(el('p', { className: 'hw-empty', textContent: t(skin, 'drillNoSoldier', '훈련할 병사가 없습니다. 군영에서 먼저 모집하세요.') }));
  else {
    box.append(label(`${t(skin, 'soldierSelect', '병사 선택')} · ${m.name}`));
    const row = el('div', { className: 'rw-slots pg-soldiers' });
    for (const s of m.soldiers) {
      const kids = [portrait(skin, s.soldierId, 'rw-slot-art'), span(String(s.level), 'hw-slot-lv pg-lv'), ...(s.count > 1 ? [span(`×${s.count}`, 'hw-slot-count')] : [])];
      const cls = `rw-slot pg-soldier${s.selected ? ' is-selected' : ''}`;
      const { action } = s;
      if (action) {
        const btn = el('button', { className: cls, type: 'button' }, kids);
        btn.dataset.action = action;
        btn.setAttribute('aria-label', `${nameOf(skin, s.soldierId)} Lv.${s.level}`);
        btn.setAttribute('aria-pressed', String(s.selected));
        btn.addEventListener('click', () => h.act(action));
        row.append(btn);
      } else row.append(el('div', { className: cls }, kids));
    }
    box.append(row);
    if (m.note) box.append(el('p', { className: 'pg-note', textContent: m.note }));
    if (m.effects.length > 0) {
      const list = el('div', { className: 'pg-effects' });
      for (const e of m.effects) list.append(el('span', { className: 'pg-effect' }, [span(e.label, 'pg-effect-label'), span(e.now), span(e.plus, 'pg-up')]));
      box.append(label(t(skin, 'trainEffect', '업그레이드 효과')), list);
    }
    if (m.cost && m.go) {
      box.append(label(t(skin, 'trainCost', '훈련 비용')), el('div', { className: 'rw-cost-wrap' }, [costBox(skin, m.cost, m.have), pageButton(m.go, h.act)]));
      if (m.go.reason) box.append(el('p', { className: 'hw-reason', textContent: m.go.reason }));
    }
  }
  body.append(box);

  const queue = el('div', { className: 'rw-queue' });
  m.queue.forEach((q, i) => {
    const cell = el('div', { className: `rw-q${q.soldierId ? ' is-busy' : ''}` });
    if (q.soldierId) {
      cell.append(portrait(skin, q.soldierId, 'rw-q-art'), span(`Lv.${q.level}`, 'rw-q-count'), span(q.left, 'rw-q-left'));
      cell.title = `${nameOf(skin, q.soldierId)} Lv.${q.level}`;
    } else cell.append(span(String(i + 1), 'rw-q-no'));
    queue.append(cell);
  });
  body.append(sectionHead(`${t(skin, 'trainQueue', '훈련 대기열')} (${m.queueUsed}/${m.queue.length})`), queue);
  return overlay;
}
