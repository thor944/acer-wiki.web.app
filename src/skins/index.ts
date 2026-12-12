import defaultSkinJson from './default/skin.json';
import steppeSkinJson from './steppe/skin.json';
import koreaSkinJson from './korea/skin.json';
import type { AssetManifest } from './assets/registry';
import type { Skin } from './types';
import type { DifficultyDef, Equipment, Hero, Policy, Soldier } from '../spec/types';
import type { BuildingDef, PlotDef, TerrainDef } from '../spec/types';

/**
 * 스킨 레지스트리.
 * 새 스킨은 폴더(`src/skins/<id>/skin.json`)를 만들어 여기에 한 줄 등록하면 UI 의 스킨 선택에 바로 나온다.
 * 스프라이트 파일은 `public/sprites/<...>` 아래에 두고 skin.json 의 `assets.basePath` 로 가리킨다.
 */
export const skins: Record<string, Skin> = {
  default: defaultSkinJson as unknown as Skin,
  steppe: steppeSkinJson as unknown as Skin,
  korea: koreaSkinJson as unknown as Skin,
};

export const DEFAULT_SKIN_ID = 'default';

export function getSkin(id: string = DEFAULT_SKIN_ID): Skin {
  return skins[id] ?? skins[DEFAULT_SKIN_ID];
}

export function skinIds(): string[] {
  return Object.keys(skins);
}

export function skinAssetManifest(skin: Skin): AssetManifest | undefined {
  return skin.assets;
}

export function t(skin: Skin, key: string, fallback = key): string {
  return skin.strings?.[key] ?? fallback;
}

/**
 * 명칭 해석의 단일 통로.
 * 스킨이 이름을 덮어쓰지 않았으면 스펙(원본) 이름을 그대로 쓴다.
 */
export function displayName(skin: Skin, id: string, fallback: string): string {
  return skin.names?.[id] ?? fallback;
}

export function soldierName(skin: Skin, soldier: Soldier): string {
  return displayName(skin, soldier.id, soldier.name);
}

export function heroName(skin: Skin, hero: Hero): string {
  return displayName(skin, hero.id, hero.name);
}

export function equipmentName(skin: Skin, item: Equipment): string {
  return displayName(skin, item.id, item.name);
}

export function policyName(skin: Skin, policy: Policy): string {
  return displayName(skin, policy.id, policy.name);
}

export function difficultyName(skin: Skin, difficulty: DifficultyDef): string {
  return displayName(skin, difficulty.id, difficulty.name);
}

export function terrainName(skin: Skin, terrain: TerrainDef): string {
  return displayName(skin, terrain.id, terrain.name);
}

export function plotName(skin: Skin, plot: PlotDef): string {
  return displayName(skin, plot.id, plot.name);
}

export function buildingName(skin: Skin, building: BuildingDef): string {
  return displayName(skin, building.id, building.name);
}

export type { Skin, SkinTheme, SkinUiTheme, SeasonId, SeasonTheme, WeatherId } from './types';
export {
  SEASON_ORDER,
  SEASON_LABELS,
  WEATHER_LABELS,
  WEATHER_GLYPHS,
  DEFAULT_UI_THEME,
  DEFAULT_SEASON_THEMES,
  uiTheme,
  seasonTheme,
  seasonTileColor,
  weatherGlyph,
  weatherName,
  seasonName,
} from './season/defs';
export {
  DEFAULT_SEASON_CLOCK,
  DEFAULT_WEATHER_CONFIG,
  seasonAt,
  seasonGauge,
  nextSeason,
  weatherAt,
  weatherRoll,
  weatherCandidates,
  fmtUntilChange,
} from './season/time';
export type { SeasonState, WeatherState, WeatherConfig, SeasonClockConfig } from './season/time';
export {
  WEATHER_PRESETS,
  presetFor,
  particleCountFor,
  createParticles,
  stepParticles,
  weatherParticles,
} from './season/particles';
export type { Particle, ParticlePreset, ParticleKind } from './season/particles';
export { drawWeatherLayer, clampParticleBudget } from './season/overlay';
export {
  TILE_VARIANT_COUNT,
  SEASON_IDS,
  tileKey,
  plotKey,
  structureKey,
  buildingKey,
  soldierKey,
  heroKey,
  uiKey,
  tileVariant,
  variantFromKey,
  resolveAsset,
  resolveAssetWithFallback,
  assetSrc,
  manifestKeys,
  validateManifest,
} from './assets/registry';
export type { AssetManifest, SpriteAsset, SpriteEntry, SpriteFrame, SpriteSource, SpriteImage } from './assets/registry';
export { SpriteLoader, ManifestSprites } from './assets/loader';
export type { SpriteImageLike, SpriteLoaderOptions } from './assets/loader';
