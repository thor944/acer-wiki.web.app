import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import type { CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';

/**
 * 원작 동일화 재능 ④-2(2026-12-27): 창병 스킬 동작(위키 레벨 표)을 넣고 그 위에 재능 30개를 연결한다.
 * 투사(5칸 내 가장 먼 대상)·난무(4칸 돌진, 대상마다 2번)·장과 무장 해제(3턴 공격력 -80%)·찌르기 회복·폭풍참 출혈.
 */
const rules = specs.battle;
const run = (a: Unit[], d: Unit[], seed = 1, maxRounds = 8) => simulateBattle(a, d, rules, mulberry32(seed), { maxRounds });
const eff = (kind: CombatEffect['kind'], value: number, extra: Partial<CombatEffect> = {}): CombatEffect => ({ kind, value, scope: 'unit', ...extra });
const rows = () =>
  specs.talentEffects.heroes.flatMap((h) => Object.values(h.tiers).flatMap((r) => r as Array<{ text: string; effects: CombatEffect[]; inert?: string }>));

describe('재능 ④-2 스펙 연결', () => {
  it('창병 재능 30개가 연결되어 미연결은 67개', () => {
    expect(rows().filter((r) => r.inert).length).toBeLessThanOrEqual(67);
    const find = (text: string) => rows().find((r) => r.text === text)!.effects;
    expect(find('병사(쌍창)가 난무 시전 후 공격 받아넘기기 확률이 5% 증가하고, 받아넘기기 후 분노치가 1 증가한다')).toEqual([
      { kind: 'parryPctBonus', value: 5, scope: 'army', soldierId: 'twin_spear' },
      { kind: 'rageOnParry', value: 1, scope: 'army', soldierId: 'twin_spear' },
    ]);
    expect(find('전체 아군이 무장 해제된 대상에게 주는 피해 +20%')[0]).toMatchObject({ kind: 'dealtVsDisarmedPct', value: 20, scope: 'army' });
    expect(find('병사(장창)가 찌르기 공격 시전 시, HP 회복 효과는 [50%*이미 손실한 HP]에 해당하는 값으로 변경된다')[0]).toMatchObject({
      kind: 'skillHealMissingPct', value: 50, soldierId: 'long_spear',
    });
    expect(find('병사(긴창)의 전용 장비 효과는 고정적으로 40명의 병사를 기준으로 계산된다')[0]).toMatchObject({ kind: 'skillAlliesFixed', value: 40 });
  });
});

describe('창병 스킬 동작(위키 레벨 표)', () => {
  it('스킬 사거리: 긴창 투사 5칸, 쌍창 난무 돌진 4칸, 재능 +1', () => {
    expect(talentHooks.skillReach(makeUnit('long_pike', 6, 'attacker', 'a'))).toBe(5);
    expect(talentHooks.skillReach(makeUnit('long_pike', 6, 'attacker', 'a', { effects: [eff('skillReachBonus', 1)] }))).toBe(6);
    expect(talentHooks.skillReach(makeUnit('twin_spear', 6, 'attacker', 'a'))).toBe(4);
    expect(talentHooks.skillReach(makeUnit('long_spear', 6, 'attacker', 'a'))).toBe(1);
  });

  it('난무는 대상마다 2번, 재능 공격 단계 +1 이면 3번', () => {
    expect(talentHooks.skillHitCount(makeUnit('twin_spear', 6, 'attacker', 'a'))).toBe(2);
    expect(talentHooks.skillHitCount(makeUnit('twin_spear', 6, 'attacker', 'a', { effects: [eff('skillHitsBonus', 1)] }))).toBe(3);
    expect(talentHooks.skillHitCount(makeUnit('long_spear', 6, 'attacker', 'a'))).toBe(1);
  });

  it('장과 무장 해제: 스킬을 맞은 적의 공격력이 크게 준다', () => {
    const takenBy = (rage: boolean) => {
      const me = makeUnit('ji_halberd', 6, 'attacker', 'a');
      me.hp = me.hpMax = 99999;
      if (rage) me.rage = me.rageMax;
      else me.rage = 0;
      const foe = makeUnit('long_sword', 6, 'defender', 'd');
      foe.hp = foe.hpMax = 99999;
      return run([me], [foe], 3, 3).lines.filter((l) => l.target.endsWith('#a') && l.damage > 0).reduce((n, l) => n + l.damage, 0);
    };
    expect(takenBy(true)).toBeLessThan(takenBy(false));
  });

  it('장검 재능: 출혈 중인 대상은 회복이 50% 준다', () => {
    const u = makeUnit('long_spear', 6, 'defender', 'd');
    u.hp = 10;
    u.fx.bleeds.push({ dmg: 1, left: 3, src: 'x', healCut: 50 });
    expect(talentHooks.healUnit(u, 100)).toBe(50);
  });

  it('장창 재능: 찌르기 회복이 잃은 HP 의 50% 로 오른다', () => {
    const heal = (effects: CombatEffect[]) => {
      const me = makeUnit('long_spear', 6, 'attacker', 'a', { effects });
      me.rage = me.rageMax;
      me.hp = Math.round(me.hpMax / 2);
      const report = run([me], [makeUnit('heavy_shield', 6, 'defender', 'd')], 4, 1);
      return -(report.lines.find((l) => l.action === 'heal' && l.target.endsWith('#a'))?.damage ?? 0);
    };
    expect(heal([eff('skillHealMissingPct', 50)])).toBeGreaterThan(heal([]));
  });
});
