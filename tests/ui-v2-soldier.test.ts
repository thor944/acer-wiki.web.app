// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseStart, createGame, hourlyProductionOf } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import { AppV2 } from '../src/ui-v2/app-v2';
import { captureGainModel, releaseBoxModel, scoreStars, soldierCardModel, statCells, teamOptions } from '../src/ui-v2/soldier-model';
import { buildCaptureSuccess, buildReleaseBox, buildSoldierWindow } from '../src/ui-v2/soldier-window';

/** v2 병사 화면: 병사 상태 창 · 업그레이드 확인 · 장비 목록 · 해제할 병사 선택 · 점령 성공. */

const skin = getSkin('korea');
const soldier = (id: string) => specs.soldiers.soldiers.find((s) => s.id === id)!;

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [
    { soldierId: 'sword_shield', level: 1, count: 3, heroId: null, equipmentIds: [] },
    { soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] },
  ];
  const barracks = state.buildings.find((b) => b.id === 'barracks');
  if (barracks) barracks.level = 3;
  else state.buildings.push({ id: 'barracks', level: 3, buildEndsAt: null });
  return state;
}

const noop = () => {};

describe('병사 상태 창 모델', () => {
  it('능력치 6칸은 스펙 그대로(체력 · 분노 시작/최대 · 이동 칸 / 공격력 · 사거리 · 식량 유지비)', () => {
    const s = soldier('long_spear');
    const cells = statCells(skin, s, 2);
    expect(cells.map((c) => c.key)).toEqual(['hp', 'rage', 'move', 'atk', 'range', 'upkeep']);
    const row = s.levels.find((l) => l.level === 2)!;
    expect(cells[0].value).toBe(`${row.hp}/${row.hp}`);
    expect(cells[1].value).toBe(`${s.stats.rageStart}/${s.stats.rageMax}`);
    expect(cells[2].value).toBe(`${s.stats.moveRange}칸`);
    expect(cells[3].value).toBe(String(row.atk));
    expect(cells[4].value).toBe(`${s.stats.attackRange}칸`);
    expect(cells[5].value).toBe(String(Math.round((s.stats.foodUpkeep ?? 0) * specs.territory.production.costScale * 100) / 100));
  });

  it('소속 군대는 팀 번호, 예비 병력이면 `예비 병력`, 팀 목록은 (병력/정원)', () => {
    const state = playing();
    const m = soldierCardModel(skin, state, 'long_spear')!;
    expect(m.team).toBe('팀 2');
    expect(m.owner).toBeNull();
    expect(m.level).toBe(1);
    expect(m.train.from).toBe(1);
    expect(m.train.to).toBe(2);
    const teams = teamOptions(skin, state, 'long_spear');
    expect(teams.map((x) => x.label)).toEqual(['팀 1', '팀 2']);
    expect(teams[1].current).toBe(true);
    expect(teams[0].count).toMatch(/^\(3\/\d+\)$/);
    expect(soldierCardModel(skin, state, 'nope')).toBeNull();
  });
});

describe('병사 상태 창 DOM', () => {
  it('레벨업은 경험치 두루마리 하나뿐: `📜1을(를) 사용해 Lv.1에서 Lv.2까지 업그레이드 하시겠습니까?` + 취소/확인', () => {
    const state = playing();
    state.resources.scroll = 10;
    const m = soldierCardModel(skin, state, 'long_spear')!;
    const card = buildSoldierWindow(skin, m, null, [], { close: noop, popup: noop, confirm: noop, equip: noop, unequip: noop, formation: noop, soon: noop });
    expect([...card.querySelectorAll<HTMLElement>('.sw-foot button')].map((b) => b.dataset.action)).toEqual(['soldier-scroll-ask']);
    const confirm = vi.fn();
    const popup = vi.fn();
    const node = buildSoldierWindow(skin, m, 'scroll', [], { close: noop, popup, confirm, equip: noop, unequip: noop, formation: noop, soon: noop });
    expect(m.scroll.costText).toBe('1');
    expect(node.querySelector('.sw-confirm-text')!.textContent).toBe(`${m.scroll.costText}을(를) 사용해 Lv.1에서 Lv.2까지 업그레이드 하시겠습니까?`);
    node.querySelector<HTMLElement>('[data-action="soldier-scroll"]')!.click();
    expect(confirm).toHaveBeenCalled();
    node.querySelector<HTMLElement>('[data-action="soldier-cancel"]')!.click();
    expect(popup).toHaveBeenCalledWith(null);
  });

  it('장비 목록: 끼운 장비가 없으면 `장비 없음` · `장비를 선택하세요.`(명칭 치환 안 함)', () => {
    const state = playing();
    state.equipment = [];
    const m = soldierCardModel(skin, state, 'long_spear')!;
    const node = buildSoldierWindow(skin, m, 'equip', [], { close: noop, popup: noop, confirm: noop, equip: noop, unequip: noop, formation: noop, soon: noop });
    expect(node.querySelector('.sw-card')!.classList.contains('is-dim')).toBe(true);
    expect(node.querySelector('.sw-equip-head')!.textContent).toBe('장비 없음');
    expect(node.querySelector('.sw-equip-empty')!.hasAttribute('data-skinned')).toBe(true);
  });
});

describe('해제할 병사 선택', () => {
  it('아무것도 안 골랐으면 안내 문구, 고르면 레벨 ◁ ▷ 범위 안 능력치 · 행군 속도 · 비용 계수 · 별', () => {
    const state = playing();
    const empty = releaseBoxModel(skin, state, null, null);
    expect(empty.cards).toHaveLength(3);
    expect(empty.detail).toBeNull();
    const box = buildReleaseBox(skin, empty, { select: noop, level: noop, reset: noop, pick: noop, soon: noop });
    expect(box.querySelector('.sw-detail-empty')!.textContent).toBe('병사을(를) 하나 선택하세요.');

    const m = releaseBoxModel(skin, state, 1, 99);
    const d = m.detail!;
    expect(m.cards[1].selected).toBe(true);
    expect(d.level).toBe(d.maxLevel);
    expect(d.stars).toBeGreaterThanOrEqual(1);
    expect(d.stars).toBeLessThanOrEqual(5);
    expect(d.marchSpeed).toMatch(/칸\/시간$/);
    expect(m.pick.action).toBe('draft:pick:1');
    const select = vi.fn();
    const level = vi.fn();
    const node = buildReleaseBox(skin, m, { select, level, reset: noop, pick: noop, soon: noop });
    expect(node.querySelectorAll('.sw-stat')).toHaveLength(6);
    expect(node.querySelector<HTMLButtonElement>('[data-action="release-level:+1"]')!.disabled).toBe(true);
    node.querySelector<HTMLElement>('[data-action="release-level:-1"]')!.click();
    expect(level).toHaveBeenCalledWith(d.maxLevel - 1);
    node.querySelectorAll<HTMLElement>('.sw-pick')[2].click();
    expect(select).toHaveBeenCalledWith(2);
  });

  it('평가 별은 1~5', () => {
    expect(scoreStars(-1e9)).toBe(1);
    expect(scoreStars(1e9)).toBe(5);
  });
});

describe('점령 성공', () => {
  it('새 땅이 늘린 시간당 생산량을 보여 주고 상태는 그대로 둔다', () => {
    const state = playing();
    const tile = state.tiles.find((t) => !t.owner && t.plot)!;
    const before = hourlyProductionOf(state);
    tile.owner = state.playerId;
    const after = hourlyProductionOf(state);
    const m = captureGainModel(skin, state, tile.index);
    expect(tile.owner).toBe(state.playerId);
    const gained = (['food', 'wood', 'stone'] as const).filter((r) => Math.round(after[r] - before[r]) !== 0);
    expect(m.lines.map((l) => l.resource)).toEqual(gained);
    const close = vi.fn();
    const node = buildCaptureSuccess(skin, m, close);
    expect(node.querySelector('.cs-ribbon')!.textContent).toBe('점령 성공');
    expect(node.querySelector('.cs-hint')!.textContent).toBe('아무 곳이나 탭하여 계속하세요');
    node.click();
    expect(close).toHaveBeenCalled();
  });
});

describe('AppV2 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('영지 안 군영 병사를 누르면 병사 상태 창, `+` 군대는 v2 해제할 병사 선택', async () => {
    const state = playing();
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const api = app as unknown as { enterTerritory(i: number): void; openPanel(id: string, tab?: string): void; onModalAction(a: string): void };
    api.enterTerritory(-1);
    const unit = root.querySelector<HTMLElement>('.v2-camp-unit[data-soldier]');
    expect(unit).toBeTruthy();
    unit!.click();
    expect((root.querySelector('.sw-card') as HTMLElement).dataset.soldier).toBe(unit!.dataset.soldier);
    root.querySelector<HTMLElement>('[data-action="soldier-team"]')!.click();
    expect(root.querySelector('.sw-teams')).toBeTruthy();

    // 경험치 두루마리 → 확인 → 바로 레벨업(훈련 대기 없음)
    const live = (app as unknown as { state: GameState }).state;
    const id = unit!.dataset.soldier!;
    const squad = live.army.find((s) => s.soldierId === id)!;
    live.resources.scroll = 99;
    const before = squad.level;
    (app as unknown as { openSheet(s: unknown): void }).openSheet({ kind: 'soldier', id, popup: 'scroll' });
    root.querySelector<HTMLElement>('[data-action="soldier-scroll"]')!.click();
    expect(squad.level).toBe(before + 1);
    expect(live.trainings ?? []).toHaveLength(0);

    api.openPanel('building', 'recruit');
    // 대표 요청(2026-12-26): [+] 는 군대 추가(병종 골라 모집)이고, 해제 3지선다는 [새 병종 해제] 버튼으로만 연다.
    api.onModalAction('rui:squad:new');
    expect(root.querySelector('.rw-release.is-v2')).toBeNull();
    expect(root.querySelector('.rw-go')).toBeTruthy();
    expect(root.querySelector('.rw-release-toggle')).toBeTruthy();
    api.onModalAction('rui:releaseOpen:1');
    expect(root.querySelector('.rw-release.is-v2 .sw-detail-empty')).toBeTruthy();
    root.querySelectorAll<HTMLElement>('.sw-pick')[0].click();
    expect(root.querySelector('.sw-detail.is-filled')).toBeTruthy();
  });
});
