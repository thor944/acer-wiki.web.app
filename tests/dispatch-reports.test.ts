// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { specs } from '../src/spec';
import { App } from '../src/ui/app';
import { advanceTime, chooseStart, claimTile, createGame, hourlyProduction } from '../src/core/game';
import { BrowserStorage, deserializeState, migrate, saveGame, serializeState } from '../src/core/save';
import { armyUpkeepPerHour, addReserve, storageCapFor } from '../src/core/management';
import { capitalIndex, ensureHolding, tileGuards, tileLevel, tileLevelTier } from '../src/core/territory';
import {
  DISPATCH_MAX,
  squadCardId,
  defaultSelection,
  difficultyBadge,
  dispatchArmies,
  dispatchKind,
  fmtMarchClock,
  predictBattle,
  predictionVerdict,
  toggleSelection,
  troopCards,
  type DispatchArmyCard,
} from '../src/core/dispatch';

/** 시작 부대(장창병)의 팀 카드 id. */
const MAIN_ARMY_ID = squadCardId('long_spear');
import { BATTLE_LOG_LIMIT, battleCard, battleDurationMs, battleLog, FALLBACK_ROUND_MS, recordBattle } from '../src/core/battle-log';
import { buildReplayTimeline } from '../src/core/battle-replay';
import { productionInfo, PRODUCTION_TABS } from '../src/core/production';
import { openPendingChests, pendingChests } from '../src/core/treasure';
import { neighbors } from '../src/core/mapgen';
import { attackTile } from '../src/core/combat';
import { getSkin, skinIds } from '../src/skins';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { buildChestPopup, filterTroops, parseTroopsTab } from '../src/ui/troops-panel';
import { buildProductionPopup } from '../src/ui/production-view';
import { buildDispatchModal } from '../src/ui/dispatch-view';
import { DEFAULT_UI_SETTINGS } from '../src/ui/model';
import type { BattleReport, GameState } from '../src/core/types';
import { corridor } from './support-territory';
import { useLegacyMarchSpeeds } from './support-legacy-march';

// 이 파일은 초소가 없는 쉬움 땅(예전 규칙)을 전제로 다른 규칙을 확인한다. 대표 요청(2026-12-26)으로 모든 무주지에 초소가 생겼으므로,
// 이 파일 안에서만 예전 값(입문1부터 수비군)으로 돌려 둔다. 새 규칙은 tests/owner-feedback-12.test.ts 가 확인한다.
const LEGACY_GUARDS = specs.territory.tileLevel.guards;
const LEGACY_FROM = LEGACY_GUARDS.fromLevel;
beforeAll(() => {
  LEGACY_GUARDS.fromLevel = 6;
});
afterAll(() => {
  LEGACY_GUARDS.fromLevel = LEGACY_FROM;
});

useLegacyMarchSpeeds();

/**
 * 9만 에이커식 화면 4종: `군대 선택` 출정 모달 · 보물상자 2단계 · `전투 보고` 탭 · `생산량 정보`.
 */

function started(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  state.resources.food = 50_000;
  state.resources.wood = 50_000;
  state.resources.stone = 50_000;
  state.army[0].count = 12;
  return state;
}

function ctxOf(state: GameState, acts: string[] = [], skinId = 'korea'): PanelContext {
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

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
});

describe('출정 모달 로직(군대 선택)', () => {
  it('행군 시간은 MM:SS, 1시간 이상이면 H:MM:SS', () => {
    expect(fmtMarchClock(0)).toBe('00:00');
    expect(fmtMarchClock(65)).toBe('01:05');
    expect(fmtMarchClock(406)).toBe('06:46');
    expect(fmtMarchClock(3725)).toBe('1:02:05');
    expect(fmtMarchClock(12.2)).toBe('00:13');
  });

  it('난이도 배지는 영토 레벨 단계(쉬움·입문·일반…) 이름과 세부 표기를 준다', () => {
    const state = started();
    const idx = state.tiles.findIndex((t) => t.owner === null);
    const badge = difficultyBadge(state, idx);
    const { tier, sub } = tileLevelTier(tileLevel(state, idx));
    expect(badge).toMatchObject({ id: tier.id, name: tier.name, label: `${tier.name}${sub}`, color: tier.color });
  });

  it('적 영지 → 공격, 무주지 → 점령. 출전 부대(1팀)는 고를 수 있고 행군 시간이 실제 경로와 같다', () => {
    const state = started();
    const { enemy } = corridor(state, 6);
    expect(dispatchKind(state, enemy)).toBe('attack');
    expect(dispatchKind(state, state.tiles.findIndex((t) => t.owner === null))).toBe('claim');
    const cards = dispatchArmies(state, enemy);
    const main = cards[0];
    expect(main).toMatchObject({ id: MAIN_ARMY_ID, name: '1팀', selectable: true, reason: null });
    expect(main.location).toContain('본성');
    expect(main.units.reduce((n, u) => n + u.count, 0)).toBe(12);
    expect(main.marchSeconds).toBe(406); // 7칸 × 58초
    expect(defaultSelection(cards)).toEqual([MAIN_ARMY_ID]);
  });

  it('주둔군은 카드로 보이지만 고를 수 없고, 선택은 5팀을 넘지 않는다', () => {
    const state = started();
    const { enemy, end } = corridor(state, 6);
    const holding = ensureHolding(state, end);
    holding.garrison.push({ soldierId: 'long_spear', level: 1, count: 5 });
    const cards = dispatchArmies(state, enemy);
    expect(cards).toHaveLength(2);
    expect(cards[1]).toMatchObject({ id: `garrison:${end}`, selectable: false });
    expect(cards[1].marchSeconds).toBeGreaterThan(0);
    // 고를 수 없는 카드 토글은 무시
    expect(toggleSelection(cards, [], cards[1].id)).toEqual([]);
    // 토글 on/off
    expect(toggleSelection(cards, [], MAIN_ARMY_ID)).toEqual([MAIN_ARMY_ID]);
    expect(toggleSelection(cards, [MAIN_ARMY_ID], MAIN_ARMY_ID)).toEqual([]);
    // 상한
    const many: DispatchArmyCard[] = Array.from({ length: 7 }, (_, i) => ({ ...cards[0], id: `t${i}` }));
    let sel: string[] = [];
    for (const c of many) sel = toggleSelection(many, sel, c.id);
    expect(sel).toHaveLength(DISPATCH_MAX);
  });

  it('행군 중이면 1팀은 고를 수 없고 사유가 뜬다', () => {
    const state = started();
    const { enemy } = corridor(state, 6);
    state.marches.push({ id: 99, kind: 'return', from: 0, to: capitalIndex(state), via: null, departAt: 0, arriveAt: 1e9, secondsPerTile: 58, tiles: 1, fastTiles: 0, speedMul: 1, baseSeconds: 58, usesArmy: true, troops: [], path: [] });
    const [main] = dispatchArmies(state, enemy);
    expect(main.selectable).toBe(false);
    expect(main.reason).toBe('부대가 행군 중');
    expect(main.location).toBe('행군 중');
  });

  it('[예측]은 결정론이고 상태를 바꾸지 않는다. 지키는 병력이 없으면 승률 100%', () => {
    const state = started();
    const { enemy } = corridor(state, 6);
    const before = JSON.stringify({ army: state.army, res: state.resources, last: state.lastReport, log: state.log.length });
    const a = predictBattle(state, enemy);
    const b = predictBattle(state, enemy);
    expect(a).toEqual(b);
    expect(JSON.stringify({ army: state.army, res: state.resources, last: state.lastReport, log: state.log.length })).toBe(before);
    expect(a.samples).toBeGreaterThan(0);
    expect(a.winRate).toBeGreaterThanOrEqual(0);
    expect(a.winRate).toBeLessThanOrEqual(1);
    expect(a.avgLosses).toBeLessThanOrEqual(a.armyUnits);
    expect(a.avgKills).toBeLessThanOrEqual(a.enemyUnits);
    const empty = state.tiles.find((t) => t.owner === null && !t.beast && !tileGuards(state, t.index))!;
    expect(predictBattle(state, empty.index)).toMatchObject({ samples: 0, winRate: 1, avgLosses: 0, verdict: '압승' });
    expect(predictionVerdict(0.5)).toBe('접전');
    expect(predictionVerdict(0.05)).toBe('무리');
  });
});

describe('전투 보고 기록', () => {
  it('적 영지를 치면 기록이 남고, 카드 값은 플레이어 기준이다', () => {
    const state = started();
    const { enemy: target } = corridor(state, 3);
    state.army[0].count = 60;
    attackTile(state, target);
    const log = battleLog(state);
    expect(log).toHaveLength(1);
    expect(log[0].index).toBe(target);
    const card = battleCard(state, log[0]);
    const r = log[0].report;
    expect(card).toMatchObject({ won: r.won, defense: false, kills: r.defenderLosses, deaths: r.attackerLosses, armies: r.attackerSquads.length, replayable: true });
    expect(card.durationMs).toBe(buildReplayTimeline(r).duration);
    expect(card.durationMs).toBeGreaterThan(0);
  });

  it('방어전 카드는 승패·처치·사망을 뒤집고, 명단 없는 예전 보고서는 합 수로 시간을 어림한다', () => {
    const state = started();
    const report = { ...(state.lastReport ?? {}), won: true, defense: true, rounds: 4, attackerLosses: 7, defenderLosses: 2, attackerSquads: [], defenderSquads: [{}, {}], lines: [] } as unknown as BattleReport;
    const entry = recordBattle(state, report, capitalIndex(state))!;
    const card = battleCard(state, entry);
    expect(card).toMatchObject({ won: false, defense: true, kills: 7, deaths: 2, armies: 2, replayable: false });
    expect(battleDurationMs(report)).toBe(4 * FALLBACK_ROUND_MS);
    // 같은 보고서는 두 번 넣지 않는다
    expect(recordBattle(state, report, 0)).toBeNull();
  });

  it(`최근 ${BATTLE_LOG_LIMIT}건만 남기고, 세이브에는 넣지 않는다(세션 메모리 전용)`, () => {
    const state = started();
    for (let i = 0; i < BATTLE_LOG_LIMIT + 3; i += 1) recordBattle(state, { won: true, rounds: 1, lines: [] } as unknown as BattleReport, i);
    expect(battleLog(state)).toHaveLength(BATTLE_LOG_LIMIT);
    expect(battleLog(state)[0].index).toBe(BATTLE_LOG_LIMIT + 2);
    expect(serializeState(state)).not.toContain('"battleLog"');
    const loaded = migrate(deserializeState(serializeState(state))!)!;
    expect(loaded.battleLog).toEqual([]);
    expect(loaded.battleSeq).toBe(1);
  });
});

describe('생산량 정보', () => {
  it('기본 + 자원지 − 병사 식량 소비 = 총 생산량이고, 실제 시간당 생산·유지비와 맞는다', () => {
    const state = started();
    // 내 땅 옆 자원지 몇 곳을 내 것으로
    let n = 0;
    for (const tile of state.tiles) {
      if (n >= 4) break;
      if (tile.owner === null && tile.plot) {
        tile.owner = state.playerId;
        n += 1;
      }
    }
    addReserve(state, 'long_spear', 5, 1);
    const hourly = hourlyProduction(state);
    for (const res of PRODUCTION_TABS) {
      const info = productionInfo(state, res);
      expect(info.baseRate + info.plotRate - info.upkeep).toBeCloseTo(info.totalRate, 0);
      const upkeep = res === 'food' ? armyUpkeepPerHour(state) : 0;
      expect(info.totalRate).toBeCloseTo(hourly[res] - upkeep, 0);
      expect(info.cap).toBe(storageCapFor(state, res));
      expect(info.amount).toBe(Math.floor(state.resources[res]));
      const plotSum = info.rows.filter((r) => r.kind === 'plot').reduce((s, r) => s + r.perUnit * r.count, 0);
      expect(plotSum).toBeCloseTo(info.plotRate, 0);
    }
    expect(productionInfo(state, 'food').upkeep).toBeCloseTo(armyUpkeepPerHour(state), 6);
    expect(productionInfo(state, 'wood').upkeep).toBe(0);
  });

  it('외부 영토 자원 건물은 건물 행으로 들어가고 수량이 합쳐진다', () => {
    const state = started();
    const { end } = corridor(state, 3);
    // 농장은 식량 자원지 칸에만: Lv.3 식량 자원지에 농장 Lv.2 → 칸 합계 10 + 10×2 = 30, 자원지만 6 → 건물 몫 24
    state.tiles[end].plot = { ...(state.tiles[end].plot ?? { kind: 'crop', level: 3 }), kind: 'crop', level: 3 } as NonNullable<(typeof state.tiles)[number]['plot']>;
    const farm = ensureHolding(state, end);
    farm.buildings.push({ id: 'farm', cell: 0, level: 2, buildEndsAt: null });
    const info = productionInfo(state, 'food');
    const row = info.rows.find((r) => r.kind === 'building')!;
    expect(row).toMatchObject({ name: '농장', level: 2, count: 1 });
    expect(row.perUnit).toBeCloseTo(24, 6);
    expect(info.baseRate).toBeGreaterThanOrEqual(row.total);
  });
});

describe('화면: 군대 창 · 보물상자 · 생산량 · 출정 모달 (스킨 3종)', () => {
  for (const skinId of skinIds()) {
    it(`${skinId}: [모든 군대]|[영지]|[전투 보고] 탭과 팀 카드·보물상자 링크`, () => {
      const state = started();
      const target = state.tiles.find((t) => t.owner === null && !t.beast && !tileGuards(state, t.index) && neighbors(t.index, state.mapSpec.grid.mvpWidth, state.mapSpec.grid.mvpHeight).some((nb) => state.tiles[nb].owner === state.playerId))!;
      claimTile(state, target.index);
      expect(pendingChests(state)).toHaveLength(1);
      const acts: string[] = [];
      const result = panelFor('troops', ctxOf(state, acts, skinId));
      expect(result.tabs.map((t) => t.label)).toEqual(['모든 군대', '영지', '전투 보고']);
      expect(result.activeTab).toBe('armies');
      const card = result.body.querySelector(`.troop-card[data-troop="${MAIN_ARMY_ID}"]`) as HTMLElement;
      expect(card.querySelector('.troop-name')?.textContent).toBe('1팀');
      expect(card.querySelectorAll('.troop-unit').length).toBe(state.army.length);
      const link = card.querySelector('.chest-link') as HTMLButtonElement;
      expect(link.textContent).toBe('보물상자*1 획득');
      link.click();
      expect(acts).toEqual(['chest:popup']);
      // 필터 칩
      const chips = [...result.body.querySelectorAll<HTMLButtonElement>('.troops-chip')].map((b) => b.textContent);
      expect(chips).toEqual(['모든 군대', '현재 지역의 군대']);
      // 영지 탭은 자리만
      expect(panelFor('troops', ctxOf(state, [], skinId), 'territory').activeTab).toBe('territory');
    });

    it(`${skinId}: 생산량 정보 팝업 표·합계·탭`, () => {
      const state = started();
      const tabs: string[] = [];
      const node = buildProductionPopup(getSkin(skinId), state, 'food', { tab: (r) => tabs.push(r), close: () => {} });
      expect(node.querySelector('h3')?.textContent).toBe('생산량 정보');
      expect([...node.querySelectorAll('.production-table th')].map((th) => th.textContent?.replace(/^.* /, ''))).toEqual(['자원지/건물', '생산량', '수량']);
      expect([...node.querySelectorAll<HTMLElement>('.production-sum')].map((x) => x.dataset.sum)).toEqual(['base', 'plot', 'upkeep', 'total', 'stock']);
      expect(node.querySelector('[data-sum="stock"] b')?.textContent).toBe(`${Math.floor(state.resources.food)}/${storageCapFor(state, 'food')}`);
      const tabBtns = [...node.querySelectorAll<HTMLButtonElement>('.production-tab')];
      expect(tabBtns).toHaveLength(3);
      tabBtns[1].click();
      expect(tabs).toEqual(['wood']);
      const wood = buildProductionPopup(getSkin(skinId), state, 'wood', { tab: () => {}, close: () => {} });
      expect(wood.querySelector('[data-sum="upkeep"]')).toBeNull();
    });
  }

  it('보물상자 팝업: 1단계 [열기] → 2단계 획득 자원 + [수령]', () => {
    const state = started();
    const target = state.tiles.find((t) => t.owner === null && !t.beast && !tileGuards(state, t.index) && neighbors(t.index, state.mapSpec.grid.mvpWidth, state.mapSpec.grid.mvpHeight).some((nb) => state.tiles[nb].owner === state.playerId))!;
    claimTile(state, target.index);
    const calls: string[] = [];
    const handlers = { open: () => calls.push('open'), claim: () => calls.push('claim'), close: () => calls.push('close') };
    const step1 = buildChestPopup(getSkin('korea'), state, handlers);
    expect((step1.querySelector('.chest-popup') as HTMLElement).dataset.step).toBe('closed');
    expect(step1.querySelectorAll('.chest-cell')).toHaveLength(1);
    (step1.querySelector('[data-action="chest-open"]') as HTMLButtonElement).click();
    openPendingChests(state);
    const step2 = buildChestPopup(getSkin('korea'), state, handlers);
    expect((step2.querySelector('.chest-popup') as HTMLElement).dataset.step).toBe('opened');
    expect(step2.querySelectorAll('.chest-reward').length).toBeGreaterThan(0);
    (step2.querySelector('[data-action="chest-claim"]') as HTMLButtonElement).click();
    expect(calls).toEqual(['open', 'claim']);
  });

  it('출정 모달: 타일명·난이도 배지·체크박스 카드·선택함 N/5·[확인]·[예측]', () => {
    const state = started();
    const { enemy } = corridor(state, 6);
    const calls: string[] = [];
    const node = buildDispatchModal(getSkin('korea'), state, { index: enemy, selected: [MAIN_ARMY_ID], prediction: null }, {
      toggle: (id) => calls.push(`toggle:${id}`),
      confirm: () => calls.push('confirm'),
      predict: () => calls.push('predict'),
      closePrediction: () => calls.push('closePrediction'),
      close: () => calls.push('close'),
    });
    expect(node.querySelector('.dispatch-title')?.textContent).toBe('군대 선택');
    expect(node.querySelector('.dispatch-level')?.textContent).toBe(difficultyBadge(state, enemy).name);
    expect(node.querySelector('.dispatch-card .dispatch-time b')?.textContent).toBe('06:46');
    expect(node.querySelector('.dispatch-count')?.textContent).toBe('선택함: 1/5');
    (node.querySelector('[data-action="dispatch-predict"]') as HTMLButtonElement).click();
    (node.querySelector('[data-action="dispatch-confirm"]') as HTMLButtonElement).click();
    const box = node.querySelector('.dispatch-check') as HTMLInputElement;
    box.dispatchEvent(new Event('change'));
    expect(calls).toEqual(['predict', 'confirm', `toggle:${MAIN_ARMY_ID}`]);
    // 아무것도 안 고르면 [확인] 비활성
    const none = buildDispatchModal(getSkin('korea'), state, { index: enemy, selected: [], prediction: predictBattle(state, enemy) }, {
      toggle: () => {},
      confirm: () => {},
      predict: () => {},
      closePrediction: () => {},
      close: () => {},
    });
    expect((none.querySelector('[data-action="dispatch-confirm"]') as HTMLButtonElement).disabled).toBe(true);
    expect(none.querySelector('.dispatch-predict .predict-rate b')?.textContent).toMatch(/^\d+%$/);
  });

  it('탭 문자열 해석과 현재 지역 필터', () => {
    expect(parseTroopsTab(undefined)).toEqual({ tab: 'armies', filter: 'all' });
    expect(parseTroopsTab('armies:local')).toEqual({ tab: 'armies', filter: 'local' });
    expect(parseTroopsTab('reports')).toEqual({ tab: 'reports', filter: 'all' });
    const state = started();
    const cards = troopCards(state);
    expect(cards[0].local).toBe(true);
    expect(filterTroops(cards, 'local')).toHaveLength(1);
  });
});

type AppInternals = { selectTile(index: number): void; tick(): void; state: GameState };

async function loadApp(state: GameState): Promise<{ root: HTMLElement; internals: AppInternals }> {
  await saveGame(state, new BrowserStorage());
  const root = document.getElementById('app') as HTMLElement;
  const app = new App(root);
  await app.start();
  const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
  load.click();
  await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
  return { root, internals: app as unknown as AppInternals };
}

describe('App 흐름', () => {
  it('[점령] → 군대 선택 → [예측] → [확인] 출정 → 도착 후 전투 보고 [다시보기]·[통계]', async () => {
    const state = started();
    const { enemy } = corridor(state, 6);
    const { root, internals } = await loadApp(state);
    internals.selectTile(enemy);
    [...root.querySelectorAll<HTMLButtonElement>('.popup .toggle-btn')].find((b) => b.textContent?.includes('정복'))!.click();
    expect(internals.state.marches).toHaveLength(0);
    expect(root.querySelector('.dispatch-modal')).toBeTruthy();
    (root.querySelector('[data-action="dispatch-predict"]') as HTMLButtonElement).click();
    expect(root.querySelector('.dispatch-predict')).toBeTruthy();
    (root.querySelector('[data-action="dispatch-confirm"]') as HTMLButtonElement).click();
    expect(root.querySelector('.dispatch-modal')).toBeNull();
    expect(internals.state.marches[0]).toMatchObject({ kind: 'attack', to: enemy });
    // 도착 → 전투
    advanceTime(internals.state, 30);
    expect(battleLog(internals.state).length).toBeGreaterThan(0);
    // 군대 버튼 → 전투 보고 탭
    (root.querySelector('.world-dock [data-action="open:troops"]') as HTMLButtonElement).click();
    const tab = [...root.querySelectorAll<HTMLButtonElement>('.modal-tabs button')].find((b) => b.textContent?.includes('전투 보고'))!;
    tab.click();
    const report = root.querySelector('.report-card') as HTMLElement;
    expect(report.querySelector('.report-badge')?.textContent).toMatch(/승리|패배/);
    expect([...report.querySelectorAll('.report-stat-label')].map((x) => x.textContent)).toEqual(['전투 소요 시간', '참전 군대 수', '처치 수', '사망 수']);
    (report.querySelector('[data-action="report-replay"]') as HTMLButtonElement).click();
    expect(root.querySelector('.battle-overlay .battle-replay')).toBeTruthy();
    expect((root.querySelector('.battle-replay') as HTMLElement).dataset.tab).toBe('field');
    (root.querySelector('[data-action="close-battle"]') as HTMLButtonElement).click();
    (root.querySelector('.world-dock [data-action="open:troops"]') as HTMLButtonElement).click();
    [...root.querySelectorAll<HTMLButtonElement>('.modal-tabs button')].find((b) => b.textContent?.includes('전투 보고'))!.click();
    (root.querySelector('[data-action="report-stats"]') as HTMLButtonElement).click();
    expect((root.querySelector('.battle-replay') as HTMLElement).dataset.tab).toBe('stats');
  });

  it('자원바를 누르면 생산량 정보가 뜨고 탭으로 자원을 바꾼다', async () => {
    const state = started();
    const { root } = await loadApp(state);
    (root.querySelector('.res-row[data-res="wood"]') as HTMLElement).click();
    expect((root.querySelector('.production-popup') as HTMLElement).dataset.resource).toBe('wood');
    (root.querySelector('.production-tab[data-tab="stone"]') as HTMLButtonElement).click();
    expect((root.querySelector('.production-popup') as HTMLElement).dataset.resource).toBe('stone');
    (root.querySelector('[data-action="production-close"]') as HTMLButtonElement).click();
    expect(root.querySelector('.production-popup')).toBeNull();
  });

  it('점령 후 보물상자 링크 → [열기] → [수령] 하면 상자가 사라지고 자원은 다시 더해지지 않는다', async () => {
    const state = started();
    const { root, internals } = await loadApp(state);
    const s = internals.state;
    const target = s.tiles.find((t) => t.owner === null && !t.beast && !tileGuards(s, t.index) && neighbors(t.index, s.mapSpec.grid.mvpWidth, s.mapSpec.grid.mvpHeight).some((nb) => s.tiles[nb].owner === s.playerId))!;
    claimTile(s, target.index);
    const after = { ...s.resources };
    (root.querySelector('.world-dock [data-action="open:troops"]') as HTMLButtonElement).click();
    (root.querySelector('.chest-link') as HTMLButtonElement).click();
    expect((root.querySelector('.chest-popup') as HTMLElement).dataset.step).toBe('closed');
    (root.querySelector('[data-action="chest-open"]') as HTMLButtonElement).click();
    expect((root.querySelector('.chest-popup') as HTMLElement).dataset.step).toBe('opened');
    (root.querySelector('[data-action="chest-claim"]') as HTMLButtonElement).click();
    expect(root.querySelector('.chest-popup')).toBeNull();
    expect(pendingChests(s)).toHaveLength(0);
    expect(s.resources).toEqual(after);
    expect(root.querySelector('.chest-link')).toBeNull();
  });
});
