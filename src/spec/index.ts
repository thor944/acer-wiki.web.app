import soldiersJson from '../../data/specs/soldiers.json';
import heroesJson from '../../data/specs/heroes.json';
import equipmentJson from '../../data/specs/equipment.json';
import policiesJson from '../../data/specs/policies.json';
import monstersJson from '../../data/specs/monsters.json';
import landsJson from '../../data/specs/lands.json';
import battleJson from '../../data/specs/battle.json';
import mapJson from '../../data/specs/map.json';
import difficultyJson from '../../data/specs/difficulty.json';
import managementJson from '../../data/specs/management.json';
import policyEffectsJson from '../../data/specs/policy-effects.json';
import heroEffectsJson from '../../data/specs/hero-effects.json';
import invasionJson from '../../data/specs/invasion.json';
import talentEffectsJson from '../../data/specs/talent-effects.json';
import equipmentEffectsJson from '../../data/specs/equipment-effects.json';
import victoryJson from '../../data/specs/victory.json';
import territoryJson from '../../data/specs/territory.json';
import treasureJson from '../../data/specs/treasure.json';
import wheelJson from '../../data/specs/wheel.json';
import diplomacyJson from '../../data/specs/diplomacy.json';
import politicsJson from '../../data/specs/politics.json';
import type {
  SpecSet,
  Soldier,
  Equipment,
  Policy,
  Hero,
  HeroEffectEntry,
  DifficultyDef,
  Monster,
  BuildingRule,
  PolicyEffectDef,
  InvasionSpec,
  TalentEffectEntry,
  EquipmentEffectEntry,
} from './types';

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
  lands: landsJson as unknown as SpecSet['lands'],
  battle: battleJson as unknown as SpecSet['battle'],
  map: mapJson as unknown as SpecSet['map'],
  difficulty: difficultyJson as unknown as SpecSet['difficulty'],
  management: managementJson as unknown as SpecSet['management'],
  policyEffects: policyEffectsJson as unknown as SpecSet['policyEffects'],
  heroEffects: heroEffectsJson as unknown as SpecSet['heroEffects'],
  invasion: invasionJson as unknown as SpecSet['invasion'],
  talentEffects: talentEffectsJson as unknown as SpecSet['talentEffects'],
  equipmentEffects: equipmentEffectsJson as unknown as SpecSet['equipmentEffects'],
  victory: victoryJson as unknown as SpecSet['victory'],
  territory: territoryJson as unknown as SpecSet['territory'],
  treasure: treasureJson as unknown as SpecSet['treasure'],
  wheel: wheelJson as unknown as SpecSet['wheel'],
  diplomacy: diplomacyJson as unknown as SpecSet['diplomacy'],
  politics: politicsJson as unknown as SpecSet['politics'],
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

/** 영웅 스킬 수치 효과 해석(hero-effects.json). 없으면 null. */
export function heroEffectEntry(heroId: string): HeroEffectEntry | null {
  return specs.heroEffects.heroes.find((h) => h.id === heroId) ?? null;
}

/** 영웅 재능 전투 효과 해석(talent-effects.json, M4). */
export function talentEffectEntry(heroId: string): TalentEffectEntry | null {
  return specs.talentEffects.heroes.find((h) => h.id === heroId) ?? null;
}

/** 장비 효과 전투 효과 해석(equipment-effects.json, M4). */
export function equipmentEffectEntry(itemId: string): EquipmentEffectEntry | null {
  return specs.equipmentEffects.items.find((e) => e.id === itemId) ?? null;
}

/** 난이도별 AI 침공 배율. 어떤 난이도든 normal 로 폴백한다. */
export function invasionProfile(difficultyId: string): InvasionSpec['difficulty'][string] {
  return specs.invasion.difficulty[difficultyId] ?? specs.invasion.difficulty.normal;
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

export function activeSkill(soldier: Soldier): Soldier['skills'][number] | null {
  return soldier.skills.find((s) => s.type.includes('액티브')) ?? null;
}

/** 액티브 스킬 문장의 "최대 N개 대상" → 대상 수(전투 규칙 상한으로 클램프). */
export function activeSkillTargets(soldier: Soldier, cap: number = Infinity): number {
  const skill = activeSkill(soldier);
  if (!skill) return 1;
  // 설명이 비어 있으면 레벨 표 마지막 행 문장에서 읽는다(쌍창 난무·망치&방패 지진 해머 등).
  const last = skill.levels && skill.levels.length > 0 ? Object.values(skill.levels[skill.levels.length - 1]).join(' ') : '';
  const text = skill.description || last;
  const m = /최대\s*(\d+)\s*(?:개|명|기)?\s*(?:의\s*)?대상/.exec(text) ?? /(\d+)\s*(?:개|명)\s*대상/.exec(text);
  return Math.max(1, Math.min(cap, m ? Number(m[1]) : 1));
}

/** 액티브 스킬 문장의 "이미 잃은 HP의 30%" → 회복 비율(0 이면 회복 없음). */
export function activeSkillHealPct(soldier: Soldier): number {
  const skill = activeSkill(soldier);
  if (!skill) return 0;
  const m = /잃은\s*HP의\s*(\d+)\s*%/.exec(skill.description);
  return m ? Number(m[1]) / 100 : 0;
}

/** 패시브 스킬 이름(`기병 압도` 등)의 대상 병과 id. 스펙 병과 이름 → id 로 해석한다. */
export function passiveDominanceClass(soldier: Soldier): string | null {
  const passive = soldier.skills.find((s) => s.type.includes('패시브'));
  if (!passive) return null;
  const m = /^(\S+?)\s*압도/.exec(passive.name);
  if (!m) return null;
  const cls = specs.soldiers.classes.find((c) => c.name === m[1]);
  return cls ? cls.id : null;
}

export function classById(id: string): { id: string; name: string } | null {
  return specs.soldiers.classes.find((c) => c.id === id) ?? null;
}

export function monsterByName(name: string): Monster | null {
  return specs.monsters.monsters.find((m) => m.name === name) ?? null;
}

export function buildingRule(id: string): BuildingRule | null {
  return specs.management.buildings[id] ?? null;
}

export function policyEffect(id: string): PolicyEffectDef | null {
  return specs.policyEffects.effects[id] ?? null;
}

/** 정책의 레벨별 수치(1/2/3레벨). levelValues 가 없거나 문자열이면 숫자를 추출한다. */
export function policyLevelValue(policy: Policy, level: number): number {
  const raw = policy.levelValues?.[Math.max(0, Math.min(level - 1, (policy.levelValues?.length ?? 1) - 1))];
  if (typeof raw === 'number') return raw;
  const m = raw !== undefined ? /-?\d+(?:\.\d+)?/.exec(String(raw)) : null;
  return m ? Number(m[0]) : 0;
}
