// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ensureDiplomacy } from '../src/core/embassy';
import { chooseStart, createGame } from '../src/core/game';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { buildTileCard } from '../src/ui-v2/tile-card';
import { betrayalConfirm, tileCardModel, type TileCardButton } from '../src/ui-v2/world-model';

/** 동맹·불가침 세력 영지 점령: 막지 않고 배신 확인 창을 한 번 띄운다. */

const skin = getSkin('korea');

function playing(): GameState {
  const state = createGame('easy', 4242);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function enemyTile(state: GameState): { index: number; owner: string } {
  const index = state.tiles.findIndex((t) => t.owner && t.owner !== state.playerId);
  return { index, owner: state.tiles[index].owner! };
}

function setRel(state: GameState, id: string, patch: Record<string, unknown>): void {
  const d = ensureDiplomacy(state);
  d.relations[id] = { ...d.relations[id], ...patch };
}

describe('배신 확인 문구', () => {
  it('조약이 없으면 확인 없음', () => {
    const state = playing();
    ensureDiplomacy(state);
    expect(betrayalConfirm(skin, state, enemyTile(state).index)).toBeNull();
  });

  it('동맹: 무명분 배신 1회째 ×1 → 신의 -40 · 오명 6턴, 동맹·거래·지원군 끊김 안내', () => {
    const state = playing();
    const { index, owner } = enemyTile(state);
    setRel(state, owner, { relation: 70, allied: true });
    const c = betrayalConfirm(skin, state, index)!;
    expect(c.title).toMatch(/동맹을 깨고 점령할까요/);
    expect(c.text).toContain('배신 1회째, 패널티 ×1');
    expect(c.text).toContain('신의 -40, 오명 6턴');
    expect(c.text).toContain('지원군이 끊깁니다');
  });

  it('불가침 + 배신 누적 2회 → 3회째 ×2', () => {
    const state = playing();
    const { index, owner } = enemyTile(state);
    setRel(state, owner, { nonAggressionUntil: state.clockMinutes + 60 });
    ensureDiplomacy(state).betrayalCount = 2;
    const c = betrayalConfirm(skin, state, index)!;
    expect(c.title).toMatch(/불가침 조약을 깨고/);
    expect(c.text).toContain('배신 3회째, 패널티 ×2');
    expect(c.text).toContain('신의 -80, 오명 12턴');
  });

  it('정당한 명분(최근 그 세력의 침공) → ×0.3, 배신 횟수는 늘지 않음', () => {
    const state = playing();
    const { index, owner } = enemyTile(state);
    setRel(state, owner, { relation: 70, allied: true });
    state.invasion.records.push({ factionId: owner, at: state.clockMinutes, targetIndex: 0, won: true } as never);
    const c = betrayalConfirm(skin, state, index)!;
    expect(c.text).toContain('정당한 명분');
    expect(c.text).toContain('신의 -12, 오명 2턴');
  });

  it('카드 모델: 동맹 영지의 [점령]에 확인이 붙는다(점령 가능할 때)', () => {
    const state = playing();
    const { index, owner } = enemyTile(state);
    setRel(state, owner, { relation: 70, allied: true });
    const claim = tileCardModel(skin, state, index)!.buttons.find((b) => b.id === 'claim')!;
    if (claim.disabled) expect(claim.confirm).toBeUndefined();
    else expect(claim.confirm?.title).toMatch(/동맹/);
  });
});

describe('카드 DOM', () => {
  const button: TileCardButton = {
    id: 'claim',
    label: '점령',
    action: 'attack',
    disabled: false,
    tone: 'green',
    confirm: { title: '세력 3과(와)의 동맹을 깨고 점령할까요?', text: '…', yes: '배신하고 점령', no: '취소' },
  };

  function card(acts: string[]) {
    const state = playing();
    const model = { ...tileCardModel(skin, state, enemyTile(state).index)!, buttons: [button] };
    return buildTileCard(model, { x: 100, y: 100, cell: 40 }, { action: (b) => acts.push(b.action), close: () => undefined });
  }

  it('[점령] → 확인 창(실행 안 함) → 취소하면 닫힘 → 다시 [점령] → 배신하고 점령 = 실행', () => {
    const acts: string[] = [];
    const pop = card(acts);
    const claim = pop.querySelector<HTMLButtonElement>('.v2-act-claim')!;
    claim.click();
    expect(acts).toEqual([]);
    expect(pop.querySelector('.v2-pop-confirm-title')?.textContent).toMatch(/동맹을 깨고/);
    claim.click();
    expect(pop.querySelectorAll('.v2-pop-confirm')).toHaveLength(1);
    pop.querySelector<HTMLButtonElement>('.v2-pop-confirm-no')!.click();
    expect(pop.querySelector('.v2-pop-confirm')).toBeNull();
    expect(acts).toEqual([]);
    claim.click();
    pop.querySelector<HTMLButtonElement>('.v2-pop-confirm-yes')!.click();
    expect(acts).toEqual(['attack']);
    expect(pop.querySelector('.v2-pop-confirm')).toBeNull();
  });
});
