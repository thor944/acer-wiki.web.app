// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { specs } from '../src/spec';
import { getSkin } from '../src/skins';
import { skinDom, skinnedOriginalNames, skinText } from '../src/ui/naming';
import { panelFor, type PanelContext, type PanelId } from '../src/ui/panels';
import { DEFAULT_UI_SETTINGS, tileInfo } from '../src/ui/model';
import { buildTilePopup } from '../src/ui/popup';
import { chooseStart, createGame } from '../src/core/game';
import { equipmentEffectSummary } from '../src/core/management';
import { heroSkillSummary } from '../src/core/hero-skills';
import { maxGrade } from '../src/core/talents';
import type { EquipmentInst, GameState, TalentPick } from '../src/core/types';

/**
 * 원작 명칭 전수 스캔(M5).
 * korea 스킨으로 보이는 모든 글자에서 원작 병종·영웅·장비·정책·병과·몹 이름이 0건이어야 한다.
 *
 * 스캔 방법: 글자에서 스킨 이름을 먼저 지운 뒤(스킨 이름 안에 원작 이름이 들어 있는 경우 제외,
 * 예: `신라 철기 기병` ⊃ `기병`), 원작 이름이 남아 있는지 찾는다. 두 글자 이름은 앞에 한글이 붙은
 * 일반 낱말(`손도끼`, `최전위`)을 제외한다 — 체크리스트 `docs/NAME-SCAN.md` 참고.
 */

const korea = getSkin('korea');
const originals = skinnedOriginalNames(korea);
const skinNames = [...new Set(originals.values())].sort((a, b) => b.length - a.length);

function leaks(text: string): string[] {
  let masked = text;
  for (const name of skinNames) masked = masked.split(name).join('□');
  const found: string[] = [];
  for (const name of originals.keys()) {
    const re = name.length <= 2 ? new RegExp(`(?<![가-힣])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : null;
    if (re ? re.test(masked) : masked.includes(name)) found.push(name);
  }
  return found;
}

function expectClean(label: string, text: string): void {
  const found = leaks(text);
  expect(found, `${label}: ${text.slice(0, 160)}`).toEqual([]);
}

/** UI 가 그대로 보여 주는 스펙 원문 문장 전부 */
function displayedSpecTexts(): [string, string][] {
  const out: [string, string][] = [];
  for (const hero of specs.talentEffects.heroes) {
    for (const [tier, rows] of Object.entries(hero.tiers)) {
      rows.forEach((row, i) => {
        out.push([`talent ${hero.id} ${tier}[${i}]`, row.text]);
        if (row.inert) out.push([`talent-inert ${hero.id}`, row.inert]);
      });
    }
  }
  for (const hero of specs.heroes.heroes) {
    out.push([`skill ${hero.id}`, hero.skill?.description ?? '']);
    out.push([`skill-sum ${hero.id}`, heroSkillSummary(hero.id) ?? '']);
  }
  for (const item of specs.equipment.equipment) out.push([`equipment ${item.id}`, item.effectText]);
  for (const policy of specs.policies.policies) out.push([`policy ${policy.id}`, policy.effectText]);
  return out;
}

function richState(): GameState {
  const state = createGame('normal', 515151);
  chooseStart(state, state.startCandidates[0]);
  for (const key of Object.keys(state.resources) as (keyof typeof state.resources)[]) state.resources[key] = 99999;
  for (const b of state.buildings) b.level = Math.max(b.level, 10);
  // 모든 영웅을 최고 급수·모든 재능으로 보유
  state.heroes = specs.heroes.heroes.map((hero) => {
    const entry = specs.talentEffects.heroes.find((h) => h.id === hero.id);
    const talents: TalentPick[] = [];
    for (const tier of ['basic', 'intermediate', 'advanced'] as const) {
      (entry?.tiers[tier] ?? []).forEach((_row, index) => talents.push({ tier, index }));
    }
    return { id: hero.id, level: 1, acquiredAt: 0, grade: maxGrade(), redraws: 0, draws: 0, talents };
  });
  // 모든 장비를 1개씩(효과 풀 전체를 골고루 붙인다)
  const pool = specs.equipmentEffects.items.filter((i) => i.kind === 'general').map((i) => i.id);
  state.equipment = specs.equipment.equipment.map((item, n): EquipmentInst => ({
    id: `eq:test:${n}`,
    itemId: item.id,
    refine: 0,
    hp: 10,
    atk: 5,
    equippedSoldierId: null,
    effects: item.kind === 'exclusive' ? [{ itemId: item.id, roll: 0.5 }] : [pool[n % pool.length], pool[(n + 1) % pool.length]].map((id) => ({ itemId: id, roll: 0.5 })),
    recrafts: 0,
    growth: [],
  }));
  state.governance = { slots: specs.policies.policies.map((p) => p.id), choices: [], resets: 0 };
  for (const soldier of specs.soldiers.soldiers) {
    state.reserve.push({ soldierId: soldier.id, level: 1, count: 2, heroId: null, equipmentIds: [] });
  }
  // 코어가 원작 이름으로 남기는 로그(제작·모집 등)
  for (const item of specs.equipment.equipment.slice(0, 12)) {
    state.log.push({ at: 10, text: `${item.name}을(를) 제작했습니다.`, kind: 'info' });
  }
  for (const soldier of specs.soldiers.soldiers) {
    state.log.push({ at: 20, text: `${soldier.name} 2기 모집을 마쳤습니다.`, kind: 'info' });
  }
  return state;
}

function context(state: GameState): PanelContext {
  return {
    skin: korea,
    state,
    settings: DEFAULT_UI_SETTINGS,
    skinId: 'korea',
    updateSettings: vi.fn(),
    selectSkin: vi.fn(),
    focusTile: vi.fn(),
    act: vi.fn(),
  };
}

const PANEL_TABS: [PanelId, (string | undefined)[]][] = [
  ['menu', [undefined]],
  ['alliance', [undefined, 'threats', 'defense']],
  ['help', [undefined]],
  ['alert', [undefined]],
  ['ranking', [undefined, 'rank']],
  ['heroes', [undefined]],
  ['shop', [undefined]],
  ['army', [undefined]],
  ['quest', [undefined]],
  ['building', ['building', 'interior', 'equipment', 'exclusive']],
];

describe('원작 명칭 전수 스캔', () => {
  it('스캔 사전: 바꿀 원작 이름이 충분히 있고, 스킨 이름과 겹치지 않는다', () => {
    expect(originals.size).toBeGreaterThan(200);
    expect(originals.get('장검')).toBe('신라 낭도 검병');
    expect(originals.get('기병')).toBe(korea.names?.['class:cavalry']);
  });

  it('스펙 원문 문장이 korea 스킨에서 0건이 된다(재능·영웅 스킬·장비·정책)', () => {
    const texts = displayedSpecTexts();
    expect(texts.length).toBeGreaterThan(1300);
    let before = 0;
    for (const [label, text] of texts) {
      if (leaks(text).length > 0) before += 1;
      expectClean(label, skinText(korea, text));
    }
    // 원문에는 원작 이름이 많이 들어 있다(스캔이 실제로 무언가를 잡는지 확인)
    expect(before).toBeGreaterThan(500);
  });

  it('병사(X)·기병(X) 꼴과 조사를 스킨 병종명에 맞춘다', () => {
    expect(skinText(korea, '병사(장검)의 스킬 시전 후 분노치 1 보류')).toBe('신라 낭도 검병의 스킬 시전 후 분노치 1 보류');
    expect(skinText(korea, '기병(중기병)의 공격력 +2')).toBe('고구려 개마무사의 공격력 +2');
    expect(skinText(korea, '기병(검)')).toBe('신라 철기 기병');
    expect(skinText(korea, '병사(칼&방패)와 병사(긴창)')).toBe('조선 등패병과 백제 사비 장창병');
    expect(skinText(korea, '병사(망치&방패)를 공격')).toBe('고려 철퇴 방패수를 공격');
    expect(skinText(korea, '고순이 전사할 시')).toBe('계백이 전사할 시');
    expect(skinText(korea, '백참도을(를) 제작했습니다')).toBe('예도(銳刀)을(를) 제작했습니다');
    // 일반 낱말 보호
    expect(skinText(korea, "병종 고유 동작('손도끼')")).toBe("병종 고유 동작('손도끼')");
    // 이미 스킨 이름이면 다시 바꾸지 않는다
    const once = skinText(korea, '기병(검)과 궁병');
    expect(once).toBe('신라 철기 기병과 궁수');
    expect(skinText(korea, once)).toBe(once);
    // 서로 엇갈리는 몹 이름: `들소`는 코끼리의 스킨 이름이므로 다시 바꾸지 않는다
    expect(skinText(korea, '코끼리와 들소')).toBe('들소와 들소');
    // DOM 은 한 번만 바꾼다(패널을 바꾼 뒤 화면 전체를 다시 훑어도 같다)
    const box = document.createElement('div');
    const inner = Object.assign(document.createElement('p'), { textContent: '코끼리 · 병사(장검)' });
    box.append(inner);
    skinDom(korea, inner);
    skinDom(korea, box);
    expect(box.textContent).toBe('들소 · 신라 낭도 검병');
  });

  it('무기·방어구를 뜻하는 `장비` 는 영웅 이름으로 바꾸지 않는다', () => {
    const smithy = specs.map.buildings.find((b) => b.id === 'smithy')!;
    expect(smithy.effect).toContain('장비');
    expect(skinText(korea, smithy.effect)).toContain('장비 제작');
    for (const text of ['장비를 제작하고 정련하는 곳.', '장비를 뺐습니다.', '알 수 없는 장비', '무료 장비 제작', '장비가 없습니다']) expect(skinText(korea, text)).toBe(text);
    expect(skinText(korea, '장비_(익덕)')).toBe('양만춘');
    expect(skinText(korea, '관우')).not.toBe('관우');
  });

  it('기본(원작 명칭) 스킨은 문장을 바꾸지 않는다', () => {
    const text = '병사(장검)의 공격력 +2';
    expect(skinText(getSkin('default'), text)).toBe(text);
  });

  it('모든 패널·탭(영웅 59·장비 66·정책 54·병종 26 보유)을 그려도 0건', () => {
    const state = richState();
    const ctx = context(state);
    let checked = 0;
    for (const [id, tabs] of PANEL_TABS) {
      for (const tab of tabs) {
        const panel = panelFor(id, ctx, tab);
        const text = `${panel.title} ${panel.subtitle ?? ''} ${panel.body.textContent ?? ''} ${[...panel.body.querySelectorAll('[title]')].map((n) => n.getAttribute('title')).join(' ')}`;
        expectClean(`${id}/${tab ?? '-'}`, text);
        checked += text.length;
      }
    }
    expect(checked).toBeGreaterThan(20000);
    // 장비 효과 수치 요약도 패널에 그대로 나온다
    for (const inst of state.equipment) expectClean(`summary ${inst.itemId}`, skinText(korea, equipmentEffectSummary(inst, 1).join(' · ')));
  });

  it('지도 팝업(몹·적 영지)과 로그 DOM 도 0건', () => {
    const state = richState();
    const holder = document.createElement('div');
    for (const tile of state.tiles.filter((t) => t.beast || t.owner).slice(0, 80)) {
      const info = tileInfo(korea, state, tile.index);
      if (info) holder.append(buildTilePopup(info, { x: 100, y: 100 }, { action: vi.fn(), close: vi.fn() }));
    }
    for (const entry of state.log) holder.append(Object.assign(document.createElement('div'), { textContent: entry.text }));
    skinDom(korea, holder);
    expectClean('popup+log', holder.textContent ?? '');
  });

  it('체크리스트 문서가 있고 스캔 대상 범주를 모두 적었다', () => {
    const doc = readFileSync(join(process.cwd(), 'docs/NAME-SCAN.md'), 'utf8');
    for (const word of ['재능', '영웅 스킬', '장비', '정책', '로그', '팝업', '0건']) expect(doc).toContain(word);
  });
});
