// @vitest-environment jsdom
/**
 * 정치 4단계 — 혼인/인질 (asadal_politics_diplomacy_spec.md, 아사달 전용 확장).
 * 외부 혼인(조건·효과·파혼) · 외부 인질(조건·공물·파기·적장자 원한) · 공격 배신 시 정치 대가
 * · 외척 → 권신 승격(조세·인사 간섭·숙청 불가·퇴진) · 외교 창/정치 창 모델.
 */
import { describe, expect, it } from 'vitest';
import { adjustRelation, adjustTrust } from '../src/core/diplomacy';
import { dissolveAllianceWith, ensureDiplomacy, onPlayerAttackFaction, proposeAllianceTo, proposeTreatyTo } from '../src/core/embassy';
import { chooseStart, createGame } from '../src/core/game';
import { ensureBuilding } from '../src/core/management';
import { breakTreaty, powerRatio, regentLord, treatyCheck, treatyTick } from '../src/core/marriage';
import {
  awardMerit,
  ensurePolitics,
  POLITICS_RULES,
  proposeAppointment,
  purgeLord,
  resolveAppointment,
  taxMultiplier,
  type LordState,
} from '../src/core/politics';
import { arrangeMarriage, suppressLord } from '../src/core/rebellion';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { diplomacyUi, diplomacyWindowModel, resetDiplomacyUi } from '../src/ui-v2/diplomacy-window';
import { politicsWindowModel } from '../src/ui-v2/politics-window';
import type { GameState } from '../src/core/types';

const T = POLITICS_RULES.treaties;
const G = POLITICS_RULES.regent;
const TURN = specs.diplomacy.game.turnMinutes;

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army = [];
  state.reserve = [];
  state.holdings = [];
  ensureBuilding(state, 'embassy').level = specs.diplomacy.embassy.treatyLevel;
  state.resources.coin = 1000;
  return state;
}

const ai = (s: GameState) => s.factions.find((f) => f.kind === 'ai' && !f.eliminatedAt)!;
const rel = (s: GameState, id: string) => ensureDiplomacy(s).relations[id];

function makeAlly(state: GameState, id: string): void {
  state.diplomacy = adjustRelation(ensureDiplomacy(state), id, 80);
  expect(proposeAllianceTo(state, id).ok).toBe(true);
}

function addHero(state: GameState, id: string): void {
  state.heroes.push({ id, level: 1, acquiredAt: 0, grade: 0, redraws: 0, draws: 0, talents: [] });
}

function appoint(state: GameState, heroId: string, opts: { troops?: number; loyalty?: number; factionId?: LordState['factionId'] } = {}): LordState {
  addHero(state, heroId);
  ensurePolitics(state);
  const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
  const tile = state.tiles
    .filter((t) => t.owner === null && t.terrain !== 'water')
    .sort((a, b) => Math.abs(a.x - cap.x) + Math.abs(a.y - cap.y) - (Math.abs(b.x - cap.x) + Math.abs(b.y - cap.y)) || a.index - b.index)[0];
  tile.owner = state.playerId;
  state.holdings.push({ index: tile.index, buildings: [], garrison: opts.troops ? [{ soldierId: 'long_spear', level: 1, count: opts.troops }] : [] });
  awardMerit(state, [heroId], 'enemyCapital');
  expect(proposeAppointment(state, tile.index).ok).toBe(true);
  resolveAppointment(state, 'accept');
  const lord = state.politics!.lords.find((l) => l.heroId === heroId)!;
  if (opts.loyalty !== undefined) lord.loyalty = opts.loyalty;
  if (opts.factionId) lord.factionId = opts.factionId;
  return lord;
}

function nextTurns(state: GameState, n: number): void {
  if (state.politics?.treatyTurn === undefined) treatyTick(state);
  for (let i = 0; i < n; i += 1) {
    state.clockMinutes += TURN;
    treatyTick(state);
  }
}

describe('외부 혼인 동맹', () => {
  it('조건: 우호도 60 · 신뢰 65 · 오명 0 · 엽전 300 (외교 코어 동맹·신의 조건 위에)', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    s.diplomacy = adjustTrust(ensureDiplomacy(s), id, -(rel(s, id).trust - 62));
    expect(proposeTreatyTo(s, id, 'marriage')).toMatchObject({ ok: false, reason: `신뢰 ${T.marriage.minTrust} 이상이어야 합니다` });
    s.diplomacy = adjustTrust(ensureDiplomacy(s), id, 10);
    s.resources.coin = 100;
    expect(proposeTreatyTo(s, id, 'marriage')).toMatchObject({ ok: false, reason: `엽전 ${T.marriage.coin}이 필요합니다` });
    s.resources.coin = 1000;
    s.diplomacy = { ...ensureDiplomacy(s), disgraceTurns: 3 };
    expect(treatyCheck(s, id, 'marriage').ok).toBe(false);
    s.diplomacy = { ...ensureDiplomacy(s), disgraceTurns: 0 };
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    expect(rel(s, id).treaty).toEqual({ kind: 'marriage' });
  });

  it('효과: 엽전 −300, 왕권 +8, 보수파(충신파) 영주 충성 −5, 세수 +10%, 매 턴 우호도 +2', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    const loyal = appoint(s, 'hero_001', { loyalty: 70, factionId: 'loyalist' });
    const reform = appoint(s, 'hero_002', { loyalty: 70, factionId: 'reformer' });
    const tax = taxMultiplier(s);
    const authority = s.politics!.authority;
    const coin = s.resources.coin;
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    expect(s.resources.coin).toBe(coin - T.marriage.coin);
    expect(s.politics!.authority).toBe(Math.min(100, authority + T.marriage.authority));
    expect(loyal.loyalty).toBe(70 + T.marriage.conservativeLoyalty);
    expect(loyal.memories).toContain('foreignMarriage');
    expect(reform.loyalty).toBe(70);
    expect(taxMultiplier(s)).toBeCloseTo(tax * (1 + T.marriage.taxPct / 100), 6);
    s.diplomacy = adjustRelation(ensureDiplomacy(s), id, -20);
    const before = rel(s, id).relation;
    nextTurns(s, 3);
    expect(rel(s, id).relation).toBe(before + 3 * T.marriage.relationPerTurn);
  });

  it('파혼([조약 파기]): 신뢰 −35, 모든 세력 우호도 −15, 오명 20턴, 왕권 −10, 보수파 충성 −5 — 동맹은 남는다', () => {
    const s = started();
    const [a, b] = s.factions.filter((f) => f.kind === 'ai');
    makeAlly(s, a.id);
    expect(proposeTreatyTo(s, a.id, 'marriage').ok).toBe(true);
    const loyal = appoint(s, 'hero_001', { loyalty: 70, factionId: 'loyalist' });
    const trust = rel(s, a.id).trust;
    const relB = rel(s, b.id).relation;
    const authority = s.politics!.authority;
    expect(breakTreaty(s, a.id).ok).toBe(true);
    expect(rel(s, a.id).treaty).toBeNull();
    expect(rel(s, a.id).allied).toBe(true);
    expect(rel(s, a.id).trust).toBe(trust + T.marriage.break.trust);
    expect(rel(s, b.id).relation).toBe(relB + T.marriage.break.allRelation);
    expect(ensureDiplomacy(s).disgraceTurns).toBe(T.marriage.break.disgraceTurns);
    expect(s.politics!.authority).toBe(authority + T.marriage.break.authority);
    expect(loyal.loyalty).toBe(70 + T.marriage.break.conservativeLoyalty);
    expect(breakTreaty(s, a.id).ok).toBe(false);
  });

  it('동맹을 파기하면 혼인도 끝나 같은 파혼 대가를 치른다', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    const authority = s.politics!.authority;
    expect(dissolveAllianceWith(s, id).ok).toBe(true);
    expect(rel(s, id).allied).toBe(false);
    expect(ensureDiplomacy(s).disgraceTurns).toBe(T.marriage.break.disgraceTurns);
    expect(s.politics!.authority).toBe(authority + T.marriage.break.authority);
  });

  it('혼인 상대를 공격하면 배신(외교 코어) + 파혼의 왕권·보수파 대가', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    const authority = s.politics!.authority;
    onPlayerAttackFaction(s, id);
    expect(rel(s, id).treaty).toBeNull();
    expect(s.politics!.authority).toBe(authority + T.marriage.break.authority);
    expect(ensureDiplomacy(s).betrayalCount).toBe(1);
  });
});

describe('외부 인질 동맹', () => {
  it('조건: 우호도 40 이상 또는 전력비 1.5배 이상, 오명 0', () => {
    const s = started();
    const f = ai(s);
    makeAlly(s, f.id);
    // 동맹(우호도 60+)이면 우호도 조건은 이미 넘는다 → 전력비 판정은 우호도가 모자랄 때만
    expect(treatyCheck(s, f.id, 'hostage').ok).toBe(true);
    s.diplomacy = { ...ensureDiplomacy(s), relations: { ...ensureDiplomacy(s).relations, [f.id]: { ...rel(s, f.id), relation: 30 } } };
    f.troops = 100;
    s.reserve = [];
    expect(powerRatio(s, f.id)).toBeLessThan(T.hostage.minPowerRatio);
    expect(treatyCheck(s, f.id, 'hostage')).toMatchObject({ ok: false });
    s.army = [{ id: 'sq1', soldierId: 'long_spear', level: 1, count: 160, heroId: null, at: null } as never];
    expect(powerRatio(s, f.id)).toBeGreaterThanOrEqual(T.hostage.minPowerRatio);
    expect(treatyCheck(s, f.id, 'hostage').ok).toBe(true);
  });

  it('매 턴 공물: 엽전 20 · 식량 40 (인질 조약마다)', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'hostage', 'branch').ok).toBe(true);
    s.resources.food = 0;
    const coin = s.resources.coin;
    nextTurns(s, 2);
    expect(s.resources.coin).toBe(coin + 2 * T.hostage.tributeCoin);
    expect(s.resources.food).toBe(2 * T.hostage.tributeFood);
  });

  it('방계 인질 조약 파기: 신뢰 −30 (원한 없음)', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'hostage', 'branch').ok).toBe(true);
    const trust = rel(s, id).trust;
    expect(breakTreaty(s, id).ok).toBe(true);
    expect(rel(s, id).trust).toBe(trust + T.hostage.break.trust);
    expect(s.politics?.grudges ?? []).not.toContain(id);
    expect(treatyCheck(s, id, 'hostage').ok).toBe(true);
  });

  it('적장자 인질 조약 파기: 신뢰 −30 + 영구 원한(우호도 −60, 다시는 혼인·인질 불가)', () => {
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'hostage', 'heir').ok).toBe(true);
    const relation = rel(s, id).relation;
    expect(breakTreaty(s, id).ok).toBe(true);
    expect(rel(s, id).relation).toBe(Math.max(-100, relation + T.hostage.break.heirGrudge));
    expect(s.politics!.grudges).toContain(id);
    expect(treatyCheck(s, id, 'marriage')).toMatchObject({ ok: false, reason: '인질을 해친 원한이 남아 있습니다' });
  });
});

describe('외척 → 권신(섭정)', () => {
  function withRegent() {
    const s = started();
    const a = appoint(s, 'hero_001', { troops: 40, loyalty: 60, factionId: 'reformer' });
    const b = appoint(s, 'hero_002', { troops: 80, loyalty: 60, factionId: 'loyalist' });
    expect(arrangeMarriage(s, a.id).ok).toBe(true);
    expect(arrangeMarriage(s, b.id).ok).toBe(true);
    expect(s.politics!.internalMarriages).toBe(2);
    s.politics!.authority = G.authorityBelow - 1;
    nextTurns(s, 1);
    return { s, a, b };
  }

  it('내부 정략혼 2회 이상 · 왕권 40 미만이면 가장 강한 외척이 권신이 된다', () => {
    const { s, b } = withRegent();
    expect(regentLord(s)).toBe(b);
    expect(b.memories).toContain('regent');
  });

  it('정략혼 1회뿐이거나 왕권 40 이상이면 권신이 없다', () => {
    const s = started();
    const a = appoint(s, 'hero_001', { troops: 60, loyalty: 60 });
    expect(arrangeMarriage(s, a.id).ok).toBe(true);
    s.politics!.authority = 20;
    nextTurns(s, 2);
    expect(regentLord(s)).toBeNull();
  });

  it('조세 간섭(세수 −10%) · 인사권 간섭(새 영주는 권신 파벌) · 숙청·토벌 불가', () => {
    const { s, b } = withRegent();
    const tax = taxMultiplier(s);
    s.politics!.regent = null;
    expect(taxMultiplier(s)).toBeCloseTo(tax / (1 - G.taxPct / 100), 6);
    s.politics!.regent = { lordId: b.id, since: 0 };
    // 신하는 충신파였지만 권신(보수 충신파 b)의 파벌로 — b 를 개혁파로 바꿔 간섭을 확인한다
    b.factionId = 'reformer';
    const c = appoint(s, 'hero_003', { loyalty: 60 });
    expect(c.factionId).toBe('reformer');
    expect(purgeLord(s, b.id)).toMatchObject({ ok: false });
    expect(suppressLord(s, b.id)).toMatchObject({ ok: false });
  });

  it('왕권 60 이상이 되면 권신이 물러난다', () => {
    const { s } = withRegent();
    s.politics!.authority = G.dismissAtAuthority;
    nextTurns(s, 1);
    expect(regentLord(s)).toBeNull();
  });
});

describe('창 모델', () => {
  it('외교 창: 4단계 조건 미달 이유, 조약이 있으면 [조약 파기] → 확인 팝업(대가 안내)', () => {
    const skin = getSkin('default');
    const s = started();
    const id = ai(s).id;
    makeAlly(s, id);
    resetDiplomacyUi();
    diplomacyUi.selected = id;
    s.resources.coin = 0;
    let m = diplomacyWindowModel(skin, s);
    expect(m.detail!.treaties.find((a) => a.id === 'marriage')).toMatchObject({ ok: false, reason: `엽전 ${T.marriage.coin}이 필요합니다` });
    s.resources.coin = 1000;
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    m = diplomacyWindowModel(skin, s);
    const brk = m.detail!.treaties.find((a) => a.id === 'break')!;
    expect(brk).toMatchObject({ ok: true, action: `dip:break:${id}` });
    diplomacyUi.confirm = id;
    diplomacyUi.confirmKind = 'break';
    m = diplomacyWindowModel(skin, s);
    expect(m.confirm).toMatchObject({ yesAction: `dip:break-yes:${id}` });
    expect(m.confirm!.text).toContain('오명');
    resetDiplomacyUi();
  });

  it('정치 창: 권신 줄 · 권신 숙청 버튼 잠김 · 외부 혼인 세수', () => {
    const skin = getSkin('default');
    const s = started();
    const a = appoint(s, 'hero_001', { troops: 60, loyalty: 60 });
    const b = appoint(s, 'hero_002', { troops: 40, loyalty: 60 });
    arrangeMarriage(s, a.id);
    arrangeMarriage(s, b.id);
    s.politics!.authority = 30;
    nextTurns(s, 1);
    const id = ai(s).id;
    makeAlly(s, id);
    expect(proposeTreatyTo(s, id, 'marriage').ok).toBe(true);
    const m = politicsWindowModel(skin, s);
    expect(m.regent?.name).toBeTruthy();
    const regentRow = m.lords.find((l) => l.regent)!;
    expect(regentRow.actions.find((x) => x.id === 'purge')).toMatchObject({ disabled: true });
    expect(m.marriages).toBe(1);
    expect(m.treatyTaxPct).toBeCloseTo(((1 + T.marriage.taxPct / 100) * (1 - G.taxPct / 100) - 1) * 100, 1);
  });
});
