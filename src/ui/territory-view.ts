import { specs } from '../spec';
import type { BuildingDef } from '../spec/types';
import { activeBuilds, buildingDef, buildingLevel, canBuild, soldierNameOf } from '../core/management';
import {
  canBuildHolding,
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
  outpostCount,
  outpostLimit,
  outpostSpeedMul,
  placeableBuildings,
} from '../core/territory';
import { canRecall, canTransfer, fmtDuration, type RoutePlan } from '../core/march';
import type { GameState } from '../core/types';
import { buildingName, t, type Skin } from '../skins';
import { button, el, span } from './dom';
import { costText } from './panels';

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
export type YardSelection = { kind: 'cell'; cell: number } | { kind: 'building'; id: string } | { kind: 'core' } | null;

export interface TerritoryHandlers {
  back: () => void;
  select: (sel: YardSelection) => void;
  /** 본성: 빈 칸에 배치 후 건설, 또는 있는 건물 업그레이드(cell 없음) */
  build: (id: string, cell?: number) => void;
  /** 외부 영토 건설·업그레이드 */
  holdingBuild: (index: number, id: string, cell?: number) => void;
  transfer: (index: number, soldierId: string, count: number) => void;
  recall: (index: number) => void;
  openPanel: (id: 'building' | 'army', tab?: string) => void;
}

function minutesLeft(state: GameState, endsAt: number | null): number {
  return endsAt === null ? 0 : Math.max(0, Math.ceil(endsAt - state.clockMinutes));
}

function header(skin: Skin, title: string, sub: string, handlers: TerritoryHandlers): HTMLElement {
  const back = button('', () => handlers.back(), { class: 'territory-back', aria: { 'aria-label': '필드로 돌아가기' }, dataset: { action: 'territory-back' } });
  back.append(span('◀', 'back-arrow'), span(t(skin, 'fieldMode', '필드'), 'back-label'));
  return el('header', { className: 'territory-head' }, [back, el('div', { className: 'territory-title' }, [el('h3', { textContent: title }), span(sub, 'territory-sub')])]);
}

function cellButton(
  glyph: string,
  title: string,
  status: string,
  onClick: () => void,
  opts: { cls: string; selected: boolean; dataset: Record<string, string>; building?: boolean; timerPct?: number },
): HTMLButtonElement {
  const node = button('', onClick, {
    class: `yard-cell ${opts.cls}${opts.selected ? ' selected' : ''}`,
    dataset: opts.dataset,
    aria: { 'aria-label': `${title} ${status}`.trim() },
  });
  node.append(span(glyph, 'yard-glyph'));
  if (title) node.append(span(title, 'yard-name'));
  if (status) node.append(span(status, 'yard-lv'));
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

  const frame = el('div', { className: 'castle-frame' });
  const wallLevel = buildingLevel(state, C.wall.id);
  const wallState = state.buildings.find((b) => b.id === C.wall.id);
  const wall = button('', () => handlers.select({ kind: 'building', id: C.wall.id }), {
    class: `castle-wall${sel?.kind === 'building' && sel.id === C.wall.id ? ' selected' : ''}`,
    dataset: { building: C.wall.id },
    aria: { 'aria-label': `${nameOf(skin, C.wall.id)} Lv.${wallLevel}` },
  });
  wall.append(span(nameOf(skin, C.wall.id), 'wall-name'), span(levelStatus(skin, wallLevel, minutesLeft(state, wallState?.buildEndsAt ?? null), !!wallState?.buildEndsAt), 'wall-lv'));

  const yard = el('div', { className: 'castle-yard' });
  yard.style.gridTemplateColumns = `repeat(${C.cols}, 1fr)`;
  for (let cell = 0; cell < castleCellCount(); cell += 1) {
    if (isKeepCell(cell)) {
      if (cell !== C.keepCells[0]) continue;
      const level = buildingLevel(state, 'capital');
      const b = state.buildings.find((x) => x.id === 'capital');
      const keep = cellButton(BUILDING_GLYPHS.capital, nameOf(skin, 'capital'), levelStatus(skin, level, minutesLeft(state, b?.buildEndsAt ?? null), !!b?.buildEndsAt), () => handlers.select({ kind: 'building', id: 'capital' }), {
        cls: 'yard-keep built',
        selected: sel?.kind === 'building' && sel.id === 'capital',
        dataset: { building: 'capital', cell: String(cell) },
      });
      keep.style.gridColumn = `span ${C.keepCells.length}`;
      yard.append(keep);
      continue;
    }
    const id = castleBuildingAt(state, cell);
    if (!id) {
      yard.append(
        cellButton('+', '', '', () => handlers.select({ kind: 'cell', cell }), {
          cls: 'yard-empty',
          selected: sel?.kind === 'cell' && sel.cell === cell,
          dataset: { cell: String(cell) },
        }),
      );
      continue;
    }
    const b = state.buildings.find((x) => x.id === id);
    const level = b?.level ?? 0;
    const left = minutesLeft(state, b?.buildEndsAt ?? null);
    const total = specs.management.build.minutesBase + specs.management.build.minutesPerLevel * (level + 1);
    yard.append(
      cellButton(BUILDING_GLYPHS[id] ?? '宅', nameOf(skin, id), levelStatus(skin, level, left, !!b?.buildEndsAt), () => handlers.select({ kind: 'building', id }), {
        cls: `yard-building${level > 0 ? ' built' : ''}${b?.buildEndsAt ? ' building' : ''}`,
        selected: sel?.kind === 'building' && sel.id === id,
        dataset: { building: id, cell: String(cell) },
        ...(b?.buildEndsAt ? { timerPct: 100 - (left / Math.max(1, total)) * 100 } : {}),
      }),
    );
  }
  frame.append(yard, wall);
  view.append(frame);
  view.append(castleSheet(skin, state, sel, handlers));
  view.append(
    el('div', { className: 'territory-actions' }, [
      button(t(skin, 'armyEdit', '부대 편성'), () => handlers.openPanel('army'), { class: 'interior-army' }),
      button(t(skin, 'buildingManage', '건물 관리'), () => handlers.openPanel('building', 'building'), { class: 'interior-manage' }),
    ]),
  );
  return view;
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
  return sheet;
}

function castleSheet(skin: Skin, state: GameState, sel: YardSelection, handlers: TerritoryHandlers): HTMLElement {
  if (sel?.kind === 'building') return upgradeSheet(skin, state, sel.id, handlers);
  if (sel?.kind === 'cell') {
    const sheet = el('div', { className: 'yard-sheet pick' });
    sheet.dataset.sheet = `cell:${sel.cell}`;
    sheet.append(el('div', { className: 'sheet-head' }, [span('+', 'sheet-glyph'), span(t(skin, 'emptyLot', '빈 터'), 'sheet-name'), span(t(skin, 'pickBuilding', '세울 건물을 고르세요'), 'sheet-lv')]));
    const list = el('div', { className: 'sheet-list' });
    for (const id of placeableBuildings(state)) {
      const check = canBuild(state, id);
      const row = button('', () => handlers.build(id, sel.cell), {
        class: `sheet-pick${check.ok ? '' : ' locked'}`,
        disabled: !check.ok,
        dataset: { action: `place:${id}` },
      });
      row.append(
        span(BUILDING_GLYPHS[id] ?? '宅', 'pick-glyph'),
        span(nameOf(skin, id), 'pick-name'),
        span(check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''), check.ok ? 'pick-cost' : 'pick-reason'),
      );
      list.append(row);
    }
    if (list.childElementCount === 0) list.append(span(t(skin, 'allPlaced', '모든 건물을 배치했습니다'), 'sheet-note'));
    sheet.append(list);
    return sheet;
  }
  const hint = el('div', { className: 'yard-sheet hint' });
  hint.append(span(t(skin, 'castleHint', '빈 칸(+)을 누르면 건물을 세우고, 건물·내성·성벽을 누르면 정보와 업그레이드가 뜹니다.'), 'sheet-note'));
  return hint;
}

// ── 외부 영토 ──────────────────────────────────────────────────────────────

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
  const frame = el('div', { className: 'holding-frame' });
  const yard = el('div', { className: 'holding-yard' });
  yard.style.gridTemplateColumns = `repeat(${H.cols}, 1fr)`;
  for (let cell = 0; cell < holdingCellCount(); cell += 1) {
    if (cell === H.coreCell) {
      yard.append(
        cellButton('旗', t(skin, 'garrison', '주둔'), `${garrisonCount(holding)}${t(skin, 'unitsShort', '기')}`, () => handlers.select({ kind: 'core' }), {
          cls: 'yard-core built',
          selected: sel === null || sel.kind === 'core',
          dataset: { cell: String(cell), core: '1' },
        }),
      );
      continue;
    }
    const b = holdingBuildingAt(holding, cell);
    if (!b) {
      yard.append(
        cellButton('+', '', '', () => handlers.select({ kind: 'cell', cell }), {
          cls: 'yard-empty',
          selected: sel?.kind === 'cell' && sel.cell === cell,
          dataset: { cell: String(cell) },
        }),
      );
      continue;
    }
    const left = minutesLeft(state, b.buildEndsAt);
    yard.append(
      cellButton(BUILDING_GLYPHS[b.id] ?? '宅', nameOf(skin, b.id), levelStatus(skin, b.level, left, b.buildEndsAt !== null), () => handlers.select({ kind: 'building', id: b.id }), {
        cls: `yard-building${b.level > 0 ? ' built' : ''}${b.buildEndsAt ? ' building' : ''}`,
        selected: sel?.kind === 'building' && sel.id === b.id,
        dataset: { building: b.id, cell: String(cell) },
        ...(b.buildEndsAt ? { timerPct: 100 - (left / Math.max(1, H.buildMinutesBase + H.buildMinutesPerLevel * (b.level + 1))) * 100 } : {}),
      }),
    );
  }
  frame.append(yard);
  view.append(frame);
  view.append(holdingSheet(skin, state, index, sel, handlers, draft));
  view.append(
    el('div', { className: 'territory-actions' }, [button(t(skin, 'armyEdit', '부대 편성'), () => handlers.openPanel('army'), { class: 'interior-army' })]),
  );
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
  if (sel?.kind === 'cell') {
    const sheet = el('div', { className: 'yard-sheet pick' });
    sheet.dataset.sheet = `cell:${sel.cell}`;
    sheet.append(
      el('div', { className: 'sheet-head' }, [
        span('+', 'sheet-glyph'),
        span(t(skin, 'emptyLot', '빈 터'), 'sheet-name'),
        span(`${nameOf(skin, 'outpost')} ${outpostCount(state)}/${outpostLimit(state)}`, 'sheet-lv'),
      ]),
    );
    const list = el('div', { className: 'sheet-list' });
    for (const def of specs.territory.holding.buildings) {
      if (holding?.buildings.some((b) => b.id === def.id)) continue;
      const check = canBuildHolding(state, index, def.id, sel.cell);
      const row = button('', () => handlers.holdingBuild(index, def.id, sel.cell), {
        class: `sheet-pick${check.ok ? '' : ' locked'}`,
        disabled: !check.ok,
        dataset: { action: `hplace:${def.id}` },
      });
      row.append(
        span(BUILDING_GLYPHS[def.id] ?? '宅', 'pick-glyph'),
        el('span', { className: 'pick-name' }, [span(nameOf(skin, def.id)), span(def.effect, 'pick-effect')]),
        span(check.ok ? `${costText(skin, check.cost)} · ${check.minutes}${t(skin, 'minutesShort', '분')}` : (check.reason ?? ''), check.ok ? 'pick-cost' : 'pick-reason'),
      );
      list.append(row);
    }
    if (list.childElementCount === 0) list.append(span(t(skin, 'allPlaced', '모든 건물을 배치했습니다'), 'sheet-note'));
    sheet.append(list);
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
