// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureDiplomacy, giftToFaction } from '../src/core/embassy';
import { chooseStart, createGame } from '../src/core/game';
import { buildingOf } from '../src/core/management';
import { quoteAllyTrade } from '../src/core/market';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { AppV2 } from '../src/ui-v2/app-v2';
import { applyDipQuery, buildDiplomacyWindow, diplomacyUi, diplomacyWindowModel, resetDiplomacyUi } from '../src/ui-v2/diplomacy-window';
import { buildingStats, buildingTabs } from '../src/ui-v2/interior-model';
import { buildMarketWindow, marketStep, marketUi, marketWindowModel, maxTradeAmount, resetMarketUi } from '../src/ui-v2/market-window';
import { isAllyTile, tileCardModel } from '../src/ui-v2/world-model';

/** v2 예조 `외교` 탭 · 저잣거리 `거래` 탭. */

const skin = getSkin('korea');

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function aiIds(state: GameState): string[] {
  return state.factions.filter((f) => f.kind === 'ai' && !f.eliminatedAt).map((f) => f.id);
}

function setRel(state: GameState, id: string, patch: Record<string, unknown>): void {
  const d = ensureDiplomacy(state);
  d.relations[id] = { ...d.relations[id], ...patch };
}

function withLevels(state: GameState, embassy: number, market = 0): GameState {
  buildingOf(state, 'capital').level = Math.max(10, embassy, market);
  buildingOf(state, 'embassy').level = embassy;
  buildingOf(state, 'unionMarket').level = market;
  return state;
}

function handlers(acts: string[] = []) {
  return { act: (a: string) => acts.push(a), tab: () => undefined, close: () => undefined };
}

beforeEach(() => {
  resetDiplomacyUi();
  resetMarketUi();
});

describe('건물 탭·정보', () => {
  it('예조 = [건물 정보][외교], 저잣거리 = [건물 정보][거래]', () => {
    expect(buildingTabs('embassy').map((t) => t.id)).toEqual(['info', 'diplo']);
    expect(buildingTabs('unionMarket').map((t) => t.id)).toEqual(['info', 'trade']);
  });

  it('건물 정보 비교표: 예조 동맹 수(1/5/10레벨 1/2/3곳)·혼인·인질, 저잣거리 수수료·하루 거래량', () => {
    const state = playing();
    expect(buildingStats(state, 'embassy', 1)[0]).toEqual({ label: '동맹 수', value: '1' });
    expect(buildingStats(state, 'embassy', 5)[0].value).toBe('2');
    expect(buildingStats(state, 'embassy', 9)[1]).toEqual({ label: '혼인·인질 동맹', value: '불가' });
    expect(buildingStats(state, 'embassy', 10)).toEqual([
      { label: '동맹 수', value: '3' },
      { label: '혼인·인질 동맹', value: '가능' },
    ]);
    expect(buildingStats(state, 'unionMarket', 1)).toEqual([
      { label: '수수료', value: '30%' },
      { label: '하루 거래량', value: '100' },
    ]);
    expect(buildingStats(state, 'unionMarket', 20)[0].value).toBe('11%');
  });
});

describe('외교 탭', () => {
  it('예조가 없으면 안내 + 선물·제안 모두 회색(이유: 예조를 먼저 지어야 합니다)', () => {
    const state = withLevels(playing(), 0);
    const m = diplomacyWindowModel(skin, state);
    expect(m.gate).toMatch(/예조를 먼저/);
    expect(m.slots).toBe(0);
    const d = m.detail!;
    for (const a of [...d.gifts, ...d.treaties]) {
      expect(a.ok).toBe(false);
      expect(a.reason).toBe('예조를 먼저 지어야 합니다');
    }
  });

  it('목록: 살아 있는 AI 세력 전부, 동맹 → 불가침 → 거리 순, 필터 개수', () => {
    const state = withLevels(playing(), 5);
    const [a, b, c] = aiIds(state);
    setRel(state, c, { relation: 70, allied: true });
    setRel(state, b, { relation: 35, nonAggressionUntil: state.clockMinutes + 600 });
    setRel(state, a, { relation: -50 });
    const m = diplomacyWindowModel(skin, state);
    expect(m.rows).toHaveLength(aiIds(state).length);
    expect(m.rows[0]).toMatchObject({ id: c, status: 'ally', statusLabel: '동맹' });
    expect(m.rows[1]).toMatchObject({ id: b, status: 'pact' });
    expect(m.counts).toMatchObject({ all: aiIds(state).length, ally: 1, pact: 1, hostile: 1 });
    expect(m.allies).toBe(1);
    expect(m.slots).toBe(2);
    diplomacyUi.filter = 'hostile';
    const hostile = diplomacyWindowModel(skin, state);
    expect(hostile.rows.map((r) => r.id)).toEqual([a]);
    expect(hostile.detail?.id).toBe(c); // 고른 세력은 필터가 바뀌어도 유지
  });

  it('제안 미리보기: 우호도·신의 부족은 숫자로, 문턱을 넘으면 버튼이 켜진다', () => {
    const state = withLevels(playing(), 1);
    const [id] = aiIds(state);
    diplomacyUi.selected = id;
    setRel(state, id, { relation: 35, trust: 70 });
    let d = diplomacyWindowModel(skin, state).detail!;
    expect(d.treaties.find((x) => x.id === 'pact')).toMatchObject({ ok: true, action: `dip:pact:${id}` });
    expect(d.treaties.find((x) => x.id === 'ally')?.reason).toBe('우호도 부족(35/60)');
    setRel(state, id, { relation: 65, trust: 30 });
    d = diplomacyWindowModel(skin, state).detail!;
    expect(d.treaties.find((x) => x.id === 'ally')?.reason).toBe('신의 부족(30/40)');
    setRel(state, id, { trust: 70 });
    d = diplomacyWindowModel(skin, state).detail!;
    expect(d.treaties.find((x) => x.id === 'ally')?.ok).toBe(true);
  });

  it('예조 Lv.1 은 동맹 1곳: 두 번째 동맹은 `동맹 수가 가득 찼습니다`', () => {
    const state = withLevels(playing(), 1);
    const [a, b] = aiIds(state);
    setRel(state, a, { relation: 70, allied: true });
    setRel(state, b, { relation: 70, trust: 70 });
    diplomacyUi.selected = b;
    const ally = diplomacyWindowModel(skin, state).detail!.treaties.find((x) => x.id === 'ally')!;
    expect(ally.ok).toBe(false);
    expect(ally.reason).toMatch(/동맹 수가 가득/);
  });

  it('선물은 세력마다 하루 1번: 보낸 뒤 세 버튼 모두 `오늘은 이미 선물했습니다`', () => {
    const state = withLevels(playing(), 1);
    const [id] = aiIds(state);
    state.resources.food = 5000;
    diplomacyUi.selected = id;
    expect(diplomacyWindowModel(skin, state).detail!.gifts.find((g) => g.id === 'gift-food')?.ok).toBe(true);
    expect(giftToFaction(state, id, 'food').ok).toBe(true);
    const d = diplomacyWindowModel(skin, state).detail!;
    expect(d.gifts.every((g) => !g.ok && g.reason === '오늘은 이미 선물했습니다')).toBe(true);
    expect(d.giftNote).toMatch(/오늘은 이미/);
  });

  it('동맹: 혼인·인질은 예조 Lv.10부터, 동맹 파기 버튼 → 확인 팝업 → dip:dissolve-yes', () => {
    const state = withLevels(playing(), 5);
    const [id] = aiIds(state);
    setRel(state, id, { relation: 70, trust: 70, allied: true });
    diplomacyUi.selected = id;
    let d = diplomacyWindowModel(skin, state).detail!;
    expect(d.treaties.map((x) => x.id)).toEqual(['marriage', 'hostage-heir', 'hostage-branch']);
    expect(d.treaties.every((x) => x.reason === '예조 Lv.10부터')).toBe(true);
    buildingOf(state, 'embassy').level = 10;
    d = diplomacyWindowModel(skin, state).detail!;
    expect(d.treaties.find((x) => x.id === 'hostage-heir')).toMatchObject({ ok: true, action: `dip:hostage:heir:${id}` });
    expect(d.dissolve?.action).toBe(`dip:dissolve:${id}`);

    const acts: string[] = [];
    const win = buildDiplomacyWindow(skin, diplomacyWindowModel(skin, state), buildingTabs('embassy'), handlers(acts));
    win.querySelector<HTMLButtonElement>('.dp-btn[data-id="dissolve"]')!.click();
    expect(acts).toEqual([`dip:dissolve:${id}`]);
    diplomacyUi.confirm = id;
    const m = diplomacyWindowModel(skin, state);
    expect(m.confirm?.title).toMatch(/동맹을 파기할까요/);
    const pop = buildDiplomacyWindow(skin, m, buildingTabs('embassy'), handlers(acts));
    pop.querySelector<HTMLButtonElement>('.dp-confirm-yes')!.click();
    pop.querySelector<HTMLButtonElement>('.dp-confirm-no')!.click();
    expect(acts.slice(1)).toEqual([`dip:dissolve-yes:${id}`, 'dip:cancel']);
  });

  it('공동 공격: 함께 칠 땅(가장 가까운 칸 또는 지도에서 고른 칸)·동맹별 수락 확률·보낼 병력, 병력이 모자라면 이유', () => {
    const state = withLevels(playing(), 5);
    const [ally, target] = aiIds(state);
    setRel(state, ally, { relation: 70, trust: 80, allied: true });
    state.factions.find((f) => f.id === ally)!.troops = 20;
    diplomacyUi.selected = target;
    let d = diplomacyWindowModel(skin, state).detail!;
    expect(d.jointTarget).not.toBeNull();
    expect(state.tiles[d.jointTarget!.index].owner).toBe(target);
    expect(d.joint).toHaveLength(1);
    expect(d.joint[0]).toMatchObject({ allyId: ally, chancePct: 40, troops: 12, ok: true, action: `dip:joint:${d.jointTarget!.index}|${ally}` });
    const other = state.tiles.find((t) => t.owner === target && t.index !== d.jointTarget!.index)!;
    diplomacyUi.target = other.index;
    expect(diplomacyWindowModel(skin, state).detail!.jointTarget?.index).toBe(other.index);
    state.factions.find((f) => f.id === ally)!.troops = 3;
    d = diplomacyWindowModel(skin, state).detail!;
    expect(d.joint[0]).toMatchObject({ ok: false, reason: '동맹의 병력이 부족합니다' });
  });

  it('진행 중인 공동 공격은 동맹·대상 세력 상세에 한 줄로 보인다', () => {
    const state = withLevels(playing(), 5);
    const [ally, target] = aiIds(state);
    const index = state.tiles.findIndex((t) => t.owner === target);
    state.jointAttacks = [
      { id: 1, allyId: ally, targetIndex: index, targetOwner: target, troops: 9, requestedAt: 0, arriveAt: state.clockMinutes * 60 + 1800, marching: true, defendersLeft: 3, capturedBy: null, expiresAt: 0 },
    ];
    setRel(state, ally, { relation: 70, allied: true });
    diplomacyUi.selected = target;
    const st = diplomacyWindowModel(skin, state).detail!.jointStatus;
    expect(st).toHaveLength(1);
    expect(st[0].tone).toBe('march');
    expect(st[0].text).toContain('9기');
    expect(st[0].text).toContain('남은 수비군 3기');
  });

  it('검색: 이름에 검색어가 없는 줄을 숨긴다', () => {
    const state = withLevels(playing(), 1);
    const m = diplomacyWindowModel(skin, state);
    const win = buildDiplomacyWindow(skin, m, buildingTabs('embassy'), handlers());
    const list = win.querySelector<HTMLElement>('.dp-list')!;
    const name = m.rows[1].name;
    const shown = applyDipQuery(list, name);
    expect(shown).toBeGreaterThanOrEqual(1);
    expect([...list.querySelectorAll<HTMLElement>('.dp-row')].filter((r) => !r.hidden).every((r) => r.dataset.name?.includes(name))).toBe(true);
    expect(applyDipQuery(list, '없는세력이름')).toBe(0);
    expect(list.querySelector<HTMLElement>('.dp-empty')!.hidden).toBe(false);
  });
});

describe('저잣거리 거래 탭', () => {
  it('저잣거리가 없으면 안내, 동맹이 없으면 `예조로 가기`', () => {
    const state = withLevels(playing(), 1, 0);
    expect(marketWindowModel(skin, state).gate).toMatch(/저잣거리를 먼저/);
    buildingOf(state, 'unionMarket').level = 1;
    const m = marketWindowModel(skin, state);
    expect(m.gate).toBeNull();
    expect(m.noAlly).toMatch(/동맹이 없습니다/);
    expect(m.action).toBeNull();
    const acts: string[] = [];
    buildMarketWindow(skin, m, buildingTabs('unionMarket'), handlers(acts)).querySelector<HTMLButtonElement>('.mk-to-embassy')!.click();
    expect(acts).toEqual(['mkt:embassy']);
  });

  it('견적은 core 와 같고, 최대 수량은 거래가 되는 가장 큰 양', () => {
    const state = withLevels(playing(), 1, 5);
    const [id] = aiIds(state);
    setRel(state, id, { relation: 70, allied: true, personality: 'merchant' });
    // 경제 배율 1/10: 하루 거래량 Lv.5 = 500
    Object.assign(state.resources, { food: 300, iron: 40 });
    marketUi.give = 'food';
    marketUi.want = 'iron';
    marketUi.amount = 100;
    const m = marketWindowModel(skin, state);
    expect(m.allies[0]).toMatchObject({ id, feePct: 21, selected: true });
    expect(m.limit).toBe(500);
    expect(m.quote).toEqual(quoteAllyTrade(state, id, 'food', 100, 'iron'));
    expect(m.quote?.receive).toBe(19); // 100 × 1 × 0.79 ÷ 4
    expect(m.action).toBe(`mkt:go:food:100:iron:${id}`);
    expect(m.leftAfter).toBe(400);
    const max = maxTradeAmount(state, id, 'food', 'iron');
    expect(quoteAllyTrade(state, id, 'food', max, 'iron').ok).toBe(true);
    expect(quoteAllyTrade(state, id, 'food', max + 1, 'iron').ok).toBe(false);
  });

  it('받을 양이 1 미만이면 최대 0 · 이유 표시, 같은 품목은 고를 수 없음', () => {
    const state = withLevels(playing(), 1, 1);
    const [id] = aiIds(state);
    setRel(state, id, { relation: 70, allied: true });
    marketUi.give = 'food';
    marketUi.want = 'levelUp';
    const m = marketWindowModel(skin, state);
    expect(m.max).toBe(0);
    expect(m.action).toBeNull();
    expect(m.reason).toBeTruthy();
    expect(m.want.find((c) => c.id === 'food')?.disabled).toBe(true);
    const win = buildMarketWindow(skin, m, buildingTabs('unionMarket'), handlers());
    expect(win.querySelector<HTMLButtonElement>('.mk-go')!.disabled).toBe(true);
    expect(win.querySelector('.mk-reason')?.textContent).toBe(m.reason);
  });

  it('수량 단위: 자원 10 · 철 5 · 동전 20 · 아이템 1 (경제 배율 1/10)', () => {
    expect(marketStep('food')).toBe(10);
    expect(marketStep('iron')).toBe(5);
    expect(marketStep('coin')).toBe(20);
    expect(marketStep('scroll')).toBe(1);
  });
});

describe('월드맵', () => {
  it('동맹 영지 판정 · 다른 세력 카드의 [외교]', () => {
    const state = playing();
    const index = state.tiles.findIndex((t) => t.owner && t.owner !== state.playerId);
    const owner = state.tiles[index].owner!;
    expect(isAllyTile(state, index)).toBe(false);
    setRel(state, owner, { allied: true });
    expect(isAllyTile(state, index)).toBe(true);
    expect(tileCardModel(skin, state, index)?.buttons.at(-1)).toMatchObject({ id: 'diplo', action: `diplo:${owner}` });
  });
});

describe('AppV2 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
  });

  async function boot(state: GameState): Promise<{ root: HTMLElement; app: AppV2 }> {
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    const load = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement;
    load.click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    (app as unknown as { enterTerritory(i: number): void }).enterTerritory(-1);
    return { root, app };
  }

  const live = (app: AppV2) => (app as unknown as { state: GameState }).state;
  const open = (app: AppV2, id: string, tab: string) => (app as unknown as { openSheet(s: unknown): void }).openSheet({ kind: 'info', id, tab });

  it('외교 탭: 세력 고르기 → 불가침 제안 → 동맹 제안 → 파기 확인 → 파기', async () => {
    const state = withLevels(playing(), 1);
    const id = aiIds(state)[2];
    setRel(state, id, { relation: 65, trust: 70 });
    const { root, app } = await boot(state);
    open(app, 'embassy', 'diplo');
    root.querySelector<HTMLButtonElement>(`.dp-row[data-faction="${id}"]`)!.click();
    expect(root.querySelector<HTMLElement>('.dp-detail')!.dataset.faction).toBe(id);
    root.querySelector<HTMLButtonElement>('.dp-btn[data-id="pact"]')!.click();
    expect(live(app).diplomacy!.relations[id].nonAggressionUntil).toBeGreaterThan(live(app).clockMinutes);
    root.querySelector<HTMLButtonElement>('.dp-btn[data-id="ally"]')!.click();
    expect(live(app).diplomacy!.relations[id].allied).toBe(true);
    root.querySelector<HTMLButtonElement>('.dp-btn[data-id="dissolve"]')!.click();
    expect(root.querySelector('.dp-confirm')).toBeTruthy();
    expect(live(app).diplomacy!.relations[id].allied).toBe(true);
    root.querySelector<HTMLButtonElement>('.dp-confirm-yes')!.click();
    expect(live(app).diplomacy!.relations[id].allied).toBe(false);
    expect(root.querySelector('.dp-confirm')).toBeNull();
  });

  it('거래 탭: 동맹 고르기 → 품목 → 최대 → 거래하면 자원이 오가고 남은 거래량이 준다', async () => {
    const state = withLevels(playing(), 1, 2);
    const id = aiIds(state)[1];
    setRel(state, id, { relation: 70, trust: 70, allied: true });
    Object.assign(state.resources, { food: 300, iron: 0 });
    const { root, app } = await boot(state);
    open(app, 'unionMarket', 'trade');
    root.querySelector<HTMLButtonElement>(`.mk-ally[data-faction="${id}"]`)!.click();
    root.querySelector<HTMLButtonElement>('.mk-items.is-want .mk-item[data-item="iron"]')!.click();
    root.querySelector<HTMLButtonElement>('.mk-max')!.click();
    const amount = Number(root.querySelector<HTMLInputElement>('.mk-amount')!.value);
    expect(amount).toBe(200); // Lv.2 하루 거래량 200 ÷ 식량 가치 1
    root.querySelector<HTMLButtonElement>('.mk-go')!.click();
    expect(live(app).resources.food).toBe(100);
    expect(live(app).resources.iron).toBe(Math.floor((200 * 0.71) / 4));
    expect(root.querySelector('.rw-count')?.textContent).toMatch(/0\/200/);
  });
});
