import { button, el, span } from './dom';
import { resourceName, type Skin } from '../skins';
import type { GameState } from '../core/types';
import { PRODUCTION_TABS, productionInfo, type ProductionResource } from '../core/production';

/**
 * 좌상단 자원바 → `생산량 정보` 팝업.
 * 자원지/건물별 `생산량`·`수량` 표 + 하단 기본 생산량·자원지 생산량·병사 식량 소비(-)·총 생산량/시간·현재 자원/수용량,
 * 아래 [식량][목재][석재] 탭으로 자원을 바꾼다.
 */
export interface ProductionHandlers {
  tab(resource: ProductionResource): void;
  close(): void;
}

const FALLBACK: Record<ProductionResource, string> = { food: '식량', wood: '목재', stone: '석재' };

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function buildProductionPopup(skin: Skin, state: GameState, resource: ProductionResource, handlers: ProductionHandlers): HTMLElement {
  const info = productionInfo(state, resource);
  const label = resourceName(skin, resource, FALLBACK[resource]);
  const overlay = el('div', { className: 'production-backdrop' });
  const box = el('div', { className: 'production-popup', role: 'dialog' });
  box.dataset.resource = resource;
  box.setAttribute('aria-label', '생산량 정보');
  box.append(
    el('header', { className: 'production-head' }, [
      el('h3', { textContent: '생산량 정보' }),
      button('✕', () => handlers.close(), { class: 'production-close', dataset: { action: 'production-close' }, aria: { 'aria-label': '닫기' } }),
    ]),
  );

  const table = el('table', { className: 'production-table' });
  const head = el('tr', {}, [el('th', { textContent: `${label} 자원지/건물` }), el('th', { textContent: '생산량' }), el('th', { textContent: '수량' })]);
  table.append(el('thead', {}, [head]));
  const tbody = el('tbody');
  for (const row of info.rows) {
    const tr = el('tr', { className: `production-row ${row.kind}` }, [
      el('td', { textContent: `${row.name} Lv.${row.level}` }),
      el('td', { textContent: `+${fmt(row.perUnit)}/시간` }),
      el('td', { textContent: String(row.count) }),
    ]);
    tr.dataset.row = row.id;
    tbody.append(tr);
  }
  if (info.rows.length === 0) tbody.append(el('tr', { className: 'production-row empty' }, [el('td', { colSpan: 3, textContent: `${label}을(를) 내는 자원지·건물이 없습니다` })]));
  table.append(tbody);
  box.append(table);

  const line = (key: string, name: string, value: string, cls = '') => {
    const node = el('div', { className: `production-sum ${cls}`.trim() }, [span(name, 'production-sum-label'), el('b', { textContent: value })]);
    node.dataset.sum = key;
    return node;
  };
  box.append(
    el('div', { className: 'production-sums' }, [
      line('base', '기본 생산량', `+${fmt(info.baseRate)}`),
      line('plot', '자원지 생산량', `+${fmt(info.plotRate)}`),
      ...(resource === 'food' ? [line('upkeep', '병사 식량 소비', `-${fmt(info.upkeep)}`, 'minus')] : []),
      line('total', '총 생산량/시간', `${info.totalRate >= 0 ? '+' : ''}${fmt(info.totalRate)}`, info.totalRate < 0 ? 'total minus' : 'total'),
      line('stock', '현재 자원/수용량', `${info.amount}/${info.cap}`),
    ]),
  );

  const tabs = el('nav', { className: 'production-tabs', role: 'tablist' });
  for (const id of PRODUCTION_TABS) {
    tabs.append(
      button(resourceName(skin, id, FALLBACK[id]), () => handlers.tab(id), {
        class: `production-tab${id === resource ? ' active' : ''}`,
        dataset: { action: `production:${id}`, tab: id },
        aria: { 'aria-selected': String(id === resource) },
      }),
    );
  }
  box.append(tabs);
  overlay.append(box);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) handlers.close();
  });
  return overlay;
}
