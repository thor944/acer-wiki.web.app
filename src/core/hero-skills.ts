import { heroEffectEntry } from '../spec';
import type { HeroEffectDef } from '../spec/types';
import type { UnitMods } from './battle';
import { stackReduction } from './classCounter';

/**
 * 영웅 스킬 수치 효과 해석(M3).
 *
 * `data/specs/heroes.json` 의 스킬 문장은 그대로 두고, `data/specs/hero-effects.json`
 * (provenance: design)이 문장 속 수치를 엔진이 계산할 수 있는 효과 목록으로 해석한다.
 * 이 모듈은 그 효과를 전투 유닛이 쓸 수 있는 형태로 묶고, UI 에 보여줄 요약을 만든다.
 * 수치는 이 파일에 하드코딩하지 않는다(전부 스펙에서 온다).
 */

export interface HeroRig {
  heroId: string;
  heroName: string;
  skillName: string;
  effects: HeroEffectDef[];
}

export function compileHeroRig(heroId: string): HeroRig | null {
  const entry = heroEffectEntry(heroId);
  if (!entry || entry.effects.length === 0) return null;
  return {
    heroId: entry.id,
    heroName: entry.name,
    skillName: entry.skillName ?? '영웅 스킬',
    effects: entry.effects,
  };
}

/** 전투 시작 전에 유닛 능력치에 바로 반영되는 정적 효과(자신 범위, 상시). */
const STATIC_KINDS: HeroEffectDef['kind'][] = [
  'atkPct',
  'hpPct',
  'atkFlat',
  'hpFlat',
  'damageReductionPct',
  'damageDealtPct',
  'damageTakenPct',
  'lifestealPct',
  'regenFlat',
  'regenPctMaxHp',
  'rangeBonus',
];

function isUnconditional(effect: HeroEffectDef): boolean {
  return effect.trigger === 'passive';
}

/** 영웅 자신(빙의 부대)의 상시 정적 보정. */
export function heroStaticMods(rig: HeroRig | null): Partial<UnitMods> {
  if (!rig) return {};
  const mods: Partial<UnitMods> = {};
  for (const effect of rig.effects) {
    if (effect.scope !== 'self' || !isUnconditional(effect)) continue;
    if (!STATIC_KINDS.includes(effect.kind)) continue;
    const value = effect.value ?? 0;
    switch (effect.kind) {
      case 'atkPct':
        mods.atkMul = (mods.atkMul ?? 1) * (1 + value / 100);
        break;
      case 'hpPct':
        mods.hpMul = (mods.hpMul ?? 1) * (1 + value / 100);
        break;
      case 'atkFlat':
        mods.atkFlat = (mods.atkFlat ?? 0) + value;
        break;
      case 'hpFlat':
        mods.hpFlat = (mods.hpFlat ?? 0) + value;
        break;
      case 'damageReductionPct':
        mods.damageReduction = stackReduction(mods.damageReduction ?? 0, value / 100);
        break;
      case 'lifestealPct':
        mods.lifesteal = (mods.lifesteal ?? 0) + value / 100;
        break;
      case 'rangeBonus':
        mods.rangeBonus = (mods.rangeBonus ?? 0) + value;
        break;
      default:
        // damageDealtPct·damageTakenPct·regenPctMaxHp 는 피해 계산·라운드 회복에서 동적으로 쓴다.
        break;
    }
  }
  return mods;
}

/** 시작 시 보호막(flat) — 여몽의 보호막 40 처럼 수치가 고정된 효과. */
export function heroStartShield(rig: HeroRig | null): number {
  if (!rig) return 0;
  return rig.effects
    .filter((e) => e.kind === 'shieldStartFlat' && e.scope === 'self' && isUnconditional(e))
    .reduce((n, e) => n + (e.value ?? 0), 0);
}

/** 상시 재생(최대 HP %) — 라운드 시작 회복에 쓴다. */
export function heroRegenPctMaxHp(rig: HeroRig | null): number {
  if (!rig) return 0;
  return rig.effects
    .filter((e) => e.kind === 'regenPctMaxHp' && e.scope === 'self' && isUnconditional(e))
    .reduce((n, e) => n + (e.value ?? 0), 0);
}

/** 영웅 패널에 표시할 적용 수치 요약(예: `공격력 +23% · 피해 감소 6%/중첩`). */
export function heroSkillSummary(heroId: string): string {
  const entry = heroEffectEntry(heroId);
  if (!entry || entry.effects.length === 0) return '';
  const parts: string[] = [];
  for (const effect of entry.effects.slice(0, 3)) {
    parts.push(effectLabel(effect));
  }
  return parts.filter(Boolean).join(' · ');
}

function effectLabel(effect: HeroEffectDef): string {
  const v = effect.value ?? 0;
  const scope = effect.scope === 'squad' ? '아군 ' : '';
  switch (effect.kind) {
    case 'atkPct':
      return `${scope}공격력 ${v >= 0 ? '+' : ''}${v}%${stacksSuffix(effect)}`;
    case 'hpPct':
      return `${scope}최대 HP ${v >= 0 ? '+' : ''}${v}%`;
    case 'atkFlat':
      return `${scope}공격력 +${v}`;
    case 'hpFlat':
      return `${scope}최대 HP +${v}`;
    case 'damageDealtPct':
      return `${scope}주는 피해 ${v >= 0 ? '+' : ''}${v}%`;
    case 'damageReductionPct':
      return `${scope}받는 피해 -${v}%`;
    case 'damageTakenPct':
      return `받는 피해 +${v}%`;
    case 'lifestealPct':
      return `흡혈 ${v}%`;
    case 'regenFlat':
      return `턴당 HP +${v}`;
    case 'regenPctMaxHp':
      return `턴당 최대 HP ${v}% 회복`;
    case 'rangeBonus':
      return `사거리 +${v}`;
    case 'shieldPct':
      return `보호막 ${v}%`;
    case 'shieldStartFlat':
      return `보호막 ${v}`;
    case 'selfHpCostPct':
      return `자신 HP ${v}% 소모`;
    case 'stunEvery':
      return `${effect.everyRounds ?? 1}턴마다 기절 ${effect.durationRounds ?? 1}턴`;
    case 'healEvery':
      return `${effect.everyRounds ?? 1}턴마다 ${effect.targets ?? 1}명 회복 ${v}%`;
    case 'aoeEvery':
      return `${effect.everyRounds ?? 1}턴마다 ${effect.targets ?? 1}명에게 ${v}% 피해`;
    case 'debuffEnemyAtkEvery':
      return `${effect.everyRounds ?? 1}턴마다 적 공격력 -${v}%`;
    case 'rampOnHitTaken':
      return `피격마다 주는 피해 +${v}%${stacksSuffix(effect)}`;
    case 'hpPerHitTaken':
      return `피격마다 최대 HP +${v}${stacksSuffix(effect)}`;
    case 'atkPerKill':
      return `처치마다 공격력 +${v}${stacksSuffix(effect)}`;
    case 'rampOnSkill':
      return `스킬 시전마다 중첩${stacksSuffix(effect)}`;
    case 'rampOnMove':
      return `이동마다 주는 피해 +${v}%${stacksSuffix(effect)}`;
    case 'rampOnRageGain':
      return `분노 획득마다 공격력 +${v}${stacksSuffix(effect)}`;
    case 'vulnerabilityOnHit':
      return `적중 대상 받는 피해 +${v}%`;
    case 'shredMaxHpOnHit':
      return `적중 대상 최대 HP -${v}%${stacksSuffix(effect)}`;
    case 'burstEvery':
      return `매 턴 다음 공격 +${effect.nextAttackPct ?? v}%`;
    case 'atkPctDecay':
      return `공격력 +${v}% (턴당 -${effect.decayPerRoundPct ?? 0}%)`;
    case 'missingHpDamagePct':
      return `잃은 HP 1%당 주는 피해 +${v}%`;
    case 'executeBelow':
      return `HP ${effect.hpPct ?? 0}% 미만 ${effect.chancePct ?? 0}% 확률 처형`;
    case 'maxHpDamageOnHit':
      return `${effect.everyRounds ?? 1}턴마다 대상 최대 HP ${v}% 피해`;
    default:
      return '';
  }
}

function stacksSuffix(effect: HeroEffectDef): string {
  return effect.maxStacks ? ` (최대 ${effect.maxStacks}중첩)` : '';
}
