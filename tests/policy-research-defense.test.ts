import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { advanceTime, chooseStart, createGame, STATE_VERSION } from '../src/core/game';
import { combineDefenseLayers, playerDefenseBonus, playerDefenseLayers } from '../src/core/combat';
import { effectivePolicyLevel, policyValue, squadBattleMods } from '../src/core/management';
import {
  canResearchPolicy,
  normalizePolicyResearch,
  policyLevelCap,
  policyResearchMinutes,
  startPolicyResearch,
} from '../src/core/policy-research';
import { MemoryStorage, loadGame, saveGame } from '../src/core/save';
import { ensureHolding } from '../src/core/territory';
import type { GameState, Tile } from '../src/core/types';
import { givePolicy } from './support-policy';

function started(): GameState {
  const state = createGame('normal', 20261222);
  chooseStart(state, state.startCandidates[0]);
  state.resources.coin = 100000;
  return state;
}

function setLevel(state: GameState, id: string, level: number): void {
  const b = state.buildings.find((x) => x.id === id);
  if (b) b.level = level;
  else state.buildings.push({ id, level, buildEndsAt: null });
}

function capitalTile(state: GameState): Tile {
  return state.tiles[state.factions.find((f) => f.id === state.playerId)!.capital!];
}

/** 내 땅으로 삼은, 내성이 아니고 지형·구조물 보정이 없는 평지 칸. */
function plainOwnedTile(state: GameState): Tile {
  const cap = capitalTile(state).index;
  const tile = state.tiles.find((t) => t.index !== cap && t.terrain === 'plain' && !t.structure && !t.beast && (t.owner === null || t.owner === state.playerId))!;
  tile.owner = state.playerId;
  return tile;
}

describe('관청(연구소) 정책 연구', () => {
  it('내정으로 반포한 정책만, 연구소 레벨 상한까지 연구한다', () => {
    const state = started();
    expect(canResearchPolicy(state, 'policy_001').reason).toContain('반포한 정책만');
    givePolicy(state, 'policy_001');
    expect(canResearchPolicy(state, 'policy_001').reason).toBe('연구소 Lv.1 필요');
    setLevel(state, 'research', 1);
    expect(policyLevelCap(state)).toBe(1);
    expect(canResearchPolicy(state, 'policy_001').reason).toBe('연구소 Lv.3 달성 시 정책 Lv.2 연구');
    setLevel(state, 'capital', 8);
    setLevel(state, 'research', 3);
    expect(policyLevelCap(state)).toBe(2);
    const check = canResearchPolicy(state, 'policy_001');
    expect(check).toMatchObject({ ok: true, level: 1, nextLevel: 2, cost: { coin: 50 } });
    // 10분 × 2레벨 × (1 − 0.04×3)
    expect(check.minutes).toBe(Math.round(10 * 2 * 0.88));
    expect(policyResearchMinutes(state, 2)).toBe(check.minutes);
  });

  it('연구가 끝나면 효과가 Lv.2 수치로 오르고, 생산·전투 보정에도 들어간다', () => {
    const state = started();
    setLevel(state, 'capital', 8);
    setLevel(state, 'research', 8);
    givePolicy(state, 'policy_001');
    givePolicy(state, 'policy_028');
    expect(policyValue(state, 'policy_001')).toBe(100);
    expect(startPolicyResearch(state, 'policy_001').ok).toBe(true);
    expect(startPolicyResearch(state, 'policy_028').ok).toBe(true); // 정책마다 따로
    expect(canResearchPolicy(state, 'policy_001').reason).toBe('연구 중입니다');
    advanceTime(state, 60);
    expect(effectivePolicyLevel(state, 'policy_001')).toBe(2);
    expect(policyValue(state, 'policy_001')).toBe(150);
    expect(squadBattleMods(state, state.army[0], 'attacker').atkFlat).toBe(2);
    expect(startPolicyResearch(state, 'policy_028').ok).toBe(true);
    advanceTime(state, 60);
    expect(squadBattleMods(state, state.army[0], 'attacker').atkFlat).toBe(3);
    expect(canResearchPolicy(state, 'policy_028').reason).toBe('정책 최대 Lv.3');
  });

  it('무료 사용권 정책은 오른 만큼만 더 준다', () => {
    const state = started();
    setLevel(state, 'capital', 8);
    setLevel(state, 'research', 8);
    givePolicy(state, 'policy_037');
    expect(state.freebies.recruit).toBe(10);
    startPolicyResearch(state, 'policy_037');
    advanceTime(state, 60);
    expect(state.freebies.recruit).toBe(20);
  });

  it('외교·동맹 정책처럼 레벨별 수치가 같은 정책은 연구 대상이 아니다', () => {
    const state = started();
    setLevel(state, 'research', 8);
    givePolicy(state, 'policy_052');
    expect(canResearchPolicy(state, 'policy_052').reason).toBe('레벨에 따라 효과가 달라지지 않는 정책입니다');
  });

  it('연구 기록이 없는 v7 세이브도 그대로 열리고, 진행 중 연구는 다시 열어도 이어진다', async () => {
    const storage = new MemoryStorage();
    const state = started();
    delete state.policyResearch;
    await saveGame(state, storage);
    const loaded = (await loadGame(storage))!;
    expect(loaded.version).toBe(STATE_VERSION);
    expect(loaded.policyResearch).toEqual([]);

    setLevel(loaded, 'capital', 8);
    setLevel(loaded, 'research', 8);
    givePolicy(loaded, 'policy_001');
    startPolicyResearch(loaded, 'policy_001');
    await saveGame(loaded, storage);
    const again = (await loadGame(storage))!;
    expect(again.policyResearch).toEqual(loaded.policyResearch);
    advanceTime(again, 60);
    expect(effectivePolicyLevel(again, 'policy_001')).toBe(2);
    expect(normalizePolicyResearch([{ id: 'nope', level: 2 }, 'x', { id: 'policy_001', level: 9, researchingUntil: 'a' }])).toEqual([
      { id: 'policy_001', level: 3, researchingUntil: null },
    ]);
  });
});

describe('수비 층 분리(성벽 · 진관 = 내성, 봉수대 = 초소)', () => {
  it('스펙이 적용 대상을 정한다', () => {
    expect(specs.management.buildings.frontier.defenseOn).toEqual(['capital']);
    expect(specs.management.buildings.watchtower.defenseOn).toEqual(['outpost']);
    expect(specs.management.battle.defenseLayers).toMatchObject({ layerCap: 0.8, totalCap: 0.9 });
  });

  it('내성: 성벽·진관이 따로 곱해지고 봉수대는 붙지 않는다', () => {
    const state = started();
    for (const id of ['capital', 'castleWall', 'frontier', 'watchtower']) setLevel(state, id, 20);
    const tile = capitalTile(state);
    const layers = Object.fromEntries(playerDefenseLayers(state, tile).map((l) => [l.id, l.value]));
    expect(layers.castleWall).toBeCloseTo(0.4);
    expect(layers.frontier).toBeCloseTo(0.4);
    expect(layers.watchtower).toBeUndefined();
    const base = layers.base ?? 0;
    expect(playerDefenseBonus(state, tile)).toBeCloseTo(1 - (1 - base) * 0.6 * 0.6);
  });

  it('성벽은 레벨마다 계속 효과가 있다(Lv.12 → Lv.20)', () => {
    const state = started();
    for (const id of ['capital', 'frontier', 'watchtower']) setLevel(state, id, 20);
    setLevel(state, 'castleWall', 12);
    const at12 = playerDefenseBonus(state, capitalTile(state));
    setLevel(state, 'castleWall', 20);
    expect(playerDefenseBonus(state, capitalTile(state))).toBeGreaterThan(at12);
  });

  it('초소를 세운 외부 영토에만 봉수대가 붙고, 일반 영토에는 진관·봉수대가 없다', () => {
    const state = started();
    for (const id of ['capital', 'castleWall', 'frontier', 'watchtower']) setLevel(state, id, 10);
    const tile = plainOwnedTile(state);
    expect(playerDefenseBonus(state, tile)).toBe(0);
    ensureHolding(state, tile.index).buildings.push({ id: 'outpost', cell: 0, level: 1, buildEndsAt: null });
    // 초소 Lv.1 5%(기본 층) × 봉수대 Lv.10 30%
    expect(playerDefenseBonus(state, tile)).toBeCloseTo(1 - 0.95 * 0.7);
  });

  it('최종 수비는 totalCap(90%)을 넘지 않는다', () => {
    expect(combineDefenseLayers([0.8, 0.6, 0.4, 0.4])).toBe(0.9);
    expect(combineDefenseLayers([0.95])).toBeCloseTo(0.8);
  });
});
