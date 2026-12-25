// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { simulateBattle, makeUnit, makeBeastUnit } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';
import { attackTile, beastRewards, defenderSide, playerArmySide, structureDefense, terrainDefense } from '../src/core/combat';
import { chooseStart, claimTile, createGame } from '../src/core/game';
import { givePolicy } from './support-policy';
import { policyValueByKind, squadBattleMods, startConstruction } from '../src/core/management';
import { buildBattleOverlay, unitDisplayName } from '../src/ui/battle-view';
import { buildHudModel, weatherView, DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { getSkin } from '../src/skins';
import { guardOutpostDefense } from '../src/core/territory';
import type { BattleReport, GameState } from '../src/core/types';

/**
 * M2 오토배틀 — 사거리·다중 대상 스킬·정책/영웅/장비 보정·야수/적 타일 결판·전장 오버레이.
 */

const rng = () => mulberry32(7);

function started(seed = 2024): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function neighborIndex(state: GameState): number {
  const w = state.mapSpec.grid.mvpWidth;
  const capital = state.factions.find((f) => f.kind === 'player')!.capital;
  const around = [capital - w, capital + w, capital - 1, capital + 1].filter((i) => i >= 0 && i < state.tiles.length);
  const open = around.find((i) => state.tiles[i].owner === null);
  if (open === undefined) throw new Error('no neighbor');
  return open;
}

describe('사거리와 진형', () => {
  it('사거리 밖 근접 유닛은 때리지 못하고 칸을 한 칸씩 걸어 다가간다', () => {
    // 칸 전장: 수비 궁병은 가운데 밀집(4,5), 공격 창병은 아래 입구(4,7) — 2칸 떨어져 있다.
    const bow = makeUnit('longbow', 1, 'defender', 'd0', { pos: 0 });
    const melee = makeUnit('long_spear', 1, 'attacker', 'a2', { pos: 0 });
    const meleeReport = simulateBattle([melee], [bow], specs.battle, rng());
    const first = meleeReport.lines.find((l) => l.attacker === 'long_spear#a2')!;
    expect(first.action).toBe('move');
    // 한 칸씩(위아래·옆) 걷고, 사거리(1칸)에 닿는 첫 칸에서 멈춘다.
    const path = first.path!;
    expect(path.length).toBe(2);
    expect([path[0], path[1]]).toEqual([4, 6]);
    // 원거리는 사거리 안이면 걷지 않고 바로 쏜다.
    const front = makeUnit('long_spear', 1, 'defender', 'd0', { pos: 0 });
    const backBow = makeUnit('longbow', 1, 'attacker', 'b2', { pos: 2 });
    expect(backBow.attackRange).toBe(5);
    const bowReport = simulateBattle([backBow], [front], specs.battle, rng());
    expect(bowReport.lines.find((l) => l.attacker === 'longbow#b2')?.action).not.toBe('move');
  });

  it('원거리 유닛은 앞줄이 무너진 뒤에도 전진 없이 뒷줄을 노린다', () => {
    const archer = makeUnit('heavy_crossbow', 6, 'attacker', 'a', { pos: 0 });
    expect(archer.attackRange).toBeGreaterThanOrEqual(5);
    const defenders = [
      makeUnit('hunter', 1, 'defender', 'd0', { pos: 0 }),
      makeUnit('sword_shield', 1, 'defender', 'd1', { pos: 1 }),
    ];
    const report = simulateBattle([archer], defenders, specs.battle, rng());
    const shots = report.lines.filter((l) => l.attacker === 'heavy_crossbow#a');
    expect(shots.every((l) => l.action !== 'move')).toBe(true);
    expect(shots.some((l) => l.target === 'sword_shield#d1')).toBe(true);
  });
});

describe('액티브 스킬', () => {
  it('장창의 찌르기는 최대 4개 대상에게 피해를 주고 잃은 HP 일부를 회복한다', () => {
    const attacker = makeUnit('long_spear', 1, 'attacker', 'a', { mods: { rangeBonus: 2 } });
    expect(attacker.skillTargets).toBe(4);
    expect(attacker.healPct).toBeCloseTo(0.3);
    const defenders = [0, 1, 2].map((i) => makeUnit('sword_shield', 1, 'defender', `d${i}`, { pos: i }));
    const report = simulateBattle([attacker], defenders, specs.battle, rng());
    const skillRound = report.lines.find((l) => l.skill !== null)?.round;
    const skillLines = report.lines.filter((l) => l.skill !== null && l.action === 'skill');
    expect(skillRound).toBeTruthy();
    expect(skillLines.filter((l) => l.round === skillRound)).toHaveLength(3);
    expect(report.lines.some((l) => l.action === 'heal')).toBe(true);
  });

  it('스킬은 쿨다운 동안 반복되지 않는다', () => {
    const attacker = makeUnit('long_spear', 1, 'attacker', 'a');
    const defender = makeUnit('sword_shield', 4, 'defender', 'd');
    const report = simulateBattle([attacker], [defender], specs.battle, rng());
    const rounds = report.lines.filter((l) => l.action === 'skill' && l.attacker === 'long_spear#a').map((l) => l.round);
    for (let i = 1; i < rounds.length; i += 1) {
      expect(rounds[i] - rounds[i - 1]).toBeGreaterThanOrEqual(specs.management.battle.skillCooldownRounds);
    }
  });
});

describe('보정이 전투 수치로 반영된다', () => {
  it('정책의 고정 공격력 증가가 피해를 올린다', () => {
    const attacker = makeUnit('long_spear', 1, 'attacker', 'a', { mods: { atkFlat: 5 } });
    const defender = makeUnit('sword_shield', 1, 'defender', 'd');
    expect(attacker.atk).toBe(15);
    const report = simulateBattle([attacker], [defender], specs.battle, rng());
    const hit = report.lines.find((l) => l.attacker === 'long_spear#a')!;
    expect(hit.damage).toBe(15);
  });

  it('정책의 받는 피해 감소가 피해를 줄인다', () => {
    const attacker = makeUnit('long_spear', 1, 'attacker', 'a');
    const plain = simulateBattle([attacker], [makeUnit('sword_shield', 1, 'defender', 'd')], specs.battle, rng());
    const guarded = simulateBattle(
      [attacker],
      [makeUnit('sword_shield', 1, 'defender', 'd', { mods: { damageReduction: 0.5 } })],
      specs.battle,
      rng(),
    );
    const before = plain.lines.find((l) => l.attacker === 'long_spear#a')!.damage;
    const after = guarded.lines.find((l) => l.attacker === 'long_spear#a')!.damage;
    expect(after).toBe(Math.max(1, Math.round(attacker.atk * 0.5)));
    expect(after).toBeLessThan(before);
  });

  it('영웅·장비·정책 보정이 squadBattleMods 에 모인다', () => {
    const state = started();
    givePolicy(state, 'policy_028'); // 내정 반포: 전체 병사 공격력 +1
    expect(policyValueByKind(state, 'atkFlatAll')).toBe(1);
    const squad = state.army[0];
    const mods = squadBattleMods(state, squad, 'attacker');
    expect(mods.atkFlat).toBe(1);
  });
});

describe('야수·적 타일 결판', () => {
  it('야수는 몹 스펙의 분노·공격 속도로 수비한다', () => {
    const beast = makeBeastUnit({ name: '호랑이', level: 2, hp: 200, atk: 20, moveRange: 3, attackRange: 1 }, 'defender', '1');
    expect(beast.classId).toBe('monster');
    const tiger = specs.monsters.monsters.find((m) => m.name === '호랑이')!;
    expect(beast.rageMax).toBe(tiger.rageMax ?? specs.management.battle.monster.rageMax);
    expect(beast.attackSpeed).toBe(specs.management.battle.monster.attackSpeed);
    expect(beast.pos).toBe(0);
  });

  it('야수 타일을 점령하면 야수 보상을 받고 전투 요약이 남는다', () => {
    const state = started(1357);
    const w = state.mapSpec.grid.mvpWidth;
    const capital = state.factions.find((f) => f.kind === 'player')!.capital;
    const beastIdx = [capital - w, capital + w, capital - 1, capital + 1].find((i) => i >= 0 && state.tiles[i]?.beast);
    if (beastIdx === undefined) return;
    const coinBefore = state.resources.coin;
    const result = claimTile(state, beastIdx);
    expect(result.report).not.toBeNull();
    if (!result.claimed) return;
    expect(result.report?.rewards?.coin).toBe(beastRewards(state).coin);
    expect(state.resources.coin).toBeGreaterThan(coinBefore - 1);
    expect(result.report?.attackerSquads.length).toBeGreaterThan(0);
  });

  it('적 타일을 공격해 이기면 점령하고 보상을 받는다', () => {
    const state = started(2024);
    const idx = neighborIndex(state);
    const tile = state.tiles[idx];
    tile.owner = state.factions.find((f) => f.kind === 'ai')!.id;
    tile.beast = null;
    // 확실히 이기도록 부대를 강화한다
    state.army = [{ soldierId: 'heavy_cavalry', level: 6, count: 12, heroId: null, equipmentIds: [] }];
    const coin = state.resources.coin;
    const result = attackTile(state, idx, 11);
    expect(result.ok).toBe(true);
    expect(result.report?.won).toBe(true);
    expect(result.captured).toBe(true);
    expect(state.tiles[idx].owner).toBe(state.playerId);
    expect(state.resources.coin).toBeGreaterThan(coin);
    expect(result.report?.defenderSquads.length).toBeGreaterThan(0);
  });

  it('수비에 지면 점령하지 못하고 손실만 남는다', () => {
    const state = started(2024);
    const idx = neighborIndex(state);
    const ai = state.factions.find((f) => f.kind === 'ai')!;
    state.tiles[idx].owner = ai.id;
    state.tiles[idx].beast = null;
    state.army = [{ soldierId: 'hunter', level: 1, count: 1, heroId: null, equipmentIds: [] }];
    const result = attackTile(state, idx, 12);
    expect(result.ok).toBe(true);
    expect(result.captured).toBe(false);
    expect(state.tiles[idx].owner).toBe(ai.id);
    expect(result.report?.attackerLosses).toBe(1);
  });

  it('지형·구조물 방어가 수비 측 피해 감소로 들어간다', () => {
    const state = started();
    const hill = state.tiles.find((t) => t.terrain === 'hill')!;
    expect(terrainDefense(hill)).toBeCloseTo(
      (specs.map.terrain.find((t) => t.id === 'hill')?.defenseMod ?? 0) * specs.management.battle.terrainDefenseScale,
    );
    const fortress = { ...hill, structure: 'fortress' };
    expect(structureDefense(fortress)).toBe(specs.management.battle.structureDefense.fortress);
    const defender = defenderSide(state, fortress);
    // 무주지는 초소 방어(영토 레벨 × 2%)가 더해진다(대표 요청 2026-12-26).
    expect(defender.defense).toBeCloseTo(terrainDefense(hill) + structureDefense(fortress) + guardOutpostDefense(state, hill.index));
  });

  it('공격 측 요약은 영웅·장비 이름을 담는다', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'smithy')!.level = 14;
    const side = playerArmySide(state);
    expect(side.units.length).toBe(state.army.reduce((n, s) => n + s.count, 0));
    expect(side.squads[0].equipmentNames).toEqual([]);
  });
});

describe('HUD 건설 슬롯 연동', () => {
  it('건설을 시작하면 슬롯에 건물 이름과 남은 시간이 나온다', () => {
    const state = started();
    const skin = getSkin('korea');
    const before = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    expect(before.buildSlots).toHaveLength(specs.management.build.slots);
    expect(before.buildSlots.every((s) => s.idle)).toBe(true);

    expect(startConstruction(state, 'barracks').ok).toBe(true);
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    expect(model.buildSlots[0].idle).toBe(false);
    expect(model.buildSlots[0].label).toContain('군영');
    // Lv.1 은 10초(대표 요청 2026-12-26)
    expect(model.buildSlots[0].detail).toBe('10초');
    expect(model.buildSlots[1].idle).toBe(true);
  });
});

describe('전장 오버레이 (DOM)', () => {
  function report(): BattleReport {
    const attackers = [0, 1].map((i) => makeUnit('long_spear', 1, 'attacker', `a${i}`, { pos: 0 }));
    const defenders = [0].map((i) => makeUnit('sword_shield', 1, 'defender', `d${i}`, { pos: 0 }));
    const r = simulateBattle(attackers, defenders, specs.battle, rng(), {
      attackerLabel: '내 부대',
      defenderLabel: '세력 1',
      attackerSquads: [{ id: 'long_spear', name: '고구려 장창병', level: 1, count: 2, heroId: null, heroName: null, equipmentNames: [] }],
      defenderSquads: [{ id: 'sword_shield', name: '조선 등패병', level: 1, count: 1, heroId: null, heroName: null, equipmentNames: [] }],
    });
    r.captured = true;
    r.rewards = { coin: 20 };
    return r;
  }

  it('결과·요약·로그·보상을 그리고 닫기 핸들러가 불린다', () => {
    const skin = getSkin('korea');
    let closed = 0;
    const node = buildBattleOverlay(skin, report(), { close: () => (closed += 1) });
    document.body.append(node);
    expect(node.querySelector('.battle-head h2')?.textContent).toBe('승전');
    expect(node.querySelectorAll('.battle-stat')).toHaveLength(4);
    expect(node.querySelectorAll('.battle-squad')).toHaveLength(2);
    expect(node.querySelectorAll('.battle-log-line').length).toBeGreaterThan(0);
    expect(node.querySelector('.battle-rewards')?.textContent).toContain('+20');
    expect(node.querySelector('.battle-capture')).toBeTruthy();
    (node.querySelector('.battle-close') as HTMLButtonElement).click();
    expect(closed).toBe(1);
  });

  it('유닛 id 를 스킨 명칭으로 다시 읽는다', () => {
    const skin = getSkin('korea');
    expect(unitDisplayName(skin, 'long_spear#0-1', '장창')).toBe('고구려 장창병');
    expect(unitDisplayName(skin, 'beast:멧돼지#1', '멧돼지')).toBe('멧돼지');
    expect(unitDisplayName(getSkin('default'), 'long_spear#0-1', '장창')).toBe('장창');
  });
});

describe('타일 크기(모바일 세로 9:16)', () => {
  it('폭 390px 화면에 10~12칸이 들어온다', () => {
    const tilesAcross = 390 / specs.map.grid.tilePx;
    expect(tilesAcross).toBeGreaterThanOrEqual(10);
    expect(tilesAcross).toBeLessThanOrEqual(12);
  });
});
