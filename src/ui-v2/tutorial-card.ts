import { el } from '../ui/dom';
import type { TutorialCardModel } from '../ui/tutorial';

/**
 * 튜토리얼 안내 카드(M6 ③): 화면 위쪽 가운데, 상단 HUD 바로 아래에 뜬다.
 * 할 일을 하면 앱이 카드를 다음 단계로 바꿔 그린다. [건너뛰기]는 언제나, [다음]/[완료]는 수동 단계에만 있다.
 */
export function buildTutorialCard(model: TutorialCardModel, onAction: (action: 'next' | 'skip') => void): HTMLElement {
  const card = el('section', { className: 'v2-tutorial' });
  card.dataset.step = model.id;
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');
  const head = el('header', { className: 'v2-tutorial-head' }, [
    el('b', { className: 'v2-tutorial-title', textContent: model.title }),
    el('span', { className: 'v2-tutorial-step', textContent: model.progress }),
  ]);
  const text = el('p', { className: 'v2-tutorial-text', textContent: model.text });
  const actions = el('div', { className: 'v2-tutorial-actions' });
  if (!model.last) {
    const skip = el('button', { className: 'v2-tutorial-skip', type: 'button', textContent: '건너뛰기' });
    skip.dataset.action = 'tutorial:skip';
    skip.addEventListener('click', (e) => {
      e.stopPropagation();
      onAction('skip');
    });
    actions.append(skip);
  }
  if (model.manual) {
    const next = el('button', { className: 'v2-tutorial-next', type: 'button', textContent: model.last ? '완료' : '다음' });
    next.dataset.action = 'tutorial:next';
    next.addEventListener('click', (e) => {
      e.stopPropagation();
      onAction('next');
    });
    actions.append(next);
  }
  card.append(head, text, actions);
  // 카드를 눌러도 지도 칸 고르기·드래그로 새지 않게 막는다.
  card.addEventListener('pointerdown', (e) => e.stopPropagation());
  return card;
}
