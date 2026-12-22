// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { buildHud, hudButtonSet } from '../src/ui/hud';
import { DEFAULT_UI_SETTINGS, buildHudModel, drawerFor, marchSummary, tileInfo, tilePerHour, toggleDrawer, weatherView } from '../src/ui/model';
import { castleCamp, CAMP_PER_SIDE } from '../src/ui/territory-view';
import { marchArrowHead } from '../src/skins/default/march-motion';
import { chooseStart, createGame } from '../src/core/game';
import { startAttackMarch } from '../src/core/march';
import { BrowserStorage, saveGame } from '../src/core/save';
import { getSkin, uiTheme } from '../src/skins';
import { specs } from '../src/spec';
import type { GameState } from '../src/core/types';
import { corridor } from './support-territory';
import { useLegacyMarchSpeeds } from './support-legacy-march';

useLegacyMarchSpeeds();

/**
 * 월드맵/영지 HUD 정리(9만 에이커식 배치).
 * - 월드맵: 영웅·상점·부대 편성 숨김, `건설중인 내역`·`행군` 버튼(배지) + 누를 때만 펼치는 드로어
 * - 영지 안: 영웅·상점·부대 편성 + 좌하단 `월드맵으로 돌아가기`
 */

const SKINS = ['default', 'korea', 'steppe'] as const;
type AppInternals = { selectTile(index: number): void; tick(): void; state: GameState };

function playing(): GameState {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function withMarch(): { state: GameState; enemy: number } {
  const state = playing();
  state.resources.food = 50_000;
  state.army[0].count = 12;
  const { enemy } = corridor(state, 6);
  const result = startAttackMarch(state, enemy);
  expect(result.ok).toBe(true);
  return { state, enemy };
}

function hudFor(skinId: string, state: GameState, mode: 'field' | 'interior', drawer: 'march' | 'builds' | null = null): HTMLElement {
  const skin = getSkin(skinId);
  const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), mode, drawer);
  return buildHud(model, uiTheme(skin), { action: () => {} });
}

const actionsOf = (root: ParentNode, sel: string): string[] =>
  [...root.querySelectorAll<HTMLElement>(`${sel} [data-action]`)].map((b) => b.dataset.action ?? '').filter((a) => !a.startsWith('open:interior'));

async function loadApp(state: GameState): Promise<{ root: HTMLElement; internals: AppInternals }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { root, internals: app as unknown as AppInternals };
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
});

describe('화면 모드별 버튼 노출', () => {
  it('버튼 표: 월드맵은 지도·건설중인 내역·행군, 영지는 영웅·상점·부대 편성 + 월드맵으로', () => {
    expect(hudButtonSet('field')).toEqual({
      left: ['jump-capital', 'open:alert', 'toggle-view'],
      right: ['open:minimap', 'toggle:builds', 'toggle:march'],
    });
    expect(hudButtonSet('interior')).toEqual({ left: ['world-map'], right: ['open:heroes', 'open:shop', 'open:army'] });
  });

  it.each(SKINS)('%s 스킨: 월드맵에서는 영웅·상점·부대 편성이 숨고, 행군 버튼이 우하단 끝에 있다', (skinId) => {
    const hud = hudFor(skinId, playing(), 'field');
    const right = actionsOf(hud, '.hud-right');
    expect(right).toEqual(['open:minimap', 'toggle:builds', 'toggle:march']);
    for (const hidden of ['open:heroes', 'open:army']) expect(hud.querySelector(`.hud-right [data-action="${hidden}"]`)).toBeNull();
    expect(hud.querySelector('.hud-right [data-action="open:shop"]')).toBeNull();
    expect(hud.querySelector('.hud-right .square-btn:last-child')?.classList.contains('march-btn')).toBe(true);
    expect(hud.querySelector('[data-action="world-map"]')).toBeNull();
    // 자원·아이콘 바 등 월드맵 HUD 는 그대로
    expect(hud.querySelectorAll('.res-row')).toHaveLength(3);
  });

  it.each(SKINS)('%s 스킨: 영지 안에서는 영웅·상점·부대 편성 + 좌하단 월드맵으로 돌아가기만 보인다', (skinId) => {
    const hud = hudFor(skinId, playing(), 'interior');
    expect(hud.classList.contains('hud-interior')).toBe(true);
    expect(actionsOf(hud, '.hud-right')).toEqual(['open:heroes', 'open:shop', 'open:army']);
    expect(actionsOf(hud, '.hud-left')).toEqual(['world-map']);
    expect(hud.querySelector('.hud-left .world-back-btn')?.getAttribute('aria-label')).toBe('월드맵으로 돌아가기');
    expect(hud.querySelector('[data-action="toggle:march"]')).toBeNull();
    expect(hud.querySelector('.res-panel')).toBeNull();
  });
});

describe('행군·건설중인 내역 배지와 드로어', () => {
  it('행군 요약: 개수와 가장 짧은 남은 시간', () => {
    const state = playing();
    expect(marchSummary(state)).toEqual({ count: 0, nextSeconds: null, nextLabel: '' });
    const { state: busy } = withMarch();
    const summary = marchSummary(busy);
    expect(summary.count).toBe(1);
    expect(summary.nextSeconds).toBeGreaterThan(0);
    expect(summary.nextLabel).toMatch(/^\d+:\d{2}/);
  });

  it('드로어 토글: 같은 버튼은 닫고 다른 버튼은 바꾸며, 영지 화면에서는 늘 닫힌다', () => {
    expect(toggleDrawer(null, 'march')).toBe('march');
    expect(toggleDrawer('march', 'march')).toBeNull();
    expect(toggleDrawer('march', 'builds')).toBe('builds');
    expect(drawerFor('field', 'march')).toBe('march');
    expect(drawerFor('interior', 'march')).toBeNull();
  });

  it('행군 버튼은 진행 개수·최단 남은 시간 배지를 달고, 0개면 배지를 숨긴다', () => {
    const idle = hudFor('default', playing(), 'field');
    const idleBtn = idle.querySelector('.march-btn') as HTMLElement;
    expect((idleBtn.querySelector('.hud-count') as HTMLElement).hidden).toBe(true);
    expect((idleBtn.querySelector('.march-btn-eta') as HTMLElement).hidden).toBe(true);

    const { state } = withMarch();
    const hud = hudFor('default', state, 'field');
    const btn = hud.querySelector('.march-btn') as HTMLElement;
    expect(btn.querySelector('.hud-count')?.textContent).toBe('1');
    expect(btn.querySelector('.march-btn-eta')?.textContent).toBe(marchSummary(state).nextLabel);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('건설중인 내역 버튼은 누를 때만 드로어(슬롯 목록)를 펼친다', () => {
    const state = playing();
    expect(hudFor('default', state, 'field').querySelector('.build-drawer')).toBeNull();
    const open = hudFor('default', state, 'field', 'builds');
    expect(open.querySelector('.build-queue-btn')?.getAttribute('aria-expanded')).toBe('true');
    expect(open.querySelectorAll('.build-drawer .build-slot')).toHaveLength(specs.management.build.slots);
    // 영지 화면에서는 드로어를 그리지 않는다
    expect(hudFor('default', state, 'interior', 'builds').querySelector('.build-drawer')).toBeNull();
  });

  it('앱: 행군 버튼을 누르면 목록 드로어가 펼쳐지고, 다시 누르거나 영지로 들어가면 접힌다', async () => {
    const { state } = withMarch();
    const { root, internals } = await loadApp(state);
    expect(root.querySelector('.march-list')).toBeNull();
    (root.querySelector('[data-action="toggle:march"]') as HTMLButtonElement).click();
    expect(root.querySelector('.march-list.march-drawer .march-item')).toBeTruthy();
    expect(root.querySelector('.march-btn')?.getAttribute('aria-expanded')).toBe('true');
    // 1초 틱에도 드로어는 열린 채 남는다
    internals.tick();
    expect(root.querySelector('.march-drawer')).toBeTruthy();
    // 다시 누르면 닫힌다
    (root.querySelector('[data-action="toggle:march"]') as HTMLButtonElement).click();
    expect(root.querySelector('.march-list')).toBeNull();
    // 건설 드로어와 서로 바뀐다
    (root.querySelector('[data-action="toggle:march"]') as HTMLButtonElement).click();
    (root.querySelector('[data-action="toggle:builds"]') as HTMLButtonElement).click();
    expect(root.querySelector('.march-drawer')).toBeNull();
    expect(root.querySelector('.build-drawer')).toBeTruthy();
    // 영지로 들어가면 월드맵 드로어는 닫히고, 영웅·상점·부대 편성이 나타난다
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    expect(root.querySelector('.build-drawer')).toBeNull();
    expect(root.querySelector('.march-drawer')).toBeNull();
    expect(root.querySelector('.hud [data-action="open:heroes"]')).toBeTruthy();
    // 좌하단 월드맵 버튼으로 돌아오면 다시 숨는다
    (root.querySelector('[data-action="world-map"]') as HTMLButtonElement).click();
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('field');
    expect(root.querySelector('.hud [data-action="open:heroes"]')).toBeNull();
  });
});

describe('타일 정보 카드 · 행군 경로 · 영지 대기 병력', () => {
  it('타일 카드: 종류·좌표·HP·등급·시간당 생산 + 참가/정복', () => {
    const state = playing();
    const skin = getSkin('default');
    const plotTile = state.tiles.find((t) => t.plot && !t.owner)!;
    const info = tileInfo(skin, state, plotTile.index)!;
    const row = (id: string) => info.rows.find((r) => r.id === id)?.value;
    expect(row('kind')).toMatch(/^자원지 · /);
    expect(info.coords).toBe(`(${plotTile.x},${plotTile.y})`);
    expect(row('hp')).not.toBe('—');
    expect(row('level')).toBeTruthy();
    expect(tilePerHour(plotTile)).toBeGreaterThan(0);
    expect(row('yield')).toContain(`+${tilePerHour(plotTile)} `);
    expect(info.actions.filter((a) => a.toggle).map((a) => a.label)).toEqual(['참가', '정복']);
    const plain = state.tiles.find((t) => !t.plot && !t.structure && !t.beast && !t.owner)!;
    expect(tilePerHour(plain)).toBe(0);
    expect(tileInfo(skin, state, plain.index)!.rows.find((r) => r.id === 'yield')?.value).toBe('—');
  });

  it('행군 화살촉: 목적지에 끝이 닿고 진행 방향을 가리킨다', () => {
    const head = marchArrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 4)!;
    expect(head.tip).toEqual({ x: 10, y: 0 });
    expect(head.left.x).toBeCloseTo(6);
    expect(head.right.x).toBeCloseTo(6);
    expect(head.left.y).toBeCloseTo(-head.right.y);
    expect(marchArrowHead({ x: 3, y: 3 }, { x: 3, y: 3 }, 4)).toBeNull();
  });

  it.each(SKINS)('%s 스킨: 본성 성벽 좌우에 대기 병력이 서고, 병력이 없으면 비운다', (skinId) => {
    const skin = getSkin(skinId);
    const state = playing();
    state.reserve.push({ ...state.army[0], heroId: null, equipmentIds: [], count: 30 });
    const camps = castleCamp(skin, state);
    expect(camps.map((c) => c.dataset.camp)).toEqual(['left', 'right']);
    const figures = camps.flatMap((c) => [...c.querySelectorAll('.scene-unit')]);
    expect(figures.length).toBeGreaterThan(1);
    expect(figures.length).toBeLessThanOrEqual(CAMP_PER_SIDE * 2);
    state.army = [];
    state.reserve = [];
    expect(castleCamp(skin, state)).toEqual([]);
  });
});
