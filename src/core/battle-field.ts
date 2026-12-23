import type { BattleReport } from './types';
import type { ReplayGroup, ReplaySide, ReplayTimeline } from './battle-replay';

/**
 * 격자 전장 — 리플레이 타임라인을 9×9 칸 전장 위 좌표와 전투 통계로 바꾸는 순수 함수 모음.
 * 기준 문서: docs/battle-layout.md
 *
 * - 전투 계산(`battle.ts`)과 타임라인(`battle-replay.ts`)은 읽기만 한다.
 * - 좌표는 칸 단위(col, row)이고 칸 가운데가 정수 좌표다(0..8). 큰 몸집(보스)은 scale 로 여러 칸을 덮는다.
 * - 화면 아래쪽이 늘 플레이어 편이다: 공격하면 아래 입구에서 들어오고, 방어하면 가운데를 지킨다.
 */

export const FIELD_COLS = 9;
export const FIELD_ROWS = 9;
/** 가운데 칸(깃발·보스 자리) */
export const FIELD_CENTER = { col: 4, row: 4 } as const;
/** 부대별 병사 아이콘 칸 수 */
export const STAT_ICON_SLOTS = 9;

export type FieldMode = 'field' | 'siege' | 'boss';

export interface FieldCell {
  col: number;
  row: number;
  /** 칸 크기 배율(1 = 한 칸) */
  scale: number;
}

export interface FieldLayout {
  mode: FieldMode;
  /** 부대 key → 시작 칸 */
  cells: Record<string, FieldCell>;
  /** 가운데 붉은 깃발(보스전은 없음) */
  flag: FieldCell | null;
  /** 둘레 성벽 펜스(공방전) */
  fence: boolean;
  /** 공격 편이 들어오는 쪽(화면 기준) */
  attackFrom: 'bottom' | 'top';
}

/**
 * 전장 종류.
 * - boss: 수비 편에 야수(괴수)가 있다 → 가운데 대형 1기 + 둘레 원형 포위.
 * - siege: 거점·영지 공방전(침공 방어, 거점 함락) → 전장 둘레에 사각 성벽 펜스.
 * - field: 그 밖의 칸 점령전.
 */
export function fieldModeOf(report: Pick<BattleReport, 'defense' | 'capitalCaptured'>, groups: readonly Pick<ReplayGroup, 'beast' | 'side'>[]): FieldMode {
  if (groups.some((g) => g.beast && g.side === 'defender')) return 'boss';
  if (report.defense || report.capitalCaptured) return 'siege';
  return 'field';
}

/** 배치에 필요한 부대 정보(리플레이 부대·전투 계산 부대 공통) */
export type LayoutGroup = Pick<ReplayGroup, 'key' | 'side' | 'lane' | 'beast'>;

/** 가운데 깃발을 둘러싼 8칸(중앙 밀집). 아래(공격이 들어오는 쪽)부터 채운다. */
const CENTER_CLUSTER: readonly [number, number][] = [
  [4, 5],
  [3, 5],
  [5, 5],
  [3, 4],
  [5, 4],
  [4, 3],
  [3, 3],
  [5, 3],
];

/** 5×5 사각(2..6)의 둘레 16칸. 아래 변 가운데부터 양옆으로, 그다음 옆 변, 마지막에 위 변. */
const SQUARE_RING: readonly [number, number][] = [
  [4, 6],
  [3, 6],
  [5, 6],
  [2, 6],
  [6, 6],
  [2, 5],
  [6, 5],
  [2, 4],
  [6, 4],
  [2, 3],
  [6, 3],
  [2, 2],
  [6, 2],
  [3, 2],
  [5, 2],
  [4, 2],
];

/** 입구 쪽 띠의 열 순서: 가운데부터 한 칸씩 띄워 바깥으로, 그다음 사이 칸 */
const BAND_COLS = [4, 2, 6, 0, 8, 3, 5, 1, 7];

function flipRow(row: number, flip: boolean): number {
  return flip ? FIELD_ROWS - 1 - row : row;
}

/** 수비 편: 근접(앞열)은 사각 둘레, 원거리·병기(뒷열)는 가운데 밀집. 한쪽이 차면 남은 자리로 넘친다. */
function centerFormation(groups: readonly LayoutGroup[], flip: boolean, out: Record<string, FieldCell>): void {
  const ring = [...SQUARE_RING];
  const cluster = [...CENTER_CLUSTER];
  const take = (primary: [number, number][], secondary: [number, number][], i: number): [number, number] => {
    const slot = primary.shift() ?? secondary.shift();
    if (slot) return slot;
    // 24칸을 넘으면(아주 드묾) 바깥 칸을 차례로 쓴다.
    const k = i % (FIELD_COLS * 2);
    return [k % FIELD_COLS, k < FIELD_COLS ? 1 : 7];
  };
  const front = groups.filter((g) => g.lane === 'front');
  const back = groups.filter((g) => g.lane !== 'front');
  front.forEach((g, i) => {
    const [col, row] = take(ring, cluster, i);
    out[g.key] = { col, row: flipRow(row, flip), scale: 1 };
  });
  back.forEach((g, i) => {
    const [col, row] = take(cluster, ring, front.length + i);
    out[g.key] = { col, row: flipRow(row, flip), scale: 1 };
  });
}

/** 공격 편: 입구 쪽 두 줄(앞열 = 안쪽 줄, 뒷열 = 바깥 줄), 가운데 열부터 채운다. */
function entryBand(groups: readonly LayoutGroup[], fromBottom: boolean, out: Record<string, FieldCell>): void {
  const inner = fromBottom ? 7 : 1;
  const outer = fromBottom ? 8 : 0;
  const rows: Record<number, number[]> = { [inner]: [...BAND_COLS], [outer]: [...BAND_COLS] };
  const front = groups.filter((g) => g.lane === 'front');
  const back = groups.filter((g) => g.lane !== 'front');
  const put = (g: LayoutGroup, first: number, second: number, i: number) => {
    let row = first;
    let col = rows[first].shift();
    if (col === undefined) {
      row = second;
      col = rows[second].shift();
    }
    if (col === undefined) {
      row = first;
      col = BAND_COLS[i % BAND_COLS.length];
    }
    out[g.key] = { col, row, scale: 1 };
  };
  front.forEach((g, i) => put(g, inner, outer, i));
  back.forEach((g, i) => put(g, outer, inner, front.length + i));
}

/** 보스전: 첫 야수가 가운데 3×3, 다른 수비 부대는 사각 둘레, 공격 편은 반지름 3칸 원으로 포위한다. */
function bossFormation(groups: readonly LayoutGroup[], fromBottom: boolean, out: Record<string, FieldCell>): void {
  const defenders = groups.filter((g) => g.side === 'defender');
  const attackers = groups.filter((g) => g.side === 'attacker');
  const ring = [...SQUARE_RING];
  let bossPlaced = false;
  for (const g of defenders) {
    if (g.beast && !bossPlaced) {
      out[g.key] = { col: FIELD_CENTER.col, row: FIELD_CENTER.row, scale: 3 };
      bossPlaced = true;
      continue;
    }
    const [col, row] = ring.shift() ?? [FIELD_CENTER.col, 1];
    out[g.key] = { col, row: flipRow(row, !fromBottom), scale: 1 };
  }
  // 공격 편: 가운데에서 3칸 떨어진 둘레 칸(정수 칸)을 고르게 나눠 포위한다. 입구 쪽 가운데부터.
  const around = bossRing(fromBottom);
  const n = attackers.length;
  attackers.forEach((g, i) => {
    const [col, row] = around[Math.floor((i * around.length) / Math.max(1, n)) % around.length];
    out[g.key] = { col, row, scale: 1 };
  });
}

/** 가운데에서 체비쇼프 거리 3인 24칸을 입구 쪽 가운데부터 시계 방향으로. */
function bossRing(fromBottom: boolean): [number, number][] {
  const cells: [number, number][] = [];
  const c = FIELD_CENTER.col;
  const r = FIELD_CENTER.row;
  for (let row = r - 3; row <= r + 3; row += 1) {
    for (let col = c - 3; col <= c + 3; col += 1) {
      if (Math.max(Math.abs(col - c), Math.abs(row - r)) === 3) cells.push([col, row]);
    }
  }
  const startAngle = fromBottom ? Math.PI / 2 : -Math.PI / 2;
  const angleOf = ([col, row]: [number, number]) => {
    let a = Math.atan2(row - r, col - c) - startAngle;
    while (a < 0) a += Math.PI * 2;
    return a;
  };
  return cells.sort((x, y) => angleOf(x) - angleOf(y));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * 타임라인 부대 → 전장 칸.
 * 플레이어 편(`leftSide`)은 늘 화면 아래쪽이다: 플레이어가 공격하면 아래 입구로 들어오고,
 * 방어하면 가운데를 지키고 적이 위 입구로 들어온다.
 */
export function layoutField(
  timeline: { groups: readonly LayoutGroup[]; leftSide: ReplayTimeline['leftSide'] },
  mode: FieldMode,
): FieldLayout {
  const attackFrom: 'bottom' | 'top' = timeline.leftSide === 'attacker' ? 'bottom' : 'top';
  const fromBottom = attackFrom === 'bottom';
  const cells: Record<string, FieldCell> = {};
  if (mode === 'boss') {
    bossFormation(timeline.groups, fromBottom, cells);
  } else {
    const defenders = timeline.groups.filter((g) => g.side === 'defender');
    const attackers = timeline.groups.filter((g) => g.side === 'attacker');
    // 수비 진형은 공격이 들어오는 쪽으로 앞열(둘레 아래 변)을 돌린다.
    centerFormation(defenders, !fromBottom, cells);
    entryBand(attackers, fromBottom, cells);
  }
  return {
    mode,
    cells,
    flag: mode === 'boss' ? null : { col: FIELD_CENTER.col, row: FIELD_CENTER.row, scale: 1 },
    fence: mode === 'siege',
    attackFrom,
  };
}

/** 칸 좌표 → 전장(격자) 안 % 좌표(칸 가운데). */
export function cellPercent(cell: Pick<FieldCell, 'col' | 'row'>): { x: number; y: number } {
  return {
    x: round3(((cell.col + 0.5) / FIELD_COLS) * 100),
    y: round3(((cell.row + 0.5) / FIELD_ROWS) * 100),
  };
}

/**
 * 걸음(advance) 만큼 목표 쪽으로 다가간 칸. 한 걸음 = `stepCells` 칸, 목표를 지나치지 않는다
 * (목표와 `gap` 칸 거리는 남긴다. 3×3 보스를 둘러쌀 때는 2칸).
 */
export function advancedCell(from: FieldCell, toward: { col: number; row: number }, steps: number, stepCells = 0.6, gap = 1): FieldCell {
  const dx = toward.col - from.col;
  const dy = toward.row - from.row;
  const dist = Math.hypot(dx, dy);
  if (steps <= 0 || dist <= 1e-6) return { ...from };
  const move = Math.min(steps * stepCells, Math.max(0, dist - gap));
  return { col: round3(from.col + (dx / dist) * move), row: round3(from.row + (dy / dist) * move), scale: from.scale };
}

/**
 * 부대 하나가 다가갈 칸. 보스전은 가운데(원형 포위가 조여든다),
 * 그 밖에는 제 열을 그대로 두고 맞은편 진형의 평균 줄까지 곧게 나아간다(옆 부대와 겹치지 않게).
 */
export function advanceTarget(layout: FieldLayout, cell: FieldCell, sideGoal: { col: number; row: number }): { col: number; row: number } {
  if (layout.mode === 'boss') return { ...FIELD_CENTER };
  return { col: cell.col, row: sideGoal.row };
}

/** 한 편이 다가갈 목표: 맞은편 부대들의 시작 칸 평균(없으면 가운데). */
export function sideTarget(layout: FieldLayout, groups: readonly Pick<ReplayGroup, 'key' | 'side'>[], side: ReplaySide): { col: number; row: number } {
  const foes = groups.filter((g) => g.side !== side).map((g) => layout.cells[g.key]).filter(Boolean);
  if (foes.length === 0) return { ...FIELD_CENTER };
  return {
    col: round3(foes.reduce((s, c) => s + c.col, 0) / foes.length),
    row: round3(foes.reduce((s, c) => s + c.row, 0) / foes.length),
  };
}

// ── 통계 ────────────────────────────────────────────────────────────────

export type SoldierIcon = 'alive' | 'dead';

/**
 * 부대 병사 아이콘 줄(최대 9칸). 9명 이하면 1명 = 1칸, 넘으면 1칸이 여러 명을 나타낸다.
 * 앞에서부터 생존(alive), 뒤가 전사(dead, 회색). 한 명이라도 살아 있으면 생존 칸이 1칸 이상,
 * 한 명이라도 죽었으면 전사 칸이 1칸 이상이다.
 */
export function soldierIcons(count: number, alive: number, slots = STAT_ICON_SLOTS): SoldierIcon[] {
  const total = Math.max(0, Math.floor(count));
  if (total === 0 || slots <= 0) return [];
  const live = Math.max(0, Math.min(total, Math.floor(alive)));
  const n = Math.min(slots, total);
  let liveIcons: number;
  if (total <= slots) liveIcons = live;
  else {
    liveIcons = Math.round((live / total) * n);
    if (live > 0) liveIcons = Math.max(1, liveIcons);
    if (live < total) liveIcons = Math.min(n - 1, liveIcons);
  }
  return Array.from({ length: n }, (_, i) => (i < liveIcons ? 'alive' : 'dead'));
}

/** 아이콘 1칸이 나타내는 병사 수(9명 이하면 1). */
export function soldiersPerIcon(count: number, slots = STAT_ICON_SLOTS): number {
  return count <= slots ? 1 : Math.ceil(count / slots);
}

/** ms → `h:mm:ss` (예: 140000 → `0:02:20`). */
export function formatBattleClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** 하단 컨트롤 바 가운데 줄: `왼쪽 생존 | 남은 시간 (배속) | 오른쪽 생존`. */
export function scoreLine(leftAlive: number, remainingMs: number, speed: number, rightAlive: number): string {
  return `${leftAlive} | ${formatBattleClock(remainingMs)} (${speed}x) | ${rightAlive}`;
}

export interface GroupStats {
  key: string;
  side: ReplaySide;
  left: boolean;
  unitId: string;
  soldierId: string;
  count: number;
  alive: number;
  /** 가한 피해 합 */
  dealt: number;
  /** 받은 피해 합 */
  taken: number;
  /** 회복한 양(자기 부대가 건 회복) */
  healed: number;
  /** 처치 수 */
  kills: number;
  icons: SoldierIcon[];
}

export interface SideStats {
  units: number;
  alive: number;
  losses: number;
  dealt: number;
  healed: number;
  kills: number;
}

export interface BattleStats {
  left: SideStats;
  right: SideStats;
  groups: GroupStats[];
  /** 전투 소요 시간(1× 재생 ms) */
  durationMs: number;
  rounds: number;
}

const DAMAGE_KINDS = new Set(['melee', 'ranged', 'skill']);

/** 타임라인 → 전투 통계(총합 + 부대별 9칸 아이콘). 생존 수는 마지막 상태(= 리포트)와 같다. */
export function battleStats(timeline: Pick<ReplayTimeline, 'groups' | 'events' | 'final' | 'duration' | 'lastRound'>): BattleStats {
  const byKey = new Map<string, GroupStats>();
  for (const g of timeline.groups) {
    const alive = timeline.final[g.key]?.alive ?? 0;
    byKey.set(g.key, {
      key: g.key,
      side: g.side,
      left: g.left,
      unitId: g.unitId,
      soldierId: g.soldierId,
      count: g.count,
      alive,
      dealt: 0,
      taken: 0,
      healed: 0,
      kills: 0,
      icons: soldierIcons(g.count, alive),
    });
  }
  for (const e of timeline.events) {
    if (DAMAGE_KINDS.has(e.kind) && e.amount > 0) {
      const actor = e.actor ? byKey.get(e.actor) : undefined;
      const target = e.target ? byKey.get(e.target) : undefined;
      if (actor) {
        actor.dealt += e.amount;
        actor.kills += e.kills;
      }
      if (target) target.taken += e.amount;
    } else if (e.kind === 'heal' && e.amount > 0) {
      const actor = e.actor ? byKey.get(e.actor) : undefined;
      if (actor) actor.healed += e.amount;
    }
  }
  const groups = [...byKey.values()];
  const side = (left: boolean): SideStats => {
    const list = groups.filter((g) => g.left === left);
    const units = list.reduce((s, g) => s + g.count, 0);
    const alive = list.reduce((s, g) => s + g.alive, 0);
    return {
      units,
      alive,
      losses: units - alive,
      dealt: list.reduce((s, g) => s + g.dealt, 0),
      healed: list.reduce((s, g) => s + g.healed, 0),
      kills: list.reduce((s, g) => s + g.kills, 0),
    };
  };
  return { left: side(true), right: side(false), groups, durationMs: timeline.duration, rounds: timeline.lastRound };
}
