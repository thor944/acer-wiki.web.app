// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBattle } from '../src/core/combat';
import { DISPATCH_MAX, squadCardId } from '../src/core/dispatch';

const MAIN_ARMY_ID = squadCardId('long_spear');
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import { capitalIndex, tileLevel } from '../src/core/territory';
import { grantCaptureChest, openPendingChests } from '../src/core/treasure';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import { AppV2 } from '../src/ui-v2/app-v2';
import {
  allArmiesModel,
  chestCardModel,
  dispatchWindowModel,
  localArmyModel,
  placeLabel,
  productionWindowModel,
  reportCards,
  territoryTabModel,
  tilesPerHour,
} from '../src/ui-v2/army-model';
import { buildChestCard, buildDispatchWindow, buildLocalArmyWindow, buildProductionWindow, buildTroopsWindow } from '../src/ui-v2/army-window';

/** v2 군대 화면: 군대 선택 · 현재 지역의 군대 · 군대 창 3탭 · 보물상자 카드 · 생산량 정보. */

const skin = getSkin('korea');

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [
    { soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] },
    { soldierId: 'sword_shield', level: 1, count: 1, heroId: null, equipmentIds: [] },
  ];
  return state;
}

function cap(state: GameState) {
  return state.tiles[capitalIndex(state)];
}

function nearFree(state: GameState, d: number): number {
  const c = cap(state);
  return state.tiles.find((t) => !t.owner && Math.max(Math.abs(t.x - c.x), Math.abs(t.y - c.y)) === d)!.index;
}

const noop = () => undefined;

describe('군대 화면 모델', () => {
  it('칸 이름+좌표, 속도(칸/시간)는 가장 느린 병종 기준', () => {
    const state = playing();
    const c = cap(state);
    expect(placeLabel(skin, state, c.index)).toMatch(new RegExp(`\\(${c.x},${c.y}\\)$`));
    expect(placeLabel(skin, state, null)).toBe('');
    expect(tilesPerHour([])).toBe(0);
    expect(tilesPerHour(state.army)).toBeGreaterThan(0);
  });

  it('군대 선택: 고른 팀이 위로·순번, 선택함 N/5, 빈 땅이면 난이도 배지', () => {
    const state = playing();
    const target = nearFree(state, 1);
    const none = dispatchWindowModel(skin, state, target, []);
    expect(none.max).toBe(DISPATCH_MAX);
    expect(none.count).toBe(0);
    expect(none.badge?.label).toBeTruthy();
    expect(none.owner).toBeNull();
    expect(none.cards[0].checked).toBe(false);
    const picked = dispatchWindowModel(skin, state, target, [MAIN_ARMY_ID]);
    expect(picked.cards[0]).toMatchObject({ id: MAIN_ARMY_ID, name: '팀 1', checked: true, order: 1 });
    expect(picked.cards[0].time).toMatch(/^\d+:\d\d:\d\d$/);
    // 내 거점이면 배지 대신 `본인의 영지`
    const own = dispatchWindowModel(skin, state, capitalIndex(state), []);
    expect(own.badge).toBeNull();
    expect(own.owner).toBe('본인의 영지');
  });

  it('현재 지역의 군대: 수비측은 이 칸의 팀(속도 표기), 공격측은 이 칸으로 오는 적', () => {
    const state = playing();
    const index = capitalIndex(state);
    const def = localArmyModel(skin, state, index, 'defense');
    expect(def.ribbon).toBe('수비군');
    // 본성에 있는 팀마다 1장(부대 1개 = 1팀).
    expect(def.cards).toHaveLength(state.army.length);
    expect(def.cards[0].corner).toMatch(/칸\/시간$/);
    expect(def.cards[0].status).toBe('대기 중');
    const empty = localArmyModel(skin, state, index, 'attack');
    expect(empty.cards).toHaveLength(0);
    state.invasion.threats.push({ id: 9, factionId: state.factions[1].id, targetIndex: index, troops: 12, createdAt: 0, detectedAt: 0, arrivesAt: state.clockMinutes + 30, against: 'player' });
    const atk = localArmyModel(skin, state, index, 'attack');
    expect(atk.ribbon).toBe('공격군');
    expect(atk.cards[0]).toMatchObject({ unitsText: '병력 12기', statusId: 'enemy' });
  });

  it('모든 군대 · 영지 · 전투 보고 모델', () => {
    const state = playing();
    const all = allArmiesModel(skin, state);
    expect(all.count).toBe(state.army.length);
    expect(all.cards[0].cornerIndex).toBe(capitalIndex(state));
    const terr = territoryTabModel(skin, state);
    expect(terr.rows).toHaveLength(specs.territory.tileLevel.tiers.length);
    expect(terr.total).toBeGreaterThan(0);
    expect(terr.truce).toBeTruthy();
    expect(reportCards(skin, state)).toEqual([]);
    const c = cap(state);
    const enemy = state.tiles.find((t) => !t.owner && tileLevel(state, t.index) >= 6 && Math.max(Math.abs(t.x - c.x), Math.abs(t.y - c.y)) <= 8)!;
    resolveBattle(state, enemy);
    const cards = reportCards(skin, state);
    expect(cards).toHaveLength(1);
    expect(cards[0].lines[0]).toContain('에서 전투가 일어났습니다.');
    expect(cards[0].lines).toHaveLength(5);
  });

  it('보물상자 카드: 열기 전 closed → 연 뒤 opened(보상 합), 없으면 none', () => {
    const state = playing();
    expect(chestCardModel(skin, state).step).toBe('none');
    grantCaptureChest(state, nearFree(state, 1));
    const closed = chestCardModel(skin, state);
    expect(closed.step).toBe('closed');
    expect(closed.title).toMatch(/^보물상자\(.+\)$/);
    openPendingChests(state);
    const opened = chestCardModel(skin, state);
    expect(opened.step).toBe('opened');
    expect(opened.rewards.length).toBeGreaterThan(0);
  });

  it('생산량 정보: 자원 건물 한 줄 + 일반 영토 + 자원지 Lv.5→1, 식량만 병사 소비', () => {
    const state = playing();
    const food = productionWindowModel(skin, state, 'food');
    expect(food.rows[0]).toMatchObject({ kind: 'building', name: '농장', art: { building: 'farm' } });
    expect(food.rows[1]).toMatchObject({ id: 'general', name: '일반 영토', art: null });
    expect(food.rows[2].art).toEqual({ plot: 'crop', level: 5 });
    expect(food.rows.slice(2).map((r) => r.name)).toEqual(['Lv.5 식량 자원지', 'Lv.4 식량 자원지', 'Lv.3 식량 자원지', 'Lv.2 식량 자원지', 'Lv.1 식량 자원지']);
    expect(food.sums.map((s) => s.key)).toEqual(['base', 'plot', 'upkeep', 'total']);
    expect(productionWindowModel(skin, state, 'wood').sums.map((s) => s.key)).toEqual(['base', 'plot', 'total']);
    expect(food.stock).toMatch(/^현재 자원\/수용량: \d+\/\d+$/);
  });
});

describe('군대 화면 DOM', () => {
  it('군대 선택: 카드 누르면 toggle, [확인]·[예측]', () => {
    const state = playing();
    const calls: string[] = [];
    const h = { toggle: (id: string) => calls.push(`t:${id}`), confirm: () => calls.push('ok'), predict: () => calls.push('p'), closePrediction: noop, close: noop, focus: noop, soon: noop, formation: noop };
    const node = buildDispatchWindow(skin, dispatchWindowModel(skin, state, nearFree(state, 1), [MAIN_ARMY_ID]), null, h);
    expect(node.querySelector('.aw-count')?.textContent).toBe('선택함: 1/5');
    expect(node.querySelector('.aw-dcard.is-checked .aw-check')?.textContent).toBe('1');
    node.querySelector<HTMLElement>('.aw-dcard')!.click();
    node.querySelector<HTMLElement>('[data-action="dispatch-confirm"]')!.click();
    node.querySelector<HTMLElement>('[data-action="dispatch-predict"]')!.click();
    expect(calls).toEqual([`t:${MAIN_ARMY_ID}`, 'ok', 'p']);
  });

  it('현재 지역의 군대: [공격측] → side, 빈 목록은 실루엣', () => {
    const state = playing();
    const sides: string[] = [];
    const node = buildLocalArmyWindow(skin, localArmyModel(skin, state, capitalIndex(state), 'attack'), { side: (s) => sides.push(s), focus: noop, chest: noop, soon: noop, formation: noop, close: noop });
    expect(node.querySelector('.aw-empty-art')).toBeTruthy();
    node.querySelector<HTMLElement>('[data-side="defense"]')!.click();
    expect(sides).toEqual(['defense']);
  });

  it('군대 창 탭·영지 바로가기·생산량 탭·보물상자 버튼', () => {
    const state = playing();
    const got: string[] = [];
    const h = { tab: (id: string) => got.push(`tab:${id}`), report: noop, shortcut: (id: string) => got.push(`sc:${id}`), focus: noop, chest: noop, soon: noop, formation: noop, close: noop };
    const terr = buildTroopsWindow(skin, { tab: 'territory', territory: territoryTabModel(skin, state) }, h);
    expect(terr.querySelectorAll('.aw-terr-row')).toHaveLength(specs.territory.tileLevel.tiers.length);
    terr.querySelector<HTMLElement>('[data-tab="reports"]')!.click();
    terr.querySelector<HTMLElement>('[data-action="territory:wood"]')!.click();
    expect(got).toEqual(['tab:reports', 'sc:wood']);
    const prod = buildProductionWindow(skin, productionWindowModel(skin, state, 'food'), { tab: (r) => got.push(`res:${r}`), close: noop });
    prod.querySelector<HTMLElement>('[data-tab="stone"]')!.click();
    expect(got.at(-1)).toBe('res:stone');
    grantCaptureChest(state, nearFree(state, 1));
    const chest = buildChestCard(skin, chestCardModel(skin, state), { open: () => got.push('open'), claim: noop, close: noop });
    chest.querySelector<HTMLElement>('[data-action="chest-open"]')!.click();
    expect(got.at(-1)).toBe('open');
  });
});

describe('AppV2 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('영지 안 [군대] → 현재 지역의 군대, 월드맵 [군대] → v2 군대 창, 자원바 → v2 생산량 정보', async () => {
    const state = playing();
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const api = app as unknown as { enterTerritory(i: number): void; onHudAction(a: string): void; setView(v: 'field' | 'interior'): void };
    api.enterTerritory(-1);
    root.querySelector<HTMLElement>('.v2-dock-btn[data-item="army"]')!.click();
    expect(root.querySelector('.v2-army-overlay.is-local')).toBeTruthy();
    root.querySelector<HTMLElement>('[data-side="attack"]')!.click();
    expect((root.querySelector('.v2-army-overlay.is-local') as HTMLElement).dataset.side).toBe('attack');
    api.setView('field');
    api.onHudAction('open:troops');
    expect(root.querySelector('.v2-army-overlay.is-troops')).toBeTruthy();
    expect(root.querySelector('.modal')).toBeNull();
    root.querySelector<HTMLElement>('.aw-tab[data-tab="territory"]')!.click();
    expect((root.querySelector('.v2-army-overlay.is-troops') as HTMLElement).dataset.tab).toBe('territory');
    api.onHudAction('close-modal');
    api.onHudAction('production:wood');
    expect((root.querySelector('.v2-army-overlay.is-production') as HTMLElement).dataset.resource).toBe('wood');
    expect(root.querySelector('.production-popup')).toBeNull();
  });
});
