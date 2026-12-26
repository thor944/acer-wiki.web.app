import { describe, expect, it } from 'vitest';
import { policyEffect, specs } from '../src/spec';
import { advanceTime, autoStart, createGame } from '../src/core/game';
import { governanceOf } from '../src/core/governance';
import { effectivePolicyLevel, grantPolicyTokens, policyValueByKind } from '../src/core/management';
import { grantPolicyImmediate } from '../src/core/policy-extras';
import { outpostLimit } from '../src/core/territory';
import { quoteTrade } from '../src/core/market';
import type { GameState } from '../src/core/types';

/** 원작 동일화 정책 ③-1: 꺼져 있던 정책 9종 연결(acer-wiki 정책 도감 수치). */
function started(seed = 31): GameState {
  return autoStart(createGame('normal', seed));
}
function proclaim(state: GameState, policyId: string): void {
  const g = governanceOf(state);
  const slot = g.slots.indexOf(null);
  if (slot < 0) throw new Error('빈 칸 없음');
  const before = effectivePolicyLevel(state, policyId);
  g.slots[slot] = policyId;
  grantPolicyTokens(state, policyId, before, effectivePolicyLevel(state, policyId));
  grantPolicyImmediate(state, policyId, before);
}
const id = (name: string) => specs.policies.policies.find((p) => p.name === name)!.id;

describe('정책 ③-1', () => {
  it('더 이상 꺼진(inert) 정책이 아니다', () => {
    for (const name of ['급속 행군', '긴급 지원', '벌목 달인', '장인 정신', '환상 할인', '어부지리', '하늘의 은총', '일타쌍피', '튼튼한 기틀']) {
      expect(policyEffect(id(name))?.kind).not.toBe('inert');
    }
  });

  it('장인 정신: 초소(요새) 상한 +2', () => {
    const state = started();
    const base = outpostLimit(state);
    proclaim(state, id('장인 정신'));
    expect(outpostLimit(state)).toBe(base + 2);
  });

  it('급속 행군: 행군 시간 정책 값이 잡힌다(-10%)', () => {
    const state = started();
    proclaim(state, id('급속 행군'));
    expect(policyValueByKind(state, 'marchTimePct')).toBe(10);
  });

  it('환상 할인: 수수료가 30% 비율로 줄고 하루 거래량이 1레벨분 늘어난다', () => {
    const base = quoteTrade({ level: 1, giveItem: 'food', giveAmount: 1000, wantItem: 'wood' });
    const cheap = quoteTrade({ level: 1, giveItem: 'food', giveAmount: 1000, wantItem: 'wood', feeDiscountPct: 30 });
    expect(cheap.feePct).toBeCloseTo(base.feePct * 0.7, 5);
    expect(cheap.receive).toBeGreaterThan(base.receive);
  });

  it('일타쌍피·튼튼한 기틀: 반포 즉시 3개, 계절이 바뀔 때마다 3개', () => {
    const state = started();
    const s0 = state.resources.scroll;
    const f0 = state.resources.fixer;
    proclaim(state, id('일타쌍피'));
    proclaim(state, id('튼튼한 기틀'));
    expect(state.resources.scroll).toBe(s0 + 3);
    expect(state.resources.fixer).toBe(f0 + 3);
    const len = specs.victory.calendar.minutesPerSeason;
    advanceTime(state, len - (state.clockMinutes % len) + 1);
    expect(state.resources.scroll).toBeGreaterThanOrEqual(s0 + 6);
    expect(state.resources.fixer).toBeGreaterThanOrEqual(f0 + 6);
  });

  it('하늘의 은총: 둔전 보물상자 정책 값', () => {
    const state = started();
    proclaim(state, id('하늘의 은총'));
    expect(policyValueByKind(state, 'garrisonChestFlat')).toBe(1);
  });
});
