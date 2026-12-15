import { specs } from '../spec';
import { pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { FIELD_SPRITES } from '../skins/default/field-sprites';
import { SCENE_SPRITES, soldierArt, type SceneSpriteId, type Team } from '../skins/default/scene-sprites';
import type { Tile } from '../core/types';
import { el, span } from './dom';
import { spriteImage } from './sprites';

/**
 * 영토 진입 화면의 픽셀 장면 조각(스프라이트·체력 막대·병사 배치·지형 장식).
 * 규칙 계산은 하지 않고, territory-view 가 넘겨 준 값을 그리기만 한다.
 */

export function sprite(art: PixelArt, cls = ''): HTMLSpanElement {
  const node = el('span', { className: `scene-sprite${cls ? ` ${cls}` : ''}` });
  node.innerHTML = pixelArtSvg(art, 'px-art');
  return node;
}

export function sceneSprite(id: SceneSpriteId, cls = ''): HTMLSpanElement {
  return sprite(SCENE_SPRITES[id], cls);
}

/** 머리 위 체력 막대(0~1). */
export function hpBar(ratio = 1): HTMLSpanElement {
  const bar = el('span', { className: 'scene-hp' });
  const fill = el('i');
  fill.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
  bar.append(fill);
  return bar;
}

/** 격자 칸에 놓는다(1부터 세는 CSS grid 좌표). */
export function placeAt<T extends HTMLElement>(node: T, col: number, row: number, span = 1): T {
  node.style.gridColumn = `${col + 1} / span ${span}`;
  node.style.gridRow = `${row + 1}`;
  return node;
}

// ── 마당 건물 모습 ───────────────────────────────────────────────────────

const ROOF_BY_BUILDING: Record<string, SceneSpriteId> = {
  barracks: 'houseMilitary',
  stable: 'houseMilitary',
  drill: 'houseMilitary',
  smithy: 'houseMilitary',
  watchtower: 'houseMilitary',
  frontier: 'houseMilitary',
  barn: 'houseEconomy',
  warehouse: 'houseEconomy',
  factory: 'houseEconomy',
  research: 'houseCulture',
  heroHall: 'houseCulture',
  embassy: 'houseCulture',
  unionMarket: 'houseSpecial',
};

/** 자원 건물은 필드 자원지 그림, 나머지는 지붕 색으로 나눈 기와집. */
export function buildingArt(id: string): PixelArt {
  switch (id) {
    case 'farm':
      return FIELD_SPRITES.crop;
    case 'lumberMill':
      return FIELD_SPRITES.wood;
    case 'quarry':
      return FIELD_SPRITES.stone;
    case 'ironworks':
      return FIELD_SPRITES.iron;
    case 'outpost':
      return SCENE_SPRITES.outpost;
    case 'palisade':
      return SCENE_SPRITES.palisade;
    case 'depot':
      return SCENE_SPRITES.depot;
    default:
      return SCENE_SPRITES[ROOF_BY_BUILDING[id] ?? 'houseEconomy'];
  }
}

// ── 병사 배치 ───────────────────────────────────────────────────────────

export interface TroopGroup {
  soldierId: string;
  level: number;
  count: number;
}

export interface Figure {
  soldierId: string;
  classId: string;
  level: number;
  /** 이 그림 하나가 나타내는 병사 수 */
  count: number;
}

/**
 * 병력을 최대 `max` 개의 그림으로 나눈다. 한 그림 = 최대 `ceil(전체/max)` 명.
 * 병종이 여럿이면 병종마다 따로 묶는다.
 */
export function toFigures(groups: readonly TroopGroup[], max = 8): Figure[] {
  const live = groups.filter((g) => g.count > 0);
  const total = live.reduce((s, g) => s + g.count, 0);
  if (total === 0) return [];
  const per = Math.max(1, Math.ceil(total / max));
  const out: Figure[] = [];
  for (const g of live) {
    const classId = specs.soldiers.soldiers.find((s) => s.id === g.soldierId)?.classId ?? 'spear';
    let left = g.count;
    while (left > 0 && out.length < max) {
      const n = Math.min(per, left);
      out.push({ soldierId: g.soldierId, classId, level: g.level, count: n });
      left -= n;
    }
  }
  return out;
}

/** 11×11 판에서 가운데(5,5) 표식 둘레로 병사를 세우는 자리(배치 칸과 겹치지 않음). */
export const FIGURE_SLOTS: ReadonlyArray<readonly [number, number]> = [
  [4, 5],
  [6, 5],
  [3, 5],
  [7, 5],
  [4, 6],
  [6, 6],
  [5, 6],
  [3, 6],
  [7, 6],
  [4, 4],
  [6, 4],
  [5, 4],
];

export function figureNode(f: Figure, team: Team, name: string, pngUrl: string | null = null, pngScale = 1): HTMLElement {
  const node = el('div', { className: `scene-unit ${team}` });
  node.dataset.soldier = f.soldierId;
  node.title = `${name} Lv.${f.level} × ${f.count}`;
  const pixelArt = sprite(soldierArt(f.classId, team), 'unit-sprite');
  node.append(hpBar(1), span(String(f.count), 'scene-count'), pixelArt);
  // 병종 PNG 가 있으면 그 위에 덮고, 로드에 실패하면 픽셀아트가 다시 드러난다.
  if (pngUrl) node.append(spriteImage(pngUrl, 'unit-sprite unit-sprite-png', pixelArt, pngScale));
  return node;
}

// ── 지형 장식 ───────────────────────────────────────────────────────────

const DECOR: Record<string, Array<keyof typeof FIELD_SPRITES>> = {
  plain: ['tuft', 'tuftLight', 'flower', 'pebbles', 'tuft'],
  forest: ['tree', 'tree', 'tuft', 'tree', 'flower'],
  hill: ['pebbles', 'stone', 'tuft', 'pebbles', 'tuftLight'],
  mountain: ['mountain', 'pebbles', 'stone', 'mountain', 'pebbles'],
  water: ['tuftLight', 'pebbles', 'tuftLight', 'flower', 'tuftLight'],
};

/** 타일 번호로 정해지는 장식 몇 개(판 바깥 가장자리 띠에 흩뿌림). */
export function terrainDecor(tile: Tile): HTMLElement {
  const layer = el('div', { className: 'scene-decor' });
  const kinds = DECOR[tile.terrain] ?? DECOR.plain;
  let h = (tile.index * 2654435761) >>> 0;
  const next = (): number => {
    h = (h ^ (h << 13)) >>> 0;
    h = (h ^ (h >>> 17)) >>> 0;
    h = (h ^ (h << 5)) >>> 0;
    return (h % 1000) / 1000;
  };
  for (let i = 0; i < 14; i += 1) {
    const kind = kinds[i % kinds.length];
    const top = i % 2 === 0;
    const node = sprite(FIELD_SPRITES[kind], `decor ${kind}`);
    node.style.left = `${Math.round(next() * 92)}%`;
    node.style.top = top ? `${Math.round(next() * 9)}%` : `${Math.round(88 + next() * 8)}%`;
    const size = kind === 'tree' || kind === 'mountain' ? 1.4 : 0.7;
    node.style.width = `calc(var(--u) * ${size})`;
    node.style.height = `calc(var(--u) * ${size})`;
    layer.append(node);
  }
  return layer;
}
