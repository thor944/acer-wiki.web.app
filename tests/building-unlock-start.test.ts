import { describe, expect, it } from 'vitest';
import { advanceTime, autoStart, createGame } from '../src/core/game';
import { buildingUnlockLevel, canBuild, ensureBuilding, startConstruction, storageCapFor } from '../src/core/management';
import { buildListEntries } from '../src/core/recruit-view';
import { yardBuildingIds } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { castleSceneModel, unlockNote, upgradeSection } from '../src/ui-v2/interior-model';

/** 대표 지시(2027-01-01): 시작 자원 500개씩, 건물은 읍성(거점) 레벨에 따라 해금. */
const start = (difficulty = 'normal'): GameState => autoStart(createGame(difficulty, 77));
const table = Object.entries(specs.management.build.unlockByCapitalLevel!).map(([lv, ids]) => ({ lv: Number(lv), ids }));

describe('시작 자원', () => {
  it('모든 난이도가 식량·목재·석재·철·동전 500개씩으로 시작한다', () => {
    for (const d of specs.difficulty.difficulties) {
      expect(start(d.id).resources).toMatchObject({ food: 500, wood: 500, stone: 500, iron: 500, coin: 500 });
    }
  });

  it('시작 자원은 창고 한도 안이라 생산이 바로 쌓인다', () => {
    const state = start();
    for (const key of ['food', 'wood', 'stone', 'iron'] as const) expect(storageCapFor(state, key)).toBeGreaterThan(500);
    advanceTime(state, 60);
    expect(state.resources.wood).toBeGreaterThan(500);
    expect(state.resources.stone).toBeGreaterThan(500);
  });
});

describe('읍성 레벨별 건물 해금', () => {
  it('표의 건물은 모두 실제 마당 건물이고 빠짐·겹침이 없다', () => {
    const ids = table.flatMap((t) => t.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids, 'capital'].sort()).toEqual([...new Set(['capital', ...yardBuildingIds(), specs.territory.castle.wall.id])].sort());
  });

  it('해금 전에는 짓지 못하고, 그 레벨이 되면 지을 수 있다', () => {
    const state = start();
    Object.assign(state.resources, { food: 9999, wood: 9999, stone: 9999, iron: 9999 });
    for (const { lv, ids } of table) {
      for (const id of ids) {
        if (lv > 1) {
          ensureBuilding(state, 'capital').level = lv - 1;
          expect(canBuild(state, id)).toMatchObject({ ok: false, reason: `거점 Lv.${lv} 필요` });
          expect(startConstruction(state, id).ok).toBe(false);
          expect(upgradeSection(state, id).condition).toBe(`조건: 거점 Lv.${lv} 달성`);
        }
        ensureBuilding(state, 'capital').level = lv;
        expect(canBuild(state, id).ok, id).toBe(true);
      }
    }
  });

  it('예전 세이브에서 이미 지은 건물은 해금 전이어도 거점 레벨까지 올린다', () => {
    const state = start();
    Object.assign(state.resources, { wood: 9999, stone: 9999 });
    ensureBuilding(state, 'capital').level = 2;
    ensureBuilding(state, 'embassy').level = 1;
    expect(buildingUnlockLevel('embassy')).toBe(6);
    expect(canBuild(state, 'embassy').ok).toBe(true);
  });

  it('건물 목록은 잠긴 건물을 해금 레벨 순으로 끝에 두고, 빈 부지에는 해금된 건물만 선다', () => {
    const state = start();
    const entries = buildListEntries(state);
    const locked = entries.map((e) => e.unlockAt ?? 0);
    expect(locked).toEqual([...locked].sort((a, b) => a - b));
    expect(entries.filter((e) => e.unlockAt === null).map((e) => e.id).sort()).toEqual(['barn', 'barracks', 'warehouse']);
    const lots = castleSceneModel(getSkin('default'), state).cells.filter((c) => c.kind === 'lot').map((c) => c.id);
    expect(lots.sort()).toEqual(['barn', 'barracks', 'warehouse']);
  });

  it('거점 창은 다음에 열리는 건물을 알려 준다', () => {
    expect(unlockNote('capital', 1)).toEqual({ text: 'Lv.2 달성 시 훈련장·성벽 해금', icon: 'build', next: true });
    expect(unlockNote('capital', 7)).toBeNull();
  });
});
