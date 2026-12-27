import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import type { CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';

/**
 * 원작 동일화 재능 ④-4(2026-12-27): 궁병 스킬 동작(위키 레벨 표)을 넣고 재능 33개를 연결한다.
 * 장궁 분산 사격·쇠뇌 연사·독궁 독화살(중독)·사냥꾼 격려·강화 쇠뇌 시위 당기기/끝까지 당기기/격퇴·화궁 불길.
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

describe('재능 ④-4 스펙 연결', () => {
  it('궁병 재능 33개가 연결되어 미연결은 13개, 강화 쇠뇌 격퇴 장비 연결', () => {
    expect(rows().filter((r) => r.inert).length).toBeLessThanOrEqual(13);
    const find = (text: string) => rows().find((r) => r.text === text)!.effects;
    expect(find('병사(쇠뇌)가 사격을 5회 진행할 때마다 [3%대상의 최대 HP]에 해당하는 추가 피해를 입힌다')[0]).toMatchObject({
      kind: 'everyNthShotMaxHpPct', value: 3, everyRounds: 5, soldierId: 'crossbow',
    });
    expect(find('아군 화염 효과 안의 대상에게 입히는 피해가 20% 증가한다')[0]).toMatchObject({ kind: 'dealtVsBurningPct', value: 20, scope: 'army' });
    expect(find('사냥꾼 전용 장비 효과로 회복하는 아군 HP +5')[0]).toMatchObject({ kind: 'skillHealArmyFlat', value: 5, soldierId: 'hunter' });
    const gear = specs.equipmentEffects.items.find((i) => i.id === 'ex_003')!;
    expect(gear.effects[0]).toMatchObject({ kind: 'knockbackAtMaxRange', value: 1 });
  });
});

describe('궁병 스킬 동작', () => {
  it('쇠뇌 연사: 한 대상에게 3발(100% + 후속) — 일반 공격보다 훨씬 세다', () => {
    const me = tank('crossbow', 'attacker', 'a');
    me.rage = me.rageMax;
    const lines = run([me], [tank('heavy_shield', 'defender', 'd')], 2, 6).lines.filter((l) => l.attacker.endsWith('#a') && l.damage > 0);
    const skill = lines.find((l) => l.action === 'skill')!;
    const normal = lines.find((l) => l.action === 'attack')!;
    expect(skill.damage).toBeGreaterThan(normal.damage * 2);
  });

  it('장궁 분산 사격: 대상 + 6칸 안 2명 추가', () => {
    const me = tank('longbow', 'attacker', 'a');
    me.rage = me.rageMax;
    const foes = [1, 2, 3, 4].map((i) => tank('heavy_shield', 'defender', `d${i}`));
    const report = run([me], foes, 3, 6);
    const first = report.lines.find((l) => l.attacker.endsWith('#a') && l.action === 'skill')!;
    const sameCast = report.lines.filter((l) => l.attacker.endsWith('#a') && l.action === 'skill' && l.round === first.round);
    expect(sameCast.length).toBe(3);
  });

  it('독궁 독화살: 중독이 턴마다 최대 HP % 고정 피해를 준다', () => {
    const me = tank('poison_bow', 'attacker', 'a');
    me.rage = me.rageMax;
    const report = run([me], [tank('heavy_shield', 'defender', 'd')], 4, 4);
    const ticks = report.lines.filter((l) => l.skill === '중독');
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks[0].damage).toBe(Math.round((99999 * 3.5) / 100));
  });

  it('사냥꾼 격려: 적을 치지 않고 공격 범위 안 아군에게 공격력을 준다(1번만)', () => {
    const me = tank('hunter', 'attacker', 'a');
    me.rage = me.rageMax;
    const ally = tank('long_spear', 'attacker', 'b');
    const report = run([me, ally], [tank('heavy_shield', 'defender', 'd')], 5, 3);
    const casts = report.lines.filter((l) => l.attacker.endsWith('#a') && l.action === 'skill');
    expect(casts.length).toBeGreaterThan(0);
    expect(casts.every((l) => l.damage === 0)).toBe(true);
    expect(new Set(casts.map((l) => l.target)).size).toBe(casts.length);
  });

  it('강화 쇠뇌: 당기고 쏘기를 번갈아 한다(재능: 당긴 뒤 2턴 사격)', () => {
    const seq = (effects: CombatEffect[]) => {
      const me = tank('heavy_crossbow', 'attacker', 'a', effects);
      const foe = tank('heavy_shield', 'defender', 'd');
      foe.moveRange = 0;
      return run([me], [foe], 6, 12)
        .lines.filter((l) => l.attacker.endsWith('#a') && l.action !== 'move' && l.skill !== '격퇴')
        .map((l) => (l.skill === '시위 당기기' ? 'D' : 'S'))
        .join('');
    };
    expect(seq([])).toMatch(/^(DS)+D?$/);
    expect(seq([eff('drawShots', 2)])).toMatch(/^(DSS)+(D|DS)?$/);
  });

  it('강화 쇠뇌(전용 무기): 최대 사거리의 대상을 1칸 밀어낸다', () => {
    const me = tank('heavy_crossbow', 'attacker', 'a', [eff('knockbackAtMaxRange', 1)]);
    const foe = tank('heavy_shield', 'defender', 'd');
    foe.moveRange = 0;
    // 정확히 5칸(최대 사거리) 떨어뜨려 세운다
    me.startCell = { col: 4, row: 8, r: 0 };
    foe.startCell = { col: 4, row: 3, r: 0 };
    const report = run([me], [foe], 7, 8);
    const pushes = report.lines.filter((l) => l.skill === '격퇴' && l.target.endsWith('#d'));
    expect(pushes.length).toBeGreaterThan(0);
    // 밀려난 뒤 다시 사거리로 걸어 들어간다
    expect(report.lines.some((l) => l.attacker.endsWith('#a') && l.action === 'move')).toBe(true);
    expect(report.lines.some((l) => l.skill === '격퇴' && l.target.endsWith('#d'))).toBe(true);
  });

  it('격려 디버프 제거: 기절부터 하나 지운다', () => {
    const u = makeUnit('long_spear', 6, 'attacker', 'a');
    u.stunUntilRound = 5;
    u.fx.poison = { pct: 1, left: 2, healCut: 50 };
    talentHooks.removeOneDebuff(u, 3);
    expect(u.stunUntilRound).toBe(0);
    expect(u.fx.poison).not.toBeNull();
    talentHooks.removeOneDebuff(u, 3);
    expect(u.fx.poison).toBeNull();
  });
});
