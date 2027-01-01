/**
 * v2 사당(영웅 전당) `공봉 영웅` 탭(건물 정보 | 공봉 영웅, 대표 지시 2027-01-02).
 *
 *   ▶ 공봉 영웅 n/4 → 카드 4칸(이름표 · 그림 · `빙의 중`, 잠긴 칸은 `개방 조건 Lv.15 달성`)
 *   고른 영웅: 병종 · 스킬 · 초상화 급수 · [빙의][다시 그리기]   /   빈 칸: 공봉할 영웅 고르기
 *   ▶ 재능 효과 → `기병(대도)의 공격력 +[5/10/15]%`(현재 단계 초록) … 오른쪽에 영웅 작은 그림
 *
 * 규칙은 core(management.ts · talents.ts)에서 읽는다(이 파일은 화면만).
 */
import { availableHeroes, buildingLevel, canAcquireHero, canEmbody, canRedrawHero, heroBattleBonus, heroDef, redrawsToPity } from '../core/management';
import { teamKey } from '../core/squads';
import { gradeName, talentViews } from '../core/talents';
import type { GameState } from '../core/types';
import { heroName, t, type Skin } from '../skins';
import { specs } from '../spec';
import type { Hero } from '../spec/types';
import { el, span } from '../ui/dom';
import { shell, type BuildingWindowHandlers } from './building-window';
import { costBox, costLines, haveLines, heroArt, label, pageButton, sectionHead, type CostModel, type PageButton, type ResLine } from './page-parts';
import { LOCK, nameOf, pixel } from './recruit-window';

/** 화면 안 선택(저장하지 않음): 카드 칸, 빈 칸에서 고른 영웅. */
export const heroHallUi: { slot: number; hero: string | null } = { slot: 0, hero: null };

export function resetHeroHallUi(): void {
  heroHallUi.slot = 0;
  heroHallUi.hero = null;
}

/** `hall:slot:<칸>` · `hall:hero:<영웅>` */
export function heroHallUiAction(op: string, arg: string): void {
  if (op === 'slot') heroHallUi.slot = Number(arg);
  else if (op === 'hero') heroHallUi.hero = arg;
}

/** 재능 문장 조각: 그냥 글이거나, 단계별 수치(`[5/10/15]`). */
export type TalentPart = string | { steps: string[] };

export interface TalentSteps {
  parts: TalentPart[];
  /** 지금 단계(1부터) */
  now: number;
  max: number;
}

/**
 * 재능 문장의 수치를 단계별로 편다: `공격력 +5%`(최대 3중첩) → `공격력 +` [5/10/15] `%`.
 * 중첩하면 부호 붙은 수치가 모두 곱해진다(core heroTalentEffects). 부호가 없으면 숫자가 하나일 때만 편다.
 */
export function talentSteps(text: string, stacks: number, maxStack: number): TalentSteps {
  const signed = [...text.matchAll(/(?<=[+-])\d+(?:\.\d+)?/g)];
  const plain = [...text.matchAll(/\d+(?:\.\d+)?/g)];
  const hits = maxStack < 2 ? [] : signed.length > 0 ? signed : plain.length === 1 ? plain : [];
  const parts: TalentPart[] = [];
  let from = 0;
  for (const hit of hits) {
    parts.push(text.slice(from, hit.index), { steps: Array.from({ length: maxStack }, (_, i) => String(Math.round(Number(hit[0]) * (i + 1) * 100) / 100)) });
    from = hit.index + hit[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  // 편 수치가 없으면 단계만 적는다.
  if (hits.length === 0 && maxStack > 1) parts.push(' (', { steps: Array.from({ length: maxStack }, (_, i) => String(i + 1)) }, ')');
  return { parts, now: stacks, max: maxStack };
}

export interface HeroSlotModel {
  index: number;
  hero: Hero | null;
  name: string | null;
  grade: string | null;
  /** `빙의 중 · 팀 1`(빙의하지 않았으면 null) */
  status: string | null;
  lockText: string | null;
  selected: boolean;
}

export interface HeroDetail {
  hero: Hero;
  name: string;
  soldier: string;
  stats: string;
  skill: string;
  skillText: string;
  grade: string | null;
  costLabel: string;
  cost: CostModel;
  have: ResLine[];
  buttons: PageButton[];
  reason: string | null;
}

export interface HeroHallModel {
  open: number;
  slots: HeroSlotModel[];
  choices: { hero: Hero; name: string; soldier: string; selected: boolean }[];
  detail: HeroDetail | null;
  hint: string | null;
  talents: { hero: Hero; heroName: string; steps: TalentSteps; active: boolean }[];
  talentHint: string | null;
}

export function heroHallModel(skin: Skin, state: GameState): HeroHallModel {
  const level = buildingLevel(state, 'heroHall');
  const table = Object.entries(specs.management.buildings.heroHall?.heroSlots ?? {}).map(([lv, n]) => [Number(lv), n] as const).sort((a, b) => a[0] - b[0]);
  const total = Math.max(state.heroes.length, ...table.map(([, n]) => n));
  const pick = Math.min(Math.max(0, heroHallUi.slot), total - 1);
  const slots: HeroSlotModel[] = Array.from({ length: total }, (_, i) => {
    const own = state.heroes[i];
    const hero = own ? heroDef(own.id) : null;
    const need = table.find(([, n]) => n > i)?.[0] ?? 1;
    const team = hero ? state.army.findIndex((s) => s.heroId === hero.id) : -1;
    return {
      index: i,
      hero,
      name: hero ? heroName(skin, hero) : null,
      grade: own ? gradeName(own.grade) : null,
      status: team >= 0 ? `${t(skin, 'embodied', '빙의 중')} · ${t(skin, 'v2Team', '팀')} ${team + 1}` : null,
      lockText: !own && level < need ? `${t(skin, 'openCondition', '개방 조건')} Lv.${need} ${t(skin, 'reach', '달성')}` : null,
      selected: i === pick,
    };
  });

  const coin = haveLines(state, ['coin']);
  const instant = t(skin, 'instant', '즉시');
  const base = (hero: Hero, grade?: number) => {
    const bonus = heroBattleBonus(hero.id, grade);
    return {
      hero,
      name: heroName(skin, hero),
      soldier: hero.boundSoldierId ? nameOf(skin, hero.boundSoldierId) : t(skin, 'noSoldier', '병종 없음'),
      stats: `${t(skin, 'statHp', '체력')} +${bonus.hp} · ${t(skin, 'statAtk', '공격력')} +${bonus.atk}`,
      skill: hero.skill?.name ?? '—',
      skillText: hero.skill?.description ?? '',
      have: coin,
    };
  };
  const slot = slots[pick];
  let detail: HeroDetail | null = null;
  let choices: HeroHallModel['choices'] = [];
  let hint = slot.lockText;
  const own = state.heroes[pick];
  if (own && slot.hero) {
    const hero = slot.hero;
    const redraw = canRedrawHero(state, hero.id);
    const pity = redrawsToPity(own);
    const buttons: PageButton[] = state.army.flatMap((s, i) => {
      if (s.soldierId !== hero.boundSoldierId) return [];
      const on = s.heroId === hero.id;
      const check = canEmbody(state, hero.id, teamKey(s));
      const team = `${t(skin, 'v2Team', '팀')} ${i + 1}`;
      return [{ label: on ? `${team} ${t(skin, 'embodied', '빙의 중')}` : `${team} ${t(skin, 'embody', '빙의')}`, action: `embody:${hero.id}:${teamKey(s)}`, ok: check.ok && !on, reason: on ? t(skin, 'embodied', '빙의 중') : check.reason }];
    });
    buttons.push({ label: t(skin, 'redraw', '다시 그리기'), action: `redraw:${hero.id}`, ok: redraw.ok, reason: redraw.reason });
    detail = {
      ...base(hero, own.grade),
      grade: `${t(skin, 'portrait', '초상화')} ${gradeName(own.grade)}${pity === null ? '' : ` · ${t(skin, 'pity', '승급 보장까지')} ${pity}${t(skin, 'times', '회')}`}`,
      costLabel: t(skin, 'redrawCost', '다시 그리기 비용'),
      cost: { lines: costLines(state, redraw.cost), time: instant, timeCut: null, free: false },
      buttons,
      reason: redraw.reason ?? (buttons.length === 1 ? `${nameOf(skin, hero.boundSoldierId ?? '')} ${t(skin, 'needTeam', '팀이 있어야 빙의할 수 있습니다')}` : null),
    };
  } else if (!slot.lockText) {
    const list = availableHeroes(state);
    const hero = list.find((x) => x.id === heroHallUi.hero) ?? list[0];
    if (!hero) hint = t(skin, 'noCandidateHall', '보유한 병종에 빙의할 수 있는 영웅이 없습니다. 병종을 먼저 해제·모집하세요.');
    else {
      const check = canAcquireHero(state, hero.id);
      choices = list.map((x) => ({ hero: x, name: heroName(skin, x), soldier: x.boundSoldierId ? nameOf(skin, x.boundSoldierId) : '', selected: x === hero }));
      detail = {
        ...base(hero),
        grade: null,
        costLabel: t(skin, 'acquireCost', '공봉 비용'),
        cost: { lines: costLines(state, check.cost), time: instant, timeCut: null, free: false },
        buttons: [{ label: t(skin, 'acquire', '공봉'), action: `hero:${hero.id}`, ok: check.ok, reason: check.reason }],
        reason: check.reason,
      };
    }
  }

  const talents = state.heroes.flatMap((h) => {
    const hero = heroDef(h.id);
    return hero ? talentViews(h).map((v) => ({ hero, heroName: heroName(skin, hero), steps: talentSteps(v.text, v.stacks, v.maxStack), active: v.active })) : [];
  });
  return {
    open: slots.filter((s) => !s.lockText).length,
    slots,
    choices,
    detail,
    hint,
    talents,
    talentHint: talents.length > 0 ? null : state.heroes.length > 0 ? t(skin, 'talentLocked', '재능은 초상화 6급부터 해금됩니다. 다시 그려서 승급하세요.') : t(skin, 'talentNoHero', '영웅을 공봉하면 재능 효과가 여기에 보입니다.'),
  };
}

// ── DOM ──

export function buildHeroHallWindow(skin: Skin, m: HeroHallModel, tabs: { id: string; label: string }[], h: BuildingWindowHandlers): HTMLElement {
  const { overlay, body } = shell(skin, t(skin, 'heroHallTab', '공봉 영웅'), tabs, 'heroes', h);
  body.classList.add('is-page');
  body.dataset.building = 'heroHall';

  const cards = el('div', { className: 'hh-cards' });
  for (const s of m.slots) {
    const text = s.name ?? s.lockText ?? t(skin, 'acquireHero', '영웅 공봉');
    const btn = el('button', { className: `hh-card${s.selected ? ' is-selected' : ''}${s.lockText ? ' is-locked' : ''}`, type: 'button' });
    btn.dataset.action = `hall:slot:${s.index}`;
    btn.setAttribute('aria-pressed', String(s.selected));
    btn.setAttribute('aria-label', [text, s.grade, s.status].filter(Boolean).join(' '));
    if (s.hero) {
      btn.append(span(text, 'hh-name'), heroArt(skin, s.hero, 'hh-art'));
      if (s.grade) btn.append(span(s.grade, 'hh-grade'));
      if (s.status) btn.append(span(s.status, 'hh-status'));
    } else if (s.lockText) btn.append(pixel(LOCK, 'rw-lock'), span(s.lockText, 'hh-lock'));
    else btn.append(span('+', 'rw-plus'), span(text, 'hh-lock'));
    btn.addEventListener('click', () => h.act(`hall:slot:${s.index}`));
    cards.append(btn);
  }
  body.append(sectionHead(t(skin, 'heroHallTab', '공봉 영웅'), `${m.slots.filter((s) => s.hero).length}/${m.open}`), cards);

  const box = el('div', { className: 'rw-box hw-box' });
  if (m.choices.length > 0) {
    const list = el('div', { className: 'rw-slots pg-strip' });
    for (const c of m.choices) {
      const btn = el('button', { className: `rw-slot pg-slot hh-pick${c.selected ? ' is-selected' : ''}`, type: 'button' }, [heroArt(skin, c.hero, 'pg-gear'), span(c.name, 'pg-slot-name')]);
      btn.dataset.action = `hall:hero:${c.hero.id}`;
      btn.title = `${c.name} · ${c.soldier}`;
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-pressed', String(c.selected));
      btn.addEventListener('click', () => h.act(`hall:hero:${c.hero.id}`));
      list.append(btn);
    }
    box.append(list);
  }
  const d = m.detail;
  if (d) {
    const desc = el('div', { className: 'gv-desc pg-desc' }, [
      el('h4', { className: 'gv-desc-name' }, [span(d.name), span(d.soldier, 'pg-side')]),
      el('p', { className: 'pg-stats', textContent: d.stats }),
      ...(d.grade ? [el('p', { className: 'pg-stats', textContent: d.grade })] : []),
      el('p', { className: 'gv-desc-text', textContent: `${d.skill}: ${d.skillText}` }),
    ]);
    box.append(desc, label(d.costLabel), costBox(skin, d.cost, d.have));
    const last = d.buttons.length - 1;
    box.append(el('div', { className: 'pg-btns is-wrap' }, d.buttons.map((b, i) => pageButton(b, h.act, `rw-go${i < last ? ' is-plain' : ''}`))));
    if (d.reason) box.append(el('p', { className: 'hw-reason', textContent: d.reason }));
  } else if (m.hint) box.append(el('p', { className: 'hw-empty', textContent: m.hint }));
  body.append(box);

  const list = el('ul', { className: 'hh-talents' });
  for (const x of m.talents) {
    const text = el('span', { className: 'hh-talent-text' });
    for (const part of x.steps.parts) {
      if (typeof part === 'string') text.append(span(part));
      else text.append(span('['), ...part.steps.flatMap((v, i) => [...(i > 0 ? [span('/')] : []), span(v, i + 1 === x.steps.now ? 'pg-up is-now' : '')]), span(']'));
    }
    const row = el('li', { className: `hh-talent${x.active ? '' : ' is-inert'}` }, [text, heroArt(skin, x.hero, 'hh-mini')]);
    row.title = x.active ? x.heroName : `${x.heroName} · ${t(skin, 'talentInert', '아직 전투에 적용되지 않는 재능')}`;
    list.append(row);
  }
  if (m.talentHint) list.append(el('li', { className: 'hw-empty', textContent: m.talentHint }));
  body.append(sectionHead(t(skin, 'talentEffects', '재능 효과'), m.talents.length > 0 ? String(m.talents.length) : undefined), list);
  return overlay;
}
