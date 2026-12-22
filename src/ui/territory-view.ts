import { specs } from '../spec';
import type { BuildingDef } from '../spec/types';
import { activeBuilds, buildingDef, buildingLevel, canBuild, soldierNameOf } from '../core/management';
import {
  canBuildHolding,
  yardBuildingIds,
  capitalIndex,
  castleBuildingAt,
  castleCellCount,
  garrisonCap,
  garrisonCount,
  holdingAt,
  holdingBuildingAt,
  holdingBuildingDef,
  holdingCellCount,
  incomingTroops,
  isKeepCell,
  resourceBuildingCount,
  resourceBuildingIds,
  resourceBuildingLimit,
  tileLevel,
  tileLevelLabel,
  outpostSpeedMul,
} from '../core/territory';
import { armyAway, armyGarrisoned, canRecall, canTransfer, fmtDuration, type RoutePlan } from '../core/march';
import type { GameState, Tile } from '../core/types';
import { defenderSide } from '../core/combat';
import type { PixelArt } from '../skins/assets/pixel';
import { FIELD_SPRITES } from '../skins/default/field-sprites';
import { SCENE_SPRITES, type SceneSpriteId, type Team } from '../skins/default/scene-sprites';
import { FIGURE_SLOTS, buildingArt, figureNode, hpBar, placeAt, sceneSprite, sprite, terrainDecor, toFigures, type TroopGroup } from './territory-scene';
import { icon } from './icons';
import { tileInfo } from './model';
import { buildingName, monsterSpriteUrl, t, type Skin } from '../skins';
import { button, el, span } from './dom';
import { spriteImage, unitSpriteScaleFor, unitSpriteUrlFor } from './sprites';
import { costText } from './panels';
import { buildListPopup } from './build-list';

/**
 * 영토 진입 화면(v6).
 *
 * - 본성: 사각 성벽 안 격자 마당. 맨 윗줄 가운데는 내성(거점), 테두리는 성벽(누르면 정보·업그레이드).
 *   빈 칸을 누르면 세울 건물 목록이 아래 시트에 뜬다.
 * - 외부 영토: 3×3 배치 칸. 가운데는 영토 표식(주둔 부대), 나머지 칸에 초소·목책·보급소.
 * 규칙 계산은 전부 core 함수가 하고, 여기서는 그리기만 한다.
 */

/** 배치도 건물 글리프(한자 한 글자). */
export const BUILDING_GLYPHS: Record<string, string> = {
  capital: '城',
  barn: '倉',
  warehouse: '庫',
  barracks: '軍',
  stable: '馬',
  smithy: '鍛',
  research: '館',
  drill: '練',
  heroHall: '廟',
  embassy: '使',
  frontier: '關',
  watchtower: '烽',
  factory: '工',
  unionMarket: '市',
  castleWall: '壁',
  farm: '農',
  lumberMill: '林',
  quarry: '石',
  ironworks: '鐵',
  outpost: '哨',
  palisade: '柵',
  depot: '補',
};

/** 아래 시트에 띄울 대상. */
export type BuildTab = 'military' | 'economy' | 'culture';
export type HoldingTab = 'facility' | 'resource';
export type YardSelection =
  | { kind: 'cell'; cell: number }
  | { kind: 'building'; id: string }
  | { kind: 'core' }
  /** 본성 건설 팝업(탭) */
  | { kind: 'buildMenu'; tab: BuildTab | HoldingTab }
  | null;

export interface TerritoryHandlers {
  back: () => void;
  select: (sel: YardSelection) => void;
  /** 본성: 건물 짓기·올리기(자리는 스펙에 정해져 있다) */
  build: (id: string) => void;
  /** 외부 영토 건설·업그레이드(자리는 스펙에 정해져 있다) */
  holdingBuild: (index: number, id: string) => void;
  transfer: (index: number, soldierId: string, count: number) => void;
  recall: (index: number) => void;
  openPanel: (id: 'building' | 'army', tab?: string) => void;
  /** 정찰 화면에서 점령(출정)·확장 */
  tileAction: (id: string, index: number) => void;
}

function minutesLeft(state: GameState, endsAt: number | null): number {
  return endsAt === null ? 0 : Math.max(0, Math.ceil(endsAt - state.clockMinutes));
}

function header(skin: Skin, title: string, sub: string, handlers: TerritoryHandlers): HTMLElement {
  const label = t(skin, 'backToWorld', '월드맵으로');
  const back = button('', () => handlers.back(), {
    class: 'territory-back',
    title: '월드맵으로 돌아가기',
    aria: { 'aria-label': '월드맵으로 돌아가기' },
    dataset: { action: 'territory-back' },
  });
  back.append(span('◀', 'back-arrow'), span(label, 'back-label'));
  return el('header', { className: 'territory-head' }, [back, el('div', { className: 'territory-title' }, [el('h3', { textContent: title }), span(sub, 'territory-sub')])]);
}

/** 장면 속 한 칸(빈 터·건물·내성·영토 표식). 그림 + 작은 레벨 배지 + 건설 진행 막대. */
function sceneCell(
  title: string,
  status: string,
  onClick: () => void,
  opts: {
    cls: string;
    selected: boolean;
    dataset: Record<string, string>;
    art?: PixelArt;
    glyph?: string;
    badge?: string;
    timerPct?: number;
    hp?: boolean;
  },
): HTMLButtonElement {
  const node = button('', onClick, {
    class: `yard-cell ${opts.cls}${opts.selected ? ' selected' : ''}`,
    dataset: opts.dataset,
    aria: { 'aria-label': `${title || '빈 터'} ${status}`.trim() },
  });
  if (opts.hp) node.append(hpBar(1));
  if (opts.art) node.append(sprite(opts.art, 'cell-sprite'));
  else node.append(span('+', 'yard-plus'));
  if (opts.glyph) node.append(span(opts.glyph, 'yard-glyph'));
  if (opts.badge) node.append(span(opts.badge, 'scene-lv'));
  if (opts.timerPct !== undefined) {
    const bar = el('span', { className: 'yard-timer' });
    const fill = el('i');
    fill.style.width = `${Math.max(4, Math.min(100, Math.round(opts.timerPct)))}%`;
    bar.append(fill);
    node.append(bar);
  }
  return node;
}

function defOf(id: string): BuildingDef | null {
  return buildingDef(id);
}

function nameOf(skin: Skin, id: string): string {
  const def = defOf(id) ?? holdingBuildingDef(id);
  return def ? buildingName(skin, def) : id;
}

function levelStatus(skin: Skin, level: number, left: number, constructing: boolean): string {
  if (constructing) return `${t(skin, 'buildingNow', '건설 중')} ${left}${t(skin, 'minutesShort', '분')}`;
  return level > 0 ? `Lv.${level}` : t(skin, 'notBuilt', '미건설');
}

// ── 본성 ─────────────────────────────────────────────────────────────────

export function buildCastleView(skin: Skin, state: GameState, sel: YardSelection, handlers: TerritoryHandlers): HTMLElement {
  const C = specs.territory.castle;
  const capital = state.tiles[capitalIndex(state)];
  const view = el('div', { className: 'territory-view castle-view' });
  view.dataset.territory = 'castle';
  const slots = specs.management.build.slots;
  view.append(
    header(
      skin,
      t(skin, 'castleTitle', '본성'),
      `(${capital?.x ?? 0},${capital?.y ?? 0}) · ${t(skin, 'capitalLevelShort', '거점')} Lv.${buildingLevel(state, 'capital')} · ${t(skin, 'buildSlots', '건설')} ${activeBuilds(state).length}/${slots}`,
      handlers,
    ),
  );

  // 성(가로 C.cols+2 × 세로 C.rows+2): 바깥 한 줄은 성벽·탑·성문, 안쪽은 마당 격자.
  const W = C.cols + 2;
  const H = C.rows + 2;
  const castle = el('div', { className: 'castle' });
  castle.style.setProperty('--cols', String(W));
  castle.style.setProperty('--rows', String(H));
  const wallSelected = sel?.kind === 'building' && sel.id === C.wall.id;
  const selectWall = (): void => handlers.select({ kind: 'building', id: C.wall.id });
  const piece = (id: SceneSpriteId, col: number, row: number): void => {
    const node = sceneSprite(id, `wall-piece ${id}${wallSelected ? ' selected' : ''}`);
    node.addEventListener('click', selectWall);
    castle.append(placeAt(node, col, row));
  };
  const midRow = Math.floor((H - 1) / 2);
  const gateCol = Math.floor(W / 2) - 1;
  for (let col = 0; col < W; col += 1) {
    const corner = col === 0 || col === W - 1;
    piece(corner ? 'tower' : 'wallH', col, 0);
    if (corner) piece('tower', col, H - 1);
    else if (col !== gateCol && col !== gateCol + 1) piece('wallH', col, H - 1);
  }
  for (let row = 1; row < H - 1; row += 1) {
    piece(row === midRow ? 'tower' : 'wallV', 0, row);
    piece(row === midRow ? 'tower' : 'wallV', W - 1, row);
  }
  // 성문 = 성벽 버튼(정보·업그레이드)
  const wallLevel = buildingLevel(state, C.wall.id);
  const wallState = state.buildings.find((b) => b.id === C.wall.id);
  const wallLeft = minutesLeft(state, wallState?.buildEndsAt ?? null);
  const gate = button('', selectWall, {
    class: `castle-wall${wallSelected ? ' selected' : ''}`,
    dataset: { building: C.wall.id },
    aria: { 'aria-label': `${nameOf(skin, C.wall.id)} ${levelStatus(skin, wallLevel, wallLeft, !!wallState?.buildEndsAt)}` },
  });
  gate.append(
    hpBar(1),
    sceneSprite('gate', 'gate-sprite'),
    span(wallState?.buildEndsAt ? `${wallLeft}${t(skin, 'minutesShort', '분')}` : `Lv.${wallLevel}`, 'scene-lv wall-lv'),
  );
  castle.append(placeAt(gate, gateCol, H - 1, 2));

  const yard = el('div', { className: 'castle-yard' });
  yard.style.gridColumn = `2 / span ${C.cols}`;
  yard.style.gridRow = `2 / span ${C.rows}`;
  yard.style.gridTemplateColumns = `repeat(${C.cols}, var(--u))`;
  for (let cell = 0; cell < castleCellCount(); cell += 1) {
    if (isKeepCell(cell)) {
      if (cell !== C.keepCells[0]) continue;
      const level = buildingLevel(state, 'capital');
      const b = state.buildings.find((x) => x.id === 'capital');
      const left = minutesLeft(state, b?.buildEndsAt ?? null);
      const keep = sceneCell(
        nameOf(skin, 'capital'),
        levelStatus(skin, level, left, !!b?.buildEndsAt),
        () => handlers.select({ kind: 'building', id: 'capital' }),
        {
          cls: 'yard-keep built',
          selected: sel?.kind === 'building' && sel.id === 'capital',
          dataset: { building: 'capital', cell: String(cell) },
          art: SCENE_SPRITES.palace,
          badge: b?.buildEndsAt ? `${left}${t(skin, 'minutesShort', '분')}` : `Lv.${level}`,
        },
      );
      keep.prepend(sceneSprite('potTree', 'keep-tree left'), sceneSprite('potTree', 'keep-tree right'));
      keep.style.gridColumn = `span ${C.keepCells.length}`;
      yard.append(keep);
      continue;
    }
    const id = castleBuildingAt(state, cell);
    if (!id) {
      // 빈 부지: 누르면 `건물 목록` 팝업(건물은 스펙에 정해진 자기 자리에 선다).
      const lot = button('', () => handlers.select({ kind: 'cell', cell }), {
        class: `yard-lot${sel?.kind === 'cell' && sel.cell === cell ? ' selected' : ''}`,
        dataset: { cell: String(cell), action: 'open-build-list' },
        aria: { 'aria-label': t(skin, 'emptyLot', '빈 부지') },
      });
      yard.append(lot);
      continue;
    }
    const b = state.buildings.find((x) => x.id === id);
    const level = b?.level ?? 0;
    const left = minutesLeft(state, b?.buildEndsAt ?? null);
    const total = specs.management.build.minutesBase + specs.management.build.minutesPerLevel * (level + 1);
    yard.append(
      sceneCell(nameOf(skin, id), levelStatus(skin, level, left, !!b?.buildEndsAt), () => handlers.select({ kind: 'building', id }), {
        cls: `yard-building${level > 0 ? ' built' : ''}${b?.buildEndsAt ? ' building' : ''}`,
        selected: sel?.kind === 'building' && sel.id === id,
        dataset: { building: id, cell: String(cell) },
        art: buildingArt(id),
        glyph: BUILDING_GLYPHS[id] ?? '宅',
        badge: level > 0 ? `${level}` : '',
        ...(b?.buildEndsAt ? { timerPct: 100 - (left / Math.max(1, total)) * 100 } : {}),
      }),
    );
  }
  castle.append(yard, ...castleCamp(skin, state));
  const scene = el('div', { className: 'territory-scene castle-scene' }, [castle]);
  view.append(scene);
  view.append(castleSheet(skin, state, sel, handlers));
  view.append(actionBar(skin, handlers, true));
  if (sel?.kind === 'buildMenu') view.append(buildPopup(skin, state, sel.tab as BuildTab, handlers));
  if (sel?.kind === 'cell') view.append(buildListPopup(skin, state, sel.cell, { build: (id) => handlers.build(id), close: () => handlers.select(null) }));
  return view;
}

/** 성벽 주변 대기 병력: 본성에 있는 출전 부대 + 대기 병력을 성벽 좌우 바깥에 세운다(한쪽 최대 CAMP_PER_SIDE 그림). */
export const CAMP_PER_SIDE = 4;
export function castleCamp(skin: Skin, state: GameState): HTMLElement[] {
  // 출전 부대가 행군 중이거나 다른 칸에 주둔 중이면 본성 대기 병력만 센다.
  const armyHome = !armyAway(state) && !armyGarrisoned(state);
  const merged = new Map<string, TroopGroup>();
  for (const squad of [...(armyHome ? state.army : []), ...state.reserve]) {
    const key = `${squad.soldierId}:${squad.level}`;
    const prev = merged.get(key);
    if (prev) prev.count += squad.count;
    else merged.set(key, { soldierId: squad.soldierId, level: squad.level, count: squad.count });
  }
  const figures = toFigures([...merged.values()], CAMP_PER_SIDE * 2);
  const sides: HTMLElement[] = [];
  (['left', 'right'] as const).forEach((side, s) => {
    const camp = el('div', { className: `castle-camp ${side}` });
    camp.dataset.camp = side;
    figures
      .filter((_, i) => i % 2 === s)
      .forEach((f) => {
        camp.append(figureNode(f, 'ally', soldierNameOf(f.soldierId), unitSpriteUrlFor(skin, f.soldierId), unitSpriteScaleFor(skin, f.soldierId)));
      });
    if (camp.childElementCount > 0) sides.push(camp);
  });
  return sides;
}

/** 아래 버튼 줄: 건물 관리(두루마리) · 건설(망치) · [외부 영토·정찰] 부대 편성(투구) */
function actionBar(skin: Skin, handlers: TerritoryHandlers, manage: boolean, buildTab?: HoldingTab): HTMLElement {
  const army = button('', () => handlers.openPanel('army'), { class: 'interior-army' });
  army.append(icon('helmet', 'px-icon action-icon'), span(t(skin, 'armyEdit', '부대 편성')));
  // 본성에서는 부대 편성이 우하단 독(영웅·상점·부대 편성)에 있으므로 여기서는 뺀다.
  const items: HTMLElement[] = manage ? [] : [army];
  if (manage) {
    const m = button('', () => handlers.openPanel('building', 'building'), { class: 'interior-manage' });
    m.append(icon('scroll', 'px-icon action-icon'), span(t(skin, 'buildingManage', '건물 관리')));
    const b = button('', () => handlers.select({ kind: 'buildMenu', tab: 'military' }), { class: 'interior-build primary', dataset: { action: 'open-build' } });
    b.append(icon('hammer', 'px-icon action-icon'), span(t(skin, 'construct', '건설')));
    items.unshift(m, b);
  } else if (buildTab) {
    const b = button('', () => handlers.select({ kind: 'buildMenu', tab: buildTab }), { class: 'interior-build primary', dataset: { action: 'open-build' } });
    b.append(icon('hammer', 'px-icon action-icon'), span(t(skin, 'construct', '건설')));
    items.unshift(b);
  }
  return el('div', { className: 'territory-actions' }, items);
}

function upgradeSheet(skin: Skin, state: GameState, id: string, handlers: TerritoryHandlers): HTMLElement {
  const def = defOf(id);
  const sheet = el('div', { className: 'yard-sheet' });
  sheet.dataset.sheet = id;
  const level = buildingLevel(state, id);
  const b = state.buildings.find((x) => x.id === id);
  sheet.append(
    el('div', { className: 'sheet-head' }, [span(BUILDING_GLYPHS[id] ?? '宅', 'sheet-glyph'), span(nameOf(skin, id), 'sheet-name'), span(`Lv.${level}/${def?.maxLevel ?? 0}`, 'sheet-lv')]),
    span(def?.effect ?? '', 'sheet-effect'),
  );
  if (b?.buildEndsAt) {
    sheet.append(span(`${t(skin, 'buildingNow', '건설 중')} · ${minutesLeft(state, b.buildEndsAt)}${t(skin, 'minutesShort', '분')} 남음`, 'sheet-note'));
    return sheet;
  }
  const check = canBuild(state, id);
  const label = level > 0 ? `${t(skin, 'upgrade', '업그레이드')} Lv.${check.targetLevel}` : `${t(skin, 'construct', '건설')} Lv.1`;
  const btn = button(label, () => handlers.build(id), { class: 'sheet-action primary', disabled: !check.ok, dataset: { action: `build:${id}` } });
  sheet.append(
    el('div', { className: 'sheet-row' }, [btn, span(check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''), check.ok ? 'sheet-cost' : 'sheet-reason')]),
  );
  // 모집 건물(군영 등)은 건물 정보 모달의 [병사 모집] 탭으로 바로 간다.
  if (level > 0 && specs.management.buildings[id]?.kind === 'recruit') {
    sheet.append(
      el('div', { className: 'sheet-row' }, [
        button(t(skin, 'recruitTab', '병사 모집'), () => handlers.openPanel('building', 'recruit'), { class: 'sheet-action recruit', dataset: { action: 'open-recruit' } }),
      ]),
    );
  }
  return sheet;
}

function castleSheet(skin: Skin, state: GameState, sel: YardSelection, handlers: TerritoryHandlers): HTMLElement {
  if (sel?.kind === 'building') return upgradeSheet(skin, state, sel.id, handlers);
  const hint = el('div', { className: 'yard-sheet hint' });
  hint.append(span(t(skin, 'castleHint', '[건설]에서 건물을 고르면 정해진 자리에 세웁니다. 건물·본청·성벽을 누르면 정보와 업그레이드가 뜹니다.'), 'sheet-note'));
  return hint;
}

// ── 본성 건설 팝업 ─────────────────────────────────────────────────────────

export const BUILD_TABS: Array<{ id: BuildTab; label: string; ids: string[] }> = [
  { id: 'military', label: '군사', ids: ['barracks', 'stable', 'drill', 'smithy', 'factory', 'watchtower', 'frontier'] },
  { id: 'economy', label: '경제', ids: ['barn', 'warehouse', 'unionMarket'] },
  { id: 'culture', label: '문화', ids: ['research', 'heroHall', 'embassy'] },
];

/** 탭에 든 마당 건물(스펙에 없는 id 는 빼고, 어느 탭에도 없는 마당 건물은 경제 탭 끝에 붙인다). */
export function buildTabIds(tab: BuildTab): string[] {
  const yard = yardBuildingIds();
  const listed = new Set(BUILD_TABS.flatMap((x) => x.ids));
  const ids = (BUILD_TABS.find((x) => x.id === tab)?.ids ?? []).filter((id) => yard.includes(id));
  if (tab === 'economy') ids.push(...yard.filter((id) => !listed.has(id)));
  return ids;
}

interface BuildRowModel {
  id: string;
  name: string;
  level: number;
  maxLevel: number;
  effect: string;
  /** 건설 중이면 남은 분 */
  busyMinutes: number | null;
  ok: boolean;
  targetLevel: number;
  note: string;
  onBuild: () => void;
  action: string;
}

/** 건설 팝업 틀(본성·외부 영토 공용): 머리(제목·현황·닫기) + 탭 + 건물 줄. */
function popupShell(
  skin: Skin,
  opts: { status: string; tabs: Array<{ id: string; label: string }>; tab: string; onTab: (id: string) => void; onClose: () => void; rows: BuildRowModel[]; scope: string },
): HTMLElement {
  const overlay = el('div', { className: `build-popup ${opts.scope}` });
  overlay.dataset.tab = opts.tab;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) opts.onClose();
  });
  const panel = el('div', { className: 'build-panel', role: 'dialog' });
  panel.setAttribute('aria-label', t(skin, 'construct', '건설'));
  panel.append(
    el('div', { className: 'build-head' }, [
      icon('hammer', 'px-icon build-head-icon'),
      el('h3', { textContent: t(skin, 'construct', '건설') }),
      span(opts.status, 'build-slots'),
      button('✕', opts.onClose, { class: 'build-close', aria: { 'aria-label': '닫기' }, dataset: { action: 'close-build' } }),
    ]),
  );
  const tabs = el('div', { className: 'build-tabs', role: 'tablist' });
  for (const x of opts.tabs) {
    tabs.append(
      button(x.label, () => opts.onTab(x.id), {
        class: `build-tab${x.id === opts.tab ? ' active' : ''}`,
        dataset: { tab: x.id },
        aria: { 'aria-selected': String(x.id === opts.tab) },
      }),
    );
  }
  panel.append(tabs);
  const list = el('div', { className: 'build-list' });
  for (const r of opts.rows) {
    const row = el('div', { className: `build-row${r.level > 0 ? ' built' : ''}` });
    row.dataset.building = r.id;
    const info = el('div', { className: 'build-info' }, [
      el('div', { className: 'build-name' }, [span(r.name), span(r.level > 0 ? `Lv.${r.level}/${r.maxLevel}` : t(skin, 'notBuilt', '미건설'), 'build-lv')]),
      span(r.effect, 'build-effect'),
    ]);
    const action =
      r.busyMinutes !== null
        ? el('div', { className: 'build-act' }, [span(`${t(skin, 'buildingNow', '건설 중')} ${r.busyMinutes}${t(skin, 'minutesShort', '분')}`, 'build-busy')])
        : el('div', { className: 'build-act' }, [
            button(r.level > 0 ? `Lv.${r.targetLevel}` : t(skin, 'construct', '건설'), r.onBuild, {
              class: `build-go${r.level > 0 ? ' upgrade' : ''}`,
              disabled: !r.ok,
              dataset: { action: r.action },
            }),
            span(r.note, r.ok ? 'build-cost' : 'build-reason'),
          ]);
    row.append(sprite(buildingArt(r.id), 'build-sprite'), info, action);
    list.append(row);
  }
  if (opts.rows.length === 0) list.append(span(t(skin, 'nothingToBuild', '지을 건물이 없습니다.'), 'sheet-note'));
  panel.append(list);
  overlay.append(panel);
  return overlay;
}

function buildPopup(skin: Skin, state: GameState, tab: BuildTab, handlers: TerritoryHandlers): HTMLElement {
  const rows: BuildRowModel[] = buildTabIds(tab).map((id) => {
    const def = defOf(id);
    const b = state.buildings.find((x) => x.id === id);
    const check = canBuild(state, id);
    return {
      id,
      name: nameOf(skin, id),
      level: b?.level ?? 0,
      maxLevel: def?.maxLevel ?? 0,
      effect: def?.effect ?? '',
      busyMinutes: b?.buildEndsAt ? minutesLeft(state, b.buildEndsAt) : null,
      ok: check.ok,
      targetLevel: check.targetLevel,
      note: check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''),
      onBuild: () => handlers.build(id),
      action: `build:${id}`,
    };
  });
  return popupShell(skin, {
    scope: 'castle-build',
    status: `${t(skin, 'buildSlots', '건설')} ${activeBuilds(state).length}/${specs.management.build.slots}`,
    tabs: BUILD_TABS.map((x) => ({ id: x.id, label: x.label })),
    tab,
    onTab: (id) => handlers.select({ kind: 'buildMenu', tab: id as BuildTab }),
    onClose: () => handlers.select(null),
    rows,
  });
}

/** 외부 영토 건설 팝업 탭 */
export const HOLDING_TABS: Array<{ id: HoldingTab; label: string }> = [
  { id: 'facility', label: '시설' },
  { id: 'resource', label: '자원' },
];

export function holdingTabIds(tab: HoldingTab): string[] {
  return specs.territory.holding.buildings.filter((d) => (tab === 'resource') === !!d.resource).map((d) => d.id);
}

function holdingBuildPopup(skin: Skin, state: GameState, index: number, tab: HoldingTab, handlers: TerritoryHandlers): HTMLElement {
  const holding = holdingAt(state, index);
  const rows: BuildRowModel[] = holdingTabIds(tab).map((id) => {
    const def = holdingBuildingDef(id);
    const b = holding?.buildings.find((x) => x.id === id);
    const check = canBuildHolding(state, index, id);
    return {
      id,
      name: nameOf(skin, id),
      level: b?.level ?? 0,
      maxLevel: def?.maxLevel ?? 0,
      effect: def?.effect ?? '',
      busyMinutes: b?.buildEndsAt ? minutesLeft(state, b.buildEndsAt) : null,
      ok: check.ok,
      targetLevel: check.targetLevel,
      note: check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''),
      onBuild: () => handlers.holdingBuild(index, id),
      action: `hbuild:${id}`,
    };
  });
  return popupShell(skin, {
    scope: 'holding-build',
    status: `${resourceBuildingIds()
      .map((id) => `${nameOf(skin, id)} ${resourceBuildingCount(state, id)}/${resourceBuildingLimit()}`)
      .join(' · ')} · ${tileLevelLabel(tileLevel(state, index))} ${t(skin, 'tileLevelBonus', '생산')} +${Math.round(specs.territory.holding.resourceYieldPerTileLevel * (tileLevel(state, index) - 1) * 100)}%`,
    tabs: HOLDING_TABS,
    tab,
    onTab: (id) => handlers.select({ kind: 'buildMenu', tab: id as HoldingTab }),
    onClose: () => handlers.select(null),
    rows,
  });
}

// ── 외부 영토 ──────────────────────────────────────────────────────────────

/** 외부 영토 판: 11×11 체크 격자. 배치 칸(3×3)은 3칸 간격, 가운데가 영토 표식. */
export const BOARD_SIZE = 11;
export function slotPosition(cell: number): [number, number] {
  const cols = specs.territory.holding.cols;
  return [2 + 3 * (cell % cols), 2 + 3 * Math.floor(cell / cols)];
}

function fieldScene(tile: Tile, board: HTMLElement): HTMLElement {
  const scene = el('div', { className: 'territory-scene field-scene' }, [terrainDecor(tile), board]);
  scene.dataset.terrain = tile.terrain;
  return scene;
}

/** 판 바깥 땅색 = 그 타일의 지형색 */
function setGround(skin: Skin, view: HTMLElement, tile: Tile): void {
  const ground = skin.theme.terrain[tile.terrain as keyof typeof skin.theme.terrain];
  if (ground) view.style.setProperty('--ground', ground);
}

function addFigures(board: HTMLElement, groups: TroopGroup[], team: Team, skin: Skin): void {
  toFigures(groups, FIGURE_SLOTS.length).forEach((f, i) => {
    const [col, row] = FIGURE_SLOTS[i];
    board.append(placeAt(figureNode(f, team, soldierNameOf(f.soldierId), unitSpriteUrlFor(skin, f.soldierId), unitSpriteScaleFor(skin, f.soldierId)), col, row));
  });
}

export function buildHoldingView(
  skin: Skin,
  state: GameState,
  index: number,
  sel: YardSelection,
  handlers: TerritoryHandlers,
  draft: { soldierId: string | null; count: number },
): HTMLElement {
  const H = specs.territory.holding;
  const tile = state.tiles[index];
  const holding = holdingAt(state, index);
  const mul = outpostSpeedMul(holding);
  const view = el('div', { className: 'territory-view holding-view' });
  view.dataset.territory = 'holding';
  view.dataset.index = String(index);
  setGround(skin, view, tile);
  const terrain = specs.map.terrain.find((x) => x.id === tile.terrain)?.name ?? tile.terrain;
  const plot = tile.plot ? specs.map.plots.find((p) => p.id === tile.plot?.kind) : null;
  view.append(
    header(
      skin,
      `${t(skin, 'holdingTitle', '영토')} (${tile.x},${tile.y})`,
      `${terrain}${plot ? ` · ${plot.name} Lv.${tile.plot?.level}` : ''} · ${t(skin, 'garrison', '주둔')} ${garrisonCount(holding)}/${garrisonCap(holding)} · ${mul > 1 ? `${nameOf(skin, 'outpost')} ×${mul}` : `${nameOf(skin, 'outpost')} 없음`}`,
      handlers,
    ),
  );
  const board = el('div', { className: 'scene-board holding-yard' });
  for (let cell = 0; cell < holdingCellCount(); cell += 1) {
    const [col, row] = slotPosition(cell);
    if (cell === H.coreCell) {
      board.append(
        placeAt(
          sceneCell(t(skin, 'garrison', '주둔'), `${garrisonCount(holding)}${t(skin, 'unitsShort', '기')}`, () => handlers.select({ kind: 'core' }), {
            cls: 'yard-core built',
            selected: sel === null || sel.kind === 'core',
            dataset: { cell: String(cell), core: '1' },
            art: SCENE_SPRITES.watchtower,
            hp: true,
          }),
          col,
          row,
        ),
      );
      continue;
    }
    const b = holdingBuildingAt(holding, cell);
    if (!b) {
      // 빈 터: 누를 수 없다. 건물은 건설 팝업에서 고르면 자기 자리에 선다.
      const lot = el('div', { className: 'yard-lot' });
      lot.dataset.cell = String(cell);
      board.append(placeAt(lot, col, row));
      continue;
    }
    const left = minutesLeft(state, b.buildEndsAt);
    board.append(
      placeAt(
        sceneCell(nameOf(skin, b.id), levelStatus(skin, b.level, left, b.buildEndsAt !== null), () => handlers.select({ kind: 'building', id: b.id }), {
          cls: `yard-building${b.level > 0 ? ' built' : ''}${b.buildEndsAt ? ' building' : ''}`,
          selected: sel?.kind === 'building' && sel.id === b.id,
          dataset: { building: b.id, cell: String(cell) },
          art: buildingArt(b.id),
          badge: b.level > 0 ? String(b.level) : '',
          ...(b.buildEndsAt ? { timerPct: 100 - (left / Math.max(1, H.buildMinutesBase + H.buildMinutesPerLevel * (b.level + 1))) * 100 } : {}),
        }),
        col,
        row,
      ),
    );
  }
  addFigures(board, holding?.garrison ?? [], 'ally', skin);
  view.append(fieldScene(tile, board));
  view.append(holdingSheet(skin, state, index, sel, handlers, draft));
  view.append(actionBar(skin, handlers, false, 'facility'));
  if (sel?.kind === 'buildMenu') view.append(holdingBuildPopup(skin, state, index, sel.tab as HoldingTab, handlers));
  return view;
}

// ── 미점령 영지(정찰) ─────────────────────────────────────────────────────

/** 남의 땅·무주지에 진입: 같은 판 위에 수비군(적군)·야수·구조물을 보여 주고, 점령 버튼을 단다. */
export function buildScoutView(skin: Skin, state: GameState, index: number, handlers: TerritoryHandlers): HTMLElement {
  const tile = state.tiles[index];
  const info = tileInfo(skin, state, index);
  const view = el('div', { className: 'territory-view scout-view' });
  view.dataset.territory = 'scout';
  view.dataset.index = String(index);
  setGround(skin, view, tile);
  const owner = tile.owner ? state.factions.find((f) => f.id === tile.owner) : null;
  view.append(header(skin, info?.title ?? t(skin, 'unowned', '무주지'), `${info?.coords ?? ''} · ${tileLevelLabel(tileLevel(state, index))} · ${owner ? owner.name : t(skin, 'unowned', '무주지')}`, handlers));

  const board = el('div', { className: 'scene-board scout-board' });
  const side = defenderSide(state, tile, soldierNameOf);
  const center = Math.floor(BOARD_SIZE / 2);
  const coreArt: PixelArt | null = tile.beast
    ? FIELD_SPRITES.beast
    : tile.structure === 'ruin'
      ? FIELD_SPRITES.ruin
      : tile.structure === 'fortress'
        ? FIELD_SPRITES.fortress
        : tile.structure
          ? SCENE_SPRITES.watchtower
          : owner
            ? SCENE_SPRITES.campEnemy
            : null;
  const beastUrl = tile.beast ? monsterSpriteUrl(skin, tile.beast.name) : null;
  if (coreArt) {
    const core = el('div', { className: `scene-core${tile.beast ? ' beast' : ''}` });
    const art = sprite(coreArt, 'cell-sprite');
    core.append(hpBar(1), art);
    // 몹 그림이 있으면(멧돼지·곰·산적 두목) 픽셀 그림 위에 덮는다. 실패하면 픽셀 그림이 남는다.
    if (beastUrl) core.append(spriteImage(beastUrl, 'cell-sprite cell-sprite-png', art, unitSpriteScaleFor(skin, `beast:${tile.beast?.name ?? ''}`)));
    if (tile.beast) core.append(span(String(tile.beast.level), 'scene-count'));
    board.append(placeAt(core, center, center));
  }
  if (!tile.beast) {
    addFigures(
      board,
      side.squads.map((q) => ({ soldierId: q.id.replace(/^garrison:/, ''), level: q.level, count: q.count })),
      'enemy',
      skin,
    );
  }
  view.append(fieldScene(tile, board));

  // 아래 시트: 수비군 요약 + 점령(출정) 버튼
  const sheet = el('div', { className: 'yard-sheet scout' });
  sheet.dataset.sheet = 'scout';
  const total = side.squads.reduce((s, q) => s + q.count, 0);
  sheet.append(
    el('div', { className: 'sheet-head' }, [
      span(tile.beast ? '獸' : owner ? '敵' : '野', 'sheet-glyph'),
      span(tile.beast ? t(skin, 'beastHere', '야수') : t(skin, 'defenders', '수비군'), 'sheet-name'),
      span(`${total}${t(skin, 'unitsShort', '기')} · ${t(skin, 'tileDefense', '수비')} ${Math.round(side.defense * 100)}%`, 'sheet-lv'),
    ]),
  );
  sheet.append(
    side.squads.length > 0
      ? el('div', { className: 'garrison-list' }, side.squads.map((q) => span(`${q.name} Lv.${q.level} × ${q.count}`, 'garrison-stack enemy')))
      : span(t(skin, 'noDefenders', '지키는 병력이 없습니다.'), 'sheet-note'),
  );
  const row = el('div', { className: 'sheet-row scout-actions' });
  for (const a of info?.actions ?? []) {
    if (a.id === 'enter' || a.id === 'build-ruin') continue;
    const btn = button(a.label, () => handlers.tileAction(a.id, index), {
      class: `sheet-action${a.primary ? ' primary' : ''}`,
      disabled: !!a.disabled,
      dataset: { action: a.id },
    });
    row.append(btn, span(a.disabled ? (a.reason ?? '') : (a.detail ?? ''), a.disabled ? 'sheet-reason' : 'sheet-cost'));
  }
  if (row.childElementCount > 0) sheet.append(row);
  view.append(sheet);
  view.append(actionBar(skin, handlers, false));
  return view;
}

/** 행군 예상: `도착 2:25 (초소 ×4 · 기본 9:40)` */
export function etaText(plan: RoutePlan | null): string {
  if (!plan || !plan.ok) return '';
  const base = `${plan.tiles}칸 · ${plan.secondsPerTile}초/칸 · 도착 ${fmtDuration(plan.seconds)}`;
  return plan.speedMul > 1 ? `${base} (초소 ×${plan.speedMul} · 기본 ${fmtDuration(plan.baseSeconds)})` : base;
}

function holdingSheet(
  skin: Skin,
  state: GameState,
  index: number,
  sel: YardSelection,
  handlers: TerritoryHandlers,
  draft: { soldierId: string | null; count: number },
): HTMLElement {
  const holding = holdingAt(state, index);
  if (sel?.kind === 'building') {
    const def = holdingBuildingDef(sel.id);
    const b = holding?.buildings.find((x) => x.id === sel.id);
    const sheet = el('div', { className: 'yard-sheet' });
    sheet.dataset.sheet = sel.id;
    sheet.append(
      el('div', { className: 'sheet-head' }, [span(BUILDING_GLYPHS[sel.id] ?? '宅', 'sheet-glyph'), span(nameOf(skin, sel.id), 'sheet-name'), span(`Lv.${b?.level ?? 0}/${def?.maxLevel ?? 0}`, 'sheet-lv')]),
      span(def?.effect ?? '', 'sheet-effect'),
    );
    if (b?.buildEndsAt) {
      sheet.append(span(`${t(skin, 'buildingNow', '건설 중')} · ${minutesLeft(state, b.buildEndsAt)}${t(skin, 'minutesShort', '분')} 남음`, 'sheet-note'));
      return sheet;
    }
    const check = canBuildHolding(state, index, sel.id);
    const btn = button(`${t(skin, 'upgrade', '업그레이드')} Lv.${check.targetLevel}`, () => handlers.holdingBuild(index, sel.id), {
      class: 'sheet-action primary',
      disabled: !check.ok,
      dataset: { action: `hbuild:${sel.id}` },
    });
    sheet.append(el('div', { className: 'sheet-row' }, [btn, span(check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''), check.ok ? 'sheet-cost' : 'sheet-reason')]));
    return sheet;
  }
  // 가운데(영토 표식): 주둔 부대 배치
  const sheet = el('div', { className: 'yard-sheet garrison' });
  sheet.dataset.sheet = 'garrison';
  const incoming = incomingTroops(state, index);
  sheet.append(
    el('div', { className: 'sheet-head' }, [
      span('旗', 'sheet-glyph'),
      span(t(skin, 'garrisonTroops', '수비 부대'), 'sheet-name'),
      span(`${garrisonCount(holding)}/${garrisonCap(holding)}${incoming > 0 ? ` · 오는 중 ${incoming}` : ''}`, 'sheet-lv'),
    ]),
  );
  const stacks = holding?.garrison ?? [];
  sheet.append(
    stacks.length > 0
      ? el('div', { className: 'garrison-list' }, stacks.map((s) => span(`${soldierNameOf(s.soldierId)} Lv.${s.level} × ${s.count}`, 'garrison-stack')))
      : span(t(skin, 'noGarrison', '주둔 병력이 없습니다. 징집한 대기 병력을 보내 지키게 하세요.'), 'sheet-note'),
  );
  const reserve = state.reserve.filter((s) => s.count > 0);
  if (reserve.length > 0) {
    const soldierId = draft.soldierId && reserve.some((s) => s.soldierId === draft.soldierId) ? draft.soldierId : reserve[0].soldierId;
    const squad = reserve.find((s) => s.soldierId === soldierId)!;
    // 기본 수량: 대기 병력과 남은 주둔 자리 중 작은 쪽
    const room = Math.max(1, garrisonCap(holding) - garrisonCount(holding) - incoming);
    const count = Math.max(1, Math.min(squad.count, draft.count || Math.min(squad.count, room)));
    const check = canTransfer(state, index, soldierId, count);
    const form = el('div', { className: 'transfer-form' });
    const pick = el('select', { className: 'transfer-soldier' });
    for (const s of reserve) {
      const opt = el('option', { value: s.soldierId, textContent: `${soldierNameOf(s.soldierId)} (${s.count})` });
      if (s.soldierId === soldierId) opt.selected = true;
      pick.append(opt);
    }
    const input = el('input', { className: 'transfer-count', type: 'number', min: '1', max: String(squad.count), value: String(count) });
    const eta = span(check.ok ? etaText(check.plan) : (check.reason ?? ''), check.ok ? 'transfer-eta' : 'transfer-eta reason');
    const send = button(t(skin, 'sendTroops', '보내기'), () => handlers.transfer(index, pick.value, Number(input.value) || 0), {
      class: 'sheet-action primary',
      dataset: { action: 'transfer' },
    });
    const refresh = () => {
      const s = reserve.find((x) => x.soldierId === pick.value);
      if (!s) return;
      input.max = String(s.count);
      draft.soldierId = pick.value;
      draft.count = Number(input.value) || 0;
      const c = canTransfer(state, index, pick.value, draft.count);
      eta.textContent = c.ok ? etaText(c.plan) : (c.reason ?? '');
      eta.className = c.ok ? 'transfer-eta' : 'transfer-eta reason';
      send.disabled = !c.ok;
    };
    send.disabled = !check.ok;
    pick.addEventListener('change', refresh);
    input.addEventListener('input', refresh);
    form.append(el('div', { className: 'transfer-row' }, [pick, input, send]), eta);
    sheet.append(form);
  } else {
    sheet.append(span(t(skin, 'noReserve', '보낼 대기 병력이 없습니다(병영에서 징집).'), 'sheet-note'));
  }
  if (stacks.length > 0) {
    const recall = canRecall(state, index);
    sheet.append(
      el('div', { className: 'sheet-row' }, [
        button(t(skin, 'recallTroops', '본성으로 소환'), () => handlers.recall(index), { class: 'sheet-action', disabled: !recall.ok, dataset: { action: 'recall' } }),
        span(recall.ok ? etaText(recall.plan) : (recall.reason ?? ''), 'sheet-cost'),
      ]),
    );
  }
  return sheet;
}
