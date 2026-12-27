import type { BattleAction, BattleReport, BattleReportLine, BattleRosterUnit } from './types';
import { kv, type Unit } from './battle';
import { heroEffectEntry } from '../spec';
import { groupKeyOf } from './battle-grid';
import { FIELD_ROWS, type FieldCell } from './battle-field';

/**
 * 전장 리플레이 — 기존 `BattleReport` 를 시각 재생용 타임라인으로 바꾸는 순수 함수 모음.
 *
 * - 전투 계산(`battle.ts`)은 건드리지 않는다. 로그 줄과 출전 명단(`report.roster`)만 읽는다.
 * - 화면은 부대(같은 편·같은 병종·같은 슬롯) 단위로 묶어 HP 합계와 남은 유닛 수를 보여 준다.
 * - 로그에 남지 않는 피해(반사 등)나 400줄 제한으로 잘린 앞부분이 있어도,
 *   마지막 상태의 생존 수는 리포트의 생존 수와 반드시 같게 맞춘다.
 */

export type ReplaySide = 'attacker' | 'defender';
export type ReplayLane = 'front' | 'back';
export type ReplayProjectile = 'arrow' | 'poison' | 'fire' | 'bolt' | 'stone';
export type ReplayEventKind = 'move' | 'melee' | 'ranged' | 'skill' | 'heal' | 'evade' | 'stun' | 'debuff' | 'settle';

export interface ReplayGroup {
  key: string;
  side: ReplaySide;
  /** 화면 왼쪽(플레이어 편)인가 */
  left: boolean;
  /** 스프라이트·이름 해석용 대표 유닛 id */
  unitId: string;
  soldierId: string;
  beast: boolean;
  lane: ReplayLane;
  /** 시작 유닛 수와 HP 합계 */
  count: number;
  hpMax: number;
  ranged: boolean;
  projectile: ReplayProjectile | null;
  /** 아레나 안 위치(%, 왼쪽 위 기준)와 크기 배율 */
  x: number;
  y: number;
  scale: number;
}

export interface ReplayGroupState {
  hp: number;
  alive: number;
  /** 앞으로 나아간 걸음 수(0~MAX_ADVANCE) */
  advance: number;
  /** 지금 서 있는 전장 칸(칸 전장 보고만. 화면 기준 — 아래 = 플레이어 편) */
  col?: number;
  row?: number;
}

export type ReplayState = Record<string, ReplayGroupState>;

export interface ReplayEvent {
  /** 1× 기준 시작 시각(ms) */
  at: number;
  duration: number;
  round: number;
  kind: ReplayEventKind;
  actor: string | null;
  target: string | null;
  /** 피해(+)·회복(+) 합계. 회피·기절·약화는 0 */
  amount: number;
  kills: number;
  skill: string | null;
  projectile: ReplayProjectile | null;
  /** 머리 위 부유 글자 */
  text: string | null;
  /** 이 이벤트 뒤 바뀐 부대 상태 */
  after: ReplayState;
}

export type ReplayStatusKind = 'lifesteal' | 'drained' | 'stun' | 'debuff' | 'shield';

/** 유닛 1명에게 걸린 효과 구간(라운드, 양끝 포함). */
export interface ReplayStatus {
  unitId: string;
  group: string;
  kind: ReplayStatusKind;
  from: number;
  to: number;
  /** 흡혈률·약화율(%)·남은 보호막 등 */
  value: number;
  /** 효과를 건 쪽(영웅·유닛 이름) */
  source: string | null;
}

/** 군기(eq_010): 장착자가 쓰러진 칸에 꽂힌 깃발. */
export interface ReplayBanner {
  id: string;
  side: ReplaySide;
  /** 화면 왼쪽(플레이어) 편 깃발인가 */
  left: boolean;
  col: number;
  row: number;
  hpMax: number;
  /** 꽂힌 시각(ms, 1× 기준) */
  at: number;
  /** 부서진 시각(ms). 끝까지 서 있으면 null */
  until: number | null;
  /** 맞은 시각(ms) — 1타에 HP 1 */
  hits: number[];
}

export interface ReplayTimeline {
  /** 플레이어 편(화면 왼쪽) */
  leftSide: ReplaySide;
  groups: ReplayGroup[];
  initial: ReplayState;
  events: ReplayEvent[];
  final: ReplayState;
  duration: number;
  /** 로그 앞부분이 잘렸는가(400줄 제한) */
  truncated: boolean;
  /** 효과 구간(상태창 아이콘) */
  statuses: ReplayStatus[];
  /** 유닛이 쓰러진 라운드(끝까지 살아남으면 없음) */
  deaths: Record<string, number>;
  /** 로그의 마지막 라운드 */
  lastRound: number;
  /** 유닛 id → 명단 */
  roster: Record<string, BattleRosterUnit>;
  /** 칸 전장 보고면 부대 시작 칸(화면 기준). 예전 보고는 null(배치표로 그린다). */
  cells: Record<string, FieldCell> | null;
  /** 원작 전장 장애물·벽 칸(화면 기준, 4단계). */
  obstacles: { col: number; row: number }[];
  /** 군기(칸 전장 보고만) */
  banners: ReplayBanner[];
}

export interface ReplayTiming {
  move: number;
  melee: number;
  ranged: number;
  skill: number;
  heal: number;
  status: number;
  roundGap: number;
}

export const REPLAY_TIMING: ReplayTiming = {
  move: 280,
  melee: 520,
  ranged: 640,
  skill: 760,
  heal: 420,
  status: 420,
  roundGap: 160,
};

export const MAX_ADVANCE = 3;
/** simulateBattle 이 보관하는 로그 줄 수 상한 */
export const REPORT_LINE_CAP = 400;

const SIEGE_PROJECTILE: Record<string, ReplayProjectile> = {
  catapult: 'stone',
  ballista_cart: 'bolt',
  crossbow: 'bolt',
  heavy_crossbow: 'bolt',
  fire_bow: 'fire',
  poison_bow: 'poison',
};

/** 유닛 id → 병종 id(`long_spear#0-1` → `long_spear`, `beast:멧돼지#3` → `beast:멧돼지`). */
export function soldierIdOf(unitId: string): string {
  return unitId.split('#')[0];
}

/** 유닛 id → 부대 키(전투 계산과 같은 함수). */
export { groupKeyOf } from './battle-grid';

export function projectileFor(soldierId: string, classId: string, attackRange: number): ReplayProjectile | null {
  const special = SIEGE_PROJECTILE[soldierId];
  if (special) return special;
  if (classId === 'siege') return 'stone';
  if (attackRange >= 3 || classId === 'bow') return 'arrow';
  return null;
}

/** 출전 유닛 → 리플레이 명단(전투 계산 전 상태를 그대로 옮긴다). */
export function battleRoster(units: readonly Unit[]): BattleRosterUnit[] {
  return units.map((u) => ({
    id: u.id,
    side: u.side,
    hp: u.hpMax,
    pos: u.pos,
    attackRange: u.attackRange,
    classId: u.classId,
    name: u.name,
    level: u.level,
    atk: u.atk,
    attackSpeed: u.attackSpeed,
    moveRange: u.moveRange,
    lifestealPct: Math.round(u.mods.lifesteal * 1000) / 10,
    skillLifestealPct: kv(u.kit, 'skillLifestealPct'),
    shield: u.shield,
    heroId: u.heroRig?.heroId ?? null,
    heroName: u.heroRig?.heroName ?? null,
  }));
}

/** 리포트에 리플레이 명단을 붙인다(값은 바꾸지 않는다). */
export function attachRoster(
  report: BattleReport,
  attackers: readonly Unit[],
  defenders: readonly Unit[],
): BattleReport {
  report.roster = [...battleRoster(attackers), ...battleRoster(defenders)];
  return report;
}

/** 리포트에 리플레이할 명단이 있는가(예전 저장의 보고서는 없다). */
export function canReplay(report: BattleReport): boolean {
  return !!report.roster && report.roster.length > 0;
}

/** 한 편의 부대들을 앞열(근접)·뒷열(원거리·병기)로 나눠 아레나 좌표를 준다. */
function layoutSide(groups: ReplayGroup[], left: boolean): void {
  for (const lane of ['front', 'back'] as const) {
    const list = groups.filter((g) => g.lane === lane);
    const n = list.length;
    const scale = n <= 3 ? 1 : n <= 5 ? 0.82 : Math.max(0.5, 3.6 / n);
    const x = lane === 'front' ? 33 : 13;
    list.forEach((g, i) => {
      g.x = left ? x : 100 - x;
      // 땅(위 44% ~ 아래 93%) 사이에 고르게 놓는다. y 는 유닛 상자(그림+HP바+이름)의 바닥이다.
      g.y = n === 1 ? 72 : 44 + (i * 49) / (n - 1);
      g.scale = scale;
    });
  }
}

function eventKind(action: BattleAction, ranged: boolean): ReplayEventKind {
  switch (action) {
    case 'move':
      return 'move';
    case 'heal':
      return 'heal';
    case 'evade':
      return 'evade';
    case 'stun':
      return 'stun';
    case 'debuff':
      return 'debuff';
    case 'skill':
      return 'skill';
    default:
      return ranged ? 'ranged' : 'melee';
  }
}

function durationOf(kind: ReplayEventKind, timing: ReplayTiming): number {
  switch (kind) {
    case 'move':
      return timing.move;
    case 'melee':
      return timing.melee;
    case 'ranged':
      return timing.ranged;
    case 'skill':
      return timing.skill;
    case 'heal':
      return timing.heal;
    case 'settle':
      return timing.heal;
    default:
      return timing.status;
  }
}

function floatText(kind: ReplayEventKind, amount: number, kills: number): string | null {
  switch (kind) {
    case 'move':
      return null;
    case 'heal':
      return `+${amount}`;
    case 'evade':
      return '회피';
    case 'stun':
      return '기절';
    case 'debuff':
      return '약화';
    case 'settle':
      return null;
    default:
      return kills > 0 ? `-${amount} 처치` : `-${amount}`;
  }
}

interface UnitTrack {
  id: string;
  side: ReplaySide;
  group: string;
  hpMax: number;
  hp: number;
  dead: boolean;
  shield: number;
}

/**
 * 리포트 → 재생 타임라인.
 * 같은 라운드에 같은 부대가 같은 부대를 같은 방식으로 친 연속 줄은 이벤트 하나로 묶는다.
 */
export function buildReplayTimeline(report: BattleReport, timing: ReplayTiming = REPLAY_TIMING): ReplayTimeline {
  const leftSide: ReplaySide = report.defense ? 'defender' : 'attacker';
  const roster = report.roster ?? [];
  const units = new Map<string, UnitTrack>();
  const groupMap = new Map<string, ReplayGroup>();

  for (const r of roster) {
    const key = groupKeyOf(r.side, r.id);
    units.set(r.id, { id: r.id, side: r.side, group: key, hpMax: Math.max(1, r.hp), hp: Math.max(1, r.hp), dead: false, shield: Math.max(0, r.shield ?? 0) });
    const soldierId = soldierIdOf(r.id);
    let group = groupMap.get(key);
    if (!group) {
      const projectile = projectileFor(soldierId, r.classId, r.attackRange);
      const ranged = projectile !== null && r.attackRange >= 2;
      group = {
        key,
        side: r.side,
        left: r.side === leftSide,
        unitId: r.id,
        soldierId,
        beast: soldierId.startsWith('beast:'),
        lane: ranged ? 'back' : 'front',
        count: 0,
        hpMax: 0,
        ranged,
        projectile: ranged ? projectile : null,
        x: 0,
        y: 0,
        scale: 1,
      };
      groupMap.set(key, group);
    }
    group.count += 1;
    group.hpMax += Math.max(1, r.hp);
  }

  const groups = [...groupMap.values()];
  layoutSide(groups.filter((g) => g.left), true);
  layoutSide(groups.filter((g) => !g.left), false);

  const advance = new Map<string, number>(groups.map((g) => [g.key, 0]));
  // 칸 전장: 전투 계산이 정한 시작 칸(화면 아래 = 플레이어 편이라 방어전은 위아래를 뒤집는다).
  const flipRows = leftSide === 'defender';
  const toScreenRow = (row: number) => (flipRows ? FIELD_ROWS - 1 - row : row);
  const cellNow = new Map<string, { col: number; row: number }>();
  let cells: Record<string, FieldCell> | null = null;
  if (report.grid) {
    cells = {};
    for (const g of groups) {
      const at = report.grid[g.key];
      if (!at) continue;
      const [col, row, r] = at;
      cells[g.key] = { col, row: toScreenRow(row), scale: r > 0 ? 2 * r + 1 : 1 };
      cellNow.set(g.key, { col, row: toScreenRow(row) });
    }
  }
  const movedRound = new Map<string, number>();
  const snapshot = (key: string): ReplayGroupState => {
    let hp = 0;
    let alive = 0;
    for (const u of units.values()) {
      if (u.group !== key || u.dead) continue;
      hp += u.hp;
      alive += 1;
    }
    const at = cellNow.get(key);
    return at ? { hp, alive, advance: advance.get(key) ?? 0, col: at.col, row: at.row } : { hp, alive, advance: advance.get(key) ?? 0 };
  };
  const stateOf = (keys: Iterable<string>): ReplayState => {
    const out: ReplayState = {};
    for (const key of keys) out[key] = snapshot(key);
    return out;
  };

  const deaths: Record<string, number> = {};
  const statuses: ReplayStatus[] = [];
  const rosterById: Record<string, BattleRosterUnit> = {};
  for (const r of roster) rosterById[r.id] = r;
  const lines = report.lines.filter((l) => units.has(l.attacker) || units.has(l.target));
  const truncated = report.lines.length >= REPORT_LINE_CAP || (lines.length > 0 && lines[0].round > 1);

  const lossesOf = (side: ReplaySide) => (side === 'attacker' ? report.attackerLosses : report.defenderLosses);
  const survivorsOf = (side: ReplaySide) => (side === 'attacker' ? report.attackerSurvivors : report.defenderSurvivors);

  // 잘린 로그: 남은 줄에 나오지 않는 유닛부터, 잘린 구간에서 쓰러진 수만큼 미리 쓰러뜨린다.
  if (truncated) {
    const seen = new Set<string>();
    const killedInLog = new Set<string>();
    for (const l of lines) {
      seen.add(l.attacker);
      seen.add(l.target);
      if (l.killed && l.target) killedInLog.add(l.target);
    }
    for (const side of ['attacker', 'defender'] as const) {
      const sideUnits = [...units.values()].filter((u) => u.side === side);
      let missing = lossesOf(side) - sideUnits.filter((u) => killedInLog.has(u.id)).length;
      const candidates = [...sideUnits.filter((u) => !seen.has(u.id)), ...sideUnits.filter((u) => seen.has(u.id) && !killedInLog.has(u.id) && !lines.some((l) => l.attacker === u.id))];
      for (const u of candidates) {
        if (missing <= 0) break;
        if (u.dead || killedInLog.has(u.id)) continue;
        u.dead = true;
        u.hp = 0;
        deaths[u.id] = 0;
        missing -= 1;
      }
    }
  }

  const initial = stateOf(groupMap.keys());
  const events: ReplayEvent[] = [];
  let clock = 0;
  let lastRound = lines[0]?.round ?? 1;

  const groupOf = (unitId: string): string | null => units.get(unitId)?.group ?? null;

  const shieldGone: Record<string, number> = {};
  const pushStatus = (st: ReplayStatus) => {
    // 같은 출처의 이어지는 구간은 하나로 잇는다.
    const prev = statuses.find((p) => p.unitId === st.unitId && p.kind === st.kind && p.source === st.source && p.to >= st.from - 1);
    if (prev) {
      prev.to = Math.max(prev.to, st.to);
      prev.value = st.value;
      return;
    }
    statuses.push(st);
  };
  /** 흡혈: 흡혈률이 있는 공격자에게 피해를 받으면 그 라운드와 다음 라운드까지 '흡혈당함'. */
  const addDrain = (l: BattleReportLine) => {
    const src = rosterById[l.attacker];
    const tgt = units.get(l.target);
    if (!src || !tgt) return;
    const pct = (src.lifestealPct ?? 0) + (l.action === 'skill' ? (src.skillLifestealPct ?? 0) : 0);
    if (pct <= 0) return;
    pushStatus({ unitId: tgt.id, group: tgt.group, kind: 'drained', from: l.round, to: l.round + 1, value: pct, source: src.heroName || src.name || l.attackerName });
  };
  /** 영웅 주기 효과의 기절·공격력 약화(지속 라운드는 hero-effects 스펙). */
  const addControlStatus = (l: BattleReportLine) => {
    const src = rosterById[l.attacker];
    const entry = src?.heroId ? heroEffectEntry(src.heroId) : null;
    const kind = l.action === 'stun' ? 'stunEvery' : 'debuffEnemyAtkEvery';
    const effect = entry?.effects.find((e) => e.kind === kind);
    const duration = Math.max(1, effect?.durationRounds ?? 1);
    const source = src?.heroName ?? l.attackerName;
    if (l.action === 'stun') {
      const tgt = units.get(l.target);
      if (tgt) pushStatus({ unitId: tgt.id, group: tgt.group, kind: 'stun', from: l.round, to: l.round + duration - 1, value: 0, source });
      return;
    }
    // 약화는 로그에 첫 대상만 남는다 — 같은 규칙(살아 있는 적 앞에서부터 N명)으로 대상을 되살린다.
    const side = src?.side === 'attacker' ? 'defender' : 'attacker';
    const foes = roster.filter((r) => r.side === side && !units.get(r.id)?.dead).slice(0, Math.max(1, effect?.targets ?? 1));
    for (const foe of foes) {
      const tgt = units.get(foe.id);
      if (tgt) pushStatus({ unitId: tgt.id, group: tgt.group, kind: 'debuff', from: l.round, to: l.round + duration, value: effect?.value ?? 0, source });
    }
  };

  const applyLine = (l: BattleReportLine) => {
    const target = units.get(l.target);
    if (l.action === 'move') return;
    if (!target || target.dead) return;
    if (l.action === 'heal') {
      target.hp = Math.min(target.hpMax, target.hp + Math.abs(l.damage));
      return;
    }
    if (l.action === 'stun' || l.action === 'debuff') {
      addControlStatus(l);
      return;
    }
    if (l.action === 'attack' || l.action === 'skill') {
      if (l.damage > 0) {
        addDrain(l);
        if (target.shield > 0) {
          target.shield = Math.max(0, target.shield - l.damage);
          if (target.shield === 0) shieldGone[target.id] = l.round;
        }
      }
      if (l.killed) {
        target.hp = 0;
        target.dead = true;
        deaths[target.id] = l.round;
      } else {
        // 보호막에 막힌 몫도 로그 피해에 들어 있다 — 살아 있는 유닛은 최소 1 로 남긴다.
        target.hp = Math.max(1, target.hp - Math.max(0, l.damage));
      }
    }
  };

  const banners: ReplayBanner[] = [];
  let i = 0;
  while (i < lines.length) {
    const first = lines[i];
    const actor = groupOf(first.attacker);
    const target = first.action === 'move' ? null : groupOf(first.target);
    const actorGroup = actor ? groupMap.get(actor) : undefined;
    const kind = eventKind(first.action, !!actorGroup?.ranged);
    const batch: BattleReportLine[] = [first];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (next.round !== first.round || next.action !== first.action || next.skill !== first.skill) break;
      if (groupOf(next.attacker) !== actor) break;
      if (first.action !== 'move' && groupOf(next.target) !== target) break;
      batch.push(next);
      j += 1;
    }
    if (first.round !== lastRound) {
      clock += timing.roundGap;
      lastRound = first.round;
    }
    // 군기: 꽂힘(군기 줄, path = 칸, damage = HP)과 군기 타격(1타 HP -1).
    if (first.target.startsWith('banner:')) {
      if (first.skill === '군기') {
        if (cells && first.path && first.path.length >= 2) {
          const side = units.get(first.attacker)?.side ?? 'attacker';
          banners.push({ id: first.target, side, left: side === leftSide, col: first.path[0], row: toScreenRow(first.path[1]), hpMax: Math.max(1, first.damage), at: clock, until: null, hits: [] });
        }
        i += 1;
        continue;
      }
      const flag = banners.find((b) => b.id === first.target);
      const duration = durationOf(kind, timing);
      events.push({
        at: clock,
        duration,
        round: first.round,
        kind,
        actor,
        target: null,
        amount: 1,
        kills: 0,
        skill: '군기',
        projectile: null,
        text: null,
        after: {},
      });
      if (flag) {
        flag.hits.push(clock + Math.round(duration / 2));
        if (first.killed) flag.until = clock + Math.round(duration / 2);
      }
      clock += duration;
      i += 1;
      continue;
    }
    // 칸 전장 이동: 지나간 칸마다 한 칸짜리 이동 이벤트(칸에서 칸으로 한 칸씩).
    if (first.action === 'move' && actor && first.path && first.path.length >= 2 && cellNow.has(actor)) {
      for (let k = 0; k + 1 < first.path.length; k += 2) {
        cellNow.set(actor, { col: first.path[k], row: toScreenRow(first.path[k + 1]) });
        advance.set(actor, Math.min(MAX_ADVANCE, (advance.get(actor) ?? 0) + 1));
        const duration = durationOf('move', timing);
        events.push({
          at: clock,
          duration,
          round: first.round,
          kind: 'move',
          actor,
          target: null,
          amount: 0,
          kills: 0,
          skill: null,
          projectile: null,
          text: null,
          after: stateOf([actor]),
        });
        clock += duration;
      }
      i = j;
      continue;
    }
    // 격퇴(강화 쇠뇌·충돌): 밀려난 부대를 한 칸 옮긴다(path = 밀려난 칸).
    if (first.skill === '격퇴' && target && first.path && first.path.length >= 2 && cellNow.has(target)) {
      cellNow.set(target, { col: first.path[0], row: toScreenRow(first.path[1]) });
      const duration = durationOf('move', timing);
      events.push({
        at: clock,
        duration,
        round: first.round,
        kind: 'move',
        actor: target,
        target: null,
        amount: 0,
        kills: 0,
        skill: '격퇴',
        projectile: null,
        text: null,
        after: stateOf([target]),
      });
      clock += duration;
      i = j;
      continue;
    }
    const touched = new Set<string>();
    // 부대 전진은 라운드당 한 걸음(유닛마다 한 줄씩 찍혀도 부대 그림은 한 번 나아간다).
    if (first.action === 'move' && actor && movedRound.get(actor) !== first.round) {
      movedRound.set(actor, first.round);
      advance.set(actor, Math.min(MAX_ADVANCE, (advance.get(actor) ?? 0) + 1));
    }
    let amount = 0;
    let kills = 0;
    for (const l of batch) {
      const wasDead = units.get(l.target)?.dead ?? true;
      applyLine(l);
      if (l.action !== 'move' && l.action !== 'evade' && l.action !== 'stun' && l.action !== 'debuff') amount += Math.abs(l.damage);
      if (l.killed && !wasDead && units.get(l.target)?.dead) kills += 1;
      const tKey = groupOf(l.target);
      if (tKey) touched.add(tKey);
      const aKey = groupOf(l.attacker);
      if (aKey && l.action === 'move') touched.add(aKey);
    }
    const duration = durationOf(kind, timing);
    events.push({
      at: clock,
      duration,
      round: first.round,
      kind,
      actor,
      target: kind === 'heal' ? (target ?? actor) : target,
      amount,
      kills,
      skill: first.skill,
      projectile: kind === 'ranged' || (kind === 'skill' && actorGroup?.ranged) ? (actorGroup?.projectile ?? null) : null,
      text: floatText(kind, amount, kills),
      after: stateOf(touched),
    });
    clock += duration;
    i = j;
  }

  // 마무리: 생존 수를 리포트와 정확히 맞춘다(로그에 없는 반사 피해 등).
  const settleTouched = new Set<string>();
  for (const side of ['attacker', 'defender'] as const) {
    const sideUnits = [...units.values()].filter((u) => u.side === side);
    let alive = sideUnits.filter((u) => !u.dead).length;
    const want = survivorsOf(side);
    if (alive > want) {
      const victims = sideUnits.filter((u) => !u.dead).sort((a, b) => a.hp / a.hpMax - b.hp / b.hpMax || a.id.localeCompare(b.id));
      for (const u of victims) {
        if (alive <= want) break;
        u.dead = true;
        u.hp = 0;
        deaths[u.id] = lastRound;
        alive -= 1;
        settleTouched.add(u.group);
      }
    } else if (alive < want) {
      const revive = sideUnits.filter((u) => u.dead).sort((a, b) => a.id.localeCompare(b.id));
      for (const u of revive) {
        if (alive >= want) break;
        u.dead = false;
        u.hp = 1;
        delete deaths[u.id];
        alive += 1;
        settleTouched.add(u.group);
      }
    }
  }
  if (settleTouched.size > 0) {
    const duration = durationOf('settle', timing);
    events.push({
      at: clock,
      duration,
      round: lastRound,
      kind: 'settle',
      actor: null,
      target: null,
      amount: 0,
      kills: 0,
      skill: null,
      projectile: null,
      text: null,
      after: stateOf(settleTouched),
    });
    clock += duration;
  }

  // 상시 효과(흡혈·시작 보호막)는 1합부터 쓰러질 때(또는 끝)까지.
  const endRound = Math.max(lastRound, 1);
  for (const r of roster) {
    const u = units.get(r.id);
    if (!u) continue;
    const until = deaths[r.id] ?? endRound;
    if ((r.lifestealPct ?? 0) > 0) statuses.push({ unitId: r.id, group: u.group, kind: 'lifesteal', from: 1, to: until, value: r.lifestealPct ?? 0, source: r.heroName ?? null });
    if ((r.shield ?? 0) > 0) {
      statuses.push({ unitId: r.id, group: u.group, kind: 'shield', from: 1, to: Math.min(until, shieldGone[r.id] ?? endRound), value: r.shield ?? 0, source: null });
    }
  }
  for (const st of statuses) {
    const died = deaths[st.unitId];
    if (died !== undefined) st.to = Math.min(st.to, died);
  }

  return {
    leftSide,
    groups,
    initial,
    events,
    final: stateOf(groupMap.keys()),
    duration: clock,
    truncated,
    statuses: statuses.filter((st) => st.to >= st.from),
    deaths,
    lastRound: endRound,
    roster: rosterById,
    cells,
    obstacles: (report.obstacles ?? []).map(([col, row]) => ({ col, row: toScreenRow(row) })),
    banners,
  };
}

/** 시각 t(ms, 1× 기준)에 서 있는 군기와 남은 HP. */
export function bannersAt(timeline: ReplayTimeline, t: number): { banner: ReplayBanner; hp: number }[] {
  const out: { banner: ReplayBanner; hp: number }[] = [];
  for (const banner of timeline.banners ?? []) {
    if (banner.at > t || (banner.until !== null && banner.until <= t)) continue;
    const taken = banner.hits.filter((h) => h <= t).length;
    out.push({ banner, hp: Math.max(1, banner.hpMax - taken) });
  }
  return out;
}

/** 시각 t(ms, 1× 기준)까지 일어난 이벤트를 반영한 부대 상태. 이벤트의 결과는 시작 시각에 반영된다. */
export function replayStateAt(timeline: ReplayTimeline, t: number): ReplayState {
  const out: ReplayState = {};
  for (const [key, s] of Object.entries(timeline.initial)) out[key] = { ...s };
  for (const event of timeline.events) {
    if (event.at > t) break;
    for (const [key, s] of Object.entries(event.after)) out[key] = { ...s };
  }
  return out;
}

/** 한 편의 생존 유닛 합계. */
export function sideAlive(timeline: ReplayTimeline, state: ReplayState, side: ReplaySide): number {
  return timeline.groups.filter((g) => g.side === side).reduce((sum, g) => sum + (state[g.key]?.alive ?? 0), 0);
}

export interface GroupStatus {
  kind: ReplayStatusKind;
  /** 이 효과가 걸린 살아 있는 유닛 수 */
  units: number;
  /** 가장 큰 수치(흡혈률·약화율·보호막) */
  value: number;
  /** 가장 늦게 끝나는 라운드 */
  until: number;
  sources: string[];
}

const STATUS_ORDER: ReplayStatusKind[] = ['stun', 'debuff', 'drained', 'lifesteal', 'shield'];

/** round 시점에 부대(살아 있는 유닛)에게 걸린 효과 요약. */
export function groupStatusAt(timeline: ReplayTimeline, groupKey: string, round: number): GroupStatus[] {
  const byKind = new Map<ReplayStatusKind, { units: Set<string>; value: number; until: number; sources: Set<string> }>();
  for (const st of timeline.statuses) {
    if (st.group !== groupKey || st.from > round || st.to < round) continue;
    const died = timeline.deaths[st.unitId];
    if (died !== undefined && died <= round) continue;
    let agg = byKind.get(st.kind);
    if (!agg) {
      agg = { units: new Set(), value: 0, until: 0, sources: new Set() };
      byKind.set(st.kind, agg);
    }
    agg.units.add(st.unitId);
    agg.value = Math.max(agg.value, st.value);
    agg.until = Math.max(agg.until, st.to);
    if (st.source) agg.sources.add(st.source);
  }
  return STATUS_ORDER.filter((k) => byKind.has(k)).map((kind) => {
    const agg = byKind.get(kind)!;
    return { kind, units: agg.units.size, value: agg.value, until: agg.until, sources: [...agg.sources] };
  });
}
