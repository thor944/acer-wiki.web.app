// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { STATE_VERSION, advanceTime, chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, SAVE_KEY, hasSave, loadGame, saveGame, serializeState } from '../src/core/save';

/** 마방·화기청·관청을 없앤 버전(v7): 예전 대전 세이브는 지우고, 설정은 남긴다. */
const SAVE_STORAGE_KEY = `acres:${SAVE_KEY}`;
const SETTINGS_KEY = 'acres-game.ui';

function started() {
  const state = createGame('normal', 777);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('새 버전 첫 실행: 예전 세이브 정리', () => {
  beforeEach(() => localStorage.clear());

  it('예전 버전 대전 세이브는 지우고 새 게임으로 시작한다(설정은 남는다)', async () => {
    const old = JSON.parse(serializeState(started())) as Record<string, unknown>;
    old.version = STATE_VERSION - 1;
    old.policies = [{ id: 'policy_001', level: 2, researchingUntil: null }];
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(old));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ sound: false, uiScale: 1.2 }));
    const storage = new BrowserStorage();

    expect(await hasSave(storage)).toBe(false);
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull();
    expect(await loadGame(storage)).toBeNull();
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toEqual({ sound: false, uiScale: 1.2 });
  });

  it('깨진 세이브도 지운다', async () => {
    localStorage.setItem(SAVE_STORAGE_KEY, '{broken');
    expect(await loadGame(new BrowserStorage())).toBeNull();
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull();
  });

  it('새 버전에서 만든 세이브는 여러 번 다시 열어도 지워지지 않는다', async () => {
    const storage = new BrowserStorage();
    const state = started();
    advanceTime(state, 30);
    await saveGame(state, storage);
    for (let i = 0; i < 3; i += 1) {
      expect(await hasSave(storage)).toBe(true);
      const loaded = await loadGame(storage);
      expect(loaded?.version).toBe(STATE_VERSION);
      expect(loaded?.clockMinutes).toBe(state.clockMinutes);
      await saveGame(loaded!, storage);
    }
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).not.toBeNull();
  });
});
