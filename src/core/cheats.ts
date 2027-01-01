import { specs } from '../spec';
import { completeHeals } from './hospital';
import { activeBuilds, completeBuilds, completeRecruits, completeTrainings, type ActionResult } from './management';
import { completePolicyResearch } from './policy-research';
import { completeHoldingBuilds, syncCastleLayout } from './territory';
import type { GameState } from './types';
import { holdOverCap, wheelOf } from './wheel';

/**
 * 게임 치트(설정 > 치트, 대표 지시 2027-01-01). 진행 확인용이라 비용·한도를 따지지 않는다.
 * 기존 상태 필드만 바꾸므로 세이브 형식은 그대로고, 바뀐 값은 평소처럼 저장된다.
 */

/** 한 번에 줄 수 있는 최대 수량 */
export const CHEAT_MAX_AMOUNT = 1_000_000;

/** 지급할 수 있는 자원·아이템 id(map.json resources 전부). */
export function cheatResources(): string[] {
  return specs.map.resources.map((r) => r.id);
}

function playing(state: GameState): ActionResult {
  return state.phase === 'playing' && !state.victory.result ? { ok: true, reason: null } : { ok: false, reason: '대전 중에만 쓸 수 있습니다' };
}

function note(state: GameState, text: string): ActionResult {
  state.log.push({ at: state.clockMinutes, text: `치트: ${text}`, kind: 'info' });
  return { ok: true, reason: null };
}

/** 자원 지급. 창고 한도를 넘겨도 쓰기 전까지 남는다. */
export function cheatGive(state: GameState, resource: string, amount: number): ActionResult {
  return cheatGiveMany(state, { [resource]: amount });
}

/** 자원마다 다른 수량을 한꺼번에 지급한다. 하나라도 잘못됐으면 아무것도 주지 않는다. */
export function cheatGiveMany(state: GameState, amounts: Readonly<Record<string, number>>): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const gives: { id: string; name: string; n: number }[] = [];
  for (const [id, amount] of Object.entries(amounts)) {
    const def = specs.map.resources.find((r) => r.id === id);
    if (!def) return { ok: false, reason: '알 수 없는 자원입니다' };
    const n = Math.floor(amount);
    if (!Number.isFinite(n) || n < 1 || n > CHEAT_MAX_AMOUNT) return { ok: false, reason: `수량은 1~${CHEAT_MAX_AMOUNT.toLocaleString('ko-KR')} 사이여야 합니다` };
    gives.push({ id, name: def.name, n });
  }
  if (gives.length === 0) return { ok: false, reason: '받을 개수를 적어 주세요' };
  const res = state.resources as unknown as Record<string, number>;
  for (const g of gives) res[g.id] = (res[g.id] ?? 0) + g.n;
  holdOverCap(state, gives.map((g) => g.id));
  return note(state, gives.map((g) => `${g.name} +${g.n}`).join(', '));
}

/** 진행 중인 건설(대기·외부 영토 포함)·모집·훈련·치료·정책 연구를 바로 끝낸다. 시간은 흐르지 않는다. */
export function cheatFinishAll(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const now = state.clockMinutes;
  let done = 0;
  // 본성 건설: 끝내면 대기 건설이 이어서 시작하므로 남지 않을 때까지 되풀이한다.
  for (let active = activeBuilds(state); active.length > 0; active = activeBuilds(state)) {
    for (const b of active) b.buildEndsAt = now;
    done += active.length;
    // 대기 건설이 시작한 것은 다음 바퀴에서 끝낸다.
    completeBuilds(state);
  }
  for (const holding of state.holdings) {
    for (const b of holding.buildings) {
      if (b.buildEndsAt === null) continue;
      b.buildEndsAt = now;
      done += 1;
    }
  }
  for (const order of [...state.recruits, ...(state.trainings ?? []), ...(state.hospital?.heals ?? [])]) {
    order.endsAt = now;
    done += 1;
  }
  for (const own of state.policyResearch ?? []) {
    if (own.researchingUntil === null) continue;
    own.researchingUntil = now;
    done += 1;
  }
  if (done === 0) return { ok: false, reason: '진행 중인 작업이 없습니다' };
  completeRecruits(state);
  completeTrainings(state);
  completeHeals(state);
  completePolicyResearch(state);
  completeHoldingBuilds(state);
  syncCastleLayout(state);
  return note(state, `진행 중인 작업 ${done}건 완료`);
}

/** 오늘 돌림판 횟수를 되돌린다(대기 중인 ×3 은 그대로). */
export function cheatResetWheel(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  state.wheel = { ...wheelOf(state), used: 0 };
  return note(state, '돌림판 횟수 초기화');
}

/** 군주 체력을 가득 채운다. */
export function cheatFillStamina(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  delete state.stamina;
  return note(state, '체력 가득');
}
