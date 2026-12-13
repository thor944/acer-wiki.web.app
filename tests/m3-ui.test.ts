// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { BrowserStorage, SAVE_KEY, saveGame } from '../src/core/save';
import { buildHud } from '../src/ui/hud';
import { DEFAULT_UI_SETTINGS, buildHudModel, invasionAlert, weatherView } from '../src/ui/model';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { buildBattleOverlay } from '../src/ui/battle-view';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { simulateBattle, makeUnit } from '../src/core/battle';
import { getSkin, uiTheme } from '../src/skins';
import { specs } from '../src/spec';
import { mulberry32 } from '../src/core/rng';
import type { GameState } from '../src/core/types';

/**
 * M3 UI — 봉수대 침공 경보(HUD), 세력·전황 패널(침공 경보·방어 기록),
 * 방어전 전장 오버레이(플레이어 기준 승패), 영웅 스킬 적용 수치 표시.
 */

const skin = getSkin('korea');

function started(): GameState {
  const state = createGame('normal', 4321);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 플레이어 거점에 맞닿은 AI 타일 + 봉수대를 만들어 침공 경보를 띄운다. */
function stateWithThreat(): GameState {
  const state = started();
  const w = state.mapSpec.grid.mvpWidth;
  const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
  const around = [capital - w, capital + w, capital - 1, capital + 1].filter(
    (i) => i >= 0 && i < state.tiles.length && state.tiles[i].owner !== state.playerId,
  );
  const faction = state.factions.find((f) => f.id === 'ai:1')!;
  state.tiles[around[0]].owner = faction.id;
  state.tiles[around[0]].beast = null;
  faction.capital = around[0];
  faction.troops = 12;
  faction.food = 100;
  faction.nextInvasionAt = 0;
  state.buildings.find((b) => b.id === 'watchtower')!.level = 3;
  state.army = [{ soldierId: 'long_spear', level: 6, count: 20, heroId: null, equipmentIds: [] }];
  advanceTime(state, 30);
  return state;
}

function context(state: GameState): PanelContext {
  return {
    skin,
    state,
    settings: DEFAULT_UI_SETTINGS,
    skinId: skin.id,
    updateSettings: () => undefined,
    selectSkin: () => undefined,
    focusTile: () => undefined,
    act: () => undefined,
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
});

describe('HUD 침공 경보', () => {
  it('포착된 침공이 있으면 경보 모델과 HUD 배너가 만들어진다', () => {
    const state = stateWithThreat();
    expect(invasionAlert(state)).not.toBeNull();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    expect(model.invasion?.count).toBe(1);
    const hud = buildHud(model, uiTheme(skin), { action: () => undefined });
    const banner = hud.querySelector('.invasion-alert') as HTMLButtonElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('침공');
    expect(banner.textContent).toContain('분');
    expect(banner.dataset.action).toBe('open:alliance');
  });

  it('포착된 침공이 없으면 배너를 만들지 않는다', () => {
    const state = started();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    expect(model.invasion).toBeNull();
    const hud = buildHud(model, uiTheme(skin), { action: () => undefined });
    expect(hud.querySelector('.invasion-alert')).toBeNull();
  });
});

describe('세력·전황 패널', () => {
  it('세력 현황 탭은 AI 병력·군량·휴전 상태와 방어 건물 레벨을 보여준다', () => {
    const state = stateWithThreat();
    const body = panelFor('alliance', context(state), 'factions').body;
    expect(body.textContent).toContain('병력');
    expect(body.textContent).toContain('군량');
    expect(body.textContent).toContain('봉수대 Lv.3');
    expect(body.textContent).toContain('국경 수비대');
  });

  it('침공 경보 탭은 도착 예정 침공과 남은 시간·병력을 보여준다', () => {
    const state = stateWithThreat();
    const body = panelFor('alliance', context(state), 'threats').body;
    const rows = body.querySelectorAll('.alert-line.invasion');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('분 후');
    expect(rows[0].textContent).toContain('병력');
  });

  it('방어 기록 탭은 최근 방어전 결과를 보여준다', () => {
    const state = started();
    state.invasion.records.push({
      at: 60,
      factionId: 'ai:1',
      targetIndex: state.factions.find((f) => f.id === state.playerId)!.capital,
      won: false,
      attackerTroops: 12,
      attackerLosses: 12,
      defenderLosses: 3,
      captured: true,
      rounds: 4,
    });
    state.invasion.records.push({
      at: 30,
      factionId: 'ai:2',
      targetIndex: state.factions.find((f) => f.id === state.playerId)!.capital,
      won: true,
      attackerTroops: 8,
      attackerLosses: 8,
      defenderLosses: 1,
      captured: false,
      rounds: 3,
    });
    const body = panelFor('alliance', context(state), 'defense').body;
    expect(body.textContent).toContain('영지 상실');
    expect(body.textContent).toContain('방어 성공');
    expect(body.textContent).toContain('적 손실 12/12');
  });

  it('로그 패널은 침공 로그를 invasion 종류로 보여준다', () => {
    const state = stateWithThreat();
    const body = panelFor('alert', context(state), 'log').body;
    expect(body.querySelector('.alert-line.invasion')).toBeTruthy();
    expect(body.textContent).toContain('봉수대 경보');
  });
});

describe('방어전 전장 오버레이', () => {
  function defenseReport(playerWins: boolean) {
    const attackers = [0, 1].map((i) => makeUnit('long_spear', 6, 'attacker', `a${i}`, { pos: 0 }));
    const defenders = [0].map((i) => makeUnit('sword_shield', 1, 'defender', `d${i}`, { pos: 0 }));
    const report = simulateBattle(attackers, defenders, specs.battle, mulberry32(3), {
      attackerLabel: '세력 1',
      defenderLabel: '내 부대',
      defenderDefense: 0.1,
    });
    report.defense = true;
    if (playerWins !== !report.won) {
      // 승패를 뒤집어 각 경우의 화면을 확인한다(표시 로직만 검증).
      report.won = !playerWins;
    }
    report.captured = !playerWins;
    return report;
  }

  it('플레이어가 이기면 방어 성공으로 표시한다', () => {
    const overlay = buildBattleOverlay(skin, defenseReport(true), { close: () => undefined });
    expect(overlay.dataset.result).toBe('won');
    expect(overlay.querySelector('h2')?.textContent).toContain('방어 성공');
    expect(overlay.textContent).toContain('세력 1');
    expect(overlay.textContent).toContain('내 부대');
  });

  it('플레이어가 지면 방어 실패·영지 상실로 표시한다', () => {
    const overlay = buildBattleOverlay(skin, defenseReport(false), { close: () => undefined });
    expect(overlay.dataset.result).toBe('lost');
    expect(overlay.querySelector('h2')?.textContent).toContain('방어 실패');
    expect(overlay.textContent).toContain('영지를 빼앗겼습니다');
    expect(overlay.textContent).toContain('영지를 되찾으세요');
  });

  it('영웅 스킬 발동 요약을 전장 화면에 보여준다', () => {
    const report = defenseReport(true);
    report.heroSkills = ['손상향·효희'];
    const overlay = buildBattleOverlay(skin, report, { close: () => undefined });
    expect(overlay.textContent).toContain('영웅 스킬');
    expect(overlay.textContent).toContain('효희');
  });
});

describe('영웅 패널 수치 표시', () => {
  it('보유 영웅에 적용 수치 요약이 붙는다', () => {
    const state = started();
    state.heroes.push({ id: 'hero_011', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    const body = panelFor('heroes', context(state)).body;
    expect(body.textContent).toContain('적용 수치');
    expect(body.textContent).toContain('공격력 +22%');
  });
});

describe('앱 화면 흐름(침공 경보 → 방어전)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('시간 보내기로 침공이 도착하면 방어전 오버레이가 뜬다', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const state = stateWithThreat();
    // 시간 보내기 2회(30+30분)면 도착 시각(90분)이 된다.
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기'));
    expect(load).toBeTruthy();
    (load as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    expect(root.querySelector('.invasion-alert')).toBeTruthy();
    const timeBtn = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('시간 보내기'));
    expect(timeBtn).toBeTruthy();
    (timeBtn as HTMLButtonElement).click();
    await vi.waitFor(() => expect(localStorage.getItem('acres:' + SAVE_KEY)).toBeTruthy());
    (([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('시간 보내기')) as HTMLButtonElement) ?? timeBtn as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.battle-overlay')).toBeTruthy());
    expect(root.querySelector('.battle-overlay')?.getAttribute('data-defense')).toBe('true');
  });
});
