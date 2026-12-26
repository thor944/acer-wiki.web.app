// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';

/** 오프라인 정산: 다시 켜서 불러오면 비운 시간을 정산하고 요약 카드를 띄운다. */

describe('앱: 다시 켜면 오프라인 정산', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('2시간 전에 저장한 대전을 불러오면 2시간이 흐르고 요약이 뜬다', async () => {
    const state = createGame('normal', 4242);
    chooseStart(state, state.startCandidates[0]);
    const minute = state.clockMinutes;
    state.savedAtMs = Date.now() - 2 * 3600 * 1000;
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    ([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const resumed = (app as unknown as { state: GameState }).state;
    expect(resumed.clockMinutes).toBeGreaterThanOrEqual(minute + 120);
    const card = document.querySelector('.offline-summary');
    expect(card?.textContent ?? '').toContain('자리를 비운 동안');
    expect(card?.textContent ?? '').toContain('비운 시간');
    (card!.querySelector('.offline-close') as HTMLButtonElement).click();
    expect(document.querySelector('.offline-summary')).toBeNull();
  });
});
