import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { affinityMul, makeUnit, simulateBattle } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';

const rng = () => mulberry32(1);

describe('턴제 오토배틀 (MVP 규칙)', () => {
  it('같은 입력이면 항상 같은 결과가 나온다', () => {
    const mk = () => [
      simulateBattle([makeUnit('long_spear', 1, 'attacker', 'a1')], [makeUnit('long_spear', 1, 'defender', 'd1')], specs.battle, rng()),
      simulateBattle([makeUnit('long_spear', 1, 'attacker', 'a2')], [makeUnit('long_spear', 1, 'defender', 'd2')], specs.battle, rng()),
    ];
    const a = mk();
    expect(a[0].lines.map((l) => l.damage)).toEqual(a[1].lines.map((l) => l.damage));
  });

  it('같은 병종·같은 레벨의 1:1 은 선공 쪽이 이긴다', () => {
    const report = simulateBattle([makeUnit('long_spear', 1, 'attacker', 'a')], [makeUnit('long_spear', 1, 'defender', 'd')], specs.battle, rng());
    expect(report.won).toBe(true);
    expect(report.defenderLosses).toBe(1);
  });

  it('수적으로 우세한 쪽이 이긴다', () => {
    const attackers = [0, 1, 2].map((i) => makeUnit('long_spear', 1, 'attacker', `a${i}`));
    const defender = [makeUnit('long_spear', 1, 'defender', 'd0')];
    const report = simulateBattle(attackers, defender, specs.battle, rng());
    expect(report.won).toBe(true);
    expect(report.attackerLosses).toBeLessThanOrEqual(1);
  });

  it('액티브 스킬은 최대 분노에 도달한 다음 공격에서 발동한다 (장창: 분노 4/6)', () => {
    const attacker = makeUnit('long_spear', 4, 'attacker', 'a'); // Lv4 → 액티브 계수 130%
    const defender = makeUnit('sword_shield', 1, 'defender', 'd'); // HP 265 로 오래 버틴다
    const report = simulateBattle([attacker], [defender], specs.battle, rng());
    const skillHits = report.lines.filter((l) => l.skill !== null);
    expect(skillHits.length).toBeGreaterThan(0);
    expect(skillHits[0].skill).toBe('찌르기');
    // 분노는 공격할 때 +1, 맞을 때도 +1 (위키 규칙). 4 → (피격)5 → (공격)6 → 다음 공격이 스킬.
    const myHits = report.lines.filter((l) => l.attacker === 'long_spear#a');
    expect(myHits.findIndex((l) => l.skill !== null)).toBe(1);
    expect(myHits[1].damage).toBeGreaterThan(myHits[0].damage);
    expect(myHits[1].damage).toBe(Math.round(attacker.atk * 1.3));
  });

  it('분노가 없는 병종(강화 쇠뇌·병기)은 스킬을 쓰지 않는다', () => {
    const attacker = makeUnit('heavy_crossbow', 1, 'attacker', 'a');
    const defender = makeUnit('sword_shield', 1, 'defender', 'd');
    expect(attacker.rage).toBeNull();
    const report = simulateBattle([attacker], [defender], specs.battle, rng());
    // 시위 당기기(패시브: 공격 전 1턴 당김)만 줄에 남고 액티브 스킬은 없다.
    expect(report.lines.filter((l) => l.attacker === 'heavy_crossbow#a').every((l) => l.skill === null || l.skill === '시위 당기기')).toBe(true);
  });

  it('공격 속도가 높은 유닛이 먼저 때린다 (같은 턴 안에서)', () => {
    const fast = makeUnit('cavalry_saber', 1, 'attacker', 'fast'); // 공격 속도 4
    const slow = makeUnit('long_spear', 1, 'defender', 'slow'); // 공격 속도 2
    const report = simulateBattle([fast], [slow], specs.battle, rng());
    expect(report.lines[0].attacker).toBe('cavalry_saber#fast');
  });

  it('창병은 기병에게 +40%, 기병이 창병을 때릴 때는 -40% (기병 압도)', () => {
    expect(affinityMul(specs.battle, 'spear', 'cavalry')).toBeCloseTo(1.4);
    expect(affinityMul(specs.battle, 'spear', 'spear')).toBe(1);
    const spear = makeUnit('long_spear', 1, 'attacker', 's');
    const cav = makeUnit('cavalry_spear', 1, 'defender', 'c');
    const report = simulateBattle([spear], [cav], specs.battle, rng());
    const spearHit = report.lines.find((l) => l.attacker === 'long_spear#s')!;
    expect(spearHit.damage).toBe(Math.round(spear.atk * 1.4));
    // 위키: "기병에게 공격받을 시 공격자의 공격력 -40%" — 창병을 때리는 기병은 60%만 낸다.
    const cavHit = report.lines.find((l) => l.attacker === 'cavalry_spear#c')!;
    expect(cavHit.damage).toBe(Math.round(cav.atk * 0.6));
  });

  it('최대 턴을 넘기면 무승부(won=false)로 끝난다', () => {
    const a = makeUnit('sword_shield', 6, 'attacker', 'a');
    const d = makeUnit('sword_shield', 6, 'defender', 'd');
    const report = simulateBattle([a], [d], { ...specs.battle, design: { ...specs.battle.design, battleTimeoutTurns: 3 } }, rng());
    expect(report.won).toBe(false);
    expect(report.rounds).toBeLessThanOrEqual(3);
  });
});
