/**
 * v2 군대 화면(3단계).
 *
 *   군대 선택(출정)            현재 지역의 군대              [모든 군대][영지][전투 보고]
 *   ┌ ⚔ 황야  [쉬움 1]  👕⇄ ┐  ▶ 수비군 (2/5) ····· 💡👕⇄   ▶ 보유 군대(2) ········ 👕⇄
 *   │ ① 팀 1   황야(25,24) ⚑ │  │ 팀 1 ✎      62칸/시간 │   │ 팀 1   황야(26,24)     │
 *   │   ⛑⛑                   │  │ ⛑⛑                     │   │ ⛑⛑                     │
 *   │ 행군 시간 0:00:07 (…)  │  │ 대기 중  ▣보물상자*1 획득 │   │ 대기 중 ▣보물상자*1 획득 │
 *   │ ···· 선택함: 1/5 ····· │  │  [수비측]  [공격측]     │
 *   └    [  확인  ]    [예측] ┘
 *
 * 보물상자 카드(열기 → 수령)와 생산량 정보 창도 여기서 그린다.
 * 그림은 우리 병종 스프라이트·icons.ts·이 파일의 자체 도트만 쓴다(캡처에서 잘라 쓰지 않음).
 * 게임에 아직 없는 기능(외형 👕 · 도움말 💡 · 팀 이름 바꾸기 ✎)은 자리만 두고 누르면 `준비 중` 안내를 띄운다.
 */
import type { BattlePrediction } from '../core/dispatch';
import type { ProductionResource } from '../core/production';
import { PRODUCTION_TABS } from '../core/production';
import type { TroopStack } from '../core/types';
import { parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { rewardLabels, soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { hasIcon, icon, type IconId } from '../ui/icons';
import { unitThumb } from '../ui/sprites';
import type {
  AllArmiesModel,
  ChestCardModel,
  CounterBadge,
  DispatchCardModel,
  DispatchWindowModel,
  LocalArmyModel,
  LocalSide,
  ProductionRowModel,
  ProductionWindowModel,
  ReportCardModel,
  TeamCardModel,
  TerritoryTabModel,
} from './army-model';
import { productionTabLabel } from './army-model';
import { drawPlotIcon } from './world-renderer';

// ── 자체 도트 ──

const PAL = { k: '#523C39', w: '#FFFBEF', y: '#FFD352', Y: '#DE9A52', r: '#D9473B', R: '#9C2E27', g: '#4AB231', b: '#6C8FC7', s: '#B9B4AA', l: '#E7DBC6', n: '#8A5A34' };
const ART: Record<string, PixelArt> = {
  shirt: parsePixelArt(['.kk...kk.', 'kwwk.kwwk', 'kwwwkwwwk', '.kkwwwkk.', '..kwwwk..', '..kwwwk..', '..kwwwk..', '..kkkkk..'], PAL),
  swap: parsePixelArt(['....k....', 'kkkkkk...', '....k..k.', '.......kk', 'k.kkkkkkk', 'kk.......', '.k..k....', '...kkkkkk', '....k....'], PAL),
  bulb: parsePixelArt(['..kkkk..', '.kyyyyk.', 'kyywyyyk', 'kyyyyyYk', '.kyyyYk.', '..kyyk..', '..kssk..', '..kssk..', '...kk...'], PAL),
  pencil: parsePixelArt(['......kk', '.....kyk', '....kyYk', '...kyYk.', '..kyYk..', '.kwYk...', 'kwwk....', 'kkk.....'], PAL),
  chart: parsePixelArt(['kkkkkkkkk', 'kwwwwwwyk', 'kwwwwwyyk', 'kwwywyyyk', 'kwyyyyyyk', 'kyyyyyyyk', 'kkkkkkkkk'], PAL),
  swords: parsePixelArt(['k.......k', 'wk.....kw', '.wk...kw.', '..wk.kw..', '...wkw...', '..kwkwk..', '.nk...kn.', 'nk.....kn'], { ...PAL, k: '#2B2020', w: '#F4F1EA' }),
  pin: parsePixelArt(['.kkkkk.', 'krrrrrk', 'krwwwrk', 'krrrrrk', '.krrrk.', '..krk..', '...k...'], PAL),
  house: parsePixelArt(['...kk...', '..krrk..', '.krrrrk.', 'krrrrrrk', '.kwwwwk.', '.kwkkwk.', '.kwknwk.', '.kkkkkk.'], PAL),
  shield: parsePixelArt(['kkkkkkk', 'kwwwwwk', 'kwwkwwk', 'kwkwkwk', '.kwwwk.', '..kwk..', '...k...'], PAL),
  chest: parsePixelArt(['.kkkkkkkkk.', 'knnnnnnnnnk', 'knYYYYYYYnk', 'kkkkkyykkkk', 'knnnnyynnnk', 'knnnnnnnnnk', 'knYYYYYYYnk', 'kkkkkkkkkkk'], PAL),
  chestOpen: parsePixelArt(['kkkkkkkkkkk', 'knnnnnnnnnk', 'kkkkkkkkkkk', '.kyyyyyyyk.', 'kkkkkyykkkk', 'knnnnnnnnnk', 'knYYYYYYYnk', 'kkkkkkkkkkk'], PAL),
  // 창 위 붉은 깃발(창대 + 제비꼬리 깃폭)
  banner: parsePixelArt(
    ['..................................sk', '.................................ssk', '.kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkssk.', 'knnnnnnnnnnnnnnnnnnnnnnnnnnnnnnssk..', '.kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk...', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrrrrrrrRRrrrrk.........', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrrrrrrrRRrrrrrk........', '...krwwrRRrrrrkkkrrrRRrrrrk.........', '...krwwrRRrrkk...kkrRRrrrrrk........', '...krwwrRRrk.......kRRrrrrrk........', '...krwwrRkk.........kkrrrrrk........', '...krwwrk.............krrrk.........', '...krwkk...............kkrrk........', '...kkk...................kkk........'],
    { ...PAL, r: '#D9473B', R: '#A8322A', w: '#EF7A62', s: '#DCD6C8' },
  ),
  silhouette: parsePixelArt(['....ssss....', '...ssssss...', '...s.ss.s...', '...ssssss...', '....ssss....', '..ssssssss..', '.ssssssssss.', '.ss.ssss.ss.', '.ss.ssss.ss.', '....s..s....', '....s..s....', 'ssssssssssss'], PAL),
};

function art(id: string, className: string): HTMLElement {
  const node = el('span', { className: `aw-px ${className}` });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(ART[id], 'v2-px');
  return node;
}

/** icons.ts 아이콘: 크기 클래스는 바깥 span 에 붙인다. */
function ico(id: IconId, className: string): HTMLElement {
  const node = icon(id, 'v2-px');
  node.classList.add(className);
  return node;
}

function btn(className: string, label: string, onClick: () => void, children: (Node | string)[] = []): HTMLButtonElement {
  const b = el('button', { className, type: 'button' });
  if (label) b.setAttribute('aria-label', label);
  b.title = label;
  b.append(...children);
  b.addEventListener('click', onClick);
  return b;
}

/** 오른쪽 위 둥근 네모 아이콘 단추(👕 ⇄ 💡). */
function tool(id: string, label: string, onClick: () => void, soon = false): HTMLButtonElement {
  const b = btn(`aw-tool is-${id}`, label, onClick, [art(id, 'aw-tool-art')]);
  if (soon) b.dataset.soon = 'true';
  return b;
}

function ribbon(text: string, count: string | null, tools: HTMLElement[]): HTMLElement {
  const r = el('div', { className: 'aw-ribbon-row' }, [el('div', { className: 'aw-ribbon' }, [span(text, 'aw-ribbon-text'), ...(count ? [span(count, 'aw-ribbon-count')] : [])]), el('i', { className: 'aw-dots' })]);
  if (tools.length) r.append(el('div', { className: 'aw-tools' }, tools));
  return r;
}

function overlay(kind: string, label: string, close: () => void, banner = false): { root: HTMLElement; frame: HTMLElement } {
  const root = el('div', { className: `v2-army-overlay is-${kind}` });
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', label);
  const frame = el('div', { className: 'aw-frame' });
  if (banner) frame.append(art('banner', 'aw-banner'));
  root.append(frame);
  root.addEventListener('click', (e) => {
    if (e.target === root || e.target === frame) close();
  });
  return { root, frame };
}

/** 한 줄에 그리는 병사 그림 수(부대 정원 20명). 넘는 인원은 `+n` 으로 적는다. */
export const UNIT_FIGURES = 20;

/** 유닛 줄: 병사 1명 = 그림 1개(대표님 제보 2027-01-02: 6명을 모집했는데 그림이 하나뿐). 많으면 겹쳐 선다. */
export function unitRow(skin: Skin, units: readonly TroopStack[]): HTMLElement {
  const row = el('div', { className: 'aw-units' });
  let room = UNIT_FIGURES;
  let hidden = 0;
  units.forEach((u, i) => {
    // 뒤에 남은 병종도 한 명씩은 보이게 자리를 남긴다.
    const shown = Math.max(0, Math.min(u.count, room - (units.length - 1 - i)));
    room -= shown;
    hidden += u.count - shown;
    for (let n = 0; n < shown; n += 1) {
      const cell = el('span', { className: 'aw-unit', title: `Lv.${u.level} ×${u.count}` });
      cell.dataset.soldier = u.soldierId;
      const img = unitThumb(soldierSpriteUrl(skin, u.soldierId), 'aw-unit-art v2-sprite', spriteScale(skin, soldierSpriteKey(u.soldierId)));
      cell.append(img ?? span(u.soldierId.slice(0, 1), 'aw-unit-glyph'), el('i', { className: 'aw-unit-hp' }));
      row.append(cell);
    }
  });
  if (hidden > 0) row.append(span(`+${hidden}`, 'aw-unit-more'));
  return row;
}

/** 팀 이름 옆 병력 수(`8명`). 병력이 없는 카드(적 진격 등)는 null. */
function headcount(skin: Skin, units: readonly TroopStack[]): HTMLElement[] {
  const total = units.reduce((n, u) => n + u.count, 0);
  return total > 0 ? [span(`${total}${t(skin, 'personCount', '명')}`, 'aw-total')] : [];
}

function cornerLink(text: string, index: number | null, focus: (i: number) => void): HTMLElement {
  if (index === null) return span(text, 'aw-corner is-plain');
  const b = btn('aw-corner is-link', text, () => focus(index), [text]);
  b.dataset.index = String(index);
  return b;
}

function chestLink(skin: Skin, n: number, onChest: () => void): HTMLElement {
  const b = btn('aw-chest-link', `${t(skin, 'chest', '보물상자')}*${n}`, onChest, [art('chest', 'aw-chest-mini'), span(`${t(skin, 'chest', '보물상자')}*${n} ${t(skin, 'obtained', '획득')}`)]);
  b.dataset.action = 'chest:popup';
  return b;
}

// ── 군대 선택(출정) ──

export interface DispatchWindowHandlers {
  toggle(id: string): void;
  confirm(): void;
  predict(): void;
  closePrediction(): void;
  close(): void;
  focus(index: number): void;
  soon(label: string): void;
  formation(): void;
}

function dispatchCard(skin: Skin, c: DispatchCardModel, h: DispatchWindowHandlers): HTMLElement {
  const card = el('div', { className: `aw-card aw-dcard${c.checked ? ' is-checked' : ''}${c.selectable ? '' : ' is-off'}` });
  card.dataset.army = c.id;
  card.setAttribute('role', 'checkbox');
  card.setAttribute('aria-checked', String(c.checked));
  card.tabIndex = 0;
  const box = el('span', { className: 'aw-check' });
  if (c.order !== null) box.textContent = String(c.order);
  card.append(
    el('div', { className: 'aw-card-top' }, [el('span', { className: 'aw-card-name' }, [box, span(c.name, 'aw-name'), ...headcount(skin, c.units)]), cornerLink(c.place, c.placeIndex, h.focus), art('pin', 'aw-pin')]),
    unitRow(skin, c.units),
  );
  const line = el('div', { className: 'aw-card-bottom' });
  if (c.counter) line.append(counterChip(c.counter));
  if (c.time) line.append(span(t(skin, 'marchTime', '행군 시간'), 'aw-muted'), span(c.time, 'aw-time'), ...(c.boost ? [span(c.boost, 'aw-boost')] : []));
  else if (c.note) line.append(span(c.note, 'aw-muted'));
  card.append(line);
  const toggle = (e: Event) => {
    if ((e.target as Element | null)?.closest?.('.aw-corner.is-link')) return;
    h.toggle(c.id);
  };
  card.addEventListener('click', toggle);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      h.toggle(c.id);
    }
  });
  return card;
}

function counterChip(c: CounterBadge): HTMLElement {
  const chip = span(c.text, `aw-counter is-${c.tone}`);
  chip.dataset.counter = c.tone;
  return chip;
}

function predictionCard(p: BattlePrediction, h: DispatchWindowHandlers, counter: CounterBadge | null, foe: string | null): HTMLElement {
  const pct = Math.round(p.winRate * 100);
  const box = el('div', { className: `aw-predict verdict-${pct >= 70 ? 'good' : pct >= 40 ? 'even' : 'bad'}` });
  box.append(
    el('div', { className: 'aw-predict-head' }, [span('전투 예측', 'aw-predict-title'), btn('aw-predict-x', '닫기', () => h.closePrediction(), ['✕'])]),
    el('div', { className: 'aw-predict-rate' }, [span('승률'), el('b', { textContent: `${pct}%` }), span(p.verdict, 'aw-predict-verdict')]),
    el('div', { className: 'aw-predict-row' }, [span('예상 손실'), el('b', { textContent: `${p.avgLosses}/${p.armyUnits}` })]),
    el('div', { className: 'aw-predict-row' }, [span(`적 ${p.enemyLabel}`), el('b', { textContent: `${p.avgKills}/${p.enemyUnits}` })]),
    ...(foe ? [el('div', { className: 'aw-predict-row' }, [span(`상성 (적 ${foe})`), counter ? counterChip(counter) : el('b', { textContent: '무관' })])] : []),
    el('p', { className: 'aw-predict-note', textContent: p.samples > 0 ? `모의 전투 ${p.samples}회 기준` : p.enemyUnits === 0 ? '지키는 병력이 없습니다' : '출전 부대가 없습니다' }),
  );
  return box;
}

export function buildDispatchWindow(skin: Skin, m: DispatchWindowModel, prediction: BattlePrediction | null, h: DispatchWindowHandlers): HTMLElement {
  const { root, frame } = overlay('dispatch', t(skin, 'pickArmy', '군대 선택'), h.close);
  root.dataset.index = String(m.index);
  const win = el('section', { className: 'aw-window aw-dispatch' });
  const target = el('div', { className: 'aw-band-target' }, [
    el('div', { className: 'aw-band-title' }, [art(m.kind === 'attack' ? 'swords' : 'pin', 'aw-band-icon'), span(m.title, 'aw-band-name')]),
  ]);
  if (m.badge) {
    const badge = span(m.badge.label, 'aw-badge');
    badge.style.setProperty('--badge', m.badge.color);
    target.append(badge);
  } else if (m.owner) target.append(el('div', { className: 'aw-band-owner' }, [art('house', 'aw-band-house'), span(m.owner)]));
  if (m.foeClasses) target.append(span(`${t(skin, 'foeClasses', '적 병과')}: ${m.foeClasses}`, 'aw-band-foe'));
  win.append(
    el('header', { className: 'aw-band' }, [
      target,
      el('div', { className: 'aw-tools' }, [tool('shirt', t(skin, 'outfitSoon', '군대 외형은 준비 중입니다.'), () => h.soon(t(skin, 'outfitSoon', '군대 외형은 준비 중입니다.')), true), tool('swap', t(skin, 'armyEdit', '부대 편성'), () => h.formation())]),
    ]),
  );
  const body = el('div', { className: 'aw-body' });
  body.append(el('h3', { className: 'aw-title', textContent: t(skin, 'pickArmy', '군대 선택') }));
  const list = el('div', { className: 'aw-list' });
  for (const c of m.cards) list.append(dispatchCard(skin, c, h));
  if (m.cards.length === 0) list.append(el('p', { className: 'aw-empty-text', textContent: t(skin, 'noDispatchArmy', '출정할 군대가 없습니다.') }));
  body.append(list);
  if (prediction) body.append(predictionCard(prediction, h, m.selectedCounter, m.foeClasses));
  const confirm = btn('aw-btn is-gold aw-confirm', t(skin, 'confirm', '확인'), () => h.confirm(), [t(skin, 'confirm', '확인')]);
  confirm.dataset.action = 'dispatch-confirm';
  const predict = btn('aw-predict-btn', t(skin, 'predict', '예측'), () => h.predict(), [art('chart', 'aw-predict-art'), span(t(skin, 'predict', '예측'))]);
  predict.dataset.action = 'dispatch-predict';
  body.append(el('footer', { className: 'aw-foot' }, [span(`${t(skin, 'selected', '선택함')}: ${m.count}/${m.max}`, 'aw-count'), confirm, predict]));
  win.append(body);
  frame.append(win);
  return root;
}

// ── 군대 카드(모든 군대 · 현재 지역) ──

interface TeamHandlers {
  focus(index: number): void;
  chest(): void;
  soon(label: string): void;
}

function teamCardNode(skin: Skin, c: TeamCardModel, h: TeamHandlers, rename: boolean): HTMLElement {
  const card = el('article', { className: `aw-card aw-tcard is-${c.statusId}` });
  card.dataset.troop = c.id;
  const name = el('span', { className: 'aw-card-name' }, [span(c.name, 'aw-name'), ...headcount(skin, c.units)]);
  if (rename) {
    const label = t(skin, 'renameSoon', '팀 이름 바꾸기는 준비 중입니다.');
    const pen = btn('aw-rename', label, () => h.soon(label), [art('pencil', 'aw-pencil')]);
    pen.dataset.soon = 'true';
    name.append(pen);
  }
  card.append(el('div', { className: 'aw-card-top' }, [name, cornerLink(c.corner, c.cornerIndex, h.focus)]));
  card.append(c.unitsText ? el('div', { className: 'aw-units is-text' }, [span(c.unitsText)]) : unitRow(skin, c.units));
  const bottom = el('div', { className: 'aw-card-bottom' }, [span(c.status, 'aw-muted aw-status')]);
  if (c.chests > 0) bottom.append(chestLink(skin, c.chests, h.chest));
  card.append(bottom);
  return card;
}

// ── 현재 지역의 군대 ──

export interface LocalArmyHandlers extends TeamHandlers {
  side(side: LocalSide): void;
  formation(): void;
  close(): void;
}

export function buildLocalArmyWindow(skin: Skin, m: LocalArmyModel, h: LocalArmyHandlers): HTMLElement {
  const title = t(skin, 'localArmy', '현재 지역의 군대');
  const { root, frame } = overlay('local', title, h.close, true);
  root.dataset.side = m.side;
  const win = el('section', { className: 'aw-window aw-local' });
  const body = el('div', { className: 'aw-body' });
  const tip = t(skin, 'tipSoon', '도움말은 준비 중입니다.');
  const outfit = t(skin, 'outfitSoon', '군대 외형은 준비 중입니다.');
  body.append(
    el('h3', { className: 'aw-title', textContent: title }),
    ribbon(m.ribbon, `(${m.count}/${m.max})`, [tool('bulb', tip, () => h.soon(tip), true), tool('shirt', outfit, () => h.soon(outfit), true), tool('swap', t(skin, 'armyEdit', '부대 편성'), () => h.formation())]),
  );
  const list = el('div', { className: 'aw-list' });
  for (const c of m.cards) list.append(teamCardNode(skin, c, h, m.side === 'defense'));
  if (m.cards.length === 0) list.append(el('div', { className: 'aw-empty' }, [art('silhouette', 'aw-empty-art')]));
  body.append(list);
  const sides: [LocalSide, string][] = [
    ['defense', t(skin, 'defenseSide', '수비측')],
    ['attack', t(skin, 'attackSide', '공격측')],
  ];
  const foot = el('footer', { className: 'aw-foot aw-sides' });
  for (const [id, label] of sides) {
    const b = btn(`aw-btn ${id === m.side ? 'is-pale is-active' : 'is-gold'}`, label, () => h.side(id), [label]);
    b.dataset.side = id;
    b.setAttribute('aria-pressed', String(id === m.side));
    foot.append(b);
  }
  body.append(foot);
  win.append(body);
  frame.append(win);
  return root;
}

// ── 군대 창 3탭 ──

export type TroopsTabId = 'armies' | 'territory' | 'reports';

export interface TroopsWindowHandlers extends TeamHandlers {
  tab(id: TroopsTabId): void;
  report(mode: 'stats' | 'replay', id: number): void;
  shortcut(id: string): void;
  formation(): void;
  close(): void;
}

export interface TroopsWindowContent {
  tab: TroopsTabId;
  armies?: AllArmiesModel;
  territory?: TerritoryTabModel;
  reports?: ReportCardModel[];
}

const TERRITORY_SHORTCUTS: [string, string][] = [
  ['main', '메인 화면'],
  ['food', '식량'],
  ['wood', '목재'],
  ['stone', '석재'],
];

function armiesBody(skin: Skin, m: AllArmiesModel, h: TroopsWindowHandlers): HTMLElement[] {
  const outfit = t(skin, 'outfitSoon', '군대 외형은 준비 중입니다.');
  const list = el('div', { className: 'aw-list' });
  for (const c of m.cards) list.append(teamCardNode(skin, c, h, false));
  if (m.cards.length === 0) list.append(el('div', { className: 'aw-empty' }, [art('silhouette', 'aw-empty-art')]));
  return [ribbon(`${t(skin, 'ownedArmies', '보유 군대')}(${m.count})`, null, [tool('shirt', outfit, () => h.soon(outfit), true), tool('swap', t(skin, 'armyEdit', '부대 편성'), () => h.formation())]), list];
}

/** 거점 그림(월드맵과 같은 성 이미지), 못 불러오면 아이콘. */
function capitalPicture(): HTMLElement {
  const box = el('span', { className: 'aw-terr-icon' });
  const img = el('img', { className: 'aw-terr-img', src: 'sprites/v2/capital-56.png', alt: '' });
  img.addEventListener('error', () => img.replaceWith(ico('capital', 'aw-terr-capital')));
  box.append(img);
  return box;
}

function territoryBody(skin: Skin, m: TerritoryTabModel, h: TroopsWindowHandlers): HTMLElement[] {
  const head = el('div', { className: 'aw-terr-head' }, [
    capitalPicture(),
    el('div', { className: 'aw-terr-text' }, [
      el('div', { className: 'aw-terr-line' }, [span(`${t(skin, 'territoryCount', '영지 수량')}: ${m.total}`), span(`${t(skin, 'territoryScore', '영지 점수')}: ${m.score}`, 'aw-terr-score')]),
      el('div', { className: 'aw-terr-line' }, [span(t(skin, 'capitalTruce', '거점 휴전')), art('shield', 'aw-terr-shield'), span(m.truce, m.truceActive ? 'aw-truce is-on' : 'aw-truce')]),
    ]),
    el('p', { className: 'aw-terr-desc', textContent: m.desc }),
  ]);
  const rows = el('div', { className: 'aw-terr-rows' });
  for (const r of m.rows) {
    const row = el('div', { className: `aw-terr-row${r.count > 0 ? ' is-owned' : ''}` }, [
      el('div', { className: 'aw-terr-left' }, [span(r.label, 'aw-terr-label'), span(r.sub, 'aw-terr-sub')]),
      el('div', { className: 'aw-terr-right' }, [span(t(skin, 'earned', '획득함')), ico('coin', 'aw-terr-coin'), span(`: ${r.points}`)]),
    ]);
    row.dataset.tier = r.tierId;
    row.style.setProperty('--tier', r.color);
    rows.append(row);
  }
  const foot = el('footer', { className: 'aw-foot aw-shortcuts' });
  for (const [id, label] of TERRITORY_SHORTCUTS) {
    const text = id === 'main' ? t(skin, 'shortcut_main', label) : productionTabLabel(skin, id as ProductionResource);
    const b = btn(`aw-btn ${id === 'main' ? 'is-pale' : 'is-gold'}`, text, () => h.shortcut(id), [text]);
    b.dataset.action = `territory:${id}`;
    foot.append(b);
  }
  return [head, el('i', { className: 'aw-sep' }), rows, foot];
}

function reportsBody(skin: Skin, cards: ReportCardModel[], h: TroopsWindowHandlers): HTMLElement[] {
  const list = el('div', { className: 'aw-list aw-reports' });
  for (const c of cards) {
    const card = el('article', { className: `aw-card aw-rcard ${c.won ? 'is-won' : 'is-lost'}` });
    card.dataset.report = String(c.id);
    const stats = btn('aw-rstats', t(skin, 'stats', '통계'), () => h.report('stats', c.id), [art('chart', 'aw-rstats-art')]);
    stats.dataset.action = 'report-stats';
    const replay = btn('aw-btn is-orange aw-replay', t(skin, 'replay', '다시보기'), () => h.report('replay', c.id), [t(skin, 'replay', '다시보기')]);
    replay.dataset.action = 'report-replay';
    if (!c.replayable) {
      replay.disabled = true;
      replay.title = '출전 명단이 없는 예전 기록입니다';
    }
    card.append(
      el('div', { className: 'aw-rhead' }, [el('span', { className: 'aw-rbadge' }, [art('swords', 'aw-rbadge-art'), span(c.badge)]), span(c.time, 'aw-rtime')]),
      el('div', { className: 'aw-rlines' }, c.lines.map((line) => el('p', { textContent: line }))),
      stats,
      replay,
    );
    list.append(card);
  }
  if (cards.length === 0) list.append(el('p', { className: 'aw-empty-text', textContent: t(skin, 'noBattle', '아직 전투 기록이 없습니다.') }));
  return [list];
}

export function buildTroopsWindow(skin: Skin, c: TroopsWindowContent, h: TroopsWindowHandlers): HTMLElement {
  const { root, frame } = overlay('troops', t(skin, 'troops', '군대'), h.close, true);
  root.dataset.tab = c.tab;
  const win = el('section', { className: `aw-window aw-troops is-${c.tab}` });
  const tabs = el('nav', { className: 'aw-band aw-tabs', role: 'tablist' });
  const labels: [TroopsTabId, string][] = [
    ['armies', t(skin, 'allArmies', '모든 군대')],
    ['territory', t(skin, 'territoryTab', '영지')],
    ['reports', t(skin, 'battleReports', '전투 보고')],
  ];
  for (const [id, label] of labels) {
    const b = btn(`aw-tab${id === c.tab ? ' is-active' : ''}`, label, () => h.tab(id), [label]);
    b.dataset.tab = id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(id === c.tab));
    tabs.append(b);
  }
  const body = el('div', { className: 'aw-body' });
  if (c.tab === 'armies' && c.armies) body.append(...armiesBody(skin, c.armies, h));
  if (c.tab === 'territory' && c.territory) body.append(...territoryBody(skin, c.territory, h));
  if (c.tab === 'reports' && c.reports) body.append(...reportsBody(skin, c.reports, h));
  win.append(tabs, body);
  frame.append(win);
  return root;
}

// ── 보물상자 카드 ──

export interface ChestCardHandlers {
  open(): void;
  claim(): void;
  close(): void;
}

const REWARD_ICON: Record<string, IconId> = { food: 'food', wood: 'wood', stone: 'stone', gold: 'coin', iron: 'iron' };

export function buildChestCard(skin: Skin, m: ChestCardModel, h: ChestCardHandlers): HTMLElement {
  const root = el('div', { className: `v2-army-overlay is-chest step-${m.step}` });
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t(skin, 'chest', '보물상자'));
  root.dataset.step = m.step;
  const frame = el('div', { className: 'aw-frame' });
  root.append(frame);
  root.addEventListener('click', (e) => {
    if (e.target === root || e.target === frame) h.close();
  });
  const card = el('div', { className: `aw-chest grade-${m.grade}` });
  const text = el('div', { className: 'aw-chest-text' }, [span(m.title, 'aw-chest-title')]);
  if (m.step === 'closed') text.append(span(t(skin, 'chestHint', '무엇이 들어 있는지 열어보세요.'), 'aw-chest-desc'));
  else if (m.step === 'opened') {
    const labels = rewardLabels(skin);
    const line = el('div', { className: 'aw-chest-rewards' });
    for (const r of m.rewards) {
      const id = REWARD_ICON[r.key];
      const item = el('span', { className: 'aw-chest-reward' }, [...(id && hasIcon(id) ? [ico(id, 'aw-chest-ricon')] : [span(labels[r.key] ?? r.key, 'aw-chest-rname')]), span(String(r.amount))]);
      item.dataset.reward = r.key;
      line.append(item);
    }
    text.append(line);
  } else text.append(span(t(skin, 'noChest', '받을 보상이 없습니다.'), 'aw-chest-desc'));
  card.append(art(m.step === 'opened' ? 'chestOpen' : 'chest', 'aw-chest-art'), text);
  if (m.step === 'closed') {
    const b = btn('aw-btn is-orange aw-chest-btn', t(skin, 'open', '열기'), () => h.open(), [t(skin, 'open', '열기')]);
    b.dataset.action = 'chest-open';
    card.append(b);
  } else if (m.step === 'opened') {
    const b = btn('aw-btn is-gold aw-chest-btn', t(skin, 'chestClaim', '수령'), () => h.claim(), [t(skin, 'chestClaim', '수령')]);
    b.dataset.action = 'chest-claim';
    card.append(b);
  }
  frame.append(card);
  return root;
}

// ── 생산량 정보 ──

export interface ProductionWindowHandlers {
  tab(resource: ProductionResource): void;
  close(): void;
}

/** 생산량 표 그림: 영지 건물은 건물 이미지, 자원지는 월드맵과 같은 자원지 도트(레벨별). */
function rowPicture(r: ProductionRowModel, resource: ProductionResource): HTMLElement {
  const fallback = () => ico(resource, 'aw-picon');
  if (r.art && 'building' in r.art) {
    const box = el('span', { className: 'aw-picon is-image' });
    const img = el('img', { className: 'aw-picon-img', src: `sprites/v2/holding/${r.art.building}.png`, alt: '' });
    img.addEventListener('error', () => box.replaceWith(fallback()));
    box.append(img);
    return box;
  }
  if (r.art && 'plot' in r.art) {
    const size = 48;
    const canvas = el('canvas', { className: 'aw-picon is-plot', width: size, height: size });
    const ctx = typeof canvas.getContext === 'function' ? (() => { try { return canvas.getContext('2d'); } catch { return null; } })() : null;
    if (!ctx) return fallback();
    drawPlotIcon(ctx, r.art.plot, r.art.level, size);
    canvas.dataset.plot = `${r.art.plot}:${r.art.level}`;
    return canvas;
  }
  return fallback();
}

export function buildProductionWindow(skin: Skin, m: ProductionWindowModel, h: ProductionWindowHandlers): HTMLElement {
  const title = t(skin, 'productionInfo', '생산량 정보');
  const { root, frame } = overlay('production', title, h.close);
  root.dataset.resource = m.resource;
  const win = el('section', { className: 'aw-window aw-production' });
  const body = el('div', { className: 'aw-body' });
  const table = el('div', { className: 'aw-ptable' });
  table.append(
    el('div', { className: 'aw-prow is-head' }, [span(t(skin, 'resourceSite', '자원지'), 'aw-pc-name'), span(t(skin, 'production', '생산량'), 'aw-pc-num'), span(t(skin, 'quantity', '수량'), 'aw-pc-num')]),
  );
  const scroll = el('div', { className: 'aw-pscroll' });
  for (const r of m.rows) {
    const row = el('div', { className: `aw-prow is-${r.kind}` }, [
      el('span', { className: 'aw-pc-name' }, [rowPicture(r, m.resource), span(r.name)]),
      span(r.amount, 'aw-pc-num'),
      span(r.count, 'aw-pc-num'),
    ]);
    row.dataset.row = r.id;
    scroll.append(row);
  }
  table.append(scroll);
  const sums = el('div', { className: 'aw-psums' });
  for (const s of m.sums) {
    const row = el('div', { className: `aw-psum${s.total ? ' is-total' : ''}` }, [span(s.label, 'aw-pc-name'), span(s.value, 'aw-pc-num')]);
    row.dataset.sum = s.key;
    sums.append(row);
  }
  const foot = el('footer', { className: 'aw-foot aw-ptabs' });
  for (const id of PRODUCTION_TABS) {
    const label = productionTabLabel(skin, id);
    const b = btn(`aw-btn ${id === m.resource ? 'is-pale is-active' : 'is-gold'}`, label, () => h.tab(id), [label]);
    b.dataset.tab = id;
    b.dataset.action = `production:${id}`;
    b.setAttribute('aria-pressed', String(id === m.resource));
    foot.append(b);
  }
  body.append(el('h3', { className: 'aw-title', textContent: title }), table, sums, el('p', { className: 'aw-stock', textContent: m.stock }), foot);
  win.append(body);
  frame.append(win);
  return root;
}
