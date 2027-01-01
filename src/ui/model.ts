import { landArmySummary, landGarrisonSeconds, landHpLeft, landStaminaCost, staminaNow } from '../core/lands';
import { specs } from '../spec';
import { durationText, nowMinutes } from '../core/economy';
import { canClaim, plotCounts } from '../core/game';
import { activeBuilds, buildingDef, queuedBuilds, buildingLevel, equipmentDef, equipmentOf, hourlyProduction, storageCapFor } from '../core/management';
import { canLockOption, canRerollOptions, exclusiveOptionsOf, lockCost, lockedCount, optionDef, optionLabel } from '../core/exclusive';
import { optionRules } from '../core/exclusive-options';
import { particleFor } from './naming';
import { playerDefenseBonus } from '../core/combat';
import { threatViews } from '../core/ai';
import { canBuildRuin, isLeader, nextMilestone, ruinAt, ruinsOf } from '../core/victory';
import {
  armyAway,
  armyGarrisoned,
  canMarchAttack,
  canReturnArmy,
  canStationMarch,
  fmtDuration as fmtDurationSec,
  isArmyStationedAt,
  marchSpeedOptions,
  nowSec,
  squadsAt,
} from '../core/march';
import { idleSquads } from '../core/squads';
import type { GameState, Tile } from '../core/types';
import { expansionTileCount, guardOutpostDefense, plotYield, territoryTileCount, tileGuards, tileLevel, tileLevelLabel, tileLevelTier } from '../core/territory';
import {
  SEASON_ORDER,
  buildingName,
  fmtUntilChange,
  monsterName,
  plotName as skinPlotName,
  resourceName,
  seasonAt,
  seasonGauge,
  seasonName,
  soldierName,
  structureName,
  t,
  terrainName,
  weatherAt,
  weatherGlyph,
  weatherName,
  type SeasonId,
  type SeasonState,
  type Skin,
  type WeatherId,
  type WeatherState,
} from '../skins';

/**
 * 화면 모델 빌더.
 * HUD·팝업·모달은 이 함수들이 만든 값만 받아 DOM 을 만든다(게임 상태를 직접 읽지 않는다).
 * 계절·날씨는 표시 전용이며 `GameState` 를 바꾸지 않는다.
 */

export interface UiSettings {
  /** 날씨 파티클 표시 */
  weather: boolean;
  /** 계절 미리보기(자동 = 게임 시계) */
  seasonPreview: SeasonId | 'auto';
  /** 날씨 미리보기(자동 = 시계·시드) */
  weatherPreview: WeatherId | 'auto';
  /** 행군 실시간 배속(1초에 흐르는 게임 초) */
  marchSpeed: number;
  /** 지도 난이도 보기(영토 레벨 단계 색) */
  levelOverlay: boolean;
  /** 화면 맞춤: fill = 기기·창 화면을 꽉 채움(PC 는 창 전체, 모바일은 기기 화면), portrait = 세로 9:16 고정 */
  screenFit: ScreenFit;
  /** 색 보기: normal = 기본 색, safe = 색약 안전 팔레트(내 땅 파랑·남의 땅 주황 점선·동맹 자주) */
  colorVision: ColorVision;
  /** 글자 크기 배율(보통 1 · 크게 1.15 · 아주 크게 1.3) */
  textScale: number;
  /** 효과음 켜기 */
  sound: boolean;
  /** 효과음 음량(작게 0.3 · 보통 0.6 · 크게 1) */
  soundVolume: number;
  /** 화면 구석에 FPS(초당 프레임) 표시 — 실기기 성능 확인용 */
  showFps: boolean;
}

export type ScreenFit = 'fill' | 'portrait';
export const SCREEN_FIT_OPTIONS: readonly ScreenFit[] = ['fill', 'portrait'];

export type ColorVision = 'normal' | 'safe';
export const COLOR_VISION_OPTIONS: readonly ColorVision[] = ['normal', 'safe'];
export const TEXT_SCALE_OPTIONS: readonly number[] = [1, 1.15, 1.3];
export const SOUND_VOLUME_OPTIONS: readonly number[] = [0.3, 0.6, 1];

export const DEFAULT_UI_SETTINGS: UiSettings = {
  weather: true,
  seasonPreview: 'auto',
  weatherPreview: 'auto',
  marchSpeed: 1,
  levelOverlay: false,
  screenFit: 'fill',
  colorVision: 'normal',
  textScale: 1,
  sound: true,
  soundVolume: 0.6,
  showFps: false,
};

export function normalizeSettings(raw: unknown): UiSettings {
  const src = (raw ?? {}) as Partial<UiSettings>;
  const seasons: (SeasonId | 'auto')[] = ['auto', ...SEASON_ORDER];
  const weathers: (WeatherId | 'auto')[] = ['auto', 'clear', 'rain', 'storm', 'snow', 'leaves', 'blossom', 'wind'];
  return {
    weather: typeof src.weather === 'boolean' ? src.weather : true,
    seasonPreview: seasons.includes(src.seasonPreview as SeasonId) ? (src.seasonPreview as SeasonId | 'auto') : 'auto',
    weatherPreview: weathers.includes(src.weatherPreview as WeatherId)
      ? (src.weatherPreview as WeatherId | 'auto')
      : 'auto',
    marchSpeed: marchSpeedOptions().includes(Number(src.marchSpeed)) ? Number(src.marchSpeed) : 1,
    levelOverlay: src.levelOverlay === true,
    screenFit: SCREEN_FIT_OPTIONS.includes(src.screenFit as ScreenFit) ? (src.screenFit as ScreenFit) : 'fill',
    colorVision: COLOR_VISION_OPTIONS.includes(src.colorVision as ColorVision) ? (src.colorVision as ColorVision) : 'normal',
    textScale: TEXT_SCALE_OPTIONS.includes(Number(src.textScale)) ? Number(src.textScale) : 1,
    sound: typeof src.sound === 'boolean' ? src.sound : true,
    soundVolume: SOUND_VOLUME_OPTIONS.includes(Number(src.soundVolume)) ? Number(src.soundVolume) : 0.6,
    showFps: src.showFps === true,
  };
}

export interface WeatherView {
  season: SeasonState;
  weather: WeatherState;
  /** 미리보기로 고정된 값인지 */
  previewSeason: boolean;
  previewWeather: boolean;
  enabled: boolean;
}

export function weatherView(skin: Skin, state: GameState, settings: UiSettings): WeatherView {
  // 화면의 계절은 대전 달력(시작 시각 기준 경과 시간)과 같게 흐른다.
  const elapsed = Math.max(0, state.clockMinutes - (state.victory?.startedAt ?? 0));
  const auto = seasonAt(elapsed);
  const season: SeasonState =
    settings.seasonPreview === 'auto'
      ? auto
      : {
          ...auto,
          id: settings.seasonPreview,
          index: SEASON_ORDER.indexOf(settings.seasonPreview),
        };
  const autoWeather = weatherAt(state.seed, elapsed, skin);
  const weather: WeatherState =
    settings.weatherPreview === 'auto'
      ? autoWeather
      : { ...autoWeather, id: settings.weatherPreview };
  return {
    season,
    weather,
    previewSeason: settings.seasonPreview !== 'auto',
    previewWeather: settings.weatherPreview !== 'auto',
    enabled: settings.weather,
  };
}

export interface ResourceBarModel {
  id: 'food' | 'wood' | 'stone';
  label: string;
  amount: number;
  perHour: number;
  /** 그 자원의 저장 상한(식량 창고·창고 레벨 반영) */
  cap: number;
  fraction: number;
}

export interface BadgeModel {
  id: string;
  label: string;
  value: string;
}

export interface QuestModel {
  id: string;
  /** `[영지]를 10칸으로 확장 (3/10)` 형식 */
  text: string;
  current: number;
  goal: number;
  done: boolean;
}

export interface BuildSlotModel {
  id: string;
  label: string;
  detail: string;
  idle: boolean;
  /** 진행 중인 건설의 건물 id(누르면 그 건물 모달) */
  buildingId?: string;
  remainingMinutes?: number;
}

export interface HudIconModel {
  id: string;
  label: string;
  glyph: string;
}

/** HUD 상단 침공 경보(봉수대가 포착한 침공). */
export interface InvasionAlertModel {
  count: number;
  factionName: string;
  targetLabel: string;
  minutesLeft: number;
  text: string;
}

/** 봉수대가 포착한 침공이 있으면 경보 모델을 만든다. */
export function invasionAlert(state: GameState): InvasionAlertModel | null {
  const threats = threatViews(state);
  if (threats.length === 0) return null;
  const first = threats[0];
  const extra = threats.length > 1 ? ` 외 ${threats.length - 1}건` : '';
  return {
    count: threats.length,
    factionName: first.factionName,
    targetLabel: first.targetLabel,
    minutesLeft: first.minutesLeft,
    text: `${first.factionName} 침공 · ${first.targetLabel} · ${first.minutesLeft}분 후${extra}`,
  };
}

export interface HudModel {
  skin: Skin;
  clockLabel: string;
  season: SeasonState;
  seasonLabel: string;
  weather: WeatherState;
  weatherLabel: string;
  weatherGlyph: string;
  changeText: string;
  gauge: number[];
  weatherEnabled: boolean;
  resources: ResourceBarModel[];
  badges: BadgeModel[];
  gold: { label: string; amount: number };
  sideIcons: HudIconModel[];
  eventIcons: HudIconModel[];
  buildSlots: BuildSlotModel[];
  quests: QuestModel[];
  territory: number;
  viewMode: 'field' | 'interior';
  /** 봉수대 침공 경보(없으면 null) */
  invasion: InvasionAlertModel | null;
  /** M5: 다음 이정표(겨울 진입·결산)와 내 유적 */
  match: MatchStatusModel;
  /** 진행 중 행군 수(월드맵 `행군` 버튼 배지) */
  marchCount: number;
  /** 진행 중 건설 수: 본성 + 외부 영토(월드맵 `건설중인 내역` 버튼 배지) */
  buildCount: number;
  /** 행군 드로어가 펼쳐져 있는지(앱이 채운다, 기본 접힘) */
  marchOpen: boolean;
  /** 영지 화면이 본성인지(앱이 채운다). 영지 독(영웅·상점·부대 편성)은 본성에서만 보인다. */
  inCastle: boolean;
  /** 가장 빨리 끝나는 행군의 남은 시간(`행군` 버튼 아래 배지, 없으면 빈 문자열) */
  marchNext: string;
  /** 미수령 보물상자 수(`군대` 버튼 배지) */
  chestCount?: number;
}

export interface MarchSummaryModel {
  count: number;
  /** 가장 빨리 도착하는 행군의 남은 초(없으면 null) */
  nextSeconds: number | null;
  /** `m:ss`/`h:mm:ss` 표기(없으면 빈 문자열) */
  nextLabel: string;
}

/** 진행 중인 행군 개수와 가장 짧은 남은 시간. */
export function marchSummary(state: GameState): MarchSummaryModel {
  const now = nowSec(state);
  let next: number | null = null;
  for (const march of state.marches) {
    const left = Math.max(0, march.arriveAt - now);
    if (next === null || left < next) next = left;
  }
  return { count: state.marches.length, nextSeconds: next, nextLabel: next === null ? '' : fmtDurationSec(next) };
}

export interface MatchStatusModel {
  label: string;
  minutesLeft: number;
  /** `h:mm` */
  timeLeft: string;
  ruins: number;
  maxRuinLevel: number;
  ended: boolean;
}

/** 남은 게임 시간(분): 하루가 넘으면 `4일 6:30`, 아니면 `6:30`. */
export function fmtDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const days = Math.floor(m / 1440);
  const rest = m % 1440;
  const hm = `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')}`;
  return days > 0 ? `${days}일 ${hm}` : hm;
}

export function matchStatus(state: GameState): MatchStatusModel {
  const milestone = nextMilestone(state);
  const mine = ruinsOf(state, state.playerId);
  return {
    label: milestone.label,
    minutesLeft: milestone.minutesLeft,
    timeLeft: fmtDuration(milestone.minutesLeft),
    ruins: mine.length,
    maxRuinLevel: mine.reduce((m, r) => Math.max(m, r.level), 0),
    ended: !!state.victory.result,
  };
}

const RESOURCE_ORDER = ['food', 'wood', 'stone'] as const;

export function fmtClock(minutes: number): string {
  const day = 1 + Math.floor(minutes / 1440);
  const hh = Math.floor((minutes % 1440) / 60);
  const mm = minutes % 60;
  return `${day}일 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** `[거점]을 Lv.15로 업그레이드 (14/15)` 와 같은 퀘스트 문장 형식. 겸용 조사 '을(를)' 은 받침에 맞춰 고른다. */
export function questText(target: string, particle: string, condition: string, current: number, goal: number): string {
  return `[${target}]${particleFor(target, particle)} ${condition} (${Math.min(current, goal)}/${goal})`;
}

/** HUD 우하단 건설 슬롯: 진행 중인 건설/업그레이드와 남은 시간(빈 슬롯 포함), 그 뒤에 대기 건설. */
export function buildSlotModels(skin: Skin, state: GameState): BuildSlotModel[] {
  const slots = specs.management.build.slots;
  const active = activeBuilds(state);
  const out: BuildSlotModel[] = [];
  for (let i = 0; i < slots; i += 1) {
    const building = active[i];
    if (!building) {
      out.push({ id: `slot-${i + 1}`, label: t(skin, 'buildSlotIdle', '빈 슬롯'), detail: '—', idle: true });
      continue;
    }
    const def = buildingDef(building.id);
    // 건설은 초 단위로 끝난다(Lv.1 10초): 남은 시간을 초까지 보여 준다.
    const left = Math.max(0, (building.buildEndsAt ?? 0) - nowMinutes(state));
    out.push({
      id: `slot-${i + 1}`,
      label: `${def ? buildingName(skin, def) : building.id} → Lv.${building.level + 1}`,
      detail: left > 0 ? durationText(left) : t(skin, 'ready', '완공'),
      idle: false,
      buildingId: building.id,
      remainingMinutes: left,
    });
  }
  for (const building of queuedBuilds(state)) {
    const def = buildingDef(building.id);
    out.push({
      id: `slot-${out.length + 1}`,
      label: `${def ? buildingName(skin, def) : building.id} → Lv.${building.level + 1}`,
      detail: t(skin, 'buildWaiting', '대기'),
      idle: false,
      buildingId: building.id,
    });
  }
  return out;
}

/** 진행·대기 중인 건설 수(본성 건설 슬롯과 대기열 + 외부 영토 건물). */
export function constructingCount(state: GameState): number {
  let n = activeBuilds(state).length + queuedBuilds(state).length;
  for (const holding of state.holdings ?? []) n += holding.buildings.filter((b) => b.buildEndsAt !== null).length;
  return n;
}

/** 실제 상태에서 계산되는 목표(영지·자원지·건물·부대). */
export function buildQuests(state: GameState): QuestModel[] {
  const tiles = expansionTileCount(state);
  const plots = Object.values(plotCounts(state)).reduce((a, b) => a + b, 0);
  const capital = buildingLevel(state, 'capital');
  const soldiers = state.army.reduce((n, squad) => n + squad.count, 0);
  return [
    {
      id: 'territory',
      text: questText('영지', '을(를)', '10칸으로 확장', tiles, 10),
      current: Math.min(tiles, 10),
      goal: 10,
      done: tiles >= 10,
    },
    {
      id: 'plots',
      text: questText('자원지', '를', '3곳 점령', plots, 3),
      current: Math.min(plots, 3),
      goal: 3,
      done: plots >= 3,
    },
    {
      id: 'capital',
      text: questText('거점', '을(를)', 'Lv.3로 업그레이드', capital, 3),
      current: Math.min(capital, 3),
      goal: 3,
      done: capital >= 3,
    },
    {
      id: 'army',
      text: questText('부대', '를', '5기로 편성', soldiers, 5),
      current: Math.min(soldiers, 5),
      goal: 5,
      done: soldiers >= 5,
    },
  ];
}

export function buildHudModel(
  skin: Skin,
  state: GameState,
  view: WeatherView,
  viewMode: 'field' | 'interior',
): HudModel {
  const rates = hourlyProduction(state);
  const r = state.resources;
  const resources: ResourceBarModel[] = RESOURCE_ORDER.map((id) => {
    const amount = Math.round(r[id]);
    const perHour = Math.round(rates[id]);
    const cap = storageCapFor(state, id);
    return {
      id,
      label: t(skin, id, id),
      amount,
      perHour,
      cap,
      fraction: cap > 0 ? Math.min(1, amount / cap) : 0,
    };
  });
  const badges: BadgeModel[] = [
    { id: 'iron', label: resourceName(skin, 'iron', t(skin, 'iron', '철')), value: String(Math.round(r.iron)) },
    { id: 'ingot', label: resourceName(skin, 'ingot', t(skin, 'badgeIngot', '위안바오')), value: String(r.ingot) },
    { id: 'scroll', label: resourceName(skin, 'scroll', t(skin, 'scroll', '경험치 두루마리')), value: String(r.scroll ?? 0) },
  ];
  return {
    skin,
    clockLabel: fmtClock(state.clockMinutes),
    season: view.season,
    seasonLabel: seasonName(skin, view.season.id),
    weather: view.weather,
    weatherLabel: weatherName(skin, view.weather.id),
    weatherGlyph: weatherGlyph(skin, view.weather.id),
    changeText: fmtUntilChange(view.weather.minutesUntilChange),
    gauge: seasonGauge(view.season),
    weatherEnabled: view.enabled,
    resources,
    badges,
    gold: { label: t(skin, 'gold', '골드'), amount: r.coin },
    sideIcons: [
      { id: 'menu', label: t(skin, 'menu', '전체 메뉴'), glyph: '☰' },
      { id: 'alliance', label: t(skin, 'alliance', '연맹·세력'), glyph: '⚑' },
      { id: 'help', label: t(skin, 'help', '도움말'), glyph: '?' },
      { id: 'alert', label: t(skin, 'alert', '알림'), glyph: '✉' },
      { id: 'ranking', label: t(skin, 'ranking', '랭킹'), glyph: '≡' },
    ],
    eventIcons: [
      { id: 'event', label: t(skin, 'event', '이벤트'), glyph: '✦' },
      { id: 'archive', label: t(skin, 'archive', '보관함'), glyph: '▤' },
    ],
    buildSlots: buildSlotModels(skin, state),
    quests: buildQuests(state),
    territory: territoryTileCount(state),
    viewMode,
    invasion: invasionAlert(state),
    match: matchStatus(state),
    marchCount: state.marches.length,
    buildCount: constructingCount(state),
    marchOpen: false,
    inCastle: viewMode === 'interior',
    marchNext: marchSummary(state).nextLabel,
    chestCount: (state.chests ?? []).length,
  };
}

export interface TileActionModel {
  id: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  reason?: string;
  /** 진입/점령(/건설) 토글 묶음에 속하는 버튼 */
  toggle?: boolean;
  /** 라벨 아래 작은 보조 설명(예: `유적 건설 Lv.3`) */
  detail?: string;
}

export interface TileInfoModel {
  index: number;
  /** 선택 타일 바로 위 말풍선: `이름 · (x,y)` */
  title: string;
  coords: string;
  bubble: string;
  /** id: hp·level·owner·truce·garrison·defense·troops (아이콘 선택용) */
  rows: { id?: string; label: string; value: string; accent?: string }[];
  actions: TileActionModel[];
  accent: string | null;
}

function factionName(state: GameState, tile: Tile): string {
  if (!tile.owner) return '';
  const faction = state.factions.find((f) => f.id === tile.owner);
  if (!faction) return '';
  return faction.kind === 'player' ? `${faction.name} 영지` : faction.name;
}

/** 무주지 초소 요약(`초소 장창 Lv.2 ×6 · 방어 12%`). 없으면 '—'. */
function guardText(skin: Skin, state: GameState, tile: Tile): string {
  if (state.phase !== 'playing') return '—';
  const guards = tileGuards(state, tile.index);
  if (!guards) return tile.owner === null && !tile.beast ? t(skin, 'noGuards', '수비군 없음') : '—';
  const soldier = specs.soldiers.soldiers.find((s) => s.id === guards.soldierId);
  const defense = Math.round(guardOutpostDefense(state, tile.index) * 100);
  return `${t(skin, 'tileOutpost', '초소')} ${soldier ? soldierName(skin, soldier) : guards.soldierId} Lv.${guards.level} ×${guards.count} · ${t(skin, 'outpostDefense', '방어')} ${defense}%`;
}

/** 자원지 하나의 시간당 기본 생산량(자원 건물 없이, territory.production). 자원지가 아니면 0. */
export function tilePerHour(tile: Tile): number {
  if (!tile.plot) return 0;
  if (!specs.map.plots.some((p) => p.id === tile.plot?.kind)) return 0;
  return Math.round(plotYield(tile.plot.level, 0) * 10) / 10;
}

export function tileInfo(skin: Skin, state: GameState, index: number | null): TileInfoModel | null {
  if (index === null) return null;
  const tile = state.tiles[index];
  if (!tile) return null;
  const terrain = specs.map.terrain.find((x) => x.id === tile.terrain);
  const plot = tile.plot ? specs.map.plots.find((p) => p.id === tile.plot?.kind) : undefined;
  // 타일의 구조물 id(`watchtower`)와 스펙 id(`watchtowerStructure`)가 달라 둘 다 찾는다.
  const structure = tile.structure
    ? (specs.map.structures.find((s) => s.id === tile.structure) ??
      specs.map.structures.find((s) => s.id === `${tile.structure}Structure`))
    : undefined;
  const isCapital = state.factions.some((f) => f.capital === tile.index);
  const capitalFaction = state.factions.find((f) => f.capital === tile.index);

  let title = terrain ? terrainName(skin, terrain) : tile.terrain;
  if (plot) title = skinPlotName(skin, plot);
  if (tile.plot && plot) title = `${skinPlotName(skin, plot)} Lv.${tile.plot.level}`;
  if (structure) title = structureName(skin, structure.id, structure.name);
  // 짐승이 지키는 자원지는 자원지 이름을 쓴다(짐승은 정보창 그림으로만 보인다).
  if (tile.beast && !tile.plot) title = monsterName(skin, tile.beast.name);
  if (isCapital) title = `${capitalFaction?.kind === 'player' ? '내' : capitalFaction?.name ?? '적'} 거점`;
  if (isCapital && isLeader(capitalFaction)) title = `맹주 ${title}`;
  const ruin = ruinAt(state, tile.index);

  // 원작 수비 편성이 있으면 그 총 HP(원작 landAttr·pawnAttr)
  const land = tile.beast && state.phase === 'playing' ? landArmySummary(state, tile.index) : null;
  const hp = land ? String(land.totalHp) : tile.beast ? String(tile.beast.hp) : plot ? String(plot.defenseBase) : '—';
  // 영토 레벨(점령 난이도). 자원지 레벨은 제목에 붙는다.
  const levelNum = state.phase === 'playing' ? tileLevel(state, tile.index) : 0;
  const level = levelNum > 0 ? tileLevelLabel(levelNum) : '—';
  const levelAccent = levelNum > 0 ? tileLevelTier(levelNum).tier.color : undefined;
  const truceMinutes = Math.max(0, tile.protectionUntil - state.clockMinutes);
  const ownerFaction = tile.owner ? state.factions.find((f) => f.id === tile.owner) : null;
  const armyText = (squads = squadsAt(state, tile.index)) =>
    squads
      .map((squad) => {
        const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
        return `${soldier ? soldierName(skin, soldier) : squad.soldierId} ×${squad.count}`;
      })
      .join(', ');
  // 출전 부대의 팀은 저마다 본성 또는 점령한 칸(주둔지)에 머문다.
  const stationedHere = isArmyStationedAt(state, tile.index);
  const homeSquads = isCapital ? squadsAt(state, tile.index) : [];
  const firstStation = idleSquads(state).find((s) => s.at !== null && s.at !== undefined)?.at;
  const garrison = stationedHere
    ? armyText()
    : isCapital
      ? capitalFaction?.kind === 'player'
        ? homeSquads.length > 0
          ? armyText(homeSquads)
          : state.army.length > 0 && armyAway(state)
            ? t(skin, 'armyMarching', '출전 부대 행군 중')
            : state.army.length > 0 && armyGarrisoned(state) && typeof firstStation === 'number'
              ? `${t(skin, 'armyStationedAt', '출전 부대 주둔지')} (${state.tiles[firstStation]?.x},${state.tiles[firstStation]?.y})`
              : t(skin, 'noGarrison', '주둔 부대 없음')
        : t(skin, 'noGarrison', '주둔 부대 없음')
      : guardText(skin, state, tile);

  // 정보 카드: 종류 · 시간당 생산량(자원지 산출 × 레벨 배율, 정책 보정 전 기본값)
  let kind = terrain ? terrainName(skin, terrain) : tile.terrain;
  if (plot) kind = `${t(skin, 'plotKind', '자원지')} · ${resourceName(skin, plot.resource, t(skin, plot.resource, plot.resource))}`;
  if (structure) kind = t(skin, 'structureKind', '구조물');
  if (ruin) kind = t(skin, 'ruin', '유적');
  // 짐승이 지키는 자원지는 자원지로 보인다(짐승은 그림으로만).
  if (tile.beast && !plot) kind = t(skin, 'beastKind', '야수');
  if (isCapital) kind = t(skin, 'capitalKind', '거점');
  // 원작 땅 정보(3단계): 체력 소모 · 둔전 시간 · 남은 내구도
  if (land && tile.owner === null) {
    const hpLeft = landHpLeft(state, tile.index);
    const parts = [`체력 ${landStaminaCost(state, tile.index)}/${staminaNow(state)}`, `둔전 ${durationText(landGarrisonSeconds(state, tile.index) / 60)}`];
    if (hpLeft !== null) parts.push(hpLeft < 0 ? '보스 땅' : `내구도 ${hpLeft}`);
    kind = `${kind} · ${parts.join(' · ')}`;
  }
  const perHour = tilePerHour(tile);
  const yieldText = perHour > 0 && plot ? `+${perHour} ${resourceName(skin, plot.resource, t(skin, plot.resource, plot.resource))}/${t(skin, 'hourShort', '시간')}` : '—';

  const actions: TileActionModel[] = [];
  const claim = canClaim(state, tile.index);
  const enemy = tile.owner !== null && tile.owner !== state.playerId;

  // 영토를 선택했을 때만 뜨는 [진입 | 점령] 토글. 항상 두 버튼이 같은 자리에 나오고, 할 수 없는 쪽은 사유와 함께 잠긴다.
  // 진입은 늘 열려 있다(내 땅 = 영토 화면, 남의 땅 = 정찰 화면).
  const mine = tile.owner === state.playerId;
  actions.push({
    id: 'enter',
    label: t(skin, 'join', '참가'),
    primary: mine,
    disabled: false,
    toggle: true,
    // 남의 땅·무주지도 진입할 수 있다: 수비군(적군)·야수를 판 위에서 정찰한다.
    ...(mine ? {} : { detail: t(skin, 'scout', '정찰') }),
  });
  if (enemy) {
    // v6: 점령 = 본성에서 출정(행군). 도착 예상 시각과 초소 경유 여부를 함께 보여 준다.
    const check = canMarchAttack(state, tile.index);
    const plan = check.plan;
    actions.push({
      id: 'attack',
      label: t(skin, 'conquer', '정복'),
      primary: check.ok,
      disabled: !check.ok,
      toggle: true,
      ...(check.ok && plan
        ? { detail: `${t(skin, 'marchEta', '도착')} ${fmtDurationSec(plan.seconds)} · ${plan.tiles}칸${plan.via !== null ? ` · 초소 ×${plan.speedMul}` : ''}` }
        : { reason: check.reason === '출전 부대 없음' ? t(skin, 'noArmy', '출전 부대 없음') : check.reason === '휴전 중' ? t(skin, 'truce', '휴전 중') : (check.reason ?? '') }),
    });
  } else if (mine) {
    actions.push({ id: 'expand', label: t(skin, 'conquer', '정복'), disabled: true, toggle: true, reason: t(skin, 'alreadyMine', '이미 내 영토') });
  } else {
    actions.push({
      id: 'expand',
      label: t(skin, 'conquer', '정복'),
      primary: claim.ok,
      disabled: !claim.ok,
      toggle: true,
      ...(claim.ok
        ? (() => {
            const guards = tileGuards(state, tile.index);
            return { detail: guards ? `${tileLevelLabel(tileLevel(state, tile.index))} · ${t(skin, 'tileOutpost', '초소')} ${guards.count}기` : `${t(skin, 'food', '식량')} ${claim.foodCost}` };
          })()
        : { reason: claim.reason ?? '' }),
    });
  }
  // 주둔지: [이 위치에서 출정] · [본성 귀환]. 다른 내 땅: [부대 이동](주둔지 옮기기).
  if (stationedHere) {
    actions.push({ id: 'sortie', label: t(skin, 'sortieHere', '출정'), primary: true, detail: t(skin, 'sortieHint', '이 위치에서 인접 칸') });
    const back = canReturnArmy(state, squadsAt(state, tile.index).map((s) => s.soldierId));
    actions.push({
      id: 'return-army',
      label: t(skin, 'returnArmy', '귀환'),
      disabled: !back.ok,
      ...(back.ok && back.plan ? { detail: `본성 · ${fmtDurationSec(back.plan.seconds)}` } : { reason: back.reason ?? '' }),
    });
  } else if (isCapital && capitalFaction?.kind === 'player' && armyGarrisoned(state)) {
    const back = canReturnArmy(state);
    actions.push({
      id: 'return-army',
      label: t(skin, 'returnArmy', '귀환'),
      disabled: !back.ok,
      ...(back.ok && back.plan ? { detail: `본성 · ${fmtDurationSec(back.plan.seconds)}` } : { reason: back.reason ?? '' }),
    });
  } else if (mine && !isCapital && state.phase === 'playing' && state.army.some((s) => s.count > 0)) {
    const move = canStationMarch(state, tile.index);
    actions.push({
      id: 'station',
      label: t(skin, 'stationArmy', '부대 이동'),
      disabled: !move.ok,
      ...(move.ok && move.plan ? { detail: `${fmtDurationSec(move.plan.seconds)} · ${move.plan.tiles}칸` } : { reason: move.reason ?? '' }),
    });
  }
  // 내 영토면 세 번째 토글 `건설`: 유적 건설(승리 조건)이 여기에 들어간다.
  if (mine) {
    const label = t(skin, 'build', '건설');
    if (ruin) {
      const check = canBuildRuin(state, tile.index);
      actions.push({
        id: 'build-ruin',
        label,
        detail: `${t(skin, 'buildRuin', '유적 건설')} Lv.${ruin.level + 1}`,
        primary: check.ok,
        disabled: !check.ok,
        toggle: true,
        ...(check.ok
          ? {}
          : { reason: check.reason === '자원 부족' ? `자원 부족 (목재 ${check.cost.wood}·석재 ${check.cost.stone})` : (check.reason ?? '') }),
      });
    } else {
      actions.push({ id: 'build-ruin', label, disabled: true, toggle: true, reason: t(skin, 'buildRuinOnly', '유적에서만 건설') });
    }
  }

  return {
    index: tile.index,
    title,
    coords: `(${tile.x},${tile.y})`,
    bubble: `${title} · (${tile.x},${tile.y})`,
    rows: [
      { id: 'kind', label: t(skin, 'kind', '종류'), value: kind },
      { id: 'hp', label: t(skin, 'hp', '체력'), value: hp },
      { id: 'level', label: t(skin, 'level', '레벨'), value: level, accent: levelAccent },
      { id: 'yield', label: t(skin, 'yieldPerHour', '시간당 생산'), value: yieldText },
      { id: 'owner', label: t(skin, 'owner', '소속'), value: tile.owner ? factionName(state, tile) : t(skin, 'unowned', '무주지') },
      { id: 'truce', label: t(skin, 'truce', '휴전'), value: truceMinutes > 0 ? `${truceMinutes}분 남음` : t(skin, 'noTruce', '없음') },
      { id: 'garrison', label: t(skin, 'garrison', '주둔'), value: garrison },
      ...(tile.owner === state.playerId
        ? [{ id: 'defense', label: t(skin, 'tileDefense', '수비'), value: `${Math.round(playerDefenseBonus(state, tile) * 100)}%` }]
        : []),
      ...(ownerFaction && ownerFaction.kind === 'ai'
        ? [{ id: 'troops', label: t(skin, 'troops', '병력'), value: `${Math.round(ownerFaction.troops)}기` }]
        : []),
      ...(ruin
        ? [
            {
              id: 'ruin',
              label: t(skin, 'ruin', '유적'),
              value:
                ruin.buildEndsAt !== null
                  ? `Lv.${ruin.level} · 건설 ${Math.max(0, ruin.buildEndsAt - state.clockMinutes)}분`
                  : `Lv.${ruin.level} / ${specs.victory.ruins.winLevel}`,
            },
          ]
        : []),
    ],
    actions,
    accent: capitalFaction?.color ?? null,
  };
}

// ── 전용 무기 랜덤 옵션(대장간 장비 상세) ──

export interface ExclusiveOptionRowModel {
  slot: number;
  label: string;
  locked: boolean;
  /** 🔒 토글 동작 id(`optLock:인스턴스:칸`) */
  action: string;
  /** 토글을 누를 수 없는 이유(잠그기만 막힘, 풀기는 언제나 가능) */
  disabledReason: string | null;
}

export interface ExclusiveOptionsModel {
  instId: string;
  rows: ExclusiveOptionRowModel[];
  lockedCount: number;
  maxLocked: number;
  /** 보유 고정기 */
  fixer: number;
  lockCostText: string;
  rerollAction: string;
  rerollCostText: string;
  rerollDisabledReason: string | null;
}

function costLine(skin: Skin, cost: Record<string, number>): string {
  return Object.entries(cost)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${resourceName(skin, k, k)} ${v}`)
    .join(' · ');
}

/** 전용 무기 하나의 옵션 목록·🔒 토글·리롤 버튼 모델. 전용 무기가 아니면 null. */
export function exclusiveOptionsModel(skin: Skin, state: GameState, instId: string): ExclusiveOptionsModel | null {
  const inst = equipmentOf(state, instId);
  if (!inst || equipmentDef(inst.itemId)?.kind !== 'exclusive') return null;
  const options = exclusiveOptionsOf(inst);
  const rows = options.map((opt, slot) => {
    const name = t(skin, `option.${opt.id}`, optionDef(opt.id)?.name ?? opt.id);
    const check = opt.locked ? null : canLockOption(state, instId, slot);
    return {
      slot,
      label: optionLabel(opt, name),
      locked: opt.locked,
      action: `optLock:${instId}:${slot}`,
      disabledReason: check && !check.ok ? check.reason : null,
    };
  });
  const reroll = canRerollOptions(state, instId);
  return {
    instId,
    rows,
    lockedCount: lockedCount(inst),
    maxLocked: optionRules().maxLocked,
    fixer: state.resources.fixer ?? 0,
    lockCostText: costLine(skin, lockCost()),
    rerollAction: `optReroll:${instId}`,
    rerollCostText: costLine(skin, reroll.cost),
    rerollDisabledReason: reroll.ok ? null : reroll.reason,
  };
}
