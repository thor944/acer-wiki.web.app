// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { MemoryStorage, deserializeState, loadGame, saveGame, serializeState } from '../src/core/save';
import { packTiles, unpackTiles } from '../src/core/tile-pack';
import { tileInfo } from '../src/ui/model';
import { buildTilePopup } from '../src/ui/popup';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';

/**
 * 600×600 지도 세이브와 영토 선택(진입/점령 토글).
 * - 36만 칸 세이브는 tilePack 으로 압축해 localStorage 한도(약 5MB) 안에 들어간다.
 * - 영토를 선택했을 때 팝업에는 [진입 | 점령] 토글이 항상 같은 자리에 뜬다.
 */

const skin = getSkin('korea');

function playing() {
  const state = createGame('normal', 3003);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('600×600 지도 세이브', () => {
  it('스펙 지도 크기는 600×600 이다', () => {
    expect(specs.map.grid.mvpWidth).toBe(600);
    expect(specs.map.grid.mvpHeight).toBe(600);
  });

  it('압축 세이브는 1.5MB 미만(백업까지 두 벌이어도 localStorage 5MB 안)이고, 타일이 정확히 되돌아온다', async () => {
    const state = playing();
    const raw = serializeState(state);
    expect(raw.length).toBeLessThan(1_500_000);
    expect(JSON.stringify(state).length).toBeGreaterThan(5_000_000);
    const back = deserializeState(raw)!;
    expect(back.tiles).toEqual(state.tiles);
    const storage = new MemoryStorage();
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded.tiles).toHaveLength(600 * 600);
    expect(loaded.tiles[12345]).toEqual(state.tiles[12345]);
    expect(loaded.victory.ruins).toEqual(state.victory.ruins);
  });

  it('예전 형식(타일 배열 그대로)의 세이브도 읽는다', async () => {
    const state = playing();
    const storage = new MemoryStorage();
    storage.setItem('save:current', JSON.stringify(state));
    const loaded = (await loadGame(storage))!;
    expect(loaded.tiles).toEqual(state.tiles);
  });

  it('tilePack: 자원지·구조물·야수·소유·보호 시각을 모두 보존한다', () => {
    const state = playing();
    const tiles = state.tiles.slice(0, 900).map((t, i) => ({ ...t, x: i % 300, y: Math.floor(i / 300) }));
    tiles[7].landHp = 2;
    tiles[5].protectionUntil = 777;
    tiles[6].owner = 'ai:3';
    const pack = packTiles(tiles, 300, 3);
    expect(unpackTiles(pack)).toEqual(tiles);
  });
});

describe('영토 선택: 진입/점령 토글', () => {
  it('무주지: 진입(정찰)과 점령(확장)이 함께 뜬다', () => {
    const state = playing();
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const neighbor = state.tiles.find((t) => !t.owner && Math.abs(t.x - state.tiles[capital].x) + Math.abs(t.y - state.tiles[capital].y) === 1)!;
    const info = tileInfo(skin, state, neighbor.index)!;
    const toggle = info.actions.filter((a) => a.toggle);
    expect(toggle.map((a) => [a.id, a.label])).toEqual([
      ['enter', '참가'],
      ['expand', '정복'],
    ]);
    expect(toggle[0].disabled).toBe(false);
    expect(toggle[0].primary).toBe(false);
    expect(toggle[0].detail).toBe('정찰');
    expect(info.actions.some((a) => a.id === 'march')).toBe(false);
  });

  it('내 거점: [진입 | 점령 | 건설] 세 토글, 진입만 켜지고 건설은 유적에서만', () => {
    const state = playing();
    const capital = state.factions.find((f) => f.id === state.playerId)!.capital;
    const info = tileInfo(skin, state, capital)!;
    const toggle = info.actions.filter((a) => a.toggle);
    expect(toggle.map((a) => [a.id, a.label])).toEqual([
      ['enter', '참가'],
      ['expand', '정복'],
      ['build-ruin', '건설'],
    ]);
    const [enter, occupy, build] = toggle;
    expect(enter.disabled).toBe(false);
    expect(enter.primary).toBe(true);
    expect(occupy.disabled).toBe(true);
    expect(occupy.reason).toBe('이미 내 영토');
    expect(build.disabled).toBe(true);
    expect(build.reason).toBe('유적에서만 건설');
    expect(info.actions.filter((a) => !a.toggle).some((a) => a.id === 'build-ruin')).toBe(false);
  });

  it('남의 영토에는 건설 토글이 없다', () => {
    const state = playing();
    const enemy = state.tiles.find((t) => t.owner && t.owner !== state.playerId)!;
    expect(tileInfo(skin, state, enemy.index)!.actions.some((a) => a.id === 'build-ruin')).toBe(false);
  });

  it('팝업: 건설 토글은 진입·점령과 같은 묶음에 세 번째로 그려진다', () => {
    const state = playing();
    const ruin = state.victory.ruins[0];
    state.tiles[ruin.index].owner = state.playerId;
    const info = tileInfo(skin, state, ruin.index)!;
    const popup = buildTilePopup(info, { x: 100, y: 200, tile: 40, flip: false }, { action: () => {}, close: () => {} });
    const btns = [...popup.querySelectorAll('.popup-toggle .toggle-btn')];
    expect(btns.map((b) => b.querySelector('.action-label')?.textContent)).toEqual(['참가', '정복', '건설']);
    expect(btns[2].querySelector('.action-detail')?.textContent).toBe(`유적 건설 Lv.${ruin.level + 1}`);
  });

  it('적 영지: 점령은 공격으로 연결된다', () => {
    const state = playing();
    const enemy = state.tiles.find((t) => t.owner && t.owner !== state.playerId)!;
    const [, occupy] = tileInfo(skin, state, enemy.index)!.actions.filter((a) => a.toggle);
    expect(occupy.id).toBe('attack');
    expect(occupy.label).toBe('정복');
  });
});
