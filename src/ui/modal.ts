import { button, el, span } from './dom';

/**
 * 모달 창 틀.
 * 상단에 붉은 깃발 장식이 얹힌 갈색 프레임, 탭(건물 정보·내정·장비·전용), 하단 `되돌리기` + 노란 CTA.
 * 내용(body)은 패널 빌더가 만들어 넘긴다.
 */
export interface ModalTabModel {
  id: string;
  label: string;
}

export interface ModalCtaModel {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  reason?: string;
  /** 누르면 보낼 액션 id(없으면 `cta`). 모달은 이 값을 그대로 핸들러에 넘긴다. */
  action?: string;
}

export interface ModalModel {
  panelId: string;
  title: string;
  subtitle?: string;
  tabs: ModalTabModel[];
  activeTab: string;
  body: HTMLElement;
  undoLabel?: string;
  undoDisabled?: boolean;
  cta?: ModalCtaModel;
  note?: string;
}

export interface ModalHandlers {
  selectTab(id: string): void;
  action(id: string): void;
  close(): void;
}

export function buildModal(model: ModalModel, handlers: ModalHandlers): HTMLElement {
  const backdrop = el('div', { className: 'modal-backdrop' });
  backdrop.dataset.panel = model.panelId;

  const flags = el('div', { className: 'modal-flags' });
  for (let i = 0; i < 3; i += 1) {
    const flag = el('i', { className: `modal-flag flag-${i + 1}` });
    flag.dataset.decor = 'flag';
    flags.append(flag);
  }

  const head = el('header', { className: 'modal-head' }, [
    el('h2', { textContent: model.title }),
    ...(model.subtitle ? [el('p', { className: 'modal-sub', textContent: model.subtitle })] : []),
  ]);
  const close = button('✕', () => handlers.close(), { class: 'modal-close', aria: { 'aria-label': '닫기' } });
  close.dataset.action = 'close';

  const tabs = el('nav', { className: 'modal-tabs' });
  tabs.setAttribute('role', 'tablist');
  for (const tab of model.tabs) {
    const btn = button(tab.label, () => handlers.selectTab(tab.id), {
      class: `modal-tab${tab.id === model.activeTab ? ' active' : ''}`,
      dataset: { tab: tab.id },
      aria: { role: 'tab', 'aria-selected': tab.id === model.activeTab ? 'true' : 'false' },
    });
    tabs.append(btn);
  }

  const body = el('div', { className: 'modal-body' });
  body.setAttribute('role', 'tabpanel');
  body.dataset.tab = model.activeTab;
  body.append(model.body);

  const foot = el('footer', { className: 'modal-foot' });
  const undo = button(model.undoLabel ?? '되돌리기', () => handlers.action('undo'), {
    class: 'modal-undo',
    dataset: { action: 'undo' },
    ...(model.undoDisabled ? { disabled: true } : {}),
  });
  foot.append(undo);
  if (model.note) foot.append(span(model.note, 'modal-note'));
  if (model.cta) {
    const cta = button(model.cta.label, () => handlers.action(model.cta?.action ?? 'cta'), {
      class: `modal-cta${model.cta.primary === false ? '' : ' primary'}`,
      dataset: { action: 'cta' },
      ...(model.cta.disabled ? { disabled: true, title: model.cta.reason ?? '' } : {}),
    });
    if (model.cta.disabled && model.cta.reason) cta.append(span(model.cta.reason, 'cta-reason'));
    foot.append(cta);
  }

  const frame = el('div', { className: 'modal-frame' }, [head, close, tabs, body, foot]);
  const modal = el('div', { className: 'modal' }, [flags, frame]);
  backdrop.append(modal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) handlers.close();
  });
  return backdrop;
}
