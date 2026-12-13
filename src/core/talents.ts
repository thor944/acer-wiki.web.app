import { specs, talentEffectEntry } from '../spec';
import type { TalentTier } from '../spec/types';
import { hashSeed, mulberry32, type Rng } from './rng';
import type { CombatEffect } from './effects';
import type { HeroState, TalentPick } from './types';

/**
 * 영웅 초상화 급수·다시 그리기·재능(M4).
 *
 * 규칙(`management.json` talent — 위키 표 + 설계값):
 * - 공봉하면 첫 그리기로 급수가 정해진다(firstDrawOdds, 나머지 확률은 7급).
 * - 다시 그릴 때마다 승급 확률표(promoteOdds)로 굴리고, 급수별 천장(pityRedraws)에 닿으면 반드시 한 단계 오른다.
 *   급수는 내려가지 않는다. 잔편(fragmentsPerRedraw)은 코인으로 환산(coinPerFragment)해 지불한다.
 * - 6·4·2급에 초급/중급/고급 재능이 해금되고, 운명이면 고급 칸이 하나 더 열린다(fateExtraAdvanced).
 * - 다시 그릴 때마다 재능이 무작위로 바뀐다: 단계별 칸 수(slotsPerTier)만큼 그 영웅의 재능 표에서 뽑고,
 *   같은 재능이 다시 뽑히면 maxStack 까지 중첩된다.
 * - 5·3·1급·운명 달성마다 영웅 HP·공격력 +statPctPerEnhance%.
 * 이 모듈은 순수 계산만 한다(자원 지불·상태 변경은 management.ts).
 */

const RULES = () => specs.management.talent;
export const TALENT_TIERS: TalentTier[] = ['basic', 'intermediate', 'advanced'];

export function gradeName(grade: number): string {
  const grades = RULES().grades;
  return grades[Math.max(0, Math.min(grades.length - 1, grade))];
}

export function gradeIndex(name: string): number {
  return Math.max(0, RULES().grades.indexOf(name));
}

export function maxGrade(): number {
  return RULES().grades.length - 1;
}

/** 영웅·누적 그리기 횟수로 정해지는 난수(같은 세이브면 같은 결과). */
export function heroRng(seed: number, heroId: string, draws: number): Rng {
  return mulberry32((seed ^ hashSeed(`talent:${heroId}`) ^ Math.imul(draws + 1, 0x9e3779b1)) >>> 0);
}

/** 확률표(이름 → %)에서 한 급수를 뽑는다. 아무것도 안 걸리면 fallback. */
function rollOdds(rng: Rng, odds: Record<string, number>, fallback: number): number {
  const r = rng() * 100;
  let acc = 0;
  // 희귀한 급수부터 누적하면 표의 작은 확률이 반올림에 묻히지 않는다.
  const entries = Object.entries(odds).sort((a, b) => gradeIndex(b[0]) - gradeIndex(a[0]));
  for (const [name, pct] of entries) {
    acc += pct;
    if (r < acc) return gradeIndex(name);
  }
  return fallback;
}

export function rollFirstGrade(rng: Rng): number {
  return rollOdds(rng, RULES().firstDrawOdds, 0);
}

/** 다시 그리기 1회의 급수 결과(천장 포함). redraws = 이번 그리기 전 현재 급수에서의 횟수. */
export function rollRedrawGrade(rng: Rng, grade: number, redraws: number): number {
  if (grade >= maxGrade()) return grade;
  const name = gradeName(grade);
  const rolled = rollOdds(rng, RULES().promoteOdds[name] ?? {}, grade);
  const pity = RULES().pityRedraws[name];
  const forced = pity !== undefined && redraws + 1 >= pity ? grade + 1 : grade;
  return Math.min(maxGrade(), Math.max(grade, rolled, forced));
}

/** 급수에 따라 열린 단계별 재능 칸 수. */
export function talentSlots(grade: number): Record<TalentTier, number> {
  const rules = RULES();
  const out: Record<TalentTier, number> = { basic: 0, intermediate: 0, advanced: 0 };
  for (const tier of TALENT_TIERS) {
    if (grade >= gradeIndex(rules.tierUnlockGrade[tier])) out[tier] = rules.slotsPerTier[tier] ?? 0;
  }
  if (grade >= maxGrade()) out.advanced += rules.fateExtraAdvanced;
  return out;
}

/** 열린 칸만큼 재능을 뽑는다(같은 재능은 maxStack 까지 중첩). */
export function rollTalents(heroId: string, grade: number, rng: Rng): TalentPick[] {
  const entry = talentEffectEntry(heroId);
  if (!entry) return [];
  const slots = talentSlots(grade);
  const picks: TalentPick[] = [];
  for (const tier of TALENT_TIERS) {
    const rows = entry.tiers[tier] ?? [];
    if (rows.length === 0) continue;
    for (let slot = 0; slot < slots[tier]; slot += 1) {
      // 중첩 한도를 넘는 재능은 다시 뽑는다(모든 재능이 가득이면 그 칸은 비운다).
      for (let attempt = 0; attempt < rows.length * 3; attempt += 1) {
        const index = Math.floor(rng() * rows.length);
        const stacks = picks.filter((p) => p.tier === tier && p.index === index).length;
        if (stacks < Math.max(1, rows[index].maxStack)) {
          picks.push({ tier, index });
          break;
        }
      }
    }
  }
  return picks;
}

/** 새로 공봉한 영웅의 첫 그리기 결과. */
export function firstDraw(seed: number, heroId: string): Pick<HeroState, 'grade' | 'redraws' | 'draws' | 'talents'> {
  const rng = heroRng(seed, heroId, 0);
  const grade = rollFirstGrade(rng);
  return { grade, redraws: 0, draws: 1, talents: rollTalents(heroId, grade, rng) };
}

/** 다시 그리기 1회(상태를 바꾸지 않고 다음 상태를 돌려준다). */
export function redrawResult(seed: number, hero: HeroState): Pick<HeroState, 'grade' | 'redraws' | 'draws' | 'talents'> {
  const rng = heroRng(seed, hero.id, hero.draws);
  const grade = rollRedrawGrade(rng, hero.grade, hero.redraws);
  return {
    grade,
    redraws: grade > hero.grade ? 0 : hero.redraws + 1,
    draws: hero.draws + 1,
    talents: rollTalents(hero.id, grade, rng),
  };
}

/** 다시 그리기 비용(잔편 → 코인 환산). 운명 급수는 1급 비용을 쓴다. */
export function redrawCoinCost(grade: number): number {
  const rules = RULES();
  const name = gradeName(Math.min(grade, maxGrade() - 1));
  return (rules.fragmentsPerRedraw[name] ?? 0) * rules.coinPerFragment;
}

/** 5·3·1급·운명 달성 수. */
export function enhanceCount(grade: number): number {
  return RULES().enhanceGrades.filter((name) => grade >= gradeIndex(name)).length;
}

/** 영웅 HP·공격력 배율(급수 강화). */
export function heroStatMul(grade: number): number {
  return 1 + (enhanceCount(grade) * RULES().statPctPerEnhance) / 100;
}

export interface TalentView {
  tier: TalentTier;
  index: number;
  text: string;
  stacks: number;
  maxStack: number;
  /** 엔진이 수치로 적용하는가(inert 면 false) */
  active: boolean;
  reason: string | null;
}

/** 패널 표시용: 뽑힌 재능을 중첩 단위로 묶는다. */
export function talentViews(hero: Pick<HeroState, 'id' | 'talents'>): TalentView[] {
  const entry = talentEffectEntry(hero.id);
  if (!entry) return [];
  const out: TalentView[] = [];
  for (const pick of hero.talents) {
    const row = entry.tiers[pick.tier]?.[pick.index];
    if (!row) continue;
    const found = out.find((v) => v.tier === pick.tier && v.index === pick.index);
    if (found) {
      found.stacks = Math.min(found.maxStack, found.stacks + 1);
      continue;
    }
    out.push({
      tier: pick.tier,
      index: pick.index,
      text: row.text,
      stacks: 1,
      maxStack: Math.max(1, row.maxStack),
      active: row.effects.length > 0,
      reason: row.inert ?? null,
    });
  }
  return out;
}

/** 영웅 재능의 전투 효과(중첩 수만큼 수치를 곱한다). perLevel 은 아직 풀리지 않은 상태다. */
export function heroTalentEffects(hero: Pick<HeroState, 'id' | 'talents'>): CombatEffect[] {
  const entry = talentEffectEntry(hero.id);
  if (!entry) return [];
  const out: CombatEffect[] = [];
  for (const view of talentViews(hero)) {
    const row = entry.tiers[view.tier][view.index];
    for (const effect of row.effects) {
      out.push({
        ...effect,
        value: effect.value * view.stacks,
        perLevel: effect.perLevel !== undefined ? effect.perLevel * view.stacks : undefined,
      });
    }
  }
  return out;
}
