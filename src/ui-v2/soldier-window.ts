/**
 * v2 병사 화면.
 *
 *   병사 상태 창                         해제할 병사 선택:
 *   ┌[초상] 병사(장창)        창병 ┐     ┌ [⛑][⛑][⛑]   [무료 초기화] ┐
 *   │       레벨1   공격 속도: 2   │     │ ┌ 장창 창병              ┐ │
 *   │ ♥135/135  ♨4/6   👢3칸     │     │ │ 레벨 ◁ 1 ▷             │ │
 *   │ ✊10       🏹1칸  🍞2        │     │ │ ♥…  ♨…  👢…  ✊… 🏹… 🍞… │ │
 *   │ [스킬][스킬]                 │     │ │ 행군 속도 · 비용 계수   │ │
 *   │ [장비] ▽   ┌ 군대 목록 ┐     │     │ └               ★★★★☆ ┘ │
 *   │ 소속 군대:          팀 1 ▽   │     │ [📖]   [  해제  ]   [✓]  │
 *   └               [🍞] [EXP]     ┘     └───────────────────────────┘
 *
 *   점령 성공: 빛살 + 금색 띠 `점령 성공` + 시간당 생산량 카드 + 보물상자 + `아무 곳이나 탭하여 계속하세요`
 *
 * 그림은 우리 병종 스프라이트와 이 파일의 자체 도트만 쓴다(캡처에서 잘라 쓰지 않음).
 */
import { parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { soldierSpriteKey, soldierSpriteUrl, spriteScale, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { unitThumb } from '../ui/sprites';
import type { CaptureGainModel, DominanceLine, ReleaseBoxModel, SkillChip, SoldierCardModel, StatCell, StatKey } from './soldier-model';

// ── 자체 도트 ──

const PAL = { k: '#523C39', w: '#FFFBEF', y: '#FFD352', Y: '#DE9A52', r: '#D9473B', R: '#9C2E27', o: '#F08A3C', g: '#4AB231', G: '#2F7A22', b: '#6C8FC7', s: '#B9B4AA', l: '#E7DBC6', n: '#8A5A34', N: '#C98A4E' };
const ART: Record<string, PixelArt> = {
  hp: parsePixelArt(['.kk.kk.', 'krrkrrk', 'krwrrRk', 'krrrrRk', '.krrRk.', '..kRk..', '...k...'], PAL),
  rage: parsePixelArt(['...k...', '..kok..', '.kook..', '.koyok.', 'kooyyok', 'koyyyok', '.koook.', '..kkk..'], PAL),
  move: parsePixelArt(['.kkkk..', '.knnk..', '.knnk..', '.knnk..', '.knnkk.', 'knnnnnk', 'kNNNNNk', 'kkkkkkk'], PAL),
  atk: parsePixelArt(['..kk...', '.kssk..', '.kssk..', '.kssk..', 'kkkkkk.', '.knnk..', '.knnk..', '..kk...'], PAL),
  range: parsePixelArt(['kkk....k', 'k..k..k.', 'k...kk..', '.k..kk..', '..kk..k.', '..k....k', '.k......', 'k.......'], PAL),
  upkeep: parsePixelArt(['..kkkk..', '.kYYYYk.', 'kYyyyyYk', 'kyyyyyyk', 'kYYYYYYk', '.kkkkkk.'], PAL),
  bun: parsePixelArt(['...kkkk...', '..kNNNNk..', '.kNyyyyNk.', 'kNyyyyyyNk', 'kNNNNNNNNk', 'kwwwwwwwwk', '.kkkkkkkk.'], PAL),
  exp: parsePixelArt(['kkkkkkkkk', 'kyyyyyyyk', 'kykkykkyk', 'kykyyyyyk', 'kykkykkyk', 'kyyyyyyyk', 'krrrrrrrk', 'kkkkkkkkk'], PAL),
  passive: parsePixelArt(['kkkkkkk', 'kwwwwwk', 'kwkwkwk', 'kwwkwwk', 'kwkwkwk', '.kwwwk.', '..kwk..', '...k...'], { ...PAL, w: '#F4F1EA', k: '#8A6D5A' }),
  active: parsePixelArt(['....kk', '...kyk', 'kkkyyk', 'kyyyk.', 'kkkyyk', '...kyk', '....kk'], { ...PAL, k: '#9C2E27', y: '#FFD352' }),
  slot: parsePixelArt(['......kk', '.....ksk', '....ksk.', 'k..ksk..', '.kksk...', '..kk....', '.k.k....', 'k.......'], { ...PAL, k: '#B9B4AA', s: '#DCD6C8' }),
  book: parsePixelArt(['kkkkkkkk', 'kNyyyyyk', 'kNykkkyk', 'kNyyyyyk', 'kNykkkyk', 'kNyyyyyk', 'kNyyyyyk', 'kkkkkkkk'], PAL),
  check: parsePixelArt(['.......kk', '......kgk', 'kk...kgk.', 'kgk.kgk..', '.kgkgk...', '..kgk....', '...k.....'], PAL),
  coin: parsePixelArt(['.kkkkk.', 'kyyyyyk', 'kyYYYyk', 'kyYyYyk', 'kyYYYyk', 'kyyyyyk', '.kkkkk.'], PAL),
  plus: parsePixelArt(['..kk..', '..kk..', 'kkkkkk', 'kkkkkk', '..kk..', '..kk..'], { ...PAL, k: '#DE9A52' }),
  chest: parsePixelArt(['.kkkkkkkkk.', 'knnnnnnnnnk', 'knYYYYYYYnk', 'kkkkkyykkkk', 'knnnnyynnnk', 'knnnnnnnnnk', 'knYYYYYYYnk', 'kkkkkkkkkkk'], PAL),
  silhouette: parsePixelArt(['..kkkk..', '.kkkkkk.', '.kkkkkk.', '..kkkk..', '.kkkkkk.', 'kkkkkkkk', 'kkkkkkkk'], { ...PAL, k: '#C9BBA2' }),
  star: parsePixelArt(['...k...', '..kyk..', 'kkkykkk', 'kyyyyyk', '.kyyyk.', 'kyykyyk', 'kk...kk'], PAL),
  starOff: parsePixelArt(['...k...', '..kwk..', 'kkkwkkk', 'kwwwwwk', '.kwwwk.', 'kwwkwwk', 'kk...kk'], PAL),
};

/** 이미 스킨 문구(t)로 고른 글자: 명칭 치환(예: 영웅 이름 `장비`)을 건너뛴다. */
function plain(text: string, className: string): HTMLElement {
  const node = span(text, className);
  node.setAttribute('data-skinned', '');
  return node;
}

function art(id: keyof typeof ART, className: string): HTMLElement {
  const node = el('span', { className: `sw-px ${className}` });
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = pixelArtSvg(ART[id], 'v2-px');
  return node;
}

function btn(text: string, className: string, onClick: (() => void) | null, action?: string): HTMLButtonElement {
  const b = el('button', { className: `sw-btn ${className}`, type: 'button' });
  if (text) b.append(span(text, 'sw-btn-text'));
  if (action) b.dataset.action = action;
  if (onClick) b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  else b.disabled = true;
  return b;
}

function portrait(skin: Skin, soldierId: string, className: string): HTMLElement {
  const box = el('span', { className: `sw-portrait ${className}` });
  const img = unitThumb(soldierSpriteUrl(skin, soldierId), 'sw-sprite v2-sprite', spriteScale(skin, soldierSpriteKey(soldierId)));
  box.append(img ?? art('silhouette', 'sw-sil'));
  return box;
}

const STAT_ART: Record<StatKey, keyof typeof ART> = { hp: 'hp', rage: 'rage', move: 'move', atk: 'atk', range: 'range', upkeep: 'upkeep' };

function statGrid(stats: StatCell[]): HTMLElement {
  const grid = el('div', { className: 'sw-stats' });
  for (const s of stats) {
    const cell = el('div', { className: `sw-stat is-${s.key}` }, [art(STAT_ART[s.key], 'sw-stat-ico'), span(s.value, 'sw-stat-value')]);
    cell.title = s.label;
    cell.setAttribute('aria-label', `${s.label} ${s.value}`);
    grid.append(cell);
  }
  return grid;
}

function skillRow(skills: SkillChip[]): HTMLElement {
  const row = el('div', { className: 'sw-skills' });
  for (const k of skills) {
    const tile = el('span', { className: `sw-skill${k.passive ? ' is-passive' : ' is-active'}` }, [art(k.passive ? 'passive' : 'active', 'sw-skill-ico'), span(k.name.slice(0, 2), 'sw-skill-glyph')]);
    tile.title = `${k.name} (${k.type})`;
    tile.setAttribute('aria-label', `${k.name} ${k.type}`);
    row.append(tile);
  }
  return row;
}

/** 패시브 `○○ 압도` 설명(스킬 칸 아래 한 줄). */
function dominanceRow(d: DominanceLine | null): HTMLElement[] {
  if (!d) return [];
  const row = el('p', { className: 'sw-dominance' }, [span(d.name, 'sw-dominance-name'), span(d.text, 'sw-dominance-text')]);
  row.dataset.passive = d.name;
  return [row];
}

// ── 병사 상태 창 ──

export type SoldierPopup = 'scroll' | 'equip' | 'team' | null;

export interface SoldierWindowHandlers {
  close(): void;
  popup(kind: SoldierPopup): void;
  /** 경험치 두루마리로 바로 레벨업 */
  confirm(): void;
  equip(instId: string): void;
  unequip(instId: string): void;
  /** 팀 바꾸기는 편성 화면에서 */
  formation(): void;
  soon(): void;
}

export interface TeamOption {
  label: string;
  count: string;
  current: boolean;
}

function confirmDialog(skin: Skin, m: SoldierCardModel, h: SoldierWindowHandlers): HTMLElement {
  const b = m.scroll;
  const box = el('div', { className: 'sw-confirm' });
  box.setAttribute('role', 'alertdialog');
  box.addEventListener('click', (e) => e.stopPropagation());
  box.append(
    span(t(skin, 'noticeTitle', '알림'), 'sw-confirm-tab'),
    el('p', { className: 'sw-confirm-text' }, [
      art('exp', 'sw-confirm-ico'),
      span(b.ok ? `${b.costText}을(를) 사용해 Lv.${b.from}에서 Lv.${b.to}까지 ${t(skin, 'upgradeAsk', '업그레이드 하시겠습니까?')}` : (b.reason ?? '')),
    ]),
    el('div', { className: 'sw-confirm-btns' }, [
      btn(t(skin, 'cancel', '취소'), 'is-orange', () => h.popup(null), 'soldier-cancel'),
      btn(t(skin, 'confirm', '확인'), 'is-gold', b.ok ? () => h.confirm() : null, 'soldier-scroll'),
    ]),
  );
  return box;
}

export function buildSoldierWindow(skin: Skin, m: SoldierCardModel, popup: SoldierPopup, teams: TeamOption[], h: SoldierWindowHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-soldier-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      if (popup) h.popup(null);
      else h.close();
    }
  });
  const frame = el('div', { className: 'sw-frame' });
  frame.addEventListener('click', (e) => {
    if (e.target !== frame) return;
    if (popup) h.popup(null);
    else h.close();
  });
  overlay.append(frame);
  const card = el('section', { className: 'sw-card' });
  card.dataset.soldier = m.soldierId;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', m.name);
  card.classList.toggle('is-dim', popup === 'equip');

  const lv = el('span', { className: 'sw-lv' }, [span(`${t(skin, 'levelWord', '레벨')}${m.level}`)]);
  card.append(
    el('header', { className: 'sw-head' }, [
      portrait(skin, m.soldierId, 'is-head'),
      el('div', { className: 'sw-head-main' }, [
        el('div', { className: 'sw-row' }, [span(m.name, 'sw-name'), span(m.classLabel, 'sw-class')]),
        el('div', { className: 'sw-row' }, [lv, span(`${t(skin, 'attackSpeedLabel', '공격 속도')}: ${m.attackSpeed}`, 'sw-aspd')]),
      ]),
    ]),
    statGrid(m.stats),
    skillRow(m.skills),
    ...dominanceRow(m.dominance),
  );

  if (m.owner) {
    card.append(
      el('div', { className: 'sw-info' }, [
        el('div', { className: 'sw-row' }, [span(`${t(skin, 'belongArmy', '소속 군대')}:`), span(m.team, 'sw-info-v')]),
        el('div', { className: 'sw-row' }, [span(`${t(skin, 'belongPlayer', '소속 플레이어')}:`), span(m.owner, 'sw-info-v')]),
      ]),
    );
    frame.append(card);
    return overlay;
  }

  // 장비 줄: 칸 · ▽ (· 팀 목록)
  const gear = el('div', { className: 'sw-gear' });
  const slot = el('button', { className: 'sw-slot', type: 'button' });
  slot.dataset.action = 'soldier-equip';
  if (m.equipped.length > 0) slot.append(span(m.equipped[0].name.slice(0, 2), 'sw-slot-name'));
  else slot.append(art(popup === 'equip' ? 'plus' : 'slot', 'sw-slot-ico'));
  slot.setAttribute('aria-label', m.equipped[0]?.name ?? t(skin, 'swNoEquip', '장비 없음'));
  if (m.equipped.length === 0) slot.setAttribute('data-skinned', '');
  slot.addEventListener('click', () => h.popup(popup === 'equip' ? null : 'equip'));
  const caret = el('button', { className: 'sw-caret', type: 'button' }, [span('▽')]);
  caret.dataset.action = 'soldier-equip';
  caret.addEventListener('click', () => h.popup(popup === 'equip' ? null : 'equip'));
  gear.append(slot, caret);
  if (popup === 'equip') {
    const bulk = el('button', { className: 'sw-bulk', type: 'button' }, [icon('hammer', 'v2-px'), plain(t(skin, 'bulkSwap', '일괄 교체 설정'), 'sw-bulk-text')]);
    bulk.dataset.action = 'soldier-bulk';
    bulk.addEventListener('click', () => h.soon());
    gear.append(bulk);
  }
  if (popup === 'team') {
    const list = el('div', { className: 'sw-teams' });
    const add = el('button', { className: 'sw-team is-add', type: 'button' }, [span('+', 'sw-team-plus'), span(t(skin, 'createArmy', '군대 창설'))]);
    add.dataset.action = 'soldier-team-new';
    add.addEventListener('click', () => h.formation());
    list.append(add);
    for (const team of teams) {
      const row = el('button', { className: `sw-team${team.current ? ' is-current' : ''}`, type: 'button' }, [
        portrait(skin, m.soldierId, 'is-mini'),
        span(team.label, 'sw-team-name'),
        span(team.count, 'sw-team-count'),
      ]);
      row.dataset.action = 'soldier-team';
      row.addEventListener('click', () => h.formation());
      list.append(row);
    }
    gear.append(list);
  }
  card.append(gear);

  const teamBtn = el('button', { className: 'sw-team-toggle', type: 'button' }, [span(m.team), span('▽', 'sw-caret-text')]);
  teamBtn.dataset.action = 'soldier-team';
  teamBtn.addEventListener('click', () => h.popup(popup === 'team' ? null : 'team'));
  card.append(el('div', { className: 'sw-info' }, [el('div', { className: 'sw-row' }, [span(`${t(skin, 'belongArmy', '소속 군대')}:`), teamBtn])]));
  if (m.training) card.append(span(m.training, 'sw-training'));

  // 레벨업은 연병장 훈련이 아니라 경험치 두루마리로 바로 올린다.
  const foot = el('div', { className: 'sw-foot' });
  const scroll = btn('', 'is-icon is-gold', () => h.popup('scroll'), 'soldier-scroll-ask');
  scroll.prepend(art('exp', 'sw-foot-ico'));
  scroll.title = m.scroll.ok ? `${t(skin, 'expScroll', '경험치 두루마리')} ${m.scroll.costText}` : (m.scroll.reason ?? '');
  scroll.setAttribute('aria-label', scroll.title);
  scroll.disabled = !m.scroll.ok;
  foot.append(scroll);
  card.append(foot);
  frame.append(card);

  if (popup === 'equip') {
    const panel = el('div', { className: 'sw-equip' });
    panel.addEventListener('click', (e) => e.stopPropagation());
    if (m.equipped.length === 0) panel.append(plain(t(skin, 'swNoEquip', '장비 없음'), 'sw-equip-head'));
    for (const e of m.equipped) {
      const row = el('button', { className: 'sw-equip-row is-on', type: 'button' }, [span(e.name), span(t(skin, 'unequip', '해제'), 'sw-equip-act')]);
      row.dataset.action = `soldier-unequip:${e.id}`;
      row.addEventListener('click', () => h.unequip(e.id));
      panel.append(row);
    }
    panel.append(el('i', { className: 'sw-dash' }));
    if (m.spare.length === 0) panel.append(plain(t(skin, 'swPickEquip', '장비를 선택하세요.'), 'sw-equip-empty'));
    for (const e of m.spare) {
      const row = el('button', { className: 'sw-equip-row', type: 'button' }, [span(e.name), span(t(skin, 'equip', '장착'), 'sw-equip-act')]);
      row.dataset.action = `soldier-equip:${e.id}`;
      row.addEventListener('click', () => h.equip(e.id));
      panel.append(row);
    }
    frame.append(panel);
  }
  if (popup === 'scroll') {
    overlay.classList.add('is-confirm');
    frame.append(confirmDialog(skin, m, h));
  }
  return overlay;
}

// ── 해제할 병사 선택 ──

/** 이 상자만의 화면 상태(저장하지 않음): 카드를 눌렀는지 · 미리 보는 레벨 · 후보 묶음 */
export const releaseUi: { picked: boolean; level: number | null; key: string } = { picked: false, level: null, key: '' };

export interface ReleaseBoxHandlers {
  select(index: number): void;
  level(level: number): void;
  reset(): void;
  pick(action: string): void;
  soon(): void;
}

export function buildReleaseBox(skin: Skin, m: ReleaseBoxModel, h: ReleaseBoxHandlers): HTMLElement {
  const box = el('div', { className: 'sw-release' });
  box.append(span(`${t(skin, 'releaseSoldier', '해제할 병사 선택')}:`, 'sw-release-title'));
  const head = el('div', { className: 'sw-release-head' });
  for (const c of m.cards) {
    const b = el('button', { className: `sw-pick${c.selected ? ' is-selected' : ''}`, type: 'button' });
    b.dataset.action = `rui:release:${c.index}`;
    b.dataset.soldier = c.soldierId;
    b.setAttribute('aria-pressed', String(c.selected));
    b.append(portrait(skin, c.soldierId, 'is-pick'));
    if (c.selected) b.append(art('check', 'sw-pick-check'));
    b.addEventListener('click', () => h.select(c.index));
    head.append(b);
  }
  const reset = btn(m.reset.label, 'is-orange sw-reset', m.reset.ok ? () => h.reset() : null, 'draft:reroll');
  reset.title = m.reset.ok ? m.reset.costText : (m.reset.reason ?? '');
  head.append(reset);
  box.append(head);

  const detail = el('div', { className: 'sw-detail' });
  const d = m.detail;
  if (m.empty) detail.append(span(m.empty, 'sw-detail-empty'));
  else if (!d) detail.append(span(t(skin, 'pickOneSoldier', '병사을(를) 하나 선택하세요.'), 'sw-detail-empty'));
  else {
    detail.dataset.soldier = d.soldierId;
    detail.classList.add('is-filled');
    const prev = el('button', { className: 'sw-arrow', type: 'button' }, [span('◁')]);
    prev.dataset.action = 'release-level:-1';
    prev.disabled = d.level <= d.minLevel;
    prev.addEventListener('click', () => h.level(d.level - 1));
    const next = el('button', { className: 'sw-arrow', type: 'button' }, [span('▷')]);
    next.dataset.action = 'release-level:+1';
    next.disabled = d.level >= d.maxLevel;
    next.addEventListener('click', () => h.level(d.level + 1));
    const stars = el('span', { className: 'sw-stars' });
    for (let i = 1; i <= 5; i++) stars.append(art(i <= d.stars ? 'star' : 'starOff', 'sw-star'));
    stars.append(span(`${t(skin, 'score', '평가')}(${d.score})`, 'sw-score'));
    stars.setAttribute('aria-label', `${t(skin, 'score', '평가')} ${d.stars}/5`);
    detail.append(
      el('div', { className: 'sw-row is-start' }, [span(d.name, 'sw-name'), span(d.classLabel, 'sw-class')]),
      el('div', { className: 'sw-row is-start sw-level' }, [span(t(skin, 'levelWord', '레벨'), 'sw-lv'), prev, span(String(d.level), 'sw-level-n'), next]),
      statGrid(d.stats),
      skillRow(d.skills),
      ...dominanceRow(d.dominance),
      el('div', { className: 'sw-meta' }, [
        span(`${t(skin, 'marchSpeed', '행군 속도')}: ${d.marchSpeed}`),
        el('span', {}, [span(`${t(skin, 'costFactor', '비용 계수')}: `), art('coin', 'sw-meta-ico'), span(`${d.costFactorPct}%`, 'sw-pct')]),
      ]),
      stars,
    );
  }
  box.append(detail);

  const foot = el('div', { className: 'sw-release-foot' });
  const book = btn('', 'is-icon is-plain', () => h.soon(), 'release-book');
  book.prepend(art('book', 'sw-foot-ico'));
  book.setAttribute('aria-label', t(skin, 'soldierBook', '병사 도감'));
  const go = btn(t(skin, 'release', '해제'), 'is-gold sw-go', m.pick.ok && m.pick.action ? () => h.pick(m.pick.action as string) : null, m.pick.action ?? undefined);
  if (!m.pick.ok && m.pick.reason) go.title = m.pick.reason;
  const ok = btn('', 'is-icon is-plain', () => h.soon(), 'release-check');
  ok.prepend(art('check', 'sw-foot-ico'));
  foot.append(book, go, ok);
  box.append(foot);
  return box;
}

// ── 점령 성공 ──

export function buildCaptureSuccess(skin: Skin, m: CaptureGainModel, close: () => void): HTMLElement {
  const overlay = el('div', { className: 'v2-capture-overlay' });
  overlay.dataset.index = String(m.index);
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', t(skin, 'captureSuccess', '점령 성공'));
  overlay.addEventListener('click', () => close());
  overlay.append(el('i', { className: 'cs-rays' }), el('div', { className: 'cs-ribbon' }, [span(t(skin, 'captureSuccess', '점령 성공'), 'cs-ribbon-text')]));
  const card = el('div', { className: 'cs-card' });
  for (const line of m.lines) card.append(el('div', { className: 'cs-line' }, [icon(line.resource, 'v2-px'), span(line.text)]));
  if (m.lines.length === 0) card.append(span(t(skin, 'noGain', '생산량 변화 없음'), 'cs-line'));
  overlay.append(card);
  if (m.chest) overlay.append(art('chest', 'cs-chest'));
  overlay.append(span(t(skin, 'tapToContinue', '아무 곳이나 탭하여 계속하세요'), 'cs-hint'));
  return overlay;
}
