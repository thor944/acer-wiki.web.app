import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARCH_SOLDIER,
  MARCH_GAIT,
  formatRemain,
  formatTroops,
  interpolatedNow,
  marchBadgeText,
  marchDashOffset,
  marchDust,
  marchFacing,
  marchGait,
  marchPose,
  representativeSoldier,
} from '../src/skins/default/march-motion';
import { drawMarchLayer, type MarchOverlay } from '../src/skins/default/march-layer';
import type { SpriteSource } from '../src/skins/assets/registry';

const PATH = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const TIMES = [100, 110, 120, 130];

describe('행군 위치·방향 (marchPose)', () => {
  it('시각표로 구간 안을 선형 보간한다', () => {
    const p = marchPose(PATH, TIMES, 105);
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y).toBeCloseTo(0);
    expect(p.segment).toBe(0);
    expect(p.progress).toBeCloseTo(5 / 30);
    expect(p.moving).toBe(true);
    const q = marchPose(PATH, TIMES, 125);
    expect(q.segment).toBe(2);
    expect(q.x).toBeCloseTo(0.5);
    expect(q.y).toBeCloseTo(1);
  });

  it('출발 전·도착 후에는 끝점에 멈춘다', () => {
    const before = marchPose(PATH, TIMES, 50);
    expect(before).toMatchObject({ x: 0, y: 0, progress: 0, moving: false });
    const after = marchPose(PATH, TIMES, 999);
    expect(after).toMatchObject({ x: 0, y: 1, progress: 1, moving: false });
  });

  it('dx 부호로 좌우 반전을 정하고, 세로 구간은 직전 방향을 유지한다', () => {
    expect(marchPose(PATH, TIMES, 105).facing).toBe(1);
    // 두 번째 구간은 아래로만 이동 → 앞 구간(오른쪽) 방향 유지
    const down = marchPose(PATH, TIMES, 115);
    expect(down.dx).toBe(0);
    expect(down.dy).toBe(1);
    expect(down.facing).toBe(1);
    expect(marchPose(PATH, TIMES, 125).facing).toBe(-1);
    // 처음부터 세로로 가면 뒤쪽 첫 가로 이동을 따른다
    const vertFirst = [{ x: 3, y: 0 }, { x: 3, y: 1 }, { x: 2, y: 1 }];
    expect(marchPose(vertFirst, [0, 1, 2], 0.5).facing).toBe(-1);
  });

  it('시각표가 없으면 주어진 위치에서 가까운 구간을 찾는다', () => {
    const p = marchPose(PATH, undefined, 0, { x: 0.6, y: 1 });
    expect(p.segment).toBe(2);
    expect(p.facing).toBe(-1);
    expect(p.x).toBeCloseTo(0.6);
    expect(p.progress).toBeCloseTo((2 + 0.4) / 3);
  });

  it('경로가 비었거나 한 점이면 제자리', () => {
    expect(marchPose([], undefined, 0, { x: 2, y: 3 })).toMatchObject({ x: 2, y: 3, moving: false });
    expect(marchPose([{ x: 4, y: 5 }], [0], 0)).toMatchObject({ x: 4, y: 5, moving: false });
  });

  it('marchFacing: 0 이면 이전 방향', () => {
    expect(marchFacing(2)).toBe(1);
    expect(marchFacing(-0.3)).toBe(-1);
    expect(marchFacing(0, -1)).toBe(-1);
    expect(marchFacing(0)).toBe(1);
  });
});

describe('걷기·점선·먼지 애니메이션 진행률', () => {
  it('바운스는 위로만(≤0) 뜨고 한 걸음 주기로 반복한다', () => {
    for (let t = 0; t < MARCH_GAIT.stepMs * 2; t += 37) {
      const g = marchGait(t);
      expect(g.bob).toBeLessThanOrEqual(0);
      expect(g.bob).toBeGreaterThanOrEqual(-MARCH_GAIT.bob);
      expect(Math.abs(g.rock)).toBeLessThanOrEqual(MARCH_GAIT.rock + 1e-9);
      expect(g.phase).toBeGreaterThanOrEqual(0);
      expect(g.phase).toBeLessThan(1);
    }
    expect(marchGait(123).bob).toBeCloseTo(marchGait(123 + MARCH_GAIT.stepMs).bob);
    expect(marchGait(MARCH_GAIT.stepMs / 4).bob).toBeCloseTo(-MARCH_GAIT.bob);
  });

  it('부대마다 걸음 위상이 다르다', () => {
    expect(marchGait(100, 1).phase).not.toBeCloseTo(marchGait(100, 2).phase);
  });

  it('멈춤·동작 줄이기면 움직임이 없다', () => {
    expect(marchGait(200, 0, false)).toEqual({ bob: 0, rock: 0, phase: 0, shadow: 1 });
    expect(marchGait(200, 0, true, true)).toEqual({ bob: 0, rock: 0, phase: 0, shadow: 1 });
    expect(marchDust(200, 1, 3, true, true)).toEqual([]);
    expect(marchDashOffset(5000, 10, true)).toBe(0);
  });

  it('점선 offset 은 (-period, 0] 안에서 시간에 따라 줄어든다(진행 방향 흐름)', () => {
    const period = 20;
    expect(marchDashOffset(0, period)).toBe(0);
    const a = marchDashOffset(100, period);
    const b = marchDashOffset(200, period);
    expect(a).toBeLessThan(0);
    expect(b).toBeLessThan(a);
    for (let t = 0; t < 5000; t += 113) {
      const o = marchDashOffset(t, period);
      expect(o).toBeLessThanOrEqual(0);
      expect(o).toBeGreaterThan(-period);
    }
  });

  it('먼지는 진행 반대쪽에 생기고 커지며 옅어진다', () => {
    const right = marchDust(300, 1);
    expect(right).toHaveLength(3);
    for (const p of right) expect(p.dx).toBeLessThan(0);
    for (const p of marchDust(300, -1)) expect(p.dx).toBeGreaterThan(0);
    const young = marchDust(0, 1, 1)[0];
    const old = marchDust(800, 1, 1)[0];
    expect(old.r).toBeGreaterThan(young.r);
    expect(old.alpha).toBeLessThan(young.alpha);
  });

  it('틱 사이 화면 시각은 최대 한 틱(배속)만큼만 당긴다', () => {
    expect(interpolatedNow(100, 0, 4)).toBe(100);
    expect(interpolatedNow(100, 500, 4)).toBeCloseTo(102);
    expect(interpolatedNow(100, 5000, 4)).toBeCloseTo(104);
    expect(interpolatedNow(100, 500, 0)).toBe(100);
  });
});

describe('대표 병종·배지', () => {
  it('머릿수가 가장 많은 병종, 없으면 기본 보병', () => {
    expect(representativeSoldier([{ soldierId: 'longbow', count: 3 }, { soldierId: 'cavalry_spear', count: 9 }])).toBe('cavalry_spear');
    expect(representativeSoldier([])).toBe(DEFAULT_MARCH_SOLDIER);
    expect(representativeSoldier(undefined)).toBe(DEFAULT_MARCH_SOLDIER);
    expect(representativeSoldier([{ soldierId: 'x', count: 0 }])).toBe(DEFAULT_MARCH_SOLDIER);
  });

  it('남은 시간·규모 글자', () => {
    expect(formatRemain(65)).toBe('1:05');
    expect(formatRemain(3725)).toBe('1:02:05');
    expect(formatRemain(-3)).toBe('0:00');
    expect(formatTroops(950)).toBe('950');
    expect(formatTroops(1200)).toBe('1.2k');
    expect(formatTroops(2000)).toBe('2k');
    expect(formatTroops(15400)).toBe('15k');
    expect(marchBadgeText(90, 120)).toBe('1:30 · 120');
    expect(marchBadgeText(90, 0)).toBe('1:30');
    expect(marchBadgeText(undefined, 5)).toBe('5');
  });
});

type Call = { op: string; args: unknown[] };
function recorder(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const rec = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  const ctx: Record<string, unknown> = {};
  for (const op of ['save', 'restore', 'beginPath', 'arc', 'ellipse', 'fill', 'stroke', 'moveTo', 'lineTo', 'fillText', 'translate', 'rotate', 'scale', 'drawImage', 'setLineDash']) {
    ctx[op] = rec(op);
  }
  ctx.measureText = (text: string) => ({ width: text.length * 6 });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const sprites: SpriteSource = {
  image: (key) => (key === 'soldier.cavalry_spear' || key === 'soldier.long_spear' ? { naturalWidth: 192, naturalHeight: 192 } : null),
  asset: () => ({ src: 'x.png', scale: 0.8, anchor: 'bottom' }),
};

function overlay(extra: Partial<MarchOverlay> = {}): MarchOverlay {
  return { id: 1, kind: 'attack', points: PATH, times: TIMES, pos: { x: 0, y: 0 }, arriveAt: 130, soldierId: 'cavalry_spear', troops: 40, ...extra };
}

describe('행군 레이어 그리기', () => {
  const base = { camera: { x: 0, y: 0, zoom: 1 }, viewport: { width: 400, height: 300 }, tilePx: 40 };

  it('왼쪽으로 갈 때 스프라이트를 좌우 반전하고 배지를 띄운다', () => {
    const { ctx, calls } = recorder();
    drawMarchLayer(ctx, [overlay()], { ...base, sprites, now: 125, timeMs: 1000 });
    expect(calls.some((c) => c.op === 'drawImage')).toBe(true);
    expect(calls.find((c) => c.op === 'scale')?.args).toEqual([-1, 1]);
    expect(calls.find((c) => c.op === 'fillText')?.args[0]).toBe('0:05 · 40');
  });

  it('오른쪽으로 갈 때는 반전하지 않는다', () => {
    const { ctx, calls } = recorder();
    drawMarchLayer(ctx, [overlay()], { ...base, sprites, now: 105, timeMs: 1000 });
    expect(calls.find((c) => c.op === 'scale')?.args).toEqual([1, 1]);
  });

  it('그림 없는 병종은 기본 보병, 스프라이트 소스가 없으면 원형 표식으로 폴백', () => {
    const fallback = recorder();
    drawMarchLayer(fallback.ctx, [overlay({ soldierId: 'catapult' })], { ...base, sprites, now: 105 });
    expect(fallback.calls.some((c) => c.op === 'drawImage')).toBe(true);
    const plain = recorder();
    drawMarchLayer(plain.ctx, [overlay()], { ...base, now: 105 });
    expect(plain.calls.some((c) => c.op === 'drawImage')).toBe(false);
    expect(plain.calls.filter((c) => c.op === 'arc').length).toBeGreaterThan(0);
  });

  it('동작 줄이기면 먼지(ellipse 추가분)와 기울임이 없다', () => {
    const moving = recorder();
    drawMarchLayer(moving.ctx, [overlay()], { ...base, sprites, now: 105, timeMs: 130 });
    const still = recorder();
    drawMarchLayer(still.ctx, [overlay()], { ...base, sprites, now: 105, timeMs: 130, reduced: true });
    const count = (calls: Call[]) => calls.filter((c) => c.op === 'ellipse').length;
    expect(count(moving.calls)).toBeGreaterThan(count(still.calls));
    expect(still.calls.find((c) => c.op === 'rotate')?.args[0]).toBeCloseTo(0);
  });

  it('행군이 없으면 아무것도 그리지 않는다', () => {
    const { ctx, calls } = recorder();
    drawMarchLayer(ctx, [], { ...base, sprites });
    expect(calls).toEqual([]);
  });
});
