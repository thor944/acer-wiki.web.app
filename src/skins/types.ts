import type { PlotId, TerrainId } from '../core/types';
import type { AssetManifest } from './assets/registry';

/** 계절. 맵 타일·파티클·HUD 게이지가 모두 이 값을 기준으로 갈린다. */
export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

/** 날씨. clear 를 뺀 나머지는 파티클 프리셋을 가진다. */
export type WeatherId = 'clear' | 'rain' | 'storm' | 'snow' | 'leaves' | 'blossom' | 'wind';

/**
 * 스킨 = 그래픽·UI 테마·아이콘·명칭 오버라이드의 묶음.
 * 게임 로직(core)과 스펙(data/specs)은 스킨을 알지 못한다.
 * 스토어 배포 시 스킨과 명칭만 바꿔 로직 수정 없이 새 게임처럼 보이게 하는 것이 목적이다.
 */
export interface SkinTheme {
  background: string;
  board: string;
  grid: string;
  gridStrong: string;
  text: string;
  textDim: string;
  accent: string;
  panel: string;
  danger: string;
  terrain: Record<TerrainId, string>;
  plot: Record<PlotId, string>;
  beast: string;
  structure: string;
  candidate: string;
  protection: string;
}

/**
 * HUD·팝업·모달의 크롬 팔레트(양피지·목재·노란 CTA).
 * 스킨 JSON 의 `ui` 에 일부만 적어도 되고, 빠진 값은 DEFAULT_UI_THEME 에서 채운다.
 */
export interface SkinUiTheme {
  /** 양피지 바탕 */
  parchment: string;
  parchmentDeep: string;
  parchmentLine: string;
  /** 진한 갈색 굵은 테두리·글자 */
  ink: string;
  inkSoft: string;
  /** 우드 탭 */
  wood: string;
  woodDark: string;
  woodLight: string;
  /** 노란 CTA */
  cta: string;
  ctaText: string;
  /** 상단 붉은 깃발 */
  flag: string;
  flagDark: string;
  olive: string;
  alert: string;
  shadow: string;
}

/** 계절별 타일맵·파티클 테마. */
export interface SeasonTheme {
  label: string;
  /** 계절 타일맵 색 (지형별) */
  tile: Record<TerrainId, string>;
  /** 이 계절에 나올 수 있는 날씨. clear 는 항상 섞인다. */
  weather: WeatherId[];
  /** 파티클 색 보정(스킨 톤에 맞출 때) */
  particleTint: string;
}

export interface SkinGlyphs {
  playerCapital: string;
  playerTile: string;
  aiTile: string;
  aiCapital: string;
  beast: string;
  ruin: string;
  fortress: string;
  watchtower: string;
}

export interface Skin {
  id: string;
  name: string;
  version: string;
  description: string;
  theme: SkinTheme;
  /** HUD·모달 크롬 팔레트 (부분 지정 가능) */
  ui?: Partial<SkinUiTheme>;
  /** 계절별 타일맵·날씨 (부분 지정 가능, 빠진 계절은 기본값) */
  seasons?: Partial<Record<SeasonId, Partial<SeasonTheme>>>;
  glyphs: SkinGlyphs;
  /** 날씨 아이콘 (부분 지정 가능) */
  weatherGlyphs?: Partial<Record<WeatherId, string>>;
  strings: Record<string, string>;
  /** 스펙 id → 표시 이름. 비어 있으면 스펙의 원본 이름을 쓴다. */
  names: Record<string, string>;
  /** PNG/SVG 스프라이트 매핑. 없거나 미로드면 렌더러가 벡터로 그린다. */
  assets?: AssetManifest;
  /** 필드 지도 그리기 옵션 */
  field?: SkinFieldOptions;
}

export interface SkinFieldOptions {
  /** 지형 바닥에 스프라이트(tile.*)를 쓸지. false 면 픽셀 장식 바닥만 그린다(기본 true). */
  terrainSprites?: boolean;
}
