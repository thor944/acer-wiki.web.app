import {
  activeSkill,
  activeSkillCoef,
  activeSkillHealPct,
  activeSkillTargets,
  hasActiveSkill,
  passiveDominanceClass,
  soldierById,
  soldierLevelStats,
  specs,
} from '../spec';
import type { BattleSpec, Monster, Soldier } from '../spec/types';
import type { BattleReport, BattleReportLine, BattleSummaryUnit } from './types';
import type { Rng } from './rng';

/**
 * 오토배틀 엔진.
 *
 * 수치는 전부 `data/specs` 에서 온다.
 * - HP·공격력: `soldiers.json` 레벨표 (+ 영웅·장비·정책 보정은 `UnitMods`)
 * - 공격 속도·분노·사거리·이동: `soldiers.stats`
 * - 액티브 스킬 계수·대상 수·회복: `soldiers.skills` 문장과 레벨표
 * - 병종 상성: 패시브 이름(`기병 압도` 등) → `battle.json.design.affinity`
 * - 지형·건물 방어: `map.json.terrain.defenseMod`, `management.json.battle`
 *
 * 배치: 같은 편은 앞줄(pos 0)부터 차례로 서고, 두 편의 앞줄 거리는
 * `frontDistance` 다. 사거리 안에 대상이 없으면 이동 범위만큼 앞으로 나아간다.
 */

export interface UnitMods {
  atkMul: number;
  hpMul: number;
  atkFlat: number;
  hpFlat: number;
  /** 받는 피해 감소(0~0.9) */
  damageReduction: number;
  /** 가한 피해의 일부를 회복 */
  lifesteal: number;
  /** 턴마다 자신 레벨 × 값 만큼 회복 */
  regenPerLevel: number;
  rangeBonus: number;
  /** 야외 몬스터에게 주는 피해 +% */
  damageVsMonsterPct: number;
  /** 자신보다 레벨이 낮은 적에게 주는 피해 +%/레벨격차 */
  damageVsLowerLevelPct: number;
  /** 최대 레벨 병사의 주는 피해 +% */
  damageAtMaxLevelPct: number;
}

export const DEFAULT_MODS: UnitMods = {
  atkMul: 1,
  hpMul: 1,
  atkFlat: 0,
  hpFlat: 0,
  damageReduction: 0,
  lifesteal: 0,
  regenPerLevel: 0,
  rangeBonus: 0,
  damageVsMonsterPct: 0,
  damageVsLowerLevelPct: 0,
  damageAtMaxLevelPct: 0,
};

export function mergeMods(...parts: (Partial<UnitMods> | undefined)[]): UnitMods {
  const out: UnitMods = { ...DEFAULT_MODS };
  for (const part of parts) {
    if (!part) continue;
    out.atkMul *= part.atkMul ?? 1;
    out.hpMul *= part.hpMul ?? 1;
    out.atkFlat += part.atkFlat ?? 0;
    out.hpFlat += part.hpFlat ?? 0;
    out.damageReduction = Math.min(0.9, out.damageReduction + (part.damageReduction ?? 0));
    out.lifesteal += part.lifesteal ?? 0;
    out.regenPerLevel += part.regenPerLevel ?? 0;
    out.rangeBonus += part.rangeBonus ?? 0;
    out.damageVsMonsterPct += part.damageVsMonsterPct ?? 0;
    out.damageVsLowerLevelPct += part.damageVsLowerLevelPct ?? 0;
    out.damageAtMaxLevelPct += part.damageAtMaxLevelPct ?? 0;
  }
  return out;
}

export interface Unit {
  id: string;
  soldierId: string;
  level: number;
  side: 'attacker' | 'defender';
  hp: number;
  hpMax: number;
  atk: number;
  rage: number | null;
  rageMax: number | null;
  attackSpeed: number;
  skillCoef: number;
  classId: string;
  name: string;
  /** 진형 위치(0 = 앞줄) */
  pos: number;
  /** 앞으로 나아간 칸 수 */
  advance: number;
  /** 다음에 액티브 스킬을 쓸 수 있는 라운드 */
  skillReadyRound: number;
  moveRange: number;
  attackRange: number;
  dominanceClass: string | null;
  skillName: string | null;
  skillTargets: number;
  healPct: number;
  mods: UnitMods;
}

export interface MakeUnitOptions {
  mods?: Partial<UnitMods>;
  name?: string;
  /** 스펙에 없는 개체(야수·AI 수비대)의 고정 능력치 */
  hp?: number;
  atk?: number;
  attackSpeed?: number;
  attackRange?: number;
  moveRange?: number;
  rageStart?: number | null;
  rageMax?: number | null;
  classId?: string;
  soldierId?: string;
  /** 같은 편 안에서의 진형 위치 */
  pos?: number;
  level?: number;
}

export function makeUnit(
  soldierId: string,
  level: number,
  side: Unit['side'],
  suffix: string,
  options: MakeUnitOptions = {},
): Unit {
  const soldier: Soldier = soldierById(soldierId);
  const st = soldierLevelStats(soldier, level);
  const mods = mergeMods(options.mods);
  const noRage = soldier.isSiege || !hasActiveSkill(soldier) || soldier.stats.rageMax === null;
  const hp = Math.round((options.hp ?? st.hp) * mods.hpMul + mods.hpFlat);
  const atk = Math.round((options.atk ?? st.atk) * mods.atkMul + mods.atkFlat);
  return {
    id: `${options.soldierId ?? soldierId}#${suffix}`,
    soldierId: options.soldierId ?? soldierId,
    level: options.level ?? level,
    side,
    hp: Math.max(1, hp),
    hpMax: Math.max(1, hp),
    atk: Math.max(1, atk),
    rage: noRage ? null : (options.rageStart ?? soldier.stats.rageStart ?? 0),
    rageMax: noRage ? null : (options.rageMax ?? soldier.stats.rageMax ?? 0),
    attackSpeed: options.attackSpeed ?? soldier.stats.attackSpeed ?? 2,
    skillCoef: noRage ? 1 : activeSkillCoef(soldier, level),
    classId: options.classId ?? soldier.classId,
    name: options.name ?? soldier.name,
    pos: options.pos ?? 0,
    advance: 0,
    skillReadyRound: 1,
    moveRange: options.moveRange ?? soldier.stats.moveRange ?? 1,
    attackRange: (options.attackRange ?? soldier.stats.attackRange ?? 1) + mods.rangeBonus,
    dominanceClass: passiveDominanceClass(soldier),
    skillName: activeSkill(soldier)?.name ?? null,
    skillTargets: activeSkillTargets(soldier, specs.battle.design.maxTargetsPerSkill),
    healPct: activeSkillHealPct(soldier),
    mods,
  };
}

/** 중립 야수 1개체를 수비 유닛으로 만든다(능력치는 mapgen 이 스펙에서 만든 타일 값). */
export function makeBeastUnit(
  beast: { name: string; level: number; hp: number; atk: number; moveRange: number; attackRange: number },
  side: Unit['side'],
  suffix: string,
  pos = 0,
): Unit {
  const def: Monster | null = specs.monsters.monsters.find((m) => m.name === beast.name) ?? null;
  const rules = specs.management.battle.monster;
  return {
    id: `beast:${beast.name}#${suffix}`,
    soldierId: `beast:${beast.name}`,
    level: beast.level,
    side,
    hp: beast.hp,
    hpMax: beast.hp,
    atk: beast.atk,
    rage: def?.rageMax ? (def.rageStart ?? rules.rageStart) : rules.rageStart,
    rageMax: def?.rageMax ?? rules.rageMax,
    attackSpeed: rules.attackSpeed,
    skillCoef: 1,
    classId: 'monster',
    name: beast.name,
    pos,
    advance: 0,
    skillReadyRound: 1,
    moveRange: beast.moveRange ?? def?.moveRange ?? rules.attackSpeed,
    attackRange: beast.attackRange ?? def?.attackRange ?? 1,
    dominanceClass: null,
    skillName: null,
    skillTargets: 1,
    healPct: 0,
    mods: { ...DEFAULT_MODS },
  };
}

export interface BattleOptions {
  /** 수비 측이 서 있는 지형·건물의 피해 감소(0~) */
  defenderDefense?: number;
  /** 공격 측 피해 감소(공격 측이 지형을 등지고 있을 때는 0) */
  attackerDefense?: number;
  attackerLabel?: string;
  defenderLabel?: string;
  attackerSquads?: BattleSummaryUnit[];
  defenderSquads?: BattleSummaryUnit[];
  maxRounds?: number;
}

export function affinityKey(attackerClass: string, defenderClass: string): string {
  return `${attackerClass}Vs${defenderClass.charAt(0).toUpperCase()}${defenderClass.slice(1)}`;
}

/** 공격 측 병과가 방어 측 병과를 압도할 때의 배율. 패시브가 없으면 1. */
export function affinityMul(rules: BattleSpec, attackerClass: string, defenderClass: string): number {
  return rules.design.affinity[affinityKey(attackerClass, defenderClass)]?.atkMul ?? 1;
}

function alive(units: Unit[]): Unit[] {
  return units.filter((u) => u.hp > 0);
}

function order(units: Unit[]): Unit[] {
  return [...units].sort((a, b) => {
    if (b.attackSpeed !== a.attackSpeed) return b.attackSpeed - a.attackSpeed;
    if (a.side !== b.side) return a.side === 'attacker' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

function distanceBetween(a: Unit, b: Unit, frontDistance: number, spacing: number): number {
  const raw = frontDistance + (a.pos + b.pos - a.advance - b.advance) * spacing;
  return Math.max(frontDistance, raw);
}

/** 야수·AI 처치처럼 스펙 병과가 아닌 대상은 'monster' 로 다룬다. */
function classOf(unit: Unit): string {
  return unit.classId;
}

/**
 * 턴제 오토배틀.
 * - 공격 속도가 높은 유닛부터 행동한다(같으면 아군→적군→id).
 * - 사거리 안의 가장 가까운 적을 때린다. 없으면 이동 범위만큼 앞으로 나아간다.
 * - 분노가 최대면 다음 공격이 액티브 스킬(대상 수·회복·계수는 스펙 문장·표).
 */
export function simulateBattle(
  attackers: Unit[],
  defenders: Unit[],
  rules: BattleSpec,
  _rng: Rng,
  options: BattleOptions = {},
): BattleReport {
  const atk = attackers.map((u) => ({ ...u }));
  const def = defenders.map((u) => ({ ...u }));
  const lines: BattleReportLine[] = [];
  const maxRounds = options.maxRounds ?? rules.design.battleTimeoutTurns;
  const frontDistance = specs.management.battle.frontDistance;
  const spacing = specs.management.battle.rowSpacing;
  const defenderDefense = Math.min(0.8, Math.max(0, options.defenderDefense ?? 0));
  const attackerDefense = Math.min(0.8, Math.max(0, options.attackerDefense ?? 0));

  const push = (line: BattleReportLine) => {
    lines.push(line);
    // 로그가 지나치게 커지지 않게 최근 400줄만 보관한다(화면은 최근 것부터 보여준다).
    if (lines.length > 400) lines.splice(0, lines.length - 400);
  };

  for (let round = 1; round <= maxRounds; round += 1) {
    if (alive(atk).length === 0 || alive(def).length === 0) break;
    // 턴 시작 회복(정책 `생생불식` 등): 자신 레벨 × 값
    for (const unit of [...alive(atk), ...alive(def)]) {
      if (unit.mods.regenPerLevel > 0 && unit.hp < unit.hpMax) {
        const heal = Math.max(1, Math.round(unit.mods.regenPerLevel * unit.level));
        unit.hp = Math.min(unit.hpMax, unit.hp + heal);
        push({
          round,
          attacker: unit.id,
          attackerName: unit.name,
          target: unit.id,
          targetName: unit.name,
          damage: -heal,
          skill: null,
          killed: false,
          action: 'heal',
        });
      }
    }

    const acted = order([...alive(atk), ...alive(def)]);
    for (const unit of acted) {
      if (unit.hp <= 0) continue;
      const enemySide = unit.side === 'attacker' ? def : atk;
      const enemies = alive(enemySide);
      if (enemies.length === 0) break;

      const inRange = enemies
        .filter((e) => distanceBetween(unit, e, frontDistance, spacing) <= unit.attackRange)
        .sort((a, b) => distanceBetween(unit, a, frontDistance, spacing) - distanceBetween(unit, b, frontDistance, spacing));

      if (inRange.length === 0) {
        // 사거리 밖 — 이동 범위만큼 앞으로 나아간다(다음 턴에 닿을 수 있다).
        const before = unit.advance;
        unit.advance += Math.max(1, unit.moveRange);
        if (unit.advance !== before) {
          push({
            round,
            attacker: unit.id,
            attackerName: unit.name,
            target: '',
            targetName: '',
            damage: 0,
            skill: null,
            killed: false,
            action: 'move',
          });
        }
        continue;
      }

      const cooldown = specs.management.battle.skillCooldownRounds;
      const isSkill =
        unit.rage !== null && unit.rageMax !== null && unit.rage >= unit.rageMax && round >= unit.skillReadyRound;
      const coef = isSkill ? unit.skillCoef : 1;
      const maxTargets = isSkill ? Math.max(1, unit.skillTargets) : 1;
      const targets = inRange.slice(0, maxTargets);
      const targetDefense = (unit.side === 'attacker' ? defenderDefense : attackerDefense);

      for (const target of targets) {
        const damage = damageTo(unit, target, coef, rules, targetDefense);
        target.hp = Math.max(0, target.hp - damage.damage);
        const killed = target.hp <= 0;
        push({
          round,
          attacker: unit.id,
          attackerName: unit.name,
          target: target.id,
          targetName: target.name,
          damage: damage.damage,
          skill: isSkill ? unit.skillName : null,
          killed,
          action: isSkill ? 'skill' : 'attack',
        });
        if (unit.mods.lifesteal > 0 && damage.damage > 0) {
          const heal = Math.round(damage.damage * unit.mods.lifesteal);
          if (heal > 0) unit.hp = Math.min(unit.hpMax, unit.hp + heal);
        }
      }

      // 스킬 회복(문장: "이미 잃은 HP의 N%")
      if (isSkill && unit.healPct > 0 && unit.hp < unit.hpMax) {
        const heal = Math.round((unit.hpMax - unit.hp) * unit.healPct);
        unit.hp = Math.min(unit.hpMax, unit.hp + heal);
        if (heal > 0) {
          push({
            round,
            attacker: unit.id,
            attackerName: unit.name,
            target: unit.id,
            targetName: unit.name,
            damage: -heal,
            skill: unit.skillName,
            killed: false,
            action: 'heal',
          });
        }
      }

      if (unit.rage !== null && unit.rageMax !== null) {
        unit.rage = isSkill ? (soldierRageStart(unit.soldierId) ?? 0) : Math.min(unit.rageMax, unit.rage + rules.verified.rageGainOnAttack);
        if (isSkill) unit.skillReadyRound = round + Math.max(1, cooldown);
      }
      // 피격 분노는 살아남은 대상에게만 오른다(위키 규칙: 공격·피격 시 +1).
      for (const target of targets) {
        if (target.hp > 0 && target.rage !== null && target.rageMax !== null) {
          target.rage = Math.min(target.rageMax, target.rage + rules.verified.rageGainOnHit);
        }
      }
      if (alive(enemySide).length === 0) break;
    }
    if (alive(atk).length === 0 || alive(def).length === 0) break;
  }

  const attackerLosses = atk.filter((u) => u.hp <= 0).length;
  const defenderLosses = def.filter((u) => u.hp <= 0).length;
  const attackerSurvivors = alive(atk).length;
  const defenderSurvivors = alive(def).length;
  return {
    won: defenderSurvivors === 0 && attackerSurvivors > 0,
    rounds: lines.length > 0 ? lines[lines.length - 1].round : 0,
    lines,
    attackerLosses,
    defenderLosses,
    attackerUnits: atk.length,
    defenderUnits: def.length,
    attackerSurvivors,
    defenderSurvivors,
    attackerLabel: options.attackerLabel ?? '아군',
    defenderLabel: options.defenderLabel ?? '적군',
    attackerSquads: options.attackerSquads ?? [],
    defenderSquads: options.defenderSquads ?? [],
    rewards: null,
    captured: false,
    defenderDefense,
  };
}

function soldierRageStart(soldierId: string): number | null {
  try {
    return soldierById(soldierId).stats.rageStart;
  } catch {
    return null;
  }
}

interface DamageResult {
  damage: number;
}

function damageTo(
  attacker: Unit,
  target: Unit,
  coef: number,
  rules: BattleSpec,
  targetDefense: number,
): DamageResult {
  const targetClass = classOf(target);
  const dominance = attacker.dominanceClass;
  const aff = dominance && dominance === targetClass ? rules.design.affinity[affinityKey(attacker.classId, targetClass)] : undefined;

  let mul = aff?.atkMul ?? 1;

  // 피격 피해 감소: 대상의 정책·장비 + 방패병의 궁병 압도
  let reduction = target.mods.damageReduction;
  if (target.classId === 'shield' && attacker.classId === 'bow') {
    reduction += rules.design.affinity.shieldVsBow?.damageReduction ?? 0;
  }
  if (aff?.ignoreDamageReduction) reduction -= aff.ignoreDamageReduction;
  reduction = Math.min(0.9, Math.max(0, reduction));

  // 상대가 나를 압도하면 내 공격력이 깎인다(장창의 '기병에게 공격받을 시 -40%').
  if (target.dominanceClass === attacker.classId) {
    const counter = rules.design.affinity[affinityKey(target.classId, target.dominanceClass)];
    mul *= counter?.incomingAtkMul ?? 1;
  }

  // 야외 몬스터 추가 피해(정책)
  if (targetClass === 'monster') mul *= 1 + attacker.mods.damageVsMonsterPct / 100;

  // 레벨 격차(정책)
  if (attacker.mods.damageVsLowerLevelPct > 0 && target.level < attacker.level) {
    mul *= 1 + (attacker.mods.damageVsLowerLevelPct / 100) * (attacker.level - target.level);
  }
  // 최대 레벨 병사 추가 피해(정책)
  if (attacker.mods.damageAtMaxLevelPct > 0 && isMaxLevel(attacker)) {
    mul *= 1 + attacker.mods.damageAtMaxLevelPct / 100;
  }

  const raw = attacker.atk * coef * mul * (1 - reduction) * (1 - targetDefense);
  return { damage: Math.max(rules.design.damage.minDamage, Math.round(raw)) };
}

function isMaxLevel(unit: Unit): boolean {
  if (unit.classId === 'monster' || unit.classId === 'siege') return unit.level >= 1;
  return unit.level >= 6;
}

/** 액티브 스킬이 있는 유닛인지(UI 설명용). */
export function unitHasSkill(unit: Unit): boolean {
  return unit.skillName !== null;
}

export { hasActiveSkill };
