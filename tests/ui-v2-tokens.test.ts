import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { V2_FRAME_MAX_WIDTH, V2_RADIUS, V2_TOKENS, tokenVar, type V2TokenId } from '../src/ui-v2/tokens';
import { GROUND, cornerBrackets, groundColor } from '../src/ui-v2/world-renderer';

/** v2 디자인 토큰: TS(캔버스) ↔ CSS(DOM) 값이 같고, 1단계 지정 팔레트를 지킨다. */
describe('v2 디자인 토큰', () => {
  const css = readFileSync(new URL('../src/ui-v2/tokens.css', import.meta.url), 'utf8');

  it('1단계 지정 팔레트 값', () => {
    expect(V2_TOKENS).toMatchObject({
      paper: '#F4ECD8',
      card: '#EFE4C6',
      ink: '#6E5037',
      tabIdle: '#8A6546',
      dash: '#C7B694',
      gold: '#F5CA5C',
      goldShade: '#D4A238',
      green: '#6AB04C',
      red: '#D64541',
      orange: '#F2A65A',
      sandLight: '#EAD99E',
      sandDark: '#DFCC8E',
    });
  });

  it('tokens.css 의 CSS 변수가 TS 토큰과 모두 일치한다', () => {
    for (const id of Object.keys(V2_TOKENS) as V2TokenId[]) {
      const re = new RegExp(`${tokenVar(id)}:\\s*(#[0-9A-Fa-f]{6})`);
      const match = css.match(re);
      expect(match, tokenVar(id)).not.toBeNull();
      expect(match?.[1].toUpperCase()).toBe(V2_TOKENS[id].toUpperCase());
    }
    expect(tokenVar('sandLight')).toBe('--v2-sand-light');
  });

  it('모서리 8~10px · 2px 진한 갈색 테두리 · 프레임 최대 폭 430~480px', () => {
    expect(V2_RADIUS.panel).toBeGreaterThanOrEqual(8);
    expect(V2_RADIUS.panel).toBeLessThanOrEqual(10);
    expect(V2_RADIUS.chip).toBeGreaterThanOrEqual(8);
    expect(css).toMatch(/--v2-border:\s*2px solid var\(--v2-ink\)/);
    expect(V2_FRAME_MAX_WIDTH).toBeGreaterThanOrEqual(430);
    expect(V2_FRAME_MAX_WIDTH).toBeLessThanOrEqual(480);
    expect(css).toContain(`--v2-frame-max: ${V2_FRAME_MAX_WIDTH}px`);
  });

  it('월드맵 바탕은 주황 황토 4색 얼룩(시드 고정)', () => {
    const seen = new Set<string>();
    for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) seen.add(groundColor(x, y, 7));
    expect([...seen].every((c) => (GROUND as readonly string[]).includes(c))).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(groundColor(5, 9, 7)).toBe(groundColor(5, 9, 7));
    // 칸을 3등분한 이웃 자리는 대개 같은 색(칸보다 큰 얼룩)
    let same = 0;
    for (let x = 0; x < 100; x += 1) if (groundColor(x / 3, 3, 7) === groundColor((x + 1) / 3, 3, 7)) same += 1;
    expect(same).toBeGreaterThan(50);
  });

  it('선택 칸 코너 브래킷은 칸 네 모서리 바깥에 8획', () => {
    const rects = cornerBrackets(100, 200, 34);
    expect(rects).toHaveLength(8);
    const xs = rects.flatMap(([x, , w]) => [x, x + w]);
    const ys = rects.flatMap(([, y, , h]) => [y, y + h]);
    expect(Math.min(...xs)).toBeLessThan(100);
    expect(Math.max(...xs)).toBeGreaterThan(134);
    expect(Math.min(...ys)).toBeLessThan(200);
    expect(Math.max(...ys)).toBeGreaterThan(234);
  });
});
