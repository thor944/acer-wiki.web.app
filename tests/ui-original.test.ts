// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import { skins } from '../src/skins';

/**
 * 원작 인터페이스 통합 스모크(jsdom).
 * 저장된 게임을 불러와 무대·HUD·날씨 레이어·설정 모달·팝업·내성 화면이 실제 DOM 에서
 * 예외 없이 이어지는지 확인한다. (Canvas 2D 는 jsdom 에 없어 그리기는 건너뛴다)
 */

async function preparePlaying(): Promise<void> {
  const state = createGame('easy', 2026);
  chooseStart(state, state.startCandidates[0]);
  await saveGame(state, new BrowserStorage());
}

async function loadApp(): Promise<{ app: App; root: HTMLElement }> {
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as
    | HTMLButtonElement
    | undefined;
  expect(load).toBeTruthy();
  load?.click();
  await vi.waitFor(() => {
    expect(root.querySelector('.stage')).toBeTruthy();
  });
  return { app, root };
}

beforeEach(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  localStorage.clear();
  await preparePlaying();
});

describe('게임 화면 구성', () => {
  it('세로 무대·맵 캔버스·날씨 캔버스·HUD 가 함께 뜬다', async () => {
    const { root } = await loadApp();
    const stage = root.querySelector('.stage') as HTMLElement;
    expect(stage).toBeTruthy();
    expect(stage.dataset.view).toBe('field');
    expect(['spring', 'summer', 'autumn', 'winter']).toContain(stage.dataset.season);
    expect(root.querySelector('.map-canvas')).toBeTruthy();
    expect(root.querySelector('.weather-canvas')).toBeTruthy();
    expect(root.querySelector('.hud')).toBeTruthy();
    expect(root.querySelector('.log')?.textContent).toContain('거점');
    // 월드맵: 우하단 독은 행군·군대·건설중인 내역 3개, 좌하단은 거점·지도·로그·내성 4개
    expect([...root.querySelectorAll('.hud-right .square-btn')]).toHaveLength(3);
    expect([...root.querySelectorAll('.hud-left .square-btn')]).toHaveLength(4);
  });

  it('타일을 누르면 말풍선 팝업이 뜨고 닫을 수 있다', async () => {
    const { root } = await loadApp();
    const canvas = root.querySelector('.map-canvas') as HTMLCanvasElement;
    const rect = { width: 390, height: 693, left: 0, top: 0, right: 390, bottom: 693, x: 0, y: 0, toJSON: () => ({}) };
    canvas.getBoundingClientRect = () => rect as DOMRect;
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 195, clientY: 346.5, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointerup', { clientX: 195, clientY: 346.5, bubbles: true }));

    await vi.waitFor(() => {
      expect(root.querySelector('.popup')).toBeTruthy();
    });
    expect(root.querySelector('.popup .bubble')?.textContent).toContain(' · (');
    expect(root.querySelectorAll('.popup .popup-row')).toHaveLength(8);
    (root.querySelector('.popup-close') as HTMLButtonElement).click();
    expect(root.querySelector('.popup')).toBeNull();
  });

  it('지도를 끌면(드래그) 팝업 없이 화면만 이동한다', async () => {
    const { root } = await loadApp();
    const canvas = root.querySelector('.map-canvas') as HTMLCanvasElement;
    const rect = { width: 390, height: 693, left: 0, top: 0, right: 390, bottom: 693, x: 0, y: 0, toJSON: () => ({}) };
    canvas.getBoundingClientRect = () => rect as DOMRect;
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 195, clientY: 346.5, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 235, clientY: 300, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointerup', { clientX: 235, clientY: 300, bubbles: true }));
    expect(root.querySelector('.popup')).toBeNull();
  });

  it('Esc 로 모달을 닫는다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="open:help"]') as HTMLButtonElement).click();
    expect(root.querySelector('[data-panel="help"]')).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(root.querySelector('[data-panel="help"]')).toBeNull();
  });
});

describe('설정 모달과 날씨 연동', () => {
  it('전체 메뉴에서 날씨 효과를 끄면 HUD 날씨 바가 꺼짐으로 바뀐다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="open:menu"]') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="menu"]');
    expect(modal).toBeTruthy();
    expect(modal?.querySelectorAll('[data-decor="flag"]')).toHaveLength(3);

    const toggle = modal?.querySelector('[data-action="toggle-weather"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    toggle.click();
    const bar = root.querySelector('.weather-bar') as HTMLElement;
    expect(bar.dataset.enabled).toBe('false');
    expect(bar.textContent).toContain('꺼짐');
    // 설정은 UI 전용으로 저장되고 게임 상태(시계)는 그대로다
    expect(localStorage.getItem('acres-game.ui')).toContain('"weather":false');
  });

  it('계절 미리보기를 겨울로 바꾸면 무대 타일맵이 겨울이 된다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="open:menu"]') as HTMLButtonElement).click();
    const winter = [...root.querySelectorAll('.chip')].find((c) => c.getAttribute('data-season') === 'winter') as HTMLButtonElement;
    winter.click();
    const stage = root.querySelector('.stage') as HTMLElement;
    expect(stage.dataset.season).toBe('winter');
    expect(root.querySelector('.season-cell[data-active="true"]')?.getAttribute('data-season')).toBe('winter');
    const autumn = [...root.querySelectorAll('.chip')].find((c) => c.getAttribute('data-season') === 'autumn') as HTMLButtonElement;
    autumn.click();
    expect((root.querySelector('.stage') as HTMLElement).dataset.season).toBe('autumn');
  });

  it('모달을 열고 다른 패널로 갔다가 되돌리기로 돌아온다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="open:menu"]') as HTMLButtonElement).click();
    expect(root.querySelector('[data-panel="menu"]')).toBeTruthy();
    // 모달이 떠 있어도 HUD 아이콘은 DOM 에 있으므로 랭킹을 연다(이전 패널은 되돌리기 스택에 쌓인다)
    (root.querySelector('[data-action="open:ranking"]') as HTMLButtonElement).click();
    const ranking = root.querySelector('[data-panel="ranking"]');
    expect(ranking).toBeTruthy();
    expect(ranking?.querySelectorAll('.rank-row').length).toBeGreaterThan(0);
    (ranking?.querySelector('.modal-undo') as HTMLButtonElement).click();
    expect(root.querySelector('[data-panel="menu"]')).toBeTruthy();
  });

  it('스킨을 바꿔도 게임 상태와 HUD 구성이 유지된다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="open:menu"]') as HTMLButtonElement).click();
    (root.querySelector('[data-tab="skins"]') as HTMLButtonElement).click();
    const korea = root.querySelector('[data-skin="korea"]') as HTMLButtonElement;
    korea.click();
    expect(root.querySelector('.hud')).toBeTruthy();
    expect([...root.querySelectorAll('.res-row')]).toHaveLength(3);
    expect(root.querySelector('.res-row[data-res="food"]')?.textContent).toContain('곡물');
  });
});

describe('내성 화면', () => {
  it('내성으로 전환하면 본성 마당이 뜨고, 관리 화면 모달을 열고, 좌상단 뒤로가기로 필드에 돌아온다', async () => {
    const { root } = await loadApp();
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    const view = root.querySelector('.castle-view');
    expect(view).toBeTruthy();
    expect(view?.querySelectorAll('.yard-cell, .yard-lot').length).toBeGreaterThan(5);
    (view?.querySelector('.interior-manage') as HTMLButtonElement).click();
    const modal = root.querySelector('[data-panel="building"]');
    expect(modal).toBeTruthy();
    expect(modal?.querySelectorAll('.modal-tab')).toHaveLength(4);
    (modal?.querySelector('.modal-close') as HTMLButtonElement).click();
    (root.querySelector('.territory-back') as HTMLButtonElement).click();
    expect(root.querySelector('.territory-view')).toBeNull();
    expect((root.querySelector('.stage') as HTMLElement).dataset.view).toBe('field');
  });
});

describe('정식 타이틀', () => {
  it('제목 화면과 브라우저 탭에 《아사달 연대기》가 나온다', async () => {
    localStorage.clear();
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    expect(root.querySelector('h1')?.textContent).toBe('아사달 연대기');
    expect(document.title).toBe('아사달 연대기');
  });

  it('한국사 스킨의 이름·타이틀도 정식 타이틀을 쓴다', () => {
    const korea = skins.korea;
    expect(korea.name).toContain('아사달 연대기');
    expect(korea.strings.title).toBe('아사달 연대기');
    expect(skins.default.strings.title).toBe('아사달 연대기');
  });
});
