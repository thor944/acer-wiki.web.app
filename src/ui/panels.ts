import { specs } from '../spec';
import { factionTerritoryCount, hourlyProduction, ownedTiles, storageCap } from '../core/game';
import type { GameState } from '../core/types';
import { buildingName, heroName, skins, soldierName, t, type SeasonId, type Skin, type WeatherId } from '../skins';
import { button, el, span } from './dom';
import { buildQuests, fmtClock, tileInfo, type UiSettings } from './model';
import type { ModalCtaModel, ModalTabModel } from './modal';

/**
 * 모달 패널들. 각 패널은 지금 상태에서 실제로 읽을 수 있는 값만 보여준다.
 * 아직 없는 시스템(건설·모집·전투)은 감추지 않고 "다음 단계에서 연결" 이라고 적어 둔다.
 */
export type PanelId =
  | 'menu'
  | 'alliance'
  | 'help'
  | 'alert'
  | 'ranking'
  | 'event'
  | 'archive'
  | 'heroes'
  | 'shop'
  | 'minimap'
  | 'army'
  | 'quest'
  | 'interior'
  | 'building';

export interface PanelContext {
  skin: Skin;
  state: GameState;
  settings: UiSettings;
  skinId: string;
  /** 패널 안에서 바뀐 설정을 즉시 반영 */
  updateSettings(patch: Partial<UiSettings>): void;
  selectSkin(id: string): void;
  /** 미니맵에서 고른 타일로 카메라 이동 */
  focusTile(index: number): void;
}

const BUILDING_TABS: ModalTabModel[] = [
  { id: 'building', label: '건물 정보' },
  { id: 'interior', label: '내정' },
  { id: 'equipment', label: '장비' },
  { id: 'exclusive', label: '전용' },
];

function row(label: string, value: string, className = 'info-row'): HTMLElement {
  return el('div', { className }, [span(label, 'info-label'), span(value, 'info-value')]);
}

function progress(current: number, goal: number): HTMLElement {
  const bar = el('div', { className: 'meter' });
  const fill = el('i');
  fill.style.width = `${Math.round((Math.min(current, goal) / Math.max(1, goal)) * 100)}%`;
  bar.append(fill);
  return bar;
}

function settingsBody(ctx: PanelContext): HTMLElement {
  const { skin } = ctx;
  const body = el('div', { className: 'panel-body' });

  const weatherRow = el('div', { className: 'setting-row' });
  weatherRow.dataset.setting = 'weather';
  weatherRow.append(
    span(t(skin, 'weatherEffects', '날씨 효과'), 'setting-label'),
    button(ctx.settings.weather ? t(skin, 'on', '켜짐') : t(skin, 'off', '꺼짐'), () => ctx.updateSettings({ weather: !ctx.settings.weather }), {
      class: `switch${ctx.settings.weather ? ' on' : ''}`,
      dataset: { action: 'toggle-weather' },
      aria: { 'aria-pressed': ctx.settings.weather ? 'true' : 'false' },
    }),
  );
  body.append(weatherRow);

  const seasons: (SeasonId | 'auto')[] = ['auto', 'spring', 'summer', 'autumn', 'winter'];
  const seasonRow = el('div', { className: 'setting-row' });
  seasonRow.dataset.setting = 'season';
  seasonRow.append(span(t(skin, 'seasonPreview', '계절 미리보기'), 'setting-label'));
  const seasonChips = el('div', { className: 'chip-row' });
  for (const season of seasons) {
    const label = season === 'auto' ? t(skin, 'auto', '자동') : (skin.strings[`season.${season}`] ?? season);
    seasonChips.append(
      button(label, () => ctx.updateSettings({ seasonPreview: season }), {
        class: `chip${ctx.settings.seasonPreview === season ? ' active' : ''}`,
        dataset: { season },
        aria: { 'aria-pressed': ctx.settings.seasonPreview === season ? 'true' : 'false' },
      }),
    );
  }
  seasonRow.append(seasonChips);
  body.append(seasonRow);

  const weathers: (WeatherId | 'auto')[] = ['auto', 'clear', 'rain', 'storm', 'snow', 'leaves', 'blossom', 'wind'];
  const weatherRow2 = el('div', { className: 'setting-row' });
  weatherRow2.dataset.setting = 'weatherPreview';
  weatherRow2.append(span(t(skin, 'weatherPreview', '날씨 미리보기'), 'setting-label'));
  const weatherChips = el('div', { className: 'chip-row' });
  for (const weather of weathers) {
    const label = weather === 'auto' ? t(skin, 'auto', '자동') : (skin.strings[`weather.${weather}`] ?? weather);
    weatherChips.append(
      button(label, () => ctx.updateSettings({ weatherPreview: weather }), {
        class: `chip${ctx.settings.weatherPreview === weather ? ' active' : ''}`,
        dataset: { weather },
        aria: { 'aria-pressed': ctx.settings.weatherPreview === weather ? 'true' : 'false' },
      }),
    );
  }
  weatherRow2.append(weatherChips);
  body.append(weatherRow2);

  body.append(
    el('p', { className: 'panel-note', textContent: `${t(skin, 'soloMode', '싱글모드 · 오프라인')} · ${fmtClock(ctx.state.clockMinutes)}` }),
  );
  return body;
}

function skinBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'skin-list' });
  for (const [id, skin] of Object.entries(skins)) {
    const item = button(
      `${skin.name}`,
      () => ctx.selectSkin(id),
      { class: `skin-item${id === ctx.skinId ? ' active' : ''}`, dataset: { skin: id } },
    );
    item.append(span(skin.description, 'skin-desc'));
    list.append(item);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: '스킨은 테마·명칭·스프라이트만 바꾸고 게임 수치와 세이브는 그대로 둡니다.' }));
  return body;
}

function allianceBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'faction-list' });
  for (const faction of ctx.state.factions) {
    const tiles = factionTerritoryCount(ctx.state, faction.id);
    const capital = faction.capital >= 0 ? ctx.state.tiles[faction.capital] : null;
    const item = el('div', { className: `faction-item${faction.kind === 'player' ? ' me' : ''}` });
    item.dataset.faction = faction.id;
    item.append(
      span(faction.kind === 'player' ? '나' : faction.name, 'faction-name'),
      span(`영지 ${tiles}칸`, 'faction-tiles'),
      span(capital ? `거점 (${capital.x},${capital.y})` : '거점 없음', 'faction-capital'),
    );
    item.style.borderLeftColor = faction.color;
    list.append(item);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: '연맹·외교는 싱글모드 범위 밖입니다. 세력 현황만 보여줍니다.' }));
  return body;
}

function helpBody(_ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body help' });
  body.append(
    el('p', { textContent: '· 타일을 누르면 이름·좌표 말풍선과 정보 카드가 뜹니다. 드래그로 지도를 옮기고, 휠/두 손가락으로 확대합니다.' }),
    el('p', { textContent: '· 무주지가 내 영지와 맞닿아 있으면 [확장]으로 점령합니다. 야수가 있으면 오토배틀을 먼저 치릅니다.' }),
    el('p', { textContent: '· 아래 [시간 보내기]로 30분(3틱)을 진행합니다. 계절은 10일마다 바뀌고, 날씨는 3시간마다 바뀝니다.' }),
    el('p', { textContent: `· 스펙 버전 ${specs.soldiers.specVersion} · 병종 ${specs.soldiers.soldiers.length}종 · 영웅 ${specs.heroes.heroes.length}명 · 장비 ${specs.equipment.equipment.length}종 · 정책 ${specs.policies.policies.length}종` }),
    el('p', { className: 'panel-note', textContent: '수치는 data/specs/*.json 이 유일한 원천입니다. 스킨을 바꿔도 규칙은 변하지 않습니다.' }),
  );
  return body;
}

function alertBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'alert-list' });
  for (const entry of [...ctx.state.log].slice(-20).reverse()) {
    const line = el('div', { className: `alert-line ${entry.kind}` }, [
      span(fmtClock(entry.at), 'alert-time'),
      span(entry.text, 'alert-text'),
    ]);
    list.append(line);
  }
  body.append(list);
  return body;
}

function rankingBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'rank-list' });
  const rows = ctx.state.factions
    .map((f) => ({ faction: f, tiles: factionTerritoryCount(ctx.state, f.id) }))
    .sort((a, b) => b.tiles - a.tiles);
  rows.forEach((entry, i) => {
    const item = el('div', { className: `rank-row${entry.faction.kind === 'player' ? ' me' : ''}` });
    item.append(
      span(`${i + 1}`, 'rank-no'),
      span(entry.faction.kind === 'player' ? '나' : entry.faction.name, 'rank-name'),
      span(`${entry.tiles}칸`, 'rank-tiles'),
    );
    list.append(item);
  });
  body.append(list);
  return body;
}

function emptyBody(_ctx: PanelContext, message: string): HTMLElement {
  return el('div', { className: 'panel-body empty', textContent: message });
}

function heroesBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'hero-list' });
  for (const hero of specs.heroes.heroes.slice(0, 12)) {
    const item = el('div', { className: 'hero-item' });
    item.append(
      span(heroName(ctx.skin, hero), 'hero-name'),
      span(hero.boundSoldierName ? `${hero.boundSoldierName}` : '병종 없음', 'hero-bound'),
      span(hero.skill?.name ?? '—', 'hero-skill'),
    );
    list.append(item);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: `영웅 ${specs.heroes.heroes.length}명 중 12명 표시 · 공봉·재능은 M4에서 연결됩니다.` }));
  return body;
}

function shopBody(ctx: PanelContext): HTMLElement {
  const state = ctx.state;
  const body = el('div', { className: 'panel-body' });
  const rates = hourlyProduction(state);
  const cap = storageCap();
  body.append(row('창고 상한', `${cap}`));
  for (const res of specs.map.resources) {
    const amount = (state.resources as unknown as Record<string, number>)[res.id];
    if (amount === undefined) continue;
    const rate = (rates as unknown as Record<string, number>)[res.id];
    body.append(row(res.name, rate !== undefined ? `${Math.round(amount)}  (+${Math.round(rate)}/h)` : `${amount}`));
  }
  body.append(row('영지', `${ownedTiles(state).length}칸`));
  body.append(row('골드', `${state.resources.coin}`));
  body.append(el('p', { className: 'panel-note', textContent: '상점·과금은 싱글모드에 없습니다. 자원 생산 현황만 보여줍니다.' }));
  return body;
}

function armyBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  if (ctx.state.army.length === 0) {
    body.append(emptyBody(ctx, '부대가 없습니다.'));
  } else {
    const list = el('div', { className: 'army-list' });
    for (const squad of ctx.state.army) {
      const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
      const item = el('div', { className: 'army-item' });
      item.append(
        span(soldier ? soldierName(ctx.skin, soldier) : squad.soldierId, 'army-name'),
        span(`Lv.${squad.level}`, 'army-level'),
        span(`×${squad.count}`, 'army-count'),
      );
      list.append(item);
    }
    body.append(list);
  }
  body.append(el('p', { className: 'panel-note', textContent: '모집·해산은 M2에서 연결됩니다.' }));
  return body;
}

function questBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'quest-list' });
  for (const quest of buildQuests(ctx.state)) {
    const item = el('div', { className: `quest-item${quest.done ? ' done' : ''}` });
    item.dataset.quest = quest.id;
    item.append(span(quest.text, 'quest-text'), progress(quest.current, quest.goal));
    list.append(item);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: '목표는 실제 영지·자원지 수에서 계산됩니다.' }));
  return body;
}

function minimapBody(ctx: PanelContext): HTMLElement {
  const state = ctx.state;
  const body = el('div', { className: 'panel-body' });
  const grid = el('div', { className: 'minimap' });
  const w = state.mapSpec.grid.mvpWidth;
  const h = state.mapSpec.grid.mvpHeight;
  const step = Math.max(1, Math.round(Math.max(w, h) / 24));
  const colors = new Map(state.factions.map((f) => [f.id, f.color]));
  for (let y = 0; y < h; y += step) {
    const line = el('div', { className: 'minimap-row' });
    for (let x = 0; x < w; x += step) {
      const tile = state.tiles[y * w + x];
      const cell = button('', () => ctx.focusTile(tile.index), {
        class: 'minimap-cell',
        dataset: { tile: String(tile.index) },
        aria: { 'aria-label': `(${x},${y})` },
      });
      cell.style.background = tile.owner ? (colors.get(tile.owner) ?? '#ccc') : terrainColor(ctx.skin, tile.terrain);
      line.append(cell);
    }
    grid.append(line);
  }
  body.append(grid);
  body.append(el('p', { className: 'panel-note', textContent: '칸을 누르면 그 위치로 이동합니다.' }));
  return body;
}

function terrainColor(skin: Skin, terrain: string): string {
  return (skin.theme.terrain as Record<string, string>)[terrain] ?? skin.theme.terrain.plain;
}

function buildingBody(ctx: PanelContext, tab: string): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const capital = ctx.state.tiles[ctx.state.factions.find((f) => f.kind === 'player')?.capital ?? -1];
  if (tab === 'building') {
    if (capital) {
      const info = tileInfo(ctx.skin, ctx.state, capital.index);
      if (info) {
        for (const r of info.rows) body.append(row(r.label, r.value));
        body.append(row('좌표', info.coords));
      }
    } else {
      body.append(emptyBody(ctx, '아직 거점이 없습니다.'));
    }
    return body;
  }
  if (tab === 'interior') {
    const list = el('div', { className: 'building-list' });
    for (const building of specs.map.buildings) {
      const item = el('div', { className: 'building-item' });
      const cost = Object.entries(building.cost)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ');
      item.append(
        span(buildingName(ctx.skin, building), 'building-name'),
        span(`최대 Lv.${building.maxLevel}`, 'building-level'),
        span(cost, 'building-cost'),
        span(building.effect, 'building-effect'),
      );
      list.append(item);
    }
    body.append(list);
    body.append(el('p', { className: 'panel-note', textContent: '건설·업그레이드는 M2에서 연결됩니다. 비용은 data/specs/map.json 값입니다.' }));
    return body;
  }
  if (tab === 'equipment') {
    const list = el('div', { className: 'building-list' });
    for (const item of specs.equipment.equipment.slice(0, 10)) {
      const line = el('div', { className: 'building-item' });
      line.append(
        span(item.name, 'building-name'),
        span(item.kind === 'exclusive' ? '전용' : '일반', 'building-level'),
        span(item.effectText.slice(0, 60), 'building-effect'),
      );
      list.append(line);
    }
    body.append(list);
    body.append(el('p', { className: 'panel-note', textContent: `장비 ${specs.equipment.equipment.length}종 중 10종 표시 · 대장간 제작은 M4에서 연결됩니다.` }));
    return body;
  }
  const list = el('div', { className: 'building-list' });
  for (const item of specs.equipment.equipment.filter((e) => e.kind === 'exclusive').slice(0, 8)) {
    const line = el('div', { className: 'building-item' });
    line.append(span(item.name, 'building-name'), span(item.forSoldierId ?? '병종 미확인', 'building-cost'));
    list.append(line);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: '전용 무기 제련은 M4에서 연결됩니다.' }));
  return body;
}

export interface PanelResult {
  title: string;
  subtitle?: string;
  tabs: ModalTabModel[];
  activeTab: string;
  body: HTMLElement;
  cta?: ModalCtaModel;
  note?: string;
}

export function panelFor(id: PanelId, ctx: PanelContext, tab?: string): PanelResult {
  const skin = ctx.skin;
  switch (id) {
    case 'menu':
      return {
        title: t(skin, 'menu', '전체 메뉴'),
        subtitle: t(skin, 'settings', '설정'),
        tabs: [
          { id: 'settings', label: t(skin, 'settings', '설정') },
          { id: 'skins', label: '스킨' },
        ],
        activeTab: tab === 'skins' ? 'skins' : 'settings',
        body: tab === 'skins' ? skinBody(ctx) : settingsBody(ctx),
      };
    case 'alliance':
      return { title: t(skin, 'alliance', '연맹·세력'), tabs: [{ id: 'all', label: '세력 현황' }], activeTab: 'all', body: allianceBody(ctx) };
    case 'help':
      return { title: t(skin, 'help', '도움말'), tabs: [{ id: 'guide', label: '조작·규칙' }], activeTab: 'guide', body: helpBody(ctx) };
    case 'alert':
      return { title: t(skin, 'alert', '알림'), subtitle: t(skin, 'log', '로그·메시지'), tabs: [{ id: 'log', label: '로그' }], activeTab: 'log', body: alertBody(ctx) };
    case 'ranking':
      return { title: t(skin, 'ranking', '랭킹'), subtitle: t(skin, 'rankingTitle', '영지 순위'), tabs: [{ id: 'rank', label: '영지 순위' }], activeTab: 'rank', body: rankingBody(ctx) };
    case 'event':
      return { title: t(skin, 'event', '이벤트'), tabs: [{ id: 'event', label: '이벤트' }], activeTab: 'event', body: emptyBody(ctx, '진행 중인 이벤트가 없습니다. (싱글모드)') };
    case 'archive':
      return { title: t(skin, 'archive', '보관함'), tabs: [{ id: 'archive', label: '보관함' }], activeTab: 'archive', body: emptyBody(ctx, t(skin, 'emptyArchive', '보관함이 비어 있습니다')) };
    case 'heroes':
      return { title: t(skin, 'heroes', '영웅'), tabs: [{ id: 'gallery', label: '영웅 목록' }], activeTab: 'gallery', body: heroesBody(ctx) };
    case 'shop':
      return { title: t(skin, 'shop', '상점'), subtitle: t(skin, 'interiorTab', '내정'), tabs: [{ id: 'economy', label: '자원 현황' }], activeTab: 'economy', body: shopBody(ctx) };
    case 'army':
      return { title: t(skin, 'armyEdit', '부대 편성'), tabs: [{ id: 'squads', label: '부대' }], activeTab: 'squads', body: armyBody(ctx) };
    case 'quest':
      return { title: t(skin, 'questOpen', '두루마리 퀘스트'), tabs: [{ id: 'quests', label: t(skin, 'quest', '퀘스트') }], activeTab: 'quests', body: questBody(ctx) };
    case 'minimap':
      return { title: t(skin, 'minimap', '지도'), tabs: [{ id: 'map', label: '미니맵' }], activeTab: 'map', body: minimapBody(ctx) };
    case 'building':
    case 'interior': {
      const activeTab = tab && BUILDING_TABS.some((x) => x.id === tab) ? tab : id === 'interior' ? 'interior' : 'building';
      return {
        title: activeTab === 'building' ? t(skin, 'tabBuilding', '건물 정보') : t(skin, 'interiorMode', '내성'),
        subtitle: t(skin, 'tabBuilding', '건물 정보'),
        tabs: BUILDING_TABS,
        activeTab,
        body: buildingBody(ctx, activeTab),
        cta: { label: activeTab === 'equipment' ? t(skin, 'recraft', '재제작') : activeTab === 'interior' ? t(skin, 'build', '건설') : t(skin, 'build', '건설'), disabled: true, reason: t(skin, 'pendingM2', '다음 단계(M2)에서 연결됩니다') },
        note: t(skin, 'pendingM2', '다음 단계(M2)에서 연결됩니다'),
      };
    }
    default:
      return { title: '정보', tabs: [{ id: 'info', label: '정보' }], activeTab: 'info', body: emptyBody(ctx, '표시할 내용이 없습니다.') };
  }
}
