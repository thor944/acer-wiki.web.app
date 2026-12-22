import { fmtCountdown, territorySummary } from '../core/recruit-view';
import { t } from '../skins';
import { button, el, span } from './dom';
import { icon } from './icons';
import type { PanelContext } from './panels';

/**
 * `[모든 군대] | [영지] | [전투 보고]` 중 `영지` 탭 본문(《9만 에이커》 배치).
 *
 *   영지 수량 · 휴전 상태 안내
 *   토지 단계(1~5단계 = 영토 레벨 1~25, 단계마다 5레벨)별 보유 수량 표
 *   하단 바로가기 [메인 화면][식량][목재][석재]
 *
 * 바로가기는 `ctx.act('territory:<대상>')` 로 알린다(app.ts 가 본성 화면·월드맵 자원지로 연결).
 * 영지 점수(1단계 +2 … 5단계 +10)는 쓰는 자원(공훈)이 아니라 보유 토지로 정해지는 점수다.
 */
export const TERRITORY_SHORTCUTS = [
  { id: 'main', label: '메인 화면', icon: 'capital' },
  { id: 'food', label: '식량', icon: 'food' },
  { id: 'wood', label: '목재', icon: 'wood' },
  { id: 'stone', label: '석재', icon: 'stone' },
] as const;

export function territoryTabBody(ctx: PanelContext): HTMLElement {
  const { skin, state } = ctx;
  const sum = territorySummary(state);
  const body = el('div', { className: 'panel-body territory-tab' });

  const head = el('div', { className: 'tt-head' }, [
    el('div', { className: 'tt-count' }, [span(t(skin, 'territoryCount', '영지 수량'), 'tt-label'), span(String(sum.total), 'tt-value')]),
    el('div', { className: 'tt-count tt-score' }, [span(t(skin, 'territoryScore', '영지 점수'), 'tt-label'), span(String(sum.score), 'tt-value')]),
  ]);
  const b = sum.bonus;
  const bonusText = b.step > 0
    ? `${t(skin, 'chestBonus', '보물상자 보너스')} · ${t(skin, 'resources', '자원')} +${b.resourcePct}% · ${t(skin, 'highChest', '상급 확률')} +${b.highWeight}`
    : t(skin, 'chestBonusNone', '보물상자 보너스 없음');
  const bonus = el('div', { className: `tt-bonus${b.step > 0 ? ' active' : ''}` }, [span(bonusText, 'tt-bonus-text')]);
  if (b.nextMinScore !== null) bonus.append(span(`${t(skin, 'nextStep', '다음 단계')} ${b.nextMinScore}${t(skin, 'pointsShort', '점')}`, 'tt-bonus-next'));
  head.append(bonus);
  const truce = el('div', { className: `tt-truce${sum.protectedTiles > 0 || sum.truceFactions > 0 ? ' active' : ''}` });
  if (sum.protectedTiles > 0) {
    truce.append(span(`${t(skin, 'truceNow', '휴전 중')} · ${sum.protectedTiles}${t(skin, 'placesShort', '곳')} · ${fmtCountdown(sum.protectedSecondsLeft)}`, 'tt-truce-text'));
  } else {
    truce.append(span(t(skin, 'noTruce', '휴전 중인 영지가 없습니다. 영지가 함락되면 일정 시간 휴전(보호) 상태가 됩니다.'), 'tt-truce-text'));
  }
  if (sum.truceFactions > 0) truce.append(span(`${t(skin, 'truceFactions', '휴전 세력')} ${sum.truceFactions}`, 'tt-truce-factions'));
  head.append(truce);
  body.append(head);

  const table = el('table', { className: 'tt-table' });
  const thead = el('thead');
  thead.append(el('tr', {}, [el('th', { textContent: t(skin, 'landTier', '토지 단계') }), el('th', { textContent: t(skin, 'landLevels', '레벨') }), el('th', { textContent: t(skin, 'landCount', '수량') }), el('th', { textContent: t(skin, 'landPoints', '점수') })]));
  const tbody = el('tbody');
  for (const row of sum.tiers) {
    const tr = el('tr', { className: row.count > 0 ? 'owned' : '' });
    tr.dataset.tier = row.tierId;
    const name = el('td', { className: 'tt-tier' }, [span('', 'tt-dot'), span(`${row.tierIndex + 1}${t(skin, 'tierShort', '단계')} ${row.name}`)]);
    (name.firstChild as HTMLElement).style.background = row.color;
    tr.append(name, el('td', { className: 'tt-range', textContent: `Lv.${row.fromLevel}~${row.toLevel}` }), el('td', { className: 'tt-num', textContent: String(row.count) }), el('td', { className: 'tt-num tt-points', textContent: `+${row.pointsPerLand}` }));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  body.append(table);

  const bar = el('div', { className: 'tt-shortcuts' });
  for (const sc of TERRITORY_SHORTCUTS) {
    const action = `territory:${sc.id}`;
    const b = button('', () => ctx.act(action), { class: `tt-shortcut ${sc.id}`, dataset: { action } });
    b.append(icon(sc.icon, 'px-icon tt-shortcut-icon'), span(t(skin, `shortcut_${sc.id}`, sc.label)));
    bar.append(b);
  }
  body.append(bar);
  return body;
}
