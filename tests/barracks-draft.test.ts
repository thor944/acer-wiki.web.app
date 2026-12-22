// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import {
  barracksUnlockTable,
  canPickDraft,
  canRerollDraft,
  draftPool,
  ensureDraft,
  freeRerollsLeft,
  normalizeDraft,
  pickDraft,
  rerollDraft,
  rollDraftChoices,
  soldierUnlockLevel,
  unlockedSoldierIds,
} from '../src/core/draft';
import { deserializeState, migrate, serializeState } from '../src/core/save';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { getSkin } from '../src/skins';
import type { GameState } from '../src/core/types';

/**
 * 부대 편성 랜덤 모집 — 군영 레벨별 해금표, 중복 없는 3지선다, 무료 다시 뽑기 1회, 세이브 호환.
 */

const RULES = specs.management.draft;

function started(barracks = 1, seed = 777): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  const b = state.buildings.find((x) => x.id === 'barracks');
  if (b) b.level = barracks;
  state.resources.food = 9000;
  state.resources.wood = 9000;
  state.resources.coin = 9000;
  return state;
}

function reload(state: GameState): GameState {
  const loaded = migrate(deserializeState(serializeState(state)) as GameState);
  if (!loaded) throw new Error('세이브를 다시 읽지 못했습니다');
  return loaded;
}

describe('군영 레벨별 해금표(management.json barracks.soldierUnlock)', () => {
  it('soldiers.json 의 모든 병종이 정확히 한 레벨에 배정된다', () => {
    const assigned = barracksUnlockTable().flatMap((row) => row.soldierIds);
    expect(new Set(assigned).size).toBe(assigned.length);
    expect([...assigned].sort()).toEqual(specs.soldiers.soldiers.map((s) => s.id).sort());
  });

  it('해금 레벨은 1 이상 군영 최대 레벨 이하이고, Lv.1 에서 선택지 수만큼은 나온다', () => {
    const maxLevel = specs.map.buildings.find((b) => b.id === 'barracks')?.maxLevel ?? 0;
    for (const row of barracksUnlockTable()) {
      expect(row.level).toBeGreaterThanOrEqual(1);
      expect(row.level).toBeLessThanOrEqual(maxLevel);
    }
    expect(unlockedSoldierIds(1).length).toBeGreaterThanOrEqual(RULES.choices);
  });

  it('군영 레벨 이하에서 해금된 병종만 풀에 들어간다', () => {
    expect(unlockedSoldierIds(0)).toEqual([]);
    for (const level of [1, 3, 5, 9, 20]) {
      const pool = unlockedSoldierIds(level);
      for (const id of pool) expect(soldierUnlockLevel(id)).toBeLessThanOrEqual(level);
      const locked = specs.soldiers.soldiers.filter((s) => !pool.includes(s.id));
      for (const s of locked) expect(soldierUnlockLevel(s.id)).toBeGreaterThan(level);
    }
    expect(unlockedSoldierIds(20).length).toBe(specs.soldiers.soldiers.length);
    expect(draftPool(started(0))).toEqual([]);
    expect(draftPool(started(2))).toEqual(unlockedSoldierIds(2));
  });
});

describe('3지선다', () => {
  it('선택지는 풀 안에서 중복 없이 3가지이고, 같은 시드·회차면 같다(결정적)', () => {
    for (const level of [1, 4, 10, 20]) {
      const pool = unlockedSoldierIds(level);
      for (let round = 0; round < 20; round += 1) {
        const a = rollDraftChoices(1234, round, 0, pool);
        expect(a).toHaveLength(RULES.choices);
        expect(new Set(a).size).toBe(a.length);
        for (const id of a) expect(pool).toContain(id);
        expect(rollDraftChoices(1234, round, 0, pool)).toEqual(a);
      }
    }
  });

  it('풀이 선택지 수보다 작으면 풀 전부를 보여 준다', () => {
    expect(rollDraftChoices(1, 0, 0, ['long_spear', 'longbow']).sort()).toEqual(['long_spear', 'longbow']);
    expect(rollDraftChoices(1, 0, 0, [])).toEqual([]);
  });

  it('ensureDraft 는 이미 있는 선택지를 바꾸지 않는다', () => {
    const state = started(6);
    const first = [...ensureDraft(state).choices];
    expect(first).toHaveLength(RULES.choices);
    expect(ensureDraft(state).choices).toEqual(first);
    expect(ensureDraft(state).choices).toEqual(first);
  });

  it('군영이 없으면 선택지가 없고 고를 수 없다', () => {
    const state = started(0);
    expect(ensureDraft(state).choices).toEqual([]);
    expect(canPickDraft(state, 0).ok).toBe(false);
    expect(canRerollDraft(state).ok).toBe(false);
  });
});

describe('무료 다시 뽑기(회차당 1회)', () => {
  it('첫 다시 뽑기는 무료, 그 뒤로는 비용을 내고, 무료 횟수는 되살아나지 않는다', () => {
    const state = started(6);
    const before = [...ensureDraft(state).choices];
    const coin = state.resources.coin;
    expect(freeRerollsLeft(state)).toBe(RULES.freeRerolls);
    expect(canRerollDraft(state).free).toBe(true);

    expect(rerollDraft(state).ok).toBe(true);
    expect(state.resources.coin).toBe(coin);
    expect(freeRerollsLeft(state)).toBe(0);
    const after = state.draft!.choices;
    expect(after).not.toEqual(before);
    expect(new Set(after).size).toBe(after.length);

    // 다시 열기·ensureDraft 로 무료 횟수가 되살아나지 않는다
    ensureDraft(state);
    expect(freeRerollsLeft(state)).toBe(0);
    const paid = canRerollDraft(state);
    expect(paid.free).toBe(false);
    expect(paid.cost).toEqual(RULES.rerollCost);
    expect(rerollDraft(state).ok).toBe(true);
    expect(state.resources.coin).toBe(coin - (RULES.rerollCost.coin ?? 0));
  });

  it('비용이 모자라면 유료 다시 뽑기는 막힌다', () => {
    const state = started(6);
    rerollDraft(state);
    state.resources.coin = 0;
    expect(canRerollDraft(state).ok).toBe(false);
    expect(rerollDraft(state).ok).toBe(false);
  });

  it('선택지를 고르면 부대에 편성되고 다음 회차에서 무료 다시 뽑기가 채워진다', () => {
    const state = started(6);
    state.army = [];
    rerollDraft(state);
    const soldierId = state.draft!.choices[1];
    const round = state.draft!.round;
    expect(pickDraft(state, 1).ok).toBe(true);
    expect(state.army.find((s) => s.soldierId === soldierId)?.count).toBe(RULES.batch);
    expect(state.draft!.round).toBe(round + 1);
    expect(state.draft!.rerolls).toBe(0);
    expect(freeRerollsLeft(state)).toBe(RULES.freeRerolls);
    expect(state.draft!.choices).toHaveLength(RULES.choices);
  });

  it('같은 병종 부대가 있으면 충원하고, 넘치는 수는 예비 병력으로 간다', () => {
    const state = started(1);
    const soldierId = ensureDraft(state).choices[0];
    const cap = specs.management.party.soldiersPerSquad;
    state.army = [{ soldierId, level: 2, count: cap - 2, heroId: null, equipmentIds: [] }];
    state.reserve = [];
    expect(pickDraft(state, 0).ok).toBe(true);
    expect(state.army[0].count).toBe(cap);
    expect(state.reserve.find((s) => s.soldierId === soldierId)?.count).toBe(RULES.batch - 2);
  });

  it('무료 모집권이 있으면 자원 대신 모집권을 쓴다', () => {
    const state = started(1);
    state.freebies.recruit = 1;
    const food = state.resources.food;
    expect(pickDraft(state, 0).ok).toBe(true);
    expect(state.freebies.recruit).toBe(0);
    expect(state.resources.food).toBe(food);
  });
});

describe('세이브 호환', () => {
  it('draft 필드가 없는 예전 세이브는 기본값으로 채워진다', () => {
    const state = started(3);
    delete (state as Partial<GameState>).draft;
    const loaded = reload(state);
    expect(loaded.draft).toEqual({ round: 0, rerolls: 0, choices: [] });
    expect(ensureDraft(loaded).choices).toHaveLength(RULES.choices);
  });

  it('깨진 값은 정리된다', () => {
    expect(normalizeDraft({ round: -3, rerolls: 'x', choices: ['a', 'a', 3] })).toEqual({ round: 0, rerolls: 0, choices: ['a'] });
    expect(normalizeDraft(null)).toEqual({ round: 0, rerolls: 0, choices: [] });
  });

  it('무료 다시 뽑기를 쓴 뒤 저장·불러오기 해도 다시 무료가 되지 않고 선택지도 그대로다', () => {
    const state = started(6);
    ensureDraft(state);
    rerollDraft(state);
    const choices = [...state.draft!.choices];
    const loaded = reload(state);
    expect(loaded.draft!.rerolls).toBe(1);
    expect(freeRerollsLeft(loaded)).toBe(0);
    expect(ensureDraft(loaded).choices).toEqual(choices);
  });

  it('풀에 없는 병종이 저장돼 있으면(스펙 변경) 같은 회차로 다시 만든다', () => {
    const state = started(1);
    state.draft = { round: 2, rerolls: 1, choices: ['cavalry_axe', 'nope', 'longbow'] };
    const draft = ensureDraft(state);
    expect(draft.rerolls).toBe(1);
    for (const id of draft.choices) expect(unlockedSoldierIds(1)).toContain(id);
  });
});

describe('부대 편성 화면', () => {
  for (const skinId of ['korea', 'default', 'steppe']) {
    it(`${skinId} 스킨: 부대 슬롯 카드·3지선다 카드·무료 다시 뽑기 버튼이 보인다`, () => {
      const state = started(6);
      const acts: string[] = [];
      const ctx: PanelContext = {
        skin: getSkin(skinId),
        state,
        settings: DEFAULT_UI_SETTINGS,
        skinId,
        updateSettings: () => {},
        selectSkin: () => {},
        focusTile: () => {},
        act: (a) => acts.push(a),
      };
      const panel = panelFor('army', ctx);
      const root = document.createElement('div');
      root.append(panel.body);
      const slots = root.querySelectorAll('.squad-slots .squad-card');
      expect(slots.length).toBe(specs.management.party.maxSquads);
      expect(root.querySelectorAll('.squad-card.empty').length).toBe(specs.management.party.maxSquads - state.army.length);
      const cards = root.querySelectorAll<HTMLButtonElement>('.draft-card');
      expect(cards).toHaveLength(RULES.choices);
      const ids = [...cards].map((c) => c.dataset.soldier);
      expect(new Set(ids).size).toBe(ids.length);
      cards[2].click();
      expect(acts).toContain('draft:pick:2');
      const reroll = root.querySelector<HTMLButtonElement>('[data-action="draft:reroll"]');
      expect(reroll?.textContent).toContain(`(${RULES.freeRerolls}/${RULES.freeRerolls})`);
      expect(reroll?.disabled).toBe(false);
      // 장비 슬롯 라벨이 스킨 명칭 치환(영웅 이름)에 걸리지 않는다
      const chips = [...root.querySelectorAll('.squad-card .army-equipment')].map((c) => c.textContent ?? '');
      expect(chips.length).toBeGreaterThan(0);
      for (const chip of chips) expect(chip.startsWith('무구') || chip.startsWith('전용 무기')).toBe(true);
      // 기존 직접 모집 목록도 남아 있다
      expect(root.querySelectorAll('.recruit-item').length).toBe(specs.soldiers.soldiers.length);
    });
  }

  it('무료 다시 뽑기를 쓰면 버튼이 비용 표시로 바뀐다', () => {
    const state = started(6);
    ensureDraft(state);
    rerollDraft(state);
    const ctx: PanelContext = {
      skin: getSkin('korea'),
      state,
      settings: DEFAULT_UI_SETTINGS,
      skinId: 'korea',
      updateSettings: () => {},
      selectSkin: () => {},
      focusTile: () => {},
      act: () => {},
    };
    const root = document.createElement('div');
    root.append(panelFor('army', ctx).body);
    const reroll = root.querySelector<HTMLButtonElement>('[data-action="draft:reroll"]');
    expect(reroll?.textContent).not.toContain('무료');
    expect(reroll?.classList.contains('free')).toBe(false);
  });
});
