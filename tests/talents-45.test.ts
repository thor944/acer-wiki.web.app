import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import type { CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';
import { attachRoster, buildReplayTimeline } from '../src/core/battle-replay';

/**
 * 원작 동일화 재능 ④-5(2026-12-27): 기병 스킬 동작(위키 레벨 표)을 넣고 마지막 재능 13개를 연결한다.
 * 도약 베기(5칸 안 HP 가장 낮은 대상 + 잃은 HP 10%)·스위프(3칸, 1칸 안 +30%)·충돌(2칸 돌진, 밀침, 보호막·방어 자세 관통)·찍기.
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

describe('재능 ④-5 스펙 연결', () => {
  it('영웅 재능 1311개가 모두 전투 효과로 연결된다', () => {
    expect(rows().filter((r) => r.inert)).toEqual([]);
    expect(specs.talentEffects.coverage).toEqual({ total: 1311, mapped: 1311 });
    const find = (text: string) => rows().find((r) => r.text === text)!.effects;
    expect(find('중기병의 충돌 피해가 30% 증가한다')[0]).toMatchObject({ kind: 'skillDealtPct', value: 30, soldierId: 'heavy_cavalry' });
    expect(find('기병(창)이 스위프 시전 시 공격 범위 내 가장 먼 대상에게 주는 피해 +30%')[0]).toMatchObject({ kind: 'sweepFarDealtPct', value: 30 });
    expect(find('기병(대도)의 전용 장비 변경 시 보류되는 피해 +10%')[0]).toMatchObject({ kind: 'gearChopReserveBonusPct', value: 10 });
  });

  it('스킬 사거리: 도약 베기 5칸, 스위프 3칸, 충돌 공격 사거리 + 2칸 돌진', () => {
    expect(talentHooks.skillReach(makeUnit('cavalry_sword', 6, 'attacker', 'a'))).toBe(5);
    expect(talentHooks.skillReach(makeUnit('cavalry_spear', 6, 'attacker', 'a'))).toBe(3);
    expect(talentHooks.skillReach(makeUnit('heavy_cavalry', 6, 'attacker', 'a'))).toBe(3);
  });
});

describe('기병 스킬 동작', () => {
  it('도약 베기: HP 가 가장 낮은 대상을 노린다', () => {
    const me = tank('cavalry_sword', 'attacker', 'a');
    me.rage = me.rageMax;
    const foes = [1, 2, 3].map((i) => tank('long_spear', 'defender', `d${i}`));
    foes[2].hp = 500;
    const skill = run([me], foes, 2, 2).lines.find((l) => l.attacker.endsWith('#a') && l.action === 'skill')!;
    expect(skill.target).toBe(foes[2].id);
  });

  it('충돌: 보호막을 뚫고 대상을 밀어낸다', () => {
    const me = tank('heavy_cavalry', 'attacker', 'a');
    me.rage = me.rageMax;
    const foe = tank('heavy_shield', 'defender', 'd');
    foe.shield = 99999;
    foe.moveRange = 0;
    me.startCell = { col: 4, row: 8, r: 0 };
    foe.startCell = { col: 4, row: 6, r: 0 };
    const report = run([me], [foe], 3, 3);
    const hit = report.lines.find((l) => l.attacker.endsWith('#a') && l.action === 'skill')!;
    expect(hit.damage).toBeGreaterThan(0);
    expect(report.lines.some((l) => l.skill === '격퇴' && l.target.endsWith('#d'))).toBe(true);
    // 리플레이도 밀려난 부대를 한 칸 옮긴다
    attachRoster(report, [me], [foe]);
    const moves = buildReplayTimeline(report).events.filter((e) => e.kind === 'move' && e.skill === '격퇴');
    expect(moves.length).toBeGreaterThan(0);
  });

  it('스위프 재능: 가장 먼 대상 피해 +30%', () => {
    const farHit = (effects: CombatEffect[]) => {
      const me = tank('cavalry_spear', 'attacker', 'a', effects);
      me.rage = me.rageMax;
      const lines = run([me], [1, 2, 3].map((i) => tank('heavy_shield', 'defender', `d${i}`)), 4, 1).lines;
      const hits = lines.filter((l) => l.attacker.endsWith('#a') && l.action === 'skill');
      return hits.reduce((n, l) => n + l.damage, 0);
    };
    expect(farHit([eff('sweepFarDealtPct', 30)])).toBeGreaterThan(farHit([]));
  });
});
