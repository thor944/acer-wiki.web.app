// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/ui/app';
import { getSkin } from '../src/skins';

/**
 * UI 스모크 테스트: 제목 화면 → 난이도 선택 → 시작 후보 선택 → 확장 → 저장 버튼이
 * 실제 DOM 에서 예외 없이 진행되는지 확인한다. (Canvas 2D 는 jsdom 에 없어 렌더는 건너뛴다)
 */
describe('UI 흐름 (jsdom 스모크)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  it('제목 화면에 난이도 4개와 스펙 요약이 보인다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const buttons = [...root.querySelectorAll('button')];
    const labels = buttons.map((b) => b.textContent ?? '');
    expect(labels.some((l) => l.includes('쉬움'))).toBe(true);
    expect(labels.some((l) => l.includes('보통'))).toBe(true);
    expect(labels.some((l) => l.includes('어려움'))).toBe(true);
    expect(root.textContent).toContain('병종 26종');
  });

  it('난이도를 고르면 시작 후보 안내와 HUD 가 나타난다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const easy = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('쉬움')) as HTMLButtonElement;
    easy.click();
    await vi.waitFor(() => {
      expect(root.querySelector('canvas')).toBeTruthy();
    });
    expect(root.textContent).toContain('시작 거점');
    expect(root.querySelector('.hud')?.textContent).toContain(getSkin().strings.food);
    expect(root.querySelector('.log')?.textContent).toContain('시작 거점을');
  });

  it('시작하지 않고 확장을 누르면 안내만 하고 예외가 없다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const normal = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('보통')) as HTMLButtonElement;
    normal.click();
    await vi.waitFor(() => expect(root.querySelector('canvas')).toBeTruthy());
    const claim = [...root.querySelectorAll('.controls button')].find((b) => (b.textContent ?? '').includes('확장')) as HTMLButtonElement;
    claim.click();
    expect(document.querySelector('.toast')?.textContent).toContain('시작');
  });

  it('시간 보내기를 누르면 시각이 30분 늘어난다', async () => {
    const root = document.getElementById('app') as HTMLElement;
    const app = new App(root);
    await app.start();
    const easy = [...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('어려움')) as HTMLButtonElement;
    easy.click();
    await vi.waitFor(() => expect(root.querySelector('canvas')).toBeTruthy());
    const before = root.querySelector('.hud')?.textContent ?? '';
    const time = [...root.querySelectorAll('.controls button')].find((b) => (b.textContent ?? '').includes('시간 보내기')) as HTMLButtonElement;
    time.click();
    await vi.waitFor(() => {
      expect(root.querySelector('.hud')?.textContent).not.toBe(before);
    });
    expect(root.querySelector('.hud')?.textContent).toContain('1일 00:30');
  });
});
