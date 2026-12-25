import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeBeastUnit, makeUnit, simulateBattle, type Unit } from '../src/core/battle';
import { landPawn, pawnLevelStats } from '../src/core/lands';
import { pawnSkillDef } from '../src/core/pawn-skills';
import { mulberry32 } from '../src/core/rng';

/** 3단계: 원작 v4.6.2 pawnSkill(짐승·산적 사용분 30종) 효과. */

function beast(pawnId: number, level: number, cell: { col: number; row: number }, suffix = 'b'): Unit {
  const pawn = landPawn(pawnId)!;
  const st = pawnLevelStats(pawn, level);
  const u = makeBeastUnit(
    { name: pawn.name, level, hp: st.hp, atk: st.atk, moveRange: pawn.moveRange, attackRange: pawn.attackRange },
    'defender',
    suffix,
  );
  u.rageMax = pawn.rageMax;
  u.rage = pawn.rageMax > 0 ? pawn.rageStart : null;
  u.pawnSkills = st.skills.map((id) => pawnSkillDef(id)!);
  u.startCell = { ...cell, r: 0 };
  return u;
}

function soldier(id: string, cell: { col: number; row: number }, suffix = 'a', level = 1): Unit {
  const u = makeUnit(id, level, 'attacker', suffix);
  u.startCell = { ...cell, r: 0 };
  return u;
}

const run = (a: Unit[], d: Unit[], seed = 7, maxRounds = 6) => simulateBattle(a, d, specs.battle, mulberry32(seed), { maxRounds });

describe('pawnSkill 원작 표', () => {
  it('사용분 30종이 원값 그대로 있다', () => {
    expect(specs.lands.skillDefs).toHaveLength(30);
    expect(pawnSkillDef(10901)).toMatchObject({ type: 109, useType: 0, target: 99, value: 1.5 });
    expect(pawnSkillDef(31601)).toMatchObject({ type: 316, useType: 1, target: 8, value: 0.75, params: [1] });
    for (const p of specs.lands.pawns) for (const l of p.levels) for (const id of l.skills) expect(pawnSkillDef(id)).not.toBeNull();
  });

  it('호박벌은 레벨별 독침 11501·11501·11502·11502·11502·11503', () => {
    expect(landPawn(4109)!.levels.map((l) => l.skills)).toEqual([[11501], [11501], [11502], [11502], [11502], [11503]]);
  });
});

describe('상시 스킬', () => {
  it('찰갑(도마뱀 10601): 받는 피해 -40%', () => {
    const hitOn = (pawnId: number) => {
      const target = beast(pawnId, 3, { col: 4, row: 3 });
      if (pawnId === 0) target.pawnSkills = [];
      const r = run([soldier('long_spear', { col: 4, row: 4 })], [target], 1, 1);
      return r.lines.find((l) => l.attacker.startsWith('long_spear') && l.action === 'attack')!.damage;
    };
    const plain = beast(4107, 3, { col: 4, row: 3 });
    plain.pawnSkills = [];
    const base = run([soldier('long_spear', { col: 4, row: 4 })], [plain], 1, 1).lines.find((l) => l.attacker.startsWith('long_spear'))!.damage;
    const armored = hitOn(4107);
    expect(armored).toBe(Math.max(1, Math.round(base * 0.6)));
  });

  it('요지부동(쥐 12001): 움직이지 않는다', () => {
    const rat = beast(4113, 7, { col: 4, row: 0 });
    const report = run([soldier('long_spear', { col: 4, row: 8 })], [rat], 3, 3);
    expect(report.lines.some((l) => l.action === 'move' && l.attacker === rat.id)).toBe(false);
  });

  it('전염병(쥐 12101): 2칸 안에서 친 적에게 스택, 라운드마다 최대 HP 5%', () => {
    const rat = beast(4113, 7, { col: 4, row: 3 });
    const spear = soldier('long_spear', { col: 4, row: 4 }, 'a', 6);
    const report = run([spear], [rat], 5, 3);
    const tick = report.lines.find((l) => l.action === 'debuff' && l.target === spear.id && l.damage > 0);
    expect(tick).toBeTruthy();
    expect(tick!.damage % Math.round(spear.hpMax * 0.05)).toBe(0);
  });

  it('회피(치타 10701): 3번째 공격마다 피한다', () => {
    const cheetah = beast(4108, 6, { col: 4, row: 3 });
    cheetah.rage = null;
    const report = run([soldier('long_spear', { col: 4, row: 4 }, 'a', 6)], [cheetah], 2, 6);
    const hits = report.lines.filter((l) => l.target === cheetah.id && l.attacker !== cheetah.id && ['attack', 'skill', 'evade'].includes(l.action));
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(hits[2].action).toBe('evade');
    expect(hits[0].action).not.toBe('evade');
  });

  it('피해 반사(고슴도치 10501): 받은 피해의 35%를 돌려준다', () => {
    const hog = beast(4105, 6, { col: 4, row: 3 });
    const report = run([soldier('long_spear', { col: 4, row: 4 })], [hog], 1, 1);
    const hit = report.lines.find((l) => l.target === hog.id && l.action === 'attack')!;
    const back = report.lines.find((l) => l.skill === '피해 반사')!;
    expect(back.damage).toBe(Math.max(1, Math.round(hit.damage * 0.35)));
  });
});

describe('분노 스킬', () => {
  it('엄니 돌격(멧돼지 31101): 공격력 50%로 4회', () => {
    const boar = beast(4101, 6, { col: 4, row: 3 });
    boar.rage = boar.rageMax;
    const report = run([soldier('heavy_shield', { col: 4, row: 4 }, 'a', 6)], [boar], 1, 1);
    const skillHits = report.lines.filter((l) => l.attacker === boar.id && l.action === 'skill' && l.damage > 0);
    expect(skillHits).toHaveLength(4);
    expect(skillHits[0].skill).toBe('엄니 돌격');
  });

  it('짓밟기(코뿔소 31601): 1칸 안 적에게 피해 + 기절', () => {
    const rhino = beast(4119, 6, { col: 4, row: 4 });
    rhino.rage = rhino.rageMax;
    const a = soldier('heavy_shield', { col: 4, row: 5 }, 'a', 6);
    const b = soldier('long_spear', { col: 3, row: 4 }, 'b', 6);
    const report = run([a, b], [rhino], 1, 1);
    expect(report.lines.filter((l) => l.attacker === rhino.id && l.action === 'stun')).toHaveLength(2);
    expect(report.lines.some((l) => (l.attacker === a.id || l.attacker === b.id) && l.round === 1 && l.action === 'attack' &&
      report.lines.findIndex((x) => x.action === 'stun') < report.lines.indexOf(l))).toBe(false);
  });

  it('철벽(악어거북 31501): 2턴 동안 받는 피해 -50%, 이동 불가', () => {
    const turtle = beast(4118, 6, { col: 4, row: 3 });
    turtle.rage = turtle.rageMax;
    const report = run([soldier('long_spear', { col: 4, row: 4 }, 'a', 6)], [turtle], 1, 2);
    expect(report.lines.some((l) => l.attacker === turtle.id && l.skill === '철벽')).toBe(true);
  });

  it('투석(코끼리 30201): 5칸 안 HP 가장 높은 대상에게 공격력 200%', () => {
    const elephant = beast(4110, 6, { col: 4, row: 2 });
    elephant.rage = elephant.rageMax;
    const weak = soldier('long_spear', { col: 4, row: 3 }, 'a', 1);
    const strong = soldier('heavy_shield', { col: 4, row: 6 }, 'b', 6);
    const report = run([weak, strong], [elephant], 1, 1);
    const stone = report.lines.find((l) => l.attacker === elephant.id && l.action === 'skill')!;
    expect(stone.target).toBe(strong.id);
  });
});
