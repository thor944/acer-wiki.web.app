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
import type { BattleSpec, HeroEffectDef, Monster, PawnSkillDef, Soldier } from '../spec/types';
import {
  castPawnSkill,
  pawnActive,
  pawnAfterHit,
  pawnBonusDamage,
  pawnEvades,
  pawnFrenzyAttack,
  pawnHealMul,
  pawnOffense,
  pawnRooted,
  pawnRoundEnd,
  pawnRoundStart,
  pawnTakenMul,
  type PawnCastContext,
  type PawnFx,
} from './pawn-skills';
import type { BattleReport, BattleReportLine, BattleSummaryUnit } from './types';
import type { Rng } from './rng';
import { attackGap, gridGap, groupKeyOf, insideField, planMove, sceneBlockedCells, startSpots, type GridSpot } from './battle-grid';
import {
  compileHeroRig,
  heroRegenPctMaxHp,
  heroStartShield,
  heroStaticMods,
  type HeroRig,
} from './hero-skills';
import { applyIgnoreReduction, getCounterModifiers, stackReduction } from './classCounter';
import { buildKit, staticModsOf, type CombatEffect, type CombatKit, type DynamicEffectKind, type KitEntry } from './effects';

/**
 * 오토배틀 엔진.
 *
 * 수치는 전부 `data/specs` 에서 온다.
 * - HP·공격력: `soldiers.json` 레벨표 (+ 영웅·장비·정책 보정은 `UnitMods`)
 * - 공격 속도·분노·사거리·이동: `soldiers.stats`
 * - 액티브 스킬 계수·대상 수·회복: `soldiers.skills` 문장과 레벨표
 * - 병종 상성: `classCounter.ts` ← `battle.json.design.affinity`(창→기→방패→궁→창, 기병 활·투석차 예외)
 * - 영웅 스킬: `hero-effects.json`(문장 해석표) → 정적 보정·전투 시작 버프·발동 효과
 * - 지형·건물 방어: `map.json.terrain.defenseMod`, `management.json.battle`
 *
 * 배치: 9×9 칸 전장(battle-grid). 부대(같은 편·병종·슬롯)마다 칸 하나를 차지하고,
 * 거리는 칸 수(맨해튼)다. 사거리 안에 대상이 없으면 이동 범위 안에서 한 칸씩 걸어
 * 사거리에 닿는 첫 칸(못 닿으면 가장 가까워지는 칸)까지 간다. 부대는 라운드마다 한 번만 움직인다.
 */

export interface UnitMods {
  atkMul: number;
  hpMul: number;
  atkFlat: number;
  hpFlat: number;
  /** 받는 피해 감소(0~1, 출처끼리 곱연산 — `stackReduction`) */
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
  /** 공성의 달인(정책): 건물을 칠 때 이 확률(%)로 고정 공격력 +1 */
  buildingAtkChancePct: number;
  /** 공성악지(정책): 건물을 칠 때 고정 공격력 +N(투석차) */
  buildingAtkFlat: number;
  /** 성루연봉(정책): 같은 대상을 연속으로 칠 때마다 피해 +N%(최대 20회) */
  sameTargetRampPct: number;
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
  buildingAtkChancePct: 0,
  buildingAtkFlat: 0,
  sameTargetRampPct: 0,
};

/** 합산표에서 kind 의 값(없으면 0). */
export function kv(kit: CombatKit, kind: DynamicEffectKind): number {
  return kit[kind]?.value ?? 0;
}

function ke(unit: Unit, kind: DynamicEffectKind): KitEntry | undefined {
  return unit.kit[kind];
}

export function mergeMods(...parts: (Partial<UnitMods> | undefined)[]): UnitMods {
  const out: UnitMods = { ...DEFAULT_MODS };
  for (const part of parts) {
    if (!part) continue;
    // 원작(장인은 디테일①): 공격력 × (1 + Σ%공격력) — %공격력은 합산한다.
    out.atkMul += (part.atkMul ?? 1) - 1;
    out.hpMul *= part.hpMul ?? 1;
    out.atkFlat += part.atkFlat ?? 0;
    out.hpFlat += part.hpFlat ?? 0;
    out.damageReduction = stackReduction(out.damageReduction, part.damageReduction ?? 0);
    out.lifesteal += part.lifesteal ?? 0;
    out.regenPerLevel += part.regenPerLevel ?? 0;
    out.rangeBonus += part.rangeBonus ?? 0;
    out.damageVsMonsterPct += part.damageVsMonsterPct ?? 0;
    out.damageVsLowerLevelPct += part.damageVsLowerLevelPct ?? 0;
    out.damageAtMaxLevelPct += part.damageAtMaxLevelPct ?? 0;
    out.buildingAtkChancePct += part.buildingAtkChancePct ?? 0;
    out.buildingAtkFlat += part.buildingAtkFlat ?? 0;
    out.sameTargetRampPct += part.sameTargetRampPct ?? 0;
  }
  return out;
}

export type UnitAuraKind = 'damageDealtPct' | 'damageReductionPct' | 'damageTakenPct' | 'lifestealPct';

export interface UnitAura {
  kind: UnitAuraKind;
  value: number;
}

export interface Unit {
  /** 정해진 시작 칸(원작 landAttr 좌표). 없으면 배치표(layoutField)가 정한다. */
  startCell?: { col: number; row: number; r: number };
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
  /** 전장 칸(같은 부대 유닛이 같은 객체를 함께 쓴다). simulateBattle 이 정한다. */
  spot?: GridSpot;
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
  /** M4: 재능·장비 전투 효과(kind → 합산 수치) */
  kit: CombatKit;
  /** M4: 재능·장비 효과의 전투 중 상태 */
  fx: UnitFx;
  /** 원작 짐승·산적 스킬(pawnSkill, 레벨별). 있으면 범용 몬스터 스킬 대신 이것을 쓴다. */
  pawnSkills?: PawnSkillDef[];
  /** 짐승 스킬 전투 상태(전염병·출혈·중독·버프 등 — 플레이어 유닛에도 붙는다) */
  pawnFx?: PawnFx;
}

/** 재능·장비 효과의 전투 중 상태(전투마다 새로 만든다). */
export interface UnitFx {
  attacks: number;
  hitTargets: string[];
  lastTarget: string;
  belowHealed: boolean;
  belowBoosted: boolean;
  boostAtkPct: number;
  boostLifesteal: number;
  evadeBonusPct: number;
  evadeUntilRound: number;
  nextAttackStacksPct: number;
  lifestealStacksPct: number;
  reductionStacks: number;
  killAtk: number;
  /** 금 사슬갑옷: 상한을 넘어 미뤄 둔 피해 */
  deferred: number;
  /** 무거운 방패: 방어 자세로 받는 피해 감소 %(guardUntilRound 까지) */
  guardPct: number;
  guardUntilRound: number;
  /** 분심계: 이 유닛에 걸린 분심(턴마다 고정 피해·확산) */
  distract: Array<{ dmg: number; left: number; spread: number; targets: number }>;
  /** 장검 폭풍참 출혈(턴마다 고정 피해, src = 건 유닛) */
  bleeds: Array<{ dmg: number; left: number; src: string; healCut?: number }>;
  /** 대검: 이번 행동 뒤 스킬을 한 번 더 시전한다 */
  recast: boolean;
  /** 성루연봉: 같은 대상 연속 타격 수 */
  sameTargetHits: number;
  /** 쌍창 난무: 일반 공격 받아넘기기 확률·지속 */
  parryPct: number;
  parryUntilRound: number;
  /** 대도 찍기: 같은 대상 중첩(대상이 바뀔 때까지) */
  chopTarget: string;
  chopStacks: number;
  /** 화궁 불길: 이 유닛이 선 땅의 불(레벨 1~3, 3 에 닿으면 줄어들다 꺼진다) */
  fire: { level: number; waning: boolean; dmgPerLevel: number; src: string } | null;
  /** 재능 ④-1: 이동 중첩(1칸마다 공격력 +%) */
  moveAtkStacks: number;
  /** 재능 ④-1: 적 전사 중첩 공격력·아군 전사 중첩 최대 HP */
  deathAtkStacks: number;
  deathHpStacks: number;
  /** 무장 해제(장과 스킬·장과 무기) 지속 라운드 */
  disarmedUntil: number;
  /** 방패병 ④-3: 방어 자세(받는 피해 -%, 행동·분노 불가) */
  stancePct: number;
  stanceUntil: number;
  /** 지진 해머 침묵(분노 획득·스킬 불가) */
  silencedUntil: number;
  /** 칼&방패 보호막을 받은 동안 분노 획득 불가 */
  wardUntil: number;
  /** 돌격 뒤 막아내는 공격 수 */
  blocks: number;
  /** 지속 시간이 있는 보호막(끝나면 남은 만큼 사라진다) */
  timedShields: Array<{ amt: number; until: number }>;
  /** 궁병 ④-4: 독궁 중독(턴마다 최대 HP %, 회복 감소) — 대상마다 1개 */
  poison: { pct: number; left: number; healCut: number } | null;
  /** 사냥꾼 격려(공격력 +N, 대상마다 1번) */
  encourageAtk: number;
  encourageUntil: number;
  encouraged: boolean;
  /** 강화 쇠뇌: 활시위를 당겨 남은 사격 수 */
  drawnShots: number;
  /** 격퇴 뒤 이동 불가 */
  rootedUntil: number;
  /** 쇠뇌 사격 수(N발마다 추가 피해) */
  shots: number;
}

export function freshFx(): UnitFx {
  return {
    attacks: 0,
    hitTargets: [],
    lastTarget: '',
    belowHealed: false,
    belowBoosted: false,
    boostAtkPct: 0,
    boostLifesteal: 0,
    evadeBonusPct: 0,
    evadeUntilRound: 0,
    nextAttackStacksPct: 0,
    lifestealStacksPct: 0,
    reductionStacks: 0,
    killAtk: 0,
    deferred: 0,
    guardPct: 0,
    guardUntilRound: 0,
    distract: [],
    bleeds: [],
    recast: false,
    sameTargetHits: 0,
    parryPct: 0,
    parryUntilRound: 0,
    chopTarget: '',
    chopStacks: 0,
    fire: null,
    moveAtkStacks: 0,
    deathAtkStacks: 0,
    deathHpStacks: 0,
    disarmedUntil: 0,
    stancePct: 0,
    stanceUntil: 0,
    silencedUntil: 0,
    wardUntil: 0,
    blocks: 0,
    timedShields: [],
    poison: null,
    encourageAtk: 0,
    encourageUntil: 0,
    encouraged: false,
    drawnShots: 0,
    rootedUntil: 0,
    shots: 0,
  };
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
  /** M4: 재능·장비 전투 효과(이미 수치로 풀린 것 — effects.resolveEffect) */
  effects?: CombatEffect[];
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
  const effects = options.effects ?? [];
  const kit = buildKit(effects);
  const mods = mergeMods(options.mods, heroStaticMods(heroRig), staticModsOf(effects));
  const noRage = soldier.isSiege || !hasActiveSkill(soldier) || soldier.stats.rageMax === null;
  const hp = Math.round((options.hp ?? st.hp) * mods.hpMul + mods.hpFlat);
  const atk = Math.round((options.atk ?? st.atk) * mods.atkMul + mods.atkFlat);
  const hpMax = Math.max(1, hp);
  let rageMax = noRage ? null : (options.rageMax ?? soldier.stats.rageMax ?? 0);
  if (rageMax !== null) {
    rageMax = Math.max(1, Math.round((rageMax + kv(kit, 'rageMaxDelta')) * (1 + kv(kit, 'rageMaxPct') / 100)));
  }
  const rageStart = noRage ? null : (options.rageStart ?? soldier.stats.rageStart ?? 0);
  const startShield = Math.round((hpMax * kv(kit, 'startShieldPctMaxHp')) / 100 * (1 + kv(kit, 'shieldBonusPct') / 100));
  return {
    id: `${options.soldierId ?? soldierId}#${suffix}`,
    soldierId: options.soldierId ?? soldierId,
    level: options.level ?? level,
    side,
    hp: hpMax,
    hpMax,
    atk: Math.max(1, atk),
    rage: rageStart === null || rageMax === null ? null : kit.rageStartFull ? rageMax : Math.min(rageMax, rageStart),
    rageMax,
    attackSpeed: options.attackSpeed ?? soldier.stats.attackSpeed ?? 2,
    skillCoef: noRage ? 1 : activeSkillCoef(soldier, level),
    classId: options.classId ?? soldier.classId,
    name: options.name ?? soldier.name,
    pos: options.pos ?? 0,
    advance: 0,
    skillReadyRound: 1,
    moveRange: (options.moveRange ?? soldier.stats.moveRange ?? 1) + kv(kit, 'moveBonus'),
    attackRange: (options.attackRange ?? soldier.stats.attackRange ?? 1) + mods.rangeBonus,
    dominanceClass: passiveDominanceClass(soldier),
    skillName: activeSkill(soldier)?.name ?? null,
    skillTargets: activeSkillTargets(soldier, specs.battle.design.maxTargetsPerSkill),
    healPct: activeSkillHealPct(soldier),
    mods,
    heroRig,
    auras: [],
    shield: heroStartShield(heroRig) + startShield,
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
    kit,
    fx: freshFx(),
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
    kit: {},
    fx: freshFx(),
  };
}

export interface BattleOptions {
  /** 수비 측이 서 있는 지형·건물의 피해 감소(0~) */
  defenderDefense?: number;
  /** 공격 측 피해 감소(공격 측이 지형을 등지고 있을 때는 0) */
  attackerDefense?: number;
  /** 수비 측이 건물(성벽·초소·거점·요새) 안에서 싸운다 — 투석차 '건물 압도' 대상 */
  defenderFortified?: boolean;
  attackerLabel?: string;
  defenderLabel?: string;
  attackerSquads?: BattleSummaryUnit[];
  defenderSquads?: BattleSummaryUnit[];
  maxRounds?: number;
  /** 원작 전장 장애물·벽을 쓸지. 없으면 원작 landAttr 시작 칸이 없는 전투에만 쓴다. */
  scene?: boolean;
}

/** 공격 측 병과가 방어 측 병과를 칠 때의 공격력 배율(병과 공통, 열세면 1 미만). */
export function affinityMul(rules: BattleSpec, attackerClass: string, defenderClass: string): number {
  return 1 + getCounterModifiers({ classId: attackerClass }, { classId: defenderClass }, { rules }).atkModPct / 100;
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
  if (a.spot && b.spot) return gridGap(a.spot, b.spot);
  const raw = frontDistance + (a.pos + b.pos - a.advance - b.advance) * spacing;
  return Math.max(frontDistance, raw);
}

/** 기본 공격 거리: 칸 전장에선 같은 줄(앞뒤·양옆)만, 대각선·비스듬하면 Infinity(못 친다). */
function strikeDistance(a: Unit, b: Unit, frontDistance: number, spacing: number, lineOnly: boolean): number {
  if (a.spot && b.spot) return attackGap(a.spot, b.spot, lineOnly);
  return distanceBetween(a, b, frontDistance, spacing);
}

/** 가까운 순서 정렬용 거리: 전장 칸이 있으면 칸 수, 없으면 진형 줄 차이. */
function nearness(a: Unit, b: Unit): number {
  if (a.spot && b.spot) return gridGap(a.spot, b.spot);
  return Math.abs(a.pos - b.pos);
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

/** 받는 피해 감소 비율(0~1) — 출처마다 곱연산으로 겹친다(원작, `stackReduction`). */
function dynamicReduction(unit: Unit, round: number, allies: HeroRig[]): number {
  // 원작 전투 규칙 ③: 피해 감소는 출처마다 곱연산(오라도 하나씩).
  let reduction = unit.mods.damageReduction;
  for (const a of unit.auras) if (a.kind === 'damageReductionPct') reduction = stackReduction(reduction, a.value / 100);
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self') continue;
      if (effect.kind !== 'damageReductionPct') continue;
      if (effect.trigger === 'passive') continue; // mods 에 이미 반영
      if (!effectActive(effect, unit, round)) continue;
      reduction = stackReduction(reduction, (effect.value ?? 0) / 100);
    }
    for (const effect of own.effects) {
      if (effect.kind === 'rampOnSkill') reduction = stackReduction(reduction, ((effect.damageReductionPctPerStack ?? 0) * unit.skillStacks) / 100);
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad' || effect.kind !== 'damageReductionPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      reduction = stackReduction(reduction, (effect.value ?? 0) / 100);
    }
  }
  return Math.min(1, Math.max(0, reduction));
}

/** 추가로 받는 피해 %(취약·아군 전체 디버프) — 출처마다 한 칸(`takenMultipliers`). */
function dynamicTakenParts(unit: Unit, round: number, allies: HeroRig[]): number[] {
  const parts: number[] = [];
  for (const a of unit.auras) if (a.kind === 'damageTakenPct' && a.value) parts.push(a.value);
  if (unit.vulnUntilRound >= round && unit.vulnPct) parts.push(unit.vulnPct);
  const own = unit.heroRig;
  if (own) {
    for (const effect of own.effects) {
      if (effect.scope !== 'self' || effect.kind !== 'damageTakenPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      if (effect.value) parts.push(effect.value);
    }
  }
  for (const rig of allies) {
    if (unit.heroRig && rig.heroId === unit.heroRig.heroId) continue;
    for (const effect of rig.effects) {
      if (effect.scope !== 'squad' || effect.kind !== 'damageTakenPct') continue;
      if (!effectActive(effect, unit, round)) continue;
      if (effect.value) parts.push(effect.value);
    }
  }
  return parts;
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
            if (resistsDebuff(target, ctx.rng)) continue;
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
            const damage = Math.max(1, Math.round(raw * (1 - reduction) * (1 - Math.min(specs.management.battle.defenseLayers.totalCap, defense))));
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
  const clone = (u: Unit): Unit => ({ ...u, auras: u.auras.map((a) => ({ ...a })), mods: { ...u.mods }, fx: freshFx(), pawnFx: undefined });
  const atk = attackers.map(clone);
  const def = defenders.map(clone);
  // 전장 칸: 부대마다 시작 칸 하나(같은 부대 유닛은 같은 칸 객체를 함께 쓴다).
  const squadOf = new Map<Unit, string>();
  const squadUnits = new Map<string, Unit[]>();
  for (const u of [...atk, ...def]) {
    const key = groupKeyOf(u.side, u.id);
    squadOf.set(u, key);
    const list = squadUnits.get(key);
    if (list) list.push(u);
    else squadUnits.set(key, [u]);
  }
  // 원작 전장 장애물·벽(4단계): 짐승·산적 전투(원작 편성 startCell·보스전)는 다른 전장이라 쓰지 않는다.
  const useScene =
    options.scene ?? ![...atk, ...def].some((u) => u.startCell || u.classId === 'monster' || u.id.startsWith('beast:'));
  const obstacles = useScene ? sceneBlockedCells() : [];
  const spots = startSpots(
    [...squadUnits.entries()].map(([key, us]) => ({
      key,
      side: us[0].side,
      ranged: us[0].attackRange >= 2,
      beast: us[0].classId === 'monster' || us[0].id.startsWith('beast:'),
      ...(us[0].startCell ? { cell: us[0].startCell } : {}),
    })),
    obstacles,
  );
  const startGrid: Record<string, [number, number, number]> = {};
  for (const [key, us] of squadUnits) {
    const spot = { ...spots[key] };
    startGrid[key] = [spot.col, spot.row, spot.r];
    for (const u of us) u.spot = spot;
  }
  /** 라운드 시작 때 부대 칸(로그 앞부분이 잘리면 남은 첫 라운드의 칸을 보고에 적는다) */
  const gridAtRound = new Map<number, Record<string, [number, number, number]>>();
  const snapGrid = (): Record<string, [number, number, number]> => {
    const out: Record<string, [number, number, number]> = {};
    for (const [key, us] of squadUnits) {
      const p = us[0].spot;
      if (p) out[key] = [p.col, p.row, p.r];
    }
    return out;
  };
  /** 이번 라운드에 이미 움직인 부대 */
  const squadMoved = new Map<string, number>();
  const squadAlive = (key: string) => (squadUnits.get(key) ?? []).some((u) => u.hp > 0);
  const lines: BattleReportLine[] = [];
  const applied = new Set<string>();
  const maxRounds = options.maxRounds ?? rules.design.battleTimeoutTurns;
  const frontDistance = specs.management.battle.frontDistance;
  const spacing = specs.management.battle.rowSpacing;
  const lineOnly = rules.design.gridMovement.attackLine === 'orthogonal';
  const defenseCap = specs.management.battle.defenseLayers.totalCap;
  const defenderDefense = Math.min(defenseCap, Math.max(0, options.defenderDefense ?? 0));
  const attackerDefense = Math.min(defenseCap, Math.max(0, options.attackerDefense ?? 0));

  const push = (line: BattleReportLine) => {
    lines.push(line);
    // 로그가 지나치게 커지지 않게 최근 400줄만 보관한다(화면은 최근 것부터 보여준다).
    if (lines.length > 400) lines.splice(0, lines.length - 400);
  };

  applyBattleStart(atk, applied);
  applyBattleStart(def, applied);
  applyKitBattleStart(atk);
  applyKitBattleStart(def);

  const ctxBase = { frontDistance, spacing, defenderDefense, attackerDefense, rules };

  /** 피해 반사(고슴도치 10501)·전염병 감염(쥐 12101). */
  const pawnReflect = (unit: Unit, target: Unit, total: number, round: number): void => {
    const back = pawnAfterHit(unit, target, total);
    if (back > 0) {
      const killed = dealDamage(unit, back);
      push({ round, attacker: target.id, attackerName: target.name, target: unit.id, targetName: unit.name, damage: back, skill: '피해 반사', killed, action: 'attack' });
    }
  };

  /** 짐승 액티브 스킬이 쓰는 피해·기절 도구. */
  const pawnContext = (unit: Unit, round: number, enemySide: Unit[], ownSide: Unit[]): PawnCastContext => {
    const skillName = pawnActive(unit)?.name ?? null;
    const targetDefense = unit.side === 'attacker' ? defenderDefense : attackerDefense;
    const line = (target: Unit, damage: number, killed: boolean, action: BattleReportLine['action']) =>
      push({ round, attacker: unit.id, attackerName: unit.name, target: target.id, targetName: target.name, damage, skill: skillName, killed, action });
    return {
      round,
      rng,
      enemies: alive(enemySide),
      allies: alive(ownSide),
      strike: (target, coef, opts) => {
        if (target.hp <= 0) return 0;
        const result = damageTo(unit, target, coef, rules, targetDefense, round, sideRigs(ownSide), sideRigs(enemySide), rng, 0, {
          distance: distanceBetween(unit, target, frontDistance, spacing),
          outnumbered: false,
          isSkill: true,
          alliesAlive: alive(ownSide).length,
        });
        const total = result.damage + result.bonusDamage;
        let killed: boolean;
        if (opts?.ignoreShield) {
          target.hp = Math.max(0, target.hp - total);
          killed = target.hp <= 0;
        } else {
          killed = dealDamage(target, total);
        }
        line(target, total, killed, 'skill');
        if (!killed && target.rage !== null && target.rageMax !== null) {
          target.rage = Math.min(target.rageMax, target.rage + rules.verified.rageGainOnHit);
        }
        pawnReflect(unit, target, total, round);
        return total;
      },
      fixed: (target, amount) => {
        if (target.hp <= 0 || amount <= 0) return;
        const killed = dealDamage(target, Math.round(amount));
        line(target, Math.round(amount), killed, 'skill');
      },
      note: () => line(unit, 0, false, 'heal'),
      stun: (target) => {
        if (resistsDebuff(target, rng)) return;
        target.stunUntilRound = Math.max(target.stunUntilRound, round + 1);
        line(target, 0, false, 'stun');
      },
    };
  };

  /** 재능 ④-1: 새로 쓰러진 유닛마다 적·아군 전사 반응(공격력·회복·최대 HP)을 한 번씩 낸다. */
  const fallen = new Set<string>();
  /** 군기(장비): 전장에 떨어진 깃발 — 칸을 막고, 맞으면 HP -1, 주변 2칸 오라 */
  const banners: Banner[] = [];
  const processDeaths = (round: number): void => {
    for (const dead of [...atk, ...def]) {
      if (dead.hp > 0 || fallen.has(dead.id)) continue;
      fallen.add(dead.id);
      const drop = Math.round(kv(dead.kit, 'bannerDrop'));
      if (drop > 0 && dead.spot) {
        const cell = { col: dead.spot.col, row: dead.spot.row, r: 0 };
        // 한 칸에는 군기 하나만
        if (!banners.some((b) => b.hp > 0 && b.spot.col === cell.col && b.spot.row === cell.row)) {
          const id = `banner:${dead.id}`;
          banners.push({ id, side: dead.side, spot: cell, hp: drop });
          push({ round, attacker: dead.id, attackerName: dead.name, target: id, targetName: '군기', damage: drop, skill: '군기', killed: false, action: 'debuff', path: [cell.col, cell.row] });
        }
      }
      onUnitDeath(dead, dead.side === 'attacker' ? atk : def, dead.side === 'attacker' ? def : atk, round, push);
    }
  };

  /** 격퇴: 공격자 반대쪽으로 1칸(큰 축 우선). 밀릴 칸이 전장 밖·다른 부대·장애물이면 제자리. 방어 자세·병기 제외. */
  const knockback = (unit: Unit, target: Unit, round: number, throughStance = false): void => {
    if (!unit.spot || !target.spot || (!throughStance && target.fx.stanceUntil >= round) || target.classId === 'siege' || target.classId === 'building') return;
    const dc = target.spot.col - unit.spot.col;
    const dr = target.spot.row - unit.spot.row;
    const step = Math.abs(dc) >= Math.abs(dr) ? { col: Math.sign(dc) || 1, row: 0 } : { col: 0, row: Math.sign(dr) || 1 };
    const next = { col: target.spot.col + step.col, row: target.spot.row + step.row, r: target.spot.r };
    if (!insideField(next)) return;
    const others = [...squadUnits.values()]
      .filter((us) => us.some((u) => u.hp > 0) && us[0].spot && us[0].spot !== target.spot)
      .map((us) => us[0].spot as GridSpot)
      .concat(obstacles)
      .concat(banners.filter((b) => b.hp > 0).map((b) => b.spot));
    if (others.some((s) => gridGap(s, next) === 0)) return;
    target.spot.col = next.col;
    target.spot.row = next.row;
    const root = kv(unit.kit, 'knockbackRootRounds');
    if (root > 0) for (const u of [...atk, ...def]) if (u.spot === target.spot) u.fx.rootedUntil = Math.max(u.fx.rootedUntil, round + root);
    // path = 밀려난 칸(리플레이가 위치를 따라간다)
    push({ round, attacker: unit.id, attackerName: unit.name, target: target.id, targetName: target.name, damage: 0, skill: '격퇴', killed: false, action: 'debuff', path: [next.col, next.row] });
  };

  /** 유닛 1명의 행동 1회. 상대 편이 전멸하면 true. */
  /** 대검 재시전 중인 유닛(연쇄 방지) */
  const recasting = new Set<string>();
  const performAction = (unit: Unit, round: number): boolean => {
    const enemySide = unit.side === 'attacker' ? def : atk;
    const ownSide = unit.side === 'attacker' ? atk : def;
    const enemies = alive(enemySide);
    if (enemies.length === 0) return true;
    // 무거운 방패 방어 자세 중에는 행동하지 않는다.
    if (unit.fx.stanceUntil >= round) return false;

    const inRange = enemies
      .filter((e) => strikeDistance(unit, e, frontDistance, spacing, lineOnly) <= unit.attackRange)
      .sort(
        (a, b) =>
          strikeDistance(unit, a, frontDistance, spacing, lineOnly) - strikeDistance(unit, b, frontDistance, spacing, lineOnly),
      );

    // 원작 짐승·산적 스킬(3단계): 분노가 차면 그 스킬, 격노 중이면 격노 공격. 쓸 대상이 없으면 기본 행동.
    if (unit.pawnSkills) {
      const pawnCtx = pawnContext(unit, round, enemySide, ownSide);
      const active = pawnActive(unit);
      const ready =
        !!active && unit.rage !== null && unit.rageMax !== null && unit.rageMax > 0 && unit.rage >= unit.rageMax && round >= unit.skillReadyRound;
      if (ready && active && castPawnSkill(unit, active, inRange, pawnCtx)) {
        unit.rage = 0;
        unit.skillReadyRound = round + Math.max(1, specs.management.battle.skillCooldownRounds);
        return alive(enemySide).length === 0;
      }
      if (pawnFrenzyAttack(unit, pawnCtx)) {
        if (unit.rage !== null && unit.rageMax !== null) unit.rage = Math.min(unit.rageMax, unit.rage + rules.verified.rageGainOnAttack);
        return alive(enemySide).length === 0;
      }
    }

    // 분노가 찬 액티브 스킬은 줄 제한 없이 스킬 특성(대상 수·사거리 칸 수)대로 대상을 고른다.
    const skillReady =
      !unit.pawnSkills &&
      unit.rage !== null && unit.rageMax !== null && unit.rage >= unit.rageMax && round >= unit.skillReadyRound &&
      unit.fx.silencedUntil < round;
    // 칼&방패 보호막·무거운 방패 방어 자세: 적을 치지 않는 스킬 — 분노가 차면 바로 쓴다.
    if (skillReady && castSupportSkill(unit, round, alive(ownSide), alive(enemySide), push)) {
      unit.rage = Math.min(unit.rageMax ?? 0, (soldierRageStart(unit.soldierId) ?? 0) + kv(unit.kit, 'rageRetainOnSkill'));
      unit.skillReadyRound = round + Math.max(1, specs.management.battle.skillCooldownRounds);
      afterSkillKit(unit, 0, alive(ownSide), rng);
      return false;
    }
    const skillPool = skillReady
      ? enemies
          .map((e) => ({ e, d: distanceBetween(unit, e, frontDistance, spacing), line: inRange.includes(e) ? 0 : 1 }))
          .filter((x) => x.d <= skillReach(unit))
          // 긴창 투사: 사거리 안 가장 먼 대상부터
          .sort((a, b) => (FARTHEST_FIRST.has(unit.soldierId) ? b.d - a.d : a.line - b.line || a.d - b.d))
          .map((x) => x.e)
      : [];

    if (inRange.length === 0 && skillPool.length === 0) {
      // 군기: 칠 적이 없으면 사거리(같은 줄) 안 적 군기를 친다 — 1타에 HP 1.
      const flag = unit.spot ? banners.find((b) => b.hp > 0 && b.side !== unit.side && attackGap(unit.spot!, b.spot, lineOnly) <= unit.attackRange) : undefined;
      if (flag) {
        flag.hp -= 1;
        push({ round, attacker: unit.id, attackerName: unit.name, target: flag.id, targetName: '군기', damage: 1, skill: null, killed: flag.hp <= 0, action: 'attack' });
        return false;
      }
      // 사거리 밖 — 부대가 이번 라운드에 아직 안 움직였으면 한 칸씩 걸어 사거리에 닿는 칸까지 간다.
      const squad = squadOf.get(unit);
      if (!unit.spot || !squad || squadMoved.get(squad) === round || pawnRooted(unit) || unit.fx.rootedUntil >= round || unit.moveRange <= 0) return false;
      const foeSpots = [...new Set(enemies.map((e) => e.spot).filter((p): p is GridSpot => !!p))];
      const blocked = [...squadUnits.entries()]
        .filter(([key, us]) => key !== squad && us[0].side === unit.side && squadAlive(key))
        .map(([, us]) => us[0].spot)
        .filter((p): p is GridSpot => !!p)
        .concat(obstacles)
        .concat(banners.filter((b) => b.hp > 0).map((b) => b.spot));
      const move = planMove(unit.spot, foeSpots, blocked, Math.max(1, unit.moveRange), unit.attackRange, lineOnly);
      if (move.path.length === 0) return false;
      squadMoved.set(squad, round);
      const end = move.path[move.path.length - 1];
      unit.spot.col = end.col;
      unit.spot.row = end.row;
      const before = unit.advance;
      unit.advance += move.path.length;
      // 기병(활) 재능: 1칸 이동마다 공격력 +N%(최대 중첩) — 같은 부대가 함께 움직인다.
      for (const mover of squadUnits.get(squad) ?? [unit]) {
        const perMove = ke(mover, 'atkPctPerMove');
        if (perMove) mover.fx.moveAtkStacks = Math.min(perMove.maxStacks || 50, mover.fx.moveAtkStacks + move.path.length);
      }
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
          path: move.path.flatMap((c) => [c.col, c.row]),
        });
      }
      return false;
    }

    const cooldown = specs.management.battle.skillCooldownRounds;
    const isSkill = skillReady && skillPool.length > 0;
    // 강화 쇠뇌 시위 당기기(위키): 공격 전에 1턴 활시위를 당긴다(재능: 당긴 뒤 N턴 사격).
    if (unit.soldierId === HEAVY_CROSSBOW) {
      if (unit.fx.drawnShots <= 0) {
        unit.fx.drawnShots = Math.max(1, kv(unit.kit, 'drawShots'));
        push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage: 0, skill: '시위 당기기', killed: false, action: 'skill' });
        return false;
      }
      unit.fx.drawnShots -= 1;
    }
    let coef = isSkill ? unit.skillCoef * skillHitCount(unit) : 1;
    /** 대상별 계수(장궁 분산 사격: 첫 대상은 일반 공격, 추가 대상은 표의 %) */
    let coefs: number[] | null = null;
    let shotsFired = isSkill ? 0 : 1;
    const maxTargets = isSkill ? Math.max(1, unit.skillTargets + kv(unit.kit, 'skillTargetsBonus')) : 1;
    // 기본 공격은 같은 줄의 적, 스킬은 줄이 맞는 적을 먼저 두고 사거리 안 나머지(대각선 포함)까지.
    let targets = (isSkill ? skillPool : inRange).slice(0, maxTargets);
    // 쇠뇌 연사(위키): 대상에게 N발 — 첫 발 A%, 후속 B%(재능: 횟수 +1, 확률 1발 더).
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.volley.soldierId) {
      const text = skillLevelText(unit, SOLDIER_SKILLS.volley.skill);
      const m = /(\d+)번 발사하며, 첫 공격은 (\d+)%.*?후속 공격은 (\d+)%/.exec(text);
      if (m) {
        const extraShot = ke(unit, 'extraShotPct');
        const shots = Number(m[1]) + kv(unit.kit, 'skillHitsBonus') + (extraShot && rng() * 100 < extraShot.value ? 1 : 0);
        coef = (Number(m[2]) + Number(m[3]) * Math.max(0, shots - 1)) / 100;
        shotsFired = shots;
      }
      targets = targets.slice(0, 1);
    }
    // 장궁 분산 사격(위키): 대상 + 6칸 안 N명에게 추가 공격(표의 %). 재능: 확률로 1명 더.
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.scatter.soldierId) {
      const m = /(\d+)칸 범위 내 대상 (\d+)명을 공격하여 (\d+)%/.exec(skillLevelText(unit, SOLDIER_SKILLS.scatter.skill));
      if (m) {
        const first = targets[0];
        const bonus = ke(unit, 'extraTargetPct');
        const count = Number(m[2]) + kv(unit.kit, 'skillTargetsBonus') + (bonus && rng() * 100 < bonus.value ? 1 : 0);
        const extra = enemies
          .filter((e) => e !== first && distanceBetween(unit, e, frontDistance, spacing) <= Number(m[1]))
          .sort((a, b) => nearness(a, unit) - nearness(b, unit) || a.id.localeCompare(b.id))
          .slice(0, count);
        targets = [first, ...extra];
        coefs = targets.map((_, i) => (i === 0 ? 1 : Number(m[3]) / 100));
      }
    }
    // 기병(위키): 도약 베기(N칸 안 HP 가장 낮은 대상 + 잃은 HP %), 스위프(N칸 안, 1칸 안 +%·재능 가장 먼 대상 +%), 충돌(돌진 경로 위 적, 밀침·관통)
    let bonusPcts: number[] | null = null;
    let leapMissingPct = 0;
    let pierce = false;
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.leap.soldierId) {
      targets = [...skillPool].sort((a, b) => a.hp - b.hp || a.id.localeCompare(b.id)).slice(0, 1);
      leapMissingPct = skillLevelPct(unit, SOLDIER_SKILLS.leap.skill, /손실한 HP의 (\d+)%/);
    }
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.sweep.soldierId) {
      const near = skillLevelPct(unit, SOLDIER_SKILLS.sweep.skill, /1칸 범위 내에 있는 대상에게 주는 피해는 (\d+)%/);
      const dist = targets.map((t) => distanceBetween(unit, t, frontDistance, spacing));
      const far = Math.max(...dist);
      bonusPcts = dist.map((d) => (d <= 1 ? near : 0) + (d === far ? kv(unit.kit, 'sweepFarDealtPct') : 0));
    }
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.crash.soldierId) {
      const lane = skillPool.filter((e) => strikeDistance(unit, e, frontDistance, spacing, lineOnly) <= skillReach(unit));
      targets = (lane.length > 0 ? lane : skillPool).slice(0, Math.max(1, skillLevelPct(unit, SOLDIER_SKILLS.crash.skill, /(\d+)칸 돌진/)));
      pierce = true;
    }
    // 독궁 독화살: 화살은 일반 공격 피해(표의 % 는 중독 수치라 계수가 아니다)
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.poison.soldierId) coef = 1;
    // 도끼&방패(위키): 사거리 안 무작위 대상 — 1칸 안이면 방패 공격(기절), 아니면 손도끼 투척(3칸 안으로 튕김).
    let bashStunPct = 0;
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.hatchet.soldierId) {
      const first = skillPool[Math.floor(rng() * skillPool.length)];
      if (distanceBetween(unit, first, frontDistance, spacing) <= 1) {
        targets = [first];
        coef = skillLevelPct(unit, SOLDIER_SKILLS.bash.skill, /\[(\d+)%\*공격력\]/) / 100 || coef;
        bashStunPct = skillLevelPct(unit, SOLDIER_SKILLS.bash.skill, /(\d+)% 확률/) + kv(unit.kit, 'skillStunChancePct');
      } else {
        const bounces = 1 + kv(unit.kit, 'skillBounceBonus') + kv(unit.kit, 'skillTargetsBonus');
        const near = enemies
          .filter((e) => e !== first && nearness(e, first) <= 3)
          .sort((a, b) => nearness(a, first) - nearness(b, first) || a.id.localeCompare(b.id))
          .slice(0, bounces);
        targets = [first, ...near];
        coef = skillLevelPct(unit, SOLDIER_SKILLS.hatchet.skill, /공격력\*(\d+)%/) / 100 || coef;
      }
    }
    const targetDefense = unit.side === 'attacker' ? defenderDefense : attackerDefense;
    const vsBuilding = unit.side === 'attacker' && options.defenderFortified === true;
    const allies = sideRigs(ownSide);
    const burstBonus = unit.nextAttackPct + unit.fx.nextAttackStacksPct;
    unit.nextAttackPct = 0;
    unit.fx.nextAttackStacksPct = 0;
    const stackLifesteal = unit.fx.lifestealStacksPct;
    unit.fx.lifestealStacksPct = 0;
    const outnumbered = alive(enemySide).length > alive(ownSide).length;

    if (isSkill && unit.heroRig) {
      const ramp = unit.heroRig.effects.find((e) => e.kind === 'rampOnSkill');
      if (ramp) unit.skillStacks = Math.min(ramp.maxStacks ?? 1, unit.skillStacks + 1);
    }

    let hits = 0;
    let killedAny = false;
    for (const [targetIdx, target] of targets.entries()) {
      // 창&방패 돌격 뒤 차단: 다음 공격 피해를 막아낸다.
      if (target.fx.blocks > 0) {
        target.fx.blocks -= 1;
        push({ round, attacker: unit.id, attackerName: unit.name, target: target.id, targetName: target.name, damage: 0, skill: '차단', killed: false, action: 'evade' });
        continue;
      }
      // 회피(재능·장비) — 회피 수치가 있을 때만 난수를 쓴다(기존 전투 결정론 유지).
      const evasion = evasionOf(target, round, kv(unit.kit, 'ignoreEvasionPct'));
      // 원작 전투 규칙 ⑤: 장비 회피 판정 → 실패 시 스킬 회피 판정(병기·패리 등 스킬 판정은 그 뒤)
      const gearEvaded = evasion.gear > 0 && rng() * 100 < evasion.gear;
      const parried = !gearEvaded && !isSkill && target.fx.parryUntilRound >= round && rng() * 100 < target.fx.parryPct;
      // 재능: 건물(성벽·봉수대·국경 수비대)의 공격을 확률로 회피
      const buildingDodge = kv(target.kit, 'evadeBuildingPct');
      const dodged = !gearEvaded && unit.classId === 'building' && buildingDodge > 0 && rng() * 100 < buildingDodge;
      if (gearEvaded || dodged || parried || pawnEvades(target, rng) || (evasion.skill > 0 && rng() * 100 < evasion.skill)) {
        if (!parried) onEvade(target);
        const parryRage = kv(target.kit, 'rageOnParry');
        if (parried && parryRage > 0 && target.rage !== null) target.rage = Math.min(rageCap(target), target.rage + parryRage);
        push({
          round,
          attacker: unit.id,
          attackerName: unit.name,
          target: target.id,
          targetName: target.name,
          damage: 0,
          skill: isSkill ? unit.skillName : null,
          killed: false,
          action: 'evade',
        });
        continue;
      }
      hits += 1;
      const distance = distanceBetween(unit, target, frontDistance, spacing);
      const damage = damageTo(unit, target, coefs ? coefs[targetIdx] : coef, rules, targetDefense, round, allies, sideRigs(enemySide), rng, burstBonus, {
        distance,
        outnumbered,
        isSkill,
        alliesAlive: alive(ownSide).length,
        vsBuilding,
        selfIsolated: isolated(unit, ownSide),
        targetIsolated: isolated(target, enemySide),
        bonusPct: (bonusPcts ? bonusPcts[targetIdx] : 0) + bannerAuraPct(unit, banners),
        pierce,
      });
      const leapExtra = leapMissingPct > 0 ? Math.round(((target.hpMax - target.hp) * leapMissingPct) / 100) : 0;
      const total = capDamage(target, damage.damage + damage.bonusDamage + leapExtra);
      // 원작 전투 규칙 ①: 추가 (고정) 피해는 다른 효과를 발동시키지 않는다 — 본 타격을 먼저 넣고 보호막 피격 반응을 본 뒤 추가 피해를 넣는다.
      const mainHit = Math.min(total, damage.damage);
      const shieldBefore = target.shield;
      // 충돌은 보호막을 뚫는다.
      if (pierce) target.shield = 0;
      let killed = dealDamage(target, mainHit);
      if (!pierce && shieldBefore > target.shield) shieldHitKit(unit, target, shieldBefore, round, alive(enemySide), push);
      if (!killed && total > mainHit) killed = dealDamage(target, total - mainHit);
      if (pierce) target.shield = shieldBefore;
      if (pierce && target.hp > 0) knockback(unit, target, round, true);
      if (killed) killedAny = true;
      push({
        round,
        attacker: unit.id,
        attackerName: unit.name,
        target: target.id,
        targetName: target.name,
        damage: total,
        skill: isSkill ? unit.skillName : null,
        killed,
        action: isSkill ? 'skill' : 'attack',
      });
      unit.fx.attacks += 1;
      if (!unit.fx.hitTargets.includes(target.id)) unit.fx.hitTargets.push(target.id);
      unit.fx.lastTarget = target.id;
      if (killed && unit.heroRig) {
        const killEffect = unit.heroRig.effects.find((e) => e.kind === 'atkPerKill');
        if (killEffect) unit.killStacks = Math.min(killEffect.maxStacks ?? 1, unit.killStacks + 1);
      }
      const lifesteal = unit.mods.lifesteal + unit.fx.boostLifesteal + stackLifesteal / 100 + missingHpLifesteal(unit) +
        (isSkill ? kv(unit.kit, 'skillLifestealPct') / 100 : 0);
      if (lifesteal > 0 && damage.damage > 0) {
        const heal = Math.round(damage.damage * lifesteal);
        if (heal > 0) healUnit(unit, heal, true);
      }
      onHit(unit, target, round, rng);
      // 강화 쇠뇌(전용 무기): 최대 사거리의 대상을 1칸 격퇴
      if (kv(unit.kit, 'knockbackAtMaxRange') > 0 && target.hp > 0 && distance >= unit.attackRange) knockback(unit, target, round);
      // 쇠뇌 재능: N발마다 대상 최대 HP % 추가 피해
      const nth = ke(unit, 'everyNthShotMaxHpPct');
      if (nth && nth.everyRounds > 0 && target.hp > 0) {
        const before = Math.floor(unit.fx.shots / nth.everyRounds);
        unit.fx.shots += shotsFired;
        const procs = Math.floor(unit.fx.shots / nth.everyRounds) - before;
        const extra = Math.round(((target.hpMax * nth.value) / 100) * procs);
        if (extra > 0) {
          const dead = dealDamage(target, extra);
          push({ round, attacker: unit.id, attackerName: unit.name, target: target.id, targetName: target.name, damage: extra, skill: '연사', killed: dead, action: 'attack' });
        }
      }
      if (bashStunPct > 0 && target.hp > 0 && rng() * 100 < bashStunPct && !resistsDebuff(target, rng)) {
        target.stunUntilRound = Math.max(target.stunUntilRound, round + 1);
      }
      // 원작 전투 규칙 ①: 반사·적중 효과도 본 타격 피해만 본다.
      pawnReflect(unit, target, mainHit, round);
      afterHitKit(unit, target, round, rng, {
        damage: mainHit,
        fixed: damage.fixed,
        fixedDamage: damage.fixedDamage,
        killed,
        isSkill,
        enemies: alive(enemySide),
        allies: alive(ownSide),
        push,
      });
    }

    // 스킬 회복(문장: "이미 잃은 HP의 N%")
    const skillHealPct = Math.max(unit.healPct, kv(unit.kit, 'skillHealMissingPct') / 100);
    if (isSkill && skillHealPct > 0 && unit.hp < unit.hpMax) {
      const heal = healUnit(unit, Math.round((unit.hpMax - unit.hp) * skillHealPct));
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
    if (isSkill) afterSkillKit(unit, hits, alive(ownSide), rng);
    // 장창 재능: 찌르기 시전 시 HP(%) 가장 낮은 아군이 잃은 HP 의 N% 회복
    const lowestHeal = isSkill ? kv(unit.kit, 'skillHealLowestAlly') : 0;
    if (lowestHeal > 0) {
      const lowest = alive(ownSide)
        .filter((u) => u.hp < u.hpMax)
        .sort((a, b) => a.hp / a.hpMax - b.hp / b.hpMax || a.id.localeCompare(b.id))[0];
      if (lowest) {
        const heal = healUnit(lowest, Math.round(((lowest.hpMax - lowest.hp) * lowestHeal) / 100));
        if (heal > 0) push({ round, attacker: unit.id, attackerName: unit.name, target: lowest.id, targetName: lowest.name, damage: -heal, skill: unit.skillName, killed: false, action: 'heal' });
      }
    }
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.charge.soldierId) unit.fx.blocks = 1 + kv(unit.kit, 'blockBonus');
    if (isSkill && unit.soldierId === SOLDIER_SKILLS.parry.soldierId) {
      // 쌍창 난무: Lv 별 확률로 1턴(+쌍극) 동안 일반 공격 피해를 받아넘긴다.
      unit.fx.parryPct = skillLevelPct(unit, SOLDIER_SKILLS.parry.skill, /(\d+)% 확률/) + kv(unit.kit, 'parryPctBonus');
      unit.fx.parryUntilRound = round + 1 + Math.round(kv(unit.kit, 'parryRoundsBonus'));
    }
    if (isSkill) {
      // 무거운 방패 방어 자세: 주위(1칸) 적 1명당 받는 피해 -N%, 다음 행동까지.
      const guard = ke(unit, 'skillGuardPerAdjacentPct');
      if (guard) {
        const around = alive(enemySide).filter((e) => nearness(unit, e) <= 1).length;
        unit.fx.guardPct = around * guard.value;
        unit.fx.guardUntilRound = round + 1;
      }
      // 대검 도약 베기: 처치하면 확률로 1번 더 시전(연쇄 없이 1번).
      const recast = ke(unit, 'skillKillRecastPct');
      if (recast && killedAny && !recasting.has(unit.id) && rng() * 100 < recast.value) unit.fx.recast = true;
    }

    if (unit.rage !== null && unit.rageMax !== null) {
      const before = unit.rage;
      if (isSkill) {
        // 분노 상한 초과(재능): 상한을 넘겨 모은 분노는 스킬 뒤에도 남는다.
        const overflow = unit.kit.rageOverflow ? Math.max(0, before - unit.rageMax) : 0;
        unit.rage = Math.min(unit.rageMax, (soldierRageStart(unit.soldierId) ?? 0) + kv(unit.kit, 'rageRetainOnSkill')) + overflow;
        const refund = ke(unit, 'skillRageRefundPct');
        if (refund && rng() * 100 < refund.chancePct) {
          unit.rage = Math.min(unit.rageMax, unit.rage + Math.round((unit.rageMax * refund.value) / 100));
        }
      } else if (!rageLocked(unit, round)) {
        unit.rage = Math.min(rageCap(unit), unit.rage + rules.verified.rageGainOnAttack + kv(unit.kit, 'rageOnAttack'));
      }
      if (unit.rage > before && unit.heroRig) {
        const rageRamp = unit.heroRig.effects.find((e) => e.kind === 'rampOnRageGain');
        if (rageRamp) unit.rageStacks = Math.min(rageRamp.maxStacks ?? 1, unit.rageStacks + (unit.rage - before));
      }
      if (isSkill) unit.skillReadyRound = round + Math.max(1, cooldown);
      // 긴창 재능: 투사로 처치하면 분노 +N
      const killRage = isSkill && killedAny ? kv(unit.kit, 'skillKillRage') : 0;
      if (killRage > 0) unit.rage = Math.min(rageCap(unit), unit.rage + killRage);
    }
    // 피격 분노는 살아남은 대상에게만 오른다(위키 규칙: 공격·피격 시 +1).
    for (const target of targets) {
      if (target.hp > 0 && target.rage !== null && target.rageMax !== null && !rageLocked(target, round)) {
        const before = target.rage;
        let gain = rules.verified.rageGainOnHit;
        const extraRage = ke(target, 'rageOnHitTakenPct');
        if (extraRage && rng() * 100 < extraRage.value) gain += 1;
        target.rage = Math.min(rageCap(target), target.rage + gain);
        if (target.rage > before && target.heroRig) {
          const rageRamp = target.heroRig.effects.find((e) => e.kind === 'rampOnRageGain');
          if (rageRamp) target.rageStacks = Math.min(rageRamp.maxStacks ?? 1, target.rageStacks + (target.rage - before));
        }
      }
    }
    return alive(enemySide).length === 0;
  };

  for (let round = 1; round <= maxRounds; round += 1) {
    if (alive(atk).length === 0 || alive(def).length === 0) break;
    gridAtRound.set(round, snapGrid());

    // 영웅 스킬 주기 효과(기절·회복·광역·디버프)
    heroPeriodic(atk, def, { ...ctxBase, round, lines, applied, rng });
    heroPeriodic(def, atk, { ...ctxBase, round, lines, applied, rng });
    // 짐승 스킬 지속 피해(전염병·출혈·중독)·철벽 회복
    for (const unit of [...alive(atk), ...alive(def)]) {
      const tick = pawnRoundStart(unit);
      if (tick.damage > 0) {
        const killed = dealDamage(unit, tick.damage);
        push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage: tick.damage, skill: '지속 피해', killed, action: 'debuff' });
      }
      if (tick.heal > 0 && unit.hp > 0) {
        const heal = healUnit(unit, tick.heal);
        if (heal > 0) push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage: -heal, skill: '철벽', killed: false, action: 'heal' });
      }
    }
    // 재능·장비 턴 시작 효과(보호막·주변 피해·아군 회복)
    kitRoundStart(atk, def, round, rng, push);
    kitRoundStart(def, atk, round, rng, push);
    for (const unit of [...alive(atk), ...alive(def)]) roundStartShieldFx(unit, round, push);
    processDeaths(round);
    if (alive(atk).length === 0 || alive(def).length === 0) break;

    // 턴 시작 회복(정책 `생생불식` + 영웅 재생 + 재능·장비 재생)
    for (const [unit, allies] of [
      ...alive(atk).map((u) => [u, sideRigs(atk)] as const),
      ...alive(def).map((u) => [u, sideRigs(def)] as const),
    ]) {
      if (unit.hp >= unit.hpMax) continue;
      const policyHeal = unit.mods.regenPerLevel > 0 ? Math.max(1, Math.round(unit.mods.regenPerLevel * unit.level)) : 0;
      const raw = policyHeal + heroRegen(unit, round, allies) + kitRegen(unit);
      if (raw <= 0) continue;
      const heal = healUnit(unit, raw);
      if (heal <= 0) continue;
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
    let wiped = false;
    for (const unit of acted) {
      if (unit.hp <= 0) continue;
      if (unit.stunUntilRound >= round) continue;
      const done = performAction(unit, round);
      processDeaths(round);
      if (done) {
        wiped = true;
        break;
      }
      if (unit.fx.recast && unit.hp > 0) {
        unit.fx.recast = false;
        recasting.add(unit.id);
        if (unit.rageMax !== null) unit.rage = unit.rageMax;
        unit.skillReadyRound = round;
        const done = performAction(unit, round);
        recasting.delete(unit.id);
        if (done) {
          wiped = true;
          break;
        }
      }
      // 모래시계: 확률로 같은 라운드에 한 번 더 행동한다.
      const extra = ke(unit, 'extraActionPct');
      if (extra && unit.hp > 0 && rng() * 100 < extra.value && performAction(unit, round)) {
        wiped = true;
        break;
      }
    }
    for (const unit of [...atk, ...def]) pawnRoundEnd(unit);
    if (wiped || alive(atk).length === 0 || alive(def).length === 0) break;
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
    grid: lines.length > 0 && lines[0].round > 1 ? (gridAtRound.get(lines[0].round) ?? startGrid) : startGrid,
    ...(obstacles.length > 0 ? { obstacles: obstacles.map((o) => [o.col, o.row] as [number, number]) } : {}),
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
  /** 이번 피해 중 고정 피해가 있었는가(현목 영락 등 피격 반응) */
  fixed: boolean;
  /** 그중 고정 피해량(고정 전환분 + 추가 고정 피해) */
  fixedDamage: number;
}

interface DamageContext {
  distance: number;
  outnumbered: boolean;
  isSkill: boolean;
  alliesAlive: number;
  /** 수비 측이 건물(성벽·초소·거점) 안에 있고 공격 측이 친다 — 투석차 건물 압도 */
  vsBuilding?: boolean;
  /** 대상별 피해 증가 %(스위프 1칸 안·가장 먼 대상) */
  bonusPct?: number;
  /** 충돌: 보호막·방어 자세를 뚫는다 */
  pierce?: boolean;
  /** 재능 ④-1: 공격자·대상 주변(1칸)에 아군이 없다 */
  selfIsolated?: boolean;
  targetIsolated?: boolean;
}

/** 재능·장비가 더하는 '주는 피해' % (공격자 기준, 대상·상황 조건 포함). */
function kitOffensePct(attacker: Unit, target: Unit, round: number, ctx: DamageContext): number {
  const kit = attacker.kit;
  let pct = kv(kit, 'dealtPct');
  if (attacker.side === 'attacker') pct += kv(kit, 'attackerAtkPct');
  if (target.classId === 'monster') pct += kv(kit, 'dealtVsMonsterPct');
  if (target.stunUntilRound >= round) pct += kv(kit, 'dealtVsStunnedPct');
  if (target.heroRig) pct += kv(kit, 'dealtVsHeroPct');
  if (attacker.hp >= attacker.hpMax) pct += kv(kit, 'dealtAtFullHpPct');
  const high = ke(attacker, 'dealtVsHighHpPct');
  if (high && (target.hp / target.hpMax) * 100 >= high.thresholdPct) pct += high.value;
  if (target.atk < attacker.atk) pct += kv(kit, 'dealtVsLowerAtkPct');
  if (ctx.outnumbered) pct += kv(kit, 'dealtWhenOutnumberedPct');
  const after = ke(attacker, 'dealtAfterRoundPct');
  if (after && round > after.rounds) pct += after.value;
  const first = ke(attacker, 'firstAttacksDealtPct');
  if (first && attacker.fx.attacks < first.rounds) pct += first.value;
  pct += kv(kit, 'missingHpDealtPct') * (100 - (attacker.hp / attacker.hpMax) * 100);
  pct += kv(kit, 'distanceDealtPct') * Math.max(0, ctx.distance);
  if (!attacker.fx.hitTargets.includes(target.id)) pct += kv(kit, 'newTargetDealtPct');
  if (target.attackRange <= 1) pct += kv(kit, 'vsMeleeAtkPct');
  pct += attacker.fx.boostAtkPct;
  // 재능 ④-1 일반 조건
  const nth = ke(attacker, 'everyNthAttackDealtPct');
  if (nth && nth.everyRounds > 0 && (attacker.fx.attacks + 1) % nth.everyRounds === 0) pct += nth.value;
  if (ctx.isSkill) pct += kv(kit, 'dealtOnFullRagePct') + kv(kit, 'skillDealtPct');
  if (target.fx.disarmedUntil >= round) pct += kv(kit, 'dealtVsDisarmedPct');
  if (target.fx.poison) pct += kv(kit, 'dealtVsPoisonedPct');
  pct += ctx.bonusPct ?? 0;
  if (target.fx.fire) pct += kv(kit, 'dealtVsBurningPct');
  // 강화 쇠뇌 끝까지 당기기(위키): 거리 1칸당 피해 +N%(재능: 항상 최대 사거리 기준)
  if (attacker.soldierId === HEAVY_CROSSBOW) {
    const per = skillLevelPct(attacker, '끝까지 당기기', /1칸당 피해 \+(\d+)%/);
    pct += per * (kv(kit, 'drawMaxDistance') > 0 ? attacker.attackRange : Math.max(0, ctx.distance));
  }
  if (ctx.targetIsolated) pct += kv(kit, 'dealtVsIsolatedPct');
  if (ctx.selfIsolated) pct += kv(kit, 'dealtWhenIsolatedPct');
  return pct;
}

/**
 * 재능·장비가 더하는 '받는 피해' % (대상 기준) — 출처(장비·재능 하나)마다 한 칸. 양수 = 받는 피해 증가, 음수 = 피해 감소.
 * 원작 전투 규칙(대표 제공 화면, 2026-12-28): 피해 증가는 합연산, 피해 감소는 출처마다 곱연산 → `takenMultipliers`.
 */
function kitTakenParts(attacker: Unit, target: Unit, round: number, ctx: DamageContext): number[] {
  const kit = target.kit;
  const parts: number[] = [];
  const all = (kind: DynamicEffectKind) => parts.push(...(kit[kind]?.parts ?? []));
  all('takenPct');
  const before = ke(target, 'takenBeforeRoundPct');
  if (before && round <= before.rounds) parts.push(...before.parts);
  const after = ke(target, 'takenAfterRoundPct');
  if (after && round > after.rounds) parts.push(...after.parts);
  if (attacker.atk > target.atk) all('takenVsHigherAtkPct');
  all(attacker.attackRange > 1 ? 'rangedTakenPct' : 'meleeTakenPct');
  const stack = ke(target, 'reductionPerHitTaken');
  if (stack && target.fx.reductionStacks > 0) parts.push(-stack.value * target.fx.reductionStacks);
  if (target.fx.guardPct > 0 && target.fx.guardUntilRound >= round) parts.push(-target.fx.guardPct);
  if (target.shield > 0) all('takenWhileShieldedPct');
  if (target.fx.stanceUntil >= round && !ctx.pierce) parts.push(-target.fx.stancePct);
  if (ctx.targetIsolated) all('takenWhenIsolatedPct');
  return parts;
}

/**
 * 받는 피해 % 출처들 → 배율. 증가(양수)는 합연산 1+Σ, 감소(음수)는 출처마다 (1-x) 곱연산.
 * `up` 은 증가분만(고정 피해용 — 고정 피해는 어떤 피해 감소도 받지 않는다).
 */
export function takenMultipliers(parts: readonly number[]): { mul: number; up: number } {
  let inc = 0;
  let keep = 1;
  for (const p of parts) {
    if (p > 0) inc += p;
    else if (p < 0) keep *= Math.max(0, 1 + p / 100);
  }
  const up = 1 + inc / 100;
  return { mul: up * keep, up };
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
  ctx: DamageContext = { distance: 0, outnumbered: false, isSkill: false, alliesAlive: 0 },
): DamageResult {
  const targetClass = classOf(target);
  // 병과 압도(classCounter.ts): 우위 +40%·피해 감소 20% 무시 / 열세 -40% / 투석차 건물 +2 — 한 판정에 한 번만.
  // 고정 피해(원작): 공격력이 곱해지는 고정 피해(고정 전환·확률 고정)만 같은 배율을 받는다.
  //   HP %(현재/최대 HP·첫 타격·스킬 추가)·고정 수치·즉시 처치는 상성을 받지 않는다.
  const counter = getCounterModifiers(attacker, target, { rules, vsBuilding: ctx.vsBuilding });

  // 원작(장인은 디테일①): 데미지 = 회심 × (공격력 + 추가 피해) × (스킬 계수 + Σ피해 증가) + 독립 피해.
  //   피해 증가는 합연산, 피해 감소는 곱연산. 타격자 버프는 고정 피해에 안 붙고, 피격자 디버프(받는 피해)는 붙는다.
  // 병과 압도는 '공격력 ±40%'(위키 문장)라 공격력 배율로 둔다. 적의 공격력 감소 디버프도 같은 자리.
  // 맥도 재능: 압도 공격력 ±% 를 바꾼다(우위면 공격자, 열세면 압도를 가진 피격자 기준).
  const counterSet = counter.atkModPct > 0 ? ke(attacker, 'counterAtkPctSet') : counter.atkModPct < 0 ? ke(target, 'counterAtkPctSet') : undefined;
  const counterPct = counterSet ? Math.sign(counter.atkModPct) * counterSet.value : counter.atkModPct;
  let atkMul = 1 + counterPct / 100;
  // 기병(활) 재능: 이동 중첩 공격력 +%
  atkMul += (kv(attacker.kit, 'atkPctPerMove') * attacker.fx.moveAtkStacks) / 100;
  if (round <= attacker.debuffAtkUntilRound) atkMul -= attacker.debuffAtkPct / 100;
  atkMul = Math.max(0.1, atkMul);

  // 피격 피해 감소: 대상의 정책·장비·영웅 − 압도 무시분 − 재능 무시분(0 아래로는 안 내려간다)
  // 원작 짐승·산적 상시 스킬(압도·치명타·요지부동·늑대 울음)
  const pawnOff = attacker.pawnSkills || attacker.pawnFx ? pawnOffense(attacker, target, rng) : { mul: 1, flat: 0, ignore: 0 };
  atkMul *= pawnOff.mul;
  /** 피해 증가 % 합 */
  let incPct = 0;

  let reduction = dynamicReduction(target, round, enemyRigs);
  reduction = applyIgnoreReduction(reduction, counter.ignoreDmgReductionPct / 100);
  if (pawnOff.ignore > 0) reduction = applyIgnoreReduction(reduction, pawnOff.ignore);
  reduction -= kv(attacker.kit, 'ignoreReductionPct') / 100;
  reduction = Math.min(1, Math.max(0, reduction));

  // 야외 몬스터 추가 피해(정책)
  if (targetClass === 'monster') incPct += attacker.mods.damageVsMonsterPct;

  // 레벨 격차(정책)
  if (attacker.mods.damageVsLowerLevelPct > 0 && target.level < attacker.level) {
    incPct += attacker.mods.damageVsLowerLevelPct * (attacker.level - target.level);
  }
  // 최대 레벨 병사 추가 피해(정책)
  if (attacker.mods.damageAtMaxLevelPct > 0 && isMaxLevel(attacker)) {
    incPct += attacker.mods.damageAtMaxLevelPct;
  }

  // 영웅 스킬: 주는 피해 증가·적 공격력 감소 디버프
  incPct += dynamicOffensePct(attacker, round, allies) + burstBonus;

  // 재능·장비(M4): 주는 피해 조건부 증가
  incPct += kitOffensePct(attacker, target, round, ctx);
  // 성루연봉: 같은 대상을 연속으로 칠수록 피해 +N%(최대 20회)
  if (attacker.mods.sameTargetRampPct > 0) {
    attacker.fx.sameTargetHits = attacker.fx.lastTarget === target.id ? Math.min(STRUCTURE_RAMP_MAX, attacker.fx.sameTargetHits + 1) : 0;
    incPct += attacker.mods.sameTargetRampPct * attacker.fx.sameTargetHits;
  }
  // 공성의 달인·공성악지: 건물을 칠 때 고정 공격력
  let buildingFlat = 0;
  if (ctx.vsBuilding) {
    buildingFlat += attacker.mods.buildingAtkFlat;
    if (attacker.mods.buildingAtkChancePct > 0 && rng() * 100 < attacker.mods.buildingAtkChancePct) buildingFlat += 1;
  }
  // 치명타(회심)
  const crit = ke(attacker, 'critChancePct');
  const critMul = crit && rng() * 100 < crit.value ? Math.max(1, (crit.extra || 150) / 100) : 1;

  const atkPower = attacker.atk + pawnOff.flat + counter.flatAtkBonus + buildingFlat + dynamicAtkFlat(attacker) + attacker.fx.killAtk +
    kv(attacker.kit, 'enemyDeathAtkFlat') * attacker.fx.deathAtkStacks +
    (attacker.fx.encourageUntil >= round ? attacker.fx.encourageAtk : 0) +
    (target.atk * kv(attacker.kit, 'targetAtkBonusPct')) / 100;
  const scale = Math.max(0.1 * coef, coef + incPct / 100);
  const base = critMul * atkPower * atkMul * scale;
  const fixedShare = Math.min(1, Math.max(0, kv(attacker.kit, 'fixedConvertPct') / 100));
  // 고정 전환분은 타격자 피해 증가를 받지 않는다(스킬 계수만). 피해 감소·방어도 받지 않는다(원작 전투 규칙 ②).
  const fixedConverted = critMul * atkPower * atkMul * coef * fixedShare;
  const normalRaw = base * (1 - fixedShare) * (1 - reduction) * (1 - targetDefense);
  const raw = normalRaw + fixedConverted;
  let fixed = fixedShare > 0;

  // 추가 고정 피해(재능·장비)
  let bonusDamage = 0;
  /** 그중 고정 피해(기병(창) 재능 '고정 피해를 받으면 회복' 용) */
  let fixedBonus = 0;
  const proc = ke(attacker, 'procFixedAtkPct');
  if (proc && rng() * 100 < proc.chancePct) {
    // 공격력 기반 고정 피해 — 병과 압도 배율(우위 +40%·열세 -40%·기병 활 ±20%)을 받는다(원작: 건곤도·대도 찍기).
    const procDmg = ((attacker.atk * proc.value) / 100) * Math.max(0, 1 + counterPct / 100);
    bonusDamage += procDmg;
    fixedBonus += procDmg;
    fixed = true;
  }
  if (attacker.pawnSkills) bonusDamage += pawnBonusDamage(attacker, target);
  const cur = kv(attacker.kit, 'currentHpBonusPct');
  if (cur > 0) bonusDamage += (target.hp * cur) / 100;
  const maxHpFixed = ke(attacker, 'maxHpFixedPct');
  if (maxHpFixed && (maxHpFixed.chancePct >= 100 || rng() * 100 < maxHpFixed.chancePct)) {
    bonusDamage += (target.hpMax * maxHpFixed.value) / 100;
    fixedBonus += (target.hpMax * maxHpFixed.value) / 100;
    fixed = true;
  }
  const fresh = ke(attacker, 'newTargetMaxHpFixedPct');
  if (fresh && !attacker.fx.hitTargets.includes(target.id)) {
    const extra = (target.hpMax * fresh.value) / 100;
    bonusDamage += extra;
    fixedBonus += extra;
    addShield(attacker, Math.round((extra * fresh.extra) / 100));
    fixed = true;
  }
  if (ctx.isSkill) {
    bonusDamage += (attacker.hpMax * kv(attacker.kit, 'skillBonusMaxHpPct')) / 100;
    const perAlly = ke(attacker, 'skillExtraPerAllyLevel');
    // 긴창 재능: 아군 수를 N명으로 고정
    const allyCount = kv(attacker.kit, 'skillAlliesFixed') || ctx.alliesAlive;
    if (perAlly) bonusDamage += Math.min(perAlly.extra || 40, allyCount) * perAlly.value * attacker.level;
  }
  // HP %·레벨 기반 추가 피해는 공격력 취급이 아니라 상성을 받지 않는다(원작: 낭아봉·갈고리검).
  bonusDamage = Math.round(bonusDamage);

  // 즉시 처치(황충) — 대상 HP 가 임계 이하면 확률로 남은 HP 를 날린다.
  const execute = attacker.heroRig?.effects.find((e) => e.kind === 'executeBelow');
  if (execute && target.hp > 0) {
    const hpPct = (target.hp / target.hpMax) * 100;
    if (hpPct < (execute.hpPct ?? 0)) {
      let chance = execute.chancePct ?? 0;
      if (hpPct < (execute.doubleBelowPct ?? -1)) chance *= 2;
      if (rng() * 100 < chance) {
        return { damage: Math.max(rules.design.damage.minDamage, Math.round(raw)), bonusDamage: target.hp + target.shield, fixed, fixedDamage: 0 };
      }
    }
  }
  // 혈적자: 임계 미만 즉시 처치
  const blood = ke(attacker, 'executeBelowPct');
  if (blood && target.hp > 0 && (target.hp / target.hpMax) * 100 < blood.value) {
    return { damage: Math.max(rules.design.damage.minDamage, Math.round(raw)), bonusDamage: target.hp + target.shield, fixed, fixedDamage: 0 };
  }

  // 원작 전투 규칙(대표 제공, 2026-12-28): 받는 피해 증가는 합연산, 피해 감소는 출처마다 곱연산.
  const taken = takenMultipliers([...dynamicTakenParts(target, round, enemyRigs), ...kitTakenParts(attacker, target, round, ctx)]);
  const pawnTaken = target.pawnSkills || target.pawnFx ? pawnTakenMul(attacker, target) : 1;
  // 고정 피해는 어떤 피해 감소도 받지 않는다 — 받는 피해 증가(디버프)만 붙는다.
  const fixedMul = taken.up * Math.max(1, pawnTaken);
  let normal = Math.round(normalRaw * pawnTaken * taken.mul);
  const flat = kv(target.kit, 'flatDamageTaken');
  if (flat > 0) normal = Math.max(0, normal - Math.round(flat));
  const fixedPart = Math.round(fixedConverted * fixedMul);
  const damage = Math.max(rules.design.damage.minDamage, normal + fixedPart);
  const fixedBonusDamage = Math.round(fixedBonus * fixedMul);
  const otherBonus = Math.round((bonusDamage - fixedBonus) * taken.mul);
  return { damage, bonusDamage: otherBonus + fixedBonusDamage, fixed, fixedDamage: fixedPart + fixedBonusDamage };
}

// ── 재능·장비 전투 효과(M4) ────────────────────────────────────────────────

type PushLine = (line: BattleReportLine) => void;

/** 받는 회복 증감을 반영해 회복하고, 실제 회복량을 돌려준다. overflowToShield 면 흡혈검 규칙. */
function healUnit(unit: Unit, amount: number, fromLifesteal = false): number {
  if (amount <= 0 || unit.hp <= 0) return 0;
  // 장검 재능: 출혈 중이면 회복 -N%
  const cut = Math.max(unit.fx.bleeds.reduce((m, b) => Math.max(m, b.healCut ?? 0), 0), unit.fx.poison?.healCut ?? 0);
  const boosted = Math.round(amount * Math.max(0, 1 + (kv(unit.kit, 'healReceivedPct') - cut) / 100) * pawnHealMul(unit));
  const before = unit.hp;
  unit.hp = Math.min(unit.hpMax, unit.hp + boosted);
  const overflow = boosted - (unit.hp - before);
  const toShield = ke(unit, 'lifestealToShield');
  if (fromLifesteal && toShield && overflow > 0) {
    const cap = Math.round((toShield.extra || 6) * unit.level);
    unit.shield = Math.min(Math.max(unit.shield, cap), unit.shield + overflow);
  }
  return unit.hp - before;
}

/** 보호막 획득(보호막 효과 +% 반영). */
function addShield(unit: Unit, amount: number): void {
  if (amount <= 0) return;
  unit.shield += Math.round(amount * (1 + kv(unit.kit, 'shieldBonusPct') / 100));
}

/** 기절·약화 같은 디버프에 면역하는가(재능 `디버프 면역`). */
function resistsDebuff(unit: Unit, rng: Rng): boolean {
  const immune = kv(unit.kit, 'debuffImmunityPct');
  return immune > 0 && rng() * 100 < immune;
}

/**
 * 회피율(%) — 원작 전투 규칙(대표 제공, 2026-12-28): 회피는 별개 계산 — 장비 회피를 먼저 판정하고,
 * 실패하면 스킬(재능·버프) 회피를 판정한다. 같은 묶음 안 여러 출처는 독립 확률 1-(1-a)(1-b)….
 * 회피 무시는 각 회피율에 (1-무시) 를 곱해 줄인다. 묶음마다 상한 90%.
 */
function evasionOf(unit: Unit, round: number, ignorePct = 0): { gear: number; skill: number } {
  const entry = ke(unit, 'evasionPct');
  const gear = [...(entry?.gearParts ?? [])];
  const skill = entry ? [...entry.parts] : [];
  for (const g of gear) skill.splice(skill.indexOf(g), 1);
  // 쇠뇌 재능: 전속 장비 기본 회피 +N%(장비 회피가 있을 때만 — 첫 장비 출처에 더한다)
  const gearEvade = kv(unit.kit, 'gearEvasionBonusPct');
  if (gearEvade > 0 && gear.length > 0) gear[0] += gearEvade;
  if (unit.fx.evadeUntilRound >= round && unit.fx.evadeBonusPct > 0) skill.push(unit.fx.evadeBonusPct);
  const keep = Math.min(1, Math.max(0, 1 - ignorePct / 100));
  const combine = (parts: number[]) => Math.min(90, (1 - parts.reduce((m, p) => m * (1 - Math.min(100, Math.max(0, p * keep)) / 100), 1)) * 100);
  return { gear: combine(gear), skill: combine(skill) };
}

function onEvade(unit: Unit): void {
  const heal = kv(unit.kit, 'healOnEvadePct');
  if (heal > 0) healUnit(unit, Math.round((unit.hpMax * heal) / 100));
  const rage = kv(unit.kit, 'rageOnEvade');
  if (rage > 0 && unit.rage !== null && unit.rageMax !== null) unit.rage = Math.min(rageCap(unit), unit.rage + rage);
}

/** HP 임계 1회성 효과(구리 방패·도끼·재능 `처음 N% 미만`). */
function checkThresholds(unit: Unit): void {
  if (unit.hp <= 0) return;
  const pct = (unit.hp / unit.hpMax) * 100;
  const heal = ke(unit, 'firstBelowHeal');
  if (heal && !unit.fx.belowHealed && pct < heal.thresholdPct) {
    unit.fx.belowHealed = true;
    healUnit(unit, Math.round((unit.hpMax * heal.value) / 100));
    if (heal.extra > 0) addShield(unit, Math.round((unit.hpMax * heal.extra) / 100));
  }
  const boost = ke(unit, 'firstBelowBoost');
  if (boost && !unit.fx.belowBoosted && pct <= boost.thresholdPct) {
    unit.fx.belowBoosted = true;
    // value: 재능은 공격력 +%, 장비(도끼)는 perLevel 로 풀린 공격력 +flat 을 같은 칸에 쓴다.
    if (boost.extra > 0) {
      unit.atk += Math.round(boost.value);
      unit.fx.boostLifesteal += boost.extra / 100;
    } else {
      unit.fx.boostAtkPct += boost.value;
    }
  }
}

/** 전투 시작: 아군 보호막 부여(옥패). */
function applyKitBattleStart(units: Unit[]): void {
  for (const unit of units) {
    const give = ke(unit, 'startShieldAlliesPctMaxHp');
    if (!give) continue;
    const amount = Math.round((unit.hpMax * give.value) / 100);
    const near = [...units]
      .filter((u) => u.id !== unit.id)
      .sort((a, b) => nearness(a, unit) - nearness(b, unit) || a.id.localeCompare(b.id))
      .slice(0, Math.max(1, give.targets));
    for (const ally of near) addShield(ally, amount);
  }
}

/** 턴 시작 재생(재능·장비). */
function kitRegen(unit: Unit): number {
  let heal = kv(unit.kit, 'regenFlat');
  heal += (unit.hpMax * kv(unit.kit, 'regenPctMaxHp')) / 100;
  heal += (unit.hp * kv(unit.kit, 'regenPctCurrentHp')) / 100;
  const below = ke(unit, 'regenBelowPctMaxHp');
  if (below && (unit.hp / unit.hpMax) * 100 < below.thresholdPct) heal += (unit.hpMax * below.value) / 100;
  return Math.round(heal);
}

/** 턴 시작 효과: 주기 보호막(적금순), 주변 고정 피해(태양 갑옷·방패병 재능), 아군 회복(정심회). */
function kitRoundStart(acting: Unit[], enemies: Unit[], round: number, rng: Rng, push: PushLine): void {
  kitDamageOverTime(acting, enemies, round, push);
  for (const unit of alive(acting)) {
    if (unit.stunUntilRound >= round) continue;
    const every = ke(unit, 'shieldEvery');
    if (every && every.everyRounds > 0 && round % every.everyRounds === 0) {
      addShield(unit, Math.round((unit.hpMax * every.value) / 100));
    }
    const healEvery = ke(unit, 'healAlliesEvery');
    if (healEvery && healEvery.everyRounds > 0 && round % healEvery.everyRounds === 0) {
      const near = alive(acting)
        .sort((a, b) => nearness(a, unit) - nearness(b, unit) || a.id.localeCompare(b.id))
        .slice(0, Math.max(1, healEvery.targets));
      for (const ally of near) healUnit(ally, Math.round(((ally.hpMax - ally.hp) * healEvery.value) / 100));
    }
    const aoe = ke(unit, 'turnStartAoeMaxHpPct');
    if (aoe && rng() * 100 < aoe.chancePct) {
      const foes = alive(enemies)
        .sort((a, b) => nearness(a, unit) - nearness(b, unit) || a.pos - a.advance - (b.pos - b.advance) || a.id.localeCompare(b.id))
        .slice(0, Math.max(1, aoe.targets));
      const damage = Math.max(1, Math.round((unit.hpMax * aoe.value) / 100));
      for (const foe of foes) {
        const killed = dealDamage(foe, damage);
        push({
          round,
          attacker: unit.id,
          attackerName: unit.name,
          target: foe.id,
          targetName: foe.name,
          damage,
          skill: null,
          killed,
          action: 'attack',
        });
      }
    }
  }
}

/** 성루연봉 최대 중첩(위키). */
const STRUCTURE_RAMP_MAX = 20;

/** 병종 액티브 스킬 고유 동작(위키 병사 도감, 2026-12-26 원작 동일화). */
const SOLDIER_SKILLS = {
  parry: { soldierId: 'twin_spear', skill: '난무' },
  throw: { soldierId: 'long_pike', skill: '투사' },
  ward: { soldierId: 'sword_shield', skill: '보호막' },
  stance: { soldierId: 'heavy_shield', skill: '방어 자세' },
  charge: { soldierId: 'spear_shield', skill: '돌격' },
  quake: { soldierId: 'mace_shield', skill: '지진 해머' },
  guardSword: { soldierId: 'greatsword_shield', skill: '수호의 검' },
  hatchet: { soldierId: 'axe_shield', skill: '손도끼 투척' },
  bash: { soldierId: 'axe_shield', skill: '방패 공격' },
  leap: { soldierId: 'cavalry_sword', skill: '도약 베기' },
  sweep: { soldierId: 'cavalry_spear', skill: '스위프' },
  crash: { soldierId: 'heavy_cavalry', skill: '충돌' },
  volley: { soldierId: 'crossbow', skill: '연사' },
  scatter: { soldierId: 'longbow', skill: '분산 사격' },
  poison: { soldierId: 'poison_bow', skill: '독화살' },
  encourage: { soldierId: 'hunter', skill: '격려' },
  disarm: { soldierId: 'ji_halberd', skill: '무장 해제' },
  chop: { soldierId: 'cavalry_saber', skill: '찍기' },
  fire: { soldierId: 'fire_bow', skill: '불화살' },
} as const;

/** 병종 스킬 레벨 표 문장에서 % 수치를 읽는다(그 레벨 행이 없으면 마지막 행). */
function skillLevelPct(unit: Unit, skillName: string, pattern: RegExp): number {
  const skill = soldierById(unit.soldierId).skills.find((s) => s.name === skillName);
  const rows = (skill?.levels ?? []) as Array<Record<string, string>>;
  const row = rows[Math.min(rows.length, Math.max(1, unit.level)) - 1];
  const text = row ? Object.values(row).join(' ') : '';
  const m = pattern.exec(text);
  return m ? Number(m[1]) : 0;
}

/** 병종 스킬 레벨 표 한 줄(그 레벨 행이 없으면 마지막 행). */
function skillLevelText(unit: Unit, skillName: string): string {
  const skill = soldierById(unit.soldierId).skills.find((s) => s.name === skillName);
  const rows = (skill?.levels ?? []) as Array<Record<string, string>>;
  const row = rows[Math.min(rows.length, Math.max(1, unit.level)) - 1];
  return row ? Object.values(row).join(' ') : '';
}

/**
 * 액티브 스킬 사거리(칸). 위키 레벨 표: 긴창 투사 'N칸 범위 내 가장 멀리', 쌍창 난무 'N칸 내 … 돌진'.
 * 나머지는 공격 사거리. 재능 '투사 범위·난무 돌진 범위 +1' 을 더한다.
 */
function skillReach(unit: Unit): number {
  let reach = unit.attackRange;
  if (unit.soldierId === SOLDIER_SKILLS.leap.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.leap.skill, /(\d+)칸 내 HP가 가장 낮은/));
  if (unit.soldierId === SOLDIER_SKILLS.sweep.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.sweep.skill, /(\d+)칸 범위 내 최대/));
  if (unit.soldierId === SOLDIER_SKILLS.crash.soldierId) reach = unit.attackRange + skillLevelPct(unit, SOLDIER_SKILLS.crash.skill, /(\d+)칸 돌진/);
  if (unit.soldierId === SOLDIER_SKILLS.scatter.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.scatter.skill, /(\d+)칸 범위 내 대상/));
  if (unit.soldierId === SOLDIER_SKILLS.charge.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.charge.skill, /(\d+)칸 내 가장 먼/));
  if (unit.soldierId === SOLDIER_SKILLS.quake.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.quake.skill, /(\d+)칸 내 최대/));
  if (unit.soldierId === SOLDIER_SKILLS.hatchet.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.hatchet.skill, /주변 (\d+)칸 범위/));
  if (unit.soldierId === SOLDIER_SKILLS.throw.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.throw.skill, /(\d+)칸 범위/));
  if (unit.soldierId === SOLDIER_SKILLS.parry.soldierId) reach = Math.max(reach, skillLevelPct(unit, SOLDIER_SKILLS.parry.skill, /(\d+)칸 내 가장 많은/));
  return reach + kv(unit.kit, 'skillReachBonus');
}

const HEAVY_CROSSBOW = 'heavy_crossbow';

/** 군기(장비) 전장 오브젝트. */
interface Banner {
  id: string;
  side: Unit['side'];
  spot: GridSpot;
  hp: number;
}

/** 군기 오라(위키: 주변 2칸 아군 주는 피해 +20%, 적 주는 피해 -20%). 겹쳐도 진영별 1회(토르 기획안 가정값). */
const BANNER_RANGE = 2;
const BANNER_AURA_PCT = 20;
function bannerAuraPct(unit: Unit, banners: readonly Banner[]): number {
  if (!unit.spot || banners.length === 0) return 0;
  const near = (b: Banner) => b.hp > 0 && gridGap(b.spot, unit.spot!) <= BANNER_RANGE;
  let pct = 0;
  if (banners.some((b) => b.side === unit.side && near(b))) pct += BANNER_AURA_PCT;
  if (banners.some((b) => b.side !== unit.side && near(b))) pct -= BANNER_AURA_PCT;
  return pct;
}

/** 사거리 안 가장 먼 대상부터 노리는 스킬(긴창 투사·창&방패 돌격). */
const FARTHEST_FIRST: ReadonlySet<string> = new Set(['long_pike', 'spear_shield']);

/** 분노를 얻지 못하는 상태: 침묵·방어 자세·칼&방패 보호막 보유. */
function rageLocked(unit: Unit, round: number): boolean {
  return unit.fx.silencedUntil >= round || unit.fx.stanceUntil >= round || (unit.fx.wardUntil >= round && unit.shield > 0);
}

/** 지속 시간이 있는 보호막을 건다. */
function addTimedShield(unit: Unit, amount: number, untilRound: number): void {
  const before = unit.shield;
  addShield(unit, amount);
  const added = unit.shield - before;
  if (added > 0) unit.fx.timedShields.push({ amt: added, until: untilRound });
}

/**
 * 적을 치지 않는 방패병 스킬(위키 레벨 표). 썼으면 true.
 * - 칼&방패 보호막: 5칸 안 HP(%) 가장 낮은 아군 1명(+재능)에게 3턴 N 보호막, 그동안 분노 획득 불가
 * - 무거운 방패 방어 자세: 받는 피해 -N%, 3턴(+재능) 동안 행동·분노 불가
 */
function castSupportSkill(unit: Unit, round: number, allies: Unit[], enemies: Unit[], push: PushLine): boolean {
  if (unit.soldierId === SOLDIER_SKILLS.ward.soldierId) {
    const text = skillLevelText(unit, SOLDIER_SKILLS.ward.skill);
    const m = /(\d+)칸 범위 내.*?(\d+)턴간 (\d+)의 피해/.exec(text);
    if (!m) return false;
    const [range, turns, amount] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const count = 1 + kv(unit.kit, 'skillTargetsBonus');
    const picks = allies
      .filter((a) => nearness(a, unit) <= range)
      .sort((a, b) => a.hp / a.hpMax - b.hp / b.hpMax || nearness(a, unit) - nearness(b, unit) || a.id.localeCompare(b.id))
      .slice(0, count);
    for (const ally of picks) {
      addTimedShield(ally, amount, round + turns - 1);
      ally.fx.wardUntil = Math.max(ally.fx.wardUntil, round + turns - 1);
      push({ round, attacker: unit.id, attackerName: unit.name, target: ally.id, targetName: ally.name, damage: 0, skill: unit.skillName, killed: false, action: 'skill' });
    }
    return true;
  }
  if (unit.soldierId === SOLDIER_SKILLS.encourage.soldierId) {
    // 사냥꾼 격려(위키): 공격 범위 안 모든 아군 N턴 공격력 +M, 대상마다 1번, 병기 제외. 재능: +1턴, 확률로 디버프 1개 제거.
    const m = /(\d+)턴 동안 공격력을 (\d+) 증가/.exec(skillLevelText(unit, SOLDIER_SKILLS.encourage.skill));
    if (!m) return false;
    const until = round + Number(m[1]) - 1 + kv(unit.kit, 'skillRoundsBonus');
    const cleanse = kv(unit.kit, 'cleanseOnEncouragePct');
    for (const ally of allies) {
      if (ally.classId === 'siege' || nearness(ally, unit) > unit.attackRange) continue;
      if (cleanse > 0 && hashChance(unit.id, ally.id, round) < cleanse) removeOneDebuff(ally, round);
      if (ally.fx.encouraged) continue;
      ally.fx.encouraged = true;
      ally.fx.encourageAtk = Number(m[2]);
      ally.fx.encourageUntil = until;
      push({ round, attacker: unit.id, attackerName: unit.name, target: ally.id, targetName: ally.name, damage: 0, skill: unit.skillName, killed: false, action: 'skill' });
    }
    return true;
  }
  if (unit.soldierId === SOLDIER_SKILLS.stance.soldierId) {
    const text = skillLevelText(unit, SOLDIER_SKILLS.stance.skill);
    const m = /(\d+)% 감소하고, (\d+)턴간/.exec(text);
    if (!m) return false;
    unit.fx.stancePct = Number(m[1]);
    unit.fx.stanceUntil = round + Number(m[2]) + kv(unit.kit, 'skillRoundsBonus');
    // 무거운 방패(장비): 주위(1칸) 적 1명당 받는 피해 -N%, 다음 행동까지.
    const guard = ke(unit, 'skillGuardPerAdjacentPct');
    if (guard) {
      unit.fx.guardPct = enemies.filter((e) => nearness(unit, e) <= 1).length * guard.value;
      unit.fx.guardUntilRound = round + 1;
    }
    push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage: 0, skill: unit.skillName, killed: false, action: 'skill' });
    return true;
  }
  return false;
}

/** 격려 디버프 제거 판정용 결정론 난수(전투 rng 순서를 건드리지 않는다). */
function hashChance(a: string, b: string, round: number): number {
  let h = 2166136261;
  for (const ch of `${a}|${b}|${round}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10000) / 100;
}

/** 디버프 1개 제거(기절 → 침묵 → 무장 해제·공격력 감소 → 중독 → 출혈 순). */
function removeOneDebuff(unit: Unit, round: number): void {
  if (unit.stunUntilRound >= round) unit.stunUntilRound = 0;
  else if (unit.fx.silencedUntil >= round) unit.fx.silencedUntil = 0;
  else if (unit.debuffAtkUntilRound >= round) {
    unit.debuffAtkUntilRound = 0;
    unit.fx.disarmedUntil = 0;
  } else if (unit.fx.poison) unit.fx.poison = null;
  else if (unit.fx.bleeds.length > 0) unit.fx.bleeds = unit.fx.bleeds.slice(1);
}

/** 턴 시작: 방어 자세 종료(재능 회복)·지속 보호막 만료. */
function roundStartShieldFx(unit: Unit, round: number, push: PushLine): void {
  if (unit.fx.stanceUntil > 0 && round > unit.fx.stanceUntil) {
    unit.fx.stanceUntil = 0;
    unit.fx.stancePct = 0;
    const pct = kv(unit.kit, 'stanceEndHealPct');
    if (pct > 0) {
      const heal = healUnit(unit, Math.round(((unit.hpMax - unit.hp) * pct) / 100));
      if (heal > 0) push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage: -heal, skill: '방어 자세', killed: false, action: 'heal' });
    }
  }
  if (unit.fx.timedShields.length > 0) {
    for (const s of unit.fx.timedShields) if (round > s.until) unit.shield = Math.max(0, unit.shield - s.amt);
    unit.fx.timedShields = unit.fx.timedShields.filter((s) => round <= s.until);
  }
}

/** 대상마다 때리는 횟수: 쌍창 난무 '각각 N%의 피해를 2번씩'(+재능 공격 단계). 나머지 1. */
function skillHitCount(unit: Unit): number {
  if (unit.soldierId !== SOLDIER_SKILLS.parry.soldierId) return 1;
  const hits = skillLevelPct(unit, SOLDIER_SKILLS.parry.skill, /(\d+)번씩/) || 1;
  return hits + kv(unit.kit, 'skillHitsBonus');
}

/** 무장 해제(장과 스킬·장과 무기): 공격력 감소 + 무장 해제 상태. */
function applyDisarm(target: Unit, pct: number, untilRound: number): void {
  target.debuffAtkPct = Math.max(target.debuffAtkPct, pct);
  target.debuffAtkUntilRound = Math.max(target.debuffAtkUntilRound, untilRound);
  target.fx.disarmedUntil = Math.max(target.fx.disarmedUntil, untilRound);
}

/** 장검 폭풍참 출혈(위키 병사 도감 장검). */
const STORM_SLASH = { soldierId: 'long_sword', skill: '폭풍참', rounds: 3 } as const;

/** 금 사슬갑옷: 한 번에 받는 피해를 상한까지만 받고 나머지는 미룬다. */
function capDamage(target: Unit, damage: number): number {
  const cap = ke(target, 'damageCapDeferred');
  if (!cap || damage <= cap.value) return damage;
  const limit = Math.max(1, Math.round(cap.value));
  target.fx.deferred += damage - limit;
  return limit;
}

/** 턴 시작 지속 피해: 금 사슬갑옷 미룬 피해, 분심(확산 포함), 폭풍참 출혈(양손검 회복 포함). */
function kitDamageOverTime(acting: Unit[], enemies: Unit[], round: number, push: PushLine): void {
  const line = (unit: Unit, damage: number, killed: boolean, skill: string) =>
    push({ round, attacker: unit.id, attackerName: unit.name, target: unit.id, targetName: unit.name, damage, skill, killed, action: 'debuff' });
  for (const unit of alive(acting)) {
    const cap = ke(unit, 'damageCapDeferred');
    if (unit.fx.deferred > 0) {
      const tick = !cap || unit.fx.deferred < cap.value ? unit.fx.deferred : Math.ceil((unit.fx.deferred * (cap.extra || 50)) / 100);
      unit.fx.deferred = Math.max(0, unit.fx.deferred - tick);
      line(unit, tick, dealDamage(unit, tick), '금 사슬갑옷');
    }
    if (unit.hp > 0 && unit.fx.distract.length > 0) {
      for (const d of unit.fx.distract) {
        if (unit.hp <= 0) break;
        line(unit, d.dmg, dealDamage(unit, d.dmg), '분심');
        const spread = Math.round((d.dmg * d.spread) / 100);
        if (spread <= 0) continue;
        const near = alive(acting)
          .filter((a) => a.id !== unit.id && nearness(a, unit) <= 1)
          .sort((a, b) => nearness(a, unit) - nearness(b, unit) || a.id.localeCompare(b.id))
          .slice(0, d.targets);
        for (const ally of near) line(ally, spread, dealDamage(ally, spread), '분심 확산');
      }
      unit.fx.distract = unit.fx.distract.map((d) => ({ ...d, left: d.left - 1 })).filter((d) => d.left > 0);
    }
    if (unit.hp > 0 && unit.fx.fire) {
      const fire = unit.fx.fire;
      const dmg = Math.max(1, Math.round(fire.dmgPerLevel * fire.level));
      line(unit, dmg, dealDamage(unit, dmg), '불길');
      // 화궁 요원: 주변(1칸) 다른 불도 추가로 터지고, 추가될 때마다 그 회차 피해 +N%.
      const src = enemies.find((e) => e.id === fire.src);
      const chain = src ? ke(src, 'fireChainPct') : undefined;
      if (chain) {
        let k = 0;
        for (const other of alive(acting)) {
          if (other.id === unit.id || !other.fx.fire || nearness(other, unit) > 1) continue;
          k += 1;
          const extra = Math.max(1, Math.round(other.fx.fire.dmgPerLevel * other.fx.fire.level * (1 + (chain.value * k) / 100)));
          line(other, extra, dealDamage(other, extra), '불길 연쇄');
        }
      }
      if (fire.waning) fire.level -= 1;
      if (fire.level <= 0) unit.fx.fire = null;
    }
    if (unit.hp > 0 && unit.fx.poison) {
      const p = unit.fx.poison;
      const dmg = Math.max(1, Math.round((unit.hpMax * p.pct) / 100));
      line(unit, dmg, dealDamage(unit, dmg), '중독');
      p.left -= 1;
      if (p.left <= 0) unit.fx.poison = null;
    }
    if (unit.hp > 0 && unit.fx.bleeds.length > 0) {
      for (const b of unit.fx.bleeds) {
        if (unit.hp <= 0) break;
        line(unit, b.dmg, dealDamage(unit, b.dmg), '출혈');
        const src = enemies.find((e) => e.id === b.src && e.hp > 0);
        const heal = src ? ke(src, 'bleedHealPct') : undefined;
        const healPct = heal ? Math.max(heal.value, kv(src!.kit, 'bleedHealPctSet')) : 0;
        if (src && heal && nearness(src, unit) <= 2) healUnit(src, Math.round((b.dmg * healPct) / 100));
      }
      unit.fx.bleeds = unit.fx.bleeds.map((b) => ({ ...b, left: b.left - 1 })).filter((b) => b.left > 0);
    }
  }
}

interface AfterHitContext {
  damage: number;
  fixed: boolean;
  /** 이번 타격의 고정 피해량 */
  fixedDamage: number;
  killed: boolean;
  isSkill: boolean;
  enemies: Unit[];
  allies: Unit[];
  push: PushLine;
}

/** 적중 뒤 재능·장비 반응(공격자·피격자 양쪽). */
function afterHitKit(unit: Unit, target: Unit, round: number, rng: Rng, ctx: AfterHitContext): void {
  // 공격자
  const healOnAttack = kv(unit.kit, 'healOnAttack');
  if (healOnAttack > 0 && ctx.damage > 0) healUnit(unit, Math.round(healOnAttack));
  const shieldOnHit = ke(unit, 'shieldOnHitMaxHpPct');
  if (shieldOnHit && ctx.damage > 0 && rng() * 100 < shieldOnHit.chancePct) {
    unit.shield = Math.max(unit.shield, Math.round((target.hpMax * shieldOnHit.value) / 100));
  }
  const evadeOnHit = ke(unit, 'evasionOnHitPct');
  if (evadeOnHit) {
    unit.fx.evadeBonusPct = evadeOnHit.value;
    unit.fx.evadeUntilRound = round + Math.max(1, evadeOnHit.rounds);
  }
  const splash = ke(unit, 'splashAtkPct');
  const killSplash = ctx.killed ? ke(unit, 'killSplashAtkPct') : undefined;
  for (const entry of [splash, killSplash]) {
    if (!entry) continue;
    const damage = Math.max(1, Math.round((unit.atk * entry.value) / 100));
    const near = ctx.enemies
      .filter((e) => e.id !== target.id && e.hp > 0)
      .sort((a, b) => nearness(a, target) - nearness(b, target) || a.id.localeCompare(b.id))
      .slice(0, Math.max(1, entry.targets));
    for (const foe of near) {
      const killed = dealDamage(foe, damage);
      ctx.push({
        round,
        attacker: unit.id,
        attackerName: unit.name,
        target: foe.id,
        targetName: foe.name,
        damage,
        skill: null,
        killed,
        action: 'attack',
      });
    }
  }
  if (ctx.killed) {
    const perKill = ke(unit, 'atkPerKill');
    if (perKill) unit.fx.killAtk = Math.min(perKill.value * (perKill.maxStacks || 20), unit.fx.killAtk + perKill.value);
    const blood = ke(unit, 'executeBelowPct');
    if (blood) unit.fx.killAtk += blood.extra;
  }
  // 액티브 스킬 부가 효과(전용 무기)
  if (ctx.isSkill && target.hp > 0) {
    const distract = ke(unit, 'skillDistractPct');
    if (distract && rng() * 100 < distract.chancePct && !resistsDebuff(target, rng)) {
      target.fx.distract.push({
        dmg: Math.max(1, Math.round((unit.atk * distract.value) / 100)),
        left: Math.max(1, distract.rounds),
        spread: unit.level * 10,
        targets: Math.max(1, distract.targets),
      });
    }
    // 대도 찍기(위키): [Lv% × 공격력] 추가 고정 피해, 같은 대상을 벨수록 중첩(대상이 바뀌면 0 — 언월도는 50% 비축).
    if (unit.soldierId === SOLDIER_SKILLS.chop.soldierId) {
      if (unit.fx.chopTarget !== target.id) {
        const gearReserve = kv(unit.kit, 'chopReservePct');
        const reserve = gearReserve > 0 ? gearReserve + kv(unit.kit, 'gearChopReserveBonusPct') : 0;
        unit.fx.chopStacks = Math.floor((unit.fx.chopStacks * reserve) / 100);
        unit.fx.chopTarget = target.id;
      }
      unit.fx.chopStacks += 1;
      const pct = skillLevelPct(unit, SOLDIER_SKILLS.chop.skill, /\[(\d+)% × 공격력\]/) * (1 + kv(unit.kit, 'chopDmgPct') / 100);
      // 공격력 기반 고정 피해라 병과 압도 배율을 받는다(PR #68 규칙).
      const chop = Math.round(((unit.atk * pct) / 100) * unit.fx.chopStacks * affinityMul(specs.battle, classOf(unit), classOf(target)));
      if (chop > 0 && target.hp > 0) {
        const killed = dealDamage(target, chop);
        ctx.push({ round, attacker: unit.id, attackerName: unit.name, target: target.id, targetName: target.name, damage: chop, skill: SOLDIER_SKILLS.chop.skill, killed, action: 'skill' });
      }
    }
    // 화궁 불화살(위키): 대상 땅에 불 — 턴마다 [공격력 × Lv% × 불길 레벨] 고정 피해. 불길은 맞을 때마다 +1, 3 이면 줄어들다 꺼진다.
    if (unit.soldierId === SOLDIER_SKILLS.fire.soldierId && target.hp > 0) {
      // 재능: 불길 최고 레벨 +1, 화염 피해 +%, 확률로 옆 칸 적에게 번짐
      const pct = skillLevelPct(unit, SOLDIER_SKILLS.fire.skill, /공격력 × (\d+)%/) * (1 + kv(unit.kit, 'fireDmgPct') / 100);
      const top = 3 + kv(unit.kit, 'fireMaxLevelBonus');
      const ignite = (foe: Unit) => {
        const cur = foe.fx.fire;
        foe.fx.fire = cur && !cur.waning
          ? { ...cur, level: Math.min(top, cur.level + 1), waning: cur.level + 1 >= top, dmgPerLevel: Math.max(cur.dmgPerLevel, (unit.atk * pct) / 100), src: unit.id }
          : { level: 1, waning: false, dmgPerLevel: (unit.atk * pct) / 100, src: unit.id };
      };
      ignite(target);
      const spread = kv(unit.kit, 'fireSpreadPct');
      if (spread > 0 && rng() * 100 < spread) {
        const next = ctx.enemies
          .filter((e) => e !== target && e.hp > 0 && nearness(e, target) <= 1)
          .sort((a, b) => nearness(a, target) - nearness(b, target) || a.id.localeCompare(b.id))[0];
        if (next) ignite(next);
      }
    }
    // 독궁 독화살(위키): 턴마다 [N% × 최대 HP] 고정 피해, 3턴 회복 -M%. 대상마다 1개(새로 걸면 갱신).
    if (unit.soldierId === SOLDIER_SKILLS.poison.soldierId && target.hp > 0) {
      const m = /\[([\d.]+)% × 최대 HP\].*?(\d+)턴 동안 해당 대상의 HP 회복량 -(\d+)%/.exec(skillLevelText(unit, SOLDIER_SKILLS.poison.skill));
      if (m && !resistsDebuff(target, rng)) {
        target.fx.poison = {
          pct: Number(m[1]) * (1 + kv(unit.kit, 'poisonDmgPct') / 100),
          left: Number(m[2]),
          healCut: Number(m[3]) + kv(unit.kit, 'poisonHealCutPct'),
        };
      }
    }
    // 장검 폭풍참(위키): 출혈 — 턴마다 같은 계수의 공격력 기반 고정 피해, 3턴.
    if (unit.soldierId === STORM_SLASH.soldierId && unit.skillName === STORM_SLASH.skill) {
      target.fx.bleeds.push({ dmg: Math.max(1, Math.round(unit.atk * unit.skillCoef)), left: STORM_SLASH.rounds, src: unit.id, healCut: kv(unit.kit, 'bleedHealCutPct') });
    }
    // 망치&방패 지진 해머(위키): N% 확률 침묵(2턴 + 재능) — 분노 획득·스킬 불가. 재능: 대상 현재 분노 -50%.
    if (unit.soldierId === SOLDIER_SKILLS.quake.soldierId) {
      const m = /(\d+)% 확률로 침묵 효과를 부여해 (\d+)턴/.exec(skillLevelText(unit, SOLDIER_SKILLS.quake.skill));
      if (m && rng() * 100 < Number(m[1]) && !resistsDebuff(target, rng)) {
        target.fx.silencedUntil = Math.max(target.fx.silencedUntil, round + Number(m[2]) + kv(unit.kit, 'skillRoundsBonus'));
      }
      const cut = kv(unit.kit, 'skillRageCutPct');
      if (cut > 0 && target.rage !== null) target.rage = Math.floor(target.rage * (1 - cut / 100));
    }
    // 검&방패 수호의 검(위키): 준 피해의 N% 보호막, 3턴
    if (unit.soldierId === SOLDIER_SKILLS.guardSword.soldierId) {
      const m = /(\d+)턴 동안 해당 피해량의 (\d+)%/.exec(skillLevelText(unit, SOLDIER_SKILLS.guardSword.skill));
      if (m) addTimedShield(unit, Math.round((ctx.damage * Number(m[2])) / 100), round + Number(m[1]) - 1);
    }
    const stun = unit.soldierId === SOLDIER_SKILLS.hatchet.soldierId ? undefined : ke(unit, 'skillStunChancePct');
    if (stun && rng() * 100 < stun.value + kv(unit.kit, 'gearStunBonusPct') && !resistsDebuff(target, rng)) {
      target.stunUntilRound = Math.max(target.stunUntilRound, round + Math.max(1, stun.rounds) + kv(unit.kit, 'skillRoundsBonus'));
    }
    const disarm = ke(unit, 'skillDisarmPct');
    if (disarm && !resistsDebuff(target, rng)) applyDisarm(target, disarm.value, round + Math.max(1, disarm.rounds));
    // 장과 무장 해제(위키): N턴간 대상 공격력 -M%
    if (unit.soldierId === SOLDIER_SKILLS.disarm.soldierId && target.hp > 0) {
      const m = /(\d+)턴간 대상의 공격력을 (\d+)% 감소/.exec(skillLevelText(unit, SOLDIER_SKILLS.disarm.skill));
      if (m && !resistsDebuff(target, rng)) applyDisarm(target, Number(m[2]), round + Number(m[1]));
    }
  }

  // 피격자
  if (target.hp <= 0) return;
  checkThresholds(target);
  // 검&방패 재능: 전용 장비 증가량을 N% 로 바꾼다
  const onHitTaken = kv(target.kit, 'nextAttackOnHitTakenPct') > 0 ? kv(target.kit, 'nextAttackOnHitTakenSet') || kv(target.kit, 'nextAttackOnHitTakenPct') : 0;
  if (onHitTaken > 0) target.fx.nextAttackStacksPct += onHitTaken;
  const lsStack = ke(target, 'lifestealPerHitTaken');
  if (lsStack) target.fx.lifestealStacksPct = Math.min(lsStack.extra || 60, target.fx.lifestealStacksPct + lsStack.value);
  const redStack = ke(target, 'reductionPerHitTaken');
  if (redStack) target.fx.reductionStacks = Math.min(redStack.extra || 12, target.fx.reductionStacks + 1);
  const reflectPct = ke(target, 'reflectMaxHpPct');
  if (reflectPct && rng() * 100 < reflectPct.chancePct) {
    dealDamage(unit, Math.max(1, Math.round((target.hpMax * reflectPct.value) / 100)));
  }
  const reflectFlat = ke(target, 'reflectFlat');
  if (reflectFlat && rng() * 100 < reflectFlat.chancePct) {
    dealDamage(unit, Math.max(1, Math.round(reflectFlat.value + Math.floor(target.hpMax / 50) * reflectFlat.extra)));
  }
  // 기병(창) 재능: 공격받아 고정 피해를 받으면 그 일부를 회복
  const fixedHeal = kv(target.kit, 'healOnFixedTakenPct');
  if (fixedHeal > 0 && ctx.fixedDamage > 0) {
    const heal = healUnit(target, Math.round((ctx.fixedDamage * fixedHeal) / 100));
    if (heal > 0) ctx.push({ round, attacker: target.id, attackerName: target.name, target: target.id, targetName: target.name, damage: -heal, skill: null, killed: false, action: 'heal' });
  }
  const stunBack = ke(target, 'stunOnFixedTakenPct');
  if (stunBack && ctx.fixed && unit.hp > 0 && rng() * 100 < stunBack.value && !resistsDebuff(unit, rng)) {
    unit.stunUntilRound = Math.max(unit.stunUntilRound, round + 1);
  }
  if (unit.hp > 0) checkThresholds(unit);
}

// ── 재능 ④-1 일반 조건(2026-12-27) ──────────────────────────────────────

/** 분노 상한 — 재능 '분노 상한 초과'면 상한의 2배까지 모은다(스킬은 상한에서 시전). */
function rageCap(unit: Unit): number {
  return (unit.rageMax ?? 0) * (unit.kit.rageOverflow ? 2 : 1);
}

/** 주변(1칸)에 다른 부대 아군이 없는가. 같은 부대(같은 칸)는 '주변 아군'으로 치지 않는다. */
function isolated(unit: Unit, side: Unit[]): boolean {
  return !side.some((a) => a !== unit && a.hp > 0 && (!unit.spot || a.spot !== unit.spot) && nearness(a, unit) <= 1);
}

/** 도끼&방패 재능: 잃은 HP extra% 마다 흡혈 +value%. */
function missingHpLifesteal(unit: Unit): number {
  const entry = ke(unit, 'lifestealPerMissingHp');
  if (!entry || entry.extra <= 0) return 0;
  const missingPct = 100 - (unit.hp / unit.hpMax) * 100;
  return (Math.floor(missingPct / entry.extra) * entry.value) / 100;
}

/** 기병(도끼) 재능: 보호막에 준 피해만큼 보호막 획득, 보호막을 깨면 주변 적에게 고정 피해. */
function shieldHitKit(unit: Unit, target: Unit, shieldBefore: number, round: number, enemies: Unit[], push: PushLine): void {
  const absorbed = shieldBefore - target.shield;
  const steal = kv(unit.kit, 'shieldStealPct');
  if (steal > 0 && absorbed > 0) unit.shield += Math.round((absorbed * steal) / 100);
  const brk = ke(unit, 'shieldBreakSplashPct');
  if (!brk || target.shield > 0) return;
  const dmg = Math.round((shieldBefore * brk.value) / 100);
  if (dmg <= 0) return;
  const near = enemies
    .filter((e) => e !== target && e.hp > 0 && nearness(e, target) <= Math.max(1, brk.extra))
    .sort((a, b) => nearness(a, target) - nearness(b, target) || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, brk.targets));
  for (const foe of near) {
    const killed = dealDamage(foe, dmg);
    push({ round, attacker: unit.id, attackerName: unit.name, target: foe.id, targetName: foe.name, damage: dmg, skill: '보호막 파괴', killed, action: 'attack' });
  }
}

/** 전사 반응: 적 편의 공격력 중첩·최저 HP 아군 회복, 같은 편의 최대 HP 중첩. */
function onUnitDeath(dead: Unit, ownSide: Unit[], enemySide: Unit[], round: number, push: PushLine): void {
  const near = (side: Unit[], range: number) =>
    alive(side)
      .filter((u) => nearness(u, dead) <= Math.max(1, range))
      .sort((a, b) => nearness(a, dead) - nearness(b, dead) || a.id.localeCompare(b.id));
  // 적이 전사할 시 — 상대 편 재능
  const atkEntry = alive(enemySide).map((u) => ke(u, 'enemyDeathAtkFlat')).find((e) => e);
  if (atkEntry) {
    for (const ally of near(enemySide, atkEntry.extra).slice(0, Math.max(1, atkEntry.targets))) {
      ally.fx.deathAtkStacks = Math.min(atkEntry.maxStacks || 20, ally.fx.deathAtkStacks + 1);
    }
  }
  const healEntry = alive(enemySide).map((u) => ke(u, 'enemyDeathHealLowestPct')).find((e) => e);
  if (healEntry) {
    const lowest = near(enemySide, healEntry.extra)
      .filter((u) => u.hp < u.hpMax)
      .sort((a, b) => a.hp / a.hpMax - b.hp / b.hpMax || a.id.localeCompare(b.id))[0];
    if (lowest) {
      const heal = healUnit(lowest, Math.round((lowest.hpMax * healEntry.value) / 100));
      if (heal > 0) push({ round, attacker: lowest.id, attackerName: lowest.name, target: lowest.id, targetName: lowest.name, damage: -heal, skill: null, killed: false, action: 'heal' });
    }
  }
  // 아군이 전사할 시 — 같은 편 재능
  const hpEntry = alive(ownSide).map((u) => ke(u, 'allyDeathHpFlat')).find((e) => e);
  if (hpEntry) {
    for (const ally of near(ownSide, hpEntry.extra).slice(0, Math.max(1, hpEntry.targets))) {
      if (ally.fx.deathHpStacks >= (hpEntry.maxStacks || 20)) continue;
      ally.fx.deathHpStacks += 1;
      ally.hpMax += Math.round(hpEntry.value);
      ally.hp += Math.round(hpEntry.value);
    }
  }
}

/** 테스트용: 재능 ④-1 훅(전투 밖에서 직접 확인). */
export const talentHooks = { rageCap, isolated, shieldHitKit, onUnitDeath, skillReach, skillHitCount, healUnit, rageLocked, roundStartShieldFx, removeOneDebuff, bannerAuraPct, evasionOf };

/** 액티브 스킬 시전 뒤 효과(개산부·사냥활·분노의 허리띠·무쇠망치). */
function afterSkillKit(unit: Unit, hits: number, allies: Unit[], rng: Rng): void {
  const shieldPer = kv(unit.kit, 'skillShieldPerTarget');
  if (shieldPer > 0 && hits > 0) addShield(unit, Math.round(shieldPer * hits));
  const armyHeal = kv(unit.kit, 'skillHealArmyFlat');
  if (armyHeal > 0) for (const ally of allies) healUnit(ally, Math.round(armyHeal));
  const selfHeal = ke(unit, 'skillHealSelf');
  if (selfHeal) healUnit(unit, Math.round((unit.hpMax * selfHeal.value) / 100 + (unit.atk * selfHeal.extra) / 100));
  const rageAllies = kv(unit.kit, 'skillRageAllies');
  if (rageAllies > 0) {
    for (const ally of allies) {
      if (ally.rage !== null && ally.rageMax !== null && ally.rage < ally.rageMax / 2) {
        ally.rage = Math.min(rageCap(ally), ally.rage + rageAllies);
      }
    }
  }
  void rng;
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
