import { specs } from '../spec';
import { button, el, span } from './dom';
import { monsterName, soldierName, t, type Skin } from '../skins';
import type { BattleReport, BattleReportLine } from '../core/types';

/**
 * 전장/결과 오버레이.
 * 출전 부대(영웅·장비 포함) → 결과 요약 → 턴/스킬 로그 → 점령·보상 순으로 보여준다.
 * 로그의 유닛 id(`long_spear#0-1`, `beast:멧돼지#3`)는 스킨 명칭으로 다시 해석한다.
 */
export interface BattleViewHandlers {
  close(): void;
}

export function unitDisplayName(skin: Skin, id: string, fallback: string): string {
  if (!id) return '';
  if (id.startsWith('beast:')) return monsterName(skin, id.slice(6).split('#')[0]);
  const soldierId = id.split('#')[0];
  const soldier = specs.soldiers.soldiers.find((s) => s.id === soldierId);
  return soldier ? soldierName(skin, soldier) : fallback;
}

function squadCard(skin: Skin, title: string, squads: BattleReport['attackerSquads']): HTMLElement {
  const card = el('div', { className: 'battle-squad' });
  card.append(el('h4', { textContent: title }));
  if (squads.length === 0) {
    card.append(el('p', { className: 'panel-note', textContent: t(skin, 'noUnits', '표시할 부대가 없습니다') }));
    return card;
  }
  for (const squad of squads) {
    const line = el('div', { className: 'battle-squad-row' });
    line.append(
      span(squad.name, 'battle-unit-name'),
      span(`Lv.${squad.level} ×${squad.count}`, 'battle-unit-count'),
      ...(squad.heroName ? [span(`${t(skin, 'hero', '영웅')}: ${squad.heroName}`, 'battle-unit-hero')] : []),
      ...(squad.equipmentNames.length > 0 ? [span(squad.equipmentNames.join(', '), 'battle-unit-equip')] : []),
    );
    card.append(line);
  }
  return card;
}

function logLine(skin: Skin, line: BattleReportLine): HTMLElement {
  const node = el('div', { className: `battle-log-line ${line.action}` });
  node.dataset.action = line.action;
  node.dataset.round = String(line.round);
  if (line.action === 'move') {
    node.append(span(`${line.round}`, 'log-round'), span(`${line.attackerName} ${t(skin, 'advance', '전진')}`, 'log-text'));
    return node;
  }
  if (line.action === 'heal') {
    node.append(
      span(`${line.round}`, 'log-round'),
      span(`${line.attackerName} ${t(skin, 'heal', '회복')} +${Math.abs(line.damage)}`, 'log-text'),
    );
    return node;
  }
  const text = `${line.attackerName} → ${line.targetName} ${line.damage}${line.killed ? ` ${t(skin, 'kill', '처치')}` : ''}`;
  node.append(
    span(`${line.round}`, 'log-round'),
    span(line.skill ? `${t(skin, 'skill', '스킬')} ${line.skill}` : t(skin, 'attack', '공격'), 'log-kind'),
    span(text, 'log-text'),
  );
  return node;
}

export function buildBattleOverlay(skin: Skin, report: BattleReport, handlers: BattleViewHandlers): HTMLElement {
  const overlay = el('div', { className: `battle-overlay ${report.won ? 'won' : 'lost'}` });
  overlay.dataset.result = report.won ? 'won' : 'lost';

  const head = el('header', { className: 'battle-head' }, [
    el('h2', { textContent: report.won ? t(skin, 'battleWon', '승전') : t(skin, 'battleLost', '패전') }),
    el('p', {
      className: 'battle-sub',
      textContent: `${report.attackerLabel} vs ${report.defenderLabel} · ${report.rounds}${t(skin, 'rounds', '합')}`,
    }),
  ]);
  const close = button('✕', () => handlers.close(), { class: 'battle-close', aria: { 'aria-label': '닫기' } });
  close.dataset.action = 'close-battle';

  const summary = el('div', { className: 'battle-summary' });
  summary.append(
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'survivors', '생존'), 'stat-label'),
      span(`${report.attackerSurvivors}/${report.attackerUnits}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'losses', '손실'), 'stat-label'),
      span(`${report.attackerLosses}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'enemyLosses', '적 손실'), 'stat-label'),
      span(`${report.defenderLosses}/${report.defenderUnits}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'defense', '적 방어'), 'stat-label'),
      span(`${Math.round(report.defenderDefense * 100)}%`, 'stat-value'),
    ]),
  );

  const squads = el('div', { className: 'battle-squads' }, [
    squadCard(skin, t(skin, 'attacker', '공격'), report.attackerSquads),
    squadCard(skin, t(skin, 'defender', '수비'), report.defenderSquads),
  ]);

  const body = el('div', { className: 'battle-body' });
  const resultRows = el('div', { className: 'battle-result' });
  if (report.captured) {
    resultRows.append(el('p', { className: 'battle-capture', textContent: t(skin, 'capturedTile', '타일을 점령했습니다.') }));
  }
  if (report.rewards) {
    const parts = Object.entries(report.rewards)
      .filter(([, v]) => typeof v === 'number' && v !== 0)
      .map(([k, v]) => `${k} +${v}`);
    if (parts.length > 0) resultRows.append(el('p', { className: 'battle-rewards', textContent: `${t(skin, 'rewards', '보상')}: ${parts.join(' · ')}` }));
  }
  if (!report.won) resultRows.append(el('p', { className: 'battle-defeat', textContent: t(skin, 'retryHint', '부대를 재정비한 뒤 다시 시도하세요.') }));

  const log = el('div', { className: 'battle-log' });
  const lines = report.lines.slice(-40);
  for (const line of lines) log.append(logLine(skin, line));
  if (report.lines.length === 0) log.append(el('p', { className: 'panel-note', textContent: t(skin, 'noLog', '전투 기록이 없습니다') }));

  const tabs = el('div', { className: 'battle-tabs' });
  const logTab = el('div', { className: 'battle-pane active' }, [resultRows, log]);
  body.append(squads, tabs, logTab);

  const frame = el('div', { className: 'battle-frame' }, [head, close, summary, body]);
  overlay.append(frame);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) handlers.close();
  });
  return overlay;
}
