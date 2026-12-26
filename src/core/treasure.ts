import { specs } from '../spec';
import type { ChestGradeId, PlotLevelDrop, TreasureDrop } from '../spec/types';
import type { BattleRewards, ChestResult, GameState, PendingChest, Tile } from './types';
import { hashSeed, mulberry32, rint, type Rng } from './rng';
import { tileLevel, tileLevelTier } from './territory';
import { policyValueByKind } from './management';
import { territoryScore, territoryScoreBonus } from './territory-score';

/**
 * 영토 점령 보물상자(treasure.json, 설계값).
 * - 땅을 점령할 때마다(빈 땅 확장·적 땅 공격 승리) 보물상자 1개를 받는다.
 * - 등급(하급·중급·상급)은 영토 단계(쉬움~지옥)별 가중치로 뽑는다. 높은 단계일수록 상급이 잘 나온다.
 * - 기본 자원은 등급 범위 × (1 + 영토 레벨 보정)이고, 점령한 자원지의 자원은 더 준다. 정책 '특급 보상'이 곱해진다.
 * - 특수 보상은 자원지 종류에 묶인다: 석재 자원지 → 철(중급부터), 목재 자원지 → 경험치 두루마리·승급패(상급만).
 *   확률은 영토 레벨이 높을수록 오른다.
 * - 자원지 레벨 보상(plotLevelDrops): 영토 레벨·상자 등급과 상관없이 그 자원지의 레벨로만 정한다.
 *   석재 자원지 Lv.4(드물게)·Lv.5(더 자주) → 고정기.
 * - 영지 점수(territory-score.ts)가 높을수록 기본 자원 +% 와 상급 가중치 +가 붙는다.
 * - 정기 수확: harvestIntervalMinutes 마다 내 자원지 하나하나가 harvestChestChance 확률로 그 칸의 보물상자를 하나 더 준다.
 */
const TR = () => specs.treasure;

const GRADE_ORDER: ChestGradeId[] = ['low', 'mid', 'high'];

/** 이 칸 레벨에서 [하급, 중급, 상급] 확률(합 1). extraHigh = 영지 점수 보너스로 더하는 상급 가중치. */
export function chestGradeChances(level: number, extraHigh = 0): [number, number, number] {
  const { tier } = tileLevelTier(level);
  const base = TR().gradeWeightsByTier[tier.id] ?? [1, 0, 0];
  const weights: [number, number, number] = [base[0], base[1], base[2] + Math.max(0, extraHigh)];
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return [weights[0] / total, weights[1] / total, weights[2] / total];
}

/** 영토 레벨에 따른 특수 보상 실제 확률. */
export function specialDropChance(drop: TreasureDrop, level: number): number {
  const mul = 1 + (TR().specialChancePerLevelPct / 100) * (Math.max(1, level) - 1);
  return Math.min(TR().specialChanceMax, drop.chance * mul);
}

/** 자원지 종류·등급으로 나올 수 있는 특수 보상 목록. */
export function specialDropsFor(plotKind: string | null | undefined, grade: ChestGradeId): TreasureDrop[] {
  if (!plotKind) return [];
  return TR().specialDrops[plotKind]?.[grade] ?? [];
}

/** 이 자원지(종류·레벨)에서 나오는 자원지 레벨 보상. 영토 레벨과 무관하다. */
export function plotLevelDropsFor(plotKind: string | null | undefined, plotLevel: number | null | undefined): PlotLevelDrop[] {
  if (!plotKind || !plotLevel) return [];
  return (TR().plotLevelDrops?.[plotKind] ?? []).filter((d) => plotLevel >= d.minLevel && plotLevel <= (d.maxLevel ?? Infinity));
}

export function chestGradeName(grade: ChestGradeId): string {
  return TR().grades.find((g) => g.id === grade)?.name ?? grade;
}

function rollGrade(rng: Rng, level: number, extraHigh = 0): ChestGradeId {
  const chances = chestGradeChances(level, extraHigh);
  const u = rng();
  let acc = 0;
  for (let i = 0; i < GRADE_ORDER.length; i += 1) {
    acc += chances[i];
    if (u < acc) return GRADE_ORDER[i];
  }
  return GRADE_ORDER[GRADE_ORDER.length - 1];
}

function plotResource(tile: Tile): string | null {
  if (!tile.plot) return null;
  return specs.map.plots.find((p) => p.id === tile.plot?.kind)?.resource ?? null;
}

const CHEST_RESOURCES = ['food', 'wood', 'stone', 'iron', 'coin'];

/** 상자 자원·동전 수량: 10 단위로 올림, 최소 `chestUnit`(10). */
export function chestAmount(raw: number): number {
  const unit = TR().chestUnit ?? 10;
  return Math.max(unit, Math.ceil(raw / unit - 1e-9) * unit);
}

/** 보물상자 하나를 굴린다(상태는 바꾸지 않는다). 같은 rng 면 같은 결과. */
export function rollChest(state: GameState, index: number, rng: Rng): ChestResult {
  const tile = state.tiles[index];
  const level = tileLevel(state, index);
  const scoreBonus = territoryScoreBonus(territoryScore(state));
  const grade = rollGrade(rng, level, scoreBonus.highWeight);
  const rewards: BattleRewards = {};
  const add = (key: string, value: number) => {
    if (value <= 0) return;
    const r = rewards as Record<string, number>;
    r[key] = (r[key] ?? 0) + value;
  };

  const levelMul = 1 + (TR().resourcePerLevelPct / 100) * (level - 1);
  const policyMul = 1 + policyValueByKind(state, 'captureRewardPct') / 100;
  const scoreMul = 1 + scoreBonus.resourcePct / 100;
  const bias = tile ? plotResource(tile) : null;
  for (const [key, [min, max]] of Object.entries(TR().resources[grade] ?? {})) {
    const plotMul = bias === key ? TR().plotResourceMul : 1;
    // 대표 요청(2026-12-26): 보상을 늘리고 최소 10개 단위로. 경제 배율을 받지 않고 10 단위로 올림(최소 10).
    add(key, chestAmount(rint(rng, min, max) * levelMul * plotMul * policyMul * scoreMul));
  }

  for (const drop of specialDropsFor(tile?.plot?.kind, grade)) {
    if (rng() < specialDropChance(drop, level)) {
      const n = rint(rng, drop.amount[0], drop.amount[1]);
      add(drop.item, CHEST_RESOURCES.includes(drop.item) ? chestAmount(n) : n);
    }
  }

  for (const drop of plotLevelDropsFor(tile?.plot?.kind, tile?.plot?.level)) {
    if (rng() < drop.chance) add(drop.item, rint(rng, drop.amount[0], drop.amount[1]));
  }

  return { grade, name: chestGradeName(grade), tileLevel: level, rewards };
}

/** 보상 묶음을 자원·아이템에 더한다. */
export function addChestRewards(state: GameState, rewards: BattleRewards): void {
  const res = state.resources as unknown as Record<string, number>;
  for (const [key, value] of Object.entries(rewards)) {
    if (typeof value !== 'number' || value === 0) continue;
    res[key] = (res[key] ?? 0) + value;
  }
}

/**
 * 칸을 점령했을 때 보물상자를 열어 보상을 바로 더하고 기록한다(기존 규칙 그대로).
 * 화면 연출용으로 상자 알림(`state.chests`, 세션 메모리 전용)을 쌓아 군대 카드의
 * `보물상자*N 획득` → [열기] → [수령] 으로 내용을 보여 준다. 받은 상자(마지막 것)를 돌려준다.
 */
export function grantCaptureChest(state: GameState, index: number, extra = 0): ChestResult | null {
  const count = TR().chestsPerCapture + Math.max(0, Math.round(extra));
  let last: ChestResult | null = null;
  state.chests = state.chests ?? [];
  for (let i = 0; i < count; i += 1) {
    const rng = mulberry32(hashSeed(`chest:${state.seed}:${index}:${state.clockMinutes}:${i}`));
    const chest = rollChest(state, index, rng);
    addChestRewards(state, chest.rewards);
    const id = state.chestSeq ?? 1;
    state.chestSeq = id + 1;
    state.chests.push({ id, index, at: state.clockMinutes, opened: false, chest });
    state.log.push({ at: state.clockMinutes, text: `${chest.name}: ${rewardText(chest.rewards)}`, kind: 'capture' });
    last = chest;
  }
  return last;
}

/** 미수령 보물상자 목록(예전 세이브면 빈 목록). */
export function pendingChests(state: GameState): PendingChest[] {
  return state.chests ?? [];
}

/** 보상 묶음 여러 개를 하나로 더한다. */
export function sumRewards(list: readonly BattleRewards[]): BattleRewards {
  const total: Record<string, number> = {};
  for (const rewards of list) {
    for (const [k, v] of Object.entries(rewards)) {
      if (typeof v === 'number' && v !== 0) total[k] = (total[k] ?? 0) + v;
    }
  }
  return total as BattleRewards;
}

/** 1단계 [열기]: 아직 안 연 상자를 모두 연다. 이번에 연 상자 수와 열린(미수령) 상자 전체의 보상 합을 돌려준다. */
export function openPendingChests(state: GameState): { opened: number; rewards: BattleRewards } {
  let opened = 0;
  for (const entry of pendingChests(state)) {
    if (entry.opened) continue;
    entry.opened = true;
    opened += 1;
  }
  return { opened, rewards: sumRewards(pendingChests(state).filter((c) => c.opened).map((c) => c.chest.rewards)) };
}

/**
 * 2단계 [수령]: 연 상자를 목록에서 지운다. 보상은 점령 때 이미 지급됐으므로 자원은 다시 더하지 않는다.
 * 받은 상자 수와 보상 합(표시용)을 돌려준다.
 */
export function claimOpenedChests(state: GameState): { claimed: number; rewards: BattleRewards } {
  const opened = pendingChests(state).filter((c) => c.opened);
  if (opened.length === 0) return { claimed: 0, rewards: {} };
  const rewards = sumRewards(opened.map((c) => c.chest.rewards));
  state.chests = pendingChests(state).filter((c) => !c.opened);
  return { claimed: opened.length, rewards };
}

/** 수확 시각 slot 한 번에 보물상자를 받는 내 자원지 칸들(결정론). */
export function harvestChestTiles(state: GameState, slot: number): number[] {
  const out: number[] = [];
  for (const tile of state.tiles) {
    if (tile.owner !== state.playerId || !tile.plot) continue;
    const rng = mulberry32(hashSeed(`harvest:${state.seed}:${tile.index}:${slot}`));
    if (rng() < TR().harvestChestChance) out.push(tile.index);
  }
  return out;
}

/**
 * fromMinutes → toMinutes 사이에 지난 수확 시각마다 자원지 보물상자를 준다.
 * 식량·목재·석재·철은 생산처럼 저장 상한을 넘지 않는다. 연 상자 목록을 돌려준다.
 */
export function harvestChests(state: GameState, fromMinutes: number, toMinutes: number, cap?: (resource: string) => number): ChestResult[] {
  const interval = Math.max(1, TR().harvestIntervalMinutes);
  const opened: ChestResult[] = [];
  const res = state.resources as unknown as Record<string, number>;
  for (let slot = Math.floor(fromMinutes / interval) + 1; slot * interval <= toMinutes; slot += 1) {
    for (const index of harvestChestTiles(state, slot)) {
      const chest = rollChest(state, index, mulberry32(hashSeed(`harvest-chest:${state.seed}:${index}:${slot}`)));
      for (const [key, value] of Object.entries(chest.rewards)) {
        const limit = cap && ['food', 'wood', 'stone', 'iron'].includes(key) ? cap(key) : Infinity;
        res[key] = Math.max(res[key] ?? 0, Math.min(limit, (res[key] ?? 0) + (value as number)));
      }
      opened.push(chest);
    }
  }
  if (opened.length > 0) {
    const total: BattleRewards = {};
    for (const chest of opened) {
      for (const [k, v] of Object.entries(chest.rewards)) (total as Record<string, number>)[k] = ((total as Record<string, number>)[k] ?? 0) + (v as number);
    }
    state.log.push({ at: toMinutes, text: `자원지 수확 보물상자 ${opened.length}개: ${rewardText(total)}`, kind: 'info' });
  }
  return opened;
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
  return parts.length > 0 ? parts.join(' · ') : '빈 상자';
}
