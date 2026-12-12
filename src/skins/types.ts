import type { PlotId, TerrainId } from '../core/types';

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

export interface Skin {
  id: string;
  name: string;
  version: string;
  description: string;
  theme: SkinTheme;
  glyphs: {
    playerCapital: string;
    playerTile: string;
    aiTile: string;
    aiCapital: string;
    beast: string;
    ruin: string;
    fortress: string;
    watchtower: string;
  };
  strings: Record<string, string>;
  /** 스펙 id → 표시 이름. 비어 있으면 스펙의 원본 이름을 쓴다. */
  names: Record<string, string>;
}
