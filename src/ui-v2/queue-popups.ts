/**
 * v2 하단 작은 팝업 두 개(어두운 바탕 위, 하단 버튼 바로 위).
 *
 *   행군 목록                                   건설 대기열            즉시 완료 🪙30
 *   팀 2      공격 황야(26,27)   0:00:02 [x]      거점 Lv.3                 0:1:13 [x]
 *                                               진행 3칸 · 대기 3칸(빈 칸 = 남은 슬롯)
 *
 * 행군 취소·건설 취소·즉시 완료는 아직 게임 규칙에 없어서, 누르면 `준비 중` 안내만 띄운다.
 */
import { t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import type { BuildQueueModel, MarchRowModel } from './interior-model';

export interface QueuePopupHandlers {
  /** 행군 목적지 칸으로 이동 */
  focus(index: number): void;
  /** 아직 규칙이 없는 버튼(취소·즉시 완료) */
  soon(label: string): void;
  close(): void;
}

function frame(kind: string, title: string, handlers: QueuePopupHandlers, extra?: HTMLElement): { overlay: HTMLElement; box: HTMLElement } {
  const overlay = el('div', { className: `v2-qp-overlay is-${kind}` });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: `v2-qp v2-qp-${kind}` });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  const head = el('div', { className: 'v2-qp-head' }, [el('h3', { className: 'v2-qp-title', textContent: title })]);
  if (extra) head.append(extra);
  box.append(head);
  overlay.append(box);
  return { overlay, box };
}

function cancelButton(label: string, handlers: QueuePopupHandlers): HTMLButtonElement {
  const x = el('button', { className: 'v2-qp-x', type: 'button' });
  x.dataset.soon = 'true';
  x.title = label;
  x.setAttribute('aria-label', label);
  x.append(el('i'));
  x.addEventListener('click', () => handlers.soon(label));
  return x;
}

export function buildMarchListPopup(skin: Skin, rows: MarchRowModel[], handlers: QueuePopupHandlers): HTMLElement {
  const { overlay, box } = frame('marches', t(skin, 'marchList', '행군 목록'), handlers);
  const list = el('div', { className: 'v2-qp-list' });
  for (const r of rows) {
    const target = el('button', { className: 'v2-qp-target', type: 'button', textContent: r.target });
    target.dataset.index = String(r.targetIndex);
    target.addEventListener('click', () => handlers.focus(r.targetIndex));
    const row = el('div', { className: 'v2-qp-row' }, [
      span(r.team, 'v2-qp-team'),
      el('span', { className: 'v2-qp-what' }, [span(r.kind, `v2-qp-kind is-${r.kindId}`), target]),
      span(r.time, 'v2-qp-time'),
      cancelButton(t(skin, 'cancelMarchSoon', '행군 취소는 준비 중입니다.'), handlers),
    ]);
    row.dataset.march = String(r.id);
    list.append(row);
  }
  if (rows.length === 0) list.append(el('p', { className: 'v2-qp-empty', textContent: t(skin, 'noMarch', '진행 중인 행군이 없습니다.') }));
  box.append(list);
  return overlay;
}

export function buildBuildQueuePopup(skin: Skin, m: BuildQueueModel, handlers: QueuePopupHandlers): HTMLElement {
  const instant = el('button', { className: 'v2-qp-instant', type: 'button' }, [span(t(skin, 'instantFinish', '즉시 완료'), 'v2-qp-instant-text'), icon('coin', 'v2-qp-coin'), span('30', 'v2-qp-instant-num')]);
  const soon = t(skin, 'instantFinishSoon', '즉시 완료는 준비 중입니다.');
  instant.dataset.soon = 'true';
  instant.title = soon;
  instant.addEventListener('click', () => handlers.soon(soon));
  const { overlay, box } = frame('builds', t(skin, 'buildQueue', '건설 대기열'), handlers, instant);
  const list = el('div', { className: 'v2-qp-list' });
  const addSlots = (kind: 'active' | 'waiting', title: string, rows: BuildQueueModel['rows'], size: number) => {
    list.append(el('p', { className: 'v2-qp-sub', textContent: `${title} ${rows.length}/${size}` }));
    for (let i = 0; i < Math.max(size, rows.length); i += 1) {
      const r = rows[i];
      if (!r) {
        list.append(el('div', { className: `v2-qp-slot is-${kind} is-empty` }));
        continue;
      }
      const slot = el('div', { className: `v2-qp-slot is-${kind}` }, [
        el('span', { className: 'v2-qp-name' }, [span(r.label), span(` ${r.level}`, 'v2-qp-lv')]),
        span(r.time, `v2-qp-time${kind === 'active' ? ' is-green' : ''}`),
        cancelButton(t(skin, 'cancelBuildSoon', '건설 취소는 준비 중입니다.'), handlers),
      ]);
      slot.dataset.building = r.id;
      list.append(slot);
    }
  };
  addSlots('active', t(skin, 'buildActive', '진행'), m.rows, m.slots);
  addSlots('waiting', t(skin, 'buildWaiting', '대기'), m.waiting, m.queueSlots);
  box.append(list);
  return overlay;
}
