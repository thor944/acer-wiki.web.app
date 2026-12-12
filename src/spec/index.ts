import soldiersJson from '../../data/specs/soldiers.json';
import heroesJson from '../../data/specs/heroes.json';
import equipmentJson from '../../data/specs/equipment.json';
import policiesJson from '../../data/specs/policies.json';
import monstersJson from '../../data/specs/monsters.json';
import battleJson from '../../data/specs/battle.json';
import mapJson from '../../data/specs/map.json';
import difficultyJson from '../../data/specs/difficulty.json';
import type { SpecSet, Soldier, Equipment, Policy, Hero, DifficultyDef } from './types';

/**
 * 스펙 로더.
 * JSON 은 Vite 가 번들에 인라인하므로 오프라인(APK)에서도 그대로 동작한다.
 * 스킨은 이 스펙을 읽기만 하고, 게임 로직은 스킨을 모른다.
 */
export const specs: SpecSet = {
  soldiers: soldiersJson as unknown as SpecSet['soldiers'],
  heroes: heroesJson as unknown as SpecSet['heroes'],
  equipment: equipmentJson as unknown as SpecSet['equipment'],
  policies: policiesJson as unknown as SpecSet['policies'],
  monsters: monstersJson as unknown as SpecSet['monsters'],
  battle: battleJson as unknown as SpecSet['battle'],
  map: mapJson as unknown as SpecSet['map'],
  difficulty: difficultyJson as unknown as SpecSet['difficulty'],
};

export function soldierById(id: string): Soldier {
  const found = specs.soldiers.soldiers.find((s) => s.id === id);
  if (!found) throw new Error(`unknown soldier: ${id}`);
  return found;
}

export function equipmentById(id: string): Equipment {
  const found = specs.equipment.equipment.find((e) => e.id === id);
  if (!found) throw new Error(`unknown equipment: ${id}`);
  return found;
}

export function policyByCode(code: string): Policy {
  const found = specs.policies.policies.find((p) => p.code === code);
  if (!found) throw new Error(`unknown policy: ${code}`);
  return found;
}

export function heroById(id: string): Hero {
  const found = specs.heroes.heroes.find((h) => h.id === id);
  if (!found) throw new Error(`unknown hero: ${id}`);
  return found;
}

export function difficultyById(id: string): DifficultyDef {
  const found = specs.difficulty.difficulties.find((d) => d.id === id);
  if (!found) throw new Error(`unknown difficulty: ${id}`);
  return found;
}

/** 병사의 레벨별 HP/공격력. 스펙에 없는 레벨은 마지막 값으로 클램프한다. */
export function soldierLevelStats(soldier: Soldier, level: number): { hp: number; atk: number } {
  const rows = soldier.levels;
  if (rows.length === 0) return { hp: 1, atk: 1 };
  const sorted = [...rows].sort((a, b) => a.level - b.level);
  const hit = sorted.find((r) => r.level === level) ?? sorted[sorted.length - 1];
  return { hp: hit.hp, atk: hit.atk };
}

/** 액티브 스킬의 레벨별 피해 계수(공격력 배율). 표기 예: "100% × 공격력". */
export function activeSkillCoef(soldier: Soldier, level: number): number {
  const active = soldier.skills.find((s) => s.type.includes('액티브') && s.levels && s.levels.length > 0);
  if (!active || !active.levels) return 1;
  const row =
    active.levels.find((r) => String(r['레벨']) === String(level)) ??
    active.levels[active.levels.length - 1];
  const cell = row['피해 계수'] ?? Object.values(row)[1] ?? '';
  const m = /(\d+)\s*%/.exec(String(cell));
  return m ? Number(m[1]) / 100 : 1;
}

/** 액티브 스킬 보유 여부. 병기·일부 병종은 분노/액티브가 없다. */
export function hasActiveSkill(soldier: Soldier): boolean {
  return soldier.skills.some((s) => s.type.includes('액티브'));
}
