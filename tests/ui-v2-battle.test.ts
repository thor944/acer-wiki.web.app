// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBattle } from '../src/core/combat';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import { tileLevel } from '../src/core/territory';
import type { BattleReport, GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { AppV2 } from '../src/ui-v2/app-v2';
import { battleResultModel, battleScore, buildBattleScreen } from '../src/ui-v2/battle-screen';
import { replayControllerOf } from '../src/ui/battle-replay-view';

/** v2 전투 화면: 모달 대신 넓은 전장 + 아래 알약(남은 병력·시간·배속) + 결과 띠. */

const skin = getSkin('korea');

function fought(seed = 4242): { state: GameState; report: BattleReport } {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
  const tile = state.tiles.find((t) => !t.owner && Math.max(Math.abs(t.x - cap.x), Math.abs(t.y - cap.y)) <= 6 && tileLevel(state, t.index) >= 6)!;
  state.army = [
    { soldierId: 'sword_shield', level: 3, count: 8, heroId: null, equipmentIds: [] },
    { soldierId: 'long_spear', level: 3, count: 8, heroId: null, equipmentIds: [] },
  ];
  resolveBattle(state, tile);
  return { state, report: state.lastReport! };
}

describe('전투 화면 모델', () => {
  it('알약은 남은 아군·적 병력과 시간·배속을 보여 준다', () => {
    const { report } = fought();
    const node = buildBattleScreen(skin, report, { close: () => {}, stats: () => {} }, { restart: true })!;
    const ctl = replayControllerOf(node)!;
    const start = battleScore(ctl);
    // 시작 시점에 남은 아군(개전 전 피해가 있으면 그만큼 빠진다)
    const allyAll = ctl.timeline.groups.filter((g) => g.left).reduce((n, g) => n + (ctl.timeline.initial[g.key]?.alive ?? g.count), 0);
    expect(start.ally).toBe(allyAll);
    expect(start.clock).toBe('0:00:00');
    expect(start.speed).toBe(ctl.speed);
    ctl.skip();
    const end = battleScore(ctl);
    expect(end.foe).toBeLessThanOrEqual(start.foe);
  });

  it('결과 띠: 내 기준 승리/패배, 생존·손실·적 손실', () => {
    const { report } = fought();
    const m = battleResultModel(skin, report);
    expect(m.won).toBe(report.won);
    expect(m.title).toBe(report.won ? '승리' : '패배');
    expect(m.lines[0]).toBe(`생존 ${report.attackerSurvivors}/${report.attackerUnits}`);
    const def = battleResultModel(skin, { ...report, defense: true, won: false });
    expect(def.title).toBe('방어 성공');
  });

  it('명단 없는 옛 보고는 null(기존 보고 창으로)', () => {
    const { report } = fought();
    expect(buildBattleScreen(skin, { ...report, roster: [] }, { close: () => {}, stats: () => {} })).toBeNull();
  });

  it('◀ 는 건너뛰고 결과를 띄우고, 결과를 누르면 닫는다 · [전투 통계]', () => {
    const { report } = fought();
    const close = vi.fn();
    const stats = vi.fn();
    const node = buildBattleScreen(skin, report, { close, stats }, { restart: true })!;
    document.body.append(node);
    node.querySelector<HTMLElement>('[data-action="battle-skip"]')!.click();
    const result = node.querySelector<HTMLElement>('.bs-result')!;
    expect(result.querySelector('.bs-ribbon')!.textContent).toBe(report.won ? '승리' : '패배');
    result.querySelector<HTMLElement>('[data-action="battle-stats"]')!.click();
    expect(stats).toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    result.click();
    expect(close).toHaveBeenCalled();
    node.remove();
  });
});

describe('AppV2 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('전투 보고는 v2 전장으로, 통계는 기존 보고 창으로', async () => {
    const { state, report } = fought();
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const api = app as unknown as { report: BattleReport | null; reportOptions: object; renderGame(): void };
    api.report = report;
    api.reportOptions = {};
    api.renderGame();
    expect(root.querySelector('.v2-battle')).toBeTruthy();
    expect(root.querySelector('.stage')!.classList.contains('is-battle')).toBe(true);
    expect(root.querySelector('.battle-overlay')).toBeNull();
    root.querySelector<HTMLElement>('[data-action="battle-skip"]')!.click();
    root.querySelector<HTMLElement>('[data-action="battle-stats"]')!.click();
    expect(root.querySelector('.v2-battle')).toBeNull();
    expect(root.querySelector('.battle-overlay')).toBeTruthy();
  });
});
