import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import {
  applyIgnoreReduction,
  dominanceText,
  getCounterMatchup,
  getCounterModifiers,
  summarizeMatchup,
} from '../src/core/classCounter';
import { affinityMul, makeUnit, simulateBattle } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';

const CYCLE: [string, string, string][] = [
  ['spear', 'cavalry', '기병 압도'],
  ['cavalry', 'shield', '방패병 압도'],
  ['shield', 'bow', '궁병 압도'],
  ['bow', 'spear', '창병 압도'],
];
const CLASSES = ['spear', 'shield', 'bow', 'cavalry'];

describe('병과 상성(압도) — 4병과 순환', () => {
  it.each(CYCLE)('%s → %s 우위: 공격력 +40%, 피해 감소 20% 무시', (a, d, label) => {
    expect(getCounterMatchup(a, d)).toBe('advantage');
    expect(getCounterModifiers({ classId: a }, { classId: d })).toEqual({ atkModPct: 40, ignoreDmgReductionPct: 20, flatAtkBonus: 0, label });
  });

  it.each(CYCLE)('%s ← %s 역상성: 공격자 공격력 -40%', (a, d, label) => {
    // d 가 a 를 공격 = 열세 병과의 공격
    expect(getCounterMatchup(d, a)).toBe('disadvantage');
    expect(getCounterModifiers({ classId: d }, { classId: a })).toEqual({ atkModPct: -40, ignoreDmgReductionPct: 0, flatAtkBonus: 0, label });
  });

  it('같은 병과·대각선(창병↔방패병, 궁병↔기병)은 보정 0', () => {
    const neutral = [
      ...CLASSES.map((c) => [c, c]),
      ['spear', 'shield'],
      ['shield', 'spear'],
      ['bow', 'cavalry'],
      ['cavalry', 'bow'],
    ];
    for (const [a, d] of neutral) {
      expect(getCounterMatchup(a, d)).toBe('neutral');
      expect(getCounterModifiers({ classId: a }, { classId: d })).toEqual({ atkModPct: 0, ignoreDmgReductionPct: 0, flatAtkBonus: 0, label: null });
    }
  });

  it('4×4 전수: 우위 4 · 열세 4 · 무관 8', () => {
    const counts = { advantage: 0, disadvantage: 0, neutral: 0 };
    for (const a of CLASSES) for (const d of CLASSES) counts[getCounterMatchup(a, d)] += 1;
    expect(counts).toEqual({ advantage: 4, disadvantage: 4, neutral: 8 });
  });

  it('야수·병기는 상성 없음', () => {
    expect(getCounterMatchup('monster', 'spear')).toBe('neutral');
    expect(getCounterMatchup('siege', 'cavalry')).toBe('neutral');
    expect(getCounterModifiers({ classId: 'spear', soldierId: 'long_spear' }, { classId: 'monster' }).atkModPct).toBe(0);
  });
});

describe('예외: 기병 활 · 투석차', () => {
  const cavBow = { classId: 'cavalry', soldierId: 'cavalry_bow' };
  const shield = { classId: 'shield', soldierId: 'sword_shield' };

  it('기병 활이 방패병을 공격: +20%, 피해 감소 10% 무시', () => {
    expect(getCounterModifiers(cavBow, shield)).toEqual({ atkModPct: 20, ignoreDmgReductionPct: 10, flatAtkBonus: 0, label: '방패병 압도' });
  });

  it('방패병이 기병 활을 공격: 공격자 -20% (일반 기병이면 -40%)', () => {
    expect(getCounterModifiers(shield, cavBow).atkModPct).toBe(-20);
    expect(getCounterModifiers(shield, { classId: 'cavalry', soldierId: 'cavalry_sword' }).atkModPct).toBe(-40);
  });

  it('기병 활도 창병에게는 일반 기병처럼 당한다(창병 +40%)', () => {
    expect(getCounterModifiers({ classId: 'spear', soldierId: 'long_spear' }, cavBow).atkModPct).toBe(40);
  });

  it('투석차: 건물 공격 시 +2, 일반 유닛 공격은 0', () => {
    const cat = { classId: 'siege', soldierId: 'catapult' };
    expect(getCounterModifiers(cat, shield, { vsBuilding: true })).toEqual({ atkModPct: 0, ignoreDmgReductionPct: 0, flatAtkBonus: 2, label: '건물 압도' });
    expect(getCounterModifiers(cat, shield)).toEqual({ atkModPct: 0, ignoreDmgReductionPct: 0, flatAtkBonus: 0, label: null });
    // 쇠뇌차·일반 병사는 건물이어도 0
    expect(getCounterModifiers({ classId: 'siege', soldierId: 'ballista_cart' }, shield, { vsBuilding: true }).flatAtkBonus).toBe(0);
    expect(getCounterModifiers({ classId: 'spear', soldierId: 'long_spear' }, shield, { vsBuilding: true }).flatAtkBonus).toBe(0);
  });
});

describe('피해 감소 무시 하한 · 중복 방지', () => {
  it('Math.max(0, 감소 − 무시)', () => {
    expect(applyIgnoreReduction(0.3, 0.2)).toBeCloseTo(0.1);
    expect(applyIgnoreReduction(0.1, 0.2)).toBe(0);
    expect(applyIgnoreReduction(0, 0.2)).toBe(0);
  });

  it('우위와 열세는 한 판정에 동시에 들어가지 않는다', () => {
    for (const a of CLASSES) {
      for (const d of CLASSES) {
        const m = getCounterModifiers({ classId: a }, { classId: d });
        expect([40, -40, 0]).toContain(m.atkModPct);
        // 열세 판정은 무시 %p 가 없다
        if (m.atkModPct < 0) expect(m.ignoreDmgReductionPct).toBe(0);
      }
    }
  });

  it('battle.affinityMul 도 같은 함수에서 나온다', () => {
    expect(affinityMul(specs.battle, 'spear', 'cavalry')).toBeCloseTo(1.4);
    expect(affinityMul(specs.battle, 'cavalry', 'spear')).toBeCloseTo(0.6);
    expect(affinityMul(specs.battle, 'spear', 'shield')).toBe(1);
  });
});

describe('전투 피해에 연결', () => {
  const rng = () => mulberry32(1);
  const firstHit = (atkId: string, defId: string, opts: { fortified?: boolean } = {}) => {
    const a = makeUnit(atkId, 1, 'attacker', 'a', { attackSpeed: 9 });
    const d = makeUnit(defId, 1, 'defender', 'd', { attackSpeed: 1, hp: 9999 });
    const report = simulateBattle([a], [d], specs.battle, rng(), { maxRounds: 30, defenderFortified: opts.fortified });
    const line = report.lines.find((l) => l.attacker === a.id && l.damage > 0 && l.skill === null);
    return { atk: a.atk, damage: line?.damage ?? -1 };
  };

  it('방패병 → 궁병: 공격력 ×1.4 (이전 설계값 방패 피해 감소 20% 는 없앴다)', () => {
    const r = firstHit('sword_shield', 'longbow');
    expect(r.damage).toBe(Math.round(r.atk * 1.4));
  });

  it('궁병 → 방패병: 공격력 ×0.6', () => {
    const r = firstHit('longbow', 'sword_shield');
    expect(r.damage).toBe(Math.round(r.atk * 0.6));
  });

  it('기병 → 방패병 ×1.4, 기병 활 → 방패병 ×1.2', () => {
    const cav = firstHit('cavalry_sword', 'sword_shield');
    expect(cav.damage).toBe(Math.round(cav.atk * 1.4));
    const bow = firstHit('cavalry_bow', 'sword_shield');
    expect(bow.damage).toBe(Math.round(bow.atk * 1.2));
  });

  it('기병 → 궁병은 대각선이라 보정 없음', () => {
    const r = firstHit('cavalry_sword', 'longbow');
    expect(r.damage).toBe(r.atk);
  });

  it('투석차는 건물 안 수비군을 칠 때 공격력 +2', () => {
    const open = firstHit('catapult', 'sword_shield');
    const fort = firstHit('catapult', 'sword_shield', { fortified: true });
    expect(open.damage).toBe(open.atk);
    expect(fort.damage).toBe(open.atk + 2);
  });
});

describe('상세 문구 · 출정 요약', () => {
  const soldier = (id: string) => specs.soldiers.soldiers.find((s) => s.id === id)!;

  it('일반 병사 · 기병 활 · 투석차 문구', () => {
    expect(dominanceText(soldier('long_spear'))).toEqual({
      name: '기병 압도',
      text: '기병 공격 시 공격력 +40%, 피해 감소 20% 무시 / 기병에게 피격 시 공격자 공격력 -40%',
    });
    expect(dominanceText(soldier('cavalry_bow'))).toEqual({
      name: '방패병 압도',
      text: '방패병 공격 시 공격력 +20%, 피해 감소 10% 무시 / 방패병에게 피격 시 공격자 공격력 -20%',
    });
    expect(dominanceText(soldier('catapult'))).toEqual({ name: '건물 압도', text: '건물 공격 시 공격력 +2' });
    expect(dominanceText(soldier('ballista_cart'))).toBeNull();
  });

  it('스펙 패시브 이름과 문구의 압도 대상이 일치한다', () => {
    for (const s of specs.soldiers.soldiers) {
      const passive = s.skills.find((k) => k.name.endsWith('압도'));
      expect(dominanceText(s)?.name ?? null).toBe(passive?.name ?? null);
    }
  });

  it('summarizeMatchup', () => {
    expect(summarizeMatchup(['spear'], ['cavalry'])).toBe('advantage');
    expect(summarizeMatchup(['spear'], ['bow'])).toBe('disadvantage');
    expect(summarizeMatchup(['spear', 'shield'], ['cavalry'])).toBe('mixed');
    expect(summarizeMatchup(['spear'], ['shield', 'monster'])).toBe('neutral');
  });
});
