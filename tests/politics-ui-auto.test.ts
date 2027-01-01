// @vitest-environment jsdom
/** 상속 재확인 카드 자동 표시(내전·토벌전 진압 뒤)와 영주 행 구조. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceSeconds, autoStart, createGame } from '../src/core/game';
import { awardMerit, ensurePolitics, proposeAppointment, resolveAppointment, type LordState } from '../src/core/politics';
import { endCivilWar, startCivilWar, suppressLord } from '../src/core/rebellion';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { AppV2 } from '../src/ui-v2/app-v2';

function withLords(): { state: GameState; leader: LordState } {
  const state = autoStart(createGame('easy', 4242));
  ensurePolitics(state);
  const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
  const dist = (t: { x: number; y: number }) => Math.abs(t.x - cap.x) + Math.abs(t.y - cap.y);
  const lords = ['hero_001', 'hero_002'].map((heroId) => {
    state.heroes.push({ id: heroId, level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    const free = state.tiles
      .filter((t) => t.owner === null && t.terrain !== 'water' && dist(t) < 20)
      .sort((a, b) => dist(a) - dist(b) || a.index - b.index)
      .slice(0, 2)
      .map((t) => t.index);
    for (const i of free) state.tiles[i].owner = state.playerId;
    state.holdings.push({ index: free[0], buildings: [{ id: 'outpost', cell: 4, level: 1, buildEndsAt: null }], garrison: [{ soldierId: 'long_spear', level: 1, count: 3 }] });
    awardMerit(state, [heroId], 'enemyCapital');
    expect(proposeAppointment(state, free[0]).ok).toBe(true);
    const lord = resolveAppointment(state, 'accept').lord!;
    lord.estateIds = free;
    return lord;
  });
  return { state, leader: lords[0] };
}

interface Inner {
  state: GameState;
  sheet: { kind: string } | null;
  renderGame(): void;
  openSheet(s: { kind: 'wheel' } | null): void;
}

async function boot(state: GameState): Promise<{ root: HTMLElement; app: Inner }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new AppV2(root);
  await app.start();
  [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'))!.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { root, app: app as unknown as Inner };
}

const inheritButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-action^="pol:succession:inherit"]');

describe('상속 재확인 카드 자동 표시', () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  for (const kind of ['토벌전', '내전'] as const) {
    it(`${kind} 진압 뒤 카드가 저절로 한 번 뜨고, 닫으면 다시 뜨지 않으며 [상속] 으로 연다`, async () => {
      const { state, leader } = withLords();
      const { root, app } = await boot(state);
      const live = app.state;
      const lord = live.politics!.lords.find((l) => l.id === leader.id)!;
      if (kind === '토벌전') expect(suppressLord(live, lord.id).ok).toBe(true);
      else startCivilWar(live, lord, false);
      app.renderGame();
      expect(live.politics!.rebellion!.war).toBeTruthy();
      expect(app.sheet).toBeNull();
      endCivilWar(live);
      app.renderGame();
      expect(live.politics!.pendingSuccession).toBeTruthy();
      expect(inheritButton(root)).toBeTruthy();
      app.openSheet(null);
      expect(inheritButton(root)).toBeNull();
      app.renderGame();
      expect(inheritButton(root)).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-action="v2:politics"]')!.click();
      inheritButton(root)!.click();
      expect(live.politics!.pendingSuccession).toBeNull();
      expect(live.politics!.lords.some((l) => l.isHeir)).toBe(true);
    });
  }

  it('본거지를 함락하면 30분을 보내지 않아도 몇 초 안에 진압되어 상속이 올라온다', () => {
    const { state, leader } = withLords();
    suppressLord(state, leader.id);
    const war = state.politics!.rebellion!.war!;
    const base = state.factions.find((f) => f.id === war.factionId)!.capital;
    advanceSeconds(state, 1);
    expect(state.politics!.rebellion!.war).toBeTruthy();
    state.tiles[base].owner = state.playerId;
    advanceSeconds(state, 1);
    expect(state.clockMinutes).toBe(0);
    expect(state.politics!.rebellion!.war).toBeNull();
    expect(state.politics!.pendingSuccession).toBeTruthy();
  });

  it('다른 창을 보는 중이면 그 창을 닫은 뒤에 뜬다', async () => {
    const { state, leader } = withLords();
    const { root, app } = await boot(state);
    suppressLord(app.state, leader.id);
    app.openSheet({ kind: 'wheel' });
    endCivilWar(app.state);
    app.renderGame();
    expect(app.sheet!.kind).toBe('wheel');
    app.openSheet(null);
    expect(inheritButton(root)).toBeTruthy();
  });

  it('답을 기다리는 세이브를 불러와도 뜬다', async () => {
    const { state, leader } = withLords();
    suppressLord(state, leader.id);
    endCivilWar(state);
    const { root } = await boot(state);
    await vi.waitFor(() => expect(inheritButton(root)).toBeTruthy());
  });
});
