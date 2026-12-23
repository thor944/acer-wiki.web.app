// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { makeBeastUnit, makeUnit, simulateBattle, type Unit } from '../src/core/battle';
import { mulberry32 } from '../src/core/rng';
import { attachRoster } from '../src/core/battle-replay';
import { buildReplayArena, replayControllerOf } from '../src/ui/battle-replay-view';
import { actorMotion, attackStyleOf, SOLDIER_ATTACK_STYLES, buffRays, buffTone, lungeOffset, NOCK_RELEASE_AT, nockTiming, nocks, shotAngle, shotArcs } from '../src/ui/battle-motion';
import { getSkin } from '../src/skins';
import type { BattleReport, BattleReportLine, BattleRosterUnit } from '../src/core/types';

/**
 * 전장 리플레이 모션(영상 2~5번: 짐승·병사 공격과 이동, 버프, 병사 공격, 궁수 공격).
 * 전투 결과는 그대로 두고 연출용 클래스만 바뀌는지 본다.
 */

describe('병종별 공격 모양', () => {
  it('병사 26종 모두 공격 모양이 정해져 있다(스펙과 표가 어긋나지 않는다)', () => {
    const ids = specs.soldiers.soldiers.map((x) => x.id);
    expect(ids.length).toBeGreaterThanOrEqual(26);
    for (const id of ids) expect(SOLDIER_ATTACK_STYLES[id], id).toBeTruthy();
    for (const id of Object.keys(SOLDIER_ATTACK_STYLES)) expect(ids).toContain(id);
  });

  it('무기에 맞는 몸짓: 창 찌르기·쌍창 두 번·장병기 휘두르기·도끼/망치 내려찍기·방패 밀기·기병 돌진', () => {
    const melee = (id: string) => actorMotion('melee', false, null, attackStyleOf(id, undefined, false));
    expect(melee('long_spear')).toBe('lunge');
    expect(melee('long_pike')).toBe('lunge');
    expect(melee('spear_shield')).toBe('lunge');
    expect(melee('twin_spear')).toBe('lunge-double');
    for (const id of ['ji_halberd', 'mo_dao', 'long_sword', 'greatsword_shield']) expect(melee(id)).toBe('swing');
    expect(melee('axe_shield')).toBe('chop');
    expect(melee('mace_shield')).toBe('chop');
    expect(melee('sword_shield')).toBe('shove');
    expect(melee('heavy_shield')).toBe('shove');
    for (const id of ['cavalry_sword', 'cavalry_spear', 'cavalry_saber', 'heavy_cavalry', 'cavalry_axe', 'cavalry_bow']) expect(melee(id)).toBe('charge');
  });

  it('원거리: 활은 당겨 쏘기, 기병 활은 출렁이며, 쇠뇌는 반동·감기, 쇠뇌차는 큰 반동, 투석차는 던지기', () => {
    const ranged = (id: string, p: 'arrow' | 'bolt' | 'stone' | 'fire' | 'poison') => actorMotion('ranged', false, p, attackStyleOf(id, undefined, false));
    expect(ranged('longbow', 'arrow')).toBe('shoot');
    expect(ranged('hunter', 'arrow')).toBe('shoot');
    expect(ranged('fire_bow', 'fire')).toBe('shoot');
    expect(ranged('poison_bow', 'poison')).toBe('shoot');
    expect(ranged('cavalry_bow', 'arrow')).toBe('shoot-horse');
    expect(ranged('crossbow', 'bolt')).toBe('crank');
    expect(ranged('heavy_crossbow', 'bolt')).toBe('crank');
    expect(ranged('ballista_cart', 'bolt')).toBe('recoil');
    expect(ranged('catapult', 'stone')).toBe('lob');
  });

  it('적중 자국과 돌진 거리: 기병은 멀리·먼지, 짐승은 발톱, 모르는 병사는 병과로', () => {
    expect(attackStyleOf('long_spear', 'spear', false).impact).toBe('thrust');
    expect(attackStyleOf('twin_spear', 'spear', false).impact).toBe('double');
    expect(attackStyleOf('mace_shield', 'shield', false).impact).toBe('smash');
    expect(attackStyleOf('mo_dao', 'spear', false).impact).toBe('cleave');
    const horse = attackStyleOf('cavalry_spear', 'cavalry', false);
    expect(horse.reach).toBeGreaterThan(attackStyleOf('long_spear', 'spear', false).reach);
    expect(horse.dust).toBe(true);
    expect(attackStyleOf('anything', 'monster', true).impact).toBe('claw');
    expect(attackStyleOf('anything', 'monster', true).melee).toBe('lunge-beast');
    expect(attackStyleOf('new_unit', 'cavalry', false).melee).toBe('charge');
    expect(attackStyleOf('new_unit', undefined, false).melee).toBe('lunge');
  });
});

describe('모션 선택 (순수 함수)', () => {
  it('짐승은 일어섰다 덮치고, 병사는 찌르고, 원거리는 쏘고, 돌은 던진다', () => {
    expect(actorMotion('melee', true, null)).toBe('lunge-beast');
    expect(actorMotion('melee', false, null)).toBe('lunge');
    expect(actorMotion('ranged', false, 'arrow')).toBe('shoot');
    expect(actorMotion('ranged', false, 'poison')).toBe('shoot');
    expect(actorMotion('ranged', false, 'stone')).toBe('lob');
    expect(actorMotion('skill', false, 'arrow')).toBe('shoot');
    expect(actorMotion('skill', false, null)).toBe('lunge');
    expect(actorMotion('heal', false, null)).toBe('cast');
    expect(actorMotion('move', false, null)).toBeNull();
    expect(actorMotion('evade', true, null)).toBeNull();
  });

  it('화살은 곧게, 돌만 포물선으로 난다', () => {
    expect(shotArcs('arrow')).toBe(false);
    expect(shotArcs('bolt')).toBe(false);
    expect(shotArcs('fire')).toBe(false);
    expect(shotArcs('stone')).toBe(true);
  });

  it('장전: 화살류만 메기고, 시위를 놓는 시각은 적중 전이며 적중 시각은 그대로다', () => {
    expect(nocks('arrow')).toBe(true);
    expect(nocks('poison')).toBe(true);
    expect(nocks('fire')).toBe(true);
    expect(nocks('bolt')).toBe(true);
    expect(nocks('stone')).toBe(false);
    expect(nocks(null)).toBe(false);
    // 원거리 640ms × 0.6 = 384ms 에 적중
    const t = nockTiming(384);
    expect(t.launch).toBe(211);
    expect(t.launch).toBeLessThan(384);
    expect(t.total).toBe(Math.round(211 / NOCK_RELEASE_AT));
    expect(t.total).toBeGreaterThan(384);
    expect(nockTiming(-5)).toEqual({ launch: 0, total: 0 });
  });

  it('화살 각도: 오른쪽 0°, 아래 90°, 위 -90°, 왼쪽 180°', () => {
    expect(shotAngle({ x: 10, y: 10 }, { x: 20, y: 10 })).toBe(0);
    expect(shotAngle({ x: 10, y: 10 }, { x: 10, y: 30 })).toBe(90);
    expect(shotAngle({ x: 50, y: 80 }, { x: 50, y: 20 })).toBe(-90);
    expect(shotAngle({ x: 30, y: 10 }, { x: 10, y: 10 })).toBe(180);
    expect(shotAngle({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(0);
  });

  it('돌진은 대상 쪽으로, 준비 동작은 반대쪽으로 조금 물러선다', () => {
    // 한 칸(11.1%) 위의 대상 → 상자 높이의 45% 만큼 위로, 준비 때 그 18% 만큼 아래로
    const off = lungeOffset({ x: 50, y: 50 }, { x: 50, y: 50 - 100 / 9 }, 100 / 9);
    expect(off.x).toBe(0);
    expect(off.y).toBe(-45);
    expect(off.backY).toBe(8.1);
    expect(off.backX).toBe(0);
    expect(lungeOffset({ x: 0, y: 0 }, { x: 10, y: 0 }, 0)).toEqual({ x: 0, y: 0, backX: 0, backY: 0 });
  });

  it('버프 색: 스킬 = 금빛, 회복 = 연두, 그 밖엔 없음', () => {
    expect(buffTone('skill')).toBe('gold');
    expect(buffTone('heal')).toBe('heal');
    expect(buffTone('melee')).toBeNull();
  });

  it('버프 빛줄기는 몸통 안(18~82%)에 결정적으로 흩어진다', () => {
    const rays = buffRays(6);
    expect(rays).toHaveLength(6);
    expect(buffRays(6)).toEqual(rays);
    for (const r of rays) {
      expect(r.x).toBeGreaterThanOrEqual(18);
      expect(r.x).toBeLessThanOrEqual(82);
      expect(r.delay).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(rays.map((r) => r.x)).size).toBeGreaterThan(3);
  });
});

function battle(attackers: Unit[], defenders: Unit[], seed: number): BattleReport {
  const report = simulateBattle(attackers, defenders, specs.battle, mulberry32(seed));
  attachRoster(report, attackers, defenders);
  return report;
}

/** 아주 잘게 재생하며 몸통·효과 클래스를 모은다. */
function playAndCollect(report: BattleReport): { body: Set<string>; fx: Set<string>; shots: string[]; nocks: number; launches: [number, number][]; maxShots: number; leftShots: number } {
  const arena = buildReplayArena(getSkin('korea'), report, (_id, fb) => fb, { autoplay: false, restart: true })!;
  document.body.append(arena);
  const ctl = replayControllerOf(arena)!;
  const body = new Set<string>();
  const fx = new Set<string>();
  const shots: string[] = [];
  const launches: [number, number][] = [];
  let nockCount = 0;
  let maxShots = 0;
  ctl.setSpeed(1);
  ctl.play();
  let guard = 0;
  while (!ctl.finished && guard < 20000) {
    ctl.advance(25);
    guard += 1;
    arena.querySelectorAll<HTMLElement>('.replay-body').forEach((b) => b.classList.forEach((c) => body.add(c)));
    arena.querySelectorAll<HTMLElement>('.arena-fx > *').forEach((n) => {
      const buff = n.classList.contains('replay-buff');
      n.classList.forEach((c) => fx.add(buff ? `buff:${c}` : c));
      if (n.classList.contains('replay-shot')) {
        shots.push(n.style.getPropertyValue('--shot-rot'));
        if (n.classList.contains('nocked')) launches.push([parseInt(n.style.getPropertyValue('--launch-ms'), 10), parseInt(n.style.getPropertyValue('--fly-ms'), 10)]);
      }
    });
    maxShots = Math.max(maxShots, arena.querySelectorAll('.replay-shot').length);
    nockCount += arena.querySelectorAll('.replay-body > .replay-nock .nock-arrow').length;
  }
  expect(ctl.finished).toBe(true);
  const leftShots = arena.querySelectorAll('.replay-shot').length;
  arena.remove();
  return { body, fx, shots, nocks: nockCount, launches, maxShots, leftShots };
}

describe('전장 모션 (DOM)', () => {
  it('짐승 전투: 짐승은 덮치기, 병사는 찌르기, 피격 번쩍', () => {
    const attackers = [0, 1, 2].map((i) => makeUnit('long_spear', 3, 'attacker', `0-${i}`, { pos: 0 }));
    const defenders = [
      makeBeastUnit({ name: '멧돼지', level: 3, hp: 900, atk: 40, moveRange: 1, attackRange: 1 }, 'defender', '5'),
      makeBeastUnit({ name: '곰', level: 3, hp: 900, atk: 40, moveRange: 1, attackRange: 1 }, 'defender', '6'),
    ];
    const { body } = playAndCollect(battle(attackers, defenders, 3));
    expect(body.has('lunge-beast')).toBe(true);
    expect(body.has('lunge')).toBe(true);
    expect(body.has('hit')).toBe(true);
  });

  it('궁수 전투: 시위 당기기 + 대상 쪽으로 기운 곧은 화살, 투석은 포물선', () => {
    const attackers = [
      ...[0, 1].map((i) => makeUnit('longbow', 3, 'attacker', `1-${i}`, { pos: 1 })),
      makeUnit('catapult', 3, 'attacker', '2-0', { pos: 2 }),
      makeUnit('long_spear', 3, 'attacker', '0-0', { pos: 0 }),
    ];
    const defenders = [0, 1].map((i) => makeUnit('sword_shield', 2, 'defender', `g0-${i}`, { pos: 0 }));
    const { body, fx, shots, nocks: nockCount, launches, maxShots, leftShots } = playAndCollect(battle(attackers, defenders, 7));
    // 맞은 화살은 바로 지운다: 전장에 남는 화살은 날고 있는 것뿐(동시에 2~3발 이하), 끝나면 하나도 없다.
    expect(leftShots).toBe(0);
    expect(maxShots).toBeLessThanOrEqual(3);
    // 장전: 궁수 몸통에 손 화살이 붙고, 화살은 시위를 놓은 뒤(적중 전) 떠난다.
    expect(nockCount).toBeGreaterThan(0);
    expect(fx.has('nocked')).toBe(true);
    for (const [launch, fly] of launches) {
      expect(launch).toBeGreaterThan(0);
      expect(launch).toBeLessThan(fly);
    }
    expect(body.has('shoot')).toBe(true);
    expect(fx.has('straight')).toBe(true);
    expect(shots.length).toBeGreaterThan(0);
    for (const rot of shots) expect(rot).toMatch(/^-?\d+deg$/);
    if (fx.has('stone')) expect(fx.has('arcing')).toBe(true);
  });
});

function line(p: Partial<BattleReportLine> & Pick<BattleReportLine, 'attacker' | 'action'>): BattleReportLine {
  return { round: 1, attackerName: p.attacker, target: '', targetName: '', damage: 0, skill: null, killed: false, ...p };
}

function scripted(lines: BattleReportLine[]): BattleReport {
  const roster: BattleRosterUnit[] = [
    { id: 'long_spear#0-0', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear' },
    { id: 'long_spear#0-1', side: 'attacker', hp: 100, pos: 0, attackRange: 1, classId: 'spear' },
    { id: 'beast:멧돼지#12', side: 'defender', hp: 300, pos: 0, attackRange: 1, classId: 'monster' },
  ];
  return {
    won: false,
    rounds: lines[lines.length - 1].round,
    lines,
    attackerLosses: 0,
    defenderLosses: 0,
    attackerUnits: 2,
    defenderUnits: 1,
    attackerSurvivors: 2,
    defenderSurvivors: 1,
    attackerLabel: '내 부대',
    defenderLabel: '야수',
    attackerSquads: [],
    defenderSquads: [],
    rewards: null,
    captured: false,
    defenderDefense: 0,
    roster,
  };
}

describe('전장 모션 — 이동·버프 (각본 전투)', () => {
  it('칸 이동은 깡충 걸음, 스킬은 금빛 반짝이·빛줄기, 회복은 시전 후 대상에 연두 빛줄기', () => {
    const report = scripted([
      line({ round: 1, attacker: 'long_spear#0-0', action: 'move' }),
      line({ round: 1, attacker: 'long_spear#0-1', action: 'move' }),
      line({ round: 2, attacker: 'long_spear#0-0', action: 'skill', skill: '돌격', target: 'beast:멧돼지#12', targetName: '멧돼지', damage: 20 }),
      line({ round: 2, attacker: 'beast:멧돼지#12', action: 'attack', target: 'long_spear#0-0', targetName: '장창병', damage: 15 }),
      line({ round: 3, attacker: 'long_spear#0-1', action: 'heal', target: 'long_spear#0-0', targetName: '장창병', damage: -10 }),
    ]);
    const { body, fx } = playAndCollect(report);
    expect(body.has('step')).toBe(true);
    expect(body.has('lunge-beast')).toBe(true);
    expect(body.has('cast')).toBe(true);
    expect(fx.has('buff:cast')).toBe(true);
    expect(fx.has('buff:gold')).toBe(true);
    expect(fx.has('buff:heal')).toBe(true);
    expect(fx.has('buff:aura')).toBe(true);
  });
});

describe('전장 모션 — 병종별 근접 공격 (DOM)', () => {
  it('쌍창·장과·도끼·방패·기병이 각자 다른 몸짓과 적중 자국으로 싸운다', () => {
    const ids = ['twin_spear', 'ji_halberd', 'axe_shield', 'heavy_shield', 'cavalry_axe', 'mace_shield'];
    const attackers = ids.map((id, i) => makeUnit(id, 3, 'attacker', `${i}-0`, { pos: i % 3 }));
    const defenders = [
      makeBeastUnit({ name: '곰', level: 5, hp: 6000, atk: 30, moveRange: 1, attackRange: 1 }, 'defender', '7'),
      ...[0, 1].map((i) => makeUnit('sword_shield', 3, 'defender', `g0-${i}`, { pos: 0 })),
    ];
    const { body, fx } = playAndCollect(battle(attackers, defenders, 5));
    for (const m of ['lunge-double', 'swing', 'chop', 'shove', 'charge']) expect(body.has(m), m).toBe(true);
    for (const m of ['mark-double', 'mark-cleave', 'mark-smash', 'mark-shove', 'mark-claw']) expect(fx.has(m), m).toBe(true);
    expect(fx.has('replay-dust')).toBe(true);
  });

  it('쇠뇌는 반동·감기 몸짓과 홈에 밀어 넣는 장전, 기병 활은 출렁이며 쏜다', () => {
    const attackers = [makeUnit('crossbow', 3, 'attacker', '0-0', { pos: 1 }), makeUnit('cavalry_bow', 3, 'attacker', '1-0', { pos: 1 }), makeUnit('long_spear', 3, 'attacker', '2-0', { pos: 0 })];
    const defenders = [0, 1].map((i) => makeUnit('sword_shield', 3, 'defender', `g0-${i}`, { pos: 0 }));
    const report = battle(attackers, defenders, 9);
    const arena = buildReplayArena(getSkin('korea'), report, (_id, fb) => fb, { autoplay: false, restart: true })!;
    document.body.append(arena);
    const ctl = replayControllerOf(arena)!;
    const seen = new Set<string>();
    ctl.setSpeed(1);
    ctl.play();
    let guard = 0;
    while (!ctl.finished && guard < 20000) {
      ctl.advance(25);
      guard += 1;
      arena.querySelectorAll<HTMLElement>('.replay-body').forEach((b) => b.classList.forEach((c) => seen.add(c)));
      if (arena.querySelector('.replay-nock.load')) seen.add('nock-load');
    }
    arena.remove();
    expect(seen.has('crank')).toBe(true);
    expect(seen.has('nock-load')).toBe(true);
    expect(seen.has('shoot-horse')).toBe(true);
  });
});
