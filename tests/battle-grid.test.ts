import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeBeastUnit, makeUnit, simulateBattle, talentHooks, type Unit } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';
import { attackGap, gridGap, groupKeyOf, inLine, insideField, planMove, startSpots, stepsToStrike } from '../src/core/battle-grid';
import { soldierById } from '../src/spec';
import type { BattleReport } from '../src/core/types';

/**
 * 칸 전장(9×9) — 전투 계산의 칸 위치·거리·이동.
 * 병사는 칸에서 칸으로만(한 칸씩, 위아래·옆) 움직이고, 사거리는 칸 수(맨해튼)로 잰다.
 */

describe('칸 거리·이동 (순수 함수)', () => {
  it('거리는 맨해튼 칸 수: 옆 칸 1, 대각선 2, 3×3 몸집은 가장자리부터', () => {
    expect(gridGap({ col: 4, row: 4, r: 0 }, { col: 4, row: 5, r: 0 })).toBe(1);
    expect(gridGap({ col: 4, row: 4, r: 0 }, { col: 5, row: 5, r: 0 })).toBe(2);
    expect(gridGap({ col: 4, row: 4, r: 1 }, { col: 4, row: 6, r: 0 })).toBe(1);
    expect(gridGap({ col: 4, row: 4, r: 1 }, { col: 6, row: 6, r: 0 })).toBe(2);
    expect(gridGap({ col: 0, row: 8, r: 0 }, { col: 4, row: 4, r: 0 })).toBe(8);
  });

  it('한 칸씩 걸어 사거리에 닿는 첫 칸에서 멈추고, 막힌 칸은 돌아간다', () => {
    const foe = { col: 4, row: 2, r: 0 };
    const move = planMove({ col: 4, row: 7, r: 0 }, [foe], [], 3, 1);
    // 3칸 걸어 (4,4) — 아직 2칸 남음(사거리 밖이면 가장 가까워지는 칸)
    expect(move.path).toEqual([
      { col: 4, row: 6 },
      { col: 4, row: 5 },
      { col: 4, row: 4 },
    ]);
    // 사거리 1: (4,3) 에 닿으면 거기서 멈춘다(더 다가가지 않는다)
    expect(planMove({ col: 4, row: 5, r: 0 }, [foe], [], 3, 1).path).toEqual([
      { col: 4, row: 4 },
      { col: 4, row: 3 },
    ]);
    // 바로 앞이 막히면 옆으로 돌아간다
    const around = planMove({ col: 4, row: 5, r: 0 }, [foe], [{ col: 4, row: 4, r: 0 }], 3, 1);
    for (const c of around.path) expect(c).not.toEqual({ col: 4, row: 4 });
    expect(around.path.length).toBeGreaterThan(0);
    // 이미 사거리 안이면 움직이지 않는다
    expect(planMove({ col: 4, row: 3, r: 0 }, [foe], [], 3, 1).path).toEqual([]);
    // 궁병(사거리 4)은 닿는 첫 칸에서 멈춘다(적에게 바짝 붙지 않는다)
    const bow = planMove({ col: 4, row: 8, r: 0 }, [foe], [], 2, 4);
    expect(bow.path.length).toBe(2);
    expect(gridGap({ ...bow.path[1], r: 0 }, foe)).toBe(4);
  });

  it('공격은 같은 가로줄·세로줄(앞뒤·양옆)만: 대각선은 사거리 안이어도 못 친다', () => {
    const me = { col: 4, row: 4, r: 0 };
    expect(inLine(me, { col: 4, row: 1, r: 0 })).toBe(true);
    expect(inLine(me, { col: 7, row: 4, r: 0 })).toBe(true);
    expect(inLine(me, { col: 5, row: 5, r: 0 })).toBe(false);
    expect(attackGap(me, { col: 5, row: 5, r: 0 })).toBe(Infinity);
    expect(attackGap(me, { col: 5, row: 5, r: 0 }, false)).toBe(2);
    // 3×3 보스는 차지한 세 줄 어디서든 맞는다
    const boss = { col: 4, row: 4, r: 1 };
    expect(inLine({ col: 5, row: 7, r: 0 }, boss)).toBe(true);
    expect(inLine({ col: 6, row: 6, r: 0 }, boss)).toBe(false);
    // 칠 수 있는 칸까지 남은 걸음: 줄 맞추기 + 사거리까지
    expect(stepsToStrike(me, { col: 4, row: 3, r: 0 }, 1)).toBe(0);
    expect(stepsToStrike(me, { col: 5, row: 3, r: 0 }, 1)).toBe(1);
    expect(stepsToStrike(me, { col: 6, row: 1, r: 0 }, 4)).toBe(2);
    expect(stepsToStrike(me, { col: 6, row: 1, r: 0 }, 1)).toBe(4);
  });

  it('대각선 적에게는 줄이 맞는 칸으로 걸어가서 친다', () => {
    // 근접: 대각선 바로 옆 적 → 한 칸 옆으로 가서 앞뒤로 붙는다
    const melee = planMove({ col: 4, row: 4, r: 0 }, [{ col: 5, row: 3, r: 0 }], [], 3, 1);
    expect(melee.path.length).toBe(1);
    expect(inLine({ ...melee.path[0], r: 0 }, { col: 5, row: 3, r: 0 })).toBe(true);
    // 궁병(사거리 4): 비스듬한 적 → 줄만 맞추고 거리는 유지
    const foe = { col: 2, row: 2, r: 0 };
    const bow = planMove({ col: 4, row: 4, r: 0 }, [foe], [], 3, 4);
    const end = { ...bow.path[bow.path.length - 1], r: 0 };
    expect(attackGap(end, foe)).toBeLessThanOrEqual(4);
    expect(bow.path.length).toBe(2);
    // 이미 줄이 맞고 사거리 안이면 움직이지 않는다
    expect(planMove({ col: 2, row: 6, r: 0 }, [foe], [], 3, 4).path).toEqual([]);
  });

  it('한 걸음은 위아래·옆 한 칸이고 전장 밖으로 나가지 않는다', () => {
    const move = planMove({ col: 0, row: 8, r: 0 }, [{ col: 8, row: 0, r: 0 }], [], 4, 1);
    let prev = { col: 0, row: 8 };
    for (const c of move.path) {
      expect(Math.abs(c.col - prev.col) + Math.abs(c.row - prev.row)).toBe(1);
      expect(insideField({ ...c, r: 0 })).toBe(true);
      prev = c;
    }
    expect(move.path).toHaveLength(4);
  });

  it('시작 칸: 공격 편은 아래 입구, 수비는 가운데. 보스는 가운데 3×3, 겹치지 않는다', () => {
    const spots = startSpots([
      { key: 'attacker:a#0', side: 'attacker', ranged: false, beast: false },
      { key: 'attacker:b#1', side: 'attacker', ranged: true, beast: false },
      { key: 'defender:c#0', side: 'defender', ranged: false, beast: false },
    ]);
    expect(spots['attacker:a#0'].row).toBe(7);
    expect(spots['attacker:b#1'].row).toBe(8);
    expect(spots['defender:c#0'].row).toBeLessThan(7);
    const boss = startSpots([
      { key: 'defender:beast:곰#1', side: 'defender', ranged: false, beast: true },
      ...Array.from({ length: 8 }, (_, i) => ({ key: `attacker:x#${i}`, side: 'attacker' as const, ranged: false, beast: false })),
    ]);
    expect(boss['defender:beast:곰#1']).toEqual({ col: 4, row: 4, r: 1 });
    const all = Object.values(boss);
    for (let i = 0; i < all.length; i += 1) {
      expect(Number.isInteger(all[i].col) && Number.isInteger(all[i].row)).toBe(true);
      for (let j = i + 1; j < all.length; j += 1) expect(gridGap(all[i], all[j])).toBeGreaterThan(0);
    }
  });
});

/** 보고를 처음부터 따라가며 칸·거리 규칙을 검사한다. */
function checkReport(report: BattleReport, units: Unit[]): { moves: number; attacks: number } {
  expect(report.grid).toBeTruthy();
  const pos = new Map<string, { col: number; row: number; r: number }>();
  for (const [key, [col, row, r]] of Object.entries(report.grid!)) pos.set(key, { col, row, r });
  const byId = new Map(units.map((u) => [u.id, u]));
  const keyOf = (id: string) => groupKeyOf(byId.get(id)!.side, id);
  const dead = new Set<string>();
  let moves = 0;
  let attacks = 0;
  for (const l of report.lines) {
    if (l.action === 'move') {
      moves += 1;
      const key = keyOf(l.attacker);
      let cur = pos.get(key)!;
      const path = l.path ?? [];
      expect(path.length % 2).toBe(0);
      for (let k = 0; k < path.length; k += 2) {
        const next = { col: path[k], row: path[k + 1], r: cur.r };
        // 칸에서 칸으로 한 칸씩
        expect(Math.abs(next.col - cur.col) + Math.abs(next.row - cur.row)).toBe(1);
        expect(insideField(next)).toBe(true);
        cur = next;
      }
      expect(path.length / 2).toBeLessThanOrEqual(Math.max(1, byId.get(l.attacker)!.moveRange));
      pos.set(key, cur);
      // 살아 있는 다른 부대와 겹치지 않는다
      for (const [other, p] of pos) {
        if (other === key) continue;
        const aliveOther = units.some((u) => groupKeyOf(u.side, u.id) === other && !dead.has(u.id));
        if (aliveOther) expect(gridGap(cur, p)).toBeGreaterThan(0);
      }
    } else if (l.skill === '격퇴' && l.path) {
      // 격퇴(강화 쇠뇌·충돌): 대상 부대가 1칸 밀려난다
      const key = keyOf(l.target);
      const cur = pos.get(key)!;
      const next = { col: l.path[0], row: l.path[1], r: cur.r };
      expect(Math.abs(next.col - cur.col) + Math.abs(next.row - cur.row)).toBe(1);
      expect(insideField(next)).toBe(true);
      pos.set(key, next);
    } else if ((l.action === 'attack' || l.action === 'skill') && l.target && byId.has(l.target) && byId.get(l.target)!.side !== byId.get(l.attacker)!.side) {
      attacks += 1;
      const a = byId.get(l.attacker)!;
      const gap = gridGap(pos.get(keyOf(l.attacker))!, pos.get(keyOf(l.target))!);
      // 일반 공격·스킬은 사거리 안에서만(주기 광역 효과 등 영웅 효과 줄은 skill 이름이 영웅 스킬이라 제외하지 않는다 — 이 전투엔 영웅이 없다)
      // 병종 스킬은 스킬 사거리(투사·난무 돌진·충돌 등 — 위키 레벨 표)까지
      expect(gap).toBeLessThanOrEqual(l.action === 'skill' ? talentHooks.skillReach(a) : a.attackRange);
      // 기본 공격은 대각선·비스듬한 적을 못 친다 — 같은 가로줄·세로줄만(스킬은 스킬 특성대로라 줄 제한 없음)
      if (l.action === 'attack') expect(inLine(pos.get(keyOf(l.attacker))!, pos.get(keyOf(l.target))!)).toBe(true);
    }
    if (l.killed && l.target) dead.add(l.target);
  }
  return { moves, attacks };
}

describe('칸 전장 전투 (simulateBattle)', () => {
  const rng = (seed: number) => mulberry32(seed);

  it('병사는 칸에서 칸으로만 움직이고, 사거리 안의 적만 친다(필드전)', () => {
    const attackers = [
      ...[0, 1].map((i) => makeUnit('long_spear', 3, 'attacker', `0-${i}`, { pos: 0 })),
      ...[0, 1].map((i) => makeUnit('cavalry_sword', 3, 'attacker', `1-${i}`, { pos: 0 })),
      ...[0, 1].map((i) => makeUnit('longbow', 3, 'attacker', `2-${i}`, { pos: 1 })),
      makeUnit('hunter', 3, 'attacker', '3-0', { pos: 1 }),
    ];
    const defenders = [
      ...[0, 1].map((i) => makeUnit('sword_shield', 3, 'defender', `g0-${i}`, { pos: 0 })),
      ...[0, 1].map((i) => makeUnit('fire_bow', 3, 'defender', `g1-${i}`, { pos: 1 })),
      makeUnit('crossbow', 3, 'defender', 'g2-0', { pos: 1 }),
    ];
    const report = simulateBattle(attackers, defenders, specs.battle, rng(4));
    const { moves, attacks } = checkReport(report, [...attackers, ...defenders]);
    expect(moves).toBeGreaterThan(0);
    expect(attacks).toBeGreaterThan(0);
  });

  it('보스전(가운데 3×3 짐승)도 같은 규칙', () => {
    const attackers = [
      ...[0, 1].map((i) => makeUnit('twin_spear', 4, 'attacker', `0-${i}`, { pos: 0 })),
      ...[0, 1].map((i) => makeUnit('heavy_cavalry', 4, 'attacker', `1-${i}`, { pos: 0 })),
      makeUnit('poison_bow', 4, 'attacker', '2-0', { pos: 1 }),
    ];
    const defenders = [makeBeastUnit({ name: '곰', level: 4, hp: 3000, atk: 40, moveRange: 3, attackRange: 1 }, 'defender', '9')];
    const report = simulateBattle(attackers, defenders, specs.battle, rng(8));
    const { attacks } = checkReport(report, [...attackers, ...defenders]);
    expect(attacks).toBeGreaterThan(0);
  });

  it('사용자 지정 사거리: 창·방패·기병 1칸, 사냥꾼 4·장궁 5·화궁 4칸', () => {
    for (const id of ['long_spear', 'long_pike', 'ji_halberd', 'mo_dao', 'long_sword', 'twin_spear', 'sword_shield', 'heavy_shield', 'spear_shield', 'mace_shield', 'greatsword_shield', 'axe_shield', 'cavalry_sword', 'cavalry_spear', 'cavalry_saber', 'heavy_cavalry', 'cavalry_axe']) {
      expect(soldierById(id).stats.attackRange, id).toBe(1);
    }
    expect(soldierById('hunter').stats.attackRange).toBe(4);
    expect(soldierById('longbow').stats.attackRange).toBe(5);
    expect(soldierById('fire_bow').stats.attackRange).toBe(4);
  });
});
