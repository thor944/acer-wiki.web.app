import { button, el, span } from './dom';
import type { HudModel, HudIconModel } from './model';
import { SEASON_ORDER } from '../skins';
import type { SkinUiTheme } from '../skins';

/**
 * 메인 필드 HUD.
 *
 * 배치(원작 인터페이스)
 * - 좌상단: 자원 3종 진행바(현재량 + 시간당 생산) + 보조 재화 배지 3개 + 골드(`수량 +`)
 * - 그 아래: 날씨 아이콘 + 봄/여름/가을/겨울 4칸 계절 게이지
 * - 우상단: 세로 반투명 알약형 아이콘 바(전체 메뉴·연맹/세력·도움말·알림·랭킹) + 이벤트·보관함
 * - 우하단: 건설·제작 타이머 슬롯 2개 + 퀘스트 바 + 두루마리 퀘스트 버튼
 * - 좌하단: 세로 사각 버튼 3개(거점 점프·로그/메시지·내성↔필드)
 * - 최하단: 가로 사각 버튼 4개(영웅·상점/내정·지도·부대 편성)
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

function iconButton(icon: HudIconModel, handlers: HudHandlers, className: string): HTMLButtonElement {
  return button(icon.glyph, () => handlers.action(`open:${icon.id}`), {
    class: className,
    title: icon.label,
    aria: { 'aria-label': icon.label },
    dataset: { action: `open:${icon.id}`, label: icon.label },
  });
}

export function buildHud(model: HudModel, palette: SkinUiTheme, handlers: HudHandlers): HTMLElement {
  const skin = model.skin;
  const hud = el('div', { className: 'hud' });
  hud.setAttribute('style', paletteVars(palette));

  // ── 좌상단: 자원·배지·골드
  const resPanel = el('div', { className: 'res-panel' });
  const bars = el('div', { className: 'res-bars' });
  for (const res of model.resources) {
    const bar = el('div', { className: 'res-row' });
    bar.dataset.res = res.id;
    const fill = el('i');
    fill.style.width = `${Math.round(res.fraction * 100)}%`;
    bar.append(
      span(res.label, 'res-name'),
      el('div', { className: 'res-bar' }, [fill, span(String(res.amount), 'res-amount')]),
      span(`+${res.perHour}${skin.strings.perHour ?? '/h'}`, 'res-rate'),
    );
    bars.append(bar);
  }
  const badges = el('div', { className: 'badges' });
  for (const badge of model.badges) {
    const node = el('div', { className: 'badge' }, [span(badge.label, 'badge-label'), el('b', { textContent: badge.value })]);
    node.dataset.badge = badge.id;
    badges.append(node);
  }
  const gold = el('div', { className: 'gold-row' }, [
    span(model.gold.label, 'gold-label'),
    el('b', { className: 'gold-value', textContent: String(model.gold.amount) }),
    button('+', () => handlers.action('open:shop'), {
      class: 'gold-add',
      title: skin.strings.gold ?? '골드',
      aria: { 'aria-label': `골드 ${skin.strings.gold ?? ''}`.trim() },
      dataset: { action: 'open:shop' },
    }),
  ]);
  const clock = el('div', { className: 'clock-row' }, [
    span(skin.strings.time ?? '시각', 'clock-label'),
    el('b', { className: 'clock-value', textContent: model.clockLabel }),
  ]);
  resPanel.append(bars, badges, gold, clock);

  // ── 우상단: 세로 알약 아이콘 바 + 이벤트/보관함
  const topRight = el('div', { className: 'top-right' });
  const sideIcons = el('div', { className: 'side-icons' });
  for (const icon of model.sideIcons) sideIcons.append(iconButton(icon, handlers, 'pill-btn'));
  const eventIcons = el('div', { className: 'event-icons' });
  for (const icon of model.eventIcons) eventIcons.append(iconButton(icon, handlers, 'pill-btn small'));
  topRight.append(sideIcons, eventIcons);

  // ── 날씨·계절 바
  const weatherBar = el('div', { className: 'weather-bar' });
  weatherBar.dataset.weather = model.weather.id;
  weatherBar.dataset.enabled = model.weatherEnabled ? 'true' : 'false';
  const gauge = el('div', { className: 'season-gauge' });
  SEASON_ORDER.forEach((season, i) => {
    const cell = el('div', { className: 'season-cell' });
    cell.dataset.season = season;
    cell.dataset.active = season === model.season.id ? 'true' : 'false';
    const fill = el('i');
    fill.style.height = `${Math.round((model.gauge[i] ?? 0) * 100)}%`;
    cell.append(fill, span(skin.strings[`season.${season}`] ?? season, 'season-label'));
    gauge.append(cell);
  });
  weatherBar.append(
    span(model.weatherGlyph, 'weather-glyph'),
    el('div', { className: 'weather-text' }, [
      el('b', { textContent: `${model.seasonLabel} · ${model.weatherLabel}` }),
      span(`${model.changeText}`, 'weather-sub'),
    ]),
    gauge,
  );
  if (!model.weatherEnabled) weatherBar.append(span(skin.strings.off ?? 'off', 'weather-off'));

  // ── 우하단: 건설 슬롯 + 퀘스트 바 + 두루마리
  const questBlock = el('div', { className: 'quest-block' });
  const slots = el('div', { className: 'build-slots' });
  for (const slot of model.buildSlots) {
    const node = button('', () => handlers.action('open:interior'), {
      class: `build-slot${slot.idle ? ' idle' : ''}`,
      title: skin.strings.buildSlots ?? '건설·제작',
      dataset: { action: 'open:interior', slot: slot.id },
    });
    node.append(span(slot.label, 'slot-label'), span(slot.detail, 'slot-detail'));
    slots.append(node);
  }
  const questBar = el('div', { className: 'quest-bar' });
  for (const quest of model.quests) {
    const line = el('div', { className: `quest-line${quest.done ? ' done' : ''}` }, [span(quest.text)]);
    line.dataset.quest = quest.id;
    questBar.append(line);
  }
  questBar.append(
    button(skin.strings.questOpen ?? '두루마리 퀘스트', () => handlers.action('open:quest'), {
      class: 'scroll-quest',
      dataset: { action: 'open:quest' },
    }),
  );
  questBlock.append(slots, questBar);

  // ── 좌하단 3버튼 / 최하단 4버튼
  const left = el('div', { className: 'hud-left' });
  left.append(
    button(skin.strings.jumpCapital ?? '내 거점', () => handlers.action('jump-capital'), {
      class: 'square-btn',
      dataset: { action: 'jump-capital' },
      aria: { 'aria-label': skin.strings.jumpCapital ?? '' },
    }),
    button(skin.strings.log ?? '로그·메시지', () => handlers.action('open:alert'), {
      class: 'square-btn',
      dataset: { action: 'open:alert' },
      aria: { 'aria-label': skin.strings.log ?? '' },
    }),
    button(
      model.viewMode === 'field' ? (skin.strings.interiorMode ?? '내성') : (skin.strings.fieldMode ?? '필드'),
      () => handlers.action('toggle-view'),
      {
        class: 'square-btn mode-btn',
        dataset: { action: 'toggle-view', mode: model.viewMode },
        aria: { 'aria-label': model.viewMode === 'field' ? '내성 보기' : '필드 보기' },
      },
    ),
  );

  const right = el('div', { className: 'hud-right' });
  right.append(
    button(skin.strings.heroes ?? '영웅', () => handlers.action('open:heroes'), {
      class: 'square-btn',
      dataset: { action: 'open:heroes' },
    }),
    button(skin.strings.shop ?? '상점', () => handlers.action('open:shop'), {
      class: 'square-btn',
      dataset: { action: 'open:shop' },
    }),
    button(skin.strings.minimap ?? '지도', () => handlers.action('open:minimap'), {
      class: 'square-btn',
      dataset: { action: 'open:minimap' },
    }),
    button(skin.strings.armyEdit ?? '부대 편성', () => handlers.action('open:army'), {
      class: 'square-btn',
      dataset: { action: 'open:army' },
    }),
  );

  hud.append(resPanel, topRight, weatherBar);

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
