// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { capitalIndex } from '../src/core/territory';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { buildTileCard } from '../src/ui-v2/tile-card';
import { garrisonTeams, tileCardKind, tileCardModel } from '../src/ui-v2/world-model';

/** v2 타일 정보 카드: 칸 종류별 버튼 분기와 정보 박스. */

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army[0].count = 12;
  return state;
}

function near(state: GameState, pred: (i: number) => boolean): number {
  const cap = state.tiles[capitalIndex(state)];
  let best = -1;
  let bestD = Infinity;
  for (const tile of state.tiles) {
    if (!pred(tile.index)) continue;
    const d = Math.max(Math.abs(tile.x - cap.x), Math.abs(tile.y - cap.y));
    if (d < bestD) {
      bestD = d;
      best = tile.index;
    }
  }
  expect(best).toBeGreaterThanOrEqual(0);
  return best;
}

const labels = (state: GameState, index: number, skinId = 'default') =>
  tileCardModel(getSkin(skinId), state, index)?.buttons.map((b) => b.label);

describe('v2 타일 정보 카드 버튼 분기', () => {
  it('내 거점: [진입] + [행군]', () => {
    const state = playing();
    const cap = capitalIndex(state);
    expect(tileCardKind(state, cap)).toBe('my-capital');
    expect(labels(state, cap)).toEqual(['진입', '행군']);
  });

  it('산적 소굴(야수 칸): [점령]만', () => {
    const state = playing();
    const den = near(state, (i) => !!state.tiles[i].beast);
    expect(tileCardKind(state, den)).toBe('bandit');
    expect(labels(state, den)).toEqual(['점령']);
  });

  it('무주지: [진입] + [점령] · 다른 세력 영토: [진입] + [점령] + [외교]', () => {
    const state = playing();
    const empty = near(state, (i) => state.tiles[i].owner === null && !state.tiles[i].beast && state.tiles[i].terrain === 'plain');
    expect(tileCardKind(state, empty)).toBe('neutral');
    expect(labels(state, empty)).toEqual(['진입', '점령']);
    const enemy = near(state, (i) => !!state.tiles[i].owner && state.tiles[i].owner !== state.playerId);
    expect(tileCardKind(state, enemy)).toBe('enemy');
    expect(labels(state, enemy)).toEqual(['진입', '점령', '외교']);
    const diplo = tileCardModel(getSkin('default'), state, enemy)!.buttons[2];
    expect(diplo).toMatchObject({ id: 'diplo', action: `diplo:${state.tiles[enemy].owner}`, disabled: false });
  });

  it('내 일반 영토: [진입] + [행군](부대 이동)', () => {
    const state = playing();
    const cap = state.tiles[capitalIndex(state)];
    const mine = near(state, (i) => state.tiles[i].terrain === 'plain' && i !== cap.index && !state.tiles[i].beast);
    state.tiles[mine].owner = state.playerId;
    const model = tileCardModel(getSkin('default'), state, mine);
    expect(model?.kind).toBe('mine');
    expect(model?.buttons.map((b) => b.label)).toEqual(['진입', '행군']);
    expect(['station', 'sortie', 'return-army', 'open:troops']).toContain(model?.buttons[1].action);
  });

  it('카드 정보: `이름 (x,y)` 머리말 · 난이도 배지 · 주둔 팀(팀 1)', () => {
    const state = playing();
    const cap = capitalIndex(state);
    const tile = state.tiles[cap];
    const teams = garrisonTeams(state);
    expect(teams[0]).toMatchObject({ no: 1, label: '팀 1', index: cap });
    const model = tileCardModel(getSkin('korea'), state, cap)!;
    expect(model.heading).toBe(`${model.name} (${tile.x},${tile.y})`);
    expect(model.teams[0]).toContain('팀 1');

    const empty = near(state, (i) => state.tiles[i].owner === null && !state.tiles[i].beast && state.tiles[i].terrain === 'plain');
    const other = tileCardModel(getSkin('korea'), state, empty)!;
    expect(other.difficulty?.label).toMatch(/^(쉬움|입문|일반|어려움|지옥) [1-5]$/);
  });

  it('DOM: 칸에 붙는 팝업(이름·좌표·정보 상자·버튼)', () => {
    const state = playing();
    const den = near(state, (i) => !!state.tiles[i].beast);
    const model = tileCardModel(getSkin('default'), state, den)!;
    const clicked: string[] = [];
    const card = buildTileCard(model, { x: 100, y: 200, cell: 34 }, { action: (b) => clicked.push(b.action), close: () => clicked.push('close') });
    const buttons = [...card.querySelectorAll<HTMLButtonElement>('.v2-act')];
    expect(buttons).toHaveLength(1);
    expect(card.classList.contains('popup')).toBe(true);
    expect(card.style.left).toBe('100px');
    expect(card.querySelector('.v2-sr')?.textContent).toBe(model.heading);
    expect(card.querySelector('.v2-pop-name')?.textContent).toBe(model.name);
    expect(card.querySelector('.v2-pop-coords')?.textContent).toBe(model.coords);
    expect(card.querySelector('.v2-pop-info .v2-pop-hp')).toBeTruthy();
    if (!buttons[0].disabled) {
      buttons[0].click();
      expect(['expand', 'attack']).toContain(clicked[0]);
    } else {
      expect(card.querySelector('.v2-act-reason')).toBeTruthy();
    }
  });
});
