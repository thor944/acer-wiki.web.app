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
  MAX_ADVANCE,
  REPORT_LINE_CAP,
} from '../src/core/battle-replay';
import { resolveBattle } from '../src/core/combat';
import { chooseStart, createGame } from '../src/core/game';
import { buildBattleOverlay } from '../src/ui/battle-view';
import { replayControllerOf } from '../src/ui/battle-replay-view';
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

  it('명단 없는 리포트는 아레나 없이 기존 로그만 보여 준다', () => {
    const skin = getSkin('steppe');
    const { report } = realBattle(3);
    delete report.roster;
    const node = buildBattleOverlay(skin, report, { close: () => undefined });
    expect(node.querySelector('.battle-arena')).toBeNull();
    expect(node.querySelectorAll('.battle-log-line').length).toBeGreaterThan(0);
  });
});
