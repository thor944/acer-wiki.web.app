// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cheatBuildingMax, cheatBuildings, cheatFillStamina, cheatFinishAll, cheatGive, cheatGiveMany, cheatMaxAll, cheatResetWheel, cheatResources, cheatSetBuilding, cheatSetSoldiers, cheatSoldierMax, CHEAT_MAX_AMOUNT } from '../src/core/cheats';
import { defenderSide } from '../src/core/combat';
import { advanceTime, autoStart, claimTile, createGame } from '../src/core/game';
import { spendStamina, staminaMax, staminaNow } from '../src/core/lands';
import { activeBuilds, buildingLevel, queuedBuilds, recruitSoldiers, startConstruction, storageCapFor, trainSquad } from '../src/core/management';
import { deserializeState, serializeState } from '../src/core/save';
import { tileGuards, tileLevel } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { maxGrade } from '../src/core/talents';
import { spinWheel, wheelSpinsLeft } from '../src/core/wheel';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { cheatAccess, cheatUi, runCheat, tapVersion, UNLOCK_GAP_MS, UNLOCK_TAPS } from '../src/ui/cheat-panel';
import { DEFAULT_UI_SETTINGS, tileInfo } from '../src/ui/model';
import { panelFor } from '../src/ui/panels';

const skin = getSkin('korea');
const started = () => autoStart(createGame('easy', 4242));
/** 원작 짐승·산적 25종(lands.json pawns) */
const MONSTERS = new Set(specs.lands.pawns.map((p) => p.name));
const res = (s: GameState) => s.resources as unknown as Record<string, number>;

describe('주인 없는 땅은 짐승·산적만', () => {
  it('지도 전체의 무주지 수비가 모두 짐승·산적이고, 주인 있는 땅 수비는 그대로 병사다', () => {
    const state = started();
    const kinds = new Set<string>();
    let checked = 0;
    for (const tile of state.tiles) {
      if (tile.owner !== null || tile.index % 7 !== 0) continue;
      const side = defenderSide(state, tile);
      checked += 1;
      if (side.units.length === 0 || side.units.some((u) => !u.soldierId.startsWith('beast:') || !MONSTERS.has(u.name))) throw new Error(`사람 병사 또는 빈 수비: ${tile.index}`);
      if (!tile.beast) kinds.add(side.label);
    }
    expect(checked).toBeGreaterThan(40000);
    expect(kinds.size).toBeGreaterThanOrEqual(6);
    const enemy = state.tiles.find((t) => t.owner && t.owner !== state.playerId)!;
    expect(defenderSide(state, enemy).units.every((u) => !u.soldierId.startsWith('beast:'))).toBe(true);
  });

  it('구조물 땅·주인이 사라진 땅도 짐승·산적이 지키고, 같은 칸은 저장 뒤에도 같다', () => {
    const state = started();
    const ruin = state.tiles.find((t) => t.owner === null && t.structure === 'ruin')!;
    expect(defenderSide(state, ruin).units[0].soldierId).toMatch(/^beast:/);
    const freed = state.tiles.find((t) => t.owner && t.owner !== state.playerId)!;
    freed.owner = null;
    freed.beast = null;
    expect(defenderSide(state, freed).units[0].soldierId).toMatch(/^beast:/);
    const loaded = deserializeState(serializeState(state))!;
    expect(tileGuards(loaded, ruin.index)).toEqual(tileGuards(state, ruin.index));
    expect(tileGuards(loaded, freed.index)).toEqual(tileGuards(state, freed.index));
  });

  it('마릿수·레벨은 영토 레벨을 따르고 자리가 겹치지 않는다', () => {
    const state = started();
    const far = state.tiles.find((t) => t.owner === null && !t.beast && tileLevel(state, t.index) >= 22)!;
    const guards = tileGuards(state, far.index)!;
    const units = defenderSide(state, far).units;
    expect(units).toHaveLength(guards.count);
    expect(units.every((u) => u.level === guards.level)).toBe(true);
    expect(new Set(units.map((u) => `${u.startCell!.col},${u.startCell!.row}`)).size).toBe(guards.count);
  });

  it('이기면 땅을 얻고, 타일 정보에 짐승·산적 이름이 나온다', () => {
    const state = started();
    const w = state.mapSpec.grid.mvpWidth;
    const target = state.tiles.find((t) => t.owner === null && !t.beast && t.terrain === 'plain' && tileLevel(state, t.index) <= 5 && [1, -1, w, -w].some((d) => state.tiles[t.index + d]?.owner === state.playerId))!;
    const guards = tileGuards(state, target.index)!;
    expect(JSON.stringify(tileInfo(skin, state, target.index))).toContain(`Lv.${guards.level} ×${guards.count}`);
    state.army[0].count = 20;
    state.resources.food = 300;
    const result = claimTile(state, target.index);
    expect(result.report!.won).toBe(true);
    expect(result.claimed).toBe(true);
    expect(target.owner).toBe(state.playerId);
  });
});

describe('치트 규칙', () => {
  it('모든 자원을 고른 수량만큼 지급하고, 한도를 넘겨도 저장·시간 경과 뒤에 남는다', () => {
    const state = started();
    const before = { ...res(state) };
    for (const id of cheatResources()) expect(cheatGive(state, id, 1234).ok).toBe(true);
    for (const id of cheatResources()) expect(res(state)[id]).toBe(before[id] + 1234);
    const loaded = deserializeState(serializeState(state))!;
    expect(loaded.resources).toEqual(state.resources);
    advanceTime(loaded, 30);
    expect(storageCapFor(loaded, 'wood')).toBeLessThan(1234);
    for (const id of ['wood', 'stone', 'iron', 'coin', 'fixer']) expect(res(loaded)[id]).toBe(before[id] + 1234);
  });

  it('잘못된 자원·수량은 아무것도 바꾸지 않는다', () => {
    const state = started();
    const before = serializeState(state);
    for (const n of [0, -5, NaN, Infinity, CHEAT_MAX_AMOUNT + 1]) expect(cheatGive(state, 'food', n).ok).toBe(false);
    expect(cheatGive(state, 'nope', 10).ok).toBe(false);
    expect(cheatFinishAll(state).ok).toBe(false);
    expect(JSON.parse(serializeState(state)).resources).toEqual(JSON.parse(before).resources);
  });

  it('건설 3+3·모집을 시간 흐름 없이 끝내고 저장된다', () => {
    const state = started();
    for (const id of ['food', 'wood', 'stone', 'iron', 'coin']) cheatGive(state, id, 100000);
    state.buildings.find((b) => b.id === 'capital')!.level = 7;
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    let queued = 0;
    for (const b of state.buildings) if (queued < 6 && startConstruction(state, b.id).ok) queued += 1;
    expect(queued).toBe(6);
    expect(recruitSoldiers(state, 'long_spear', 1, { intoArmy: true }).ok).toBe(true);
    const levels = state.buildings.reduce((n, b) => n + b.level, 0);
    const clock = state.clockMinutes;
    expect(cheatFinishAll(state).ok).toBe(true);
    expect(state.clockMinutes).toBe(clock);
    expect(state.buildings.reduce((n, b) => n + b.level, 0)).toBe(levels + 6);
    expect(state.buildQueue ?? []).toEqual([]);
    expect(state.recruits).toEqual([]);
    expect(state.army[0].count).toBe(3);
    const loaded = deserializeState(serializeState(state))!;
    expect(loaded.buildings).toEqual(state.buildings);
  });

  it('돌림판 횟수와 체력을 되돌린다', () => {
    const state = started();
    for (let i = 0; i < 10; i += 1) spinWheel(state);
    expect(wheelSpinsLeft(state)).toBe(0);
    expect(cheatResetWheel(state).ok).toBe(true);
    expect(wheelSpinsLeft(deserializeState(serializeState(state))!)).toBe(10);
    spendStamina(state, 5);
    expect(cheatFillStamina(state).ok).toBe(true);
    expect(staminaNow(state)).toBe(staminaMax());
  });

  it('시작 지점을 고르기 전에는 쓸 수 없다', () => {
    expect(cheatGive(createGame('easy', 4242), 'food', 10).ok).toBe(false);
  });
});

describe('치트 레벨 지정', () => {
  it('건물 하나 또는 전부를 고른 레벨로 바꾸고, 그 건물의 진행·대기 건설은 없앤다', () => {
    const state = started();
    Object.assign(state.resources, { food: 1e5, wood: 1e5, stone: 1e5, iron: 1e5 });
    state.buildings.find((b) => b.id === 'capital')!.level = 7;
    for (const id of ['barn', 'warehouse', 'barracks', 'drill']) expect(startConstruction(state, id).ok).toBe(true);
    expect(queuedBuilds(state).map((b) => b.id)).toEqual(['drill']);
    expect(cheatSetBuilding(state, 'barn', 9).ok).toBe(true);
    expect(buildingLevel(state, 'barn')).toBe(9);
    // 빈 진행 칸에서 대기하던 건설이 이어서 시작된다.
    expect(queuedBuilds(state)).toHaveLength(0);
    expect(activeBuilds(state).map((b) => b.id).sort()).toEqual(['barracks', 'drill', 'warehouse']);
    expect(cheatSetBuilding(state, 'all', cheatBuildingMax('all')).ok).toBe(true);
    for (const id of cheatBuildings()) expect(buildingLevel(state, id), id).toBe(20);
    expect(activeBuilds(state)).toHaveLength(0);
    for (const bad of [0, 21, 1.5, NaN]) expect(cheatSetBuilding(state, 'barn', bad).ok).toBe(false);
    expect(cheatSetBuilding(state, 'nope', 3).ok).toBe(false);
    expect(buildingLevel(state, 'barn')).toBe(20);
  });

  it('병사 레벨은 부대·예비를 함께 바꾸고 훈련을 없앤다. 병기는 그대로 1이다', () => {
    const state = started();
    state.freebies.train = 1;
    state.buildings.find((b) => b.id === 'barracks')!.level = 20;
    expect(trainSquad(state, 'long_spear').ok).toBe(true);
    const stack = (soldierId: string, level: number, count: number) => ({ soldierId, level, count, heroId: null, equipmentIds: [] });
    state.reserve = [stack('long_spear', 1, 3), stack('long_spear', 2, 4), stack('catapult', 1, 2)];
    expect(cheatSetSoldiers(state, 'all', cheatSoldierMax()).ok).toBe(true);
    expect(cheatSoldierMax()).toBe(6);
    expect(state.army[0].level).toBe(6);
    expect(state.reserve.map((s) => [s.soldierId, s.level, s.count])).toEqual([['long_spear', 6, 7], ['catapult', 1, 2]]);
    expect(state.trainings).toHaveLength(0);
    expect(cheatSetSoldiers(state, 'long_spear', 7).ok).toBe(false);
    expect(cheatSetSoldiers(state, 'catapult', 2).ok).toBe(false);
  });

  it('모두 최대: 건물·병사·외부 영토·정책·영웅이 최대가 되고 저장·시간 경과 뒤에도 남는다', () => {
    const state = started();
    state.governance!.slots[0] = 'policy_006';
    state.heroes.push({ id: 'hero_001', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    const land = state.tiles.find((t) => t.owner === null && t.plot?.kind === 'crop' && t.plot.level === 2)!;
    land.owner = state.playerId;
    state.holdings.push({ index: land.index, garrison: [], buildings: [{ id: 'outpost', cell: 4, level: 1, buildEndsAt: null }, { id: 'farm', cell: 0, level: 1, buildEndsAt: null }] });
    expect(cheatMaxAll(state).ok).toBe(true);
    const loaded = deserializeState(serializeState(state))!;
    advanceTime(loaded, 1);
    expect(loaded.buildings.find((b) => b.id === 'capital')!.level).toBe(20);
    expect(loaded.army[0].level).toBe(6);
    expect(loaded.holdings[0].buildings.map((b) => b.level)).toEqual([5, 2]);
    expect(loaded.policyResearch!.find((p) => p.id === 'policy_006')).toMatchObject({ level: specs.management.policy.maxLevel, researchingUntil: null });
    expect(loaded.heroes[0].grade).toBe(maxGrade());
  });

  it('화면: 대상을 고르고 레벨을 적어 지정하거나 [최대]를 누른다. 숨김 상태면 막힌다', () => {
    const state = started();
    cheatAccess.open = false;
    expect(runCheat(skin, state, 'maxall')!.ok).toBe(false);
    cheatAccess.open = true;
    Object.assign(cheatUi, { building: 'all', buildingLevel: '', soldier: 'all', soldierLevel: '' });
    let last: ReturnType<typeof runCheat> = null;
    const draw = () =>
      panelFor('menu', { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: (a) => void (last = runCheat(skin, state, a.split(':')[1], a.split(':')[2])) }, 'cheats').body;
    const row = (id: string) => draw().querySelector<HTMLElement>(`[data-setting="${id}"]`)!;
    const pick = (id: string, value: string) => {
      const select = row(id).querySelector('select')!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
    };
    pick('cheatBuilding', 'barracks');
    const box = row('cheatBuilding');
    const input = box.querySelector('input')!;
    input.value = '12';
    input.dispatchEvent(new Event('input'));
    box.querySelector<HTMLButtonElement>('[data-action="cheat:bldset:set"]')!.click();
    expect(last!.ok).toBe(true);
    expect(buildingLevel(state, 'barracks')).toBe(12);
    expect(buildingLevel(state, 'barn')).toBe(0);
    row('cheatSoldier').querySelector<HTMLButtonElement>('[data-action="cheat:solset:set"]')!.click();
    expect(last!.ok).toBe(false);
    row('cheatSoldier').querySelector<HTMLButtonElement>('[data-action="cheat:solset:max"]')!.click();
    expect(state.army[0].level).toBe(6);
    row('cheatMaxAll').querySelector('button')!.click();
    expect(buildingLevel(state, 'barn')).toBe(20);
    cheatAccess.open = false;
  });
});

describe('설정 > 치트 화면', () => {
  beforeEach(() => Object.assign(cheatUi, { resource: 'food', amount: 1000, each: {} }));
  afterEach(() => void (cheatAccess.open = false));

  it('기본은 숨김 — 탭이 없고, 탭 이름이나 동작을 직접 불러도 열리거나 바뀌지 않는다', () => {
    const state = started();
    const before = serializeState(state);
    const panel = panelFor('menu', { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: () => undefined }, 'cheats');
    expect(panel.tabs!.map((x) => x.id)).toEqual(['settings', 'skins']);
    expect(panel.activeTab).toBe('settings');
    expect(panel.body.querySelector('[data-action^="cheat:"]')).toBeNull();
    for (const op of ['give', 'finish', 'wheel', 'stamina']) expect(runCheat(skin, state, op)!.ok).toBe(false);
    expect(JSON.parse(serializeState(state)).resources).toEqual(JSON.parse(before).resources);
  });

  it('버전 문구를 7번 이어서 눌러야 열리고, 숨기기로 다시 닫힌다', () => {
    const state = started();
    const acts: string[] = [];
    const draw = (tab?: string) =>
      panelFor('menu', { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: (a) => { acts.push(a); runCheat(skin, state, a.split(':')[1], a.split(':')[2]); } }, tab);
    for (let i = 1; i < UNLOCK_TAPS; i += 1) draw().body.querySelector<HTMLElement>('.app-version')!.click();
    expect(UNLOCK_TAPS).toBe(7);
    expect(cheatAccess.open).toBe(false);
    expect(acts).toEqual([]);
    draw().body.querySelector<HTMLElement>('.app-version')!.click();
    expect(acts).toEqual(['cheat:opened']);
    expect(draw().tabs!.map((x) => x.id)).toEqual(['settings', 'skins', 'cheats']);
    draw('cheats').body.querySelector<HTMLButtonElement>('[data-action="cheat:hide"]')!.click();
    expect(draw('cheats').tabs!.map((x) => x.id)).toEqual(['settings', 'skins']);
    expect(draw('cheats').activeTab).toBe('settings');
  });

  it('띄엄띄엄 누르면 열리지 않는다', () => {
    let now = 1e12;
    for (let i = 0; i < 20; i += 1) expect(tapVersion((now += UNLOCK_GAP_MS + 1))).toBe(false);
    for (let i = 0; i < UNLOCK_TAPS - 2; i += 1) expect(tapVersion((now += 100))).toBe(false);
    expect(tapVersion((now += 100))).toBe(true);
  });

  it('자원별로 개수를 적어 하나씩, 또는 적은 것만 한꺼번에 받는다', () => {
    cheatAccess.open = true;
    const state = started();
    let last: ReturnType<typeof runCheat> = null;
    const draw = () =>
      panelFor('menu', { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: (a) => void (last = runCheat(skin, state, a.split(':')[1], a.split(':')[2])) }, 'cheats').body;
    const ids = cheatResources();
    const body = draw();
    expect([...body.querySelectorAll<HTMLElement>('.cheat-each input')].map((x) => x.dataset.resource)).toEqual(ids);
    const type = (root: HTMLElement, id: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>(`input[data-resource="${id}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
    const before = { ...res(state) };
    type(body, 'iron', '321');
    type(body, 'scroll', '7');
    click(body, 'cheat:one:iron');
    expect(res(state)).toEqual({ ...before, iron: before.iron + 321 });
    // 다시 그려도 적은 값이 남고, 빈 칸은 받지 않는다
    const again = draw();
    expect(again.querySelector<HTMLInputElement>('input[data-resource="scroll"]')!.value).toBe('7');
    click(again, 'cheat:each');
    expect(res(state)).toEqual({ ...before, iron: before.iron + 642, scroll: before.scroll + 7 });
    // 빈 칸의 [받기], 잘못된 개수는 아무것도 주지 않는다
    const now = { ...res(state) };
    click(again, 'cheat:one:wood');
    expect(last!.ok).toBe(false);
    type(again, 'wood', '0');
    click(again, 'cheat:each');
    expect(last!.ok).toBe(false);
    expect(res(state)).toEqual(now);
  });

  it('여러 자원 중 하나라도 잘못되면 아무것도 주지 않는다', () => {
    const state = started();
    const now = { ...res(state) };
    expect(cheatGiveMany(state, { food: 10, wood: CHEAT_MAX_AMOUNT + 1 }).ok).toBe(false);
    expect(cheatGiveMany(state, {}).ok).toBe(false);
    expect(res(state)).toEqual(now);
  });

  it('열면 설정 창 안 탭에서 자원과 수량을 골라 지급한다', () => {
    cheatAccess.open = true;
    const state = started();
    const draw = () =>
      panelFor('menu', { skin, state, settings: DEFAULT_UI_SETTINGS, skinId: 'korea', updateSettings: () => undefined, selectSkin: () => undefined, focusTile: () => undefined, act: (a) => void runCheat(skin, state, a.split(':')[1], a.split(':')[2]) }, 'cheats');
    expect(draw().tabs!.map((x) => x.id)).toEqual(['settings', 'skins', 'cheats']);
    const click = (action: string) => draw().body.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
    expect(draw().body.querySelectorAll('[data-action^="cheat:res:"]')).toHaveLength(specs.map.resources.length);
    click('cheat:res:stone');
    const input = draw().body.querySelector<HTMLInputElement>('.cheat-amount')!;
    input.value = '777';
    input.dispatchEvent(new Event('change'));
    const before = state.resources.stone;
    click('cheat:give');
    expect(state.resources.stone).toBe(before + 777);
  });
});
