import {
  CHEAT_MAX_AMOUNT,
  cheatBuildingMax,
  cheatBuildings,
  cheatFillStamina,
  cheatFinishAll,
  cheatGive,
  cheatGiveMany,
  cheatMaxAll,
  cheatResetWheel,
  cheatResources,
  cheatSetBuilding,
  cheatSetSoldiers,
  cheatSoldierMax,
  cheatSoldiers,
} from '../core/cheats';
import { staminaMax, staminaNow } from '../core/lands';
import { activeBuilds, buildingDef, buildingLevel, queuedBuilds } from '../core/management';
import type { GameState } from '../core/types';
import { wheelSpinsLeft } from '../core/wheel';
import { specs } from '../spec';
import { buildingName, resourceName, soldierName, t, type Skin } from '../skins';
import { button, el, span } from './dom';
import type { PanelContext } from './panels';

/** 설정 창 [치트] 탭. 규칙은 core/cheats.ts, 버튼은 `cheat:<동작>[:<값>]` 으로 앱에 넘긴다. */

export const CHEAT_AMOUNTS = [100, 1000, 10000];

/**
 * 치트 탭 공개 여부. 대표님 지시(2027-01-01)로 숨김이 기본이고, 설정 맨 아래 버전 문구를 7번 이어서 누르면 열린다.
 * 저장하지 않으므로 게임을 다시 켜면 숨김으로 돌아간다.
 */
export const cheatAccess = { open: false };

export const UNLOCK_TAPS = 7;
/** 누르는 사이가 이보다 길면 처음부터 다시 센다(ms) */
export const UNLOCK_GAP_MS = 1500;
const taps = { count: 0, last: 0 };

/** 버전 문구를 한 번 눌렀다. 이번에 열렸으면 true. */
export function tapVersion(now = Date.now()): boolean {
  if (cheatAccess.open) return false;
  taps.count = now - taps.last <= UNLOCK_GAP_MS ? taps.count + 1 : 1;
  taps.last = now;
  if (taps.count < UNLOCK_TAPS) return false;
  taps.count = 0;
  cheatAccess.open = true;
  return true;
}

/** 화면 안 선택(저장하지 않음) */
export const cheatUi = {
  resource: 'food',
  amount: 1000,
  /** [자원별 받기] 칸에 적은 개수(적은 그대로). 빈 칸은 받지 않는다. */
  each: {} as Record<string, string>,
  /** [레벨 지정] 대상(`all` = 전체)과 적은 레벨(적은 그대로) */
  building: 'all',
  buildingLevel: '',
  soldier: 'all',
  soldierLevel: '',
};

const setAmount = (value: string | undefined) => {
  cheatUi.amount = Math.max(1, Math.min(CHEAT_MAX_AMOUNT, Math.floor(Number(value)) || 1));
};

/** [자원별 받기]: 한 자원만, 또는 적은 칸 모두. */
function giveEach(skin: Skin, state: GameState, only?: string): { ok: boolean; text: string } {
  const ids = only === undefined ? cheatResources() : [only];
  const amounts = Object.fromEntries(ids.filter((id) => (cheatUi.each[id] ?? '').trim() !== '').map((id) => [id, Math.floor(Number(cheatUi.each[id]))]));
  const result = cheatGiveMany(state, amounts);
  const text = Object.entries(amounts).map(([id, n]) => `${nameOf(skin, id)} +${fmt(n)}`).join(' · ');
  return { ok: result.ok, text: result.ok ? text : (result.reason ?? '실행할 수 없습니다.') };
}

const buildingLabel = (skin: Skin, id: string) => {
  const def = buildingDef(id);
  return id === 'all' || !def ? t(skin, 'cheatAllBuildings', '모든 건물') : buildingName(skin, def);
};
const soldierLabel = (skin: Skin, id: string) => {
  const soldier = specs.soldiers.soldiers.find((s) => s.id === id);
  return id === 'all' || !soldier ? t(skin, 'cheatAllSoldiers', '모든 병사') : soldierName(skin, soldier);
};

const nameOf = (skin: Skin, id: string) => resourceName(skin, id, specs.map.resources.find((r) => r.id === id)?.name ?? id);
const fmt = (n: number) => Math.floor(n).toLocaleString('ko-KR');

/** 동작 실행. 화면 선택만 바꿨으면 null. */
export function runCheat(skin: Skin, state: GameState, op: string, value?: string): { ok: boolean; text: string } | null {
  const done = (result: { ok: boolean; reason: string | null }, text: string) => ({ ok: result.ok, text: result.ok ? text : (result.reason ?? '실행할 수 없습니다.') });
  if (!cheatAccess.open) return { ok: false, text: '알 수 없는 동작' };
  switch (op) {
    case 'opened':
      return { ok: true, text: t(skin, 'cheatOpened', '치트 탭이 열렸습니다.') };
    case 'hide':
      cheatAccess.open = false;
      return { ok: true, text: t(skin, 'cheatHidden', '치트 탭을 숨겼습니다.') };
    case 'res':
      if (value && cheatResources().includes(value)) cheatUi.resource = value;
      return null;
    case 'amt':
      setAmount(value);
      return null;
    case 'one':
      return giveEach(skin, state, value ?? '');
    case 'each':
      return giveEach(skin, state);
    case 'give':
      return done(cheatGive(state, cheatUi.resource, cheatUi.amount), `${nameOf(skin, cheatUi.resource)} +${fmt(cheatUi.amount)}`);
    case 'finish':
      return done(cheatFinishAll(state), '진행 중인 작업을 모두 끝냈습니다.');
    case 'wheel':
      return done(cheatResetWheel(state), '돌림판 횟수를 되돌렸습니다.');
    case 'stamina':
      return done(cheatFillStamina(state), '체력을 가득 채웠습니다.');
    case 'bld':
      if (value === 'all' || cheatBuildings().includes(value ?? '')) cheatUi.building = value as string;
      return null;
    case 'sol':
      if (value === 'all' || cheatSoldiers(state).includes(value ?? '')) cheatUi.soldier = value as string;
      return null;
    case 'bldset': {
      const level = value === 'max' ? cheatBuildingMax(cheatUi.building) : Number(cheatUi.buildingLevel.trim() || NaN);
      return done(cheatSetBuilding(state, cheatUi.building, level), `${buildingLabel(skin, cheatUi.building)} Lv.${level}`);
    }
    case 'solset': {
      const level = value === 'max' ? cheatSoldierMax() : Number(cheatUi.soldierLevel.trim() || NaN);
      return done(cheatSetSoldiers(state, cheatUi.soldier, level), `${soldierLabel(skin, cheatUi.soldier)} Lv.${level}`);
    }
    case 'maxall':
      return done(cheatMaxAll(state), '건물·병사·정책·영웅을 모두 최대로 올렸습니다.');
    default:
      return { ok: false, text: '알 수 없는 동작' };
  }
}

export function cheatBody(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const body = el('div', { className: 'panel-body' });
  const row = (id: string, label: string, ...nodes: HTMLElement[]) => {
    const node = el('div', { className: 'setting-row' }, [span(label, 'setting-label'), ...nodes]);
    node.dataset.setting = id;
    body.append(node);
  };
  const chip = (label: string, action: string, active?: boolean) =>
    button(label, () => ctx.act(action), {
      class: `chip${active ? ' active' : ''}`,
      dataset: { action },
      ...(active === undefined ? {} : { aria: { 'aria-pressed': active ? 'true' : 'false' } }),
    });

  const res = state.resources as unknown as Record<string, number>;
  row(
    'cheatResource',
    `${t(skin, 'cheatResource', '자원 지급')} · ${nameOf(skin, cheatUi.resource)} ${t(skin, 'cheatHave', '보유')} ${fmt(res[cheatUi.resource] ?? 0)}`,
    el('div', { className: 'chip-row' }, cheatResources().map((id) => chip(nameOf(skin, id), `cheat:res:${id}`, id === cheatUi.resource))),
  );
  const input = el('input', { className: 'cheat-amount', type: 'number', min: '1', max: String(CHEAT_MAX_AMOUNT), value: String(cheatUi.amount), inputMode: 'numeric' });
  input.setAttribute('aria-label', t(skin, 'cheatAmount', '지급 수량'));
  // 화면을 다시 그리지 않는다: 적자마자 [지급]을 눌러도 버튼이 바뀌어 눌림이 사라지지 않게.
  for (const type of ['input', 'change']) input.addEventListener(type, () => setAmount(input.value));
  row(
    'cheatAmount',
    t(skin, 'cheatAmount', '지급 수량'),
    el('div', { className: 'chip-row' }, [...CHEAT_AMOUNTS.map((n) => chip(fmt(n), `cheat:amt:${n}`, n === cheatUi.amount)), input, chip(t(skin, 'cheatGive', '지급'), 'cheat:give')]),
  );

  // 자원별 받기: 자원마다 개수를 따로 적어 하나씩 또는 한꺼번에 받는다.
  const list = el('div', { className: 'cheat-each' });
  for (const id of cheatResources()) {
    const name = nameOf(skin, id);
    const field = el('input', { className: 'cheat-amount', type: 'number', min: '1', max: String(CHEAT_MAX_AMOUNT), value: cheatUi.each[id] ?? '', inputMode: 'numeric', placeholder: '개수' });
    field.dataset.resource = id;
    field.setAttribute('aria-label', `${name} ${t(skin, 'cheatCount', '개수')}`);
    for (const type of ['input', 'change']) field.addEventListener(type, () => void (cheatUi.each[id] = field.value));
    const take = chip(t(skin, 'cheatTake', '받기'), `cheat:one:${id}`);
    take.setAttribute('aria-label', `${name} ${t(skin, 'cheatTake', '받기')}`);
    list.append(span(name, 'cheat-each-name'), span(fmt(res[id] ?? 0), 'cheat-each-have'), field, take);
  }
  row('cheatEach', t(skin, 'cheatEach', '자원별 받기'), list, chip(t(skin, 'cheatTakeAll', '적은 자원 모두 받기'), 'cheat:each'));

  // 레벨 지정: 대상을 고르고 레벨을 적거나 [최대]를 누른다.
  const levelRow = (id: string, title: string, options: { value: string; label: string }[], picked: string, pickOp: string, field: 'buildingLevel' | 'soldierLevel', max: number, setOp: string) => {
    const select = el('select', { className: 'cheat-select' });
    select.setAttribute('aria-label', `${title} 대상`);
    for (const o of options) select.append(el('option', { value: o.value, textContent: o.label, selected: o.value === picked }));
    select.addEventListener('change', () => ctx.act(`cheat:${pickOp}:${select.value}`));
    const level = el('input', { className: 'cheat-amount is-level', type: 'number', min: '1', max: String(max), value: cheatUi[field], inputMode: 'numeric', placeholder: `1~${max}` });
    level.setAttribute('aria-label', `${title} 레벨`);
    for (const type of ['input', 'change']) level.addEventListener(type, () => void (cheatUi[field] = level.value));
    row(id, title, el('div', { className: 'chip-row' }, [select, level, chip(t(skin, 'cheatSet', '지정'), `cheat:${setOp}:set`), chip(`${t(skin, 'cheatMax', '최대')} Lv.${max}`, `cheat:${setOp}:max`)]));
  };
  levelRow(
    'cheatBuilding',
    t(skin, 'cheatBuildingLevel', '건물 레벨 지정'),
    [{ value: 'all', label: buildingLabel(skin, 'all') }, ...cheatBuildings().map((id) => ({ value: id, label: `${buildingLabel(skin, id)} (Lv.${buildingLevel(state, id)})` }))],
    cheatUi.building,
    'bld',
    'buildingLevel',
    cheatBuildingMax(cheatUi.building),
    'bldset',
  );
  const soldiers = cheatSoldiers(state);
  if (!soldiers.includes(cheatUi.soldier)) cheatUi.soldier = 'all';
  const levelOf = (id: string) => [...new Set([...state.army, ...state.reserve].filter((s) => s.soldierId === id).map((s) => s.level))].sort((a, b) => a - b).join('·') || '-';
  levelRow(
    'cheatSoldier',
    t(skin, 'cheatSoldierLevel', '병사 레벨 지정'),
    [{ value: 'all', label: soldierLabel(skin, 'all') }, ...soldiers.map((id) => ({ value: id, label: `${soldierLabel(skin, id)} (Lv.${levelOf(id)})` }))],
    cheatUi.soldier,
    'sol',
    'soldierLevel',
    cheatSoldierMax(),
    'solset',
  );
  row('cheatMaxAll', t(skin, 'cheatMaxAllLabel', '건물·병사·초소·정책·영웅'), chip(t(skin, 'cheatMaxAll', '모두 최대 레벨'), 'cheat:maxall'));

  const jobs =
    activeBuilds(state).length +
    queuedBuilds(state).length +
    state.holdings.reduce((n, h) => n + h.buildings.filter((b) => b.buildEndsAt !== null).length, 0) +
    state.recruits.length +
    (state.trainings ?? []).length +
    (state.hospital?.heals ?? []).length +
    (state.policyResearch ?? []).filter((p) => p.researchingUntil !== null).length;
  row('cheatFinish', `건설·모집·훈련·치료·연구 (${jobs}건 진행·대기)`, chip(t(skin, 'cheatFinish', '즉시 완료'), 'cheat:finish'));
  row('cheatWheel', `${t(skin, 'wheel', '돌림판')} (오늘 ${wheelSpinsLeft(state)}/${specs.wheel.spinsPerDay}회 남음)`, chip(t(skin, 'cheatWheel', '횟수 초기화'), 'cheat:wheel'));
  row('cheatStamina', `${t(skin, 'stamina', '체력')} (${staminaNow(state)}/${staminaMax()})`, chip(t(skin, 'cheatStamina', '가득 채우기'), 'cheat:stamina'));
  row('cheatHide', t(skin, 'cheatHideLabel', '치트 탭'), chip(t(skin, 'cheatHide', '숨기기'), 'cheat:hide'));
  body.append(el('p', { className: 'panel-note', textContent: '치트로 바뀐 값은 이 대전 세이브에 바로 저장되고 되돌릴 수 없습니다.' }));
  return body;
}
