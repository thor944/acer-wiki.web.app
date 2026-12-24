// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { STATE_VERSION, advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  BACKUP_KEY,
  BrowserStorage,
  MemoryStorage,
  SAVE_KEY,
  canMigrate,
  deserializeState,
  loadGame,
  migrate,
  saveGame,
  serializeState,
  type SaveStep,
} from '../src/core/save';
import type { GameState } from '../src/core/types';

/**
 * M6 ① 이어하기·세이브 안전성
 * - 저장 실패(저장소 가득 참)는 예외 대신 false, 이전 세이브는 그대로
 * - 이어받지 못하는 세이브(깨짐·v6 이하·앱보다 새 버전)는 지우지 않고 백업 키로 옮긴다
 * - 버전 이전 사슬(SAVE_MIGRATIONS): STATE_VERSION 을 올리면 한 단계씩 옮긴다
 * - 앱이 백그라운드로 가면(visibilitychange hidden·pagehide) 지금 대전을 저장한다
 */

function started(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** setItem 이 QuotaExceededError 처럼 던지는 저장소 */
class FullStorage extends MemoryStorage {
  full = false;
  override setItem(key: string, value: string): void {
    if (this.full) throw new DOMException('quota', 'QuotaExceededError');
    super.setItem(key, value);
  }
}

describe('저장 실패', () => {
  it('저장소가 가득 차면 false 를 돌려주고 이전 세이브는 남는다', async () => {
    const storage = new FullStorage();
    const state = started();
    expect(await saveGame(state, storage)).toBe(true);
    const before = storage.getItem(SAVE_KEY);
    advanceTime(state, 60);
    storage.full = true;
    expect(await saveGame(state, storage)).toBe(false);
    expect(storage.getItem(SAVE_KEY)).toBe(before);
    const loaded = await loadGame(storage);
    expect(loaded?.clockMinutes).toBe(state.clockMinutes - 60);
  });
});

describe('이어받지 못하는 세이브는 백업으로 옮긴다', () => {
  const cases: [string, (raw: Record<string, unknown>) => string][] = [
    ['깨진 JSON', () => '{not json'],
    ['v6 이하', (raw) => JSON.stringify({ ...raw, version: 6 })],
    ['앱보다 새 버전', (raw) => JSON.stringify({ ...raw, version: STATE_VERSION + 1 })],
  ];
  for (const [name, make] of cases) {
    it(name, async () => {
      const storage = new MemoryStorage();
      const text = make(JSON.parse(serializeState(started())) as Record<string, unknown>);
      storage.setItem(SAVE_KEY, text);
      expect(await loadGame(storage)).toBeNull();
      expect(storage.getItem(SAVE_KEY)).toBeNull();
      expect(storage.getItem(BACKUP_KEY)).toBe(text);
    });
  }

  it('백업할 자리가 없어도 세이브 자리는 비워 새 대전을 저장할 수 있다', async () => {
    const storage = new FullStorage();
    storage.setItem(SAVE_KEY, '{broken');
    storage.full = true;
    expect(await loadGame(storage)).toBeNull();
    expect(storage.getItem(SAVE_KEY)).toBeNull();
  });

  it('지금 버전 세이브는 그대로 이어받고 백업은 만들지 않는다', async () => {
    const storage = new MemoryStorage();
    await saveGame(started(), storage);
    expect(await loadGame(storage)).not.toBeNull();
    expect(storage.getItem(BACKUP_KEY)).toBeNull();
  });
});

describe('버전 이전 사슬', () => {
  it('지금 버전은 사슬 없이 옮길 수 있고, 앱보다 새 버전·정수가 아닌 값은 못 옮긴다', () => {
    expect(canMigrate(STATE_VERSION)).toBe(true);
    expect(canMigrate(STATE_VERSION + 1)).toBe(false);
    expect(canMigrate(STATE_VERSION - 1)).toBe(false);
    expect(canMigrate('7')).toBe(false);
    expect(canMigrate(undefined)).toBe(false);
  });

  it('단계가 모두 있으면 한 단계씩 차례로 옮겨 지금 버전이 된다', () => {
    const order: number[] = [];
    const steps: Record<number, SaveStep> = {
      [STATE_VERSION - 2]: (s) => {
        order.push(STATE_VERSION - 2);
        s.legacyNote = 'a';
      },
      [STATE_VERSION - 1]: (s) => {
        order.push(STATE_VERSION - 1);
        s.legacyNote = `${String(s.legacyNote)}b`;
      },
    };
    const old = deserializeState(serializeState(started()))!;
    old.version = STATE_VERSION - 2;
    const moved = migrate(old, steps);
    expect(moved).not.toBeNull();
    expect(moved!.version).toBe(STATE_VERSION);
    expect(order).toEqual([STATE_VERSION - 2, STATE_VERSION - 1]);
    expect((moved as unknown as Record<string, unknown>).legacyNote).toBe('ab');
  });

  it('중간 단계가 하나라도 없으면 옮기지 않는다', () => {
    const steps: Record<number, SaveStep> = { [STATE_VERSION - 1]: () => {} };
    expect(canMigrate(STATE_VERSION - 2, steps)).toBe(false);
    const old = deserializeState(serializeState(started()))!;
    old.version = STATE_VERSION - 2;
    expect(migrate(old, steps)).toBeNull();
  });
});

describe('앱 재시작 후 이어하기', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  async function openSaved(state: GameState): Promise<{ app: AppV2; root: HTMLElement }> {
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    expect(load).toBeTruthy();
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    return { app, root };
  }

  function stored(): GameState {
    return deserializeState(localStorage.getItem(`acres:${SAVE_KEY}`)!)!;
  }

  it('백그라운드로 가면(visibilitychange hidden) 지금 대전을 저장한다', async () => {
    const { app } = await openSaved(started());
    const state = (app as unknown as { state: GameState }).state;
    advanceTime(state, 90);
    expect(stored().clockMinutes).not.toBe(state.clockMinutes);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await vi.waitFor(() => expect(stored().clockMinutes).toBe(state.clockMinutes));
  });

  it('페이지가 닫힐 때(pagehide)도 저장하고, 다시 열면 그 시각부터 이어한다', async () => {
    const { app } = await openSaved(started(777));
    const state = (app as unknown as { state: GameState }).state;
    advanceTime(state, 120);
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(stored().clockMinutes).toBe(state.clockMinutes));
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    const again = new AppV2(root);
    await again.start();
    ([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const resumed = (again as unknown as { state: GameState }).state;
    expect(resumed.clockMinutes).toBe(state.clockMinutes);
    expect(resumed.seed).toBe(777);
  });

  it('저장소가 가득 차면 한 번 알리고, 실패를 반복해도 다시 알리지 않는다', async () => {
    const { app, root } = await openSaved(started());
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    try {
      app.flushSave();
      await vi.waitFor(() => expect(root.querySelector('.v2-toast')?.textContent ?? '').toContain('저장하지 못했습니다'));
      root.querySelector('.v2-toast')?.remove();
      app.flushSave();
      await new Promise((r) => setTimeout(r, 0));
      expect(root.querySelector('.v2-toast')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('`저장` 버튼은 실패를 매번 알린다', async () => {
    const { app, root } = await openSaved(started());
    const internals = app as unknown as { saveManually(): void };
    internals.saveManually();
    await vi.waitFor(() => expect(root.querySelector('.v2-toast')?.textContent ?? '').toContain('저장했습니다'));
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    try {
      internals.saveManually();
      await vi.waitFor(() => expect(root.querySelector('.v2-toast')?.textContent ?? '').toContain('저장하지 못했습니다'));
    } finally {
      spy.mockRestore();
    }
  });
});

