// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { DEFAULT_UI_SETTINGS, normalizeSettings, SCREEN_FIT_OPTIONS } from '../src/ui/model';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { createGame, chooseStart } from '../src/core/game';
import { getSkin } from '../src/skins';

/**
 * 화면 맞춤 설정: 기본은 기기·창 화면을 꽉 채우고(fill),
 * 설정에서 예전 세로 9:16 무대(portrait)로 되돌릴 수 있다.
 */

describe('화면 맞춤 설정 정규화', () => {
  it('기본값은 꽉 채움(fill)이다', () => {
    expect(DEFAULT_UI_SETTINGS.screenFit).toBe('fill');
    expect(normalizeSettings(null).screenFit).toBe('fill');
    expect(normalizeSettings({}).screenFit).toBe('fill');
  });

  it('저장된 portrait 는 유지하고, 알 수 없는 값은 fill 로 되돌린다', () => {
    expect(normalizeSettings({ screenFit: 'portrait' }).screenFit).toBe('portrait');
    expect(normalizeSettings({ screenFit: 'landscape' }).screenFit).toBe('fill');
    expect(normalizeSettings({ screenFit: 3 }).screenFit).toBe('fill');
    expect(SCREEN_FIT_OPTIONS).toEqual(['fill', 'portrait']);
  });
});

describe('설정 패널의 화면 맞춤 칩', () => {
  it('꽉 채움 / 세로 9:16 칩을 주고, 누르면 설정을 바꾼다', () => {
    const state = createGame('normal', 4242);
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
    const panel = panelFor('menu', ctx, 'settings');
    const row = panel.body.querySelector('[data-setting="screenFit"]');
    expect(row).toBeTruthy();
    const fill = row?.querySelector('[data-fit="fill"]') as HTMLButtonElement;
    const portrait = row?.querySelector('[data-fit="portrait"]') as HTMLButtonElement;
    expect(fill.getAttribute('aria-pressed')).toBe('true');
    expect(portrait.getAttribute('aria-pressed')).toBe('false');
    portrait.click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ screenFit: 'portrait' });
  });
});

describe('게임 화면에 화면 맞춤이 반영된다', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  async function startEasy(): Promise<HTMLElement> {
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const easy = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('쉬움')) as HTMLButtonElement;
    easy.click();
    await vi.waitFor(() => {
      expect(root.querySelector('.game')).toBeTruthy();
    });
    return root;
  }

  it('기본은 data-fit="fill"', async () => {
    const root = await startEasy();
    expect((root.querySelector('.game') as HTMLElement).dataset.fit).toBe('fill');
  });

  it('저장된 설정이 portrait 면 data-fit="portrait"', async () => {
    localStorage.setItem('acres-game.ui', JSON.stringify({ screenFit: 'portrait' }));
    const root = await startEasy();
    expect((root.querySelector('.game') as HTMLElement).dataset.fit).toBe('portrait');
  });
});
