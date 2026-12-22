import { specs } from '../spec';
import type { ExclusiveOptionDef, ExclusiveOptionRules } from '../spec/types';
import type { CombatEffect } from './effects';
import { hashSeed, mulberry32, type Rng } from './rng';
import type { ExclusiveOption } from './types';

/**
 * 전용 무기 랜덤 옵션 — 순수 규칙(상태를 바꾸지 않는다).
 * 수치·풀·비용은 `data/specs/management.json` 의 `exclusiveOptions` 에서 온다.
 * 재화 소모·로그는 `exclusive.ts` 가 맡는다.
 */
export function optionRules(): ExclusiveOptionRules {
  return specs.management.exclusiveOptions;
}

export function optionDef(id: string): ExclusiveOptionDef | null {
  return optionRules().pool.find((o) => o.id === id) ?? null;
}

/** 옵션 인스턴스 id·리롤 횟수로 정해지는 난수. 같은 입력이면 같은 결과. */
export function optionRng(seed: number, instId: string, rerolls: number): Rng {
  return mulberry32((seed ^ hashSeed(`exclusive-option:${instId}:${rerolls}`)) >>> 0);
}

function rollValue(def: ExclusiveOptionDef, rng: Rng): number {
  const [min, max] = def.range;
  return Math.round((min + (max - min) * rng()) * 10) / 10;
}

/** 가중치로 하나를 뽑는다(후보가 없으면 null). */
function pickWeighted(candidates: ExclusiveOptionDef[], rng: Rng): ExclusiveOptionDef | null {
  const total = candidates.reduce((sum, c) => sum + (c.weight ?? 1), 0);
  if (candidates.length === 0 || total <= 0) return null;
  let u = rng() * total;
  for (const c of candidates) {
    u -= c.weight ?? 1;
    if (u < 0) return c;
  }
  return candidates[candidates.length - 1];
}

/**
 * 옵션을 굴린다. 잠긴 옵션은 자리·수치를 그대로 두고, 나머지 칸은 풀에서 중복 없이 새로 뽑는다.
 * `current` 가 비었거나 짧으면 slots 칸까지 채운다.
 */
export function rollOptions(current: ExclusiveOption[], rng: Rng, rules: ExclusiveOptionRules = optionRules()): ExclusiveOption[] {
  const slots = Math.max(rules.slots, 0);
  const out: (ExclusiveOption | null)[] = [];
  for (let i = 0; i < slots; i += 1) {
    const prev = current[i];
    out.push(prev && prev.locked && rules.pool.some((d) => d.id === prev.id) ? { ...prev } : null);
  }
  const used = new Set(out.filter((o): o is ExclusiveOption => o !== null).map((o) => o.id));
  for (let i = 0; i < slots; i += 1) {
    if (out[i]) continue;
    const def = pickWeighted(rules.pool.filter((d) => !used.has(d.id)), rng);
    if (!def) {
      out[i] = null;
      continue;
    }
    used.add(def.id);
    out[i] = { id: def.id, value: rollValue(def, rng), locked: false };
  }
  return out.filter((o): o is ExclusiveOption => o !== null);
}

/** 전용 무기를 처음 만들 때(또는 예전 세이브를 불러올 때) 붙는 옵션. */
export function initialOptions(seed: number, instId: string): ExclusiveOption[] {
  return rollOptions([], optionRng(seed, instId, 0));
}

/** 옵션 → 전투 효과(부대 자신). */
export function optionCombatEffects(options: ExclusiveOption[] | undefined): CombatEffect[] {
  const out: CombatEffect[] = [];
  for (const opt of options ?? []) {
    const def = optionDef(opt.id);
    if (!def || opt.value === 0) continue;
    out.push({ kind: def.kind, value: opt.value, scope: 'unit' });
  }
  return out;
}

/** "공격력 증가 +5.2%" 같은 표시 문자열(스킨 이름은 UI 가 덮어쓴다). */
export function optionLabel(opt: ExclusiveOption, name = optionDef(opt.id)?.name ?? opt.id): string {
  const def = optionDef(opt.id);
  const pct = def ? def.kind.endsWith('Pct') : false;
  return `${name} +${opt.value}${pct ? '%' : ''}`;
}
