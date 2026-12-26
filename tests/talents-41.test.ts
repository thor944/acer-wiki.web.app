import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import type { BattleReportLine } from '../src/core/types';
import type { CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';

/**
 * 원작 동일화 재능 ④-1(2026-12-27): 병종 스킬 없이 엔진 조건만으로 되는 재능 23개를 연결한다
 * (주변 아군 없음·적/아군 전사·이동 중첩·분노 상한 초과·건물 공격 회피·보호막·고정 피해 회복·맥도 압도).
 */
const rules = specs.battle;
const run = (a: Unit[], d: Unit[], seed = 1, maxRounds = 8) => simulateBattle(a, d, rules, mulberry32(seed), { maxRounds });
const eff = (kind: CombatEffect['kind'], value: number, extra: Partial<CombatEffect> = {}): CombatEffect => ({ kind, value, scope: 'unit', ...extra });
const talents = () =>
  specs.talentEffects.heroes.flatMap((h) => Object.values(h.tiers).flatMap((rows) => rows as Array<{ text: string; effects: CombatEffect[]; inert?: string }>));

describe('재능 ④-1 스펙 연결', () => {
  it('일반 조건 재능 23개가 수치 효과로 바뀌고 미연결은 97개가 남는다', () => {
    const rows = talents();
    expect(rows.filter((r) => r.inert).length).toBeLessThanOrEqual(97);
    const find = (text: string) => rows.find((r) => r.text === text)!.effects;
    expect(find('기병(창)이 피격당해 고정 피해를 받을 시, 그 피해의 30%에 해당하는 HP를 회복한다')).toEqual([
      { kind: 'healOnFixedTakenPct', value: 30, scope: 'army', soldierId: 'cavalry_spear' },
    ]);
    expect(find('병사(도끼&방패)가 HP를 2% 잃을 때마다 흡혈을 1% 획득한다')[0]).toMatchObject({ kind: 'lifestealPerMissingHp', value: 1, extra: 2, soldierId: 'axe_shield' });
    expect(find('기병이 주변에 아군이 없는 대상에게 주는 피해 +20%')[0]).toMatchObject({ kind: 'dealtVsIsolatedPct', value: 20, classId: 'cavalry' });
    expect(find('방패병 주변에 아군이 없을 시 받는 피해 -20%')[0]).toMatchObject({ kind: 'takenWhenIsolatedPct', value: -20, classId: 'shield' });
    expect(find('적이 전사할 시 1칸 내 최대 4명의 아군 공격력 +1 (최대 20회 중첩 가능)')[0]).toMatchObject({
      kind: 'enemyDeathAtkFlat', value: 1, extra: 1, targets: 4, maxStacks: 20, scope: 'army',
    });
    expect(find('기병(활)이 1칸 이동할 때마다 공격력 +1% (최대 50회 중첩 가능)')[0]).toMatchObject({ kind: 'atkPctPerMove', value: 1, maxStacks: 50 });
    expect(find('병사(맥도)의 기병 압도 효과를 60%(으)로 변경한다')[0]).toMatchObject({ kind: 'counterAtkPctSet', value: 60, soldierId: 'mo_dao' });
    expect(find('아군 전원이 20% 확률로 건물의 공격을 회피한다')[0]).toMatchObject({ kind: 'evadeBuildingPct', value: 20, scope: 'army' });
  });
});

describe('재능 ④-1 전투 동작', () => {
  it('건물 공격 회피 100%면 건물에게 한 대도 맞지 않는다', () => {
    const tower = makeUnit('longbow', 6, 'attacker', 'w');
    tower.classId = 'building';
    const me = makeUnit('heavy_shield', 6, 'defender', 'd', { effects: [eff('evadeBuildingPct', 100)] });
    const report = run([tower], [me], 1, 4);
    expect(report.lines.filter((l) => l.attacker.endsWith('#w') && l.damage > 0)).toEqual([]);
    expect(report.lines.some((l) => l.attacker.endsWith('#w') && l.action === 'evade')).toBe(true);
  });

  it('주변에 아군이 없는 방패병은 받는 피해가 20% 준다', () => {
    const firstHit = (effects: CombatEffect[]) => {
      const report = run([makeUnit('long_spear', 6, 'attacker', 'a')], [makeUnit('heavy_shield', 6, 'defender', 'd', { effects })], 7, 3);
      return report.lines.find((l) => l.target.endsWith('#d') && l.action === 'attack')!.damage;
    };
    expect(firstHit([eff('takenWhenIsolatedPct', -20)])).toBeLessThan(firstHit([]));
  });

  it('맥도 압도 60%: 기병을 칠 때 피해가 더 크다', () => {
    const firstHit = (effects: CombatEffect[]) => {
      const report = run([makeUnit('mo_dao', 6, 'attacker', 'a', { effects })], [makeUnit('heavy_cavalry', 6, 'defender', 'd')], 8, 3);
      return report.lines.find((l) => l.attacker.endsWith('#a') && l.damage > 0)!.damage;
    };
    expect(firstHit([eff('counterAtkPctSet', 60)])).toBeGreaterThan(firstHit([]));
  });

  it('기병(도끼): 보호막에 준 피해만큼 보호막을 얻고, 깨면 주변 적에게 고정 피해', () => {
    const axe = makeUnit('cavalry_axe', 6, 'attacker', 'a', { effects: [eff('shieldStealPct', 100), eff('shieldBreakSplashPct', 100, { extra: 1, targets: 4 })] });
    const [hit, near] = [1, 2].map((i) => makeUnit('long_spear', 6, 'defender', `d${i}`));
    hit.shield = 0; // 30 이 있던 보호막을 방금 다 깎았다
    const lines: BattleReportLine[] = [];
    talentHooks.shieldHitKit(axe, hit, 30, 1, [hit, near], (l) => lines.push(l));
    expect(axe.shield).toBe(30);
    expect(lines).toMatchObject([{ target: near.id, damage: 30, skill: '보호막 파괴' }]);
    expect(near.hp).toBe(near.hpMax - 30);
    // 아직 남은 보호막이면 흡수분만 얻고 폭발은 없다
    const lines2: BattleReportLine[] = [];
    hit.shield = 10;
    talentHooks.shieldHitKit(axe, hit, 30, 1, [hit, near], (l) => lines2.push(l));
    expect(axe.shield).toBe(50);
    expect(lines2).toEqual([]);
  });

  it('적이 전사하면 1칸 내 아군 공격력 중첩, 아군이 전사하면 1칸 내 아군 최대 HP 중첩', () => {
    const killer = makeUnit('long_sword', 6, 'attacker', 'a', { effects: [eff('enemyDeathAtkFlat', 1, { extra: 1, targets: 4, maxStacks: 20 })] });
    const dead = makeUnit('long_spear', 1, 'defender', 'd1');
    const mate = makeUnit('heavy_shield', 6, 'defender', 'd2', { effects: [eff('allyDeathHpFlat', 10, { extra: 1, targets: 4, maxStacks: 20 })] });
    const far = makeUnit('heavy_shield', 6, 'defender', 'd3');
    killer.spot = { col: 1, row: 0, r: 0 };
    dead.spot = { col: 0, row: 0, r: 0 };
    mate.spot = { col: 0, row: 1, r: 0 };
    far.spot = { col: 0, row: 5, r: 0 };
    dead.hp = 0;
    const hpMax = mate.hpMax;
    talentHooks.onUnitDeath(dead, [dead, mate, far], [killer], 1, () => {});
    expect(killer.fx.deathAtkStacks).toBe(1);
    expect(mate.hpMax).toBe(hpMax + 10);
    expect(far.fx.deathHpStacks).toBe(0);
  });

  it('분노 상한 초과: 상한의 2배까지 모으고, 주변 다른 부대가 없으면 고립', () => {
    const u = makeUnit('long_sword', 6, 'attacker', 'a', { effects: [eff('rageOverflow', 1)] });
    expect(talentHooks.rageCap(u)).toBe(u.rageMax! * 2);
    expect(talentHooks.rageCap(makeUnit('long_sword', 6, 'attacker', 'b'))).toBe(u.rageMax);
    const mate = makeUnit('long_sword', 6, 'attacker', 'c');
    u.spot = { col: 0, row: 0, r: 0 };
    mate.spot = { col: 0, row: 2, r: 0 };
    expect(talentHooks.isolated(u, [u, mate])).toBe(true);
    mate.spot = { col: 0, row: 1, r: 0 };
    expect(talentHooks.isolated(u, [u, mate])).toBe(false);
  });

  it('기병(창): 공격받아 고정 피해를 받으면 그 30%를 회복한다', () => {
    const heals = (effects: CombatEffect[]) => {
      const hitter = makeUnit('long_spear', 6, 'attacker', 'a', { effects: [eff('maxHpFixedPct', 10, { chancePct: 100 })] });
      const me = makeUnit('cavalry_spear', 6, 'defender', 'd', { effects });
      me.hp = me.hpMax = 5000;
      // 받은 피해 합(회복 줄은 음수) — 회복이 있으면 순손실이 줄어든다
      const report = run([hitter], [me], 12, 3);
      return report.lines.filter((l) => l.target.endsWith('#d')).reduce((n, l) => n + l.damage, 0);
    };
    expect(heals([eff('healOnFixedTakenPct', 30)])).toBeLessThan(heals([]));
  });
});
