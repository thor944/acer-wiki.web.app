import type { TerrainId } from '../../core/types';
import type { SeasonId, SeasonTheme, Skin, SkinUiTheme, WeatherId } from '../types';

/**
 * 계절·날씨·UI 크롬의 기본값.
 * 스킨 JSON 이 일부만 지정해도 여기서 채워지므로, 새 스킨은 바꾸고 싶은 값만 적으면 된다.
 */

export const SEASON_ORDER: SeasonId[] = ['spring', 'summer', 'autumn', 'winter'];

export const SEASON_LABELS: Record<SeasonId, string> = {
  spring: '봄',
  summer: '여름',
  autumn: '가을',
  winter: '겨울',
};

export const WEATHER_LABELS: Record<WeatherId, string> = {
  clear: '맑음',
  rain: '비',
  storm: '폭우',
  snow: '눈',
  leaves: '낙엽',
  blossom: '벚꽃',
  wind: '바람',
};

export const WEATHER_GLYPHS: Record<WeatherId, string> = {
  clear: '☀',
  rain: '☂',
  storm: '⛈',
  snow: '❄',
  leaves: '❦',
  blossom: '✿',
  wind: '≋',
};

/** 원작 톤: 크림 양피지 바탕 · 진한 갈색 테두리 · 우드 탭 · 노란 CTA · 붉은 깃발. */
export const DEFAULT_UI_THEME: SkinUiTheme = {
  parchment: '#FBF5E6',
  parchmentDeep: '#F2E7CB',
  parchmentLine: '#E2D2A8',
  ink: '#5A4636',
  inkSoft: '#8A7458',
  wood: '#A98262',
  woodDark: '#7A5A40',
  woodLight: '#C6A484',
  cta: '#F9CA53',
  ctaText: '#4A3728',
  flag: '#C0392B',
  flagDark: '#8E2A1F',
  olive: '#7E9A4E',
  alert: '#B4442F',
  shadow: 'rgba(90,70,54,0.28)',
};

/** 밝은 연두/올리브 계절 타일맵. 스킨이 계절 색을 지정하지 않으면 이 값을 쓴다. */
export const DEFAULT_SEASON_THEMES: Record<SeasonId, SeasonTheme> = {
  spring: {
    label: SEASON_LABELS.spring,
    tile: { plain: '#BCD47F', forest: '#8FB45E', hill: '#CDBD86', water: '#9AC4DA', mountain: '#B7B2A3' },
    weather: ['blossom', 'rain', 'wind'],
    particleTint: '#F7C6D9',
  },
  summer: {
    label: SEASON_LABELS.summer,
    tile: { plain: '#A3C25F', forest: '#5F8C46', hill: '#C0AC6B', water: '#7FB4D2', mountain: '#A9A595' },
    weather: ['rain', 'storm', 'clear'],
    particleTint: '#8FC3E8',
  },
  autumn: {
    label: SEASON_LABELS.autumn,
    tile: { plain: '#D3B96F', forest: '#9A7C42', hill: '#C7A75F', water: '#8CAEC4', mountain: '#ABA18E' },
    weather: ['leaves', 'wind', 'clear'],
    particleTint: '#E08A46',
  },
  winter: {
    label: SEASON_LABELS.winter,
    tile: { plain: '#E1E6DB', forest: '#9AAC93', hill: '#D3D7C8', water: '#AFCBDB', mountain: '#CDD0CB' },
    weather: ['snow', 'wind', 'clear'],
    particleTint: '#FFFFFF',
  },
};

export function uiTheme(skin: Skin): SkinUiTheme {
  return { ...DEFAULT_UI_THEME, ...(skin.ui ?? {}) };
}

export function seasonTheme(skin: Skin, season: SeasonId): SeasonTheme {
  const base = DEFAULT_SEASON_THEMES[season];
  const custom = skin.seasons?.[season];
  if (!custom) return base;
  return {
    ...base,
    ...custom,
    tile: { ...base.tile, ...(custom.tile ?? {}) },
    weather: custom.weather ?? base.weather,
  };
}

/** 계절 타일 색. 계절 테마가 없으면 스킨 기본 지형색으로 폴백한다. */
export function seasonTileColor(skin: Skin, season: SeasonId | undefined, terrain: TerrainId): string {
  if (!season) return skin.theme.terrain[terrain] ?? skin.theme.terrain.plain;
  return seasonTheme(skin, season).tile[terrain] ?? skin.theme.terrain[terrain] ?? skin.theme.terrain.plain;
}

export function weatherGlyph(skin: Skin, weather: WeatherId): string {
  return skin.weatherGlyphs?.[weather] ?? WEATHER_GLYPHS[weather];
}

/** 날씨 이름도 스킨 문자열로 덮어쓸 수 있다(`weather.rain` 키). */
export function weatherName(skin: Skin, weather: WeatherId): string {
  return skin.strings[`weather.${weather}`] ?? WEATHER_LABELS[weather];
}

export function seasonName(skin: Skin, season: SeasonId): string {
  return skin.strings[`season.${season}`] ?? seasonTheme(skin, season).label;
}
