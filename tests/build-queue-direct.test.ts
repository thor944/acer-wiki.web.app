// @vitest-environment jsdom
/** 대표 지시(2027-01-01): 본성 건설 진행 3 + 대기 3, 시작 영지 4칸은 직할 1칸. */
import { describe, expect, it } from 'vitest';
import { advanceSeconds, advanceTime, chooseStart, createGame } from '../src/core/game';
import { activeBuilds, buildingLevel, buildMinutes, canBuild, startConstruction } from '../src/core/management';
import { directSummary, ensurePolitics, findAppointment, awardMerit, proposeAppointment, startEstate } from '../src/core/politics';
import { buildListEntries } from '../src/core/recruit-view';
import { deserializeState, serializeState } from '../src/core/save';
import { territoryTileCount } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { buildQueueModel, interiorHudModel, upgradeSection } from '../src/ui-v2/interior-model';
import { buildBuildQueuePopup } from '../src/ui-v2/queue-popups';
import { constructingCount } from '../src/ui/model';

const skin = getSkin('default');
const SIX = ['barracks', 'warehouse', 'barn', 'smithy', 'drill', 'hospital'];

function started(): GameState {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 1e6, wood: 1e6, stone: 1e6, iron: 1e6 });
  ensurePolitics(state);
  return state;
}
/** 건물 해금(거점 레벨별)과 상관없이 대기열만 보는 상태. */
function builder(): GameState {
  const state = started();
  state.buildings.find((b) => b.id === 'capital')!.level = 7;
  return state;
}
const fill = (s: GameState, ids = SIX) => ids.forEach((id) => expect(startConstruction(s, id)).toEqual({ ok: true, reason: null }));
const active = (s: GameState) => activeBuilds(s).map((b) => b.id).sort();

describe('건설 슬롯: 진행 3 + 대기 3', () => {
  it('3개는 바로 짓고 다음 3개는 대기, 7번째는 막힌다', () => {
    const s = builder();
    fill(s);
    expect(active(s)).toEqual([...SIX.slice(0, 3)].sort());
    expect(s.buildQueue).toEqual(SIX.slice(3));
    const seventh = canBuild(s, 'heroHall');
    expect(seventh).toMatchObject({ ok: false, reason: '건설 슬롯이 모두 찼습니다(진행 3 · 대기 3)' });
    const wood = s.resources.wood;
    expect(startConstruction(s, 'heroHall').ok).toBe(false);
    expect(s.resources.wood).toBe(wood);
  });

  it('대기에 넣을 때 비용을 한 번만 내고, 시작할 때 다시 내지 않는다', () => {
    const s = builder();
    fill(s, SIX.slice(0, 3));
    const wood = s.resources.wood;
    const cost = canBuild(s, 'smithy').cost.wood ?? 0;
    expect(cost).toBeGreaterThan(0);
    fill(s, ['smithy']);
    expect(s.resources.wood).toBe(wood - cost);
    advanceSeconds(s, 11);
    expect(active(s)).toEqual(['smithy']);
    expect(s.resources.wood).toBeGreaterThanOrEqual(wood - cost);
  });

  it('진행·대기 중인 건물은 다시 넣을 수 없다', () => {
    const s = builder();
    fill(s, SIX.slice(0, 4));
    expect(canBuild(s, 'barracks').reason).toBe('이미 건설 중입니다');
    expect(canBuild(s, 'smithy').reason).toBe('이미 건설 대기 중입니다');
  });

  it('앞 건설이 끝난 시각에 넣은 순서대로 이어서 시작한다', () => {
    const s = builder();
    fill(s);
    const ends = ['barracks', 'warehouse', 'barn'].map((id, i) => {
      const b = s.buildings.find((x) => x.id === id)!;
      b.buildEndsAt = s.clockMinutes + 1 + i;
      return b.buildEndsAt;
    });
    const t0 = s.clockMinutes;
    advanceSeconds(s, 60);
    expect(s.buildQueue).toEqual(['drill', 'hospital']);
    expect(s.buildings.find((b) => b.id === 'smithy')!.buildEndsAt).toBeCloseTo(ends[0] + buildMinutes(s, 1), 6);
    expect(s.clockMinutes).toBe(t0 + 1);
    advanceSeconds(s, 60);
    // smithy 는 10초 만에 끝나 그 시각에 drill, 그 10초 뒤 hospital 이 시작했다
    expect(s.buildQueue).toEqual([]);
    for (const id of ['smithy', 'drill', 'hospital', 'warehouse']) expect(buildingLevel(s, id)).toBe(1);
  });

  it('한 번에 오래 지나도 6개가 모두 끝난다', () => {
    const s = builder();
    fill(s);
    advanceTime(s, 30);
    expect(activeBuilds(s)).toHaveLength(0);
    for (const id of SIX) expect(buildingLevel(s, id)).toBe(1);
  });

  it('세이브에 대기열이 이어지고, 대기열이 없는 예전 세이브도 그대로 짓는다', () => {
    const s = builder();
    fill(s);
    const loaded = deserializeState(serializeState(s))!;
    expect(loaded.buildQueue).toEqual(SIX.slice(3));
    advanceTime(loaded, 30);
    for (const id of SIX) expect(buildingLevel(loaded, id)).toBe(1);

    const old = builder();
    expect('buildQueue' in old).toBe(false);
    fill(old, ['barracks']);
    const oldLoaded = deserializeState(serializeState(old))!;
    advanceTime(oldLoaded, 1);
    expect(buildingLevel(oldLoaded, 'barracks')).toBe(1);
  });

  it('화면: 팝업은 진행 3줄 + 대기 3줄, 개수 배지는 6, 건물 창은 대기 안내', () => {
    const s = builder();
    fill(s, SIX.slice(0, 3));
    expect(upgradeSection(s, 'smithy')).toMatchObject({ ok: true, note: '지금 누르면 대기열에 들어갑니다' });
    fill(s, SIX.slice(3));
    const m = buildQueueModel(skin, s);
    expect(m.waiting.map((r) => r.id)).toEqual(SIX.slice(3));
    const dom = buildBuildQueuePopup(skin, m, { focus: () => undefined, soon: () => undefined, close: () => undefined });
    expect(dom.querySelectorAll('.v2-qp-slot.is-active:not(.is-empty)')).toHaveLength(3);
    expect(dom.querySelectorAll('.v2-qp-slot.is-waiting:not(.is-empty)')).toHaveLength(3);
    expect([...dom.querySelectorAll('.v2-qp-sub')].map((n) => n.textContent)).toEqual(['진행 3/3', '대기 3/3']);
    expect(constructingCount(s)).toBe(6);
    expect(interiorHudModel(skin, s, null).progress.find((p) => p.id === 'build')!.count).toBe(6);
    expect(upgradeSection(s, 'drill')).toMatchObject({ ok: false, title: '건설 대기 중', time: '대기 2번째' });
    expect(buildListEntries(s).some((e) => SIX.includes(e.id))).toBe(false);
  });
});

describe('직할: 시작 영지 4칸 = 1칸', () => {
  const capital = (s: GameState) => s.factions.find((f) => f.id === s.playerId)!.capital;
  const far = (s: GameState, n: number) => {
    const c = s.tiles[capital(s)];
    const d = (t: { x: number; y: number }) => Math.max(Math.abs(t.x - c.x), Math.abs(t.y - c.y));
    const list = s.tiles.filter((t) => t.owner === null && t.terrain !== 'water' && d(t) >= 4 && d(t) < 20).slice(0, n);
    for (const t of list) t.owner = s.playerId;
    return list.map((t) => t.index);
  };

  it('시작하면 직할 1, 한도는 그대로 16. 다른 땅은 1칸씩 센다', () => {
    const s = started();
    expect(s.tiles.filter((t) => t.owner === s.playerId)).toHaveLength(4);
    expect(directSummary(s)).toMatchObject({ direct: 1, cap: 16, overflow: 0 });
    far(s, 15);
    expect(directSummary(s)).toMatchObject({ direct: 16, overflow: 0, taxPenaltyPct: 0 });
    far(s, 1);
    expect(directSummary(s)).toMatchObject({ direct: 17, overflow: 1, taxPenaltyPct: 2 });
    expect(directSummary(s).direct).toBe(territoryTileCount(s));
  });

  it('시작 영지를 일부 잃어도 남은 칸은 1칸, 되찾아도 1칸', () => {
    const s = started();
    const lost = startEstate(s).filter((i) => i !== capital(s));
    for (const i of lost) {
      s.tiles[i].owner = null;
      expect(directSummary(s).direct).toBe(1);
    }
    for (const i of lost) s.tiles[i].owner = s.playerId;
    expect(directSummary(s).direct).toBe(1);
  });

  it('거점 바로 옆에 새로 얻은 땅은 시작 영지로 묶지 않는다', () => {
    const s = started();
    const c = s.tiles[capital(s)];
    const near = s.tiles.filter((t) => t.owner === null && Math.max(Math.abs(t.x - c.x), Math.abs(t.y - c.y)) === 1);
    expect(near.length).toBeGreaterThan(0);
    for (const t of near) t.owner = s.playerId;
    expect(directSummary(s).direct).toBe(1 + near.length);
    expect(near.some((t) => startEstate(s).includes(t.index))).toBe(false);
  });

  it('세이브에 시작 영지가 남고, 없는 예전 세이브는 거점 2×2 를 1칸으로 센다(깨지면 칸마다)', () => {
    const s = started();
    const loaded = deserializeState(serializeState(s))!;
    expect(loaded.startTiles).toEqual(s.startTiles);
    delete loaded.startTiles;
    expect(directSummary(loaded).direct).toBe(1);
    loaded.tiles[startEstate(s).find((i) => i !== capital(s))!].owner = null;
    expect(directSummary(loaded).direct).toBe(3);
  });

  it('시작 영지 칸은 영주에게 나눠 주지 않는다', () => {
    const s = started();
    s.holdings = [];
    s.heroes.push({ id: 'hero_001', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    awardMerit(s, ['hero_001'], 'enemyCapital');
    for (const i of startEstate(s)) expect(proposeAppointment(s, i)).toMatchObject({ ok: false, reason: '본성은 나눠 줄 수 없습니다' });
    far(s, 18);
    const p = findAppointment(s, 0)!;
    expect(p.reason).toBe('overflow');
    expect(p.estateIds.some((i) => startEstate(s).includes(i))).toBe(false);
  });
});
