/**
 * v2 전투 화면 — 전투를 모달이 아니라 지도 위 넓은 전장에서 바로 보여 준다(캡처 22.19.521 · 22.19.581 · 22.22.281).
 *
 *   ┌ 상단 HUD(자원·메뉴)는 그대로 보인다
 *   │ ░▒░▒░▒░▒░   ← 9×9 연노랑 체커 전장(화면 너비 가득)
 *   │ ▒░⛑▒░▒🚩▒      부대 그림·체력 막대는 기존 리플레이(battle-replay-view)를 그대로 쓴다
 *   │ ░▒░▒░🐗░▒
 *   │   [🛡 1 | 0:00:06 (1x) | 2 👥]   ← 남은 아군·전투 시간·배속·남은 적(누르면 배속 1→2→4)
 *   └ [◀]                               ← 건너뛰고 결과로
 *
 * 전투가 끝나면 `승리`/`패배` 띠와 생존·손실 카드를 띄우고, 아무 곳이나 누르면 닫는다.
 * 규칙·결과는 이미 계산된 BattleReport 를 재생할 뿐이다.
 */
import type { BattleReport } from '../core/types';
import { formatBattleClock } from '../core/battle-field';
import { t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import { icon } from '../ui/icons';
import { buildReplayArena, replayControllerOf, REPLAY_SPEEDS, type ReplayController } from '../ui/battle-replay-view';
import { unitDisplayName } from '../ui/battle-view';

export interface BattleScreenHandlers {
  close(): void;
  /** 전투 통계(기존 보고 창의 통계 탭) */
  stats(): void;
}

export interface BattleScoreModel {
  ally: number;
  foe: number;
  clock: string;
  speed: number;
  round: number;
}

/** 아래 알약: 남은 아군·적 병력, 흐른 시간, 배속. */
export function battleScore(ctl: Pick<ReplayController, 'timeline' | 'time' | 'speed' | 'round' | 'state'>): BattleScoreModel {
  const state = ctl.state();
  let ally = 0;
  let foe = 0;
  for (const g of ctl.timeline.groups) {
    const alive = state[g.key]?.alive ?? g.count;
    if (g.left) ally += alive;
    else foe += alive;
  }
  return { ally, foe, clock: formatBattleClock(ctl.time), speed: ctl.speed, round: ctl.round };
}

export interface BattleResultModel {
  won: boolean;
  title: string;
  lines: string[];
}

export function battleResultModel(skin: Skin, report: BattleReport): BattleResultModel {
  const won = report.defense ? !report.won : report.won;
  const mine = report.defense
    ? { alive: report.defenderSurvivors, all: report.defenderUnits, lost: report.defenderLosses }
    : { alive: report.attackerSurvivors, all: report.attackerUnits, lost: report.attackerLosses };
  const foe = report.defense ? { lost: report.attackerLosses, all: report.attackerUnits } : { lost: report.defenderLosses, all: report.defenderUnits };
  const title = report.defense
    ? won
      ? t(skin, 'v2DefenseWon', '방어 성공')
      : t(skin, 'v2DefenseLost', '방어 실패')
    : won
      ? t(skin, 'v2BattleWon', '승리')
      : t(skin, 'v2BattleLost', '패배');
  return {
    won,
    title,
    lines: [
      `${t(skin, 'survivors', '생존')} ${mine.alive}/${mine.all}`,
      `${t(skin, 'losses', '손실')} ${mine.lost}`,
      `${t(skin, 'enemyLosses', '적 손실')} ${foe.lost}/${foe.all}`,
    ],
  };
}

function scorePill(skin: Skin, ctl: ReplayController): HTMLButtonElement {
  const pill = el('button', { className: 'bs-score', type: 'button' });
  pill.dataset.action = 'battle-speed';
  pill.setAttribute('aria-label', t(skin, 'battleSpeed', '배속 바꾸기'));
  const ally = span('', 'bs-num');
  const clock = span('', 'bs-clock');
  const speed = span('', 'bs-speed');
  const foe = span('', 'bs-num');
  const round = span('', 'bs-round');
  pill.append(
    el('span', { className: 'bs-row' }, [icon('shield', 'v2-px'), ally, el('i', { className: 'bs-bar' }), clock, speed, el('i', { className: 'bs-bar' }), foe, icon('helmet', 'v2-px')]),
    round,
  );
  const paint = () => {
    const s = battleScore(ctl);
    ally.textContent = String(s.ally);
    foe.textContent = String(s.foe);
    clock.textContent = s.clock;
    speed.textContent = `(${s.speed}x)`;
    round.textContent = `${String(s.round).padStart(2, '0')}${t(skin, 'roundsShort', '합')}`;
  };
  paint();
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = REPLAY_SPEEDS.indexOf(ctl.speed as (typeof REPLAY_SPEEDS)[number]);
    ctl.setSpeed(REPLAY_SPEEDS[(i + 1) % REPLAY_SPEEDS.length]);
    paint();
  });
  (pill as HTMLButtonElement & { paint?: () => void }).paint = paint;
  return pill;
}

function resultCard(skin: Skin, m: BattleResultModel, h: BattleScreenHandlers): HTMLElement {
  const box = el('div', { className: `bs-result${m.won ? ' is-won' : ' is-lost'}` });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', m.title);
  box.addEventListener('click', () => h.close());
  const stats = el('button', { className: 'bs-stats', type: 'button' }, [span(t(skin, 'battleStats', '전투 통계'))]);
  stats.dataset.action = 'battle-stats';
  stats.addEventListener('click', (e) => {
    e.stopPropagation();
    h.stats();
  });
  box.append(
    el('div', { className: 'bs-ribbon' }, [span(m.title, 'bs-ribbon-text')]),
    el('div', { className: 'bs-card' }, m.lines.map((line) => span(line, 'bs-line'))),
    stats,
    span(t(skin, 'tapToContinue', '아무 곳이나 탭하여 계속하세요'), 'bs-hint'),
  );
  return box;
}

/** 리플레이 명단이 없는 옛 보고는 null(기존 보고 창을 쓴다). */
export function buildBattleScreen(skin: Skin, report: BattleReport, h: BattleScreenHandlers, options: { restart?: boolean } = {}): HTMLElement | null {
  const arena = buildReplayArena(skin, report, (id, fallback) => unitDisplayName(skin, id, fallback), { autoplay: true, ...(options.restart ? { restart: true } : {}) });
  if (!arena) return null;
  const ctl = replayControllerOf(arena);
  if (!ctl) return null;

  const layer = el('div', { className: 'v2-battle' });
  layer.dataset.result = report.won ? 'won' : 'lost';
  const field = el('div', { className: 'bs-field' }, [arena]);
  const pill = scorePill(skin, ctl) as HTMLButtonElement & { paint?: () => void };
  const back = el('button', { className: 'bs-back', type: 'button' }, [span('◀')]);
  back.dataset.action = 'battle-skip';
  back.setAttribute('aria-label', t(skin, 'skipToResult', '결과 바로 보기'));
  layer.append(field, pill, back);

  const result = battleResultModel(skin, report);
  let shown = false;
  const showResult = () => {
    if (shown) return;
    shown = true;
    pill.paint?.();
    layer.classList.add('is-done');
    layer.append(resultCard(skin, result, h));
  };
  back.addEventListener('click', (e) => {
    e.stopPropagation();
    ctl.skip();
    showResult();
  });
  if (ctl.finished) showResult();

  // 알약 숫자·시간을 따라 그리고, 끝나면 결과를 띄운다.
  const raf = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : null;
  if (raf) {
    let started = false;
    const tick = () => {
      if (!layer.isConnected && started) return;
      started = started || layer.isConnected;
      pill.paint?.();
      if (ctl.finished) {
        showResult();
        return;
      }
      raf(tick);
    };
    raf(tick);
  }
  return layer;
}
