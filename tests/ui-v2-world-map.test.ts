// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { AppV2 } from '../src/ui-v2';
import {
  WORLD_MAP_MARGIN,
  clampCoord,
  mapPointToTile,
  nextFlag,
  ownerSide,
  tileToMapPoint,
  worldMapModel,
} from '../src/ui-v2/world-map-model';
import { buildWorldMapWindow } from '../src/ui-v2/world-map-window';

/** v2 전체 지도 창: 양피지 지도 + 나/맹우/기타 범례 + 노란 핀 + X/Y + 보기. */

const SKINS = ['default', 'korea', 'steppe'] as const;

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('전체 지도 좌표 변환', () => {
  it('칸 → 지도 비율 → 칸이 제자리로 돌아온다', () => {
    for (const [x, y] of [
      [0, 0],
      [299, 299],
      [150, 42],
      [519 % 300, 105],
    ]) {
      const p = tileToMapPoint(x, y, 300, 300);
      expect(mapPointToTile(p.u, p.v, 300, 300)).toEqual({ x, y });
    }
  });

  it('칸 영역은 여백 안쪽에 들어간다', () => {
    const a = tileToMapPoint(0, 0, 300, 300);
    const b = tileToMapPoint(299, 299, 300, 300);
    expect(a.u).toBeGreaterThan(WORLD_MAP_MARGIN);
    expect(b.v).toBeLessThan(1 - WORLD_MAP_MARGIN);
  });

  it('여백·지도 밖을 누르면 가장자리 칸으로 맞춘다', () => {
    expect(mapPointToTile(0, 0, 300, 300)).toEqual({ x: 0, y: 0 });
    expect(mapPointToTile(1.2, 1, 300, 300)).toEqual({ x: 299, y: 299 });
    expect(mapPointToTile(0.5, 0.5, 300, 200)).toEqual({ x: 150, y: 100 });
  });

  it('clampCoord: 범위·소수·숫자 아님', () => {
    expect(clampCoord(-5, 300)).toBe(0);
    expect(clampCoord(999, 300)).toBe(299);
    expect(clampCoord(12.6, 300)).toBe(13);
    expect(clampCoord(Number.NaN, 300)).toBe(0);
  });
});

describe('전체 지도 모델', () => {
  it('ownerSide: 나·맹우·기타·주인 없음', () => {
    const allies = new Set(['ai-2']);
    expect(ownerSide('p', 'p', allies)).toBe('mine');
    expect(ownerSide('ai-2', 'p', allies)).toBe('ally');
    expect(ownerSide('ai-3', 'p', allies)).toBe('other');
    expect(ownerSide(null, 'p', allies)).toBeNull();
  });

  it('nextFlag: 다음 영토로 돌고, 없으면 null', () => {
    const flags = [
      { x: 1, y: 1 },
      { x: 5, y: 5 },
    ];
    expect(nextFlag(flags, { x: 9, y: 9 })).toEqual({ x: 1, y: 1 });
    expect(nextFlag(flags, { x: 1, y: 1 })).toEqual({ x: 5, y: 5 });
    expect(nextFlag(flags, { x: 5, y: 5 })).toEqual({ x: 1, y: 1 });
    expect(nextFlag([], { x: 0, y: 0 })).toBeNull();
  });

  it.each(SKINS)('%s: 범례 3개·내 본성·세력 영토를 분류한다', (skinId) => {
    const state = playing();
    const m = worldMapModel(getSkin(skinId), state);
    expect(m.legend.map((l) => l.side)).toEqual(['mine', 'ally', 'other']);
    expect(m.sides).toHaveLength(m.width * m.height);
    const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
    expect(m.home).toEqual({ x: cap.x, y: cap.y });
    expect(m.sides[cap.index]).toBe('mine');
    expect(m.sides.some((s) => s === 'other')).toBe(true);
    expect(m.capitals.filter((c) => c.side === 'mine')).toHaveLength(1);
  });

  it('맹우(동맹) 세력 영토는 ally 로 칠한다', () => {
    const state = playing();
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    const rel = state.diplomacy?.relations[ai.id];
    expect(rel).toBeTruthy();
    rel!.allied = true;
    const m = worldMapModel(getSkin('default'), state);
    expect(m.sides[ai.capital]).toBe('ally');
  });
});

describe('전체 지도 창 DOM', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('핀 이동·집 버튼·보기가 좌표를 넘긴다', () => {
    const state = playing();
    const m = worldMapModel(getSkin('default'), state);
    const pins: [number, number][] = [];
    const views: [number, number][] = [];
    const node = buildWorldMapWindow(
      getSkin('default'),
      m,
      { pin: { x: 10, y: 20 }, camera: { x: 10, y: 20 }, terrain: state.tiles.map((t) => t.terrain) },
      { pin: (x, y) => pins.push([x, y]), view: (x, y) => views.push([x, y]), close: () => {} },
    );
    document.body.append(node);
    expect(node.querySelectorAll('.v2-wm-key')).toHaveLength(3);
    const [xi, yi] = [...node.querySelectorAll<HTMLInputElement>('.v2-wm-input')];
    expect([xi.value, yi.value]).toEqual(['10', '20']);
    (node.querySelector('.is-home') as HTMLButtonElement).click();
    expect([Number(xi.value), Number(yi.value)]).toEqual([m.home!.x, m.home!.y]);
    xi.value = '9999';
    xi.dispatchEvent(new Event('change'));
    expect(xi.value).toBe(String(m.width - 1));
    (node.querySelector('.v2-wm-go') as HTMLButtonElement).click();
    expect(views.at(-1)).toEqual([m.width - 1, m.home!.y]);
    expect(pins.length).toBeGreaterThan(1);
    // 외부 영토가 없으면 깃발은 안내만
    (node.querySelector('.is-flag') as HTMLButtonElement).click();
    expect((node.querySelector('.v2-wm-tip') as HTMLElement).hidden).toBe(false);
  });

  it.each(SKINS)('%s: 우상단 지도 버튼으로 창을 열고 보기로 닫는다', async (skinId) => {
    const state = playing();
    localStorage.setItem('acres-game.ui', JSON.stringify({ ...DEFAULT_UI_SETTINGS, skin: skinId }));
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    (root.querySelector('[data-action="v2:worldmap"]') as HTMLButtonElement).click();
    expect(root.querySelector('.v2-wm')).toBeTruthy();
    (root.querySelector('.v2-wm-go') as HTMLButtonElement).click();
    expect(root.querySelector('.v2-wm')).toBeNull();
  });
});
