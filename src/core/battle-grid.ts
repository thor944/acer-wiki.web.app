/**
 * 칸 전장(9×9) — 전투 계산이 쓰는 칸 위치·거리·이동(순수 함수).
 *
 * - 부대(같은 편·병종·슬롯의 병사 묶음) 하나가 칸 하나를 차지한다. 가운데 보스 짐승은 3×3칸.
 * - 거리는 칸 수(맨해튼, battle.json design.gridMovement.metric): 위아래·옆으로 붙은 칸이 1칸, 대각선은 2칸.
 *   몸집이 큰 부대는 가장 가까운 칸끼리 잰다.
 * - 기본 공격은 같은 가로줄·세로줄(앞뒤·양옆)에 있는 적만(battle.json gridMovement.attackLine = "orthogonal").
 *   스킬·버프·회복·범위 피해는 줄 제한 없이 스킬 특성(대상 수·칸 수 거리)대로 고른다.
 *   대각선·비스듬한 자리의 적은 사거리 안이어도 못 친다. 큰 몸집은 차지한 줄 어디든 맞으면 된다.
 * - 이동은 칸에서 칸으로만 한 칸씩, 이동 범위만큼. 다른 부대가 있는 칸은 지나가지도 멈추지도 못한다.
 *   칠 수 있는 칸(줄이 맞고 사거리 안)에 닿는 첫 칸에서 멈춘다(그보다 더 다가가지 않는다).
 * - 시작 칸은 리플레이 화면과 같은 배치표(battle-field.layoutField)를 쓴다. 화면 아래 = 공격 편.
 */
import { specs } from '../spec';
import { FIELD_COLS, FIELD_ROWS, layoutField, type FieldMode } from './battle-field';

/**
 * 원작 전장 장애물·벽 칸(_map_scene_grid id 1, management.json battlefield.scene).
 * point = 시작 칸(col,row), size = 가로×세로(가정). 장애물·벽 모두 이동·배치가 안 되는 차단 칸이다(HP 없음).
 */
export function sceneBlockedCells(): GridSpot[] {
  const scene = specs.management.battlefield.scene;
  const out: GridSpot[] = [];
  const seen = new Set<string>();
  const add = (col: number, row: number) => {
    const k = `${col},${row}`;
    if (seen.has(k) || col < 0 || row < 0 || col >= FIELD_COLS || row >= FIELD_ROWS) return;
    seen.add(k);
    out.push({ col, row, r: 0 });
  };
  for (const o of scene.obstacles) {
    for (let dx = 0; dx < o.size[0]; dx += 1) for (let dy = 0; dy < o.size[1]; dy += 1) add(o.point[0] + dx, o.point[1] + dy);
  }
  for (const [col, row] of scene.walls) add(col, row);
  return out;
}

export interface GridSpot {
  col: number;
  row: number;
  /** 가운데에서 가장자리까지 칸 수(1칸 = 0, 3×3 = 1) */
  r: number;
}

/**
 * 유닛 id → 부대 키. 같은 편·병종·슬롯의 유닛을 한 부대로 묶는다.
 * 접미사의 마지막 `-번호` 만 떼어 낸다(`0-3` → `0`, `g1-2` → `g1`, `guard-12-0` → `guard-12`).
 */
export function groupKeyOf(side: 'attacker' | 'defender', unitId: string): string {
  const hash = unitId.indexOf('#');
  const soldier = hash < 0 ? unitId : unitId.slice(0, hash);
  const suffix = hash < 0 ? '' : unitId.slice(hash + 1).replace(/-\d+$/, '');
  return `${side}:${soldier}#${suffix}`;
}

/** 두 칸(몸집 포함) 사이 칸 수. 붙어 있으면 1, 겹치면 0. */
export function gridGap(a: GridSpot, b: GridSpot): number {
  const dx = Math.max(0, Math.abs(a.col - b.col) - a.r - b.r);
  const dy = Math.max(0, Math.abs(a.row - b.row) - a.r - b.r);
  return dx + dy;
}

/** 같은 세로줄(열이 겹침)이나 가로줄(행이 겹침)에 있는가 — 앞뒤·양옆. */
export function inLine(a: GridSpot, b: GridSpot): boolean {
  return Math.abs(a.col - b.col) <= a.r + b.r || Math.abs(a.row - b.row) <= a.r + b.r;
}

/** 공격 거리: 줄이 맞으면 칸 수, 대각선·비스듬하면 칠 수 없다(Infinity). `lineOnly` 가 false 면 칸 수 그대로. */
export function attackGap(a: GridSpot, b: GridSpot, lineOnly = true): number {
  if (lineOnly && !inLine(a, b)) return Infinity;
  return gridGap(a, b);
}

/**
 * `spot` 에서 `foe` 를 칠 수 있는 칸까지 더 걸어야 하는 칸 수(막힌 칸은 무시한 어림값).
 * 0 이면 지금 칠 수 있다. 줄만 맞추면(옆으로 dx 칸) 세로로 dy-range 칸, 또는 그 반대 중 짧은 쪽.
 */
export function stepsToStrike(spot: GridSpot, foe: GridSpot, range: number, lineOnly = true): number {
  const dx = Math.max(0, Math.abs(spot.col - foe.col) - spot.r - foe.r);
  const dy = Math.max(0, Math.abs(spot.row - foe.row) - spot.r - foe.r);
  if (!lineOnly) return Math.max(0, dx + dy - range);
  return Math.min(dx + Math.max(0, dy - range), dy + Math.max(0, dx - range));
}

/** 몸집이 칸 안(가장자리 포함)에 들어가는가. */
export function insideField(spot: GridSpot): boolean {
  return spot.col - spot.r >= 0 && spot.row - spot.r >= 0 && spot.col + spot.r < FIELD_COLS && spot.row + spot.r < FIELD_ROWS;
}

function overlaps(a: GridSpot, b: GridSpot): boolean {
  return Math.abs(a.col - b.col) <= a.r + b.r && Math.abs(a.row - b.row) <= a.r + b.r;
}

const STEPS: readonly [number, number][] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

export interface GridMove {
  /** 지나간 칸(출발 칸 제외, 도착 칸 포함). 비어 있으면 움직이지 않는다. */
  path: { col: number; row: number }[];
}

/**
 * 한 번의 이동: `from` 에서 최대 `moveRange` 칸(한 칸씩, 위아래·옆), 막힌 칸(`blocked`)은 못 지난다.
 * 1) 칠 수 있는 칸(줄이 맞고 사거리 `range` 안)이 있으면 가장 적게 걸어서 닿는 칸에서 멈춘다
 *    (같은 걸음이면 적과 더 먼 칸 — 원거리는 뒤에 남는다).
 * 2) 없으면 칠 수 있는 칸까지 남은 걸음(stepsToStrike)이 가장 짧아지는 칸으로 간다(같으면 덜 걷는 칸).
 * 남은 걸음이 줄지 않으면 움직이지 않는다. 같은 조건이면 위→아래→왼→오 순서로 정한다(결정적).
 */
export function planMove(
  from: GridSpot,
  foes: readonly GridSpot[],
  blocked: readonly GridSpot[],
  moveRange: number,
  range: number,
  lineOnly = true,
): GridMove {
  if (foes.length === 0 || moveRange <= 0) return { path: [] };
  const need = (spot: GridSpot) => foes.reduce((m, f) => Math.min(m, stepsToStrike(spot, f, range, lineOnly)), Infinity);
  const gap = (spot: GridSpot) => foes.reduce((m, f) => Math.min(m, attackGap(spot, f, lineOnly)), Infinity);
  const startNeed = need(from);
  if (startNeed === 0) return { path: [] };
  const key = (c: number, r: number) => r * FIELD_COLS + c;
  const prev = new Map<number, number | null>([[key(from.col, from.row), null]]);
  let frontier: GridSpot[] = [from];
  let best = null as { spot: GridSpot; need: number; gap: number; steps: number } | null;
  for (let step = 1; step <= moveRange && frontier.length > 0; step += 1) {
    const next: GridSpot[] = [];
    for (const cur of frontier) {
      for (const [dc, dr] of STEPS) {
        const spot = { col: cur.col + dc, row: cur.row + dr, r: from.r };
        const k = key(spot.col, spot.row);
        if (prev.has(k) || !insideField(spot)) continue;
        if (blocked.some((b) => overlaps(spot, b)) || foes.some((f) => overlaps(spot, f))) continue;
        prev.set(k, key(cur.col, cur.row));
        next.push(spot);
        const n = need(spot);
        // 칠 수 있는 칸: 같은 걸음이면 적과 더 먼 칸. 아직 못 치는 칸: 남은 걸음이 더 짧은 칸.
        const better =
          !best ||
          (n === 0 && best.need > 0) ||
          (n === 0 && best.need === 0 && best.steps === step && gap(spot) > best.gap) ||
          (n > 0 && best.need > 0 && n < best.need);
        if (better) best = { spot, need: n, gap: n === 0 ? gap(spot) : Infinity, steps: step };
      }
    }
    // 칠 수 있는 칸을 찾았으면 더 걷지 않는다.
    if (best && best.need === 0) break;
    frontier = next;
  }
  if (!best || best.need >= startNeed) return { path: [] };
  const path: { col: number; row: number }[] = [];
  let k: number | null | undefined = key(best.spot.col, best.spot.row);
  const startKey = key(from.col, from.row);
  while (k !== null && k !== undefined && k !== startKey) {
    path.unshift({ col: k % FIELD_COLS, row: Math.floor(k / FIELD_COLS) });
    k = prev.get(k);
  }
  return { path };
}

export interface GridSquadInput {
  key: string;
  side: 'attacker' | 'defender';
  /** 원거리(사거리 2 이상)면 뒷열 */
  ranged: boolean;
  beast: boolean;
  /** 정해진 시작 칸(원작 landAttr 좌표). 있으면 배치표보다 먼저 그 칸에 둔다. */
  cell?: GridSpot;
}

/**
 * 부대 시작 칸. 화면 아래 = 공격 편(방어 전투는 리플레이에서 위아래를 뒤집어 보여 준다 — 거리는 같다).
 * 수비 편에 짐승이 있으면 보스전 배치(첫 짐승이 가운데 3×3).
 */
export function startSpots(squads: readonly GridSquadInput[], obstacles: readonly GridSpot[] = []): Record<string, GridSpot> {
  // 원작 좌표로 둔 수비 편은 3×3 보스가 있을 때만 포위(boss) 배치, 아니면 공격 편이 입구로 들어온다(field).
  const fixed = squads.filter((s) => s.cell);
  const bossFixed = fixed.some((s) => s.side === 'defender' && s.beast && (s.cell?.r ?? 0) > 0);
  const looseBeast = squads.some((s) => s.beast && s.side === 'defender' && !s.cell);
  const mode: FieldMode = bossFixed || looseBeast ? 'boss' : 'field';
  const layout = layoutField(
    {
      leftSide: 'attacker',
      groups: squads.map((s) => ({ key: s.key, side: s.side, lane: s.ranged ? 'back' : 'front', beast: s.beast })),
    },
    mode,
  );
  const out: Record<string, GridSpot> = {};
  // 장애물·벽 칸은 처음부터 막혀 있다.
  const taken: GridSpot[] = [...obstacles];
  for (const s of fixed) {
    let spot: GridSpot = { ...(s.cell as GridSpot) };
    if (taken.some((t) => overlaps(t, spot))) spot = freeSpotNear(spot, taken) ?? spot;
    out[s.key] = spot;
    taken.push(spot);
  }
  for (const s of squads) {
    if (s.cell) continue;
    const cell = layout.cells[s.key] ?? { col: 4, row: 4, scale: 1 };
    let spot: GridSpot = { col: Math.round(cell.col), row: Math.round(cell.row), r: cell.scale > 1 ? 1 : 0 };
    // 자리가 겹치면(부대가 아주 많을 때) 가까운 빈칸으로 옮긴다.
    if (taken.some((t) => overlaps(t, spot))) spot = freeSpotNear(spot, taken) ?? spot;
    out[s.key] = spot;
    taken.push(spot);
  }
  return out;
}

function freeSpotNear(spot: GridSpot, taken: readonly GridSpot[]): GridSpot | null {
  for (let d = 1; d < FIELD_COLS + FIELD_ROWS; d += 1) {
    for (let dr = -d; dr <= d; dr += 1) {
      for (let dc = -d; dc <= d; dc += 1) {
        if (Math.abs(dc) + Math.abs(dr) !== d) continue;
        const c = { col: spot.col + dc, row: spot.row + dr, r: spot.r };
        if (insideField(c) && !taken.some((t) => overlaps(t, c))) return c;
      }
    }
  }
  return null;
}
