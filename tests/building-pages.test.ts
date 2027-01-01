// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { acquireHero, availableHeroes, canTrain, craftEquipment, embodyHero, recraftEquipment, trainSquad, undoRecraft } from '../src/core/management';
import { deserializeState, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { parseAction } from '../src/ui/app';
import { buildDrillWindow, drillUiAction, drillWindowModel, resetDrillUi } from '../src/ui-v2/drill-window';
import { equipmentShape } from '../src/ui-v2/equipment-art';
import { buildHeroHallWindow, heroHallModel, heroHallUiAction, resetHeroHallUi, talentSteps } from '../src/ui-v2/hero-hall-window';
import { buildingTabs } from '../src/ui-v2/interior-model';
import { buildExclusiveWindow, buildGearWindow, exclusiveWindowModel, gearWindowModel, resetSmithyUi, smithyUiAction } from '../src/ui-v2/smithy-window';
import { specs } from '../src/spec';

const skin = getSkin('korea');

function started(): GameState {
  const state = createGame('normal', 99);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 100000, wood: 100000, iron: 100000, coin: 100000, fixer: 50 });
  return state;
}

function setLevel(state: GameState, id: string, level: number): void {
  const b = state.buildings.find((x) => x.id === id);
  if (b) b.level = level;
  else state.buildings.push({ id, level, buildEndsAt: null });
}

const handlers = (acts: string[] = []) => ({ act: (a: string) => acts.push(a), tab: () => undefined, close: () => undefined });
const labels = (id: string) => buildingTabs(id).map((t) => t.label);

beforeEach(() => {
  resetSmithyUi();
  resetDrillUi();
  resetHeroHallUi();
});

describe('건물 기능 탭', () => {
  it('대장간은 3탭, 연병장·사당은 2탭', () => {
    expect(labels('smithy')).toEqual(['건물 정보', '장비', '전용']);
    expect(labels('drill')).toEqual(['건물 정보', '병사 훈련']);
    expect(labels('heroHall')).toEqual(['건물 정보', '공봉 영웅']);
  });
});

describe('대장간', () => {
  it('장비 탭: 잠긴 장비도 아이콘으로 보이고 이름·범위·비용·보유 자원이 나온다', () => {
    const state = started();
    setLevel(state, 'smithy', 3);
    const m = gearWindowModel(skin, state);
    expect(m.icons).toHaveLength(specs.equipment.equipment.filter((e) => e.kind !== 'exclusive').length);
    expect(m.icons.some((i) => i.locked)).toBe(true);
    expect(m.detail.stats[0].range).toMatch(/^\[\d+-\d+\]$/);
    expect(m.detail.have.map((l) => l.key)).toEqual(['wood', 'iron', 'coin']);
    const acts: string[] = [];
    const win = buildGearWindow(skin, m, buildingTabs('smithy'), handlers(acts));
    (win.querySelector('.rw-go') as HTMLButtonElement).click();
    expect(acts).toEqual([`craft:${m.detail.item.id}`]);

    smithyUiAction('item', m.icons.find((i) => i.locked)!.id);
    const locked = gearWindowModel(skin, state);
    expect(locked.detail.buttons[0].ok).toBe(false);
    expect(locked.detail.reason).toMatch(/Lv\.\d+ 필요/);
  });

  it('재제작하면 값이 바뀌고, 되돌리기로 한 번만 직전 값으로 돌아간다(저장해도 유지)', () => {
    let state = started();
    setLevel(state, 'smithy', 14);
    const id = craftEquipment(state, 'eq_066').inst!.id;
    const old = structuredClone(state.equipment[0]);
    expect(undoRecraft(state, id).ok).toBe(false);
    expect(recraftEquipment(state, id).ok).toBe(true);
    const iron = state.resources.iron;
    state = deserializeState(serializeState(state))!;
    expect(gearWindowModel(skin, state).detail.buttons.slice(0, 2).map((b) => [b.label, b.ok])).toEqual([['되돌리기', true], ['재제작', true]]);
    expect(parseAction(`recraftUndo:${id}`)).toEqual(['recraftUndo', id, undefined]);
    expect(undoRecraft(state, id).ok).toBe(true);
    expect(state.equipment[0]).toMatchObject({ hp: old.hp, atk: old.atk, effects: old.effects });
    expect(state.resources.iron).toBe(iron);
    expect(undoRecraft(state, id).ok).toBe(false);
  });

  it('붙은 효과는 굴려진 값을 넣은 문장으로 보인다(내부 이름이 새지 않는다)', () => {
    const state = started();
    setLevel(state, 'smithy', 14);
    const inst = craftEquipment(state, 'eq_066').inst!;
    inst.effects = [{ itemId: 'eq_026', roll: 0 }, { itemId: 'eq_066', roll: 0.5 }];
    const text = gearWindowModel(skin, state).detail.effects.join(' ');
    expect(text).toContain('근접 피해 -35%');
    expect(text).toContain('피해량의 30%');
    expect(text).not.toMatch(/Pct|\[\d+-\d+\]/);
  });

  it('전용 탭: 잠긴 칸은 해제 레벨, 열린 빈 칸은 가진 병종의 전용 장비부터', () => {
    const state = started();
    setLevel(state, 'smithy', 10);
    const m = exclusiveWindowModel(skin, state);
    expect(m.slots.map((s) => s.lockText)).toEqual([null, 'Lv.18 달성 시 병사 전용 장비 해제']);
    expect(m.choices[0].have).toBe(true);
    expect(craftEquipment(state, m.choices[0].id).ok).toBe(true);
    smithyUiAction('attrs', '');
    const made = exclusiveWindowModel(skin, state);
    expect(made.options?.rows).toHaveLength(3);
    const win = buildExclusiveWindow(skin, made, buildingTabs('smithy'), handlers());
    expect(win.querySelectorAll('.pg-attrs li')).toHaveLength(specs.management.exclusiveOptions.pool.length);
    smithyUiAction('slot', '1');
    expect(exclusiveWindowModel(skin, state).hint).toContain('Lv.18');
  });

  it('장비 그림은 이름에 맞는 모양', () => {
    const shape = (name: string) => equipmentShape(specs.equipment.equipment.find((e) => e.name === name)!);
    expect(['장궁', '장창', '도끼', '무쇠 방패', '사슬갑옷', '회피 신발', '용연검', '군기'].map(shape)).toEqual(['bow', 'spear', 'axe', 'shield', 'armor', 'boots', 'sword', 'banner']);
  });
});

describe('연병장', () => {
  it('팀을 골라 훈련하면 증가량·비용이 보이고 대기열 6칸에 들어간다', () => {
    const state = started();
    setLevel(state, 'barracks', 5);
    setLevel(state, 'drill', 3);
    const m = drillWindowModel(skin, state);
    const s = state.army[0];
    expect(m.soldiers).toHaveLength(s.count);
    expect(m.effects.slice(0, 2)).toEqual([{ label: '체력', now: '135', plus: '+32' }, { label: '공격력', now: '10', plus: '+2' }]);
    expect(m.effects[2]).toMatchObject({ now: 'Lv.1', plus: '+1' });
    expect(m.cost?.timeCut).toBe('-9%');
    expect(m.queue).toHaveLength(6);
    const acts: string[] = [];
    (buildDrillWindow(skin, m, buildingTabs('drill'), handlers(acts)).querySelector('.rw-go') as HTMLButtonElement).click();
    expect(acts).toEqual([`train:${s.soldierId}`]);
    expect(trainSquad(state, s.soldierId).ok).toBe(true);
    const after = drillWindowModel(skin, state);
    expect(after.queueUsed).toBe(1);
    expect(after.go).toMatchObject({ label: '훈련 중', ok: false });
  });

  it('대기열 6칸이 차면 더 걸 수 없고, 팀이 없는 예비 병력은 따로 고른다', () => {
    const state = started();
    setLevel(state, 'barracks', 5);
    state.trainings = Array.from({ length: 6 }, (_, i) => ({ soldierId: `x${i}`, toLevel: 2, endsAt: state.clockMinutes + 10 }));
    expect(canTrain(state, state.army[0].soldierId).reason).toContain('6칸');
    state.trainings = [];
    state.reserve.push({ soldierId: 'hunter', level: 1, count: 2, heroId: null, equipmentIds: [] });
    drillUiAction('team', 'reserve');
    expect(drillWindowModel(skin, state).soldiers).toMatchObject([{ soldierId: 'hunter', count: 2, selected: true }]);
  });
});

describe('사당', () => {
  it('카드 4칸: 빈 칸에서 공봉하고, 빙의하면 `빙의 중`, 잠긴 칸은 개방 조건', () => {
    const state = started();
    setLevel(state, 'heroHall', 1);
    const empty = heroHallModel(skin, state);
    expect(empty.slots.map((s) => s.lockText)).toEqual([null, '개방 조건 Lv.10 달성', '개방 조건 Lv.15 달성', '개방 조건 Lv.20 달성']);
    const hero = availableHeroes(state)[0];
    expect(empty.detail?.buttons[0].action).toBe(`hero:${hero.id}`);
    expect(acquireHero(state, hero.id).ok).toBe(true);
    expect(embodyHero(state, hero.id, state.army[0].soldierId).ok).toBe(true);
    state.heroes[0].talents = [{ tier: 'basic', index: 3 }, { tier: 'basic', index: 3 }];
    const m = heroHallModel(skin, state);
    expect(m.slots[0].status).toBe('빙의 중 · 팀 1');
    expect(m.talents).toHaveLength(1);
    const win = buildHeroHallWindow(skin, m, buildingTabs('heroHall'), handlers());
    expect(win.querySelectorAll('.hh-card')).toHaveLength(4);
    expect(win.querySelectorAll('.hh-talent .is-now').length).toBeLessThanOrEqual(1);
    heroHallUiAction('slot', '2');
    expect(heroHallModel(skin, state)).toMatchObject({ detail: null, hint: '개방 조건 Lv.15 달성' });
  });

  it('재능 수치를 단계별로 편다', () => {
    expect(talentSteps('기병(대도)의 공격력 +5%', 2, 3)).toEqual({ parts: ['기병(대도)의 공격력 +', { steps: ['5', '10', '15'] }, '%'], now: 2, max: 3 });
    expect(talentSteps('턴당 HP를 2회복한다', 1, 3).parts[1]).toEqual({ steps: ['2', '4', '6'] });
    expect(talentSteps('주는 피해 +30%, 받는 피해 -30%', 1, 2).parts.filter((p) => typeof p !== 'string')).toHaveLength(2);
    expect(talentSteps('분노치 1 보류', 1, 1).parts).toEqual(['분노치 1 보류']);
  });
});
