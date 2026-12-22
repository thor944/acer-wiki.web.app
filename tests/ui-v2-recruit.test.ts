// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { recruitQueueView } from '../src/core/recruit-view';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import type { PanelContext } from '../src/ui/panels';
import { resetRecruitUi } from '../src/ui/recruit-panel';
import { QUEUE_SLOTS, SOLDIER_SLOTS, armyCardOrder, buildRecruitWindow, recruitWindowModel } from '../src/ui-v2/recruit-window';

/** v2 `병사 모집` 창: 탭 2개 · 군대 카드 · 병사 슬롯 5칸 · 모집 비용 · 대기열 6칸(한도 밖은 잠금). */

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.army[0].count = 3;
  return state;
}

function ctx(state: GameState, acts: string[]): PanelContext {
  return {
    skin: getSkin('korea'),
    state,
    settings: DEFAULT_UI_SETTINGS,
    skinId: 'korea',
    updateSettings: () => undefined,
    selectSkin: () => undefined,
    focusTile: () => undefined,
    act: (a) => acts.push(a),
  };
}

describe('v2 병사 모집 창', () => {
  beforeEach(() => resetRecruitUi());

  it('대기열은 6칸, 잠금은 스펙 대기열 한도에서 읽는다', () => {
    const state = playing();
    const m = recruitWindowModel(getSkin('korea'), state);
    const limit = recruitQueueView(state).limit;
    expect(QUEUE_SLOTS).toBe(6);
    expect(m.queue).toHaveLength(6);
    expect(m.queue.map((q) => q.locked)).toEqual([0, 1, 2, 3, 4, 5].map((i) => i >= limit));
    expect(m.queueLimit).toBe(limit);
  });

  it('군대 카드: `+` 다음 충원 가능한 팀 먼저, 외출 팀은 뒤', () => {
    expect(armyCardOrder([{ index: 0, status: 'out' }, { index: 1, status: 'ready' }])).toEqual([1, 0]);
    expect(armyCardOrder([{ index: 0, status: 'full' }, { index: 1, status: 'ready' }, { index: 2, status: 'out' }])).toEqual([1, 0, 2]);
    const m = recruitWindowModel(getSkin('korea'), playing());
    expect(m.cards[0].key).toBe('new');
    expect(m.cards[1]).toMatchObject({ key: 0, label: '팀 1', selected: true });
  });

  it('병사 선택은 최소 5칸(해금 병종 + 잠금)', () => {
    const m = recruitWindowModel(getSkin('korea'), playing());
    expect(m.slots.length).toBeGreaterThanOrEqual(SOLDIER_SLOTS);
    expect(m.silhouettes).toHaveLength(3);
  });

  it('DOM: 탭 2개(병사 모집 활성) · 리본 제목 · 대기열 6칸 · 카드 클릭은 rui 액션', () => {
    const state = playing();
    const acts: string[] = [];
    const tabs: string[] = [];
    const node = buildRecruitWindow(ctx(state, acts), { act: (a) => acts.push(a), tab: (id) => tabs.push(id), close: () => tabs.push('close') });
    const tabEls = [...node.querySelectorAll<HTMLButtonElement>('.rw-tab')];
    expect(tabEls.map((t) => t.textContent)).toEqual(['건물 정보', '병사 모집']);
    expect(tabEls[1].classList.contains('is-active')).toBe(true);
    expect([...node.querySelectorAll('.rw-ribbon-text')].map((n) => n.textContent)).toEqual(['군대 선택', '모집 대기열']);
    expect(node.querySelectorAll('.rw-q')).toHaveLength(6);
    expect(node.querySelectorAll('.rw-slot').length).toBeGreaterThanOrEqual(5);
    node.querySelector<HTMLButtonElement>('.rw-card[data-squad="0"]')?.click();
    expect(acts).toContain('rui:squad:0');
    tabEls[0].click();
    expect(tabs).toContain('building');
    node.querySelector<HTMLButtonElement>('.rw-back')?.click();
    expect(tabs).toContain('close');
  });
});
