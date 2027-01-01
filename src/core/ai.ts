import { recordBattle } from './battle-log';
import { fightingSquads } from './squads';
import { invasionProfile, specs } from '../spec';
import type { MapSpec } from '../spec/types';
import { makeUnit, simulateBattle, type Unit } from './battle';
import { attachRoster } from './battle-replay';
import { buildingLossOf, defenseBuildingUnits, garrisonSide, playerArmySide, playerDefenseBonus, tileFortified } from './combat';
import { applyGarrisonLosses, holdingAt } from './territory';
import { buildingLevel, soldierNameOf, territoryCount } from './management';
import { neighbors } from './mapgen';
import { aiOutpostTick } from './ai-outpost';
import { aiElapsed, aiInterval } from './pace';
import { mulberry32 } from './rng';
import type { BattleReport, DefenseRecord, Faction, GameState, InvasionState, PendingInvasion, Tile, TroopStack } from './types';
import { admitWounded } from './hospital';
import { adjustAiRelation } from './diplomacy';
import { beginOwnerIndex, endOwnerIndex, invalidateOwnerIndex, noteOwnerChange, ownedTilesOf } from './owner-index';
import { aiMayAttackPlayer, applyAllyReinforcements } from './embassy';
import { awardMerit } from './politics';
import { lordDefended, lordLevy } from './rebellion';

/**
 * AI 세력 성장·확장·침공·방어(M3).
 *
 * - AI 자원·병력 생산, 인접 무주지 확장, 플레이어/다른 AI 침공은 `invasion.json`
 *   (provenance: design)과 `difficulty.json` 의 공격성·성장 배율로 계산한다.
 * - 침공은 계획 → 봉수대 경보(탐지) → 도착 시 자동 방어전 순서다.
 *   방어전은 플레이어의 출전 부대 + 지형·구조물 + 봉수대·국경 수비대 방어로 치른다.
 * - 이 모듈은 `src/skins` 를 모른다(규칙만 계산하고, 표시는 UI 가 스펙·스킨으로 만든다).
 */

const INV = specs.invasion;

function pf(difficultyId: string) {
  return invasionProfile(difficultyId);
}

export function passableTile(tile: Tile, mapSpec: MapSpec = specs.map): boolean {
  const terrain = mapSpec.terrain.find((t) => t.id === tile.terrain);
  return !!terrain && terrain.passable;
}

/** 봉수대 레벨이 앞당기는 경보 시간(분). 봉수대가 없으면 0(도착 시점에야 안다). */
export function beaconWarnMinutes(state: GameState): number {
  const level = buildingLevel(state, 'watchtower');
  if (level <= 0) return 0;
  return Math.min(INV.beacon.maxWarnMinutes, INV.beacon.warnMinutesPerLevel * level);
}

export function emptyInvasionState(): InvasionState {
  return { threats: [], records: [], nextId: 1 };
}

/** 아직 도착하지 않았고, 봉수대가 이미 포착한 침공(도착 임박 순). */
export function detectedThreats(state: GameState): PendingInvasion[] {
  return state.invasion.threats
    .filter((t) => t.detectedAt <= state.clockMinutes && t.arrivesAt > state.clockMinutes)
    .sort((a, b) => a.arrivesAt - b.arrivesAt || a.id - b.id);
}

export interface ThreatView {
  id: number;
  factionName: string;
  factionColor: string;
  targetLabel: string;
  minutesLeft: number;
  troops: number;
  against: 'player' | 'ai';
}

/** HUD·패널용 침공 경보 목록(스킨 명칭 없이 좌표만 쓴다). */
export function threatViews(state: GameState): ThreatView[] {
  return detectedThreats(state).map((threat) => {
    const faction = state.factions.find((f) => f.id === threat.factionId);
    const tile = state.tiles[threat.targetIndex];
    return {
      id: threat.id,
      factionName: faction?.name ?? threat.factionId,
      factionColor: faction?.color ?? '#b4442f',
      targetLabel: tile ? `(${tile.x},${tile.y})` : '—',
      minutesLeft: Math.max(0, Math.round(threat.arrivesAt - state.clockMinutes)),
      troops: threat.troops,
      against: threat.against,
    };
  });
}

/** 플레이어 영지 중 이 세력과 맞닿아 있고 보호가 끝난 타일(자원지·거점 우선). */
function playerTarget(state: GameState, faction: Faction): number | null {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const candidates: { index: number; score: number }[] = [];
  for (const tile of ownedTilesOf(state, faction.id)) {
    for (const nb of neighbors(tile.index, width, height)) {
      const target = state.tiles[nb];
      if (target.owner !== state.playerId) continue;
      if (target.protectionUntil > state.clockMinutes) continue;
      const capitalBonus = state.factions.find((f) => f.id === state.playerId)?.capital === nb ? 100 : 0;
      const plotScore = (target.plot ? target.plot.level * 10 : 0) + (target.structure === 'ruin' ? specs.victory.ruins.aiRuinTargetBonus : 0);
      const capital = state.tiles[faction.capital];
      const dist = capital ? Math.abs(target.x - capital.x) + Math.abs(target.y - capital.y) : 0;
      candidates.push({ index: nb, score: capitalBonus + plotScore - dist * 0.1 });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  return candidates[0].index;
}

/** 반란군은 맞닿지 않아도 곧장 수도를 노린다(보호 중이면 기다린다). */
function rebelTarget(state: GameState): number | null {
  const capital = state.factions.find((f) => f.id === state.playerId)?.capital;
  const tile = capital === undefined ? undefined : state.tiles[capital];
  if (!tile || tile.owner !== state.playerId || tile.protectionUntil > state.clockMinutes) return null;
  return tile.index;
}

/** 다른 AI 세력과 맞닿은 타일(보호가 끝난 것). */
function rivalTarget(state: GameState, faction: Faction): { index: number; owner: string } | null {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const candidates: { index: number; owner: string }[] = [];
  for (const tile of ownedTilesOf(state, faction.id)) {
    for (const nb of neighbors(tile.index, width, height)) {
      const target = state.tiles[nb];
      if (!target.owner || target.owner === state.playerId || target.owner === faction.id) continue;
      if (target.protectionUntil > state.clockMinutes) continue;
      candidates.push({ index: nb, owner: target.owner });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.index - b.index);
  return candidates[0];
}

/** AI 병력·군량 생산과 유지비. */
export function aiGrowth(state: GameState, faction: Faction, minutes: number): void {
  const g = INV.growth;
  const tiles = territoryCount(state, faction.id);
  if (tiles === 0) return;
  const hours = aiElapsed(minutes) / 60;
  const mul = pf(state.difficultyId).troopsMul;
  faction.food += g.foodPerHourPerTile * tiles * hours;
  faction.troops += g.troopsPerHourPerTile * tiles * hours * (0.5 + faction.aggression) * faction.growthPerHour * mul;
  faction.troops = Math.min(g.troopCapPerTile * tiles, faction.troops);
  faction.food -= g.foodUpkeepPerTroopPerHour * faction.troops * hours;
  if (faction.food < 0) {
    faction.food = 0;
    const before = faction.troops;
    faction.troops = Math.max(0, faction.troops * (1 - g.starveTroopLossPct / 100));
    if (before - faction.troops >= 1) {
      state.log.push({
        at: state.clockMinutes,
        text: `${faction.name}이(가) 군량 부족으로 병력 ${Math.round(before - faction.troops)}기를 잃었습니다.`,
        kind: 'invasion',
      });
    }
  }
}

/** AI가 군량을 써서 인접 무주지로 자란다(기존 성장 규칙을 스펙 값으로 대체). */
export function aiExpand(state: GameState, faction: Faction, minutes: number): void {
  const g = INV.growth;
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  // 원작 비율 지도는 거의 모든 땅이 짐승 자원지라, 낮은 레벨 자원지로도 넓힌다(예전 대전은 0 = 짐승 칸 제외).
  const beastPlotMax = state.mapSpec.grid.aiClaimPlotMaxLevel ?? 0;
  // 확장 몫을 모아 1이 넘을 때마다 1칸(짧은 틱·느린 대전 속도에서도 확장이 사라지지 않는다).
  const carry = (faction.expandCarry ?? 0) + Math.max(0, aiElapsed(minutes) / 60) * faction.growthPerHour * (0.5 + faction.aggression);
  const wanted = Math.min(g.maxExpansionsPerTick, Math.floor(carry));
  faction.expandCarry = Math.min(g.maxExpansionsPerTick, carry - wanted);
  if (wanted <= 0) return;
  for (let n = 0; n < wanted; n += 1) {
    if (faction.food < g.expansionFoodCost) return;
    const frontier: number[] = [];
    for (const tile of ownedTilesOf(state, faction.id)) {
      for (const nb of neighbors(tile.index, width, height)) {
        const target = state.tiles[nb];
        if (target.owner !== null) continue;
        if (target.beast !== null && (target.plot?.level ?? Infinity) > beastPlotMax) continue;
        if (!passableTile(target)) continue;
        frontier.push(nb);
      }
    }
    if (frontier.length === 0) return;
    frontier.sort((a, b) => a - b);
    const pick = frontier[(state.clockMinutes + n) % frontier.length];
    faction.food -= g.expansionFoodCost;
    state.tiles[pick].owner = faction.id;
    state.tiles[pick].beast = null;
    state.tiles[pick].protectionUntil = 0;
    noteOwnerChange(pick, null, faction.id);
  }
}

/** 침공 계획: 도착 예정 시각과 봉수대 탐지 시각을 함께 정한다. */
export function planInvasion(state: GameState, faction: Faction): void {
  const inv = INV.invasion;
  const p = pf(state.difficultyId);
  if (state.clockMinutes < faction.nextInvasionAt) return;
  faction.nextInvasionAt = state.clockMinutes + aiInterval(inv.intervalMinutes * p.intervalMul);
  if (faction.truceUntil > state.clockMinutes) return;
  // 이미 보낸 침공이 도착 전이면 같은 병력을 또 보내지 않는다.
  if (state.invasion.threats.some((t) => t.factionId === faction.id)) return;
  if (faction.troops < inv.minTroops) return;
  // 외교: 동맹·불가침 중인 세력은 플레이어를 노리지 않는다.
  if (!aiMayAttackPlayer(state, faction.id)) return;
  const target = faction.rebel ? rebelTarget(state) : playerTarget(state, faction);
  if (target === null) return;
  const troops = Math.min(inv.maxInvaders, Math.floor(faction.troops * inv.commitFraction));
  if (troops < inv.minTroops) return;
  const warn = beaconWarnMinutes(state);
  const arrivesAt = state.clockMinutes + inv.travelMinutes;
  state.invasion.threats.push({
    id: state.invasion.nextId,
    factionId: faction.id,
    targetIndex: target,
    troops,
    createdAt: state.clockMinutes,
    detectedAt: Math.max(state.clockMinutes, arrivesAt - warn),
    arrivesAt,
    against: 'player',
    alerted: false,
  });
  state.invasion.nextId += 1;
}

/** 봉수대가 포착한 순간을 로그에 남긴다(경보는 HUD·패널이 그린다). */
function logDetections(state: GameState): void {
  for (const threat of state.invasion.threats) {
    if (threat.alerted || threat.detectedAt > state.clockMinutes || threat.arrivesAt <= state.clockMinutes) continue;
    threat.alerted = true;
    const faction = state.factions.find((f) => f.id === threat.factionId);
    const tile = state.tiles[threat.targetIndex];
    state.log.push({
      at: state.clockMinutes,
      text: `봉수대 경보: ${faction?.name ?? threat.factionId}이(가) (${tile?.x ?? 0},${tile?.y ?? 0})로 침공합니다. ${Math.round(threat.arrivesAt - state.clockMinutes)}분 후 도착.`,
      kind: 'invasion',
    });
  }
}

/** AI 침공 부대(병종·레벨은 management.json battle.aiDefender, 배율은 difficulty aiLords). */
export function aiInvasionUnits(faction: Faction, troops: number): Unit[] {
  const rule = specs.management.battle.aiDefender;
  const soldierId = rule.soldierBySize[faction.size] ?? 'long_spear';
  const count = Math.max(1, Math.min(specs.invasion.invasion.maxInvaders, Math.round(troops)));
  return Array.from({ length: count }, (_, i) =>
    makeUnit(soldierId, rule.level, 'attacker', `${faction.id}-${i}`, {
      pos: Math.floor(i / 4),
      mods: { atkMul: faction.atkMul, hpMul: faction.hpMul },
    }),
  );
}

function aiSquadSummary(faction: Faction, troops: number) {
  const rule = specs.management.battle.aiDefender;
  const soldierId = rule.soldierBySize[faction.size] ?? 'long_spear';
  return [
    {
      id: soldierId,
      name: soldierNameOf(soldierId),
      level: rule.level,
      count: Math.max(1, Math.round(troops)),
      heroId: null,
      heroName: null,
      equipmentNames: [],
    },
  ];
}

/** 영주 수비군(징집병) 유닛·편성 요약. 병종·레벨은 AI 수비대 규칙의 중형 세력 값. */
function lordLevySide(lordName: string, count: number): { units: Unit[]; squads: ReturnType<typeof aiSquadSummary> } {
  const rule = specs.management.battle.aiDefender;
  const soldierId = rule.soldierBySize.medium ?? 'long_spear';
  const units = Array.from({ length: count }, (_, i) => makeUnit(soldierId, rule.level, 'defender', `levy-${i}`, { pos: Math.floor(i / 4) }));
  return {
    units,
    squads: [{ id: soldierId, name: `${soldierNameOf(soldierId)}(${lordName} 징집병)`, level: rule.level, count, heroId: null, heroName: null, equipmentNames: [] }],
  };
}

/** 수비 측(플레이어) 손실을 출전 부대에 반영한다. */
function applyDefenderLosses(state: GameState, losses: number, lost: TroopStack[]): number {
  let remaining = losses;
  let applied = 0;
  for (const squad of fightingSquads(state)) {
    if (remaining <= 0) break;
    const take = Math.min(squad.count, remaining);
    squad.count -= take;
    remaining -= take;
    applied += take;
    if (take > 0) lost.push({ soldierId: squad.soldierId, level: squad.level, count: take });
  }
  state.army = state.army.filter((squad) => squad.count > 0);
  return applied;
}

/** 도착한 침공을 자동 방어전으로 결판한다. */
function resolvePlayerInvasion(state: GameState, threat: PendingInvasion): void {
  const inv = INV.invasion;
  const p = pf(state.difficultyId);
  const faction = state.factions.find((f) => f.id === threat.factionId);
  const tile = state.tiles[threat.targetIndex];
  if (!faction) return;
  // 영지가 모두 사라진 세력의 침공은 취소된다.
  if (territoryCount(state, faction.id) === 0) return;
  if (!tile || tile.owner !== state.playerId || tile.protectionUntil > state.clockMinutes) {
    // 계획과 도착 사이에 대상이 바뀌었다 — 병력은 돌아온다.
    return;
  }
  // 외교: 동맹이 확률로 지원군을 보내 침공군을 줄인다.
  applyAllyReinforcements(state, threat);
  if (threat.troops < 1) {
    state.log.push({ at: state.clockMinutes, text: `동맹 지원군이 ${faction.name}의 침공을 막아 냈습니다.`, kind: 'invasion' });
    return;
  }
  // v6: 행군 중인 팀은 수비에 오지 못하고, 그 영토의 주둔 병력이 앞에 선다. 행군 중이 아닌 팀은 모두 수비에 나선다.
  const army = fightingSquads(state).length === 0 ? { units: [], squads: [], label: '내 부대', defense: 0 } : playerArmySide(state, undefined, 'defender');
  const garrison = garrisonSide(state, tile.index);
  // 정치: 충성 영주의 영지면 영주가 징집병을 보태 함께 지킨다(자동 수비).
  const levy = lordLevy(state, tile.index);
  const levySide = levy ? lordLevySide(levy.lord.name, levy.count) : { units: [], squads: [] };
  const baseLabel = garrison.units.length > 0 ? (army.units.length > 0 ? '주둔 + 내 부대' : '주둔 부대') : army.label;
  // 원작 수비 건물 유닛(성벽·변새막사·이정속): 그 건물을 지은 본성이면 함께 지킨다.
  const buildingUnits = defenseBuildingUnits(state, tile);
  const wallSquad = buildingUnits.map((u) => ({ id: u.soldierId, name: u.name, level: u.level, count: 1, heroId: null, heroName: null, equipmentNames: [] }));
  const defender = {
    units: [...buildingUnits, ...garrison.units, ...levySide.units, ...army.units],
    squads: [...wallSquad, ...garrison.squads, ...levySide.squads, ...army.squads],
    label: levy ? `${baseLabel} + 영주 수비군` : baseLabel,
  };
  const attackUnits = aiInvasionUnits(faction, threat.troops);
  const defense = playerDefenseBonus(state, tile);
  const report = simulateBattle(attackUnits, defender.units, specs.battle, mulberry32(state.seed + threat.id * 7919 + state.clockMinutes), {
    defenderDefense: defense,
    defenderFortified: tileFortified(state, tile),
    attackerLabel: faction.name,
    defenderLabel: defender.label,
    attackerSquads: aiSquadSummary(faction, threat.troops),
    defenderSquads: defender.squads,
  });
  report.defense = true;
  // 리플레이용 출전 명단(기록 전용 — 전투 결과·난수 순서와 무관)
  attachRoster(report, attackUnits, defender.units);
  const lost: TroopStack[] = [];
  const soldierLosses = report.defenderLosses - buildingLossOf(report, buildingUnits);
  const garrisonLosses = applyGarrisonLosses(holdingAt(state, tile.index), soldierLosses, lost);
  // 영주 징집병 손실은 영주 몫(내 병력에서 빼지 않는다)
  const levyLosses = Math.min(levy?.count ?? 0, Math.max(0, soldierLosses - garrisonLosses));
  const playerLosses = garrisonLosses + applyDefenderLosses(state, soldierLosses - garrisonLosses - levyLosses, lost);
  // 병원: 잃은 수비 병력 일부가 부상병으로 돌아온다.
  admitWounded(state, lost);
  faction.troops = Math.max(0, faction.troops - report.attackerLosses);
  const capital = state.factions.find((f) => f.id === state.playerId)?.capital;

  if (report.won) {
    // AI 승리 — 타일을 빼앗는다.
    tile.owner = faction.id;
    tile.beast = null;
    tile.protectionUntil = state.clockMinutes + inv.captureProtectionMinutes;
    state.log.push({
      at: state.clockMinutes,
      text: `${faction.name}이(가) (${tile.x},${tile.y})를 침공해 빼앗았습니다. 수비 손실 ${playerLosses}기.`,
      kind: 'invasion',
    });
    if (capital === tile.index) {
      state.phase = 'defeat';
      state.log.push({ at: state.clockMinutes, text: '거점이 함락되어 패배했습니다.', kind: 'error' });
    }
  } else {
    faction.truceUntil = state.clockMinutes + aiInterval(inv.defeatTruceMinutes * p.truceMul);
    // 정치: 영지 방어 공적 +35 — 그 칸에 주둔한 팀의 영웅(없으면 본성 팀)
    const here = state.army.filter((s) => s.at === tile.index);
    awardMerit(state, (here.length > 0 ? here : state.army.filter((s) => s.at == null)).map((s) => s.heroId), 'defense');
    // 영주가 함께 지켰으면 영주도 영지 방어 공적, 충성 소폭 상승
    if (levy) {
      awardMerit(state, [levy.lord.heroId], 'defense');
      lordDefended(levy.lord);
    }
    tile.protectionUntil = state.clockMinutes + inv.captureProtectionMinutes;
    state.log.push({
      at: state.clockMinutes,
      text: `(${tile.x},${tile.y}) 방어 성공 — ${faction.name} 격퇴. 적 손실 ${report.attackerLosses}기 · 아군 손실 ${playerLosses}기.`,
      kind: 'invasion',
    });
  }

  const record: DefenseRecord = {
    at: state.clockMinutes,
    factionId: faction.id,
    targetIndex: tile.index,
    won: !report.won,
    attackerTroops: threat.troops,
    attackerLosses: report.attackerLosses,
    defenderLosses: playerLosses,
    captured: report.won,
    rounds: report.rounds,
  };
  state.invasion.records.unshift(record);
  state.invasion.records = state.invasion.records.slice(0, 20);
  state.lastReport = report;
  recordBattle(state, report, tile.index);
}

/** AI 간 교전: 맞닿은 영토에서 병력 우위로 타일 하나를 가져간다(결정론적). */
function aiSkirmish(state: GameState, faction: Faction): void {
  const inv = INV.invasion;
  if (state.clockMinutes < faction.nextSkirmishAt) return;
  faction.nextSkirmishAt = state.clockMinutes + aiInterval(inv.aiVsAiDelayMinutes);
  const target = rivalTarget(state, faction);
  if (!target) return;
  const rival = state.factions.find((f) => f.id === target.owner);
  if (!rival || rival.kind !== 'ai') return;
  if (faction.troops < inv.minTroops) return;
  const attack = faction.troops;
  const defense = rival.troops * 0.6 + territoryCount(state, rival.id) * 0.5;
  const attackerLoss = Math.min(faction.troops, Math.round(defense * 0.3));
  faction.troops = Math.max(0, faction.troops - attackerLoss);
  rival.troops = Math.max(0, rival.troops - Math.round(attack * 0.2));
  // 외교: AI 끼리 공격하면 서로의 우호도가 떨어진다(공동 적·AI 동맹 판정에 쓰인다).
  if (state.diplomacy) state.diplomacy = adjustAiRelation(state.diplomacy, faction.id, rival.id, -specs.diplomacy.rules.attackTargetDrop);
  if (attack <= defense) return;
  const tile = state.tiles[target.index];
  tile.owner = faction.id;
  tile.protectionUntil = state.clockMinutes + inv.captureProtectionMinutes;
  invalidateOwnerIndex();
  const wasCapital = rival.capital === tile.index;
  state.log.push({
    at: state.clockMinutes,
    text: `${faction.name}이(가) ${rival.name}의 (${tile.x},${tile.y})를 빼앗았습니다.`,
    kind: 'invasion',
  });
  if (wasCapital) {
    for (const owned of state.tiles) {
      if (owned.owner === rival.id) owned.owner = faction.id;
    }
    rival.troops = 0;
    rival.food = 0;
    state.log.push({ at: state.clockMinutes, text: `${faction.name}이(가) ${rival.name}의 거점을 함락했습니다.`, kind: 'invasion' });
  }
}

/**
 * 시간 경과 1회분의 AI 처리. `advanceTime` 이 자원 생산 뒤에 호출한다.
 * 순서: 성장·확장 → 새 침공 계획 → 경보 로그 → 도착분 방어전 → AI 간 교전.
 */
export function aiTick(state: GameState, minutes: number): void {
  // 5단계 선행 최적화: 이 턴 동안 세력별 영지 색인을 쓴다(세력마다 지도 전체를 훑지 않는다).
  beginOwnerIndex(state);
  try {
    aiTickInner(state, minutes);
  } finally {
    endOwnerIndex();
  }
}

function aiTickInner(state: GameState, minutes: number): void {
  const aiFactions = state.factions.filter((f) => f.kind === 'ai');
  // 초소 자재 수입용 영지 칸 수: 세력마다 다시 세지 않게 틱 처음에 한 번 센다.
  const owned = new Map<string, number>();
  for (const tile of state.tiles) if (tile.owner) owned.set(tile.owner, (owned.get(tile.owner) ?? 0) + 1);
  for (const faction of aiFactions) {
    // 정치 3단계 반란군: 늘거나 퍼지지 않고(가진 병력만) 수도로만 진군한다. 진압되면 멈춘다.
    if (faction.rebel && faction.eliminatedAt) continue;
    if (!faction.rebel) {
      aiGrowth(state, faction, minutes);
      aiExpand(state, faction, minutes);
      aiOutpostTick(state, faction, minutes, owned.get(faction.id) ?? 0);
    }
    planInvasion(state, faction);
  }
  logDetections(state);
  const due = state.invasion.threats.filter((t) => t.arrivesAt <= state.clockMinutes);
  state.invasion.threats = state.invasion.threats.filter((t) => t.arrivesAt > state.clockMinutes);
  // 방어전은 다른 모듈(전투·손실·함락)이 주인을 바꿀 수 있어 그동안은 색인을 끈다.
  if (due.length > 0) {
    endOwnerIndex();
    for (const threat of due) resolvePlayerInvasion(state, threat);
    beginOwnerIndex(state);
  }
  for (const faction of aiFactions) if (!faction.rebel) aiSkirmish(state, faction);
}

/** 가장 최근 방어전(전장 오버레이용). */
export function lastDefenseReport(state: GameState): BattleReport | null {
  return state.lastReport && state.lastReport.defense ? state.lastReport : null;
}
