// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseStart, createGame } from '../src/core/game';
import { governanceOf } from '../src/core/governance';
import { buildingOf } from '../src/core/management';
import { BrowserStorage, saveGame } from '../src/core/save';
import type { GameState } from '../src/core/types';
import { getSkin } from '../src/skins';
import { policyEffect, specs } from '../src/spec';
import { AppV2 } from '../src/ui-v2/app-v2';
import { buildBuildingInfoWindow } from '../src/ui-v2/building-window';
import { buildGovernanceWindow, governanceUi, governanceWindowModel, resetGovernanceUi } from '../src/ui-v2/governance-window';
import { buildHospitalWindow, hospitalUi, hospitalWindowModel, resetHospitalUi } from '../src/ui-v2/hospital-window';
import { buildingInfoModel, buildingStats, buildingTabs, hospitalPill } from '../src/ui-v2/interior-model';
import { POLICY_ART_ROWS, POLICY_ART_SIZE, badgeRows, policyArtKey, policyBadge } from '../src/ui-v2/policy-art';

/** v2 거점 `내정` 탭 · 병원 `부상병 치료` 탭. */

const skin = getSkin('korea');

function playing(seed = 4242): GameState {
  const state = createGame('easy', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

function capitalAt(state: GameState, level: number): GameState {
  buildingOf(state, 'capital').level = level;
  return state;
}

function noopHandlers(acts: string[] = []) {
  return { act: (a: string) => acts.push(a), tab: () => undefined, close: () => undefined };
}

beforeEach(() => {
  resetGovernanceUi();
  resetHospitalUi();
});

describe('정책 아이콘', () => {
  it('자체 도트는 14×14, 배지는 6×6', () => {
    for (const rows of Object.values(POLICY_ART_ROWS)) {
      expect(rows).toHaveLength(POLICY_ART_SIZE);
      expect(new Set(rows.map((r) => r.length))).toEqual(new Set([POLICY_ART_SIZE]));
    }
    for (const kind of ['plus', 'up'] as const) expect(new Set(badgeRows(kind).map((r) => r.length))).toEqual(new Set([6]));
  });

  it('효과 종류로 그림·배지를 고른다(캡처: 특급 보상=상자, 풍성한 수확=밥그릇, 생존 정통=하트, 생생불식=십자, 야외 정복자=멧돼지)', () => {
    const byName = (name: string) => specs.policies.policies.find((p) => p.name === name)!.id;
    expect(policyArtKey(byName('특급 보상'))).toBe('chest');
    expect(policyArtKey(byName('풍성한 수확'))).toBe('bowl');
    expect(policyArtKey(byName('생존 정통'))).toBe('heart');
    expect(policyArtKey(byName('생생불식'))).toBe('cross');
    expect(policyArtKey(byName('야외 정복자'))).toBe('boar');
    expect(policyBadge(byName('풍성한 수확'))).toBe('plus');
    expect(policyBadge(byName('특급 보상'))).toBe('up');
    // 싱글모드에서 후보로 나오는 정책은 모두 그림이 정해져 있다
    for (const p of specs.policies.policies) if (policyEffect(p.id)?.kind !== 'inert') expect(policyArtKey(p.id)).not.toBe('scroll');
  });
});

describe('내정 탭', () => {
  it('거점 Lv.3 전: 6칸 모두 잠금, 팝업 없음, `거점 Lv.3 달성 시` 안내, 탭 NEW 없음', () => {
    const state = capitalAt(playing(), 2);
    const m = governanceWindowModel(skin, state);
    expect(m.slots.map((s) => [s.status, s.unlockLevel])).toEqual([
      ['locked', 3],
      ['locked', 5],
      ['locked', 7],
      ['locked', 10],
      ['locked', 15],
      ['locked', 20],
    ]);
    expect(m.popup).toBeNull();
    expect(m.hint).toMatch(/^거점 Lv\.3 /);
    expect(buildingTabs('capital', state)[1].badge).toBeNull();
  });

  it('거점 Lv.3: 첫 칸 NEW + 후보 3개 팝업 + 탭 NEW, 고르면 그 후보만 선택', () => {
    const state = capitalAt(playing(), 3);
    const m = governanceWindowModel(skin, state);
    expect(m.slots[0].status).toBe('open');
    expect(m.slots.slice(1).every((s) => s.status === 'locked')).toBe(true);
    expect(m.popup?.choices).toHaveLength(3);
    expect(m.popup?.picked).toBeNull();
    expect(m.popup?.reset).toMatchObject({ label: '무료 초기화', free: true, ok: true });
    expect(buildingTabs('capital', state)[1].badge).toBe('NEW');
    const id = m.popup!.choices[1].id;
    governanceUi.selected = id;
    const picked = governanceWindowModel(skin, state);
    expect(picked.popup?.choices.map((c) => c.selected)).toEqual([false, true, false]);
    expect(picked.popup?.picked?.id).toBe(id);
    expect(picked.popup?.proclaim).toBe(`gov:proclaim:${id}`);
  });

  it('DOM: 후보 → gov:pick, 반포(미선택) → gov:proclaim, 초기화 → gov:reset, 접기 → gov:fold, 잠금 칸 6개', () => {
    const state = capitalAt(playing(), 3);
    const acts: string[] = [];
    const m = governanceWindowModel(skin, state);
    const win = buildGovernanceWindow(skin, m, buildingTabs('capital', state), noopHandlers(acts));
    expect(win.querySelectorAll('.gv-slot')).toHaveLength(6);
    expect(win.querySelectorAll('.gv-slot.is-locked')).toHaveLength(5);
    expect(win.querySelector('.rw-tab.is-active')?.firstChild?.textContent).toBe('내정');
    expect(win.querySelector('.rw-tab-new')?.textContent).toBe('NEW');
    expect(win.querySelector('.gv-desc-hint')?.textContent).toBe('정책을(를) 하나 선택하세요.');
    win.querySelectorAll<HTMLButtonElement>('.gv-choice')[0].click();
    win.querySelector<HTMLButtonElement>('.gv-go')!.click();
    win.querySelector<HTMLButtonElement>('.gv-reset')!.click();
    win.querySelector<HTMLButtonElement>('.gv-fold')!.click();
    expect(acts).toEqual([`gov:pick:${m.popup!.choices[0].id}`, 'gov:proclaim', 'gov:reset', 'gov:fold']);
    // 접으면 팝업 대신 NEW 칸을 눌러 다시 연다
    governanceUi.folded = true;
    const folded = buildGovernanceWindow(skin, governanceWindowModel(skin, state), [], noopHandlers(acts));
    expect(folded.querySelector('.gv-pop')).toBeNull();
    folded.querySelector<HTMLButtonElement>('.gv-slot.is-open')!.click();
    expect(acts.at(-1)).toBe('gov:unfold');
  });

  it('반포한 정책은 칸·정책 효과 목록에 1레벨 수치로 보인다', () => {
    const state = capitalAt(playing(), 5);
    const g = governanceOf(state);
    g.slots[0] = 'policy_001';
    const m = governanceWindowModel(skin, state);
    expect(m.slots[0]).toMatchObject({ status: 'filled', policyId: 'policy_001' });
    expect(m.slots[1].status).toBe('open');
    expect(m.effects[0]).toMatchObject({ id: 'policy_001', text: '1시간당 기본 생산량이 100씩 증가한다.' });
  });
});

describe('병원', () => {
  it('건물 정보: 치료 시간 감소 0% → 4%, 알약 `전패 후 병원 진입 확률` (Lv.1 30% → Lv.2 50%)', () => {
    const state = playing();
    buildingOf(state, 'hospital').level = 1;
    expect(buildingStats(state, 'hospital', 1)).toEqual([{ label: '치료 시간 감소', value: '0%' }]);
    expect(buildingStats(state, 'hospital', 2)).toEqual([{ label: '치료 시간 감소', value: '4%' }]);
    expect(hospitalPill(1, false).text).toContain('Lv.1: 30% → Lv.2: 50%');
    const win = buildBuildingInfoWindow(skin, buildingInfoModel(skin, state, 'hospital'), noopHandlers());
    const pill = win.querySelector<HTMLButtonElement>('.bw-pill')!;
    const tip = win.querySelector<HTMLElement>('.bw-pill-tip')!;
    expect(pill.textContent).toBe('전패 후 병원 진입 확률');
    expect(tip.hidden).toBe(true);
    pill.click();
    expect(tip.hidden).toBe(false);
  });

  it('부상병 치료: 첫 묶음을 고른 채 열리고, 수량은 묶음·한 번 최대치까지, 대기열 6칸 중 한도 밖은 잠금', () => {
    const state = playing();
    buildingOf(state, 'hospital').level = 2;
    state.resources.food = 5000;
    state.resources.coin = 500;
    state.hospital!.wounded = [
      { soldierId: 'spear_shield', level: 1, count: 14 },
      { soldierId: 'poison_bow', level: 2, count: 3 },
    ];
    const m = hospitalWindowModel(state);
    expect(m.wounded.map((w) => w.selected)).toEqual([true, false]);
    expect(m.count).toBe(specs.management.hospital.batchMax);
    expect(m.action).toBe(`heal:spear_shield:1:${specs.management.hospital.batchMax}`);
    expect(m.canHeal).toBe(true);
    expect(m.woundChancePct).toBe(50);
    expect(m.queue).toHaveLength(6);
    expect(m.queue.filter((q) => q.locked)).toHaveLength(6 - specs.management.hospital.queueBase);
    hospitalUi.pick = 'poison_bow:2';
    const second = hospitalWindowModel(state);
    expect(second.picked?.soldierId).toBe('poison_bow');
    expect(second.count).toBe(3);
    const acts: string[] = [];
    const win = buildHospitalWindow(skin, second, buildingTabs('hospital', state), noopHandlers(acts));
    expect(win.querySelector('.rw-tab.is-active')?.firstChild?.textContent).toBe('부상병 치료');
    win.querySelectorAll<HTMLButtonElement>('.hw-slot:not(.is-empty)')[0].click();
    win.querySelector<HTMLButtonElement>('.hw-step.is-less')!.click();
    win.querySelector<HTMLButtonElement>('.rw-go')!.click();
    expect(acts).toEqual(['heal:pick:spear_shield:1', 'heal:less', 'heal:poison_bow:2:3']);
  });

  it('부상병이 없으면 [치료] 비활성과 안내', () => {
    const state = playing();
    buildingOf(state, 'hospital').level = 1;
    const m = hospitalWindowModel(state);
    expect(m.action).toBeNull();
    const win = buildHospitalWindow(skin, m, [], noopHandlers());
    expect(win.querySelector<HTMLButtonElement>('.rw-go')!.disabled).toBe(true);
    expect(win.querySelector('.hw-empty')).toBeTruthy();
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

  it('거점 → [내정] 탭 → 무료 초기화(3개 모두 새로) → 고르기 → [반포] → 칸에 들어감', async () => {
    const { root, app } = await boot(capitalAt(playing(), 3));
    root.querySelector<HTMLButtonElement>('.v2-keep')!.click();
    root.querySelector<HTMLButtonElement>('.rw-tab[data-tab="policy"]')!.click();
    expect(root.querySelector('.gv-pop')).toBeTruthy();
    const before = [...root.querySelectorAll<HTMLElement>('.gv-choice')].map((b) => b.dataset.policy);
    root.querySelector<HTMLButtonElement>('.gv-reset')!.click();
    const after = [...root.querySelectorAll<HTMLElement>('.gv-choice')].map((b) => b.dataset.policy);
    expect(after).toHaveLength(3);
    expect(after.some((id) => before.includes(id))).toBe(false);
    expect(governanceOf(live(app)).resets).toBe(1);
    root.querySelectorAll<HTMLButtonElement>('.gv-choice')[2].click();
    expect(root.querySelectorAll('.gv-choice.is-selected')).toHaveLength(1);
    root.querySelector<HTMLButtonElement>('.gv-go')!.click();
    expect(governanceOf(live(app)).slots[0]).toBe(after[2]);
    expect(root.querySelector('.gv-pop')).toBeNull();
    expect(root.querySelector('.gv-slot.is-filled')).toBeTruthy();
    // 탭을 다시 [건물 정보]로
    root.querySelector<HTMLButtonElement>('.rw-tab[data-tab="info"]')!.click();
    expect(root.querySelector('.bw-table')).toBeTruthy();
  });

  it('[반포]를 고르지 않고 누르면 안내만, 접기 → NEW 칸으로 다시 열기', async () => {
    const { root, app } = await boot(capitalAt(playing(), 3));
    (app as unknown as { openSheet(s: unknown): void }).openSheet({ kind: 'info', id: 'capital', tab: 'policy' });
    root.querySelector<HTMLButtonElement>('.gv-go')!.click();
    expect(governanceOf(live(app)).slots[0]).toBeNull();
    root.querySelector<HTMLButtonElement>('.gv-fold')!.click();
    expect(root.querySelector('.gv-pop')).toBeNull();
    root.querySelector<HTMLButtonElement>('.gv-slot.is-open')!.click();
    expect(root.querySelector('.gv-pop')).toBeTruthy();
  });

  it('병원 [부상병 치료]: 수량 줄이고 [치료] → 대기열에 들어가고 부상병이 준다', async () => {
    const state = playing();
    buildingOf(state, 'hospital').level = 1;
    state.resources.food = 5000;
    state.resources.coin = 500;
    state.hospital!.wounded = [{ soldierId: 'spear_shield', level: 1, count: 6 }];
    const { root, app } = await boot(state);
    (app as unknown as { openSheet(s: unknown): void }).openSheet({ kind: 'info', id: 'hospital', tab: 'heal' });
    root.querySelector<HTMLButtonElement>('.hw-step.is-less')!.click();
    expect(root.querySelector('.hw-count')?.textContent).toBe('5');
    root.querySelector<HTMLButtonElement>('.rw-go')!.click();
    const h = live(app).hospital!;
    expect(h.heals).toHaveLength(1);
    expect(h.heals[0]).toMatchObject({ soldierId: 'spear_shield', count: 5 });
    expect(h.wounded[0].count).toBe(1);
    expect(root.querySelectorAll('.rw-q.is-busy')).toHaveLength(1);
  });
});
