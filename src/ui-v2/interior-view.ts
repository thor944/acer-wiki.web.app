/**
 * v2 영지 안(본성) 화면 DOM.
 *
 *   ┌ 상단 HUD(월드맵과 같음)
 *   │        ┌─탑──성벽──탑──성벽──탑┐
 *   │        │   🌳  [내성]  🌳      │   ← 내성 위 레벨 방패 배지
 *   │        탑   [건물][비계 0:04]  탑   ← 건설 중은 흰 비계 + 남은 시간
 *   │        │   [빈 부지][빈 부지]   │
 *   │        └─탑──성벽─[성문]─성벽─탑┘   ← 성문 위 내구 막대, 왼쪽 아래 탑에 성벽 레벨
 *   │                 🪖 🪖 🪖             ← 성문 밖 병사
 *   └ [◀]                  행군/건설/모집 진행 · 퀘스트 · [생산][건설][군대]
 *
 * 치수는 445px 폭 캡처를 재서 `--u`(프레임 폭 / 445) 배수로 쓴다. 규칙은 모델(interior-model)이 계산한다.
 */
import { specs } from '../spec';
import { pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { SCENE_SPRITES, soldierArt } from '../skins/default/scene-sprites';
import { soldierClassOf } from '../core/management';
import { soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon, type IconId } from '../ui/icons';
import { unitThumb } from '../ui/sprites';
import { buildingPicture } from './building-window';
import { buildHammer } from './build-motion';
import { INNER_PALACE_URL } from './building-images';
import { CASTLE, LOT_ART, SCAFFOLD_ART, TAG_ART, castleArt } from './castle-art';
import type { CastleSceneModel, InteriorHudModel } from './interior-model';
import type { HudItem } from './world-model';
import { badgeLabel } from './world-model';

export interface InteriorHandlers {
  /** 건물(내성·성벽 포함) 정보 창 */
  building(id: string): void;
  /** 빈 부지 → 건물 목록 */
  lot(cell: number): void;
  action(id: string): void;
}

function pixel(art: PixelArt, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
}

/** 영지 안 본전 그림. 불러오지 못하면 기존 도트 궁궐로 대신한다. */
function innerPalace(): HTMLElement {
  const fallback = pixel(SCENE_SPRITES.palace, 'v2-keep-art');
  const box = el('span', { className: 'v2-keep-art is-image' });
  box.setAttribute('aria-hidden', 'true');
  const img = el('img', { className: 'v2-keep-img', src: INNER_PALACE_URL, alt: '', draggable: false });
  img.addEventListener('error', () => box.replaceWith(fallback));
  box.append(img);
  return box;
}

/** 마당 격자 한 칸의 성 안 좌표(px, 445 폭 기준). */
export function cellBox(col: number, row: number, cols: number, rows: number): { left: number; top: number; width: number; height: number } {
  const y = CASTLE.yard;
  const width = (y.w * CASTLE.px) / cols;
  const height = (y.h * CASTLE.px) / rows;
  return { left: y.x * CASTLE.px + col * width, top: y.y * CASTLE.px + row * height, width, height };
}

function place(node: HTMLElement, box: { left: number; top: number; width?: number; height?: number }): HTMLElement {
  node.style.setProperty('--x', String(box.left));
  node.style.setProperty('--y', String(box.top));
  if (box.width !== undefined) node.style.setProperty('--w', String(box.width));
  if (box.height !== undefined) node.style.setProperty('--h', String(box.height));
  return node;
}

function levelTag(level: number | string, className = ''): HTMLElement {
  const tag = el('span', { className: `v2-tag${className ? ` ${className}` : ''}` }, [pixel(TAG_ART, 'v2-tag-art'), span(String(level), 'v2-tag-num')]);
  tag.setAttribute('aria-hidden', 'true');
  return tag;
}

function timerText(text: string, id: string): HTMLElement {
  const node = span(text, 'v2-build-timer');
  node.dataset.timer = id;
  return node;
}

/** 1초마다: 성 장면에서 짓는 중인 건물의 남은 시간만 고친다. */
export function patchCastleTimers(root: ParentNode, m: CastleSceneModel): void {
  const wall = root.querySelector('.v2-tag.is-wall .v2-tag-num');
  if (wall && m.wall.timer) wall.textContent = m.wall.timer;
  for (const node of Array.from(root.querySelectorAll<HTMLElement>('.v2-build-timer[data-timer]'))) {
    const id = node.dataset.timer;
    const timer = id === 'capital' ? m.keep.timer : m.cells.find((c) => c.id === id)?.timer;
    if (timer) node.textContent = timer;
  }
}

function soldierFigure(skin: Skin, soldierId: string): HTMLElement {
  const box = el('span', { className: 'v2-camp-unit' });
  box.dataset.soldier = soldierId;
  const img = unitThumb(soldierSpriteUrl(skin, soldierId), 'v2-camp-img', spriteScale(skin, soldierSpriteKey(soldierId)));
  if (img) box.append(img);
  else box.append(pixel(soldierArt(soldierClassOf(soldierId) || 'spear', 'ally'), 'v2-camp-px'));
  return box;
}

/** 마당에서 건물이 서는 줄 수(내성 줄 포함, 최소 3). 이 줄들을 마당 높이에 고르게 펼친다. */
export function visualRows(m: CastleSceneModel): number {
  let last = Math.max(...m.keep.cells.map((c) => Math.floor(c / m.cols)));
  for (const c of m.cells) if (c.kind !== 'empty' || c.id) last = Math.max(last, c.row);
  for (const cell of Object.values(specs.territory.castle.layout)) last = Math.max(last, Math.floor(cell / m.cols));
  return Math.min(m.rows, Math.max(3, last + 1));
}

export function buildCastleScene(skin: Skin, m: CastleSceneModel, handlers: InteriorHandlers): HTMLElement {
  const scene = el('div', { className: 'v2-castle-scene' });
  // 바닥: 모래 체커 + 위·아래 흙길
  scene.append(el('div', { className: 'v2-ground' }, [el('i', { className: 'v2-road top' }), el('i', { className: 'v2-road bottom' })]));

  const castle = el('div', { className: 'v2-castle' });
  castle.dataset.cols = String(m.cols);
  castle.append(pixel(castleArt(), 'v2-castle-art'));

  // 성벽 누름 자리(위·아래·좌·우) + 성문
  const wallLabel = `${m.wall.name} Lv.${m.wall.level}`;
  const P = CASTLE.px;
  const strips: Array<[string, { left: number; top: number; width: number; height: number }]> = [
    ['top', { left: 0, top: 0, width: CASTLE.w * P, height: CASTLE.yard.y * P - 4 }],
    ['bottom', { left: 0, top: (CASTLE.yard.y + CASTLE.yard.h) * P, width: CASTLE.w * P, height: (CASTLE.h - CASTLE.yard.y - CASTLE.yard.h) * P }],
    ['left', { left: 0, top: 0, width: CASTLE.yard.x * P, height: CASTLE.h * P }],
    ['right', { left: (CASTLE.yard.x + CASTLE.yard.w) * P, top: 0, width: (CASTLE.w - CASTLE.yard.x - CASTLE.yard.w) * P, height: CASTLE.h * P }],
  ];
  for (const [side, box] of strips) {
    const hit = el('button', { className: `v2-wall-hit ${side}`, type: 'button' });
    hit.dataset.building = m.wall.id;
    hit.setAttribute('aria-label', wallLabel);
    hit.addEventListener('click', () => handlers.building(m.wall.id));
    castle.append(place(hit, box));
  }
  const gate = CASTLE.gate;
  const hp = el('span', { className: 'v2-gate-hp' }, [el('i')]);
  castle.append(place(hp, { left: (gate.x + 1) * P + 3, top: (gate.y - 3) * P, width: (gate.w - 2) * P - 6 }));
  castle.append(place(levelTag(m.wall.timer ?? m.wall.level, 'is-wall'), { left: 4, top: (CASTLE.h - 22) * P }));

  // 화면 줄 수: 건물이 서는 줄만 마당 높이에 고르게 펼친다(스펙 자리는 그대로, 그림이 겹치지 않게).
  const rows = visualRows(m);
  // 내성(거점) + 화분 나무
  const k0 = m.keep.cells[0];
  const kb = cellBox(k0 % m.cols, Math.floor(k0 / m.cols), m.cols, rows);
  const keepW = kb.width * m.keep.cells.length;
  for (const side of [-1, 1]) {
    const tree = pixel(SCENE_SPRITES.potTree, 'v2-keep-tree');
    castle.append(place(tree, { left: side < 0 ? kb.left - 23 : kb.left + keepW + 1, top: kb.top + kb.height - 38 }));
  }
  const keep = el('button', { className: 'v2-keep', type: 'button' });
  keep.dataset.building = 'capital';
  keep.setAttribute('aria-label', `${m.keep.name} Lv.${m.keep.level}`);
  keep.append(innerPalace());
  keep.addEventListener('click', () => handlers.building('capital'));
  castle.append(place(keep, { left: kb.left, top: kb.top, width: keepW, height: kb.height }));
  castle.append(place(m.keep.timer ? timerText(m.keep.timer, 'capital') : levelTag(m.keep.level, 'is-keep'), { left: kb.left + keepW / 2, top: kb.top + kb.height - 54 }));

  // 마당 칸
  for (const c of m.cells) {
    if (c.kind === 'empty' || c.row >= rows) continue;
    const box = cellBox(c.col, c.row, m.cols, rows);
    if (c.kind === 'lot') {
      const lot = el('button', { className: 'v2-lot', type: 'button' });
      lot.dataset.cell = String(c.cell);
      lot.dataset.action = 'open-build-list';
      lot.setAttribute('aria-label', `${t(skin, 'emptyLot', '빈 부지')} · ${c.name}`);
      lot.append(pixel(LOT_ART, 'v2-lot-art'));
      lot.addEventListener('click', () => handlers.lot(c.cell));
      castle.append(place(lot, box));
      continue;
    }
    const id = c.id ?? '';
    const node = el('button', { className: `v2-bld${c.timer ? ' is-building' : ''}`, type: 'button' });
    node.dataset.building = id;
    node.dataset.cell = String(c.cell);
    node.setAttribute('aria-label', `${c.name} ${c.timer ? `${t(skin, 'buildingNow', '건설 중')} ${c.timer}` : `Lv.${c.level}`}`);
    node.append(c.timer && c.level === 0 ? pixel(SCAFFOLD_ART, 'v2-bld-art is-scaffold') : buildingPicture(id, 'v2-bld-art'));
    if (c.timer) node.append(buildHammer());
    node.addEventListener('click', () => handlers.building(id));
    castle.append(place(node, box));
    const top = { left: box.left + box.width / 2, top: box.top + box.height - (c.timer && c.level === 0 ? 32 : 36) };
    if (c.timer) castle.append(place(timerText(c.timer, id), top));
    else if (c.level > 0) castle.append(place(levelTag(c.level), top));
  }

  // 성문 밖 병사
  if (m.camp.length > 0) {
    const camp = el('div', { className: 'v2-camp' });
    camp.dataset.count = String(m.camp.length);
    for (const s of m.camp) camp.append(soldierFigure(skin, s.soldierId));
    castle.append(camp);
  }

  scene.append(castle);
  return scene;
}

// ── 하단 HUD ──

const ITEM_ICON: Record<string, IconId> = {
  production: 'food',
  build: 'hammer',
  army: 'helmet',
  march: 'march',
  recruit: 'helmet',
};

function hudButton(item: HudItem, handlers: InteriorHandlers, className: string): HTMLButtonElement {
  const btn = el('button', { className, type: 'button' });
  btn.dataset.action = item.action;
  btn.dataset.item = item.id;
  btn.setAttribute('aria-label', item.label);
  const id = ITEM_ICON[item.id];
  if (id) btn.append(icon(id, 'v2-icon'));
  btn.append(span(item.label, 'v2-btn-label'));
  if (item.sub !== undefined) btn.append(span(item.sub, 'v2-btn-sub'));
  if (item.count !== null && className.includes('v2-progress-btn')) {
    const badge = span(badgeLabel(item.count), 'v2-badge');
    badge.hidden = true;
    btn.append(badge);
  }
  btn.addEventListener('click', () => handlers.action(item.action));
  return btn;
}

export function buildInteriorBottom(m: InteriorHudModel, handlers: InteriorHandlers): HTMLElement {
  const bottom = el('footer', { className: 'v2-bottom v2-interior-bottom' });
  const back = el('button', { className: 'v2-back', type: 'button' });
  back.dataset.action = m.back.action;
  back.dataset.item = 'back';
  back.setAttribute('aria-label', m.back.label);
  back.append(el('i'), span(m.back.label, 'v2-btn-label'));
  back.addEventListener('click', () => handlers.action(m.back.action));

  const toast = el('div', { className: 'v2-toast-slot' });
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const right = el('div', { className: 'v2-bottom-right' });
  if (m.progress.length > 0) {
    const col = el('div', { className: 'v2-progress' });
    for (const item of m.progress) col.append(hudButton(item, handlers, 'v2-progress-btn'));
    right.append(col);
  }
  if (m.quest) {
    const quest = el('button', { className: 'v2-quest', type: 'button' });
    const action = m.quest.action;
    quest.dataset.action = action;
    quest.append(span(m.quest.label, 'v2-quest-text'), icon('scroll', 'v2-icon v2-quest-icon'));
    quest.addEventListener('click', () => handlers.action(action));
    right.append(quest);
  }
  const dock = el('div', { className: 'v2-bottom-dock' });
  for (const item of m.dock) dock.append(hudButton(item, handlers, `v2-dock-btn${item.id === 'production' ? ' is-small' : ''}`));
  right.append(dock);
  bottom.append(back, toast, right);
  return bottom;
}

/** 1초마다: 진행 표시 남은 시간만 고친다. */
export function patchInteriorBottom(root: ParentNode, m: InteriorHudModel): boolean {
  const shown = Array.from(root.querySelectorAll<HTMLElement>('.v2-progress-btn')).map((b) => b.dataset.item);
  if (shown.join() !== m.progress.map((p) => p.id).join()) return false;
  for (const item of m.progress) {
    const sub = root.querySelector<HTMLElement>(`.v2-progress-btn[data-item="${item.id}"] .v2-btn-sub`);
    if (sub && item.sub !== undefined) sub.textContent = item.sub;
  }
  return true;
}
