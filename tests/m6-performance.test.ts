import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { specs } from '../src/spec';
import { GROUND_CHUNK, groundCacheSize, renderWorld, resetGroundCache, setGroundCanvasFactory, type WorldRenderOptions } from '../src/ui-v2/world-renderer';
import { garrisonTeams } from '../src/ui-v2/world-model';
import { FRAME_BUDGET_MS, FpsMeter, fpsText } from '../src/ui/fps';
import type { GameState } from '../src/core/types';

/**
 * M6 ⑤ 성능: 지도 그리기 호출 수 예산(바탕 덩어리 캐시·스프라이트 save/restore 절약)과 FPS 측정기.
 * 실제 프레임 시간은 실기기에서 설정 > FPS 표시로 확인한다. 여기서는 브라우저와 같은 경로(스프라이트·덩어리를
 * 화면 밖 캔버스로 그림)를 흉내 낸 가짜 캔버스로 '그리기 명령 수'를 잰다.
 */

/** 그리기 명령을 세는 가짜 2D 컨텍스트 */
function countingCtx() {
  const counts: Record<string, number> = {};
  const images: { x: number; y: number }[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_t, p: string) {
      if (p === 'canvas') return { width: 390, height: 780 };
      if (p === 'measureText') return () => ({ width: 30 });
      if (p === 'getTransform') return () => ({ a: 1, d: 1 });
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
      return (...a: unknown[]) => {
        counts[p] = (counts[p] ?? 0) + 1;
        if (p === 'drawImage' && a.length === 3) images.push({ x: a[1] as number, y: a[2] as number });
      };
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const total = () => Object.values(counts).reduce((a, b) => a + b, 0);
  return { ctx, counts, images, total };
}

const fakeCanvas = (w: number, h: number) => ({ width: w, height: h, getContext: () => countingCtx().ctx });

let state: GameState;
beforeAll(() => {
  state = createGame('normal', 4242);
  chooseStart(state, state.startCandidates[0]);
  // 브라우저처럼 스프라이트를 화면 밖 캔버스로 만들 수 있게 한다(노드에는 document 가 없다).
  (globalThis as { document?: unknown }).document = { createElement: () => fakeCanvas(0, 0) };
});
afterEach(() => resetGroundCache());

function opts(zoom: number, dx = 0): WorldRenderOptions {
  const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
  const g = state.mapSpec.grid;
  return {
    camera: { x: cap.x + dx, y: cap.y, zoom },
    viewport: { width: 390, height: 780 },
    tilePx: specs.map.grid.tilePx,
    mapW: g.mvpWidth,
    mapH: g.mvpHeight,
    selected: null,
    candidates: [],
    sortieTargets: [],
    teams: garrisonTeams(state),
  };
}

/** 같은 배율로 두 번 그려 캐시를 데운 뒤, 조금 옮겨 그린 프레임의 명령 수 */
function warmFrame(zoom: number) {
  renderWorld(countingCtx().ctx, state, opts(zoom));
  renderWorld(countingCtx().ctx, state, opts(zoom));
  const frame = countingCtx();
  renderWorld(frame.ctx, state, opts(zoom, 0.4));
  return frame;
}

describe('지도 그리기 명령 수 예산(390×780 화면)', () => {
  it('바탕 덩어리 캐시를 쓰면 명령 수가 60% 넘게 준다', () => {
    for (const zoom of [0.35, 1, 3]) {
      setGroundCanvasFactory(() => null);
      const direct = warmFrame(zoom).total();
      setGroundCanvasFactory(fakeCanvas);
      const cached = warmFrame(zoom).total();
      expect(cached, `zoom ${zoom}: ${direct} → ${cached}`).toBeLessThan(direct * 0.4 + 50);
    }
  });

  it('배율별 상한: 가장 멀리(0.35) 400 · 기본(1) 1200 · 가까이(3) 400', () => {
    setGroundCanvasFactory(fakeCanvas);
    expect(warmFrame(0.35).total()).toBeLessThanOrEqual(400);
    expect(warmFrame(1).total()).toBeLessThanOrEqual(1200);
    expect(warmFrame(3).total()).toBeLessThanOrEqual(400);
  });

  it('스프라이트는 뒤집을 때만 save/restore 한다', () => {
    setGroundCanvasFactory(fakeCanvas);
    const frame = warmFrame(1);
    expect(frame.counts.drawImage).toBeGreaterThan(100);
    expect(frame.counts.save ?? 0).toBeLessThan(frame.counts.drawImage / 10);
  });
});

describe('바탕 덩어리 캐시', () => {
  it('배율이 바뀐 첫 프레임은 직접 칠하고, 같은 배율이 이어지면 덩어리를 만들어 재사용한다', () => {
    setGroundCanvasFactory(fakeCanvas);
    const first = countingCtx();
    renderWorld(first.ctx, state, opts(1));
    expect(groundCacheSize()).toBe(0);
    const second = countingCtx();
    renderWorld(second.ctx, state, opts(1));
    const chunks = groundCacheSize();
    expect(chunks).toBeGreaterThan(0);
    expect(second.counts.fillRect).toBeLessThan(first.counts.fillRect);
    // 조금 옮기면 덩어리를 새로 만들지 않는다(같은 덩어리 안)
    renderWorld(countingCtx().ctx, state, opts(1, 0.2));
    expect(groundCacheSize()).toBe(chunks);
    // 배율이 바뀌면(핀치) 버리고 그 프레임은 직접 칠한다
    renderWorld(countingCtx().ctx, state, opts(1.2));
    expect(groundCacheSize()).toBe(0);
  });

  it('덩어리는 화면에서 8칸 간격으로 이어 붙는다(틈 없음)', () => {
    setGroundCanvasFactory(fakeCanvas);
    renderWorld(countingCtx().ctx, state, opts(1));
    const frame = countingCtx();
    renderWorld(frame.ctx, state, opts(1));
    const step = GROUND_CHUNK * specs.map.grid.tilePx;
    const xs = [...new Set(frame.images.map((p) => p.x))].sort((a, b) => a - b);
    expect(xs.length).toBeGreaterThan(1);
    for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i] - xs[i - 1] - step)).toBeLessThanOrEqual(1);
  });

  it('화면 밖 캔버스를 못 만드는 환경이면 예전처럼 직접 칠한다', () => {
    setGroundCanvasFactory(() => null);
    renderWorld(countingCtx().ctx, state, opts(1));
    const frame = countingCtx();
    renderWorld(frame.ctx, state, opts(1));
    expect(groundCacheSize()).toBe(0);
    expect(frame.counts.fillRect).toBeGreaterThan(1000);
  });
});

describe('FPS 측정기', () => {
  it('16.7ms 간격이면 60fps·끊김 0, 긴 프레임은 끊김으로 센다', () => {
    const m = new FpsMeter();
    let t = 0;
    for (let i = 0; i < 61; i++) m.frame((t += 1000 / 60));
    expect(m.stats().fps).toBeCloseTo(60, 5);
    expect(m.stats().slowRatio).toBe(0);
    m.frame((t += 50));
    expect(m.stats().worstMs).toBeCloseTo(50, 5);
    expect(m.stats().slowRatio).toBeCloseTo(1 / 61, 5);
    expect(FRAME_BUDGET_MS).toBeCloseTo(18.33, 1);
  });

  it('1초 넘는 공백(탭 전환)은 빼고, 최근 창(120프레임)만 본다', () => {
    const m = new FpsMeter(10);
    let t = 0;
    m.frame(t);
    m.frame((t += 5000));
    expect(m.stats().frames).toBe(0);
    for (let i = 0; i < 30; i++) m.frame((t += 20));
    expect(m.stats().frames).toBe(10);
    expect(m.stats().fps).toBeCloseTo(50, 5);
  });

  it('표시 글자', () => {
    expect(fpsText({ fps: 0, worstMs: 0, slowRatio: 0, frames: 0 })).toBe('측정 중…');
    expect(fpsText({ fps: 58.4, worstMs: 21.2, slowRatio: 0.031, frames: 120 })).toBe('58 fps · 최장 21ms · 끊김 3%');
  });
});
