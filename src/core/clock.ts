import { activeBuilds, queuedBuilds } from './management';
import { delegationRunning } from './delegation';
import { marchingJoints } from './joint-attack';
import type { GameState } from './types';

/**
 * 실시간 시계가 흘러야 하는가(대표님 버그 제보 2027-01-01).
 * 예전에는 행군이 있을 때만 흘러서, 모집·건설만 걸어 두면 남은 시간이 줄지 않았다.
 * 이제 기다리는 일(행군·군대 위탁·건설·모집·훈련·치료·연구)이 하나라도 있으면 흐르고, 모두 끝나면 멈춘다.
 */

/** 기다리면 끝나는 내 작업 수(행군 제외). */
export function pendingJobs(state: GameState): number {
  return (
    activeBuilds(state).length +
    queuedBuilds(state).length +
    (state.holdings ?? []).reduce((n, h) => n + h.buildings.filter((b) => b.buildEndsAt !== null).length, 0) +
    (state.victory?.ruins ?? []).filter((r) => r.owner === state.playerId && r.buildEndsAt !== null).length +
    (state.recruits ?? []).length +
    (state.trainings ?? []).length +
    (state.hospital?.heals ?? []).length +
    (state.policyResearch ?? []).filter((p) => p.researchingUntil !== null).length
  );
}

export function clockRuns(state: GameState): boolean {
  return state.phase === 'playing' && !state.victory.result && (state.marches.length > 0 || delegationRunning(state) || marchingJoints(state).length > 0 || pendingJobs(state) > 0);
}

/** 작업이 끝나거나 대기 건설이 시작되면 바뀌는 표시. 화면은 이것이 바뀔 때만 통째로 다시 그린다. */
export function jobMark(state: GameState): string {
  return `${pendingJobs(state)}|${activeBuilds(state).map((b) => `${b.id}${b.level}`).join()}`;
}
