/**
 * 전장 리플레이 모션 — 어떤 행동에 어떤 몸짓·효과를 붙일지 고르는 순수 함수(화면 좌표는 아레나 %).
 * 전투 수치·결과는 건드리지 않는다. battle-replay-view 가 이 값으로 CSS 클래스·변수를 건다.
 *
 * 병종(병사 26종 + 짐승)마다 공격 몸짓(`motion`)과 맞는 쪽 효과(`impact`)를 따로 고른다(attackStyleOf).
 * - 창(장창·긴 창·창과 방패): 물러섰다 곧게 찌르기 → `lunge` + 곧은 찌르기 줄기
 * - 쌍창: 두 번 연달아 찌르기 → `lunge-double`
 * - 장과·맥도·장검·검과 방패: 크게 젖혔다 휘두르기 → `swing` + 넓은 초승달
 * - 도끼와 방패: 머리 위로 들었다 내려찍기 → `chop`, 망치와 방패: 내려찍기 + 충격 별 → `chop`/`smash`
 * - 칼과 방패: 방패로 밀며 베기, 무거운 방패: 방패로 들이받기 → `shove`
 * - 기병(검·창·대도·도끼·중기병): 말 타고 깡충깡충 멀리 돌진 → `charge` (+ 먼지)
 * - 기병 활: 말 위에서 출렁이며 쏘기 → `shoot-horse`
 * - 활(장궁·독궁·사냥꾼·화궁): 화살 메기고 당겨 쏘기 → `shoot` (+ 장전)
 * - 쇠뇌·강화 쇠뇌: 살을 홈에 밀어 넣고 쏜 뒤 반동·감기 → `crank`
 * - 쇠뇌차: 크게 뒤로 밀리는 반동 → `recoil`, 투석차: 웅크렸다 던지기 → `lob`
 * - 짐승: 뒷발로 일어섰다 덮치기 → `lunge-beast` + 세 줄 발톱 자국
 * - 칸 이동: 다음 칸으로 깡충 걷는다 → `step`
 * - 버프(스킬·회복): 시전자 발밑에서 노란 반짝이, 대상에게 위로 솟는 빛줄기
 */
import type { ReplayEventKind, ReplayProjectile } from '../core/battle-replay';

export type BodyMotion =
  | 'lunge'
  | 'lunge-double'
  | 'swing'
  | 'chop'
  | 'shove'
  | 'charge'
  | 'lunge-beast'
  | 'shoot'
  | 'shoot-horse'
  | 'crank'
  | 'recoil'
  | 'lob';
export type ActorMotion = BodyMotion | 'cast' | null;
/** 근접 적중 때 대상 위에 그리는 효과 */
export type ImpactMark = 'thrust' | 'double' | 'cleave' | 'smash' | 'shove' | 'claw';

export interface AttackStyle {
  /** 근접(또는 투사체 없는 스킬) 몸짓 */
  melee: BodyMotion;
  /** 원거리 몸짓(투사체가 있을 때) */
  ranged: BodyMotion;
  impact: ImpactMark;
  /** 돌진 거리(대상까지 거리 비율) */
  reach: number;
  /** 돌진할 때 발밑 먼지 */
  dust: boolean;
}

const style = (melee: BodyMotion, impact: ImpactMark, extra: Partial<AttackStyle> = {}): AttackStyle => ({
  melee,
  ranged: 'shoot',
  impact,
  reach: 0.45,
  dust: false,
  ...extra,
});

/** 병사 26종 각각의 공격 모양(soldiers.json id). 없는 id 는 병과(classId)로 정한다. */
export const SOLDIER_ATTACK_STYLES: Readonly<Record<string, AttackStyle>> = {
  // 창 병과
  long_spear: style('lunge', 'thrust'),
  long_pike: style('lunge', 'thrust', { reach: 0.5 }),
  ji_halberd: style('swing', 'cleave'),
  mo_dao: style('swing', 'cleave'),
  long_sword: style('swing', 'cleave'),
  twin_spear: style('lunge-double', 'double'),
  // 방패 병과
  sword_shield: style('shove', 'cleave', { reach: 0.4 }),
  heavy_shield: style('shove', 'shove', { reach: 0.4, dust: true }),
  spear_shield: style('lunge', 'thrust'),
  mace_shield: style('chop', 'smash', { reach: 0.4 }),
  greatsword_shield: style('swing', 'cleave'),
  axe_shield: style('chop', 'cleave', { reach: 0.4 }),
  // 활 병과
  longbow: style('lunge', 'thrust', { ranged: 'shoot' }),
  crossbow: style('lunge', 'thrust', { ranged: 'crank' }),
  poison_bow: style('lunge', 'thrust', { ranged: 'shoot' }),
  hunter: style('lunge', 'thrust', { ranged: 'shoot' }),
  heavy_crossbow: style('lunge', 'thrust', { ranged: 'crank' }),
  fire_bow: style('lunge', 'thrust', { ranged: 'shoot' }),
  // 기병
  cavalry_sword: style('charge', 'cleave', { reach: 0.75, dust: true }),
  cavalry_spear: style('charge', 'thrust', { reach: 0.75, dust: true }),
  cavalry_saber: style('charge', 'cleave', { reach: 0.75, dust: true }),
  heavy_cavalry: style('charge', 'smash', { reach: 0.75, dust: true }),
  cavalry_bow: style('charge', 'cleave', { ranged: 'shoot-horse', reach: 0.75, dust: true }),
  cavalry_axe: style('charge', 'smash', { reach: 0.75, dust: true }),
  // 공성
  catapult: style('shove', 'smash', { ranged: 'lob' }),
  ballista_cart: style('shove', 'smash', { ranged: 'recoil' }),
};

const CLASS_ATTACK_STYLES: Readonly<Record<string, AttackStyle>> = {
  spear: SOLDIER_ATTACK_STYLES.long_spear,
  shield: SOLDIER_ATTACK_STYLES.sword_shield,
  bow: SOLDIER_ATTACK_STYLES.longbow,
  cavalry: SOLDIER_ATTACK_STYLES.cavalry_sword,
  siege: SOLDIER_ATTACK_STYLES.catapult,
};

const BEAST_STYLE: AttackStyle = style('lunge-beast', 'claw', { reach: 0.45 });

/** 병사 id·병과 → 공격 모양. 짐승(또는 모르는 병과)은 일어서 덮치기·발톱 / 일반 찌르기. */
export function attackStyleOf(soldierId: string, classId: string | undefined, beast: boolean): AttackStyle {
  if (beast) return BEAST_STYLE;
  return SOLDIER_ATTACK_STYLES[soldierId] ?? (classId ? CLASS_ATTACK_STYLES[classId] : undefined) ?? SOLDIER_ATTACK_STYLES.long_spear;
}

/**
 * 행동을 시작할 때 행동하는 부대 몸통에 거는 모션.
 * `style` 이 없으면 기본값(짐승 덮치기·찌르기·활 쏘기·투석)을 쓴다.
 */
export function actorMotion(kind: ReplayEventKind, beast: boolean, projectile: ReplayProjectile | null, style?: AttackStyle): ActorMotion {
  const s = style ?? (beast ? BEAST_STYLE : undefined);
  const melee = (): BodyMotion => s?.melee ?? (beast ? 'lunge-beast' : 'lunge');
  const ranged = (): BodyMotion => {
    if (projectile === 'stone') return 'lob';
    const r = s?.ranged;
    return r && r !== 'lob' ? r : 'shoot';
  };
  switch (kind) {
    case 'melee':
      return melee();
    case 'ranged':
      return ranged();
    case 'skill':
      return projectile ? ranged() : melee();
    case 'heal':
      return 'cast';
    default:
      return null;
  }
}

/** 투사체가 포물선으로 나는가(돌만). 화살·쇠뇌·불화살·독화살은 곧게 난다. */
export function shotArcs(projectile: ReplayProjectile): boolean {
  return projectile === 'stone';
}

/** a → b 방향 각도(도, 화면 기준: 0 = 오른쪽, 90 = 아래). 정수로 반올림. */
export function shotAngle(a: { x: number; y: number }, b: { x: number; y: number }): number {
  if (a.x === b.x && a.y === b.y) return 0;
  return Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
}

/**
 * 돌진 거리(몸통 상자 폭 대비 %). 대상 쪽으로 `reach` 비율만큼 다가간다.
 * `back` 은 준비 동작에서 반대쪽으로 물러서는 거리(돌진의 비율).
 */
export function lungeOffset(
  a: { x: number; y: number },
  b: { x: number; y: number },
  boxPct: number,
  reach = 0.45,
  back = 0.18,
): { x: number; y: number; backX: number; backY: number } {
  const round = (v: number) => Math.round(v * 10) / 10 || 0;
  if (boxPct <= 0) return { x: 0, y: 0, backX: 0, backY: 0 };
  const x = ((b.x - a.x) * reach * 100) / boxPct;
  const y = ((b.y - a.y) * reach * 100) / boxPct;
  return { x: round(x), y: round(y), backX: round(-x * back), backY: round(-y * back) };
}

/** 이 이벤트 시작에 대상에게 버프 빛줄기를 띄우는가(스킬 = 시전자 자신, 회복 = 대상). */
export function buffTone(kind: ReplayEventKind): 'gold' | 'heal' | null {
  if (kind === 'skill') return 'gold';
  if (kind === 'heal') return 'heal';
  return null;
}

/** 빛줄기 위치(몸통 상자 기준 %)와 지연(ms) — 결정적으로 흩어 놓는다. */
export function buffRays(count = 6): { x: number; delay: number; h: number }[] {
  const out: { x: number; delay: number; h: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    // 가운데부터 좌우로 번갈아 퍼지게(20%~80%)
    const step = Math.ceil(i / 2) * (60 / Math.max(1, count - 1));
    const x = 50 + (i % 2 === 0 ? step : -step);
    out.push({ x: Math.round(Math.max(18, Math.min(82, x))), delay: ((i * 7) % count) * 70, h: 34 + ((i * 13) % 4) * 8 });
  }
  return out;
}

/** 장전(화살 메기기·당기기)을 보여 주는 투사체 — 곧게 나는 화살·불화살·독화살·쇠뇌살. 돌은 없다. */
export function nocks(projectile: ReplayProjectile | null): boolean {
  return projectile !== null && !shotArcs(projectile);
}

/** 장전 비율: 적중까지 시간 중 이만큼은 메기고 당기고, 나머지는 날아간다. */
export const NOCK_DRAW_SHARE = 0.55;
/** 장전 모션 전체 중 시위를 놓는 지점(0~1). CSS `motion-nock` 의 45% 와 같다. */
export const NOCK_RELEASE_AT = 0.45;

/**
 * 장전 타이밍(1× ms). `impactMs` = 행동 시작 → 적중(기존 값 그대로).
 * - launch: 시위를 놓고 화살이 떠나는 시각
 * - total: 장전 모션 전체 길이(놓은 뒤 다음 화살을 다시 메기는 데까지)
 */
export function nockTiming(impactMs: number): { launch: number; total: number } {
  const safe = Math.max(0, impactMs);
  const launch = Math.round(safe * NOCK_DRAW_SHARE);
  return { launch, total: Math.round(launch / NOCK_RELEASE_AT) };
}
