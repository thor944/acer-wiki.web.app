import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { landArmyAt, landArmySummary, landArmyUnits, landPawn, landRowAt, landRowsFor, pawnLevelStats } from '../src/core/lands';
import { defenderSide } from '../src/core/combat';
import { startSpots } from '../src/core/battle-grid';
import type { GameState } from '../src/core/types';

/** 2단계: 원작 v4.6.2 pawnAttr(짐승 19·산적 6) + landAttr(자원지 수비 67행). */

function started(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('pawnAttr 원작 수치', () => {
  it('짐승 19종·산적 6종, 표에 있는 레벨만 담는다', () => {
    const pawns = specs.lands.pawns;
    expect(pawns.filter((p) => p.id >= 4101 && p.id <= 4119)).toHaveLength(19);
    expect(pawns.filter((p) => p.id >= 4201 && p.id <= 4206)).toHaveLength(6);
    expect(landPawn(4113)!.levels.map((l) => l.level)).toEqual([7, 8]);
    expect(landPawn(4206)!.levels.map((l) => l.level)).toEqual([9, 10]);
    expect(landPawn(4201)!.levels).toHaveLength(10);
  });

  it('멧돼지(4101) 원작 행 그대로', () => {
    const boar = landPawn(4101)!;
    expect(boar).toMatchObject({ name: '멧돼지', attackRange: 1, moveRange: 3, rageMax: 8, rageStart: 5 });
    expect(boar.levels.map((l) => l.hp)).toEqual([25, 50, 101, 201, 301, 404]);
    expect(boar.levels.map((l) => l.atk)).toEqual([13, 15, 17, 20, 24, 28]);
    expect(pawnLevelStats(boar, 3)).toEqual({ level: 3, hp: 101, atk: 17, skills: [31101] });
  });
});

describe('landAttr 자원지 수비', () => {
  it('67행, 레벨별 12·12·12·15·16행', () => {
    expect(specs.lands.lands).toHaveLength(67);
    expect([1, 2, 3, 4, 5].map((l) => landRowsFor(l).length)).toEqual([12, 12, 12, 15, 16]);
    const first = landRowsFor(1)[0];
    expect(first).toMatchObject({ id: 1001, size: '1x1', garrisonSeconds: 30 });
    expect(first.armys['3']).toEqual([{ pawn: 4101, x: 5, y: 4, level: 1 }]);
    const boss = specs.lands.lands.find((l) => l.id === 3012)!;
    expect(boss.size).toBe('3x3');
    expect(boss.armys['3']?.[0]).toMatchObject({ pawn: 4113, x: 5, y: 5, level: 8 });
  });

  it('짐승이 지키는 자원지는 원작 편성으로 싸우고, 원작 좌표에서 시작한다', () => {
    const state = started();
    const tile = state.tiles.find((t) => t.plot && t.beast)!;
    expect(tile).toBeTruthy();
    const row = landRowAt(state, tile.index)!;
    expect(row.plotLevel).toBe(tile.plot!.level);
    const army = landArmyAt(state, tile.index);
    expect(army.length).toBeGreaterThan(0);
    const units = landArmyUnits(state, tile.index);
    expect(units).toHaveLength(army.length);
    units.forEach((u, i) => {
      expect(u.hp).toBe(army[i].hp);
      expect(u.startCell).toEqual({ col: army[i].x - 1, row: army[i].y - 1, r: army[i].r });
    });
    const sum = landArmySummary(state, tile.index)!;
    expect(sum.totalHp).toBe(army.reduce((n, u) => n + u.hp, 0));
    const side = defenderSide(state, tile);
    expect(side.squads.reduce((n, s) => n + s.count, 0)).toBe(army.length);
  });

  it('정해진 시작 칸을 그대로 쓰고, 3×3 보스는 가운데 r=1', () => {
    const spots = startSpots([
      { key: 'defender:a', side: 'defender', ranged: false, beast: true, cell: { col: 4, row: 3, r: 0 } },
      { key: 'attacker:x#0', side: 'attacker', ranged: false, beast: false },
    ]);
    expect(spots['defender:a']).toEqual({ col: 4, row: 3, r: 0 });
    expect(spots['attacker:x#0'].row).toBe(7);
    const boss = startSpots([
      { key: 'defender:b', side: 'defender', ranged: false, beast: true, cell: { col: 4, row: 4, r: 1 } },
      { key: 'attacker:x#0', side: 'attacker', ranged: false, beast: false },
    ]);
    expect(boss['defender:b']).toEqual({ col: 4, row: 4, r: 1 });
  });
});
