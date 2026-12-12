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
import type { BattleSpec, HeroEffectDef, Monster, Soldier } from '../spec/types';
import type { BattleReport, BattleReportLine, BattleSummaryUnit } from './types';
import type { Rng } from './rng';
import {
  compileHeroRig,
  heroRegenPctMaxHp,
  heroStartShield,
  heroStaticMods,
  type HeroRig,
} from './hero-skills';

/**
 * 오토배틀 엔진.
 *
 * 수치는 전부 `data/specs` 에서 온다.
 * - HP·공격력: `soldiers.json` 레벨표 (+ 영웅·장비·정책 보정은 `UnitMods`)
 * - 공격 속도·분노·사거리·이동: `soldiers.stats`
 * - 액티브 스킬 계수·대상 수·회복: `soldiers.skills` 문장과 레벨표
 * - 병종 상성: 패시브 이름(`기병 압도` 등) → `battle.json.design.affinity`
 * - 영웅 스킬: `hero-effects.json`(문장 해석표) → 정적 보정·전투 시작 버프·발동 효과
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

export type UnitAuraKind = 'damageDealtPct' | 'damageReductionPct' | 'damageTakenPct' | 'lifestealPct';

export interface UnitAura {
  kind: UnitAuraKind;
  value: number;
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
  /** 영웅 스킬(빙의한 부대만) */
  heroRig: HeroRig | null;
  /** 전투 시작 버프로 받은 지속 효과 */
  auras: UnitAura[];
  /** 흡수되는 피해량(보호막) */
  shield: number;
  /** 이 라운드까지 행동하지 못한다(기절) */
  stunUntilRound: number;
  /** 적의 취약 효과(받는 피해 +%) */
  vulnPct: number;
  vulnUntilRound: number;
  /** 적의 공격력 감소 디버프 */
  debuffAtkPct: number;
  debuffAtkUntilRound: number;
  /** 다음 공격 1회에만 붙는 피해 증가 % */
  nextAttackPct: number;
  /** 피격 중첩(맹획·조운) */
  rampStacks: number;
  /** 처치 중첩(이사업) */
  killStacks: number;
  /** 액티브 스킬 시전 중첩(강유·곽거병) */
  skillStacks: number;
  /** 피격당 최대 HP 증가 중첩(조인) */
  hpStacks: number;
  /** 적의 최대 HP 감소 중첩(동탁) */
  shredStacks: number;
  /** 이동 중첩(하후연) */
  moveStacks: number;
  /** 분노 획득 중첩(전위) */
  rageStacks: number;
  /** 충돌 후 공격력 증가(허저) — 라운드마다 감소 */
  decayBoostPct: number;
  decayStartRound: number;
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
  /** 영웅이 빙의한 부대면 heroId — hero-effects.json 의 효과를 붙인다. */
  heroId?: string;
  /** 영웅 스킬 효과를 끄고 싶을 때(테스트·비교용) */
  skipHeroSkills?: boolean;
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
  const heroRig = options.heroId && !options.skipHeroSkills ? compileHeroRig(options.heroId) : null;
  const mods = mergeMods(options.mods, heroStaticMods(heroRig));
  const noRage = soldier.isSiege || !hasActiveSkill(soldier) || soldier.stats.rageMax === null;
  const hp = Math.round((options.hp ?? st.hp) * mods.hpMul + mods.hpFlat);
  const atk = Math.round((options.atk ?? st.atk) * mods.atkMul + mods.atkFlat);
  const hpMax = Math.max(1, hp);
  return {
    id: `${options.soldierId ?? soldierId}#${suffix}`,
    soldierId: options.soldierId ?? soldierId,
    level: options.level ?? level,
    side,
    hp: hpMax,
    hpMax,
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
    heroRig,
    auras: [],
    shield: heroStartShield(heroRig),
    stunUntilRound: 0,
    vulnPct: 0,
    vulnUntilRound: 0,
    debuffAtkPct: 0,
    debuffAtkUntilRound: 0,
    nextAttackPct: 0,
    rampStacks: 0,
    killStacks: 0,
    skillStacks: 0,
    hpStacks: 0,
    shredStacks: 0,
    moveStacks: 0,
    rageStacks: 0,
    decayBoostPct: 0,
    decayStartRound: 0,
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
    heroRig: null,
    auras: [],
    shield: 0,
    stunUntilRound: 0,
    vulnPct: 0,
    vulnUntilRound: 0,
    debuffAtkPct: 0,
    debuffAtkUntilRound: 0,
    nextAttackPct: 0,
    rampStacks: 0,
    killStacks: 0,
    skillStacks: 0,
    hpStacks: 0,
    shredStacks: 0,
    moveStacks: 0,
    rageStacks: 0,
    decayBoostPct: 0,
    decayStartRound: 0,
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

function effectActive(effect: HeroEffectDef, unit: Unit, round: number): boolean {
  switch (effect.trigger) {
    case 'passive':
    case 'battleStart':
      return true;
    case 'hpAbove':
      return (unit.hp / unit.hpMax) * 100 >= (effect.thresholdPct ?? 50);
    case 'hpBelow':
      return (unit.hp / unit.hpMax) * 100 < (effect.thresholdPct ?? 50);
    case 'roundsBefore':
      return round <= (effect.rounds ?? 0);
    case 'afterRounds':
      return round > (effect.rounds ?? 0);
    default:
      return false;
  }
}

/** 같은 편의 영웅 리그(중복 제거). 부대 인원수만큼 효과가 곱해지지 않게 한다. */
function sideRigs(units: Unit[]): HeroRig[] {
  const seen = new Set<string>();
  const out: HeroRig[] = [];
  for (const unit of units) {
    if (!unit.heroRig || seen.has(unit.heroRig.heroId)) continue;
    seen.add(unit.heroRig.heroId);
    out.push(unit.heroRig);
  }
  return out;
}

function auraSum(unit: Unit, kind: UnitAuraKind): number {
  return unit.auras.reduce((n, a) => (a.kind === kind ? n + a.value : n), 0);
}

/** 영웅 효과(자신 + 같은 편)의 조건부·동적 '주는 피해' 증가 %. */
function dynamicOffensePct(unit: Unit, round: number, allies: HeroRig[]): number {
  let pct = auraSum(unit, 'damageDealtPct');
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self') continue;
      if (effect.kind === 'atkPct' && effect.trigger === 'passive') continue; // mods 에 이미 반영
      if (effect.kind !== 'atkPct' && effect.kind !== 'damageDealtPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      pct += effect.value ?? 0;
    }
    for (const effect of own.effects) {
      if (effect.kind === 'rampOnSkill') pct += (effect.damageDealtPctPerStack ?? 0) * unit.skillStacks;
      if (effect.kind === 'rampOnHitTaken') pct += (effect.value ?? 0) * unit.rampStacks;
      if (effect.kind === 'rampOnMove') pct += (effect.value ?? 0) * unit.moveStacks;
      if (effect.kind === 'missingHpDamagePct') {
        pct += (effect.value ?? 0) * (100 - (unit.hp / unit.hpMax) * 100);
      }
    }
    if (unit.decayBoostPct > 0) {
      const decay = (own.effects.find((e) => e.kind === 'atkPctDecay')?.decayPerRoundPct ?? 0) *
        Math.max(0, round - unit.decayStartRound);
      pct += Math.max(0, unit.decayBoostPct - decay);
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad') continue;
      if (effect.kind !== 'atkPct' && effect.kind !== 'damageDealtPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      pct += effect.value ?? 0;
    }
  }
  return pct;
}

/** 조건부 공격력 +flat(처치·분노·스킬 중첩). */
function dynamicAtkFlat(unit: Unit): number {
  const rig = unit.heroRig;
  if (!rig) return 0;
  let flat = 0;
  for (const effect of rig.effects) {
    if (effect.kind === 'atkPerKill') flat += (effect.value ?? 0) * unit.killStacks;
    if (effect.kind === 'rampOnRageGain') flat += (effect.value ?? 0) * unit.rageStacks;
    if (effect.kind === 'rampOnSkill') flat += (effect.atkFlatPerStack ?? 0) * unit.skillStacks;
  }
  return flat;
}

/** 받는 피해 감소 비율(0~0.9). */
function dynamicReduction(unit: Unit, round: number, allies: HeroRig[]): number {
  let reduction = unit.mods.damageReduction + auraSum(unit, 'damageReductionPct') / 100;
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self') continue;
      if (effect.kind !== 'damageReductionPct') continue;
      if (effect.trigger === 'passive') continue; // mods 에 이미 반영
      if (!effectActive(effect, unit, round)) continue;
      reduction += (effect.value ?? 0) / 100;
    }
    for (const effect of own.effects) {
      if (effect.kind === 'rampOnSkill') reduction += ((effect.damageReductionPctPerStack ?? 0) * unit.skillStacks) / 100;
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad' || effect.kind !== 'damageReductionPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      reduction += (effect.value ?? 0) / 100;
    }
  }
  return Math.min(0.9, Math.max(0, reduction));
}

/** 추가로 받는 피해 %(취약·아군 전체 디버프). */
function dynamicTakenPct(unit: Unit, round: number, allies: HeroRig[]): number {
  let pct = auraSum(unit, 'damageTakenPct');
  if (unit.vulnUntilRound >= round) pct += unit.vulnPct;
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self' || effect.kind !== 'damageTakenPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      pct += effect.value ?? 0;
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad' || effect.kind !== 'damageTakenPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      pct += effect.value ?? 0;
    }
  }
  return pct;
}

/** 라운드 시작 회복량(영웅 스킬 재생). */
function heroRegen(unit: Unit, round: number, allies: HeroRig[]): number {
  let heal = 0;
  const pctMax = heroRegenPctMaxHp(unit.heroRig);
  if (pctMax > 0) heal += (unit.hpMax * pctMax) / 100;
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self') continue;
      if (effect.kind === 'regenFlat') heal += effect.value ?? 0;
      if (effect.kind === 'regenPctMaxHp') heal += (unit.hpMax * (effect.value ?? 0)) / 100;
      if (effect.kind === 'hpPerHitTaken' && unit.hpStacks >= (effect.maxStacks ?? 0)) {
        heal += (unit.hpMax * (effect.healPctMaxHpAtMax ?? 0)) / 100;
      }
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad') continue;
      if (!effectActive(effect, unit, round)) continue;
      if (effect.kind === 'regenFlat') heal += effect.value ?? 0;
      if (effect.kind === 'regenPctMaxHp') heal += (unit.hpMax * (effect.value ?? 0)) / 100;
    }
  }
  return Math.round(heal);
}

/** 전투 시작 효과(전투 시작 버프·보호막·자신 HP 소모). */
function applyBattleStart(units: Unit[], applied: Set<string>): void {
  const rigs = sideRigs(units);
  for (const rig of rigs) {
    const owners = units.filter((u) => u.heroRig?.heroId === rig.heroId);
    for (const effect of rig.effects) {
      if (effect.trigger !== 'battleStart') continue;
      let targets: Unit[];
      if (effect.scope === 'self') {
        targets = owners;
      } else {
        const sorted = [...units].sort((a, b) => (a.pos - b.pos) || a.id.localeCompare(b.id));
        targets = sorted.slice(0, effect.targets ?? sorted.length);
      }
      if (targets.length === 0) continue;
      for (const target of targets) applyStartEffect(target, effect);
      applied.add(`${rig.heroName}·${rig.skillName}`);
    }
  }
}

function applyStartEffect(target: Unit, effect: HeroEffectDef): void {
  const value = effect.value ?? 0;
  switch (effect.kind) {
    case 'hpPct': {
      const gain = Math.round((target.hpMax * value) / 100);
      target.hpMax += gain;
      target.hp += gain;
      break;
    }
    case 'atkPct':
      target.atk = Math.max(1, Math.round(target.atk * (1 + value / 100)));
      break;
    case 'atkFlat':
      target.atk += value;
      break;
    case 'hpFlat': {
      const stacks = effect.maxStacks ? Math.max(1, Math.round(stacksOf(effect) / 2)) : 1;
      const gain = value * stacks;
      target.hpMax += gain;
      target.hp += gain;
      break;
    }
    case 'damageDealtPct':
      target.auras.push({ kind: 'damageDealtPct', value });
      break;
    case 'damageReductionPct':
      target.auras.push({ kind: 'damageReductionPct', value });
      break;
    case 'damageTakenPct':
      target.auras.push({ kind: 'damageTakenPct', value });
      break;
    case 'lifestealPct':
      target.mods.lifesteal += value / 100;
      break;
    case 'shieldPct':
      target.shield += Math.round((target.hpMax * value) / 100);
      break;
    case 'selfHpCostPct':
      target.hp = Math.max(1, target.hp - Math.round((target.hpMax * value) / 100));
      break;
    case 'atkPctDecay':
      target.decayBoostPct = value;
      target.decayStartRound = 1;
      break;
    default:
      break;
  }
}

function stacksOf(effect: HeroEffectDef): number {
  return effect.maxStacks ?? 1;
}

interface PeriodicContext {
  round: number;
  lines: BattleReportLine[];
  applied: Set<string>;
  rng: Rng;
  frontDistance: number;
  spacing: number;
  defenderDefense: number;
  attackerDefense: number;
  rules: BattleSpec;
}

/** 라운드 시작 시 영웅 스킬의 주기 효과(기절·회복·광역·디버프). */
function heroPeriodic(acting: Unit[], enemies: Unit[], ctx: PeriodicContext): void {
  const rigs = sideRigs(acting);
  for (const rig of rigs) {
    const owner = alive(acting).find((u) => u.heroRig?.heroId === rig.heroId);
    if (!owner || owner.stunUntilRound >= ctx.round) continue;
    const foes = alive(enemies);
    if (foes.length === 0) continue;
    for (const effect of rig.effects) {
      const every = effect.everyRounds ?? 0;
      if (every <= 0 || ctx.round % every !== 0) continue;
      switch (effect.kind) {
        case 'stunEvery': {
          const targets = [...foes].sort((a, b) => b.atk - a.atk || a.id.localeCompare(b.id)).slice(0, effect.targets ?? 1);
          for (const target of targets) {
            target.stunUntilRound = Math.max(target.stunUntilRound, ctx.round + Math.max(1, effect.durationRounds ?? 1) - 1);
            ctx.lines.push({
              round: ctx.round,
              attacker: owner.id,
              attackerName: rig.heroName,
              target: target.id,
              targetName: target.name,
              damage: 0,
              skill: rig.skillName,
              killed: false,
              action: 'stun',
            });
          }
          ctx.applied.add(`${rig.heroName}·${rig.skillName}`);
          break;
        }
        case 'healEvery': {
          const allies = alive(acting)
            .filter((u) => u.hp < u.hpMax)
            .sort((a, b) => a.hp / a.hpMax - b.hp / b.hpMax || a.id.localeCompare(b.id))
            .slice(0, effect.targets ?? 1);
          for (const target of allies) {
            const heal = Math.max(1, Math.round((target.hpMax * (effect.value ?? 0)) / 100));
            const before = target.hp;
            target.hp = Math.min(target.hpMax, target.hp + heal);
            if (target.hp > before) {
              ctx.lines.push({
                round: ctx.round,
                attacker: owner.id,
                attackerName: rig.heroName,
                target: target.id,
                targetName: target.name,
                damage: -(target.hp - before),
                skill: rig.skillName,
                killed: false,
                action: 'heal',
              });
            }
          }
          ctx.applied.add(`${rig.heroName}·${rig.skillName}`);
          break;
        }
        case 'aoeEvery': {
          if (effect.chancePct !== undefined && ctx.rng() * 100 >= effect.chancePct) break;
          const defense = owner.side === 'attacker' ? ctx.defenderDefense : ctx.attackerDefense;
          const targets = [...foes]
            .sort(
              (a, b) =>
                distanceBetween(owner, a, ctx.frontDistance, ctx.spacing) -
                  distanceBetween(owner, b, ctx.frontDistance, ctx.spacing) || a.id.localeCompare(b.id),
            )
            .slice(0, effect.targets ?? 1);
          for (const target of targets) {
            const offensePct = dynamicOffensePct(owner, ctx.round, sideRigs(acting));
            const raw = (owner.atk * (effect.value ?? 100)) / 100 * (1 + offensePct / 100);
            const reduction = dynamicReduction(target, ctx.round, sideRigs(enemies));
            const damage = Math.max(1, Math.round(raw * (1 - reduction) * (1 - Math.min(0.8, defense))));
            const killed = dealDamage(target, damage);
            ctx.lines.push({
              round: ctx.round,
              attacker: owner.id,
              attackerName: rig.heroName,
              target: target.id,
              targetName: target.name,
              damage,
              skill: rig.skillName,
              killed,
              action: 'skill',
            });
          }
          ctx.applied.add(`${rig.heroName}·${rig.skillName}`);
          break;
        }
        case 'debuffEnemyAtkEvery': {
          const targets = [...foes].slice(0, effect.targets ?? 1);
          for (const target of targets) {
            target.debuffAtkPct = Math.max(target.debuffAtkPct, effect.value ?? 0);
            target.debuffAtkUntilRound = Math.max(target.debuffAtkUntilRound, ctx.round + Math.max(1, effect.durationRounds ?? 1));
          }
          ctx.lines.push({
            round: ctx.round,
            attacker: owner.id,
            attackerName: rig.heroName,
            target: targets[0]?.id ?? '',
            targetName: targets.map((t) => t.name).join(', '),
            damage: 0,
            skill: rig.skillName,
            killed: false,
            action: 'debuff',
          });
          ctx.applied.add(`${rig.heroName}·${rig.skillName}`);
          break;
        }
        case 'maxHpDamageOnHit': {
          const targets = [...foes].sort((a, b) => a.hp - b.hp || a.id.localeCompare(b.id)).slice(0, effect.targets ?? 1);
          for (const target of targets) {
            const damage = Math.max(1, Math.round((target.hpMax * (effect.value ?? 0)) / 100));
            const killed = dealDamage(target, damage);
            if (effect.healPctOfDamage) {
              owner.hp = Math.min(owner.hpMax, owner.hp + Math.round((damage * effect.healPctOfDamage) / 100));
            }
            ctx.lines.push({
              round: ctx.round,
              attacker: owner.id,
              attackerName: rig.heroName,
              target: target.id,
              targetName: target.name,
              damage,
              skill: rig.skillName,
              killed,
              action: 'skill',
            });
          }
          ctx.applied.add(`${rig.heroName}·${rig.skillName}`);
          break;
        }
        case 'burstEvery': {
          const cost = Math.round((owner.hpMax * (effect.selfHpCostPct ?? 0)) / 100);
          owner.hp = Math.max(1, owner.hp - cost);
          owner.nextAttackPct = effect.nextAttackPct ?? effect.value ?? 0;
          break;
        }
        default:
          break;
      }
    }
  }
}

/** 보호막을 먼저 깎고 HP 를 줄인다. */
function dealDamage(target: Unit, damage: number): boolean {
  let rest = damage;
  if (target.shield > 0) {
    const absorbed = Math.min(target.shield, rest);
    target.shield -= absorbed;
    rest -= absorbed;
  }
  target.hp = Math.max(0, target.hp - rest);
  return target.hp <= 0;
}

/** 공격이 적중한 뒤의 영웅 효과(취약·최대 HP 감소·피격 중첩). */
function onHit(attacker: Unit, target: Unit, round: number, rng: Rng): void {
  const rig = attacker.heroRig;
  if (rig) {
    for (const effect of rig.effects) {
      if (effect.kind === 'vulnerabilityOnHit') {
        target.vulnPct = Math.min(
          (effect.value ?? 0) * (effect.maxStacks ?? 1),
          target.vulnPct + (effect.value ?? 0),
        );
        target.vulnUntilRound = Math.max(target.vulnUntilRound, round + Math.max(1, effect.durationRounds ?? 1));
      }
      if (effect.kind === 'shredMaxHpOnHit' && target.hp > 0) {
        const maxShreds = effect.maxStacks ?? 1;
        if (target.shredStacks < maxShreds) {
          target.shredStacks += 1;
          target.hpMax = Math.max(1, Math.round(target.hpMax * (1 - (effect.value ?? 0) / 100)));
          target.hp = Math.min(target.hp, target.hpMax);
        }
      }
    }
  }
  // 피격 측 효과
  const tRig = target.heroRig;
  if (tRig) {
    for (const effect of tRig.effects) {
      if (effect.kind === 'rampOnHitTaken') {
        const max = effect.maxStacks ?? 1;
        if (target.rampStacks < max) {
          target.rampStacks += 1;
          if (target.rampStacks >= max && effect.resetAtStacks) {
            if (effect.healLostHpPct) {
              const missing = target.hpMax - target.hp;
              target.hp = Math.min(target.hpMax, target.hp + Math.round((missing * effect.healLostHpPct) / 100));
            }
            target.rampStacks = 0;
          }
        }
      }
      if (effect.kind === 'hpPerHitTaken') {
        const max = effect.maxStacks ?? 1;
        if (target.hpStacks < max) {
          target.hpStacks += 1;
          target.hpMax += effect.value ?? 0;
          target.hp += effect.value ?? 0;
        }
      }
    }
  }
  void rng;
}

/**
 * 턴제 오토배틀.
 * - 공격 속도가 높은 유닛부터 행동한다(같으면 아군→적군→id).
 * - 사거리 안의 가장 가까운 적을 때린다. 없으면 이동 범위만큼 앞으로 나아간다.
 * - 분노가 최대면 다음 공격이 액티브 스킬(대상 수·회복·계수는 스펙 문장·표).
 * - 영웅 스킬은 `hero-effects.json` 수치로 전투 시작·라운드 시작·적중 시 반영된다.
 */
export function simulateBattle(
  attackers: Unit[],
  defenders: Unit[],
  rules: BattleSpec,
  rng: Rng,
  options: BattleOptions = {},
): BattleReport {
  const atk = attackers.map((u) => ({ ...u, auras: u.auras.map((a) => ({ ...a })) }));
  const def = defenders.map((u) => ({ ...u, auras: u.auras.map((a) => ({ ...a })) }));
  const lines: BattleReportLine[] = [];
  const applied = new Set<string>();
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

  applyBattleStart(atk, applied);
  applyBattleStart(def, applied);

  const ctxBase = { frontDistance, spacing, defenderDefense, attackerDefense, rules };

  for (let round = 1; round <= maxRounds; round += 1) {
    if (alive(atk).length === 0 || alive(def).length === 0) break;

    // 영웅 스킬 주기 효과(기절·회복·광역·디버프)
    heroPeriodic(atk, def, { ...ctxBase, round, lines, applied, rng });
    heroPeriodic(def, atk, { ...ctxBase, round, lines, applied, rng });
    if (alive(atk).length === 0 || alive(def).length === 0) break;

    // 턴 시작 회복(정책 `생생불식` + 영웅 재생)
    for (const [unit, allies] of [
      ...alive(atk).map((u) => [u, sideRigs(atk)] as const),
      ...alive(def).map((u) => [u, sideRigs(def)] as const),
    ]) {
      if (unit.hp >= unit.hpMax) continue;
      const policyHeal = unit.mods.regenPerLevel > 0 ? Math.max(1, Math.round(unit.mods.regenPerLevel * unit.level)) : 0;
      const heal = policyHeal + heroRegen(unit, round, allies);
      if (heal <= 0) continue;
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

    const acted = order([...alive(atk), ...alive(def)]);
    for (const unit of acted) {
      if (unit.hp <= 0) continue;
      if (unit.stunUntilRound >= round) continue;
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
          if (unit.heroRig?.effects.some((e) => e.kind === 'rampOnMove')) {
            const ramp = unit.heroRig.effects.find((e) => e.kind === 'rampOnMove');
            unit.moveStacks = Math.min(ramp?.maxStacks ?? 1, unit.moveStacks + 1);
          }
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
      const targetDefense = unit.side === 'attacker' ? defenderDefense : attackerDefense;
      const allies = sideRigs(unit.side === 'attacker' ? atk : def);
      const burstBonus = unit.nextAttackPct;
      unit.nextAttackPct = 0;

      if (isSkill && unit.heroRig) {
        const ramp = unit.heroRig.effects.find((e) => e.kind === 'rampOnSkill');
        if (ramp) unit.skillStacks = Math.min(ramp.maxStacks ?? 1, unit.skillStacks + 1);
      }

      for (const target of targets) {
        const damage = damageTo(unit, target, coef, rules, targetDefense, round, allies, sideRigs(enemySide), rng, burstBonus);
        const killed = dealDamage(target, damage.damage + damage.bonusDamage);
        push({
          round,
          attacker: unit.id,
          attackerName: unit.name,
          target: target.id,
          targetName: target.name,
          damage: damage.damage + damage.bonusDamage,
          skill: isSkill ? unit.skillName : null,
          killed,
          action: isSkill ? 'skill' : 'attack',
        });
        if (killed && unit.heroRig) {
          const killEffect = unit.heroRig.effects.find((e) => e.kind === 'atkPerKill');
          if (killEffect) unit.killStacks = Math.min(killEffect.maxStacks ?? 1, unit.killStacks + 1);
        }
        if (unit.mods.lifesteal > 0 && damage.damage > 0) {
          const heal = Math.round(damage.damage * unit.mods.lifesteal);
          if (heal > 0) unit.hp = Math.min(unit.hpMax, unit.hp + heal);
        }
        onHit(unit, target, round, rng);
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
        const before = unit.rage;
        unit.rage = isSkill ? (soldierRageStart(unit.soldierId) ?? 0) : Math.min(unit.rageMax, unit.rage + rules.verified.rageGainOnAttack);
        if (unit.rage > before && unit.heroRig) {
          const rageRamp = unit.heroRig.effects.find((e) => e.kind === 'rampOnRageGain');
          if (rageRamp) unit.rageStacks = Math.min(rageRamp.maxStacks ?? 1, unit.rageStacks + (unit.rage - before));
        }
        if (isSkill) unit.skillReadyRound = round + Math.max(1, cooldown);
      }
      // 피격 분노는 살아남은 대상에게만 오른다(위키 규칙: 공격·피격 시 +1).
      for (const target of targets) {
        if (target.hp > 0 && target.rage !== null && target.rageMax !== null) {
          const before = target.rage;
          target.rage = Math.min(target.rageMax, target.rage + rules.verified.rageGainOnHit);
          if (target.rage > before && target.heroRig) {
            const rageRamp = target.heroRig.effects.find((e) => e.kind === 'rampOnRageGain');
            if (rageRamp) target.rageStacks = Math.min(rageRamp.maxStacks ?? 1, target.rageStacks + (target.rage - before));
          }
        }
      }
      if (alive(enemySide).length === 0) break;
    }
    if (alive(atk).length === 0 || alive(def).length === 0) break;
  }

  if (lines.length > 400) lines.splice(0, lines.length - 400);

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
    heroSkills: [...applied],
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
  bonusDamage: number;
}

function damageTo(
  attacker: Unit,
  target: Unit,
  coef: number,
  rules: BattleSpec,
  targetDefense: number,
  round: number,
  allies: HeroRig[],
  enemyRigs: HeroRig[],
  rng: Rng,
  burstBonus = 0,
): DamageResult {
  const targetClass = classOf(target);
  const dominance = attacker.dominanceClass;
  const aff = dominance && dominance === targetClass ? rules.design.affinity[affinityKey(attacker.classId, targetClass)] : undefined;

  let mul = aff?.atkMul ?? 1;

  // 피격 피해 감소: 대상의 정책·장비·영웅 + 방패병의 궁병 압도
  let reduction = dynamicReduction(target, round, enemyRigs);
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

  // 영웅 스킬: 주는 피해 증가·적 공격력 감소 디버프
  mul *= 1 + (dynamicOffensePct(attacker, round, allies) + burstBonus) / 100;
  if (round <= attacker.debuffAtkUntilRound) mul *= Math.max(0.1, 1 - attacker.debuffAtkPct / 100);

  const atkPower = attacker.atk + dynamicAtkFlat(attacker);
  const raw = atkPower * coef * mul * (1 - reduction) * (1 - targetDefense);

  // 즉시 처치(황충) — 대상 HP 가 임계 이하면 확률로 남은 HP 를 날린다.
  let bonusDamage = 0;
  const execute = attacker.heroRig?.effects.find((e) => e.kind === 'executeBelow');
  if (execute && target.hp > 0) {
    const hpPct = (target.hp / target.hpMax) * 100;
    if (hpPct < (execute.hpPct ?? 0)) {
      let chance = execute.chancePct ?? 0;
      if (hpPct < (execute.doubleBelowPct ?? -1)) chance *= 2;
      if (rng() * 100 < chance) {
        bonusDamage = target.hp + target.shield;
        return { damage: Math.max(rules.design.damage.minDamage, Math.round(raw)), bonusDamage };
      }
    }
  }

  const takenPct = dynamicTakenPct(target, round, enemyRigs);
  const damage = Math.max(rules.design.damage.minDamage, Math.round(raw * (1 + takenPct / 100)));
  return { damage, bonusDamage };
}

function isMaxLevel(unit: Unit): boolean {
  if (unit.classId === 'monster' || unit.classId === 'siege') return unit.level >= 1;
  return unit.level >= 6;
}

/** 전투 시작 영웅 버프를 직접 적용한다(테스트·미리보기용). 적용된 스킬 이름을 돌려준다. */
export function applyHeroBattleStart(units: Unit[]): string[] {
  const applied = new Set<string>();
  applyBattleStart(units, applied);
  return [...applied];
}

/** 액티브 스킬이 있는 유닛인지(UI 설명용). */
export function unitHasSkill(unit: Unit): boolean {
  return unit.skillName !== null;
}

export { hasActiveSkill };
