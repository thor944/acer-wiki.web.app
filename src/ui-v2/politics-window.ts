/**
 * v2 정치 창(영주 분봉 1단계, 아사달 전용 확장).
 *
 *   정치                                       [x]
 *   직할 14 / 20   왕권 65            (초과면 빨강: 세수 −6% · 왕권 −0.9/턴)
 *   ┌ 임명 건의 ─────────────────────────────┐
 *   │ 강유  공적 120 · 영지 1칸 (12,30)        │
 *   │ [수락]  [보류]  [거부]                   │
 *   └────────────────────────────────────────┘
 *   영주   이름 · 영지 · 충성 · 야망 · 공적
 *   신하   이름 · 공적 게이지(n/100) · 충성
 *
 * 모델(`politicsWindowModel`)은 순수 함수, DOM 은 모델만 그린다. 버튼은 `pol:*` 액션 문자열을 돌려준다.
 */
import { heroById } from '../spec';
import { heroName, t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { directSummary, ensurePolitics, POLITICS_RULES } from '../core/politics';
import type { GameState } from '../core/types';

export interface PoliticsRow {
  heroId: string;
  name: string;
  loyalty: number;
  ambition: number;
  merit: number;
  faction: string;
}

export interface PoliticsWindowModel {
  title: string;
  direct: number;
  cap: number;
  over: boolean;
  /** 초과 시 벌칙 한 줄(없으면 '') */
  penalty: string;
  authority: number;
  pending: { heroId: string; name: string; merit: number; estates: string; reason: string } | null;
  lords: (PoliticsRow & { estates: number })[];
  retainers: (PoliticsRow & { gauge: number })[];
  meritThreshold: number;
}

export interface PoliticsWindowHandlers {
  act(action: string): void;
  close(): void;
}

function nameOf(skin: Skin, heroId: string): string {
  try {
    return heroName(skin, heroById(heroId));
  } catch {
    return heroId;
  }
}

function factionLabel(skin: Skin, id: string): string {
  if (id === 'reformer') return t(skin, 'polFactionReformer', '개혁파');
  if (id === 'rebel') return t(skin, 'polFactionRebel', '반역파');
  return t(skin, 'polFactionLoyalist', '충신파');
}

export function politicsWindowModel(skin: Skin, state: GameState): PoliticsWindowModel {
  const p = ensurePolitics(state);
  const d = directSummary(state);
  const threshold = POLITICS_RULES.appointment.meritThreshold;
  const pending = p.pending;
  const tileLabel = (i: number) => {
    const tile = state.tiles[i];
    return tile ? `(${tile.x},${tile.y})` : `#${i}`;
  };
  const heroIds = new Set(state.heroes.map((h) => h.id));
  return {
    title: t(skin, 'polTitle', '정치'),
    direct: d.direct,
    cap: d.cap,
    over: d.overflow > 0,
    penalty:
      d.overflow > 0
        ? `${t(skin, 'polOverflow', '직할 초과')} ${d.overflow}${t(skin, 'polTiles', '칸')} · ${t(skin, 'polTax', '세수')} −${d.taxPenaltyPct}% · ${t(skin, 'polAuthority', '왕권')} −${d.authorityDrain}/${t(skin, 'polTurn', '턴')}`
        : '',
    authority: Math.round(p.authority),
    pending: pending
      ? {
          heroId: pending.heroId,
          name: nameOf(skin, pending.heroId),
          merit: p.retainers[pending.heroId]?.merit ?? 0,
          estates: `${pending.estateIds.length}${t(skin, 'polTiles', '칸')} ${pending.estateIds.slice(0, 4).map(tileLabel).join(' ')}`,
          reason: pending.reason === 'vacant' ? t(skin, 'polReasonVacant', '빈 영지가 있습니다') : t(skin, 'polReasonOverflow', '직할 땅이 너무 많습니다'),
        }
      : null,
    lords: p.lords.map((l) => ({
      heroId: l.heroId,
      name: nameOf(skin, l.heroId),
      loyalty: Math.round(l.loyalty),
      ambition: Math.round(l.ambition),
      merit: l.merit,
      faction: factionLabel(skin, l.factionId),
      estates: l.estateIds.length,
    })),
    retainers: Object.values(p.retainers)
      .filter((r) => heroIds.has(r.heroId))
      .sort((a, b) => b.merit - a.merit || a.heroId.localeCompare(b.heroId))
      .map((r) => ({
        heroId: r.heroId,
        name: nameOf(skin, r.heroId),
        loyalty: Math.round(r.loyalty),
        ambition: Math.round(r.ambition),
        merit: r.merit,
        faction: factionLabel(skin, r.factionId),
        gauge: Math.min(1, r.merit / threshold),
      })),
    meritThreshold: threshold,
  };
}

function button(label: string, action: string, handlers: PoliticsWindowHandlers, className: string): HTMLButtonElement {
  const btn = el('button', { className, type: 'button', textContent: label });
  btn.dataset.action = action;
  btn.addEventListener('click', () => handlers.act(action));
  return btn;
}

export function buildPoliticsWindow(skin: Skin, m: PoliticsWindowModel, handlers: PoliticsWindowHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-pol-overlay' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: 'v2-pol' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', m.title);
  const close = el('button', { className: 'v2-pol-x', type: 'button', textContent: '×' });
  close.setAttribute('aria-label', t(skin, 'close', '닫기'));
  close.addEventListener('click', () => handlers.close());
  box.append(el('div', { className: 'v2-pol-head' }, [el('h3', { className: 'v2-pol-title', textContent: m.title }), close]));

  const stats = el('div', { className: 'v2-pol-stats' }, [
    el('span', { className: `v2-pol-direct${m.over ? ' is-over' : ''}` }, [span(t(skin, 'polDirect', '직할'), 'v2-pol-k'), span(`${m.direct} / ${m.cap}`, 'v2-pol-v')]),
    el('span', { className: 'v2-pol-authority' }, [span(t(skin, 'polAuthority', '왕권'), 'v2-pol-k'), span(String(m.authority), 'v2-pol-v')]),
  ]);
  box.append(stats);
  if (m.penalty) box.append(el('p', { className: 'v2-pol-penalty', textContent: m.penalty }));

  if (m.pending) {
    const card = el('div', { className: 'v2-pol-pending' });
    card.dataset.hero = m.pending.heroId;
    card.append(
      el('p', { className: 'v2-pol-pending-title', textContent: `${t(skin, 'polProposal', '영주 임명 건의')} — ${m.pending.reason}` }),
      el('p', { className: 'v2-pol-pending-text', textContent: `${m.pending.name} · ${t(skin, 'polMerit', '공적')} ${m.pending.merit} · ${t(skin, 'polEstate', '영지')} ${m.pending.estates}` }),
      el('div', { className: 'v2-pol-pending-foot' }, [
        button(t(skin, 'polAccept', '수락'), 'pol:accept', handlers, 'v2-pol-btn is-yes'),
        button(t(skin, 'polDefer', '보류'), 'pol:defer', handlers, 'v2-pol-btn'),
        button(t(skin, 'polReject', '거부'), 'pol:reject', handlers, 'v2-pol-btn is-no'),
      ]),
    );
    box.append(card);
  }

  const lords = el('div', { className: 'v2-pol-list is-lords' }, [el('h4', { className: 'v2-pol-sub', textContent: t(skin, 'polLords', '영주') })]);
  for (const l of m.lords) {
    const row = el('div', { className: 'v2-pol-row' }, [
      span(l.name, 'v2-pol-name'),
      span(`${t(skin, 'polEstate', '영지')} ${l.estates}`, 'v2-pol-cell'),
      span(`${t(skin, 'polLoyalty', '충성')} ${l.loyalty}`, 'v2-pol-cell'),
      span(`${t(skin, 'polAmbition', '야망')} ${l.ambition}`, 'v2-pol-cell'),
      span(l.faction, 'v2-pol-cell is-faction'),
    ]);
    row.dataset.hero = l.heroId;
    lords.append(row);
  }
  if (m.lords.length === 0) lords.append(el('p', { className: 'v2-pol-empty', textContent: t(skin, 'polNoLords', '아직 영주가 없습니다.') }));
  box.append(lords);

  const rets = el('div', { className: 'v2-pol-list is-retainers' }, [el('h4', { className: 'v2-pol-sub', textContent: t(skin, 'polRetainers', '신하') })]);
  for (const r of m.retainers) {
    const gauge = el('span', { className: 'v2-pol-gauge' }, [el('i', { className: 'v2-pol-gauge-fill' })]);
    (gauge.firstChild as HTMLElement).style.width = `${Math.round(r.gauge * 100)}%`;
    gauge.setAttribute('aria-label', `${t(skin, 'polMerit', '공적')} ${r.merit}/${m.meritThreshold}`);
    const row = el('div', { className: 'v2-pol-row' }, [
      span(r.name, 'v2-pol-name'),
      gauge,
      span(`${r.merit}/${m.meritThreshold}`, 'v2-pol-cell'),
      span(`${t(skin, 'polLoyalty', '충성')} ${r.loyalty}`, 'v2-pol-cell'),
      span(r.faction, 'v2-pol-cell is-faction'),
    ]);
    row.dataset.hero = r.heroId;
    rets.append(row);
  }
  if (m.retainers.length === 0) rets.append(el('p', { className: 'v2-pol-empty', textContent: t(skin, 'polNoRetainers', '공을 세운 신하가 아직 없습니다.') }));
  box.append(rets);

  overlay.append(box);
  return overlay;
}
