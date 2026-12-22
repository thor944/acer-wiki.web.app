import { button, el, span } from './dom';
import { hasIcon, icon, weatherIcon, type IconId } from './icons';
import type { HudModel, HudIconModel } from './model';
import { badgeText, dockActions, type DockAction } from './hud-layout';
import { SEASON_ORDER } from '../skins';
import type { SkinUiTheme } from '../skins';

/**
 * 메인 필드 HUD.
 *
 * 배치(필드 화면)
 * - 좌상단 1열: 자원 3종(픽셀 아이콘 + 현재량 + `+시간당` + 저장 상한 진행선)
 * - 좌상단 2열: 엽전(`수량 +`) · 날씨 아이콘 + 계절 4칸(현재 계절 표식)
 * - 그 아래: 보조 재화 배지 3개(어두운 반투명 알약)
 * - 우상단: 어두운 세로 알약 아이콘 바(전체 메뉴·연맹/세력·도움말·알림·랭킹) + 이벤트·보관함
 * - 우하단: 건설·제작 타이머(망치 + 남은 시간) + 퀘스트 한 줄 + 두루마리 퀘스트 버튼
 * 아이콘은 `icons.ts` 의 자체 픽셀 아트이며, 버튼 이름은 `.sr` 텍스트와 aria-label 로 남긴다.
 * - 좌하단: 세로 사각 버튼(거점 점프·지도[월드맵만]·로그/메시지·내성↔필드)
 * - 우하단 독(화면 모드별, `hud-layout.ts`):
 *   월드맵 = `행군`(드로어 토글, 진행 중 행군 배지) · `건설중인 내역`(진행 중 건설 배지)
 *   영지 안 = `영웅` · `상점` · `부대 편성` (영지 화면 위에 떠 있다)
 * HUD 는 무대 위에 겹쳐 놓는 오버레이라 버튼만 입력을 받는다(CSS `.hud{pointer-events:none}`).
 */
export interface HudHandlers {
  action(id: string): void;
}

export function paletteVars(palette: SkinUiTheme): string {
  return [
    `--ui-paper:${palette.parchment}`,
    `--ui-paper-deep:${palette.parchmentDeep}`,
    `--ui-line:${palette.parchmentLine}`,
    `--ui-ink:${palette.ink}`,
    `--ui-ink-soft:${palette.inkSoft}`,
    `--ui-wood:${palette.wood}`,
    `--ui-wood-dark:${palette.woodDark}`,
    `--ui-wood-light:${palette.woodLight}`,
    `--ui-cta:${palette.cta}`,
    `--ui-cta-text:${palette.ctaText}`,
    `--ui-flag:${palette.flag}`,
    `--ui-flag-dark:${palette.flagDark}`,
    `--ui-olive:${palette.olive}`,
    `--ui-alert:${palette.alert}`,
    `--ui-shadow:${palette.shadow}`,
  ].join(';');
}

/** 아이콘 + 화면 낭독용 라벨(`.sr`) 버튼. textContent 는 라벨 그대로다. */
export function pixelButton(
  label: string,
  iconId: IconId,
  onClick: () => void,
  options: Parameters<typeof button>[2] = {},
): HTMLButtonElement {
  const btn = button('', onClick, { title: label, ...options });
  if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', label);
  btn.append(icon(iconId), span(label, 'sr'));
  return btn;
}

function iconButton(item: HudIconModel, handlers: HudHandlers, className: string): HTMLButtonElement {
  return pixelButton(item.label, hasIcon(item.id) ? item.id : 'menu', () => handlers.action(`open:${item.id}`), {
    class: className,
    dataset: { action: `open:${item.id}`, label: item.label, glyph: item.glyph },
  });
}

/** 독 버튼 하나: 아이콘 + (있으면) 개수 배지. */
function dockButton(model: HudModel, action: DockAction, handlers: HudHandlers): HTMLButtonElement {
  const strings = model.skin.strings;
  const spec: Record<DockAction, [string, IconId, number | null]> = {
    'toggle-march': [strings.marching ?? '행군', 'flag', model.marchCount],
    'open:troops': [strings.troops ?? '군대', 'army', model.chestCount ?? null],
    'open:interior': [strings.buildQueue ?? '건설중인 내역', 'hammer', model.buildCount],
    'open:heroes': [strings.heroes ?? '영웅', 'heroes', null],
    'open:shop': [strings.shop ?? '상점', 'shop', null],
    'open:army': [strings.armyEdit ?? '부대 편성', 'army', null],
  };
  const [label, iconId, count] = spec[action];
  const isMarch = action === 'toggle-march';
  const aria: Record<string, string> = {};
  if (count !== null) aria['aria-label'] = `${label} ${count}`;
  if (isMarch) {
    aria['aria-expanded'] = model.marchOpen ? 'true' : 'false';
    aria['aria-controls'] = 'march-drawer';
  }
  const btn = pixelButton(label, iconId, () => handlers.action(action), {
    class: `square-btn dock-btn${isMarch && model.marchOpen ? ' on' : ''}`,
    dataset: { action, dock: action },
    aria,
  });
  if (count !== null) {
    const text = badgeText(count);
    const badge = span(text, 'dock-badge');
    badge.setAttribute('aria-hidden', 'true');
    if (!text) badge.hidden = true;
    btn.append(badge);
  }
  if (isMarch) {
    // 가장 빨리 끝나는 행군의 남은 시간(1초마다 앱이 갱신)
    const eta = span(model.marchNext, 'dock-eta');
    eta.setAttribute('aria-hidden', 'true');
    if (!model.marchNext) eta.hidden = true;
    btn.append(eta);
  }
  return btn;
}

/** 우하단 독(`.hud-right`). 월드맵이면 `world-dock`, 영지 안이면 `castle-dock`. */
export function buildDock(model: HudModel, handlers: HudHandlers): HTMLElement {
  const dock = el('div', { className: `hud-right ${model.viewMode === 'field' ? 'world-dock' : 'castle-dock'}` });
  dock.dataset.mode = model.viewMode;
  for (const action of dockActions(model.viewMode, model.inCastle)) dock.append(dockButton(model, action, handlers));
  return dock;
}

const RES_ICON: Record<string, IconId> = { food: 'food', wood: 'wood', stone: 'stone' };

export function buildHud(model: HudModel, palette: SkinUiTheme, handlers: HudHandlers): HTMLElement {
  const skin = model.skin;
  const hud = el('div', { className: 'hud' });
  hud.setAttribute('style', paletteVars(palette));

  // ── 좌상단: 1열 자원 3종, 2열 골드·날씨, 그 아래 보조 재화 배지
  const resPanel = el('div', { className: 'res-panel' });
  const bars = el('div', { className: 'res-bars' });
  for (const res of model.resources) {
    const bar = el('div', { className: 'res-row' });
    bar.dataset.res = res.id;
    bar.title = `${res.label} ${res.amount} / ${res.cap} · 생산량 정보`;
    // 자원바를 누르면 `생산량 정보` 팝업(그 자원 탭)
    bar.dataset.action = `production:${res.id}`;
    bar.setAttribute('role', 'button');
    bar.tabIndex = 0;
    bar.addEventListener('click', () => handlers.action(`production:${res.id}`));
    bar.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') handlers.action(`production:${res.id}`);
    });
    const fill = el('i');
    fill.style.width = `${Math.round(res.fraction * 100)}%`;
    bar.append(
      icon(RES_ICON[res.id] ?? 'food', 'px-icon res-icon'),
      span(res.label, 'res-name sr'),
      el('div', { className: 'res-bar' }, [
        span(String(res.amount), 'res-amount'),
        span(`+${res.perHour}`, 'res-rate'),
        span(skin.strings.perHour ?? '/h', 'sr'),
        el('div', { className: 'res-track' }, [fill]),
      ]),
    );
    bars.append(bar);
  }

  const gold = el('div', { className: 'gold-row' }, [
    icon('coin', 'px-icon gold-icon'),
    span(model.gold.label, 'gold-label sr'),
    el('b', { className: 'gold-value', textContent: String(model.gold.amount) }),
    button('+', () => handlers.action('open:shop'), {
      class: 'gold-add',
      title: skin.strings.gold ?? '골드',
      aria: { 'aria-label': `골드 ${skin.strings.gold ?? ''}`.trim() },
      dataset: { action: 'open:shop' },
    }),
  ]);

  // 날씨 아이콘 + 계절 4칸(현재 계절에 표식)
  const weatherBar = el('div', { className: 'weather-bar' });
  weatherBar.dataset.weather = model.weather.id;
  weatherBar.dataset.enabled = model.weatherEnabled ? 'true' : 'false';
  weatherBar.title = `${model.seasonLabel} · ${model.weatherLabel} · ${model.changeText}`;
  const gauge = el('div', { className: 'season-gauge' });
  SEASON_ORDER.forEach((season, i) => {
    const cell = el('div', { className: 'season-cell' });
    cell.dataset.season = season;
    cell.dataset.active = season === model.season.id ? 'true' : 'false';
    const fill = el('i');
    fill.style.height = `${Math.round((model.gauge[i] ?? 0) * 100)}%`;
    cell.append(fill, span(skin.strings[`season.${season}`] ?? season, 'season-label sr'));
    gauge.append(cell);
  });
  const glyph = icon(weatherIcon(model.weather.id), 'px-icon weather-icon');
  glyph.classList.add('weather-glyph');
  weatherBar.append(
    glyph,
    el('div', { className: 'weather-text sr' }, [
      el('b', { textContent: `${model.seasonLabel} · ${model.weatherLabel}` }),
      span(`${model.changeText}`, 'weather-sub'),
    ]),
    gauge,
  );
  if (!model.weatherEnabled) weatherBar.append(span(skin.strings.off ?? 'off', 'weather-off'));

  const clock = el('div', { className: 'clock-row' }, [
    span(skin.strings.time ?? '시각', 'clock-label sr'),
    el('b', { className: 'clock-value', textContent: model.clockLabel }),
  ]);
  // M5: 대전 이정표(겨울 진입·결산까지 남은 시간)와 내 유적
  const match = button('', () => handlers.action('open:ranking'), {
    class: `match-status${model.match.ended ? ' ended' : ''}`,
    title: `${model.match.label}까지 ${model.match.timeLeft} · 유적 ${model.match.ruins}곳 (최고 Lv.${model.match.maxRuinLevel})`,
    dataset: { action: 'open:ranking', minutes: String(model.match.minutesLeft) },
  });
  match.append(
    icon('hourglass', 'px-icon match-icon'),
    span(model.match.ended ? '대전 종료' : `${model.match.label} ${model.match.timeLeft}`, 'match-text'),
    icon('ruin', 'px-icon match-icon'),
    span(`${model.match.ruins}·Lv.${model.match.maxRuinLevel}`, 'match-ruins'),
  );
  const sideCol = el('div', { className: 'res-side' }, [gold, weatherBar, clock, match]);

  const BADGE_ICON: Record<string, IconId> = { iron: 'iron', ingot: 'ingot', scroll: 'scroll', levelUp: 'levelUp', fixer: 'fixer' };
  const badges = el('div', { className: 'badges' });
  for (const badge of model.badges) {
    const node = el('div', { className: 'badge' }, [
      icon(BADGE_ICON[badge.id] ?? 'coin', 'px-icon badge-icon'),
      span(badge.label, 'badge-label sr'),
      el('b', { textContent: badge.value }),
    ]);
    node.dataset.badge = badge.id;
    node.title = badge.label;
    badges.append(node);
  }
  resPanel.append(bars, sideCol, badges);

  // ── 우상단: 어두운 세로 알약 아이콘 바 + 그 아래 이벤트/보관함
  const topRight = el('div', { className: 'top-right' });
  const sideIcons = el('div', { className: 'side-icons' });
  for (const item of model.sideIcons) sideIcons.append(iconButton(item, handlers, 'pill-btn'));
  const eventIcons = el('div', { className: 'event-icons' });
  for (const item of model.eventIcons) eventIcons.append(iconButton(item, handlers, 'pill-btn small'));
  topRight.append(sideIcons, eventIcons);

  // ── 우하단: 건설 타이머(아이콘 + 남은 시간) · 퀘스트 한 줄 + 두루마리
  const questBlock = el('div', { className: 'quest-block' });
  const slots = el('div', { className: 'build-slots' });
  for (const slot of model.buildSlots) {
    const node = button('', () => handlers.action('open:interior'), {
      class: `build-slot${slot.idle ? ' idle' : ''}`,
      title: `${skin.strings.buildSlots ?? '건설·제작'} · ${slot.label}`,
      dataset: { action: 'open:interior', slot: slot.id },
    });
    node.append(icon('hammer', 'px-icon slot-icon'), span(slot.label, 'slot-label sr'), span(slot.detail, 'slot-detail'));
    slots.append(node);
  }
  const questBar = el('div', { className: 'quest-bar' });
  const questLines = el('div', { className: 'quest-lines' });
  for (const quest of model.quests) {
    const line = el('div', { className: `quest-line${quest.done ? ' done' : ''}` }, [span(quest.text)]);
    line.dataset.quest = quest.id;
    questLines.append(line);
  }
  questBar.append(
    questLines,
    pixelButton(skin.strings.questOpen ?? '두루마리 퀘스트', 'scroll', () => handlers.action('open:quest'), {
      class: 'scroll-quest',
      dataset: { action: 'open:quest' },
    }),
  );
  questBlock.append(slots, questBar);

  // ── 좌하단 세로 버튼(거점 점프·[월드맵이면 지도]·로그·내성↔필드)
  const left = el('div', { className: 'hud-left' });
  const modeLabel = model.viewMode === 'field' ? (skin.strings.interiorMode ?? '내성') : (skin.strings.fieldMode ?? '필드');
  left.append(
    pixelButton(skin.strings.jumpCapital ?? '내 거점', 'capital', () => handlers.action('jump-capital'), {
      class: 'square-btn',
      dataset: { action: 'jump-capital' },
    }),
  );
  if (model.viewMode === 'field') {
    left.append(
      pixelButton(skin.strings.minimap ?? '지도', 'minimap', () => handlers.action('open:minimap'), {
        class: 'square-btn',
        dataset: { action: 'open:minimap' },
      }),
    );
  }
  left.append(
    pixelButton(skin.strings.log ?? '로그·메시지', 'chat', () => handlers.action('open:alert'), {
      class: 'square-btn',
      dataset: { action: 'open:alert' },
    }),
    pixelButton(modeLabel, model.viewMode === 'field' ? 'interior' : 'field', () => handlers.action('toggle-view'), {
      class: 'square-btn mode-btn',
      dataset: { action: 'toggle-view', mode: model.viewMode },
      aria: { 'aria-label': model.viewMode === 'field' ? '내성 보기' : '월드맵으로 돌아가기' },
    }),
  );

  // ── 우하단 독: 화면 모드별 버튼(hud-layout.ts)
  //    월드맵 = 행군(드로어 토글)·건설중인 내역 / 영지 안 = 영웅·상점·부대 편성
  const right = buildDock(model, handlers);

  hud.append(resPanel, topRight);

  // ── 상단 침공 경보(봉수대가 포착한 침공) — 누르면 세력·전황 패널
  if (model.invasion) {
    const alert = button('', () => handlers.action('open:alliance'), {
      class: 'invasion-alert',
      title: model.invasion.text,
      aria: { 'aria-label': model.invasion.text },
      dataset: { action: 'open:alliance', alert: 'invasion', count: String(model.invasion.count) },
    });
    alert.append(
      span('⚑', 'invasion-glyph'),
      span(model.invasion.text, 'invasion-text'),
      span(`${model.invasion.minutesLeft}${skin.strings.minutesShort ?? '분'}`, 'invasion-count'),
    );
    hud.append(alert);
  }

  hud.append(questBlock, left, right);
  return hud;
}
