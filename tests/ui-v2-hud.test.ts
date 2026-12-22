// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { DEFAULT_UI_SETTINGS, buildHudModel, weatherView } from '../src/ui/model';
import { AppV2 } from '../src/ui-v2';
import { FIELD_BOTTOM_FORBIDDEN, worldHudModel } from '../src/ui-v2/world-model';

/**
 * v2 HUD 분리: 월드맵 하단은 `영지로` + 행군/군대/건설만, 영웅·상점·부대 편성 금지.
 * 상단은 자원 알약 3줄(+시간당) + 엽전·선물, 우상단 2×2 메뉴·프로필, 우측 큐(건설·모집·보상).
 */

const SKINS = ['default', 'korea', 'steppe'] as const;

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army[0].count = 12;
  return state;
}

async function loadApp(state: GameState): Promise<HTMLElement> {
  localStorage.setItem('acres-game.ui', JSON.stringify(DEFAULT_UI_SETTINGS));
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new AppV2(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return root;
}

describe('v2 HUD 모델', () => {
  it.each(SKINS)('%s: 하단은 영지로 + 군대, 금지 버튼 없음', (skinId) => {
    const skin = getSkin(skinId);
    const state = playing();
    const hud = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const model = worldHudModel(skin, state, hud);
    expect(model.bottomLeft.map((i) => i.action)).toEqual(['toggle-view']);
    expect(model.bottomRight.map((i) => i.action)).toEqual(['open:troops']);
    expect(model.march).toBeNull();
    const bottom = [...model.bottomLeft, ...model.bottomRight].map((i) => i.action);
    for (const banned of FIELD_BOTTOM_FORBIDDEN) expect(bottom).not.toContain(banned);
    expect(model.resources.map((r) => r.id)).toEqual(['food', 'wood', 'stone']);
    expect(model.extras.map((x) => x.id)).toEqual(['coin', 'gift']);
    expect(model.queue[0].id).toBe('reward');
    expect(model.quest?.action).toBe('open:quest');
    expect(model.menu.map((m) => m.action)).toEqual(expect.arrayContaining(['open:menu', 'open:help', 'open:shop']));
  });
});

describe('v2 월드맵 화면(jsdom)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  it('월드맵은 v2 HUD 로 그리고 기존 HUD 는 없다', async () => {
    const root = await loadApp(playing());
    expect(root.querySelector('.v2-root .v2-stage[data-view="field"]')).toBeTruthy();
    expect(root.querySelector('.hud')).toBeNull();
    expect(root.querySelectorAll('.v2-res-pill')).toHaveLength(3);
    expect(root.querySelectorAll('.v2-extra-pill')).toHaveLength(2);
    expect(root.querySelector('.v2-menu-btn')).toBeTruthy();
    expect(root.querySelectorAll('.v2-queue-btn').length).toBeGreaterThanOrEqual(1);
    expect(root.querySelector('.v2-toast-slot')).toBeTruthy();
    const bottom = [...root.querySelectorAll<HTMLElement>('.v2-bottom [data-action]')].map((b) => b.dataset.action);
    expect(bottom[0]).toBe('toggle-view');
    expect(bottom[bottom.length - 1]).toBe('open:troops');
    expect(root.querySelector('.v2-home')?.textContent).toContain('영지로');
    for (const banned of FIELD_BOTTOM_FORBIDDEN) expect(root.querySelector(`.v2-bottom [data-action="${banned}"]`)).toBeNull();
  });

  it('2×2 메뉴 드롭다운에 설정·안내·상점', async () => {
    const root = await loadApp(playing());
    root.querySelector<HTMLButtonElement>('.v2-menu-btn')?.click();
    const items = [...root.querySelectorAll<HTMLElement>('.v2-dropdown [data-action]')].map((b) => b.dataset.action);
    expect(items).toEqual(expect.arrayContaining(['open:menu', 'open:help', 'open:shop']));
    root.querySelector<HTMLButtonElement>('.v2-menu-btn')?.click();
    expect(root.querySelector('.v2-dropdown')).toBeNull();
  });

  it('`영지로` → v2 영지 안 화면(2단계), 다시 월드맵으로 돌아오면 v2 월드맵', async () => {
    const root = await loadApp(playing());
    root.querySelector<HTMLButtonElement>('.v2-home')?.click();
    await vi.waitFor(() => expect(root.querySelector('.stage[data-view="interior"]')).toBeTruthy());
    expect(root.querySelector('.v2-root .v2-castle')).toBeTruthy();
    expect(root.querySelector('.castle-view')).toBeNull();
    const back = root.querySelector<HTMLButtonElement>('[data-action="toggle-view"]');
    expect(back).toBeTruthy();
    back?.click();
    await vi.waitFor(() => expect(root.querySelector('.v2-root .v2-stage[data-view="field"]')).toBeTruthy());
  });
});
