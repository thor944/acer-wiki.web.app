/**
 * 병과 상성(압도) 엣지 케이스 — 피해 감소 경계·최소 피해·회피·보호막·고정 피해와의 상호작용.
 * 기준: 기획팀 엣지 케이스 목록(창→기→방패→궁→창 ±40%, 피해 감소 20%p 무시, 기병 활 ±20%·10%p).
 */
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import type { CombatEffect } from '../src/spec/combat-effects';
import { makeUnit, simulateBattle } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';

interface DuelOpts {
  atkEffects?: CombatEffect[];
  defEffects?: CombatEffect[];
  defReduction?: number;
  atk?: number;
  defHp?: number;
  maxRounds?: number;
}

function duel(atkId: string, defId: string, o: DuelOpts = {}) {
  const a = makeUnit(atkId, 1, 'attacker', 'a', { attackSpeed: 9, atk: o.atk, effects: o.atkEffects });
  const d = makeUnit(defId, 1, 'defender', 'd', {
    attackSpeed: 1,
    hp: o.defHp ?? 9999,
    effects: o.defEffects,
    mods: o.defReduction !== undefined ? { damageReduction: o.defReduction } : undefined,
  });
  const report = simulateBattle([a], [d], specs.battle, mulberry32(1), { maxRounds: o.maxRounds ?? 30 });
  const mine = report.lines.filter((l) => l.attacker === a.id && l.skill === null);
  const first = mine.find((l) => l.action === 'attack');
  return { a, d, report, mine, damage: first?.damage ?? -1 };
}

const spearVsCav = (o: DuelOpts = {}) => duel('long_spear', 'cavalry_sword', o);

describe('피해 감소 경계값 (무시는 0 아래로 내려가지 않는다)', () => {
  it('피해 감소 10% vs 무시 20%p → 0% (피해가 거꾸로 늘지 않는다)', () => {
    const r = spearVsCav({ defReduction: 0.1 });
    expect(r.damage).toBe(Math.round(r.a.atk * 1.4));
  });

  it('피해 감소 0% vs 무시 20%p → 0%', () => {
    const r = spearVsCav({ defReduction: 0 });
    expect(r.damage).toBe(Math.round(r.a.atk * 1.4));
  });

  it('피해 감소 50%: 일반 우위는 30% 적용, 기병 활은 40% 적용', () => {
    const spear = spearVsCav({ defReduction: 0.5 });
    expect(spear.damage).toBe(Math.round(spear.a.atk * 1.4 * 0.7));
    const bow = duel('cavalry_bow', 'sword_shield', { defReduction: 0.5 });
    expect(bow.damage).toBe(Math.round(bow.a.atk * 1.2 * 0.6));
  });

  it('피해 감소 100%: 상한 없이 무시 20%p → 80% 적용, 무관이면 100%(최소 피해 1)', () => {
    const adv = spearVsCav({ defReduction: 1, atk: 100 });
    expect(adv.damage).toBe(Math.round(100 * 1.4 * 0.2));
    const neutral = duel('long_spear', 'sword_shield', { defReduction: 1, atk: 100 });
    expect(neutral.damage).toBe(1);
  });

  it('피해 감소는 곱연산으로 겹친다: 60% + 60% → 84%(16% 피격), 우위면 64%(36% 피격)', () => {
    const sixty: CombatEffect[] = [{ kind: 'damageReductionPct', value: 60, scope: 'unit' }];
    const neutral = duel('long_spear', 'sword_shield', { defReduction: 0.6, defEffects: sixty, atk: 100 });
    expect(neutral.damage).toBe(16);
    const adv = spearVsCav({ defReduction: 0.6, defEffects: sixty, atk: 100 });
    expect(adv.damage).toBe(Math.round(100 * 1.4 * 0.36));
  });

  it('열세 공격은 피해 감소를 무시하지 않는다', () => {
    const r = duel('cavalry_sword', 'long_spear', { defReduction: 0.5, atk: 100 });
    expect(r.damage).toBe(Math.round(100 * 0.6 * 0.5));
  });
});

describe('최소 피해', () => {
  it('열세 −40% + 높은 피해 감소로 0이 되어도 최소 피해 1', () => {
    const r = duel('longbow', 'sword_shield', { atk: 1, defReduction: 0.9 });
    expect(specs.battle.design.damage.minDamage).toBe(1);
    expect(r.damage).toBe(1);
  });
});

describe('회피', () => {
  const evade: CombatEffect[] = [{ kind: 'evasionPct', value: 100, scope: 'unit' }];

  it('회피하면 우위 공격도 피해 0 — 보호막·HP 모두 그대로', () => {
    const r = spearVsCav({ defEffects: [...evade, { kind: 'startShieldPctMaxHp', value: 50, scope: 'unit' }], maxRounds: 3 });
    expect(r.mine.length).toBeGreaterThan(0);
    expect(r.mine.every((l) => l.action === 'evade' && l.damage === 0)).toBe(true);
    expect(r.d.hp).toBe(r.d.hpMax);
    expect(r.d.shield).toBe(Math.round(r.d.hpMax * 0.5));
  });

  it('회피 무시로 명중하면 상성이 정상 적용된다', () => {
    const r = spearVsCav({ defEffects: evade, atkEffects: [{ kind: 'ignoreEvasionPct', value: 100, scope: 'unit' }] });
    expect(r.damage).toBe(Math.round(r.a.atk * 1.4));
  });
});

describe('보호막', () => {
  const shield = (pct: number): CombatEffect[] => [{ kind: 'startShieldPctMaxHp', value: pct, scope: 'unit' }];

  it('보호막이 있어도 상성 피해량은 같다(한 번만 반영)', () => {
    const base = spearVsCav({ atk: 100 });
    const r = spearVsCav({ atk: 100, defEffects: shield(50) });
    expect(base.damage).toBe(140);
    expect(r.damage).toBe(140);
  });

  it('상성 피해는 보호막이 먼저 흡수한다 — 한 방에 죽을 HP 라도 보호막이 있으면 버틴다', () => {
    const bare = spearVsCav({ atk: 100, defHp: 140 });
    expect(bare.mine[0].killed).toBe(true);
    const r = spearVsCav({ atk: 100, defHp: 140, defEffects: shield(100) });
    expect(r.mine[0].damage).toBe(140);
    expect(r.mine[0].killed).toBe(false);
  });

  it('보호막을 넘는 피해는 HP 로 넘어간다', () => {
    // HP 140·보호막 1%(1) → 첫 타 140 중 1 흡수·HP 1 남음 → 둘째 타에 쓰러짐
    const r = spearVsCav({ atk: 100, defHp: 140, defEffects: shield(1) });
    const hits = r.report.lines.filter((l) => l.target === r.d.id && l.damage > 0);
    expect(hits[0].damage).toBe(140);
    expect(hits[0].killed).toBe(false);
    expect(hits[1].killed).toBe(true);
  });
});

describe('고정 피해와 상성 — 원작: 공격력 기반만 적용, HP %는 미적용', () => {
  it('공격력 기반 추가 고정 피해(확률 고정)는 상성 배율을 받는다: 우위 ×1.4·무관 ×1·열세 ×0.6', () => {
    const proc: CombatEffect[] = [{ kind: 'procFixedAtkPct', value: 100, chancePct: 100, scope: 'unit' }];
    const adv = spearVsCav({ atk: 100 });
    const advProc = spearVsCav({ atk: 100, atkEffects: proc });
    const neu = duel('long_spear', 'sword_shield', { atk: 100 });
    const neuProc = duel('long_spear', 'sword_shield', { atk: 100, atkEffects: proc });
    const dis = duel('cavalry_sword', 'long_spear', { atk: 100 });
    const disProc = duel('cavalry_sword', 'long_spear', { atk: 100, atkEffects: proc });
    expect(advProc.damage - adv.damage).toBe(140);
    expect(neuProc.damage - neu.damage).toBe(100);
    expect(disProc.damage - dis.damage).toBe(60);
  });

  it('최대 HP % 고정 피해는 상성을 받지 않고 피해 감소도 무시한다', () => {
    const maxHp: CombatEffect[] = [{ kind: 'maxHpFixedPct', value: 10, chancePct: 100, scope: 'unit' }];
    const extra = (atkId: string, defId: string) => {
      const plain = duel(atkId, defId, { atk: 100, defHp: 1000, defReduction: 0.5 });
      const withFx = duel(atkId, defId, { atk: 100, defHp: 1000, defReduction: 0.5, atkEffects: maxHp });
      return withFx.damage - plain.damage;
    };
    expect(extra('long_spear', 'cavalry_sword')).toBe(100);
    expect(extra('long_spear', 'sword_shield')).toBe(100);
    expect(extra('cavalry_sword', 'long_spear')).toBe(100);
  });

  it('현재 HP % 추가 피해도 상성을 받지 않는다(낭아봉)', () => {
    const cur: CombatEffect[] = [{ kind: 'currentHpBonusPct', value: 10, scope: 'unit' }];
    const extra = (atkId: string, defId: string) =>
      duel(atkId, defId, { atk: 100, defHp: 1000, atkEffects: cur }).damage - duel(atkId, defId, { atk: 100, defHp: 1000 }).damage;
    expect(extra('long_spear', 'cavalry_sword')).toBe(100);
    expect(extra('cavalry_sword', 'long_spear')).toBe(100);
  });

  it('기병 활 → 방패병: 추가 고정 피해 ×1.2', () => {
    const proc: CombatEffect[] = [{ kind: 'procFixedAtkPct', value: 100, chancePct: 100, scope: 'unit' }];
    const plain = duel('cavalry_bow', 'sword_shield', { atk: 100 });
    const withFx = duel('cavalry_bow', 'sword_shield', { atk: 100, atkEffects: proc });
    expect(withFx.damage - plain.damage).toBe(120);
  });

  it('고정 전환(fixedConvertPct) 부분도 피해 감소는 무시하고 상성 배율은 받는다', () => {
    const conv: CombatEffect[] = [{ kind: 'fixedConvertPct', value: 100, scope: 'unit' }];
    const adv = spearVsCav({ atk: 100, defReduction: 0.5, atkEffects: conv });
    expect(adv.damage).toBe(140);
    const dis = duel('cavalry_sword', 'long_spear', { atk: 100, defReduction: 0.5, atkEffects: conv });
    expect(dis.damage).toBe(60);
  });
});

describe('대상별 개별 판정', () => {
  it('같은 공격자라도 대상 병과마다 우위·무관·열세가 따로 들어간다', () => {
    const dmg = (defId: string) => duel('long_spear', defId, { atk: 100 }).damage;
    expect(dmg('cavalry_sword')).toBe(140);
    expect(dmg('sword_shield')).toBe(100);
    expect(dmg('longbow')).toBe(60);
  });
});

