import { teamKey } from '../core/squads';
import { specs } from '../spec';
import { durationText, nowMinutes } from '../core/economy';
import { troopsPanel } from './troops-panel';
import { factionTerritoryCount } from '../core/game';
import { territoryTileCount } from '../core/territory';
import { beaconWarnMinutes, threatViews } from '../core/ai';
import { heroSkillSummary } from '../core/hero-skills';
import { gradeName, talentSlots, talentViews } from '../core/talents';
import {
  activeBuilds,
  armyCap,
  deployRoom,
  availableHeroes,
  buildingDef,
  buildingLevel,
  canBuild,
  canCraft,
  canEmbody,
  canRecruit,
  canRecraft,
  canRedrawHero,
  canRefine,
  canRefineWithFixer,
  canPromote,
  canTrainWithScroll,
  trainingOf,
  canTrain,
  craftEffectPool,
  craftableEquipment,
  equipmentEffectSummary,
  exclusiveCraftLimit,
  exclusiveOwned,
  isGrowthItem,
  redrawsToPity,
  unlockedPoolEffects,
  equipmentDef,
  equipmentFor,
  equipmentStats,
  heroDef,
  heroOf,
  heroSlots,
  hourlyProduction,
  policyDef,
  recruitBuildingFor,
  recruitCost,
  recruitMinutes,
  recruitTimeReductionPct,
  smithyLevel,
  soldierLevelCap,
  squadCap,
  storageCapFor,
} from '../core/management';
import type { Cost } from '../core/management';
import { canPickDraft, canRerollDraft, DRAFT_RULES, draftPool, ensureDraft, nextDraftUnlock, soldierCardStats, soldierRoleTags } from '../core/draft';
import { version as APP_VERSION } from '../../package.json';
import { cheatAccess, cheatBody, tapVersion } from './cheat-panel';
import type { GameState, SquadUnit } from '../core/types';
import {
  buildingName,
  classLabel,
  equipmentName,
  heroName,
  heroSpriteKey,
  heroSpriteUrl,
  policyName,
  resourceName,
  skins,
  soldierName,
  soldierSpriteKey,
  soldierSpriteUrl,
  spriteScale,
  t,
  type SeasonId,
  type Skin,
  type WeatherId,
} from '../skins';
import { button, el, span } from './dom';
import { governanceView } from '../core/governance';
import { unitThumb } from './sprites';
import { skinDom } from './naming';
import {
  buildQuests,
  COLOR_VISION_OPTIONS,
  exclusiveOptionsModel,
  fmtClock,
  fmtDuration,
  SCREEN_FIT_OPTIONS,
  SOUND_VOLUME_OPTIONS,
  TEXT_SCALE_OPTIONS,
  tileInfo,
  type ColorVision,
  type ScreenFit,
  type UiSettings,
} from './model';
import { nextMilestone, rankings, ruinsOf, stateCalendar, VICTORY_REASON_TEXT } from '../core/victory';
import type { ModalCtaModel, ModalTabModel } from './modal';
import { recruitTabBody } from './recruit-panel';

/**
 * 모달 패널들. 각 패널은 지금 상태에서 실제로 읽을 수 있는 값만 보여주고,
 * 버튼은 `act('<동사>:<대상>')` 로 게임 규칙(코어)을 호출한다.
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
  | 'building'
  | 'battle'
  | 'troops';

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
  /** 패널 버튼 → 게임 규칙 실행(예: `build:capital`, `recruit:long_spear:5`) */
  act(action: string): void;
}

const BUILDING_TABS: ModalTabModel[] = [
  { id: 'building', label: '건물 정보' },
  { id: 'recruit', label: '병사 모집' },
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

export function costText(skin: Skin, cost: Cost): string {
  return Object.entries(cost)
    .map(([key, value]) => `${resourceName(skin, key, key)} ${Math.ceil(value)}`)
    .join(' · ');
}

/** 전용 무기 랜덤 옵션: 옵션 목록 + 칸마다 🔒 고정 토글(고정기) + 리롤 버튼. */
function exclusiveOptionsPanel(ctx: PanelContext, instId: string): HTMLElement | null {
  const { skin, state } = ctx;
  const model = exclusiveOptionsModel(skin, state, instId);
  if (!model) return null;
  const box = el('div', { className: 'exclusive-options' });
  box.dataset.instance = instId;
  const fixerName = resourceName(skin, 'fixer', '고정기');
  box.append(
    span(
      `${t(skin, 'exclusiveOptions', '전용 무기 옵션')} · 🔒 ${model.lockedCount}/${model.maxLocked} · ${fixerName} ${model.fixer}${t(skin, 'countUnit', '개')}`,
      'exclusive-options-title',
    ),
  );
  for (const r of model.rows) {
    const line = el('div', { className: `exclusive-option${r.locked ? ' locked' : ''}` });
    line.dataset.slot = String(r.slot);
    const lockLabel = r.locked ? `🔒 ${t(skin, 'optionLocked', '고정됨')}` : `🔓 ${t(skin, 'optionLock', '고정')} (${model.lockCostText})`;
    line.append(span(r.label, 'exclusive-option-label'), actButton(ctx, lockLabel, r.action, r.disabledReason !== null, r.disabledReason ?? ''));
    box.append(line);
  }
  box.append(
    actionRow(
      actButton(ctx, t(skin, 'optionReroll', '옵션 리롤'), model.rerollAction, model.rerollDisabledReason !== null, model.rerollDisabledReason ?? ''),
      span(model.rerollCostText, 'action-hint'),
    ),
  );
  return box;
}

function sectionTitle(text: string, sub?: string): HTMLElement {
  return el('h3', { className: 'panel-section' }, [span(text), ...(sub ? [span(sub, 'section-sub')] : [])]);
}

function actionRow(...nodes: (HTMLElement | null)[]): HTMLElement {
  const box = el('div', { className: 'panel-actions' });
  for (const node of nodes) if (node) box.append(node);
  return box;
}

function actButton(ctx: PanelContext, label: string, action: string, disabled = false, reason?: string): HTMLButtonElement {
  return button(label, () => ctx.act(action), {
    class: 'mini-btn',
    dataset: { action },
    ...(disabled ? { disabled: true, title: reason ?? '' } : {}),
  });
}

// ── 설정 / 스킨 ──────────────────────────────────────────────────────────────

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

  // 화면 맞춤: 꽉 채움(PC 는 창 전체, 모바일은 기기 화면) / 세로 9:16 고정
  const fitLabels: Record<ScreenFit, string> = {
    fill: t(skin, 'screenFitFill', '꽉 채움'),
    portrait: t(skin, 'screenFitPortrait', '세로 9:16'),
  };
  const fitRow = el('div', { className: 'setting-row' });
  fitRow.dataset.setting = 'screenFit';
  fitRow.append(span(t(skin, 'screenFit', '화면 맞춤'), 'setting-label'));
  const fitChips = el('div', { className: 'chip-row' });
  for (const fit of SCREEN_FIT_OPTIONS) {
    fitChips.append(
      button(fitLabels[fit], () => ctx.updateSettings({ screenFit: fit }), {
        class: `chip${ctx.settings.screenFit === fit ? ' active' : ''}`,
        dataset: { fit },
        aria: { 'aria-pressed': ctx.settings.screenFit === fit ? 'true' : 'false' },
      }),
    );
  }
  fitRow.append(fitChips);
  body.append(fitRow);

  // 접근성: 색약 안전 팔레트 · 글자 크기
  const visionLabels: Record<ColorVision, string> = {
    normal: t(skin, 'colorVisionNormal', '기본'),
    safe: t(skin, 'colorVisionSafe', '색약 안전'),
  };
  const visionRow = el('div', { className: 'setting-row' });
  visionRow.dataset.setting = 'colorVision';
  visionRow.append(span(t(skin, 'colorVision', '색 보기'), 'setting-label'));
  const visionChips = el('div', { className: 'chip-row' });
  for (const vision of COLOR_VISION_OPTIONS) {
    visionChips.append(
      button(visionLabels[vision], () => ctx.updateSettings({ colorVision: vision }), {
        class: `chip${ctx.settings.colorVision === vision ? ' active' : ''}`,
        dataset: { vision },
        aria: { 'aria-pressed': ctx.settings.colorVision === vision ? 'true' : 'false' },
      }),
    );
  }
  visionRow.append(visionChips);
  body.append(visionRow);

  const scaleLabels = [t(skin, 'textScaleNormal', '보통'), t(skin, 'textScaleLarge', '크게'), t(skin, 'textScaleHuge', '아주 크게')];
  const textRow = el('div', { className: 'setting-row' });
  textRow.dataset.setting = 'textScale';
  textRow.append(span(t(skin, 'textScale', '글자 크기'), 'setting-label'));
  const textChips = el('div', { className: 'chip-row' });
  TEXT_SCALE_OPTIONS.forEach((scale, i) => {
    textChips.append(
      button(scaleLabels[i] ?? `×${scale}`, () => ctx.updateSettings({ textScale: scale }), {
        class: `chip${ctx.settings.textScale === scale ? ' active' : ''}`,
        dataset: { scale: String(scale) },
        aria: { 'aria-pressed': ctx.settings.textScale === scale ? 'true' : 'false' },
      }),
    );
  });
  textRow.append(textChips);
  body.append(textRow);

  // 효과음: 켜기/끄기 · 음량
  const soundRow = el('div', { className: 'setting-row' });
  soundRow.dataset.setting = 'sound';
  soundRow.append(
    span(t(skin, 'soundEffects', '효과음'), 'setting-label'),
    button(ctx.settings.sound ? t(skin, 'on', '켜짐') : t(skin, 'off', '꺼짐'), () => ctx.updateSettings({ sound: !ctx.settings.sound }), {
      class: `switch${ctx.settings.sound ? ' on' : ''}`,
      dataset: { action: 'toggle-sound' },
      aria: { 'aria-pressed': ctx.settings.sound ? 'true' : 'false' },
    }),
  );
  body.append(soundRow);

  const volumeLabels = [t(skin, 'volumeLow', '작게'), t(skin, 'volumeMid', '보통'), t(skin, 'volumeHigh', '크게')];
  const volumeRow = el('div', { className: 'setting-row' });
  volumeRow.dataset.setting = 'soundVolume';
  volumeRow.append(span(t(skin, 'soundVolume', '음량'), 'setting-label'));
  const volumeChips = el('div', { className: 'chip-row' });
  SOUND_VOLUME_OPTIONS.forEach((volume, i) => {
    volumeChips.append(
      button(volumeLabels[i] ?? `${Math.round(volume * 100)}%`, () => ctx.updateSettings({ soundVolume: volume }), {
        class: `chip${ctx.settings.soundVolume === volume ? ' active' : ''}`,
        dataset: { volume: String(volume) },
        aria: { 'aria-pressed': ctx.settings.soundVolume === volume ? 'true' : 'false' },
        disabled: !ctx.settings.sound,
      }),
    );
  });
  volumeRow.append(volumeChips);
  body.append(volumeRow);

  // 성능 확인: 화면 구석 FPS 표시
  const fpsRow = el('div', { className: 'setting-row' });
  fpsRow.dataset.setting = 'showFps';
  fpsRow.append(
    span(t(skin, 'showFps', 'FPS 표시'), 'setting-label'),
    button(ctx.settings.showFps ? t(skin, 'on', '켜짐') : t(skin, 'off', '꺼짐'), () => ctx.updateSettings({ showFps: !ctx.settings.showFps }), {
      class: 'switch' + (ctx.settings.showFps ? ' on' : ''),
      dataset: { action: 'toggle-fps' },
      aria: { 'aria-pressed': ctx.settings.showFps ? 'true' : 'false' },
    }),
  );
  body.append(fpsRow);

  const tutorialRow = el('div', { className: 'setting-row' });
  tutorialRow.dataset.setting = 'tutorial';
  tutorialRow.append(
    span(t(skin, 'tutorial', '튜토리얼'), 'setting-label'),
    button(t(skin, 'tutorialRestart', '다시 보기'), () => ctx.act('tutorial:restart'), {
      class: 'chip',
      dataset: { action: 'tutorial:restart' },
    }),
  );
  body.append(tutorialRow);

  body.append(
    el('p', { className: 'panel-note', textContent: `${t(skin, 'soloMode', '싱글모드 · 오프라인')} · ${fmtClock(ctx.state.clockMinutes)}` }),
  );
  // 버전 문구: 7번 이어서 누르면 치트 탭이 열린다(평소에는 아무 표시도 없다)
  const version = el('p', { className: 'app-version', textContent: `${t(skin, 'version', '버전')} ${APP_VERSION}` });
  version.addEventListener('click', () => {
    if (tapVersion()) ctx.act('cheat:opened');
  });
  body.append(version);

  return body;
}

function skinBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'skin-list' });
  for (const [id, skin] of Object.entries(skins)) {
    const item = button(`${skin.name}`, () => ctx.selectSkin(id), {
      class: `skin-item${id === ctx.skinId ? ' active' : ''}`,
      dataset: { skin: id },
    });
    item.append(span(skin.description, 'skin-desc'));
    list.append(item);
  }
  body.append(list);
  body.append(el('p', { className: 'panel-note', textContent: '스킨은 테마·명칭·스프라이트만 바꾸고 게임 수치와 세이브는 그대로 둡니다.' }));
  return body;
}

// ── 세력 / 랭킹 / 로그 / 도움말 ──────────────────────────────────────────────

function allianceBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'faction-list' });
  for (const faction of ctx.state.factions) {
    const tiles = factionTerritoryCount(ctx.state, faction.id);
    const capital = faction.capital >= 0 ? ctx.state.tiles[faction.capital] : null;
    const item = el('div', { className: `faction-item${faction.kind === 'player' ? ' me' : ''}` });
    item.dataset.faction = faction.id;
    const truce = faction.truceUntil > ctx.state.clockMinutes ? `휴전 ${Math.round(faction.truceUntil - ctx.state.clockMinutes)}분` : '교전 가능';
    item.append(
      span(faction.kind === 'player' ? '나' : faction.name, 'faction-name'),
      span(`영지 ${tiles}칸`, 'faction-tiles'),
      span(capital ? `거점 (${capital.x},${capital.y})` : '거점 없음', 'faction-capital'),
      ...(faction.kind === 'ai'
        ? [span(`병력 ${Math.round(faction.troops)}기 · 군량 ${Math.round(faction.food)} · ${truce}`, 'faction-army')]
        : []),
    );
    item.style.borderLeftColor = faction.color;
    list.append(item);
  }
  body.append(list);
  const warn = beaconWarnMinutes(ctx.state);
  const watchtower = buildingLevel(ctx.state, 'watchtower');
  const frontier = buildingLevel(ctx.state, 'frontier');
  body.append(
    el('p', {
      className: 'panel-note',
      textContent: `봉수대 Lv.${watchtower} (경보 ${warn > 0 ? `${warn}분 전` : '없음'}) · 국경 수비대 Lv.${frontier} — 내 영지 방어는 건물 레벨·지형·구조물을 합산합니다.`,
    }),
    el('p', { className: 'panel-note', textContent: '연맹·외교는 싱글모드 범위 밖입니다. 세력 현황·침공 경보·방어 기록만 보여줍니다.' }),
  );
  return body;
}

/** 침공 경보 탭: 도착 예정 침공과 대상·남은 시간. */
function threatsBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const threats = threatViews(ctx.state);
  if (threats.length === 0) {
    body.append(
      el('p', {
        className: 'panel-note',
        textContent:
          beaconWarnMinutes(ctx.state) > 0
            ? '지금 포착된 침공이 없습니다. 봉수대가 경보를 띄우면 이곳과 HUD 상단에 표시됩니다.'
            : '지금 포착된 침공이 없습니다. 봉수대를 건설하면 침공을 미리 포착할 수 있습니다.',
      }),
    );
    return body;
  }
  const list = el('div', { className: 'alert-list' });
  for (const threat of threats) {
    const line = el('div', { className: 'alert-line invasion' });
    line.dataset.threat = String(threat.id);
    line.style.borderLeftColor = threat.factionColor;
    line.append(
      span(`${threat.minutesLeft}분 후`, 'alert-time'),
      span(`${threat.factionName} → ${threat.targetLabel} · 병력 ${threat.troops}기`, 'alert-text'),
    );
    list.append(line);
  }
  body.append(list);
  return body;
}

/** 방어 기록 탭: 최근 자동 방어전 결과. */
function defenseBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const records = ctx.state.invasion.records;
  if (records.length === 0) {
    body.append(el('p', { className: 'panel-note', textContent: '아직 방어전 기록이 없습니다.' }));
    return body;
  }
  const list = el('div', { className: 'alert-list' });
  for (const record of records) {
    const tile = ctx.state.tiles[record.targetIndex];
    const faction = ctx.state.factions.find((f) => f.id === record.factionId);
    const line = el('div', { className: `alert-line ${record.won ? 'battle' : 'error'}` });
    line.dataset.result = record.won ? 'win' : 'loss';
    line.append(
      span(fmtClock(record.at), 'alert-time'),
      span(
        `${record.won ? '방어 성공' : '영지 상실'} — ${faction?.name ?? record.factionId} (${tile?.x ?? 0},${tile?.y ?? 0}) · 적 손실 ${record.attackerLosses}/${record.attackerTroops} · 아군 손실 ${record.defenderLosses}`,
        'alert-text',
      ),
    );
    list.append(line);
  }
  body.append(list);
  return body;
}

function helpBody(_ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body help' });
  body.append(
    el('p', { textContent: '· 영토를 누르면 그 칸 네 모서리에 흰 코너 브래킷이 깜빡이고, 정보 카드와 [진입 | 점령] 토글이 뜹니다. 내 영토면 [건설] 토글이 더 붙고, 유적 건설은 거기서 합니다. 드래그로 지도를 옮기고, 두 손가락(PC 는 휠)으로 확대합니다.' }),
    el('p', { textContent: '· [진입]은 본성이면 성벽 안 마당(아래 [건설] 팝업에서 건물을 고르면 건물마다 정해진 자리에 섬, 성문·탑을 누르면 성벽, 본청을 누르면 내성 업그레이드), 외부 영토면 체크 판(가운데 망루를 눌러 수비 부대 배치, [건설] 팝업에서 초소·목책·보급소·농장·벌목장·채석장 — 자원 건물 3종은 종류마다 5개까지)으로 화면을 바꿉니다. 아직 점령하지 않은 영지도 진입해 지키는 짐승·산적이나 적군을 정찰하고 그 자리에서 점령할 수 있습니다. 영토 레벨은 쉬움·입문·일반·어려움·지옥 5단계 × 세부 5단계(쉬움1 … 지옥5)입니다. 땅마다 무작위로 정해지며 입문·일반 땅이 가장 많고, 어려움·지옥 땅도 넉넉하며, 쉬움 땅이 가장 적습니다. 거점 주변 4칸은 쉬움이고, 멀어질수록 높은 단계 땅이 늘어납니다. 빈 땅은 짐승·산적이 지키고, 단계가 오를수록 수가 늘고 강해집니다. 지도 아래 [난이도] 버튼으로 단계 색을 켜고 끕니다. 좌상단 ◀ 로 필드에 돌아옵니다.' }),
    el('p', { textContent: '· 적 영지 [점령]은 출정입니다. 1칸 이동시간은 보병 58초·기병 49초·병기 78초이고, 행군 목록에서 남은 시간을 보며 배속(×1~×8)을 바꿉니다. 본성 ↔ 초소 구간은 초소 레벨에 따라 ×4~×6 빨라집니다.' }),
    el('p', { textContent: '· 무주지가 내 영지와 맞닿아 있으면 [점령]으로 차지합니다. 야수가 있으면 오토배틀을 먼저 치르고, 적 영지는 [점령]이 공격이 됩니다.' }),
    el('p', { textContent: '· 적 세력 땅은 [공격]으로 오토배틀을 치르고, 이기면 점령·보상을 받습니다. 결과 화면에서 턴·스킬 로그를 볼 수 있습니다.' }),
    el('p', { textContent: '· [내성]에서 건물을 건설·업그레이드하고, 병력을 모집해 부대에 배치합니다. 영웅을 빙의시키고 장비를 장착·제련하며 정책을 반포합니다.' }),
    el('p', { textContent: '· 아래 [시간 보내기]로 30분을 진행합니다. 건설·모집·정책 연구가 끝나면 자동으로 완료됩니다.' }),
    el('p', { textContent: `· 스펙 버전 ${specs.soldiers.specVersion} · 병종 ${specs.soldiers.soldiers.length}종 · 영웅 ${specs.heroes.heroes.length}명 · 장비 ${specs.equipment.equipment.length}종 · 정책 ${specs.policies.policies.length}종` }),
    el('p', { className: 'panel-note', textContent: '수치는 data/specs/*.json 이 유일한 원천입니다. 스킨을 바꿔도 규칙은 변하지 않습니다.' }),
  );
  return body;
}

function alertBody(ctx: PanelContext): HTMLElement {
  const body = el('div', { className: 'panel-body' });
  const list = el('div', { className: 'alert-list' });
  for (const entry of [...ctx.state.log].slice(-30).reverse()) {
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

const SEASON_TEXT: Record<string, string> = { spring: '봄', summer: '여름', autumn: '가을', winter: '겨울' };

/** 대전 판도: 다음 판정 시각, 승리 조건, 유적 순위표, 내 유적 목록. */
function victoryBody(ctx: PanelContext): HTMLElement {
  const state = ctx.state;
  const v = specs.victory;
  const body = el('div', { className: 'panel-body victory-panel' });
  const cal = stateCalendar(state);
  const result = state.victory.result;
  const head = el('div', { className: 'victory-head' });
  if (result) {
    head.append(
      span(result.outcome === 'victory' ? '대전 승리' : '대전 패배', `victory-outcome ${result.outcome}`),
      span(`${VICTORY_REASON_TEXT[result.reason]} · ${result.winnerName}`, 'victory-reason'),
    );
  } else {
    const m = nextMilestone(state);
    head.append(
      span(`${cal.year}년차 ${SEASON_TEXT[cal.season] ?? cal.season}`, 'victory-season'),
      span(`${m.label}까지 ${fmtDuration(m.minutesLeft)}`, 'victory-milestone'),
    );
  }
  body.append(head);

  const rules = el('ul', { className: 'victory-rules' });
  for (const text of [
    `유적 Lv.${v.ruins.winLevel}을 가장 먼저 달성`,
    `Lv.${v.ruins.tripleLevel} 이상 유적 ${v.ruins.tripleCount}곳 보유`,
    '겨울 진입 시 유적을 홀로 보유',
    '겨울이 끝나면 유적 레벨 순위로 결산',
    '모든 맹주 거점 함락(최후 혈전)',
  ]) {
    rules.append(el('li', { textContent: text }));
  }
  body.append(rules);

  const list = el('div', { className: 'rank-list victory-rank' });
  rankings(state).forEach((row, i) => {
    const me = row.factionId === state.playerId;
    const item = el('div', { className: `rank-row victory-row${me ? ' me' : ''}${row.eliminated ? ' out' : ''}` });
    item.dataset.faction = row.factionId;
    item.append(
      span(`${i + 1}`, 'rank-no'),
      span(me ? '나' : row.name, 'rank-name'),
      span(`Lv.${row.maxRuinLevel}`, 'rank-ruin'),
      span(`유적 ${row.ruins}`, 'rank-ruins'),
      span(row.eliminated ? '탈락' : `${row.territory}칸`, 'rank-territory'),
    );
    list.append(item);
  });
  body.append(list);

  const mine = ruinsOf(state, state.playerId);
  const ruinList = el('div', { className: 'victory-ruins' });
  if (mine.length === 0) {
    ruinList.append(el('p', { className: 'empty', textContent: '보유한 유적이 없습니다. 지도에서 유적 타일을 점령하세요.' }));
  }
  for (const ruin of mine) {
    const tile = state.tiles[ruin.index];
    const busy = ruin.buildEndsAt !== null && ruin.buildEndsAt !== undefined;
    ruinList.append(
      button(`유적 (${tile.x},${tile.y}) Lv.${ruin.level}${busy ? ' · 건설 중' : ''}`, () => ctx.focusTile(ruin.index), {
        class: 'victory-ruin',
        dataset: { tile: String(ruin.index) },
      }),
    );
  }
  body.append(ruinList);
  return body;
}

function emptyBody(_ctx: PanelContext, message: string): HTMLElement {
  return el('div', { className: 'panel-body empty', textContent: message });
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

// ── 영지(건물 정보·내정·장비·전용) ────────────────────────────────────────────

function capitalTile(ctx: PanelContext): number {
  return ctx.state.factions.find((f) => f.kind === 'player')?.capital ?? -1;
}

function buildingBody(ctx: PanelContext, tab: string): HTMLElement {
  const { skin, state } = ctx;
  const body = el('div', { className: 'panel-body' });

  if (tab === 'building') {
    const capitalIndex = capitalTile(ctx);
    const capital = capitalIndex >= 0 ? state.tiles[capitalIndex] : undefined;
    if (!capital) return emptyBody(ctx, '아직 거점이 없습니다. 시작 후보를 골라 거점을 세우세요.');
    const info = tileInfo(skin, state, capital.index);
    if (info) {
      for (const r of info.rows) body.append(row(r.label, r.value));
      body.append(row('좌표', info.coords));
    }
    body.append(sectionTitle(t(skin, 'capitalBuildings', '거점 건물'), `${t(skin, 'capitalLevelShort', '거점')} Lv.${buildingLevel(state, 'capital')}`));
    const list = el('div', { className: 'building-list' });
    for (const def of specs.map.buildings) {
      const level = buildingLevel(state, def.id);
      const building = state.buildings.find((b) => b.id === def.id);
      const line = el('div', { className: 'building-item' });
      line.append(
        span(buildingName(skin, def), 'building-name'),
        span(level > 0 ? `Lv.${level}` : t(skin, 'notBuilt', '미건설'), 'building-level'),
        span(
          building?.buildEndsAt ? durationText(Math.max(0, building.buildEndsAt - nowMinutes(state))) : def.effect,
          'building-effect',
        ),
      );
      list.append(line);
    }
    body.append(list);
    const check = canBuild(state, 'capital');
    body.append(
      actionRow(
        actButton(ctx, `${t(skin, 'upgrade', '업그레이드')} Lv.${check.targetLevel}`, 'build:capital', !check.ok, check.reason ?? ''),
        span(check.ok ? costText(skin, check.cost) : (check.reason ?? ''), 'action-hint'),
      ),
    );
    return body;
  }

  if (tab === 'interior') {
    const rates = hourlyProduction(state);
    body.append(sectionTitle(t(skin, 'interiorTab', '내정'), t(skin, 'productionAndStorage', '생산·저장')));
    for (const res of specs.map.resources.slice(0, 4)) {
      const amount = (state.resources as unknown as Record<string, number>)[res.id] ?? 0;
      const rate = (rates as unknown as Record<string, number>)[res.id] ?? 0;
      body.append(
        row(
          resourceName(skin, res.id, res.name),
          `${Math.round(amount)} / ${storageCapFor(state, res.id)}  (+${Math.round(rate)}${t(skin, 'perHour', '/h')})`,
        ),
      );
    }
    body.append(row(t(skin, 'army', '부대'), `${state.army.reduce((n, s) => n + s.count, 0)}${t(skin, 'unitsShort', '기')} · ${t(skin, 'reserve', '예비')} ${state.reserve.reduce((n, s) => n + s.count, 0)}${t(skin, 'unitsShort', '기')} (${t(skin, 'squadSlots', '부대')} ${state.army.length}/${armyCap(state)})`));
    body.append(row(t(skin, 'recruitQueue', '모집 대기열'), `${state.recruits.length}`));

    body.append(sectionTitle(t(skin, 'buildings', '건물'), `${activeBuilds(state).length}/${specs.management.build.slots}`));
    const list = el('div', { className: 'building-list' });
    for (const def of specs.map.buildings) {
      const check = canBuild(state, def.id);
      const level = buildingLevel(state, def.id);
      const building = state.buildings.find((b) => b.id === def.id);
      const item = el('div', { className: `building-item${check.ok ? '' : ' locked'}` });
      item.dataset.building = def.id;
      const status = building?.buildEndsAt
        ? `${t(skin, 'buildingNow', '건설 중')} ${durationText(Math.max(0, building.buildEndsAt - nowMinutes(state)))}`
        : level >= def.maxLevel
          ? t(skin, 'maxLevel', '최대 레벨')
          : check.reason ?? '';
      item.append(
        span(buildingName(skin, def), 'building-name'),
        span(level > 0 ? `Lv.${level}` : t(skin, 'notBuilt', '미건설'), 'building-level'),
        span(status, 'building-state'),
        span(def.effect, 'building-effect'),
      );
      const label = level > 0 ? `${t(skin, 'upgrade', '업그레이드')} → Lv.${level + 1}` : t(skin, 'build', '건설');
      const action = actButton(ctx, label, `build:${def.id}`, !check.ok, check.reason ?? '');
      item.append(actionRow(action, check.ok ? span(`${costText(skin, check.cost)} · ${durationText(check.minutes)}`, 'action-hint') : null));
      list.append(item);
    }
    body.append(list);

    // 정책은 거점 내정에서만 얻는다(연구소·정책 연구 없음): 반포한 정책 + 열린 칸의 후보 3개.
    const gov = governanceView(state);
    const unlocked = gov.slots.filter((slot) => slot.unlocked).length;
    body.append(sectionTitle(t(skin, 'policies', '정책'), `${gov.enacted.length}/${unlocked}`));
    const policyList = el('div', { className: 'policy-list' });
    for (const view of gov.enacted) {
      const def = policyDef(view.id);
      if (!def) continue;
      const item = el('div', { className: 'policy-item active' });
      item.dataset.policy = view.id;
      item.append(span(policyName(skin, def), 'policy-name'), span(view.text, 'policy-state'));
      policyList.append(item);
    }
    for (const view of gov.choices) {
      const def = policyDef(view.id);
      if (!def) continue;
      const item = el('div', { className: 'policy-item' });
      item.dataset.policy = view.id;
      item.append(span(policyName(skin, def), 'policy-name'), span(view.text, 'policy-state'));
      item.append(actionRow(actButton(ctx, t(skin, 'distribute', '반포'), `policy:${view.id}`, false, '')));
      policyList.append(item);
    }
    if (gov.choices.length === 0 && gov.nextUnlockLevel !== null) {
      policyList.append(el('p', { className: 'panel-note', textContent: `거점 Lv.${gov.nextUnlockLevel} 달성 시 새로운 정책 해제` }));
    }
    body.append(policyList);
    body.append(el('p', { className: 'panel-note', textContent: t(skin, 'policyNote', '반포한 정책은 생산·저장·건설·모집·전투 수치에 실제로 반영됩니다. 회색 정책은 싱글모드 범위 밖입니다.') }));
    return body;
  }

  if (tab === 'equipment') {
    const level = smithyLevel(state);
    body.append(row(t(skin, 'smithy', '대장간'), `Lv.${level}`));
    if (state.freebies.craft > 0) body.append(row(t(skin, 'freeCraft', '무료 제작·재제작권'), `${state.freebies.craft}`));
    const unlocked = new Set(unlockedPoolEffects(state));
    const pool = craftEffectPool(state);
    body.append(sectionTitle(t(skin, 'effectPool', '이번 대전 장비 효과'), `${unlocked.size}/${pool.length}`));
    const poolList = el('div', { className: 'effect-pool' });
    for (const id of pool) {
      const def = equipmentDef(id);
      if (!def) continue;
      const chip = el('div', { className: `effect-chip${unlocked.has(id) ? '' : ' locked'}` });
      chip.dataset.effect = id;
      chip.append(span(equipmentName(skin, def), 'effect-name'), span(def.effectText, 'effect-text'));
      poolList.append(chip);
    }
    body.append(poolList);
    body.append(el('p', { className: 'panel-note', textContent: t(skin, 'effectPoolNote', '일반 장비를 제작하면 위 효과 중 해금된 것에서 2가지가 무작위로 붙습니다. 재제작하면 효과와 능력치를 다시 굴립니다.') }));
    const craftable = craftableEquipment(state).filter((item) => item.kind !== 'exclusive');
    body.append(sectionTitle(t(skin, 'craftable', '제작 가능'), `${craftable.length}/${specs.equipment.equipment.length}`));
    const list = el('div', { className: 'equipment-list' });
    for (const item of craftable) {
      const check = canCraft(state, item.id);
      const line = el('div', { className: 'equipment-item' });
      line.dataset.item = item.id;
      line.append(
        span(equipmentName(skin, item), 'equipment-name'),
        span(isGrowthItem(item.id) ? t(skin, 'growthItem', '성장') : t(skin, 'general', '일반'), 'equipment-kind'),
        span(isGrowthItem(item.id) ? item.effectText : t(skin, 'poolEffects', '효과: 이번 대전 효과 중 2가지 무작위'), 'equipment-effect'),
      );
      line.append(actionRow(actButton(ctx, t(skin, 'craft', '제작'), `craft:${item.id}`, !check.ok, check.reason ?? ''), span(check.free ? t(skin, 'free', '무료') : costText(skin, check.cost), 'action-hint')));
      list.append(line);
    }
    body.append(list);

    body.append(sectionTitle(t(skin, 'ownedEquipment', '보유 장비'), `${state.equipment.length}`));
    const owned = el('div', { className: 'equipment-list' });
    for (const inst of state.equipment) {
      const def = equipmentDef(inst.itemId);
      if (!def) continue;
      const stats = equipmentStats(inst);
      const refineCheck = canRefine(state, inst.id);
      const recraftCheck = canRecraft(state, inst.id);
      const item = el('div', { className: 'equipment-item' });
      item.dataset.instance = inst.id;
      const effectNames = inst.effects.map((ref) => {
        const src = equipmentDef(ref.itemId);
        return src ? equipmentName(skin, src) : ref.itemId;
      });
      const squadLevel = state.army.find((s) => s.soldierId === inst.equippedSoldierId)?.level ?? 1;
      item.append(
        span(`${equipmentName(skin, def)} +${inst.refine}`, 'equipment-name'),
        span(`${t(skin, 'atk', '공격')} +${stats.atk} · ${t(skin, 'hp', '체력')} +${stats.hp}`, 'equipment-stat'),
        span(def.kind === 'general' && !isGrowthItem(def.id) ? `${t(skin, 'effects', '효과')}: ${effectNames.join(' · ') || '—'}` : '', 'equipment-effects'),
        span(equipmentEffectSummary(inst, squadLevel).join(' · '), 'equipment-effect-numbers'),
        span(inst.equippedSoldierId ? `${t(skin, 'equipped', '장착')}: ${soldierLabel(ctx, inst.equippedSoldierId)}` : t(skin, 'unequipped', '미장착'), 'equipment-state'),
      );
      const optionBox = exclusiveOptionsPanel(ctx, inst.id);
      if (optionBox) item.append(optionBox);
      const buttons: HTMLElement[] = [actButton(ctx, t(skin, 'refine', '제련'), `refine:${inst.id}`, !refineCheck.ok, refineCheck.reason ?? '')];
      if (state.resources.fixer > 0) {
        const fixerCheck = canRefineWithFixer(state, inst.id);
        buttons.push(actButton(ctx, `${t(skin, 'refine', '제련')} (${resourceName(skin, 'fixer', '고정기')})`, `refineFixer:${inst.id}`, !fixerCheck.ok, fixerCheck.reason ?? ''));
      }
      if (def.kind !== 'exclusive') {
        buttons.push(actButton(ctx, `${t(skin, 'recraft', '재제작')}${recraftCheck.free ? ` (${t(skin, 'free', '무료')})` : ''}`, `recraft:${inst.id}`, !recraftCheck.ok, recraftCheck.reason ?? ''));
      }
      for (const squad of state.army) {
        buttons.push(actButton(ctx, `${t(skin, 'equip', '장착')}: ${soldierLabel(ctx, squad.soldierId)}`, `equip:${inst.id}:${squad.soldierId}`));
      }
      item.append(actionRow(...buttons));
      owned.append(item);
    }
    if (state.equipment.length === 0) owned.append(el('p', { className: 'panel-note', textContent: t(skin, 'noEquipment', '아직 보유 장비가 없습니다. 대장간에서 제작하세요.') }));
    body.append(owned);
    return body;
  }

  // 전용 무기
  const exclusives = specs.equipment.equipment.filter((e) => e.kind === 'exclusive');
  body.append(row(t(skin, 'smithy', '대장간'), `Lv.${smithyLevel(state)}`));
  body.append(row(t(skin, 'exclusiveSlots', '전용 무기 제작'), `${exclusiveOwned(state)}/${exclusiveCraftLimit(state)}`));
  const list = el('div', { className: 'equipment-list' });
  for (const item of exclusives) {
    const check = canCraft(state, item.id);
    const line = el('div', { className: 'equipment-item' });
    line.append(
      span(equipmentName(skin, item), 'equipment-name'),
      span(item.forSoldierId ? soldierLabel(ctx, item.forSoldierId) : t(skin, 'boundUnknown', '담당 병종 미확인'), 'equipment-kind'),
      span(item.effectText, 'equipment-effect'),
    );
    line.append(actionRow(actButton(ctx, t(skin, 'craft', '제작'), `craft:${item.id}`, !check.ok, check.reason ?? ''), span(check.ok ? costText(skin, check.cost) : (check.reason ?? ''), 'action-hint')));
    list.append(line);
  }
  body.append(list);
  return body;
}

function soldierLabel(ctx: PanelContext, soldierId: string): string {
  const soldier = specs.soldiers.soldiers.find((s) => s.id === soldierId);
  return soldier ? soldierName(ctx.skin, soldier) : soldierId;
}

// ── 부대 편성 ────────────────────────────────────────────────────────────────

/** 병종 이름 앞에 2등신 도트 그림을 붙인다. 그림이 없으면 이름만 남는다. */
function unitHead(ctx: PanelContext, soldierId: string, nameNode: HTMLElement, className = 'unit-thumb'): HTMLElement {
  const thumb = unitThumb(soldierSpriteUrl(ctx.skin, soldierId), className, spriteScale(ctx.skin, soldierSpriteKey(soldierId)));
  return el('div', { className: 'unit-head' }, thumb ? [thumb, nameNode] : [nameNode]);
}

/** 영웅 그림 3종(장군·책사·여궁수) 중 담당 병종·스킬에 맞는 하나. */
function heroHead(
  ctx: PanelContext,
  hero: { boundSoldierId: string | null; skill?: { description?: string } | null },
  nameNode: HTMLElement,
): HTMLElement {
  const classId = specs.soldiers.soldiers.find((s) => s.id === hero.boundSoldierId)?.classId ?? '';
  const skillText = hero.skill?.description ?? '';
  const url = heroSpriteUrl(ctx.skin, classId, skillText);
  const portrait = unitThumb(url, 'hero-portrait', spriteScale(ctx.skin, heroSpriteKey(classId, skillText)));
  return el('div', { className: 'unit-head' }, portrait ? [portrait, nameNode] : [nameNode]);
}

function squadLine(ctx: PanelContext, squad: SquadUnit): HTMLElement {
  const { skin, state } = ctx;
  const soldier = specs.soldiers.soldiers.find((s) => s.id === squad.soldierId);
  const item = el('div', { className: 'army-item squad-card' });
  item.dataset.soldier = squad.soldierId;
  const hero = squad.heroId ? heroDef(squad.heroId) : null;
  const equipped = equipmentFor(state, squad.soldierId);
  const training = trainingOf(state, teamKey(squad));
  const art = unitThumb(soldierSpriteUrl(skin, squad.soldierId), 'squad-card-art', spriteScale(skin, soldierSpriteKey(squad.soldierId)));
  const top = el('div', { className: 'squad-card-top' });
  top.append(
    el('div', { className: 'squad-card-figure' }, art ? [art] : [span(soldier ? soldierName(skin, soldier).slice(0, 1) : '?', 'squad-card-glyph')]),
    el('div', { className: 'squad-card-info' }, [
      span(soldier ? soldierName(skin, soldier) : squad.soldierId, 'army-name'),
      el('div', { className: 'squad-card-meta' }, [
        span(training ? `Lv.${squad.level} → ${training.toLevel} (${Math.max(0, training.endsAt - state.clockMinutes)}분)` : `Lv.${squad.level}`, 'army-level'),
        span(`×${squad.count}/${squadCap(state)}`, 'army-count'),
      ]),
      span(soldier ? classLabel(skin, soldier.classId, soldier.className) : '', 'squad-card-class'),
    ]),
  );
  item.append(top);
  // 영웅·장비 슬롯을 한눈에(비어 있으면 빈 칸 표시)
  const slots = el('div', { className: 'squad-card-slots' });
  slots.append(
    span(hero ? `${t(skin, 'hero', '영웅')} · ${heroName(skin, hero)}` : `${t(skin, 'hero', '영웅')} · ${t(skin, 'emptySlot', '비어 있음')}`, `slot-chip army-hero${hero ? ' filled' : ''}`),
  );
  for (const [slot, label] of [
    ['general', t(skin, 'equipSlotGeneral', '무구')],
    ['exclusive_weapon', t(skin, 'equipSlotExclusive', '전용 무기')],
  ] as const) {
    const inst = equipped.find((e) => equipmentDef(e.itemId)?.slot === slot);
    const def = inst ? equipmentDef(inst.itemId) : null;
    slots.append(span(def && inst ? `${label} · ${equipmentName(skin, def)} +${inst.refine}` : `${label} · ${t(skin, 'emptySlot', '비어 있음')}`, `slot-chip army-equipment${inst ? ' filled' : ''}`));
  }
  item.append(slots);
  const train = canTrain(state, teamKey(squad));
  const scrollCheck = canTrainWithScroll(state, teamKey(squad));
  const promoteCheck = canPromote(state, teamKey(squad));
  item.append(
    actionRow(
      actButton(ctx, `${t(skin, 'recall', '회수')} ${Math.min(5, squad.count)}`, `recall:${teamKey(squad)}:${Math.min(5, squad.count)}`),
      actButton(ctx, `${t(skin, 'train', '훈련')} Lv.${squad.level + 1} · ${train.minutes}${t(skin, 'minutes', '분')}`, `train:${teamKey(squad)}`, !train.ok, train.reason ?? ''),
      // 두루마리 훈련: 항상 보이고, 모자라면 비활성(필요 수/보유 수 표시)
      actButton(
        ctx,
        `${resourceName(skin, 'scroll', '경험치 두루마리')} ${scrollCheck.cost.scroll ?? '-'}/${state.resources.scroll ?? 0}`,
        `trainScroll:${teamKey(squad)}`,
        !scrollCheck.ok,
        scrollCheck.reason ?? '',
      ),
      state.resources.levelUp > 0
        ? actButton(ctx, `${resourceName(skin, 'levelUp', '승급패')} ×${state.resources.levelUp}`, `promote:${teamKey(squad)}`, !promoteCheck.ok, promoteCheck.reason ?? '')
        : null,
      hero?.boundSoldierId === squad.soldierId && canEmbody(state, hero.id, teamKey(squad)).ok
        ? actButton(ctx, `${t(skin, 'embody', '빙의')} ${heroName(skin, hero)}`, `embody:${hero.id}:${teamKey(squad)}`)
        : null,
    ),
  );
  return item;
}

/** 빈 부대 슬롯 카드. */
function emptySquadCard(ctx: PanelContext, index: number): HTMLElement {
  const card = el('div', { className: 'squad-card empty' });
  card.dataset.slot = String(index);
  card.append(
    el('div', { className: 'squad-card-figure' }, [span('+', 'squad-card-glyph')]),
    span(`${t(ctx.skin, 'squadSlot', '부대')} ${index + 1} · ${t(ctx.skin, 'emptySlot', '비어 있음')}`, 'squad-card-empty-text'),
  );
  return card;
}

/** 병종 해제 3지선다 카드 하나. 카드 전체가 버튼(누르면 그 병종을 모집할 수 있게 연다). */
function draftCard(ctx: PanelContext, index: number, soldierId: string): HTMLElement {
  const { skin, state } = ctx;
  const soldier = specs.soldiers.soldiers.find((s) => s.id === soldierId);
  const check = canPickDraft(state, index);
  const action = `draft:pick:${index}`;
  const card = button('', () => ctx.act(action), {
    class: 'draft-card',
    dataset: { action, soldier: soldierId },
    ...(check.ok ? {} : { disabled: true, title: check.reason ?? '' }),
  });
  card.textContent = '';
  const art = unitThumb(soldierSpriteUrl(skin, soldierId), 'draft-card-art', spriteScale(skin, soldierSpriteKey(soldierId)));
  const name = soldier ? soldierName(skin, soldier) : soldierId;
  card.append(el('div', { className: 'draft-card-figure' }, art ? [art] : [span(name.slice(0, 1), 'squad-card-glyph')]));
  card.append(span(name, 'draft-card-name'));
  if (soldier) {
    card.append(span(classLabel(skin, soldier.classId, soldier.className), 'draft-card-class'));
    const tags = el('div', { className: 'draft-card-tags' });
    for (const tag of soldierRoleTags(soldier)) tags.append(span(tag, 'draft-tag'));
    card.append(tags);
    const stat = soldierCardStats(soldier);
    const stats = el('div', { className: 'draft-card-stats' });
    stats.append(
      span(`HP ${stat.hp}`, 'draft-stat'),
      span(`${t(skin, 'atkShort', '공격')} ${stat.atk}`, 'draft-stat'),
      span(`${t(skin, 'rangeShort', '사거리')} ${stat.range ?? '-'}`, 'draft-stat'),
      span(`${t(skin, 'moveShort', '이동')} ${stat.move ?? '-'}`, 'draft-stat'),
    );
    card.append(stats);
  }
  card.append(span(`${t(skin, 'draftUnlockLeft', '남은 해제')} ${check.picksLeft}`, 'draft-card-place'));
  if (!check.ok && check.reason) card.append(span(check.reason, 'draft-card-reason'));
  return card;
}

function draftSection(ctx: PanelContext, body: HTMLElement): void {
  const { skin, state } = ctx;
  const draft = ensureDraft(state);
  const pool = draftPool(state);
  const barracks = buildingDef('barracks');
  const barracksText = barracks ? buildingName(skin, barracks) : '군영';
  body.append(sectionTitle(t(skin, 'draftRecruit', '랜덤 모집'), `${barracksText} Lv.${buildingLevel(state, 'barracks')} · ${pool.length}${t(skin, 'kindsShort', '종')}`));
  const wrap = el('div', { className: 'draft' });
  wrap.dataset.round = String(draft.round);
  const cards = el('div', { className: 'draft-cards' });
  draft.choices.forEach((id, i) => cards.append(draftCard(ctx, i, id)));
  if (draft.choices.length === 0) cards.append(el('p', { className: 'panel-note', textContent: `${barracksText}${t(skin, 'draftNeedBarracks', '을(를) 건설하면 병종 후보가 나옵니다.')}` }));
  wrap.append(cards);
  const reroll = canRerollDraft(state);
  const total = DRAFT_RULES.freeRerolls;
  const label = reroll.free
    ? `${t(skin, 'draftFreeReroll', '무료 다시 뽑기')} (${reroll.freeLeft}/${total})`
    : `${t(skin, 'draftReroll', '다시 뽑기')} · ${costText(skin, reroll.cost)}`;
  const bar = el('div', { className: 'draft-bar' });
  const rerollBtn = actButton(ctx, label, 'draft:reroll', !reroll.ok, reroll.reason ?? '');
  rerollBtn.classList.add('draft-reroll');
  if (reroll.free) rerollBtn.classList.add('free');
  bar.append(rerollBtn);
  const next = nextDraftUnlock(state);
  if (next) {
    const names = next.soldierIds.map((id) => soldierLabel(ctx, id)).join('·');
    bar.append(span(`${barracksText} Lv.${next.level}: ${names}`, 'draft-next'));
  }
  wrap.append(bar);
  body.append(wrap);
}

function armyBody(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const body = el('div', { className: 'panel-body formation' });
  // 상단: 부대 슬롯 카드(병종 그림·레벨·수량·영웅·장비 슬롯)
  body.append(sectionTitle(t(skin, 'army', '부대'), `${state.army.length}/${armyCap(state)}`));
  if (state.army.length === 0) body.append(emptyBody(ctx, t(skin, 'noArmy', '출전 부대가 없습니다. 예비 병력을 배치하세요.')));
  const list = el('div', { className: 'army-list squad-slots' });
  for (const squad of state.army) list.append(squadLine(ctx, squad));
  for (let i = state.army.length; i < armyCap(state); i += 1) list.append(emptySquadCard(ctx, i));
  body.append(list);

  // 중앙: 3지선다 랜덤 모집 + 무료 다시 뽑기
  draftSection(ctx, body);

  body.append(sectionTitle(t(skin, 'reserve', '예비 병력'), `${state.reserve.reduce((n, s) => n + s.count, 0)}${t(skin, 'unitsShort', '기')}`));
  const reserve = el('div', { className: 'army-list' });
  for (const squad of state.reserve) {
    const item = el('div', { className: 'army-item reserve' });
    item.dataset.soldier = squad.soldierId;
    item.append(unitHead(ctx, squad.soldierId, span(soldierLabel(ctx, squad.soldierId), 'army-name')), span(`Lv.${squad.level}`, 'army-level'), span(`×${squad.count}`, 'army-count'));
    const n = deployRoom(state, squad.soldierId, squad.count);
    item.append(actionRow(actButton(ctx, `${t(skin, 'deploy', '배치')} ${Math.max(1, n)}`, `deploy:${squad.soldierId}:${Math.max(1, n)}`, n < 1, `팀 정원 ${squadCap(state)}명 · 팀 상한 ${armyCap(state)}팀`)));
    reserve.append(item);
  }
  if (state.reserve.length === 0) reserve.append(el('p', { className: 'panel-note', textContent: t(skin, 'noReserve', '예비 병력이 없습니다. 아래에서 모집하세요.') }));
  body.append(reserve);

  // 하단: 병종을 직접 골라 대기열로 모집(기존 방식)
  const direct = el('details', { className: 'recruit-direct' });
  direct.append(el('summary', { textContent: `${t(skin, 'recruit', '모집')} · ${t(skin, 'recruitDirect', '병종 직접 모집(대기열)')} · ${recruitTimeReductionPct(state).toFixed(0)}% ${t(skin, 'faster', '단축')}` }));
  const soldiers = specs.soldiers.soldiers;
  const groups = el('div', { className: 'recruit-list' });
  for (const soldier of soldiers) {
    const building = recruitBuildingFor(state, soldier.id);
    const check = canRecruit(state, soldier.id, 1);
    const item = el('div', { className: `recruit-item${building && building.level > 0 ? '' : ' locked'}` });
    item.dataset.recruit = soldier.id;
    const buildingNameText = building ? (buildingDef(building.id) ? buildingName(skin, buildingDef(building.id)!) : building.id) : '-';
    item.append(
      unitHead(ctx, soldier.id, span(soldierName(skin, soldier), 'recruit-name')),
      span(`${classLabel(skin, soldier.classId, soldier.className)} · ${buildingNameText} Lv.${building?.level ?? 0}`, 'recruit-class'),
      span(`${t(skin, 'maxLevelShort', '훈련 상한')} Lv.${soldierLevelCap(state, soldier.id)}`, 'recruit-cap'),
    );
    const count = 1;
    item.append(
      actionRow(
        actButton(ctx, `${t(skin, 'recruit', '모집')} ×${count}`, `recruit:${soldier.id}:${count}`, !check.ok, check.reason ?? ''),
        span(`${costText(skin, recruitCost(soldier.id, count))} · ${recruitMinutes(soldier.id)}${t(skin, 'minutesShort', '분')}`, 'action-hint'),
      ),
    );
    groups.append(item);
  }
  direct.append(groups);
  body.append(direct);
  body.append(el('p', { className: 'panel-note', textContent: t(skin, 'draftNote', '랜덤 모집 카드를 고르면 그 병종이 바로 부대에 충원되거나 빈 슬롯에 편성됩니다(부대가 가득하면 예비 병력). 모집할 때마다 다시 뽑기 1회가 무료입니다. 직접 모집한 병력은 예비 병력으로 들어오고, 배치하면 출전 부대가 됩니다. 부대는 시간당 식량을 소비합니다.') }));
  return body;
}

// ── 영웅 ────────────────────────────────────────────────────────────────────

function heroesBody(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const body = el('div', { className: 'panel-body' });
  body.append(sectionTitle(t(skin, 'heroes', '영웅'), `${state.heroes.length}/${heroSlots(state)}`));
  const list = el('div', { className: 'hero-list' });
  for (const own of state.heroes) {
    const hero = heroOf(state, own.id) ? heroDef(own.id) : null;
    if (!hero) continue;
    const item = el('div', { className: 'hero-item' });
    item.dataset.hero = hero.id;
    item.append(
      heroHead(ctx, hero, span(heroName(skin, hero), 'hero-name')),
      span(hero.boundSoldierId ? soldierLabel(ctx, hero.boundSoldierId) : t(skin, 'noSoldier', '병종 없음'), 'hero-bound'),
      span(hero.skill?.name ?? '—', 'hero-skill'),
      span(hero.skill?.description ?? '', 'hero-effect'),
      ...(heroSkillSummary(hero.id) ? [span(`적용 수치 · ${heroSkillSummary(hero.id)}`, 'hero-skill-numbers')] : []),
    );
    item.append(heroGradeBlock(ctx, own));
    const squad = state.army.find((s) => s.soldierId === hero.boundSoldierId);
    if (squad) {
      const check = canEmbody(state, hero.id, teamKey(squad));
      item.append(actionRow(actButton(ctx, `${t(skin, 'embody', '빙의')}: ${soldierLabel(ctx, squad.soldierId)}`, `embody:${hero.id}:${teamKey(squad)}`, !check.ok, check.reason ?? '')));
    } else {
      item.append(el('p', { className: 'panel-note', textContent: t(skin, 'needSquad', '빙의하려면 그 병종 부대가 출전 중이어야 합니다.') }));
    }
    list.append(item);
  }
  if (state.heroes.length === 0) list.append(el('p', { className: 'panel-note', textContent: t(skin, 'noHero', '보유 영웅이 없습니다. 아래에서 공봉하세요.') }));
  body.append(list);

  body.append(sectionTitle(t(skin, 'acquireHero', '영웅 공봉'), `${Object.keys(specs.management.hero.cost).map((k) => `${resourceName(skin, k, k)} ${specs.management.hero.cost[k]}`).join(' · ')}`));
  const candidates = availableHeroes(state).slice(0, 12);
  const pool = el('div', { className: 'hero-list' });
  for (const hero of candidates) {
    const item = el('div', { className: 'hero-item' });
    item.dataset.candidate = hero.id;
    item.append(
      heroHead(ctx, hero, span(heroName(skin, hero), 'hero-name')),
      span(hero.boundSoldierId ? soldierLabel(ctx, hero.boundSoldierId) : t(skin, 'noSoldier', '병종 없음'), 'hero-bound'),
      span(hero.skill?.name ?? '—', 'hero-skill'),
    );
    item.append(actionRow(actButton(ctx, t(skin, 'acquire', '공봉'), `hero:${hero.id}`)));
    pool.append(item);
  }
  if (candidates.length === 0) pool.append(el('p', { className: 'panel-note', textContent: t(skin, 'noCandidate', '공봉할 수 있는 영웅이 없습니다(보유 병종·영웅 전당 확인).') }));
  body.append(pool);
  body.append(el('p', { className: 'panel-note', textContent: t(skin, 'heroNote', '영웅은 영웅 전당 레벨만큼 보유하고, 빙의 병종이 일치해야 부대에 붙습니다. 영웅의 HP·공격력은 스펙 범위의 중간값으로 적용되고, 초상화 5·3·1급·운명에서 강화됩니다. 다시 그릴 때마다 재능이 바뀝니다.') }));
  return body;
}

/** 초상화 급수·재능 칸·다시 그리기(M4). */
function heroGradeBlock(ctx: PanelContext, own: GameState['heroes'][number]): HTMLElement {
  const { skin, state } = ctx;
  const block = el('div', { className: 'hero-grade' });
  block.dataset.grade = String(own.grade);
  const pity = redrawsToPity(own);
  block.append(
    span(`${t(skin, 'portrait', '초상화')} ${gradeName(own.grade)}`, 'hero-grade-name'),
    span(pity === null ? t(skin, 'gradeMax', '최고 급수') : `${t(skin, 'pity', '승급 보장까지')} ${pity}${t(skin, 'times', '회')}`, 'hero-grade-pity'),
  );
  const slots = talentSlots(own.grade);
  const tierLabel: Record<string, string> = {
    basic: t(skin, 'talentBasic', '초급'),
    intermediate: t(skin, 'talentIntermediate', '중급'),
    advanced: t(skin, 'talentAdvanced', '고급'),
  };
  const talents = el('div', { className: 'talent-list' });
  for (const view of talentViews(own)) {
    const line = el('div', { className: `talent-item ${view.tier}${view.active ? '' : ' inert'}` });
    line.dataset.talent = `${view.tier}:${view.index}`;
    line.append(
      span(tierLabel[view.tier], 'talent-tier'),
      span(view.text, 'talent-text'),
      span(view.maxStack > 1 ? `${view.stacks}/${view.maxStack}` : '', 'talent-stacks'),
    );
    if (!view.active && view.reason) line.title = view.reason;
    talents.append(line);
  }
  const open = slots.basic + slots.intermediate + slots.advanced;
  if (open === 0) {
    talents.append(el('p', { className: 'panel-note', textContent: t(skin, 'talentLocked', '재능은 초상화 6급부터 해금됩니다. 다시 그려서 승급하세요.') }));
  }
  block.append(talents);
  const check = canRedrawHero(state, own.id);
  block.append(
    actionRow(
      actButton(ctx, t(skin, 'redraw', '다시 그리기'), `redraw:${own.id}`, !check.ok, check.reason ?? ''),
      span(costText(skin, check.cost), 'action-hint'),
    ),
  );
  return block;
}

// ── 상점(=자원 현황) ─────────────────────────────────────────────────────────

function shopBody(ctx: PanelContext): HTMLElement {
  const state = ctx.state;
  const body = el('div', { className: 'panel-body' });
  const rates = hourlyProduction(state);
  for (const res of specs.map.resources) {
    const amount = (state.resources as unknown as Record<string, number>)[res.id];
    if (amount === undefined) continue;
    const rate = (rates as unknown as Record<string, number>)[res.id];
    const cap = storageCapFor(state, res.id);
    body.append(row(resourceName(ctx.skin, res.id, res.name), rate !== undefined ? `${Math.round(amount)} / ${cap}  (+${Math.round(rate)}/h)` : `${amount}`));
  }
  body.append(row(t(ctx.skin, 'territory', '영지'), `${territoryTileCount(state)}칸`));
  body.append(row(t(ctx.skin, 'army', '부대'), `${state.army.reduce((n, s) => n + s.count, 0)}기`));
  body.append(el('p', { className: 'panel-note', textContent: '상점·과금은 싱글모드에 없습니다. 자원 생산·저장 현황만 보여줍니다.' }));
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
  body.append(el('p', { className: 'panel-note', textContent: '목표는 실제 영지·자원지·건물·부대 수에서 계산됩니다.' }));
  return body;
}

// ── 패널 엔트리 ──────────────────────────────────────────────────────────────

export interface PanelResult {
  title: string;
  subtitle?: string;
  tabs: ModalTabModel[];
  activeTab: string;
  body: HTMLElement;
  cta?: ModalCtaModel;
  note?: string;
}

/** 패널 하나를 만든다. 스펙 원문 문장(재능·스킬·장비·정책 효과, 로그)의 원작 명칭은 스킨 명칭으로 바꿔 보여 준다. */
export function panelFor(id: PanelId, ctx: PanelContext, tab?: string): PanelResult {
  const result = buildPanel(id, ctx, tab);
  skinDom(ctx.skin, result.body);
  return result;
}

function buildPanel(id: PanelId, ctx: PanelContext, tab?: string): PanelResult {
  const skin = ctx.skin;
  switch (id) {
    case 'menu':
      return {
        title: t(skin, 'menu', '전체 메뉴'),
        subtitle: t(skin, 'settings', '설정'),
        tabs: [
          { id: 'settings', label: t(skin, 'settings', '설정') },
          { id: 'skins', label: '스킨' },
          ...(cheatAccess.open ? [{ id: 'cheats', label: t(skin, 'cheats', '치트') }] : []),
        ],
        activeTab: tab === 'skins' || (tab === 'cheats' && cheatAccess.open) ? tab : 'settings',
        body: tab === 'skins' ? skinBody(ctx) : tab === 'cheats' && cheatAccess.open ? cheatBody(ctx) : settingsBody(ctx),
      };
    case 'alliance': {
      const activeTab = tab ?? 'factions';
      return {
        title: t(skin, 'alliance', '연맹·세력'),
        subtitle: t(skin, 'warSub', 'AI 세력 병력·침공 경보·방어 기록'),
        tabs: [
          { id: 'factions', label: '세력 현황' },
          { id: 'threats', label: '침공 경보' },
          { id: 'defense', label: '방어 기록' },
        ],
        activeTab,
        body: activeTab === 'threats' ? threatsBody(ctx) : activeTab === 'defense' ? defenseBody(ctx) : allianceBody(ctx),
      };
    }
    case 'help':
      return { title: t(skin, 'help', '도움말'), tabs: [{ id: 'guide', label: '조작·규칙' }], activeTab: 'guide', body: helpBody(ctx) };
    case 'alert':
      return { title: t(skin, 'alert', '알림'), subtitle: t(skin, 'log', '로그·메시지'), tabs: [{ id: 'log', label: '로그' }], activeTab: 'log', body: alertBody(ctx) };
    case 'ranking':
    {
      const activeTab = tab === 'rank' ? 'rank' : 'victory';
      return {
        title: t(skin, 'ranking', '랭킹'),
        subtitle: activeTab === 'rank' ? t(skin, 'rankingTitle', '영지 순위') : '대전 판도',
        tabs: [
          { id: 'victory', label: '대전 판도' },
          { id: 'rank', label: '영지 순위' },
        ],
        activeTab,
        body: activeTab === 'rank' ? rankingBody(ctx) : victoryBody(ctx),
      };
    }
    case 'event':
      return { title: t(skin, 'event', '이벤트'), tabs: [{ id: 'event', label: '이벤트' }], activeTab: 'event', body: emptyBody(ctx, '진행 중인 이벤트가 없습니다. (싱글모드)') };
    case 'archive':
      return { title: t(skin, 'archive', '보관함'), tabs: [{ id: 'archive', label: '보관함' }], activeTab: 'archive', body: emptyBody(ctx, t(skin, 'emptyArchive', '보관함이 비어 있습니다')) };
    case 'heroes':
      return { title: t(skin, 'heroes', '영웅'), tabs: [{ id: 'gallery', label: '영웅·공봉' }], activeTab: 'gallery', body: heroesBody(ctx) };
    case 'shop':
      return { title: t(skin, 'shop', '상점'), subtitle: t(skin, 'interiorTab', '내정'), tabs: [{ id: 'economy', label: '자원 현황' }], activeTab: 'economy', body: shopBody(ctx) };
    case 'army':
      return { title: t(skin, 'armyEdit', '부대 편성'), tabs: [{ id: 'squads', label: '부대·모집' }], activeTab: 'squads', body: armyBody(ctx) };
    case 'quest':
      return { title: t(skin, 'questOpen', '두루마리 퀘스트'), tabs: [{ id: 'quests', label: t(skin, 'quest', '퀘스트') }], activeTab: 'quests', body: questBody(ctx) };
    case 'minimap':
      return { title: t(skin, 'minimap', '지도'), tabs: [{ id: 'map', label: '미니맵' }], activeTab: 'map', body: minimapBody(ctx) };
    case 'building':
    case 'interior': {
      const activeTab = tab && BUILDING_TABS.some((x) => x.id === tab) ? tab : id === 'interior' ? 'interior' : 'building';
      const check = canBuild(ctx.state, 'capital');
      const cta: ModalCtaModel =
        activeTab === 'building'
          ? { label: `${t(skin, 'upgrade', '업그레이드')} Lv.${check.targetLevel}`, disabled: !check.ok, reason: check.reason ?? '', action: 'build:capital' }
          : activeTab === 'equipment'
            ? { label: t(skin, 'craft', '제작'), disabled: true, reason: t(skin, 'pickItem', '목록에서 장비를 고르세요'), action: 'noop' }
            : activeTab === 'interior'
              ? { label: t(skin, 'recruit', '모집'), action: 'open-army' }
              : { label: t(skin, 'craft', '제작'), disabled: true, reason: t(skin, 'pickItem', '목록에서 장비를 고르세요'), action: 'noop' };
      if (activeTab === 'recruit') {
        return {
          title: t(skin, 'recruitTab', '병사 모집'),
          subtitle: t(skin, 'tabBuilding', '건물 정보'),
          tabs: BUILDING_TABS,
          activeTab,
          body: recruitTabBody(ctx),
        };
      }
      return {
        title: activeTab === 'building' ? t(skin, 'tabBuilding', '건물 정보') : t(skin, 'interiorMode', '내성'),
        subtitle: t(skin, 'tabBuilding', '건물 정보'),
        tabs: BUILDING_TABS,
        activeTab,
        body: buildingBody(ctx, activeTab),
        cta,
        note: `${t(skin, 'buildSlots', '건설')} ${activeBuilds(ctx.state).length}/${specs.management.build.slots}`,
      };
    }
    case 'troops':
      return troopsPanel(ctx, tab);
    default:
      return { title: '정보', tabs: [{ id: 'info', label: '정보' }], activeTab: 'info', body: emptyBody(ctx, '표시할 내용이 없습니다.') };
  }
}
