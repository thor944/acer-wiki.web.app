// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App, parseAction } from '../src/ui/app';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, SAVE_KEY, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';

/**
 * M4 UI — 영웅 패널의 초상화 급수·재능·다시 그리기, 대장간의 효과 풀·재제작, 전장 회피 로그.
 */

function preparedState(): GameState {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 5000, wood: 5000, stone: 5000, iron: 5000, coin: 50000 });
  for (const [id, level] of [['barracks', 1], ['heroHall', 1], ['smithy', 14]] as const) {
    state.buildings.find((b) => b.id === id)!.level = level;
  }
  state.army.push({ soldierId: 'long_sword', level: 1, count: 4, heroId: null, equipmentIds: [] });
  state.heroes.push({ id: 'hero_001', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 1, talents: [] });
  return state;
}

async function loadApp(): Promise<HTMLElement> {
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'));
  (load as HTMLButtonElement).click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return root;
}

const saved = (): GameState => JSON.parse(localStorage.getItem('acres:' + SAVE_KEY) ?? '{}') as GameState;

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  localStorage.clear();
  await saveGame(preparedState(), new BrowserStorage());
});

describe('M4 영웅 패널', () => {
  it('초상화 급수가 보이고, 다시 그리기를 누르면 급수·재능이 저장된다', async () => {
    const root = await loadApp();
    // 영웅·상점·부대 편성 버튼은 영지(내성) 안에서만 보인다
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('[data-action="open:heroes"]') as HTMLButtonElement).click();
    const block = root.querySelector('[data-hero="hero_001"] .hero-grade') as HTMLElement;
    expect(block).toBeTruthy();
    expect(block.textContent).toContain('7급');
    expect(block.textContent).toContain('재능은 초상화 6급부터');
    (block.querySelector('[data-action="redraw:hero_001"]') as HTMLButtonElement).click();
    const hero = saved().heroes.find((h) => h.id === 'hero_001')!;
    expect(hero.grade).toBeGreaterThanOrEqual(1);
    expect(hero.talents.length).toBeGreaterThan(0);
    const after = root.querySelector('[data-hero="hero_001"] .hero-grade') as HTMLElement;
    expect(after.querySelectorAll('.talent-item').length).toBeGreaterThan(0);
  });
});

describe('M4 대장간', () => {
  it('이번 대전 효과 8종이 보이고, 제작한 장비를 재제작할 수 있다', async () => {
    const root = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    (root.querySelector('.castle-view .interior-manage') as HTMLButtonElement).click();
    (root.querySelector('[data-tab="equipment"]') as HTMLButtonElement).click();
    expect(root.querySelectorAll('.effect-pool .effect-chip')).toHaveLength(8);
    (root.querySelector('[data-action="craft:eq_063"]') as HTMLButtonElement).click();
    const inst = saved().equipment[0];
    expect(inst.effects).toHaveLength(2);
    const recraft = root.querySelector(`[data-action="recraft:${inst.id}"]`) as HTMLButtonElement;
    expect(recraft).toBeTruthy();
    recraft.click();
    expect(saved().equipment[0].recrafts).toBe(1);
    expect(root.querySelector('.equipment-effect-numbers')?.textContent?.length ?? 0).toBeGreaterThan(0);

    // 장비 인스턴스 id 에 ':' 가 있어도 제련·장착 버튼이 그 장비를 가리킨다(예전 파서 버그 회귀 방지).
    (root.querySelector(`[data-action="refine:${inst.id}"]`) as HTMLButtonElement).click();
    expect(saved().equipment[0].refine).toBe(1);
    (root.querySelector(`[data-action="equip:${inst.id}:long_sword"]`) as HTMLButtonElement).click();
    expect(saved().equipment[0].equippedSoldierId).toBe('long_sword');
  });
});

describe('parseAction', () => {
  it('장비 인스턴스 id 의 콜론을 보존한다', () => {
    expect(parseAction('refine:eq:1:2:3')).toEqual(['refine', 'eq:1:2:3', undefined]);
    expect(parseAction('equip:eq:1:2:3:long_spear')).toEqual(['equip', 'eq:1:2:3', 'long_spear']);
    expect(parseAction('recruit:long_spear:5')).toEqual(['recruit', 'long_spear', '5']);
  });
});
