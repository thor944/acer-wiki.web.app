/**
 * FPS 측정(M6 ⑤): 설정 > `FPS 표시`를 켜면 화면 구석에 초당 프레임·가장 느린 프레임·끊김 비율을 보여 준다.
 * 실기기(저사양 폰)에서 60fps 목표를 눈으로 확인하는 도구다. 순수 계산은 FpsMeter, 화면 붙이기는 App 이 한다.
 */

/** 60fps 한 프레임 예산(ms). 이보다 오래 걸린 프레임을 '끊김'으로 센다(여유 10%). */
export const FRAME_BUDGET_MS = (1000 / 60) * 1.1;

export interface FpsStats {
  /** 최근 프레임 평균 초당 프레임 */
  fps: number;
  /** 최근 가장 느린 프레임(ms) */
  worstMs: number;
  /** 예산(약 18ms)을 넘긴 프레임 비율(0~1) */
  slowRatio: number;
  frames: number;
}

export class FpsMeter {
  private last: number | null = null;
  private deltas: number[] = [];

  constructor(private readonly window = 120) {}

  /** requestAnimationFrame 콜백의 시각(ms)을 넣는다. */
  frame(now: number): void {
    if (this.last !== null) {
      const d = now - this.last;
      // 탭 전환·일시정지로 생긴 긴 공백(1초 이상)은 프레임으로 치지 않는다.
      if (d > 0 && d < 1000) {
        this.deltas.push(d);
        if (this.deltas.length > this.window) this.deltas.shift();
      }
    }
    this.last = now;
  }

  reset(): void {
    this.last = null;
    this.deltas = [];
  }

  stats(): FpsStats {
    const n = this.deltas.length;
    if (n === 0) return { fps: 0, worstMs: 0, slowRatio: 0, frames: 0 };
    const sum = this.deltas.reduce((a, b) => a + b, 0);
    return {
      fps: (1000 * n) / sum,
      worstMs: Math.max(...this.deltas),
      slowRatio: this.deltas.filter((d) => d > FRAME_BUDGET_MS).length / n,
      frames: n,
    };
  }
}

/** "58 fps · 최장 21ms · 끊김 3%" */
export function fpsText(s: FpsStats): string {
  if (s.frames === 0) return '측정 중…';
  return `${Math.round(s.fps)} fps · 최장 ${Math.round(s.worstMs)}ms · 끊김 ${Math.round(s.slowRatio * 100)}%`;
}
