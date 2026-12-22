// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { buildHud } from '../src/ui/hud';
import { CASTLE_DOCK, WORLD_DOCK, badgeText, dockActions, isDockVisible, nextMarchDrawer } from '../src/ui/hud-layout';
import { DEFAULT_UI_SETTINGS, buildHudModel, constructingCount, weatherView } from '../src/ui/model';
import { chooseStart, createGame } from '../src/core/game';
import { startAttackMarch } from '../src/core/march';
import { BrowserStorage, saveGame } from '../src/core/save';
import { getSkin, uiTheme } from '../src/skins';
import type { GameState } from '../src/core/types';
import { corridor } from './support-territory';

/**
 * HUD 분리: 월드맵(field) vs 영지 안(interior) 버튼 가시성과 행군 드로어 토글.
 * - 월드맵: 우하단 독 = 행군(배지)·건설중인 내역(배지). 영웅·상점·부대 편성은 없다.
 * - 영지 안: 영웅·상점·부대 편성 독이 영지 화면 위에 뜨고, 월드맵 복귀 버튼이 보인다.
 * - 행군 목록은 기본 접힘, `행군` 버튼으로 펼치고 바깥 클릭·닫기 버튼으로 접는다.
 */

const SKINS = ['default', 'korea', 'steppe'] as const;

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.resources.wood = 50_000;
  state.resources.stone = 50_000;
  state.resources.food = 50_000;
  state.army[0].count = 12;
  return state;
}

function withMarch(): GameState {
  const state = playing();
  const { enemy } = corridor(state, 6);
  const result = startAttackMarch(state, enemy);
  expect(result.ok).toBe(true);
  return state;
}

function dockOf(root: ParentNode): string[] {
  return [...root.querySelectorAll<HTMLElement>('.hud-right [data-action]')].map((b) => b.dataset.action ?? '');
}

type AppInternals = { selectTile(index: number): void };
let lastApp: AppInternals | null = null;

async function loadApp(state: GameState, screenFit: 'fill' | 'portrait' = 'fill'): Promise<HTMLElement> {
  localStorage.setItem('acres-game.ui', JSON.stringify({ ...DEFAULT_UI_SETTINGS, screenFit }));
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  lastApp = app as unknown as AppInternals;
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return root;
}

function click(root: ParentNode, selector: string): void {
  const node = root.querySelector(selector) as HTMLElement | null;
  expect(node, selector).toBeTruthy();
  node!.click();
}

function pointerDown(target: Element): void {
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
}

function drawer(root: ParentNode): HTMLElement {
  return root.querySelector('.march-list') as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
});

describe('hud-layout: 화면 모드별 독 버튼', () => {
  it('월드맵은 행군·군대·건설중인 내역만, 영지 안은 영웅·상점·부대 편성만', () => {
    expect(dockActions('field')).toEqual(['toggle-march', 'open:troops', 'open:interior']);
    expect(dockActions('interior')).toEqual(['open:heroes', 'open:shop', 'open:army']);
    for (const action of ['open:heroes', 'open:shop', 'open:army'] as const) {
      expect(isDockVisible(action, 'field')).toBe(false);
      expect(isDockVisible(action, 'interior')).toBe(true);
    }
    for (const action of WORLD_DOCK) expect(isDockVisible(action, 'interior')).toBe(false);
    // 외부 영토·정찰 화면(본성 아님)에는 영지 독이 없다
    expect(dockActions('interior', false)).toEqual([]);
    expect(isDockVisible('open:heroes', 'interior', false)).toBe(false);
    expect(dockActions('field', false)).toEqual(WORLD_DOCK);
    expect(WORLD_DOCK.some((a) => CASTLE_DOCK.includes(a))).toBe(false);
  });

  it('배지 문자열: 0 은 숨김, 99 초과는 99+', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(-1)).toBe('');
    expect(badgeText(3)).toBe('3');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(120)).toBe('99+');
  });

  it('행군 드로어 상태 전이: 토글·닫기·바깥 클릭·화면 전환·행군 없음', () => {
    expect(nextMarchDrawer(false, { type: 'toggle' })).toBe(true);
    expect(nextMarchDrawer(true, { type: 'toggle' })).toBe(false);
    expect(nextMarchDrawer(true, { type: 'close' })).toBe(false);
    expect(nextMarchDrawer(true, { type: 'pointer', inside: true })).toBe(true);
    expect(nextMarchDrawer(true, { type: 'pointer', inside: false })).toBe(false);
    expect(nextMarchDrawer(false, { type: 'pointer', inside: true })).toBe(false);
    expect(nextMarchDrawer(true, { type: 'view', mode: 'interior' })).toBe(false);
    expect(nextMarchDrawer(true, { type: 'view', mode: 'field' })).toBe(true);
    expect(nextMarchDrawer(true, { type: 'marches', count: 0 })).toBe(false);
    expect(nextMarchDrawer(true, { type: 'marches', count: 2 })).toBe(true);
  });
});

describe('buildHud: 스킨 3종에서 모드별 버튼', () => {
  for (const skinId of SKINS) {
    it(`${skinId}: 월드맵 독은 행군·군대·건설 3개(배지), 영지 독은 영웅·상점·부대 편성`, () => {
      const skin = getSkin(skinId);
      const state = withMarch();
      state.buildings[0].buildEndsAt = state.clockMinutes + 30;
      const view = weatherView(skin, state, DEFAULT_UI_SETTINGS);

      const fieldHud = buildHud(buildHudModel(skin, state, view, 'field'), uiTheme(skin), { action: () => {} });
      expect(dockOf(fieldHud)).toEqual(['toggle-march', 'open:troops', 'open:interior']);
      expect(fieldHud.querySelector('.hud-right')?.classList.contains('world-dock')).toBe(true);
      for (const hidden of ['open:heroes', 'open:army']) expect(fieldHud.querySelector(`[data-action="${hidden}"]`)).toBeNull();
      // 상점은 엽전 `+` 로만 남고 독에는 없다
      expect(fieldHud.querySelector('.hud-right [data-action="open:shop"]')).toBeNull();
      const march = fieldHud.querySelector('[data-action="toggle-march"]') as HTMLElement;
      expect(march.querySelector('.dock-badge')?.textContent).toBe(String(state.marches.length));
      expect(march.getAttribute('aria-expanded')).toBe('false');
      const builds = fieldHud.querySelector('.hud-right [data-action="open:interior"]') as HTMLElement;
      expect(builds.querySelector('.dock-badge')?.textContent).toBe(String(constructingCount(state)));
      expect(constructingCount(state)).toBeGreaterThanOrEqual(1);

      const castleHud = buildHud(buildHudModel(skin, state, view, 'interior'), uiTheme(skin), { action: () => {} });
      expect(dockOf(castleHud)).toEqual(['open:heroes', 'open:shop', 'open:army']);
      expect(castleHud.querySelector('.hud-right')?.classList.contains('castle-dock')).toBe(true);
      expect(castleHud.querySelector('[data-action="toggle-march"]')).toBeNull();
      expect(castleHud.querySelector('.mode-btn')?.getAttribute('aria-label')).toBe('월드맵으로 돌아가기');
    });
  }

  it('진행 중인 행군·건설이 없으면 배지를 숨긴다', () => {
    const skin = getSkin('default');
    const state = playing();
    const hud = buildHud(buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field'), uiTheme(skin), {
      action: () => {},
    });
    for (const badge of hud.querySelectorAll<HTMLElement>('.dock-badge')) expect(badge.hidden).toBe(true);
  });
});

describe('App: 행군 드로어 토글과 영지 진입', () => {
  for (const fit of ['fill', 'portrait'] as const) {
    it(`screenFit=${fit}: 행군 목록은 접혀 있다가 버튼으로 펼치고, 바깥 클릭·닫기로 접힌다`, async () => {
      const root = await loadApp(withMarch(), fit);
      expect((root.querySelector('.game') as HTMLElement).dataset.fit).toBe(fit);
      expect(dockOf(root)).toEqual(['toggle-march', 'open:troops', 'open:interior']);

      // 기본: 접힘(목록 DOM 은 있지만 숨김)
      expect(drawer(root).hidden).toBe(true);
      expect(drawer(root).dataset.open).toBe('false');

      click(root, '[data-action="toggle-march"]');
      expect(drawer(root).hidden).toBe(false);
      expect(drawer(root).dataset.open).toBe('true');
      expect(root.querySelector('[data-action="toggle-march"]')?.getAttribute('aria-expanded')).toBe('true');

      // 드로어 안을 눌러도 접히지 않는다
      pointerDown(drawer(root).querySelector('.march-item') as Element);
      expect(drawer(root).hidden).toBe(false);

      // 바깥(지도) 클릭 → 접힘
      pointerDown(root.querySelector('.map-canvas') as Element);
      expect(drawer(root).hidden).toBe(true);
      expect(root.querySelector('[data-action="toggle-march"]')?.getAttribute('aria-expanded')).toBe('false');

      // 다시 펼치고 닫기 버튼 → 접힘
      click(root, '[data-action="toggle-march"]');
      expect(drawer(root).hidden).toBe(false);
      click(root, '[data-action="close-march"]');
      expect(drawer(root).hidden).toBe(true);

      // 버튼을 두 번 누르면 토글
      click(root, '[data-action="toggle-march"]');
      click(root, '[data-action="toggle-march"]');
      expect(drawer(root).hidden).toBe(true);
    });
  }

  it('펼친 상태로 영지에 들어가면 접히고, 영지 안에는 영웅·상점·부대 편성과 월드맵 복귀 버튼이 보인다', async () => {
    const root = await loadApp(withMarch());
    click(root, '[data-action="toggle-march"]');
    expect(drawer(root).hidden).toBe(false);

    click(root, '[data-action="toggle-view"]');
    const stage = root.querySelector('.stage') as HTMLElement;
    expect(stage.dataset.view).toBe('interior');
    expect(dockOf(root)).toEqual(['open:heroes', 'open:shop', 'open:army']);
    expect(root.querySelector('[data-action="toggle-march"]')).toBeNull();
    // 영지 화면에서는 남은 시간 표시만(드로어 아님)
    expect(drawer(root).hidden).toBe(false);
    expect(drawer(root).dataset.open).toBeUndefined();
    const back = root.querySelector('.territory-back') as HTMLButtonElement;
    expect(back.getAttribute('aria-label')).toBe('월드맵으로 돌아가기');
    expect(back.querySelector('.back-label')?.textContent).toBe('월드맵으로');

    // 영지 독 버튼이 실제 패널을 연다
    click(root, '.castle-dock [data-action="open:heroes"]');
    expect(root.querySelector('[data-panel="heroes"]')).toBeTruthy();
    click(root, '[data-action="close-modal"], .modal-close');
    click(root, '.castle-dock [data-action="open:army"]');
    expect(root.querySelector('[data-panel="army"]')).toBeTruthy();
    click(root, '[data-action="close-modal"], .modal-close');

    // 월드맵 복귀 → 드로어는 접힌 채, 월드맵 독으로 돌아온다
    click(root, '.territory-back');
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('field');
    expect(dockOf(root)).toEqual(['toggle-march', 'open:troops', 'open:interior']);
    expect(drawer(root).hidden).toBe(true);
  });

  it('외부 영토에 들어가면 영지 독(영웅·상점·부대 편성)은 숨고 월드맵 복귀 버튼만 남는다', async () => {
    const state = playing();
    const { end } = corridor(state, 4);
    const root = await loadApp(state);
    lastApp!.selectTile(end);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!.click();
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('interior');
    expect(root.querySelector('.holding-view')).toBeTruthy();
    expect(dockOf(root)).toEqual([]);
    expect(root.querySelector('.castle-dock [data-action="open:heroes"]')).toBeNull();
    expect(root.querySelector('.territory-back')?.getAttribute('aria-label')).toBe('월드맵으로 돌아가기');
  });

  it('행군이 없으면 행군 버튼은 안내만 하고 드로어를 만들지 않는다', async () => {
    const root = await loadApp(playing());
    click(root, '[data-action="toggle-march"]');
    expect(root.querySelector('.march-list')).toBeNull();
    expect(root.querySelector('.toast')?.textContent).toContain('행군이 없습니다');
  });

  it('건설중인 내역 버튼은 건설 패널을 연다', async () => {
    const root = await loadApp(playing());
    click(root, '.world-dock [data-action="open:interior"]');
    expect(root.querySelector('[data-panel="interior"]')).toBeTruthy();
  });
});
