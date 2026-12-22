import { governanceOf } from '../src/core/governance';
import { effectivePolicyLevel, grantPolicyTokens } from '../src/core/management';
import type { GameState } from '../src/core/types';

/** 테스트용: 정책을 내정 빈 칸에 바로 반포한다(후보 추첨·거점 레벨 무시). 반포 보상(무료 토큰)도 준다. */
export function givePolicy(state: GameState, policyId: string): void {
  const g = governanceOf(state);
  if (g.slots.includes(policyId)) return;
  const slot = g.slots.indexOf(null);
  if (slot < 0) throw new Error('빈 내정 칸이 없습니다');
  const before = effectivePolicyLevel(state, policyId);
  g.slots[slot] = policyId;
  grantPolicyTokens(state, policyId, before, effectivePolicyLevel(state, policyId));
}
