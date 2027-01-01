// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceSeconds, advanceTime, canClaim, chooseStart, createGame, hourlyProduction, isAdjacentToFaction } from '../src/core/game';
import {
  armyUpkeepPerHour,
  buildMinutes,
  canBuild,
  canRecruit,
  recruitCost,
  recruitMinutes,
  recruitSoldiers,
  soldierStrength01,
  startConstruction,
  buildingLevel,
} from '../src/core/management';
import { capitalAnchor, capitalIndex, capitalTiles, guardOutpostDefense, isHoldingTile, territoryTileCount, tileGuards, tileLevel } from '../src/core/territory';
import { chestAmount, rollChest } from '../src/core/treasure';
import { draftPicksLeft, ensureDraft, pickDraft } from '../src/core/draft';
import { mulberry32 } from '../src/core/rng';
import { buildQuests } from '../src/ui/model';
import { applyRecruitUi, resetRecruitUi } from '../src/ui/recruit-panel';
import { recruitWindowModel } from '../src/ui-v2/recruit-window';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

/** 대표 개선점 12건(2026-12-26) + 화면 자동 맞춤. */

function started(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

describe('1·5. 거점 2×2 는 1칸', () => {
  it('4칸 어디를 눌러도 거점을 고르고, 외부 영토가 아니며, 영지 수는 1칸, 첫 퀘스트는 거점을 빼고 0 에서 센다', () => {
    const state = started();
    const square = capitalTiles(state);
    expect(square).toHaveLength(4);
    const cap = capitalIndex(state);
    for (const idx of square) {
      expect(capitalAnchor(state, idx)).toBe(cap);
      expect(isHoldingTile(state, idx)).toBe(false);
    }
    expect(state.tiles.filter((t) => t.owner === state.playerId)).toHaveLength(4);
    expect(territoryTileCount(state)).toBe(1);
    // 대표 지시(2026-12-26): 첫 퀘스트는 거점 4칸을 빼고 0/10 에서 시작한다.
    expect(buildQuests(state).find((q) => q.id === 'territory')?.current).toBe(0);
    // 거점 밖 칸은 그대로
    const out = state.tiles.find((t) => t.owner === null && isAdjacentToFaction(state, t.index))!;
    expect(capitalAnchor(state, out.index)).toBe(out.index);
    out.owner = state.playerId;
    expect(territoryTileCount(state)).toBe(2);
  });
});

describe('2. 초반 기본 생산량 120', () => {
  it('시작 직후 식량·목재·석재가 각 시간당 120', () => {
    const state = started();
    const rates = hourlyProduction(state);
    expect(rates.food).toBe(120);
    expect(rates.wood).toBe(120);
    expect(rates.stone).toBe(120);
  });
});

describe('3. 건설 시간: 처음 10초, 레벨이 오를수록 길게', () => {
  it('Lv.1 10초 · Lv.2 40초 · Lv.3 90초 … 늘기만 하고, 10초 뒤 완공된다', () => {
    const state = started();
    const secs = [1, 2, 3, 5, 10].map((l) => Math.round(buildMinutes(state, l) * 60));
    expect(secs).toEqual([10, 40, 90, 250, 1000]);
    expect(canBuild(state, 'barracks').minutes * 60).toBeCloseTo(10, 6);
    expect(startConstruction(state, 'barracks').ok).toBe(true);
    advanceSeconds(state, 9);
    expect(buildingLevel(state, 'barracks')).toBe(0);
    advanceSeconds(state, 1);
    expect(buildingLevel(state, 'barracks')).toBe(1);
  });
});

describe('4·12. 병종 해제와 군대 추가', () => {
  it('군영을 지어도 병사·병종이 바로 생기지 않고, 해제 1회(랜덤 3가지)만 생긴다', () => {
    const state = started();
    const army = JSON.stringify(state.army);
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    expect(JSON.stringify(state.army)).toBe(army);
    expect(canRecruit(state, 'longbow', 1).ok).toBe(false);
    expect(draftPicksLeft(state)).toBe(1);
    expect(ensureDraft(state).choices).toHaveLength(3);
  });

  it('[+] 군대 추가: 해제한 병종을 골라 모집하면 끝날 때 새 부대가 생긴다(3지선다 창이 뜨지 않는다)', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    state.resources.food = 10_000;
    const picked = ensureDraft(state).choices[0];
    pickDraft(state, 0);
    resetRecruitUi();
    applyRecruitUi('squad', 'new');
    const model = recruitWindowModel(getSkin('default'), state);
    expect(model.squad).toBe('new');
    expect(model.releaseOpen).toBe(false);
    // 아직 부대가 없는 해제 병종을 먼저 고른다
    expect(model.soldierId).toBe(picked);
    expect(model.action).toMatch(new RegExp(`^recruit:${picked}:\\d+:army:${picked}$`));
    const count = Number(model.action!.split(':')[2]);
    expect(recruitSoldiers(state, picked, count, { intoArmy: true, team: picked }).ok).toBe(true);
    const before = state.army.length;
    advanceTime(state, recruitMinutes(picked) + 1);
    expect(state.army).toHaveLength(before + 1);
    expect(state.army[before]).toMatchObject({ soldierId: picked, count });
    resetRecruitUi();
  });
});

describe('6. 모집 시간 5분 내외, 강할수록 길게', () => {
  it('모든 병종 3~7분이고 수량과 무관하며 강한 병종이 더 오래 걸린다', () => {
    const all = specs.soldiers.soldiers.map((s) => s.id);
    for (const id of all) {
      expect(recruitMinutes(id)).toBeGreaterThanOrEqual(3);
      expect(recruitMinutes(id)).toBeLessThanOrEqual(7);
    }
    const sorted = [...all].sort((a, b) => soldierStrength01(a) - soldierStrength01(b));
    expect(recruitMinutes(sorted[0])).toBeLessThan(recruitMinutes(sorted[sorted.length - 1]));
    const state = started();
    state.buildings.find((b) => b.id === 'barracks')!.level = 1;
    state.resources.food = 10_000;
    expect(canRecruit(state, 'long_spear', 1).minutes).toBe(canRecruit(state, 'long_spear', 10).minutes);
  });
});

describe('7·9. 모든 영토에 초소, 점령 비용 없음', () => {
  it('무주지는 쉬움1 이라도 초소 수비군이 지키고, 초소 방어는 영토 레벨이 높을수록 크다', () => {
    const state = started();
    const free = state.tiles.filter((t) => t.owner === null && !t.beast);
    for (const t of free.slice(0, 200)) expect(tileGuards(state, t.index)).not.toBeNull();
    const byLevel = [...free].sort((a, b) => tileLevel(state, a.index) - tileLevel(state, b.index));
    const low = byLevel[0];
    const high = byLevel[byLevel.length - 1];
    expect(tileLevel(state, high.index)).toBeGreaterThan(tileLevel(state, low.index));
    expect(guardOutpostDefense(state, high.index)).toBeGreaterThan(guardOutpostDefense(state, low.index));
    expect(guardOutpostDefense(state, high.index)).toBeLessThanOrEqual(0.5);
  });

  it('점령에 식량(자원)이 들지 않는다', () => {
    const state = started();
    state.resources.food = 0;
    const target = state.tiles.find((t) => t.owner === null && isAdjacentToFaction(state, t.index) && specs.map.terrain.find((x) => x.id === t.terrain)?.passable)!;
    expect(canClaim(state, target.index).foodCost).toBe(0);
  });
});

describe('8. 보물상자 보상 10개 단위', () => {
  it('자원·동전 수량은 10 의 배수이고 최소 10', () => {
    expect([1, 9.2, 10, 10.4, 25, 119].map(chestAmount)).toEqual([10, 10, 10, 20, 30, 120]);
    const state = started();
    const idx = state.tiles.findIndex((t) => t.owner === null);
    const rng = mulberry32(7);
    for (let i = 0; i < 300; i += 1) {
      const chest = rollChest(state, idx, rng);
      for (const key of ['food', 'wood', 'stone', 'iron', 'coin']) {
        const n = (chest.rewards as Record<string, number>)[key];
        if (n === undefined) continue;
        expect(n % 10).toBe(0);
        expect(n).toBeGreaterThanOrEqual(10);
      }
    }
  });
});

describe('10·11. 유지비·모집 비용', () => {
  it('병사 1기 시간당 식량 5, 모집 비용은 식량만', () => {
    const state = started();
    const soldiers = state.army.reduce((n, s) => n + s.count, 0);
    expect(armyUpkeepPerHour(state)).toBe(soldiers * 5);
    expect(Object.keys(recruitCost('long_spear', 3))).toEqual(['food']);
    expect(recruitCost('long_spear', 3)).toEqual({ food: 30 });
  });
});

describe('화면 자동 맞춤', () => {
  it('UI 단위는 폭·높이 중 작은 쪽에 맞추고, 무대 폭을 고정하지 않는다', () => {
    const tokens = readFileSync(join(__dirname, '../src/ui-v2/tokens.css'), 'utf8');
    expect(tokens).toContain('--v2-u: min(');
    expect(tokens).toMatch(/100dvh \/ 731/);
    const layout = readFileSync(join(__dirname, '../src/ui-v2/layout.css'), 'utf8');
    expect(layout).toMatch(/\.v2-stage \{[^}]*width: 100%;/);
    for (const f of ['recruit', 'army', 'soldier', 'battle', 'holding']) {
      expect(readFileSync(join(__dirname, `../src/ui-v2/${f}.css`), 'utf8')).toContain('var(--v2-u');
    }
  });
});
