import { soldierOfTeam } from './squads';
import { specs } from '../spec';
import { completeHeals } from './hospital';
import { nowMinutes } from './economy';
import { activeBuilds, activePolicyIds, buildingDef, buildingOf, completeBuilds, completeRecruits, completeTrainings, soldierHasLevels, startQueuedBuilds, type ActionResult } from './management';
import { completePolicyResearch, policyLevelsDiffer, researchList } from './policy-research';
import { completeHoldingBuilds, holdingBuildingDef, syncCastleLayout, yardBuildingIds } from './territory';
import { maxGrade } from './talents';
import type { GameState } from './types';
import { holdOverCap, wheelOf } from './wheel';

/**
 * 게임 치트(설정 > 치트, 대표 지시 2027-01-01). 진행 확인용이라 비용·한도를 따지지 않는다.
 * 기존 상태 필드만 바꾸므로 세이브 형식은 그대로고, 바뀐 값은 평소처럼 저장된다.
 */

/** 한 번에 줄 수 있는 최대 수량 */
export const CHEAT_MAX_AMOUNT = 1_000_000;

/** 지급할 수 있는 자원·아이템 id(map.json resources 전부). */
export function cheatResources(): string[] {
  return specs.map.resources.map((r) => r.id);
}

function playing(state: GameState): ActionResult {
  return state.phase === 'playing' && !state.victory.result ? { ok: true, reason: null } : { ok: false, reason: '대전 중에만 쓸 수 있습니다' };
}

function note(state: GameState, text: string): ActionResult {
  state.log.push({ at: state.clockMinutes, text: `치트: ${text}`, kind: 'info' });
  return { ok: true, reason: null };
}

/** 자원 지급. 창고 한도를 넘겨도 쓰기 전까지 남는다. */
export function cheatGive(state: GameState, resource: string, amount: number): ActionResult {
  return cheatGiveMany(state, { [resource]: amount });
}

/** 자원마다 다른 수량을 한꺼번에 지급한다. 하나라도 잘못됐으면 아무것도 주지 않는다. */
export function cheatGiveMany(state: GameState, amounts: Readonly<Record<string, number>>): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const gives: { id: string; name: string; n: number }[] = [];
  for (const [id, amount] of Object.entries(amounts)) {
    const def = specs.map.resources.find((r) => r.id === id);
    if (!def) return { ok: false, reason: '알 수 없는 자원입니다' };
    const n = Math.floor(amount);
    if (!Number.isFinite(n) || n < 1 || n > CHEAT_MAX_AMOUNT) return { ok: false, reason: `수량은 1~${CHEAT_MAX_AMOUNT.toLocaleString('ko-KR')} 사이여야 합니다` };
    gives.push({ id, name: def.name, n });
  }
  if (gives.length === 0) return { ok: false, reason: '받을 개수를 적어 주세요' };
  const res = state.resources as unknown as Record<string, number>;
  for (const g of gives) res[g.id] = (res[g.id] ?? 0) + g.n;
  holdOverCap(state, gives.map((g) => g.id));
  return note(state, gives.map((g) => `${g.name} +${g.n}`).join(', '));
}

/** 진행 중인 건설(대기·외부 영토 포함)·모집·훈련·치료·정책 연구를 바로 끝낸다. 시간은 흐르지 않는다. */
export function cheatFinishAll(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const now = state.clockMinutes;
  let done = 0;
  // 본성 건설: 끝내면 대기 건설이 이어서 시작하므로 남지 않을 때까지 되풀이한다.
  for (let active = activeBuilds(state); active.length > 0; active = activeBuilds(state)) {
    for (const b of active) b.buildEndsAt = now;
    done += active.length;
    // 대기 건설이 시작한 것은 다음 바퀴에서 끝낸다.
    completeBuilds(state);
  }
  for (const holding of state.holdings) {
    for (const b of holding.buildings) {
      if (b.buildEndsAt === null) continue;
      b.buildEndsAt = now;
      done += 1;
    }
  }
  for (const order of [...state.recruits, ...(state.trainings ?? []), ...(state.hospital?.heals ?? [])]) {
    order.endsAt = now;
    done += 1;
  }
  for (const own of state.policyResearch ?? []) {
    if (own.researchingUntil === null) continue;
    own.researchingUntil = now;
    done += 1;
  }
  if (done === 0) return { ok: false, reason: '진행 중인 작업이 없습니다' };
  completeRecruits(state);
  completeTrainings(state);
  completeHeals(state);
  completePolicyResearch(state);
  completeHoldingBuilds(state);
  syncCastleLayout(state);
  return note(state, `진행 중인 작업 ${done}건 완료`);
}

/** 오늘 돌림판 횟수를 되돌린다(대기 중인 ×3 은 그대로). */
export function cheatResetWheel(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  state.wheel = { ...wheelOf(state), used: 0 };
  return note(state, '돌림판 횟수 초기화');
}

/** 군주 체력을 가득 채운다. */
export function cheatFillStamina(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  delete state.stamina;
  return note(state, '체력 가득');
}

// ── 레벨 지정(대표 지시 2027-01-01) ──

/** 레벨을 지정할 수 있는 본성 건물: 거점 · 마당 건물 · 성벽(싱글모드 범위 밖 건물은 뺀다). */
export function cheatBuildings(): string[] {
  const inert = (id: string) => (specs.management.buildings as Record<string, { kind: string } | undefined>)[id]?.kind === 'multiplayer';
  return [...new Set(['capital', ...yardBuildingIds(), specs.territory.castle.wall.id])].filter((id) => !!buildingDef(id) && !inert(id));
}

export function cheatBuildingMax(id: string): number {
  return id === 'all' ? Math.max(...cheatBuildings().map(cheatBuildingMax)) : (buildingDef(id)?.maxLevel ?? 0);
}

/** 병사 최대 레벨(병종 레벨표). 병기는 레벨이 없다. */
export function cheatSoldierMax(): number {
  return Math.max(...specs.soldiers.soldiers.map((s) => s.levels.length));
}

/** 내가 가진 병종(부대·예비·외부 영토 주둔) 중 레벨이 있는 것. */
export function cheatSoldiers(state: GameState): string[] {
  const stacks = [...state.army, ...state.reserve, ...state.holdings.flatMap((h) => h.garrison), ...state.marches.flatMap((m) => m.troops)];
  return [...new Set(stacks.map((s) => s.soldierId))].filter(soldierHasLevels);
}

const validLevel = (level: number, min: number, max: number) => Number.isInteger(level) && level >= min && level <= max;

/** 본성 건물 레벨을 지정한다. `id` = 'all' 이면 전부(건물마다 최대 레벨까지만). 그 건물의 진행·대기 중인 건설은 없앤다. */
export function cheatSetBuilding(state: GameState, id: string, level: number): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const ids = id === 'all' ? cheatBuildings() : cheatBuildings().filter((x) => x === id);
  if (ids.length === 0) return { ok: false, reason: '알 수 없는 건물입니다' };
  const max = cheatBuildingMax(id);
  if (!validLevel(level, 1, max)) return { ok: false, reason: `건물 레벨은 1~${max} 사이여야 합니다` };
  for (const b of ids) {
    const building = buildingOf(state, b);
    building.level = Math.min(level, cheatBuildingMax(b));
    building.buildEndsAt = null;
  }
  if (state.buildQueue) state.buildQueue = state.buildQueue.filter((b) => !ids.includes(b));
  // 빈 진행 칸이 생겼으면 대기하던 다른 건설을 이어서 시작한다.
  startQueuedBuilds(state, nowMinutes(state));
  syncCastleLayout(state);
  return note(state, `${id === 'all' ? '모든 건물' : (buildingDef(id)?.name ?? id)} Lv.${level}`);
}

/** 병사 레벨을 지정한다. `id` = 'all' 이면 가진 병종 전부(부대·예비·주둔·이동 중). 진행 중인 훈련은 없앤다. */
export function cheatSetSoldiers(state: GameState, id: string, level: number): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  const ids = id === 'all' ? cheatSoldiers(state) : cheatSoldiers(state).filter((x) => x === id);
  if (ids.length === 0) return { ok: false, reason: '레벨을 지정할 병사가 없습니다' };
  const max = cheatSoldierMax();
  if (!validLevel(level, 1, max)) return { ok: false, reason: `병사 레벨은 1~${max} 사이여야 합니다` };
  const set = <T extends { soldierId: string; level: number; count: number }>(list: T[]): T[] => {
    const out: T[] = [];
    for (const s of list) {
      if (ids.includes(s.soldierId)) s.level = level;
      // 레벨이 같아진 같은 병종은 한 묶음으로 합친다.
      const same = out.find((o) => o.soldierId === s.soldierId && o.level === s.level);
      if (same) same.count += s.count;
      else out.push(s);
    }
    return out;
  };
  for (const squad of state.army) if (ids.includes(squad.soldierId)) squad.level = level;
  state.reserve = set(state.reserve);
  for (const h of state.holdings) h.garrison = set(h.garrison);
  for (const m of state.marches) m.troops = set(m.troops);
  for (const r of state.recruits) if (ids.includes(r.soldierId)) r.level = level;
  if (state.trainings) state.trainings = state.trainings.filter((x) => !ids.includes(soldierOfTeam(x.soldierId)));
  return note(state, `${id === 'all' ? '모든 병사' : (specs.soldiers.soldiers.find((s) => s.id === id)?.name ?? id)} Lv.${level}`);
}

/** 건물·병사·외부 영토 건물·반포한 정책·영웅 급수를 모두 최대로 올린다(없는 것은 건너뛴다). */
export function cheatMaxAll(state: GameState): ActionResult {
  const gate = playing(state);
  if (!gate.ok) return gate;
  cheatSetBuilding(state, 'all', cheatBuildingMax('all'));
  if (cheatSoldiers(state).length > 0) cheatSetSoldiers(state, 'all', cheatSoldierMax());
  for (const h of state.holdings) {
    for (const b of h.buildings) {
      const def = holdingBuildingDef(b.id);
      if (!def) continue;
      // 자원 건물은 자원지 레벨까지만(평소 규칙)
      b.level = def.resource ? Math.min(def.maxLevel, state.tiles[h.index]?.plot?.level ?? b.level) : def.maxLevel;
      b.buildEndsAt = null;
    }
  }
  const top = specs.management.policy.maxLevel;
  const list = researchList(state);
  for (const id of activePolicyIds(state)) {
    if (!policyLevelsDiffer(id)) continue;
    let own = list.find((r) => r.id === id);
    if (!own) list.push((own = { id, level: 1, researchingUntil: null }));
    for (let guard = 0; own.level < top && guard < top; guard += 1) {
      own.researchingUntil = state.clockMinutes;
      completePolicyResearch(state);
    }
    own.researchingUntil = null;
  }
  for (const hero of state.heroes) hero.grade = maxGrade();
  return note(state, '모두 최대 레벨');
}
