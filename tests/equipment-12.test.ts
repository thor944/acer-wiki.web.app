import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle, type Unit } from '../src/core/battle';
import { equipmentCombatEffects, seasonsHeld } from '../src/core/management';
import { resolveEffect, type CombatEffect } from '../src/core/effects';
import { mulberry32 } from '../src/core/rng';
import type { EquipmentInst, GameState } from '../src/core/types';

/**
 * 원작 동일화(acer-wiki 대조 ①, 2026-12-26): 효과가 비어 있던 장비 중 7종을 전투에 연결하고,
 * 병종이 비어 있던 전용 무기 9종을 위키 스킬 이름으로 병종에 묶는다.
 */
const rules = specs.battle;
const item = (name: string) => specs.equipmentEffects.items.find((i) => i.name === name)!;
const fx = (name: string, roll: number | null = null, level = 1): CombatEffect[] => item(name).effects.map((e) => resolveEffect(e, roll, level));
const run = (a: Unit[], d: Unit[], seed = 1, maxRounds = 8) => simulateBattle(a, d, rules, mulberry32(seed), { maxRounds });

describe('장비 효과 연결 7종', () => {
  it('금 사슬갑옷: 한 번에 받는 피해는 상한까지, 초과분은 다음 턴에 나눠 받는다', () => {
    const cap = fx('금 사슬갑옷', 0)[0];
    expect(cap).toMatchObject({ kind: 'damageCapDeferred', value: 15, extra: 50 });
    const strong = makeUnit('long_sword', 6, 'attacker', 'a');
    strong.atk = 60;
    const report = run([strong], [makeUnit('heavy_shield', 6, 'defender', 'd', { effects: [cap] })], 2, 4);
    const hits = report.lines.filter((l) => l.target.endsWith('#d') && (l.action === 'attack' || l.action === 'skill'));
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.damage).toBeLessThanOrEqual(15);
    expect(report.lines.some((l) => l.skill === '금 사슬갑옷' && l.target.endsWith('#d'))).toBe(true);
  });

  it('대검: 액티브 스킬로 처치하면 85% 확률로 같은 라운드에 한 번 더 시전한다', () => {
    expect(fx('대검')[0]).toMatchObject({ kind: 'skillKillRecastPct', value: 100 - 15 });
    const atk = () => {
      const u = makeUnit('cavalry_sword', 6, 'attacker', 'a', { effects: [{ kind: 'skillKillRecastPct', value: 100, scope: 'unit' }] });
      u.rage = u.rageMax;
      u.atk = 9999;
      return u;
    };
    const foes = () => [1, 2, 3].map((i) => makeUnit('long_spear', 1, 'defender', `d${i}`));
    const report = run([atk()], foes(), 3, 2);
    // 처치 뒤 같은 라운드에 스킬이 한 번 더 나간다(사거리 안에 적이 없으면 그만큼 이동).
    const perRound = new Map<number, number>();
    for (const l of report.lines) if (l.action === 'skill' && l.attacker.endsWith('#a')) perRound.set(l.round, (perRound.get(l.round) ?? 0) + 1);
    expect(Math.max(...perRound.values())).toBeGreaterThanOrEqual(2);
  });

  it('도끼&방패: 손도끼 대상 +2, 스킬 기절 +20%', () => {
    const kinds = fx('도끼&방패').map((e) => [e.kind, e.value]);
    expect(kinds).toEqual([['skillTargetsBonus', 2], ['skillStunChancePct', 20]]);
  });

  it('무거운 방패: 방어 자세 시전 뒤 주위 적 1명당 받는 피해가 5% 준다', () => {
    expect(fx('무거운 방패')[0]).toMatchObject({ kind: 'skillGuardPerAdjacentPct', value: 5 });
    const taken = (effects: CombatEffect[]) => {
      const me = makeUnit('heavy_shield', 3, 'defender', 'd', { effects });
      me.rage = me.rageMax;
      const report = run([1, 2, 3].map((i) => makeUnit('long_spear', 3, 'attacker', `a${i}`)), [me], 4, 3);
      return report.lines.filter((l) => l.target.endsWith('#d') && l.damage > 0).reduce((n, l) => n + l.damage, 0);
    };
    expect(taken(fx('무거운 방패'))).toBeLessThanOrEqual(taken([]));
  });

  it('분심계: 스킬 적중 시 분심이 걸려 턴마다 고정 피해를 준다', () => {
    const e = fx('분심계', 1)[0];
    expect(e).toMatchObject({ kind: 'skillDistractPct', value: 40, chancePct: 50, rounds: 3 });
    const me = makeUnit('long_spear', 6, 'attacker', 'a', { effects: [{ ...e, chancePct: 100 }] });
    me.rage = me.rageMax;
    const report = run([me], [makeUnit('heavy_shield', 6, 'defender', 'd')], 5, 4);
    expect(report.lines.some((l) => l.skill === '분심')).toBe(true);
  });

  it('장검 폭풍참은 출혈을 남기고, 양손검을 끼면 2칸 내 출혈 피해의 40%를 회복한다', () => {
    const sword = (effects: CombatEffect[]) => {
      const u = makeUnit('long_sword', 6, 'attacker', 'a', { effects });
      u.rage = u.rageMax;
      return u;
    };
    const base = run([sword([])], [makeUnit('heavy_shield', 6, 'defender', 'd')], 6, 4);
    expect(base.lines.some((l) => l.skill === '출혈')).toBe(true);
    expect(fx('양손검')[0]).toMatchObject({ kind: 'bleedHealPct', value: 40 });
  });

  it('시간 깃발: 효과를 굴린 뒤 계절이 지날 때마다 HP 또는 공격력이 오른다', () => {
    const len = specs.victory.calendar.minutesPerSeason;
    const flag = specs.equipmentEffects.items.find((i) => i.name === '시간 깃발')!;
    const inst = (roll: number): EquipmentInst => ({
      id: 'x', itemId: 'eq_001', refine: 0, hp: 0, atk: 0, equippedSoldierId: null,
      effects: [{ itemId: flag.id, roll }], recrafts: 0, growth: [], effectsRolledAt: 0,
    });
    const state = { clockMinutes: len * 2 + 5 } as GameState;
    expect(seasonsHeld(state, inst(0.2))).toBe(2);
    const hp = equipmentCombatEffects(inst(0.2), 1, 2).find((e) => e.kind === 'hpFlat');
    const atk = equipmentCombatEffects(inst(0.8), 1, 2).find((e) => e.kind === 'atkFlat');
    expect(hp?.value).toBe((3 + 1) * 10 * 2);
    expect(atk?.value).toBe((3 + 1) * 2);
    expect(equipmentCombatEffects(inst(0.2), 1, 0).some((e) => e.kind === 'hpFlat')).toBe(false);
  });
});

describe('병종 스킬 고유 동작 + 전용 무기 3종', () => {
  const rage = (u: Unit) => { u.rage = u.rageMax; return u; };
  it('쌍창 난무 뒤 일반 공격을 받아넘기고(Lv1 25%·Lv6 50%), 쌍극은 1턴 더 유지한다', () => {
    expect(fx('쌍극')[0]).toMatchObject({ kind: 'parryRoundsBonus', value: 1 });
    let parried = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = run([rage(makeUnit('twin_spear', 6, 'attacker', 'a', { effects: fx('쌍극') }))], [1, 2].map((i) => makeUnit('long_spear', 6, 'defender', 'd' + i)), seed, 4);
      parried += r.lines.filter((l) => l.action === 'evade' && l.target.endsWith('#a')).length;
    }
    expect(parried).toBeGreaterThan(0);
  });

  it('대도 찍기는 같은 대상을 벨수록 추가 고정 피해가 쌓인다(언월도는 대상을 바꿔도 50% 비축)', () => {
    expect(fx('언월도')[0]).toMatchObject({ kind: 'chopReservePct', value: 50 });
    const u = rage(makeUnit('cavalry_saber', 6, 'attacker', 'a'));
    const tank = makeUnit('heavy_shield', 6, 'defender', 'd');
    tank.hp = tank.hpMax = 99999;
    const r = run([u], [tank], 7, 12);
    const chops = r.lines.filter((l) => l.skill === '찍기' && l.attacker.endsWith('#a') && l.action === 'skill' && l.damage > 0).map((l) => l.damage);
    // 같은 대상만 베므로 추가 고정 피해(두 줄 중 뒤 줄)가 1배·2배·3배로 커진다.
    expect(chops.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...chops)).toBeGreaterThan(Math.min(...chops));
  });

  it('화궁 불화살은 불길을 남겨 턴마다 고정 피해를 주고, 화궁 요원은 주변 불을 연쇄로 터뜨린다', () => {
    expect(fx('화궁')[0]).toMatchObject({ kind: 'fireChainPct', value: 20 });
    const r = run([rage(makeUnit('fire_bow', 6, 'attacker', 'a', { effects: fx('화궁') }))], [1, 2, 3].map((i) => makeUnit('heavy_shield', 6, 'defender', 'd' + i)), 8, 6);
    expect(r.lines.some((l) => l.skill === '불길')).toBe(true);
  });
});

describe('전용 무기 병종 연결', () => {
  it('효과 문장의 스킬 이름으로 찾은 병종 전용이다(곡궁은 Gamerch 장비표: 궁기병 전용)', () => {
    const owner = (name: string) => specs.equipment.equipment.find((e) => e.name === name)?.forSoldierId;
    expect(owner('양손검')).toBe('long_sword');
    expect(owner('쌍극')).toBe('twin_spear');
    expect(owner('언월도')).toBe('cavalry_saber');
    expect(owner('장극')).toBe('cavalry_spear');
    expect(owner('개산부')).toBe('cavalry_axe');
    expect(owner('망치')).toBe('heavy_cavalry');
    expect(owner('무쇠망치')).toBe('mace_shield');
    expect(owner('사냥활')).toBe('hunter');
    expect(owner('삭')).toBe('spear_shield');
    const unowned = specs.equipment.equipment.filter((e) => e.kind === 'exclusive' && !e.forSoldierId).map((e) => e.name);
    expect(owner('곡궁')).toBe('cavalry_bow');
    expect(unowned).toEqual([]);
  });
});
