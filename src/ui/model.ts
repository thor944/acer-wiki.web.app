import { specs } from '../spec';
import { canClaim, hourlyProduction, ownedTiles, plotCounts, storageCap } from '../core/game';
import type { GameState, Tile } from '../core/types';
import {
  SEASON_ORDER,
  fmtUntilChange,
  seasonAt,
  seasonGauge,
  seasonName,
  soldierName,
  t,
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
}

export const DEFAULT_UI_SETTINGS: UiSettings = { weather: true, seasonPreview: 'auto', weatherPreview: 'auto' };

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
  const auto = seasonAt(state.clockMinutes);
  const season: SeasonState =
    settings.seasonPreview === 'auto'
      ? auto
      : {
          ...auto,
          id: settings.seasonPreview,
          index: SEASON_ORDER.indexOf(settings.seasonPreview),
        };
  const autoWeather = weatherAt(state.seed, state.clockMinutes, skin);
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
  fraction: number;
}

export interface BadgeModel {
  id: string;
  label: string;
  value: string;
}

export interface QuestModel {
  id: string;
  /** `[영지]을(를) 10칸으로 확장 (3/10)` 형식 */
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
}

export interface HudIconModel {
  id: string;
  label: string;
  glyph: string;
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
}

const RESOURCE_ORDER = ['food', 'wood', 'stone'] as const;

export function fmtClock(minutes: number): string {
  const day = 1 + Math.floor(minutes / 1440);
  const hh = Math.floor((minutes % 1440) / 60);
  const mm = minutes % 60;
  return `${day}일 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** `[거점]을(를) Lv.15로 업그레이드 (14/15)` 와 같은 퀘스트 문장 형식. */
export function questText(target: string, particle: string, condition: string, current: number, goal: number): string {
  return `[${target}]${particle} ${condition} (${Math.min(current, goal)}/${goal})`;
}

/** 실제 상태에서 계산되는 목표. (건물 레벨 시스템은 M2 이므로 영지·자원지 목표를 쓴다) */
export function buildQuests(state: GameState): QuestModel[] {
  const tiles = ownedTiles(state).length;
  const plots = Object.values(plotCounts(state)).reduce((a, b) => a + b, 0);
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
  ];
}

export function buildHudModel(
  skin: Skin,
  state: GameState,
  view: WeatherView,
  viewMode: 'field' | 'interior',
): HudModel {
  const rates = hourlyProduction(state);
  const cap = storageCap();
  const r = state.resources;
  const resources: ResourceBarModel[] = RESOURCE_ORDER.map((id) => {
    const amount = Math.round(r[id]);
    const perHour = Math.round(rates[id]);
    return { id, label: t(skin, id, id), amount, perHour, fraction: cap > 0 ? Math.min(1, amount / cap) : 0 };
  });
  const badges: BadgeModel[] = [
    { id: 'iron', label: t(skin, 'iron', '철'), value: String(Math.round(r.iron)) },
    { id: 'ingot', label: t(skin, 'badgeIngot', '위안바오'), value: String(r.ingot) },
    { id: 'rewardPoint', label: t(skin, 'rewardPoint', '보상 포인트'), value: String(r.rewardPoint) },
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
    // 건설·제작 시스템은 M2 이므로 두 슬롯을 빈 상태로 보여준다(가짜 타이머를 만들지 않는다).
    buildSlots: [
      { id: 'slot-1', label: t(skin, 'buildSlotIdle', '빈 슬롯'), detail: '—', idle: true },
      { id: 'slot-2', label: t(skin, 'buildSlotIdle', '빈 슬롯'), detail: '—', idle: true },
    ],
    quests: buildQuests(state),
    territory: ownedTiles(state).length,
    viewMode,
  };
}

export interface TileActionModel {
  id: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  reason?: string;
}

export interface TileInfoModel {
  index: number;
  /** 선택 타일 바로 위 말풍선: `이름 · (x,y)` */
  title: string;
  coords: string;
  bubble: string;
  rows: { label: string; value: string }[];
  actions: TileActionModel[];
  accent: string | null;
}

function factionName(state: GameState, tile: Tile): string {
  if (!tile.owner) return '';
  const faction = state.factions.find((f) => f.id === tile.owner);
  if (!faction) return '';
  return faction.kind === 'player' ? `${faction.name} 영지` : faction.name;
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

  let title = terrain?.name ?? tile.terrain;
  if (plot) title = `${plot.name}`;
  if (tile.plot && plot) title = `${plot.name} Lv.${tile.plot.level}`;
  if (structure) title = structure.name;
  if (tile.beast) title = tile.beast.name;
  if (isCapital) title = `${capitalFaction?.kind === 'player' ? '내' : capitalFaction?.name ?? '적'} 거점`;

  const hp = tile.beast ? String(tile.beast.hp) : plot ? String(plot.defenseBase) : '—';
  const level = tile.plot ? String(tile.plot.level) : '—';
  const truceMinutes = Math.max(0, tile.protectionUntil - state.clockMinutes);
  const garrison = isCapital
    ? capitalFaction?.kind === 'player'
      ? state.army.length > 0
        ? state.army
            .map((squad) => {
              const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
              return `${soldier ? soldierName(skin, soldier) : squad.soldierId} ×${squad.count}`;
            })
            .join(', ')
        : t(skin, 'noGarrison', '주둔 부대 없음')
      : t(skin, 'noGarrison', '주둔 부대 없음')
    : '—';

  const actions: TileActionModel[] = [];
  const claim = canClaim(state, tile.index);
  const enemy = tile.owner !== null && tile.owner !== state.playerId;

  if (tile.owner === state.playerId || isCapital || structure) {
    actions.push({ id: 'enter', label: t(skin, 'enter', '진입'), primary: true });
  }
  if (tile.owner === state.playerId && !isCapital) {
    actions.push({ id: 'march', label: t(skin, 'march', '행군'), disabled: true, reason: t(skin, 'pendingM2', '다음 단계에서 연결됩니다') });
  }
  if (enemy) {
    actions.push({ id: 'attack', label: t(skin, 'attack', '공격'), disabled: true, reason: t(skin, 'pendingM2', '다음 단계에서 연결됩니다') });
  }
  if (tile.owner === null && tile.beast === null) {
    actions.push({
      id: 'expand',
      label: t(skin, 'expand', '확장'),
      primary: claim.ok,
      disabled: !claim.ok,
      ...(claim.ok ? {} : { reason: claim.reason ?? '' }),
    });
  }
  if (tile.beast) {
    actions.push({
      id: 'expand',
      label: t(skin, 'expand', '확장'),
      primary: claim.ok,
      disabled: !claim.ok,
      ...(claim.ok ? {} : { reason: claim.reason ?? '' }),
    });
  }

  return {
    index: tile.index,
    title,
    coords: `(${tile.x},${tile.y})`,
    bubble: `${title} · (${tile.x},${tile.y})`,
    rows: [
      { label: t(skin, 'hp', '체력'), value: hp },
      { label: t(skin, 'level', '레벨'), value: level },
      { label: t(skin, 'owner', '소속'), value: tile.owner ? factionName(state, tile) : t(skin, 'unowned', '무주지') },
      { label: t(skin, 'truce', '휴전'), value: truceMinutes > 0 ? `${truceMinutes}분 남음` : t(skin, 'noTruce', '없음') },
      { label: t(skin, 'garrison', '주둔'), value: garrison },
    ],
    actions,
    accent: capitalFaction?.color ?? null,
  };
}
