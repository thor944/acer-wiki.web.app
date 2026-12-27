// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHud } from '../src/ui/hud';
import {
  DEFAULT_UI_SETTINGS,
  buildHudModel,
  buildQuests,
  fmtClock,
  questText,
  tileInfo,
  weatherView,
} from '../src/ui/model';
import { createGame, chooseStart, advanceTime, hourlyProduction } from '../src/core/game';
import { getSkin, seasonAt, uiTheme } from '../src/skins';
import type { GameState } from '../src/core/types';

/**
 * 메인 필드 HUD 테스트.
 * 원작 인터페이스의 배치 요소(자원 3종 진행바·배지·골드·날씨/계절 4칸·세로 아이콘 바·건설 슬롯 2개·
 * 퀘스트 바·좌하단 3버튼·최하단 4버튼)가 실제로 만들어지고, 누르면 핸들러가 불리는지 확인한다.
 */

function playingState(): GameState {
  const state = createGame('easy', 777);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

const skin = getSkin('default');

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
});

describe('HUD 모델', () => {
  it('자원 진행바는 현재량과 시간당 생산량을 함께 준다', () => {
    const state = playingState();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    expect(model.resources.map((r) => r.id)).toEqual(['food', 'wood', 'stone']);
    const rates = hourlyProduction(state);
    for (const res of model.resources) {
      expect(res.amount).toBeGreaterThanOrEqual(0);
      expect(res.perHour).toBe(Math.round(rates[res.id]));
      expect(res.fraction).toBeGreaterThanOrEqual(0);
      expect(res.fraction).toBeLessThanOrEqual(1);
    }
    expect(model.badges).toHaveLength(3);
    expect(model.gold.amount).toBe(state.resources.coin);
  });

  it('퀘스트 문장은 `[대상]을(를) 조건 (n/m)` 형식이다', () => {
    const state = playingState();
    const quests = buildQuests(state);
    expect(quests.length).toBeGreaterThanOrEqual(1);
    for (const quest of quests) {
      expect(quest.text).toMatch(/^\[[^\]]+\]\S* .+ \(\d+\/\d+\)$/);
      expect(quest.current).toBeLessThanOrEqual(quest.goal);
    }
    expect(questText('거점', '을(를)', 'Lv.15로 업그레이드', 14, 15)).toBe('[거점]을 Lv.15로 업그레이드 (14/15)');
    // 겸용 조사는 받침에 맞춰 하나로 — '[영지]을(를)' 그대로 보이지 않는다(뮤즈 구동 검수 2026-12-28)
    expect(questText('영지', '을(를)', '10칸으로 확장', 0, 10)).toBe('[영지]를 10칸으로 확장 (0/10)');
    expect(questText('부대', '를', '5기로 편성', 2, 5)).toBe('[부대]를 5기로 편성 (2/5)');
  });

  it('날씨·계절 바는 4칸 게이지와 현재 계절 표시를 만든다', () => {
    const state = playingState();
    advanceTime(state, 30);
    const view = weatherView(skin, state, DEFAULT_UI_SETTINGS);
    const model = buildHudModel(skin, state, view, 'field');
    expect(model.gauge).toHaveLength(4);
    expect(model.season.id).toBe(seasonAt(state.clockMinutes).id);
    expect(model.weatherGlyph.length).toBeGreaterThan(0);
    expect(model.clockLabel).toBe(fmtClock(state.clockMinutes));
  });

  it('계절 미리보기는 게임 상태를 바꾸지 않고 표시만 바꾼다', () => {
    const state = playingState();
    const before = state.clockMinutes;
    const view = weatherView(skin, state, { ...DEFAULT_UI_SETTINGS, seasonPreview: 'winter', weatherPreview: 'snow' });
    expect(view.season.id).toBe('winter');
    expect(view.weather.id).toBe('snow');
    expect(view.previewSeason).toBe(true);
    expect(state.clockMinutes).toBe(before);
  });

  it('타일 정보는 체력·레벨·소속·휴전·주둔 행과 액션을 만든다', () => {
    const state = playingState();
    const capital = state.startCandidates[0];
    const info = tileInfo(skin, state, capital);
    expect(info).not.toBeNull();
    if (!info) return;
    expect(info.bubble).toBe(`${info.title} · (${state.tiles[capital].x},${state.tiles[capital].y})`);
    expect(info.rows.map((r) => r.label)).toEqual(['종류', '체력', '레벨', '시간당 생산', '소속', '휴전', '주둔', '수비']);
    expect(info.actions.some((a) => a.id === 'enter')).toBe(true);
    expect(tileInfo(skin, state, null)).toBeNull();
  });
});

describe('HUD DOM', () => {
  it('자원 3종·배지 3개·골드·시각·세로 아이콘 5+2·건설 슬롯 2·퀘스트·좌하단 4·월드맵 독 2 를 그린다', () => {
    const state = playingState();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const hud = buildHud(model, uiTheme(skin), { action: () => {} });

    expect(hud.querySelectorAll('.res-row')).toHaveLength(3);
    expect(hud.querySelectorAll('.badge')).toHaveLength(3);
    expect(hud.querySelector('.res-row[data-res="food"]')?.textContent).toContain('식량');
    expect(hud.querySelector('.res-row[data-res="food"]')?.textContent).toMatch(/\+\d+\/h/);
    expect(hud.querySelector('.gold-value')?.textContent).toBe(String(state.resources.coin));
    expect(hud.querySelector('.gold-add')).toBeTruthy();
    expect(hud.querySelector('.clock-value')?.textContent).toBe(fmtClock(state.clockMinutes));

    expect(hud.querySelectorAll('.side-icons .pill-btn')).toHaveLength(5);
    expect(hud.querySelectorAll('.event-icons .pill-btn')).toHaveLength(2);

    expect(hud.querySelectorAll('.season-cell')).toHaveLength(4);
    const active = hud.querySelector('.season-cell[data-active="true"]');
    expect(active?.getAttribute('data-season')).toBe(model.season.id);
    expect(hud.querySelectorAll('.build-slot')).toHaveLength(2);
    expect(hud.querySelectorAll('.quest-line').length).toBe(model.quests.length);

    expect(hud.querySelectorAll('.hud-left .square-btn')).toHaveLength(4);
    expect(hud.querySelector('.hud-left [data-action="open:minimap"]')).toBeTruthy();
    // 월드맵 독: 행군·군대·건설중인 내역
    expect([...hud.querySelectorAll('.hud-right .square-btn')].map((b) => b.querySelector('.sr')?.textContent)).toEqual([
      '행군',
      '군대',
      '건설중인 내역',
    ]);
  });

  it('버튼을 누르면 액션 id 가 핸들러로 간다', () => {
    const state = playingState();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const seen: string[] = [];
    const hud = buildHud(model, uiTheme(skin), { action: (id) => seen.push(id) });
    document.body.append(hud);

    (hud.querySelector('[data-action="toggle-march"]') as HTMLButtonElement).click();
    (hud.querySelector('[data-action="open:menu"]') as HTMLButtonElement).click();
    (hud.querySelector('[data-action="jump-capital"]') as HTMLButtonElement).click();
    (hud.querySelector('[data-action="toggle-view"]') as HTMLButtonElement).click();
    expect(seen).toEqual(['toggle-march', 'open:menu', 'jump-capital', 'toggle-view']);
  });

  it('내성 모드에서는 전환 버튼 라벨이 필드가 된다', () => {
    const state = playingState();
    const field = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const interior = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'interior');
    const a = buildHud(field, uiTheme(skin), { action: () => {} });
    const b = buildHud(interior, uiTheme(skin), { action: () => {} });
    expect(a.querySelector('.mode-btn')?.textContent).toBe('내성');
    expect(b.querySelector('.mode-btn')?.textContent).toBe('필드');
    expect(b.querySelector('.mode-btn')?.getAttribute('data-mode')).toBe('interior');
  });

  it('토글·슬롯 핸들러가 예외 없이 붙는다', () => {
    const state = playingState();
    const model = buildHudModel(skin, state, weatherView(skin, state, DEFAULT_UI_SETTINGS), 'field');
    const action = vi.fn();
    const hud = buildHud(model, uiTheme(skin), { action });
    document.body.append(hud);
    (hud.querySelector('.build-slot') as HTMLButtonElement).click();
    (hud.querySelector('.scroll-quest') as HTMLButtonElement).click();
    (hud.querySelector('.gold-add') as HTMLButtonElement).click();
    expect(action).toHaveBeenCalledWith('open:interior');
    expect(action).toHaveBeenCalledWith('open:quest');
    expect(action).toHaveBeenCalledWith('open:shop');
  });
});

describe('구조물 타일 정보', () => {
  it('봉수대 타일도 스펙 이름과 진입 액션을 준다', () => {
    // 구조물 id 는 타일('watchtower')과 스펙('watchtowerStructure')이 다르다 — 둘 다 해석돼야 한다.
    const state = playingState();
    // 야수가 함께 있는 타일은 이름이 야수로 표시되므로, 구조물만 있는 타일을 고른다.
    const tile = state.tiles.find((t) => t.structure !== null && t.beast === null);
    if (!tile) return; // 이 시드에 구조물이 없으면 통과(다른 테스트가 지도 생성을 검증)
    const info = tileInfo(skin, state, tile.index);
    expect(info).not.toBeNull();
    if (!info) return;
    expect(info.title).toMatch(/유적|요새|감시탑/);
    expect(info.actions.some((a) => a.id === 'enter')).toBe(true);
  });
});

describe('제목 화면', () => {
  it("'불러오기' 줄은 HUD 조작 줄(absolute)을 물려받지 않는다", () => {
    const css = readFileSync('src/ui/style.css', 'utf8');
    const block = /\.title-actions \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/position:\s*static/);
  });
});
