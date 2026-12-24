// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { COLOR_VISION_OPTIONS, DEFAULT_UI_SETTINGS, TEXT_SCALE_OPTIONS, normalizeSettings } from '../src/ui/model';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { chooseStart, createGame } from '../src/core/game';
import { getSkin } from '../src/skins';
import { SIDE_COLORS, colorVision, setColorVision, sideColors, simulateCvd } from '../src/ui-v2/palette';
import { dashedRect, marchColor } from '../src/ui-v2/world-renderer';
import { worldMapColors, worldMapModel } from '../src/ui-v2/world-map-model';
import { V2_MAP } from '../src/ui-v2/tokens';

/**
 * M6 ② 접근성
 * - 설정 > 색 보기(기본·색약 안전): 지도 경계·행군·전체 지도·CSS 토큰·전투 체력 막대가 파랑/주황으로, 남의 땅 경계는 점선
 * - 설정 > 글자 크기(보통·크게·아주 크게): 모든 CSS font-size 가 --text-scale 을 곱한다
 */

function playing(seed = 4242) {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

afterEach(() => setColorVision('normal'));

describe('설정 정규화', () => {
  it('기본은 기본 색·보통 글자, 알 수 없는 값은 기본으로 되돌린다', () => {
    expect(DEFAULT_UI_SETTINGS).toMatchObject({ colorVision: 'normal', textScale: 1 });
    expect(normalizeSettings(null)).toMatchObject({ colorVision: 'normal', textScale: 1 });
    expect(normalizeSettings({ colorVision: 'safe', textScale: 1.3 })).toMatchObject({ colorVision: 'safe', textScale: 1.3 });
    expect(normalizeSettings({ colorVision: 'mono', textScale: 2 })).toMatchObject({ colorVision: 'normal', textScale: 1 });
    expect(COLOR_VISION_OPTIONS).toEqual(['normal', 'safe']);
    expect(TEXT_SCALE_OPTIONS).toEqual([1, 1.15, 1.3]);
  });
});

describe('설정 패널의 접근성 칩', () => {
  function panel(settings = DEFAULT_UI_SETTINGS) {
    const ctx: PanelContext = {
      skin: getSkin('default'),
      state: playing(),
      settings,
      skinId: 'default',
      updateSettings: vi.fn(),
      selectSkin: vi.fn(),
      focusTile: vi.fn(),
      act: vi.fn(),
    };
    return { ctx, body: panelFor('menu', ctx, 'settings').body };
  }

  it('색 보기: 기본 / 색약 안전 칩, 누르면 설정을 바꾼다', () => {
    const { ctx, body } = panel();
    const row = body.querySelector('[data-setting="colorVision"]')!;
    expect(row.textContent).toContain('색 보기');
    const safe = row.querySelector('[data-vision="safe"]') as HTMLButtonElement;
    expect(safe.textContent).toContain('색약 안전');
    expect(row.querySelector('[data-vision="normal"]')!.getAttribute('aria-pressed')).toBe('true');
    safe.click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ colorVision: 'safe' });
  });

  it('글자 크기: 보통 / 크게 / 아주 크게 칩, 지금 값이 눌려 있다', () => {
    const { ctx, body } = panel({ ...DEFAULT_UI_SETTINGS, textScale: 1.15 });
    const row = body.querySelector('[data-setting="textScale"]')!;
    const chips = [...row.querySelectorAll('button')];
    expect(chips.map((b) => b.textContent)).toEqual(['보통', '크게', '아주 크게']);
    expect(chips.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    chips[2].click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ textScale: 1.3 });
  });
});

describe('색약 안전 팔레트', () => {
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('기본 팔레트의 내 땅(초록)·남의 땅(빨강)은 적록 색약 눈에 가깝고, 색약 안전은 세 색각 모두에서 멀다', () => {
    const normal = SIDE_COLORS.normal;
    const safe = SIDE_COLORS.safe;
    for (const kind of ['protan', 'deutan'] as const) {
      const before = dist(simulateCvd(normal.mine, kind), simulateCvd(normal.enemy, kind));
      const after = dist(simulateCvd(safe.mine, kind), simulateCvd(safe.enemy, kind));
      expect(after).toBeGreaterThan(before * 1.5);
    }
    for (const kind of ['protan', 'deutan', 'tritan'] as const) {
      const [m, a, e] = [safe.mine, safe.ally, safe.enemy].map((c) => simulateCvd(c, kind));
      expect(dist(m, e), `${kind} mine-enemy`).toBeGreaterThan(100);
      expect(dist(a, e), `${kind} ally-enemy`).toBeGreaterThan(60);
      expect(dist(m, a), `${kind} mine-ally`).toBeGreaterThan(40);
    }
  });

  it('색약 안전은 남의 땅 경계를 점선으로 그린다(색 말고도 구별)', () => {
    expect(SIDE_COLORS.normal.enemyDashed).toBe(false);
    expect(SIDE_COLORS.safe.enemyDashed).toBe(true);
    const calls: number[][] = [];
    const ctx = { fillRect: (...a: number[]) => calls.push(a) } as unknown as CanvasRenderingContext2D;
    dashedRect(ctx, 0, 0, 40, 2);
    expect(calls).toEqual([
      [0, 0, 10, 2],
      [20, 0, 10, 2],
    ]);
    calls.length = 0;
    dashedRect(ctx, 0, 0, 2, 40);
    expect(calls).toEqual([
      [0, 0, 2, 10],
      [0, 20, 2, 10],
    ]);
  });

  it('행군 선·전체 지도 범례가 지금 색 보기를 따른다', () => {
    expect(marchColor('own')).toBe(SIDE_COLORS.normal.march);
    expect(worldMapColors().mine).toBe(V2_MAP.mineLine);
    setColorVision('safe');
    expect(colorVision()).toBe('safe');
    expect(sideColors()).toBe(SIDE_COLORS.safe);
    expect(marchColor('own')).toBe('#0072B2');
    expect(marchColor('ally')).toBe('#882255');
    const legend = worldMapModel(getSkin('default'), playing()).legend;
    expect(legend.map((l) => l.color)).toEqual(['#0072B2', '#882255', '#D55E00']);
  });
});

describe('글자 크기: 모든 CSS font-size 가 --text-scale 을 곱한다', () => {
  function cssFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith('.css') ? [p] : [];
    });
  }

  it('px·--u 단위 font-size 는 빠짐없이 배율을 곱한다(em 은 부모를 따르므로 그대로)', () => {
    const missing: string[] = [];
    let scaled = 0;
    for (const file of cssFiles('src')) {
      for (const m of readFileSync(file, 'utf8').matchAll(/font-size:\s*([^;}]+)/g)) {
        const value = m[1].trim();
        if (/^[0-9.]+em$/.test(value) || value === 'inherit') continue;
        if (value.includes('var(--text-scale, 1)')) scaled += 1;
        else missing.push(`${file}: ${value}`);
      }
    }
    expect(missing).toEqual([]);
    expect(scaled).toBeGreaterThan(400);
  });
});

describe('앱: 설정이 문서 전체와 지도 색에 걸린다', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    document.documentElement.removeAttribute('data-vision');
    document.documentElement.style.removeProperty('--text-scale');
  });

  it('저장된 설정을 앱 시작 때 바로 건다(제목 화면부터)', () => {
    localStorage.setItem('acres-game.ui', JSON.stringify({ colorVision: 'safe', textScale: 1.3 }));
    new AppV2(document.getElementById('app') as HTMLElement);
    expect(document.documentElement.dataset.vision).toBe('safe');
    expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1.3');
    expect(colorVision()).toBe('safe');
  });

  it('설정을 바꾸면 문서 속성·지도 색이 바뀌고 다음 실행에도 남는다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    expect(document.documentElement.dataset.vision).toBe('normal');
    expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1');
    const update = (app as unknown as { updateSettings(p: object): void }).updateSettings.bind(app);
    update({ colorVision: 'safe', textScale: 1.15 });
    expect(document.documentElement.dataset.vision).toBe('safe');
    expect(document.documentElement.style.getPropertyValue('--text-scale')).toBe('1.15');
    expect(sideColors()).toBe(SIDE_COLORS.safe);
    expect(JSON.parse(localStorage.getItem('acres-game.ui')!)).toMatchObject({ colorVision: 'safe', textScale: 1.15 });
    update({ colorVision: 'normal' });
    expect(sideColors()).toBe(SIDE_COLORS.normal);
  });
});
