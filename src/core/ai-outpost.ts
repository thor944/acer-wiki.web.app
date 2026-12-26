/**
 * AI 세력 초소·성주성. 플레이어와 같은 규칙(territory.json outpost: limit · 비용 · 시간 · Lv.5 성주성)으로 짓는다.
 *
 * - AI 는 목재·석재가 없어서, 영지 칸마다 자재(목재+석재 합)를 모아 비용 합만큼 쓴다(outpost.ai.materialsPerHourPerTile).
 *   플레이어 건설처럼 실제 게임 시간으로 모으고 짓는다(대전 속도 배율 없음).
 * - 한 번에 한 곳만 짓는다. 초소 수 목표 = min(limit, 영지 칸 수 / tilesPerOutpost). 목표보다 적으면 새로 짓고,
 *   다 채웠으면 가장 낮은 초소부터 Lv.5(성주성)까지 올린다.
 * - 새 초소 자리: 거점·다른 초소와 체비쇼프 minSpacing 칸 이상 떨어진 통행 가능한 내 땅. 다른 세력과 맞닿은 칸을 먼저 고른다.
 * - 땅을 잃으면 초소·성주성도 사라진다. 수비 보정은 `aiOutpostDefense`(combat.defenderSide 가 쓴다).
 */
import { specs } from '../spec';
import { neighbors } from './mapgen';
import { aiOutpostBuildMinutes, holdingBuildCostRaw, lordCastleLevel } from './territory';
import { territoryCount } from './management';
import { ownedTilesOf } from './owner-index';
import type { AiOutpost, Faction, GameState } from './types';

const O = () => specs.territory.outpost;

/** 새 초소 자리를 못 찾았을 때의 영지 칸 수(같으면 다시 찾지 않는다). */
const noSiteAt = new WeakMap<Faction, number>();

function outpostDef() {
  return specs.territory.holding.buildings.find((b) => b.id === 'outpost');
}

function maxLevel(): number {
  return outpostDef()?.maxLevel ?? lordCastleLevel();
}

/** Lv.target 로 올리는 자재 비용(목재+석재 합). */
export function aiOutpostCost(targetLevel: number): number {
  // AI 자재(materials)는 AI 내부 경제라 경제 배율 전 비용으로 센다.
  const cost = holdingBuildCostRaw('outpost', targetLevel);
  return Object.values(cost).reduce((a, b) => a + (b ?? 0), 0);
}

export function aiOutposts(faction: Faction): AiOutpost[] {
  return faction.outposts ?? [];
}

/** 이 칸의 AI 초소(완공 레벨 1 이상만). */
export function aiOutpostAt(state: GameState, index: number): { faction: Faction; outpost: AiOutpost } | null {
  const tile = state.tiles[index];
  if (!tile?.owner) return null;
  const faction = state.factions.find((f) => f.id === tile.owner && f.kind === 'ai');
  const outpost = faction?.outposts?.find((o) => o.index === index && o.level > 0);
  return faction && outpost ? { faction, outpost } : null;
}

/** AI 초소 수비 피해 감소: 레벨 × defensePerLevel, 성주성이면 +defenseBonus (플레이어 초소와 같다, 봉수대 없음). */
export function aiOutpostDefense(state: GameState, index: number): number {
  const found = aiOutpostAt(state, index);
  if (!found) return 0;
  const level = found.outpost.level;
  const castle = level >= lordCastleLevel() ? O().lordCastle.defenseBonus : 0;
  return (outpostDef()?.defensePerLevel ?? 0) * level + castle;
}

function chebyshev(state: GameState, a: number, b: number): number {
  const ta = state.tiles[a];
  const tb = state.tiles[b];
  return Math.max(Math.abs(ta.x - tb.x), Math.abs(ta.y - tb.y));
}

function passable(state: GameState, index: number): boolean {
  const tile = state.tiles[index];
  return !!specs.map.terrain.find((t) => t.id === tile.terrain)?.passable;
}

/** 새 초소 자리. 없으면 null. */
export function pickAiOutpostSite(state: GameState, faction: Faction): number | null {
  const spacing = O().ai?.minSpacing ?? 5;
  const width = state.mapSpec.grid.mvpWidth;
  const height = state.mapSpec.grid.mvpHeight;
  const anchors = [faction.capital, ...aiOutposts(faction).map((o) => o.index)];
  let best: { index: number; score: number } | null = null;
  for (const tile of ownedTilesOf(state, faction.id)) {
    if (tile.index === faction.capital || !passable(state, tile.index)) continue;
    if (anchors.some((a) => chebyshev(state, a, tile.index) < spacing)) continue;
    const border = neighbors(tile.index, width, height).some((nb) => {
      const owner = state.tiles[nb].owner;
      return owner !== null && owner !== faction.id;
    });
    // 맞닿은 칸 우선, 같으면 거점에서 먼 칸, 같으면 작은 번호
    const score = (border ? 1000 : 0) + chebyshev(state, faction.capital, tile.index);
    if (!best || score > best.score || (score === best.score && tile.index < best.index)) best = { index: tile.index, score };
  }
  return best?.index ?? null;
}

/** 초소 수 목표. */
export function aiOutpostTarget(state: GameState, faction: Faction): number {
  const per = O().ai?.tilesPerOutpost ?? 6;
  return Math.min(O().limit, Math.floor(territoryCount(state, faction.id) / per));
}

/**
 * 시간 경과 1회분. `aiTick` 이 성장·확장 뒤에 부른다(tileCount: 미리 센 영지 칸 수, 없으면 센다).
 * 잃은 땅의 초소 정리 → 완공 → 자재 수입 → (짓는 중이 아니면) 새로 짓거나 올리기.
 */
export function aiOutpostTick(state: GameState, faction: Faction, minutes: number, tileCount?: number): void {
  const rule = O().ai;
  if (!rule || faction.kind !== 'ai') return;
  if (faction.capital < 0 || state.tiles[faction.capital]?.owner !== faction.id) {
    faction.outposts = [];
    return;
  }
  const list = (faction.outposts ?? []).filter((o) => state.tiles[o.index]?.owner === faction.id && o.index !== faction.capital);
  for (const o of list) {
    if (o.buildEndsAt === null || o.buildEndsAt > state.clockMinutes) continue;
    o.level = Math.min(maxLevel(), o.level + 1);
    o.buildEndsAt = null;
    if (o.level === lordCastleLevel()) {
      const tile = state.tiles[o.index];
      state.log.push({ at: state.clockMinutes, text: `${faction.name}이(가) (${tile.x},${tile.y})에 ${O().lordCastle.name}을 세웠습니다.`, kind: 'invasion' });
    }
  }
  faction.outposts = list;
  const tiles = tileCount ?? territoryCount(state, faction.id);
  faction.materials = (faction.materials ?? 0) + rule.materialsPerHourPerTile * tiles * (Math.max(0, minutes) / 60);
  if (list.some((o) => o.buildEndsAt !== null)) return;
  if (tiles < (rule.tilesPerOutpost ?? 6) && list.length === 0) return;

  // 목표보다 적고 자리가 있으면 새로 짓는다(자리가 없으면 있는 초소를 올린다).
  // 자리 찾기는 칸을 다 훑으므로 자재가 모였을 때만 한다.
  const newCost = aiOutpostCost(1);
  const wantNew = list.length < Math.min(O().limit, Math.floor(tiles / (rule.tilesPerOutpost || 6)));
  // 자리가 없었으면 영지 칸 수가 바뀔 때까지 다시 찾지 않는다(세이브에 남기지 않는 캐시).
  const noSite = wantNew && noSiteAt.get(faction) === tiles;
  if (wantNew && !noSite && faction.materials < newCost) return;
  const site = wantNew && !noSite ? pickAiOutpostSite(state, faction) : null;
  if (wantNew && site === null) noSiteAt.set(faction, tiles);
  if (site !== null) {
    faction.materials -= newCost;
    list.push({ index: site, level: 0, buildEndsAt: state.clockMinutes + aiOutpostBuildMinutes(1) });
    return;
  }
  const next = [...list].filter((o) => o.level < maxLevel()).sort((a, b) => a.level - b.level || a.index - b.index)[0];
  if (!next) return;
  const cost = aiOutpostCost(next.level + 1);
  if (faction.materials < cost) return;
  faction.materials -= cost;
  next.buildEndsAt = state.clockMinutes + aiOutpostBuildMinutes(next.level + 1);
}
