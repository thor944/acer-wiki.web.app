import { button, el, span } from './dom';
import { t, type Skin } from '../skins';
import { unitSpriteScaleFor, unitSpriteUrlFor } from './sprites';
import { icon, type IconId } from './icons';
import { heroSpriteUrl } from '../skins/assets/units';
import { unitPoses } from '../skins/poses';
import {
  advanceTarget,
  advancedCell,
  battleStats,
  cellPercent,
  fieldModeOf,
  formatBattleClock,
  layoutField,
  sideTarget,
  soldiersPerIcon,
  type FieldCell,
  type FieldLayout,
} from '../core/battle-field';
import {
  bannersAt,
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
import { actorMotion, attackStyleOf, buffRays, buffTone, lungeOffset, nockTiming, nocks, shotAngle, shotArcs } from './battle-motion';
import './battle-motion.css';

/**
 * 전장 리플레이(오버레이 상단) — 9×9 칸 격자 전장. 기준 문서: docs/battle-layout.md
 * 아래쪽 = 플레이어 편(초록 HP), 위·가운데 = 적·괴수 편(빨강 HP). 리포트 로그를 타임라인으로 바꿔 시각 재생만 한다.
 * 전투 결과·수치는 바꾸지 않는다(마지막 생존 수는 리포트와 같다).
 */

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/** 걸음 1번당 다가가는 칸 수 */
const ADVANCE_CELLS = 0.6;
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
  /** 영웅 기력(파란 바), 영웅이 없으면 null */
  heroFill: HTMLElement | null;
  cell: FieldCell;
}

function groupNode(
  skin: Skin,
  group: ReplayGroup,
  cell: FieldCell,
  faceRight: boolean,
  hero: { name: string; classId: string } | null,
  level: number | undefined,
  nameOf: (id: string, fallback: string) => string,
): GroupNode {
  const root = el('div', { className: `replay-unit ${group.left ? 'left' : 'right'} lane-${group.lane}${group.beast ? ' beast' : ''}` });
  root.dataset.group = group.key;
  root.style.setProperty('--unit-scale', String(cell.scale));
  // 병사 그림은 오른쪽을, 괴수 그림은 왼쪽을 본다 — 맞은편을 보도록 뒤집는다.
  const flip = group.beast ? faceRight : !faceRight;
  const body = el('div', { className: 'replay-body' });
  const url = unitSpriteUrlFor(skin, group.unitId);
  const token = el('div', { className: 'replay-token', textContent: nameOf(group.unitId, group.soldierId).slice(0, 1) });
  const poses = unitPoses(skin, group.unitId);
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
    if (poses) {
      // 동작 그림: 서기 그림이 기본 그림 자리를 대신하고, 몸짓마다 준비·타격·걷기·버프 그림으로 바뀐다(CSS 가 시간을 맞춘다).
      const layer = el('div', { className: `replay-poses${flip ? ' flip' : ''}` });
      if (scale !== 1) layer.style.setProperty('--sprite-scale', String(scale));
      const frames: [string, string][] = [
        ['idle', poses.idle],
        ['walk', poses.walk],
        ['buff', poses.buff],
        ...poses.attack.map((src, i): [string, string] => [`attack-${i}`, src]),
        ...poses.skill.map((src, i): [string, string] => [`skill-${i}`, src]),
      ];
      for (const [role, src] of frames) {
        const frame = el('img', { className: `pose ${role}`, src, alt: '' });
        frame.decoding = 'async';
        if (role === 'idle') {
          // 서기 그림이 없으면 동작 그림을 접고 기본 그림으로 돌아간다.
          frame.addEventListener('error', () => {
            layer.remove();
            body.classList.remove('has-poses');
          });
        }
        layer.append(frame);
      }
      body.dataset.attackFrames = String(poses.attack.length);
      body.dataset.skillFrames = String(poses.skill.length);
      body.classList.add('has-poses');
      body.append(layer);
    }
  } else {
    body.append(token);
  }
  // 머리 위: [레벨 배지][HP 바] (+ 영웅 초상 배지·파란 기력 바)
  const fill = el('div', { className: 'replay-hp-fill' });
  const tags = el('div', { className: 'unit-tags' });
  if (level !== undefined) tags.append(span(String(level), 'unit-level'));
  const bars = el('div', { className: 'unit-bars' }, [el('div', { className: 'replay-hp' }, [fill])]);
  let heroFill: HTMLElement | null = null;
  if (hero) {
    heroFill = el('div', { className: 'unit-hero-fill' });
    bars.append(el('div', { className: 'unit-hero-bar' }, [heroFill]));
    const badge = el('span', { className: 'unit-hero', title: hero.name });
    const url = heroSpriteUrl(skin, hero.classId);
    if (url) {
      const img = el('img', { className: 'unit-hero-img', src: url, alt: '' });
      img.addEventListener('error', () => img.replaceWith(document.createTextNode(hero.name.slice(0, 1))));
      badge.append(img);
    } else badge.textContent = hero.name.slice(0, 1);
    tags.prepend(badge);
  }
  tags.append(bars);
  const count = span('', 'replay-count');
  const name = span(nameOf(group.unitId, group.soldierId), 'replay-name');
  root.append(tags, body, el('div', { className: 'replay-meta' }, [name, count]));
  return { group, root, body, fill, count, heroFill, cell };
}

/** 전장 바닥: 바깥 풀밭 + 황토길 둘레 + 사방 입구 길 + 9×9 체커 격자(+ 공방전 성벽 펜스, 가운데 깃발). */
function buildGround(layout: FieldLayout, obstacles: readonly { col: number; row: number }[] = []): HTMLElement {
  const ground = el('div', { className: 'arena-ground' });
  for (const side of ['n', 's', 'e', 'w']) ground.append(el('div', { className: `arena-gate gate-${side}` }));
  const grid = el('div', { className: 'arena-grid' });
  // 원작 전장 장애물·벽(4단계): 지나갈 수 없는 칸
  for (const o of obstacles) {
    const block = el('div', { className: 'arena-block' });
    block.style.left = `${(o.col * 100) / 9}%`;
    block.style.top = `${(o.row * 100) / 9}%`;
    grid.append(block);
  }
  ground.append(el('div', { className: 'arena-road' }), grid);
  if (layout.fence) {
    // 변마다 입구를 비워 두고 양쪽에 펜스 두 토막
    for (const side of ['n', 's', 'e', 'w']) {
      for (const half of ['a', 'b']) ground.append(el('div', { className: `arena-fence fence-${side} ${half}` }));
    }
  }
  return ground;
}

/** 애니메이션 클래스를 처음부터 다시 건다. */
function restartClass(node: HTMLElement, className: string): void {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

/** 동작 그림을 바꿔 끼우는 클래스(has-poses 인 몸통만) */
const POSE_CLASSES = ['pose-attack', 'pose-skill', 'pose-walk', 'pose-buff', 'seq2', 'seq3'] as const;
/** 몸짓마다 걸리는 시간(ms) — battle-motion.css 의 애니메이션 길이와 같다. 화살 계열은 --nock-ms 를 따른다. */
const MOTION_MS: Record<string, number> = {
  step: 280,
  lunge: 480,
  'lunge-double': 520,
  swing: 540,
  chop: 540,
  shove: 440,
  charge: 600,
  'lunge-beast': 600,
  shoot: 420,
  'shoot-horse': 420,
  crank: 420,
  recoil: 420,
  lob: 480,
  cast: 520,
};

/**
 * 동작 그림 재생: 공격·스킬은 준비 → 타격(원거리는 당기기 → 겨누기 → 놓기), 걷기·버프는 한 장.
 * 몸짓(모션 클래스)과 같은 길이로 CSS 가 그림을 바꾸고, 끝나면 서기 그림으로 돌아온다(배속·일시정지도 같이 따른다).
 */
function playPose(body: HTMLElement, kind: 'attack' | 'skill' | 'walk' | 'buff', ms: number): void {
  if (!body.classList.contains('has-poses')) return;
  for (const c of POSE_CLASSES) body.classList.remove(c);
  body.style.setProperty('--pose-ms', `${Math.max(1, Math.round(ms))}ms`);
  void body.offsetWidth;
  body.classList.add(`pose-${kind}`);
  if (kind === 'attack' || kind === 'skill') {
    const n = Number(body.dataset[kind === 'attack' ? 'attackFrames' : 'skillFrames'] ?? 2);
    body.classList.add(n >= 3 ? 'seq3' : 'seq2');
  }
}

/** 몸통에 거는 모션 클래스 — 새 모션을 걸기 전에 지난 것을 지운다. */
const MOTION_CLASSES = ['lunge', 'lunge-double', 'swing', 'chop', 'shove', 'charge', 'lunge-beast', 'shoot', 'shoot-horse', 'crank', 'recoil', 'lob', 'cast', 'step'] as const;
/** 제자리에서 하는 원거리·시전 몸짓 */
const IN_PLACE_MOTIONS = new Set<string>(['shoot', 'shoot-horse', 'crank', 'recoil', 'lob', 'cast']);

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
  options: { autoplay?: boolean; onBack?: () => void; initialTab?: 'field' | 'stats'; restart?: boolean } = {},
): HTMLElement | null {
  if (!report.roster || report.roster.length === 0) return null;
  const timeline = buildReplayTimeline(report);
  if (timeline.groups.length === 0) return null;
  const actions = buildActions(timeline);

  // 전투 보고 [다시보기]는 처음부터 다시 재생한다.
  if (options.restart) progressByReport.delete(report);
  const saved = progressByReport.get(report);
  const progress: Progress = saved ?? { time: 0, playing: options.autoplay ?? true };
  progressByReport.set(report, progress);
  let speed: ReplaySpeed = preferredSpeed;
  let cursor = 0;
  let current: ReplayState = {};

  const mode = fieldModeOf(report, timeline.groups);
  const layout = layoutField(timeline, mode);
  // 칸 전장 보고: 전투 계산이 정한 시작 칸을 그대로 쓴다(화면과 계산이 같은 칸).
  if (timeline.cells) layout.cells = { ...layout.cells, ...timeline.cells };
  const targets = {
    attacker: sideTarget(layout, timeline.groups, 'attacker'),
    defender: sideTarget(layout, timeline.groups, 'defender'),
  };

  const wrap = el('section', { className: 'battle-replay' });
  wrap.dataset.mode = mode;
  const arena = el('div', { className: `battle-arena mode-${mode}` });
  arena.style.setProperty('--replay-speed', String(speed));
  const field = el('div', { className: 'arena-field' });
  const fx = el('div', { className: 'arena-fx' });
  if (layout.flag) {
    const flag = el('div', { className: 'arena-flag' }, [el('i', { className: 'flag-pole' }), el('i', { className: 'flag-cloth' })]);
    const p = cellPercent(layout.flag);
    flag.style.left = `${p.x}%`;
    flag.style.top = `${p.y}%`;
    field.append(flag);
  }
  const roundBadge = span('', 'arena-round');
  const back = button('◀', () => options.onBack?.(), {
    class: 'battle-back',
    aria: { 'aria-label': t(skin, 'back', '뒤로') },
    dataset: { action: 'replay-back' },
  });
  if (!options.onBack) back.hidden = true;
  arena.append(buildGround(layout, timeline.obstacles ?? []), field, fx, roundBadge, back);

  const nodes = new Map<string, GroupNode>();
  let currentRound = 1;
  let selected: string | null = null;
  const statusPanel = el('div', { className: 'replay-status' });
  statusPanel.hidden = true;
  for (const group of timeline.groups) {
    const cell = layout.cells[group.key] ?? { col: 4, row: 4, scale: 1 };
    const info = timeline.roster[group.unitId];
    const hero = info?.heroName ? { name: info.heroName, classId: info.classId } : null;
    // 아래쪽 편은 오른쪽을, 위쪽 편은 왼쪽을 본다(가운데 보스는 아래를 향한 쪽 = 왼쪽).
    const faceRight = cell.col < 4 || (cell.col === 4 && group.left);
    const node = groupNode(skin, group, cell, faceRight, hero, info?.level, nameOf);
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
  // 영웅 기력: 행동마다 차오르고 스킬을 쓰면 비운다.
  const heroCharge = new Map<string, number>();

  const leftSide = timeline.leftSide;
  const rightSide = leftSide === 'attacker' ? 'defender' : 'attacker';
  const allyLabel = t(skin, 'replayAlly', '아군');
  const foeLabel = t(skin, 'replayFoe', '적군');

  const posOf = (group: ReplayGroup, s: ReplayGroupState | undefined) => {
    const node = nodes.get(group.key);
    const base = node?.cell ?? layout.cells[group.key] ?? { col: 4, row: 4, scale: 1 };
    // 칸 전장: 지금 서 있는 칸 가운데(칸 중간에 멈추지 않는다).
    if (s?.col !== undefined && s.row !== undefined) return cellPercent({ col: s.col, row: s.row });
    // 가운데 보스는 제자리에 있고, 나머지는 맞은편 쪽으로 걸음만큼 다가간다.
    if (base.scale > 1) return cellPercent(base);
    return cellPercent(advancedCell(base, advanceTarget(layout, base, targets[group.side]), s?.advance ?? 0, ADVANCE_CELLS, layout.mode === 'boss' ? 2 : 1));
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

  // 하단 컨트롤 바 가운데: `왼쪽 생존 | 남은 시간 (배속) | 오른쪽 생존`
  const leftTotal = span('', 'score-left');
  const rightTotal = span('', 'score-right');
  const clock = span('', 'score-clock');
  const scoreline = el('div', { className: 'replay-scoreline' }, [leftTotal, span(' | ', 'score-sep'), clock, span(' | ', 'score-sep'), rightTotal]);
  scoreline.setAttribute('aria-label', `${allyLabel} · ${t(skin, 'replayTimeLeft', '남은 시간')} · ${foeLabel}`);
  const renderTotals = () => {
    leftTotal.textContent = String(sideAlive(timeline, current, leftSide));
    rightTotal.textContent = String(sideAlive(timeline, current, rightSide));
  };
  const renderClock = () => {
    clock.textContent = `${formatBattleClock(Math.max(0, timeline.duration - progress.time))} (${speed}x)`;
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

  const shotsInFlight = new Map<ReplayEvent, HTMLElement>();
  const projectile = (event: ReplayEvent) => {
    const from = event.actor ? nodes.get(event.actor) : undefined;
    const to = event.target ? nodes.get(event.target) : undefined;
    if (!from || !to || !event.projectile) return;
    const a = posOf(from.group, current[from.group.key]);
    const b = posOf(to.group, current[to.group.key]);
    const shot = el('div', { className: `replay-shot ${event.projectile}${b.x < a.x ? ' leftward' : ''} ${shotArcs(event.projectile) ? 'arcing' : 'straight'}` });
    // 화살촉이 대상 쪽을 보도록 기울인다(위·아래로 쏘아도 곧게 난다).
    shot.style.setProperty('--shot-rot', `${shotAngle(a, b)}deg`);
    shot.style.setProperty('--fx', `${a.x}%`);
    shot.style.setProperty('--fy', `${a.y - 3}%`);
    shot.style.setProperty('--tx', `${b.x}%`);
    shot.style.setProperty('--ty', `${b.y - 3}%`);
    const impactMs = Math.round(impactDelay(event));
    shot.style.setProperty('--fly-ms', `${impactMs}ms`);
    if (nocks(event.projectile)) {
      // 장전: 활에 메긴 화살을 당겼다가 놓는 순간 떠난다(적중 시각은 그대로).
      const timing = nockTiming(impactMs);
      shot.classList.add('nocked');
      shot.style.setProperty('--launch-ms', `${timing.launch}ms`);
      const load = actorMotion(event.kind, from.group.beast, event.projectile, styleOf(from.group));
      nock(from, a, b, timing.total, `${event.projectile}${load === 'crank' || load === 'recoil' ? ' load' : ''}`);
      playPose(from.body, event.kind === 'skill' ? 'skill' : 'attack', timing.total);
    }
    shot.append(el('i', { className: 'shot-core' }));
    fx.append(shot);
    shotsInFlight.set(event, shot);
    removeLater(shot, 2400);
  };

  /** 투사체는 맞는 순간 바로 지운다(대상 위에 남지 않게). */
  const landShot = (event: ReplayEvent) => {
    const shot = shotsInFlight.get(event);
    if (!shot) return;
    shotsInFlight.delete(event);
    shot.remove();
  };

  /** 궁수 손의 화살: 화살통에서 꺼내 시위에 메기고 당겼다 놓고, 다음 화살을 다시 메긴다. */
  const nock = (from: GroupNode, a: { x: number; y: number }, b: { x: number; y: number }, totalMs: number, kind: string) => {
    from.body.querySelector('.replay-nock')?.remove();
    const hand = el('div', { className: `replay-nock ${kind}` }, [el('i', { className: 'nock-string' }), el('i', { className: 'nock-arrow' })]);
    hand.style.setProperty('--shot-rot', `${shotAngle(a, b)}deg`);
    hand.style.setProperty('--nock-ms', `${totalMs}ms`);
    from.body.style.setProperty('--nock-ms', `${totalMs}ms`);
    from.body.append(hand);
    removeLater(hand, Math.ceil(totalMs * 4) + 200);
  };

  /** 병종별 공격 모양(몸짓·적중 효과·돌진 거리) */
  const styleOf = (group: ReplayGroup) => attackStyleOf(group.soldierId, timeline.roster[group.unitId]?.classId, group.beast);

  /** 돌진할 때 발밑에 이는 먼지 */
  const dust = (node: GroupNode) => {
    const pos = posOf(node.group, current[node.group.key]);
    const puff = el('div', { className: 'replay-dust' }, [el('i'), el('i'), el('i')]);
    puff.style.left = `${pos.x}%`;
    puff.style.top = `${pos.y}%`;
    puff.style.setProperty('--unit-scale', String(node.cell.scale));
    fx.append(puff);
    removeLater(puff, 900);
  };

  const lunge = (event: ReplayEvent) => {
    const from = event.actor ? nodes.get(event.actor) : undefined;
    const to = event.target ? nodes.get(event.target) : undefined;
    if (!from || !to || from === to) return;
    const a = posOf(from.group, current[from.group.key]);
    const b = posOf(to.group, current[to.group.key]);
    const style = styleOf(from.group);
    // 상자 크기 = 칸 크기(전장의 1/9) × 배율. 병종별 거리만큼 돌진하고, 준비 동작에서 조금 물러선다.
    const off = lungeOffset(a, b, (100 / 9) * from.cell.scale, style.reach);
    from.body.style.setProperty('--lunge-x', `${off.x}%`);
    from.body.style.setProperty('--lunge-y', `${off.y}%`);
    from.body.style.setProperty('--back-x', `${off.backX}%`);
    from.body.style.setProperty('--back-y', `${off.backY}%`);
    const motion = actorMotion(event.kind, from.group.beast, event.projectile, style) ?? 'lunge';
    for (const c of MOTION_CLASSES) from.body.classList.remove(c);
    restartClass(from.body, motion);
    playPose(from.body, event.kind === 'skill' ? 'skill' : 'attack', MOTION_MS[motion] ?? 480);
    if (style.dust) dust(from);
  };

  /** 원거리·시전: 제자리에서 뒤로 움찔(활 당기기)·몸을 웅크렸다 펴기. */
  const windUp = (event: ReplayEvent) => {
    const from = event.actor ? nodes.get(event.actor) : undefined;
    if (!from) return;
    const motion = actorMotion(event.kind, from.group.beast, event.projectile, styleOf(from.group));
    if (!motion || !IN_PLACE_MOTIONS.has(motion)) return;
    const to = event.target ? nodes.get(event.target) : undefined;
    if (to && to !== from) {
      const off = lungeOffset(posOf(from.group, current[from.group.key]), posOf(to.group, current[to.group.key]), (100 / 9) * from.cell.scale, 0.45, 0.25);
      from.body.style.setProperty('--back-x', `${off.backX}%`);
      from.body.style.setProperty('--back-y', `${off.backY}%`);
    } else {
      from.body.style.setProperty('--back-x', '0%');
      from.body.style.setProperty('--back-y', '0%');
    }
    for (const c of MOTION_CLASSES) from.body.classList.remove(c);
    restartClass(from.body, motion);
    // 화살·쇠뇌처럼 메겨 쏘는 몸짓은 장전 시간을 아는 projectile() 이 동작 그림을 건다.
    if (motion === 'cast') playPose(from.body, 'buff', MOTION_MS.cast);
    else if (!(event.projectile && nocks(event.projectile))) playPose(from.body, event.kind === 'skill' ? 'skill' : 'attack', MOTION_MS[motion] ?? 480);
  };

  /** 버프: 시전자 발밑 노란 반짝이(cast) / 대상에게 위로 솟는 빛줄기(aura). */
  const buff = (key: string | null, tone: 'gold' | 'heal', part: 'cast' | 'aura') => {
    const node = key ? nodes.get(key) : undefined;
    if (!node || !key) return;
    const pos = posOf(node.group, current[key]);
    const box = el('div', { className: `replay-buff ${part} ${tone}` });
    box.style.left = `${pos.x}%`;
    box.style.top = `${pos.y}%`;
    box.style.setProperty('--unit-scale', String(node.cell.scale));
    if (part === 'aura') {
      for (const r of buffRays()) {
        const ray = el('i', { className: 'buff-ray' });
        ray.style.left = `${r.x}%`;
        ray.style.height = `${r.h}%`;
        ray.style.setProperty('--ray-delay', `${r.delay}ms`);
        box.append(ray);
      }
    } else {
      for (let i = 0; i < 5; i += 1) {
        const spark = el('i', { className: 'buff-spark' });
        spark.style.setProperty('--spark-i', String(i));
        box.append(spark);
      }
    }
    fx.append(box);
    removeLater(box, 1300);
  };

  /** 칸 이동: 걸음이 바뀐 부대가 다음 칸으로 깡충 걷는다. */
  const step = (key: string, before: ReplayGroupState | undefined, after: ReplayGroupState) => {
    const node = nodes.get(key);
    if (!node || !before || before.advance === after.advance || after.alive === 0) return;
    restartClass(node.body, 'step');
    playPose(node.body, 'walk', MOTION_MS.step);
  };

  const chargeHero = (key: string | null, reset: boolean) => {
    const node = key ? nodes.get(key) : undefined;
    if (!node?.heroFill || !key) return;
    const next = reset ? 0 : Math.min(1, (heroCharge.get(key) ?? 0) + 0.25);
    heroCharge.set(key, next);
    node.heroFill.style.width = `${Math.round(next * 100)}%`;
  };

  /** 근접 참격: 대상 위에 초승달 궤적 */
  const slash = (event: ReplayEvent) => {
    const to = event.target ? nodes.get(event.target) : undefined;
    if (!to) return;
    const p = posOf(to.group, current[to.group.key]);
    const from0 = event.actor ? nodes.get(event.actor) : undefined;
    const mark = from0 ? styleOf(from0.group).impact : 'cleave';
    // 찌르기·두 번 찌르기 = 곧은 줄기, 휘두르기 = 초승달, 내려찍기 = 충격 별, 들이받기 = 짧은 호+먼지, 짐승 = 세 줄 발톱
    const arc = el('div', { className: `replay-slash mark-${mark}${event.kind === 'skill' ? ' big' : ''}` });
    if (mark === 'claw' || mark === 'double' || mark === 'smash') {
      const n = mark === 'claw' ? 3 : mark === 'double' ? 2 : 6;
      for (let i = 0; i < n; i += 1) {
        const piece = el('i', { className: 'mark-piece' });
        piece.style.setProperty('--i', String(i));
        arc.append(piece);
      }
    }
    arc.style.left = `${p.x}%`;
    arc.style.top = `${p.y}%`;
    arc.style.setProperty('--unit-scale', String(to.cell.scale));
    // 오는 방향에 맞춰 기울인다.
    const from = event.actor ? nodes.get(event.actor) : undefined;
    if (from) {
      const a = posOf(from.group, current[from.group.key]);
      arc.style.setProperty('--slash-rot', `${Math.round((Math.atan2(p.y - a.y, p.x - a.x) * 180) / Math.PI)}deg`);
    }
    fx.append(arc);
    removeLater(arc, 900);
  };

  const onStart = (event: ReplayEvent, visual: boolean) => {
    setRound(event.round);
    if (event.kind !== 'move') chargeHero(event.actor, event.kind === 'skill');
    if (event.kind === 'move') {
      for (const [key, s] of Object.entries(event.after)) {
        const before = current[key];
        renderGroup(key, s);
        if (visual) step(key, before, s);
      }
      return;
    }
    if (!visual) return;
    switch (event.kind) {
      case 'melee':
        lunge(event);
        break;
      case 'ranged':
        windUp(event);
        projectile(event);
        break;
      case 'skill':
        // 영웅 스킬 = 버프 연출: 발밑 반짝이 + 위로 솟는 금빛 줄기
        buff(event.actor, 'gold', 'cast');
        buff(event.actor, buffTone(event.kind) ?? 'gold', 'aura');
        if (event.skill) floatText(event.actor, event.skill, 'skill-name');
        if (event.projectile) {
          windUp(event);
          projectile(event);
        } else lunge(event);
        break;
      case 'heal':
        windUp(event);
        buff(event.actor, 'heal', 'cast');
        break;
      default:
        break;
    }
  };

  const onImpact = (event: ReplayEvent, visual: boolean) => {
    if (event.kind === 'move') return;
    landShot(event);
    for (const [key, s] of Object.entries(event.after)) renderGroup(key, s);
    renderTotals();
    if (!visual) return;
    const target = event.target ? nodes.get(event.target) : undefined;
    switch (event.kind) {
      case 'melee':
      case 'ranged':
      case 'skill':
        if (target) restartClass(target.body, 'hit');
        if (event.kind === 'melee' || (event.kind === 'skill' && !event.projectile)) slash(event);
        if (event.projectile === 'fire' || event.projectile === 'stone') ring(event.target, event.projectile);
        break;
      case 'heal':
        buff(event.target, buffTone(event.kind) ?? 'heal', 'aura');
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
  const skipBtn = button(t(skin, 'replaySkip', '결과 바로보기'), () => {
    controller.skip();
    showTab('stats');
  }, { class: 'replay-btn replay-skip', dataset: { action: 'replay-skip' } });
  const progressBar = el('div', { className: 'replay-progress-fill' });
  const controls = el('div', { className: 'replay-controls' }, [
    scoreline,
    el('div', { className: 'replay-buttons' }, [playBtn, el('div', { className: 'replay-speeds' }, speedBtns), skipBtn]),
    el('div', { className: 'replay-progress' }, [progressBar]),
  ]);

  // 전장 / 통계 탭
  const statsPane = el('div', { className: 'replay-stats' });
  statsPane.hidden = true;
  const fieldTab = button(t(skin, 'replayField', '전장'), () => showTab('field'), { class: 'replay-tab', dataset: { action: 'replay-tab', tab: 'field' } });
  const statsTab = button(t(skin, 'replayStats', '전투 통계'), () => showTab('stats'), { class: 'replay-tab', dataset: { action: 'replay-tab', tab: 'stats' } });
  const tabs = el('div', { className: 'replay-tabs' }, [fieldTab, statsTab]);
  function showTab(tab: 'field' | 'stats'): void {
    const stats = tab === 'stats';
    if (stats) renderStats();
    statsPane.hidden = !stats;
    arena.hidden = stats;
    controls.hidden = stats;
    if (stats) select(null);
    fieldTab.classList.toggle('active', !stats);
    statsTab.classList.toggle('active', stats);
    fieldTab.setAttribute('aria-pressed', stats ? 'false' : 'true');
    statsTab.setAttribute('aria-pressed', stats ? 'true' : 'false');
    wrap.dataset.tab = tab;
  }

  /** 통계: 양편 총합 + 부대별 9칸 병사 아이콘(전사 = 회색) + 소요 시간 */
  function renderStats(): void {
    const stats = battleStats(timeline);
    const total = (label: string, cls: string, v: { units: number; alive: number; losses: number; dealt: number; healed: number; kills: number }) =>
      el('div', { className: `stats-total ${cls}` }, [
        el('strong', { textContent: label }),
        span(`${t(skin, 'survivors', '생존')} ${v.alive}/${v.units}`, 'stats-num'),
        span(`${t(skin, 'losses', '전사')} ${v.losses}`, 'stats-num'),
        span(`${t(skin, 'replayDealt', '피해')} ${v.dealt}`, 'stats-num'),
        ...(v.healed > 0 ? [span(`${t(skin, 'replayHealed', '회복')} ${v.healed}`, 'stats-num')] : []),
      ]);
    const head = el('div', { className: 'stats-head' }, [
      total(allyLabel, 'left', stats.left),
      el('div', { className: 'stats-time' }, [
        span(t(skin, 'replayDuration', '전투 시간'), 'stats-label'),
        el('b', { textContent: formatBattleClock(stats.durationMs) }),
        span(`${stats.rounds}${t(skin, 'rounds', '합')}`, 'stats-label'),
      ]),
      total(foeLabel, 'right', stats.right),
    ]);
    const list = (left: boolean) => {
      const col = el('div', { className: `stats-col ${left ? 'left' : 'right'}` });
      for (const g of stats.groups.filter((x) => x.left === left)) {
        const name = nameOf(g.unitId, timeline.roster[g.unitId]?.name ?? g.soldierId);
        const row = el('div', { className: 'stats-row' });
        row.dataset.group = g.key;
        const per = soldiersPerIcon(g.count);
        const icons = el('div', { className: 'stats-icons', title: per > 1 ? `1칸 = ${per}명` : '' });
        const url = unitSpriteUrlFor(skin, g.unitId);
        for (const state of g.icons) {
          const cell = el('span', { className: `soldier-icon ${state}` });
          cell.dataset.state = state;
          if (url) {
            const img = el('img', { src: url, alt: '' });
            img.addEventListener('error', () => img.remove());
            cell.append(img);
          }
          icons.append(cell);
        }
        row.append(
          el('div', { className: 'stats-name' }, [el('strong', { textContent: name }), span(`${g.alive}/${g.count}`, 'stats-count')]),
          icons,
          span(`${t(skin, 'replayDealt', '피해')} ${g.dealt}${g.kills > 0 ? ` · ${t(skin, 'replayKills', '처치')} ${g.kills}` : ''}`, 'stats-dealt'),
        );
        col.append(row);
      }
      return col;
    };
    statsPane.replaceChildren(head, el('div', { className: 'stats-cols' }, [list(true), list(false)]));
  }

  wrap.append(tabs, arena, statsPane, statusPanel, controls);
  showTab(options.initialTab ?? 'field');

  const finished = () => progress.time >= timeline.duration;

  // 군기: 지금 시각에 서 있는 깃발과 남은 HP(꽂힘·타격·파괴는 시각으로 정해진다).
  const bannerNodes = new Map<string, { root: HTMLElement; hp: HTMLElement; last: number }>();
  const renderBanners = () => {
    const live = new Set<string>();
    for (const { banner, hp } of bannersAt(timeline, progress.time)) {
      live.add(banner.id);
      let node = bannerNodes.get(banner.id);
      if (!node) {
        const hpText = span('', 'banner-hp');
        const root = el('div', { className: `arena-flag war-banner ${banner.left ? 'ally' : 'foe'}` }, [el('i', { className: 'flag-pole' }), el('i', { className: 'flag-cloth' }), hpText]);
        root.dataset.banner = banner.id;
        root.title = t(skin, 'warBanner', '군기');
        const p = cellPercent({ col: banner.col, row: banner.row });
        root.style.left = `${p.x}%`;
        root.style.top = `${p.y}%`;
        field.append(root);
        node = { root, hp: hpText, last: hp };
        bannerNodes.set(banner.id, node);
      } else if (hp < node.last) restartClass(node.root, 'hit');
      node.last = hp;
      node.hp.textContent = String(hp);
      node.root.dataset.hp = String(hp);
    }
    for (const [id, node] of bannerNodes) {
      if (live.has(id)) continue;
      node.root.remove();
      bannerNodes.delete(id);
    }
  };

  const renderControls = () => {
    renderBanners();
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
    renderClock();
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
    shotsInFlight.clear();
    for (const n of nodes.values()) n.body.querySelector('.replay-nock')?.remove();
    heroCharge.clear();
    for (const n of nodes.values()) if (n.heroFill) n.heroFill.style.width = '0%';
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
      shotsInFlight.clear();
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
