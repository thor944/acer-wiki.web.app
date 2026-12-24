// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { advanceTime, chooseStart, createGame, ownedTiles } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import {
  NEW_TUTORIAL,
  TUTORIAL_KEY,
  TUTORIAL_STEPS,
  advanceTutorial,
  nextTutorialStep,
  normalizeTutorial,
  skipTutorial,
  tutorialCard,
  type TutorialProgress,
} from '../src/ui/tutorial';
import type { GameState } from '../src/core/types';

/**
 * M6 ③ 튜토리얼: 안내 카드가 한 단계씩 할 일을 알려 주고, 실제로 하면(상태가 바뀌면) 저절로 넘어간다.
 * 거점 세우기 → 땅 살펴보기 → 땅 넓히기 → 본성 들어가기 → 건물 짓기 → 병사 모집 → 시간 보내기 → 준비 끝
 */

function playing(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function otherTile(state: GameState): number {
  return state.tiles.findIndex((t) => t.owner === null && t.terrain !== 'water');
}

const ids = (p: TutorialProgress) => TUTORIAL_STEPS[p.step]?.id ?? 'end';

describe('튜토리얼 단계(순수 함수)', () => {
  it('8단계이고 마지막(준비 끝)만 [완료]로 넘기는 수동 단계다', () => {
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual(['start', 'select', 'claim', 'castle', 'build', 'recruit', 'time', 'finish']);
    expect(TUTORIAL_STEPS.filter((s) => !s.done).map((s) => s.id)).toEqual(['finish']);
  });

  it('저장값 정규화: 없거나 깨진 값은 처음부터, 범위 밖 단계는 끝', () => {
    expect(normalizeTutorial(null)).toEqual(NEW_TUTORIAL);
    expect(normalizeTutorial({ step: -3, done: 'yes' })).toEqual(NEW_TUTORIAL);
    expect(normalizeTutorial({ step: 99 })).toMatchObject({ step: TUTORIAL_STEPS.length, done: true });
    expect(normalizeTutorial({ step: 2, base: { tiles: 1 } }).base).toBeNull();
  });

  it('할 일을 하면 차례로 넘어가고, 단계마다 기준값을 다시 잰다', () => {
    const state = createGame('normal', 4242);
    let p = advanceTutorial(NEW_TUTORIAL, state, 'field');
    expect(ids(p)).toBe('start');
    chooseStart(state, state.startCandidates[0]);
    p = advanceTutorial(p, state, 'field');
    expect(ids(p)).toBe('select');

    // 내 땅을 고르면 그대로, 남의(빈) 땅을 고르면 넘어간다
    state.selectedTile = state.tiles.indexOf(ownedTiles(state)[0]);
    expect(ids(advanceTutorial(p, state, 'field'))).toBe('select');
    state.selectedTile = otherTile(state);
    p = advanceTutorial(p, state, 'field');
    expect(ids(p)).toBe('claim');

    // 땅이 늘면 넘어간다
    state.tiles[otherTile(state)].owner = state.playerId;
    p = advanceTutorial(p, state, 'field');
    expect(ids(p)).toBe('castle');

    // 본성 화면에 들어가면 넘어간다
    expect(ids(advanceTutorial(p, state, 'field'))).toBe('castle');
    p = advanceTutorial(p, state, 'castle');
    expect(ids(p)).toBe('build');

    // 건물 레벨이 오르면 넘어간다
    state.buildings.find((b) => b.id === 'capital')!.level += 1;
    p = advanceTutorial(p, state, 'castle');
    expect(ids(p)).toBe('recruit');

    // 모집 주문이 생기면 넘어간다
    state.recruits.push({ id: 'r1', soldierId: 'long_spear', count: 2, level: 1, endsAt: state.clockMinutes + 60 });
    p = advanceTutorial(p, state, 'castle');
    expect(ids(p)).toBe('time');

    // 30분이 지나면 마지막(수동) 단계
    state.recruits.length = 0;
    advanceTime(state, 30);
    p = advanceTutorial(p, state, 'castle');
    expect(ids(p)).toBe('finish');
    expect(advanceTutorial(p, state, 'castle')).toBe(p);
    p = nextTutorialStep(p, state);
    expect(p.done).toBe(true);
    expect(tutorialCard(p)).toBeNull();
  });

  it('한 번에 여러 단계를 해냈으면 연달아 건너뛴다(이어하던 대전)', () => {
    const state = playing();
    const p = advanceTutorial(NEW_TUTORIAL, state, 'castle');
    // 거점은 이미 섰고, 고른 칸이 없으니 '땅 살펴보기'에서 멈춘다
    expect(ids(p)).toBe('select');
  });

  it('기준값은 단계에 들어설 때 잰다: 들어서기 전에 늘어난 땅은 치지 않는다', () => {
    const state = playing();
    let p = advanceTutorial(NEW_TUTORIAL, state, 'field');
    state.selectedTile = otherTile(state);
    p = advanceTutorial(p, state, 'field');
    expect(ids(p)).toBe('claim');
    expect(p.base?.tiles).toBe(ownedTiles(state).length);
    expect(ids(advanceTutorial(p, state, 'field'))).toBe('claim');
  });

  it('건너뛰면 끝, 카드 모델은 단계 번호·수동 여부를 준다', () => {
    const card = tutorialCard(NEW_TUTORIAL)!;
    expect(card).toMatchObject({ id: 'start', progress: `1 / ${TUTORIAL_STEPS.length}`, manual: false, last: false });
    const last = tutorialCard({ step: TUTORIAL_STEPS.length - 1, done: false, base: null })!;
    expect(last).toMatchObject({ id: 'finish', manual: true, last: true });
    expect(skipTutorial(NEW_TUTORIAL).done).toBe(true);
    expect(tutorialCard(skipTutorial(NEW_TUTORIAL))).toBeNull();
  });
});

describe('앱: 안내 카드', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  type Internals = { state: GameState; selectTile(i: number): void; onModalAction(a: string): void; openPanel(id: string, tab?: string): void };

  async function open(state: GameState): Promise<{ app: AppV2; root: HTMLElement; internals: Internals }> {
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    ([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    return { app, root, internals: app as unknown as Internals };
  }

  const card = (root: ParentNode) => root.querySelector<HTMLElement>('.v2-tutorial');

  it('새 대전 후보 고르기 화면에 1단계 카드가 뜬다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    ([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('쉬움')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(card(root)).toBeTruthy());
    expect(card(root)!.dataset.step).toBe('start');
    expect(card(root)!.textContent).toContain('거점 세우기');
    expect(card(root)!.textContent).toContain(`1 / ${TUTORIAL_STEPS.length}`);
  });

  it('칸을 고르면 카드가 다음 단계로 바뀌고 진행이 저장된다', async () => {
    const { root, internals } = await open(playing());
    expect(card(root)!.dataset.step).toBe('select');
    internals.selectTile(otherTile(internals.state));
    expect(card(root)!.dataset.step).toBe('claim');
    expect(JSON.parse(localStorage.getItem(TUTORIAL_KEY)!)).toMatchObject({ step: 2, done: false });
  });

  it('창이 열려 있으면 카드를 숨긴다', async () => {
    const { root, internals } = await open(playing());
    internals.openPanel('help');
    expect(root.querySelector('.modal')).toBeTruthy();
    expect(card(root)).toBeNull();
  });

  it('[건너뛰기]는 카드를 닫고, 다음 실행에도 나오지 않으며, 설정 > 다시 보기로 되살린다', async () => {
    const first = await open(playing());
    (first.root.querySelector('[data-action="tutorial:skip"]') as HTMLButtonElement).click();
    expect(card(first.root)).toBeNull();
    expect(JSON.parse(localStorage.getItem(TUTORIAL_KEY)!).done).toBe(true);

    document.body.innerHTML = '<div id="app"></div>';
    const again = await open(playing(99));
    expect(card(again.root)).toBeNull();
    again.internals.onModalAction('tutorial:restart');
    expect(card(again.root)!.dataset.step).toBe('select');
  });

  it('설정 창에 튜토리얼 다시 보기 버튼이 있다', async () => {
    const { root, internals } = await open(playing());
    internals.openPanel('menu', 'settings');
    const row = root.querySelector('[data-setting="tutorial"]')!;
    expect(row.textContent).toContain('튜토리얼');
    expect(row.querySelector('[data-action="tutorial:restart"]')!.textContent).toBe('다시 보기');
  });

  it('마지막 단계는 [완료]로 닫는다', async () => {
    localStorage.setItem(TUTORIAL_KEY, JSON.stringify({ step: TUTORIAL_STEPS.length - 1, done: false, base: null }));
    const { root } = await open(playing());
    expect(card(root)!.dataset.step).toBe('finish');
    expect(root.querySelector('[data-action="tutorial:skip"]')).toBeNull();
    const done = root.querySelector('[data-action="tutorial:next"]') as HTMLButtonElement;
    expect(done.textContent).toBe('완료');
    done.click();
    expect(card(root)).toBeNull();
  });
});
