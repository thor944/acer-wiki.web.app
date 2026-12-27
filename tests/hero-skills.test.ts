import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { applyHeroBattleStart, makeUnit, simulateBattle } from '../src/core/battle';
import { compileHeroRig, heroSkillSummary } from '../src/core/hero-skills';
import { mulberry32 } from '../src/core/rng';

/**
 * M3 영웅 스킬 수치 효과.
 *
 * `data/specs/hero-effects.json` 이 문장 속 수치를 해석하고,
 * 오토배틀 엔진이 그 수치를 실제 피해·회복·기절·처형에 반영하는지 확인한다.
 */

function squad(soldierId: string, level: number, count: number, side: 'attacker' | 'defender', heroId?: string) {
  return Array.from({ length: count }, (_, i) =>
    makeUnit(soldierId, level, side, `${i}`, { pos: Math.floor(i / 4), heroId }),
  );
}

function fight(options: {
  heroId?: string;
  soldierId?: string;
  level?: number;
  count?: number;
  defenderSoldier?: string;
  defenderLevel?: number;
  defenderCount?: number;
  seed?: number;
}) {
  const attackers = squad(options.soldierId ?? 'long_spear', options.level ?? 3, options.count ?? 5, 'attacker', options.heroId);
  const defenders = squad(
    options.defenderSoldier ?? 'sword_shield',
    options.defenderLevel ?? 3,
    options.defenderCount ?? 3,
    'defender',
  );
  return simulateBattle(attackers, defenders, specs.battle, mulberry32(options.seed ?? 11));
}

/** 진영별 가한 피해 합계(로그의 attacker id 접두 병종으로 구분). */
function damageBy(report: ReturnType<typeof fight>, soldierIdPrefix: string): number {
  return report.lines
    .filter((line) => line.damage > 0 && line.attacker.startsWith(`${soldierIdPrefix}#`))
    .reduce((n, line) => n + line.damage, 0);
}

describe('hero-effects.json 해석', () => {
  it('영웅 59명 전원이 수치 효과 요약을 가진다', () => {
    expect(specs.heroEffects.heroes.length).toBe(59);
    for (const hero of specs.heroes.heroes) {
      const rig = compileHeroRig(hero.id);
      expect(rig, `${hero.id} 리그 없음`).toBeTruthy();
      expect(heroSkillSummary(hero.id).length, `${hero.id} 요약 없음`).toBeGreaterThan(0);
    }
  });

  it('대표 영웅의 해석 수치가 원문 범위의 중간값이다', () => {
    expect(heroSkillSummary('hero_011')).toContain('공격력 +22%'); // [15-30] → 22
    expect(heroSkillSummary('hero_002')).toContain('아군 최대 HP +10%');
    expect(heroSkillSummary('hero_058')).toContain('보호막');
    expect(heroSkillSummary('hero_059')).toContain('처형');
  });
});

describe('패시브 수치가 능력치에 반영된다', () => {
  it('신력(배행엄) 공격력 +23% 가 유닛 공격력에 들어간다', () => {
    const base = makeUnit('heavy_cavalry', 3, 'attacker', 'b1');
    const withHero = makeUnit('heavy_cavalry', 3, 'attacker', 'b2', { heroId: 'hero_011' });
    expect(withHero.atk).toBeGreaterThan(base.atk);
    expect(withHero.atk / base.atk).toBeCloseTo(1.23, 1);
  });

  it('여몽의 보호막 40 이 시작 보호막으로 붙는다', () => {
    const unit = makeUnit('long_sword', 3, 'attacker', 'x', { heroId: 'hero_022' });
    expect(unit.shield).toBe(40);
  });

  it('전투 시작 버프(고순 함진)가 아군 HP·공격력을 올린다', () => {
    const units = squad('spear_shield', 3, 4, 'attacker', 'hero_002');
    const before = units.map((u) => ({ hp: u.hpMax, atk: u.atk }));
    const applied = applyHeroBattleStart(units);
    expect(applied.join(' ')).toContain('함진');
    units.forEach((unit, i) => {
      expect(unit.hpMax).toBeGreaterThan(before[i].hp);
      expect(unit.atk).toBeGreaterThan(before[i].atk);
    });
  });

  it('패시브 공격력 증가가 같은 시드에서 더 많은 피해를 준다', () => {
    const control = fight({ soldierId: 'heavy_cavalry', level: 3, count: 6, seed: 21 });
    const buffed = fight({ soldierId: 'heavy_cavalry', level: 3, count: 6, heroId: 'hero_011', seed: 21 });
    // 칸 전장에서는 센 쪽이 더 빨리 끝나 총합이 줄 수 있다 — 한 번 칠 때의 피해로 비교한다.
    const perHit = (report: ReturnType<typeof fight>) => {
      const hits = report.lines.filter((line) => line.damage > 0 && line.action === 'attack' && line.attacker.startsWith('heavy_cavalry#'));
      return hits.length > 0 ? damageBy(report, 'heavy_cavalry') / hits.length : 0;
    };
    expect(perHit(buffed)).toBeGreaterThan(perHit(control));
  });
});

describe('발동 효과(주기·중첩·처형)', () => {
  it('효희(손상향)가 5라운드마다 적을 기절시킨다', () => {
    const report = fight({
      soldierId: 'heavy_crossbow',
      level: 6,
      count: 3,
      heroId: 'hero_016',
      defenderSoldier: 'heavy_shield',
      defenderLevel: 6,
      defenderCount: 3,
      seed: 3,
    });
    const stuns = report.lines.filter((line) => line.action === 'stun');
    expect(stuns.length).toBeGreaterThan(0);
    expect(stuns[0].skill).toBe('효희');
    expect(report.heroSkills ?? []).toContain(`${'손상향'}·효희`);
    // 기절한 대상은 그 라운드에 행동하지 않는다(로그에 같은 라운드 공격이 없다).
    const stunned = stuns[0].target;
    const sameRound = report.lines.filter((l) => l.round === stuns[0].round && l.attacker === stunned && l.action !== 'heal');
    expect(sameRound.length).toBe(0);
  });

  it('강공(서황)의 취약이 대상이 받는 피해를 늘린다', () => {
    const control = fight({ soldierId: 'cavalry_axe', level: 6, count: 4, defenderLevel: 6, defenderCount: 2, seed: 5 });
    const debuffed = fight({
      soldierId: 'cavalry_axe',
      level: 6,
      count: 4,
      heroId: 'hero_014',
      defenderLevel: 6,
      defenderCount: 2,
      seed: 5,
    });
    // 피해 합은 처치가 빨라지면(칼&방패 보호막이 덜 걸리면) 줄 수 있어 타격당 평균으로 비교한다.
    const perHit = (r: ReturnType<typeof fight>) => {
      const hits = r.lines.filter((l) => l.damage > 0 && l.attacker.startsWith('cavalry_axe#'));
      return hits.reduce((n, l) => n + l.damage, 0) / Math.max(1, hits.length);
    };
    expect(perHit(debuffed)).toBeGreaterThan(perHit(control));
  });

  it('재기(맹획)가 피격을 거듭할수록 주는 피해를 올린다', () => {
    const report = fight({
      soldierId: 'axe_shield',
      level: 6,
      count: 1,
      heroId: 'hero_009',
      defenderSoldier: 'heavy_shield',
      defenderLevel: 6,
      defenderCount: 1,
      seed: 8,
    });
    const attacks = report.lines.filter(
      (line) => line.attacker.startsWith('axe_shield#') && line.action === 'attack' && line.damage > 0,
    );
    expect(attacks.length).toBeGreaterThan(2);
    expect(attacks[attacks.length - 1].damage).toBeGreaterThan(attacks[0].damage);
  });

  it('명사수(황충)의 처형이 단일 타격 피해를 크게 만든다(여러 시드 최대값)', () => {
    const maxHit = (heroId?: string) => {
      let best = 0;
      for (let seed = 1; seed <= 12; seed += 1) {
        const report = fight({
          soldierId: 'longbow',
          level: 6,
          count: 5,
          heroId,
          defenderSoldier: 'longbow', // 같은 병과(상성 무관) — 압도 보정 없이 처형만 비교
          defenderLevel: 6,
          defenderCount: 3,
          seed,
        });
        for (const line of report.lines) best = Math.max(best, line.damage);
      }
      return best;
    };
    expect(maxHit('hero_059')).toBeGreaterThan(maxHit(undefined));
  });

  it('영웅 스킬은 같은 편에만 적용된다(적 유닛은 전투 시작 버프를 받지 않는다)', () => {
    const defenders = squad('sword_shield', 3, 2, 'defender');
    const before = defenders.map((u) => u.hpMax);
    const applied = applyHeroBattleStart(defenders);
    expect(applied).toEqual([]);
    expect(defenders.map((u) => u.hpMax)).toEqual(before);
  });
});
