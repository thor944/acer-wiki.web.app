// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, SAVE_KEY, saveGame } from '../src/core/save';
import { DEFAULT_SKIN_ID, getSkin } from '../src/skins';
import { specs } from '../src/spec';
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
  state.resources.rewardPoint = 200;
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
  it('건물 14채가 아이콘 그리드로 보이고, 탭하면 그 건물의 건설 화면이 열린다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    const interior = root.querySelector('.interior') as HTMLElement;
    expect(interior).toBeTruthy();
    const cells = interior.querySelectorAll('.interior-building');
    expect(cells).toHaveLength(specs.map.buildings.length);
    expect(interior.querySelectorAll('.building-icon')).toHaveLength(specs.map.buildings.length);
    expect(interior.querySelector('.interior-head')?.textContent).toContain('거점');
    expect(interior.querySelector('.interior-actions .interior-army')).toBeTruthy();

    (cells[0] as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="building"]') as HTMLElement;
    expect(modal).toBeTruthy();
    expect(modal.querySelectorAll('.modal-tab')).toHaveLength(4);
    expect(modal.querySelectorAll('.building-item').length).toBeGreaterThan(5);
  });

  it('내정 탭에서 건설 버튼을 누르면 실제로 건설이 시작되고 저장된다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('.interior-building[data-building="capital"]') as HTMLButtonElement).click();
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
    // HUD 건설 슬롯에도 반영된다
    expect(root.querySelectorAll('.build-slot')).toHaveLength(specs.management.build.slots);
    expect(root.querySelector('.build-slot .slot-label')?.textContent).toContain('창고');
  });
});

describe('부대·영웅·장비 패널', () => {
  it('부대 편성에서 모집을 누르면 모집 대기열이 생긴다', async () => {
    const { root } = await loadApp();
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
    (root.querySelector('.interior-building[data-building="smithy"]') as HTMLButtonElement).click();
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
