import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { createGame, chooseStart } from '../src/core/game';
import { renderMap } from '../src/skins/default/renderer';
import { getSkin } from '../src/skins';

type DrawCall = { op: string; args: unknown[] };

/** DOM 없이 렌더러가 실제로 그리는지 확인하기 위한 기록용 2D 컨텍스트 스텁. */
function recordingContext(): { ctx: CanvasRenderingContext2D; calls: DrawCall[] } {
  const calls: DrawCall[] = [];
  const record = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  const ctx = {
    save: record('save'),
    restore: record('restore'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    beginPath: record('beginPath'),
    arc: record('arc'),
    fill: record('fill'),
    stroke: record('stroke'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    fillText: record('fillText'),
    setTransform: record('setTransform'),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('Canvas 렌더러 (기본 스킨)', () => {
  it('맵·격자·소유 표시를 그린다 (예외 없이 실행)', () => {
    const state = createGame('easy', 4242);
    chooseStart(state, state.startCandidates[0]);
    const { ctx, calls } = recordingContext();
    renderMap(ctx, state, getSkin('default'), {
      camera: { x: state.tiles[state.startCandidates[0]].x, y: state.tiles[state.startCandidates[0]].y, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: state.startCandidates[0],
    });
    expect(calls.filter((c) => c.op === 'fillRect').length).toBeGreaterThan(100);
    expect(calls.filter((c) => c.op === 'strokeRect').length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.op === 'fillText').length).toBeGreaterThan(0);
    expect(calls.some((c) => c.op === 'save')).toBe(true);
    expect(calls.some((c) => c.op === 'restore')).toBe(true);
  });

  it('시작 후보를 넘기면 후보 표시를 그린다', () => {
    const state = createGame('easy', 7);
    const { ctx, calls } = recordingContext();
    renderMap(ctx, state, getSkin('default'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      candidates: state.startCandidates,
    });
    const plus = calls.filter((c) => c.op === 'fillText' && c.args[0] === '+');
    expect(plus.length).toBe(state.startCandidates.length);
  });

  it('스킨을 바꿔도 같은 렌더러가 다른 팔레트로 그린다', () => {
    const state = createGame('normal', 11);
    const a = recordingContext();
    renderMap(a.ctx, state, getSkin('default'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
    });
    const b = recordingContext();
    renderMap(b.ctx, state, getSkin('steppe'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
    });
    expect(a.calls.length).toBe(b.calls.length);
    expect(a.ctx.fillStyle).not.toBe(b.ctx.fillStyle);
  });
});
