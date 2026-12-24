/**
 * 정치 2단계 — 왕권 (asadal_politics_diplomacy_spec.md, 아사달 전용 확장).
 * 영주 권력·왕실 권력·파벌 권력·반란 위험도·토벌/숙청·기억 태그·정치 창 모델.
 */
import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { ensureBuilding } from '../src/core/management';
import {
  authoritySummary,
  awardMerit,
  directTroops,
  ensurePolitics,
  estateTiles,
  factionPower,
  lordPower,
  politicsTick,
  POLITICS_RULES,
  proposeAppointment,
  purgeLord,
  rebelRiskPct,
  resolveAppointment,
  royalPower,
  type LordState,
} from '../src/core/politics';
import { politicsUi, politicsWindowModel, resetPoliticsUi } from '../src/ui-v2/politics-window';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

const W = POLITICS_RULES.power;

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [];
  state.reserve = [];
  state.holdings = [];
  return state;
}

function addHero(state: GameState, id: string): void {
  state.heroes.push({ id, level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
}

const capitalOf = (s: GameState) => s.factions.find((f) => f.id === s.playerId)!.capital;

function grow(state: GameState, n: number): number[] {
  const cap = state.tiles[capitalOf(state)];
  const free = state.tiles
    .filter((t) => t.owner === null && t.terrain !== 'water')
    .sort((a, b) => Math.abs(a.x - cap.x) + Math.abs(a.y - cap.y) - (Math.abs(b.x - cap.x) + Math.abs(b.y - cap.y)) || a.index - b.index)
    .slice(0, n);
  for (const t of free) t.owner = state.playerId;
  return free.map((t) => t.index);
}

/** 영웅 하나를 영주로 앉힌다(영지 = 외부 영토 1칸 + 주둔 병력). */
function appoint(state: GameState, heroId: string, opts: { troops?: number; extraTiles?: number } = {}): LordState {
  addHero(state, heroId);
  ensurePolitics(state);
  const [tile, ...rest] = grow(state, 1 + (opts.extraTiles ?? 0));
  state.holdings.push({ index: tile, buildings: [], garrison: opts.troops ? [{ soldierId: 'long_spear', level: 1, count: opts.troops }] : [] });
  awardMerit(state, [heroId], 'enemyCapital');
  expect(proposeAppointment(state, tile).ok).toBe(true);
  resolveAppointment(state, 'accept');
  const lord = state.politics!.lords.find((l) => l.heroId === heroId)!;
  lord.estateIds.push(...rest);
  return lord;
}

describe('영주 권력', () => {
  it('영지 × 15 + 관할 칸 × 2 + ⌊병력 × 0.5⌋', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 11, extraTiles: 2 });
    // 영지(외부 영토) 1 · 관할 3칸 · 병력 11 → 15 + 6 + 5
    expect(lordPower(s, lord)).toMatchObject({ estates: 1, tiles: 3, troops: 11, inLaw: false, ambitious: false, power: 26 });
  });

  it('외척 +15, 야망 70 이상 +10', () => {
    const s = started();
    const lord = appoint(s, 'hero_001');
    const base = lordPower(s, lord).power;
    expect(base).toBe(W.lord.perEstate + W.lord.perTile);
    lord.ambition = 70;
    expect(lordPower(s, lord).power).toBe(base + 10);
    lord.marriageLink = 'royal';
    expect(lordPower(s, lord).power).toBe(base + 25);
    lord.ambition = 69;
    expect(lordPower(s, lord).power).toBe(base + 15);
  });

  it('tick 때 영주 병력(troopCount)을 영지 주둔 병력으로 맞춘다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 7 });
    lord.troopCount = 0;
    politicsTick(s);
    expect(s.politics!.lords[0].troopCount).toBe(7);
  });
});

describe('왕실 권력 · 파벌 권력 · 반란 위험도', () => {
  it('왕실 = 본성 Lv × 20 + ⌊직할 병력 × 0.5⌋ + ⌊왕권 × 0.8⌋ — 영지 주둔 병력은 직할이 아니다', () => {
    const s = started();
    ensurePolitics(s);
    ensureBuilding(s, 'capital').level = 3;
    s.army = [{ soldierId: 'long_spear', level: 1, count: 10, heroId: null, equipmentIds: [] }];
    s.reserve = [{ soldierId: 'long_spear', level: 1, count: 5, heroId: null, equipmentIds: [] }];
    s.politics!.authority = 65;
    expect(directTroops(s)).toBe(15);
    expect(royalPower(s)).toBe(60 + 7 + 52);
    appoint(s, 'hero_001', { troops: 20 });
    expect(directTroops(s)).toBe(15);
  });

  it('파벌 권력은 충성 45 미만 영주만 합친다', () => {
    const s = started();
    const a = appoint(s, 'hero_001');
    const b = appoint(s, 'hero_002');
    expect(factionPower(s)).toBe(0);
    a.loyalty = 44;
    expect(factionPower(s)).toBe(lordPower(s, a).power);
    b.loyalty = 45;
    expect(factionPower(s)).toBe(lordPower(s, a).power);
    b.loyalty = 10;
    expect(factionPower(s)).toBe(lordPower(s, a).power + lordPower(s, b).power);
  });

  it('반란 위험도 = 파벌 / max(1, 왕실 + 파벌) × 100', () => {
    expect(rebelRiskPct(100, 50)).toBeCloseTo(33.33, 2);
    expect(rebelRiskPct(0, 0)).toBe(0);
    expect(rebelRiskPct(0, 10)).toBe(100);
    const s = started();
    const a = appoint(s, 'hero_001');
    a.loyalty = 20;
    const sum = authoritySummary(s);
    expect(sum.faction).toBe(lordPower(s, a).power);
    expect(sum.rebelRisk).toBeCloseTo((sum.faction / (sum.royal + sum.faction)) * 100, 1);
  });
});

describe('토벌·숙청', () => {
  it('영지를 거두고 왕권 +10, 충성 50 미만 영주만 충성 −15(숙청 목격)', () => {
    const s = started();
    const target = appoint(s, 'hero_001');
    const scared = appoint(s, 'hero_002');
    const calm = appoint(s, 'hero_003');
    scared.loyalty = 49;
    calm.loyalty = 50;
    s.politics!.authority = 60;
    const estates = [...target.estateIds];
    expect(purgeLord(s, target.id).ok).toBe(true);
    expect(s.politics!.lords.map((l) => l.heroId)).toEqual(['hero_002', 'hero_003']);
    expect(s.politics!.authority).toBe(70);
    expect(scared.loyalty).toBe(34);
    expect(scared.memories).toContain('purgeWitness');
    expect(calm.loyalty).toBe(50);
    expect(calm.memories).not.toContain('purgeWitness');
    for (const i of estates) expect(estateTiles(s).has(i)).toBe(false);
    expect(s.politics!.retainers.hero_001).toMatchObject({ merit: 0, factionId: 'rebel' });
    expect(s.politics!.retainers.hero_001.memories).toEqual(['appointed', 'purged']);
  });

  it('왕권은 100을 넘지 않고, 없는 영주는 실패', () => {
    const s = started();
    const lord = appoint(s, 'hero_001');
    s.politics!.authority = 95;
    purgeLord(s, lord.id);
    expect(s.politics!.authority).toBe(100);
    expect(purgeLord(s, 'lord-999').ok).toBe(false);
  });
});

describe('기억 태그', () => {
  it('보류·거부·임명이 신하·영주에게 남는다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    proposeAppointment(s, tile);
    resolveAppointment(s, 'defer');
    expect(s.politics!.retainers.hero_001.memories).toEqual(['deferred']);
    s.politics!.retainers.hero_001.nextEligibleTurn = 0;
    proposeAppointment(s, tile);
    resolveAppointment(s, 'reject');
    expect(s.politics!.retainers.hero_001.memories).toEqual(['deferred', 'rejected']);
    s.politics!.retainers.hero_001.nextEligibleTurn = 0;
    s.politics!.retainers.hero_001.merit = 100;
    proposeAppointment(s, tile);
    resolveAppointment(s, 'accept');
    expect(s.politics!.lords[0].memories).toEqual(['deferred', 'rejected', 'appointed']);
  });
});

describe('정치 창 모델 (왕권)', () => {
  const skin = getSkin();

  it('왕실 vs 파벌 · 반란 위험 · 영주 권력 · 기억 태그 · 숙청 확인', () => {
    const s = started();
    const a = appoint(s, 'hero_001', { troops: 4 });
    a.loyalty = 30;
    const m = politicsWindowModel(skin, s);
    const sum = authoritySummary(s);
    expect(m).toMatchObject({ royal: sum.royal, faction: sum.faction, rebelRisk: sum.rebelRisk, confirmPurge: null });
    expect(m.lords[0]).toMatchObject({ id: a.id, power: lordPower(s, a).power, troops: 4, inFaction: true, memories: ['임명받음'] });
    politicsUi.confirmPurge = a.id;
    expect(politicsWindowModel(skin, s).confirmPurge).toBe(a.id);
    resetPoliticsUi();
    expect(politicsWindowModel(skin, s).confirmPurge).toBeNull();
  });
});
