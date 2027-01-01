/**
 * 건물 기능 탭(대장간·연병장·사당) 공용 조각: 리본 제목 · 점선 이름표 · 비용 줄 · 보유 자원 줄 · 영웅 그림.
 * 모양은 `병사 모집` 창(recruit.css)과 같은 클래스를 쓴다.
 */
import { missingCost, type Cost } from '../core/management';
import { specs } from '../spec';
import type { Hero } from '../spec/types';
import type { GameState, Resources } from '../core/types';
import { heroSpriteKey, heroSpriteUrl } from '../skins/assets/units';
import { resourceName, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon } from '../ui/icons';
import { unitThumb } from '../ui/sprites';

export function sectionHead(text: string, right?: string): HTMLElement {
  const head = el('div', { className: 'rw-head' }, [el('div', { className: 'rw-ribbon' }, [span(text, 'rw-ribbon-text')]), el('i', { className: 'rw-dots' })]);
  if (right !== undefined) head.append(span(right, 'rw-count'));
  return head;
}

export function label(text: string): HTMLElement {
  return el('div', { className: 'rw-label' }, [span(text, 'rw-label-text'), el('i', { className: 'rw-dash' })]);
}

export interface ResLine {
  key: string;
  amount: number;
  short: boolean;
}

export interface CostModel {
  lines: ResLine[];
  /** `1:12` · `즉시` */
  time: string;
  /** `-24%`(할인이 없으면 null) */
  timeCut: string | null;
  free: boolean;
}

export function costLines(state: GameState, cost: Cost): ResLine[] {
  const lack = missingCost(state, cost) as Record<string, number | undefined>;
  return Object.entries(cost).filter(([, n]) => (n ?? 0) > 0).map(([key, n]) => ({ key, amount: n ?? 0, short: lack[key] !== undefined }));
}

/** 보유 자원 줄. */
export function haveLines(state: GameState, keys: (keyof Resources)[]): ResLine[] {
  return keys.map((key) => ({ key, amount: state.resources[key] ?? 0, short: false }));
}

function resItem(skin: Skin, line: ResLine, have: boolean): HTMLElement {
  const name = resourceName(skin, line.key, line.key);
  const item = el('span', { className: `rw-cost${line.short ? ' pg-short' : ''}` }, [
    hasIcon(line.key) ? icon(line.key, 'v2-px') : span(name, 'rw-cost-num'),
    span(String(have ? Math.floor(line.amount) : Math.ceil(line.amount)), 'rw-cost-num'),
  ]);
  item.dataset.res = line.key;
  item.title = name;
  return item;
}

/** 비용 상자: 자원 · 시간(할인율) 한 줄, 보유 자원 한 줄. */
export function costBox(skin: Skin, cost: CostModel, have: ResLine[]): HTMLElement {
  const row = el('div', { className: 'rw-cost-row pg-cost' });
  if (cost.free) row.append(span(t(skin, 'free', '무료'), 'pg-free'));
  else for (const line of cost.lines) row.append(resItem(skin, line, false));
  const time = el('span', { className: 'rw-cost pg-time' }, [icon('hourglass', 'v2-px'), span(cost.time, 'rw-cost-num')]);
  if (cost.timeCut) time.append(span(cost.timeCut, 'pg-cut'));
  row.append(time);
  const own = el('div', { className: 'rw-cost-row pg-have' }, [span(t(skin, 'owned', '보유'), 'pg-have-label')]);
  for (const line of have) own.append(resItem(skin, line, true));
  return el('div', { className: 'rw-costs' }, [row, own]);
}

export interface PageButton {
  label: string;
  action: string;
  ok: boolean;
  reason: string | null;
}

export function pageButton(b: PageButton, act: (action: string) => void, className = 'rw-go'): HTMLButtonElement {
  const btn = el('button', { className, type: 'button', textContent: b.label });
  btn.dataset.action = b.action;
  if (b.ok) btn.addEventListener('click', () => act(b.action));
  else {
    btn.disabled = true;
    btn.title = b.reason ?? '';
  }
  return btn;
}

/** 영웅 그림(장군·책사·여궁수 중 담당 병종·스킬에 맞는 것). 그림이 없으면 이름 첫 글자. */
export function heroArt(skin: Skin, hero: Hero, className: string): HTMLElement {
  const classId = specs.soldiers.soldiers.find((s) => s.id === hero.boundSoldierId)?.classId ?? '';
  const text = hero.skill?.description ?? '';
  return unitThumb(heroSpriteUrl(skin, classId, text), `${className} v2-sprite`, spriteScale(skin, heroSpriteKey(classId, text))) ?? span(hero.name.slice(0, 1), className);
}
