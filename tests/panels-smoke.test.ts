// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { panelFor, type PanelContext, type PanelId } from '../src/ui/panels';
import { buildHud } from '../src/ui/hud';
import { buildHudModel, DEFAULT_UI_SETTINGS, weatherView } from '../src/ui/model';
import { chooseStart, createGame } from '../src/core/game';
import { getSkin, uiTheme } from '../src/skins';
import type { GameState } from '../src/core/types';

/**
 * 모든 패널·HUD 를 실제 상태에서 그려 예외 없이 DOM 이 만들어지는지 확인한다.
 * (M2 에서 건설·모집·영웅·장비·정책 화면이 늘었으므로 전수 스모크가 필요하다)
 */

const SKINS = ['korea', 'default', 'steppe'] as const;

function state(): GameState {
  const s = createGame('normal', 424242);
  chooseStart(s, s.startCandidates[0]);
  s.resources.food = 5000;
  s.resources.wood = 5000;
  s.resources.stone = 5000;
  s.resources.iron = 5000;
  s.resources.coin = 5000;
  s.resources.rewardPoint = 500;
  for (const id of ['barracks', 'barn', 'warehouse', 'research', 'smithy', 'heroHall', 'stable', 'drill', 'watchtower', 'frontier', 'factory']) {
    const b = s.buildings.find((x) => x.id === id);
    if (b) b.level = 1;
  }
  s.reserve.push({ soldierId: 'long_sword', level: 1, count: 4, heroId: null, equipmentIds: [] });
  return s;
}

function context(s: GameState, skinId: string): PanelContext {
  const skin = getSkin(skinId);
  return {
    skin,
    state: s,
    settings: DEFAULT_UI_SETTINGS,
    skinId,
    updateSettings: () => {},
    selectSkin: () => {},
    focusTile: () => {},
    act: () => {},
  };
}

const PANELS: PanelId[] = [
  'menu',
  'alliance',
  'help',
  'alert',
  'ranking',
  'event',
  'archive',
  'heroes',
  'shop',
  'minimap',
  'army',
  'quest',
  'interior',
  'building',
];

describe('패널 전수 스모크', () => {
  it('모든 패널과 건물 탭이 스킨 3종에서 예외 없이 그려진다', () => {
    const s = state();
    for (const skinId of SKINS) {
      const ctx = context(s, skinId);
      for (const id of PANELS) {
        const panel = panelFor(id, ctx);
        expect(panel.body, `${skinId}/${id}`).toBeTruthy();
        expect(panel.title.length, `${skinId}/${id}`).toBeGreaterThan(0);
        expect(panel.tabs.length, `${skinId}/${id}`).toBeGreaterThan(0);
      }
      for (const tab of ['building', 'interior', 'equipment', 'exclusive']) {
        const panel = panelFor('building', ctx, tab);
        expect(panel.activeTab).toBe(tab);
        expect(panel.body.childNodes.length).toBeGreaterThan(0);
      }
      const menu = panelFor('menu', ctx, 'skins');
      expect(menu.activeTab).toBe('skins');
      expect(menu.body.querySelectorAll('.skin-item').length).toBe(3);
    }
  });

  it('HUD 는 스킨 3종에서 건설 슬롯 2개와 자원 3종을 그린다', () => {
    const s = state();
    for (const skinId of SKINS) {
      const skin = getSkin(skinId);
      const model = buildHudModel(skin, s, weatherView(skin, s, DEFAULT_UI_SETTINGS), 'field');
      const hud = buildHud(model, uiTheme(skin), { action: () => {} });
      expect(hud.querySelectorAll('.build-slot')).toHaveLength(2);
      expect(hud.querySelectorAll('.res-row')).toHaveLength(3);
    }
  });
});
