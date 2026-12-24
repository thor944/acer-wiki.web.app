// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { chooseStart, createGame } from '../src/core/game';
import { DEFAULT_UI_SETTINGS, normalizeSettings } from '../src/ui/model';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { getSkin } from '../src/skins';

/** M6 ⑤: 설정 > FPS 표시 — 실기기 성능 확인용 화면 구석 표시 */

describe('FPS 표시 설정', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });
  afterEach(() => vi.unstubAllGlobals());

  it('기본은 꺼짐, 설정 창에 스위치가 있다', () => {
    expect(DEFAULT_UI_SETTINGS.showFps).toBe(false);
    expect(normalizeSettings({ showFps: true }).showFps).toBe(true);
    expect(normalizeSettings({ showFps: 'yes' }).showFps).toBe(false);
    const state = createGame('normal', 1);
    chooseStart(state, state.startCandidates[0]);
    const ctx: PanelContext = {
      skin: getSkin('default'),
      state,
      settings: DEFAULT_UI_SETTINGS,
      skinId: 'default',
      updateSettings: vi.fn(),
      selectSkin: vi.fn(),
      focusTile: vi.fn(),
      act: vi.fn(),
    };
    const toggle = panelFor('menu', ctx, 'settings').body.querySelector('[data-setting="showFps"] [data-action="toggle-fps"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ showFps: true });
  });

  it('켜면 화면 구석에 측정값을 띄우고 0.5초마다 바꾸며, 끄면 루프와 표시를 없앤다', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const app = new AppV2(document.getElementById('app') as HTMLElement);
    const update = (app as unknown as { updateSettings(p: object): void }).updateSettings.bind(app);
    expect(document.querySelector('.fps-meter')).toBeNull();
    update({ showFps: true });
    const meter = document.querySelector('.fps-meter')!;
    expect(meter.textContent).toBe('측정 중…');
    let t = 0;
    for (let i = 0; i < 40; i++) frames[frames.length - 1]((t += 1000 / 60));
    expect(meter.textContent).toMatch(/^60 fps · 최장 17ms · 끊김 0%$/);
    update({ showFps: false });
    expect(document.querySelector('.fps-meter')).toBeNull();
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
  });

  it('저장된 설정이 켜져 있으면 앱 시작 때 바로 띄운다', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    localStorage.setItem('acres-game.ui', JSON.stringify({ showFps: true }));
    new AppV2(document.getElementById('app') as HTMLElement);
    expect(document.querySelector('.fps-meter')).toBeTruthy();
  });
});
