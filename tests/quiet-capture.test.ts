// @vitest-environment jsdom
/** 대표 지시(2027-01-01): 점령·공격 도착 때 전투 영상과 점령 결과 창을 띄우지 않고 아래 작은 글로만 알린다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoStart, createGame } from '../src/core/game';
import { capitalIndex } from '../src/core/territory';
import { neighbors } from '../src/core/mapgen';
import { startClaimMarch } from '../src/core/march';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { BattleReport, GameState } from '../src/core/types';
import { AppV2 } from '../src/ui-v2/app-v2';

interface Inner {
  state: GameState;
  report: BattleReport | null;
  renderGame(): void;
  tick(): void;
}

async function boot(spears: number): Promise<{ root: HTMLElement; app: Inner; target: number }> {
  const state = autoStart(createGame('easy', 4242));
  state.army = [{ soldierId: 'long_spear', level: spears > 1 ? 3 : 1, count: spears, heroId: null, equipmentIds: [] }];
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new AppV2(root);
  await app.start();
  [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'))!.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  const inner = app as unknown as Inner;
  const live = inner.state;
  const { mvpWidth, mvpHeight } = live.mapSpec.grid;
  const mine = live.tiles.filter((t) => t.owner === live.playerId).map((t) => t.index);
  expect(mine).toContain(capitalIndex(live));
  const target = mine.flatMap((i) => neighbors(i, mvpWidth, mvpHeight)).find((i) => live.tiles[i].owner === null && startClaimMarch(live, i).ok)!;
  expect(target).toBeDefined();
  // 지는 경우: 가장 센 짐승을 그 칸에 둔다.
  if (spears === 1) live.tiles[target].beast = structuredClone(live.tiles.filter((t) => t.beast).sort((a, b) => b.beast!.level - a.beast!.level)[0].beast);
  return { root, app: inner, target };
}

describe('점령 알림', () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });
  afterEach(() => vi.useRealTimers());

  for (const [name, spears] of [['이기면', 20], ['지면', 1]] as const) {
    it(`${name} 전투 화면·결과 창 없이 글만 뜨고 저절로 사라진다. 전투 보고에는 남는다`, async () => {
      const { root, app } = await boot(spears);
      vi.useFakeTimers();
      for (let i = 0; i < 4000 && !app.state.marchLog.some((r) => r.kind === 'claim'); i += 1) app.tick();
      const record = app.state.marchLog.find((r) => r.kind === 'claim')!;
      expect(record.won).toBe(spears === 20);
      expect(app.report).toBeNull();
      expect(root.querySelector('.v2-battle, .battle-overlay, .v2-capture-overlay')).toBeNull();
      expect(root.querySelector('.v2-toast')!.textContent).toContain('점령');
      expect(app.state.battleLog!.length).toBeGreaterThan(0);
      vi.advanceTimersByTime(4100);
      expect(root.querySelector('.v2-toast')).toBeNull();
      app.renderGame();
      expect(root.querySelector('.v2-toast')).toBeNull();
    });
  }
});
