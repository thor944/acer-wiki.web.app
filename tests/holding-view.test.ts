// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { holdingBuildListModel, holdingSceneModel } from '../src/ui-v2/holding-model';
import { buildHoldingScene } from '../src/ui-v2/holding-view';
import { buildBuildListWindow } from '../src/ui-v2/building-window';
import { outpostLevels } from '../src/ui-v2/world-renderer';

function withHolding(level: number): { state: GameState; index: number } {
  const state = createGame('normal', 515);
  chooseStart(state, state.startCandidates[0]);
  Object.assign(state.resources, { food: 1e6, wood: 1e6, stone: 1e6, iron: 1e6, coin: 1e6 });
  const cap = state.factions.find((f) => f.id === state.playerId)!.capital!;
  const tile = state.tiles.find((t) => t.index !== cap && t.terrain === 'plain' && !t.structure && !t.beast && t.owner === null)!;
  tile.owner = state.playerId;
  state.holdings.push({ index: tile.index, garrison: [], buildings: level ? [{ id: 'outpost', cell: 4, level, buildEndsAt: null }] : [] });
  return { state, index: tile.index };
}

describe('v2 외부 영토(초소·성주성) 화면', () => {
  const skin = getSkin('korea');

  it('초소 Lv.2 는 초소, Lv.5 는 성주성으로 보인다', () => {
    const a = withHolding(2);
    const m = holdingSceneModel(skin, a.state, a.index);
    expect(m.core.kind).toBe('outpost');
    expect(m.title).toContain('초소');
    const b = withHolding(5);
    const c = holdingSceneModel(skin, b.state, b.index);
    expect(c.core.kind).toBe('castle');
    expect(c.title).toContain('성주성');
    expect(c.info.map((r) => r.label)).toContain('주둔');
  });

  it('장면을 누르면 영토 건물 창을 연다', () => {
    const { state, index } = withHolding(1);
    const opened: number[] = [];
    const scene = buildHoldingScene(skin, holdingSceneModel(skin, state, index), { open: (i) => opened.push(i) });
    expect(scene.dataset.core).toBe('outpost');
    scene.querySelector<HTMLElement>('.v2-holding-core')!.click();
    expect(opened).toEqual([index]);
  });

  it('건물 창은 hbuild 행동과 업그레이드 문구를 쓴다', () => {
    const { state, index } = withHolding(4);
    const cards = holdingBuildListModel(skin, state, index);
    expect(cards[0].id).toBe('outpost');
    const acts: string[] = [];
    const win = buildBuildListWindow(skin, cards, { act: (a: string) => acts.push(a), close: () => {} } as never, {
      title: '영토 건물',
      action: (id) => `hbuild:${index}:${id}`,
      goLabel: () => '업그레이드',
    });
    expect(win.textContent).toContain('영토 건물');
    expect(win.textContent).toContain('업그레이드');
  });

  it('월드맵은 내 초소 레벨만 모은다', () => {
    const { state, index } = withHolding(5);
    expect(outpostLevels(state).get(index)).toBe(5);
    state.tiles[index].owner = null;
    expect(outpostLevels(state).size).toBe(0);
  });
});
