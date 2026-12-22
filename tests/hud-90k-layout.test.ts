// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { buildHud } from '../src/ui/hud';
import { DEFAULT_UI_SETTINGS, buildHudModel, marchSummary, tileInfo, tilePerHour, weatherView } from '../src/ui/model';
import { castleCamp, CAMP_PER_SIDE } from '../src/ui/territory-view';
import { marchArrowHead, marchBadgeText } from '../src/skins/default/march-motion';
import { chooseStart, createGame } from '../src/core/game';
import { startAttackMarch } from '../src/core/march';
import { BrowserStorage, saveGame } from '../src/core/save';
import { getSkin, uiTheme } from '../src/skins';
import type { GameState } from '../src/core/types';
import { corridor } from './support-territory';
import { useLegacyMarchSpeeds } from './support-legacy-march';

useLegacyMarchSpeeds();

/**
 * 9만 에이커식 배치 보강(#27 HUD 분리 위에 얹은 것).
 * - 월드맵 `행군` 버튼: 진행 수 배지 + 최단 남은 시간
 * - 타일 정보 카드: 종류·좌표·HP·등급·시간당 생산 + 참가/정복
 * - 행군 경로: 점선 + 목적지 화살촉 + 부대 이름표
 * - 본성: 성벽 주변 대기 병력
 */

const SKINS = ['default', 'korea', 'steppe'] as const;
type AppInternals = { tick(): void; state: GameState };

function playing(): GameState {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function withMarch(): GameState {
  const state = playing();
  state.resources.food = 50_000;
  state.army[0].count = 12;
  const { enemy } = corridor(state, 6);
  expect(startAttackMarch(state, enemy).ok).toBe(true);
  return state;
}

function fieldHud(skinId: string, state: GameState): HTMLElement {
  const skin = getSkin(skinId);
  const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
  return buildHud(model, uiTheme(skin), { action: () => {} });
}

async function loadApp(state: GameState): Promise<{ root: HTMLElement; internals: AppInternals }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { root, internals: app as unknown as AppInternals };
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
});

describe('행군 버튼: 진행 수 · 최단 남은 시간', () => {
  it('행군 요약은 개수와 가장 짧은 남은 시간을 준다', () => {
    expect(marchSummary(playing())).toEqual({ count: 0, nextSeconds: null, nextLabel: '' });
    const summary = marchSummary(withMarch());
    expect(summary.count).toBe(1);
    expect(summary.nextSeconds).toBeGreaterThan(0);
    expect(summary.nextLabel).toMatch(/^\d+:\d{2}/);
  });

  it.each(SKINS)('%s 스킨: 행군이 없으면 남은 시간을 숨기고, 있으면 버튼 아래에 띄운다', (skinId) => {
    const idle = fieldHud(skinId, playing()).querySelector('[data-action="toggle-march"] .dock-eta') as HTMLElement;
    expect(idle.hidden).toBe(true);
    const state = withMarch();
    const eta = fieldHud(skinId, state).querySelector('[data-action="toggle-march"] .dock-eta') as HTMLElement;
    expect(eta.hidden).toBe(false);
    expect(eta.textContent).toBe(marchSummary(state).nextLabel);
  });

  it('앱: 1초 틱마다 행군 버튼의 남은 시간이 줄어든다(드로어는 접힌 채)', async () => {
    const { root, internals } = await loadApp(withMarch());
    const eta = () => root.querySelector('[data-action="toggle-march"] .dock-eta')?.textContent;
    const before = eta();
    expect(before).toBe(marchSummary(internals.state).nextLabel);
    internals.tick();
    expect(eta()).toBe(marchSummary(internals.state).nextLabel);
    expect(eta()).not.toBe(before);
    expect(root.querySelector('[data-action="toggle-march"]')?.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('타일 정보 카드', () => {
  it('종류·좌표·HP·등급·시간당 생산 + 참가/정복', () => {
    const state = playing();
    const skin = getSkin('default');
    const plotTile = state.tiles.find((t) => t.plot && !t.owner)!;
    const info = tileInfo(skin, state, plotTile.index)!;
    const row = (id: string) => info.rows.find((r) => r.id === id)?.value;
    expect(info.rows.slice(0, 4).map((r) => r.id)).toEqual(['kind', 'hp', 'level', 'yield']);
    expect(row('kind')).toMatch(/^자원지 · /);
    expect(info.coords).toBe(`(${plotTile.x},${plotTile.y})`);
    expect(row('hp')).not.toBe('—');
    expect(tilePerHour(plotTile)).toBeGreaterThan(0);
    expect(row('yield')).toContain(`+${tilePerHour(plotTile)} `);
    expect(info.actions.filter((a) => a.toggle).map((a) => a.label)).toEqual(['참가', '정복']);
  });

  it('자원지가 아니면 생산량은 —, 내 거점은 종류가 거점', () => {
    const state = playing();
    const skin = getSkin('default');
    const plain = state.tiles.find((t) => !t.plot && !t.structure && !t.beast && !t.owner)!;
    expect(tilePerHour(plain)).toBe(0);
    expect(tileInfo(skin, state, plain.index)!.rows.find((r) => r.id === 'yield')?.value).toBe('—');
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    expect(tileInfo(skin, state, capital)!.rows.find((r) => r.id === 'kind')?.value).toBe('거점');
  });
});

describe('행군 경로 표시', () => {
  it('화살촉: 목적지에 끝이 닿고 진행 방향을 가리킨다', () => {
    const head = marchArrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 4)!;
    expect(head.tip).toEqual({ x: 10, y: 0 });
    expect(head.left.x).toBeCloseTo(6);
    expect(head.right.x).toBeCloseTo(6);
    expect(head.left.y).toBeCloseTo(-head.right.y);
    expect(marchArrowHead({ x: 3, y: 3 }, { x: 3, y: 3 }, 4)).toBeNull();
  });

  it('부대 이름표는 배지 맨 앞에 붙는다', () => {
    expect(marchBadgeText(90, 12, '출정')).toBe('출정 · 1:30 · 12');
    expect(marchBadgeText(90, 12)).toBe('1:30 · 12');
  });
});

describe('본성: 성벽 주변 대기 병력', () => {
  it.each(SKINS)('%s 스킨: 성벽 좌우에 병력이 서고, 병력이 없으면 비운다', (skinId) => {
    const skin = getSkin(skinId);
    const state = playing();
    state.reserve.push({ ...state.army[0], heroId: null, equipmentIds: [], count: 30 });
    const camps = castleCamp(skin, state);
    expect(camps.map((c) => c.dataset.camp)).toEqual(['left', 'right']);
    const figures = camps.flatMap((c) => [...c.querySelectorAll('.scene-unit')]);
    expect(figures.length).toBeGreaterThan(1);
    expect(figures.length).toBeLessThanOrEqual(CAMP_PER_SIDE * 2);
    state.army = [];
    state.reserve = [];
    expect(castleCamp(skin, state)).toEqual([]);
  });

  it('출전 부대가 행군 중이면 본성에는 대기 병력만 선다', () => {
    const state = withMarch();
    expect(castleCamp(getSkin('default'), state)).toEqual([]);
    state.reserve.push({ ...state.army[0], heroId: null, equipmentIds: [], count: 5 });
    const figures = castleCamp(getSkin('default'), state).flatMap((c) => [...c.querySelectorAll('.scene-unit')]);
    expect(figures.reduce((n, f) => n + Number(f.querySelector('.scene-count')?.textContent ?? 0), 0)).toBe(5);
  });
});

describe('영지 안 하단 배치', () => {
  it('본성: 월드맵 복귀 버튼 하나 + 우하단 독에 영웅·상점·부대 편성, 아래 줄에는 부대 편성을 겹치지 않는다', async () => {
    const { root } = await loadApp(playing());
    (root.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    const view = root.querySelector('.castle-view') as HTMLElement;
    expect(view).toBeTruthy();
    expect(view.querySelectorAll('.territory-back')).toHaveLength(1);
    expect(view.querySelector('.territory-back')?.getAttribute('aria-label')).toBe('월드맵으로 돌아가기');
    const dock = root.querySelector('.hud .castle-dock') as HTMLElement;
    expect([...dock.querySelectorAll<HTMLElement>('[data-action]')].map((b) => b.dataset.action)).toEqual(['open:heroes', 'open:shop', 'open:army']);
    expect(view.querySelector('.territory-actions .interior-army')).toBeNull();
    // 월드맵에서는 독이 바뀌어 영웅·상점·부대 편성이 숨는다
    (view.querySelector('.territory-back') as HTMLButtonElement).click();
    expect(root.querySelector('.hud [data-action="open:heroes"]')).toBeNull();
    expect(root.querySelector('.hud [data-action="toggle-march"]')).toBeTruthy();
  });
});
