import { button, el, span } from './dom';
import type { Skin } from '../skins';
import type { GameState } from '../core/types';
import {
  DISPATCH_MAX,
  difficultyBadge,
  dispatchArmies,
  fmtMarchClock,
  type BattlePrediction,
  type DispatchArmyCard,
} from '../core/dispatch';
import { tileInfo } from './model';
import { unitIcons } from './troops-panel';

/**
 * 타일 `[점령]` → `군대 선택` 출정 모달.
 * 상단 타일명 + 난이도 배지, 체크박스형 군대 카드(팀명·현재 위치·유닛 아이콘·행군 시간 MM:SS),
 * 하단 `선택함: N/5` + [확인], 우하단 [예측](승률·손실 팝업).
 */
export interface DispatchViewState {
  index: number;
  selected: string[];
  /** [예측] 결과(누르기 전에는 null) */
  prediction: BattlePrediction | null;
}

export interface DispatchHandlers {
  toggle(id: string): void;
  confirm(): void;
  predict(): void;
  closePrediction(): void;
  close(): void;
}

function armyCardNode(skin: Skin, card: DispatchArmyCard, checked: boolean, handlers: DispatchHandlers): HTMLElement {
  const node = el('label', { className: `dispatch-card${checked ? ' checked' : ''}${card.selectable ? '' : ' disabled'}` });
  node.dataset.army = card.id;
  const box = el('input', { type: 'checkbox', className: 'dispatch-check', checked, disabled: !card.selectable && !checked });
  box.dataset.action = 'dispatch-toggle';
  box.addEventListener('change', () => handlers.toggle(card.id));
  node.append(
    box,
    el('div', { className: 'dispatch-card-main' }, [
      el('div', { className: 'dispatch-card-head' }, [el('b', { className: 'dispatch-team', textContent: card.name }), span(card.location, 'dispatch-loc')]),
      unitIcons(skin, card.units),
      ...(card.reason ? [span(card.reason, 'dispatch-reason')] : []),
    ]),
    el('div', { className: 'dispatch-time' }, [span('행군 시간', 'dispatch-time-label'), el('b', { textContent: card.marchSeconds === null ? '--:--' : fmtMarchClock(card.marchSeconds) })]),
  );
  return node;
}

function predictionNode(prediction: BattlePrediction, handlers: DispatchHandlers): HTMLElement {
  const pct = Math.round(prediction.winRate * 100);
  const box = el('div', { className: `dispatch-predict verdict-${pct >= 70 ? 'good' : pct >= 40 ? 'even' : 'bad'}`, role: 'dialog' });
  box.setAttribute('aria-label', '전투 예측');
  box.append(
    el('h4', { textContent: '전투 예측' }),
    el('div', { className: 'predict-rate' }, [span('승률', 'predict-label'), el('b', { textContent: `${pct}%` }), span(prediction.verdict, 'predict-verdict')]),
    el('div', { className: 'predict-row' }, [span('예상 손실', 'predict-label'), el('b', { textContent: `${prediction.avgLosses}/${prediction.armyUnits}` })]),
    el('div', { className: 'predict-row' }, [span(`적 ${prediction.enemyLabel}`, 'predict-label'), el('b', { textContent: `${prediction.avgKills}/${prediction.enemyUnits}` })]),
    el('p', { className: 'predict-note', textContent: prediction.samples > 0 ? `모의 전투 ${prediction.samples}회 기준` : prediction.enemyUnits === 0 ? '지키는 병력이 없습니다' : '출전 부대가 없습니다' }),
    button('닫기', () => handlers.closePrediction(), { class: 'predict-close', dataset: { action: 'dispatch-predict-close' } }),
  );
  return box;
}

export function buildDispatchModal(skin: Skin, state: GameState, view: DispatchViewState, handlers: DispatchHandlers): HTMLElement {
  const cards = dispatchArmies(state, view.index);
  const badge = difficultyBadge(state, view.index);
  const info = tileInfo(skin, state, view.index);
  const overlay = el('div', { className: 'dispatch-backdrop' });
  overlay.dataset.index = String(view.index);
  const frame = el('div', { className: 'dispatch-modal', role: 'dialog' });
  frame.setAttribute('aria-label', '군대 선택');
  const level = span(badge.name, `dispatch-level tier-${badge.id}`);
  level.style.setProperty('--tier-color', badge.color);
  level.title = badge.label;
  frame.append(
    el('header', { className: 'dispatch-head' }, [
      el('h3', { className: 'dispatch-title', textContent: '군대 선택' }),
      el('div', { className: 'dispatch-target' }, [span(info?.title ?? `(${state.tiles[view.index]?.x},${state.tiles[view.index]?.y})`, 'dispatch-tile'), level]),
      button('✕', () => handlers.close(), { class: 'dispatch-close', dataset: { action: 'dispatch-close' }, aria: { 'aria-label': '닫기' } }),
    ]),
  );
  const list = el('div', { className: 'dispatch-list' });
  for (const card of cards) list.append(armyCardNode(skin, card, view.selected.includes(card.id), handlers));
  frame.append(list);
  // [예측] 결과는 목록과 하단 바 사이에 펼친다(우하단 [예측] 버튼 바로 위).
  if (view.prediction) frame.append(predictionNode(view.prediction, handlers));
  const count = view.selected.length;
  frame.append(
    el('footer', { className: 'dispatch-foot' }, [
      span(`선택함: ${count}/${DISPATCH_MAX}`, 'dispatch-count'),
      button('확인', () => handlers.confirm(), { class: 'dispatch-confirm primary', dataset: { action: 'dispatch-confirm' }, disabled: count === 0 }),
      button('예측', () => handlers.predict(), { class: 'dispatch-predict-btn', dataset: { action: 'dispatch-predict' } }),
    ]),
  );
  overlay.append(frame);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) handlers.close();
  });
  return overlay;
}
