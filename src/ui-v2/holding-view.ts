/**
 * v2 외부 영토(초소·성주성) 안 화면 — 영지 안(본성) 화면을 작게 줄인 모양.
 *
 *   ┌ 상단 HUD(월드맵과 같음)
 *   │   [초소 Lv.3 (12,40)]  수비 23% · 주둔 4/20 · 행군 ×6 · 초소 2/20
 *   │        ┌─탑──성벽──탑┐        ← 본성 그림을 줄여 쓴다(--u × 0.8)
 *   │        │ [  ][초소][보급소] │   ← 3×3 칸: 가운데(스펙 coreCell)가 초소·성주성
 *   │        │ [농장][벌목][채석] │
 *   │        └────[성문]────┘
 *   │              🪖 🪖               ← 주둔 병력
 *   └ [◀]                     [생산][건설][군대]
 *
 * 건물·빈 자리를 누르면 이 영토의 건물 목록(건설·업그레이드) 창을 연다. 규칙은 holding-model 이 계산한다.
 */
import { pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { soldierArt } from '../skins/default/scene-sprites';
import { soldierClassOf } from '../core/management';
import { soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { unitThumb } from '../ui/sprites';
import { buildingPicture } from './building-window';
import { buildHammer } from './build-motion';
import { CASTLE, LOT_ART, SCAFFOLD_ART, TAG_ART, castleArt } from './castle-art';
import { cellBox } from './interior-view';
import type { HoldingSceneModel } from './holding-model';
import { lordCastlePixelArt, outpostPixelArt } from './outpost-art';

export interface HoldingHandlers {
  /** 건물·빈 자리 → 이 영토 건물 목록 */
  open(index: number): void;
  /** 주둔 부대 창(보내기·소환) */
  garrison(index: number): void;
}

function pixel(art: PixelArt, className: string): HTMLElement {
  const node = el('span', { className });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(art, 'v2-px');
  return node;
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

function soldierFigure(skin: Skin, soldierId: string): HTMLElement {
  const box = el('span', { className: 'v2-camp-unit' });
  box.dataset.soldier = soldierId;
  const img = unitThumb(soldierSpriteUrl(skin, soldierId), 'v2-camp-img', spriteScale(skin, soldierSpriteKey(soldierId)));
  if (img) box.append(img);
  else box.append(pixel(soldierArt(soldierClassOf(soldierId) || 'spear', 'ally'), 'v2-camp-px'));
  return box;
}

export function buildHoldingScene(skin: Skin, m: HoldingSceneModel, handlers: HoldingHandlers): HTMLElement {
  const scene = el('div', { className: 'v2-castle-scene v2-holding-scene' });
  scene.dataset.index = String(m.index);
  scene.dataset.core = m.core.kind;
  scene.append(el('div', { className: 'v2-ground' }, [el('i', { className: 'v2-road top' }), el('i', { className: 'v2-road bottom' })]));

  const plate = el('div', { className: 'v2-holding-plate' }, [
    el('h2', { className: 'v2-holding-title' }, [span(m.title, 'v2-holding-name'), span(m.coords, 'v2-holding-xy')]),
    el(
      'ul',
      { className: 'v2-holding-info' },
      m.info.map((i) => el('li', {}, [span(i.label, 'v2-holding-k'), span(i.value, 'v2-holding-v')])),
    ),
  ]);
  const troops = el('button', { className: 'v2-holding-troops', type: 'button', textContent: t(skin, 'garrisonManage', '주둔 부대 · 보내기 / 소환') });
  troops.addEventListener('click', () => handlers.garrison(m.index));
  plate.append(troops);
  scene.append(plate);

  const castle = el('div', { className: 'v2-castle is-holding' });
  castle.dataset.cols = String(m.cols);
  castle.append(pixel(castleArt(), 'v2-castle-art'));
  const P = CASTLE.px;
  const gate = CASTLE.gate;
  castle.append(place(el('span', { className: 'v2-gate-hp' }, [el('i')]), { left: (gate.x + 1) * P + 3, top: (gate.y - 3) * P, width: (gate.w - 2) * P - 6 }));

  // 가운데: 초소·성주성(없으면 초소를 지을 빈 자리)
  const kc = m.core.cell;
  const kb = cellBox(kc % m.cols, Math.floor(kc / m.cols), m.cols, m.rows);
  const core = el('button', { className: `v2-bld v2-holding-core is-${m.core.kind}${m.core.timer ? ' is-building' : ''}`, type: 'button' });
  core.dataset.building = 'outpost';
  core.dataset.cell = String(kc);
  core.setAttribute('aria-label', m.core.kind === 'none' ? `${t(skin, 'emptyLot', '빈 부지')} · ${m.core.name}` : `${m.core.name} Lv.${m.core.level}`);
  if (m.core.kind === 'castle') core.append(pixel(lordCastlePixelArt(), 'v2-bld-art'));
  else if (m.core.kind === 'outpost' && m.core.level > 0) core.append(pixel(outpostPixelArt(), 'v2-bld-art'));
  else if (m.core.timer) core.append(pixel(SCAFFOLD_ART, 'v2-bld-art is-scaffold'));
  else core.append(pixel(LOT_ART, 'v2-lot-art'));
  if (m.core.timer) core.append(buildHammer());
  core.addEventListener('click', () => handlers.open(m.index));
  castle.append(place(core, kb));
  const coreTop = { left: kb.left + kb.width / 2, top: kb.top + kb.height - 36 };
  if (m.core.timer) castle.append(place(span(m.core.timer, 'v2-build-timer'), coreTop));
  else if (m.core.level > 0) castle.append(place(levelTag(m.core.level, m.core.kind === 'castle' ? 'is-keep' : ''), coreTop));

  for (const c of m.cells) {
    if (c.kind === 'empty') continue;
    const box = cellBox(c.col, c.row, m.cols, m.rows);
    if (c.kind === 'lot') {
      const lot = el('button', { className: 'v2-lot', type: 'button' });
      lot.dataset.cell = String(c.cell);
      lot.dataset.building = c.id ?? '';
      lot.setAttribute('aria-label', `${t(skin, 'emptyLot', '빈 부지')} · ${c.name}`);
      lot.append(pixel(LOT_ART, 'v2-lot-art'));
      lot.addEventListener('click', () => handlers.open(m.index));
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
    node.addEventListener('click', () => handlers.open(m.index));
    castle.append(place(node, box));
    const top = { left: box.left + box.width / 2, top: box.top + box.height - 36 };
    if (c.timer) castle.append(place(span(c.timer, 'v2-build-timer'), top));
    else if (c.level > 0) castle.append(place(levelTag(c.level), top));
  }

  if (m.camp.length > 0) {
    const camp = el('div', { className: 'v2-camp' });
    camp.dataset.count = String(m.camp.length);
    for (const s of m.camp) camp.append(soldierFigure(skin, s.soldierId));
    camp.addEventListener('click', () => handlers.garrison(m.index));
    castle.append(camp);
  }
  scene.append(castle);
  return scene;
}
