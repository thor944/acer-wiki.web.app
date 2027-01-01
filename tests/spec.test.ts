import { describe, expect, it } from 'vitest';
import { specs, activeSkillCoef, hasActiveSkill, soldierById, soldierLevelStats } from '../src/spec';

describe('스펙 데이터 (data/specs/*.json)', () => {
  it('병종 26종이 모두 창병·방패병·궁병·기병·병기 중 하나로 분류된다', () => {
    expect(specs.soldiers.soldiers).toHaveLength(26);
    const classIds = new Set(specs.soldiers.classes.map((c) => c.id));
    for (const s of specs.soldiers.soldiers) {
      expect(classIds.has(s.classId), `${s.name} 의 병과 ${s.classId}`).toBe(true);
    }
  });

  it('병종 id 가 유일하고 레벨 1~6 능력치가 단조 증가한다 (병기는 고정 능력치)', () => {
    const ids = specs.soldiers.soldiers.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of specs.soldiers.soldiers) {
      if (s.isSiege) {
        // 위키: 병기는 훈련할 수 없고 '레벨 1로 취급'
        expect(s.levels, s.name).toHaveLength(1);
        expect(s.levels[0].hp).toBeGreaterThan(0);
        continue;
      }
      expect(s.levels.map((l) => l.level), s.name).toEqual([1, 2, 3, 4, 5, 6]);
      for (let i = 1; i < s.levels.length; i += 1) {
        expect(s.levels[i].hp, `${s.name} Lv${i + 1} HP`).toBeGreaterThan(s.levels[i - 1].hp);
        expect(s.levels[i].atk, `${s.name} Lv${i + 1} 공격력`).toBeGreaterThan(s.levels[i - 1].atk);
      }
    }
  });

  it('위키에서 확인한 대표 수치가 그대로 들어 있다 (장창)', () => {
    const s = soldierById('long_spear');
    expect(s.name).toBe('장창');
    expect(s.stats).toMatchObject({ rageStart: 4, rageMax: 6, moveRange: 3, attackRange: 1, attackSpeed: 2, marchSpeed: 62 });
    expect(s.levels[0]).toEqual({ level: 1, hp: 135, atk: 10 });
    expect(s.levels[5]).toEqual({ level: 6, hp: 396, atk: 30 });
    const active = s.skills.find((k) => k.type.includes('액티브'));
    expect(active?.levels?.[5]['피해 계수']).toContain('150%');
  });

  it('액티브 스킬 계수를 레벨별로 읽는다', () => {
    const s = soldierById('long_spear');
    expect(activeSkillCoef(s, 1)).toBeCloseTo(1.0);
    expect(activeSkillCoef(s, 6)).toBeCloseTo(1.5);
    expect(hasActiveSkill(s)).toBe(true);
    expect(hasActiveSkill(soldierById('heavy_crossbow'))).toBe(false);
  });

  it('레벨이 스펙 범위를 벗어나면 마지막 레벨 값으로 클램프한다', () => {
    const s = soldierById('long_spear');
    expect(soldierLevelStats(s, 9)).toEqual({ hp: 396, atk: 30 });
  });

  it('영웅 59명, 장비 42+24종, 정책 54종(위키 51 + 외교 설계 3)이 모두 채워져 있고 id 가 유일하다', () => {
    expect(specs.heroes.heroes).toHaveLength(59);
    expect(specs.equipment.counts).toEqual({ general: 42, exclusive: 24 });
    expect(specs.equipment.equipment).toHaveLength(66);
    expect(specs.policies.policies).toHaveLength(54);
    for (const list of [specs.heroes.heroes, specs.equipment.equipment, specs.policies.policies]) {
      const ids = list.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('영웅은 빙의 병종·스킬·3단계 재능을 갖는다', () => {
    for (const h of specs.heroes.heroes) {
      expect(h.boundSoldierName, h.name).toBeTruthy();
      expect(h.skill?.description, h.name).toBeTruthy();
      expect(h.talents.basic.length, h.name).toBeGreaterThan(0);
      expect(h.talents.advanced.length, h.name).toBeGreaterThan(0);
    }
  });

  it('영웅의 빙의 병종이 병종 id 로 연결된다', () => {
    const soldierIds = new Set(specs.soldiers.soldiers.map((s) => s.id));
    for (const h of specs.heroes.heroes) {
      expect(h.boundSoldierId, h.name).toBeTruthy();
      expect(soldierIds.has(h.boundSoldierId as string), h.name).toBe(true);
    }
    // 확인된 전용 무기는 담당 병종이 붙어 있다 (위키·나무위키 대응표)
    const spearWeapon = specs.equipment.equipment.find((e) => e.kind === 'exclusive' && e.name === '장창');
    expect(spearWeapon?.forSoldierId).toBe('long_spear');
  });

  it('정책 효과의 1/2/3레벨 수치를 뽑아냈다', () => {
    const harvest = specs.policies.policies.find((p) => p.name === '풍성한 수확');
    expect(harvest?.levelValues).toEqual([100, 150, 200]);
    const withValues = specs.policies.policies.filter((p) => Array.isArray(p.levelValues) && p.levelValues.length === 3);
    expect(withValues.length).toBeGreaterThan(30);
  });

  it('전투 규칙은 위키 확인값과 설계값을 구분해 담고 있다', () => {
    expect(specs.battle.verified.rageGainOnAttack).toBe(1);
    expect(specs.battle.verified.rageGainOnHit).toBe(1);
    expect(specs.battle.verified.unitsWithoutRage).toContain('catapult');
    expect(specs.battle.design.affinity.spearVsCavalry?.atkPct).toBe(40);
  });

  it('M2 경영 스펙(management.json)이 14개 건물 효과와 건설·징집·전투 규칙을 덮는다', () => {
    const ruleIds = Object.keys(specs.management.buildings);
    expect(ruleIds.sort()).toEqual(specs.map.buildings.map((b) => b.id).sort());
    expect(specs.management.build.slots).toBe(3);
    expect(specs.management.build.queueSlots).toBe(3);
    expect(specs.management.build.secondsBase).toBe(10);
    expect(specs.management.recruit.costPerSoldier.food).toBeGreaterThan(0);
    expect(specs.management.battle.skillCooldownRounds).toBeGreaterThan(0);
    for (const [id, rule] of Object.entries(specs.management.buildings)) {
      expect(rule.kind, id).toBeTruthy();
    }
  });

  it('정책 효과 해석표가 정책 54종을 모두 덮고, 수치는 policies.json 에서 온다', () => {
    const effectIds = Object.keys(specs.policyEffects.effects);
    expect(effectIds).toHaveLength(54);
    expect(effectIds.sort()).toEqual(specs.policies.policies.map((p) => p.id).sort());
    const inert = Object.values(specs.policyEffects.effects).filter((e) => e.kind === 'inert');
    // 무역 증시를 마지막으로 모든 정책이 효과에 연결됐다. 다시 끄는 정책이 생기면 사유를 적어야 한다.
    for (const effect of inert) expect(effect.reason, '싱글모드 범위 밖 사유').toBeTruthy();
    // 효과 수치 자체는 이 파일에 없다(정책 levelValues 가 유일한 원천).
    for (const effect of Object.values(specs.policyEffects.effects)) {
      expect(Object.keys(effect)).not.toContain('values');
    }
  });

  it('맵·난이도 스펙에 MVP 규칙 수치가 들어 있다', () => {
    expect(specs.map.grid.mvpWidth).toBeGreaterThanOrEqual(32);
    expect(specs.map.plots.map((p) => p.id)).toEqual(['crop', 'wood', 'stone', 'iron']);
    expect(specs.map.economy.storage.baseCap).toBeGreaterThan(0);
    // 대표 요청(2026-12-26): 영토 점령에 자원이 들지 않는다.
    expect(specs.map.economy.claimCost.foodPerTile).toBe(0);
    expect(specs.difficulty.difficulties.map((d) => d.startCandidates)).toEqual([5, 3, 2, 1]);
  });
});
