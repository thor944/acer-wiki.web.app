import { mulberry32, type Rng } from '../../core/rng';
import type { WeatherId } from '../types';

/**
 * 날씨 파티클 모델(순수 계산).
 *
 * - 프리셋이 없는 날씨(clear)는 파티클이 0개다.
 * - `stepParticles` 는 배열을 제자리에서 갱신한다(프레임마다 새 배열을 만들지 않는다).
 * - 난수는 인자로 받은 rng 만 쓴다 → 같은 시드면 같은 화면이 재현된다(테스트·스크린샷 비교용).
 */

export type ParticleKind = 'rain' | 'storm' | 'snow' | 'leaf' | 'blossom' | 'wind';

export interface ParticlePreset {
  kind: ParticleKind;
  /** 400×800 기준 개수. 실제 화면 넓이에 비례해 늘어난다. */
  count: number;
  /** 낙하 속도 px/s [min,max] */
  speed: [number, number];
  /** 크기(px). streak 이면 선 길이 */
  size: [number, number];
  /** 기본 좌우 이동 px/s */
  drift: number;
  /** 좌우 흔들림 진폭(px) */
  sway: number;
  /** 회전 속도 rad/s */
  spin: number;
  color: string;
  alpha: [number, number];
  /** true 면 선(비·바람), false 면 점/조각 */
  streak: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  rot: number;
  spin: number;
  phase: number;
  kind: ParticleKind;
}

export const REFERENCE_VIEWPORT = { width: 400, height: 800 };
const TAU = Math.PI * 2;

export const WEATHER_PRESETS: Record<WeatherId, ParticlePreset | null> = {
  clear: null,
  rain: {
    kind: 'rain',
    count: 130,
    speed: [700, 1050],
    size: [9, 17],
    drift: 32,
    sway: 0,
    spin: 0,
    color: '#7FA9C9',
    alpha: [0.32, 0.6],
    streak: true,
  },
  storm: {
    kind: 'storm',
    count: 260,
    speed: [950, 1350],
    size: [15, 28],
    drift: 105,
    sway: 0,
    spin: 0,
    color: '#5F86A6',
    alpha: [0.42, 0.78],
    streak: true,
  },
  snow: {
    kind: 'snow',
    count: 100,
    speed: [38, 92],
    size: [1.4, 3.6],
    drift: 14,
    sway: 20,
    spin: 0.5,
    color: '#FFFFFF',
    alpha: [0.55, 0.95],
    streak: false,
  },
  leaves: {
    kind: 'leaf',
    count: 44,
    speed: [48, 112],
    size: [3.5, 7],
    drift: 30,
    sway: 26,
    spin: 2.2,
    color: '#C9772F',
    alpha: [0.5, 0.9],
    streak: false,
  },
  blossom: {
    kind: 'blossom',
    count: 50,
    speed: [28, 72],
    size: [2.6, 5.6],
    drift: 20,
    sway: 22,
    spin: 1.4,
    color: '#F2A7C3',
    alpha: [0.45, 0.85],
    streak: false,
  },
  wind: {
    kind: 'wind',
    count: 26,
    speed: [8, 26],
    size: [22, 48],
    drift: 150,
    sway: 0,
    spin: 0,
    color: '#D9C9A5',
    alpha: [0.14, 0.3],
    streak: true,
  },
};

export function presetFor(weather: WeatherId): ParticlePreset | null {
  return WEATHER_PRESETS[weather] ?? null;
}

/** 화면 크기에 맞춘 파티클 개수. 무대 넓이에 비례하되 상·하한을 둔다. */
export function particleCountFor(preset: ParticlePreset, viewport: { width: number; height: number }): number {
  const refArea = REFERENCE_VIEWPORT.width * REFERENCE_VIEWPORT.height;
  const area = Math.max(1, viewport.width * viewport.height);
  const scaled = Math.round((preset.count * area) / refArea);
  return Math.max(6, Math.min(preset.count * 3, scaled));
}

function rand(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

function spawn(preset: ParticlePreset, viewport: { width: number; height: number }, rng: Rng, atTop: boolean): Particle {
  return {
    x: rng() * viewport.width,
    y: atTop ? -rand(rng, preset.size[0], preset.size[1]) * 2 : rng() * viewport.height,
    vx: preset.streak ? preset.drift : rand(rng, -preset.drift, preset.drift),
    vy: rand(rng, preset.speed[0], preset.speed[1]),
    size: rand(rng, preset.size[0], preset.size[1]),
    alpha: rand(rng, preset.alpha[0], preset.alpha[1]),
    rot: rng() * TAU,
    spin: rand(rng, -preset.spin, preset.spin),
    phase: rng() * TAU,
    kind: preset.kind,
  };
}

export function createParticles(
  preset: ParticlePreset,
  viewport: { width: number; height: number },
  rng: Rng,
): Particle[] {
  const count = particleCountFor(preset, viewport);
  const out: Particle[] = [];
  for (let i = 0; i < count; i += 1) out.push(spawn(preset, viewport, rng, false));
  return out;
}

/**
 * 파티클을 한 프레임 진행시킨다. 화면을 벗어난 파티클은 위쪽에서 다시 살아난다.
 * dt 는 초 단위이며 0.1초로 제한한다(백그라운드 탭 복귀 시 순간이동 방지).
 */
export function stepParticles(
  particles: Particle[],
  preset: ParticlePreset,
  viewport: { width: number; height: number },
  dtSeconds: number,
  rng: Rng,
): Particle[] {
  const dt = Math.max(0, Math.min(0.1, dtSeconds));
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    p.phase += dt * 2;
    p.rot += p.spin * dt;
    const sway = preset.sway > 0 ? Math.sin(p.phase) * preset.sway : 0;
    p.x += (p.vx + sway) * dt;
    p.y += p.vy * dt;
    if (p.y - p.size > viewport.height) {
      const fresh = spawn(preset, viewport, rng, true);
      particles[i] = { ...fresh, y: -fresh.size };
    } else if (p.x < -80) {
      p.x = viewport.width + 60;
    } else if (p.x > viewport.width + 80) {
      p.x = -60;
    }
  }
  return particles;
}

/** 날씨 하나에 대한 프리셋+파티클을 만든다. clear 면 프리셋 null, 파티클 0개. */
export function weatherParticles(
  weather: WeatherId,
  viewport: { width: number; height: number },
  seed = 1,
): { preset: ParticlePreset | null; particles: Particle[] } {
  const preset = presetFor(weather);
  if (!preset) return { preset: null, particles: [] };
  return { preset, particles: createParticles(preset, viewport, mulberry32(seed >>> 0)) };
}
