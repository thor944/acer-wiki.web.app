// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { chooseStart, createGame } from '../src/core/game';
import { craftEquipment } from '../src/core/management';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import type { GameState } from '../src/core/types';

/** 대장간 장비 탭: 보유 전용 무기에 옵션 목록·🔒 토글·리롤 버튼이 스킨 3종에서 그려진다. */

function setup(): { state: GameState; instId: string } {
  const state = createGame('normal', 777);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { wood: 5000, iron: 5000, coin: 50000, fixer: 3 });
  state.buildings.find((b) => b.id === 'smithy')!.level = 18;
  const exclusive = specs.equipment.equipment.find((e) => e.kind === 'exclusive')!;
  const inst = craftEquipment(state, exclusive.id).inst!;
  return { state, instId: inst.id };
}

describe('전용 무기 옵션 패널', () => {
  it('스킨 3종에서 옵션 칸·🔒 토글·리롤 버튼을 그리고 누르면 동작 id 를 보낸다', () => {
    const { state, instId } = setup();
    for (const skinId of ['default', 'korea', 'steppe']) {
      const acts: string[] = [];
      const ctx: PanelContext = {
        skin: getSkin(skinId),
        state,
        settings: DEFAULT_UI_SETTINGS,
        skinId,
        updateSettings: () => {},
        selectSkin: () => {},
        focusTile: () => {},
        act: (a) => acts.push(a),
      };
      const panel = panelFor('building', ctx, 'equipment');
      const box = panel.body.querySelector<HTMLElement>(`.exclusive-options[data-instance="${instId}"]`);
      expect(box, skinId).toBeTruthy();
      expect(box!.querySelectorAll('.exclusive-option')).toHaveLength(specs.management.exclusiveOptions.slots);
      expect(box!.textContent).toContain('고정기 3');
      box!.querySelector<HTMLButtonElement>(`[data-action="optLock:${instId}:0"]`)!.click();
      box!.querySelector<HTMLButtonElement>(`[data-action="optReroll:${instId}"]`)!.click();
      expect(acts).toEqual([`optLock:${instId}:0`, `optReroll:${instId}`]);
    }
  });
});
