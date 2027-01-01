// @vitest-environment jsdom
/** 대표님 버그 제보(2027-01-01): 모집·건설을 걸어도 시간이 흐르지 않고, 모집 대기열은 첫 칸만 끝났다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceSeconds, autoStart, createGame } from '../src/core/game';
import { ensureBuilding, recruitSoldiers, startConstruction } from '../src/core/management';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { AppV2 } from '../src/ui-v2/app-v2';

interface Inner {
  state: GameState;
  ticker: unknown;
  viewMode: string;
  renderGame(): void;
  tick(): void;
  openPanel(id: string, tab?: string): void;
  openSheet(s: unknown): void;
  setView(mode: 'field' | 'interior'): void;
}

function newGame(): GameState {
  const state = autoStart(createGame('normal', 4242));
  for (const id of ['capital', 'barracks']) ensureBuilding(state, id).level = 5;
  Object.assign(state.resources, { food: 5000, wood: 5000, stone: 5000 });
  state.marches = [];
  return state;
}

const queue = (state: GameState, n: number, each = 2) => {
  for (let i = 0; i < n; i += 1) expect(recruitSoldiers(state, 'long_spear', each, { intoArmy: true }).ok).toBe(true);
};
const spears = (state: GameState) => [...state.army, ...state.reserve].filter((s) => s.soldierId === 'long_spear').reduce((n, s) => n + s.count, 0);

async function boot(state: GameState): Promise<{ root: HTMLElement; app: Inner }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new AppV2(root);
  await app.start();
  [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'))!.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { root, app: app as unknown as Inner };
}

describe('모집 대기열(규칙)', () => {
  it('6칸을 모두 걸면 시간이 지난 만큼 전부 모집된다', () => {
    const state = newGame();
    const before = spears(state);
    for (let i = 0; i < 6; i += 1) {
      queue(state, 1);
      advanceSeconds(state, 20);
    }
    expect(state.recruits).toHaveLength(6);
    advanceSeconds(state, 60 * 10);
    expect(state.recruits).toHaveLength(0);
    expect(spears(state)).toBe(before + 12);
  });
});

describe('실시간 시계(화면)', () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });
  afterEach(() => vi.useRealTimers());

  it('행군이 없어도 모집·건설이 있으면 시계가 돌고, 모두 끝나면 멈춘다', async () => {
    const { app } = await boot(newGame());
    const state = app.state;
    expect(app.ticker).toBeNull();
    const before = spears(state);
    vi.useFakeTimers();
    queue(state, 6);
    expect(startConstruction(state, 'barn').ok).toBe(true);
    app.renderGame();
    expect(app.ticker).not.toBeNull();
    vi.advanceTimersByTime(60_000 * 8);
    expect(state.recruits).toHaveLength(0);
    expect(spears(state)).toBe(before + 12);
    expect(ensureBuilding(state, 'barn').level).toBe(1);
    expect(app.ticker).toBeNull();
  });

  it('열려 있는 모집 창의 6칸 남은 시간이 1초마다 줄고, 입력·창은 그대로다', async () => {
    const { root, app } = await boot(newGame());
    vi.useFakeTimers();
    queue(app.state, 6);
    app.openPanel('building', 'recruit');
    const win = root.querySelector('.rw-queue')!;
    const left = () => [...win.querySelectorAll('.rw-q-left')].map((n) => n.textContent);
    const first = left();
    expect(first).toHaveLength(6);
    vi.advanceTimersByTime(3000);
    expect(win.isConnected).toBe(true);
    const secs = (t: string | null) => t!.split(':').reduce((a, b) => a * 60 + Number(b), 0);
    left().forEach((t, i) => expect(secs(t)).toBe(secs(first[i]) - 3));
  });

  it('영지 화면: 건물 위·하단 건설·모집 표시가 1초마다 줄고, 완공되면 레벨이 바뀐다', async () => {
    const { root, app } = await boot(newGame());
    vi.useFakeTimers();
    queue(app.state, 1);
    expect(startConstruction(app.state, 'barn').ok).toBe(true);
    app.setView('interior');
    const text = () => ['.v2-build-timer[data-timer="barn"]', '.v2-progress-btn[data-item="build"] .v2-btn-sub', '.v2-progress-btn[data-item="recruit"] .v2-btn-sub'].map((q) => root.querySelector(q)?.textContent);
    const before = text();
    expect(before[0]).toBe('0:10');
    vi.advanceTimersByTime(2000);
    const after = text();
    expect(after[0]).toBe('0:08');
    after.forEach((t, i) => expect(t).not.toBe(before[i]));
    vi.advanceTimersByTime(9000);
    expect(root.querySelector('.v2-build-timer[data-timer="barn"]')).toBeNull();
    expect(app.state.buildings.find((b) => b.id === 'barn')!.level).toBe(1);
    expect(app.ticker).not.toBeNull();
  });
});
