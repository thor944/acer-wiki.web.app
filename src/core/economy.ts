/**
 * 경제 규모 배율(`territory.production.costScale`).
 *
 * 생산량을 작은 숫자(일반 영토 +1, 자원지 2~10, 건물 포함 최대 20~60/시간)로 쓰면서 경제가 굴러가도록,
 * 식량·목재·석재·철로 매기는 비용·보상·용량·유지비에 같은 배율을 곱한다. 동전·아이템은 그대로다.
 * 스펙 원본(위키에서 옮긴 값)은 건드리지 않고 읽는 곳에서 이 함수로 줄인다.
 */
import { specs } from '../spec';

export type EconCost = Record<string, number>;

/** 배율을 받는 자원 */
export const ECON_RESOURCES: readonly string[] = ['food', 'wood', 'stone', 'iron'];

export function costScale(): number {
  return specs.territory.production.costScale;
}

/** 양·비율(시간당 소비·보상·용량 등) — 반올림하지 않는다. */
export function econ(value: number): number {
  return value * costScale();
}

/** 정수로 쓰는 양(시작 자원·창고 용량·보상): 반올림. */
export function econInt(value: number): number {
  return Math.round(econ(value));
}

/** 비용: 배율을 받는 자원만 올림(0 보다 크면 최소 1). */
export function econCost(cost: EconCost): EconCost {
  const out: EconCost = {};
  for (const [key, value] of Object.entries(cost)) {
    out[key] = ECON_RESOURCES.includes(key) && value > 0 ? Math.max(1, Math.ceil(econ(value) - 1e-9)) : value;
  }
  return out;
}

/** 비용 한 가지(예: 점령 식량, 선물). */
export function econPrice(value: number): number {
  return value > 0 ? Math.max(1, Math.ceil(econ(value) - 1e-9)) : value;
}

/**
 * 건물 건설·업그레이드 시간(분, 소수 가능). 대표 요청(2026-12-26): 처음 짓기 10초 내외, 레벨이 오를수록 오래.
 * 초 = secondsBase × 목표 레벨^secondsLevelPow(management.json build), 단축 배율 `mul` 을 곱한 뒤 초 단위로 반올림(최소 1초).
 */
export function buildDurationMinutes(targetLevel: number, mul = 1): number {
  const rule = specs.management.build;
  const seconds = rule.secondsBase * Math.pow(Math.max(1, targetLevel), rule.secondsLevelPow);
  return Math.max(1, Math.round(seconds * mul)) / 60;
}

/** 지금 시각(분, 초 단위까지 소수로). 건설처럼 1분보다 짧은 일을 끝낼 때 쓴다. */
export function nowMinutes(state: { clockMinutes: number; subSeconds?: number }): number {
  return state.clockMinutes + (state.subSeconds ?? 0) / 60;
}

/** 분(소수 가능) → `10초` · `1분 30초` · `2시간 5분`. */
export function durationText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes * 60));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  if (m > 0) return s > 0 ? `${m}분 ${s}초` : `${m}분`;
  return `${s}초`;
}
