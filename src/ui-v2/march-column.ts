/**
 * 행군 대열(순수 계산): 선두(지휘 깃발) 뒤로 병사 투구가 몇 줄씩 늘어서 지나온 길을 따라 걷는다.
 *
 * 참고 영상: 성에서 목적지로 가는 점선 위를 투구 줄(한 줄 4~5명)이 걷고, 맨 앞에 장수가 선다.
 * 행군 1건 = 팀 1개라 대열은 팀당 1줄이다(병력 수와 상관없이).
 * 대열은 지나온 경로(꺾인 곳 포함)를 그대로 따라가며, 아직 출발 칸을 벗어나지 못한 줄은 그리지 않는다
 * (성문에서 줄이 하나씩 빠져나오는 모습).
 *
 * DOM·Canvas 를 쓰지 않는다. 같은 입력에 같은 값(무작위 없음).
 */

export interface ColumnPoint {
  x: number;
  y: number;
}

export interface ColumnSoldier {
  /** 칸 좌표(소수) */
  x: number;
  y: number;
  /** 몇 번째 줄(0 = 선두 바로 뒤) */
  row: number;
  /** 걸음 들썩임(px 비율 0 또는 1) — 줄마다 엇갈린다 */
  lift: 0 | 1;
}

export interface MarchColumn {
  /** 선두 위치(= 지금 위치) */
  head: ColumnPoint;
  /** 진행 방향(정규화, 멈췄으면 위쪽 0,-1) */
  dir: ColumnPoint;
  soldiers: ColumnSoldier[];
}

export const COLUMN = {
  /** 한 줄 인원(투구 수) */
  perRow: 5,
  /** 줄 수 범위: 팀 1개 = 1줄 */
  minRows: 1,
  maxRows: 1,
  /** 줄 하나가 나타내는 병력 */
  troopsPerRow: 25,
  /** 줄 간격(칸) */
  rowGap: 0.2,
  /** 투구 간격(칸, 줄 안 좌우) */
  colGap: 0.17,
  /** 선두와 첫 줄 사이(칸) */
  leadGap: 0.36,
  /** 한 걸음 주기(ms) */
  stepMs: 480,
} as const;

/** 병력 → 대열 줄 수(팀당 1줄). 병력 0 이면 줄 없음. */
export function columnRows(troops: number): number {
  if (!(troops > 0)) return 0;
  return Math.max(COLUMN.minRows, Math.min(COLUMN.maxRows, Math.ceil(troops / COLUMN.troopsPerRow)));
}

/**
 * `trail` 은 출발 칸 → … → 지금 위치 순서의 지나온 경로(칸 좌표). 마지막 점이 선두다.
 * 선두에서 경로를 거슬러 `dist` 만큼 간 점과 그 구간의 진행 방향을 돌려준다. 경로보다 길면 null.
 */
export function pointBehind(trail: readonly ColumnPoint[], dist: number): { p: ColumnPoint; dir: ColumnPoint } | null {
  let left = dist;
  for (let i = trail.length - 1; i > 0; i -= 1) {
    const a = trail[i - 1];
    const b = trail[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const dir = { x: dx / len, y: dy / len };
    if (left <= len) return { p: { x: b.x - dir.x * left, y: b.y - dir.y * left }, dir };
    left -= len;
  }
  return null;
}

/** 대열 전체. `ahead` 는 아직 갈 칸들(방향을 정하는 데만 쓴다). */
export function marchColumn(
  trail: readonly ColumnPoint[],
  ahead: readonly ColumnPoint[],
  troops: number,
  timeMs: number,
): MarchColumn {
  const head = trail[trail.length - 1] ?? ahead[0] ?? { x: 0, y: 0 };
  // 진행 방향: 다음 칸 쪽, 없으면 지나온 마지막 구간 방향.
  let dir: ColumnPoint = { x: 0, y: -1 };
  const next = ahead.find((p) => Math.hypot(p.x - head.x, p.y - head.y) > 1e-6);
  if (next) {
    const len = Math.hypot(next.x - head.x, next.y - head.y);
    dir = { x: (next.x - head.x) / len, y: (next.y - head.y) / len };
  } else {
    const back = pointBehind(trail, 1e-3);
    if (back) dir = back.dir;
  }
  const rows = columnRows(troops);
  const soldiers: ColumnSoldier[] = [];
  const step = Math.floor(timeMs / (COLUMN.stepMs / 2));
  for (let r = 0; r < rows; r += 1) {
    const at = pointBehind(trail, COLUMN.leadGap + r * COLUMN.rowGap);
    if (!at) break; // 아직 출발 칸 안(성문 안)
    // 줄은 그 자리 진행 방향에 수직으로 벌린다.
    const nx = -at.dir.y;
    const ny = at.dir.x;
    const lift: 0 | 1 = (step + r) % 2 === 0 ? 0 : 1;
    for (let c = 0; c < COLUMN.perRow; c += 1) {
      const off = (c - (COLUMN.perRow - 1) / 2) * COLUMN.colGap;
      soldiers.push({ x: at.p.x + nx * off, y: at.p.y + ny * off, row: r, lift });
    }
  }
  return { head, dir, soldiers };
}
