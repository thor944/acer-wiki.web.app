import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import { effectLabel, resolveEffect, type CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';

/**
 * 군기(eq_010, 2026-12-27 토르 기획안 #233): 전사 시 그 칸에 HP [2-4] 군기가 떨어진다.
 * 칸을 막고, 적은 칠 대상이 없을 때 군기를 친다(1타 HP -1). 주변 2칸 아군 주는 피해 +20%, 적 주는 피해 -20%(진영별 1회).
 */
const rules = specs.battle;
const run = (a: Unit[], d: Unit[], seed = 1, maxRounds = 12) => simulateBattle(a, d, rules, mulberry32(seed), { maxRounds });
const gear = () => specs.equipmentEffects.items.find((i) => i.id === 'eq_010')!;

describe('군기', () => {
  it('장비 효과: 굴림에 따라 HP 2~4 군기', () => {
    const e = gear().effects[0];
    expect(e).toMatchObject({ kind: 'bannerDrop', range: [2, 4] });
    expect(resolveEffect(e, 0, 1).value).toBe(2);
    expect(resolveEffect(e, 1, 1).value).toBe(4);
    expect(effectLabel(resolveEffect(e, 0.5, 1))).toContain('군기');
  });

  it('오라: 주변 2칸 아군 군기 +20%, 적 군기 -20%, 겹쳐도 진영별 1회', () => {
    const u = makeUnit('long_spear', 6, 'attacker', 'a');
    u.spot = { col: 4, row: 4, r: 0 };
    const own = { id: 'b1', side: 'attacker' as const, spot: { col: 4, row: 6, r: 0 }, hp: 3 };
    const own2 = { ...own, id: 'b2', spot: { col: 5, row: 4, r: 0 } };
    const foe = { id: 'b3', side: 'defender' as const, spot: { col: 3, row: 4, r: 0 }, hp: 3 };
    const far = { ...foe, id: 'b4', spot: { col: 4, row: 8, r: 0 } };
    expect(talentHooks.bannerAuraPct(u, [own, own2])).toBe(20);
    expect(talentHooks.bannerAuraPct(u, [own, foe])).toBe(0);
    expect(talentHooks.bannerAuraPct(u, [foe])).toBe(-20);
    expect(talentHooks.bannerAuraPct(u, [far])).toBe(0);
    expect(talentHooks.bannerAuraPct(u, [{ ...own, hp: 0 }])).toBe(0);
  });

  it('전사하면 군기가 떨어지고, 적이 군기를 쳐서 부순다', () => {
    const fx: CombatEffect[] = [{ kind: 'bannerDrop', value: 3, scope: 'unit' }];
    const weak = makeUnit('long_spear', 1, 'defender', 'd', { effects: fx });
    weak.hp = weak.hpMax = 1;
    const killer = makeUnit('long_sword', 6, 'attacker', 'a');
    const back = makeUnit('heavy_shield', 6, 'defender', 'e');
    back.hp = back.hpMax = 99999;
    back.moveRange = 0;
    // 장검 바로 앞에 약한 창병, 남은 적은 멀리 구석에
    killer.startCell = { col: 4, row: 6, r: 0 };
    weak.startCell = { col: 4, row: 5, r: 0 };
    back.startCell = { col: 0, row: 0, r: 0 };
    const report = run([killer], [weak, back], 2, 10);
    const drop = report.lines.find((l) => l.skill === '군기')!;
    expect(drop).toMatchObject({ attacker: weak.id, path: [4, 5] });
    // 앞을 막은 군기(HP 3)를 세 번 쳐서 부수고 나서야 지나간다
    const hits = report.lines.filter((l) => l.target === drop.target);
    expect(hits.filter((l) => l.action === 'attack').map((l) => l.killed)).toEqual([false, false, true]);
    const firstMove = report.lines.find((l) => l.attacker === killer.id && l.action === 'move')!;
    expect(firstMove.round).toBeGreaterThan(hits[hits.length - 1].round);
  });
});
