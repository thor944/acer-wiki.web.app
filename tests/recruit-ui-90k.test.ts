// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { specs } from '../src/spec';
import { chooseStart, createGame } from '../src/core/game';
import { ensureDraft } from '../src/core/draft';
import { armyCap, canBuild, canRecruit, recruitQueueLimit, squadCap } from '../src/core/management';
import { capitalIndex, castleCellOf } from '../src/core/territory';
import {
  armyTabs,
  buildListEntries,
  canAddArmy,
  fmtCountdown,
  recruitPlan,
  recruitQueueView,
  releaseView,
  resourceShortcutTile,
  soldierDetail,
  soldierScore,
  soldierSlots,
  recruitCountMax,
  recruitTeam,
  territorySummary,
} from '../src/core/recruit-view';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { applyRecruitUi, LOCKED_PREVIEW, recruitUi, resetRecruitUi, shortReason } from '../src/ui/recruit-panel';
import { buildListPopup } from '../src/ui/build-list';
import { territoryTabBody } from '../src/ui/territory-tab';
import { buildCastleView, type TerritoryHandlers, type YardSelection } from '../src/ui/territory-view';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import { getSkin } from '../src/skins';
import type { GameState, MarchState } from '../src/core/types';

const SKINS = ['default', 'korea', 'steppe'];

function started(barracks = 2, seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  const b = state.buildings.find((x) => x.id === 'barracks');
  if (b) b.level = barracks;
  state.resources.food = 9000;
  state.resources.wood = 9000;
  state.resources.stone = 9000;
  state.resources.coin = 9000;
  state.freebies.recruit = 0;
  return state;
}

function ctxOf(state: GameState, skinId = 'korea', acts: string[] = []): PanelContext {
  return {
    skin: getSkin(skinId),
    state,
    settings: DEFAULT_UI_SETTINGS,
    skinId,
    updateSettings: () => {},
    selectSkin: () => {},
    focusTile: () => {},
    act: (a) => acts.push(a),
  };
}

function mount(node: HTMLElement): HTMLElement {
  const root = document.createElement('div');
  root.append(node);
  return root;
}

afterEach(() => resetRecruitUi());

describe('표시용 계산(core/recruit-view)', () => {
  it('fmtCountdown: m:ss · h:mm:ss · 음수는 0', () => {
    expect(fmtCountdown(0)).toBe('0:00');
    expect(fmtCountdown(-5)).toBe('0:00');
    expect(fmtCountdown(65)).toBe('1:05');
    expect(fmtCountdown(3725)).toBe('1:02:05');
    expect(fmtCountdown(59.2)).toBe('1:00');
  });

  it('군대 선택 탭: 인원·가득 참·외출', () => {
    const state = started();
    state.buildings.find((b) => b.id === 'capital')!.level = 9;
    const cap = squadCap(state);
    state.army = [
      { soldierId: 'long_spear', level: 1, count: cap, heroId: null, equipmentIds: [] },
      { soldierId: 'longbow', level: 1, count: 3, heroId: null, equipmentIds: [] },
    ];
    const tabs = armyTabs(state);
    expect(tabs.map((x) => x.status)).toEqual(['full', 'ready']);
    expect(tabs[1]).toMatchObject({ index: 1, count: 3, cap });
    state.marches.push({ usesArmy: true } as unknown as MarchState);
    expect(armyTabs(state).every((x) => x.status === 'out')).toBe(true);
    expect(canAddArmy(state)).toBe(state.army.length < armyCap(state));
  });

  it('병사 선택 슬롯: 해제한 병종(시작 장창 포함)만 열리고 나머지는 잠금(해금 레벨 표시)', () => {
    const state = started(2);
    const table = specs.management.buildings.barracks.soldierUnlock ?? {};
    const all = Object.values(table).flat();
    expect(soldierSlots(state).map((s) => s.soldierId).sort()).toEqual([...all].sort());
    expect(soldierSlots(state).filter((s) => !s.locked).map((s) => s.soldierId)).toEqual(['long_spear']);
    state.draft = { round: 0, rerolls: 0, choices: [], unlocked: ['long_pike'], picks: 1 };
    expect(soldierSlots(state).filter((s) => !s.locked).map((s) => s.soldierId)).toEqual(['long_spear', 'long_pike']);
  });

  it('[최대] 수량: 부대 빈자리만큼, 빈 모집 칸 수 이하(1칸 = 1명)', () => {
    const state = started();
    const cap = squadCap(state);
    const max = recruitQueueLimit(state);
    state.army = [{ soldierId: 'long_spear', level: 1, count: cap - 2, heroId: null, equipmentIds: [] }];
    expect(recruitCountMax(state, recruitTeam(state, 0, 'long_spear'))).toBe(Math.min(max, 2));
    expect(recruitCountMax(state, recruitTeam(state, 'new', 'long_spear'))).toBe(Math.min(max, cap));
    state.army[0].count = cap;
    expect(canRecruit(state, 'long_spear', 1, recruitTeam(state, 0, 'long_spear')).reason).toContain('정원');
  });

  it('모집 비용: 식량 등 비용 · 인구 = 수량 · 시간(초) · 무료 버프 -100%', () => {
    const state = started();
    const plan = recruitPlan(state, 'long_spear', 4);
    expect(plan.ok).toBe(true);
    expect(plan.population).toBe(4);
    expect(plan.lines.find((l) => l.key === 'food')?.amount).toBe(Math.ceil(specs.management.recruit.costPerSoldier.food * 4 * specs.territory.production.costScale - 1e-9));
    expect(plan.seconds).toBeGreaterThan(0);
    expect(plan.seconds % 60).toBe(0);
    expect(plan.discountPct).toBe(0);
    expect(plan.queueLimit).toBe(recruitQueueLimit(state));

    state.resources.food = 0;
    const poor = recruitPlan(state, 'long_spear', 4);
    expect(poor.ok).toBe(false);
    expect(poor.lines.find((l) => l.key === 'food')?.short).toBe(true);

    state.freebies.recruit = 4;
    const free = recruitPlan(state, 'long_spear', 4);
    expect(free.ok).toBe(true);
    expect(free.free).toBe(true);
    expect(free.discountPct).toBe(-100);
    expect(free.lines.every((l) => !l.short)).toBe(true);
  });

  it('모집 대기열: 먼저 끝나는 순서 · 초 단위 남은 시간 · 한도', () => {
    const state = started();
    state.clockMinutes = 100;
    state.subSeconds = 30;
    state.recruits = [
      { id: 'b', soldierId: 'longbow', count: 5, level: 1, endsAt: 110 },
      { id: 'a', soldierId: 'long_spear', count: 3, level: 1, endsAt: 102 },
    ];
    const view = recruitQueueView(state);
    expect(view.cards.map((c) => c.id)).toEqual(['a', 'b']);
    expect(view.cards[0].secondsLeft).toBe(90);
    expect(view.cards[1].secondsLeft).toBe(570);
    expect(view.used).toBe(2);
    expect(view.limit).toBe(recruitQueueLimit(state));
  });

  it('해제 상세: 6스탯(방어는 스펙에 없어 null) · 스킬 · 행군 속도 · 비용 계수 · 평가 점수', () => {
    const soldier = specs.soldiers.soldiers.find((s) => s.id === 'long_spear')!;
    const d = soldierDetail(soldier, 1);
    const lv1 = soldier.levels.find((l) => l.level === 1)!;
    expect(d).toMatchObject({ level: 1, hp: lv1.hp, atk: lv1.atk, rage: soldier.stats.rageMax, range: soldier.stats.attackRange, def: null, attackSpeed: soldier.stats.attackSpeed, marchSpeed: soldier.stats.marchSpeed, costFactorPct: 100 });
    expect(d.skills.map((k) => k.name)).toEqual(soldier.skills.map((k) => k.name));
    const s = soldier.stats;
    expect(d.score).toBe(Math.round(lv1.hp / 10 + lv1.atk * 2 + Math.max(0, (s.attackRange ?? 1) - 1) * 4 + (s.attackSpeed ?? 0) * 3 + (s.marchSpeed ?? 0) / 10));
    expect(soldierScore(soldier, 6)).toBeGreaterThan(soldierScore(soldier, 1));
    expect(soldierDetail(soldier, 2).costFactorPct).toBe(Math.round(specs.management.recruit.levelCostMul * 100));
  });

  it('해제할 병사 선택: 후보 3명 · 선택 인덱스는 범위 안으로', () => {
    const state = started(6);
    const view = releaseView(state, 2);
    expect(view.choices).toHaveLength(specs.management.draft.choices);
    expect(view.selected).toBe(2);
    expect(releaseView(state, 9).selected).toBe(0);
    expect(releaseView(state, null).selected).toBe(0);
    expect(view.freeResetLeft).toBe(specs.management.draft.freeRerolls);
  });

  it('건물 목록: 짓지 않은 마당 건물만 · 누른 자리 건물이 맨 앞 · 부족 자원 표시 · 연맹 건물 제외', () => {
    const state = started();
    const all = buildListEntries(state);
    expect(all.length).toBeGreaterThan(0);
    for (const e of all) expect(state.buildings.find((b) => b.id === e.id)?.level ?? 0).toBe(0);
    expect(all.some((e) => specs.management.buildings[e.id]?.kind === 'multiplayer')).toBe(false);
    expect(all.some((e) => e.id === 'barracks')).toBe(false); // 이미 지은 군영

    const target = all[all.length - 1];
    const cell = castleCellOf(target.id);
    if (cell !== null) {
      const ordered = buildListEntries(state, cell);
      expect(ordered[0].id).toBe(target.id);
      expect(ordered[0].here).toBe(true);
    }

    state.resources.wood = 0;
    const poor = buildListEntries(state);
    const barn = poor.find((e) => e.id === 'barn');
    if (barn) {
      expect(barn.ok).toBe(false);
      expect(barn.lines.find((l) => l.key === 'wood')?.short).toBe(true);
      expect(barn.seconds).toBe(canBuild(state, 'barn').minutes * 60);
    }
  });

  it('영지 요약: 5단계(각 5레벨) 표 · 수량 합 = 영지 수 - 본성 · 휴전 상태', () => {
    const state = started();
    const sum = territorySummary(state);
    const L = specs.territory.tileLevel;
    expect(sum.tiers).toHaveLength(L.tiers.length);
    expect(sum.tiers.map((r) => [r.fromLevel, r.toLevel])).toEqual(L.tiers.map((_, i) => [i * L.subLevels + 1, (i + 1) * L.subLevels]));
    const owned = state.tiles.filter((t) => t.owner === state.playerId).length;
    expect(sum.total).toBe(owned);
    expect(sum.tiers.reduce((n, r) => n + r.count, 0)).toBe(owned - 1);
    expect(sum.tiers.map((r) => r.pointsPerLand)).toEqual([2, 4, 6, 8, 10]);
    expect(sum.score).toBe(sum.tiers.reduce((n, r) => n + r.count * r.pointsPerLand, 0));
    expect(sum.bonus.step).toBe(0);

    for (const t of state.tiles) if (t.owner === state.playerId) t.protectionUntil = 0;
    expect(territorySummary(state).protectedTiles).toBe(0);
    const mine = state.tiles.find((t) => t.owner === state.playerId && t.index !== capitalIndex(state)) ?? state.tiles[capitalIndex(state)];
    mine.protectionUntil = state.clockMinutes + 10;
    const truce = territorySummary(state);
    expect(truce.protectedTiles).toBe(1);
    expect(truce.protectedSecondsLeft).toBe(600 - (state.subSeconds ?? 0));
  });

  it('자원 바로가기: 내 자원지 우선, 없으면 가장 가까운 무주 자원지', () => {
    const state = started();
    const free = resourceShortcutTile(state, 'wood');
    expect(free).not.toBeNull();
    const tile = state.tiles[free!];
    expect(tile.plot && specs.map.plots.find((p) => p.id === tile.plot!.kind)?.resource).toBe('wood');
    tile.owner = state.playerId;
    expect(resourceShortcutTile(state, 'wood')).toBe(free);
    expect(resourceShortcutTile(state, 'nothing')).toBeNull();
  });
});

describe('병사 모집 탭 화면', () => {
  it('shortReason: 자원 부족 사유는 짧게, 나머지는 그대로', () => {
    expect(shortReason('자원 부족: wood·iron')).toBe('자원 부족');
    expect(shortReason('거점 Lv.3 필요')).toBe('거점 Lv.3 필요');
    expect(shortReason(null)).toBe('');
  });

  for (const skinId of SKINS) {
    it(`${skinId}: [건물 정보] | [병사 모집] · 군대 선택 · 병사 선택(🔒) · 모집 비용 · 대기열`, () => {
      const state = started(2);
      const cap = squadCap(state);
      state.army = [
        { soldierId: 'long_spear', level: 1, count: cap, heroId: null, equipmentIds: [] },
        { soldierId: 'longbow', level: 1, count: 4, heroId: null, equipmentIds: [] },
      ];
      state.recruits = [{ id: 'q1', soldierId: 'longbow', count: 3, level: 1, endsAt: state.clockMinutes + 5 }];
      const acts: string[] = [];
      const panel = panelFor('building', ctxOf(state, skinId, acts), 'recruit');
      expect(panel.tabs.slice(0, 2).map((x) => x.label)).toEqual(['건물 정보', '병사 모집']);
      expect(panel.activeTab).toBe('recruit');
      const root = mount(panel.body);

      const tabs = root.querySelectorAll<HTMLButtonElement>('.rc-army-tab');
      expect(tabs).toHaveLength(1 + state.army.length);
      expect(tabs[0].classList.contains('add')).toBe(true);
      expect(root.querySelector('.rc-army-tab.status-full .rc-army-badge')?.textContent).toBe('가득 참');
      expect(tabs[1].classList.contains('active')).toBe(true);

      const all = soldierSlots(state);
      const lockedShown = Math.min(LOCKED_PREVIEW, all.filter((s) => s.locked).length);
      expect(root.querySelectorAll('.rc-slot:not(.locked)').length).toBe(all.filter((s) => !s.locked).length);
      expect(root.querySelectorAll('.rc-slot.locked').length).toBe(lockedShown);
      // 잠금 슬롯은 가장 가까운 해금분부터
      expect(root.querySelector('.rc-slot.locked')?.getAttribute('data-soldier')).toBe(all.find((s) => s.locked)?.soldierId);
      expect(root.querySelector('.rc-slot.locked .rc-lock')?.textContent).toBe('🔒');
      expect(root.querySelector('.rc-slot.active')?.getAttribute('data-soldier')).toBe('long_spear');

      expect(root.querySelector('.rc-cost-box .rc-cost[data-res="food"]')).toBeTruthy();
      expect(root.querySelector('.rc-cost.pop')?.textContent).toContain('인구');
      expect(root.querySelector('.rc-cost.time')).toBeTruthy();
      const go = root.querySelector<HTMLButtonElement>('.rc-go');
      expect(go?.textContent).toBe('모집');
      go?.click();
      expect(acts.some((a) => a.startsWith('recruit:long_spear:'))).toBe(true);

      expect(root.querySelector('.rc-queue-box .rc-title-text')?.textContent).toBe(`모집 대기열 (1/${recruitQueueLimit(state)})`);
      expect(root.querySelectorAll('.rc-queue-card:not(.empty)')).toHaveLength(1);
      expect(root.querySelectorAll('.rc-queue-card.empty')).toHaveLength(recruitQueueLimit(state) - 1);
      expect(root.querySelector('.rc-queue-left')?.textContent).toBe('5:00');
    });
  }

  it('무료 모집권이 있으면 -100% 버프와 [무료 모집]', () => {
    const state = started();
    state.army = [{ soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] }];
    state.freebies.recruit = 2;
    const root = mount(panelFor('building', ctxOf(state), 'recruit').body);
    expect(root.querySelector('.rc-buff')?.textContent).toBe('-100%');
    expect(root.querySelector('.rc-go')?.textContent).toBe('무료 모집');
  });

  it('rui 동작으로 병종·수량을 고르면 다시 그릴 때 반영된다', () => {
    const state = started(2);
    state.army = [{ soldierId: 'long_spear', level: 1, count: 2, heroId: null, equipmentIds: [] }];
    state.draft = { round: 0, rerolls: 0, choices: [], unlocked: ['long_pike'], picks: 1 };
    expect(applyRecruitUi('soldier', 'long_pike')).toBe(true);
    expect(applyRecruitUi('count', '3')).toBe(true);
    expect(applyRecruitUi('nope', '1')).toBe(false);
    const acts: string[] = [];
    const root = mount(panelFor('building', ctxOf(state, 'korea', acts), 'recruit').body);
    expect(root.querySelector('.rc-slot.active')?.getAttribute('data-soldier')).toBe('long_pike');
    expect(root.querySelector('.rc-step-count')?.textContent).toBe('×3');
    root.querySelector<HTMLButtonElement>('.rc-go')?.click();
    expect(acts).toContain('recruit:long_pike:3');
    // 잠긴 병종은 고를 수 없다(슬롯이 버튼이 아님)
    applyRecruitUi('soldier', 'cavalry_axe');
    const again = mount(panelFor('building', ctxOf(state), 'recruit').body);
    expect(again.querySelector('.rc-slot.active')?.getAttribute('data-soldier')).toBe('long_spear');
  });
});

describe('해제할 병사 선택 화면', () => {
  for (const skinId of SKINS) {
    it(`${skinId}: 후보 3명(선택 초록 테두리·체크) · 무료 초기화 · 6스탯 상세 · [해제]`, () => {
      const state = started(6);
      state.army = [];
      ensureDraft(state);
      applyRecruitUi('squad', 'new');
      applyRecruitUi('release', '1');
      const acts: string[] = [];
      const root = mount(panelFor('building', ctxOf(state, skinId, acts), 'recruit').body);
      expect(recruitUi.squad).toBe('new');
      const cards = root.querySelectorAll<HTMLButtonElement>('.rc-release-card');
      expect(cards).toHaveLength(specs.management.draft.choices);
      expect(root.querySelectorAll('.rc-release-card.selected')).toHaveLength(1);
      expect(cards[1].classList.contains('selected')).toBe(true);
      expect(cards[1].querySelector('.rc-check')?.textContent).toBe('✓');
      cards[2].click();
      expect(acts).toContain('rui:release:2');

      const reset = root.querySelector<HTMLButtonElement>('.rc-reset');
      expect(reset?.classList.contains('free')).toBe(true);
      expect(reset?.textContent).toContain('무료 초기화');
      reset?.click();
      expect(acts).toContain('draft:reroll');

      const labels = [...root.querySelectorAll('.rc-stat-label')].map((n) => n.textContent);
      expect(labels).toEqual(['체력', '분노', '사거리', '공격', '방어', '공속']);
      expect(root.querySelector('.rc-detail')?.getAttribute('data-soldier')).toBe(state.draft!.choices[1]);
      expect(root.querySelectorAll('.rc-skill').length).toBeGreaterThan(0);
      expect(root.querySelector('.rc-detail-foot')?.textContent).toContain('행군 속도');
      expect(root.querySelector('.rc-detail-foot')?.textContent).toContain('비용 계수 100%');
      expect(root.querySelector('.rc-score')?.textContent).toMatch(/\d+/);
      const release = root.querySelector<HTMLButtonElement>('.rc-go.release');
      expect(release?.textContent).toBe('해제');
      release?.click();
      expect(acts).toContain('draft:pick:1');
    });
  }
});

describe('건물 목록 팝업', () => {
  for (const skinId of SKINS) {
    it(`${skinId}: 카드(아이콘·이름·설명·비용·시간·[건설]) · 부족 자원은 붉게`, () => {
      const state = started();
      state.resources.wood = 0;
      const built: string[] = [];
      let closed = false;
      const root = mount(buildListPopup(getSkin(skinId), state, null, { build: (id) => built.push(id), close: () => (closed = true) }));
      const cards = root.querySelectorAll('.bl-card');
      expect(cards.length).toBe(buildListEntries(state).length);
      const first = cards[0];
      expect(first.querySelector('.bl-icon')).toBeTruthy();
      expect(first.querySelector('.bl-name')?.textContent).toBeTruthy();
      expect(first.querySelector('.rc-cost.time')).toBeTruthy();
      expect(root.querySelectorAll('.rc-cost.short[data-res="wood"]').length).toBeGreaterThan(0);
      expect(root.querySelector<HTMLButtonElement>('.bl-go')?.disabled).toBe(true);
      expect(root.querySelector('.bl-reason')?.textContent).toBe('자원 부족');
      root.querySelector<HTMLButtonElement>('.build-close')?.click();
      expect(closed).toBe(true);

      state.resources.wood = 9000;
      const ok = mount(buildListPopup(getSkin(skinId), state, null, { build: (id) => built.push(id), close: () => {} }));
      const go = ok.querySelector<HTMLButtonElement>('.bl-go:not([disabled])');
      go?.click();
      expect(built).toHaveLength(1);
    });
  }

  it('본성 빈 부지를 누르면 건물 목록이 뜬다', () => {
    const state = started();
    let sel: YardSelection = null;
    const handlers: TerritoryHandlers = {
      back: () => {},
      select: (s) => (sel = s),
      build: () => {},
      holdingBuild: () => {},
      transfer: () => {},
      recall: () => {},
      openPanel: () => {},
      tileAction: () => {},
    };
    const view = mount(buildCastleView(getSkin('korea'), state, null, handlers));
    const lot = view.querySelector<HTMLButtonElement>('.yard-lot');
    expect(lot).toBeTruthy();
    lot!.click();
    expect(sel).toEqual({ kind: 'cell', cell: Number(lot!.dataset.cell) });
    const opened = mount(buildCastleView(getSkin('korea'), state, sel, handlers));
    expect(opened.querySelector('.build-list-popup .bl-card')).toBeTruthy();
  });
});

describe('영지 탭', () => {
  for (const skinId of SKINS) {
    it(`${skinId}: 영지 수량·점수 · 휴전 안내 · 5단계 표(+2~+10) · 하단 바로가기 4개`, () => {
      const state = started();
      const acts: string[] = [];
      const root = mount(territoryTabBody(ctxOf(state, skinId, acts)));
      expect(root.querySelector('.tt-value')?.textContent).toBe(String(territorySummary(state).total));
      expect(root.querySelector('.tt-truce')).toBeTruthy();
      const rows = root.querySelectorAll('.tt-table tbody tr');
      expect(rows).toHaveLength(specs.territory.tileLevel.tiers.length);
      expect(rows[0].querySelector('.tt-range')?.textContent).toBe('Lv.1~5');
      expect([...root.querySelectorAll('.tt-points')].map((n) => n.textContent)).toEqual(['+2', '+4', '+6', '+8', '+10']);
      expect(root.querySelector('.tt-score .tt-value')?.textContent).toBe(String(territorySummary(state).score));
      expect(root.querySelector('.tt-bonus')).toBeTruthy();
      const shortcuts = root.querySelectorAll<HTMLButtonElement>('.tt-shortcut');
      expect([...shortcuts].map((b) => b.textContent)).toEqual(['메인 화면', '식량', '목재', '석재']);
      shortcuts.forEach((b) => b.click());
      expect(acts).toEqual(['territory:main', 'territory:food', 'territory:wood', 'territory:stone']);
    });
  }
});
