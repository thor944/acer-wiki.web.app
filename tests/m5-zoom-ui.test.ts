// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampCamera,
  clampZoom,
  detailLevel,
  MAX_ZOOM,
  MIN_ZOOM,
  pinchCamera,
  screenToTile,
  screenToWorld,
  zoomAt,
  type Camera,
} from '../src/core/view';
import { App } from '../src/ui/app';
import { buildHud } from '../src/ui/hud';
import { buildHudModel, DEFAULT_UI_SETTINGS, matchStatus, tileInfo, weatherView } from '../src/ui/model';
import { uiTheme } from '../src/skins/season/defs';
import { buildResultOverlay } from '../src/ui/result-view';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import { victoryTick } from '../src/core/victory';
import { getSkin } from '../src/skins';
import { DEFAULT_SEASON_CLOCK, seasonAt } from '../src/skins/season/time';
import { matchCalendar } from '../src/core/victory';
import { specs } from '../src/spec';

/**
 * M5 맵 줌(핀치·휠·버튼)과 대전 UI(HUD 대전 상태·유적 건설 액션·결과 화면).
 */

const skin = getSkin('default');
const view = { width: 390, height: 693 };
const tilePx = specs.map.grid.tilePx;

describe('줌 계산(core/view)', () => {
  it('배율은 최소·최대로 제한된다', () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    const cam = zoomAt({ x: 40, y: 40, zoom: 1 }, view, tilePx, 1000, { x: 10, y: 10 });
    expect(cam.zoom).toBe(MAX_ZOOM);
  });

  it('휠·버튼 줌은 앵커(커서) 아래의 월드 지점을 고정한다', () => {
    const cam: Camera = { x: 48, y: 48, zoom: 1 };
    for (const anchor of [{ x: 30, y: 60 }, { x: 195, y: 346 }, { x: 380, y: 680 }]) {
      for (const factor of [1.15, 1 / 1.15, 2, 0.5]) {
        const before = screenToWorld(anchor, cam, view, tilePx);
        const next = zoomAt(cam, view, tilePx, factor, anchor);
        const after = screenToWorld(anchor, next, view, tilePx);
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
        expect(screenToTile(anchor.x, anchor.y, next, view, tilePx)).toEqual(screenToTile(anchor.x, anchor.y, cam, view, tilePx));
      }
    }
  });

  it('핀치: 시작 중간점 아래 지점이 현재 중간점을 따라오고 배율은 손가락 거리 비율', () => {
    const start = { camera: { x: 50, y: 50, zoom: 1 }, mid: { x: 200, y: 300 }, dist: 100 };
    const world = screenToWorld(start.mid, start.camera, view, tilePx);
    const mid = { x: 240, y: 280 };
    const cam = pinchCamera(start, mid, 150, view, tilePx);
    expect(cam.zoom).toBeCloseTo(1.5, 6);
    const after = screenToWorld(mid, cam, view, tilePx);
    expect(after.x).toBeCloseTo(world.x, 6);
    expect(after.y).toBeCloseTo(world.y, 6);
    // 끝까지 벌려도 한계를 넘지 않는다
    expect(pinchCamera(start, mid, 100_000, view, tilePx).zoom).toBe(MAX_ZOOM);
    expect(pinchCamera(start, mid, 1, view, tilePx).zoom).toBe(MIN_ZOOM);
  });

  it('어떤 배율에서도 카메라는 지도 안에 머무르고, 타일 좌표 왕복이 맞는다', () => {
    for (const zoom of [MIN_ZOOM, 0.6, 1, 1.7, MAX_ZOOM]) {
      const cam = clampCamera({ x: -10, y: 500, zoom }, view, 96, 96, tilePx);
      const scale = tilePx * cam.zoom;
      expect(cam.x - view.width / (2 * scale)).toBeGreaterThanOrEqual(-1e-9);
      expect(cam.y + view.height / (2 * scale)).toBeLessThanOrEqual(96 + 1e-9);
      // 타일 (20,30) 의 가운데를 누르면 그 타일이 골라진다
      const sx = view.width / 2 + (20.5 - cam.x) * scale;
      const sy = view.height / 2 + (30.5 - cam.y) * scale;
      expect(screenToTile(sx, sy, cam, view, tilePx)).toEqual({ x: 20, y: 30 });
    }
  });

  it('줌아웃할수록 장식 밀도를 낮춘다', () => {
    expect(detailLevel(tilePx * MIN_ZOOM)).toBe('far');
    expect(detailLevel(tilePx * 0.6)).toBe('mid');
    expect(detailLevel(tilePx * 1)).toBe('near');
  });
});

function playing() {
  const state = createGame('normal', 5151);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('대전 HUD·유적 팝업', () => {
  it('HUD 에 다음 판정까지 남은 시간과 줌 버튼이 있다', () => {
    const state = playing();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const action = vi.fn();
    const hud = buildHud(model, uiTheme(skin), { action });
    const status = hud.querySelector('.match-status') as HTMLButtonElement;
    expect(status.textContent).toContain('겨울 진입');
    expect(status.dataset.action).toBe('open:ranking');
    expect(matchStatus(state).minutesLeft).toBe(specs.victory.calendar.minutesPerSeason * 3);
    (hud.querySelector('[data-action="zoom-in"]') as HTMLButtonElement).click();
    (hud.querySelector('[data-action="zoom-out"]') as HTMLButtonElement).click();
    expect(action.mock.calls.map((c) => c[0])).toEqual(['zoom-in', 'zoom-out']);
  });

  it('내 유적을 고르면 레벨과 건설 액션이 뜬다', () => {
    const state = playing();
    const ruin = state.victory.ruins[0];
    state.tiles[ruin.index].owner = state.playerId;
    const info = tileInfo(skin, state, ruin.index)!;
    expect(info.rows.find((r) => r.id === 'ruin')?.value).toContain(`Lv.${ruin.level}`);
    const build = info.actions.find((a) => a.id === 'build-ruin');
    expect(build?.label).toContain(`Lv.${ruin.level + 1}`);
  });
});

describe('화면 계절 = 대전 달력', () => {
  it('스킨 계절 길이가 대전 계절(120분)과 같고, 매 시각 같은 계절을 가리킨다', () => {
    expect(DEFAULT_SEASON_CLOCK.minutesPerDay * DEFAULT_SEASON_CLOCK.daysPerSeason).toBe(specs.victory.calendar.minutesPerSeason);
    for (let m = 0; m < 480; m += 10) expect(seasonAt(m).id).toBe(matchCalendar(m).season);
  });

  it('불러온 v4 세이브처럼 시작 시각이 늦어도 화면 계절은 대전 시작부터 센다', () => {
    const state = playing();
    state.clockMinutes = 5000;
    state.victory.startedAt = 5000;
    expect(weatherView(skin, state, DEFAULT_UI_SETTINGS).season.id).toBe('spring');
    state.clockMinutes = 5000 + 365;
    expect(weatherView(skin, state, DEFAULT_UI_SETTINGS).season.id).toBe('winter');
  });
});

describe('대전 결과 화면', () => {
  it('승리 결과: 사유·요약·순위·버튼', () => {
    const state = playing();
    state.victory.ruins[0].level = specs.victory.ruins.winLevel;
    state.tiles[state.victory.ruins[0].index].owner = state.playerId;
    const result = victoryTick(state, 0)!;
    expect(result.outcome).toBe('victory');
    const handlers = { newGame: vi.fn(), close: vi.fn() };
    const overlay = buildResultOverlay(skin, result, state.playerId, handlers);
    expect(overlay.dataset.outcome).toBe('victory');
    expect(overlay.querySelector('.result-title')?.textContent).toBe('대전 승리');
    expect(overlay.querySelectorAll('.result-stat').length).toBe(6);
    expect(overlay.querySelector('.result-row.me')).toBeTruthy();
    (overlay.querySelector('[data-action="result-new"]') as HTMLButtonElement).click();
    (overlay.querySelector('[data-action="result-close"]') as HTMLButtonElement).click();
    expect(handlers.newGame).toHaveBeenCalledOnce();
    expect(handlers.close).toHaveBeenCalledOnce();
  });
});

describe('앱 통합: 핀치·휠·버튼 줌과 결과 화면', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  async function loadApp(mutate?: (state: ReturnType<typeof playing>) => void) {
    const state = playing();
    mutate?.(state);
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    const canvas = root.querySelector('.map-canvas') as HTMLCanvasElement;
    const rect = { width: 390, height: 693, left: 0, top: 0, right: 390, bottom: 693, x: 0, y: 0, toJSON: () => ({}) };
    canvas.getBoundingClientRect = () => rect as DOMRect;
    return { app, root, canvas };
  }

  function pointer(type: string, id: number, x: number, y: number): MouseEvent {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(e, 'pointerId', { value: id });
    return e;
  }

  const camera = (app: App): Camera => (app as unknown as { camera: Camera }).camera;

  it('두 손가락 핀치로 확대되고, 핀치 뒤에는 탭 팝업이 뜨지 않는다', async () => {
    const { app, root, canvas } = await loadApp();
    const before = camera(app).zoom;
    canvas.dispatchEvent(pointer('pointerdown', 1, 150, 340));
    canvas.dispatchEvent(pointer('pointerdown', 2, 250, 340));
    canvas.dispatchEvent(pointer('pointermove', 2, 300, 340));
    canvas.dispatchEvent(pointer('pointermove', 1, 100, 340));
    expect(camera(app).zoom).toBeCloseTo(clampZoom(before * 2), 6);
    canvas.dispatchEvent(pointer('pointerup', 2, 300, 340));
    canvas.dispatchEvent(pointer('pointerup', 1, 100, 340));
    expect(root.querySelector('.popup')).toBeNull();
  });

  it('마우스 휠은 커서 위치를 기준으로, HUD +/- 는 화면 가운데를 기준으로 확대·축소한다', async () => {
    const { app, root, canvas } = await loadApp();
    const z0 = camera(app).zoom;
    const anchor = { x: 120, y: 200 };
    const tileBefore = screenToTile(anchor.x, anchor.y, camera(app), view, tilePx);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: anchor.x, clientY: anchor.y, cancelable: true }));
    expect(camera(app).zoom).toBeGreaterThan(z0);
    expect(screenToTile(anchor.x, anchor.y, camera(app), view, tilePx)).toEqual(tileBefore);
    const z1 = camera(app).zoom;
    (root.querySelector('[data-action="zoom-out"]') as HTMLButtonElement).click();
    expect(camera(app).zoom).toBeLessThan(z1);
    for (let i = 0; i < 20; i += 1) (root.querySelector('[data-action="zoom-in"]') as HTMLButtonElement).click();
    expect(camera(app).zoom).toBe(MAX_ZOOM);
  });

  it('확대한 상태에서도 탭한 지점의 타일이 선택된다', async () => {
    const { app, root, canvas } = await loadApp();
    (root.querySelector('[data-action="zoom-in"]') as HTMLButtonElement).click();
    const expected = screenToTile(100, 500, camera(app), view, tilePx);
    canvas.dispatchEvent(pointer('pointerdown', 1, 100, 500));
    canvas.dispatchEvent(pointer('pointerup', 1, 100, 500));
    await vi.waitFor(() => expect(root.querySelector('.popup')).toBeTruthy());
    const popup = root.querySelector('.popup') as HTMLElement;
    expect(popup.dataset.tile).toBe(String(expected.y * 96 + expected.x));
  });

  it('대전이 끝난 세이브를 불러오면 결과 화면이 뜨고, 지도 보기로 닫는다', async () => {
    const { root } = await loadApp((state) => {
      state.victory.ruins[0].level = specs.victory.ruins.winLevel;
      state.tiles[state.victory.ruins[0].index].owner = state.playerId;
      victoryTick(state, 0);
    });
    const overlay = root.querySelector('.result-overlay') as HTMLElement;
    expect(overlay?.dataset.outcome).toBe('victory');
    (root.querySelector('[data-action="result-close"]') as HTMLButtonElement).click();
    expect(root.querySelector('.result-overlay')).toBeNull();
    expect(root.querySelector('.match-status')?.textContent).toContain('대전 종료');
  });
});
