import { describe, expect, it } from 'vitest';
import { activeSkillTargets, soldierById, specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import { breakthroughOf } from '../src/core/management';
import type { CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';
import type { GameState, SquadUnit } from '../src/core/types';

/**
 * 원작 동일화 재능 ④-3(2026-12-27): 방패병 스킬 동작(위키 레벨 표)을 넣고 재능 21개를 연결한다.
 * 칼&방패 보호막·무거운 방패 방어 자세(적을 치지 않는 스킬), 창&방패 돌격 차단, 망치&방패 침묵,
 * 검&방패 수호의 검 보호막·돌파 스택, 도끼&방패 손도끼 투척/방패 공격.
 */
const rules = specs.battle;
const run = (a: Unit[], d: Unit[], seed = 1, maxRounds = 8) => simulateBattle(a, d, rules, mulberry32(seed), { maxRounds });
const eff = (kind: CombatEffect['kind'], value: number, extra: Partial<CombatEffect> = {}): CombatEffect => ({ kind, value, scope: 'unit', ...extra });
const rows = () =>
  specs.talentEffects.heroes.flatMap((h) => Object.values(h.tiers).flatMap((r) => r as Array<{ text: string; effects: CombatEffect[]; inert?: string }>));
const tank = (id: string, side: Unit['side'], suffix: string, effects: CombatEffect[] = []) => {
  const u = makeUnit(id, 6, side, suffix, { effects });
  u.hp = u.hpMax = 99999;
  return u;
};

describe('재능 ④-3 스펙 연결', () => {
  it('방패병 재능 21개가 연결되어 미연결은 46개', () => {
    expect(rows().filter((r) => r.inert).length).toBeLessThanOrEqual(46);
    const find = (text: string) => rows().find((r) => r.text === text)!.effects;
    expect(find('병사(도끼&방패)가 손도끼 투척 시 손도끼가 추가로 1회 튕긴다. 방패 공격으로 대상을 기절시키는 확률이 10% 증가한다')).toEqual([
      { kind: 'skillBounceBonus', value: 1, scope: 'army', soldierId: 'axe_shield' },
      { kind: 'skillStunChancePct', value: 10, rounds: 1, scope: 'army', soldierId: 'axe_shield' },
    ]);
    expect(find('병사(검&방패)에게 돌파가 최대 스택까지 중첩된 후 HP +15%, 공격력 +15%')[0]).toMatchObject({
      kind: 'breakthroughFullPct', value: 15, extra: 15, soldierId: 'greatsword_shield',
    });
    expect(find('병사(칼&방패)가 추가로 2명의 아군에게 보호막을 부여한다')[0]).toMatchObject({ kind: 'skillTargetsBonus', value: 2, soldierId: 'sword_shield' });
  });

  it('설명이 비어 있는 스킬은 레벨 표에서 대상 수를 읽는다(쌍창 난무 8명·지진 해머 12명)', () => {
    const cap = rules.design.maxTargetsPerSkill;
    expect(activeSkillTargets(soldierById('twin_spear'), cap)).toBe(Math.min(cap, 8));
    expect(activeSkillTargets(soldierById('mace_shield'), cap)).toBe(Math.min(cap, 12));
  });

  it('스킬 사거리: 창&방패 돌격 5칸, 지진 해머 2칸, 손도끼 4칸', () => {
    expect(talentHooks.skillReach(makeUnit('spear_shield', 6, 'attacker', 'a'))).toBe(5);
    expect(talentHooks.skillReach(makeUnit('mace_shield', 6, 'attacker', 'a'))).toBe(2);
    expect(talentHooks.skillReach(makeUnit('axe_shield', 6, 'attacker', 'a'))).toBe(4);
  });
});

describe('방패병 스킬 동작', () => {
  it('칼&방패 보호막: 적을 치지 않고 HP(%) 가장 낮은 아군에게 보호막을 건다', () => {
    const me = tank('sword_shield', 'attacker', 'a');
    me.rage = me.rageMax;
    const hurt = tank('long_spear', 'attacker', 'b');
    hurt.hp = 100;
    const report = run([me, hurt], [tank('heavy_shield', 'defender', 'd')], 2, 1);
    const cast = report.lines.find((l) => l.attacker.endsWith('#a') && l.action === 'skill');
    expect(cast).toMatchObject({ target: hurt.id, damage: 0, skill: '보호막' });
  });

  it('무거운 방패 방어 자세: 3턴 동안 행동하지 않고 받는 피해가 준다', () => {
    const me = tank('heavy_shield', 'defender', 'd');
    me.rage = me.rageMax;
    const report = run([tank('long_sword', 'attacker', 'a')], [me], 3, 4);
    const mine = report.lines.filter((l) => l.attacker.endsWith('#d'));
    expect(mine[0]).toMatchObject({ action: 'skill', target: me.id });
    expect(mine.filter((l) => l.round >= 2 && l.round <= 4 && l.action !== 'move')).toEqual([]);
    expect(talentHooks.rageLocked({ ...me, fx: { ...me.fx, stanceUntil: 4 } }, 3)).toBe(true);
  });

  it('무거운 방패 재능: 방어 자세가 끝나면 잃은 HP 10% 회복', () => {
    const me = makeUnit('heavy_shield', 6, 'defender', 'd', { effects: [eff('stanceEndHealPct', 10)] });
    me.hp = me.hpMax - 100;
    me.fx.stanceUntil = 3;
    talentHooks.roundStartShieldFx(me, 4, () => {});
    expect(me.hp).toBe(me.hpMax - 90);
    expect(me.fx.stanceUntil).toBe(0);
  });

  it('창&방패 돌격 뒤 다음 공격을 막아낸다(재능 +1 이면 2번)', () => {
    const blocks = (effects: CombatEffect[]) => {
      const me = tank('spear_shield', 'attacker', 'a', effects);
      me.rage = me.rageMax;
      return run([me], [tank('long_spear', 'defender', 'd')], 4, 4).lines.filter((l) => l.skill === '차단').length;
    };
    expect(blocks([])).toBeGreaterThanOrEqual(1);
    expect(blocks([eff('blockBonus', 1)])).toBeGreaterThan(blocks([]));
  });

  it('망치&방패 지진 해머: 침묵한 적은 분노가 차도 스킬을 못 쓴다', () => {
    const foeSkills = (cast: boolean) => {
      const me = tank('mace_shield', 'attacker', 'a');
      me.rage = cast ? me.rageMax : 0;
      const foe = tank('long_sword', 'defender', 'd');
      foe.rage = foe.rageMax! - 1;
      return run([me], [foe], 5, 3).lines.filter((l) => l.attacker.endsWith('#d') && l.action === 'skill').length;
    };
    expect(foeSkills(true)).toBe(0);
    expect(foeSkills(false)).toBeGreaterThan(0);
  });

  it('지속 보호막은 끝나면 남은 만큼 사라진다', () => {
    const u = makeUnit('long_spear', 6, 'attacker', 'a');
    u.shield = 50;
    u.fx.timedShields = [{ amt: 30, until: 2 }];
    talentHooks.roundStartShieldFx(u, 3, () => {});
    expect(u.shield).toBe(20);
    expect(u.fx.timedShields).toEqual([]);
  });

  it('검&방패 돌파: 멧돼지 기사 처치 스택당 공격력 +0.5·HP +5, 레벨별 상한', () => {
    const squad = { soldierId: 'greatsword_shield', level: 1, count: 1, heroId: null } as unknown as SquadUnit;
    expect(breakthroughOf({ breakthroughStacks: 4 } as GameState, squad)).toEqual({ atkFlat: 2, hpFlat: 20 });
    // Lv1 상한 10스택
    expect(breakthroughOf({ breakthroughStacks: 9 } as GameState, squad)).toEqual({ atkFlat: 4.5, hpFlat: 45 });
    expect(breakthroughOf({ breakthroughStacks: 0 } as GameState, squad)).toBeNull();
    expect(breakthroughOf({ breakthroughStacks: 4 } as GameState, { ...squad, soldierId: 'long_spear' })).toBeNull();
  });
});
