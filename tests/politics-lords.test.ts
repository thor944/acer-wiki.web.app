/**
 * 정치 1단계 — 영주 분봉 (asadal_politics_diplomacy_spec.md, 아사달 전용 확장).
 * 직할 한도·초과 벌칙·공적·임명 건의(수락·보류·거부)·영지 생산·세이브.
 */
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { ensureBuilding, hourlyProduction } from '../src/core/management';
import {
  authorityDrainPerTurn,
  awardMerit,
  directCap,
  directSummary,
  ensurePolitics,
  estateTiles,
  findAppointment,
  lordOfTile,
  meritSourceForTile,
  politicsTick,
  politicsTurnOf,
  POLITICS_RULES,
  proposeAppointment,
  resolveAppointment,
  taxPenaltyPct,
} from '../src/core/politics';
import { deserializeState, serializeState } from '../src/core/save';
import { politicsWindowModel } from '../src/ui-v2/politics-window';
import { lordButton, worldHudModel } from '../src/ui-v2/world-model';
import { buildHudModel, DEFAULT_UI_SETTINGS, weatherView } from '../src/ui/model';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

const R = POLITICS_RULES;
const TURN = specs.diplomacy.game.turnMinutes;

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function addHero(state: GameState, id: string): void {
  state.heroes.push({ id, level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
}

const capitalOf = (s: GameState) => s.factions.find((f) => f.id === s.playerId)!.capital;

/** 본성에서 가까운 무주지 칸을 n 개 내 땅으로 만든다. */
function grow(state: GameState, n: number): number[] {
  const cap = state.tiles[capitalOf(state)];
  const free = state.tiles
    .filter((t) => t.owner === null && t.terrain !== 'water')
    .sort((a, b) => Math.abs(a.x - cap.x) + Math.abs(a.y - cap.y) - (Math.abs(b.x - cap.x) + Math.abs(b.y - cap.y)) || a.index - b.index)
    .slice(0, n);
  for (const t of free) t.owner = state.playerId;
  return free.map((t) => t.index);
}

describe('직할 한도·초과 벌칙 (순수 계산)', () => {
  it('directCap = 12 + 본성 레벨 × 4', () => {
    expect(directCap(1)).toBe(16);
    expect(directCap(2)).toBe(20);
    expect(directCap(5)).toBe(32);
  });

  it('초과 1칸당 세수 −2%(최대 −40%), 왕권 −0.3/턴(최대 −3/턴)', () => {
    expect(taxPenaltyPct(0)).toBe(0);
    expect(taxPenaltyPct(3)).toBe(6);
    expect(taxPenaltyPct(20)).toBe(40);
    expect(taxPenaltyPct(50)).toBe(40);
    expect(authorityDrainPerTurn(3)).toBeCloseTo(0.9);
    expect(authorityDrainPerTurn(10)).toBe(3);
    expect(authorityDrainPerTurn(40)).toBe(3);
  });

  it('공적 종류: 적 거점 > 적 영토 > 산적 > 자원지 Lv.3+ > Lv.1~2 = 황야', () => {
    const none = { previousOwner: null, wasCapital: false, fought: null } as const;
    expect(meritSourceForTile({ plot: null }, none)).toBe('wild');
    expect(meritSourceForTile({ plot: { kind: 'farm' as never, level: 2 } }, none)).toBe('plotLow');
    expect(meritSourceForTile({ plot: { kind: 'farm' as never, level: 3 } }, none)).toBe('plotHigh');
    expect(meritSourceForTile({ plot: null }, { ...none, fought: 'beast' })).toBe('bandit');
    expect(meritSourceForTile({ plot: null }, { ...none, previousOwner: 'ai:1' })).toBe('enemyTile');
    expect(meritSourceForTile({ plot: null }, { ...none, previousOwner: 'ai:1', wasCapital: true })).toBe('enemyCapital');
    expect([R.merit.wild, R.merit.plotLow, R.merit.plotHigh, R.merit.bandit, R.merit.defense, R.merit.enemyTile, R.merit.enemyCapital]).toEqual([10, 10, 20, 30, 35, 50, 100]);
  });
});

describe('직할 요약·세수', () => {
  it('시작 땅은 한도 안: 초과 0, 세수 감소 없음', () => {
    const s = started();
    ensurePolitics(s);
    const d = directSummary(s);
    expect(d.cap).toBe(16);
    expect(d.direct).toBeLessThanOrEqual(d.cap);
    expect(d.overflow).toBe(0);
  });

  it('한도를 3칸 넘기면 생산 −6%, 왕권은 턴마다 −0.9', () => {
    const s = started();
    ensurePolitics(s);
    const before = hourlyProduction(s).food;
    const d0 = directSummary(s);
    const added = grow(s, d0.cap - d0.direct + 3);
    expect(directSummary(s).overflow).toBe(3);
    // 새 땅 생산분을 빼고 비교하기 위해, 같은 땅에서 정치 상태만 없앤 값과 견준다
    const withTax = hourlyProduction(s).food;
    const p = s.politics;
    s.politics = undefined;
    const noTax = hourlyProduction(s).food;
    s.politics = p;
    expect(withTax).toBeCloseTo(noTax * 0.94, 5);
    expect(added.length).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(0);

    const a0 = s.politics!.authority;
    s.politics!.lastTurn = politicsTurnOf(s.clockMinutes);
    advanceTime(s, TURN * 2);
    expect(s.politics!.authority).toBeCloseTo(a0 - 0.9 * 2, 5);
  });
});

describe('공적과 임명 건의', () => {
  it('영웅에게 공적이 쌓이고, 100 이상 + 빈 영지가 있으면 건의가 올라온다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    awardMerit(s, ['hero_001', null, 'hero_001'], 'enemyTile');
    expect(s.politics!.retainers.hero_001.merit).toBe(50);
    expect(findAppointment(s, 0)).toBeNull();
    awardMerit(s, ['hero_001'], 'enemyTile');
    // 빈 영지(외부 영토)도 초과도 없으면 아직 건의하지 않는다
    s.holdings = [];
    expect(findAppointment(s, 0)).toBeNull();
    const [tile] = grow(s, 1);
    s.holdings.push({ index: tile, buildings: [], garrison: [] });
    const proposal = findAppointment(s, 0);
    expect(proposal).toEqual({ heroId: 'hero_001', estateIds: [tile], reason: 'vacant', turn: 0 });
  });

  it('직할 초과 3칸 이상이면 본성에서 먼 칸부터 최대 4칸을 영지로 건의한다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    s.holdings = [];
    awardMerit(s, ['hero_001'], 'enemyCapital');
    const d0 = directSummary(s);
    grow(s, d0.cap - d0.direct + 6);
    const proposal = findAppointment(s, 0)!;
    expect(proposal.reason).toBe('overflow');
    expect(proposal.estateIds).toHaveLength(4);
  });

  it('수락: 영주가 되고 충성 +30·왕권 +4·공적 −100, 영지는 직할에서 빠진다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    s.holdings = [];
    awardMerit(s, ['hero_001'], 'enemyCapital');
    awardMerit(s, ['hero_001'], 'plotHigh');
    const [tile] = grow(s, 1);
    s.holdings.push({ index: tile, buildings: [], garrison: [] });
    const direct0 = directSummary(s).direct;
    politicsTick(s);
    expect(s.politics!.pending?.heroId).toBe('hero_001');
    const a0 = s.politics!.authority;
    const r = resolveAppointment(s, 'accept');
    expect(r.ok).toBe(true);
    const lord = s.politics!.lords[0];
    expect(lord).toMatchObject({ heroId: 'hero_001', estateIds: [tile], loyalty: 80, ambition: 30, merit: 20, factionId: 'loyalist', marriageLink: null, hostageAtCapital: false });
    expect(s.politics!.authority).toBe(a0 + 4);
    expect(s.politics!.retainers.hero_001).toBeUndefined();
    expect(directSummary(s).direct).toBe(direct0 - 1);
    expect(lordOfTile(s, tile)?.id).toBe(lord.id);
    expect(estateTiles(s).has(tile)).toBe(true);
  });

  it('보류: 충성 −10·야망 +10, 쿨다운 동안 다시 건의하지 않는다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    s.holdings = [];
    awardMerit(s, ['hero_001'], 'enemyCapital');
    const [tile] = grow(s, 1);
    s.holdings.push({ index: tile, buildings: [], garrison: [] });
    politicsTick(s);
    resolveAppointment(s, 'defer');
    expect(s.politics!.retainers.hero_001).toMatchObject({ loyalty: 40, ambition: 40 });
    politicsTick(s);
    expect(s.politics!.pending).toBeNull();
    advanceTime(s, TURN * R.appointment.deferCooldownTurns);
    expect(s.politics!.pending?.heroId).toBe('hero_001');
  });

  it('거부: 충성 −25·야망 +25, 충성 40 미만이면 파벌에 든다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    s.holdings = [];
    awardMerit(s, ['hero_001'], 'enemyCapital');
    const [tile] = grow(s, 1);
    s.holdings.push({ index: tile, buildings: [], garrison: [] });
    politicsTick(s);
    resolveAppointment(s, 'reject');
    expect(s.politics!.retainers.hero_001).toMatchObject({ loyalty: 25, ambition: 55, factionId: 'reformer' });
    expect(s.politics!.lords).toHaveLength(0);
  });

  it('칸 카드 [영주 임명]: 공적 1위 신하로 그 칸 건의를 바로 올린다, 본성·남의 땅은 안 된다', () => {
    const s = started();
    addHero(s, 'hero_001');
    addHero(s, 'hero_002');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    expect(proposeAppointment(s, tile).ok).toBe(false);
    awardMerit(s, ['hero_002'], 'enemyCapital');
    awardMerit(s, ['hero_001'], 'enemyTile');
    expect(proposeAppointment(s, capitalOf(s)).ok).toBe(false);
    const enemy = s.tiles.find((t) => t.owner && t.owner !== s.playerId)!;
    expect(proposeAppointment(s, enemy.index).ok).toBe(false);
    expect(proposeAppointment(s, tile)).toEqual({ ok: true, reason: null });
    expect(s.politics!.pending).toMatchObject({ heroId: 'hero_002', estateIds: [tile] });
    expect(proposeAppointment(s, tile).ok).toBe(false);
  });
});

describe('영지 생산·땅 잃음·세이브', () => {
  it('영지 칸은 생산 +10%', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const plot = grow(s, 40).find((i) => s.tiles[i].plot);
    expect(plot).toBeDefined();
    const before = hourlyProduction(s);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    proposeAppointment(s, plot!);
    resolveAppointment(s, 'accept');
    const after = hourlyProduction(s);
    const total = (r: typeof before) => r.food + r.wood + r.stone + r.iron;
    expect(total(after)).toBeGreaterThan(total(before));
  });

  it('잃은 땅은 영지에서 빠진다', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    proposeAppointment(s, tile);
    resolveAppointment(s, 'accept');
    s.tiles[tile].owner = s.factions.find((f) => f.id !== s.playerId)!.id;
    politicsTick(s);
    expect(s.politics!.lords[0].estateIds).toEqual([]);
  });

  it('세이브·불러오기 후에도 영주·신하·왕권이 그대로', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    proposeAppointment(s, tile);
    resolveAppointment(s, 'accept');
    const back = deserializeState(serializeState(s));
    expect(back?.politics).toEqual(s.politics);
  });

  it('본성 레벨이 오르면 한도도 오른다', () => {
    const s = started();
    ensurePolitics(s);
    ensureBuilding(s, 'capital').level = 3;
    expect(directSummary(s).cap).toBe(24);
  });
});

describe('UI 모델', () => {
  const skin = getSkin();
  const hudModel = (sk: typeof skin, st: GameState) => buildHudModel(sk, st, weatherView(sk, st, DEFAULT_UI_SETTINGS), 'field');

  it('HUD: 직할/한도 알약, 건의가 있으면 큐에 [임명]', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const m = worldHudModel(skin, s, hudModel(skin, s));
    expect(m.politics).toMatchObject({ cap: 16, over: false, pending: false, action: 'v2:politics' });
    expect(m.queue.some((q) => q.id === 'politics')).toBe(false);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    proposeAppointment(s, tile);
    const m2 = worldHudModel(skin, s, hudModel(skin, s));
    expect(m2.politics.pending).toBe(true);
    expect(m2.queue.find((q) => q.id === 'politics')?.action).toBe('v2:politics');
  });

  it('정치 창 모델: 건의·영주·신하 공적 게이지', () => {
    const s = started();
    addHero(s, 'hero_001');
    addHero(s, 'hero_002');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyCapital');
    awardMerit(s, ['hero_002'], 'enemyTile');
    proposeAppointment(s, tile);
    const m = politicsWindowModel(skin, s);
    expect(m.pending?.heroId).toBe('hero_001');
    expect(m.retainers.map((r) => [r.heroId, r.gauge])).toEqual([
      ['hero_001', 1],
      ['hero_002', 0.5],
    ]);
    resolveAppointment(s, 'accept');
    const m2 = politicsWindowModel(skin, s);
    expect(m2.pending).toBeNull();
    expect(m2.lords).toHaveLength(1);
    expect(m2.lords[0]).toMatchObject({ heroId: 'hero_001', estates: 1, loyalty: 80 });
  });

  it('칸 카드 버튼: 공적이 모자라면 잠금+게이지, 영지면 영주 이름', () => {
    const s = started();
    addHero(s, 'hero_001');
    ensurePolitics(s);
    const [tile] = grow(s, 1);
    awardMerit(s, ['hero_001'], 'enemyTile');
    const locked = lordButton(skin, s, tile);
    expect(locked).toMatchObject({ id: 'lord', disabled: true, detail: '공적 50/100' });
    awardMerit(s, ['hero_001'], 'enemyTile');
    expect(lordButton(skin, s, tile)).toMatchObject({ disabled: false, action: `pol:appoint:${tile}` });
    proposeAppointment(s, tile);
    resolveAppointment(s, 'accept');
    expect(lordButton(skin, s, tile)).toMatchObject({ disabled: false, action: 'v2:politics' });
  });
});
