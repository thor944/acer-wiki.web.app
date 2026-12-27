import { specs } from '../spec';
import { button, el, span } from './dom';
import { monsterName, rewardLabels, soldierName, t, type Skin } from '../skins';
import { rewardText } from '../core/treasure';
import { unitThumb, unitSpriteScaleFor, unitSpriteUrlFor } from './sprites';
import type { BattleReport, BattleReportLine } from '../core/types';
import { buildReplayArena } from './battle-replay-view';

/** 전투 기록(텍스트 로그) 펼침 상태 — 전투를 바꿔도 마지막 선택을 따른다. */
let logOpenPref: boolean | null = null;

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
    const art = unitThumb(unitSpriteUrlFor(skin, squad.id), 'battle-unit-sprite', unitSpriteScaleFor(skin, squad.id));
    line.append(
      ...(art ? [art] : []),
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
  if (line.action === 'evade') {
    node.append(
      span(`${line.round}`, 'log-round'),
      span(t(skin, 'evade', '회피'), 'log-kind'),
      span(`${line.targetName} ← ${line.attackerName}`, 'log-text'),
    );
    return node;
  }
  if (line.action === 'stun') {
    node.append(
      span(`${line.round}`, 'log-round'),
      span(line.skill ? `${t(skin, 'skill', '스킬')} ${line.skill}` : t(skin, 'skill', '스킬'), 'log-kind'),
      span(`${line.targetName} ${t(skin, 'stunned', '기절')}`, 'log-text'),
    );
    return node;
  }
  if (line.action === 'debuff' && line.skill === '군기' && line.target.startsWith('banner:')) {
    node.append(
      span(`${line.round}`, 'log-round'),
      span(t(skin, 'warBanner', '군기'), 'log-kind'),
      span(`${line.attackerName} ${t(skin, 'bannerDropped', '군기 꽂힘')} (HP ${line.damage})`, 'log-text'),
    );
    return node;
  }
  if (line.action === 'debuff') {
    node.append(
      span(`${line.round}`, 'log-round'),
      span(line.skill ? `${t(skin, 'skill', '스킬')} ${line.skill}` : t(skin, 'skill', '스킬'), 'log-kind'),
      span(`${line.targetName} ${t(skin, 'debuffed', '약화')}`, 'log-text'),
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

/** 전투 보고 탭에서 열 때: 리플레이 첫 탭(전장·통계)과 처음부터 재생할지. */
export interface BattleViewOptions {
  replayTab?: 'field' | 'stats';
  restart?: boolean;
}

export function buildBattleOverlay(skin: Skin, report: BattleReport, handlers: BattleViewHandlers, options: BattleViewOptions = {}): HTMLElement {
  // defense = AI 침공 방어전(공격=AI, 수비=플레이어). 화면의 승패는 항상 플레이어 기준으로 보여준다.
  const playerWon = report.defense ? !report.won : report.won;
  const title = report.defense
    ? playerWon
      ? t(skin, 'defenseWon', '방어 성공')
      : t(skin, 'defenseLost', '방어 실패')
    : playerWon
      ? t(skin, 'battleWon', '승전')
      : t(skin, 'battleLost', '패전');
  const mySquads = report.defense ? report.defenderSquads : report.attackerSquads;
  const foeSquads = report.defense ? report.attackerSquads : report.defenderSquads;
  const mySurvivors = report.defense ? report.defenderSurvivors : report.attackerSurvivors;
  const myUnits = report.defense ? report.defenderUnits : report.attackerUnits;
  const myLosses = report.defense ? report.defenderLosses : report.attackerLosses;
  const foeLosses = report.defense ? report.attackerLosses : report.defenderLosses;
  const foeUnits = report.defense ? report.attackerUnits : report.defenderUnits;

  const overlay = el('div', { className: `battle-overlay ${playerWon ? 'won' : 'lost'}` });
  overlay.dataset.result = playerWon ? 'won' : 'lost';
  if (report.defense) overlay.dataset.defense = 'true';

  const head = el('header', { className: 'battle-head' }, [
    el('h2', { textContent: title }),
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
      span(`${mySurvivors}/${myUnits}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'losses', '손실'), 'stat-label'),
      span(`${myLosses}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(t(skin, 'enemyLosses', '적 손실'), 'stat-label'),
      span(`${foeLosses}/${foeUnits}`, 'stat-value'),
    ]),
    el('div', { className: 'battle-stat' }, [
      span(report.defense ? t(skin, 'myDefense', '내 방어') : t(skin, 'defense', '적 방어'), 'stat-label'),
      span(`${Math.round(report.defenderDefense * 100)}%`, 'stat-value'),
    ]),
  );

  const squads = el('div', { className: 'battle-squads' }, [
    squadCard(skin, report.defense ? t(skin, 'defender', '수비') : t(skin, 'attacker', '공격'), mySquads),
    squadCard(skin, report.defense ? t(skin, 'attacker', '공격') : t(skin, 'defender', '수비'), foeSquads),
  ]);

  const body = el('div', { className: 'battle-body' });
  const resultRows = el('div', { className: 'battle-result' });
  if (report.heroSkills && report.heroSkills.length > 0) {
    resultRows.append(
      el('p', { className: 'battle-hero-skills', textContent: `${t(skin, 'heroSkills', '영웅 스킬')}: ${report.heroSkills.join(' · ')}` }),
    );
  }
  if (report.captured) {
    resultRows.append(
      el('p', {
        className: 'battle-capture',
        textContent: report.defense ? t(skin, 'tileLost', '영지를 빼앗겼습니다.') : t(skin, 'capturedTile', '타일을 점령했습니다.'),
      }),
    );
  }
  if (report.capitalCaptured) {
    resultRows.append(el('p', { className: 'battle-capture', textContent: t(skin, 'capitalTaken', '적 거점을 함락해 그 세력의 영지 전체를 얻었습니다.') }));
  }
  if (report.rewards) {
    const hasAny = Object.values(report.rewards).some((v) => typeof v === 'number' && v !== 0);
    if (hasAny) resultRows.append(el('p', { className: 'battle-rewards', textContent: `${t(skin, 'rewards', '보상')}: ${rewardText(report.rewards, rewardLabels(skin))}` }));
  }
  if (report.chest) {
    const chest = el('p', { className: `battle-chest chest-${report.chest.grade}`, textContent: `${report.chest.name}: ${rewardText(report.chest.rewards, rewardLabels(skin))}` });
    chest.dataset.grade = report.chest.grade;
    resultRows.append(chest);
  }
  if (!playerWon) {
    resultRows.append(
      el('p', {
        className: 'battle-defeat',
        textContent: report.defense ? t(skin, 'retakeHint', '부대를 재정비한 뒤 영지를 되찾으세요.') : t(skin, 'retryHint', '부대를 재정비한 뒤 다시 시도하세요.'),
      }),
    );
  }

  const log = el('div', { className: 'battle-log' });
  const lines = report.lines.slice(-40);
  for (const line of lines) log.append(logLine(skin, line));
  if (report.lines.length === 0) log.append(el('p', { className: 'panel-note', textContent: t(skin, 'noLog', '전투 기록이 없습니다') }));

  // 리플레이 아레나(명단이 있는 리포트만) — 아래 텍스트 로그는 접기/펼치기 탭으로 남긴다.
  const replay = buildReplayArena(skin, report, (id, fallback) => unitDisplayName(skin, id, fallback), {
    onBack: () => handlers.close(),
    ...(options.replayTab ? { initialTab: options.replayTab } : {}),
    ...(options.restart ? { restart: true } : {}),
  });
  let logOpen = logOpenPref ?? !replay;
  const tabs = el('div', { className: 'battle-tabs' });
  const logToggle = button('', () => {
    logOpen = !logOpen;
    logOpenPref = logOpen;
    syncLog();
  }, { class: 'battle-tab', dataset: { action: 'toggle-battle-log' } });
  tabs.append(logToggle);
  const syncLog = () => {
    logToggle.textContent = `${logOpen ? '▾' : '▸'} ${t(skin, 'battleLog', '전투 기록')} (${report.lines.length})`;
    logToggle.setAttribute('aria-expanded', logOpen ? 'true' : 'false');
    log.hidden = !logOpen;
  };
  syncLog();
  const logTab = el('div', { className: 'battle-pane active' }, [resultRows, log]);
  body.append(...(replay ? [replay] : []), squads, tabs, logTab);

  const frame = el('div', { className: 'battle-frame' }, [head, close, summary, body]);
  overlay.append(frame);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) handlers.close();
  });
  return overlay;
}
