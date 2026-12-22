import { specs } from '../spec';
import type { GameState, TroopStack } from './types';
import { simulateBattle } from './battle';
import { defenderSide, playerArmySide } from './combat';
import {
  armyAway,
  armyBase,
  armySecondsPerTile,
  canMarchAttack,
  canMarchClaim,
  planRoute,
  secondsPerTileFor,
  type MarchCheck,
} from './march';
import { capitalIndex, tileLevel, tileLevelTier } from './territory';
import { hashSeed, mulberry32 } from './rng';

/**
 * 타일 `[점령]` → `군대 선택` 출정 모달의 순수 로직.
 * - 군대 카드: 출전 부대(1팀) + 외부 영토 주둔군. 출정할 수 있는 군대는 지금 규칙상 출전 부대 하나뿐이라
 *   주둔군 카드는 위치·행군 시간만 보여 주고 고를 수 없다(사유 표시).
 * - 선택 상한은 원작 화면처럼 5팀(`선택함: N/5`).
 * - `[예측]`: 지금 부대로 같은 전투를 몇 번 모의해 승률·예상 손실을 낸다(상태는 바꾸지 않는다).
 */
export const DISPATCH_MAX = 5;
export const MAIN_ARMY_ID = 'army';

export type DispatchKind = 'attack' | 'claim';

/** 적 영지면 공격, 아니면(무주지) 점령 행군. */
export function dispatchKind(state: GameState, index: number): DispatchKind {
  const owner = state.tiles[index]?.owner ?? null;
  return owner !== null && owner !== state.playerId ? 'attack' : 'claim';
}

export function dispatchCheck(state: GameState, index: number): MarchCheck {
  return dispatchKind(state, index) === 'attack' ? canMarchAttack(state, index) : canMarchClaim(state, index);
}

export interface DifficultyBadge {
  /** 단계 id(easy·novice·normal·hard·hell) */
  id: string;
  /** 단계 이름(쉬움·입문·일반…) */
  name: string;
  /** 세부 표기(쉬움3) */
  label: string;
  color: string;
  level: number;
}

export function difficultyBadge(state: GameState, index: number): DifficultyBadge {
  const level = tileLevel(state, index);
  const { tier, sub } = tileLevelTier(level);
  return { id: tier.id, name: tier.name, label: `${tier.name}${sub}`, color: tier.color, level };
}

/** 초 → `MM:SS`(1시간 이상이면 `H:MM:SS`). */
export function fmtMarchClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mmss = `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

export interface DispatchArmyCard {
  id: string;
  /** 팀 이름(1팀, 주둔군 …) */
  name: string;
  /** 현재 위치 표기 */
  location: string;
  /** 위치 칸(행군 중이면 null) */
  at: number | null;
  units: TroopStack[];
  /** 목표까지 행군 시간(초). 길이 없으면 null */
  marchSeconds: number | null;
  selectable: boolean;
  reason: string | null;
}

function where(state: GameState, index: number): string {
  const tile = state.tiles[index];
  const label = index === capitalIndex(state) ? '본성' : '영지';
  return `${label} (${tile?.x ?? 0},${tile?.y ?? 0})`;
}

/** 출정 모달의 군대 카드(최대 5장): 팀 카드에 목표까지 행군 시간·출정 가능 여부를 붙인다. */
export function dispatchArmies(state: GameState, target: number): DispatchArmyCard[] {
  const check = dispatchCheck(state, target);
  return troopCards(state)
    .slice(0, DISPATCH_MAX)
    .map((card) => {
      const main = card.id === MAIN_ARMY_ID;
      const spt = main ? armySecondsPerTile(state) : secondsPerTileFor(card.units.map((u) => u.soldierId));
      const plan =
        main && check.plan
          ? check.plan
          : card.at !== null && card.at !== target && card.units.length > 0
            ? planRoute(state, card.at, target, spt)
            : null;
      return {
        id: card.id,
        name: card.name,
        location: card.location,
        at: card.at,
        units: card.units,
        marchSeconds: plan && plan.ok ? plan.seconds : null,
        selectable: main ? check.ok : false,
        reason: main ? (check.ok ? null : check.reason) : '주둔군은 영지를 지킵니다(출정 불가)',
      };
    });
}

// ── `[모든 군대]` 탭 팀 카드 ────────────────────────────────────────────────

/** `현재 지역의 군대`: 본성에서 이 칸 수(체비쇼프) 안에 있는 군대. */
export const LOCAL_REGION_RADIUS = 8;

export type TroopStatus = 'idle' | 'stationed' | 'marching' | 'garrison' | 'empty';

export interface TroopCard {
  id: string;
  name: string;
  location: string;
  /** 위치 칸(행군 중이면 null) */
  at: number | null;
  units: TroopStack[];
  status: TroopStatus;
  /** 미수령 보물상자 수(출전 부대 카드에만) */
  chests: number;
  /** 본성 주변(현재 지역)에 있는가 */
  local: boolean;
}

function isLocal(state: GameState, at: number | null): boolean {
  const capital = capitalIndex(state);
  if (at === null) return false;
  if (capital < 0) return true;
  const a = state.tiles[at];
  const c = state.tiles[capital];
  if (!a || !c) return false;
  return Math.max(Math.abs(a.x - c.x), Math.abs(a.y - c.y)) <= LOCAL_REGION_RADIUS;
}

/** 팀 카드 목록: 출전 부대(1팀) + 외부 영토 주둔군. */
export function troopCards(state: GameState): TroopCard[] {
  const cards: TroopCard[] = [];
  const units = state.army.filter((s) => s.count > 0).map((s) => ({ soldierId: s.soldierId, level: s.level, count: s.count }));
  const away = armyAway(state);
  const base = armyBase(state);
  const at = away || base < 0 ? null : base;
  const status: TroopStatus = units.length === 0 ? 'empty' : away ? 'marching' : base === capitalIndex(state) ? 'idle' : 'stationed';
  cards.push({
    id: MAIN_ARMY_ID,
    name: '1팀',
    location: away ? '행군 중' : base >= 0 ? where(state, base) : '-',
    at,
    units,
    status,
    chests: (state.chests ?? []).length,
    local: isLocal(state, at),
  });
  for (const holding of state.holdings ?? []) {
    const stacks = holding.garrison.filter((s) => s.count > 0);
    if (stacks.length === 0 || state.tiles[holding.index]?.owner !== state.playerId) continue;
    cards.push({
      id: `garrison:${holding.index}`,
      name: `주둔군 ${cards.length}`,
      location: where(state, holding.index),
      at: holding.index,
      units: stacks.map((s) => ({ ...s })),
      status: 'garrison',
      chests: 0,
      local: isLocal(state, holding.index),
    });
  }
  return cards;
}

/** 처음 열 때 골라 둘 군대: 출정할 수 있는 카드 전부(최대 5). */
export function defaultSelection(cards: readonly DispatchArmyCard[]): string[] {
  return cards.filter((c) => c.selectable).slice(0, DISPATCH_MAX).map((c) => c.id);
}

/** 체크박스 토글: 고를 수 없는 카드·상한 초과는 무시한다. */
export function toggleSelection(cards: readonly DispatchArmyCard[], selected: readonly string[], id: string): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  const card = cards.find((c) => c.id === id);
  if (!card?.selectable || selected.length >= DISPATCH_MAX) return [...selected];
  return [...selected, id];
}

export interface BattlePrediction {
  /** 모의 횟수(수비가 없으면 0) */
  samples: number;
  /** 승률 0~1 */
  winRate: number;
  /** 아군 평균 손실 / 출전 수 */
  avgLosses: number;
  armyUnits: number;
  /** 적 평균 손실 / 적 수 */
  avgKills: number;
  enemyUnits: number;
  enemyLabel: string;
  /** 승률 구간 이름(압승·우세·접전·열세·무리) */
  verdict: string;
}

export const PREDICT_SAMPLES = 8;

export function predictionVerdict(winRate: number): string {
  if (winRate >= 0.95) return '압승';
  if (winRate >= 0.7) return '우세';
  if (winRate >= 0.4) return '접전';
  if (winRate > 0.1) return '열세';
  return '무리';
}

/**
 * 지금 출전 부대로 target 을 치면 어떻게 될지 모의한다(결정론, 상태 불변).
 * 실제 전투와 같은 유닛·방어 보정으로 시드만 바꿔 samples 번 돌린다.
 */
export function predictBattle(state: GameState, target: number, samples = PREDICT_SAMPLES): BattlePrediction {
  const tile = state.tiles[target];
  const attacker = playerArmySide(state);
  const defender = tile ? defenderSide(state, tile) : { units: [], squads: [], label: '-', defense: 0 };
  const armyUnits = attacker.units.length;
  const enemyUnits = defender.units.length;
  const base = { armyUnits, enemyUnits, enemyLabel: defender.label };
  if (armyUnits === 0) return { ...base, samples: 0, winRate: 0, avgLosses: 0, avgKills: 0, verdict: predictionVerdict(0) };
  if (enemyUnits === 0) return { ...base, samples: 0, winRate: 1, avgLosses: 0, avgKills: 0, verdict: predictionVerdict(1) };
  let wins = 0;
  let losses = 0;
  let kills = 0;
  const n = Math.max(1, Math.floor(samples));
  for (let i = 0; i < n; i += 1) {
    const rng = mulberry32(hashSeed(`predict:${state.seed}:${target}:${state.clockMinutes}:${i}`));
    const report = simulateBattle(attacker.units, defender.units, specs.battle, rng, {
      defenderDefense: Math.min(0.8, defender.defense),
      attackerLabel: attacker.label,
      defenderLabel: defender.label,
    });
    if (report.won) wins += 1;
    losses += report.attackerLosses;
    kills += report.defenderLosses;
  }
  const winRate = wins / n;
  return {
    ...base,
    samples: n,
    winRate,
    avgLosses: Math.round(losses / n),
    avgKills: Math.round(kills / n),
    verdict: predictionVerdict(winRate),
  };
}
