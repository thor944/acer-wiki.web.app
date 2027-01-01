// @vitest-environment jsdom
/**
 * 정치 3단계 — 반란 (asadal_politics_diplomacy_spec.md, 아사달 전용 확장).
 * 동요 → 파벌 요구 → 거병 직전 → 내전 상태 머신 · 해소 수단(하사·정략혼·숙위·토벌) · 내전(반란군 세력·비밀 지원·진군)
 * · 진압/사면/매수 · 패배 조건(폐위·영지 이탈) · 영주 자동 수비 · 정치 창/HUD 모델.
 */
import { describe, expect, it } from 'vitest';
import { aiTick } from '../src/core/ai';
import { chooseStart, createGame } from '../src/core/game';
import { ensureDiplomacy } from '../src/core/embassy';
import {
  authoritySummary,
  awardMerit,
  ensurePolitics,
  politicsTurnOf,
  POLITICS_RULES,
  proposeAppointment,
  resolveAppointment,
  taxMultiplier,
  type LordState,
} from '../src/core/politics';
import {
  answerDemand,
  arrangeMarriage,
  canRebel,
  grantLord,
  lordLevy,
  pardonRebel,
  rebellionTick,
  secessionPct,
  suppressLord,
  takeHostage,
} from '../src/core/rebellion';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { buildPoliticsWindow, politicsWindowModel } from '../src/ui-v2/politics-window';
import type { GameState } from '../src/core/types';

const R = POLITICS_RULES.rebellion;
const TURN = specs.diplomacy.game.turnMinutes;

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

/** 영웅 하나를 영주로(영지 = 외부 영토 1칸 + 주둔 병력 + 관할 칸). */
function appoint(state: GameState, heroId: string, opts: { troops?: number; extraTiles?: number; loyalty?: number; factionId?: LordState['factionId'] } = {}): LordState {
  addHero(state, heroId);
  ensurePolitics(state);
  const [tile, ...rest] = grow(state, 1 + (opts.extraTiles ?? 0));
  state.holdings.push({ index: tile, buildings: [{ id: 'outpost', cell: 4, level: 2, buildEndsAt: null }], garrison: opts.troops ? [{ soldierId: 'long_spear', level: 1, count: opts.troops }] : [] });
  awardMerit(state, [heroId], 'enemyCapital');
  expect(proposeAppointment(state, tile).ok).toBe(true);
  resolveAppointment(state, 'accept');
  const lord = state.politics!.lords.find((l) => l.heroId === heroId)!;
  lord.estateIds.push(...rest);
  if (opts.loyalty !== undefined) lord.loyalty = opts.loyalty;
  if (opts.factionId) lord.factionId = opts.factionId;
  return lord;
}

/** 다음 정치 턴까지 시계를 돌리고 반란 판정을 한 번 돌린다. */
function nextTurn(state: GameState, n = 1): void {
  const r = ensurePolitics(state);
  if (r.rebellion?.lastTurn === undefined) rebellionTick(state);
  for (let i = 0; i < n; i += 1) {
    state.clockMinutes += TURN;
    rebellionTick(state);
  }
}

const reb = (s: GameState) => s.politics!.rebellion!;

describe('반란 상태 머신', () => {
  it('평온 → 충성 45 미만 영주가 있으면 동요(세수 −10%)', () => {
    const s = started();
    const lord = appoint(s, 'hero_001');
    nextTurn(s);
    expect(reb(s).stage).toBe('calm');
    expect(taxMultiplier(s)).toBeCloseTo(1, 5);
    lord.loyalty = 40;
    nextTurn(s);
    expect(reb(s).stage).toBe('unrest');
    expect(taxMultiplier(s)).toBeCloseTo(1 - R.unrest.taxPct / 100, 5);
  });

  it('반란 위험 45% 이상이 3턴 이어지면 파벌 요구(원인 기억 태그 포함)', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 100, extraTiles: 3, loyalty: 40 });
    lord.memories = ['appointed', 'purgeWitness'];
    const risk = authoritySummary(s).rebelRisk;
    expect(risk).toBeGreaterThanOrEqual(R.demand.riskPct);
    expect(risk).toBeLessThan(R.ultimatum.riskPct);
    nextTurn(s, R.demand.sustainTurns - 1);
    expect(reb(s).demand).toBeNull();
    nextTurn(s);
    expect(reb(s).stage).toBe('demand');
    expect(reb(s).demand).toMatchObject({ lordIds: [lord.id] });
    expect(reb(s).demand!.causes).toEqual(expect.arrayContaining(['purgeWitness']));
  });

  it('감세 수용: 충성 +15, 10턴 동안 세수 −20%(동요 −10%와 곱)', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 100, extraTiles: 3, loyalty: 40 });
    nextTurn(s, R.demand.sustainTurns);
    expect(answerDemand(s, 'concede').ok).toBe(true);
    expect(lord.loyalty).toBe(40 + R.demand.concede.loyalty);
    expect(reb(s).demand).toBeNull();
    expect(lord.memories).toContain('demandConceded');
    const turn = politicsTurnOf(s.clockMinutes);
    expect(reb(s).concessionUntil).toBe(turn + R.demand.concede.turns);
    // 충성 55 → 동요 아님(위험도는 그대로라도 영주가 파벌에서 빠짐) → 감세만
    expect(taxMultiplier(s)).toBeCloseTo(1 - R.demand.concede.taxPct / 100, 5);
  });

  it('거절: 충성 −15, 왕권 +5, 3턴 동안 다시 요구하지 않는다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 100, extraTiles: 3, loyalty: 40 });
    nextTurn(s, R.demand.sustainTurns);
    const before = s.politics!.authority;
    expect(answerDemand(s, 'refuse').ok).toBe(true);
    expect(lord.loyalty).toBe(40 + R.demand.refuse.loyalty);
    expect(s.politics!.authority).toBe(before + R.demand.refuse.authority);
    expect(lord.memories).toContain('demandRefused');
    expect(reb(s).demandCooldownUntil).toBe(politicsTurnOf(s.clockMinutes) + R.demand.cooldownTurns);
  });

  it('혼인 제안: 가장 강한 요구 영주와 정략혼(권력 30 미만이면 거절된다)', () => {
    const s = started();
    const weak = appoint(s, 'hero_001', { loyalty: 30 });
    nextTurn(s);
    const r = reb(s);
    r.demand = { lordIds: [weak.id], turn: 0, causes: [] };
    expect(answerDemand(s, 'marry')).toMatchObject({ ok: false });
    const strong = appoint(s, 'hero_002', { troops: 60, loyalty: 30 });
    r.demand = { lordIds: [weak.id, strong.id], turn: 0, causes: [] };
    expect(answerDemand(s, 'marry').ok).toBe(true);
    expect(strong.marriageLink).toBe('royal');
    expect(weak.marriageLink).toBeNull();
  });

  it('충성 20 미만이면 거병 직전 3턴 카운트다운 → 만료되면 내전', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 20, extraTiles: 1, loyalty: 15 });
    nextTurn(s);
    expect(reb(s).stage).toBe('ultimatum');
    expect(reb(s).ultimatum).toMatchObject({ lordId: lord.id, endsTurn: politicsTurnOf(s.clockMinutes) + R.ultimatum.countdownTurns });
    nextTurn(s, R.ultimatum.countdownTurns - 1);
    expect(reb(s).war).toBeNull();
    nextTurn(s);
    expect(reb(s).stage).toBe('civil_war');
    expect(reb(s).war!.ringleaderId).toBe(lord.id);
  });

  it('왕권 10 이하면 카운트다운 없이 바로 내전', () => {
    const s = started();
    appoint(s, 'hero_001', { troops: 5, loyalty: 40 });
    s.politics!.authority = R.civilWar.authorityAtMost;
    nextTurn(s);
    expect(reb(s).stage).toBe('civil_war');
  });
});

describe('해소 수단', () => {
  it('정략혼: 충성 +35·야망 −15·왕권 +6, 15턴 반란 금지, 다른 영주 충성 −5 → 카운트다운이 멈춘다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 60, loyalty: 15 });
    const other = appoint(s, 'hero_002', { loyalty: 70 });
    nextTurn(s);
    expect(reb(s).ultimatum).not.toBeNull();
    const authority = s.politics!.authority;
    const ambition = lord.ambition;
    expect(arrangeMarriage(s, lord.id).ok).toBe(true);
    const m = POLITICS_RULES.remedies.marriage;
    expect(lord.loyalty).toBe(15 + m.loyalty);
    expect(lord.ambition).toBe(Math.max(0, ambition + m.ambition));
    expect(s.politics!.authority).toBe(authority + m.authority);
    expect(other.loyalty).toBe(70 + m.othersLoyalty);
    expect(canRebel(lord, politicsTurnOf(s.clockMinutes) + m.noRebelTurns - 1)).toBe(false);
    expect(canRebel(lord, politicsTurnOf(s.clockMinutes) + m.noRebelTurns)).toBe(true);
    expect(reb(s).ultimatum).toBeNull();
    expect(arrangeMarriage(s, lord.id).ok).toBe(false);
  });

  it('숙위: 그 영주는 반란할 수 없고, 매 턴 왕권 +1, 다른 영주 충성 −3', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 20, loyalty: 15 });
    const other = appoint(s, 'hero_002', { loyalty: 70 });
    nextTurn(s);
    expect(reb(s).ultimatum).not.toBeNull();
    expect(takeHostage(s, lord.id).ok).toBe(true);
    expect(lord.hostageAtCapital).toBe(true);
    expect(other.loyalty).toBe(70 + POLITICS_RULES.remedies.hostage.othersLoyalty);
    expect(reb(s).ultimatum).toBeNull();
    const authority = s.politics!.authority;
    nextTurn(s, 4);
    expect(s.politics!.authority).toBe(authority + 4 * POLITICS_RULES.remedies.hostage.authorityPerTurn);
    expect(reb(s).war).toBeNull();
    expect(takeHostage(s, lord.id).ok).toBe(false);
  });

  it('숙위 조건: 왕권 45 미만이고 충성 30 미만이면 거절', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { loyalty: 20 });
    s.politics!.authority = 40;
    expect(takeHostage(s, lord.id)).toMatchObject({ ok: false });
    s.politics!.authority = 45;
    expect(takeHostage(s, lord.id).ok).toBe(true);
  });

  it('하사: 엽전 200 → 충성 +20, 엽전이 모자라면 거절', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { loyalty: 30 });
    s.resources.coin = 250;
    expect(grantLord(s, lord.id).ok).toBe(true);
    expect(lord.loyalty).toBe(50);
    expect(s.resources.coin).toBe(50);
    expect(grantLord(s, lord.id)).toMatchObject({ ok: false });
  });

  it('토벌: 병력 없는 영주는 바로 숙청, 병력 있는 영주는 토벌전(그 영주 혼자 내전)', () => {
    const s = started();
    const quiet = appoint(s, 'hero_001', { loyalty: 40 });
    expect(suppressLord(s, quiet.id).ok).toBe(true);
    expect(s.politics!.lords.some((l) => l.id === quiet.id)).toBe(false);
    expect(s.politics!.rebellion?.war ?? null).toBeNull();

    const armed = appoint(s, 'hero_002', { troops: 30, loyalty: 40, factionId: 'reformer' });
    const bystander = appoint(s, 'hero_003', { loyalty: 30, factionId: 'reformer' });
    expect(suppressLord(s, armed.id).ok).toBe(true);
    const war = reb(s).war!;
    expect(war.suppression).toBe(true);
    expect(war.lords.map((l) => l.id)).toEqual([armed.id]);
    // 같은 파벌이라도 토벌전에는 끼지 않는다(숙청 목격으로 충성만 깎인다)
    expect(s.politics!.lords.some((l) => l.id === bystander.id)).toBe(true);
    expect(bystander.memories).toContain('purgeWitness');
    expect(suppressLord(s, bystander.id)).toMatchObject({ ok: false });
  });
});

describe('내전', () => {
  function civilWar(seed = 4242) {
    const s = started(seed);
    const leader = appoint(s, 'hero_001', { troops: 40, extraTiles: 2, loyalty: 10, factionId: 'reformer' });
    const follower = appoint(s, 'hero_002', { troops: 10, extraTiles: 1, loyalty: 40, factionId: 'reformer' });
    const loyal = appoint(s, 'hero_003', { troops: 10, loyalty: 80, factionId: 'loyalist' });
    nextTurn(s, 1 + R.ultimatum.countdownTurns);
    return { s, leader, follower, loyal };
  }

  it('주동 영주 + 같은 파벌 불충 영주의 영지가 반란군 세력이 된다(실제 병력 + 징집만)', () => {
    const { s, leader, follower, loyal } = civilWar();
    const war = reb(s).war!;
    expect(war.lords.map((l) => l.id).sort()).toEqual([leader.id, follower.id].sort());
    const faction = s.factions.find((f) => f.id === war.factionId)!;
    expect(faction).toMatchObject({ rebel: true, kind: 'ai', growthPerHour: 0, color: R.civilWar.color });
    const rebelTiles = [...leader.estateIds, ...follower.estateIds];
    for (const i of rebelTiles) expect(s.tiles[i].owner).toBe(faction.id);
    expect(leader.estateIds).toContain(faction.capital);
    // 주둔 50 + 징집 5칸 × 2
    expect(faction.troops).toBe(50 + rebelTiles.length * R.civilWar.levyPerTile);
    // 넘어간 외부 영토는 내 holdings 에서 빠지고 건물은 보관된다
    expect(s.holdings.some((h) => rebelTiles.includes(h.index))).toBe(false);
    expect(war.seized).toHaveLength(2);
    expect(s.politics!.lords.map((l) => l.id)).toEqual([loyal.id]);
    expect(leader.memories).toContain('rebelled');
  });

  it('반란군은 외교 상대가 아니고, 맞닿지 않아도 수도로 진군한다', () => {
    const { s } = civilWar();
    const war = reb(s).war!;
    expect(ensureDiplomacy(s).relations[war.factionId]).toBeUndefined();
    s.invasion.threats = [];
    aiTick(s, 1);
    const threat = s.invasion.threats.find((t) => t.factionId === war.factionId);
    expect(threat?.targetIndex).toBe(capitalOf(s));
    // 늘어나지 않는다(성장·확장 없음)
    const faction = s.factions.find((f) => f.id === war.factionId)!;
    const before = faction.troops;
    const tiles = s.tiles.filter((t) => t.owner === faction.id).length;
    aiTick(s, 600);
    expect(faction.troops).toBeLessThanOrEqual(before);
    expect(s.tiles.filter((t) => t.owner === faction.id).length).toBe(tiles);
  });

  it('반란 영지와 맞닿은 AI 가 우호도 −20 이하면 병력 20%를 몰래 보낸다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 10, loyalty: 10 });
    const estate = lord.estateIds[0];
    const ai = s.factions.find((f) => f.kind === 'ai')!;
    // 영지 옆 칸 하나를 그 AI 땅으로
    const nb = s.tiles.find((t) => t.owner === null && Math.abs(t.x - s.tiles[estate].x) + Math.abs(t.y - s.tiles[estate].y) === 1)!;
    nb.owner = ai.id;
    ai.troops = 100;
    ensureDiplomacy(s).relations[ai.id].relation = -30;
    nextTurn(s, 1 + R.ultimatum.countdownTurns);
    const rebels = s.factions.find((f) => f.id === reb(s).war!.factionId)!;
    expect(ai.troops).toBe(80);
    expect(rebels.troops).toBe(10 + 1 * R.civilWar.levyPerTile + 20);
  });

  it('반란 영지를 모두 되찾으면 진압: 따르던 영주는 반역파 신하로, 건물 복구, 왕권 +10', () => {
    const { s, leader, follower } = civilWar();
    const war = reb(s).war!;
    const authority = s.politics!.authority;
    for (const t of s.tiles) if (t.owner === war.factionId) t.owner = s.playerId;
    rebellionTick(s);
    expect(reb(s).war).toBeNull();
    expect(s.factions.find((f) => f.id === war.factionId)!.eliminatedAt).not.toBeNull();
    expect(s.politics!.authority).toBe(Math.min(100, authority + POLITICS_RULES.purge.authority));
    // 따르던 영주는 신하로, 주동 영주는 사망(신하로 돌아오지 않는다 — politics-succession.test.ts)
    expect(s.politics!.retainers[follower.heroId]).toMatchObject({ factionId: 'rebel', merit: 0 });
    expect(s.politics!.retainers[follower.heroId].memories).toContain('purged');
    expect(s.politics!.retainers[leader.heroId]).toBeUndefined();
    const back = s.holdings.filter((h) => [...leader.estateIds, ...follower.estateIds].includes(h.index));
    expect(back).toHaveLength(2);
    expect(back.every((h) => h.garrison.length === 0 && h.buildings.some((b) => b.id === 'outpost'))).toBe(true);
  });

  it('본거지를 잃으면 남은 반란 영지도 돌아온다', () => {
    const { s } = civilWar();
    const war = reb(s).war!;
    const faction = s.factions.find((f) => f.id === war.factionId)!;
    s.tiles[faction.capital].owner = s.playerId;
    nextTurn(s);
    expect(reb(s).war).toBeNull();
    expect(s.tiles.some((t) => t.owner === faction.id)).toBe(false);
  });

  it('매수·사면: 주동 영주가 아닌 반란 영주가 영지와 함께 돌아오고 반란군 병력이 그 몫만큼 준다', () => {
    const { s, leader, follower } = civilWar();
    const war = reb(s).war!;
    const faction = s.factions.find((f) => f.id === war.factionId)!;
    expect(pardonRebel(s, leader.id, 'bribe')).toMatchObject({ ok: false });
    s.resources.coin = 100;
    expect(pardonRebel(s, follower.id, 'bribe')).toMatchObject({ ok: false });
    s.resources.coin = R.bribe.coin;
    const troops = faction.troops;
    const tilesBefore = s.tiles.filter((t) => t.owner === faction.id).length;
    expect(pardonRebel(s, follower.id, 'bribe').ok).toBe(true);
    expect(s.resources.coin).toBe(0);
    expect(follower.loyalty).toBe(R.bribe.loyalty);
    expect(follower.memories).toContain('pardoned');
    for (const i of follower.estateIds) expect(s.tiles[i].owner).toBe(s.playerId);
    expect(faction.troops).toBe(Math.round(troops * (1 - follower.estateIds.length / tilesBefore)));
    expect(s.politics!.lords).toContain(follower);
    expect(reb(s).war!.lords.map((l) => l.id)).toEqual([leader.id]);
    expect(s.holdings.some((h) => follower.estateIds.includes(h.index))).toBe(true);
  });

  it('사면은 왕권 8을 쓴다', () => {
    const { s, follower } = civilWar();
    s.politics!.authority = 20;
    expect(pardonRebel(s, follower.id, 'amnesty').ok).toBe(true);
    expect(s.politics!.authority).toBe(20 - R.amnesty.authority);
    expect(follower.loyalty).toBeGreaterThanOrEqual(R.amnesty.loyalty);
  });

  it('이탈 영지 % 분모는 직할 + 충성 영주 영지 + 반란군 땅(전체 영지)', () => {
    const { s } = civilWar();
    const war = reb(s).war!;
    const rebel = s.tiles.filter((t) => t.owner === war.factionId).length;
    const mine = s.tiles.filter((t) => t.owner === s.playerId).length;
    expect(secessionPct(s)).toBeCloseTo((rebel / (rebel + mine)) * 100, 1);
  });

  it('직할이 넓으면 영주 1~2명이 이탈해도 60% 미만 — 패배 카운트다운이 돌지 않는다', () => {
    const { s } = civilWar();
    grow(s, 10);
    // 반란 5칸 / (직할 14 + 충성 1 + 반란 5) = 25%
    expect(secessionPct(s)).toBeLessThan(R.defeat.secessionPct);
    nextTurn(s, R.defeat.secessionTurns + 2);
    expect(reb(s).secessionTurns).toBe(0);
    expect(s.phase).toBe('playing');
  });

  it('전체 영지의 60% 이상이 3턴 동안 반란군 손에 있으면 패배', () => {
    const s = started();
    appoint(s, 'hero_001', { troops: 10, extraTiles: 9, loyalty: 10, factionId: 'reformer' });
    appoint(s, 'hero_002', { troops: 10, extraTiles: 1, loyalty: 40, factionId: 'reformer' });
    nextTurn(s, 1 + R.ultimatum.countdownTurns);
    // 반란 12칸 / (직할 4 + 반란 12) = 75%
    expect(reb(s).war).not.toBeNull();
    expect(secessionPct(s)).toBeGreaterThanOrEqual(R.defeat.secessionPct);
    nextTurn(s, R.defeat.secessionTurns - 1);
    expect(s.phase).toBe('playing');
    nextTurn(s);
    expect(s.phase).toBe('defeat');
  });
});

describe('패배·자동 수비', () => {
  it('왕권 0 이 5턴 이어지면 폐위', () => {
    const s = started();
    nextTurn(s);
    s.politics!.authority = 0;
    nextTurn(s, R.defeat.dethroneTurns - 1);
    expect(s.phase).toBe('playing');
    nextTurn(s);
    expect(s.phase).toBe('defeat');
  });

  it('충성 영주 영지가 침공받으면 영주가 징집병을 보탠다(충성 45 미만이면 나서지 않는다)', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { extraTiles: 2, loyalty: 70 });
    const a = POLITICS_RULES.autoDefense;
    expect(lordLevy(s, lord.estateIds[0])).toMatchObject({ lord, count: Math.min(a.maxLevy, 3 * a.levyPerTile) });
    lord.loyalty = 40;
    expect(lordLevy(s, lord.estateIds[0])).toBeNull();
    expect(lordLevy(s, capitalOf(s))).toBeNull();
  });

  it('영주 영지 방어전: 징집병이 수비에 서고, 이기면 영주 공적·충성이 오른다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { extraTiles: 5, loyalty: 70 });
    const ai = s.factions.find((f) => f.kind === 'ai')!;
    const target = lord.estateIds[0];
    ai.troops = 0;
    s.invasion.threats = [
      { id: 99, factionId: ai.id, targetIndex: target, troops: 1, createdAt: 0, detectedAt: 0, arrivesAt: s.clockMinutes, against: 'player', alerted: true },
    ];
    s.tiles[target].protectionUntil = 0;
    const merit = lord.merit;
    aiTick(s, 1);
    const report = s.lastReport!;
    expect(report.defense).toBe(true);
    expect(report.defenderSquads?.some((q) => q.name.includes('징집병'))).toBe(true);
    // 침공군 1기 vs 징집병 12기 → 지켜 낸다
    expect(report.won).toBe(false);
    expect(s.tiles[target].owner).toBe(s.playerId);
    expect(lord.merit).toBe(merit + POLITICS_RULES.merit.defense);
    expect(lord.loyalty).toBe(70 + POLITICS_RULES.autoDefense.loyaltyOnDefend);
  });
});

describe('정치 창·HUD', () => {
  it('반란 단계 배지·카운트다운·파벌 요구·내전 카드', () => {
    const skin = getSkin('default');
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 20, extraTiles: 1, loyalty: 15 });
    lord.memories = ['rejected'];
    nextTurn(s);
    let m = politicsWindowModel(skin, s);
    expect(m.rebellion).toMatchObject({ stage: 'ultimatum', stageLabel: '거병 직전', countdown: R.ultimatum.countdownTurns });
    expect(m.lords[0].actions.map((a) => a.id)).toEqual(['grant', 'marry', 'hostage', 'purge']);
    expect(m.lords[0].actions.find((a) => a.id === 'purge')!.label).toBe('토벌');
    let dom = buildPoliticsWindow(skin, m, { act: () => {}, close: () => {} });
    expect(dom.querySelector('.v2-pol-rebel')?.getAttribute('data-stage')).toBe('ultimatum');
    expect(dom.querySelector('[data-action="pol:grant:' + lord.id + '"]')).not.toBeNull();

    reb(s).demand = { lordIds: [lord.id], turn: 0, causes: ['rejected'] };
    m = politicsWindowModel(skin, s);
    expect(m.rebellion.demand).toMatchObject({ causes: ['임명 거부당함'] });
    dom = buildPoliticsWindow(skin, m, { act: () => {}, close: () => {} });
    expect(dom.querySelector('[data-action="pol:demand:concede"]')).not.toBeNull();

    nextTurn(s, R.ultimatum.countdownTurns);
    m = politicsWindowModel(skin, s);
    expect(m.rebellion.stage).toBe('civil_war');
    expect(m.rebellion.war).toMatchObject({ tiles: 2 });
    expect(m.rebellion.war!.rebels[0]).toMatchObject({ ringleader: true, amnesty: false });
    dom = buildPoliticsWindow(skin, m, { act: () => {}, close: () => {} });
    expect(dom.querySelector('.v2-pol-pending.is-war')).not.toBeNull();
  });
});
