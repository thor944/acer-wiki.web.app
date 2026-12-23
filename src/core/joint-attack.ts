import { specs } from '../spec';
import { makeUnit, simulateBattle } from './battle';
import { defenderSide, tileFortified, type BattleSide } from './combat';
import { adjustAiRelation, canRequestJointAttack, getJointAttackAcceptChance } from './diplomacy';
import { embassyLevel, ensureDiplomacy, isPlayerAlly } from './embassy';
import type { ActionResult } from './management';
import { hashSeed, mulberry32 } from './rng';
import { teamRoomReason } from './tile-teams';
import type { Faction, GameState, JointAttack } from './types';

/**
 * 공동 공격(diplomacy.json jointAttack).
 *
 * - 예조에서 동맹에게 적 영지 한 칸을 함께 치자고 요청한다. 수락 확률은 `getJointAttackAcceptChance`(결정적 난수).
 * - 수락한 동맹은 병력 일부를 보내 travelMinutes 뒤 도착하고, 그 칸의 수비군과 따로 싸운다.
 * - 두 군대는 도착한 순서대로 싸운다. 앞 전투에서 쓰러진 수비군 수는 다음 전투에 이어진다(공동 공격 칸에만).
 * - 마지막 수비군을 쓰러뜨린 쪽이 땅을 가진다. 먼저 차지된 땅에 늦게 온 쪽은 싸우지 않고 돌아간다
 *   (동맹끼리 싸우지 않고, 배신으로 치지 않는다).
 */

const J = () => specs.diplomacy.jointAttack;

function nowSec(state: GameState): number {
  return state.clockMinutes * 60 + (state.subSeconds ?? 0);
}

export function jointAttacksOf(state: GameState): JointAttack[] {
  state.jointAttacks = state.jointAttacks ?? [];
  return state.jointAttacks;
}

/** 세이브 값 정리(없는 예전 세이브는 빈 목록). */
export function normalizeJointAttacks(state: GameState): void {
  const list = Array.isArray(state.jointAttacks) ? state.jointAttacks : [];
  state.jointAttacks = list.filter(
    (j) => j && typeof j.allyId === 'string' && typeof j.targetIndex === 'number' && !!state.tiles[j.targetIndex] && typeof j.arriveAt === 'number',
  );
  const cd = state.jointCooldowns;
  state.jointCooldowns = cd && typeof cd === 'object' ? cd : {};
}

/** 동맹이 보낼 병력(그 동맹 병력 × commitFraction, 최대 maxTroops). minTroops 미만이면 0. */
export function jointTroopsFor(ally: Faction): number {
  const n = Math.min(J().maxTroops, Math.floor(ally.troops * J().commitFraction));
  return n >= J().minTroops ? n : 0;
}

/** 지금 이 칸에 걸린 공동 공격(동맹이 가는 중이거나, 수비 피해가 아직 이어지는 것). */
export function activeJointOn(state: GameState, index: number): JointAttack | null {
  const now = nowSec(state);
  return jointAttacksOf(state).find((j) => j.targetIndex === index && (j.marching || now < j.expiresAt)) ?? null;
}

export interface JointCheck extends ActionResult {
  chance: number;
  troops: number;
}

/** 요청할 수 있는가(수락 확률·보낼 병력 포함). 규칙 판단은 core/diplomacy 를 그대로 쓴다. */
export function canRequestJoint(state: GameState, allyId: string, targetIndex: number): JointCheck {
  const fail = (reason: string): JointCheck => ({ ok: false, reason, chance: 0, troops: 0 });
  if (embassyLevel(state) < 1) return fail('예조를 먼저 지어야 합니다');
  const ally = state.factions.find((f) => f.id === allyId);
  if (!ally || ally.eliminatedAt || !isPlayerAlly(state, allyId)) return fail('동맹에게만 요청할 수 있습니다');
  const tile = state.tiles[targetIndex];
  const owner = tile?.owner;
  const target = owner ? state.factions.find((f) => f.id === owner) : undefined;
  if (!tile || !target || target.kind !== 'ai' || target.eliminatedAt) return fail('다른 세력의 땅을 골라야 합니다');
  if (isPlayerAlly(state, owner)) return fail('동맹의 땅은 칠 수 없습니다');
  const d = ensureDiplomacy(state);
  if (!canRequestJointAttack(d.relations[allyId], owner!, d)) return fail('그 세력의 동맹이라 요청할 수 없습니다');
  if (tile.protectionUntil > state.clockMinutes) return fail('휴전 중인 땅입니다');
  const until = state.jointCooldowns?.[allyId] ?? 0;
  if (state.clockMinutes < until) return fail(`${Math.ceil((until - state.clockMinutes) / 60)}시간 뒤에 다시 요청할 수 있습니다`);
  if (jointAttacksOf(state).some((j) => j.allyId === allyId && j.marching)) return fail('이미 공동 공격 중입니다');
  const full = teamRoomReason(state, targetIndex, 'attack');
  if (full) return fail(full);
  const troops = jointTroopsFor(ally);
  if (troops < 1) return fail('동맹의 병력이 부족합니다');
  return { ok: true, reason: null, chance: getJointAttackAcceptChance(d.relations[allyId], owner!, d), troops };
}

/** 공동 공격 요청: 결정적 난수로 수락을 굴린다. 수락·거절 모두 그 동맹에 cooldownMinutes 가 걸린다. */
export function requestJointAttack(state: GameState, allyId: string, targetIndex: number): ActionResult & { accepted: boolean } {
  const check = canRequestJoint(state, allyId, targetIndex);
  if (!check.ok) return { ok: false, reason: check.reason, accepted: false };
  const ally = state.factions.find((f) => f.id === allyId)!;
  const tile = state.tiles[targetIndex];
  const targetName = state.factions.find((f) => f.id === tile.owner)?.name ?? tile.owner ?? '';
  state.jointCooldowns = { ...(state.jointCooldowns ?? {}), [allyId]: state.clockMinutes + J().cooldownMinutes };
  const roll = mulberry32(hashSeed(`${state.seed}:joint:${state.clockMinutes}:${allyId}:${targetIndex}`))();
  if (roll >= check.chance) {
    state.log.push({ at: state.clockMinutes, text: `${ally.name}이(가) 공동 공격 요청을 거절했습니다.`, kind: 'info' });
    return { ok: true, reason: null, accepted: false };
  }
  ally.troops -= check.troops;
  const now = nowSec(state);
  const arriveAt = now + J().travelMinutes * 60;
  const list = jointAttacksOf(state);
  const id = list.reduce((n, j) => Math.max(n, j.id), 0) + 1;
  // 같은 칸에 앞서 남은 수비 피해가 있으면 이어받는다.
  const prev = activeJointOn(state, targetIndex);
  list.push({
    id,
    allyId,
    targetIndex,
    targetOwner: tile.owner!,
    troops: check.troops,
    requestedAt: now,
    arriveAt,
    fromIndex: jointOriginIndex(state, allyId, targetIndex),
    marching: true,
    defendersLeft: prev?.capturedBy ? null : (prev?.defendersLeft ?? null),
    capturedBy: null,
    expiresAt: arriveAt + J().carryOverMinutes * 60,
  });
  state.log.push({
    at: state.clockMinutes,
    text: `${ally.name}이(가) 공동 공격을 받아들여 ${check.troops}기를 ${targetName}의 (${tile.x},${tile.y})로 보냈습니다(${J().travelMinutes}분 뒤 도착).`,
    kind: 'info',
  });
  return { ok: true, reason: null, accepted: true };
}

/** 동맹 군대가 떠나는 칸: 목표에 가장 가까운 그 동맹의 땅(같으면 번호가 작은 칸). 땅이 없으면 목표 칸. */
export function jointOriginIndex(state: GameState, allyId: string, targetIndex: number): number {
  const goal = state.tiles[targetIndex];
  let best = targetIndex;
  let bestD = Infinity;
  state.tiles.forEach((t, i) => {
    if (t.owner !== allyId) return;
    const d = (t.x - goal.x) ** 2 + (t.y - goal.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** 가는 중인 동맹 군대의 지금 위치(떠난 칸 → 목표 칸 직선, 지도 표시용). 가는 중이 아니면 null. */
export function jointMarchPosition(state: GameState, j: JointAttack): { x: number; y: number; progress: number } | null {
  if (!j.marching) return null;
  const to = state.tiles[j.targetIndex];
  const from = state.tiles[j.fromIndex ?? j.targetIndex] ?? to;
  if (!to) return null;
  const total = Math.max(1, j.arriveAt - j.requestedAt);
  const progress = Math.min(1, Math.max(0, (nowSec(state) - j.requestedAt) / total));
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress, progress };
}

/** 지도에 그릴 동맹 행군(가는 중인 것만). */
export function marchingJoints(state: GameState): JointAttack[] {
  return (state.jointAttacks ?? []).filter((j) => j.marching && !!state.tiles[j.targetIndex]);
}

/** 수비 측을 앞줄부터 n기만 남긴다(앞 전투에서 쓰러진 만큼 뺀다). */
export function limitDefenders(side: BattleSide, n: number | null | undefined): BattleSide {
  if (n === null || n === undefined || n >= side.units.length) return side;
  const keep = Math.max(0, Math.floor(n));
  return {
    ...side,
    units: side.units.slice(0, keep),
    squads: side.squads.map((s, i) => (i === 0 ? { ...s, count: keep } : { ...s, count: 0 })).filter((s) => s.count > 0),
  };
}

/** 플레이어 전투 뒤 기록: 이겼으면 플레이어가 차지, 졌으면 살아남은 수비군 수를 남긴다. */
export function notePlayerJointBattle(state: GameState, index: number, won: boolean, defenderSurvivors: number): void {
  const joint = activeJointOn(state, index);
  if (!joint) return;
  const expires = nowSec(state) + J().carryOverMinutes * 60;
  for (const j of jointAttacksOf(state)) {
    if (j.targetIndex !== index || !(j.marching || nowSec(state) < j.expiresAt)) continue;
    if (won) j.capturedBy = state.playerId;
    else j.defendersLeft = defenderSurvivors;
    if (!j.marching) j.expiresAt = Math.max(j.expiresAt, expires);
  }
}

/** 공동 공격으로 동맹이 먼저 차지한 내 행군 목표면 그 동맹 id(싸우지 않고 돌아가야 한다). */
export function jointCapturedByAlly(state: GameState, index: number): string | null {
  const owner = state.tiles[index]?.owner;
  if (!owner || !isPlayerAlly(state, owner)) return null;
  const hit = jointAttacksOf(state).find((j) => j.targetIndex === index && j.capturedBy === owner && nowSec(state) < Math.max(j.expiresAt, j.arriveAt));
  return hit ? owner : null;
}

/** 다음에 도착할 동맹 군대(이 시각까지). */
export function nextJointArrival(state: GameState, untilSec: number): JointAttack | null {
  return (
    jointAttacksOf(state)
      .filter((j) => j.marching && j.arriveAt <= untilSec)
      .sort((a, b) => a.arriveAt - b.arriveAt || a.id - b.id)[0] ?? null
  );
}

/** 동맹 군대 도착: 땅 주인이 그대로면 수비군과 싸우고, 이기면 동맹이 차지한다. 바뀌었으면 돌아간다. */
export function resolveJointArrival(state: GameState, joint: JointAttack): void {
  joint.marching = false;
  const ally = state.factions.find((f) => f.id === joint.allyId);
  const tile = state.tiles[joint.targetIndex];
  const now = nowSec(state);
  joint.expiresAt = Math.max(joint.arriveAt, now) + J().carryOverMinutes * 60;
  const back = (text: string) => {
    if (ally && !ally.eliminatedAt) ally.troops += joint.troops;
    state.log.push({ at: state.clockMinutes, text, kind: 'info' });
  };
  const name = ally?.name ?? joint.allyId;
  if (!ally || ally.eliminatedAt || !tile) {
    joint.troops = 0;
    return;
  }
  if (tile.owner !== joint.targetOwner) {
    back(`${name}의 군대가 (${tile.x},${tile.y})에 도착했지만 이미 주인이 바뀌어 돌아갑니다.`);
    return;
  }
  const rival = state.factions.find((f) => f.id === tile.owner);
  // 동맹 군대: AI 수비대와 같은 병종·레벨표(management.json battle.aiDefender), 그 세력의 공격·체력 배율
  const rule = specs.management.battle.aiDefender;
  const soldierId = rule.soldierBySize[ally.size] ?? 'long_spear';
  const attackers = Array.from({ length: joint.troops }, (_, i) =>
    makeUnit(soldierId, rule.level, 'attacker', `${ally.id}-j${joint.id}-${i}`, { pos: Math.floor(i / 4), mods: { atkMul: ally.atkMul, hpMul: ally.hpMul } }),
  );
  const defender = limitDefenders(defenderSide(state, tile), joint.defendersLeft);
  const report = simulateBattle(attackers, defender.units, specs.battle, mulberry32(hashSeed(`${state.seed}:joint-battle:${joint.id}`)), {
    defenderDefense: Math.min(0.8, defender.defense),
    defenderFortified: tileFortified(state, tile),
    attackerLabel: ally.name,
    defenderLabel: defender.label,
    defenderSquads: defender.squads,
  });
  const survivors = Math.max(0, joint.troops - report.attackerLosses);
  ally.troops += survivors;
  joint.troops = survivors;
  if (state.diplomacy && rival) state.diplomacy = adjustAiRelation(state.diplomacy, ally.id, rival.id, -specs.diplomacy.rules.attackTargetDrop);
  if (!report.won) {
    joint.defendersLeft = report.defenderSurvivors;
    state.log.push({
      at: state.clockMinutes,
      text: `${name}의 공동 공격 — (${tile.x},${tile.y}) 공격 실패. 수비군 ${report.defenderSurvivors}기가 남았습니다.`,
      kind: 'battle',
    });
    return;
  }
  joint.capturedBy = ally.id;
  joint.defendersLeft = 0;
  tile.owner = ally.id;
  tile.beast = null;
  tile.protectionUntil = state.clockMinutes + specs.map.capture.protectionMinutesAfterCapture;
  state.log.push({ at: state.clockMinutes, text: `${name}이(가) 공동 공격으로 (${tile.x},${tile.y})를 차지했습니다.`, kind: 'capture' });
  // 거점이면 AI 간 교전(ai.ts aiSkirmish)과 같이 그 세력의 영지를 모두 가져간다.
  if (rival && rival.capital === tile.index) {
    for (const owned of state.tiles) if (owned.owner === rival.id) owned.owner = ally.id;
    rival.troops = 0;
    rival.food = 0;
    state.invasion.threats = state.invasion.threats.filter((t) => t.factionId !== rival.id);
    state.log.push({ at: state.clockMinutes, text: `${name}이(가) ${rival.name}의 거점을 함락했습니다.`, kind: 'capture' });
  }
}

/** 오래된 기록 정리(결판 뒤 carryOver 가 지난 것). */
export function pruneJointAttacks(state: GameState): void {
  const now = nowSec(state);
  state.jointAttacks = jointAttacksOf(state).filter((j) => j.marching || now < j.expiresAt);
}
