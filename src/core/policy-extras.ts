import { policyEffect, specs } from '../spec';
import { policyDef, policyValueByKind } from './management';
import { hashSeed, mulberry32 } from './rng';
import { ensureDraft } from './draft';
import { holdingLevel } from './territory';
import type { GameState } from './types';

/**
 * 원작 동일화 정책 ③-1(2026-12-26, acer-wiki 정책 도감 수치): 시간이 흐르며 주는 정책 보상.
 * - 일타쌍피(policy_039)·튼튼한 기틀(policy_040): 반포 즉시 3개, 계절이 바뀔 때마다 [3/6/9]개(두루마리·고정기)
 * - 벌목 달인(policy_021): 벌목장마다 1시간에 [10/20/30]% 확률로 경험치 두루마리 1개
 * - 어부지리(policy_030): 대전에서 세력 거점 10곳이 무너지면(멸망 10) 두루마리 또는 고정기 [10/20/30]개(대전마다 한 번)
 */

export interface PolicyExtrasState {
  /** 마지막으로 계절 보상을 준 계절 번호(절대) */
  season: number;
  /** 벌목 달인 판정을 마친 시각(시간 단위, 절대) */
  lumberHour: number;
  /** 어부지리 보상을 받았는가 */
  fallRewarded: boolean;
}

const FALLS_NEEDED = 10;
const IMMEDIATE = 3;

/** 시계를 옮기기 전에 불러 기준 시각을 잡는다(처음 한 번). */
export function primePolicyExtras(state: GameState): void {
  extrasOf(state);
}

function extrasOf(state: GameState): PolicyExtrasState {
  const s = state as GameState & { policyExtras?: PolicyExtrasState };
  if (!s.policyExtras) {
    const season = Math.floor(state.clockMinutes / specs.victory.calendar.minutesPerSeason);
    s.policyExtras = { season, lumberHour: Math.floor(state.clockMinutes / 60), fallRewarded: false };
  }
  return s.policyExtras;
}

/** 반포·연구로 정책을 처음 얻을 때 즉시 보상(일타쌍피·튼튼한 기틀 각 3개). */
export function grantPolicyImmediate(state: GameState, policyId: string, fromLevel: number): void {
  if (fromLevel > 0) return;
  const kind = policyEffect(policyId)?.kind;
  if (kind === 'siegeUnlock') {
    // 공성악지: 반포 즉시 투석차 해제
    const draft = ensureDraft(state);
    if (!draft.unlocked.includes('catapult')) draft.unlocked.push('catapult');
    state.log.push({ at: state.clockMinutes, text: `${policyDef(policyId)?.name ?? policyId}: 투석차 해제.`, kind: 'info' });
    return;
  }
  const item = kind === 'seasonScroll' ? 'scroll' : kind === 'seasonFixer' ? 'fixer' : null;
  if (!item) return;
  state.resources[item] = (state.resources[item] ?? 0) + IMMEDIATE;
  state.log.push({ at: state.clockMinutes, text: `${policyDef(policyId)?.name ?? policyId}: ${item === 'scroll' ? '경험치 두루마리' : '고정기'} +${IMMEDIATE}.`, kind: 'info' });
}


/** 시간 경과(to = 새 시각) 동안의 정책 보상. advanceTime 이 시계를 옮긴 뒤 부른다. */
export function policyExtrasTick(state: GameState): void {
  if (state.phase !== 'playing') return;
  const x = extrasOf(state);
  const len = specs.victory.calendar.minutesPerSeason;
  const season = Math.floor(state.clockMinutes / len);
  if (season > x.season) {
    const turns = season - x.season;
    x.season = season;
    for (const [kind, item, label] of [['seasonScroll', 'scroll', '경험치 두루마리'], ['seasonFixer', 'fixer', '고정기']] as const) {
      const per = policyValueByKind(state, kind);
      if (per > 0) {
        state.resources[item] = (state.resources[item] ?? 0) + per * turns;
        state.log.push({ at: state.clockMinutes, text: `계절이 바뀌어 ${label} +${per * turns}.`, kind: 'info' });
      }
    }
  }
  const hour = Math.floor(state.clockMinutes / 60);
  if (hour > x.lumberHour) {
    const chance = policyValueByKind(state, 'lumberScrollChance');
    const mills = chance > 0 ? state.holdings.filter((h) => state.tiles[h.index]?.owner === state.playerId && holdingLevel(h, 'lumberMill') > 0) : [];
    let got = 0;
    for (let h = x.lumberHour + 1; h <= hour && mills.length > 0; h += 1) {
      for (const mill of mills) {
        const rng = mulberry32(hashSeed(`lumber-scroll:${state.seed}:${mill.index}:${h}`));
        if (rng() * 100 < chance) got += 1;
      }
    }
    x.lumberHour = hour;
    if (got > 0) {
      state.resources.scroll = (state.resources.scroll ?? 0) + got;
      state.log.push({ at: state.clockMinutes, text: `벌목 달인: 경험치 두루마리 +${got}.`, kind: 'info' });
    }
  }
  if (!x.fallRewarded) {
    const amount = policyValueByKind(state, 'capitalFallReward');
    const fallen = state.factions.filter((f) => f.eliminatedAt !== undefined && f.eliminatedAt !== null).length;
    if (amount > 0 && fallen >= FALLS_NEEDED) {
      x.fallRewarded = true;
      // 두루마리 또는 고정기: 대전 시드로 하나를 고른다.
      const item = mulberry32(hashSeed(`fall-reward:${state.seed}`))() < 0.5 ? 'scroll' : 'fixer';
      state.resources[item] = (state.resources[item] ?? 0) + amount;
      state.log.push({ at: state.clockMinutes, text: `어부지리: 거점 ${FALLS_NEEDED}곳 함락 — ${item === 'scroll' ? '경험치 두루마리' : '고정기'} +${amount}.`, kind: 'info' });
    }
  }
}
