import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, armyUpkeepPerHour, chooseStart, createGame, storageCap } from '../src/core/game';
import { loadGame, saveGame, hasSave, clearSave, MemoryStorage, SAVE_KEY } from '../src/core/save';

function started() {
  const state = createGame('normal', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('경제 틱', () => {
  it('시작 자원은 map 스펙 값이고 공훈은 없다(보물상자 아이템은 0개로 시작)', () => {
    const state = createGame('easy', 1);
    const base = specs.map.economy.startResources;
    const bonus = specs.difficulty.difficulties[0].playerBonus;
    expect(state.resources.food).toBe(base.food);
    expect('rewardPoint' in state.resources).toBe(false);
    expect(state.resources).toMatchObject({ scroll: 0, levelUp: 0, fixer: 0 });
    expect(state.army[0]).toMatchObject({ soldierId: 'long_spear', count: bonus.startSoldiers });
  });

  it('식량 소비는 부대의 병종별 foodUpkeep 합이다', () => {
    const state = createGame('normal', 2);
    // 장창 foodUpkeep 2 × 2마리
    expect(armyUpkeepPerHour(state)).toBe(4);
  });

  it('시간이 흐르면 식량이 소비되고 저장 상한을 넘지 않는다', () => {
    const state = started();
    state.resources.food = 100;
    advanceTime(state, 60);
    expect(state.resources.food).toBeLessThan(100);
    state.resources.wood = 10_000;
    advanceTime(state, 10);
    expect(state.resources.wood).toBeLessThanOrEqual(storageCap(specs.map));
  });

  it('자원 생산은 점령한 자원지에만 붙는다', () => {
    const state = started();
    const noPlot = { ...state, tiles: state.tiles.map((t) => ({ ...t, plot: null })) };
    const before = noPlot.resources.wood;
    advanceTime(noPlot, 60);
    expect(noPlot.resources.wood).toBe(before);
  });
});

describe('로컬 저장 (싱글모드 오프라인)', () => {
  it('저장 후 불러오면 상태가 그대로다', async () => {
    const storage = new MemoryStorage();
    const state = started();
    advanceTime(state, 90);
    await saveGame(state, storage);
    expect(await hasSave(storage)).toBe(true);
    const loaded = await loadGame(storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.seed).toBe(state.seed);
    expect(loaded!.clockMinutes).toBe(state.clockMinutes);
    expect(loaded!.tiles.map((t) => t.owner)).toEqual(state.tiles.map((t) => t.owner));
  });

  it('저장이 없으면 null 을 돌려준다', async () => {
    expect(await loadGame(new MemoryStorage())).toBeNull();
  });

  it('깨진 JSON 이나 버전이 다른 저장은 무시한다', async () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{not json');
    expect(await loadGame(storage)).toBeNull();
    storage.setItem(SAVE_KEY, JSON.stringify({ version: 999 }));
    expect(await loadGame(storage)).toBeNull();
  });

  it('예전 버전(v1) 세이브는 이어받지 않고 지운다', async () => {
    const storage = new MemoryStorage();
    const legacy = JSON.parse(JSON.stringify(started())) as Record<string, unknown>;
    legacy.version = 1;
    storage.setItem(SAVE_KEY, JSON.stringify(legacy));
    expect(await loadGame(storage)).toBeNull();
    expect(storage.getItem(SAVE_KEY)).toBeNull();
  });

  it('저장을 지울 수 있다', async () => {
    const storage = new MemoryStorage();
    await saveGame(started(), storage);
    await clearSave(storage);
    expect(await hasSave(storage)).toBe(false);
  });
});
