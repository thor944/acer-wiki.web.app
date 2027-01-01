/**
 * v2 외부 영토(초소·성주성) 안 화면 모델. 규칙은 `core/territory.ts`·`core/combat.ts` 에서 읽는다(화면 전용 계산만).
 */
import { nowMinutes } from '../core/economy';
import { specs } from '../spec';
import { playerDefenseBonus } from '../core/combat';
import { soldierNameOf } from '../core/management';
import { canRecall, canTransfer, fmtDuration } from '../core/march';
import { costLines } from '../core/recruit-view';
import {
  resourceBuildingForPlot,
  canBuildHolding,
  garrisonCap,
  garrisonCount,
  holdingAt,
  holdingBuildingDef,
  holdingCellOf,
  holdingLevel,
  incomingTroops,
  isLordCastle,
  outpostCount,
  outpostLimit,
  outpostSpeedMul,
} from '../core/territory';
import type { GameState } from '../core/types';
import { t, type Skin } from '../skins';
import { clock3, type BuildListCard } from './interior-model';

export interface HoldingCellModel {
  cell: number;
  col: number;
  row: number;
  /** bld = 지었거나 짓는 중, lot = 지을 수 있는 빈 자리, empty = 자리 없음 */
  kind: 'bld' | 'lot' | 'empty';
  id: string | null;
  name: string;
  level: number;
  /** 짓는 중이면 남은 시간(h:mm:ss) */
  timer: string | null;
}

export interface HoldingSceneModel {
  index: number;
  cols: number;
  rows: number;
  /** `초소 Lv.3` · `성주성` · `외부 영토` */
  title: string;
  coords: string;
  /** 가운데 칸: 초소·성주성(없으면 none) */
  core: { cell: number; kind: 'none' | 'outpost' | 'castle'; level: number; timer: string | null; name: string };
  cells: HoldingCellModel[];
  info: { label: string; value: string }[];
  camp: { soldierId: string; level: number }[];
}

function holdingName(skin: Skin, id: string): string {
  const def = holdingBuildingDef(id);
  return t(skin, `hbld:${id}`, def?.name ?? id);
}

function timerOf(state: GameState, endsAt: number | null): string | null {
  return endsAt === null ? null : clock3(Math.max(0, endsAt - nowMinutes(state)) * 60);
}

export function holdingSceneModel(skin: Skin, state: GameState, index: number): HoldingSceneModel {
  const H = specs.territory.holding;
  const O = specs.territory.outpost;
  const tile = state.tiles[index];
  const holding = holdingAt(state, index);
  const outpost = holding?.buildings.find((b) => b.id === 'outpost') ?? null;
  const level = outpost?.level ?? 0;
  const castle = isLordCastle(holding);
  const castleName = t(skin, 'lordCastle', O.lordCastle.name);
  const outpostName = holdingName(skin, 'outpost');
  const core = {
    cell: H.coreCell,
    kind: castle ? ('castle' as const) : level > 0 || outpost?.buildEndsAt != null ? ('outpost' as const) : ('none' as const),
    level,
    timer: timerOf(state, outpost?.buildEndsAt ?? null),
    name: castle ? castleName : outpostName,
  };
  const byCell = new Map<number, string>();
  // 자원 건물은 초소와 별개로 종류가 맞는 자원지 칸에만 선다(그 밖의 자원 건물 자리는 비운다).
  const plotBuilding = resourceBuildingForPlot(tile?.plot?.kind);
  for (const def of H.buildings) {
    if (def.id === 'outpost') continue;
    if (def.resource && def.id !== plotBuilding) continue;
    const cell = holdingCellOf(def.id);
    if (cell !== null) byCell.set(cell, def.id);
  }
  const cells: HoldingCellModel[] = [];
  for (let cell = 0; cell < H.cols * H.rows; cell += 1) {
    if (cell === H.coreCell) continue;
    const col = cell % H.cols;
    const row = Math.floor(cell / H.cols);
    const id = byCell.get(cell) ?? null;
    const b = id ? holding?.buildings.find((x) => x.id === id) : undefined;
    if (!id) cells.push({ cell, col, row, kind: 'empty', id: null, name: '', level: 0, timer: null });
    else if (b) cells.push({ cell, col, row, kind: 'bld', id, name: holdingName(skin, id), level: b.level, timer: timerOf(state, b.buildEndsAt) });
    else cells.push({ cell, col, row, kind: 'lot', id, name: holdingName(skin, id), level: 0, timer: null });
  }
  const mul = outpostSpeedMul(holding);
  const info = [
    { label: t(skin, 'holdingDefense', '수비 피해 감소'), value: `${Math.round(playerDefenseBonus(state, tile) * 100)}%` },
    { label: t(skin, 'garrison', '주둔'), value: `${garrisonCount(holding)}/${garrisonCap(holding)}` },
    { label: t(skin, 'marchBoost', '행군 가속'), value: mul > 1 ? `×${mul}` : '-' },
    { label: outpostName, value: `${outpostCount(state)}/${outpostLimit(state)}` },
  ];
  const camp = (holding?.garrison ?? []).filter((s) => s.count > 0).slice(0, 6).map((s) => ({ soldierId: s.soldierId, level: s.level }));
  return {
    index,
    cols: H.cols,
    rows: H.rows,
    title: castle ? castleName : level > 0 ? `${outpostName} Lv.${level}` : t(skin, 'holdingTitle', '외부 영토'),
    coords: `(${tile.x},${tile.y})`,
    core,
    cells,
    info,
    camp,
  };
}

/** 이 영토에서 지을 수 있는 건물 카드(건물 목록 창 모양). 초소는 Lv.5 에서 성주성이 된다고 적는다. */
export function holdingBuildListModel(skin: Skin, state: GameState, index: number): BuildListCard[] {
  const holding = holdingAt(state, index);
  const castleAt = specs.territory.outpost.lordCastle.level;
  const plotBuilding = resourceBuildingForPlot(state.tiles[index]?.plot?.kind);
  return specs.territory.holding.buildings.filter((def) => !def.resource || def.id === plotBuilding).map((def) => {
    const check = canBuildHolding(state, index, def.id);
    const level = holdingLevel(holding, def.id);
    let description = def.effect;
    if (def.id === 'outpost') {
      const next = level + 1;
      description =
        next === castleAt
          ? `${t(skin, 'lordCastleNext', `Lv.${castleAt} 에서 ${specs.territory.outpost.lordCastle.name}으로 승격`)} · ${def.effect}`
          : def.effect;
    }
    return {
      id: def.id,
      name: `${holdingName(skin, def.id)}${level > 0 ? ` Lv.${level}` : ''}`,
      description,
      costs: costLines(state, check.cost),
      time: clock3(check.minutes * 60),
      ok: check.ok,
      reason: check.reason,
      here: false,
    };
  });
}

export interface GarrisonSendRow {
  soldierId: string;
  name: string;
  level: number;
  /** 대기 병력 수 */
  have: number;
  /** 한 번에 보낼 수(대기 병력과 남은 주둔 자리 중 작은 쪽) */
  send: number;
  ok: boolean;
  /** 보낼 수 있으면 도착 시간, 아니면 막힌 이유 */
  note: string;
}

export interface GarrisonModel {
  index: number;
  title: string;
  count: number;
  cap: number;
  incoming: number;
  stacks: { soldierId: string; name: string; level: number; count: number }[];
  reserve: GarrisonSendRow[];
  recall: { ok: boolean; note: string } | null;
}

/** 주둔 창: 지금 주둔군, 군영 대기 병력 보내기, 본성으로 소환. 규칙은 `core/march.ts`(canTransfer·canRecall). */
export function holdingGarrisonModel(skin: Skin, state: GameState, index: number): GarrisonModel {
  const holding = holdingAt(state, index);
  const count = garrisonCount(holding);
  const cap = garrisonCap(holding);
  const incoming = incomingTroops(state, index);
  const room = Math.max(0, cap - count - incoming);
  const reserve = state.reserve
    .filter((s) => s.count > 0)
    .map((s) => {
      const send = Math.max(1, Math.min(s.count, room));
      const check = canTransfer(state, index, s.soldierId, send);
      return {
        soldierId: s.soldierId,
        name: soldierNameOf(s.soldierId),
        level: s.level,
        have: s.count,
        send,
        ok: check.ok,
        note: check.ok && check.plan ? `${t(skin, 'arrive', '도착')} ${fmtDuration(check.plan.seconds)}` : (check.reason ?? ''),
      };
    });
  const stacks = (holding?.garrison ?? []).filter((s) => s.count > 0).map((s) => ({ soldierId: s.soldierId, name: soldierNameOf(s.soldierId), level: s.level, count: s.count }));
  let recall: GarrisonModel['recall'] = null;
  if (stacks.length > 0) {
    const check = canRecall(state, index);
    recall = { ok: check.ok, note: check.ok && check.plan ? `${t(skin, 'arrive', '도착')} ${fmtDuration(check.plan.seconds)}` : (check.reason ?? '') };
  }
  return { index, title: t(skin, 'garrisonTroops', '주둔 부대'), count, cap, incoming, stacks, reserve, recall };
}
