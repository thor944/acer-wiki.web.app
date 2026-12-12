import defaultSkinJson from './default/skin.json';
import steppeSkinJson from './steppe/skin.json';
import type { Skin } from './types';
import type { DifficultyDef, Equipment, Hero, Policy, Soldier } from '../spec/types';
import type { BuildingDef, PlotDef, TerrainDef } from '../spec/types';

export const skins: Record<string, Skin> = {
  default: defaultSkinJson as unknown as Skin,
  steppe: steppeSkinJson as unknown as Skin,
};

export const DEFAULT_SKIN_ID = 'default';

export function getSkin(id: string = DEFAULT_SKIN_ID): Skin {
  return skins[id] ?? skins[DEFAULT_SKIN_ID];
}

export function t(skin: Skin, key: string, fallback = key): string {
  return skin.strings[key] ?? fallback;
}

/**
 * 명칭 해석의 단일 통로.
 * 스킨이 이름을 덮어쓰지 않았으면 스펙(원본) 이름을 그대로 쓴다.
 */
export function displayName(skin: Skin, id: string, fallback: string): string {
  return skin.names[id] ?? fallback;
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
