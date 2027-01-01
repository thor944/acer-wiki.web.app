/**
 * v2 `군대 위탁` 창(대기열 1·2·3). 규칙은 `core/delegation.ts`(이 파일은 화면만).
 *
 *   [대기열 1][대기열 2][대기열 3]            ×
 *   군대 위탁                       선택함 2/5
 *   [1팀 ⛑10][2팀 ⛑8][ + ][ + ][ + ]
 *   (실행 중) 1 ✓ → 2 ▶ → 3   체력을 기다립니다
 *   [기록] [경로 선택] [설정]      (실행 중이면 가운데가 [멈추기])
 *
 * 경로 찍기는 창을 닫고 지도에서 한다(`buildRoutePickBar` + world-renderer `renderRoutes`).
 */
import { specs } from '../spec';
import { FORECAST_TEXT, delegationQueues, delegationTeams, type DelegationTeam, type RoutePoint } from '../core/delegation';
import { fmtDuration, nowSec } from '../core/march';
import type { DelegationQueue, GameState } from '../core/types';
import { soldierName, soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { unitThumb } from '../ui/sprites';

export type DelegationView = 'main' | 'teams' | 'records' | 'settings';

/** 화면 상태(저장하지 않음). `teams` = 팀 선택 화면에서 고르는 중인 팀. */
export const delegationUi: { tab: number; view: DelegationView; teams: string[] } = { tab: 0, view: 'main', teams: [] };

export function resetDelegationUi(): void {
  delegationUi.view = 'main';
  delegationUi.teams = [];
}

export interface DelegationWindowModel {
  tab: number;
  view: DelegationView;
  tabs: { label: string; running: boolean }[];
  slots: (DelegationTeam | null)[];
  max: number;
  running: boolean;
  /** 지난번(또는 진행 중) 경로 */
  route: { no: number; where: string; state: 'done' | 'now' | 'next' }[];
  note: string;
  teams: (DelegationTeam & { selected: boolean; disabled: boolean; where: string; statusText: string })[];
  records: { time: string; text: string; won: boolean | null }[];
  autoChest: boolean;
}

/** 게임 시각(분) → `3일째 14:05`. */
function dayClock(minutes: number): string {
  const m = Math.floor(minutes);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(m / 1440) + 1}일째 ${two(Math.floor(m / 60) % 24)}:${two(m % 60)}`;
}

/** 지금 하는 일과 남은 시간: `2번 (26,24) 이동 중 · 0:08` · `2번 (26,24) 승리 · 둔전 중 6:24`. */
function progressText(state: GameState, q: DelegationQueue): string | null {
  const target = q.targets[q.step];
  const march = target && state.marches.find((m) => m.usesArmy && m.to === target.index && q.teams.includes(m.squad ?? ''));
  if (!march) return null;
  const tile = state.tiles[target.index];
  const left = fmtDuration(Math.max(0, march.arriveAt - nowSec(state)));
  return `${q.step + 1}번 (${tile.x},${tile.y}) ${march.garrison ? '승리 · 둔전 중' : '이동 중 ·'} ${left}`;
}

export function delegationNote(state: GameState, q: DelegationQueue): string {
  if (q.note) return q.note;
  if (q.running) return progressText(state, q) ?? '경로를 따라 점령하는 중입니다';
  return q.teams.length === 0 ? '+ 를 눌러 위탁할 팀을 고르세요' : '경로 선택을 눌러 점령할 지점을 순서대로 찍으세요';
}

export function delegationWindowModel(skin: Skin, state: GameState): DelegationWindowModel {
  const max = specs.territory.march.delegation.teams;
  const queues = delegationQueues(state);
  const tab = Math.min(delegationUi.tab, queues.length - 1);
  const q = queues[tab];
  const teams = delegationTeams(state);
  const where = (i: number | null) => (i === null ? t(skin, 'dlgOnRoad', '이동 중') : `(${state.tiles[i].x},${state.tiles[i].y})`);
  const status = { idle: t(skin, 'dlgIdle', '대기 중'), training: t(skin, 'dlgTraining', '훈련 중'), marching: t(skin, 'dlgMarching', '행군 중') };
  const picked = q.teams.map((id) => teams.find((x) => x.key === id)).filter((x): x is DelegationTeam => !!x);
  return {
    tab,
    view: delegationUi.view,
    tabs: queues.map((x, i) => ({ label: `${t(skin, 'dlgQueue', '대기열')} ${i + 1}`, running: x.running })),
    slots: Array.from({ length: max }, (_, i) => picked[i] ?? null),
    max,
    running: q.running,
    route: q.targets.map((p, i) => ({ no: i + 1, where: where(p.index), state: i < q.step ? 'done' : i === q.step && q.running ? 'now' : 'next' })),
    note: delegationNote(state, q),
    teams: teams.map((x) => {
      const selected = delegationUi.teams.includes(x.key);
      const other = x.queue !== null && x.queue !== tab;
      return {
        ...x,
        selected,
        disabled: other || (!selected && delegationUi.teams.length >= max),
        where: x.home ? t(skin, 'dlgHome', '거점') : where(x.at),
        statusText: other ? `${t(skin, 'dlgQueue', '대기열')} ${x.queue! + 1}` : `${status[x.status]}${x.secondsLeft === null ? '' : ` ${fmtDuration(x.secondsLeft)}`}`,
      };
    }),
    records: q.records.map((r) => ({ time: dayClock(r.at), text: r.text, won: r.won ?? null })),
    autoChest: q.autoChest,
  };
}

export interface DelegationHandlers {
  /** `tab:<n>` · `view:<화면>` · `team:<병종>` · `teams-ok` · `pick` · `stop` · `chest` */
  act(action: string): void;
  close(): void;
}

function btn(text: string, action: string, h: DelegationHandlers, cls = '', disabled = false): HTMLButtonElement {
  const b = el('button', { className: `v2-pol-btn ${cls}`.trim(), type: 'button', textContent: text });
  b.dataset.action = `dlg:${action}`;
  b.disabled = disabled;
  b.addEventListener('click', () => h.act(action));
  return b;
}

function portrait(skin: Skin, soldierId: string): HTMLElement {
  return unitThumb(soldierSpriteUrl(skin, soldierId), 'v2-dlg-art v2-sprite', spriteScale(skin, soldierSpriteKey(soldierId))) ?? icon('helmet', 'v2-dlg-art');
}

function nameOf(skin: Skin, id: string): string {
  const s = specs.soldiers.soldiers.find((x) => x.id === id);
  return s ? soldierName(skin, s) : id;
}

function mainView(skin: Skin, m: DelegationWindowModel, h: DelegationHandlers): HTMLElement[] {
  const slots = el('div', { className: 'v2-dlg-slots' });
  for (const team of m.slots) {
    const b = el('button', { className: `v2-dlg-slot${team ? '' : ' is-empty'}`, type: 'button' });
    b.dataset.action = 'dlg:view:teams';
    b.disabled = m.running;
    if (team) {
      b.setAttribute('aria-label', `${team.no}팀 ${nameOf(skin, team.soldierId)} ${team.count}명`);
      b.append(span(`${team.no}${t(skin, 'v2Team', '팀')}`, 'v2-dlg-no'), portrait(skin, team.soldierId), span(`×${team.count}`, 'v2-dlg-count'));
    } else {
      b.setAttribute('aria-label', '팀 넣기');
      b.append(span('+', 'v2-dlg-plus'));
    }
    b.addEventListener('click', () => h.act('view:teams'));
    slots.append(b);
  }
  const used = m.slots.filter(Boolean).length;
  const out: HTMLElement[] = [
    el('div', { className: 'v2-dlg-line' }, [span(t(skin, 'dlgTitle', '군대 위탁'), 'v2-dlg-sub'), span(`${t(skin, 'dlgPicked', '선택함')} ${used}/${m.max}`, 'v2-dlg-picked')]),
    slots,
  ];
  if (m.route.length > 0) {
    const route = el('ol', { className: 'v2-dlg-route' });
    for (const p of m.route) {
      const item = el('li', { className: `is-${p.state}` }, [span(String(p.no), 'v2-dlg-step'), span(p.where)]);
      if (p.state === 'now') item.setAttribute('aria-current', 'step');
      route.append(item);
    }
    out.push(route);
  }
  const note = el('p', { className: 'v2-dlg-note', textContent: m.note });
  note.setAttribute('role', 'status');
  out.push(
    note,
    el('div', { className: 'v2-dlg-foot' }, [
      btn(t(skin, 'dlgRecords', '기록'), 'view:records', h),
      m.running ? btn(t(skin, 'dlgStop', '멈추기'), 'stop', h, 'is-stop') : btn(t(skin, 'dlgPickRoute', '경로 선택'), 'pick', h, 'is-main', used === 0),
      btn(t(skin, 'dlgSettings', '설정'), 'view:settings', h),
    ]),
  );
  return out;
}

function teamsView(skin: Skin, m: DelegationWindowModel, h: DelegationHandlers): HTMLElement[] {
  const list = el('div', { className: 'v2-dlg-list' });
  for (const team of m.teams) {
    const b = el('button', { className: `v2-dlg-team${team.selected ? ' is-on' : ''}`, type: 'button' });
    b.dataset.action = `dlg:team:${team.key}`;
    b.disabled = team.disabled;
    b.setAttribute('aria-pressed', String(team.selected));
    b.append(
      portrait(skin, team.soldierId),
      el('span', { className: 'v2-dlg-who' }, [span(`${team.no}${t(skin, 'v2Team', '팀')} · ${nameOf(skin, team.soldierId)} Lv.${team.level}`, 'v2-dlg-name'), span(`${team.count}명 · ${team.where}`, 'v2-dlg-where')]),
      span(team.statusText, `v2-dlg-status is-${team.status}`),
    );
    b.addEventListener('click', () => h.act(`team:${team.key}`));
    list.append(b);
  }
  if (m.teams.length === 0) list.append(el('p', { className: 'v2-pol-empty', textContent: '팀이 없습니다. 병사를 먼저 모집하세요.' }));
  const n = m.teams.filter((x) => x.selected).length;
  return [
    el('div', { className: 'v2-dlg-line' }, [span(t(skin, 'dlgTeams', '팀 선택'), 'v2-dlg-sub'), span(`${t(skin, 'dlgPicked', '선택함')} ${n}/${m.max}`, 'v2-dlg-picked')]),
    list,
    el('div', { className: 'v2-dlg-foot' }, [btn(t(skin, 'cancel', '취소'), 'view:main', h), btn(t(skin, 'confirm', '확인'), 'teams-ok', h, 'is-main')]),
  ];
}

function recordsView(skin: Skin, m: DelegationWindowModel, h: DelegationHandlers): HTMLElement[] {
  const list = el('ul', { className: 'v2-dlg-list v2-dlg-records' });
  for (const r of m.records) list.append(el('li', { className: r.won === null ? '' : r.won ? 'is-won' : 'is-lost' }, [span(r.time, 'v2-dlg-time'), span(r.text)]));
  if (m.records.length === 0) list.append(el('li', { className: 'v2-pol-empty', textContent: '아직 기록이 없습니다.' }));
  return [el('div', { className: 'v2-dlg-line' }, [span(t(skin, 'dlgRecords', '기록'), 'v2-dlg-sub')]), list, el('div', { className: 'v2-dlg-foot' }, [btn(t(skin, 'back', '뒤로'), 'view:main', h)])];
}

function settingsView(skin: Skin, m: DelegationWindowModel, h: DelegationHandlers): HTMLElement[] {
  const toggle = el('button', { className: `v2-dlg-switch${m.autoChest ? ' is-on' : ''}`, type: 'button' }, [el('i')]);
  toggle.dataset.action = 'dlg:chest';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(m.autoChest));
  toggle.setAttribute('aria-label', '자동 보물상자 수령');
  toggle.addEventListener('click', () => h.act('chest'));
  return [
    el('div', { className: 'v2-dlg-line' }, [span(t(skin, 'dlgAdvanced', '고급 설정'), 'v2-dlg-sub')]),
    el('div', { className: 'v2-dlg-set' }, [span(t(skin, 'dlgAutoChest', '자동 보물상자 수령'), 'v2-dlg-name'), toggle]),
    el('p', { className: 'v2-dlg-note', textContent: '창고 수용량이 충분하면 위탁으로 얻은 보물상자를 자동으로 수령합니다.' }),
    el('div', { className: 'v2-dlg-foot' }, [btn(t(skin, 'back', '뒤로'), 'view:main', h)]),
  ];
}

export function buildDelegationWindow(skin: Skin, m: DelegationWindowModel, h: DelegationHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-pol-overlay v2-dlg-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) h.close();
  });
  const box = el('section', { className: 'v2-pol v2-dlg' });
  box.dataset.view = m.view;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t(skin, 'dlgTitle', '군대 위탁'));
  const tabs = el('div', { className: 'v2-dlg-tabs' });
  tabs.setAttribute('role', 'tablist');
  m.tabs.forEach((tab, i) => {
    const b = el('button', { className: `v2-dlg-tab${i === m.tab ? ' is-on' : ''}${tab.running ? ' is-running' : ''}`, type: 'button', textContent: tab.label });
    b.dataset.action = `dlg:tab:${i}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(i === m.tab));
    b.addEventListener('click', () => h.act(`tab:${i}`));
    tabs.append(b);
  });
  const close = el('button', { className: 'v2-pol-x', type: 'button', textContent: '×' });
  close.setAttribute('aria-label', t(skin, 'close', '닫기'));
  close.addEventListener('click', () => h.close());
  const views = { main: mainView, teams: teamsView, records: recordsView, settings: settingsView };
  box.append(el('div', { className: 'v2-pol-head' }, [tabs, close]), ...views[m.view](skin, m, h));
  overlay.append(box);
  return overlay;
}

// ── 지도에서 경로 찍기 ──

/** 경로 전체 예상 시간(초). 길이 없는 지점이 있으면 null. */
export function routeSeconds(points: readonly RoutePoint[]): number | null {
  return points.reduce<number | null>((sum, p) => (sum === null || p.seconds === null ? null : sum + p.seconds), 0);
}

export function buildRoutePickBar(skin: Skin, queue: number, points: readonly RoutePoint[], h: { undo(): void; cancel(): void; confirm(): void }): HTMLElement {
  const max = specs.territory.march.delegation.points;
  const total = routeSeconds(points);
  const last = points[points.length - 1];
  const bar = el('div', { className: 'v2-dlg-pick' });
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', t(skin, 'dlgPickRoute', '경로 선택'));
  const line = el('p', { className: 'v2-dlg-pick-line' }, [
    span(`${t(skin, 'dlgQueue', '대기열')} ${queue + 1}`, 'v2-dlg-sub'),
    span(`(${points.length}/${max})`, 'v2-dlg-pick-n'),
    span(`${t(skin, 'dlgEta', '예상 시간')} ${total === null ? '—' : fmtDuration(total)}`, 'v2-dlg-pick-eta'),
  ]);
  const hint = el('p', { className: 'v2-dlg-note', textContent: last ? `${points.length}번 지점: ${last.seconds === null ? '갈 수 있는 길이 없습니다' : FORECAST_TEXT[last.forecast]}` : '내 영지와 맞닿은 칸부터 순서대로 누르세요' });
  // 어느 지점이든 질 것 같으면 떠나기 전에 알린다(지면 병사를 잃고 그 자리에서 멈춘다).
  const risky = points.flatMap((p, i) => (p.forecast === 'lose' ? [i + 1] : []));
  if (risky.length > 0) {
    hint.textContent = `${risky.join('·')}번 지점 패배 예상 · 지면 병사를 잃고 그 자리에서 멈춥니다`;
    hint.classList.add('is-risky');
  }
  hint.setAttribute('role', 'status');
  const b = (text: string, id: string, run: () => void, cls = '', off = false) => {
    const node = el('button', { className: `v2-pol-btn ${cls}`.trim(), type: 'button', textContent: text });
    node.dataset.action = `dlg:${id}`;
    node.disabled = off;
    node.addEventListener('click', run);
    return node;
  };
  bar.append(
    line,
    hint,
    el('div', { className: 'v2-dlg-foot' }, [
      b(t(skin, 'undo', '되돌리기'), 'undo', h.undo, '', points.length === 0),
      b(t(skin, 'cancel', '취소'), 'cancel', h.cancel),
      b(t(skin, 'confirm', '확인'), 'confirm', h.confirm, 'is-main', total === null || points.length === 0),
    ]),
  );
  return bar;
}
