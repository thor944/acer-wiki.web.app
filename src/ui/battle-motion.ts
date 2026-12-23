/**
 * 전장 리플레이 모션 — 어떤 행동에 어떤 몸짓·효과를 붙일지 고르는 순수 함수(화면 좌표는 아레나 %).
 * 전투 수치·결과는 건드리지 않는다. battle-replay-view 가 이 값으로 CSS 클래스·변수를 건다.
 *
 * - 짐승 공격: 뒷발로 일어섰다가(몸을 세움) 앞으로 덮친다 → `lunge-beast`
 * - 병사 근접: 뒤로 살짝 물러섰다가 찌르고 돌아온다 → `lunge`
 * - 궁수·원거리: 화살을 꺼내 시위에 메기고 당기며 뒤로 움찔 → `shoot`, 놓으면 화살이 대상 쪽으로 곧게 난다.
 *   쏜 뒤에는 다음 화살을 다시 메긴다(장전). 적중 시각은 그대로다(날아가는 시간만 짧아진다).
 * - 투석(돌): 포물선으로 던진다 → `lob`
 * - 칸 이동: 다음 칸으로 깡충 걷는다 → `step`
 * - 버프(스킬·회복): 시전자 발밑에서 노란 반짝이, 대상에게 위로 솟는 빛줄기
 */
import type { ReplayEventKind, ReplayProjectile } from '../core/battle-replay';

export type ActorMotion = 'lunge' | 'lunge-beast' | 'shoot' | 'lob' | 'cast' | null;

/** 행동을 시작할 때 행동하는 부대 몸통에 거는 모션. */
export function actorMotion(kind: ReplayEventKind, beast: boolean, projectile: ReplayProjectile | null): ActorMotion {
  switch (kind) {
    case 'melee':
      return beast ? 'lunge-beast' : 'lunge';
    case 'ranged':
      return projectile === 'stone' ? 'lob' : 'shoot';
    case 'skill':
      if (projectile) return projectile === 'stone' ? 'lob' : 'shoot';
      return beast ? 'lunge-beast' : 'lunge';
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
