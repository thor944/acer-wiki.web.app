/**
 * v2 전체 지도 창(양피지 지도) — 순수 계산.
 *
 *   [■나의 영지 ■맹우 영지 ■기타 플레이어  (!)]
 *   ┌ 양피지 지도: 영토 얼룩 + 본성 마름모 + 노란 핀 ┐
 *   [집] [깃발]          [X:519] [Y:105]  [  보기  ]
 *
 * 지도 칸(타일) ↔ 지도 그림 좌표 변환, 세력 분류, 집·깃발 목적지를 정한다.
 * DOM·캔버스는 world-map-window.ts 가 맡는다.
 */
import { t, type Skin } from '../skins';
import { playerAllies } from '../core/diplomacy';
import type { GameState } from '../core/types';
import { sideColors } from './palette';

export type MapSide = 'mine' | 'ally' | 'other';

export interface MapLegendItem {
  side: MapSide;
  label: string;
  color: string;
}

/** 지도 그림 안의 칸 영역 여백(가장자리는 찢긴 양피지 테두리). 0~0.5 비율. */
export const WORLD_MAP_MARGIN = 0.05;

/** 편별 색. 설정의 색 보기(기본·색약 안전)를 따른다(palette.ts). */
export function worldMapColors(): Record<MapSide, string> {
  const c = sideColors();
  return { mine: c.mine, ally: c.ally, other: c.enemy };
}

export interface WorldMapModel {
  width: number;
  height: number;
  legend: MapLegendItem[];
  /** 칸마다 세력 분류(주인 없음 = null). 길이 width*height */
  sides: (MapSide | null)[];
  /** 본성(세력 수도) 표시 */
  capitals: { x: number; y: number; side: MapSide }[];
  /** 집 버튼 목적지(내 본성) */
  home: { x: number; y: number } | null;
  /** 깃발 버튼으로 차례로 도는 내 영토(본성 제외 외부 영토) */
  flags: { x: number; y: number }[];
}

/** 주인 세력 → 나/맹우/기타. 주인 없음은 null. */
export function ownerSide(owner: string | null, playerId: string, allies: ReadonlySet<string>): MapSide | null {
  if (!owner) return null;
  if (owner === playerId) return 'mine';
  return allies.has(owner) ? 'ally' : 'other';
}

export function worldMapModel(skin: Skin, state: GameState): WorldMapModel {
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const allies = new Set(state.diplomacy ? playerAllies(state.diplomacy) : []);
  const sides = state.tiles.slice(0, width * height).map((tile) => ownerSide(tile.owner, state.playerId, allies));
  const capitals: WorldMapModel['capitals'] = [];
  let home: WorldMapModel['home'] = null;
  for (const f of state.factions) {
    const tile = state.tiles[f.capital];
    if (!tile || f.capital < 0) continue;
    const side = ownerSide(tile.owner ?? f.id, state.playerId, allies) ?? 'other';
    capitals.push({ x: tile.x, y: tile.y, side });
    if (f.id === state.playerId) home = { x: tile.x, y: tile.y };
  }
  const flags = state.holdings
    .map((h) => state.tiles[h.index])
    .filter((tile) => !!tile && tile.owner === state.playerId)
    .map((tile) => ({ x: tile.x, y: tile.y }));
  return {
    width,
    height,
    legend: [
      { side: 'mine', label: t(skin, 'mapLegendMine', '나의 영지'), color: worldMapColors().mine },
      { side: 'ally', label: t(skin, 'mapLegendAlly', '맹우 영지'), color: worldMapColors().ally },
      { side: 'other', label: t(skin, 'mapLegendOther', '기타 세력'), color: worldMapColors().other },
    ],
    sides,
    capitals,
    home,
    flags,
  };
}

/** 좌표를 지도 안(0 ~ size-1 정수)으로 맞춘다. 숫자가 아니면 0. */
export function clampCoord(v: number, size: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(size - 1, Math.max(0, Math.round(v)));
}

/** 칸 좌표 → 지도 그림 안 비율(0~1, 칸 가운데). */
export function tileToMapPoint(x: number, y: number, width: number, height: number, margin = WORLD_MAP_MARGIN): { u: number; v: number } {
  const span = 1 - margin * 2;
  return { u: margin + ((x + 0.5) / width) * span, v: margin + ((y + 0.5) / height) * span };
}

/** 지도 그림 안 비율(0~1) → 칸 좌표(지도 밖은 가장자리 칸으로). */
export function mapPointToTile(u: number, v: number, width: number, height: number, margin = WORLD_MAP_MARGIN): { x: number; y: number } {
  const span = 1 - margin * 2;
  return {
    x: clampCoord(Math.floor(((u - margin) / span) * width), width),
    y: clampCoord(Math.floor(((v - margin) / span) * height), height),
  };
}

/** 깃발 버튼: 지금 핀 다음 영토(마지막이면 처음). 영토가 없으면 null. */
export function nextFlag(flags: readonly { x: number; y: number }[], pin: { x: number; y: number }): { x: number; y: number } | null {
  if (flags.length === 0) return null;
  const at = flags.findIndex((f) => f.x === pin.x && f.y === pin.y);
  return flags[(at + 1) % flags.length];
}
