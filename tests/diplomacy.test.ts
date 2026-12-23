import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { createGame } from '../src/core/game';
import { ensureBuilding } from '../src/core/management';
import { governancePool, policyRequirements } from '../src/core/governance';
import {
  DIPLOMACY_RULES as R,
  adjustAiRelation,
  adjustRelation,
  adjustTrust,
  allianceThreshold,
  allyMarchSpeedMul,
  applyCoalition,
  assignPersonality,
  betrayalMultiplier,
  canMarchThrough,
  canRequestJointAttack,
  checkCoalitionThreat,
  checkSoleVictory,
  createDiplomacyState,
  diplomacyPolicyModifiers,
  diplomaticStatus,
  enterFinalRivalry,
  formAiAlliance,
  getAiRelation,
  getJointAttackAcceptChance,
  getReinforcementChance,
  isAttackForbidden,
  maxPlayerAlliances,
  nonAggressionThreshold,
  onPlayerAttack,
  playerAllies,
  processRumors,
  proposeAlliance,
  proposeNonAggression,
  proposeTreaty,
  relationStage,
  sendGift,
  tickDiplomacyTurn,
  trustRecoveryAt,
  type DiplomacyModifiers,
  type DiplomacyState,
  type Personality,
} from '../src/core/diplomacy';

const P = 'player';

function mk(personalities: Record<string, Personality> = {}, ids = ['a', 'b', 'c', 'd', 'e']): DiplomacyState {
  return createDiplomacyState(
    P,
    [{ id: P }, ...ids.map((id) => ({ id, personality: personalities[id] ?? 'moderate' }))],
  );
}

function ally(state: DiplomacyState, id: string): DiplomacyState {
  const s = adjustRelation(state, id, 70);
  const r = proposeAlliance(s, id);
  expect(r.accepted).toBe(true);
  return r.state;
}

describe('초기값·관계 단계', () => {
  it('초기 우호도 0, 신뢰 70, 플레이어는 relations 에 없다', () => {
    const s = mk();
    expect(s.relations.a.relation).toBe(0);
    expect(s.relations.a.trust).toBe(70);
    expect(s.relations[P]).toBeUndefined();
    expect(s.betrayalCount).toBe(0);
  });

  it('임계값: -30 적대 / -29~29 중립 / 30 불가침 / 60 동맹', () => {
    expect(relationStage(-100)).toBe('hostile');
    expect(relationStage(-30)).toBe('hostile');
    expect(relationStage(-29)).toBe('neutral');
    expect(relationStage(0)).toBe('neutral');
    expect(relationStage(29)).toBe('neutral');
    expect(relationStage(30)).toBe('non_aggression');
    expect(relationStage(59)).toBe('non_aggression');
    expect(relationStage(60)).toBe('alliance');
    expect(relationStage(100)).toBe('alliance');
  });

  it('우호도는 -100~100 으로 고정된다', () => {
    let s = adjustRelation(mk(), 'a', 500);
    expect(s.relations.a.relation).toBe(100);
    s = adjustRelation(s, 'a', -1000);
    expect(s.relations.a.relation).toBe(-100);
  });

  it('우호도 60 이상이어도 정식 동맹 전엔 실제 상태가 불가침', () => {
    const s = adjustRelation(mk(), 'a', 65);
    expect(diplomaticStatus(s.relations.a)).toBe('non_aggression');
    expect(diplomaticStatus(ally(mk(), 'a').relations.a)).toBe('alliance');
  });

  it('성격 배정은 결정론적', () => {
    expect(assignPersonality('lord-7', 42)).toBe(assignPersonality('lord-7', 42));
    const s1 = createDiplomacyState(P, [{ id: 'x' }, { id: 'y' }], 'seed');
    const s2 = createDiplomacyState(P, [{ id: 'x' }, { id: 'y' }], 'seed');
    expect(s1).toEqual(s2);
  });

  it('입력 state 를 바꾸지 않는다', () => {
    const s = mk();
    const snap = JSON.stringify(s);
    adjustRelation(s, 'a', 10);
    sendGift(s, 'a', 'food', 'd1');
    onPlayerAttack(s, 'a', { now: 0, turn: 0 });
    expect(JSON.stringify(s)).toBe(snap);
  });
});

describe('선물', () => {
  it('세력마다 하루 1회만 효과', () => {
    const s = mk();
    const g1 = sendGift(s, 'a', 'food', 'day-1');
    expect(g1.effective).toBe(true);
    expect(g1.gained).toBe(R.giftRelationGain);
    expect(g1.cost).toBe(Math.ceil(R.giftCost * specs.territory.production.costScale));
    const g2 = sendGift(g1.state, 'a', 'wood', 'day-1');
    expect(g2.effective).toBe(false);
    expect(g2.gained).toBe(0);
    expect(g2.state.relations.a.relation).toBe(R.giftRelationGain);
    // 다른 세력은 같은 날에도 가능
    const g3 = sendGift(g2.state, 'b', 'stone', 'day-1');
    expect(g3.effective).toBe(true);
    // 다음 날엔 다시 가능
    const g4 = sendGift(g3.state, 'a', 'stone', 'day-2');
    expect(g4.effective).toBe(true);
    expect(g4.state.relations.a.relation).toBe(R.giftRelationGain * 2);
  });

  it('교역형(merchant) 은 보너스', () => {
    const s = mk({ a: 'merchant' });
    expect(sendGift(s, 'a', 'food', 'd').gained).toBeGreaterThan(sendGift(s, 'b', 'food', 'd').gained);
  });

  it('없는 세력에는 효과 없음', () => {
    expect(sendGift(mk(), 'zzz', 'food', 'd').effective).toBe(false);
  });
});

describe('제안 거절 임계값', () => {
  it('불가침: 우호도 30·신뢰 20 이상, 24시간 상호 공격 금지', () => {
    let s = adjustRelation(mk(), 'a', 29);
    expect(proposeNonAggression(s, 'a', 0)).toMatchObject({ accepted: false, reason: 'relation_too_low' });
    s = adjustRelation(s, 'a', 1);
    const ok = proposeNonAggression(s, 'a', 100);
    expect(ok.accepted).toBe(true);
    const rel = ok.state.relations.a;
    expect(isAttackForbidden(rel, 100)).toBe(true);
    expect(isAttackForbidden(rel, 100 + 24 * 60 - 1)).toBe(true);
    expect(isAttackForbidden(rel, 100 + 24 * 60)).toBe(false);

    const low = adjustTrust(s, 'a', -51); // 19
    expect(proposeNonAggression(low, 'a', 0)).toMatchObject({ accepted: false, reason: 'trust_too_low' });
    expect(proposeNonAggression(adjustTrust(s, 'a', -50), 'a', 0).accepted).toBe(true); // 20
  });

  it('동맹: 우호도 60·신뢰 40 이상', () => {
    let s = adjustRelation(mk(), 'a', 59);
    expect(proposeAlliance(s, 'a')).toMatchObject({ accepted: false, reason: 'relation_too_low' });
    s = adjustRelation(s, 'a', 1);
    expect(proposeAlliance(adjustTrust(s, 'a', -31), 'a')).toMatchObject({
      accepted: false,
      reason: 'trust_too_low',
    });
    expect(proposeAlliance(adjustTrust(s, 'a', -30), 'a').accepted).toBe(true);
  });

  it('동맹은 최대 3곳', () => {
    let s = mk();
    for (const id of ['a', 'b', 'c']) s = ally(s, id);
    expect(playerAllies(s)).toEqual(['a', 'b', 'c']);
    const d = proposeAlliance(adjustRelation(s, 'd', 80), 'd');
    expect(d).toMatchObject({ accepted: false, reason: 'alliance_limit' });
    expect(proposeAlliance(s, 'a')).toMatchObject({ accepted: false, reason: 'already' });
  });

  it('혼인·인질: 동맹 위에서만, 신뢰 60 이상', () => {
    const plain = adjustRelation(mk(), 'a', 80);
    expect(proposeTreaty(plain, 'a', 'marriage')).toMatchObject({ accepted: false, reason: 'not_allied' });
    const s = ally(mk(), 'a');
    expect(proposeTreaty(adjustTrust(s, 'a', -11), 'a', 'marriage')).toMatchObject({
      accepted: false,
      reason: 'trust_too_low',
    });
    const m = proposeTreaty(adjustTrust(s, 'a', -10), 'a', 'hostage', 'heir');
    expect(m.accepted).toBe(true);
    expect(m.state.relations.a.treaty).toEqual({ kind: 'hostage', hostageRank: 'heir' });
    expect(proposeTreaty(m.state, 'a', 'marriage')).toMatchObject({ accepted: false, reason: 'already' });
  });

  it('우호도가 60 아래로 떨어지면 동맹·조약이 풀린다', () => {
    let s = ally(mk(), 'a');
    s = proposeTreaty(s, 'a', 'marriage').state;
    s = adjustRelation(s, 'a', -20);
    expect(s.relations.a.allied).toBe(false);
    expect(s.relations.a.treaty).toBeNull();
  });
});

describe('공격·공동 적', () => {
  it('대상 대폭 하락, 대상의 동맹 하락, 공동 적 상승, 무관 세력 변화 없음', () => {
    let s = mk();
    s = adjustAiRelation(s, 'b', 'a', 70);
    s = formAiAlliance(s, 'a', 'b').state;
    s = adjustAiRelation(s, 'c', 'a', -50); // c 는 a 와 적대
    const r = onPlayerAttack(s, 'a', { now: 0, turn: 0 });
    expect(r.treatyBroken).toBe(false);
    expect(r.state.relations.a.relation).toBe(-R.attackTargetDrop);
    expect(r.state.relations.b.relation).toBe(-R.attackAllyDrop);
    expect(r.state.relations.c.relation).toBe(R.jointEnemyGain);
    expect(r.state.relations.d.relation).toBe(0);
    expect(r.state.betrayalCount).toBe(0);
    expect(r.state.rumorQueue).toHaveLength(0);
  });
});

describe('배신·명분', () => {
  it('배신 누적 배율 min(2.5, 1 + 0.5*(n-1))', () => {
    expect(betrayalMultiplier(0)).toBe(1);
    expect(betrayalMultiplier(1)).toBe(1);
    expect(betrayalMultiplier(2)).toBe(1.5);
    expect(betrayalMultiplier(3)).toBe(2);
    expect(betrayalMultiplier(4)).toBe(2.5);
    expect(betrayalMultiplier(10)).toBe(2.5);
  });

  it('동맹 무명분 점령: 배신 +1, 조약 파기, 신뢰 -40, 오명', () => {
    let s = ally(mk(), 'a');
    s = proposeTreaty(s, 'a', 'marriage').state;
    const r = onPlayerAttack(s, 'a', { now: 0, turn: 0 });
    expect(r.treatyBroken).toBe(true);
    expect(r.penaltyMul).toBe(1);
    expect(r.state.betrayalCount).toBe(1);
    expect(r.state.relations.a.allied).toBe(false);
    expect(r.state.relations.a.treaty).toBeNull();
    expect(r.state.relations.a.trust).toBe(70 - R.betrayalTrustLoss);
    expect(r.state.disgraceTurns).toBe(R.betrayalDisgraceTurns);
  });

  it('정당 명분이면 패널티 ×0.3, 배신 횟수는 늘지 않는다', () => {
    const s = ally(mk(), 'a');
    const none = onPlayerAttack(s, 'a', { now: 0, turn: 0, casusBelli: false });
    const just = onPlayerAttack(s, 'a', { now: 0, turn: 0, casusBelli: true });
    expect(just.penaltyMul).toBeCloseTo(0.3);
    expect(just.penaltyMul).toBeLessThanOrEqual(0.3);
    expect(just.state.betrayalCount).toBe(0);
    expect(70 - just.state.relations.a.trust).toBe(Math.round(R.betrayalTrustLoss * 0.3));
    expect(just.state.relations.a.trust).toBeGreaterThan(none.state.relations.a.trust);
    expect(just.state.disgraceTurns).toBeLessThan(none.state.disgraceTurns);
  });

  it('불가침 기간 중 공격도 위반, 기간이 지나면 위반 아님', () => {
    let s = adjustRelation(mk(), 'a', 35);
    s = proposeNonAggression(s, 'a', 0).state;
    expect(onPlayerAttack(s, 'a', { now: 10, turn: 0 }).treatyBroken).toBe(true);
    expect(onPlayerAttack(s, 'a', { now: 24 * 60, turn: 0 }).treatyBroken).toBe(false);
  });

  it('배신이 쌓이면 패널티 배율이 커진다', () => {
    let s = mk();
    const muls: number[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      s = ally(s, id);
      const r = onPlayerAttack(s, id, { now: 0, turn: 0 });
      muls.push(r.penaltyMul);
      s = { ...r.state, rumorQueue: [] };
    }
    expect(muls).toEqual([1, 1.5, 2, 2.5, 2.5]);
    expect(s.betrayalCount).toBe(5);
  });

  it('소문: 인접 1턴 → 동맹국 2턴 → 먼 세력 3턴', () => {
    let s = ally(mk(), 'a');
    s = ally(s, 'c');
    const r = onPlayerAttack(s, 'a', { now: 0, turn: 10, neighbors: ['b'] });
    const delay = Object.fromEntries(r.state.rumorQueue.map((q) => [q.factionId, q.deliverTurn - 10]));
    expect(delay).toEqual({ b: 1, c: 2, d: 3, e: 3 });

    let t = processRumors(r.state, 10);
    expect(t.relations.b.trust).toBe(70);
    t = processRumors(t, 11);
    expect(t.relations.b.trust).toBe(70 - R.rumorTrustLoss);
    expect(t.relations.c.trust).toBe(70);
    t = processRumors(t, 12);
    expect(t.relations.c.trust).toBe(70 - R.rumorTrustLoss);
    expect(t.relations.d.trust).toBe(70);
    t = processRumors(t, 13);
    expect(t.relations.d.trust).toBe(70 - R.rumorTrustLoss);
    expect(t.rumorQueue).toHaveLength(0);
  });

  it('오명 중엔 신뢰가 회복되지 않고, 끝나면 초기값까지 회복', () => {
    let s = ally(mk(), 'a');
    s = { ...onPlayerAttack(s, 'a', { now: 0, turn: 0 }).state, rumorQueue: [] };
    const trust0 = s.relations.a.trust;
    for (let i = 0; i < R.betrayalDisgraceTurns; i++) s = tickDiplomacyTurn(s, i);
    expect(s.disgraceTurns).toBe(0);
    expect(s.relations.a.trust).toBe(trust0);
    s = tickDiplomacyTurn(s, 99);
    expect(s.relations.a.trust).toBe(trust0 + 1);
    for (let i = 0; i < 200; i++) s = tickDiplomacyTurn(s, 100 + i);
    expect(s.relations.a.trust).toBe(R.trustInitial);
  });
});

describe('동맹 혜택', () => {
  it('행군 통과·공동 공격·지원군 확률', () => {
    let s = mk({ e: 'treacherous' });
    expect(canMarchThrough(s.relations.a)).toBe(false);
    expect(getReinforcementChance(s.relations.a)).toBe(0);
    s = ally(s, 'a');
    s = adjustAiRelation(s, 'a', 'b', 70);
    s = formAiAlliance(s, 'a', 'b').state;
    const a = s.relations.a;
    expect(canMarchThrough(a)).toBe(true);
    expect(canRequestJointAttack(a, 'c', s)).toBe(true);
    expect(canRequestJointAttack(a, 'a', s)).toBe(false);
    expect(canRequestJointAttack(a, 'b', s)).toBe(false); // a 의 동맹
    expect(canRequestJointAttack(s.relations.c, 'd', s)).toBe(false); // 동맹 아님

    const base = getReinforcementChance(a);
    expect(base).toBeGreaterThan(0);
    expect(base).toBeLessThanOrEqual(R.reinforceCap);
    const married = proposeTreaty(s, 'a', 'marriage').state.relations.a;
    const heir = proposeTreaty(s, 'a', 'hostage', 'heir').state.relations.a;
    const branch = proposeTreaty(s, 'a', 'hostage', 'branch').state.relations.a;
    expect(getReinforcementChance(heir)).toBeGreaterThan(getReinforcementChance(branch));
    expect(getReinforcementChance(branch)).toBeGreaterThan(base);
    expect(getReinforcementChance(married)).toBeGreaterThan(base);
    expect(getReinforcementChance(a, true)).toBeCloseTo(base * R.reinforceFinalRivalryMul);
    const traitor = ally(s, 'e').relations.e;
    expect(getReinforcementChance(traitor)).toBeLessThan(base);
  });
});

describe('AI ↔ AI', () => {
  it('AI 동맹은 우호도 60 이상, 세력당 3곳, 하락 시 해제', () => {
    let s = mk({}, ['a', 'b', 'c', 'd', 'e']);
    expect(formAiAlliance(s, 'a', 'b')).toMatchObject({ accepted: false, reason: 'relation_too_low' });
    for (const id of ['b', 'c', 'd', 'e']) s = adjustAiRelation(s, 'a', id, 60);
    for (const id of ['b', 'c', 'd']) s = formAiAlliance(s, 'a', id).state;
    expect(s.aiAlliances.a).toEqual(['b', 'c', 'd']);
    expect(s.aiAlliances.b).toEqual(['a']);
    expect(formAiAlliance(s, 'a', 'e')).toMatchObject({ accepted: false, reason: 'alliance_limit' });
    s = adjustAiRelation(s, 'b', 'a', -1);
    expect(getAiRelation(s, 'a', 'b')).toBe(59);
    expect(s.aiAlliances.a).toEqual(['c', 'd']);
    expect(s.aiAlliances.b).toEqual([]);
  });

  it('대세력 견제 연합: 1위 30%↑ & 2위의 1.5배↑', () => {
    let s = mk();
    s = adjustAiRelation(s, 'a', 'b', 70);
    s = formAiAlliance(s, 'a', 'b').state;
    const none = checkCoalitionThreat(s, { a: 20, b: 20, c: 20, d: 20, e: 20 });
    expect(none.threatened).toBe(false);
    const t = checkCoalitionThreat(s, { a: 50, b: 10, c: 10, d: 10, e: 10, [P]: 10 });
    expect(t.threatened).toBe(true);
    expect(t.leaderId).toBe('a');
    expect(t.members).toEqual(['c', 'd', 'e', P]);
    const applied = applyCoalition(s, t, 5);
    expect(getAiRelation(applied, 'c', 'a')).toBe(-R.coalitionHostility);
    expect(applied.relations.a.relation).toBe(-R.coalitionHostility); // 플레이어도 가담
    expect(applied.coalition).toEqual({ leaderId: 'a', members: ['c', 'd', 'e', P], formedTurn: 5 });
  });

  it('플레이어가 대세력이면 플레이어 동맹은 빠지고 나머지가 등을 돌린다', () => {
    const s = ally(mk(), 'a');
    const t = checkCoalitionThreat(s, { [P]: 60, a: 10, b: 10, c: 10, d: 5 });
    expect(t.leaderId).toBe(P);
    expect(t.members).toEqual(['b', 'c', 'd']);
    const applied = applyCoalition(s, t, 0);
    expect(applied.relations.b.relation).toBe(-R.coalitionHostility);
    expect(applied.relations.a.relation).toBe(s.relations.a.relation);
    // 최후 경쟁 중엔 동맹도 견제에 가담
    const fr = checkCoalitionThreat(enterFinalRivalry(s), { [P]: 60, a: 10, b: 10, c: 10, d: 5 });
    expect(fr.members).toContain('a');
  });
});

describe('단독 승리', () => {
  it('다른 생존 세력이 하나도 없어야 승리', () => {
    const r = checkSoleVictory(
      [
        { id: P, alive: true },
        { id: 'a', alive: false },
        { id: 'b', alive: false },
      ],
      P,
    );
    expect(r).toEqual({ victory: true, isFinalRivalry: false, survivors: [] });
  });

  it('동맹만 남아도 승리 아님 → 최후 경쟁', () => {
    const r = checkSoleVictory(
      [
        { id: P, alive: true },
        { id: 'a', alive: true, allied: true },
        { id: 'b', alive: false },
      ],
      P,
    );
    expect(r.victory).toBe(false);
    expect(r.isFinalRivalry).toBe(true);
    expect(r.survivors).toEqual(['a']);
  });

  it('동맹이 아닌 세력이 남으면 최후 경쟁도 아님 (diplomacy 로 동맹 판정)', () => {
    const s = ally(mk(), 'a');
    const factions = [
      { id: P, alive: true },
      { id: 'a', alive: true },
      { id: 'b', alive: true },
    ];
    expect(checkSoleVictory(factions, P, s)).toMatchObject({ victory: false, isFinalRivalry: false });
    expect(checkSoleVictory(factions.slice(0, 2), P, s)).toMatchObject({ victory: false, isFinalRivalry: true });
  });

  it('플레이어가 죽었으면 승리 아님', () => {
    expect(checkSoleVictory([{ id: P, alive: false }], P).victory).toBe(false);
  });

  it('최후 경쟁 진입: 플래그 + 동맹 신뢰 하락(1회)', () => {
    const s = ally(ally(mk(), 'a'), 'b');
    const f = enterFinalRivalry(s);
    expect(f.finalRivalry).toBe(true);
    expect(f.relations.a.trust).toBe(70 - R.finalRivalryTrustLoss);
    expect(f.relations.c.trust).toBe(70);
    expect(enterFinalRivalry(f)).toBe(f);
  });
});

describe('규모', () => {
  it('세력 96개: 배신·소문·연합 판정 200턴이 빠르게 끝난다', () => {
    const ids = Array.from({ length: 95 }, (_, i) => `lord-${i}`);
    let s = createDiplomacyState(P, [{ id: P }, ...ids.map((id) => ({ id }))], 7);
    for (let i = 0; i < ids.length; i++) s = adjustAiRelation(s, ids[i], ids[(i + 1) % ids.length], 65);
    const powers: Record<string, number> = { [P]: 10 };
    ids.forEach((id, i) => (powers[id] = 1 + (i % 7)));
    const t0 = performance.now();
    for (let turn = 0; turn < 200; turn++) {
      const id = ids[turn % ids.length];
      s = adjustRelation(s, id, 70);
      const al = proposeAlliance(s, id);
      s = al.state;
      s = onPlayerAttack(s, id, { now: turn, turn, neighbors: ids.slice(0, 4) }).state;
      s = tickDiplomacyTurn(s, turn);
      s = applyCoalition(s, checkCoalitionThreat(s, powers), turn);
      s = sendGift(s, ids[(turn * 3) % ids.length], 'food', `d${turn}`).state;
    }
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    expect(s.rumorQueue.every((r) => r.deliverTurn >= 200)).toBe(true);
  });
});

describe('외교 정책 3종 (policy_052~054)', () => {
  const withMods = (s: DiplomacyState, ids: string[]): DiplomacyState => ({
    ...s,
    modifiers: diplomacyPolicyModifiers(ids),
  });

  it('스펙: 3종이 kind=diplomacy 로 등록되고 조건 건물은 대사관(예조) Lv.1', () => {
    for (const id of ['policy_052', 'policy_053', 'policy_054']) {
      const def = specs.policies.policies.find((p) => p.id === id);
      expect(def?.provenance).toBe('design');
      expect(specs.policyEffects.effects[id].kind).toBe('diplomacy');
      expect(policyRequirements(def!)).toEqual([{ buildingId: 'embassy', name: '대사관', level: 1 }]);
    }
    expect(diplomacyPolicyModifiers(['policy_052', 'policy_053', 'policy_054'])).toEqual({
      giftGainPct: 50,
      thresholdShift: -10,
      trustRecoveryMul: 1.5,
      extraAllianceSlots: 1,
      jointAttackAcceptPct: 25,
      reinforcePct: 20,
      casusBelliReductionPct: 50,
      allyMarchSpeedPct: 20,
      rumorAccelerationTurns: 1,
    });
    // 외교와 무관한 정책·중복은 무시
    expect(diplomacyPolicyModifiers(['policy_001', 'policy_052', 'policy_052'])).toEqual({
      giftGainPct: 50,
      thresholdShift: -10,
      trustRecoveryMul: 1.5,
    });
  });

  it('예조(대사관)가 없으면 내정 후보에 안 나오고, 지으면 나온다', () => {
    const game = createGame('normal', 7);
    const ids = ['policy_052', 'policy_053', 'policy_054'];
    expect(governancePool(game).filter((id) => ids.includes(id))).toEqual([]);
    ensureBuilding(game, 'embassy').level = 1;
    expect(governancePool(game).filter((id) => ids.includes(id))).toEqual(ids);
  });

  it('교린 외교: 선물 +50%', () => {
    const base = mk({ a: 'moderate', b: 'merchant' });
    const s = withMods(base, ['policy_052']);
    expect(sendGift(s, 'a', 'food', 'd').gained).toBe(Math.round(R.giftRelationGain * 1.5));
    expect(sendGift(s, 'b', 'food', 'd').gained).toBe(Math.round(R.giftRelationGain * 1.5 * 1.5));
    expect(sendGift(s, 'a', 'food', 'd').gained).toBeGreaterThan(sendGift(base, 'a', 'food', 'd').gained);
  });

  it('교린 외교: 불가침 20+, 동맹 50+ (문턱 -10)', () => {
    const mods: DiplomacyModifiers = diplomacyPolicyModifiers(['policy_052']);
    expect(nonAggressionThreshold(mods)).toBe(20);
    expect(allianceThreshold(mods)).toBe(50);
    expect(relationStage(20, mods)).toBe('non_aggression');
    expect(relationStage(19, mods)).toBe('neutral');
    expect(relationStage(50, mods)).toBe('alliance');

    let s = withMods(adjustRelation(mk(), 'a', 19), ['policy_052']);
    expect(proposeNonAggression(s, 'a', 0)).toMatchObject({ accepted: false, reason: 'relation_too_low' });
    s = adjustRelation(s, 'a', 1);
    expect(proposeNonAggression(s, 'a', 0).accepted).toBe(true);
    expect(proposeNonAggression(adjustRelation(mk(), 'a', 20), 'a', 0).accepted).toBe(false); // 정책 없으면 거절

    s = adjustRelation(s, 'a', 29); // 49
    expect(proposeAlliance(s, 'a')).toMatchObject({ accepted: false, reason: 'relation_too_low' });
    const ok = proposeAlliance(adjustRelation(s, 'a', 1), 'a'); // 50
    expect(ok.accepted).toBe(true);
    // 문턱이 50 이므로 55 에서도 동맹이 유지된다
    const kept = adjustRelation(ok.state, 'a', 5);
    expect(kept.relations.a.allied).toBe(true);
    expect(adjustRelation(kept, 'a', -6).relations.a.allied).toBe(false); // 49
  });

  it('교린 외교: 신뢰 회복 ×1.5 (턴마다 1,2,1,2 … 누적 정확히 1.5배)', () => {
    const mods = diplomacyPolicyModifiers(['policy_052']);
    const per = Array.from({ length: 4 }, (_, t) => trustRecoveryAt(t, mods));
    expect(per).toEqual([1, 2, 1, 2]);
    expect(Array.from({ length: 10 }, (_, t) => trustRecoveryAt(t)).every((v) => v === 1)).toBe(true);

    let plain = adjustTrust(mk(), 'a', -40); // 30
    let fast = withMods(plain, ['policy_052']);
    for (let t = 0; t < 10; t++) {
      plain = tickDiplomacyTurn(plain, t);
      fast = tickDiplomacyTurn(fast, t);
    }
    expect(plain.relations.a.trust).toBe(40);
    expect(fast.relations.a.trust).toBe(45);
  });

  it('합종연횡: 최대 동맹 3 → 4곳 (예조 레벨 상한 + 1)', () => {
    let s = withMods(mk(), ['policy_053']);
    expect(maxPlayerAlliances(s.modifiers)).toBe(4);
    expect(maxPlayerAlliances(s.modifiers, 1)).toBe(2); // 예조 Lv.1 상한 1곳 + 1
    for (const id of ['a', 'b', 'c', 'd']) s = ally(s, id);
    expect(playerAllies(s)).toHaveLength(4);
    expect(proposeAlliance(adjustRelation(s, 'e', 80), 'e')).toMatchObject({ accepted: false, reason: 'alliance_limit' });
    // 예조 상한을 넘기면 거절
    let low = withMods(mk(), ['policy_053']);
    low = ally(low, 'a');
    expect(proposeAlliance(adjustRelation(low, 'b', 80), 'b', 1).accepted).toBe(true);
  });

  it('합종연횡: 공동 공격 수락률 +25%p, 지원군 +20%p', () => {
    const base = ally(mk(), 'a');
    const s = withMods(base, ['policy_053']);
    const p0 = getJointAttackAcceptChance(base.relations.a, 'c', base);
    const p1 = getJointAttackAcceptChance(s.relations.a, 'c', s);
    expect(p0).toBeCloseTo(R.jointAttackAcceptBase * 0.7);
    expect(p1).toBeCloseTo(p0 + 0.25);
    expect(getJointAttackAcceptChance(s.relations.a, 'a', s)).toBe(0);
    const r0 = getReinforcementChance(base.relations.a);
    const r1 = getReinforcementChance(s.relations.a, false, s.modifiers);
    expect(r1).toBeCloseTo(r0 + 0.2);
    expect(getReinforcementChance(s.relations.a, true, s.modifiers)).toBeCloseTo((r0 + 0.2) * R.reinforceFinalRivalryMul);
    expect(getReinforcementChance(s.relations.b, false, s.modifiers)).toBe(0); // 동맹 아님
  });

  it('원교근공: 정당 명분 배신 패널티 0.3 → 0.15, 무명분은 그대로', () => {
    const base = ally(mk(), 'a');
    const s = withMods(base, ['policy_054']);
    const just = onPlayerAttack(s, 'a', { now: 0, turn: 0, casusBelli: true });
    expect(just.penaltyMul).toBeCloseTo(0.15);
    expect(70 - just.state.relations.a.trust).toBe(Math.round(R.betrayalTrustLoss * 0.15));
    expect(onPlayerAttack(base, 'a', { now: 0, turn: 0, casusBelli: true }).penaltyMul).toBeCloseTo(0.3);
    expect(onPlayerAttack(s, 'a', { now: 0, turn: 0 }).penaltyMul).toBe(1);
  });

  it('원교근공: 동맹 영토 통과 행군 +20%', () => {
    expect(allyMarchSpeedMul()).toBe(1);
    expect(allyMarchSpeedMul(diplomacyPolicyModifiers(['policy_054']))).toBeCloseTo(1.2);
  });

  it('원교근공 리스크: 무명분 배신 소문만 1턴 빨라진다', () => {
    let base = ally(mk(), 'a');
    base = ally(base, 'c');
    const s = withMods(base, ['policy_054']);
    const delays = (st: DiplomacyState, casusBelli: boolean) =>
      Object.fromEntries(
        onPlayerAttack(st, 'a', { now: 0, turn: 10, neighbors: ['b'], casusBelli }).state.rumorQueue.map((q) => [
          q.factionId,
          q.deliverTurn - 10,
        ]),
      );
    expect(delays(base, false)).toEqual({ b: 1, c: 2, d: 3, e: 3 });
    expect(delays(s, false)).toEqual({ b: 0, c: 1, d: 2, e: 2 });
    expect(delays(s, true)).toEqual({ b: 1, c: 2, d: 3, e: 3 });
    // 0턴 소문은 같은 턴 처리에서 바로 도착
    const r = onPlayerAttack(s, 'a', { now: 0, turn: 10, neighbors: ['b'] });
    expect(processRumors(r.state, 10).relations.b.trust).toBeLessThan(70);
  });
});
