import { specs } from '../spec';

/**
 * 대전 속도(설계값). AI 성장·유적 성장·침공 주기는 "한 계절"을 기준으로 맞춘 값이라,
 * 계절 길이(`calendar.minutesPerSeason`)가 기준(`calendar.paceBaseMinutesPerSeason`)보다 길면 그만큼 느리게 흐른다.
 * 예: 기준 120분 · 계절 2일(2880분) → 0.0417(1/24). 플레이어 쪽(생산·건설·행군)은 실제 시간 그대로다.
 */
export function matchPace(): number {
  const c = specs.victory.calendar;
  return (c.paceBaseMinutesPerSeason ?? c.minutesPerSeason) / c.minutesPerSeason;
}

/** 실제로 흐른 분 → AI 쪽에서 흐른 분(대전 속도 반영). */
export function aiElapsed(minutes: number): number {
  return minutes * matchPace();
}

/** AI 쪽 주기(분) → 실제 게임 시계 분. */
export function aiInterval(minutes: number): number {
  return minutes / matchPace();
}
