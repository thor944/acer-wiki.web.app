import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame, isAdjacentToFaction, STATE_VERSION } from '../src/core/game';
import { capitalTiles } from '../src/core/territory';
import { makeUnit, simulateBattle } from '../src/core/battle';
import { COMBAT_EFFECT_KINDS, resolveEffect, type CombatEffect } from '../src/core/effects';
import { playerArmySide } from '../src/core/combat';
import { mulberry32 } from '../src/core/rng';
import { givePolicy } from './support-policy';
import {
  acquireHero,
  canCraft,
  canRecruit,
  canRefine,
  craftEffectPool,
  craftEquipment,
  embodyHero,
  equipItem,
  equipmentCombatEffects,
  exclusiveCraftLimit,
  heroBattleBonus,
  heroOf,
  hourlyProduction,
  recraftEquipment,
  recruitSoldiers,
  redrawHero,
  squadCombatEffects,
  unlockedPoolEffects,
} from '../src/core/management';
import {
  firstDraw,
  gradeIndex,
  heroStatMul,
  heroTalentEffects,
  maxGrade,
  redrawResult,
  rollTalents,
  talentSlots,
  talentViews,
} from '../src/core/talents';
import { migrate } from '../src/core/save';
import type { GameState, HeroState } from '../src/core/types';

/**
 * M4 — 영웅 재능·초상화 급수, 장비 효과 풀·재제작·전용 무기 단계, 정책 대체 효과,
 * 그리고 재능·장비 효과가 실제 전투 수치에 반영되는지.
 */

function started(seed = 4040): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 5000, wood: 5000, stone: 5000, iron: 5000, coin: 50000 });
  return state;
}

function setBuilding(state: GameState, id: string, level: number): void {
  state.buildings.find((b) => b.id === id)!.level = level;
}

function heroWith(id: string, grade: number, talents: HeroState['talents']): HeroState {
  return { id, level: 1, acquiredAt: 0, grade, redraws: 0, draws: 1, talents };
}

const ROOT = join(__dirname, '..');

describe('재능·장비 효과 해석표', () => {
  it('talent-effects.json 은 59명의 재능 행 수를 heroes.json 과 똑같이 갖고, 85% 이상을 수치화한다', () => {
    expect(specs.talentEffects.heroes).toHaveLength(specs.heroes.heroes.length);
    for (const hero of specs.heroes.heroes) {
      const entry = specs.talentEffects.heroes.find((h) => h.id === hero.id)!;
      for (const tier of ['basic', 'intermediate', 'advanced'] as const) {
        expect(entry.tiers[tier].map((r) => r.text)).toEqual((hero.talents[tier] ?? []).map((t) => t.text));
      }
    }
    const { total, mapped } = specs.talentEffects.coverage;
    expect(mapped / total).toBeGreaterThanOrEqual(0.85);
    for (const entry of specs.talentEffects.heroes) {
      for (const rows of Object.values(entry.tiers)) {
        for (const row of rows) expect(row.effects.length > 0 || typeof row.inert === 'string').toBe(true);
      }
    }
  });

  it('equipment-effects.json 은 장비 66종을 모두 다루고, 효과 kind 는 엔진 어휘·스키마 enum 과 같다', () => {
    expect(specs.equipmentEffects.items.map((i) => i.id)).toEqual(specs.equipment.equipment.map((e) => e.id));
    expect(specs.equipmentEffects.coverage.mapped).toBeGreaterThanOrEqual(50);
    const schema = JSON.parse(readFileSync(join(ROOT, 'data/schema/equipment-effects.schema.json'), 'utf8'));
    expect(schema.definitions.effect.properties.kind.enum).toEqual([...COMBAT_EFFECT_KINDS]);
    const used = [
      ...specs.equipmentEffects.items.flatMap((i) => i.effects),
      ...specs.talentEffects.heroes.flatMap((h) => Object.values(h.tiers).flat().flatMap((r) => r.effects)),
    ];
    for (const effect of used) expect(COMBAT_EFFECT_KINDS).toContain(effect.kind);
  });

  it('범위 효과는 제작 굴림값으로 보간되고, 레벨 항은 병사 레벨을 곱한다', () => {
    const effect: CombatEffect = { kind: 'dealtPct', value: 35, scope: 'unit', range: [20, 50], perLevel: 2 };
    expect(resolveEffect(effect, 0, 3).value).toBe(20 + 6);
    expect(resolveEffect(effect, 1, 3).value).toBe(50 + 6);
    expect(resolveEffect(effect, null, 1).value).toBe(35 + 2);
  });
});

describe('초상화 급수·재능', () => {
  it('급수에 따라 재능 칸이 열린다(6·4·2급 해금, 운명은 고급 +1)', () => {
    expect(talentSlots(gradeIndex('7급'))).toEqual({ basic: 0, intermediate: 0, advanced: 0 });
    expect(talentSlots(gradeIndex('6급')).basic).toBeGreaterThan(0);
    expect(talentSlots(gradeIndex('6급')).intermediate).toBe(0);
    expect(talentSlots(gradeIndex('4급')).intermediate).toBeGreaterThan(0);
    expect(talentSlots(gradeIndex('2급')).advanced).toBe(specs.management.talent.slotsPerTier.advanced);
    expect(talentSlots(maxGrade()).advanced).toBe(
      specs.management.talent.slotsPerTier.advanced + specs.management.talent.fateExtraAdvanced,
    );
  });

  it('다시 그리기는 급수를 내리지 않고, 천장 안에 반드시 운명까지 오른다', () => {
    let hero: HeroState = { ...heroWith('hero_001', 0, []), ...firstDraw(123, 'hero_001') };
    const pitySum = Object.values(specs.management.talent.pityRedraws).reduce((a, b) => a + b, 0);
    let draws = 0;
    while (hero.grade < maxGrade() && draws <= pitySum) {
      const next = { ...hero, ...redrawResult(123, hero) };
      expect(next.grade).toBeGreaterThanOrEqual(hero.grade);
      hero = next;
      draws += 1;
    }
    expect(hero.grade).toBe(maxGrade());
    expect(draws).toBeLessThanOrEqual(pitySum);
  });

  it('7급은 한 번만 다시 그려도 6급 이상이 된다(천장 1회)', () => {
    const hero = heroWith('hero_010', 0, []);
    expect(redrawResult(77, hero).grade).toBeGreaterThanOrEqual(gradeIndex('6급'));
  });

  it('재능 추첨은 같은 재능을 maxStack 까지만 중첩한다', () => {
    for (let seed = 1; seed < 40; seed += 1) {
      const picks = rollTalents('hero_001', maxGrade(), mulberry32(seed));
      for (const view of talentViews({ id: 'hero_001', talents: picks })) {
        const count = picks.filter((p) => p.tier === view.tier && p.index === view.index).length;
        expect(count).toBeLessThanOrEqual(view.maxStack);
      }
    }
  });

  it('공봉하면 첫 그리기 결과가 붙고, 다시 그리기는 코인을 쓰고 재능을 바꾼다', () => {
    const state = started();
    setBuilding(state, 'heroHall', 1);
    state.army.push({ soldierId: 'long_sword', level: 1, count: 4, heroId: null, equipmentIds: [] });
    expect(acquireHero(state, 'hero_001').ok).toBe(true);
    const hero = heroOf(state, 'hero_001')!;
    expect(hero.draws).toBe(1);
    const coin = state.resources.coin;
    expect(redrawHero(state, 'hero_001').ok).toBe(true);
    expect(state.resources.coin).toBeLessThan(coin);
    expect(hero.draws).toBe(2);
    expect(hero.grade).toBeGreaterThanOrEqual(gradeIndex('6급'));
    expect(hero.talents.length).toBeGreaterThan(0);
    expect(state.log.at(-1)?.text).toContain('초상화');
  });

  it('5·3·1급·운명 달성마다 영웅 HP·공격력이 강화된다', () => {
    expect(heroStatMul(gradeIndex('6급'))).toBe(1);
    expect(heroStatMul(gradeIndex('5급'))).toBeCloseTo(1 + specs.management.talent.statPctPerEnhance / 100);
    const base = heroBattleBonus('hero_001');
    const boosted = heroBattleBonus('hero_001', maxGrade());
    expect(boosted.atk).toBeGreaterThan(base.atk);
    expect(boosted.hp).toBeGreaterThan(base.hp);
  });
});

describe('재능이 전투 수치에 반영된다', () => {
  // hero_001(장검): 초급 index 1 = "병사(장검)의 공격력 +2"(최대 3중첩), 중급 index 4 = "창병이 대상을 처치할 시 공격력 +1"
  function armyState(talents: HeroState['talents']): GameState {
    const state = started();
    state.army = [
      { soldierId: 'long_sword', level: 1, count: 3, heroId: 'hero_001', equipmentIds: [] },
      { soldierId: 'long_spear', level: 1, count: 3, heroId: null, equipmentIds: [] },
      { soldierId: 'longbow', level: 1, count: 3, heroId: null, equipmentIds: [] },
    ];
    state.heroes = [heroWith('hero_001', maxGrade(), talents)];
    return state;
  }

  it('병종 대상 재능은 그 병종 부대에만, 중첩만큼 붙는다', () => {
    const none = playerArmySide(armyState([]));
    const state = armyState([
      { tier: 'basic', index: 1 },
      { tier: 'basic', index: 1 },
    ]);
    const boosted = playerArmySide(state);
    const atkOf = (side: typeof none, soldierId: string) => side.units.find((u) => u.soldierId === soldierId)!.atk;
    expect(atkOf(boosted, 'long_sword')).toBe(atkOf(none, 'long_sword') + 4);
    expect(atkOf(boosted, 'long_spear')).toBe(atkOf(none, 'long_spear'));
  });

  it('병과 대상 재능(창병)은 같은 병과의 다른 부대에도 붙고, 다른 병과에는 붙지 않는다', () => {
    const state = armyState([{ tier: 'intermediate', index: 4 }]);
    const squads = state.army;
    const kinds = (soldierId: string) => squadCombatEffects(state, squads.find((s) => s.soldierId === soldierId)!).map((e) => e.kind);
    expect(kinds('long_sword')).toContain('atkPerKill');
    expect(kinds('long_spear')).toContain('atkPerKill');
    expect(kinds('longbow')).not.toContain('atkPerKill');
  });

  it('스펙 JSON 의 재능 수치만 바꿔도 전투 결과가 바뀐다', () => {
    const row = specs.talentEffects.heroes.find((h) => h.id === 'hero_001')!.tiers.basic[1];
    const original = row.effects[0].value;
    const state = armyState([{ tier: 'basic', index: 1 }]);
    const before = playerArmySide(state).units.find((u) => u.soldierId === 'long_sword')!.atk;
    try {
      row.effects[0].value = original + 10;
      const after = playerArmySide(state).units.find((u) => u.soldierId === 'long_sword')!.atk;
      expect(after).toBe(before + 10);
    } finally {
      row.effects[0].value = original;
    }
  });

  it('빙의하지 않은 영웅의 재능은 적용되지 않는다', () => {
    const state = armyState([{ tier: 'basic', index: 1 }]);
    state.army[0].heroId = null;
    expect(squadCombatEffects(state, state.army[0])).toHaveLength(0);
    expect(heroTalentEffects(state.heroes[0]).length).toBeGreaterThan(0);
  });
});

describe('전투 효과 엔진', () => {
  const rules = specs.battle;
  const duel = (atkEffects: CombatEffect[], defEffects: CombatEffect[] = [], seed = 5) =>
    simulateBattle(
      [makeUnit('long_spear', 1, 'attacker', 'a', { effects: atkEffects })],
      [makeUnit('long_spear', 1, 'defender', 'd', { effects: defEffects })],
      rules,
      mulberry32(seed),
      { maxRounds: 4 },
    );
  const firstHit = (report: ReturnType<typeof duel>) => report.lines.find((l) => l.action === 'attack' && l.attacker.endsWith('#a'));

  it('효과가 없으면 기존 결과와 같다(결정론 유지)', () => {
    expect(duel([]).lines).toEqual(duel([]).lines);
  });

  it('회피 100% 면 공격이 빗나가고, 회피 무시가 있으면 맞는다', () => {
    const miss = duel([], [{ kind: 'evasionPct', value: 100, scope: 'unit' }]);
    expect(miss.lines.some((l) => l.action === 'evade')).toBe(true);
    expect(firstHit(miss)).toBeUndefined();
    const hit = duel([{ kind: 'ignoreEvasionPct', value: 100, scope: 'unit' }], [{ kind: 'evasionPct', value: 100, scope: 'unit' }]);
    expect(firstHit(hit)).toBeTruthy();
  });

  it('치명타·주는 피해·고정 피해 추가가 첫 타 피해를 올린다', () => {
    const base = firstHit(duel([]))!.damage;
    expect(firstHit(duel([{ kind: 'critChancePct', value: 100, extra: 200, scope: 'unit' }]))!.damage).toBeGreaterThan(base);
    expect(firstHit(duel([{ kind: 'dealtPct', value: 50, scope: 'unit' }]))!.damage).toBeGreaterThan(base);
    expect(firstHit(duel([{ kind: 'procFixedAtkPct', value: 100, chancePct: 100, scope: 'unit' }]))!.damage).toBeGreaterThan(base);
    expect(firstHit(duel([], [{ kind: 'takenPct', value: -50, scope: 'unit' }]))!.damage).toBeLessThan(base);
  });

  it('고정 피해 전환은 지형·건물 방어를 무시한다', () => {
    const run = (effects: CombatEffect[]) =>
      simulateBattle(
        [makeUnit('long_spear', 1, 'attacker', 'a', { effects })],
        [makeUnit('long_spear', 1, 'defender', 'd')],
        rules,
        mulberry32(1),
        { maxRounds: 3, defenderDefense: 0.5 },
      ).lines.find((l) => l.action === 'attack' && l.attacker.endsWith('#a'))!.damage;
    expect(run([{ kind: 'fixedConvertPct', value: 100, scope: 'unit' }])).toBeGreaterThan(run([]));
  });

  it('초기 분노 최대·최대 분노 감소가 유닛에 반영된다', () => {
    const full = makeUnit('long_spear', 1, 'attacker', 'f', { effects: [{ kind: 'rageStartFull', value: 1, scope: 'unit' }] });
    expect(full.rage).toBe(full.rageMax);
    const base = makeUnit('long_spear', 1, 'attacker', 'b');
    const less = makeUnit('long_spear', 1, 'attacker', 'l', { effects: [{ kind: 'rageMaxDelta', value: -1, scope: 'unit' }] });
    expect(less.rageMax).toBe((base.rageMax ?? 0) - 1);
  });

  it('보호막 시작·턴당 재생 효과가 적용된다', () => {
    const shielded = makeUnit('long_spear', 1, 'attacker', 's', { effects: [{ kind: 'startShieldPctMaxHp', value: 50, scope: 'unit' }] });
    expect(shielded.shield).toBe(Math.round(shielded.hpMax * 0.5));
    const report = duel([], [{ kind: 'regenFlat', value: 5, scope: 'unit' }]);
    expect(report.lines.some((l) => l.action === 'heal' && l.target.endsWith('#d'))).toBe(true);
  });

  it('같은 유닛 배열로 전투를 여러 번 돌려도 전투 중 상태가 새지 않는다', () => {
    const attackers = [makeUnit('long_spear', 1, 'attacker', 'a', { effects: [{ kind: 'atkPerKill', value: 5, scope: 'unit' }] })];
    const defenders = [makeUnit('long_spear', 1, 'defender', 'd')];
    const one = simulateBattle(attackers, defenders, rules, mulberry32(3));
    const two = simulateBattle(attackers, defenders, rules, mulberry32(3));
    expect(two.lines).toEqual(one.lines);
    expect(attackers[0].fx.killAtk).toBe(0);
  });
});

describe('대장간: 효과 풀·재제작·전용 무기', () => {
  it('대전마다 일반 장비 효과 8종이 정해지고, 같은 시드면 같다', () => {
    const a = started(11);
    const b = started(11);
    const c = started(12);
    expect(craftEffectPool(a)).toHaveLength(specs.management.craft.effectPoolSize);
    expect(craftEffectPool(a)).toEqual(craftEffectPool(b));
    expect(craftEffectPool(a)).not.toEqual(craftEffectPool(c));
    expect(new Set(craftEffectPool(a)).size).toBe(8);
  });

  it('일반 장비를 만들면 해금된 효과 풀에서 2가지가 붙는다', () => {
    const state = started();
    setBuilding(state, 'smithy', 14);
    const pool = unlockedPoolEffects(state);
    expect(pool.length).toBeGreaterThanOrEqual(2);
    const inst = craftEquipment(state, 'eq_063').inst!;
    expect(inst.effects).toHaveLength(specs.management.craft.effectsPerItem);
    for (const ref of inst.effects) expect(pool).toContain(ref.itemId);
    expect(new Set(inst.effects.map((e) => e.itemId)).size).toBe(2);
    for (const ref of inst.effects) {
      expect(ref.roll).toBeGreaterThanOrEqual(0);
      expect(ref.roll).toBeLessThanOrEqual(1);
    }
  });

  it('재제작은 효과를 다시 굴리고 비용을 쓴다', () => {
    const state = started();
    setBuilding(state, 'smithy', 14);
    const inst = craftEquipment(state, 'eq_063').inst!;
    const iron = state.resources.iron;
    const seen = new Set<string>([inst.effects.map((e) => e.itemId).join(',')]);
    for (let i = 0; i < 6; i += 1) {
      expect(recraftEquipment(state, inst.id).ok).toBe(true);
      seen.add(inst.effects.map((e) => e.itemId).join(','));
    }
    expect(inst.recrafts).toBe(6);
    expect(seen.size).toBeGreaterThan(1);
    expect(state.resources.iron).toBe(iron - 6 * Math.ceil((specs.management.craft.recraftCost.iron ?? 0) * specs.territory.production.costScale - 1e-9));
  });

  it('명광 갑옷·백참도는 재제작마다 한 속성이 +1% 자라고 50회에서 멈춘다', () => {
    const state = started();
    setBuilding(state, 'smithy', 14);
    const inst = craftEquipment(state, 'eq_029').inst!;
    expect(inst.growth).toEqual([0, 0]);
    for (let i = 0; i < 50; i += 1) expect(recraftEquipment(state, inst.id).ok).toBe(true);
    expect(inst.growth[0] + inst.growth[1]).toBe(50);
    expect(recraftEquipment(state, inst.id).ok).toBe(false);
    const kinds = equipmentCombatEffects(inst, 1).map((e) => e.kind);
    expect(kinds.some((k) => k === 'atkPct' || k === 'lifestealPct')).toBe(true);
  });

  it('전용 무기는 대장간 Lv.10 에 1개, Lv.18 에 2개까지 만들고, Lv.14 부터 제련한다', () => {
    const state = started();
    setBuilding(state, 'smithy', 10);
    expect(exclusiveCraftLimit(state)).toBe(1);
    const first = craftEquipment(state, 'ex_049').inst!;
    expect(first).toBeTruthy();
    const second = canCraft(state, 'ex_048');
    expect(second.ok).toBe(false);
    expect(second.reason).toContain('18');
    expect(canRefine(state, first.id).ok).toBe(false);
    setBuilding(state, 'smithy', 14);
    expect(canRefine(state, first.id).ok).toBe(true);
    setBuilding(state, 'smithy', 18);
    expect(exclusiveCraftLimit(state)).toBe(2);
    expect(canCraft(state, 'ex_048').ok).toBe(true);
  });

  it('장착한 장비 효과가 부대 유닛의 전투 효과로 들어간다', () => {
    const state = started();
    setBuilding(state, 'smithy', 18);
    const inst = craftEquipment(state, 'ex_049').inst!;
    expect(equipItem(state, inst.id, 'long_spear').ok).toBe(true);
    const unit = playerArmySide(state).units.find((u) => u.soldierId === 'long_spear')!;
    expect(unit.kit.evasionOnHitPct?.value).toBe(15);
  });
});

describe('정책 대체 효과(M4)', () => {
  function enactAndWait(state: GameState, policyId: string): void {
    givePolicy(state, policyId);
  }

  it('천추백련: 무료 제작권을 받고 제작 비용이 면제된다', () => {
    const state = started();
    setBuilding(state, 'smithy', 5);
    enactAndWait(state, 'policy_036');
    const tokens = state.freebies.craft;
    expect(tokens).toBe(specs.policies.policies.find((p) => p.id === 'policy_036')!.levelValues![0]);
    const iron = state.resources.iron;
    expect(craftEquipment(state, 'eq_029').ok).toBe(true);
    expect(state.freebies.craft).toBe(tokens - 1);
    expect(state.resources.iron).toBe(iron);
  });

  it('전쟁 준비: 무료 모집권으로 모집 비용이 들지 않는다', () => {
    const state = started();
    setBuilding(state, 'barracks', 1);
    enactAndWait(state, 'policy_037');
    expect(state.freebies.recruit).toBeGreaterThan(0);
    const check = canRecruit(state, 'long_spear', 5);
    expect(check.free).toBe(true);
    const food = state.resources.food;
    expect(recruitSoldiers(state, 'long_spear', 5).ok).toBe(true);
    expect(state.resources.food).toBe(food);
  });

  function ownPlots(state: GameState, kinds: string[]): void {
    // 거점 2×2 는 따로 생산하지 않으므로(기본 생산 120), 거점 밖 칸에 자원지를 둔다.
    const square = capitalTiles(state);
    const owned = state.tiles.filter((t) => t.owner === state.playerId && !square.includes(t.index));
    if (owned.length === 0) {
      const extra = state.tiles.find((t) => t.owner === null && isAdjacentToFaction(state, t.index))!;
      extra.owner = state.playerId;
      owned.push(extra);
    }
    kinds.forEach((kind, i) => {
      owned[i % owned.length].plot = { kind, level: 1 } as GameState['tiles'][number]['plot'];
    });
  }

  it('넘치는 자원: 철이 임계를 넘으면 철 생산이 늘어난다', () => {
    const state = started();
    ownPlots(state, ['iron']);
    enactAndWait(state, 'policy_016');
    state.resources.iron = 0;
    const below = hourlyProduction(state).iron;
    expect(below).toBeGreaterThan(0);
    state.resources.iron = 1000;
    const value = specs.policies.policies.find((p) => p.id === 'policy_016')!.levelValues![0] as number;
    expect(hourlyProduction(state).iron).toBeCloseTo(below * (1 + value / 100));
  });

  it('농사 달인: 농장 자원지마다 철 부산물(기댓값)이 생긴다', () => {
    const state = started();
    ownPlots(state, ['crop', 'crop']);
    const before = hourlyProduction(state).iron;
    enactAndWait(state, 'policy_019');
    const value = specs.policies.policies.find((p) => p.id === 'policy_019')!.levelValues![0] as number;
    const crops = state.tiles.filter((t) => t.owner === state.playerId && t.plot?.kind === 'crop').length;
    expect(hourlyProduction(state).iron - before).toBeCloseTo(crops * (value / 100) * (specs.policyEffects.byproductUnit ?? 0) * specs.territory.production.costScale);
  });

  it('남은 inert 정책은 모두 사유를 갖는다', () => {
    const inert = Object.entries(specs.policyEffects.effects).filter(([, e]) => e.kind === 'inert');
    expect(inert.length).toBeLessThanOrEqual(17);
    for (const [, e] of inert) expect(e.reason).toBeTruthy();
  });
});

describe('예전 버전 세이브', () => {
  it('v3 세이브는 이어받지 않는다(null)', () => {
    const state = started();
    const legacy = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    legacy.version = 3;
    expect(migrate(legacy as unknown as GameState)).toBeNull();
  });

  it('현재 버전 세이브에 빠진 무료권은 0으로 채운다', () => {
    const state = started();
    const raw = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    delete raw.freebies;
    const migrated = migrate(raw as unknown as GameState)!;
    expect(migrated.version).toBe(STATE_VERSION);
    expect(migrated.freebies).toEqual({ craft: 0, recruit: 0, train: 0, heal: 0 });
  });
});

describe('영웅 빙의 + 재능 통합', () => {
  it('공봉 → 다시 그리기 → 빙의한 영웅의 재능이 부대 효과로 들어간다', () => {
    const state = started();
    setBuilding(state, 'heroHall', 1);
    state.army.push({ soldierId: 'long_sword', level: 1, count: 4, heroId: null, equipmentIds: [] });
    acquireHero(state, 'hero_001');
    for (let i = 0; i < 6; i += 1) redrawHero(state, 'hero_001');
    expect(embodyHero(state, 'hero_001', 'long_sword').ok).toBe(true);
    const hero = heroOf(state, 'hero_001')!;
    const squad = state.army.find((s) => s.soldierId === 'long_sword')!;
    expect(hero.grade).toBeGreaterThanOrEqual(gradeIndex('6급'));
    // hero_001 의 초급 재능 8개는 모두 수치화되어 있으므로 6급 이상이면 반드시 효과가 생긴다.
    expect(talentViews(hero).some((v) => v.tier === 'basic' && v.active)).toBe(true);
    expect(squadCombatEffects(state, squad).length).toBeGreaterThan(0);
  });
});
