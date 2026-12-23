/**
 * 월드맵 전투 표현: 공격·점령 행군의 도착 칸에서 칼과 도끼가 맞부딪치기를 되풀이한다(참고 영상 기준 한 번 ≈0.5초).
 *
 * - 칼(오른쪽 아래 손잡이)과 도끼(왼쪽 아래 손잡이)가 벌어졌다가 가운데로 휘둘러 X 자로 엇갈린다.
 * - 엇갈리는 순간 노란 불꽃 조각이 튀고, 초록 휘두름 자국이 잠깐 남는다.
 * - `clashPose(timeMs)` 는 순수 계산(테스트용), `drawClash` 는 캔버스 그리기.
 */
import { drawPixelArt, parsePixelArt, type PixelArt } from '../skins/assets/pixel';

export const CLASH_CYCLE_MS = 520;
/** 벌어졌을 때 / 맞부딪쳤을 때 기울기(도). 칼은 +, 도끼는 −(좌우 대칭). */
export const CLASH_OPEN_DEG = 32;
export const CLASH_HIT_DEG = -24;

const PHASE = { swing: 0.34, hold: 0.62 } as const;

export interface ClashPose {
  /** 칼 각(도, +는 시계 방향). 도끼는 −sword. */
  sword: number;
  /** 불꽃 세기 0..1 */
  spark: number;
}

function cycleT(timeMs: number): number {
  const t = (timeMs % CLASH_CYCLE_MS) / CLASH_CYCLE_MS;
  return t < 0 ? t + 1 : t;
}

export function clashPose(timeMs: number): ClashPose {
  const t = cycleT(timeMs);
  const span = CLASH_HIT_DEG - CLASH_OPEN_DEG;
  if (t < PHASE.swing) {
    const f = t / PHASE.swing;
    return { sword: CLASH_OPEN_DEG + span * f * f, spark: 0 };
  }
  if (t < PHASE.hold) return { sword: CLASH_HIT_DEG, spark: 1 - (t - PHASE.swing) / (PHASE.hold - PHASE.swing) };
  const f = (t - PHASE.hold) / (1 - PHASE.hold);
  return { sword: CLASH_HIT_DEG - span * (f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2), spark: 0 };
}

/** 칼(7×15): 흰 날 + 나무 코등이 + 손잡이. 아래 가운데가 축. */
export const SWORD_ROWS = [
  '...k...',
  '..kwk..',
  '..kwk..',
  '..kwlk.',
  '..kwlk.',
  '..kwlk.',
  '..kwlk.',
  '..kwlk.',
  '..kwlk.',
  'kkkkkkk',
  'kBBBBBk',
  'kkkNkkk',
  '..kNk..',
  '..kNk..',
  '..kkk..',
] as const;

/** 도끼(7×15): 회색 도끼머리(왼쪽) + 긴 자루. 아래 가운데가 축. */
export const AXE_ROWS = [
  '.kkk...',
  'kssskk.',
  'ksssiNk',
  'ksssiNk',
  'kssskNk',
  '.kkk.Nk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kNk',
  '....kkk',
] as const;

const COLORS = { k: '#2b2020', w: '#fbf7ea', l: '#d9d3c2', B: '#c98a42', N: '#8a5a34', s: '#cfd6da', i: '#8d999f' };
export const SWORD_ART: PixelArt = parsePixelArt(SWORD_ROWS, COLORS);
export const AXE_ART: PixelArt = parsePixelArt(AXE_ROWS, COLORS);

/** (cx, cy) = 칸 가운데, size = 무기 길이(px). */
export function drawClash(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, timeMs: number): void {
  const pose = clashPose(timeMs);
  const u = size / SWORD_ART.height;
  const pivotY = cy + size * 0.42;
  const spread = size * 0.3;
  const weapon = (art: PixelArt, px: number, deg: number) => {
    ctx.save();
    ctx.translate(px, pivotY);
    ctx.rotate((deg * Math.PI) / 180);
    drawPixelArt(ctx, art, -size / 2, -size + u, size);
    ctx.restore();
  };
  // 도끼: 왼쪽 아래에서 오른쪽으로 기울어 들어온다(칼과 좌우 대칭).
  weapon(AXE_ART, cx - spread, -pose.sword);
  weapon(SWORD_ART, cx + spread, pose.sword);
  if (pose.spark > 0) {
    const hitY = pivotY - size * 0.72;
    const r = Math.max(2, u * 1.8);
    ctx.save();
    ctx.globalAlpha = Math.min(1, 0.4 + pose.spark);
    ctx.fillStyle = '#ffe14a';
    const reach = size * (0.18 + (1 - pose.spark) * 0.22);
    for (const [dx, dy] of [
      [-1, -0.6],
      [1, -0.5],
      [-0.8, 0.5],
      [0.9, 0.6],
      [0, -1],
    ]) {
      ctx.fillRect(cx + dx * reach - r / 2, hitY + dy * reach - r / 2, r, r);
    }
    // 휘두름 자국(초록 호)
    ctx.globalAlpha = 0.7 * pose.spark;
    ctx.strokeStyle = '#7fe06a';
    ctx.lineWidth = Math.max(1, u);
    ctx.beginPath();
    ctx.arc(cx + spread, pivotY, size * 0.82, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.56);
    ctx.stroke();
    ctx.restore();
  }
}
