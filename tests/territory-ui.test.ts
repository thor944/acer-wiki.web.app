// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, SAVE_KEY, saveGame } from '../src/core/save';
import { addReserve } from '../src/core/management';
import { capitalIndex, ensureHolding } from '../src/core/territory';
import { tileInfo } from '../src/ui/model';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import type { GameState } from '../src/core/types';
import { corridor } from './support-territory';
import { useLegacyMarchSpeeds } from './support-legacy-march';

useLegacyMarchSpeeds();

/**
 * v6 영토 진입 화면(본성 마당·외부 영토 배치)과 행군(출정·주둔 이동·실시간 카운트다운·배속).
 */

type AppInternals = { selectTile(index: number): void; tick(): void; state: GameState };

function base(): { state: GameState; path: number[]; enemy: number; end: number } {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  state.resources.wood = 50_000;
  state.resources.stone = 50_000;
  state.resources.food = 50_000;
  state.army[0].count = 12;
  const c = corridor(state, 6);
  return { state, ...c };
}

async function loadApp(state: GameState): Promise<{ app: App; root: HTMLElement; internals: AppInternals }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { app, root, internals: app as unknown as AppInternals };
}

function saved(): GameState {
  return JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
});

describe('진입: 팝업 목록 대신 전용 화면으로 전환', () => {
  it('내 본성에서 진입 → 본성 마당 화면, 좌하단 월드맵 버튼 → 필드', async () => {
    const { state } = base();
    const { root, internals } = await loadApp(state);
    internals.selectTile(capitalIndex(state));
    const popup = root.querySelector('.popup') as HTMLElement;
    const enter = [...popup.querySelectorAll<HTMLButtonElement>('.toggle-btn')].find((b) => b.textContent?.includes('참가'))!;
    enter.click();
    expect(root.querySelector('[data-panel]')).toBeNull();
    const view = root.querySelector('.castle-view') as HTMLElement;
    expect(view).toBeTruthy();
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('interior');
    // 월드맵으로 돌아가기는 좌하단 HUD 버튼 하나로 고정된다(제목줄에는 없다).
    expect(view.querySelector('.territory-head button')).toBeNull();
    const back = root.querySelector('[data-action="world-map"]') as HTMLButtonElement;
    expect(back.closest('.hud-left')).toBeTruthy();
    back.click();
    expect(root.querySelector('.territory-view')).toBeNull();
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('field');
  });

  it('외부 영토에서 진입 → 3×3 배치 화면: 가운데 주둔 표식, 건설 팝업에서 초소를 짓는다', async () => {
    const { state, end } = base();
    const { root, internals } = await loadApp(state);
    internals.selectTile(end);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!.click();
    const view = root.querySelector('.holding-view') as HTMLElement;
    expect(view).toBeTruthy();
    expect(view.dataset.index).toBe(String(end));
    // 빈 터(+) 없이 가운데 표식 + 빈 자리. 건물은 건설 팝업에서 고르면 정해진 자리에 선다.
    expect(view.querySelector('.holding-yard .yard-empty')).toBeNull();
    expect(view.querySelectorAll('.holding-yard .yard-cell, .holding-yard .yard-lot')).toHaveLength(specs.territory.holding.cols * specs.territory.holding.rows);
    expect(view.querySelector(`.yard-core[data-cell="${specs.territory.holding.coreCell}"]`)).toBeTruthy();
    // 기본 시트는 수비 부대(주둔) 배치
    expect(root.querySelector('.yard-sheet[data-sheet="garrison"]')).toBeTruthy();
    (view.querySelector('[data-action="open-build"]') as HTMLButtonElement).click();
    const popup = root.querySelector('.build-popup.holding-build') as HTMLElement;
    expect([...popup.querySelectorAll<HTMLElement>('.build-row')].map((r) => r.dataset.building)).toEqual(['outpost', 'palisade', 'depot']);
    (root.querySelector('.build-tab[data-tab="resource"]') as HTMLButtonElement).click();
    expect([...root.querySelectorAll<HTMLElement>('.build-popup .build-row')].map((r) => r.dataset.building)).toEqual(['farm', 'lumberMill', 'quarry']);
    expect(root.querySelector('.build-popup .build-slots')?.textContent).toContain('농장 0/5 · 벌목장 0/5 · 채석장 0/5');
    (root.querySelector('.build-tab[data-tab="facility"]') as HTMLButtonElement).click();
    (root.querySelector('.build-popup [data-action="hbuild:outpost"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(saved().holdings.find((h) => h.index === end)?.buildings[0]).toMatchObject({ id: 'outpost', cell: specs.territory.holding.layout.outpost, level: 0 }));
    expect(root.querySelector('.holding-yard [data-building="outpost"].building')).toBeTruthy();
  });
});

describe('행군 UI: 1칸 시간·카운트다운·배속', () => {
  it('적 영지 점령 토글에 도착 예상이 뜨고, 누르면 출정해 행군 목록이 1초마다 줄어든다', async () => {
    const { state, enemy } = base();
    const info = tileInfo(getSkin('default'), state, enemy)!;
    const attack = info.actions.find((a) => a.id === 'attack')!;
    expect(attack.disabled).toBeFalsy();
    expect(attack.detail).toBe('도착 6:46 · 7칸');
    const { root, internals } = await loadApp(state);
    internals.selectTile(enemy);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('정복'))!.click();
    // 월드맵에서는 `행군` 버튼을 눌러야 목록 드로어가 펼쳐진다.
    expect(root.querySelector('.march-list')).toBeNull();
    expect(root.querySelector('.march-btn .hud-count')?.textContent).toBe('1');
    (root.querySelector('[data-action="toggle:march"]') as HTMLButtonElement).click();
    const item = root.querySelector('.march-list .march-item.attack') as HTMLElement;
    expect(item).toBeTruthy();
    expect(item.querySelector('.march-meta')?.textContent).toContain('7칸 · 58초/칸');
    expect(item.querySelector('.march-eta')?.textContent).toBe('6:46');
    internals.tick();
    expect(root.querySelector('.march-item .march-eta')?.textContent).toBe('6:45');
    // 배속 ×2 → 다음 틱은 2초
    (root.querySelector('[data-action="march-speed"]') as HTMLButtonElement).click();
    expect(root.querySelector('[data-action="march-speed"]')?.textContent).toBe('×2');
    internals.tick();
    expect(root.querySelector('.march-item .march-eta')?.textContent).toBe('6:43');
    // 시간 보내기 → 도착·전투 보고가 뜨고 귀환 중
    const time = [...root.querySelectorAll<HTMLButtonElement>('.controls button')].find((b) => b.textContent?.includes('시간'))!;
    time.click();
    expect(root.querySelector('.battle-overlay, .battle')).toBeTruthy();
    expect(internals.state.marchLog.some((r) => r.kind === 'attack')).toBe(true);
  });

  it('외부 영토로 대기 병력을 보내면 초소 가속과 기본 시간이 함께 표시된다', async () => {
    const { state, end } = base();
    addReserve(state, 'long_spear', 10, 1);
    const holding = ensureHolding(state, end);
    holding.buildings.push({ id: 'outpost', cell: 0, level: 1, buildEndsAt: null });
    const { root, internals } = await loadApp(state);
    internals.selectTile(end);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!.click();
    const eta = root.querySelector('.transfer-eta') as HTMLElement;
    // 본성 → 초소: 6칸 × 58초 = 5:48 → ×4 가속 1:27
    expect(eta.textContent).toBe('6칸 · 58초/칸 · 도착 1:27 (초소 ×4 · 기본 5:48)');
    const input = root.querySelector('.transfer-count') as HTMLInputElement;
    input.value = '4';
    input.dispatchEvent(new Event('input'));
    (root.querySelector('[data-action="transfer"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(saved().marches[0]).toMatchObject({ kind: 'transfer', to: end, speedMul: 4 }));
    const item = root.querySelector('.march-item.transfer') as HTMLElement;
    expect(item.querySelector('.march-meta')?.textContent).toContain('초소 ×4 (기본 5:48)');
    for (let i = 0; i < 87; i += 1) internals.tick();
    expect(internals.state.holdings.find((h) => h.index === end)?.garrison).toEqual([{ soldierId: 'long_spear', level: 1, count: 4 }]);
    expect(root.querySelector('.march-list')).toBeNull();
  });
});

describe('v6.1 영토 장면: 본성 성벽 · 외부 영토 판 · 미점령 영지 적군', () => {
  it('본성은 탑·성벽·성문으로 둘러싼 마당이고, 본청은 위쪽 가운데 2칸이다', async () => {
    const { state } = base();
    const { root, internals } = await loadApp(state);
    internals.selectTile(capitalIndex(state));
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!.click();
    const castle = root.querySelector('.castle-scene .castle') as HTMLElement;
    const C = specs.territory.castle;
    // 모서리 4 + 좌우 가운데 2 = 탑 6개, 성문 1개(성벽 버튼)
    expect(castle.querySelectorAll('.wall-piece.tower')).toHaveLength(6);
    expect(castle.querySelectorAll('.castle-wall')).toHaveLength(1);
    expect(castle.querySelectorAll('.wall-piece.wallH, .wall-piece.wallV').length).toBe(2 * C.cols + 2 * (C.rows - 1) - 2);
    expect(castle.querySelector('.yard-keep .scene-sprite svg')).toBeTruthy();
    // 성벽 조각을 눌러도 성벽 정보 시트가 뜬다
    (castle.querySelector('.wall-piece.tower') as HTMLElement).click();
    expect(root.querySelector('.yard-sheet[data-sheet="castleWall"]')).toBeTruthy();
  });

  it('외부 영토 판에 주둔 병력이 아군 병사 그림으로 선다', async () => {
    const { state, end } = base();
    const holding = ensureHolding(state, end);
    holding.garrison.push({ soldierId: 'long_spear', level: 1, count: 6 });
    const { root, internals } = await loadApp(state);
    internals.selectTile(end);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!.click();
    const units = root.querySelectorAll<HTMLElement>('.holding-yard .scene-unit.ally');
    expect(units.length).toBe(6);
    expect([...units].reduce((s, u) => s + Number(u.querySelector('.scene-count')?.textContent), 0)).toBe(6);
  });

  it('미점령 적 영지에 진입하면 적군이 판 위에 서고, 점령을 누르면 출정해 필드로 돌아간다', async () => {
    const { state, enemy } = base();
    const { root, internals } = await loadApp(state);
    internals.selectTile(enemy);
    const enter = [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('참가'))!;
    expect(enter.disabled).toBe(false);
    enter.click();
    const view = root.querySelector('.scout-view') as HTMLElement;
    expect(view).toBeTruthy();
    expect(view.dataset.index).toBe(String(enemy));
    const units = view.querySelectorAll<HTMLElement>('.scout-board .scene-unit.enemy');
    expect(units.length).toBeGreaterThan(0);
    const total = [...units].reduce((s, u) => s + Number(u.querySelector('.scene-count')?.textContent), 0);
    expect(view.querySelector('.yard-sheet[data-sheet="scout"] .sheet-lv')?.textContent).toContain(`${total}기`);
    (view.querySelector('[data-action="attack"]') as HTMLButtonElement).click();
    expect(root.querySelector('.territory-view')).toBeNull();
    expect(internals.state.marches[0]).toMatchObject({ kind: 'attack', to: enemy });
  });
});
