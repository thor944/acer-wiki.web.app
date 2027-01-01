// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { advanceTime, armyUpkeepPerHour, chooseStart, createGame } from '../src/core/game';
import { canRecruit, recruitSoldiers } from '../src/core/management';
import { deserializeState, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { applyRecruitUi, resetRecruitUi } from '../src/ui/recruit-panel';
import { buildRecruitWindow, recruitWindowModel } from '../src/ui-v2/recruit-window';

const skin = getSkin('korea');
const total = (s: GameState) => [...s.army, ...s.reserve].reduce((n, u) => n + u.count, 0);

function started(difficulty = 'easy'): GameState {
  const state = createGame(difficulty, 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}
function withBarracks(): GameState {
  const state = started();
  state.buildings.find((b) => b.id === 'barracks')!.level = 1;
  state.resources.food = 300;
  return state;
}

describe('시작 병력', () => {
  it.each(specs.difficulty.difficulties.map((d) => d.id))('%s: 창병 2명만 받고 예비·영웅·무료 모집권은 없다', (id) => {
    const state = started(id);
    expect(state.army).toEqual([{ soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] }]);
    expect(state.reserve).toEqual([]);
    expect(state.freebies.recruit).toBe(0);
  });
});

describe('1명 단위 모집', () => {
  beforeEach(() => resetRecruitUi());

  it('모집하기 전에는 병사가 늘지 않고, 첫 모집은 고른 수만큼만 온다', () => {
    const state = withBarracks();
    advanceTime(state, 30);
    expect(total(state)).toBe(2);
    expect(recruitSoldiers(state, 'long_spear', 1, { intoArmy: true }).ok).toBe(true);
    expect(total(state)).toBe(2);
    advanceTime(state, 30);
    expect(total(state)).toBe(3);
    expect(state.army[0].count).toBe(3);
  });

  it('새 병종 부대도 고른 수만큼만 생긴다', () => {
    const state = withBarracks();
    state.draft = { round: 1, rerolls: 0, choices: [], unlocked: ['long_pike'], picks: 1 };
    recruitSoldiers(state, 'long_pike', 1, { intoArmy: true });
    advanceTime(state, 30);
    expect(state.army.find((s) => s.soldierId === 'long_pike')!.count).toBe(1);
    expect(total(state)).toBe(3);
  });

  it('비용·유지비는 인원에 비례하고, 1명씩 나눠도 한 번에 모아도 같다', () => {
    const state = withBarracks();
    const one = canRecruit(state, 'long_spear', 1);
    for (let n = 1; n <= specs.management.recruit.batchMax; n += 1) {
      const c = canRecruit(state, 'long_spear', n);
      expect(c.ok).toBe(true);
      expect(c.cost.food).toBe(one.cost.food! * n);
      expect(c.minutes).toBe(one.minutes);
    }
    const before = armyUpkeepPerHour(state);
    const split = withBarracks();
    for (let i = 0; i < 3; i += 1) recruitSoldiers(split, 'long_spear', 1, { intoArmy: true });
    recruitSoldiers(state, 'long_spear', 3, { intoArmy: true });
    expect(split.resources.food).toBe(state.resources.food);
    advanceTime(split, 30);
    advanceTime(state, 30);
    expect(split.army).toEqual(state.army);
    expect(armyUpkeepPerHour(state) - before).toBeCloseTo((before / 2) * 3);
  });

  it('모집 창: 기본 1명, 1명씩 늘고 줄며 [최대]는 상한까지', () => {
    const state = withBarracks();
    const acts: string[] = [];
    const draw = () =>
      buildRecruitWindow(
        { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: () => undefined },
        { act: (a) => { acts.push(a); const [verb, key, value] = a.split(':'); if (verb === 'rui') applyRecruitUi(key, value); }, tab: () => undefined, close: () => undefined },
      );
    const click = (label: string) => draw().querySelector<HTMLButtonElement>(`.rw-stepper [aria-label^="${label}"]`)!.click();
    expect(recruitWindowModel(skin, state)).toMatchObject({ count: 1, action: 'recruit:long_spear:1:army' });
    expect(draw().querySelector<HTMLButtonElement>('.rw-stepper [aria-label^="1명 줄이기"]')!.disabled).toBe(true);
    click('1명 늘리기');
    click('1명 늘리기');
    expect(recruitWindowModel(skin, state).count).toBe(3);
    click('1명 줄이기');
    draw().querySelector<HTMLButtonElement>('.rw-go')!.click();
    expect(acts[acts.length - 1]).toBe('recruit:long_spear:2:army');
    click('최대');
    expect(recruitWindowModel(skin, state).count).toBe(specs.management.recruit.batchMax);
    expect(draw().querySelector<HTMLButtonElement>('.rw-stepper [aria-label^="1명 늘리기"]')!.disabled).toBe(true);
  });

  it('예전 세이브의 병력과 10명 모집 주문은 그대로 이어진다', () => {
    const state = withBarracks();
    state.army[0].count = 3;
    recruitSoldiers(state, 'long_spear', 10, { intoArmy: true });
    const loaded = deserializeState(serializeState(state))!;
    expect(loaded.army[0].count).toBe(3);
    advanceTime(loaded, 30);
    expect(loaded.army[0].count).toBe(13);
  });
});
