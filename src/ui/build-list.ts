import { buildListEntries, buildingBlurb, fmtCountdown } from '../core/recruit-view';
import { buildingDef } from '../core/management';
import { holdingBuildingDef, territoryBuildingDef } from '../core/territory';
import type { GameState } from '../core/types';
import { buildingName, t, type Skin } from '../skins';
import { button, el, span } from './dom';
import { icon } from './icons';
import { costChip, shortReason } from './recruit-panel';
import { buildingArt, sprite } from './territory-scene';

/**
 * 본성 빈 부지를 누르면 뜨는 `건물 목록` 팝업(《9만 에이커》 배치).
 * 카드 = 아이콘 · 이름 · 한 줄 설명 · 비용(부족 자원은 붉은 숫자) · 시간 · [건설].
 * 건물은 스펙에 정해진 자기 자리에 서므로, 누른 칸이 자리인 건물이 맨 앞에 온다.
 */
export interface BuildListHandlers {
  build: (id: string) => void;
  close: () => void;
}

function nameOf(skin: Skin, id: string): string {
  const def = buildingDef(id) ?? territoryBuildingDef(id) ?? holdingBuildingDef(id);
  return def ? buildingName(skin, def) : id;
}

export function buildListPopup(skin: Skin, state: GameState, cell: number | null, handlers: BuildListHandlers): HTMLElement {
  const overlay = el('div', { className: 'build-popup build-list-popup' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const panel = el('div', { className: 'build-panel bl-panel', role: 'dialog' });
  panel.setAttribute('aria-label', t(skin, 'buildingList', '건물 목록'));
  panel.append(
    el('div', { className: 'build-head' }, [
      icon('hammer', 'px-icon build-head-icon'),
      el('h3', { textContent: t(skin, 'buildingList', '건물 목록') }),
      button('✕', handlers.close, { class: 'build-close', aria: { 'aria-label': '닫기' }, dataset: { action: 'close-build' } }),
    ]),
  );
  const list = el('div', { className: 'bl-list' });
  for (const entry of buildListEntries(state, cell)) {
    const card = el('div', { className: `bl-card${entry.ok ? '' : ' blocked'}${entry.here ? ' here' : ''}` });
    card.dataset.building = entry.id;
    const costs = el('div', { className: 'bl-costs' });
    for (const line of entry.lines) costs.append(costChip(skin, line));
    costs.append(el('span', { className: 'rc-cost time' }, [icon('hourglass', 'px-icon rc-cost-icon'), span(fmtCountdown(entry.seconds), 'rc-cost-num')]));
    card.append(
      sprite(buildingArt(entry.id), 'bl-icon'),
      el('div', { className: 'bl-info' }, [span(nameOf(skin, entry.id), 'bl-name'), span(buildingBlurb(entry.id) || territoryBuildingDef(entry.id)?.effect || '', 'bl-desc'), costs]),
      el('div', { className: 'bl-act' }, [
        button(t(skin, 'construct', '건설'), () => handlers.build(entry.id), {
          class: 'bl-go',
          dataset: { action: `build:${entry.id}` },
          ...(entry.ok ? {} : { disabled: true, title: entry.reason ?? '' }),
        }),
        span(entry.ok ? '' : shortReason(entry.reason), 'bl-reason'),
      ]),
    );
    list.append(card);
  }
  if (list.childElementCount === 0) list.append(span(t(skin, 'allBuilt', '지을 수 있는 건물을 모두 지었습니다.'), 'sheet-note'));
  panel.append(list);
  overlay.append(panel);
  return overlay;
}
