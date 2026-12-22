// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeBeastUnit, makeUnit, simulateBattle, type Unit } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';
import {
  attachRoster,
  buildReplayTimeline,
  canReplay,
  groupKeyOf,
  projectileFor,
  replayStateAt,
  sideAlive,
  groupStatusAt,
  MAX_ADVANCE,
  REPORT_LINE_CAP,
} from '../src/core/battle-replay';
import { resolveBattle } from '../src/core/combat';
import { chooseStart, createGame } from '../src/core/game';
import { buildBattleOverlay } from '../src/ui/battle-view';
import { replayControllerOf } from '../src/ui/battle-replay-view';
import { battleStats, formatBattleClock, scoreLine } from '../src/core/battle-field';
import { heroEffectEntry } from '../src/spec';
import { getSkin } from '../src/skins';
import type { BattleReport, BattleReportLine, BattleRosterUnit } from '../src/core/types';

/**
 * 전장 리플레이 — 로그 → 재생 타임라인 변환(순수 함수)과 아레나 재생 컨트롤.
 */

function realBattle(seed = 7): { report: BattleReport; attackers: Unit[]; defenders: Unit[] } {
  const attackers = [
    ...[0, 1, 2].map((i) => makeUnit('long_spear', 3, 'attacker', `0-${i}`, { pos: 0 })),
    ...[0, 1].map((i) => makeUnit('longbow', 3, 'attacker', `1-${i}`, { pos: 1 })),
    makeUnit('catapult', 3, 'attacker', '2-0', { pos: 2 }),
  ];
  const defenders = [
    ...[0, 1].map((i) => makeUnit('sword_shield', 2, 'defender', `g0-${i}`, { pos: 0 })),
    ...[0, 1].map((i) => makeUnit('fire_bow', 2, 'defender', `g1-${i}`, { pos: 1 })),
  ];
  const report = simulateBattle(attackers, defenders, specs.battle, mulberry32(seed));
  attachRoster(report, attackers, defenders);
  return { report, attackers, defenders };
}

function line(partial: Partial<BattleReportLine> & Pick<BattleReportLine, 'attacker' | 'action'>): BattleReportLine {
  return {
    round: 1,
    attackerName: partial.attacker,
    target: '',
    targetName: '',
    damage: 0,
    skill: null,
    killed: false,
    ...partial,
  };
}

function roster(): BattleRosterUnit[] {
  return [
    { id: 'long_spear#0-0', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear' },
    { id: 'long_spear#0-1', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear' },
    { id: 'longbow#1-0', side: 'attacker', hp: 80, pos: 1, attackRange: 4, classId: 'bow' },
    { id: 'beast:멧돼지#12', side: 'defender', hp: 300, pos: 0, attackRange: 1, classId: 'monster' },
  ];
}

function synthetic(lines: BattleReportLine[], extra: Partial<BattleReport> = {}): BattleReport {
  return {
    won: true,
    rounds: lines.length ? lines[lines.length - 1].round : 0,
    lines,
    attackerLosses: 0,
    defenderLosses: 1,
    attackerUnits: 3,
    defenderUnits: 1,
    attackerSurvivors: 3,
    defenderSurvivors: 0,
    attackerLabel: '내 부대',
    defenderLabel: '야수',
    attackerSquads: [],
    defenderSquads: [],
    rewards: null,
    captured: false,
    defenderDefense: 0,
    roster: roster(),
    ...extra,
  };
}

describe('리플레이 타임라인 (순수 함수)', () => {
  it('유닛 id 를 편·병종·슬롯 부대 키로 묶는다', () => {
    expect(groupKeyOf('attacker', 'long_spear#0-3')).toBe('attacker:long_spear#0');
    expect(groupKeyOf('defender', 'long_spear#g1-2')).toBe('defender:long_spear#g1');
    expect(groupKeyOf('defender', 'long_spear#guard-12-0')).toBe('defender:long_spear#guard-12');
    expect(groupKeyOf('defender', 'beast:멧돼지#12')).toBe('defender:beast:멧돼지#12');
  });

  it('병종별 투사체를 고른다', () => {
    expect(projectileFor('longbow', 'bow', 4)).toBe('arrow');
    expect(projectileFor('fire_bow', 'bow', 4)).toBe('fire');
    expect(projectileFor('poison_bow', 'bow', 4)).toBe('poison');
    expect(projectileFor('crossbow', 'bow', 3)).toBe('bolt');
    expect(projectileFor('catapult', 'siege', 5)).toBe('stone');
    expect(projectileFor('long_spear', 'spear', 1)).toBeNull();
  });

  it('attachRoster 는 리포트의 전투 값을 바꾸지 않는다', () => {
    const attackers = [0, 1].map((i) => makeUnit('long_spear', 2, 'attacker', `0-${i}`, { pos: 0 }));
    const defenders = [makeBeastUnit({ name: '멧돼지', level: 2, hp: 400, atk: 30, moveRange: 1, attackRange: 1 }, 'defender', '5')];
    const a = simulateBattle(attackers, defenders, specs.battle, mulberry32(3));
    const b = simulateBattle(attackers, defenders, specs.battle, mulberry32(3));
    attachRoster(b, attackers, defenders);
    const { roster: added, ...rest } = b;
    expect(rest).toEqual(a);
    expect(added?.map((r) => r.id)).toEqual(['long_spear#0-0', 'long_spear#0-1', 'beast:멧돼지#5']);
    expect(added?.[0].hp).toBe(attackers[0].hpMax);
  });

  it('진형: 왼쪽 = 플레이어, 근접은 앞열·원거리는 뒷열', () => {
    const { report } = realBattle();
    const tl = buildReplayTimeline(report);
    expect(tl.leftSide).toBe('attacker');
    const spear = tl.groups.find((g) => g.soldierId === 'long_spear')!;
    const bow = tl.groups.find((g) => g.soldierId === 'longbow')!;
    const cat = tl.groups.find((g) => g.soldierId === 'catapult')!;
    const shield = tl.groups.find((g) => g.soldierId === 'sword_shield')!;
    expect(spear).toMatchObject({ left: true, lane: 'front', count: 3, ranged: false });
    expect(bow).toMatchObject({ left: true, lane: 'back', count: 2, projectile: 'arrow' });
    expect(cat).toMatchObject({ lane: 'back', projectile: 'stone' });
    expect(shield).toMatchObject({ left: false, lane: 'front' });
    // 앞열이 뒷열보다 가운데에 가깝다.
    expect(spear.x).toBeGreaterThan(bow.x);
    expect(shield.x).toBeLessThan(tl.groups.find((g) => g.soldierId === 'fire_bow')!.x);
    // 방어전이면 플레이어(수비)가 왼쪽이다.
    expect(buildReplayTimeline({ ...report, defense: true }).leftSide).toBe('defender');
  });

  it('실제 전투: 마지막 상태의 생존 수가 리포트와 100% 같다', () => {
    for (const seed of [1, 7, 42, 99]) {
      const { report } = realBattle(seed);
      const tl = buildReplayTimeline(report);
      expect(sideAlive(tl, tl.final, 'attacker')).toBe(report.attackerSurvivors);
      expect(sideAlive(tl, tl.final, 'defender')).toBe(report.defenderSurvivors);
      expect(replayStateAt(tl, tl.duration)).toEqual(tl.final);
      expect(sideAlive(tl, tl.initial, 'attacker')).toBe(report.attackerUnits);
      // 이벤트는 시간 순서이고 겹치지 않는다.
      for (let i = 1; i < tl.events.length; i += 1) {
        expect(tl.events[i].at).toBeGreaterThanOrEqual(tl.events[i - 1].at + tl.events[i - 1].duration);
      }
      expect(tl.duration).toBeGreaterThan(0);
    }
  });

  it('게임 전투(resolveBattle) 리포트에는 리플레이 명단이 붙는다', () => {
    const state = createGame('easy', 2024);
    chooseStart(state, state.startCandidates[0]);
    const w = state.mapSpec.grid.mvpWidth;
    const capital = state.factions.find((f) => f.kind === 'player')!.capital;
    const idx = [capital + 1, capital - 1, capital + w, capital - w].find((i) => state.tiles[i]);
    const report = resolveBattle(state, state.tiles[idx!]);
    expect(canReplay(report)).toBe(true);
    expect(report.roster).toHaveLength(report.attackerUnits + report.defenderUnits);
    const tl = buildReplayTimeline(report);
    expect(sideAlive(tl, tl.final, 'attacker')).toBe(report.attackerSurvivors);
    expect(sideAlive(tl, tl.final, 'defender')).toBe(report.defenderSurvivors);
  });

  it('같은 부대의 연속 공격을 하나로 묶고 HP·처치·부유 글자를 계산한다', () => {
    const lines = [
      line({ attacker: 'long_spear#0-0', action: 'move' }),
      line({ attacker: 'long_spear#0-1', action: 'move' }),
      line({ round: 2, attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 60 }),
      line({ round: 2, attacker: 'long_spear#0-1', action: 'attack', target: 'beast:멧돼지#12', damage: 40 }),
      line({ round: 2, attacker: 'beast:멧돼지#12', action: 'attack', target: 'long_spear#0-0', damage: 30 }),
      line({ round: 2, attacker: 'long_spear#0-0', action: 'heal', target: 'long_spear#0-0', damage: -10 }),
      line({ round: 3, attacker: 'longbow#1-0', action: 'skill', skill: '연사', target: 'beast:멧돼지#12', damage: 250, killed: true }),
    ];
    const tl = buildReplayTimeline(synthetic(lines));
    expect(tl.events.map((e) => e.kind)).toEqual(['move', 'melee', 'melee', 'heal', 'skill']);
    const [move, hit, counter, heal, skill] = tl.events;
    expect(move.after['attacker:long_spear#0'].advance).toBe(1);
    expect(hit).toMatchObject({ amount: 100, text: '-100', actor: 'attacker:long_spear#0', target: 'defender:beast:멧돼지#12' });
    expect(hit.after['defender:beast:멧돼지#12'].hp).toBe(200);
    expect(counter.after['attacker:long_spear#0'].hp).toBe(170);
    expect(heal).toMatchObject({ text: '+10' });
    expect(heal.after['attacker:long_spear#0'].hp).toBe(180);
    expect(skill).toMatchObject({ kills: 1, text: '-250 처치', projectile: 'arrow', skill: '연사' });
    expect(skill.after['defender:beast:멧돼지#12']).toMatchObject({ hp: 0, alive: 0 });
    // 라운드가 바뀌면 간격이 들어간다.
    expect(hit.at).toBeGreaterThan(move.at + move.duration);
    expect(replayStateAt(tl, -1)).toEqual(tl.initial);
    expect(replayStateAt(tl, hit.at)['defender:beast:멧돼지#12'].hp).toBe(200);
  });

  it('회피·기절·약화는 피해 없이 상태 글자만 띄운다', () => {
    const lines = [
      line({ attacker: 'beast:멧돼지#12', action: 'evade', target: 'long_spear#0-0' }),
      line({ attacker: 'longbow#1-0', action: 'stun', target: 'beast:멧돼지#12' }),
      line({ attacker: 'longbow#1-0', action: 'debuff', target: 'beast:멧돼지#12' }),
    ];
    const tl = buildReplayTimeline(synthetic(lines, { defenderLosses: 0, defenderSurvivors: 1, won: false }));
    expect(tl.events.map((e) => [e.kind, e.text, e.amount])).toEqual([
      ['evade', '회피', 0],
      ['stun', '기절', 0],
      ['debuff', '약화', 0],
    ]);
    expect(tl.final['defender:beast:멧돼지#12']).toMatchObject({ hp: 300, alive: 1 });
  });

  it('로그에 없는 죽음(반사 피해 등)은 마무리 이벤트로 리포트와 맞춘다', () => {
    const lines = [line({ attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 290 })];
    const tl = buildReplayTimeline(synthetic(lines));
    const settle = tl.events[tl.events.length - 1];
    expect(settle.kind).toBe('settle');
    expect(tl.final['defender:beast:멧돼지#12'].alive).toBe(0);
    expect(sideAlive(tl, tl.final, 'attacker')).toBe(3);
  });

  it('보호막으로 로그 피해가 HP 를 넘어도 처치 전에는 1 로 버틴다', () => {
    const lines = [line({ attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 999 })];
    const tl = buildReplayTimeline(synthetic(lines, { defenderLosses: 0, defenderSurvivors: 1, won: false }));
    expect(tl.events[0].after['defender:beast:멧돼지#12']).toMatchObject({ hp: 1, alive: 1 });
  });

  it('400줄 제한으로 잘린 로그는 로그에 안 나오는 유닛부터 미리 쓰러뜨린다', () => {
    const lines: BattleReportLine[] = [];
    while (lines.length < REPORT_LINE_CAP) {
      lines.push(line({ round: 5 + Math.floor(lines.length / 10), attacker: 'longbow#1-0', action: 'attack', target: 'beast:멧돼지#12', damage: 0 }));
    }
    const report = synthetic(lines, { attackerLosses: 2, attackerSurvivors: 1, defenderLosses: 0, defenderSurvivors: 1, won: false });
    const tl = buildReplayTimeline(report);
    expect(tl.truncated).toBe(true);
    expect(tl.initial['attacker:long_spear#0'].alive).toBe(0);
    expect(tl.initial['attacker:longbow#1'].alive).toBe(1);
    expect(sideAlive(tl, tl.final, 'attacker')).toBe(1);
  });

  it('전진 걸음은 최대치에서 멈춘다', () => {
    const lines = Array.from({ length: 6 }, (_, i) => line({ round: i + 1, attacker: 'long_spear#0-0', action: 'move' }));
    const tl = buildReplayTimeline(synthetic(lines, { defenderLosses: 0, defenderSurvivors: 1, won: false }));
    expect(tl.final['attacker:long_spear#0'].advance).toBe(MAX_ADVANCE);
  });

  it('명단이 없는 예전 리포트는 리플레이하지 않는다', () => {
    const report = synthetic([], { roster: undefined });
    expect(canReplay(report)).toBe(false);
    expect(buildReplayTimeline(report).groups).toHaveLength(0);
  });
});

describe('유닛 상태창 데이터 (효과 구간)', () => {
  function statusRoster(): BattleRosterUnit[] {
    return [
      { id: 'long_spear#0-0', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear', name: '장창', atk: 30, lifestealPct: 15, heroId: 'hero_016', heroName: '손상향' },
      { id: 'long_spear#0-1', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear', name: '장창', atk: 30, lifestealPct: 15 },
      { id: 'longbow#1-0', side: 'attacker', hp: 80, pos: 1, attackRange: 4, classId: 'bow', name: '장궁', atk: 40, heroId: 'hero_012', heroName: '백기' },
      { id: 'beast:멧돼지#12', side: 'defender', hp: 300, pos: 0, attackRange: 1, classId: 'monster', name: '멧돼지', atk: 50, shield: 50 },
    ];
  }

  it('명단에 상태창 능력치(공격력·흡혈·보호막·영웅)가 기록된다', () => {
    const { report, attackers } = realBattle();
    const r = report.roster![0];
    expect(r).toMatchObject({ name: attackers[0].name, level: 3, atk: attackers[0].atk, attackSpeed: attackers[0].attackSpeed, moveRange: attackers[0].moveRange, shield: attackers[0].shield });
    expect(r.lifestealPct).toBe(Math.round(attackers[0].mods.lifesteal * 1000) / 10);
  });

  it('기절·약화는 영웅 스펙의 지속 라운드만큼, 흡혈당함은 맞은 합과 다음 합까지 표시된다', () => {
    const stunDur = heroEffectEntry('hero_016')!.effects.find((e) => e.kind === 'stunEvery')!.durationRounds!;
    const debuff = heroEffectEntry('hero_012')!.effects.find((e) => e.kind === 'debuffEnemyAtkEvery')!;
    const lines = [
      line({ round: 2, attacker: 'long_spear#0-0', action: 'stun', target: 'beast:멧돼지#12' }),
      line({ round: 3, attacker: 'longbow#1-0', action: 'debuff', target: 'beast:멧돼지#12' }),
      line({ round: 4, attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 30 }),
      line({ round: 5, attacker: 'long_spear#0-1', action: 'attack', target: 'beast:멧돼지#12', damage: 30 }),
    ];
    const tl = buildReplayTimeline(synthetic(lines, { roster: statusRoster(), defenderLosses: 0, defenderSurvivors: 1, won: false }));
    const beast = 'defender:beast:멧돼지#12';
    const kinds = (round: number) => groupStatusAt(tl, beast, round).map((s) => s.kind);
    expect(kinds(1)).toEqual(['shield']);
    expect(kinds(2)).toContain('stun');
    expect(groupStatusAt(tl, beast, 2).find((s) => s.kind === 'stun')).toMatchObject({ until: 2 + stunDur - 1, sources: ['손상향'] });
    expect(kinds(2 + stunDur)).not.toContain('stun');
    expect(groupStatusAt(tl, beast, 3).find((s) => s.kind === 'debuff')).toMatchObject({ value: debuff.value, until: 3 + debuff.durationRounds!, sources: ['백기'] });
    // 흡혈당함: 4합 피격 → 4~5합, 5합 피격(다른 출처) → 5~6합. 7합에는 없다.
    expect(groupStatusAt(tl, beast, 4).find((s) => s.kind === 'drained')).toMatchObject({ value: 15, sources: ['손상향'] });
    expect(groupStatusAt(tl, beast, 6).find((s) => s.kind === 'drained')).toMatchObject({ until: 6, sources: ['장창'] });
    expect(kinds(7)).not.toContain('drained');
    // 보호막 50 은 4합 30 + 5합 30 피해로 5합에 다 깎인다.
    expect(kinds(5)).toContain('shield');
    expect(kinds(6)).not.toContain('shield');
    // 상시 흡혈(15%)은 공격 부대에 끝까지 붙어 있다.
    expect(groupStatusAt(tl, 'attacker:long_spear#0', 5).find((s) => s.kind === 'lifesteal')).toMatchObject({ units: 2, value: 15 });
  });

  it('쓰러진 유닛의 효과는 그 합부터 보이지 않는다', () => {
    const lines = [
      line({ round: 1, attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 40 }),
      line({ round: 2, attacker: 'long_spear#0-0', action: 'attack', target: 'beast:멧돼지#12', damage: 400, killed: true }),
    ];
    const tl = buildReplayTimeline(synthetic(lines, { roster: statusRoster() }));
    expect(tl.deaths['beast:멧돼지#12']).toBe(2);
    expect(groupStatusAt(tl, 'defender:beast:멧돼지#12', 1).map((s) => s.kind)).toContain('drained');
    expect(groupStatusAt(tl, 'defender:beast:멧돼지#12', 2)).toEqual([]);
  });
});

describe('전장 아레나 (DOM)', () => {
  it('아레나·부대·HP바·컨트롤을 그리고, 재생하면 리포트 결과로 끝난다', () => {
    const skin = getSkin('korea');
    const { report } = realBattle(11);
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    document.body.append(node);
    expect(node.querySelector('.battle-arena')).toBeTruthy();
    const tl = buildReplayTimeline(report);
    expect(node.querySelectorAll('.replay-unit')).toHaveLength(tl.groups.length);
    expect(node.querySelectorAll('.replay-unit.left')).toHaveLength(tl.groups.filter((g) => g.left).length);
    expect(node.querySelectorAll('.replay-hp-fill')).toHaveLength(tl.groups.length);
    expect(node.querySelectorAll('[data-action="replay-speed"]')).toHaveLength(3);
    expect(node.querySelector('[data-action="replay-skip"]')).toBeTruthy();
    // 오른쪽(적) 병사 그림은 좌우 반전
    const rightImg = node.querySelector('.replay-unit.right .replay-sprite');
    if (rightImg) expect(rightImg.classList.contains('flip')).toBe(true);

    const ctl = replayControllerOf(node)!;
    expect(ctl).toBeTruthy();
    ctl.setSpeed(4);
    expect(node.querySelector('[data-speed="4"]')?.classList.contains('active')).toBe(true);
    ctl.play();
    let guard = 0;
    while (!ctl.finished && guard < 10000) {
      ctl.advance(100);
      guard += 1;
    }
    expect(ctl.finished).toBe(true);
    expect(ctl.state()).toEqual(tl.final);
    expect(node.querySelector('.battle-replay')?.getAttribute('data-state')).toBe('done');
    const deadGroups = tl.groups.filter((g) => tl.final[g.key].alive === 0).length;
    expect(node.querySelectorAll('.replay-unit.dead')).toHaveLength(deadGroups);
    node.remove();
    ctl.setSpeed(1);
  });

  it('격자 전장: 체커 격자·입구 길·깃발, 하단 줄 `생존 | 남은 시간 (배속) | 생존`, 좌하단 뒤로가기', () => {
    const skin = getSkin('korea');
    const { report } = realBattle(11);
    let closed = 0;
    const node = buildBattleOverlay(skin, report, { close: () => (closed += 1) });
    const tl = buildReplayTimeline(report);
    expect(node.querySelector('.arena-grid')).toBeTruthy();
    expect(node.querySelectorAll('.arena-gate')).toHaveLength(4);
    const mode = node.querySelector<HTMLElement>('.battle-replay')!.dataset.mode;
    expect(['field', 'siege', 'boss']).toContain(mode);
    if (mode !== 'boss') expect(node.querySelector('.arena-flag')).toBeTruthy();
    // 머리 위 레벨 배지 + HP 바, 발 아래 이름표
    expect(node.querySelectorAll('.unit-level').length).toBeGreaterThan(0);
    expect(node.querySelectorAll('.replay-unit .unit-tags .replay-hp')).toHaveLength(tl.groups.length);
    const left = sideAlive(tl, tl.initial, tl.leftSide);
    const right = sideAlive(tl, tl.initial, tl.leftSide === 'attacker' ? 'defender' : 'attacker');
    expect(node.querySelector('.replay-scoreline')!.textContent).toBe(scoreLine(left, tl.duration, 1, right));
    node.querySelector<HTMLElement>('[data-action="replay-back"]')!.click();
    expect(closed).toBe(1);
  });

  it('결과 바로보기 → 전투 통계 탭: 총합·부대별 9칸 아이콘(전사 회색)·소요 시간', () => {
    const skin = getSkin('korea');
    const { report } = realBattle(11);
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    const tl = buildReplayTimeline(report);
    node.querySelector<HTMLElement>('[data-action="replay-skip"]')!.click();
    expect(node.querySelector<HTMLElement>('.battle-replay')!.dataset.tab).toBe('stats');
    expect(node.querySelector<HTMLElement>('.replay-stats')!.hidden).toBe(false);
    expect(node.querySelector<HTMLElement>('.battle-arena')!.hidden).toBe(true);
    const rows = node.querySelectorAll('.stats-row');
    expect(rows).toHaveLength(tl.groups.length);
    const stats = battleStats(tl);
    for (const g of stats.groups) {
      const row = node.querySelector(`.stats-row[data-group="${g.key}"]`)!;
      expect(row.querySelectorAll('.soldier-icon')).toHaveLength(Math.min(9, g.count));
      expect(row.querySelectorAll('.soldier-icon.dead')).toHaveLength(g.icons.filter((i) => i === 'dead').length);
    }
    expect(node.querySelector('.stats-time b')!.textContent).toBe(formatBattleClock(tl.duration));
    // 전장 탭으로 돌아가기
    node.querySelector<HTMLElement>('[data-action="replay-tab"][data-tab="field"]')!.click();
    expect(node.querySelector<HTMLElement>('.battle-arena')!.hidden).toBe(false);
  });

  it('결과 바로보기는 마지막 상태로 건너뛰고, 텍스트 로그는 접기/펼치기 탭으로 남는다', () => {
    const skin = getSkin('default');
    const { report } = realBattle(5);
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    document.body.append(node);
    const ctl = replayControllerOf(node)!;
    (node.querySelector('[data-action="replay-skip"]') as HTMLButtonElement).click();
    expect(ctl.finished).toBe(true);
    expect(ctl.playing).toBe(false);
    const tl = buildReplayTimeline(report);
    expect(ctl.state()).toEqual(tl.final);
    const counts = [...node.querySelectorAll('.replay-count')].map((n) => n.textContent);
    expect(counts).toEqual(tl.groups.map((g) => `${tl.final[g.key].alive}/${g.count}`));

    const log = node.querySelector('.battle-log') as HTMLElement;
    const tab = node.querySelector('[data-action="toggle-battle-log"]') as HTMLButtonElement;
    const before = log.hidden;
    tab.click();
    expect(log.hidden).toBe(!before);
    expect(node.querySelectorAll('.battle-log-line').length).toBeGreaterThan(0);
    // 같은 리포트로 다시 그리면 재생 위치(끝)를 이어 간다.
    const again = buildBattleOverlay(skin, report, { close: () => undefined });
    expect(replayControllerOf(again)!.finished).toBe(true);
    node.remove();
    tab.click();
  });

  it('어떤 부대든 누르면 상태창(그림·이름·HP·공격력·효과 아이콘)이 열린다', () => {
    const skin = getSkin('korea');
    const { report } = realBattle(13);
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    document.body.append(node);
    const ctl = replayControllerOf(node)!;
    ctl.pause();
    const panel = node.querySelector('.replay-status') as HTMLElement;
    expect(panel.hidden).toBe(true);
    const units = [...node.querySelectorAll<HTMLElement>('.replay-unit')];
    for (const unit of units) {
      unit.click();
      expect(panel.hidden).toBe(false);
      expect(panel.dataset.group).toBe(unit.dataset.group);
      expect(unit.classList.contains('selected')).toBe(true);
      expect(panel.querySelector('.status-title strong')?.textContent).toBeTruthy();
      expect(panel.querySelector('[data-stat="hp"] .stat-value')?.textContent).toMatch(/^\d+\/\d+$/);
      const group = ctl.timeline.groups.find((g) => g.key === unit.dataset.group)!;
      expect(panel.querySelector('[data-stat="atk"] .stat-value')?.textContent).toBe(String(ctl.timeline.roster[group.unitId].atk));
    }
    // 상태창은 재생에 맞춰 갱신되고, 같은 부대를 다시 누르거나 ✕ 로 닫는다.
    const first = units[0];
    first.click();
    ctl.skip();
    const key = first.dataset.group!;
    expect(panel.querySelector('[data-stat="troops"] .stat-value')?.textContent).toBe(`${ctl.timeline.final[key].alive}/${ctl.timeline.groups.find((g) => g.key === key)!.count}`);
    first.click();
    expect(panel.hidden).toBe(true);
    units[1].click();
    (panel.querySelector('[data-action="close-unit-status"]') as HTMLButtonElement).click();
    expect(panel.hidden).toBe(true);
    node.remove();
  });

  it('효과가 걸린 부대는 상태창에 효과 아이콘이 보인다', () => {
    const skin = getSkin('korea');
    const lines = [line({ round: 2, attacker: 'long_spear#0-0', action: 'stun', target: 'beast:멧돼지#12' })];
    const roster: BattleRosterUnit[] = [
      { id: 'long_spear#0-0', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear', atk: 30, lifestealPct: 12, heroId: 'hero_016', heroName: '손상향' },
      { id: 'beast:멧돼지#12', side: 'defender', hp: 300, pos: 0, attackRange: 1, classId: 'monster', atk: 50 },
    ];
    const report = synthetic(lines, { roster, attackerUnits: 1, attackerSurvivors: 1, defenderLosses: 0, defenderSurvivors: 1, won: false });
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    const ctl = replayControllerOf(node)!;
    ctl.skip();
    ctl.select('defender:beast:멧돼지#12');
    const stun = node.querySelector('.replay-status [data-status="stun"]');
    expect(stun?.querySelector('svg')).toBeTruthy();
    expect(stun?.textContent).toContain('기절');
    ctl.select('attacker:long_spear#0');
    expect(node.querySelector('.replay-status [data-status="lifesteal"]')?.textContent).toContain('12%');
  });

  it('명단 없는 리포트는 아레나 없이 기존 로그만 보여 준다', () => {
    const skin = getSkin('steppe');
    const { report } = realBattle(3);
    delete report.roster;
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    expect(node.querySelector('.battle-arena')).toBeNull();
    expect(node.querySelectorAll('.battle-log-line').length).toBeGreaterThan(0);
  });
});
