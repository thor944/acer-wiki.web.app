import { specs } from '../spec';
import type { WheelSlotSpec } from '../spec/types';
import { hashSeed, mulberry32, pick } from './rng';
import { storageCapFor } from './management';
import { addChestRewards, rewardText } from './treasure';
import type { BattleRewards, GameState, WheelState } from './types';

/**
 * 랜덤 돌림판(wheel.json, 대표 요청 2027-01-01).
 *
 * - 9칸: ×3 다음 보상 1 · 자원 3 · 희귀자원 4 · 랜덤보상 1. 칸 확률은 모두 같다.
 * - 자원 칸은 식량·목재·석재를 칸 수량만큼 각각 준다. 수량은 게임 날짜마다 늘고 max 에서 멈춘다.
 * - 하루(게임 날짜) spinsPerDay 회. ×3 칸도 1회를 쓴다.
 * - ×3 은 다음에 나온 보상 하나에 곱한다. 겹치지 않고, 쓰기 전에는 날이 바뀌어도 남는다.
 * - 결과는 시드·날짜·회차로 정해져, 저장을 되돌려 다시 돌려도 같다.
 * - 보상은 창고 한도를 넘어도 모두 받고, 쓰기 전까지 남는다(held). 넘긴 동안 생산은 쌓이지 않는다.
 */
const W = () => specs.wheel;

export function wheelSlots(): WheelSlotSpec[] {
  return W().slots;
}

/** 게임 며칠째인가(첫날 1). */
export function wheelDay(clockMinutes: number): number {
  return Math.floor(Math.max(0, clockMinutes) / specs.diplomacy.game.dayMinutes) + 1;
}

/** 그날 이 칸의 수량(×3 을 곱하기 전). 수량이 없는 칸은 0. */
export function wheelSlotAmount(slot: WheelSlotSpec, day: number): number {
  const raw = (slot.start ?? 0) + (slot.perDay ?? 0) * (Math.max(1, day) - 1);
  return Math.min(slot.max ?? Infinity, Math.floor(raw + 1e-9));
}

/** 자원·희귀자원 칸의 보상. ×3·랜덤 칸은 빈 묶음. */
export function wheelSlotRewards(slot: WheelSlotSpec, day: number, multiplier = 1): BattleRewards {
  const amount = wheelSlotAmount(slot, day) * multiplier;
  const keys = slot.kind === 'resource' ? W().resources : slot.kind === 'rare' && slot.item ? [slot.item] : [];
  return Object.fromEntries(keys.map((k) => [k, amount])) as BattleRewards;
}

/** 오늘 장부(읽기 전용). 날이 바뀌었으면 횟수만 0 으로 본다. */
export function wheelOf(state: GameState): WheelState {
  const day = wheelDay(state.clockMinutes);
  const saved = state.wheel;
  return { day, used: saved?.day === day ? saved.used : 0, boosted: saved?.boosted ?? false, ...(saved?.held ? { held: saved.held } : {}) };
}

export function wheelSpinsLeft(state: GameState): number {
  return Math.max(0, W().spinsPerDay - wheelOf(state).used);
}

export function canSpinWheel(state: GameState): { ok: boolean; reason: string | null } {
  if (state.phase !== 'playing' || state.victory.result) return { ok: false, reason: '대전 중에만 돌릴 수 있습니다' };
  if (wheelSpinsLeft(state) <= 0) return { ok: false, reason: '오늘은 모두 돌렸습니다. 게임 날짜가 바뀌면 다시 돌릴 수 있습니다' };
  return { ok: true, reason: null };
}

/** 창고 한도가 있는 자원 */
const STORED = ['food', 'wood', 'stone', 'iron'];

/**
 * 시간이 흐를 때 쓸 저장 한도: 돌림판으로 한도를 넘긴 자원은 지금 가진 만큼까지 지킨다.
 * 쓴 만큼 지키는 양도 줄고, 한도 아래로 내려오면 평소 규칙으로 돌아간다.
 */
export function wheelStorageCap(state: GameState, resource: string, cap: number): number {
  const held = state.wheel?.held;
  if (held?.[resource] === undefined) return cap;
  const have = (state.resources as unknown as Record<string, number>)[resource] ?? 0;
  const left = Math.min(held[resource], have);
  if (left > cap) {
    held[resource] = left;
    return left;
  }
  delete held[resource];
  return cap;
}

/** 창고 한도를 넘긴 자원을 지금 가진 만큼 지키게 표시한다(돌림판 보상·치트 지급). */
export function holdOverCap(state: GameState, resources: readonly string[]): void {
  for (const key of resources) {
    if (!STORED.includes(key)) continue;
    const have = (state.resources as unknown as Record<string, number>)[key];
    if (have <= storageCapFor(state, key)) continue;
    const wheel = (state.wheel = wheelOf(state));
    wheel.held = { ...wheel.held, [key]: have };
  }
}

export interface WheelResult {
  /** 멈춘 칸(0~8) */
  slot: number;
  /** 보상을 준 칸(랜덤보상이면 뽑힌 칸, ×3 칸이면 null) */
  rewardSlot: number | null;
  /** 이번 보상에 곱한 배수 */
  multiplier: number;
  rewards: BattleRewards;
}

/** 한 번 돌리고 보상을 바로 더한다. 못 돌리면 null. */
export function spinWheel(state: GameState): WheelResult | null {
  if (!canSpinWheel(state).ok) return null;
  const { day, used, boosted, held } = wheelOf(state);
  const keep = held ? { held } : {};
  const slots = wheelSlots();
  const rng = mulberry32(hashSeed(`wheel:${state.seed}:${day}:${used}`));
  const slot = Math.floor(rng() * slots.length);
  const landed = slots[slot];

  if (landed.kind === 'multiplier') {
    state.wheel = { day, used: used + 1, boosted: true, ...keep };
    state.log.push({ at: state.clockMinutes, text: `돌림판: 다음 보상 ×${W().multiplier}`, kind: 'info' });
    return { slot, rewardSlot: null, multiplier: 1, rewards: {} };
  }

  const payable = slots.map((_, i) => i).filter((i) => slots[i].kind === 'resource' || slots[i].kind === 'rare');
  const rewardSlot = landed.kind === 'random' ? pick(rng, payable) : slot;
  const multiplier = boosted ? W().multiplier : 1;
  const rewards = wheelSlotRewards(slots[rewardSlot], day, multiplier);
  addChestRewards(state, rewards);
  state.wheel = { day, used: used + 1, boosted: false, ...keep };
  holdOverCap(state, Object.keys(rewards));
  state.log.push({ at: state.clockMinutes, text: `돌림판${multiplier > 1 ? ` ×${multiplier}` : ''}: ${rewardText(rewards)}`, kind: 'info' });
  return { slot, rewardSlot, multiplier, rewards };
}

/** 세이브에서 읽은 값 정리. 예전 세이브(없음)는 그대로 없음. */
export function normalizeWheel(raw: unknown): WheelState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Partial<WheelState>;
  if (!Number.isInteger(src.day) || !Number.isInteger(src.used)) return undefined;
  const held = Object.fromEntries(Object.entries(src.held ?? {}).filter(([k, v]) => STORED.includes(k) && Number.isFinite(v)));
  return { day: src.day as number, used: Math.max(0, src.used as number), boosted: src.boosted === true, ...(Object.keys(held).length > 0 ? { held } : {}) };
}
