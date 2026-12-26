import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle } from '../src/core/battle';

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
});
