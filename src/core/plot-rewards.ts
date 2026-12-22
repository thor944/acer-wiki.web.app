import { specs } from '../spec';
import type { PlotRewardEntry } from '../spec/types';
import type { BattleRewards, GameState, Tile } from './types';
import { hashSeed, mulberry32 } from './rng';
import { policyValueByKind } from './management';

/**
 * 자원지 등급별 보상(management.json plotRewards, 원작 나무위키 §2.2 방향).
 * - 키는 map.json plots[].rewardItem: 식량 자원지 → 식량, 목재 자원지 → 경험치 두루마리, 석재 자원지 → 철(Lv.3+).
 * - 점령 성공 시: 자원지 레벨이 minLevel 이상인 항목마다 capturePerLevel × 레벨(정책 '특급 보상' 적용).
 * - 정기 수확: harvestIntervalMinutes 마다 내 자원지 하나하나에 harvestChance 확률로 harvestPerLevel × 레벨.
 *   시각 경계(예: 매시 정각)를 넘을 때마다 굴리므로 별도 저장 필드가 필요 없다.
 * - 새 보상은 표에 항목을 더하면 된다(예: 석재 Lv.5+ 고정기).
 */
const PR = () => specs.management.plotRewards;

/** 이 칸의 자원지에 걸린 보상 항목(레벨 조건을 만족하는 것만). */
export function plotRewardEntries(tile: Tile | undefined): PlotRewardEntry[] {
  if (!tile?.plot) return [];
  const def = specs.map.plots.find((p) => p.id === tile.plot?.kind);
  if (!def) return [];
  return (PR().byRewardItem[def.rewardItem] ?? []).filter((e) => tile.plot!.level >= e.minLevel);
}

function addTo(out: BattleRewards, key: string, value: number): void {
  if (value <= 0) return;
  const r = out as Record<string, number>;
  r[key] = (r[key] ?? 0) + value;
}

/** 보상 묶음을 자원·아이템에 더한다. */
export function addRewardsToState(state: GameState, rewards: BattleRewards): void {
  const res = state.resources as unknown as Record<string, number>;
  for (const [key, value] of Object.entries(rewards)) {
    if (typeof value !== 'number' || value === 0) continue;
    res[key] = (res[key] ?? 0) + value;
  }
}

/** 점령 보상(상태는 바꾸지 않는다). 자원지가 아니면 빈 묶음. */
export function plotCaptureRewards(state: GameState, index: number): BattleRewards {
  const tile = state.tiles[index];
  const out: BattleRewards = {};
  const mul = 1 + policyValueByKind(state, 'captureRewardPct') / 100;
  for (const entry of plotRewardEntries(tile)) {
    addTo(out, entry.item, Math.round(entry.capturePerLevel * tile.plot!.level * mul));
  }
  return out;
}

/** 자원지를 점령했을 때 보상을 더하고 기록한다. 받은 보상(없으면 null). */
export function grantPlotCaptureReward(state: GameState, index: number): BattleRewards | null {
  const rewards = plotCaptureRewards(state, index);
  if (Object.keys(rewards).length === 0) return null;
  addRewardsToState(state, rewards);
  state.log.push({ at: state.clockMinutes, text: `자원지 점령 보상: ${rewardText(rewards)}`, kind: 'capture' });
  return rewards;
}

/** 한 번의 수확(시각 slot)에서 내 자원지 전체가 내는 보상. 같은 seed·slot 이면 같은 결과. */
export function harvestRewardsAt(state: GameState, slot: number): BattleRewards {
  const out: BattleRewards = {};
  for (const tile of state.tiles) {
    if (tile.owner !== state.playerId || !tile.plot) continue;
    const entries = plotRewardEntries(tile);
    if (entries.length === 0) continue;
    const rng = mulberry32(hashSeed(`harvest:${state.seed}:${tile.index}:${slot}`));
    for (const entry of entries) {
      if (rng() < entry.harvestChance) addTo(out, entry.item, Math.round(entry.harvestPerLevel * tile.plot.level));
    }
  }
  return out;
}

/**
 * fromMinutes → toMinutes 사이에 지난 수확 시각마다 보상을 준다.
 * 식량·목재·석재·철은 생산처럼 저장 상한을 넘지 않는다. 받은 보상 합계를 돌려준다.
 */
export function harvestPlotRewards(state: GameState, fromMinutes: number, toMinutes: number, cap?: (resource: string) => number): BattleRewards {
  const interval = Math.max(1, PR().harvestIntervalMinutes);
  const total: BattleRewards = {};
  for (let slot = Math.floor(fromMinutes / interval) + 1; slot * interval <= toMinutes; slot += 1) {
    const got = harvestRewardsAt(state, slot);
    for (const [k, v] of Object.entries(got)) addTo(total, k, v as number);
  }
  if (Object.keys(total).length === 0) return total;
  const res = state.resources as unknown as Record<string, number>;
  for (const [key, value] of Object.entries(total)) {
    const limit = cap && ['food', 'wood', 'stone', 'iron'].includes(key) ? cap(key) : Infinity;
    res[key] = Math.max(res[key] ?? 0, Math.min(limit, (res[key] ?? 0) + (value as number)));
  }
  state.log.push({ at: toMinutes, text: `자원지 수확: ${rewardText(total)}`, kind: 'info' });
  return total;
}

const REWARD_LABELS: Record<string, string> = {
  food: '식량',
  wood: '목재',
  stone: '석재',
  iron: '철',
  coin: '동전',
  scroll: '경험치 두루마리',
  levelUp: '승급패',
  fixer: '고정기',
};

/** "식량 +120 · 고정기 +1" */
export function rewardText(rewards: BattleRewards, labels: Record<string, string> = REWARD_LABELS): string {
  const parts = Object.entries(rewards)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${labels[k] ?? k} +${v}`);
  return parts.length > 0 ? parts.join(' · ') : '없음';
}
