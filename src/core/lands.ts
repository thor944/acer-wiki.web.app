import { specs } from '../spec';
import type { LandArmyEntry, LandPawn, LandRow } from '../spec/types';
import { makeBeastUnit, type Unit } from './battle';
import { pawnSkillDef } from './pawn-skills';
import { tileLevel } from './territory';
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

/** 원작 편성 → 전투 유닛(수비 편). 한 칸 = 한 부대(유닛 1기), 원작 좌표에서 시작한다. */
export function landArmyUnits(state: GameState, index: number): Unit[] {
  return landArmyAt(state, index).map((u, i) => {
    const pawn = landPawn(u.pawn)!;
    const unit = makeBeastUnit(
      { name: u.name, level: u.level, hp: u.hp, atk: u.atk, moveRange: pawn.moveRange, attackRange: pawn.attackRange },
      'defender',
      // 부대 키가 칸마다 갈리도록 접미사 끝에 `-숫자` 를 두지 않는다(groupKeyOf).
      `${index}g${i}`,
      0,
    );
    unit.rageMax = pawn.rageMax;
    unit.rage = pawn.rageMax > 0 ? pawn.rageStart : null;
    unit.startCell = { col: u.x - 1, row: u.y - 1, r: u.r };
    // 3단계: 그 레벨의 원작 스킬(호박벌은 레벨마다 독침 1%/3%/5%)
    unit.pawnSkills = pawnLevelStats(pawn, u.level).skills.flatMap((id) => {
      const def = pawnSkillDef(id);
      return def ? [def] : [];
    });
    const active = unit.pawnSkills.find((s) => s.useType === 1);
    unit.skillName = active?.name ?? null;
    return unit;
  });
}
