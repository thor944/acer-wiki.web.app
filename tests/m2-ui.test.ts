// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, SAVE_KEY, saveGame } from '../src/core/save';
import { DEFAULT_SKIN_ID, getSkin } from '../src/skins';
import { specs } from '../src/spec';
import { yardBuildingIds } from '../src/core/territory';
import type { GameState } from '../src/core/types';

/**
 * M2 + 실기기 피드백 UI.
 * - 첫 화면은 한지 톤 타이틀이고 기본 스킨은 korea.
 * - 내성은 건물 배치 그리드(아이콘)이며, 탭하면 건설·업그레이드 화면으로 들어간다.
 * - 패널 버튼이 실제로 게임 상태를 바꾼다(건설 시작·모집).
 */

function preparedState(): GameState {
  const state = createGame('easy', 777);
  chooseStart(state, state.startCandidates[0]);
  state.resources.food = 3000;
  state.resources.wood = 3000;
  state.resources.stone = 3000;
  state.resources.coin = 3000;
  state.resources.iron = 3000;
  state.buildings.find((b) => b.id === 'barracks')!.level = 1;
  state.buildings.find((b) => b.id === 'heroHall')!.level = 1;
  state.buildings.find((b) => b.id === 'smithy')!.level = 1;
  return state;
}

async function loadApp(): Promise<{ root: HTMLElement }> {
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'));
  expect(load).toBeTruthy();
  (load as HTMLButtonElement).click();
  await vi.waitFor(() => {
    expect(root.querySelector('.stage')).toBeTruthy();
  });
  return { root };
}

function savedState(): GameState {
  return JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
}

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  localStorage.clear();
  await saveGame(preparedState(), new BrowserStorage());
});

describe('타이틀 화면(한지) 과 기본 스킨', () => {
  it('기본 스킨은 korea 이고 한지 시트·인장·난이도 카드가 나온다', async () => {
    expect(DEFAULT_SKIN_ID).toBe('korea');
    localStorage.clear();
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();

    expect(root.querySelector('.title-screen')).toBeTruthy();
    expect(root.querySelector('.title-sheet')).toBeTruthy();
    expect(root.querySelector('.title-seal')?.textContent).toBe(getSkin('korea').strings.seal);
    expect(root.querySelector('h1')?.textContent).toBe('아사달 연대기');
    const difficulties = root.querySelectorAll('.title-difficulties button');
    expect(difficulties).toHaveLength(specs.difficulty.difficulties.length);
    const activeSkin = root.querySelector('.title-skins .chip.active') as HTMLElement | null;
    expect(activeSkin?.dataset.skin).toBe('korea');
  });

  it('스킨 칩을 바꾸면 타이틀 문구와 인장이 그 스킨 것으로 바뀐다', async () => {
    localStorage.clear();
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    (root.querySelector('.title-skins [data-skin="default"]') as HTMLButtonElement).click();
    expect((root.querySelector('.title-skins .chip.active') as HTMLElement).dataset.skin).toBe('default');
    expect(document.title).toBe('아사달 연대기');
  });
});

describe('내성(영지) 배치도', () => {
  it('본성 화면: 성벽·내성이 기본 배치된 격자 마당이 뜨고, 빈 칸에 건물을 세우며, 관리 화면으로도 들어간다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    const view = root.querySelector('.castle-view') as HTMLElement;
    expect(view).toBeTruthy();
    const C = specs.territory.castle;
    // 내성(거점)은 윗줄 가운데 칸을 차지하고, 성벽은 마당을 두른 테두리다.
    const keep = view.querySelector('.yard-keep[data-building="capital"]') as HTMLElement;
    expect(keep).toBeTruthy();
    expect(Number(keep.dataset.cell)).toBe(C.keepCells[0]);
    expect(view.querySelector('.castle-wall[data-building="castleWall"]')).toBeTruthy();
    // 빈 터는 누를 수 없다(+ 없음). 마당 = 서 있는 건물 + 빈 터 + 본청.
    expect(view.querySelector('.yard-empty')).toBeNull();
    expect(view.querySelectorAll('.castle-yard .yard-cell, .castle-yard .yard-lot').length).toBe(C.cols * C.rows - C.keepCells.length + 1);
    expect(view.querySelector('.territory-head')?.textContent).toContain('거점');
    expect(root.querySelector('.hud-left [data-action="world-map"]')).toBeTruthy();

    // [건설] → 건설 팝업(군사·경제·문화 탭) → 훈련장(연병장) 짓기 → 정해진 자리에 선다.
    (view.querySelector('[data-action="open-build"]') as HTMLButtonElement).click();
    const popup = root.querySelector('.build-popup') as HTMLElement;
    expect(popup).toBeTruthy();
    expect([...popup.querySelectorAll<HTMLElement>('.build-tab')].map((b) => b.textContent)).toEqual(['군사', '경제', '문화']);
    const listed: string[] = [];
    for (const tab of ['military', 'economy', 'culture']) {
      (root.querySelector(`.build-tab[data-tab="${tab}"]`) as HTMLButtonElement).click();
      listed.push(...[...root.querySelectorAll<HTMLElement>('.build-popup .build-row')].map((r) => r.dataset.building!));
    }
    // 마당 건물이 모두 한 번씩 팝업에 있다(자원 건물 포함).
    expect(listed.sort()).toEqual([...yardBuildingIds()].sort());
    (root.querySelector('.build-tab[data-tab="military"]') as HTMLButtonElement).click();
    (root.querySelector('.build-popup [data-action="build:drill"]') as HTMLButtonElement).click();
    const drillCell = specs.territory.castle.layout.drill;
    await vi.waitFor(() => {
      const saved = savedState();
      expect(saved.castle.cells.drill).toBe(drillCell);
      expect(saved.buildings.find((b) => b.id === 'drill')?.buildEndsAt).toBeGreaterThan(0);
    });
    expect(root.querySelector('.build-popup')).toBeNull();
    expect(root.querySelector(`.castle-yard [data-cell="${drillCell}"][data-building="drill"].selected`)).toBeTruthy();

    // 성벽·내성도 눌러서 정보·업그레이드
    (root.querySelector('.castle-wall') as HTMLButtonElement).click();
    expect(root.querySelector('.yard-sheet[data-sheet="castleWall"] [data-action="build:castleWall"]')).toBeTruthy();
    (root.querySelector('.yard-keep') as HTMLButtonElement).click();
    expect(root.querySelector('.yard-sheet[data-sheet="capital"] [data-action="build:capital"]')).toBeTruthy();

    (root.querySelector('.castle-view .interior-manage') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="building"]') as HTMLElement;
    expect(modal).toBeTruthy();
    expect(modal.querySelectorAll('.modal-tab')).toHaveLength(4);
    expect(modal.querySelectorAll('.building-item').length).toBeGreaterThan(5);
  });

  it('내정 탭에서 건설 버튼을 누르면 실제로 건설이 시작되고 저장된다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('.castle-view .interior-manage') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="building"]') as HTMLElement;
    (modal.querySelector('[data-tab="interior"]') as HTMLButtonElement).click();

    const button = root.querySelector('[data-action="build:warehouse"]') as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.disabled).toBe(false);
    button.click();

    await vi.waitFor(() => {
      const saved = savedState();
      expect(saved.buildings.find((b) => b.id === 'warehouse')?.buildEndsAt).toBeGreaterThan(0);
    });
    // 월드맵 `건설중인 내역` 배지와 드로어에도 반영된다
    (root.querySelector('[data-action="world-map"]') as HTMLButtonElement).click();
    expect(root.querySelector('.build-queue-btn .hud-count')?.textContent).toBe('1');
    (root.querySelector('[data-action="toggle:builds"]') as HTMLButtonElement).click();
    expect(root.querySelectorAll('.build-slot')).toHaveLength(specs.management.build.slots);
    expect(root.querySelector('.build-slot .slot-label')?.textContent).toContain('창고');
  });
});

describe('부대·영웅·장비 패널', () => {
  it('부대 편성에서 모집을 누르면 모집 대기열이 생긴다', async () => {
    const { root } = await loadApp();
    // 부대 편성·영웅 버튼은 영지(내성) 안에서만 보인다.
    expect(root.querySelector('[data-action="open:army"]')).toBeNull();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('[data-action="open:army"]') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="army"]') as HTMLElement;
    expect(modal).toBeTruthy();
    expect(modal.querySelectorAll('.recruit-item').length).toBe(specs.soldiers.soldiers.length);

    const recruit = modal.querySelector('[data-action="recruit:long_spear:5"]') as HTMLButtonElement;
    expect(recruit).toBeTruthy();
    expect(recruit.disabled).toBe(false);
    recruit.click();
    const saved = JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
    expect(saved.recruits.length).toBe(1);
    expect(saved.recruits[0].soldierId).toBe('long_spear');
  });

  it('영웅 패널에서 공봉·빙의 버튼이 실제 상태를 바꾼다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('[data-action="open:heroes"]') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="heroes"]') as HTMLElement;
    const candidate = modal.querySelector('[data-candidate]') as HTMLElement;
    expect(candidate).toBeTruthy();
    const heroId = candidate.dataset.candidate!;
    (candidate.querySelector('.panel-actions button') as HTMLButtonElement).click();

    let saved = JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
    expect(saved.heroes.map((h) => h.id)).toContain(heroId);
    const embody = root.querySelector(`[data-hero="${heroId}"] [data-action^="embody:"]`) as HTMLButtonElement | null;
    if (embody) {
      embody.click();
      saved = JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
      expect(saved.army.some((s) => s.heroId === heroId)).toBe(true);
    }
  });

  it('장비 탭에서 제작·장착 버튼이 실제 상태를 바꾼다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('.castle-view .interior-manage') as HTMLButtonElement).click();
    (root.querySelector('[data-tab="equipment"]') as HTMLButtonElement).click();
    const craft = root.querySelector('[data-action^="craft:"]') as HTMLButtonElement;
    expect(craft).toBeTruthy();
    craft.click();
    const saved = JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;
    expect(saved.equipment.length).toBe(1);
    const equip = root.querySelector('[data-action^="equip:"]') as HTMLButtonElement;
    expect(equip).toBeTruthy();
  });
});
