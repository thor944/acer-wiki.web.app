import { SEASON_ORDER, seasonTheme } from './defs';
import type { SeasonId, Skin, WeatherId } from '../types';

/**
 * 게임 시계 → 계절·날씨.
 *
 * 규칙(설계값, 표현 계층 전용)
 * - M5 대전 달력(`specs.victory.calendar`)과 같게 한 계절 = 2일(1440분 × 2) → 1년(한 대전) = 8일.
 *   UI 는 대전 시작 시각(`victory.startedAt`)을 뺀 경과 시간을 넘겨 화면의 계절과 승패 판정 계절을 맞춘다.
 * - 날씨는 30분 슬롯마다 시드·슬롯 해시로 정해진다. 같은 세이브를 다시 열면 같은 날씨가 나온다.
 * - 계절·날씨는 표시 계층에만 쓰인다. 게임 규칙(수치·승패)은 여기 값을 읽지 않는다.
 */

export interface SeasonClockConfig {
  minutesPerDay: number;
  daysPerSeason: number;
}

export const DEFAULT_SEASON_CLOCK: SeasonClockConfig = { minutesPerDay: 1440, daysPerSeason: 2 };

export interface SeasonState {
  id: SeasonId;
  /** 0(봄) ~ 3(겨울) */
  index: number;
  /** 1부터 */
  year: number;
  /** 이 계절의 몇 번째 날인지(1부터) */
  dayInSeason: number;
  /** 계절 진행도 0~1 */
  progress: number;
  startsAtMinute: number;
  endsAtMinute: number;
}

function seasonLength(cfg: SeasonClockConfig): number {
  return Math.max(1, cfg.daysPerSeason * cfg.minutesPerDay);
}

export function seasonAt(clockMinutes: number, cfg: SeasonClockConfig = DEFAULT_SEASON_CLOCK): SeasonState {
  const length = seasonLength(cfg);
  const minutes = Math.max(0, Math.floor(clockMinutes));
  const absolute = Math.floor(minutes / length);
  const index = absolute % SEASON_ORDER.length;
  const year = Math.floor(absolute / SEASON_ORDER.length) + 1;
  const offset = minutes % length;
  return {
    id: SEASON_ORDER[index],
    index,
    year,
    dayInSeason: Math.floor(offset / cfg.minutesPerDay) + 1,
    progress: offset / length,
    startsAtMinute: absolute * length,
    endsAtMinute: (absolute + 1) * length,
  };
}

/** HUD 4칸 게이지: 지난 계절 1, 현재 계절은 진행도, 다음 계절 0. */
export function seasonGauge(state: SeasonState): number[] {
  return SEASON_ORDER.map((_, i) => {
    if (i < state.index) return 1;
    if (i === state.index) return Math.min(1, Math.max(0, state.progress));
    return 0;
  });
}

export function nextSeason(season: SeasonId): SeasonId {
  const i = SEASON_ORDER.indexOf(season);
  return SEASON_ORDER[(i + 1) % SEASON_ORDER.length];
}

export interface WeatherConfig extends SeasonClockConfig {
  slotMinutes: number;
}

export const DEFAULT_WEATHER_CONFIG: WeatherConfig = { ...DEFAULT_SEASON_CLOCK, slotMinutes: 30 };

export interface WeatherState {
  id: WeatherId;
  /** 이 날씨가 정해진 슬롯 번호 */
  slot: number;
  /** 다음 날씨로 바뀌기까지 남은 분 */
  minutesUntilChange: number;
}

/** 시드·슬롯 해시 → 0~1. 같은 세이브는 같은 날씨를 본다. */
export function weatherRoll(seed: number, slot: number): number {
  let h = (seed >>> 0) ^ Math.imul(slot + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 한 계절에 나올 수 있는 날씨 목록. clear 를 두 번 넣어 맑은 날 비중을 높인다. */
export function weatherCandidates(skin: Skin, season: SeasonId): WeatherId[] {
  const themed = seasonTheme(skin, season).weather;
  return ['clear', 'clear', ...themed];
}

export function weatherAt(
  seed: number,
  clockMinutes: number,
  skin: Skin,
  cfg: WeatherConfig = DEFAULT_WEATHER_CONFIG,
): WeatherState {
  const slotMinutes = Math.max(1, cfg.slotMinutes);
  const minutes = Math.max(0, Math.floor(clockMinutes));
  const slot = Math.floor(minutes / slotMinutes);
  const season = seasonAt(minutes, cfg);
  const candidates = weatherCandidates(skin, season.id);
  const pick = Math.floor(weatherRoll(seed, slot) * candidates.length);
  return {
    id: candidates[Math.min(candidates.length - 1, Math.max(0, pick))],
    slot,
    minutesUntilChange: slotMinutes - (minutes % slotMinutes),
  };
}

export function fmtUntilChange(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}시간 ${m}분 후` : `${m}분 후`;
}
