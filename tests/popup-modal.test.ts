// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTilePopup } from '../src/ui/popup';
import { buildModal, type ModalModel } from '../src/ui/modal';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { DEFAULT_UI_SETTINGS, tileInfo } from '../src/ui/model';
import { createGame, chooseStart } from '../src/core/game';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

/**
 * 타일 선택 팝업과 모달 창 테스트.
 * 팝업: 타일 위 `이름 · (x,y)` 말풍선 + 정보 카드 + 액션.
 * 모달: 붉은 깃발 장식 + 갈색 프레임 + 탭 4개(건물 정보·내정·장비·전용) + 되돌리기/노란 CTA.
 */

const skin = getSkin('default');

function playingState(): GameState {
  const state = createGame('normal', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function panelContext(state: GameState): PanelContext {
  return {
    skin,
    state,
    settings: DEFAULT_UI_SETTINGS,
    skinId: 'default',
    updateSettings: vi.fn(),
    selectSkin: vi.fn(),
    focusTile: vi.fn(),
    act: vi.fn(),
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('타일/거점 선택 팝업', () => {
  it('말풍선·정보 카드·액션 버튼을 만든다', () => {
    const state = playingState();
    const capital = state.startCandidates[0];
    const info = tileInfo(skin, state, capital);
    if (!info) throw new Error('tile info missing');
    const onAction = vi.fn();
    const onClose = vi.fn();
    const popup = buildTilePopup(info, { x: 120, y: 260 }, { action: onAction, close: onClose });
    document.body.append(popup);

    expect(popup.dataset.tile).toBe(String(capital));
    expect(popup.querySelector('.bubble')?.textContent).toContain(' · (');
    expect(popup.querySelectorAll('.popup-row')).toHaveLength(8);
    const rows = [...popup.querySelectorAll('.popup-row')].map((r) => r.firstElementChild?.textContent);
    expect(rows).toEqual(['종류', '체력', '레벨', '시간당 생산', '소속', '휴전', '주둔', '수비']);

    const enter = popup.querySelector('[data-action="enter"]') as HTMLButtonElement;
    expect(enter?.classList.contains('primary')).toBe(true);
    enter.click();
    expect(onAction).toHaveBeenCalledWith('enter', capital);

    (popup.querySelector('.popup-close') as HTMLButtonElement).click();
    expect(onClose).toHaveBeenCalled();
  });

  it('조건이 안 맞는 액션은 사유를 달고 비활성화된다', () => {
    const state = playingState();
    // 내 영지와 맞닿지 않은 먼 타일
    const far = state.tiles.find((t) => t.owner === null && !t.structure && t.beast === null && t.index !== state.startCandidates[0]);
    if (!far) throw new Error('tile missing');
    const info = tileInfo(skin, state, far.index);
    if (!info) throw new Error('tile info missing');
    const expand = info.actions.find((a) => a.id === 'expand');
    expect(expand).toBeTruthy();
    if (!expand) return;
    const popup = buildTilePopup(info, { x: 10, y: 10 }, { action: () => {}, close: () => {} });
    const btn = popup.querySelector('[data-action="expand"]') as HTMLButtonElement;
    if (expand.disabled) {
      expect(btn.disabled).toBe(true);
      expect(btn.querySelector('.action-reason')?.textContent).toBe(expand.reason);
    } else {
      expect(btn.disabled).toBe(false);
    }
  });

  it('아래로 뒤집힌 배치도 같은 구조를 유지한다', () => {
    const state = playingState();
    const info = tileInfo(skin, state, state.startCandidates[0]);
    if (!info) throw new Error('tile info missing');
    const popup = buildTilePopup(info, { x: 0, y: 0, below: true }, { action: () => {}, close: () => {} });
    expect(popup.classList.contains('below')).toBe(true);
  });
});

describe('모달 창', () => {
  function model(overrides: Partial<ModalModel> = {}): ModalModel {
    return {
      panelId: 'building',
      title: '건물 정보',
      subtitle: '거점',
      tabs: [
        { id: 'building', label: '건물 정보' },
        { id: 'interior', label: '내정' },
        { id: 'equipment', label: '장비' },
        { id: 'exclusive', label: '전용' },
      ],
      activeTab: 'building',
      body: document.createElement('div'),
      undoLabel: '되돌리기',
      cta: { label: '건설', primary: true },
      ...overrides,
    };
  }

  it('붉은 깃발 3개·프레임·탭 4개·되돌리기·노란 CTA 를 그린다', () => {
    const selectTab = vi.fn();
    const action = vi.fn();
    const close = vi.fn();
    const modal = buildModal(model(), { selectTab, action, close });
    document.body.append(modal);

    expect(modal.querySelectorAll('[data-decor="flag"]')).toHaveLength(3);
    expect(modal.querySelector('.modal-frame')).toBeTruthy();
    expect(modal.querySelectorAll('.modal-tab')).toHaveLength(4);
    expect([...modal.querySelectorAll('.modal-tab')].map((t) => t.textContent)).toEqual([
      '건물 정보',
      '내정',
      '장비',
      '전용',
    ]);
    expect(modal.querySelector('.modal-tab.active')?.getAttribute('data-tab')).toBe('building');
    expect(modal.querySelector('.modal-tab.active')?.getAttribute('aria-selected')).toBe('true');

    (modal.querySelector('[data-tab="equipment"]') as HTMLButtonElement).click();
    expect(selectTab).toHaveBeenCalledWith('equipment');

    const cta = modal.querySelector('.modal-cta') as HTMLButtonElement;
    expect(cta.textContent).toBe('건설');
    expect(cta.classList.contains('primary')).toBe(true);
    cta.click();
    expect(action).toHaveBeenCalledWith('cta');

    (modal.querySelector('.modal-undo') as HTMLButtonElement).click();
    expect(action).toHaveBeenCalledWith('undo');

    (modal.querySelector('.modal-close') as HTMLButtonElement).click();
    expect(close).toHaveBeenCalled();
  });

  it('되돌릴 단계가 없으면 비활성, 비활성 CTA 는 사유를 보여준다', () => {
    const modal = buildModal(
      model({ undoDisabled: true, cta: { label: '건설', disabled: true, reason: '다음 단계(M2)에서 연결됩니다' } }),
      { selectTab: () => {}, action: () => {}, close: () => {} },
    );
    expect((modal.querySelector('.modal-undo') as HTMLButtonElement).disabled).toBe(true);
    const cta = modal.querySelector('.modal-cta') as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    expect(cta.querySelector('.cta-reason')?.textContent).toContain('M2');
  });

  it('바깥(backdrop)을 누르면 닫힌다', () => {
    const close = vi.fn();
    const modal = buildModal(model(), { selectTab: () => {}, action: () => {}, close });
    document.body.append(modal);
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(close).toHaveBeenCalled();
  });
});

describe('모달 패널', () => {
  it('거점 패널은 건물 정보·내정·장비·전용 탭과 실제 업그레이드 CTA 를 준다', () => {
    const state = playingState();
    const panel = panelFor('building', panelContext(state), 'building');
    expect(panel.tabs.map((t) => t.label)).toEqual(['건물 정보', '병사 모집', '내정', '장비', '전용']);
    expect(panel.activeTab).toBe('building');
    expect(panel.body.querySelectorAll('.info-row').length).toBeGreaterThan(2);
    // M2: 건설/업그레이드 CTA 는 자원이 되는지에 따라 실제 액션을 보낸다.
    expect(panel.cta?.label).toContain('업그레이드');
    expect(panel.cta?.action).toBe('build:capital');
    if (!panel.cta?.disabled) expect(state.resources.wood).toBeGreaterThan(0);

    // 정책 칸은 거점 Lv.3 부터 열린다(내정 후보 3개).
    state.buildings.find((b) => b.id === 'capital')!.level = 3;
    const interior = panelFor('building', panelContext(state), 'interior');
    expect(interior.activeTab).toBe('interior');
    expect(interior.body.querySelectorAll('.building-item').length).toBeGreaterThan(5);
    // 내정 탭은 건설 버튼과 정책 반포를 실제로 내놓는다.
    expect(interior.body.querySelector('[data-action="build:capital"]')).toBeTruthy();
    expect(interior.body.querySelectorAll('.policy-item').length).toBeGreaterThan(0);
  });

  it('설정 패널은 날씨 토글과 계절·날씨 미리보기 칩을 준다', () => {
    const state = playingState();
    const ctx = panelContext(state);
    const panel = panelFor('menu', ctx, 'settings');
    const toggle = panel.body.querySelector('[data-action="toggle-weather"]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    toggle.click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ weather: false });

    const chips = [...panel.body.querySelectorAll('.chip')];
    expect(chips.some((c) => c.getAttribute('data-season') === 'winter')).toBe(true);
    expect(chips.some((c) => c.getAttribute('data-weather') === 'snow')).toBe(true);
    (chips.find((c) => c.getAttribute('data-season') === 'winter') as HTMLButtonElement).click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ seasonPreview: 'winter' });
  });

  it('세력·랭킹·지도 패널은 실제 상태를 읽는다', () => {
    const state = playingState();
    const ctx = panelContext(state);
    const alliance = panelFor('alliance', ctx);
    expect(alliance.body.querySelectorAll('.faction-item').length).toBe(state.factions.length);

    const ranking = panelFor('ranking', ctx, 'rank');
    const tiles = [...ranking.body.querySelectorAll('.rank-tiles')].map((n) => Number((n.textContent ?? '0').replace('칸', '')));
    expect(tiles).toEqual([...tiles].sort((a, b) => b - a));
    expect(tiles.length).toBe(state.factions.length);
    const board = panelFor('ranking', ctx);
    expect(board.activeTab).toBe('victory');
    expect(board.body.querySelectorAll('.victory-row').length).toBe(state.factions.length);
    expect(board.body.querySelector('.victory-row.me')).toBeTruthy();
    expect(board.body.querySelector('.victory-milestone')?.textContent).toMatch(/겨울 (진입|결산)까지/);

    const minimap = panelFor('minimap', ctx);
    const cells = minimap.body.querySelectorAll('.minimap-cell');
    expect(cells.length).toBeGreaterThan(100);
    (cells[0] as HTMLButtonElement).click();
    expect(ctx.focusTile).toHaveBeenCalled();
  });

  it('스킨 탭은 등록된 스킨을 모두 보여주고 한국사 프리셋이 포함된다', () => {
    const state = playingState();
    const ctx = panelContext(state);
    const panel = panelFor('menu', ctx, 'skins');
    const items = [...panel.body.querySelectorAll('.skin-item')];
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.some((i) => (i.textContent ?? '').includes('아사달 연대기'))).toBe(true);
    (items.find((i) => i.getAttribute('data-skin') === 'korea') as HTMLButtonElement).click();
    expect(ctx.selectSkin).toHaveBeenCalledWith('korea');
  });
});
