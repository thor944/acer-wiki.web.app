/**
 * 지도 위 행군 모션의 순수 계산(위치·방향·걸음·점선 흐름·먼지·배지).
 *
 * DOM·Canvas 를 쓰지 않는다. 렌더러(`march-layer.ts`)와 UI 의 애니메이션 루프가 이 값만 받아 그린다.
 * 모든 함수는 같은 입력에 같은 값을 돌려준다(무작위 없음) — 프레임마다 다시 불러도 떨리지 않는다.
 */

export interface MarchPoint {
  x: number;
  y: number;
}

export interface MarchPose {
  x: number;
  y: number;
  /** 지금 구간의 진행 방향(칸 좌표 차이, 정규화 안 함) */
  dx: number;
  dy: number;
  /** 스프라이트 좌우: 1 = 오른쪽(원본 그림 방향), -1 = 좌우 반전 */
  facing: 1 | -1;
  /** 전체 경로 진행률 0..1 */
  progress: number;
  /** 지금 걷는 구간 번호(points[segment] → points[segment+1]) */
  segment: number;
  /** 출발 전이거나 도착했으면 false(제자리) */
  moving: boolean;
}

/** 아직 출정 병력이 없을 때 그리는 기본 보병(병종 표 첫 줄 = 장창병). */
export const DEFAULT_MARCH_SOLDIER = 'long_spear';

/** 행군 모습의 기본 수치. 모두 화면 칸 크기(scale)에 곱해 쓴다. */
export const MARCH_GAIT = {
  /** 한 걸음 주기(ms) */
  stepMs: 520,
  /** 바운스 높이(칸 비율) */
  bob: 0.06,
  /** 좌우로 흔들리는 최대 각(라디안) */
  rock: 0.07,
  /** 점선이 흐르는 속도(px/s) */
  dashSpeed: 28,
} as const;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** dx 의 부호로 좌우를 정한다. 세로로만 움직이면(|dx| 아주 작음) 앞서 보던 쪽을 유지한다. */
export function marchFacing(dx: number, previous: 1 | -1 = 1): 1 | -1 {
  if (dx > 1e-6) return 1;
  if (dx < -1e-6) return -1;
  return previous;
}

/**
 * 시각 `now` 에 행군이 있을 위치와 방향.
 *
 * - `times[i]` 는 `points[i]` 에 닿는 시각(초). 길이가 다르거나 없으면 `fallbackPos` 를 쓰고 방향만 경로에서 고른다.
 * - 세로 구간에서는 직전 가로 이동 방향을 유지해 스프라이트가 깜빡이며 뒤집히지 않게 한다.
 */
export function marchPose(
  points: readonly MarchPoint[],
  times: readonly number[] | undefined,
  now: number,
  fallbackPos?: MarchPoint,
): MarchPose {
  if (points.length === 0) {
    const p = fallbackPos ?? { x: 0, y: 0 };
    return { x: p.x, y: p.y, dx: 0, dy: 0, facing: 1, progress: 0, segment: 0, moving: false };
  }
  if (points.length === 1) {
    return { x: points[0].x, y: points[0].y, dx: 0, dy: 0, facing: 1, progress: 1, segment: 0, moving: false };
  }
  const last = points.length - 1;
  let segment = 0;
  let f = 0;
  let x: number;
  let y: number;
  let progress: number;
  let moving = true;
  if (times && times.length === points.length) {
    const start = times[0];
    const end = times[last];
    progress = end > start ? clamp01((now - start) / (end - start)) : 1;
    if (now <= start) {
      segment = 0;
      f = 0;
      moving = false;
    } else if (now >= end) {
      segment = last - 1;
      f = 1;
      moving = false;
    } else {
      while (segment < last - 1 && now > times[segment + 1]) segment += 1;
      const span = Math.max(1e-6, times[segment + 1] - times[segment]);
      f = clamp01((now - times[segment]) / span);
    }
    const a = points[segment];
    const b = points[segment + 1];
    x = a.x + (b.x - a.x) * f;
    y = a.y + (b.y - a.y) * f;
  } else {
    // 시각표가 없으면 주어진 위치에서 가장 가까운 구간을 찾는다.
    const p = fallbackPos ?? points[0];
    x = p.x;
    y = p.y;
    let best = Infinity;
    for (let i = 0; i < last; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const len2 = vx * vx + vy * vy;
      const t = len2 > 0 ? clamp01(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2) : 0;
      const ex = a.x + vx * t - p.x;
      const ey = a.y + vy * t - p.y;
      const d = ex * ex + ey * ey;
      if (d < best - 1e-9) {
        best = d;
        segment = i;
        f = t;
      }
    }
    progress = clamp01((segment + f) / last);
    moving = progress > 0 && progress < 1;
  }
  const a = points[segment];
  const b = points[segment + 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // 세로 구간이면 앞쪽 구간들 중 마지막 가로 이동 방향을 따른다(없으면 뒤쪽 첫 가로 이동, 그것도 없으면 오른쪽).
  let facing: 1 | -1 = 1;
  let found = false;
  for (let i = segment; i >= 0 && !found; i -= 1) {
    const ddx = points[i + 1].x - points[i].x;
    if (Math.abs(ddx) > 1e-6) {
      facing = marchFacing(ddx);
      found = true;
    }
  }
  for (let i = segment + 1; i < last && !found; i += 1) {
    const ddx = points[i + 1].x - points[i].x;
    if (Math.abs(ddx) > 1e-6) {
      facing = marchFacing(ddx);
      found = true;
    }
  }
  return { x, y, dx, dy, facing, progress, segment, moving };
}

export interface MarchGait {
  /** 위로 뜨는 양(칸 비율, 0 이하 — 화면 y 에 더한다) */
  bob: number;
  /** 기울기(라디안) */
  rock: number;
  /** 0..1 걸음 위상 */
  phase: number;
  /** 그림자 가로 배율(뜨면 살짝 작아진다) */
  shadow: number;
}

/**
 * 걷는 모습. `seed` 로 부대마다 걸음 위상을 어긋나게 한다.
 * 멈춰 있거나(`moving=false`) 동작 줄이기(`reduced`)면 모두 0 이다.
 */
export function marchGait(timeMs: number, seed = 0, moving = true, reduced = false): MarchGait {
  if (!moving || reduced || !Number.isFinite(timeMs)) return { bob: 0, rock: 0, phase: 0, shadow: 1 };
  const offset = ((seed * 137) % 1000) / 1000;
  const phase = (((timeMs / MARCH_GAIT.stepMs + offset) % 1) + 1) % 1;
  const s = Math.sin(phase * Math.PI * 2);
  // 한 주기에 두 번 발을 딛는다: |sin| 이 0 일 때 땅, 1 일 때 가장 높다.
  const lift = Math.abs(s);
  return {
    bob: -lift * MARCH_GAIT.bob,
    rock: s * MARCH_GAIT.rock,
    phase,
    shadow: 1 - lift * 0.18,
  };
}

/**
 * 경로 점선이 진행 방향으로 흐르게 하는 `lineDashOffset`.
 * Canvas 는 offset 이 커지면 무늬가 경로 시작 쪽으로 밀리므로 음수로 줄여 간다. 결과는 (-period, 0] 안.
 */
export function marchDashOffset(timeMs: number, period: number, reduced = false): number {
  if (reduced || period <= 0 || !Number.isFinite(timeMs)) return 0;
  const shift = ((timeMs / 1000) * MARCH_GAIT.dashSpeed) % period;
  return shift === 0 ? 0 : -shift;
}

export interface DustPuff {
  /** 발밑 기준 오프셋(칸 비율). x 는 진행 반대쪽(뒤)으로 음수/양수. */
  dx: number;
  dy: number;
  /** 반지름(칸 비율) */
  r: number;
  alpha: number;
}

/**
 * 발 뒤쪽에 이는 먼지. 퍼프마다 수명 위상이 어긋나 뒤로 밀리며 커지고 옅어진다.
 * `facing` 의 반대쪽으로 흩어진다. 동작 줄이기·정지 중이면 빈 배열.
 */
export function marchDust(timeMs: number, facing: 1 | -1, count = 3, moving = true, reduced = false): DustPuff[] {
  if (!moving || reduced || count <= 0 || !Number.isFinite(timeMs)) return [];
  const life = 900;
  const puffs: DustPuff[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = ((((timeMs + (i * life) / count) % life) + life) % life) / life; // 0..1
    puffs.push({
      dx: -facing * (0.12 + t * 0.26),
      dy: -t * 0.08 + (i % 2 === 0 ? 0.01 : -0.01),
      r: 0.035 + t * 0.06,
      alpha: 0.35 * (1 - t),
    });
  }
  return puffs;
}

/** 출정 병력 중 머릿수가 가장 많은 병종(같으면 앞쪽). 없으면 기본 보병. */
export function representativeSoldier(
  troops: readonly { soldierId: string; count: number }[] | undefined,
  fallback: string = DEFAULT_MARCH_SOLDIER,
): string {
  let best: { soldierId: string; count: number } | null = null;
  for (const t of troops ?? []) {
    if (t.count > 0 && (!best || t.count > best.count)) best = t;
  }
  return best?.soldierId ?? fallback;
}

/** 남은 시간(초)을 `m:ss` / `h:mm:ss` 로. */
export function formatRemain(seconds: number): string {
  const s = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** 부대 규모를 짧게(1,234 → 1.2k). */
export function formatTroops(count: number): string {
  const n = Math.max(0, Math.round(count));
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

/** 스프라이트 옆 배지 글자: 남은 시간 · 병력(병력이 없으면 시간만). */
export function marchBadgeText(remainSec: number | undefined, troops: number | undefined, label?: string): string {
  const parts: string[] = [];
  if (label) parts.push(label);
  if (remainSec !== undefined) parts.push(formatRemain(remainSec));
  if (troops !== undefined && troops > 0) parts.push(formatTroops(troops));
  return parts.join(' · ');
}

/**
 * 틱 사이를 메우는 화면용 게임 시각.
 * 게임 시계는 1초마다 `speed` 초씩 뛰므로, 마지막 틱 뒤 흐른 실시간 비율만큼 미리 당겨 부드럽게 움직인다(최대 1틱).
 */
export function interpolatedNow(gameNow: number, sinceTickMs: number, speed: number, tickMs = 1000): number {
  if (!Number.isFinite(sinceTickMs) || sinceTickMs <= 0 || speed <= 0 || tickMs <= 0) return gameNow;
  return gameNow + Math.min(1, sinceTickMs / tickMs) * speed;
}

/**
 * 경로 끝 화살촉(목적지 쪽). `from` → `to` 방향으로 `to` 에 끝이 닿는 삼각형 세 점(화면 좌표).
 * 두 점이 겹치면 null.
 */
export function marchArrowHead(
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: number,
): { tip: { x: number; y: number }; left: { x: number; y: number }; right: { x: number; y: number } } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6 || size <= 0) return null;
  const ux = dx / len;
  const uy = dy / len;
  const back = { x: to.x - ux * size, y: to.y - uy * size };
  const half = size * 0.6;
  return {
    tip: { x: to.x, y: to.y },
    left: { x: back.x - uy * half, y: back.y + ux * half },
    right: { x: back.x + uy * half, y: back.y - ux * half },
  };
}
