// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { buildingInfoModel, buildingTabs } from '../src/ui-v2/interior-model';
import { buildResearchWindow, researchUi, researchWindowModel, resetResearchUi } from '../src/ui-v2/research-window';
import { givePolicy } from './support-policy';

const skin = getSkin('korea');

function started(): GameState {
  const state = createGame('normal', 99);
  chooseStart(state, state.startCandidates[0]);
  state.resources.coin = 10000;
  return state;
}

function setLevel(state: GameState, id: string, level: number): void {
  const b = state.buildings.find((x) => x.id === id);
  if (b) b.level = level;
  else state.buildings.push({ id, level, buildEndsAt: null });
}

function noopHandlers(acts: string[] = []) {
  return { act: (a: string) => acts.push(a), tab: () => undefined, close: () => undefined };
}

beforeEach(() => resetResearchUi());

describe('v2 관청 `정책 연구` 탭', () => {
  it('관청 창은 건물 정보 | 정책 연구 탭이고, 연구할 수 있으면 NEW', () => {
    const state = started();
    expect(buildingTabs('research', state).map((t) => t.label)).toEqual(['건물 정보', '정책 연구']);
    expect(buildingTabs('research', state)[1].badge).toBeNull();
    setLevel(state, 'capital', 3);
    setLevel(state, 'research', 3);
    givePolicy(state, 'policy_001');
    expect(buildingTabs('research', state)[1].badge).toBe('NEW');
    expect(buildingInfoModel(skin, state, 'research').rows.map((r) => r.label)).toContain('정책 연구 최고 단계');
  });

  it('반포한 정책이 없으면 안내만, 있으면 고른 정책의 Lv.1 → Lv.2 와 비용·연구 버튼', () => {
    const state = started();
    setLevel(state, 'capital', 3);
    setLevel(state, 'research', 3);
    const empty = researchWindowModel(skin, state);
    expect(empty.picked).toBeNull();
    expect(empty.hint).toContain('거점 내정');

    givePolicy(state, 'policy_001');
    givePolicy(state, 'policy_052');
    const m = researchWindowModel(skin, state);
    expect(m.cap).toBe(2);
    expect(m.nextUnlock).toBe(`${m.buildingName} Lv.8 달성 시 정책 Lv.3`);
    expect(m.buildingName).toBe('관청(집현전)');
    expect(m.picked).toMatchObject({ id: 'policy_001', level: 1, nextLevel: 2, coin: '50', ok: true });
    expect(m.picked!.nextText).toContain('150');

    const acts: string[] = [];
    const win = buildResearchWindow(skin, m, buildingTabs('research', state), noopHandlers(acts));
    expect(win.querySelectorAll('.rs-slot:not(.is-empty)')).toHaveLength(2);
    expect(win.querySelectorAll('.rs-slot.is-empty')).toHaveLength(4);
    (win.querySelector('.rw-go') as HTMLButtonElement).click();
    (win.querySelector('[data-policy="policy_052"]') as HTMLButtonElement).click();
    expect(acts).toEqual(['research:start:policy_001', 'research:pick:policy_052']);

    researchUi.pick = 'policy_052';
    const flat = researchWindowModel(skin, state);
    expect(flat.picked).toMatchObject({ ok: false, nextText: null });
    const flatWin = buildResearchWindow(skin, flat, [], noopHandlers());
    expect((flatWin.querySelector('.rw-go') as HTMLButtonElement).disabled).toBe(true);
  });
});
