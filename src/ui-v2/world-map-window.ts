/**
 * v2 전체 지도 창 — 양피지 위에 세력 영토를 색으로 찍고, 노란 핀으로 고른 좌표로 이동한다.
 *
 *   ┌─접힌 모서리────────── ■나의 영지 ■맹우 영지 ■기타 세력 (!) ┐
 *   │  양피지 지도(영토 얼룩·본성 마름모·지금 보는 곳 □·핀)      │
 *   │ [집] [깃발]                  [X:519] [Y:105]  [  보기  ] │
 *   └──────────────────────────────────────────────────────────┘
 */
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { t, type Skin } from '../skins';
import type { TerrainId } from '../core/types';
import {
  WORLD_MAP_COLORS,
  WORLD_MAP_MARGIN,
  clampCoord,
  mapPointToTile,
  nextFlag,
  tileToMapPoint,
  type WorldMapModel,
} from './world-map-model';

export interface WorldMapHandlers {
  /** 핀이 움직였다(창을 다시 그려도 핀 위치를 기억하게). */
  pin(x: number, y: number): void;
  /** 보기: 그 좌표로 카메라 이동 */
  view(x: number, y: number): void;
  close(): void;
}

export interface WorldMapView {
  pin: { x: number; y: number };
  /** 지금 월드맵 화면 가운데(칸) */
  camera: { x: number; y: number };
  /** 칸마다 지형(물·산은 옅게 그린다) */
  terrain: readonly TerrainId[];
}

/** 캔버스 한 변 픽셀(지도 칸 수와 무관하게 고정, CSS 로 늘린다). */
const CANVAS_PX = 600;

const PAPER = { edge: '#E3CFAB', sheet: '#EFE0C3', water: '#F9F1E0', mountain: '#E4D0AC' } as const;

/** 찢긴 양피지 가장자리: 칸 영역 바깥에 들쭉날쭉한 테두리를 그린다(시드 고정). */
function drawPaper(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = PAPER.edge;
  ctx.fillRect(0, 0, size, size);
  const inset = size * WORLD_MAP_MARGIN * 0.45;
  const lo = inset;
  const hi = size - inset;
  const wobble = (i: number) => Math.sin(i * 1.7) * 3 + Math.sin(i * 0.53) * 4;
  const steps = 24;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) ctx.lineTo(lo + ((hi - lo) * i) / steps, lo + wobble(i));
  for (let i = 0; i <= steps; i++) ctx.lineTo(hi - wobble(i + 31), lo + ((hi - lo) * i) / steps);
  for (let i = 0; i <= steps; i++) ctx.lineTo(hi - ((hi - lo) * i) / steps, hi - wobble(i + 57));
  for (let i = 0; i <= steps; i++) ctx.lineTo(lo + wobble(i + 83), hi - ((hi - lo) * i) / steps);
  ctx.closePath();
  ctx.fillStyle = PAPER.sheet;
  ctx.fill();
}

function drawMap(canvas: HTMLCanvasElement, m: WorldMapModel, terrain: readonly TerrainId[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = CANVAS_PX;
  drawPaper(ctx, size);
  const span = size * (1 - WORLD_MAP_MARGIN * 2);
  const cw = span / m.width;
  const ch = span / m.height;
  const ox = size * WORLD_MAP_MARGIN;
  const oy = size * WORLD_MAP_MARGIN;
  // 물(강·호수)은 밝은 줄, 산은 조금 진하게 — 양피지에 연하게 비친다.
  for (let i = 0; i < m.width * m.height; i++) {
    const tr = terrain[i];
    if (tr !== 'water' && tr !== 'mountain') continue;
    ctx.fillStyle = tr === 'water' ? PAPER.water : PAPER.mountain;
    const x = i % m.width;
    const y = Math.floor(i / m.width);
    ctx.fillRect(ox + x * cw - cw * 0.4, oy + y * ch - ch * 0.4, cw * 1.8, ch * 1.8);
  }
  // 영토: 칸보다 크게 찍어 작은 땅도 얼룩처럼 보이게 한다(기타 → 맹우 → 나 순서로 위에 덮는다).
  const dot = Math.max(cw, ch) * 2.4;
  for (const side of ['other', 'ally', 'mine'] as const) {
    ctx.fillStyle = WORLD_MAP_COLORS[side];
    for (let i = 0; i < m.sides.length; i++) {
      if (m.sides[i] !== side) continue;
      const x = i % m.width;
      const y = Math.floor(i / m.width);
      const cx = ox + (x + 0.5) * cw;
      const cy = oy + (y + 0.5) * ch;
      ctx.fillRect(Math.round(cx - dot / 2), Math.round(cy - dot / 2), Math.ceil(dot), Math.ceil(dot));
    }
  }
  // 본성: 마름모
  const r = Math.max(7, Math.max(cw, ch) * 3.2);
  for (const c of m.capitals) {
    const cx = ox + (c.x + 0.5) * cw;
    const cy = oy + (c.y + 0.5) * ch;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fillStyle = WORLD_MAP_COLORS[c.side];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(60, 30, 20, 0.45)';
    ctx.stroke();
  }
}

function placeAt(node: HTMLElement, m: WorldMapModel, x: number, y: number): void {
  const p = tileToMapPoint(x, y, m.width, m.height);
  node.style.left = `${(p.u * 100).toFixed(3)}%`;
  node.style.top = `${(p.v * 100).toFixed(3)}%`;
}

function coordField(label: string, value: number): { wrap: HTMLElement; input: HTMLInputElement } {
  const input = el('input', { className: 'v2-wm-input', type: 'number' }) as HTMLInputElement;
  input.inputMode = 'numeric';
  input.min = '0';
  input.value = String(value);
  input.setAttribute('aria-label', `${label} 좌표`);
  return { wrap: el('label', { className: 'v2-wm-coord' }, [span(`${label}:`, 'v2-wm-coord-key'), input]), input };
}

export function buildWorldMapWindow(skin: Skin, m: WorldMapModel, view: WorldMapView, handlers: WorldMapHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-wm-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: 'v2-wm' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t(skin, 'worldMap', '전체 지도'));

  // 범례 + 안내(!)
  const legend = el('div', { className: 'v2-wm-legend' });
  for (const item of m.legend) {
    const chip = span('', 'v2-wm-chip');
    chip.style.background = item.color;
    legend.append(el('span', { className: `v2-wm-key is-${item.side}` }, [chip, span(item.label, 'v2-wm-key-label')]));
  }
  const help = el('button', { className: 'v2-wm-help', type: 'button', textContent: '!' });
  help.setAttribute('aria-label', t(skin, 'v2Guide', '안내'));
  const tip = el('p', { className: 'v2-wm-tip' });
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  const helpText = t(skin, 'v2WmHelp', '지도를 눌러 핀을 옮기고 [보기]로 그곳으로 갑니다. 집 = 내 본성, 깃발 = 내 외부 영토.');
  const say = (text: string, toggle = false) => {
    tip.hidden = toggle && !tip.hidden && tip.textContent === text;
    tip.textContent = text;
  };
  help.addEventListener('click', () => say(helpText, true));
  box.append(el('div', { className: 'v2-wm-fold' }), el('header', { className: 'v2-wm-head' }, [legend, help]));

  // 지도
  const frame = el('div', { className: 'v2-wm-map' });
  const canvas = el('canvas', { className: 'v2-wm-canvas' }) as HTMLCanvasElement;
  canvas.width = CANVAS_PX;
  canvas.height = CANVAS_PX;
  drawMap(canvas, m, view.terrain);
  const here = el('span', { className: 'v2-wm-here' });
  here.setAttribute('aria-hidden', 'true');
  placeAt(here, m, view.camera.x, view.camera.y);
  const pinNode = el('span', { className: 'v2-wm-pin' }, [el('i')]);
  pinNode.setAttribute('aria-hidden', 'true');
  frame.append(canvas, here, pinNode, tip);
  box.append(frame);

  // 하단: 집·깃발 · X/Y · 보기
  let pin = { x: clampCoord(view.pin.x, m.width), y: clampCoord(view.pin.y, m.height) };
  const fx = coordField('X', pin.x);
  const fy = coordField('Y', pin.y);
  fx.input.max = String(m.width - 1);
  fy.input.max = String(m.height - 1);
  const setPin = (x: number, y: number, fromInput = false) => {
    pin = { x: clampCoord(x, m.width), y: clampCoord(y, m.height) };
    placeAt(pinNode, m, pin.x, pin.y);
    if (!fromInput) {
      fx.input.value = String(pin.x);
      fy.input.value = String(pin.y);
    }
    handlers.pin(pin.x, pin.y);
  };
  setPin(pin.x, pin.y);
  frame.addEventListener('click', (e) => {
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const tile = mapPointToTile((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, m.width, m.height);
    setPin(tile.x, tile.y);
  });
  const onInput = () => setPin(Number(fx.input.value), Number(fy.input.value), true);
  const onCommit = () => setPin(Number(fx.input.value), Number(fy.input.value));
  for (const f of [fx, fy]) {
    f.input.addEventListener('input', onInput);
    f.input.addEventListener('change', onCommit);
    f.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        onCommit();
        handlers.view(pin.x, pin.y);
      }
    });
  }

  const home = el('button', { className: 'v2-wm-tool is-home', type: 'button' });
  home.append(icon('capital', 'v2-icon'));
  home.setAttribute('aria-label', t(skin, 'v2WmHome', '내 본성'));
  home.disabled = !m.home;
  home.addEventListener('click', () => {
    if (m.home) setPin(m.home.x, m.home.y);
  });
  const flag = el('button', { className: 'v2-wm-tool is-flag', type: 'button' });
  flag.append(icon('flag', 'v2-icon'));
  flag.setAttribute('aria-label', t(skin, 'v2WmFlag', '내 외부 영토'));
  flag.addEventListener('click', () => {
    const next = nextFlag(m.flags, pin);
    if (next) setPin(next.x, next.y);
    else say(t(skin, 'v2WmNoFlag', '아직 외부 영토가 없습니다.'));
  });
  const go = el('button', { className: 'v2-wm-go', type: 'button', textContent: t(skin, 'v2WmView', '보기') });
  go.addEventListener('click', () => {
    onCommit();
    handlers.view(pin.x, pin.y);
  });
  box.append(
    el('footer', { className: 'v2-wm-foot' }, [
      el('div', { className: 'v2-wm-tools' }, [home, flag]),
      el('div', { className: 'v2-wm-coords' }, [fx.wrap, fy.wrap]),
      go,
    ]),
  );
  overlay.append(box);
  return overlay;
}
