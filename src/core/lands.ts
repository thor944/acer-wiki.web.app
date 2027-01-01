import { specs } from '../spec';
import type { LandArmyEntry, LandPawn, LandRow } from '../spec/types';
import { makeBeastUnit, type Unit } from './battle';
import { pawnSkillDef } from './pawn-skills';
import { tileGuards, tileLevel } from './territory';
import type { GameState } from './types';

/**
 * 원작 동일화 2단계: 자원지 수비 = 원작 landAttr 편성 + pawnAttr 짐승·산적 수치(data/specs/lands.json).
 *
 * 매핑(원작 구조 → 아사달):
 * - landAttr id 의 천의 자리 = 자원지 레벨(1xxx = Lv.1 … 5xxx = Lv.5). 4xxx·5xxx 는 산적 땅.
 * - 같은 자원지 레벨의 행(id 순)은 원작 uiLv 가 오르는 순서(쉬운 땅 → 어려운 땅)다.
 *   아사달 영토 레벨(1~25)을 그 행 수에 고르게 나눠 고른다: k = floor((영토 레벨 − 1) × 행 수 / 25).
 * - armys_3·4·5 = 식량·목재·석재 자원지 편성. 철광(원작에 없음)은 armys_3. 편성이 하나뿐인 행은 그 편성.
 * - 좌표 x_y(1~9) → 전장 칸 (x−1, y−1). 3×3 땅의 가운데 짐승은 3×3 몸집.
 * - 원작 땅 hp·체력 소모·둔전 시간은 지금 구조에 대응 시스템이 없어 스펙에만 둔다.
 */

const L = () => specs.lands;

export function landPawn(id: number): LandPawn | null {
  return L().pawns.find((p) => p.id === id) ?? null;
}

/** 원작 표에 있는 레벨의 HP·공격(없는 레벨이면 가장 가까운 아래 레벨, 그것도 없으면 첫 행). */
export function pawnLevelStats(pawn: LandPawn, level: number): { level: number; hp: number; atk: number; skills: number[] } {
  const exact = pawn.levels.find((l) => l.level === level);
  if (exact) return exact;
  const below = [...pawn.levels].filter((l) => l.level <= level).sort((a, b) => b.level - a.level)[0];
  return below ?? pawn.levels[0];
}

/** 그 자원지 레벨의 landAttr 행(id 순). */
export function landRowsFor(plotLevel: number): LandRow[] {
  return L()
    .lands.filter((l) => l.plotLevel === plotLevel)
    .sort((a, b) => a.id - b.id);
}

/** 자원지 칸이 쓰는 landAttr 행(짐승·산적이 지키는 자원지가 아니면 null). */
export function landRowAt(state: GameState, index: number): LandRow | null {
  const tile = state.tiles[index];
  if (!tile?.plot || !tile.beast) return null;
  const rows = landRowsFor(tile.plot.level);
  if (rows.length === 0) return null;
  const max = specs.territory.tileLevel.maxLevel;
  const level = state.phase === 'playing' ? tileLevel(state, index) : 1;
  const k = Math.max(0, Math.min(rows.length - 1, Math.floor(((level - 1) * rows.length) / max)));
  return rows[k];
}

export interface LandArmyUnit extends LandArmyEntry {
  name: string;
  hp: number;
  atk: number;
  /** 3×3 몸집이면 1 */
  r: number;
}

/** 그 칸의 원작 수비 편성(종류별 armys 골라 수치까지 붙인다). */
export function landArmyAt(state: GameState, index: number): LandArmyUnit[] {
  const row = landRowAt(state, index);
  const tile = state.tiles[index];
  if (!row || !tile?.plot) return [];
  const key = L().armyByPlotKind[tile.plot.kind] ?? '3';
  const entries = row.armys[key] ?? row.armys['3'] ?? Object.values(row.armys)[0] ?? [];
  const big = row.size === '3x3';
  return entries.flatMap((e) => {
    const pawn = landPawn(e.pawn);
    if (!pawn) return [];
    const stats = pawnLevelStats(pawn, e.level);
    return [{ ...e, name: pawn.name, hp: stats.hp, atk: stats.atk, r: big && e.x === 5 && e.y === 5 ? 1 : 0 }];
  });
}

/** 정보창용 요약: 대표(레벨·HP 가 가장 높은) 짐승, 총 HP, 수. */
export function landArmySummary(state: GameState, index: number): { lead: LandArmyUnit; totalHp: number; count: number } | null {
  const army = landArmyAt(state, index);
  if (army.length === 0) return null;
  const lead = [...army].sort((a, b) => b.r - a.r || b.level - a.level || b.hp - a.hp)[0];
  return { lead, totalHp: army.reduce((n, u) => n + u.hp, 0), count: army.length };
}

/** 짐승·산적 1기 → 전투 유닛(수비 편). 원작 좌표(1~9)에서 시작한다. */
function pawnUnit(pawn: LandPawn, level: number, suffix: string, x: number, y: number, r = 0): Unit {
  const stats = pawnLevelStats(pawn, level);
  const unit = makeBeastUnit(
    { name: pawn.name, level, hp: stats.hp, atk: stats.atk, moveRange: pawn.moveRange, attackRange: pawn.attackRange },
    'defender',
    suffix,
    0,
  );
  unit.rageMax = pawn.rageMax;
  unit.rage = pawn.rageMax > 0 ? pawn.rageStart : null;
  unit.startCell = { col: x - 1, row: y - 1, r };
  // 3단계: 그 레벨의 원작 스킬(호박벌은 레벨마다 독침 1%/3%/5%)
  unit.pawnSkills = stats.skills.flatMap((id) => {
    const def = pawnSkillDef(id);
    return def ? [def] : [];
  });
  const active = unit.pawnSkills.find((s) => s.useType === 1);
  unit.skillName = active?.name ?? null;
  return unit;
}

/** 원작 편성 → 전투 유닛(수비 편). 한 칸 = 한 부대(유닛 1기), 원작 좌표에서 시작한다. */
export function landArmyUnits(state: GameState, index: number): Unit[] {
  // 부대 키가 칸마다 갈리도록 접미사 끝에 `-숫자` 를 두지 않는다(groupKeyOf).
  return landArmyAt(state, index).map((u, i) => pawnUnit(landPawn(u.pawn)!, u.level, `${index}g${i}`, u.x, u.y, u.r));
}

/** 무주지 무리가 서는 자리(원작 좌표): 가운데부터 바깥으로. */
const GUARD_CELLS: readonly [number, number][] = [
  [5, 5], [4, 4], [6, 6], [6, 4], [4, 6], [5, 3], [5, 7], [3, 5], [7, 5], [2, 4], [8, 6], [8, 4], [2, 6], [4, 2], [6, 8], [6, 2],
];

/** 자원지가 아닌 무주지를 지키는 짐승·산적 무리 → 전투 유닛. 주인이 있는 땅·자원지는 빈 목록. */
export function guardUnits(state: GameState, index: number): Unit[] {
  const guards = tileGuards(state, index);
  const pawn = guards && landPawn(guards.pawn);
  if (!guards || !pawn) return [];
  return Array.from({ length: guards.count }, (_, i) => {
    const [x, y] = GUARD_CELLS[i % GUARD_CELLS.length];
    return pawnUnit(pawn, guards.level, `${index}w${i}`, x, y);
  });
}

// ── 3단계(2/2): 원작 땅 hp·체력 소모·둔전 시간 최소 시스템(management.json landSystems) ──

const SYS = () => specs.management.landSystems;

/** 군주 체력 상한. */
export function staminaMax(): number {
  return SYS().stamina.max;
}

/** 지금 체력(게임 시간에 따라 회복, 상한까지). */
export function staminaNow(state: GameState): number {
  const max = staminaMax();
  const s = state.stamina;
  if (!s) return max;
  const per = Math.max(1, SYS().stamina.regenMinutesPerPoint);
  return Math.min(max, s.value + Math.floor(Math.max(0, state.clockMinutes - s.atMinute) / per));
}

/** 다음 1 회복까지 남은 게임 분(가득이면 0). */
export function staminaNextMinutes(state: GameState): number {
  const s = state.stamina;
  if (!s || staminaNow(state) >= staminaMax()) return 0;
  const per = Math.max(1, SYS().stamina.regenMinutesPerPoint);
  return per - (Math.max(0, state.clockMinutes - s.atMinute) % per);
}

/** 체력을 쓴다(모자라면 false, 아무것도 안 바뀜). 회복 진행분은 남긴다. */
export function spendStamina(state: GameState, amount: number): boolean {
  if (amount <= 0) return true;
  const now = staminaNow(state);
  if (now < amount) return false;
  const per = Math.max(1, SYS().stamina.regenMinutesPerPoint);
  const s = state.stamina;
  const progress = s && now < staminaMax() ? Math.max(0, state.clockMinutes - s.atMinute) % per : 0;
  state.stamina = { value: now - amount, atMinute: state.clockMinutes - progress };
  return true;
}

/** 그 칸으로 점령 행군을 보낼 때 드는 체력(원작 landAttr 체력 소모, 짐승·산적 땅이 아니면 0). */
export function landStaminaCost(state: GameState, index: number): number {
  return landRowAt(state, index)?.stamina ?? 0;
}

/** 이긴 뒤 머물러야 하는 둔전 시간(게임 초, 원작 값). */
export function landGarrisonSeconds(state: GameState, index: number): number {
  return landRowAt(state, index)?.garrisonSeconds ?? 0;
}

/** 남은 땅 hp(-1 = 보스 땅). 짐승·산적 땅이 아니면 null. */
export function landHpLeft(state: GameState, index: number): number | null {
  const row = landRowAt(state, index);
  if (!row) return null;
  if (row.hp < 0) return -1;
  return state.tiles[index].landHp ?? row.hp;
}

/** 이긴 전투로 땅 hp 를 깎는다. 0 이하(또는 보스 땅)면 true = 점령 가능. */
export function hitLandHp(state: GameState, index: number, survivors: number): { cleared: boolean; left: number } {
  const left = landHpLeft(state, index);
  if (left === null || left < 0) return { cleared: true, left: 0 };
  const next = left - Math.max(0, survivors) * SYS().landHp.damagePerSurvivingUnit;
  if (next <= 0) {
    delete state.tiles[index].landHp;
    return { cleared: true, left: 0 };
  }
  state.tiles[index].landHp = next;
  return { cleared: false, left: next };
}
