import { specs } from '../spec';
import type { PawnSkillDef } from '../spec/types';
import type { Unit } from './battle';
import { gridGap } from './battle-grid';
import type { Rng } from './rng';

/**
 * 원작 동일화 3단계: 짐승·산적 스킬(원작 v4.6.2 pawnSkill, data/specs/lands.json skillDefs).
 *
 * use_type 0 = 상시 효과(공격·피격 때 판정), use_type 1 = 분노가 차면 기본 공격 대신 시전한다.
 * 수치는 원작 표의 value·params·target 을 그대로 쓴다. 원작 로직(.jsc)은 볼 수 없어 설명문을 따른다.
 * 설명문과 표가 어긋나거나 설명에 없는 값은 여기 주석과 PR 본문에 적었다:
 * - 10701 회피: value 3 = 3번째 공격마다 회피(설명 "2회 받을 때마다 다음 공격 100% 회피"), params 100 = 회피율 %.
 * - 30601 야만 충돌: 밀치기·돌진 이동은 없이, 2칸 안 대상에게 공격력 50% 피해(보호막 무시). params 0.3·0.6 은 설명에 없어 쓰지 않는다.
 * - 30901 적진 파괴: 밀쳐내기 없이, 대상과 그 2칸 안 최대 8명에게 최대 HP 15% 고정 피해 + 1턴 기절.
 * - 31001 마구 할퀴기: params 240 은 설명에 없어 쓰지 않는다. 할퀴기 1회 = 공격력 20%, 할 때마다 +5%(전투 내내 누적).
 * - 30801 격노: "50%의 추가 고정 피해" = 그 타격 피해의 50%.
 * - 피아 구분 없이 '1턴' = 다음 라운드 시작까지(기절은 기존 규칙과 같이 round + 1 까지).
 */

const PAWN_CLASS: Record<number, string> = { 1: 'spear', 2: 'shield' };

export function pawnSkillDef(id: number): PawnSkillDef | null {
  return specs.lands.skillDefs.find((s) => s.id === id) ?? null;
}

/** 전투 중 상태(짐승 스킬이 플레이어 유닛에도 남기는 상태 이상 포함). */
export interface PawnFx {
  plague: number;
  bleed: Array<{ dmg: number; left: number }>;
  poison: Array<{ pct: number; left: number }>;
  healCut: number;
  healCutLeft: number;
  hitsTaken: number;
  frenzy: number;
  scratchStacks: number;
  ironLeft: number;
  howlAtk: number;
  howlRed: number;
  howlLeft: number;
}

export function pfx(unit: Unit): PawnFx {
  if (!unit.pawnFx) {
    unit.pawnFx = {
      plague: 0,
      bleed: [],
      poison: [],
      healCut: 0,
      healCutLeft: 0,
      hitsTaken: 0,
      frenzy: 0,
      scratchStacks: 0,
      ironLeft: 0,
      howlAtk: 0,
      howlRed: 0,
      howlLeft: 0,
    };
  }
  return unit.pawnFx;
}

function skill(unit: Unit, type: number): PawnSkillDef | undefined {
  return unit.pawnSkills?.find((s) => s.type === type);
}

export function pawnActive(unit: Unit): PawnSkillDef | undefined {
  return unit.pawnSkills?.find((s) => s.useType === 1);
}

/** 이동할 수 없는가(요지부동, 철벽). */
export function pawnRooted(unit: Unit): boolean {
  return !!skill(unit, 120) || (unit.pawnFx?.ironLeft ?? 0) > 0;
}

/** 회피(10701): value 번째 공격마다 params[0]% 확률로 피한다. 피하면 true. */
export function pawnEvades(target: Unit, rng: Rng): boolean {
  const s = skill(target, 107);
  if (!s) return false;
  const fx = pfx(target);
  fx.hitsTaken += 1;
  const every = Math.max(1, s.value ?? 3);
  if (fx.hitsTaken % every !== 0) return false;
  const pct = s.params[0] ?? 100;
  return pct >= 100 || rng() * 100 < pct;
}

/** 공격자 쪽 상시 효과: 공격력 배율·고정 공격력·피해 감소 무시(0~1). */
export function pawnOffense(attacker: Unit, target: Unit, rng: Rng): { mul: number; flat: number; ignore: number } {
  let mul = 1;
  let ignore = 0;
  for (const s of attacker.pawnSkills ?? []) {
    if (s.type === 1 && s.target !== null && PAWN_CLASS[s.target] === target.classId) {
      mul *= s.value ?? 1;
      ignore = Math.max(ignore, s.params[0] ?? 0);
    }
    if (s.type === 109 && rng() * 100 < (s.target ?? 0)) mul *= s.value ?? 1;
    if (s.type === 120) ignore = Math.max(ignore, s.value ?? 0);
  }
  const fx = attacker.pawnFx;
  const flat = fx && fx.howlLeft > 0 ? fx.howlAtk : 0;
  return { mul, flat, ignore };
}

/** 피격자 쪽 상시 효과: 받는 피해 배율. */
export function pawnTakenMul(attacker: Unit, target: Unit): number {
  let mul = 1;
  for (const s of target.pawnSkills ?? []) {
    if (s.type === 2 && s.target !== null && PAWN_CLASS[s.target] === attacker.classId) mul *= s.value ?? 1;
    if (s.type === 103 && attacker.attackRange >= 2) mul *= 1 - (s.value ?? 0);
    if (s.type === 106) mul *= 1 - (s.value ?? 0);
    if (s.type === 120) mul *= 1 - (s.value ?? 0);
  }
  const fx = target.pawnFx;
  if (fx && fx.ironLeft > 0) mul *= 1 - (skillValue(31501) ?? 50) / 100;
  if (fx && fx.howlLeft > 0) mul *= 1 - fx.howlRed / 100;
  return mul;
}

function skillValue(id: number): number | null {
  return pawnSkillDef(id)?.value ?? null;
}

/** 독침(115xx): 대상 현재 HP × value 추가 피해. */
export function pawnBonusDamage(attacker: Unit, target: Unit): number {
  const s = skill(attacker, 115);
  return s ? Math.round(target.hp * (s.value ?? 0)) : 0;
}

/** 적중 뒤 피격자 상시 효과: 피해 반사(10501), 전염병(12101). 반사 피해량을 돌려준다. */
export function pawnAfterHit(attacker: Unit, target: Unit, damage: number): number {
  let reflected = 0;
  const reflect = skill(target, 105);
  if (reflect && damage > 0 && attacker.hp > 0) {
    reflected = Math.max(1, Math.round(damage * (reflect.value ?? 0)));
  }
  const plague = skill(target, 121);
  if (plague && attacker.spot && target.spot && gridGap(attacker.spot, target.spot) <= (plague.target ?? 2)) {
    pfx(attacker).plague += 1;
  }
  return reflected;
}

/** 받는 회복 배율(중독·출혈의 회복 감소). */
export function pawnHealMul(unit: Unit): number {
  const fx = unit.pawnFx;
  return fx && fx.healCutLeft > 0 ? 1 - fx.healCut : 1;
}

/** 라운드 시작: 지속 피해(전염병·출혈·중독)와 철벽 회복, 남은 턴 감소. 피해·회복 목록을 돌려준다. */
export function pawnRoundStart(unit: Unit): { damage: number; heal: number } {
  const fx = unit.pawnFx;
  if (!fx || unit.hp <= 0) return { damage: 0, heal: 0 };
  let damage = 0;
  if (fx.plague > 0) damage += Math.round(unit.hpMax * ((skillValue(12101) ?? 5) / 100) * fx.plague);
  for (const b of fx.bleed) damage += b.dmg;
  for (const p of fx.poison) damage += Math.round(unit.hp * p.pct);
  let heal = 0;
  if (fx.ironLeft > 0) heal = Math.round((unit.hpMax * (pawnSkillDef(31501)?.params[0] ?? 10)) / 100);
  fx.bleed = fx.bleed.map((b) => ({ ...b, left: b.left - 1 })).filter((b) => b.left > 0);
  fx.poison = fx.poison.map((p) => ({ ...p, left: p.left - 1 })).filter((p) => p.left > 0);
  return { damage, heal };
}

/** 라운드 끝: 버프·회복 감소의 남은 턴을 줄인다(회복을 먼저 적용한 뒤). */
export function pawnRoundEnd(unit: Unit): void {
  const fx = unit.pawnFx;
  if (!fx) return;
  if (fx.healCutLeft > 0) fx.healCutLeft -= 1;
  if (fx.ironLeft > 0) fx.ironLeft -= 1;
  if (fx.howlLeft > 0) fx.howlLeft -= 1;
}

export interface PawnCastContext {
  round: number;
  rng: Rng;
  enemies: Unit[];
  allies: Unit[];
  /** 공격력 계수 coef 로 정상 피해 계산 후 적용. 준 피해를 돌려준다. */
  strike: (target: Unit, coef: number, opts?: { ignoreShield?: boolean }) => number;
  /** 고정 피해 */
  fixed: (target: Unit, amount: number) => void;
  /** 대상 없는 시전(버프) 기록 */
  note: () => void;
  stun: (target: Unit) => void;
}

function gap(a: Unit, b: Unit): number {
  return a.spot && b.spot ? gridGap(a.spot, b.spot) : 1;
}

function nearestFirst(from: Unit, list: Unit[]): Unit[] {
  return [...list].sort((a, b) => gap(from, a) - gap(from, b) || a.id.localeCompare(b.id));
}

/** 격노 중 기본 공격(30801): 가장 가까운 대상에게 공격력 300%, 대상 2칸 안 최대 8명에게 그 피해 50% 고정 피해. */
export function pawnFrenzyAttack(unit: Unit, ctx: PawnCastContext): boolean {
  const fx = unit.pawnFx;
  if (!fx || fx.frenzy <= 0) return false;
  const foes = nearestFirst(unit, ctx.enemies.filter((e) => e.hp > 0 && gap(unit, e) <= unit.attackRange));
  if (foes.length === 0) return false;
  const nearest = foes.filter((e) => gap(unit, e) === gap(unit, foes[0]));
  const target = nearest[Math.floor(ctx.rng() * nearest.length)] ?? foes[0];
  fx.frenzy -= 1;
  const dealt = ctx.strike(target, 3);
  const splash = Math.round(dealt * 0.5);
  if (splash > 0) {
    for (const foe of nearestFirst(target, ctx.enemies.filter((e) => e !== target && e.hp > 0 && gap(target, e) <= 2)).slice(0, 8)) {
      ctx.fixed(foe, splash);
    }
  }
  return true;
}

/**
 * 분노가 찬 짐승·산적의 액티브 스킬. 쓸 대상이 없으면 false(기본 행동으로 넘어가고 분노는 그대로).
 * inRange = 기본 공격 사거리 안 적(가까운 순).
 */
export function castPawnSkill(unit: Unit, s: PawnSkillDef, inRange: Unit[], ctx: PawnCastContext): boolean {
  const foes = ctx.enemies.filter((e) => e.hp > 0);
  const within = (r: number, from: Unit = unit) => nearestFirst(from, foes.filter((e) => gap(from, e) <= r));
  const first = inRange[0];
  const v = s.value ?? 0;
  switch (s.type) {
    case 301: {
      const ts = within(s.target ?? 1).slice(0, 20);
      if (ts.length === 0) return false;
      for (const t of ts) {
        ctx.fixed(t, Math.max(1, Math.round(t.hp * 0.15)));
        const fx = pfx(t);
        fx.healCut = 0.6;
        fx.healCutLeft = Math.max(fx.healCutLeft, 4);
      }
      return true;
    }
    case 302: {
      const ts = within(s.target ?? 5).sort((a, b) => b.hp - a.hp || a.id.localeCompare(b.id));
      if (ts.length === 0) return false;
      ctx.strike(ts[0], v || 2);
      return true;
    }
    case 303: {
      if (!first) return false;
      const extra = Math.round(first.hp * v);
      ctx.strike(first, 1);
      if (first.hp > 0 && extra > 0) ctx.fixed(first, extra);
      return true;
    }
    case 304: {
      if (!first) return false;
      const extra = Math.round(first.hpMax * v);
      ctx.strike(first, 1);
      if (first.hp > 0 && extra > 0) ctx.fixed(first, extra);
      if (first.hp > 0) ctx.stun(first);
      return true;
    }
    case 305: {
      if (!first) return false;
      ctx.strike(first, v || 1.2);
      if (first.hp > 0) {
        const fx = pfx(first);
        fx.bleed.push({ dmg: Math.max(1, Math.round(unit.atk * (s.params[0] ?? 0.5))), left: 3 });
        fx.healCut = 0.6;
        fx.healCutLeft = Math.max(fx.healCutLeft, 3);
      }
      return true;
    }
    case 306: {
      const ts = within(Math.max(s.target ?? 2, unit.attackRange));
      if (ts.length === 0) return false;
      ctx.strike(ts[0], v || 0.5, { ignoreShield: true });
      return true;
    }
    case 307: {
      if (!first) return false;
      const ts = [first, ...within(1, first).filter((e) => e !== first)].slice(0, 20);
      for (const t of ts) ctx.strike(t, v || 0.35);
      return true;
    }
    case 308: {
      if (inRange.length === 0) return false;
      const fx = pfx(unit);
      fx.bleed = [];
      fx.poison = [];
      fx.plague = 0;
      fx.healCutLeft = 0;
      unit.stunUntilRound = 0;
      unit.debuffAtkUntilRound = 0;
      fx.frenzy = 2;
      ctx.note();
      return true;
    }
    case 309: {
      if (!first) return false;
      const ts = [first, ...within(s.target ?? 2, first).filter((e) => e !== first)].slice(0, 8);
      for (const t of ts) {
        ctx.fixed(t, Math.max(1, Math.round(t.hpMax * v)));
        if (t.hp > 0) ctx.stun(t);
      }
      return true;
    }
    case 310: {
      const near = within(unit.attackRange);
      if (near.length === 0) return false;
      const nearest = near.filter((e) => gap(unit, e) === gap(unit, near[0]));
      const target = nearest[Math.floor(ctx.rng() * nearest.length)] ?? near[0];
      const ts = [target, ...within(2, target).filter((e) => e !== target)].slice(0, 9);
      const fx = pfx(unit);
      for (let i = 0; i < (s.target ?? 3); i += 1) {
        for (const t of ts) {
          if (t.hp <= 0) continue;
          ctx.strike(t, v * (1 + 0.05 * fx.scratchStacks));
        }
        fx.scratchStacks += 1;
      }
      return true;
    }
    case 311: {
      if (!first) return false;
      for (let i = 0; i < (s.target ?? 4) && first.hp > 0; i += 1) ctx.strike(first, v || 0.5);
      return true;
    }
    case 312: {
      if (inRange.length === 0) return false;
      const range = s.params[0] ?? 5;
      for (const ally of ctx.allies.filter((a) => a.hp > 0 && gap(unit, a) <= range)) {
        const fx = pfx(ally);
        fx.howlAtk = Number(s.descParams[0] ?? 3);
        fx.howlRed = v;
        fx.howlLeft = 3;
      }
      ctx.note();
      return true;
    }
    case 313: {
      const ts = within(s.target ?? 1);
      if (ts.length === 0) return false;
      for (const t of ts) ctx.strike(t, v || 0.75);
      return true;
    }
    case 314: {
      const ts = within(s.target ?? 3);
      if (ts.length === 0) return false;
      const t = ts[Math.floor(ctx.rng() * ts.length)];
      ctx.strike(t, v || 0.7);
      if (t.hp > 0) pfx(t).poison.push({ pct: s.params[0] ?? 0.1, left: 3 });
      return true;
    }
    case 315: {
      if (inRange.length === 0) return false;
      pfx(unit).ironLeft = 2;
      ctx.note();
      return true;
    }
    case 316: {
      const ts = within(1).slice(0, s.target ?? 8);
      if (ts.length === 0) return false;
      for (const t of ts) {
        ctx.strike(t, v || 0.75);
        if (t.hp > 0) ctx.stun(t);
      }
      return true;
    }
    default:
      return false;
  }
}
