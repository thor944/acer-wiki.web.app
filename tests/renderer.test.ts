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
  const ctx: Record<string, unknown> = {
    save: record('save'),
    restore: record('restore'),
    fillRect: (...args: unknown[]) => {
      // fillRect 시점의 색을 모아 둔다(스킨 팔레트 비교용)
      (ctx.styles as string[]).push(String(ctx.fillStyle));
      calls.push({ op: 'fillRect', args });
    },
    styles: [] as string[],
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
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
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
    // 선택 칸은 테두리 사각형 대신 코너 브래킷(ㄱ자 4개 = lineTo 8번)으로 그린다
    const plain = recordingContext();
    renderMap(plain.ctx, state, getSkin('default'), {
      camera: { x: state.tiles[state.startCandidates[0]].x, y: state.tiles[state.startCandidates[0]].y, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
    });
    const lines = (cs: DrawCall[]) => cs.filter((c) => c.op === 'lineTo').length;
    expect(lines(calls) - lines(plain.calls)).toBe(8);
    expect(calls.filter((c) => c.op === 'strokeRect').length).toBe(0);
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
    // 바닥은 스킨 지형색으로 칠한다(첫 타일 색이 스킨마다 다르다)
    const styles = (ctx: CanvasRenderingContext2D) => (ctx as unknown as { styles: string[] }).styles.join(',');
    expect(styles(a.ctx)).not.toBe(styles(b.ctx));
  });
});

describe('계절 타일맵 · 스프라이트 경로', () => {
  /** drawImage 까지 기록하는 컨텍스트(스프라이트 경로 검증용). */
  function spriteContext() {
    const calls: { op: string; args: unknown[] }[] = [];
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
      drawImage: record('drawImage'),
      setTransform: record('setTransform'),
      imageSmoothingEnabled: true,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    } as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }

  const image = { src: 'sprites/orig/tile.plain.spring.1.svg', naturalWidth: 32, complete: true };

  /** fillRect 시점의 fillStyle 을 함께 기록한다. */
  function styleContext() {
    type Call = { op: string; args: unknown[]; style?: string };
    const calls: Call[] = [];
    const ctx = {
      save: () => calls.push({ op: 'save', args: [] }),
      restore: () => calls.push({ op: 'restore', args: [] }),
      fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args, style: String(ctx.fillStyle) }),
      strokeRect: (...args: unknown[]) => calls.push({ op: 'strokeRect', args }),
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      fillText: () => {},
      setTransform: () => {},
      imageSmoothingEnabled: true,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    } as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }

  it('시즌이 주어지면 계절 타일 색으로 그린다', () => {
    const state = createGame('easy', 99);
    const a = styleContext();
    renderMap(a.ctx, state, getSkin('default'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      season: 'winter',
    });
    const winter = getSkin('default').seasons?.winter?.tile?.plain as string;
    expect(a.calls.some((c) => c.op === 'fillRect' && c.style === winter)).toBe(true);
    const b = styleContext();
    renderMap(b.ctx, state, getSkin('default'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      season: 'autumn',
    });
    expect(a.calls.length).toBe(b.calls.length);
    // 계절이 다르면 팔레트도 다르다(fillRect 색 목록 비교)
    const styles = (calls: { op: string; style?: string }[]) => calls.filter((c) => c.op === 'fillRect').map((c) => c.style).join(',');
    expect(styles(a.calls)).not.toBe(styles(b.calls));
  });

  it('스프라이트가 준비되면 이미지로, 없으면 벡터로 그린다', () => {
    const state = createGame('easy', 5);
    chooseStart(state, state.startCandidates[0]);
    const withSprites = spriteContext();
    const sprites = { image: () => image, asset: () => ({ src: image.src }) };
    renderMap(withSprites.ctx, state, getSkin('default'), {
      camera: { x: state.tiles[state.startCandidates[0]].x, y: state.tiles[state.startCandidates[0]].y, zoom: 1.2 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      season: 'spring',
      sprites,
    });
    expect(withSprites.calls.filter((c) => c.op === 'drawImage').length).toBeGreaterThan(0);

    const without = spriteContext();
    renderMap(without.ctx, state, getSkin('default'), {
      camera: { x: state.tiles[state.startCandidates[0]].x, y: state.tiles[state.startCandidates[0]].y, zoom: 1.2 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      season: 'spring',
      sprites: { image: () => null },
    });
    expect(without.calls.filter((c) => c.op === 'drawImage').length).toBe(0);
    expect(without.calls.filter((c) => c.op === 'fillRect').length).toBeGreaterThan(100);
  });

  it('로드되지 않은 이미지(naturalWidth 0)는 폴백한다', () => {
    const state = createGame('easy', 6);
    const ctx = spriteContext();
    renderMap(ctx.ctx, state, getSkin('default'), {
      camera: { x: 24, y: 24, zoom: 1 },
      viewport: { width: 800, height: 600 },
      tilePx: specs.map.grid.tilePx,
      selected: null,
      season: 'spring',
      sprites: { image: () => ({ src: 'x.svg', naturalWidth: 0 }) },
    });
    expect(ctx.calls.filter((c) => c.op === 'drawImage').length).toBe(0);
  });
});
