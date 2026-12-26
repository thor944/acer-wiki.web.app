import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeUnit, simulateBattle } from '../src/core/battle';
import { sceneBlockedCells, startSpots, type GridSquadInput } from '../src/core/battle-grid';
import { chooseStart, createGame } from '../src/core/game';
import { buildingOf } from '../src/core/management';
import { wallDefenderUnit } from '../src/core/combat';
import { mulberry32 } from '../src/core/rng';

/** 4단계: 원작 _map_scene_grid(id 1) 장애물·벽 차단 칸 + 성벽 수비 유닛 pawn 7003. */

const key = (c: number, r: number) => `${c},${r}`;

describe('원작 전장 장애물·벽', () => {
  it('장애물 4개(2×2·1×3·4×1·2×4) + 벽 4칸 = 차단 23칸', () => {
    const cells = new Set(sceneBlockedCells().map((s) => key(s.col, s.row)));
    expect(cells.size).toBe(23);
    for (const k of ['1,7', '2,8', '2,2', '2,4', '3,2', '6,2', '7,0', '8,3', '0,0', '0,8', '6,0', '8,4']) expect(cells.has(k)).toBe(true);
    expect(cells.has('4,4')).toBe(false);
  });

  it('시작 칸은 차단 칸을 피한다', () => {
    const blocked = sceneBlockedCells();
    const squads: GridSquadInput[] = Array.from({ length: 10 }, (_, i) => ({ key: `attacker:x#${i}`, side: 'attacker' as GridSquadInput['side'], ranged: i % 2 === 1, beast: false }))
      .concat(Array.from({ length: 6 }, (_, i) => ({ key: `defender:d#${i}`, side: 'defender' as const, ranged: false, beast: false })));
    const spots = startSpots(squads, blocked);
    const set = new Set(blocked.map((b) => key(b.col, b.row)));
    for (const s of Object.values(spots)) expect(set.has(key(s.col, s.row))).toBe(false);
  });

  it('일반 전투는 차단 칸을 지나가지도 멈추지도 않고, 보고에 칸이 남는다', () => {
    const atk = Array.from({ length: 6 }, (_, i) => makeUnit(i % 2 ? 'longbow' : 'long_spear', 3, 'attacker', `a${i}`));
    const def = Array.from({ length: 4 }, (_, i) => makeUnit('sword_shield', 3, 'defender', `d${i}`));
    const report = simulateBattle(atk, def, specs.battle, mulberry32(3));
    expect(report.obstacles).toHaveLength(23);
    const set = new Set(report.obstacles!.map(([c, r]) => key(c, r)));
    for (const [c, r] of Object.values(report.grid ?? {})) expect(set.has(key(c, r))).toBe(false);
    for (const line of report.lines.filter((l) => l.action === 'move')) {
      for (let i = 0; i < (line.path ?? []).length; i += 2) expect(set.has(key(line.path![i], line.path![i + 1]))).toBe(false);
    }
  });

  it('원작 자원지 편성(시작 칸 지정) 전투에는 쓰지 않는다', () => {
    const a = makeUnit('long_spear', 1, 'attacker', 'a');
    const d = makeUnit('long_spear', 1, 'defender', 'd');
    d.startCell = { col: 4, row: 4, r: 0 };
    const report = simulateBattle([a], [d], specs.battle, mulberry32(1));
    expect(report.obstacles).toBeUndefined();
  });
});

describe('성벽 수비 유닛(pawn 7003)', () => {
  it('성벽이 없으면 없고, Lv1 = HP 200·공격 22, Lv20 = HP 580·공격 79, 사거리 6·이동 0', () => {
    const state = createGame('normal', 4242);
    chooseStart(state, state.startCandidates[0]);
    const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
    expect(wallDefenderUnit(state, cap)).toBeNull();
    buildingOf(state, 'castleWall').level = 1;
    expect(wallDefenderUnit(state, cap)).toMatchObject({ hp: 200, atk: 22, attackRange: 6, moveRange: 0, rage: null });
    buildingOf(state, 'castleWall').level = 20;
    expect(wallDefenderUnit(state, cap)).toMatchObject({ hp: 580, atk: 79, level: 20 });
    const other = state.tiles.find((t) => t.owner === state.playerId && t.index !== cap.index)!;
    expect(wallDefenderUnit(state, other)).toBeNull();
  });

  it('이동 0 유닛은 움직이지 않는다', () => {
    const state = createGame('normal', 4242);
    chooseStart(state, state.startCandidates[0]);
    buildingOf(state, 'castleWall').level = 5;
    const cap = state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];
    const wall = wallDefenderUnit(state, cap)!;
    const report = simulateBattle([makeUnit('long_spear', 1, 'attacker', 'a')], [wall], specs.battle, mulberry32(2), { maxRounds: 5 });
    expect(report.lines.some((l) => l.action === 'move' && l.attacker === wall.id)).toBe(false);
  });
});
