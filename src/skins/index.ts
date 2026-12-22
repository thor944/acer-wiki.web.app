import defaultSkinJson from './default/skin.json';
import steppeSkinJson from './steppe/skin.json';
import koreaSkinJson from './korea/skin.json';
import koreaNamesJson from './korea/names.json';
import type { AssetManifest } from './assets/registry';
import type { Skin } from './types';
import type { DifficultyDef, Equipment, Hero, Policy, Soldier } from '../spec/types';
import type { BuildingDef, PlotDef, TerrainDef } from '../spec/types';

/**
 * 스킨 레지스트리.
 * 새 스킨은 폴더(`src/skins/<id>/skin.json`)를 만들어 여기에 한 줄 등록하면 UI 의 스킨 선택에 바로 나온다.
 * 스프라이트 파일은 `public/sprites/<...>` 아래에 두고 skin.json 의 `assets.basePath` 로 가리킨다.
 *
 * `korea` 스킨의 확정 명칭 262키는 `src/skins/korea/names.json` 에 원본 그대로 보관하고
 * 여기서 병합한다(명칭 파일 하나만 고치면 게임 전체에 반영된다).
 */
const defaultSkin = defaultSkinJson as unknown as Skin;
const koreaSkin: Skin = {
  ...(koreaSkinJson as unknown as Skin),
  // 한지 스킨이 적지 않은 UI 문구는 기본 스킨 문구로 채운다(빈 라벨 방지).
  strings: { ...defaultSkin.strings, ...((koreaSkinJson as unknown as Skin).strings ?? {}) },
  names: koreaNamesJson as Record<string, string>,
};

export const skins: Record<string, Skin> = {
  default: defaultSkin,
  steppe: steppeSkinJson as unknown as Skin,
  korea: koreaSkin,
};

/** 앱이 처음 열릴 때의 스킨(《아사달 연대기》 한국사 스킨). */
export const DEFAULT_SKIN_ID = 'korea';
/** 알 수 없는 id 로 들어왔을 때의 안전한 폴백(원작 명칭 스킨). */
export const FALLBACK_SKIN_ID = 'default';

export function getSkin(id: string = DEFAULT_SKIN_ID): Skin {
  return skins[id] ?? skins[FALLBACK_SKIN_ID];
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
 * `kind:id` 형태의 키(예: `bld:capital`, `res:food`)를 먼저 보고, 없으면 맨 id 키를 본다.
 */
export function displayName(skin: Skin, id: string, fallback: string, kind?: string): string {
  if (kind) {
    const scoped = skin.names?.[`${kind}:${id}`];
    if (scoped) return scoped;
  }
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
  return displayName(skin, terrain.id, terrain.name, 'terrain');
}

export function plotName(skin: Skin, plot: PlotDef): string {
  return displayName(skin, plot.id, plot.name, 'plot');
}

export function buildingName(skin: Skin, building: BuildingDef): string {
  return displayName(skin, building.id, building.name, 'bld');
}

export function structureName(skin: Skin, id: string, fallback: string): string {
  return displayName(skin, id, fallback, 'str');
}

export function resourceName(skin: Skin, id: string, fallback: string): string {
  const scoped = skin.names?.[`res:${id}`];
  if (scoped) return scoped;
  return skin.strings?.[id] ?? fallback;
}

const REWARD_FALLBACK: Record<string, string> = {
  food: '식량',
  wood: '목재',
  stone: '석재',
  iron: '철',
  coin: '동전',
  scroll: '경험치 두루마리',
  levelUp: '승급패',
  fixer: '고정기',
};

/** 보상 표시용 자원·아이템 이름(스킨 명칭 우선). */
export function rewardLabels(skin: Skin): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, fallback] of Object.entries(REWARD_FALLBACK)) out[id] = resourceName(skin, id, fallback);
  return out;
}

export function monsterName(skin: Skin, name: string): string {
  return skin.names?.[`monster:${name}`] ?? name;
}

export function classLabel(skin: Skin, id: string, fallback: string): string {
  return skin.names?.[`class:${id}`] ?? fallback;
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
  resolveAssetUrl,
  assetSrc,
  manifestKeys,
  validateManifest,
} from './assets/registry';
export type { AssetManifest, SpriteAsset, SpriteEntry, SpriteFrame, SpriteSource, SpriteImage } from './assets/registry';
export {
  soldierSpriteKey,
  soldierSpriteUrl,
  monsterSpriteKey,
  monsterSpriteUrl,
  heroSpriteStyle,
  heroSpriteKey,
  heroSpriteUrl,
  policySpriteKey,
  policySpriteUrl,
  spriteUrl,
  spriteScale,
} from './assets/units';
export type { HeroSpriteStyle } from './assets/units';
export { SpriteLoader, ManifestSprites } from './assets/loader';
export type { SpriteImageLike, SpriteLoaderOptions } from './assets/loader';
