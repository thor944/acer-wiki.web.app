import type { GameState, Tile } from './types';

/**
 * AI 턴 동안만 쓰는 '세력 → 영지 칸' 색인(5단계 선행 최적화).
 * AI 함수들이 세력마다 지도 전체(state.tiles)를 훑던 것을 이 색인으로 바꿔, 턴 비용이 칸 수가 아니라 영지 수에 비례하게 한다.
 * - aiTick 처음에 begin, 끝에 end. 그 밖(색인이 없을 때)에는 null 을 돌려주고 호출자가 예전처럼 전체를 훑는다.
 * - AI 턴 안에서 주인을 바꾸는 곳은 noteOwnerChange(한 칸) 또는 invalidateOwnerIndex(여러 칸·바깥 함수)를 부른다.
 * - 칸 순서는 결과에 영향이 없다(쓰는 곳이 모두 정렬하거나 칸 번호로 동점을 가린다).
 */
let active: { tiles: readonly Tile[]; map: Map<string, number[]> | null } | null = null;

export function beginOwnerIndex(state: GameState): void {
  active = { tiles: state.tiles, map: null };
}

export function endOwnerIndex(): void {
  active = null;
}

export function invalidateOwnerIndex(): void {
  if (active) active.map = null;
}

function build(tiles: readonly Tile[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const t of tiles) {
    if (!t.owner) continue;
    const list = map.get(t.owner);
    if (list) list.push(t.index);
    else map.set(t.owner, [t.index]);
  }
  return map;
}

/** 그 세력의 영지 칸 번호(색인이 켜져 있을 때만, 아니면 null). 돌려받은 배열은 고치지 않는다. */
export function ownedIndexes(state: GameState, owner: string): readonly number[] | null {
  if (!active || active.tiles !== state.tiles) return null;
  if (!active.map) active.map = build(active.tiles);
  return active.map.get(owner) ?? [];
}

/** 그 세력의 영지 칸(색인이 있으면 색인, 없으면 전체를 훑는다). */
export function ownedTilesOf(state: GameState, owner: string): Tile[] {
  const list = ownedIndexes(state, owner);
  return list ? list.map((i) => state.tiles[i]) : state.tiles.filter((t) => t.owner === owner);
}

/** 한 칸의 주인이 바뀌었다(색인이 켜져 있으면 고친다). */
export function noteOwnerChange(index: number, from: string | null, to: string | null): void {
  if (!active?.map) return;
  if (from) {
    const list = active.map.get(from);
    const k = list ? list.indexOf(index) : -1;
    if (list && k >= 0) list.splice(k, 1);
  }
  if (to) {
    const list = active.map.get(to);
    if (list) list.push(index);
    else active.map.set(to, [index]);
  }
}
