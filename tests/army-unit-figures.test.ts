// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { advanceTime, autoStart, createGame } from '../src/core/game';
import { recruitSoldiers } from '../src/core/management';
import { getSkin } from '../src/skins';
import { allArmiesModel } from '../src/ui-v2/army-model';
import { UNIT_FIGURES, buildTroopsWindow, unitRow } from '../src/ui-v2/army-window';

/** 대표님 제보(2027-01-02): 6명을 모집했는데 군대 탭에 유닛이 하나만 보인다. */
const skin = getSkin('korea');
const noop = () => undefined;

describe('군대 탭: 병사 1명 = 그림 1개', () => {
  it('6명을 모집하면 그림이 6개 늘고 병력 수가 글자로 보인다', () => {
    const state = autoStart(createGame('easy', 4242));
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    state.buildings.find((b) => b.id === 'capital')!.level = 9; // 팀당 9명
    const draw = () => buildTroopsWindow(skin, { tab: 'armies', armies: allArmiesModel(skin, state) }, { focus: noop, chest: noop, soon: noop, formation: noop, close: noop, tab: noop, report: noop, shortcut: noop });
    expect(draw().querySelectorAll('.aw-unit')).toHaveLength(2);
    expect(recruitSoldiers(state, 'long_spear', 6, { intoArmy: true }).ok).toBe(true);
    advanceTime(state, 30);
    const root = draw();
    expect(root.querySelectorAll('.aw-unit[data-soldier="long_spear"]')).toHaveLength(8);
    expect(root.querySelector('.aw-total')?.textContent).toBe('8명');
  });

  it('아주 많으면 정해진 수까지만 그리고 나머지는 +n, 뒤 병종도 빠지지 않는다', () => {
    const row = unitRow(skin, [{ soldierId: 'long_spear', level: 1, count: 30 }, { soldierId: 'longbow', level: 1, count: 3 }]);
    expect(row.querySelectorAll('.aw-unit')).toHaveLength(UNIT_FIGURES);
    expect(row.querySelector('[data-soldier="longbow"]')).toBeTruthy();
    expect(row.querySelector('.aw-unit-more')?.textContent).toBe('+13');
  });
});
