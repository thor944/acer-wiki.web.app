import type { OfflineSummary } from '../core/offline';
import { fmtDuration } from '../core/march';
import { button, el } from './dom';

const RES_LABEL: Record<string, string> = { food: '식량', wood: '목재', stone: '석재', iron: '철' };

/** 복귀 요약 문장(화면·테스트 공용). */
export function offlineSummaryLines(s: OfflineSummary): string[] {
  const lines: string[] = [];
  lines.push(`비운 시간 ${fmtDuration(s.seconds)}${s.ended ? ' — 그 사이 대전이 끝났습니다' : ''}`);
  const res = s.resources
    .map((r) => {
      const diff = Math.round(r.after - r.before);
      return `${RES_LABEL[r.id] ?? r.id} ${diff >= 0 ? '+' : ''}${diff}${r.full ? '(가득)' : ''}`;
    })
    .join(' · ');
  if (res) lines.push(res);
  if (s.territoryAfter !== s.territoryBefore) lines.push(`영지 ${s.territoryBefore} → ${s.territoryAfter}칸`);
  if (s.heldMarches > 0) lines.push(`도착·교전 대기 행군 ${s.heldMarches}건 — 곧 교전합니다`);
  if (s.heldInvasions > 0) lines.push(`침공 ${s.heldInvasions}건이 다가옵니다 — 방어를 준비하세요`);
  return lines;
}

/** 복귀 요약 카드(화면 위 고정, 다시 그려도 남는다). */
export function buildOfflineSummary(s: OfflineSummary, onClose: () => void): HTMLElement {
  const box = el('section', { className: 'offline-summary' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', '자리를 비운 동안');
  box.append(el('h2', { textContent: '자리를 비운 동안' }));
  for (const line of offlineSummaryLines(s)) box.append(el('p', { textContent: line }));
  if (s.events.length > 0) {
    const list = el('ul', { className: 'offline-events' });
    for (const text of s.events) list.append(el('li', { textContent: text }));
    box.append(list);
    if (s.eventCount > s.events.length) box.append(el('p', { className: 'offline-more', textContent: `외 ${s.eventCount - s.events.length}건` }));
  }
  box.append(button('확인', onClose, { class: 'primary offline-close' }));
  return box;
}
