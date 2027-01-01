import { teamKey } from './squads';
import { buildingDef, START_SOLDIERS } from './management';
import type { GameState, MarchState } from './types';
import { ECON_VERSION, STATE_VERSION } from './game';
import { costScale } from './economy';
import { aiInterval } from './pace';
import { assignAlliances, initVictoryState } from './victory';
import { isTilePack, packTiles, unpackTiles } from './tile-pack';
import { emptyCastle, resourceBuildingForPlot, syncCastleLayout, syncHoldingLayout } from './territory';
import { equipmentEffectEntry, specs } from '../spec';
import { initialOptions } from './exclusive-options';
import { draftPicksEarned, normalizeDraft } from './draft';
import { normalizeHospital } from './hospital';
import { normalizeGovernance } from './governance';
import { normalizePolicyResearch } from './policy-research';
import { normalizeDiplomacy } from './embassy';
import { normalizeMarket } from './market';
import { normalizeDelegation } from './delegation';
import { normalizeWheel } from './wheel';
import { normalizeJointAttacks } from './joint-attack';
import { settlePlotBeasts } from './mapgen';

const specsInvasion = specs.invasion;

/** 저장소 추상화: 웹은 localStorage, 앱은 Capacitor Preferences/SQLite 를 끼워 넣는다. */
export interface StorageAdapter {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export class MemoryStorage implements StorageAdapter {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

export class BrowserStorage implements StorageAdapter {
  constructor(private readonly keyPrefix = 'acres:') {}
  getItem(key: string): string | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(this.keyPrefix + key);
  }
  setItem(key: string, value: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(this.keyPrefix + key, value);
  }
  removeItem(key: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(this.keyPrefix + key);
  }
}

export const SAVE_KEY = 'save:current';

/** 세이브 직렬화: 타일은 `tilePack` 으로 압축한다(600×600 = 36만 칸, §tile-pack). */
export function serializeState(state: GameState): string {
  // 미수령 보물상자 알림·전투 보고 기록은 세션 메모리 전용이라 세이브에 넣지 않는다(저장 구조 유지).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { tiles, chests, chestSeq, battleLog, battleSeq, ...rest } = state;
  const grid = state.mapSpec?.grid;
  const width = grid?.mvpWidth ?? Math.round(Math.sqrt(tiles.length));
  const height = grid?.mvpHeight ?? Math.ceil(tiles.length / Math.max(1, width));
  return JSON.stringify({ ...rest, tilePack: packTiles(tiles, width, height) });
}

export function deserializeState(raw: string): GameState | null {
  const parsed = JSON.parse(raw) as GameState & { tilePack?: unknown };
  if (!parsed || typeof parsed !== 'object') return null;
  if (!Array.isArray(parsed.tiles) && isTilePack(parsed.tilePack)) parsed.tiles = unpackTiles(parsed.tilePack);
  delete parsed.tilePack;
  if (!Array.isArray(parsed.tiles)) return null;
  return parsed;
}

/** 이어받지 못한 세이브(깨졌거나 버전이 맞지 않음)를 옮겨 두는 키. 가장 최근 1건만 둔다. */
export const BACKUP_KEY = 'save:backup';

/**
 * 대전을 저장한다. 저장소가 가득 찼거나 쓸 수 없으면 예외 대신 false 를 돌려준다
 * (이전 세이브는 그대로 남는다 — localStorage.setItem 은 실패하면 값을 바꾸지 않는다).
 */
export async function saveGame(state: GameState, storage: StorageAdapter): Promise<boolean> {
  try {
    await storage.setItem(SAVE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** 세이브 버전 이전 함수: `v` 버전 세이브를 `v + 1` 버전으로 바꾼다(원본 객체를 고친다). */
export type SaveStep = (state: Record<string, unknown>) => void;

/**
 * 버전 이전 사슬. 키는 이전 전 버전이다. STATE_VERSION 을 올릴 때 `[이전 버전]: (s) => { ... }` 을 하나씩 더하면
 * 그 버전 세이브가 지금 버전까지 차례로 옮겨진다(예: 7 → 8 → 9).
 * v7 이 이어받는 가장 오래된 버전이다. v6 이하(마구간·공방·연구소·정책 연구가 있던 판)는 규칙이 달라 사슬에 없다.
 */
export const SAVE_MIGRATIONS: Readonly<Record<number, SaveStep>> = {};

/** `from` 버전 세이브를 지금 버전까지 옮길 수 있는가. 지금보다 새 버전(앱을 되돌린 경우)은 못 옮긴다. */
export function canMigrate(from: unknown, steps: Readonly<Record<number, SaveStep>> = SAVE_MIGRATIONS): boolean {
  if (typeof from !== 'number' || !Number.isInteger(from) || from > STATE_VERSION) return false;
  for (let v = from; v < STATE_VERSION; v++) if (!steps[v]) return false;
  return true;
}

/**
 * 세이브를 읽는다. 지금 버전까지 옮길 수 없는 세이브(깨진 JSON·v6 이하·앱보다 새 버전)는
 * 대전 세이브 자리에서 빼 `BACKUP_KEY` 로 옮기고 null(새 대전)을 돌려준다 — 원문은 지우지 않고 백업에 남는다.
 * 화면·소리 설정 같은 다른 키는 건드리지 않는다.
 */
export async function loadGame(storage: StorageAdapter): Promise<GameState | null> {
  const raw = await storage.getItem(SAVE_KEY);
  if (!raw) return null;
  let parsed: GameState | null = null;
  try {
    parsed = deserializeState(raw);
  } catch {
    parsed = null;
  }
  const loaded = parsed && canMigrate(parsed.version) ? safeMigrate(parsed) : null;
  if (!loaded) {
    await setAside(storage, raw);
    return null;
  }
  return loaded;
}

function safeMigrate(state: GameState): GameState | null {
  try {
    return migrate(state);
  } catch {
    return null;
  }
}

async function setAside(storage: StorageAdapter, raw: string): Promise<void> {
  try {
    await storage.setItem(BACKUP_KEY, raw);
  } catch {
    // 백업할 자리가 없으면(저장소 가득 참) 백업 없이 비운다 — 새 대전을 저장할 자리가 먼저다.
  }
  await storage.removeItem(SAVE_KEY);
}

/**
 * 저장 포맷 정리. `SAVE_MIGRATIONS` 사슬로 지금 버전(v7)까지 옮긴 뒤 빠진 값을 채운다.
 * 옮길 수 없는 버전(v6 이하·앱보다 새 버전)은 null.
 */
export function migrate(state: GameState, steps: Readonly<Record<number, SaveStep>> = SAVE_MIGRATIONS): GameState | null {
  if (!canMigrate(state.version, steps)) return null;
  for (let v = state.version; v < STATE_VERSION; v++) {
    steps[v](state as unknown as Record<string, unknown>);
    state.version = v + 1;
  }
  return normalize(state);
}

/** 예전 세이브의 '부대 전체' 행군(팀이 안 적힌 출전 부대 행군)을 팀마다 1건으로 나눈다. 같은 묶음으로 함께 도착한다. */
export function splitLegacyArmyMarches(state: GameState): void {
  if (!Array.isArray(state.marches)) return;
  const out: MarchState[] = [];
  let seq = typeof state.marchSeq === 'number' ? state.marchSeq : 1;
  for (const m of state.marches) {
    if (!m.usesArmy || m.squad !== undefined) {
      out.push(m);
      continue;
    }
    const squads = state.army.filter((s) => s.count > 0);
    squads.forEach((s, k) => {
      out.push({ ...m, id: k === 0 ? m.id : seq++, squad: teamKey(s), group: m.id, troops: [], path: m.path.map((w) => ({ ...w })) });
    });
  }
  state.marches = out;
  state.marchSeq = Math.max(seq, ...out.map((m) => m.id + 1), 1);
}

/**
 * 경제 규모 개편 전 세이브(econVersion 없음)를 옮긴다.
 * - 식량·목재·석재·철 보유량에 costScale(1/10)을 곱한다(비용·용량이 같은 배율로 줄었다).
 * - 자원 건물(농장·벌목장·채석장)은 종류가 맞는 자원지 칸에 있는 것만 남기고, 레벨은 자원지 레벨까지로 줄인다.
 *   맞지 않는 칸(일반 땅·다른 자원지)의 자원 건물은 없앤다. 초소·목책·보급소는 그대로.
 */
export function migrateEconomy(state: GameState): GameState {
  if (state.econVersion === ECON_VERSION) return state;
  const scale = costScale();
  for (const key of ['food', 'wood', 'stone', 'iron'] as const) {
    if (typeof state.resources?.[key] === 'number') state.resources[key] = Math.round(state.resources[key] * scale);
  }
  for (const holding of state.holdings ?? []) {
    const plot = state.tiles[holding.index]?.plot;
    const keep = resourceBuildingForPlot(plot?.kind);
    holding.buildings = holding.buildings.filter((b) => {
      if (!specs.territory.holding.buildings.find((d) => d.id === b.id)?.resource) return true;
      return b.id === keep;
    });
    for (const b of holding.buildings) {
      if (b.id !== keep || !plot) continue;
      if (b.level >= plot.level) {
        b.level = plot.level;
        b.buildEndsAt = null;
      }
    }
  }
  state.econVersion = ECON_VERSION;
  return state;
}

function normalize(state: GameState): GameState {
  migrateEconomy(state);
  state.reserve = (state.reserve ?? []).map((squad) => ({ ...squad, heroId: squad.heroId ?? null, equipmentIds: squad.equipmentIds ?? [] }));
  state.army = (state.army ?? []).map((squad) => ({ ...squad, heroId: squad.heroId ?? null, equipmentIds: squad.equipmentIds ?? [] }));
  // 팀(부대)마다 주둔 칸을 갖는다. 예전 세이브의 부대 전체 주둔 칸(armyAt)은 모든 팀에 옮긴다.
  // 내 땅이 아니게 된 칸·본성은 본성(null)으로 둔다.
  const validAt = (at: unknown): number | null =>
    typeof at === 'number' && Number.isInteger(at) && state.tiles?.[at]?.owner === state.playerId && !(state.factions ?? []).some((f) => f.capital === at)
      ? at
      : null;
  const legacyAt = validAt(state.armyAt);
  for (const squad of state.army) squad.at = validAt(squad.at === undefined ? legacyAt : squad.at);
  delete state.armyAt;
  splitLegacyArmyMarches(state);
  // 없어진 건물(예: v6 초기 본성 마당의 농장·벌목장·채석장·제철소)은 버린다.
  state.buildings = (state.buildings ?? []).filter((b) => buildingDef(b.id) !== null);
  state.recruits = state.recruits ?? [];
  // 부대 편성 랜덤 모집: 필드가 없는 예전 세이브는 회차 0·무료 다시 뽑기 그대로로 시작한다.
  const hadUnlocked = Array.isArray((state.draft as { unlocked?: unknown } | undefined)?.unlocked);
  state.draft = normalizeDraft(state.draft);
  if (!hadUnlocked) {
    // 해제 목록이 없던 세이브: 이미 가진(부대·예비·모집 중) 병종은 해제한 것으로 치고, 그만큼 해제 횟수를 쓴 것으로 본다.
    const owned = [...state.army, ...(state.reserve ?? []), ...state.recruits].map((s) => s.soldierId).filter((id) => !START_SOLDIERS.includes(id));
    state.draft.unlocked = [...new Set(owned)];
    state.draft.picks = Math.min(draftPicksEarned(state), state.draft.unlocked.length);
  }
  state.trainings = Array.isArray(state.trainings) ? state.trainings : [];
  state.heroes = state.heroes ?? [];
  state.equipment = state.equipment ?? [];
  if (!state.buildings.some((b) => b.id === 'capital')) {
    state.buildings.push({ id: 'capital', level: 1, buildEndsAt: null });
  }
  // M3: AI 세력 병력·침공 상태가 없는 세이브는 지금 영지 규모로 채운다.
  const capPerTile = specsInvasion.growth.troopCapPerTile;
  for (const faction of state.factions ?? []) {
    const tiles = state.tiles.filter((t) => t.owner === faction.id).length;
    faction.troops = typeof faction.troops === 'number' ? faction.troops : faction.kind === 'ai' ? Math.round(tiles * capPerTile * 0.4) : 0;
    faction.food = typeof faction.food === 'number' ? faction.food : faction.kind === 'ai' ? specsInvasion.growth.expansionFoodCost * 2 : 0;
    faction.truceUntil = typeof faction.truceUntil === 'number' ? faction.truceUntil : 0;
    faction.nextInvasionAt = typeof faction.nextInvasionAt === 'number' ? faction.nextInvasionAt : state.clockMinutes + aiInterval(specsInvasion.invasion.firstInvasionMinutes);
    faction.nextSkirmishAt = typeof faction.nextSkirmishAt === 'number' ? faction.nextSkirmishAt : state.clockMinutes + aiInterval(specsInvasion.invasion.aiVsAiDelayMinutes);
  }
  state.invasion = state.invasion ?? { threats: [], records: [], nextId: 1 };
  state.invasion.threats = state.invasion.threats ?? [];
  state.invasion.records = state.invasion.records ?? [];
  state.invasion.nextId = state.invasion.nextId ?? 1;
  // M4: 초상화 급수·재능이 없는 영웅은 7급·재능 없음으로 시작한다(다시 그리기로 해금).
  state.heroes = state.heroes.map((hero) => ({
    ...hero,
    grade: typeof hero.grade === 'number' ? hero.grade : 0,
    redraws: typeof hero.redraws === 'number' ? hero.redraws : 0,
    draws: typeof hero.draws === 'number' ? hero.draws : 1,
    talents: Array.isArray(hero.talents) ? hero.talents : [],
  }));
  // M4: 효과가 없는 예전 장비는 자기 효과(중간값)를 하나 붙인다.
  state.equipment = state.equipment.map((inst) => ({
    ...inst,
    effects: Array.isArray(inst.effects)
      ? inst.effects
      : (equipmentEffectEntry(inst.itemId)?.effects.length ?? 0) > 0
        ? [{ itemId: inst.itemId, roll: 0.5 }]
        : [],
    recrafts: typeof inst.recrafts === 'number' ? inst.recrafts : 0,
    growth: Array.isArray(inst.growth) ? inst.growth : (specs.management.craft.growthStats[inst.itemId] ?? []).map(() => 0),
  }));
  // 전용 무기 랜덤 옵션: 옵션이 없는 예전 전용 무기는 시드로 옵션을 붙인다(잠금 없음).
  state.equipment = state.equipment.map((inst) => {
    const exclusive = specs.equipment.equipment.find((e) => e.id === inst.itemId)?.kind === 'exclusive';
    if (!exclusive) return inst;
    const options = Array.isArray(inst.options)
      ? inst.options.map((o) => ({ id: String(o.id), value: Number(o.value) || 0, locked: o.locked === true }))
      : initialOptions(state.seed, inst.id);
    return { ...inst, options, optionRerolls: typeof inst.optionRerolls === 'number' ? inst.optionRerolls : 0 };
  });
  // M5: 유적·연맹·결과. 예전 세이브는 지금 시각을 대전 시작으로 삼는다.
  if (!state.victory) {
    state.victory = initVictoryState(state.tiles, state.phase === 'choose-start' ? 0 : state.clockMinutes);
  }
  state.victory.ruins = state.victory.ruins ?? [];
  state.victory.result = state.victory.result ?? null;
  state.victory.battlesWon = state.victory.battlesWon ?? 0;
  state.victory.winterCheckedYear = state.victory.winterCheckedYear ?? 0;
  state.victory.startedAt = state.victory.startedAt ?? 0;
  if ((state.factions ?? []).some((f) => f.kind === 'ai' && f.leaderId === undefined)) assignAlliances(state.factions, state.tiles);
  // 공훈(보상 포인트)은 없앴다. 두루마리·승급패·고정기 보유량은 그대로 두고, 없으면 0으로 채운다.
  const res = state.resources as unknown as Record<string, number>;
  delete res.rewardPoint;
  for (const key of ['scroll', 'levelUp', 'fixer']) res[key] = typeof res[key] === 'number' ? res[key] : 0;
  // v6: 본성 마당·외부 영토·행군
  state.subSeconds = typeof state.subSeconds === 'number' ? state.subSeconds : 0;
  state.holdings = Array.isArray(state.holdings) ? state.holdings : [];
  for (const holding of state.holdings) {
    holding.buildings = holding.buildings ?? [];
    holding.garrison = holding.garrison ?? [];
  }
  state.marches = Array.isArray(state.marches) ? state.marches : [];
  state.marchLog = Array.isArray(state.marchLog) ? state.marchLog : [];
  state.marchSeq = typeof state.marchSeq === 'number' ? state.marchSeq : 1;
  // 세션 메모리 전용 목록(세이브에는 없다): 미수령 보물상자 알림·전투 보고 기록
  state.chests = Array.isArray(state.chests) ? state.chests : [];
  state.chestSeq = typeof state.chestSeq === 'number' ? state.chestSeq : state.chests.reduce((m, c) => Math.max(m, c.id + 1), 1);
  state.battleLog = Array.isArray(state.battleLog) ? state.battleLog : [];
  // 짐승·산적은 자원지 안에만 둔다: 따로 있던 짐승 칸·산적 소굴은 일반 땅이 된다.
  settlePlotBeasts(specs.map, state.tiles ?? []);
  state.battleSeq = typeof state.battleSeq === 'number' ? state.battleSeq : state.battleLog.reduce((m, e) => Math.max(m, e.id + 1), 1);
  state.castle = state.castle ?? emptyCastle();
  syncCastleLayout(state);
  syncHoldingLayout(state);
  state.freebies = {
    craft: state.freebies?.craft ?? 0,
    recruit: state.freebies?.recruit ?? 0,
    train: state.freebies?.train ?? 0,
    heal: state.freebies?.heal ?? 0,
  };
  // 병원·내정: 필드가 없는 예전 세이브는 빈 병원·빈 정책 칸으로 시작한다(지은 건물·연구소 정책은 그대로).
  state.hospital = normalizeHospital(state.hospital);
  state.governance = normalizeGovernance(state.governance);
  // 연구소 정책 연구: 필드가 없는 v7 세이브(연구소를 없앴던 버전)는 빈 목록으로 이어진다.
  state.policyResearch = normalizePolicyResearch(state.policyResearch);
  // 외교·저잣거리: 필드가 없는 v7 세이브는 모든 세력과 우호도 0·신뢰 70, 빈 장부로 시작한다.
  normalizeDiplomacy(state);
  state.market = normalizeMarket(state.market);
  // 돌림판: 필드가 없는 세이브는 아직 안 돌린 것으로 본다.
  state.wheel = normalizeWheel(state.wheel);
  // 군대 위탁 대기열: 필드가 없는 세이브는 빈 대기열로 시작한다.
  state.delegation = normalizeDelegation(state.delegation);
  // 공동 공격: 필드가 없는 세이브는 빈 목록(버전 올림 없음)
  normalizeJointAttacks(state);
  return state;
}

/** 이어할 세이브가 있는가. 예전 버전 세이브는 이때 지워지고 false 다(loadGame). */
export async function hasSave(storage: StorageAdapter): Promise<boolean> {
  return (await loadGame(storage)) !== null;
}

export async function clearSave(storage: StorageAdapter): Promise<void> {
  await storage.removeItem(SAVE_KEY);
}
