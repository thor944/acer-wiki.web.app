import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, takenMultipliers, talentHooks } from '../src/core/battle';
import type { CombatEffect } from '../src/core/effects';

import { soldierById, soldierLevelStats } from '../src/spec';
import { mulberry32 } from '../src/core/rng';

/** 원작 전투 계산식(공략 '[장인은 디테일①] 인게임 각종 매커니즘', Muse #215). */
describe('전투 계산식 원작 동일화', () => {
  it('%공격력은 합산한다: 공격력 × (1 + Σ%공격력) + 고정치', () => {
    const base = soldierLevelStats(soldierById('long_spear'), 6).atk;
    const u = makeUnit('long_spear', 6, 'attacker', 'a', {
      effects: [
        { kind: 'atkPct', value: 50, scope: 'unit' },
        { kind: 'atkPct', value: 50, scope: 'unit' },
        { kind: 'atkFlat', value: 3, scope: 'unit' },
      ],
    });
    expect(u.atk).toBe(Math.round(base * 2 + 3));
  });

  it('회피는 출처마다 독립 판정(1-(1-a)(1-b)): 50%+50% = 75%', () => {
    let evades = 0;
    let swings = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const me = makeUnit('heavy_shield', 6, 'defender', 'd', { effects: [{ kind: 'evasionPct', value: 50, scope: 'unit' }, { kind: 'evasionPct', value: 50, scope: 'unit' }] });
      me.hp = me.hpMax = 99999;
      const r = simulateBattle([makeUnit('long_spear', 6, 'attacker', 'a')], [me], specs.battle, mulberry32(seed), { maxRounds: 10 });
      for (const l of r.lines) {
        if (!l.attacker.endsWith('#a') || !l.target.endsWith('#d')) continue;
        if (l.action === 'evade') evades += 1;
        if (l.action === 'evade' || l.action === 'attack' || l.action === 'skill') swings += 1;
      }
    }
    const rate = evades / swings;
    expect(rate).toBeGreaterThan(0.65);
    expect(rate).toBeLessThan(0.85);
  });

  it('피해 증가는 스킬 계수에 더한다: 기본 공격 피해 증가 +100% 는 정확히 2배', () => {
    const hit = (effects: { kind: 'dealtPct'; value: number; scope: 'unit' }[]) => {
      const foe = makeUnit('long_spear', 1, 'defender', 'd');
      foe.hp = foe.hpMax = 99999;
      const r = simulateBattle([makeUnit('long_spear', 1, 'attacker', 'a', { effects })], [foe], specs.battle, mulberry32(1), { maxRounds: 3 });
      return r.lines.find((l) => l.action === 'attack' && l.attacker.endsWith('#a'))!.damage;
    };
    expect(hit([{ kind: 'dealtPct', value: 50, scope: 'unit' }, { kind: 'dealtPct', value: 50, scope: 'unit' }])).toBe(hit([]) * 2);
  });

  // 원작 전투 메커니즘(대표 제공 화면, Muse #292)
  it('피해 감소는 출처마다 곱연산, 받는 피해 증가는 합연산', () => {
    expect(takenMultipliers([-30, -30, -20]).mul).toBeCloseTo(0.7 * 0.7 * 0.8, 10);
    expect(takenMultipliers([30, 30, 20]).mul).toBeCloseTo(1.8, 10);
    // 섞이면 (1+Σ증가) × Π(1-감소), 고정 피해용 up 은 증가분만
    const m = takenMultipliers([20, -50]);
    expect(m.mul).toBeCloseTo(1.2 * 0.5, 10);
    expect(m.up).toBeCloseTo(1.2, 10);
  });

  const firstHit = (atk: CombatEffect[], def: CombatEffect[]) => {
    const foe = makeUnit('long_spear', 6, 'defender', 'd', { effects: def });
    foe.hp = foe.hpMax = 999999;
    const me = makeUnit('long_spear', 6, 'attacker', 'a', { effects: atk });
    me.atk *= 20;
    const r = simulateBattle([me], [foe], specs.battle, mulberry32(1), { maxRounds: 3 });
    return r.lines.find((l) => l.action === 'attack' && l.attacker.endsWith('#a'))!.damage;
  };
  const taken = (value: number): CombatEffect => ({ kind: 'takenPct', value, scope: 'unit' });

  it('재능·장비 받는 피해 감소 30%·30%·20% = 원래의 39.2%(합연산 20% 아님)', () => {
    const base = firstHit([], []);
    const cut = firstHit([], [taken(-30), taken(-30), taken(-20)]);
    expect(Math.abs(cut - base * 0.392)).toBeLessThanOrEqual(1);
  });

  it('고정 피해는 피해 감소를 받지 않고, 받는 피해 증가는 받는다', () => {
    const fixed: CombatEffect[] = [{ kind: 'fixedConvertPct', value: 100, scope: 'unit' }];
    const plain = firstHit(fixed, []);
    expect(firstHit(fixed, [taken(-50)])).toBe(plain);
    expect(firstHit(fixed, [taken(-30), taken(-30)])).toBe(plain);
    expect(Math.abs(firstHit(fixed, [taken(50)]) - plain * 1.5)).toBeLessThanOrEqual(1);
  });

  it('회피는 장비 판정 후 스킬 판정: 장비·재능 회피를 따로 묶는다', () => {
    const gear: CombatEffect = { kind: 'evasionPct', value: 30, scope: 'unit', origin: 'equipment' };
    const talent: CombatEffect = { kind: 'evasionPct', value: 50, scope: 'unit' };
    const u = makeUnit('heavy_shield', 6, 'defender', 'd', { effects: [gear, talent, { kind: 'gearEvasionBonusPct', value: 10, scope: 'unit' }] });
    // 전속 장비 회피 보너스는 장비 묶음에만
    expect(talentHooks.evasionOf(u, 1)).toEqual({ gear: 40, skill: 50 });
    // 회피 무시 50% 는 두 묶음 모두 반으로
    const ignored = talentHooks.evasionOf(u, 1, 50);
    expect(ignored.gear).toBeCloseTo(20, 9);
    expect(ignored.skill).toBeCloseTo(25, 9);
    const noGear = makeUnit('heavy_shield', 6, 'defender', 'e', { effects: [talent, { kind: 'gearEvasionBonusPct', value: 10, scope: 'unit' }] });
    expect(talentHooks.evasionOf(noGear, 1)).toEqual({ gear: 0, skill: 50 });
  });
});
