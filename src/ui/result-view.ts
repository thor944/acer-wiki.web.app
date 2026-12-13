import { button, el, span } from './dom';
import { icon } from './icons';
import { fmtDuration } from './model';
import { VICTORY_REASON_TEXT } from '../core/victory';
import type { MatchResult } from '../core/types';
import { t, type Skin } from '../skins';

/**
 * 대전 결과 화면(승리·패배).
 * 결과 사유·플레이어 순위·요약(영지·유적·맹주 거점·전투)·상위 순위표를 보여 주고,
 * `새 대전` 또는 `지도 보기`(결과를 닫고 마지막 지도를 둘러보기)를 고른다.
 */
export interface ResultHandlers {
  newGame(): void;
  close(): void;
}

export function buildResultOverlay(skin: Skin, result: MatchResult, playerId: string, handlers: ResultHandlers): HTMLElement {
  const win = result.outcome === 'victory';
  const overlay = el('div', { className: `result-overlay ${win ? 'victory' : 'defeat'}` });
  overlay.dataset.outcome = result.outcome;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', win ? '대전 승리' : '대전 패배');

  const card = el('div', { className: 'result-card' });
  const banner = el('div', { className: 'result-banner' }, [
    icon(win ? 'ranking' : 'flag', 'px-icon result-icon'),
    el('h2', { className: 'result-title', textContent: win ? t(skin, 'victoryTitle', '대전 승리') : t(skin, 'defeatTitle', '대전 패배') }),
  ]);
  const reason = el('p', {
    className: 'result-reason',
    textContent: win
      ? `${VICTORY_REASON_TEXT[result.reason]} · ${fmtDuration(result.at)} 경과`
      : `${result.winnerName} 승리 — ${VICTORY_REASON_TEXT[result.reason]} · ${fmtDuration(result.at)} 경과`,
  });
  reason.dataset.reason = result.reason;

  const s = result.summary;
  const stats = el('div', { className: 'result-stats' });
  const stat = (label: string, value: string, id: string) => {
    const node = el('div', { className: 'result-stat' }, [el('b', { textContent: value }), span(label, 'result-stat-label')]);
    node.dataset.stat = id;
    stats.append(node);
  };
  stat('최종 순위', `${result.playerRank}위`, 'rank');
  stat('영지', `${s.territory}칸`, 'territory');
  stat('유적', `${s.ruins}곳 · Lv.${s.maxRuinLevel}`, 'ruins');
  stat('맹주 거점', `${s.leadersDefeated}/${s.leadersTotal}`, 'leaders');
  stat('공격 승리', `${s.battlesWon}회`, 'battles');
  stat('방어 성공', `${s.defensesWon}회`, 'defenses');

  const table = el('div', { className: 'result-rankings' });
  table.append(
    el('div', { className: 'result-row head' }, [span('순위'), span('세력'), span('유적 Lv'), span('유적'), span('영지')]),
  );
  const top = result.rankings.slice(0, 8);
  const mineIndex = result.rankings.findIndex((r) => r.factionId === playerId);
  if (mineIndex >= top.length) top.push(result.rankings[mineIndex]);
  for (const row of top) {
    const rank = result.rankings.indexOf(row) + 1;
    const line = el('div', {
      className: `result-row${row.factionId === playerId ? ' me' : ''}${row.eliminated ? ' out' : ''}`,
    }, [
      span(String(rank), 'rank-no'),
      span(row.factionId === playerId ? '나' : row.name, 'rank-name'),
      span(String(row.maxRuinLevel)),
      span(String(row.ruins)),
      span(String(row.territory)),
    ]);
    line.dataset.faction = row.factionId;
    table.append(line);
  }

  const actions = el('div', { className: 'result-actions' }, [
    button(t(skin, 'newMatch', '새 대전'), () => handlers.newGame(), { class: 'result-btn primary', dataset: { action: 'result-new' } }),
    button(t(skin, 'viewMap', '지도 보기'), () => handlers.close(), { class: 'result-btn', dataset: { action: 'result-close' } }),
  ]);

  card.append(banner, reason, stats, table, actions);
  overlay.append(card);
  return overlay;
}
