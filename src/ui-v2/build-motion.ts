/**
 * 건설 모션: 짓는 중인 건물 위에서 망치가 들렸다 내려찍기를 되풀이한다(참고 영상 기준 한 번 ≈0.75초).
 *
 * - `hammerAngle(timeMs)`: 순수 계산(테스트용). 손잡이 아래 끝을 축으로 한 각도(도, +는 시계 방향).
 *   들기(위·오른쪽으로 기울임) → 잠깐 멈춤 → 빠르게 내려찍기(왼쪽 아래) → 잠깐 멈춤 → 천천히 다시 들기.
 * - `drawConstructionSite`: 월드맵 캔버스용 — 나무 상자 받침 + 덮개 + 흔들리는 망치 + 내려찍을 때 먼지.
 * - `buildHammer()`: 영지 안·초소 안 DOM 용 — 같은 망치 도트에 CSS 키프레임(`v2-hammer-swing`)을 건다.
 */
import { drawPixelArt, parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { el } from '../ui/dom';
import { fmtDuration, nowSec } from '../core/march';
import type { GameState } from '../core/types';

/** 한 번 휘두르는 주기(ms) */
export const HAMMER_CYCLE_MS = 760;
/** 들었을 때 각(도) — 머리가 위·오른쪽 */
export const HAMMER_UP_DEG = 18;
/** 내려찍었을 때 각(도) — 머리가 왼쪽 아래 */
export const HAMMER_DOWN_DEG = -78;

/** 주기 안 구간(0..1): [들고 멈춤][내려찍기][찍고 멈춤][다시 들기] */
const PHASE = { hold: 0.26, strike: 0.38, rest: 0.62 } as const;

function easeIn(f: number): number {
  return f * f;
}

function easeInOut(f: number): number {
  return f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
}

function cycleT(timeMs: number): number {
  const t = (timeMs % HAMMER_CYCLE_MS) / HAMMER_CYCLE_MS;
  return t < 0 ? t + 1 : t;
}

/** 시각 → 망치 각(도). 같은 입력에 같은 값(무작위 없음). */
export function hammerAngle(timeMs: number): number {
  const t = cycleT(timeMs);
  const span = HAMMER_DOWN_DEG - HAMMER_UP_DEG;
  if (t < PHASE.hold) return HAMMER_UP_DEG;
  if (t < PHASE.strike) return HAMMER_UP_DEG + span * easeIn((t - PHASE.hold) / (PHASE.strike - PHASE.hold));
  if (t < PHASE.rest) return HAMMER_DOWN_DEG;
  return HAMMER_DOWN_DEG - span * easeInOut((t - PHASE.rest) / (1 - PHASE.rest));
}

/** 내려찍은 직후 먼지 세기 0..1(찍는 순간 1 → 멈춤 구간 끝에 0). */
export function hammerDust(timeMs: number): number {
  const t = cycleT(timeMs);
  if (t < PHASE.strike || t >= PHASE.rest) return 0;
  return 1 - (t - PHASE.strike) / (PHASE.rest - PHASE.strike);
}

// ── 도트 ──

/** 망치(9×16): 위 = 쇠머리, 아래 끝(가운데 열) = 손잡이 축. */
export const HAMMER_ROWS = [
  'kkkkkkkkk',
  'kwwwwwwlk',
  'kwsssssik',
  'kwsssssik',
  'kliiiiiik',
  'kkkkNkkkk',
  '...kNk...',
  '...kNk...',
  '...kNk...',
  '...knk...',
  '...knk...',
  '...knk...',
  '...knk...',
  '...knk...',
  '...knk...',
  '...kkk...',
] as const;

export const HAMMER_ART: PixelArt = parsePixelArt(HAMMER_ROWS, {
  k: '#2b2020',
  w: '#f4f6f6',
  s: '#c9d3d6',
  l: '#9fb0b6',
  i: '#7d8d93',
  N: '#5e3b20',
  n: '#8a5a34',
});

/** 짓는 터(16×12): 회색 덮개 지붕(반쯤 올린 뼈대) + 나무 상자 받침. */
export const CRATE_ROWS = [
  '....kkkkkkkk....',
  '...kgGgGgGgGk...',
  '..kgGgGgGgGgGk..',
  '.kgGgGgGgGgGgGk.',
  'kkkkkkkkkkkkkkkk',
  'kwwwwwwwwwwwwwwk',
  'kkkkkkkkkkkkkkkk',
  'kLLLLLLLLLLLLLLk',
  'kBBBBBBBBBBBBBBk',
  'kLLLLLLLLLLLLLLk',
  'kBBBBBBBBBBBBBBk',
  'kkkkkkkkkkkkkkkk',
] as const;

export const CRATE_ART: PixelArt = parsePixelArt(CRATE_ROWS, {
  k: '#2b2020',
  g: '#8d9aa6',
  G: '#6c7884',
  w: '#efe6cf',
  L: '#d7944f',
  B: '#b4703a',
});

// ── 월드맵 캔버스 ──

export interface ConstructionSite {
  /** 타일 번호 */
  index: number;
  /** 남은 시간(`m:ss`) */
  timer: string;
  /** 'own' = 내 외부 영토(건물 하나라도 짓는 중), 'other' = 다른 세력이 새로 짓는 초소 */
  owner: 'own' | 'other';
}

/**
 * 월드맵에 건설 모션을 띄울 칸: 내 외부 영토 중 건물(초소·목책·보급소·농장·벌목장·채석장 등)을 짓거나 올리는 곳,
 * 그리고 다른 세력이 새로 짓는 초소(Lv.0 + buildEndsAt). 남은 시간이 가장 짧은 건물 기준.
 */
export function constructionSites(state: GameState): ConstructionSite[] {
  if (state.phase !== 'playing') return [];
  // buildEndsAt 은 게임 분(clockMinutes) 단위다.
  const now = nowSec(state);
  const left = (endsAt: number) => fmtDuration(Math.max(0, endsAt * 60 - now));
  const out: ConstructionSite[] = [];
  for (const h of state.holdings ?? []) {
    if (state.tiles[h.index]?.owner !== state.playerId) continue;
    const ends = h.buildings.map((b) => b.buildEndsAt).filter((t): t is number => typeof t === 'number');
    if (ends.length === 0) continue;
    out.push({ index: h.index, timer: left(Math.min(...ends)), owner: 'own' });
  }
  for (const f of state.factions) {
    if (f.id === state.playerId) continue;
    for (const o of f.outposts ?? []) {
      if (o.level > 0 || o.buildEndsAt === null) continue;
      if (state.tiles[o.index]?.owner !== f.id) continue;
      out.push({ index: o.index, timer: left(o.buildEndsAt), owner: 'other' });
    }
  }
  return out;
}

/**
 * 월드맵 한 칸 위 건설 현장. (cx, bottom) = 칸 아래 가운데, size = 그림 폭(px).
 * `timer` 가 있으면 위에 초록 글씨 + 검은 테두리 남은 시간(영상의 표기)을 쓴다.
 */
export function drawConstructionSite(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottom: number,
  size: number,
  timeMs: number,
  timer?: string,
): void {
  const u = size / CRATE_ART.width;
  const crateH = CRATE_ART.height * u;
  const left = cx - size / 2;
  drawPixelArt(ctx, CRATE_ART, left, bottom - size, size);
  // 망치: 상자 오른쪽 위 모서리를 축으로 흔든다.
  const pivotX = cx + size * 0.3;
  const pivotY = bottom - crateH * 0.6;
  // 망치는 상자보다 작게(0.55배) — 현장 전체가 칸 하나 안에 들어가게.
  const hh = HAMMER_ART.height * u * 0.55;
  ctx.save();
  ctx.translate(pivotX, pivotY);
  ctx.rotate((hammerAngle(timeMs) * Math.PI) / 180);
  drawPixelArt(ctx, HAMMER_ART, -hh / 2, -hh + u * 0.55, hh);
  ctx.restore();
  // 먼지(찍는 순간)
  const dust = hammerDust(timeMs);
  if (dust > 0) {
    const r = u * (1.2 + (1 - dust) * 1.6);
    ctx.save();
    ctx.globalAlpha = 0.85 * dust;
    ctx.fillStyle = '#f4efe2';
    const dy = bottom - crateH - u * (1 + (1 - dust) * 2);
    for (const dx of [-0.32, -0.12, 0.08]) ctx.fillRect(cx + size * dx - r / 2, dy - r / 2, r, r);
    ctx.restore();
  }
  if (timer) {
    let fs = Math.max(9, Math.round(size * 0.3));
    ctx.save();
    ctx.font = `800 ${fs}px 'Noto Sans KR', system-ui, sans-serif`;
    // 칸 폭을 넘으면 글씨를 줄여 칸 안에 맞춘다(예: 1:05:00).
    const tw = ctx.measureText?.(timer).width ?? 0;
    if (tw > size) {
      fs = Math.max(7, Math.floor((fs * size) / tw));
      ctx.font = `800 ${fs}px 'Noto Sans KR', system-ui, sans-serif`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const ty = bottom - crateH + fs * 0.15; // 상자 위 지붕에 걸쳐 칸 안에 들어오게
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#13210f';
    ctx.strokeText?.(timer, cx, ty);
    ctx.fillStyle = '#4ef05a';
    ctx.fillText(timer, cx, ty);
    ctx.restore();
  }
}

// ── 영지 안·초소 안 DOM ──

/** 짓는 중 건물에 얹는 망치(CSS 애니메이션은 interior.css `.v2-build-hammer`). */
export function buildHammer(): HTMLElement {
  const wrap = el('span', { className: 'v2-build-motion' });
  wrap.setAttribute('aria-hidden', 'true');
  const hammer = el('span', { className: 'v2-build-hammer' });
  hammer.innerHTML = pixelArtSvg(HAMMER_ART, 'v2-px');
  const dust = el('span', { className: 'v2-build-dust' });
  wrap.append(hammer, dust);
  return wrap;
}
