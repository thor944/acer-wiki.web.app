// @vitest-environment jsdom
/**
 * 정치 — 사망·계승 및 상속 재확인(명세 v1.0, 아사달 전용 확장).
 * 사망 조건 · 재임명 차단 · 계승/직할 환수 · 외척 혼인 3지선다 · 미응답 자동 확정 · 중복 · 세이브 호환 · 정치 창.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import {
  awardMerit,
  ensurePolitics,
  findAppointment,
  lordDies,
  politicsTick,
  politicsTurnOf,
  POLITICS_RULES,
  proposeAppointment,
  resolveAppointment,
  resolveSuccession,
  topRetainer,
  vacantEstates,
  type LordState,
} from '../src/core/politics';
import { answerSuccession, endCivilWar, pardonRebel, startCivilWar, suppressLord } from '../src/core/rebellion';
import { deserializeState, serializeState } from '../src/core/save';
import { getSkin } from '../src/skins';
import { specs } from '../src/spec';
import type { GameState } from '../src/core/types';
import { buildPoliticsWindow, politicsWindowModel } from '../src/ui-v2/politics-window';
import { buildHudModel, DEFAULT_UI_SETTINGS, weatherView } from '../src/ui/model';
import { worldHudModel } from '../src/ui-v2/world-model';

const S = POLITICS_RULES.succession;
const TURN = specs.diplomacy.game.turnMinutes;
const pol = (s: GameState) => s.politics!;
const turnOf = (s: GameState) => politicsTurnOf(s.clockMinutes);

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [];
  state.reserve = [];
  state.holdings = [];
  ensurePolitics(state);
  return state;
}

function appoint(state: GameState, heroId: string, opts: { troops?: number; tiles?: number; loyalty?: number; ambition?: number; royal?: boolean; factionId?: LordState['factionId'] } = {}): LordState {
  state.heroes.push({ id: heroId, level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
  const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
  const dist = (t: { x: number; y: number }) => Math.abs(t.x - cap.x) + Math.abs(t.y - cap.y);
  const free = state.tiles
    .filter((t) => t.owner === null && t.terrain !== 'water' && dist(t) < 40)
    .sort((a, b) => dist(a) - dist(b) || a.index - b.index)
    .slice(0, opts.tiles ?? 2)
    .map((t) => t.index);
  for (const i of free) state.tiles[i].owner = state.playerId;
  state.holdings.push({ index: free[0], buildings: [{ id: 'outpost', cell: 4, level: 2, buildEndsAt: null }], garrison: opts.troops ? [{ soldierId: 'long_spear', level: 1, count: opts.troops }] : [] });
  awardMerit(state, [heroId], 'enemyCapital');
  expect(proposeAppointment(state, free[0]).ok).toBe(true);
  const lord = resolveAppointment(state, 'accept').lord!;
  lord.estateIds = free;
  lord.loyalty = opts.loyalty ?? 40;
  lord.ambition = opts.ambition ?? 60;
  lord.factionId = opts.factionId ?? 'reformer';
  if (opts.royal) {
    lord.marriageLink = 'royal';
    pol(state).internalMarriages = (pol(state).internalMarriages ?? 0) + 1;
  }
  return lord;
}

/** 주동 영주 + 다른 영주 둘(같은 파벌·다른 파벌) → 토벌전 진압까지. 왕권은 50으로 맞춘다. */
function suppressed(opts: { royal?: boolean; ambition?: number } = {}) {
  const s = started();
  const leader = appoint(s, 'hero_001', { troops: 20, tiles: 3, ...opts });
  const ally = appoint(s, 'hero_002', { loyalty: 70 });
  const other = appoint(s, 'hero_003', { loyalty: 70, factionId: 'loyalist' });
  expect(suppressLord(s, leader.id).ok).toBe(true);
  endCivilWar(s);
  pol(s).authority = 50;
  return { s, leader, ally, other };
}

describe('사망 조건', () => {
  it('내전 진압: 주동 영주만 사망하고 따르던 영주는 기존대로 신하로 돌아간다', () => {
    const s = started();
    const leader = appoint(s, 'hero_001', { troops: 20, loyalty: 10 });
    const follower = appoint(s, 'hero_002', { troops: 5, loyalty: 30 });
    startCivilWar(s, leader, false);
    endCivilWar(s);
    expect(pol(s).deadLords).toEqual([expect.objectContaining({ lordId: leader.id, heroId: 'hero_001', cause: 'civil_war' })]);
    expect(pol(s).deceasedLordHeroIds).toEqual(['hero_001']);
    expect(pol(s).retainers['hero_001']).toBeUndefined();
    expect(pol(s).retainers['hero_002']).toMatchObject({ factionId: 'rebel', merit: 0 });
    expect(pol(s).retainers['hero_002'].memories).toContain('purged');
    expect(pol(s).pendingSuccession!.deadLord.lordId).toBe(leader.id);
    expect(pol(s).pendingSuccession!.estateIds).toEqual(leader.estateIds);
    expect(follower.estateIds.some((i) => pol(s).pendingSuccession!.estateIds.includes(i))).toBe(false);
  });

  it('토벌전 진압도 사망(원인 suppression)', () => {
    const { s, leader } = suppressed();
    expect(pol(s).deadLords![0]).toMatchObject({ lordId: leader.id, cause: 'suppression' });
  });

  it('무병력 숙청·매수·사면에서는 아무도 죽지 않는다', () => {
    const s = started();
    const quiet = appoint(s, 'hero_001');
    expect(suppressLord(s, quiet.id).ok).toBe(true);
    const leader = appoint(s, 'hero_002', { troops: 20, loyalty: 10 });
    const bribed = appoint(s, 'hero_003', { loyalty: 30 });
    const amnestied = appoint(s, 'hero_004', { loyalty: 30 });
    startCivilWar(s, leader, false);
    s.resources.coin = 1000;
    expect(pardonRebel(s, bribed.id, 'bribe').ok).toBe(true);
    expect(pardonRebel(s, amnestied.id, 'amnesty').ok).toBe(true);
    expect(pol(s).deadLords ?? []).toHaveLength(0);
    expect(pol(s).deceasedLordHeroIds ?? []).toHaveLength(0);
    expect(pol(s).pendingSuccession ?? null).toBeNull();
  });

  it('영웅 카드는 남고 영주 재임명만 막힌다', () => {
    const { s } = suppressed();
    answerSuccession(s, 'reclaim');
    pol(s).retainers = {};
    expect(s.heroes.some((h) => h.id === 'hero_001')).toBe(true);
    expect(awardMerit(s, ['hero_001'], 'enemyCapital')).toBe(0);
    // 예전 기록에 신하로 남아 있어도 건의·직접 임명 모두 막힌다
    pol(s).retainers['hero_001'] = { heroId: 'hero_001', merit: 999, loyalty: 50, ambition: 30, factionId: 'loyalist', nextEligibleTurn: 0 };
    expect(vacantEstates(s).length).toBeGreaterThan(0);
    expect(findAppointment(s, 999)).toBeNull();
    expect(topRetainer(s).eligible).toBeNull();
    expect(proposeAppointment(s, vacantEstates(s)[0]).ok).toBe(false);
  });

  it('사망 기록은 최근 20건만 남는다', () => {
    const s = started();
    for (let i = 1; i <= 23; i += 1) {
      lordDies(s, { id: `lord-x${i}`, heroId: `h${i}`, name: `n${i}`, familyId: `family-h${i}`, estateIds: [], troopCount: 0, loyalty: 0, ambition: 0, merit: 0, factionId: 'rebel', marriageLink: null, hostageAtCapital: false, appointedAt: 0 }, 'civil_war');
    }
    expect(S.deadLordsKept).toBe(20);
    expect(pol(s).deadLords!.map((d) => d.heroId)).toEqual(Array.from({ length: 20 }, (_, i) => `h${i + 4}`));
    expect(pol(s).deceasedLordHeroIds).toHaveLength(23);
  });

  it('권신이 사망하면 섭정이 풀린다', () => {
    const s = started();
    const lord = appoint(s, 'hero_001', { troops: 20, loyalty: 10, royal: true });
    pol(s).regent = { lordId: lord.id, since: 0 };
    startCivilWar(s, lord, false);
    endCivilWar(s);
    expect(pol(s).regent).toBeNull();
  });
});

describe('후계자 선정', () => {
  it('계승: 같은 가문의 새 영주(충성 45·야망 선대−10·공적 0·선대 파벌)', () => {
    const { s, leader, ally, other } = suppressed({ ambition: 60 });
    const res = answerSuccession(s, 'inherit');
    expect(res.ok).toBe(true);
    expect(res.lord).toMatchObject({
      familyId: leader.familyId, isHeir: true, parentLordId: leader.id, estateIds: leader.estateIds,
      loyalty: 45, ambition: 50, merit: 0, factionId: 'reformer', marriageLink: null, hostageAtCapital: false, memories: ['succeeded', 'purgeWitness'],
    });
    expect(res.lord!.id).not.toBe(leader.id);
    expect(s.heroes.some((h) => h.id === res.lord!.heroId)).toBe(false);
    expect(pol(s).pendingSuccession).toBeNull();
    expect(pol(s).authority).toBe(50);
    expect([ally.loyalty, other.loyalty]).toEqual([70, 70]);
  });

  it('선대 야망이 10 미만이면 후계자 야망은 0', () => {
    const { s } = suppressed({ ambition: 5 });
    expect(answerSuccession(s, 'inherit').lord!.ambition).toBe(0);
  });

  it('직할 환수: 왕권 +5, 같은 파벌 영주만 충성 −10과 기억 태그', () => {
    const { s, leader, ally, other } = suppressed();
    expect(answerSuccession(s, 'reclaim').ok).toBe(true);
    expect(pol(s).authority).toBe(55);
    expect(ally.loyalty).toBe(60);
    expect(ally.memories).toContain('familyDisinherited');
    expect(other.loyalty).toBe(70);
    expect(other.memories).not.toContain('familyDisinherited');
    expect(pol(s).lords.some((l) => l.isHeir)).toBe(false);
    for (const i of leader.estateIds) expect(s.tiles[i].owner).toBe(s.playerId);
  });

  it('돌아온 영지가 0칸이면 재확인 없이 끝난다', () => {
    const s = started();
    const leader = appoint(s, 'hero_001', { troops: 20 });
    suppressLord(s, leader.id);
    const ai = s.factions.find((f) => f.kind === 'ai' && !f.rebel)!;
    for (const i of leader.estateIds) s.tiles[i].owner = ai.id;
    endCivilWar(s);
    expect(pol(s).deadLords).toHaveLength(1);
    expect(pol(s).pendingSuccession ?? null).toBeNull();
  });

  it('기다리는 영지는 다른 신하에게 임명되지 않는다', () => {
    const { s, leader } = suppressed();
    s.heroes.push({ id: 'hero_005', level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
    awardMerit(s, ['hero_005'], 'enemyCapital');
    expect(vacantEstates(s)).not.toContain(leader.estateIds[0]);
    expect(proposeAppointment(s, leader.estateIds[0])).toMatchObject({ ok: false, reason: '상속 재확인을 기다리는 영지입니다' });
    expect(findAppointment(s, 999)).toBeNull();
  });

  it('후계 영주가 다시 반란을 일으켜 진압되면 3대가 잇고, 숙청되면 신하 기록 없이 떠난다', () => {
    const { s, leader } = suppressed();
    const second = answerSuccession(s, 'inherit').lord!;
    startCivilWar(s, second, true);
    endCivilWar(s);
    expect(pol(s).deceasedLordHeroIds).toEqual(['hero_001']);
    const third = answerSuccession(s, 'inherit').lord!;
    expect(third).toMatchObject({ generation: 3, parentLordId: second.id, familyId: leader.familyId });
    expect(third.name).toMatch(/가문 3대$/);
    expect(suppressLord(s, third.id).ok).toBe(true);
    expect(pol(s).retainers[third.heroId]).toBeUndefined();
  });
});

describe('외척 혼인', () => {
  it('외척이면 혼인 처리를 고르지 않고 계승할 수 없다', () => {
    const { s } = suppressed({ royal: true });
    expect(resolveSuccession(s, 'inherit').ok).toBe(false);
    expect(pol(s).pendingSuccession).not.toBeNull();
  });

  it('유지: 외척 승계, 10턴 반란 금지, 충성 +15, 다른 영주 −3', () => {
    const { s, ally, other } = suppressed({ royal: true });
    const heir = answerSuccession(s, 'inherit', 'keep').lord!;
    expect(heir).toMatchObject({ marriageLink: 'royal', loyalty: 60, noRebelUntilTurn: turnOf(s) + 10 });
    expect([ally.loyalty, other.loyalty]).toEqual([67, 67]);
    expect(pol(s)).toMatchObject({ authority: 50, internalMarriages: 1 });
  });

  it('파기: 왕권 −5, 충성 −20, 다른 영주 +3, 정략혼 횟수 −1', () => {
    const { s, ally, other } = suppressed({ royal: true });
    const heir = answerSuccession(s, 'inherit', 'dissolve').lord!;
    expect(heir).toMatchObject({ marriageLink: null, loyalty: 25 });
    expect([ally.loyalty, other.loyalty]).toEqual([73, 73]);
    expect(pol(s)).toMatchObject({ authority: 45, internalMarriages: 0 });
  });

  it('재협상: 엽전 150, 15턴 반란 금지, 충성 +25, 야망 −10, 왕권 +3 — 엽전이 모자라면 못 한다', () => {
    const { s, ally } = suppressed({ royal: true, ambition: 60 });
    s.resources.coin = 149;
    expect(answerSuccession(s, 'inherit', 'renegotiate').ok).toBe(false);
    expect(s.resources.coin).toBe(149);
    s.resources.coin = 150;
    const heir = answerSuccession(s, 'inherit', 'renegotiate').lord!;
    expect(heir).toMatchObject({ marriageLink: 'royal', loyalty: 70, ambition: 40, noRebelUntilTurn: turnOf(s) + 15 });
    expect(s.resources.coin).toBe(0);
    expect(ally.loyalty).toBe(70);
    expect(pol(s)).toMatchObject({ authority: 53, internalMarriages: 1 });
  });

  it('직할 환수면 혼인은 끝나되 왕권은 +5만(파기 −5를 겹쳐 빼지 않는다)', () => {
    const { s } = suppressed({ royal: true });
    answerSuccession(s, 'reclaim');
    expect(pol(s)).toMatchObject({ authority: 55, internalMarriages: 0 });
  });
});

describe('상속 재확인', () => {
  it('3턴이 지나면 계승 + 혼인 유지로 자동 확정된다(그 전에는 기다린다)', () => {
    const { s, leader } = suppressed({ royal: true });
    const { turn, expiresTurn } = pol(s).pendingSuccession!;
    expect(expiresTurn).toBe(turn + 3);
    s.clockMinutes = (expiresTurn - 1) * TURN;
    politicsTick(s);
    expect(pol(s).pendingSuccession).not.toBeNull();
    s.clockMinutes = expiresTurn * TURN;
    politicsTick(s);
    expect(pol(s).pendingSuccession).toBeNull();
    expect(pol(s).lords.find((l) => l.isHeir)).toMatchObject({ parentLordId: leader.id, marriageLink: 'royal', loyalty: 60 });
    expect(s.log.some((l) => l.text.includes('기본값'))).toBe(true);
  });

  it('실제 시간 진행(advanceTime)으로도 확정된다', () => {
    const { s } = suppressed();
    advanceTime(s, TURN * 3);
    expect(pol(s).pendingSuccession).toBeNull();
  });

  it('또 사망하면 앞선 건을 기본값으로 먼저 확정하고 새 건으로 바꾼다', () => {
    const { s, leader, ally } = suppressed({ royal: true });
    startCivilWar(s, ally, true);
    endCivilWar(s);
    expect(pol(s).lords.find((l) => l.parentLordId === leader.id)).toMatchObject({ marriageLink: 'royal', estateIds: leader.estateIds });
    expect(pol(s).pendingSuccession).toMatchObject({ deadLord: { lordId: ally.id }, estateIds: ally.estateIds, hadRoyalMarriage: false });
  });

  it('기다리는 동안 영지를 모두 잃으면 없던 일이 된다', () => {
    const { s, leader } = suppressed();
    for (const i of leader.estateIds) s.tiles[i].owner = null;
    politicsTick(s);
    expect(pol(s).pendingSuccession).toBeNull();
    expect(pol(s).lords.some((l) => l.isHeir)).toBe(false);
  });

  it('세이브: 재확인 상태가 그대로 이어지고, 새 필드가 없는 예전 세이브도 진행된다', () => {
    const { s } = suppressed({ royal: true });
    const loaded = deserializeState(serializeState(s))!;
    expect(loaded.politics).toEqual(s.politics);
    expect(answerSuccession(loaded, 'inherit', 'keep').ok).toBe(true);

    const old = started();
    appoint(old, 'hero_001', { troops: 5, loyalty: 70 });
    for (const k of ['deceasedLordHeroIds', 'deadLords', 'pendingSuccession']) expect(k in pol(old)).toBe(false);
    const oldLoaded = deserializeState(serializeState(old))!;
    advanceTime(oldLoaded, TURN);
    expect(oldLoaded.politics!.lords).toHaveLength(1);
  });
});

describe('정치 창·HUD', () => {
  const skin = getSkin('default');
  const actions = (s: GameState) =>
    [...buildPoliticsWindow(skin, politicsWindowModel(skin, s), { act: () => {}, close: () => {} }).querySelectorAll<HTMLButtonElement>('.is-succession button')].map((b) => [b.dataset.action, b.disabled]);

  it('외척이 아니면 계승·환수 두 가지', () => {
    const { s } = suppressed();
    expect(actions(s)).toEqual([['pol:succession:inherit', false], ['pol:succession:reclaim', false]]);
    expect(worldHudModel(skin, s, buildHudModel(skin, s, weatherView(skin, s, DEFAULT_UI_SETTINGS), 'field')).politics.pending).toBe(true);
  });

  it('외척이면 혼인 3가지 + 환수, 엽전이 모자라면 재협상만 꺼진다. 후계자는 가문 이름으로 보인다', () => {
    const { s } = suppressed({ royal: true });
    s.resources.coin = 0;
    expect(actions(s)).toEqual([
      ['pol:succession:inherit:keep', false],
      ['pol:succession:inherit:renegotiate', true],
      ['pol:succession:inherit:dissolve', false],
      ['pol:succession:reclaim', false],
    ]);
    answerSuccession(s, 'inherit', 'keep');
    const m = politicsWindowModel(skin, s);
    expect(m.succession).toBeNull();
    expect(m.lords.at(-1)!.name).toMatch(/가문 2대$/);
    expect(m.deadLords).toHaveLength(1);
  });
});
