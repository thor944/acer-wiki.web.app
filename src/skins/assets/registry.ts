import type { PlotId, TerrainId } from '../../core/types';
import type { SeasonId } from '../types';

/**
 * 스킨 스프라이트 매핑 레지스트리.
 *
 * 원칙
 * - 키는 `종류.이름.계절.변형` 순서의 점 표기다. (예: `tile.plain.spring.2`)
 * - 매니페스트에는 **실제로 준비된 키만** 적는다. 비어 있는 키는 렌더러가 기존 벡터/픽셀 드로잉으로 그린다.
 * - 파일이 없거나 로드에 실패해도 게임은 그대로 돈다(로더가 실패를 기억하고 폴백을 유지한다).
 * - 이미지 경로만 바꾸면 게임 로직·수치·세이브는 전혀 변하지 않는다.
 */

export type SpriteAnchor = 'center' | 'bottom';

/** 스프라이트 시트 프레임(px). 지정하지 않으면 이미지 전체를 한 칸으로 쓴다. */
export interface SpriteFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpriteAsset {
  /** 매니페스트 basePath 기준 경로 또는 절대 URL */
  src: string;
  frame?: SpriteFrame;
  /** 타일 한 칸(1.0) 기준 배율 */
  scale?: number;
  anchor?: SpriteAnchor;
  /** 이 키의 그림이 없을 때 대신 쓸 키 */
  fallbackKey?: string;
}

/** 같은 키에 변형 여러 개를 배열로 둘 수 있다(계절별 3변형 등). */
export type SpriteEntry = SpriteAsset | SpriteAsset[];

export interface AssetManifest {
  id: string;
  /** 상대 경로 앞에 붙는 접두사. 예: `sprites/orig` */
  basePath?: string;
  sprites: Record<string, SpriteEntry>;
}

/** 렌더러가 스프라이트를 얻는 유일한 통로. 미로드·미등록이면 null 을 주고, 렌더러가 벡터로 폴백한다. */
export interface SpriteSource {
  image(key: string, variant?: number): SpriteImage | null;
  /** 배율·프레임·앵커 같은 스프라이트 메타데이터(없으면 기본값으로 그린다) */
  asset?(key: string, variant?: number): SpriteAsset | null;
}

/** HTMLImageElement 와 테스트용 가짜 이미지 모두 받는 최소 인터페이스. */
export interface SpriteImage {
  readonly src?: string;
  readonly naturalWidth?: number;
  readonly width?: number;
  readonly height?: number;
}

export const SEASON_IDS: SeasonId[] = ['spring', 'summer', 'autumn', 'winter'];

/** 계절 타일 변형 수. 계절마다 1..3 변형을 준비하면 타일이 반복돼 보이지 않는다. */
export const TILE_VARIANT_COUNT = 3;

export function tileKey(terrain: TerrainId, season: SeasonId, variant = 1): string {
  return `tile.${terrain}.${season}.${variant}`;
}

export function plotKey(plot: PlotId, season: SeasonId, variant = 1): string {
  return `plot.${plot}.${season}.${variant}`;
}

export function structureKey(structureId: string): string {
  return `structure.${structureId}`;
}

export function buildingKey(buildingId: string): string {
  return `building.${buildingId}`;
}

export function soldierKey(soldierId: string): string {
  return `soldier.${soldierId}`;
}

export function heroKey(heroId: string): string {
  return `hero.${heroId}`;
}

export function uiKey(name: string): string {
  return `ui.${name}`;
}

/** 키 끝의 변형 번호(`tile.plain.spring.2` → 2). 없으면 1. */
export function variantFromKey(key: string): number {
  const last = key.split('.').pop() ?? '';
  const n = Number(last);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** 타일 좌표·시드·계절로 정해지는 변형 번호(1..TILE_VARIANT_COUNT). 새로고침해도 같은 타일은 같은 그림이다. */
export function tileVariant(seed: number, x: number, y: number, season: SeasonId): number {
  const seasonNo = SEASON_IDS.indexOf(season) + 1;
  let h = (seed >>> 0) ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(seasonNo, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 13;
  return ((h >>> 0) % TILE_VARIANT_COUNT) + 1;
}

function take(manifest: AssetManifest, key: string, variant: number): SpriteAsset | null {
  const entry = manifest.sprites[key];
  if (!entry) return null;
  if (Array.isArray(entry)) {
    if (entry.length === 0) return null;
    return entry[(variant - 1) % entry.length] ?? null;
  }
  return entry;
}

/**
 * 키 하나를 해석한다. 정확한 키 → 계절·변형을 뗀 상위 키 순으로 폴백한다.
 * 예: `tile.plain.spring.2` → `tile.plain.spring` → `tile.plain` → 없음(null)
 */
export function resolveAsset(manifest: AssetManifest | undefined, key: string, variant?: number): SpriteAsset | null {
  if (!manifest) return null;
  const v = variant ?? variantFromKey(key);
  const direct = take(manifest, key, v);
  if (direct) return direct;
  const parts = key.split('.');
  for (let i = parts.length - 1; i >= 2; i -= 1) {
    const parent = parts.slice(0, i).join('.');
    const hit = take(manifest, parent, v);
    if (hit) return hit;
  }
  return null;
}

/** `fallbackKey` 사슬까지 따라가며 해석한다(깊이 4에서 멈춘다). */
export function resolveAssetWithFallback(
  manifest: AssetManifest | undefined,
  key: string,
  variant?: number,
): SpriteAsset | null {
  if (!manifest) return null;
  let currentKey = key;
  for (let depth = 0; depth < 4; depth += 1) {
    const asset = resolveAsset(manifest, currentKey, variant);
    if (!asset) return null;
    if (!asset.fallbackKey) return asset;
    const next = resolveAsset(manifest, asset.fallbackKey, variant);
    if (!next) return asset;
    currentKey = asset.fallbackKey;
    if (next.fallbackKey) continue;
    return next;
  }
  return resolveAsset(manifest, currentKey, variant);
}

/** 매니페스트 basePath 를 붙인 실제 요청 경로. */
export function assetSrc(manifest: AssetManifest, asset: SpriteAsset): string {
  const src = asset.src;
  if (/^([a-z]+:)?\/\//i.test(src) || src.startsWith('/') || src.startsWith('data:')) return src;
  const base = manifest.basePath ?? '';
  if (!base) return src;
  return `${base.replace(/\/+$/, '')}/${src.replace(/^\.\//, '')}`;
}

/**
 * 키 하나를 실제 요청 URL 로 바꾼다(`basePath` 포함). 매니페스트에 없으면 null.
 * DOM 에서 `<img src>` 로 바로 쓰는 유닛·영웅 그림이 이 통로를 쓴다.
 */
export function resolveAssetUrl(manifest: AssetManifest | undefined, key: string, variant?: number): string | null {
  if (!manifest) return null;
  const asset = resolveAssetWithFallback(manifest, key, variant);
  return asset ? assetSrc(manifest, asset) : null;
}

export function manifestKeys(manifest: AssetManifest): string[] {
  return Object.keys(manifest.sprites);
}

export interface ManifestCheck {
  ok: boolean;
  errors: string[];
}

/** 매니페스트 자체 점검. 스킨을 추가할 때 테스트가 이 함수로 빈 경로·잘못된 배율을 잡는다. */
export function validateManifest(manifest: AssetManifest): ManifestCheck {
  const errors: string[] = [];
  if (!manifest.id) errors.push('manifest id 가 없습니다');
  for (const [key, entry] of Object.entries(manifest.sprites)) {
    if (!key.includes('.')) errors.push(`${key}: 키는 '종류.이름' 형식이어야 합니다`);
    const list = Array.isArray(entry) ? entry : [entry];
    if (list.length === 0) errors.push(`${key}: 변형 배열이 비었습니다`);
    for (const asset of list) {
      if (!asset.src || asset.src.trim() === '') errors.push(`${key}: src 가 비었습니다`);
      if (asset.scale !== undefined && !(asset.scale > 0)) errors.push(`${key}: scale 은 양수여야 합니다`);
      if (asset.frame && !(asset.frame.w > 0 && asset.frame.h > 0)) errors.push(`${key}: frame 크기가 잘못됐습니다`);
    }
  }
  return { ok: errors.length === 0, errors };
}
