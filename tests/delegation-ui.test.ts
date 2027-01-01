// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canAddTarget, delegationQueues, setDelegationTeams, startDelegation } from '../src/core/delegation';
import { autoStart, createGame } from '../src/core/game';
import { neighbors } from '../src/core/mapgen';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { AppV2 } from '../src/ui-v2';
import { buildRoutePickBar, delegationNote, delegationUi, resetDelegationUi } from '../src/ui-v2/delegation-window';
import { garrisonTeams } from '../src/ui-v2/world-model';
import { getSkin } from '../src/skins';

/** 군대 위탁 창 → 팀 고르기 → 지도에서 경로 찍기 → 실행(대표 지시 2027-01-01). */
interface Inner {
  state: GameState;
  selectTile(i: number): void;
  onHudAction(a: string): void;
  tick(): void;
}

const SPEAR = 'long_spear';
let root: HTMLElement;
let app: Inner;

const click = (action: string) => {
  const b = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  expect(b, action).toBeTruthy();
  b!.click();
};
const text = (q: string) => root.querySelector(q)?.textContent ?? '';

function nextFree(state: GameState, picked: number[]): number {
  const { mvpWidth, mvpHeight } = state.mapSpec.grid;
  const from = picked.length > 0 ? [picked[picked.length - 1]] : state.tiles.filter((x) => x.owner === state.playerId).map((x) => x.index);
  return from.flatMap((i) => neighbors(i, mvpWidth, mvpHeight)).find((i) => state.tiles[i].owner === null && canAddTarget(state, picked, i).ok)!;
}

beforeEach(async () => {
  globalThis.localStorage?.clear();
  document.body.innerHTML = '<div id="app"></div>';
  delegationUi.tab = 0;
  resetDelegationUi();
  const state = autoStart(createGame('easy', 4242));
  state.army = [
    { soldierId: SPEAR, level: 6, count: 20, heroId: null, equipmentIds: [] },
    { soldierId: 'longbow', level: 1, count: 3, heroId: null, equipmentIds: [] },
  ];
  await saveGame(state, new BrowserStorage());
  root = document.getElementById('app') as HTMLElement;
  const a = new AppV2(root);
  await a.start();
  [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'))!.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  app = a as unknown as Inner;
});

describe('군대 위탁 화면', () => {
  it('팀 선택 → 경로 찍기 → 확인하면 팀이 떠나고, 창에서 진행을 보고 멈출 수 있다', () => {
    click('v2:delegate');
    expect([...root.querySelectorAll('.v2-dlg-tab')].map((x) => x.textContent)).toEqual(['대기열 1', '대기열 2', '대기열 3']);
    expect(root.querySelectorAll('.v2-dlg-slot.is-empty')).toHaveLength(5);
    expect(text('.v2-dlg-picked')).toBe('선택함 0/5');
    expect(root.querySelector<HTMLButtonElement>('[data-action="dlg:pick"]')!.disabled).toBe(true);

    click('dlg:view:teams');
    expect(text('.v2-dlg-status')).toBe('대기 중');
    click(`dlg:team:${SPEAR}`);
    expect(text('.v2-dlg-picked')).toBe('선택함 1/5');
    click('dlg:teams-ok');
    expect(delegationQueues(app.state)[0].teams).toEqual([SPEAR]);
    expect(root.querySelectorAll('.v2-dlg-slot:not(.is-empty)')).toHaveLength(1);

    click('dlg:pick');
    expect(root.querySelector('.v2-dlg')).toBeNull();
    expect(root.querySelector('.stage')!.classList.contains('is-picking')).toBe(true);
    const a = nextFree(app.state, []);
    app.selectTile(a);
    const b = nextFree(app.state, [a]);
    app.selectTile(b);
    expect(text('.v2-dlg-pick-n')).toBe('(2/6)');
    expect(text('.v2-dlg-pick-eta')).toMatch(/예상 시간 \d+:\d\d/);
    app.selectTile(b);
    expect(text('.v2-toast')).toContain('이미 찍은');
    click('dlg:undo');
    expect(text('.v2-dlg-pick-n')).toBe('(1/6)');
    expect(root.querySelector('.popup')).toBeNull();
    click('dlg:confirm');

    const q = delegationQueues(app.state)[0];
    expect(q).toMatchObject({ running: true, sent: true });
    expect(app.state.marches.some((m) => m.to === a && m.squad === SPEAR)).toBe(true);
    expect(root.querySelector('.v2-dlg-pick')).toBeNull();
    expect(root.querySelector('.stage')!.classList.contains('is-picking')).toBe(false);

    click('v2:delegate');
    expect(root.querySelector('.v2-dlg-route .is-now')).toBeTruthy();
    expect(root.querySelector('.v2-dlg-tab.is-running')).toBeTruthy();
    click('dlg:stop');
    expect(q.running).toBe(false);
    click('dlg:view:records');
    expect(root.querySelectorAll('.v2-dlg-records li').length).toBeGreaterThanOrEqual(3);
  });

  it('취소하면 창으로 돌아오고, 다른 대기열에 든 팀은 고를 수 없다', () => {
    setDelegationTeams(app.state, 0, [SPEAR]);
    click('v2:delegate');
    click('dlg:pick');
    click('dlg:cancel');
    expect(root.querySelector('.v2-dlg')).toBeTruthy();
    expect(delegationQueues(app.state)[0].running).toBe(false);
    click('dlg:tab:1');
    click('dlg:view:teams');
    const taken = root.querySelector<HTMLButtonElement>(`[data-action="dlg:team:${SPEAR}"]`)!;
    expect(taken.disabled).toBe(true);
    expect(taken.textContent).toContain('대기열 1');
    expect(root.querySelector<HTMLButtonElement>('[data-action="dlg:team:longbow"]')!.disabled).toBe(false);
  });

  it('설정에서 자동 보물상자 수령을 켜고 끈다. 위탁이 끝나면 열린 창의 버튼도 바뀐다', () => {
    click('v2:delegate');
    click('dlg:view:settings');
    click('dlg:chest');
    expect(root.querySelector('.v2-dlg-switch')!.getAttribute('aria-checked')).toBe('true');
    expect(delegationQueues(app.state)[0].autoChest).toBe(true);
    click('dlg:view:main');
    setDelegationTeams(app.state, 0, [SPEAR]);
    expect(startDelegation(app.state, 0, [nextFree(app.state, [])]).ok).toBe(true);
    app.tick();
    expect(root.querySelector('[data-action="dlg:stop"]')).toBeTruthy();
    delegationQueues(app.state)[0].running = false;
    app.tick();
    expect(root.querySelector('[data-action="dlg:stop"]')).toBeNull();
    expect(root.querySelector('[data-action="dlg:pick"]')).toBeTruthy();
  });

  it('둔전하는 동안에도 팀이 지도에 남은 시간과 함께 보이고, 창에 지금 하는 일이 나온다(대표님 제보 2027-01-02)', () => {
    const { state } = app;
    const target = nextFree(state, []);
    expect(setDelegationTeams(state, 0, [SPEAR]).ok).toBe(true);
    expect(startDelegation(state, 0, [target]).ok).toBe(true);
    const q = delegationQueues(state)[0];
    expect(delegationNote(state, q)).toMatch(/^1번 \(\d+,\d+\) 이동 중 · \d/);
    const march = state.marches.find((m) => m.squad === SPEAR)!;
    expect(garrisonTeams(state).map((x) => x.no)).toEqual([2]);
    Object.assign(march, { garrison: true, from: target, path: [{ index: target, at: march.departAt }] });
    march.arriveAt = march.departAt + 400;
    expect(delegationNote(state, q)).toMatch(/승리 · 둔전 중 6:40$/);
    expect(garrisonTeams(state)[0]).toMatchObject({ no: 1, label: '팀 1 둔전 6:40', index: target });
  });

  it('패배가 예상되는 지점이 경로 어디에 있든 확인 전에 알린다', () => {
    const point = (forecast: 'crush' | 'lose') => ({ index: 1, seconds: 8, forecast });
    const draw = (...f: ('crush' | 'lose')[]) => buildRoutePickBar(getSkin('korea'), 0, f.map(point), { undo: vi.fn(), cancel: vi.fn(), confirm: vi.fn() }).querySelector('.v2-dlg-note')!;
    expect(draw('crush', 'lose', 'crush').textContent).toContain('2번 지점 패배 예상');
    expect(draw('crush', 'lose', 'crush').classList.contains('is-risky')).toBe(true);
    expect(draw('crush').classList.contains('is-risky')).toBe(false);
  });
});
