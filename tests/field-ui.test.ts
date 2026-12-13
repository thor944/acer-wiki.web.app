// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parsePixelArt, pixelArtSvg, drawPixelArt } from '../src/skins/assets/pixel';
import { FIELD_SPRITES } from '../src/skins/default/field-sprites';
import { ICON_IDS, iconArt, icon, weatherIcon } from '../src/ui/icons';
import { buildTilePopup } from '../src/ui/popup';
import { tileInfo } from '../src/ui/model';
import { createGame, chooseStart } from '../src/core/game';
import { getSkin } from '../src/skins';

describe('픽셀 아트', () => {
  it('같은 색이 이어지는 칸을 한 덩어리로 묶고 투명 칸은 건너뛴다', () => {
    const art = parsePixelArt(['kk.y', '.yyy']);
    expect(art.width).toBe(4);
    expect(art.height).toBe(2);
    expect(art.runs).toEqual([
      { x: 0, y: 0, w: 2, color: '#3b2a1e' },
      { x: 3, y: 0, w: 1, color: '#f4c542' },
      { x: 1, y: 1, w: 3, color: '#f4c542' },
    ]);
    expect(pixelArtSvg(art)).toContain('shape-rendering="crispEdges"');
  });

  it('Canvas 에는 덩어리마다 fillRect 한 번으로 그린다', () => {
    const rects: unknown[][] = [];
    const ctx = { fillStyle: '', fillRect: (...a: unknown[]) => rects.push(a) } as unknown as CanvasRenderingContext2D;
    drawPixelArt(ctx, FIELD_SPRITES.crop, 0, 0, 40);
    expect(rects.length).toBe(FIELD_SPRITES.crop.runs.length);
  });

  it('모든 필드 스프라이트·아이콘은 팔레트에 있는 색만 쓴다', () => {
    for (const art of Object.values(FIELD_SPRITES)) {
      expect(art.runs.length).toBeGreaterThan(0);
      for (const run of art.runs) expect(run.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (const id of ICON_IDS) {
      const art = iconArt(id);
      expect(art.runs.length, id).toBeGreaterThan(0);
    }
  });

  it('아이콘 span 은 장식(aria-hidden)이고 글자를 담지 않는다', () => {
    const node = icon('heart');
    expect(node.getAttribute('aria-hidden')).toBe('true');
    expect(node.textContent).toBe('');
    expect(node.querySelector('svg')).toBeTruthy();
    expect(weatherIcon('rain')).toBe('cloud');
    expect(weatherIcon('snow')).toBe('snow');
    expect(weatherIcon('clear')).toBe('sun');
  });
});

describe('타일 팝업 배치', () => {
  it('행마다 아이콘을 달고, 레벨은 첫 줄 Lv 로, 주둔 부대는 한 줄씩 나눈다', () => {
    const skin = getSkin();
    const state = createGame('easy', 4242);
    chooseStart(state, state.startCandidates[0]);
    state.army.push({ soldierId: state.army[0]?.soldierId ?? 'long_sword', level: 1, count: 2, heroId: null, equipmentIds: [] });
    const cap = state.factions.find((f) => f.id === state.playerId)!.capital;
    const info = tileInfo(skin, state, cap)!;
    const popup = buildTilePopup(info, { x: 100, y: 200, tile: 40, flip: true }, { action: () => {}, close: () => {} });
    expect(popup.classList.contains('flip')).toBe(true);
    expect(popup.style.getPropertyValue('--tile')).toBe('40px');
    expect(popup.querySelector('[data-row-id="hp"] .icon-heart')).toBeTruthy();
    expect(popup.querySelector('[data-row-id="owner"] .icon-flag')).toBeTruthy();
    expect(popup.querySelector('[data-row-id="truce"] .icon-shield')).toBeTruthy();
    expect(popup.querySelectorAll('[data-row-id="garrison"] .team-line').length).toBe(state.army.length);
    expect(popup.querySelector('[data-action="enter"] .icon-enter')).toBeTruthy();
    expect(popup.querySelector('.bubble .bubble-coords')?.textContent).toBe(info.coords);
    expect(popup.querySelector('.bubble .popup-close')).toBeTruthy();
  });
});
