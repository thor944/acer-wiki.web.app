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
  tileToScreen,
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
 * M5 맵 줌(두 손가락 핀치·휠 — 줌 버튼 없음)과 대전 UI(HUD 대전 상태·영토 선택 강조·진입/점령 토글·결과 화면).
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
      // 렌더러가 그린 타일 (20,30) 의 가운데·모서리 안쪽을 누르면 그 타일이 골라진다
      for (const [ox, oy] of [[0, 0], [-0.45, -0.45], [0.45, 0.45]]) {
        const c = tileToScreen(20 + ox, 30 + oy, cam, view, tilePx);
        expect(screenToTile(c.x, c.y, cam, view, tilePx)).toEqual({ x: 20, y: 30 });
      }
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
  it('HUD 에 다음 판정까지 남은 시간이 있고, 줌 버튼은 없다(핀치·휠로만 줌)', () => {
    const state = playing();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const action = vi.fn();
    const hud = buildHud(model, uiTheme(skin), { action });
    const status = hud.querySelector('.match-status') as HTMLButtonElement;
    expect(status.textContent).toContain('겨울 진입');
    expect(status.dataset.action).toBe('open:ranking');
    expect(matchStatus(state).minutesLeft).toBe(specs.victory.calendar.minutesPerSeason * 3);
    expect(hud.querySelector('[data-action="zoom-in"], [data-action="zoom-out"], .zoom-ctl')).toBeNull();
  });

  it('내 유적을 고르면 레벨과 건설 토글이 뜬다', () => {
    const state = playing();
    const ruin = state.victory.ruins[0];
    state.tiles[ruin.index].owner = state.playerId;
    const info = tileInfo(skin, state, ruin.index)!;
    expect(info.rows.find((r) => r.id === 'ruin')?.value).toContain(`Lv.${ruin.level}`);
    const build = info.actions.find((a) => a.id === 'build-ruin');
    expect(build?.toggle).toBe(true);
    expect(build?.label).toBe('건설');
    expect(build?.detail).toBe(`유적 건설 Lv.${ruin.level + 1}`);
  });
});

describe('화면 계절 = 대전 달력', () => {
  it('스킨 계절 길이가 대전 계절(2일)과 같고, 매 시각 같은 계절을 가리킨다', () => {
    expect(DEFAULT_SEASON_CLOCK.minutesPerDay * DEFAULT_SEASON_CLOCK.daysPerSeason).toBe(specs.victory.calendar.minutesPerSeason);
    const year = specs.victory.calendar.minutesPerSeason * 4;
    for (let m = 0; m < year; m += 30) expect(seasonAt(m).id).toBe(matchCalendar(m).season);
  });

  it('불러온 v4 세이브처럼 시작 시각이 늦어도 화면 계절은 대전 시작부터 센다', () => {
    const state = playing();
    state.clockMinutes = 5000;
    state.victory.startedAt = 5000;
    expect(weatherView(skin, state, DEFAULT_UI_SETTINGS).season.id).toBe('spring');
    state.clockMinutes = 5000 + specs.victory.calendar.minutesPerSeason * 3 + 5; // 겨울 진입 직후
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

describe('앱 통합: 핀치·휠 줌, 영토 선택 강조, 결과 화면', () => {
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

  it('마우스 휠은 커서 위치를 기준으로 확대·축소하고, 배율 한계를 넘지 않는다', async () => {
    const { app, root, canvas } = await loadApp();
    const z0 = camera(app).zoom;
    const anchor = { x: 120, y: 200 };
    const tileBefore = screenToTile(anchor.x, anchor.y, camera(app), view, tilePx);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: anchor.x, clientY: anchor.y, cancelable: true }));
    expect(camera(app).zoom).toBeGreaterThan(z0);
    expect(screenToTile(anchor.x, anchor.y, camera(app), view, tilePx)).toEqual(tileBefore);
    const z1 = camera(app).zoom;
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, clientX: anchor.x, clientY: anchor.y, cancelable: true }));
    expect(camera(app).zoom).toBeLessThan(z1);
    for (let i = 0; i < 30; i += 1) canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 195, clientY: 346, cancelable: true }));
    expect(camera(app).zoom).toBe(MAX_ZOOM);
    expect(root.querySelector('[data-action="zoom-in"], [data-action="zoom-out"]')).toBeNull();
  });

  it('확대한 상태에서도 탭한 지점의 타일이 선택된다', async () => {
    const { app, root, canvas } = await loadApp();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 195, clientY: 346, cancelable: true }));
    const expected = screenToTile(100, 500, camera(app), view, tilePx);
    canvas.dispatchEvent(pointer('pointerdown', 1, 100, 500));
    canvas.dispatchEvent(pointer('pointerup', 1, 100, 500));
    await vi.waitFor(() => expect(root.querySelector('.popup')).toBeTruthy());
    const popup = root.querySelector('.popup') as HTMLElement;
    expect(popup.dataset.tile).toBe(String(expected.y * specs.map.grid.mvpWidth + expected.x));
  });

  it('영토를 고르면 코너 브래킷 강조가 그 칸 위에서 깜빡이고, 진입/점령 토글이 뜬다', async () => {
    const { app, root, canvas } = await loadApp();
    // 선택 전에는 강조도 토글도 없다
    expect(root.querySelector('.tile-highlight')).toBeNull();
    expect(root.querySelector('.popup-toggle')).toBeNull();
    const expected = screenToTile(120, 420, camera(app), view, tilePx);
    canvas.dispatchEvent(pointer('pointerdown', 1, 120, 420));
    canvas.dispatchEvent(pointer('pointerup', 1, 120, 420));
    await vi.waitFor(() => expect(root.querySelector('.tile-highlight')).toBeTruthy());
    const mark = root.querySelector('.tile-highlight') as HTMLElement;
    const index = expected.y * specs.map.grid.mvpWidth + expected.x;
    expect(mark.dataset.tile).toBe(String(index));
    // 칸 크기·자리가 현재 배율의 타일과 같다(브래킷은 칸 밖으로 6%씩 내어 테를 두른다)
    const cell = tilePx * camera(app).zoom;
    const out = Math.max(1, cell * 0.06);
    expect(parseFloat(mark.style.width)).toBeCloseTo(cell + out * 2, 3);
    const left = parseFloat(mark.style.left);
    const box = parseFloat(mark.style.width);
    expect(screenToTile(left + box / 2, parseFloat(mark.style.top) + box / 2, camera(app), view, tilePx)).toEqual(expected);
    // 렌더러가 그 칸을 그리는 자리(가운데 기준)와 강조 상자의 가운데가 일치한다
    const center = tileToScreen(expected.x, expected.y, camera(app), view, tilePx);
    expect(left + box / 2).toBeCloseTo(center.x, 3);
    // 토글: 진입·점령 두 버튼
    const toggle = root.querySelector('.popup .popup-toggle') as HTMLElement;
    const labels = [...toggle.querySelectorAll('.toggle-btn .action-label')].map((n) => n.textContent);
    expect(labels).toEqual(['참가', '정복']);
    // 휠로 줌해도 강조가 같은 칸을 따라간다
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 40, clientY: 40, cancelable: true }));
    const moved = root.querySelector('.tile-highlight') as HTMLElement;
    const cell2 = tilePx * camera(app).zoom;
    expect(screenToTile(parseFloat(moved.style.left) + cell2 / 2, parseFloat(moved.style.top) + cell2 / 2, camera(app), view, tilePx)).toEqual(expected);
    // 닫으면 강조도 사라진다
    (root.querySelector('.popup-close') as HTMLButtonElement)?.click();
    expect(root.querySelector('.tile-highlight')).toBeNull();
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
