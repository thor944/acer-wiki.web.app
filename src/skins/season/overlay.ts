import type { Particle, ParticlePreset } from './particles';

/**
 * Canvas 위에 계절·날씨 파티클 오버레이를 그리는 레이어.
 * 맵 렌더러와 분리되어 있어(별도 캔버스) 날씨만 끄거나 강도를 낮출 수 있다.
 */

export interface WeatherDrawOptions {
  width: number;
  height: number;
  /** 계절 테마의 파티클 색 보정. 지정하면 눈·꽃잎 색을 이 값으로 바꾼다. */
  tint?: string | null;
  /** 0~1. 설정에서 날씨 효과를 약하게/끄기(0) 할 때 쓴다. */
  intensity?: number;
}

/** 파티클 하나를 그린다. 그린 파티클 수를 돌려준다. */
export function drawWeatherLayer(
  ctx: CanvasRenderingContext2D,
  particles: Particle[],
  preset: ParticlePreset | null,
  opts: WeatherDrawOptions,
): number {
  if (!preset || particles.length === 0) return 0;
  const intensity = Math.max(0, Math.min(1, opts.intensity ?? 1));
  if (intensity === 0) return 0;

  ctx.save();
  ctx.lineCap = 'round';
  let drawn = 0;
  for (const p of particles) {
    ctx.globalAlpha = p.alpha * intensity;
    if (preset.streak) {
      // 비·폭우·바람: 진행 방향으로 길게 그은 선
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const len = p.size * (p.kind === 'wind' ? 1.6 : 1);
      ctx.strokeStyle = preset.color;
      ctx.lineWidth = p.kind === 'wind' ? 1 : Math.max(1, p.size * 0.18);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - (p.vx / speed) * len, p.y - (p.vy / speed) * len);
      ctx.stroke();
    } else {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = opts.tint && (p.kind === 'snow' || p.kind === 'blossom') ? opts.tint : preset.color;
      if (p.kind === 'snow') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 낙엽·꽃잎: 작은 조각(길쭉한 사각형)
        ctx.beginPath();
        ctx.ellipse?.(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    drawn += 1;
  }
  ctx.restore();
  return drawn;
}

/** 기기 성능에 맞춘 파티클 예산. 아주 큰 화면에서도 프레임이 무너지지 않게 상한을 둔다. */
export function clampParticleBudget(count: number, max = 420): number {
  return Math.max(0, Math.min(max, Math.round(count)));
}
