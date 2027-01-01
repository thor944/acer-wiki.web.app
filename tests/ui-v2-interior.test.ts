// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { buildingOf } from '../src/core/management';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import { AppV2 } from '../src/ui-v2/app-v2';
import { buildBuildingInfoWindow, buildBuildListWindow } from '../src/ui-v2/building-window';
import { BUILDING_ART_IDS, BUILDING_ART_SIZE, buildingArtRows } from '../src/ui-v2/building-art';
import { BUILDING_IMAGE_IDS, BUILDING_IMAGE_SIZE, INNER_PALACE_SIZE, INNER_PALACE_URL, buildingImageUrl } from '../src/ui-v2/building-images';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { yardBuildingIds } from '../src/core/territory';
import { CASTLE, LOT_ROWS, SCAFFOLD_ROWS, TAG_ROWS, castleRows } from '../src/ui-v2/castle-art';
import {
  BUILDING_SECOND_TAB,
  LOT_MAX,
  buildingInfoModel,
  buildListModel,
  buildQueueModel,
  castleSceneModel,
  clock3,
  clockShort,
  interiorHudModel,
  marchListModel,
  tableValue,
  unlockNote,
} from '../src/ui-v2/interior-model';
import { buildCastleScene, buildInteriorBottom, cellBox } from '../src/ui-v2/interior-view';
import { buildBuildQueuePopup, buildMarchListPopup } from '../src/ui-v2/queue-popups';
import { FIELD_BOTTOM_FORBIDDEN } from '../src/ui-v2/world-model';

/** v2 영지 안(본성) · 건물 정보/목록 창 · 행군 목록/건설 대기열 팝업. */

const skin = getSkin('korea');

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function rich(state: GameState): GameState {
  state.resources.food = 50_000;
  state.resources.wood = 50_000;
  state.resources.stone = 50_000;
  state.resources.iron = 50_000;
  return state;
}

const noop = { building: () => undefined, lot: () => undefined, action: () => undefined };

describe('성 도트 그림', () => {
  it('성·빈 부지·비계·배지 격자는 줄 길이가 고르고 성은 131×135 도트', () => {
    const rows = castleRows();
    expect(rows).toHaveLength(CASTLE.h);
    expect(new Set(rows.map((r) => r.length))).toEqual(new Set([CASTLE.w]));
    for (const art of [LOT_ROWS, SCAFFOLD_ROWS, TAG_ROWS]) expect(new Set(art.map((r) => r.length)).size).toBe(1);
  });

  it('마당 격자 6×5 는 성 안쪽(풀 테두리 포함)을 꼭 채운다', () => {
    const C = specs.territory.castle;
    const first = cellBox(0, 0, C.cols, C.rows);
    const last = cellBox(C.cols - 1, C.rows - 1, C.cols, C.rows);
    expect(first.left).toBe(CASTLE.yard.x * CASTLE.px);
    expect(first.top).toBe(CASTLE.yard.y * CASTLE.px);
    expect(last.left + last.width).toBeCloseTo((CASTLE.yard.x + CASTLE.yard.w) * CASTLE.px);
    expect(last.top + last.height).toBeCloseTo((CASTLE.yard.y + CASTLE.yard.h) * CASTLE.px);
  });
});

describe('건물 도트', () => {
  it('마당 건물·성벽·병원 모두 20×20 도트, 서로 다른 그림', () => {
    for (const id of [...yardBuildingIds(), specs.territory.castle.wall.id, 'hospital']) expect(BUILDING_ART_IDS).toContain(id);
    const seen = new Set<string>();
    for (const id of BUILDING_ART_IDS) {
      const rows = buildingArtRows(id)!;
      expect(rows).toHaveLength(BUILDING_ART_SIZE);
      expect(new Set(rows.map((r) => r.length))).toEqual(new Set([BUILDING_ART_SIZE]));
      seen.add(rows.join('/'));
    }
    expect(seen.size).toBe(BUILDING_ART_IDS.length);
  });
});

describe('건물 이미지', () => {
  it('마당 건물·성벽·병원 모두 192×192 PNG가 있고, 거점·없는 id 는 null', () => {
    for (const id of [...yardBuildingIds(), specs.territory.castle.wall.id, 'hospital']) {
      const url = buildingImageUrl(id);
      expect(url).toBe(`sprites/v2/buildings/${id}.png`);
      const png = readFileSync(resolve(__dirname, '../public', url!));
      expect(png.readUInt32BE(16)).toBe(BUILDING_IMAGE_SIZE);
      expect(png.readUInt32BE(20)).toBe(BUILDING_IMAGE_SIZE);
      expect(png[25]).toBe(6); // RGBA
    }
    expect(buildingImageUrl('capital')).toBeNull();
    expect(buildingImageUrl('farm')).toBeNull();
    expect(new Set(BUILDING_IMAGE_IDS).size).toBe(BUILDING_IMAGE_IDS.length);
  });

  it('영지 안 본전 그림은 256×256 RGBA PNG이고 거점 건물 이미지(성 그림)와 따로 쓴다', () => {
    const png = readFileSync(resolve(__dirname, '../public', INNER_PALACE_URL));
    expect(png.readUInt32BE(16)).toBe(INNER_PALACE_SIZE);
    expect(png.readUInt32BE(20)).toBe(INNER_PALACE_SIZE);
    expect(png[25]).toBe(6); // RGBA
    expect(buildingImageUrl('capital')).not.toBe(INNER_PALACE_URL);
  });

  it('건물 정보 창은 이미지를, 이미지 없는 건물은 도트를 쓴다', () => {
    const h = { act: () => undefined, tab: () => undefined, close: () => undefined };
    const win = buildBuildingInfoWindow(skin, buildingInfoModel(skin, playing(), 'barracks'), h);
    expect(win.querySelector('.bw-icon.is-image img')?.getAttribute('src')).toBe('sprites/v2/buildings/barracks.png');
  });
});

describe('영지 안 모델', () => {
  it('시간 표기: 대기열은 늘 h:mm:ss, 건물 위는 m:ss', () => {
    expect(clock3(2)).toBe('0:00:02');
    expect(clock3(73)).toBe('0:01:13');
    expect(clock3(3600 + 5)).toBe('1:00:05');
    expect(clockShort(4)).toBe('0:04');
    expect(clockShort(3661)).toBe('1:01:01');
  });

  it('내성은 맨 윗줄 가운데 두 칸, 빈 부지는 건설 슬롯 수만큼, 건설 중은 남은 시간', () => {
    const state = playing();
    buildingOf(state, 'capital').level = 3;
    buildingOf(state, 'barracks').level = 1;
    buildingOf(state, 'barn').buildEndsAt = state.clockMinutes + 1;
    const m = castleSceneModel(skin, state);
    expect(m.keep.cells).toEqual(specs.territory.castle.keepCells);
    expect(m.cells.filter((c) => c.kind === 'lot').length).toBeLessThanOrEqual(LOT_MAX);
    expect(m.cells.filter((c) => c.kind === 'lot').length).toBe(LOT_MAX);
    const barn = m.cells.find((c) => c.id === 'barn')!;
    expect(barn).toMatchObject({ kind: 'building', timer: '1:00', level: 0 });
    expect(m.cells.find((c) => c.id === 'barracks')).toMatchObject({ kind: 'building', level: 1, timer: null });
    expect(m.wall.id).toBe(specs.territory.castle.wall.id);
  });

  it('하단 HUD: 좌 [월드맵으로], 우 [생산량][건설][부대 편성] — 진행 표시는 진행 중일 때만', () => {
    const state = playing();
    const idle = interiorHudModel(skin, state, null);
    expect(idle.back.action).toBe('toggle-view');
    expect(idle.dock.map((d) => d.action)).toEqual(['production:food', 'v2:build-list', 'v2:local-army']);
    expect(idle.progress).toEqual([]);
    // 부대 편성은 영지 안에만(월드맵 하단 금지 목록에 있다)
    expect(FIELD_BOTTOM_FORBIDDEN).toContain('open:army');
    buildingOf(state, 'barn').buildEndsAt = state.clockMinutes + 2;
    const busy = interiorHudModel(skin, state, null);
    expect(busy.progress.map((p) => [p.id, p.action, p.sub])).toEqual([['build', 'v2:builds', '2:00']]);
  });
});

describe('건물 정보 창', () => {
  it('두 번째 탭: 군영은 [병사 모집], 거점은 [내정], 병원은 [부상병 치료]', () => {
    const state = playing();
    expect(buildingInfoModel(skin, state, 'barracks').tabs.map((t) => t.id)).toEqual(['info', 'recruit']);
    expect(buildingInfoModel(skin, state, 'capital').tabs.map((t) => t.id)).toEqual(['info', 'policy']);
    expect(buildingInfoModel(skin, state, 'hospital').tabs.map((t) => t.id)).toEqual(['info', 'heal']);
    expect(BUILDING_SECOND_TAB.capital).toMatchObject({ label: '내정', ready: true });
    expect(BUILDING_SECOND_TAB.hospital).toMatchObject({ label: '부상병 치료', ready: true });
  });

  it('거점 레벨이 모자라면 `업그레이드 조건`, 되면 비용·시간과 [업그레이드]', () => {
    const state = rich(playing());
    buildingOf(state, 'barracks').level = 1;
    const gated = buildingInfoModel(skin, state, 'barracks');
    expect(gated.head).toEqual({ now: 'Lv.1', next: 'Lv.2' });
    expect(gated.upgrade).toMatchObject({ title: '업그레이드 조건', condition: '조건: 거점 Lv.2 달성', ok: false });
    const capital = buildingInfoModel(skin, state, 'capital');
    expect(capital.chip).toMatch(/: \d+$/);
    expect(capital.upgrade.title).toBe('업그레이드 비용');
    expect(capital.upgrade.ok).toBe(true);
    expect(capital.upgrade.time).toMatch(/^\d+:\d\d:\d\d$/);
    expect(capital.rows[0]).toMatchObject({ now: '1', next: '2', up: true });
  });

  it('해금 알림: 다음 레벨이면 초록, 더 위면 회색 · 레벨표 읽기', () => {
    expect(unlockNote('barracks', 1)).toMatchObject({ text: 'Lv.2 달성 시 새로운 병사 해제', next: true, icon: 'soldier' });
    expect(unlockNote('research', 1)).toMatchObject({ text: 'Lv.3 달성 시 정책 연구 단계 상승', next: false });
    expect(unlockNote('frontier', 1)).toBeNull();
    expect(tableValue({ '1': 2, '5': 3, '10': 4 }, 7, 1)).toBe(3);
    expect(tableValue({ '1': 2 }, 0, 1)).toBe(1);
  });

  it('DOM: 누를 수 있으면 금색 [업그레이드]가 build 액션, 아니면 비활성', () => {
    const state = rich(playing());
    const acts: string[] = [];
    const h = { act: (a: string) => acts.push(a), tab: () => undefined, close: () => undefined };
    const win = buildBuildingInfoWindow(skin, buildingInfoModel(skin, state, 'capital'), h);
    const go = win.querySelector<HTMLButtonElement>('.bw-go')!;
    expect(go.classList.contains('is-ready')).toBe(true);
    go.click();
    expect(acts).toEqual(['build:capital']);
    expect([...win.querySelectorAll('.rw-tab')].map((t) => t.firstChild?.textContent)).toEqual(['건물 정보', '내정']);
    buildingOf(state, 'barracks').level = 1;
    const gated = buildBuildingInfoWindow(skin, buildingInfoModel(skin, state, 'barracks'), h);
    expect(gated.querySelector<HTMLButtonElement>('.bw-go')!.disabled).toBe(true);
    expect([...gated.querySelectorAll('.rw-tab')].map((t) => t.textContent)).toEqual(['건물 정보', '병사 모집']);
  });

  it('건물 목록: 카드마다 비용·시간·[건설], 부족한 자원은 붉은 표시', () => {
    const state = playing();
    state.resources.wood = 0;
    const cards = buildListModel(skin, state, null);
    expect(cards.length).toBeGreaterThan(0);
    const win = buildBuildListWindow(skin, cards, { act: () => undefined, tab: () => undefined, close: () => undefined });
    const first = win.querySelector('.bl2-card')!;
    expect(first.querySelector('.bl2-time')?.textContent).toMatch(/^\d+:\d\d:\d\d$/);
    expect(first.querySelector('.bw-cost.is-short[data-res="wood"]')).toBeTruthy();
    expect(first.querySelector<HTMLButtonElement>('.bl2-go')!.disabled).toBe(true);
  });
});

describe('행군 목록 · 건설 대기열', () => {
  it('건설 대기열은 진행 3 + 대기 3줄(빈 줄 포함), 취소·즉시 완료는 준비 중 안내', () => {
    const state = playing();
    buildingOf(state, 'capital').buildEndsAt = state.clockMinutes + 1;
    const m = buildQueueModel(skin, state);
    expect([m.slots, m.queueSlots]).toEqual([3, 3]);
    expect(m.rows).toEqual([{ id: 'capital', label: m.rows[0].label, level: 'Lv.2', time: '0:01:00' }]);
    const soon: string[] = [];
    const pop = buildBuildQueuePopup(skin, m, { focus: () => undefined, soon: (s) => soon.push(s), close: () => undefined });
    expect(pop.querySelectorAll('.v2-qp-slot')).toHaveLength(m.slots + m.queueSlots);
    expect(pop.querySelectorAll('.v2-qp-slot.is-empty')).toHaveLength(m.slots + m.queueSlots - 1);
    pop.querySelector<HTMLButtonElement>('.v2-qp-x')!.click();
    pop.querySelector<HTMLButtonElement>('.v2-qp-instant')!.click();
    expect(soon).toHaveLength(2);
  });

  it('행군 목록: 팀 · 종류 · 목적지(누르면 그 칸으로) · 남은 시간', () => {
    const state = playing();
    const cap = state.factions.find((f) => f.id === state.playerId)!.capital;
    state.marches.push({
      id: 7,
      kind: 'attack',
      from: cap,
      to: cap + 1,
      via: null,
      departAt: 0,
      arriveAt: 2,
      secondsPerTile: 2,
      tiles: 1,
      fastTiles: 0,
      speedMul: 1,
      baseSeconds: 2,
      usesArmy: true,
      troops: [],
      path: [],
    });
    const rows = marchListModel(skin, state, () => '황야');
    const to = state.tiles[cap + 1];
    expect(rows).toEqual([{ id: 7, team: '팀 1', kind: '공격', kindId: 'attack', target: `황야(${to.x},${to.y})`, targetIndex: cap + 1, time: '0:00:02' }]);
    const focus: number[] = [];
    const pop = buildMarchListPopup(skin, rows, { focus: (i) => focus.push(i), soon: () => undefined, close: () => undefined });
    pop.querySelector<HTMLButtonElement>('.v2-qp-target')!.click();
    expect(focus).toEqual([cap + 1]);
  });
});

describe('영지 안 DOM · AppV2 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  it('빈 부지를 누르면 lot(칸), 건물을 누르면 building(id)', () => {
    const state = playing();
    buildingOf(state, 'barracks').level = 1;
    const calls: string[] = [];
    const scene = buildCastleScene(skin, castleSceneModel(skin, state), {
      building: (id) => calls.push(`b:${id}`),
      lot: (cell) => calls.push(`l:${cell}`),
      action: () => undefined,
    });
    scene.querySelector<HTMLButtonElement>('.v2-lot')!.click();
    scene.querySelector<HTMLButtonElement>('.v2-bld[data-building="barracks"]')!.click();
    scene.querySelector<HTMLButtonElement>('.v2-keep')!.click();
    scene.querySelector<HTMLButtonElement>('.v2-wall-hit')!.click();
    expect(calls[0]).toMatch(/^l:\d+$/);
    expect(calls.slice(1)).toEqual(['b:barracks', 'b:capital', `b:${specs.territory.castle.wall.id}`]);
    const bottom = buildInteriorBottom(interiorHudModel(skin, state, null), noop);
    expect([...bottom.querySelectorAll('.v2-dock-btn')].map((b) => (b as HTMLElement).dataset.item)).toEqual(['production', 'build', 'army']);
  });

  it('본성 진입 → v2 영지 안 화면, 건물 → 건물 정보 창, [건설] → 건설 시작, 뒤로 → 월드맵', async () => {
    const state = rich(playing());
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    (app as unknown as { enterTerritory(i: number): void }).enterTerritory(-1);
    const stage = root.querySelector('.v2-stage') as HTMLElement;
    expect(stage.dataset.view).toBe('interior');
    expect(root.querySelector('.castle-view')).toBeNull();
    expect(root.querySelector('.v2-castle')).toBeTruthy();
    root.querySelector<HTMLButtonElement>('.v2-keep')!.click();
    expect(root.querySelector('.bw-window')).toBeTruthy();
    root.querySelector<HTMLButtonElement>('.bw-go.is-ready')!.click();
    expect(root.querySelector('.bw-window')).toBeNull();
    const live = (app as unknown as { state: GameState }).state;
    expect(live.buildings.find((b) => b.id === 'capital')?.buildEndsAt).not.toBeNull();
    expect(root.querySelector('.v2-progress-btn[data-item="build"]')).toBeTruthy();
    root.querySelector<HTMLButtonElement>('.v2-progress-btn[data-item="build"]')!.click();
    expect(root.querySelectorAll('.v2-qp-builds .v2-qp-slot:not(.is-empty)')).toHaveLength(1);
    root.querySelector<HTMLButtonElement>('.v2-back')!.click();
    expect((root.querySelector('.v2-stage') as HTMLElement).dataset.view).toBe('field');
  });
});
