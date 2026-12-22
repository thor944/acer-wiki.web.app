import { button, el, span } from './dom';
import { t, type Skin } from '../skins';
import { unitSpriteScaleFor, unitSpriteUrlFor } from './sprites';
import { icon, type IconId } from './icons';
import {
  buildReplayTimeline,
  groupStatusAt,
  sideAlive,
  type GroupStatus,
  type ReplayStatusKind,
  type ReplayEvent,
  type ReplayGroup,
  type ReplayGroupState,
  type ReplayState,
  type ReplayTimeline,
} from '../core/battle-replay';
import type { BattleReport } from '../core/types';

/**
 * 전장 리플레이 아레나(오버레이 상단).
 * 왼쪽 = 플레이어 편, 오른쪽 = 적·괴수 편. 리포트 로그를 타임라인으로 바꿔 시각 재생만 한다.
 * 전투 결과·수치는 바꾸지 않는다(마지막 생존 수는 리포트와 같다).
 */

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/** 화면 이동 비율(%): 걸음 1번당 앞으로 나아가는 거리 */
const ADVANCE_STEP = 3.2;
/** 이 시간(1× ms)보다 오래 밀린 행동은 연출 없이 상태만 반영한다(탭 전환·스킵 등). */
const STALE_MS = 900;

interface Progress {
  time: number;
  playing: boolean;
}

/** 같은 리포트로 오버레이를 다시 그려도(행군 도착 등) 재생 위치를 이어 간다. */
const progressByReport = new WeakMap<BattleReport, Progress>();
let preferredSpeed: ReplaySpeed = 1;

export interface ReplayController {
  readonly timeline: ReplayTimeline;
  readonly time: number;
  readonly playing: boolean;
  readonly speed: ReplaySpeed;
  readonly finished: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  setSpeed(speed: ReplaySpeed): void;
  skip(): void;
  /** 재생 시계를 실제 시간 ms 만큼 흘린다(배속 반영). rAF 루프와 테스트가 함께 쓴다. */
  advance(realMs: number): void;
  /** 현재 화면에 그려진 부대 상태 */
  state(): ReplayState;
  /** 상태창을 열 부대(null = 닫기) */
  select(groupKey: string | null): void;
  readonly round: number;
}

const controllers = new WeakMap<HTMLElement, ReplayController>();

export function replayControllerOf(node: HTMLElement): ReplayController | null {
  const arena = node.matches('.battle-replay') ? node : node.querySelector<HTMLElement>('.battle-replay');
  return arena ? (controllers.get(arena) ?? null) : null;
}

interface Action {
  at: number;
  phase: 'start' | 'impact';
  event: ReplayEvent;
}

function impactDelay(event: ReplayEvent): number {
  switch (event.kind) {
    case 'ranged':
      return event.duration * 0.6;
    case 'skill':
      return event.duration * (event.projectile ? 0.6 : 0.45);
    case 'melee':
      return event.duration * 0.45;
    case 'move':
    case 'settle':
      return 0;
    default:
      return event.duration * 0.2;
  }
}

function buildActions(timeline: ReplayTimeline): Action[] {
  const actions: Action[] = [];
  for (const event of timeline.events) {
    actions.push({ at: event.at, phase: 'start', event });
    actions.push({ at: event.at + impactDelay(event), phase: 'impact', event });
  }
  // 같은 시각이면 만든 순서(시작 → 적중)를 지킨다.
  return actions.map((a, i) => ({ a, i })).sort((x, y) => x.a.at - y.a.at || x.i - y.i).map((x) => x.a);
}

interface GroupNode {
  group: ReplayGroup;
  root: HTMLElement;
  body: HTMLElement;
  fill: HTMLElement;
  count: HTMLElement;
}

function groupNode(skin: Skin, group: ReplayGroup, nameOf: (id: string, fallback: string) => string): GroupNode {
  const root = el('div', { className: `replay-unit ${group.left ? 'left' : 'right'} lane-${group.lane}` });
  root.dataset.group = group.key;
  root.style.setProperty('--unit-scale', String(group.scale));
  // 병사 그림은 오른쪽을, 괴수 그림은 왼쪽을 본다 — 각 편이 서로 마주 보도록 뒤집는다.
  const faceRight = group.left;
  const flip = group.beast ? faceRight : !faceRight;
  const body = el('div', { className: 'replay-body' });
  const url = unitSpriteUrlFor(skin, group.unitId);
  const token = el('div', { className: 'replay-token', textContent: nameOf(group.unitId, group.soldierId).slice(0, 1) });
  if (url) {
    const img = el('img', { className: 'replay-sprite', src: url, alt: '' });
    img.decoding = 'async';
    const scale = unitSpriteScaleFor(skin, group.unitId);
    if (scale !== 1) img.style.setProperty('--sprite-scale', String(scale));
    if (flip) img.classList.add('flip');
    token.style.display = 'none';
    img.addEventListener('error', () => {
      img.remove();
      token.style.display = '';
    });
    body.append(img, token);
  } else {
    body.append(token);
  }
  const fill = el('div', { className: 'replay-hp-fill' });
  const count = span('', 'replay-count');
  const name = span(nameOf(group.unitId, group.soldierId), 'replay-name');
  root.append(body, el('div', { className: 'replay-hp' }, [fill]), el('div', { className: 'replay-meta' }, [name, count]));
  return { group, root, body, fill, count };
}

/** 애니메이션 클래스를 처음부터 다시 건다. */
function restartClass(node: HTMLElement, className: string): void {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

function removeLater(node: HTMLElement, ms: number): void {
  setTimeout(() => node.remove(), ms);
}

const STATUS_ICON: Record<ReplayStatusKind, IconId> = {
  lifesteal: 'lifesteal',
  drained: 'drained',
  stun: 'stun',
  debuff: 'debuff',
  shield: 'shield',
};

function statusLabel(skin: Skin, st: GroupStatus): string {
  const who = st.sources.length > 0 ? ` · ${st.sources.join(', ')}` : '';
  const many = st.units > 1 ? ` ×${st.units}` : '';
  const until = `~${st.until}${t(skin, 'rounds', '합')}`;
  switch (st.kind) {
    case 'lifesteal':
      return `${t(skin, 'statusLifesteal', '흡혈')} ${st.value}%${many}`;
    case 'drained':
      // 흡혈당함은 맞는 동안 이어진다(끝 합은 미래 정보라 적지 않는다).
      return `${t(skin, 'statusDrained', '흡혈당함')} ${st.value}%${many}${who}`;
    case 'stun':
      return `${t(skin, 'statusStun', '기절')}${many} ${until}${who}`;
    case 'debuff':
      return `${t(skin, 'statusDebuff', '공격력 약화')} -${st.value}%${many} ${until}${who}`;
    case 'shield':
      return `${t(skin, 'statusShield', '보호막')} ${st.value}${many}`;
    default:
      return '';
  }
}

/**
 * 리포트 → 아레나 노드. 명단이 없는 예전 리포트면 null.
 * `autoplay`가 참이고 requestAnimationFrame 이 있으면 바로 재생한다.
 */
export function buildReplayArena(
  skin: Skin,
  report: BattleReport,
  nameOf: (id: string, fallback: string) => string,
  options: { autoplay?: boolean } = {},
): HTMLElement | null {
  if (!report.roster || report.roster.length === 0) return null;
  const timeline = buildReplayTimeline(report);
  if (timeline.groups.length === 0) return null;
  const actions = buildActions(timeline);

  const saved = progressByReport.get(report);
  const progress: Progress = saved ?? { time: 0, playing: options.autoplay ?? true };
  progressByReport.set(report, progress);
  let speed: ReplaySpeed = preferredSpeed;
  let cursor = 0;
  let current: ReplayState = {};

  const wrap = el('section', { className: 'battle-replay' });
  const arena = el('div', { className: 'battle-arena' });
  arena.style.setProperty('--replay-speed', String(speed));
  const field = el('div', { className: 'arena-field' });
  const fx = el('div', { className: 'arena-fx' });
  const leftTotal = span('', 'arena-total left');
  const rightTotal = span('', 'arena-total right');
  const roundBadge = span('', 'arena-round');
  const banner = el('div', { className: 'arena-banner' }, [leftTotal, roundBadge, rightTotal]);
  arena.append(field, fx, banner);

  const nodes = new Map<string, GroupNode>();
  let currentRound = 1;
  let selected: string | null = null;
  const statusPanel = el('div', { className: 'replay-status' });
  statusPanel.hidden = true;
  for (const group of timeline.groups) {
    const node = groupNode(skin, group, nameOf);
    nodes.set(group.key, node);
    node.root.setAttribute('role', 'button');
    node.root.tabIndex = 0;
    node.root.setAttribute('aria-label', nameOf(group.unitId, group.soldierId));
    node.root.addEventListener('click', () => select(selected === group.key ? null : group.key));
    node.root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select(selected === group.key ? null : group.key);
      }
    });
    field.append(node.root);
  }

  const leftSide = timeline.leftSide;
  const rightSide = leftSide === 'attacker' ? 'defender' : 'attacker';
  const leftCount = timeline.groups.filter((g) => g.left).reduce((s, g) => s + g.count, 0);
  const rightCount = timeline.groups.filter((g) => !g.left).reduce((s, g) => s + g.count, 0);
  const allyLabel = t(skin, 'replayAlly', '아군');
  const foeLabel = t(skin, 'replayFoe', '적군');

  const posOf = (group: ReplayGroup, s: ReplayGroupState | undefined) => {
    const dir = group.left ? 1 : -1;
    return { x: group.x + dir * (s?.advance ?? 0) * ADVANCE_STEP, y: group.y };
  };

  const renderGroup = (key: string, s: ReplayGroupState) => {
    const node = nodes.get(key);
    if (!node) return;
    current[key] = { ...s };
    const pos = posOf(node.group, s);
    node.root.style.left = `${pos.x}%`;
    node.root.style.top = `${pos.y}%`;
    const ratio = node.group.hpMax > 0 ? Math.max(0, Math.min(1, s.hp / node.group.hpMax)) : 0;
    node.fill.style.width = `${Math.round(ratio * 1000) / 10}%`;
    node.fill.classList.toggle('low', ratio < 0.3);
    node.count.textContent = `${s.alive}/${node.group.count}`;
    node.root.dataset.alive = String(s.alive);
    node.root.classList.toggle('dead', s.alive === 0);
    if (key === selected) renderStatus();
  };

  const renderTotals = () => {
    leftTotal.textContent = `${allyLabel} ${sideAlive(timeline, current, leftSide)}/${leftCount}`;
    rightTotal.textContent = `${foeLabel} ${sideAlive(timeline, current, rightSide)}/${rightCount}`;
  };

  const renderAll = (state: ReplayState) => {
    current = {};
    for (const [key, s] of Object.entries(state)) renderGroup(key, s);
    renderTotals();
  };

  /** 상태창(부대 클릭): 그림·이름·HP·공격력 등 + 지금 걸린 효과 아이콘. */
  function renderStatus(): void {
    const node = selected ? nodes.get(selected) : undefined;
    if (!node) {
      statusPanel.hidden = true;
      statusPanel.replaceChildren();
      return;
    }
    const g = node.group;
    const info = timeline.roster[g.unitId];
    const s = current[g.key] ?? timeline.initial[g.key];
    const name = nameOf(g.unitId, info?.name ?? g.soldierId);
    const art = el('div', { className: 'status-art' });
    const url = unitSpriteUrlFor(skin, g.unitId);
    if (url) {
      const img = el('img', { className: 'status-sprite', src: url, alt: '' });
      img.addEventListener('error', () => img.replaceWith(el('div', { className: 'replay-token', textContent: name.slice(0, 1) })));
      art.append(img);
    } else {
      art.append(el('div', { className: 'replay-token', textContent: name.slice(0, 1) }));
    }
    const sideLabel = g.left ? allyLabel : foeLabel;
    const close = button('✕', () => select(null), { class: 'status-close', aria: { 'aria-label': t(skin, 'close', '닫기') }, dataset: { action: 'close-unit-status' } });
    const title = el('div', { className: 'status-title' }, [
      el('strong', { textContent: name }),
      span(`${info?.level !== undefined ? `Lv.${info.level} · ` : ''}${sideLabel}`, `status-side ${g.left ? 'left' : 'right'}`),
      ...(info?.heroName ? [span(`${t(skin, 'hero', '영웅')}: ${info.heroName}`, 'status-hero')] : []),
    ]);
    const stat = (label: string, value: string, key: string) => {
      const cell = el('div', { className: 'status-stat' }, [span(label, 'stat-label'), span(value, 'stat-value')]);
      cell.dataset.stat = key;
      return cell;
    };
    const stats = el('div', { className: 'status-stats' }, [
      stat(t(skin, 'statusTroops', '병력'), `${s?.alive ?? 0}/${g.count}`, 'troops'),
      stat('HP', `${s?.hp ?? 0}/${g.hpMax}`, 'hp'),
      stat(t(skin, 'statusAtk', '공격력'), info?.atk !== undefined ? String(info.atk) : '-', 'atk'),
      stat(t(skin, 'statusSpeed', '공격 속도'), info?.attackSpeed !== undefined ? String(info.attackSpeed) : '-', 'speed'),
      stat(t(skin, 'statusRange', '사거리'), String(info?.attackRange ?? '-'), 'range'),
      stat(t(skin, 'statusMove', '이동'), info?.moveRange !== undefined ? String(info.moveRange) : '-', 'move'),
      stat(t(skin, 'statusLifesteal', '흡혈'), `${info?.lifestealPct ?? 0}%${info?.skillLifestealPct ? ` (+${info.skillLifestealPct}%)` : ''}`, 'lifesteal'),
      stat(t(skin, 'statusShield', '보호막'), String(info?.shield ?? 0), 'shield'),
    ]);
    const effects = el('div', { className: 'status-effects' });
    const list = (s?.alive ?? 0) > 0 ? groupStatusAt(timeline, g.key, currentRound) : [];
    for (const st of list) {
      const chip = el('div', { className: `status-effect ${st.kind}` }, [icon(STATUS_ICON[st.kind], 'px-icon status-icon'), span(statusLabel(skin, st), 'status-effect-text')]);
      chip.dataset.status = st.kind;
      effects.append(chip);
    }
    if (list.length === 0) {
      effects.append(span((s?.alive ?? 0) > 0 ? t(skin, 'statusNone', '걸린 효과 없음') : t(skin, 'statusDown', '전멸'), 'status-empty'));
    }
    const hpRatio = g.hpMax > 0 ? Math.max(0, Math.min(1, (s?.hp ?? 0) / g.hpMax)) : 0;
    const hpBar = el('div', { className: `status-hp ${g.left ? 'left' : 'right'}` }, [el('div', { className: 'status-hp-fill' })]);
    (hpBar.firstElementChild as HTMLElement).style.width = `${Math.round(hpRatio * 1000) / 10}%`;
    statusPanel.replaceChildren(art, el('div', { className: 'status-main' }, [title, hpBar, stats, effects]), close);
    statusPanel.dataset.group = g.key;
    statusPanel.hidden = false;
  }

  function select(key: string | null): void {
    selected = key;
    for (const [k, n] of nodes) n.root.classList.toggle('selected', k === key);
    renderStatus();
  }

  const setRound = (round: number) => {
    roundBadge.textContent = `${round}${t(skin, 'rounds', '합')}`;
    if (round !== currentRound) {
      currentRound = round;
      if (selected) renderStatus();
    }
  };

  const floatText = (key: string | null, text: string, kind: string) => {
    if (!key) return;
    const node = nodes.get(key);
    if (!node) return;
    const pos = posOf(node.group, current[key]);
    const label = el('div', { className: `replay-float ${kind}`, textContent: text });
    label.style.left = `${pos.x}%`;
    label.style.top = `${pos.y}%`;
    fx.append(label);
    removeLater(label, 1600);
  };

  const ring = (key: string | null, kind: string) => {
    if (!key) return;
    const node = nodes.get(key);
    if (!node) return;
    const pos = posOf(node.group, current[key]);
    const r = el('div', { className: `replay-ring ${kind}` });
    r.style.left = `${pos.x}%`;
    r.style.top = `${pos.y}%`;
    r.style.setProperty('--unit-scale', String(node.group.scale));
    fx.append(r);
    removeLater(r, 1400);
  };

  const projectile = (event: ReplayEvent) => {
    const from = event.actor ? nodes.get(event.actor) : undefined;
    const to = event.target ? nodes.get(event.target) : undefined;
    if (!from || !to || !event.projectile) return;
    const a = posOf(from.group, current[from.group.key]);
    const b = posOf(to.group, current[to.group.key]);
    const shot = el('div', { className: `replay-shot ${event.projectile}${b.x < a.x ? ' leftward' : ''}` });
    shot.style.setProperty('--fx', `${a.x}%`);
    shot.style.setProperty('--fy', `${a.y - 12}%`);
    shot.style.setProperty('--tx', `${b.x}%`);
    shot.style.setProperty('--ty', `${b.y - 12}%`);
    shot.style.setProperty('--fly-ms', `${Math.round(impactDelay(event))}ms`);
    shot.append(el('i', { className: 'shot-core' }));
    fx.append(shot);
    removeLater(shot, 2400);
  };

  const lunge = (event: ReplayEvent) => {
    const from = event.actor ? nodes.get(event.actor) : undefined;
    const to = event.target ? nodes.get(event.target) : undefined;
    if (!from || !to || from === to) return;
    const a = posOf(from.group, current[from.group.key]);
    const b = posOf(to.group, current[to.group.key]);
    // 상자 크기 기준 이동(아레나 16:9, 유닛 폭 12% → 높이 약 21.3%)
    const dx = ((b.x - a.x) * 0.45) / (12 * from.group.scale);
    const dy = ((b.y - a.y) * 0.45) / (21.3 * from.group.scale);
    from.body.style.setProperty('--lunge-x', `${Math.round(dx * 1000) / 10}%`);
    from.body.style.setProperty('--lunge-y', `${Math.round(dy * 1000) / 10}%`);
    restartClass(from.body, 'lunge');
  };

  const onStart = (event: ReplayEvent, visual: boolean) => {
    setRound(event.round);
    if (event.kind === 'move') {
      for (const [key, s] of Object.entries(event.after)) renderGroup(key, s);
      return;
    }
    if (!visual) return;
    switch (event.kind) {
      case 'melee':
        lunge(event);
        break;
      case 'ranged':
        projectile(event);
        break;
      case 'skill':
        ring(event.actor, 'skill');
        if (event.skill) floatText(event.actor, event.skill, 'skill-name');
        if (event.projectile) projectile(event);
        else lunge(event);
        break;
      default:
        break;
    }
  };

  const onImpact = (event: ReplayEvent, visual: boolean) => {
    if (event.kind === 'move') return;
    for (const [key, s] of Object.entries(event.after)) renderGroup(key, s);
    renderTotals();
    if (!visual) return;
    const target = event.target ? nodes.get(event.target) : undefined;
    switch (event.kind) {
      case 'melee':
      case 'ranged':
      case 'skill':
        if (target) restartClass(target.body, 'hit');
        if (event.projectile === 'fire' || event.projectile === 'stone') ring(event.target, event.projectile);
        break;
      case 'heal':
        ring(event.target, 'heal');
        break;
      case 'evade':
        if (target) restartClass(target.body, 'dodge');
        break;
      case 'stun':
        ring(event.target, 'stun');
        break;
      case 'debuff':
        ring(event.target, 'debuff');
        break;
      default:
        break;
    }
    if (event.text) floatText(event.target, event.text, event.kind);
  };

  // 컨트롤
  const playBtn = button('', () => controller.toggle(), { class: 'replay-btn replay-play', dataset: { action: 'replay-toggle' } });
  const speedBtns = REPLAY_SPEEDS.map((s) =>
    button(`${s}×`, () => controller.setSpeed(s), { class: 'replay-btn replay-speed', dataset: { action: 'replay-speed', speed: String(s) } }),
  );
  const skipBtn = button(t(skin, 'replaySkip', '결과 바로보기'), () => controller.skip(), { class: 'replay-btn replay-skip', dataset: { action: 'replay-skip' } });
  const progressBar = el('div', { className: 'replay-progress-fill' });
  const controls = el('div', { className: 'replay-controls' }, [
    playBtn,
    el('div', { className: 'replay-speeds' }, speedBtns),
    el('div', { className: 'replay-progress' }, [progressBar]),
    skipBtn,
  ]);
  wrap.append(arena, statusPanel, controls);

  const finished = () => progress.time >= timeline.duration;

  const renderControls = () => {
    const done = finished();
    playBtn.textContent = progress.playing
      ? `⏸ ${t(skin, 'replayPause', '일시정지')}`
      : done
        ? `↺ ${t(skin, 'replayAgain', '다시 보기')}`
        : `▶ ${t(skin, 'replayPlay', '재생')}`;
    playBtn.setAttribute('aria-pressed', progress.playing ? 'true' : 'false');
    for (const b of speedBtns) {
      const on = b.dataset.speed === String(speed);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    skipBtn.disabled = done;
    const ratio = timeline.duration > 0 ? Math.min(1, progress.time / timeline.duration) : 1;
    progressBar.style.width = `${Math.round(ratio * 1000) / 10}%`;
    arena.classList.toggle('paused', !progress.playing);
    wrap.dataset.state = done ? 'done' : progress.playing ? 'playing' : 'paused';
  };

  /** time 까지의 행동을 실행한다(visual=false 면 상태만). */
  const runUntil = (time: number, visual: boolean) => {
    while (cursor < actions.length && actions[cursor].at <= time) {
      const action = actions[cursor];
      const fresh = visual && time - action.at <= STALE_MS;
      if (action.phase === 'start') onStart(action.event, fresh);
      else onImpact(action.event, fresh);
      cursor += 1;
    }
  };

  const reset = () => {
    cursor = 0;
    progress.time = 0;
    fx.replaceChildren();
    roundBadge.textContent = '';
    currentRound = 1;
    renderAll(timeline.initial);
  };

  let frame: number | null = null;
  let last = 0;
  const raf = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : null;

  const loop = (now: number) => {
    frame = null;
    if (!wrap.isConnected && last !== 0) {
      // 오버레이가 사라지면 멈춘다(재생 위치는 progress 에 남는다).
      return;
    }
    const dt = last === 0 ? 0 : Math.min(250, now - last);
    last = now;
    controller.advance(dt);
    if (progress.playing && raf) frame = raf(loop);
  };

  const startLoop = () => {
    if (!raf || frame !== null) return;
    last = 0;
    frame = raf(loop);
  };

  const controller: ReplayController = {
    timeline,
    get time() {
      return progress.time;
    },
    get playing() {
      return progress.playing;
    },
    get speed() {
      return speed;
    },
    get finished() {
      return finished();
    },
    play() {
      if (finished()) reset();
      progress.playing = true;
      renderControls();
      startLoop();
    },
    pause() {
      progress.playing = false;
      renderControls();
    },
    toggle() {
      if (progress.playing) controller.pause();
      else controller.play();
    },
    setSpeed(next) {
      speed = next;
      preferredSpeed = next;
      arena.style.setProperty('--replay-speed', String(next));
      renderControls();
    },
    skip() {
      progress.time = timeline.duration;
      progress.playing = false;
      runUntil(timeline.duration, false);
      fx.replaceChildren();
      renderAll(timeline.final);
      const lastEvent = timeline.events[timeline.events.length - 1];
      if (lastEvent) setRound(lastEvent.round);
      renderControls();
    },
    advance(realMs) {
      if (!progress.playing) return;
      progress.time = Math.min(timeline.duration, progress.time + Math.max(0, realMs) * speed);
      runUntil(progress.time, true);
      if (finished()) {
        progress.playing = false;
        renderAll(timeline.final);
      }
      renderControls();
    },
    select(key) {
      select(key);
    },
    get round() {
      return currentRound;
    },
    state() {
      const out: ReplayState = {};
      for (const [key, s] of Object.entries(current)) out[key] = { ...s };
      return out;
    },
  };
  controllers.set(wrap, controller);

  // 처음 그리기(저장된 진행 위치가 있으면 그 지점까지 상태만 맞춘다)
  renderAll(timeline.initial);
  if (progress.time > 0) runUntil(progress.time, false);
  if (finished()) {
    progress.playing = false;
    renderAll(timeline.final);
  }
  renderControls();
  if (progress.playing) startLoop();
  return wrap;
}
