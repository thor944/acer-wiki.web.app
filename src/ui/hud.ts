import { button, el, span } from './dom';
import { hasIcon, icon, weatherIcon, type IconId } from './icons';
import type { HudModel, HudIconModel } from './model';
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
 * - 우하단: 퀘스트 한 줄 + 두루마리 퀘스트 버튼
 * 아이콘은 `icons.ts` 의 자체 픽셀 아트이며, 버튼 이름은 `.sr` 텍스트와 aria-label 로 남긴다.
 * - 좌하단: 세로 사각 버튼 3개(거점 점프·로그/메시지·내성 보기)
 * - 최하단(월드맵): 지도 · `건설중인 내역`(진행 수 배지, 누르면 드로어) · `행군`(진행 수·최단 남은 시간 배지, 누르면 드로어)
 * - 영지 안: 좌하단 `월드맵으로 돌아가기` + 최하단 영웅·상점·부대 편성(월드맵에서는 숨김)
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
    bar.title = `${res.label} ${res.amount} / ${res.cap}`;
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

  // ── 화면 모드별 하단 버튼
  // 월드맵: 좌하단(거점·로그·내성) + 우하단(지도·건설중인 내역·행군). 영웅·상점·부대 편성은 영지 안에서만.
  // 영지 안: 좌하단 `월드맵으로 돌아가기` 하나 + 우하단 영웅·상점·부대 편성.
  const left = el('div', { className: 'hud-left' });
  const right = el('div', { className: 'hud-right' });
  const sets = hudButtonSet(model.viewMode);
  for (const action of sets.left) left.append(hudButton(action, model, handlers));
  for (const action of sets.right) right.append(hudButton(action, model, handlers));

  if (model.viewMode === 'interior') {
    // 영지 화면은 장면이 무대를 다 덮으므로 HUD 는 하단 버튼만 남긴다.
    hud.classList.add('hud-interior');
    hud.append(left, right);
    return hud;
  }

  // ── 우하단: 퀘스트 한 줄 + 두루마리
  const questBlock = el('div', { className: 'quest-block' });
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
  questBlock.append(questBar);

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
  if (model.drawer === 'builds') hud.append(buildDrawer(model, handlers));
  return hud;
}

/** 화면 모드별 하단 버튼 동작 id(왼쪽 → 오른쪽 순서). 테스트와 HUD 가 같은 표를 쓴다. */
export function hudButtonSet(viewMode: HudModel['viewMode']): { left: string[]; right: string[] } {
  if (viewMode === 'interior') return { left: ['world-map'], right: ['open:heroes', 'open:shop', 'open:army'] };
  return { left: ['jump-capital', 'open:alert', 'toggle-view'], right: ['open:minimap', 'toggle:builds', 'toggle:march'] };
}

function countBadge(count: number, className = 'hud-count'): HTMLElement {
  const badge = span(String(count), className);
  if (count <= 0) badge.hidden = true;
  return badge;
}

function hudButton(action: string, model: HudModel, handlers: HudHandlers): HTMLButtonElement {
  const s = model.skin.strings;
  const go = (): void => handlers.action(action);
  switch (action) {
    case 'jump-capital':
      return pixelButton(s.jumpCapital ?? '내 거점', 'capital', go, { class: 'square-btn', dataset: { action } });
    case 'open:alert':
      return pixelButton(s.log ?? '로그·메시지', 'chat', go, { class: 'square-btn', dataset: { action } });
    case 'toggle-view':
      return pixelButton(s.interiorMode ?? '내성', 'interior', go, {
        class: 'square-btn mode-btn',
        dataset: { action, mode: model.viewMode },
        aria: { 'aria-label': '내성 보기' },
      });
    case 'world-map': {
      const label = s.worldMap ?? '월드맵';
      const btn = pixelButton(label, 'field', go, {
        class: 'square-btn world-back-btn',
        dataset: { action, mode: model.viewMode },
        aria: { 'aria-label': '월드맵으로 돌아가기' },
      });
      btn.prepend(span('◀', 'back-arrow'));
      return btn;
    }
    case 'open:heroes':
      return pixelButton(s.heroes ?? '영웅', 'heroes', go, { class: 'square-btn', dataset: { action } });
    case 'open:shop':
      return pixelButton(s.shop ?? '상점', 'shop', go, { class: 'square-btn', dataset: { action } });
    case 'open:army':
      return pixelButton(s.armyEdit ?? '부대 편성', 'army', go, { class: 'square-btn', dataset: { action } });
    case 'open:minimap':
      return pixelButton(s.minimap ?? '지도', 'minimap', go, { class: 'square-btn', dataset: { action } });
    case 'toggle:builds': {
      const label = s.buildQueue ?? '건설중인 내역';
      const open = model.drawer === 'builds';
      const btn = pixelButton(label, 'hammer', go, {
        class: `square-btn build-queue-btn${open ? ' open' : ''}`,
        dataset: { action, count: String(model.activeBuildCount) },
        aria: { 'aria-label': `${label} ${model.activeBuildCount}`, 'aria-expanded': open ? 'true' : 'false' },
      });
      btn.append(countBadge(model.activeBuildCount));
      return btn;
    }
    case 'toggle:march': {
      const label = s.marching ?? '행군';
      const open = model.drawer === 'march';
      const { count, nextLabel } = model.marches;
      const btn = pixelButton(label, 'march', go, {
        class: `square-btn march-btn${open ? ' open' : ''}`,
        dataset: { action, count: String(count) },
        aria: { 'aria-label': `${label} ${count}${nextLabel ? ` · ${nextLabel}` : ''}`, 'aria-expanded': open ? 'true' : 'false' },
      });
      const eta = span(nextLabel, 'march-btn-eta');
      if (!nextLabel) eta.hidden = true;
      btn.append(countBadge(count), eta);
      return btn;
    }
    default:
      return pixelButton(action, 'menu', go, { class: 'square-btn', dataset: { action } });
  }
}

/** 월드맵 `건설중인 내역` 드로어: 건설 슬롯과 남은 시간. 슬롯을 누르면 영지(내성)로 들어간다. */
function buildDrawer(model: HudModel, handlers: HudHandlers): HTMLElement {
  const skin = model.skin;
  const drawer = el('div', { className: 'hud-drawer build-drawer' });
  drawer.setAttribute('role', 'region');
  drawer.setAttribute('aria-label', skin.strings.buildQueue ?? '건설중인 내역');
  drawer.append(
    el('div', { className: 'drawer-head' }, [
      span(`${skin.strings.buildQueue ?? '건설중인 내역'} ${model.activeBuildCount}/${model.buildSlots.length}`, 'drawer-title'),
      button('✕', () => handlers.action('toggle:builds'), { class: 'drawer-close', aria: { 'aria-label': '닫기' }, dataset: { action: 'toggle:builds' } }),
    ]),
  );
  const slots = el('div', { className: 'build-slots' });
  for (const slot of model.buildSlots) {
    const node = button('', () => handlers.action('open:interior'), {
      class: `build-slot${slot.idle ? ' idle' : ''}`,
      title: `${skin.strings.buildSlots ?? '건설·제작'} · ${slot.label}`,
      dataset: { action: 'open:interior', slot: slot.id },
    });
    node.append(icon('hammer', 'px-icon slot-icon'), span(slot.label, 'slot-label'), span(slot.detail, 'slot-detail'));
    slots.append(node);
  }
  drawer.append(slots);
  return drawer;
}

