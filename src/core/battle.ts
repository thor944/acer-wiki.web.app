import { activeSkillCoef, hasActiveSkill, soldierById, soldierLevelStats } from '../spec';
import type { BattleSpec, Soldier } from '../spec/types';
import type { BattleReport, BattleReportLine } from './types';
import type { Rng } from './rng';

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
}

export function makeUnit(soldierId: string, level: number, side: Unit['side'], suffix: string): Unit {
  const soldier: Soldier = soldierById(soldierId);
  const st = soldierLevelStats(soldier, level);
  const noRage = soldier.isSiege || !hasActiveSkill(soldier) || soldier.stats.rageMax === null;
  return {
    id: `${soldierId}#${suffix}`,
    soldierId,
    level,
    side,
    hp: st.hp,
    hpMax: st.hp,
    atk: st.atk,
    rage: noRage ? null : (soldier.stats.rageStart ?? 0),
    rageMax: noRage ? null : soldier.stats.rageMax,
    attackSpeed: soldier.stats.attackSpeed ?? 2,
    skillCoef: noRage ? 1 : activeSkillCoef(soldier, level),
    classId: soldier.classId,
    name: soldier.name,
  };
}

/** 창병의 '기병 압도'처럼 스펙에 적힌 상성만 배율로 적용한다. */
export function affinityMul(rules: BattleSpec, attackerClass: string, defenderClass: string): number {
  if (attackerClass === 'spear' && defenderClass === 'cavalry') {
    return rules.design.affinity.spearVsCavalry?.atkMul ?? 1;
  }
  if (attackerClass === 'cavalry' && defenderClass === 'bow') return rules.design.affinity.cavalryVsBow?.atkMul ?? 1;
  if (attackerClass === 'bow' && defenderClass === 'spear') return rules.design.affinity.bowVsSpear?.atkMul ?? 1;
  return 1;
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

/**
 * 턴제 오토배틀 (MVP 규칙).
 * - 공격 속도가 높은 유닛부터 행동한다.
 * - 공격하거나 공격받을 때 분노 +1, 최대 분노에 도달하면 다음 공격이 액티브 스킬이 된다(위키 확인 규칙).
 * - 병기·액티브 스킬 없는 병종은 분노가 없다.
 */
export function simulateBattle(
  attackers: Unit[],
  defenders: Unit[],
  rules: BattleSpec,
  _rng: Rng,
): BattleReport {
  const atk = attackers.map((u) => ({ ...u }));
  const def = defenders.map((u) => ({ ...u }));
  const lines: BattleReportLine[] = [];
  const maxRounds = rules.design.battleTimeoutTurns;

  for (let round = 1; round <= maxRounds; round += 1) {
    const acted = order([...alive(atk), ...alive(def)]);
    if (alive(atk).length === 0 || alive(def).length === 0) break;
    for (const unit of acted) {
      if (unit.hp <= 0) continue;
      const enemies = alive(unit.side === 'attacker' ? def : atk);
      if (enemies.length === 0) break;
      const target = enemies[0];
      const isSkill = unit.rage !== null && unit.rageMax !== null && unit.rage >= unit.rageMax;
      const coef = isSkill ? unit.skillCoef : 1;
      const aff = affinityMul(rules, unit.classId, target.classId);
      const dmg = Math.max(rules.design.damage.minDamage, Math.round(unit.atk * coef * aff));
      target.hp -= dmg;
      const killed = target.hp <= 0;
      target.hp = Math.max(0, target.hp);

      if (unit.rage !== null && unit.rageMax !== null) {
        if (isSkill) unit.rage = soldierById(unit.soldierId).stats.rageStart ?? 0;
        else unit.rage = Math.min(unit.rageMax, unit.rage + rules.verified.rageGainOnAttack);
      }
      if (target.rage !== null && target.rageMax !== null && !killed) {
        target.rage = Math.min(target.rageMax, target.rage + rules.verified.rageGainOnHit);
      }

      lines.push({
        round,
        attacker: unit.id,
        target: target.id,
        damage: dmg,
        skill: isSkill ? soldierById(unit.soldierId).skills.find((s) => s.type.includes('액티브'))?.name ?? null : null,
        killed,
      });
      if (alive(unit.side === 'attacker' ? def : atk).length === 0) break;
    }
    if (alive(atk).length === 0 || alive(def).length === 0) break;
  }

  const attackerLosses = atk.filter((u) => u.hp <= 0).length;
  const defenderLosses = def.filter((u) => u.hp <= 0).length;
  return {
    won: alive(def).length === 0 && alive(atk).length > 0,
    rounds: lines.length > 0 ? lines[lines.length - 1].round : 0,
    lines,
    attackerLosses,
    defenderLosses,
  };
}
