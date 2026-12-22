import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame } from '../src/core/game';
import { applyAttackerLosses } from '../src/core/combat';
import { canRecruit, enactPolicy, policyValue, policyValueByKind, recruitQueueLimit, recruitSoldiers } from '../src/core/management';
import {
  admitWounded,
  canHeal,
  healCost,
  healMinutes,
  healQueueLimit,
  healTimeReductionPct,
  hospitalTimeReductionPct,
  hospitalView,
  startHeal,
  woundChanceFor,
  woundedCapacity,
  woundedCount,
} from '../src/core/hospital';
import {
  canProclaim,
  canResetGovernance,
  ensureGovernanceOffer,
  governancePool,
  governanceView,
  openSlotIndex,
  policyRequirements,
  policyRequirementsMet,
  policyTextAtLevel,
  proclaimPolicy,
  resetGovernanceOffer,
  rollGovernanceChoices,
  unlockedSlotCount,
} from '../src/core/governance';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import type { GameState } from '../src/core/types';

/** 병원(부상병·치료), 거점 내정(정책 칸·3지선다 반포), 모집 대기열 6칸. */

const HOSPITAL = specs.management.hospital;
const GOV = specs.management.governance;

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.resources.food = 9000;
  state.resources.wood = 9000;
  state.resources.stone = 9000;
  state.resources.coin = 9000;
  state.freebies.recruit = 0;
  return state;
}

function setLevel(state: GameState, id: string, level: number): void {
  const b = state.buildings.find((x) => x.id === id);
  if (b) b.level = level;
  else state.buildings.push({ id, level, buildEndsAt: null });
}

function reload(state: GameState): GameState {
  const loaded = migrate(deserializeState(serializeState(state)) as GameState);
  if (!loaded) throw new Error('세이브를 다시 읽지 못했습니다');
  return loaded;
}

describe('모집 대기열 6칸', () => {
  it('기본 모집 대기열은 6칸이고 7번째 모집은 막힌다', () => {
    const state = started();
    setLevel(state, 'barracks', 1);
    expect(recruitQueueLimit(state)).toBe(6);
    for (let i = 0; i < 6; i += 1) expect(recruitSoldiers(state, 'long_spear', 1).ok).toBe(true);
    const check = canRecruit(state, 'long_spear', 1);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('(6)');
  });

  it('몸집 키우기(정책 008)는 6칸 위에 더한다', () => {
    const state = started();
    setLevel(state, 'research', 1);
    expect(enactPolicy(state, 'policy_008').ok).toBe(true);
    advanceTime(state, 60);
    expect(recruitQueueLimit(state)).toBe(6 + 3);
  });
});

describe('병원 — 스펙', () => {
  it('map.json 에 병원 건물이 있고 마당 자리가 정해져 있다', () => {
    const def = specs.map.buildings.find((b) => b.id === 'hospital');
    expect(def?.name).toBe('병원');
    expect(def?.effect).toContain('치료 시간이 단축된다');
    expect(specs.management.buildings.hospital.kind).toBe('hospital');
    const layout = specs.territory.castle.layout;
    expect(layout.hospital).toBeDefined();
    const others = Object.entries(layout).filter(([id]) => id !== 'hospital').map(([, cell]) => cell);
    expect(others).not.toContain(layout.hospital);
    expect(specs.territory.castle.keepCells).not.toContain(layout.hospital);
  });

  it('치료 시간 감소: 캡처처럼 Lv.1 0% → Lv.2 4%', () => {
    expect(hospitalTimeReductionPct(1)).toBe(0);
    expect(hospitalTimeReductionPct(2)).toBe(4);
    expect(hospitalTimeReductionPct(11)).toBe(40);
    expect(hospitalTimeReductionPct(20)).toBe(60); // 최소 0.4배
  });

  it('발달한 교통·묘수회춘·뛰어난 의술이 병원 규칙에 연결된다', () => {
    expect(specs.policyEffects.effects.policy_022.kind).toBe('hospitalQueue');
    expect(specs.policyEffects.effects.policy_034.kind).toBe('healTimePct');
    expect(specs.policyEffects.effects.policy_035.kind).toBe('freeHealTokens');
  });
});

describe('병원 — 입원', () => {
  const lost = [{ soldierId: 'long_spear', level: 1, count: 40 }];

  it('병원이 없으면 잃은 병사는 모두 전사한다', () => {
    const state = started();
    expect(admitWounded(state, lost)).toBe(0);
    expect(woundedCount(state)).toBe(0);
  });

  it('병원 진입 확률: Lv.1 30%, Lv.2 이상 50%', () => {
    expect(woundChanceFor(0)).toBe(0);
    expect(woundChanceFor(1)).toBe(0.3);
    expect(woundChanceFor(2)).toBe(0.5);
    expect(woundChanceFor(20)).toBe(0.5);
  });

  it('병원이 있으면 진입 확률 근처 비율로 부상병이 되고, 같은 시드면 결과가 같다', () => {
    const a = started();
    const b = started();
    setLevel(a, 'hospital', 5);
    setLevel(b, 'hospital', 5);
    const n = admitWounded(a, lost);
    expect(admitWounded(b, lost)).toBe(n);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(40);
    expect(Math.abs(n / 40 - 0.5)).toBeLessThan(0.2);
    expect(a.hospital?.wounded).toEqual([{ soldierId: 'long_spear', level: 1, count: n }]);
  });

  it('수용량(병원 레벨 × capacityPerLevel)을 넘지 않는다', () => {
    const state = started();
    setLevel(state, 'hospital', 1);
    for (let i = 0; i < 20; i += 1) admitWounded(state, lost);
    expect(woundedCapacity(state)).toBe(HOSPITAL.capacityPerLevel);
    expect(woundedCount(state)).toBe(HOSPITAL.capacityPerLevel);
  });

  it('공격 손실(applyAttackerLosses)이 병원으로 이어진다(병종·레벨 유지)', () => {
    const state = started();
    setLevel(state, 'hospital', 3);
    state.army = [{ soldierId: 'long_pike', level: 3, count: 20, heroId: null, equipmentIds: [] }];
    applyAttackerLosses(state, 20);
    expect(state.army).toEqual([]);
    const wounded = state.hospital?.wounded ?? [];
    expect(wounded.every((w) => w.soldierId === 'long_pike' && w.level === 3)).toBe(true);
    expect(woundedCount(state)).toBeGreaterThan(0);
  });
});

describe('병원 — 치료', () => {
  function withWounded(count = 8, level = 1): GameState {
    const state = started();
    setLevel(state, 'hospital', 1);
    state.hospital!.wounded = [{ soldierId: 'long_spear', level, count }];
    return state;
  }

  it('치료 비용·시간·대기열을 스펙에서 읽고, 끝나면 예비 병력으로 돌아온다', () => {
    const state = withWounded();
    const check = canHeal(state, 'long_spear', 1, 5);
    expect(check.ok).toBe(true);
    expect(check.cost).toEqual(healCost(5, 1));
    expect(check.minutes).toBe(HOSPITAL.minutesPerSoldier * 5);
    expect(check.queueLimit).toBe(HOSPITAL.queueBase);
    const food = state.resources.food;
    expect(startHeal(state, 'long_spear', 1, 5).ok).toBe(true);
    expect(state.resources.food).toBe(food - (healCost(5, 1).food ?? 0));
    expect(state.hospital?.wounded).toEqual([{ soldierId: 'long_spear', level: 1, count: 3 }]);
    expect(woundedCount(state)).toBe(8); // 치료 중인 병사도 병상을 쓴다
    advanceTime(state, check.minutes);
    expect(state.hospital?.heals).toEqual([]);
    expect(state.reserve.find((s) => s.soldierId === 'long_spear')?.count).toBe(5);
  });

  it('레벨이 높은 부상병은 비용이 levelCostMul 배씩 늘고, 레벨 그대로 돌아온다', () => {
    const state = withWounded(4, 3);
    expect(healCost(1, 3).food).toBe(Math.ceil((HOSPITAL.costPerSoldier.food ?? 0) * HOSPITAL.levelCostMul ** 2));
    expect(startHeal(state, 'long_spear', 3, 4).ok).toBe(true);
    advanceTime(state, healMinutes(state, 4));
    expect(state.reserve).toEqual([{ soldierId: 'long_spear', level: 3, count: 4, heroId: null, equipmentIds: [] }]);
  });

  it('막히는 경우: 병원 없음·부상병 부족·대기열 가득·자원 부족', () => {
    const none = started();
    expect(canHeal(none, 'long_spear', 1, 1).reason).toContain('먼저 건설');
    const state = withWounded(20);
    expect(canHeal(state, 'long_spear', 1, 21).ok).toBe(false);
    expect(canHeal(state, 'long_spear', 2, 1).reason).toBe('부상병이 부족합니다');
    for (let i = 0; i < HOSPITAL.queueBase; i += 1) expect(startHeal(state, 'long_spear', 1, 1).ok).toBe(true);
    expect(canHeal(state, 'long_spear', 1, 1).reason).toContain('치료 대기열이 가득');
    const poor = withWounded();
    poor.resources.food = 0;
    expect(canHeal(poor, 'long_spear', 1, 1).reason).toContain('자원 부족');
  });

  it('병원 레벨과 묘수회춘이 치료 시간을 줄이고, 발달한 교통이 대기열을 늘린다', () => {
    const state = withWounded();
    setLevel(state, 'hospital', 2);
    expect(healTimeReductionPct(state)).toBe(4);
    expect(healMinutes(state, 10)).toBe(Math.round(HOSPITAL.minutesPerSoldier * 10 * 0.96));
    setLevel(state, 'research', 1);
    enactPolicy(state, 'policy_034');
    enactPolicy(state, 'policy_022');
    advanceTime(state, 60);
    expect(healTimeReductionPct(state)).toBe(4 + 10);
    expect(healQueueLimit(state)).toBe(HOSPITAL.queueBase + 3);
  });

  it('뛰어난 의술: 무료 치료권으로 비용 없이 치료한다', () => {
    const state = withWounded();
    setLevel(state, 'research', 1);
    enactPolicy(state, 'policy_035');
    advanceTime(state, 60);
    expect(state.freebies.heal).toBe(3);
    const check = canHeal(state, 'long_spear', 1, 2);
    expect(check.free).toBe(true);
    const food = state.resources.food;
    expect(startHeal(state, 'long_spear', 1, 2).ok).toBe(true);
    expect(state.freebies.heal).toBe(2);
    expect(state.resources.food).toBe(food);
  });

  it('hospitalView: 건물 정보·부상병 치료 탭 값', () => {
    const state = withWounded(6);
    const view = hospitalView(state);
    expect(view).toMatchObject({ level: 1, reductionPct: 0, nextReductionPct: 4, woundChancePct: 30, nextWoundChancePct: 50, capacity: 20, used: 6, queueLimit: 3, freeHeals: 0 });
  });
});

describe('거점 내정 — 정책 칸', () => {
  it('정책 칸 6개, 거점 Lv.3·5·7·10·15·20 에 하나씩 열린다', () => {
    expect(GOV.slotUnlockCapitalLevels).toEqual([3, 5, 7, 10, 15, 20]);
    const capitalMax = specs.map.buildings.find((b) => b.id === 'capital')?.maxLevel ?? 0;
    expect(capitalMax).toBeGreaterThanOrEqual(20);
    const state = started();
    expect(unlockedSlotCount(state)).toBe(0);
    expect(openSlotIndex(state)).toBeNull();
    expect(ensureGovernanceOffer(state)).toEqual([]);
    expect(canProclaim(state, 'policy_001').reason).toBe('거점 Lv.3 달성 시 정책 칸 해제');
    const view = governanceView(state);
    expect(view.slots.map((s) => s.unlocked)).toEqual([false, false, false, false, false, false]);
    expect(view.nextUnlockLevel).toBe(3);
    setLevel(state, 'capital', 3);
    expect(unlockedSlotCount(state)).toBe(1);
    expect(openSlotIndex(state)).toBe(0);
    for (const [level, n] of [[4, 1], [5, 2], [7, 3], [10, 4], [15, 5], [20, 6]]) {
      setLevel(state, 'capital', level);
      expect(unlockedSlotCount(state)).toBe(n);
    }
  });

  it('후보 3개: 중복 없음, 싱글모드 효과가 있는 정책만, 같은 시드면 같은 후보', () => {
    const a = started();
    const b = started();
    setLevel(a, 'capital', 3);
    setLevel(b, 'capital', 3);
    const choices = ensureGovernanceOffer(a);
    expect(choices).toHaveLength(GOV.choices);
    expect(new Set(choices).size).toBe(GOV.choices);
    for (const id of choices) expect(specs.policyEffects.effects[id].kind).not.toBe('inert');
    expect(ensureGovernanceOffer(b)).toEqual(choices);
    expect(ensureGovernanceOffer(a)).toEqual(choices); // 다시 열어도 그대로
  });

  it('조건 건물이 없는 정책은 후보에 나오지 않는다', () => {
    const state = started();
    setLevel(state, 'capital', 3);
    expect(policyRequirementsMet(state, 'policy_005')).toBe(false); // 연병장 Lv.1
    expect(governancePool(state)).not.toContain('policy_005');
    expect(governancePool(state)).not.toContain('policy_022'); // 병원 Lv.1
    setLevel(state, 'drill', 1);
    setLevel(state, 'hospital', 1);
    expect(governancePool(state)).toContain('policy_005');
    expect(governancePool(state)).toContain('policy_022');
  });

  it('policies.json 의 모든 건물 조건을 건물 id 로 읽는다', () => {
    for (const policy of specs.policies.policies) {
      for (const r of policyRequirements(policy)) expect(r.buildingId, `${policy.id}: ${policy.requires}`).not.toBeNull();
    }
  });

  it(`무료 초기화: 후보 3개 전체를 새로 뽑는다(${GOV.freeResets}회 무료, 그 뒤로는 비용)`, () => {
    const state = started();
    setLevel(state, 'capital', 3);
    for (let i = 0; i < GOV.freeResets; i += 1) {
      const before = ensureGovernanceOffer(state);
      const check = canResetGovernance(state);
      expect(check.free).toBe(true);
      const coin = state.resources.coin;
      expect(resetGovernanceOffer(state).ok).toBe(true);
      expect(state.resources.coin).toBe(coin);
      const after = ensureGovernanceOffer(state);
      expect(after).toHaveLength(GOV.choices);
      for (const id of after) expect(before).not.toContain(id);
    }
    const paid = canResetGovernance(state);
    expect(paid.free).toBe(false);
    expect(paid.cost).toEqual(GOV.resetCost);
    const coin = state.resources.coin;
    expect(resetGovernanceOffer(state).ok).toBe(true);
    expect(state.resources.coin).toBe(coin - (GOV.resetCost.coin ?? 0));
    state.resources.coin = 0;
    expect(canResetGovernance(state).reason).toContain('자원 부족');
  });

  it('반포: 칸에 들어가 1레벨 효과를 내고, 후보 풀에서 빠지며, 다음 칸은 거점 레벨을 기다린다', () => {
    const state = started();
    setLevel(state, 'capital', 3);
    const pick = ensureGovernanceOffer(state)[0];
    expect(canProclaim(state, 'policy_not_offered').ok).toBe(false);
    expect(proclaimPolicy(state, pick).ok).toBe(true);
    expect(state.governance?.slots[0]).toBe(pick);
    const def = specs.policies.policies.find((p) => p.id === pick)!;
    expect(policyValue(state, pick)).toBe(def.levelValues?.[GOV.policyLevel - 1]);
    expect(governancePool(state)).not.toContain(pick);
    expect(openSlotIndex(state)).toBeNull();
    expect(canProclaim(state, pick).reason).toBe('빈 정책 칸이 없습니다');
    setLevel(state, 'capital', GOV.slotUnlockCapitalLevels[1]);
    expect(openSlotIndex(state)).toBe(1);
    const next = ensureGovernanceOffer(state);
    expect(next).not.toContain(pick);
    expect(state.governance?.resets).toBe(0);
  });

  it('내정 반포 정책이 효과 합계에 들어간다(생산 +100)', () => {
    const state = started();
    setLevel(state, 'capital', 3);
    state.governance!.slots[0] = 'policy_001';
    expect(policyValueByKind(state, 'productionFlat', 'food')).toBe(100);
  });

  it('무료 사용권 정책은 내정·연구소로 겹쳐 반포해도 늘어난 만큼만 준다', () => {
    const state = started();
    setLevel(state, 'capital', 3);
    state.governance!.choices = ['policy_037', 'policy_001', 'policy_002'];
    expect(proclaimPolicy(state, 'policy_037').ok).toBe(true);
    expect(state.freebies.recruit).toBe(10);
    setLevel(state, 'research', 3);
    enactPolicy(state, 'policy_037'); // 연구소 Lv.1 — 이미 내정으로 1레벨이라 추가 없음
    advanceTime(state, 60);
    expect(state.freebies.recruit).toBe(10);
    enactPolicy(state, 'policy_037'); // 연구소 Lv.2 — 1→2레벨 차이만
    advanceTime(state, 120);
    expect(state.freebies.recruit).toBe(20);
  });

  it('후보 문구는 반포 레벨 수치로 바뀐다(캡처 문구)', () => {
    const text = (id: string) => policyTextAtLevel(specs.policies.policies.find((p) => p.id === id)!, 1);
    expect(text('policy_001')).toBe('1시간당 기본 생산량이 100씩 증가한다.');
    expect(text('policy_013')).toBe('보물상자를 통해 획득하는 기본 자원 보상 +20%');
    expect(text('policy_027')).toBe('전체 병사의 레벨별 최대 HP +10');
    expect(text('policy_043')).toBe('턴당 전체 병사가 [1*자신 레벨]에 해당하는 HP를 회복한다.');
    expect(text('policy_041')).toBe('전체 병사가 야외 몬스터에게 주는 피해 +20%');
  });

  it('rollGovernanceChoices: 풀이 후보 수보다 작으면 풀 전체', () => {
    expect(rollGovernanceChoices(1, 0, 0, ['a', 'b']).sort()).toEqual(['a', 'b']);
  });
});

describe('세이브 호환', () => {
  it('병원·내정·무료 치료권이 없는 예전 세이브도 열리고 빈 값으로 채워진다', () => {
    const state = started();
    const legacy = JSON.parse(serializeState(state)) as Record<string, unknown>;
    delete legacy.hospital;
    delete legacy.governance;
    (legacy.freebies as Record<string, unknown>).heal = undefined;
    legacy.buildings = (legacy.buildings as { id: string }[]).filter((b) => b.id !== 'hospital');
    const loaded = migrate(deserializeState(JSON.stringify(legacy)) as GameState)!;
    expect(loaded).not.toBeNull();
    expect(loaded.hospital).toEqual({ wounded: [], heals: [], rolls: 0, seq: 1 });
    expect(loaded.governance).toEqual({ slots: [null, null, null, null, null, null], choices: [], resets: 0 });
    expect(loaded.freebies.heal).toBe(0);
    expect(woundedCapacity(loaded)).toBe(0);
  });

  it('부상병·치료·정책 칸·후보·초기화 횟수가 세이브에 남는다', () => {
    const state = started();
    setLevel(state, 'hospital', 1);
    setLevel(state, 'capital', 6);
    state.hospital!.wounded = [{ soldierId: 'long_spear', level: 1, count: 6 }];
    startHeal(state, 'long_spear', 1, 2);
    proclaimPolicy(state, ensureGovernanceOffer(state)[0]);
    resetGovernanceOffer(state);
    const loaded = reload(state);
    expect(loaded.hospital).toEqual(state.hospital);
    expect(loaded.governance).toEqual(state.governance);
    expect(loaded.governance?.resets).toBe(1);
  });

  it('깨진 값은 버린다(알 수 없는 병종·정책, 중복 정책)', () => {
    const state = started();
    (state as unknown as Record<string, unknown>).hospital = { wounded: [{ soldierId: 'nope', level: 1, count: 3 }], heals: 'x' };
    (state as unknown as Record<string, unknown>).governance = { slots: ['policy_001', 'policy_001', 'zzz'], choices: ['zzz'], resets: -1 };
    const loaded = reload(state);
    expect(loaded.hospital?.wounded).toEqual([]);
    expect(loaded.governance).toEqual({ slots: ['policy_001', null, null, null, null, null], choices: [], resets: 0 });
  });
});
