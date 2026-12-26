import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { buildingOf } from '../src/core/management';
import { defenseBuildingUnits } from '../src/core/combat';
import { aiTick } from '../src/core/ai';
import type { GameState } from '../src/core/types';

/** 4단계 보강(뮤즈 #156): 이정속 pawn 7001(→ 봉수대)·변새막사 pawn 7002(→ 국경 수비대)도 본성 방어전에. */

function started(): GameState {
  const state = createGame('normal', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

const capitalTile = (state: GameState) => state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital];

describe('수비 건물 유닛', () => {
  it('건물이 없으면 없다', () => {
    const state = started();
    expect(defenseBuildingUnits(state, capitalTile(state))).toEqual([]);
  });

  it('변새막사 7002: HP 80+10/Lv, 공격 16+2/Lv · 이정속 7001: HP 40+5/Lv, 공격 12+2/Lv · 이동 0·사거리 6', () => {
    const state = started();
    buildingOf(state, 'frontier').level = 20;
    buildingOf(state, 'watchtower').level = 10;
    const units = defenseBuildingUnits(state, capitalTile(state));
    const frontier = units.find((u) => u.soldierId === 'wall:7002')!;
    const post = units.find((u) => u.soldierId === 'wall:7001')!;
    expect(frontier).toMatchObject({ name: '변새막사', level: 20, hp: 270, atk: 54, attackRange: 6, moveRange: 0, rage: null });
    expect(post).toMatchObject({ name: '이정속', level: 10, hp: 85, atk: 30, attackRange: 6, moveRange: 0 });
    expect(units.some((u) => u.soldierId === 'wall:7003')).toBe(false);
  });

  it('성벽·변새막사·이정속을 모두 지으면 3기, 본성이 아닌 칸에는 없다', () => {
    const state = started();
    for (const id of ['castleWall', 'frontier', 'watchtower']) buildingOf(state, id).level = 1;
    const cap = capitalTile(state);
    expect(defenseBuildingUnits(state, cap).map((u) => u.soldierId).sort()).toEqual(['wall:7001', 'wall:7002', 'wall:7003']);
    const other = state.tiles.find((t) => t.owner === state.playerId && t.index !== cap.index)!;
    expect(defenseBuildingUnits(state, other)).toEqual([]);
  });

  it('본성 방어전에 나서고, 쓰러져도 병사 손실에 세지 않는다', () => {
    const state = started();
    for (const id of ['castleWall', 'frontier', 'watchtower']) buildingOf(state, id).level = 3;
    state.army = [];
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    const cap = capitalTile(state);
    cap.protectionUntil = 0;
    state.invasion.threats.push({
      id: 77, factionId: ai.id, targetIndex: cap.index, troops: 6, createdAt: state.clockMinutes,
      detectedAt: state.clockMinutes, arrivesAt: state.clockMinutes, against: 'player', alerted: true,
    });
    aiTick(state, 0);
    const rec = state.invasion.records[0];
    expect(rec).toBeTruthy();
    const report = state.lastReport!;
    expect(report.defense).toBe(true);
    expect(report.defenderSquads.map((s) => s.id)).toEqual(expect.arrayContaining(['wall:7001', 'wall:7002', 'wall:7003']));
  });
});
