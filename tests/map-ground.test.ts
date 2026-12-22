import { describe, expect, it } from 'vitest';
import { buildGroundPixels, fbm, groundShade, parseColor, valueNoise, type GroundTile } from '../src/skins/default/ground';
import { renderMap } from '../src/skins/default/renderer';
import { createGame, chooseStart } from '../src/core/game';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';

/** 지도 바닥: 칸 경계가 드러나지 않는 연속 노이즈 + 지형색 섞기. */
describe('연속 노이즈', () => {
  it('0~1 범위이고 같은 입력이면 같은 값', () => {
    for (let i = 0; i < 200; i += 1) {
      const x = i * 0.37;
      const y = i * 0.91;
      const n = fbm(7, x, y);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      expect(fbm(7, x, y)).toBe(n);
      expect(groundShade(7, x, y)).toBeGreaterThanOrEqual(-1);
      expect(groundShade(7, x, y)).toBeLessThanOrEqual(1);
    }
  });

  it('칸 경계(정수·반정수 좌표)를 넘어도 값이 튀지 않는다(바둑판 무늬 없음)', () => {
    let maxJump = 0;
    for (let k = -20; k <= 20; k += 1) {
      for (const edge of [k + 0.5, k]) {
        const a = groundShade(11, edge - 1e-4, 3.3);
        const b = groundShade(11, edge + 1e-4, 3.3);
        maxJump = Math.max(maxJump, Math.abs(a - b));
        maxJump = Math.max(maxJump, Math.abs(valueNoise(3, 2.2, edge - 1e-4) - valueNoise(3, 2.2, edge + 1e-4)));
      }
    }
    expect(maxJump).toBeLessThan(0.01);
  });

  it('예전 3×3 칸 단위 패치와 달리 같은 3×3 블록 안에서도 명암이 달라진다', () => {
    const values = new Set<string>();
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 3; x += 1) values.add(groundShade(5, x, y).toFixed(4));
    expect(values.size).toBeGreaterThan(5);
  });
});

describe('색 읽기', () => {
  it('#rgb·#rrggbb·rgb() 를 읽는다', () => {
    expect(parseColor('#BCD47F')).toEqual([0xbc, 0xd4, 0x7f]);
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30]);
    expect(parseColor('nope')).toBeNull();
  });
});

describe('바닥 텍스처 픽셀', () => {
  const plain: GroundTile = { color: [190, 210, 130], water: false, painted: false };
  const forest: GroundTile = { color: [140, 180, 90], water: false, painted: false };
  const water: GroundTile = { color: [150, 195, 220], water: true, painted: false };
  const range = { x0: 0, y0: 0, x1: 3, y1: 1 };
  const res = 4;
  // x=0,1: 평지 / x=2: 숲 / x=3: 물
  const at = (x: number): GroundTile | null => (x < 0 || x > 3 ? null : x < 2 ? plain : x === 2 ? forest : water);
  const px = buildGroundPixels(9, range, res, (x) => at(x));
  const pixel = (i: number, j: number) => [...px.data.slice((j * px.width + i) * 4, (j * px.width + i) * 4 + 4)];

  it('칸 하나 = res×res 픽셀', () => {
    expect(px.width).toBe(4 * res);
    expect(px.height).toBe(2 * res);
  });

  it('물 칸은 투명(물빛이 땅으로 번지지 않고 밑의 물색이 보인다)', () => {
    for (let j = 0; j < px.height; j += 1) for (let i = 3 * res + 1; i < 4 * res; i += 1) expect(pixel(i, j)[3]).toBe(0);
  });

  it('땅은 불투명하고, 평지 가운데는 평지색 근처', () => {
    const c = pixel(Math.floor(res / 2), Math.floor(res / 2));
    expect(c[3]).toBe(255);
    for (let ch = 0; ch < 3; ch += 1) expect(Math.abs(c[ch] - plain.color[ch])).toBeLessThan(25);
  });

  it('평지→숲 사이는 한 번에 바뀌지 않고 중간색을 지난다', () => {
    const j = Math.floor(res / 2);
    const greens = Array.from({ length: 3 * res }, (_, i) => pixel(i, j)[1]);
    const between = greens.filter((g) => g < plain.color[1] - 5 && g > forest.color[1] + 5);
    expect(between.length).toBeGreaterThan(0);
  });

  it('스프라이트로 칠한 칸에는 옅은 명암만 얹는다', () => {
    const painted = buildGroundPixels(9, { x0: 0, y0: 0, x1: 0, y1: 0 }, 4, () => ({ ...plain, painted: true }));
    for (let k = 3; k < painted.data.length; k += 4) expect(painted.data[k]).toBeLessThanOrEqual(Math.round(0.11 * 255));
  });
});

describe('렌더러: 지형 경계·영토 경계선', () => {
  /** 그리기 호출과 그때의 색을 기록하는 스텁. */
  function recorder() {
    const calls: { op: string; style: string }[] = [];
    const ctx: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic' };
    for (const op of ['save', 'restore', 'fillRect', 'strokeRect', 'beginPath', 'arc', 'fill', 'stroke', 'moveTo', 'lineTo', 'fillText', 'setTransform']) {
      ctx[op] = () => calls.push({ op, style: String(op === 'stroke' ? ctx.strokeStyle : ctx.fillStyle) });
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  }

  it('물과 닿은 땅에는 모래 띠를, 물에는 물거품 줄을 그린다', () => {
    const state = createGame('easy', 21);
    chooseStart(state, state.startCandidates[0]);
    const W = state.mapSpec.grid.mvpWidth;
    const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital!];
    const pond = state.tiles[(cap.y + 1) * W + cap.x + 4];
    pond.terrain = 'water';
    const { ctx, calls } = recorder();
    renderMap(ctx, state, getSkin('korea'), {
      camera: { x: pond.x, y: pond.y, zoom: 1.5 },
      viewport: { width: 400, height: 400 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
    });
    expect(calls.some((c) => c.op === 'fillRect' && c.style.startsWith('rgba(232, 216, 164'))).toBe(true);
    expect(calls.some((c) => c.op === 'fillRect' && c.style === 'rgba(255, 255, 255, 0.42)')).toBe(true);
  });

  it('영토 경계선은 세력마다 한 번에(밑그림 + 색 선) 긋고, 사각형 테두리는 쓰지 않는다', () => {
    const state = createGame('easy', 21);
    chooseStart(state, state.startCandidates[0]);
    const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital!];
    const { ctx, calls } = recorder();
    renderMap(ctx, state, getSkin('korea'), {
      camera: { x: cap.x, y: cap.y, zoom: 1 },
      viewport: { width: 300, height: 300 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
    });
    const player = state.factions.find((f) => f.id === state.playerId)!.color;
    expect(calls.filter((c) => c.op === 'stroke' && c.style === player).length).toBe(1);
    expect(calls.filter((c) => c.op === 'strokeRect').length).toBe(0);
  });
});
