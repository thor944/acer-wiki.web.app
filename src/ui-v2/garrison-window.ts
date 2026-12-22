/**
 * v2 주둔 부대 창(외부 영토 안 화면). 하단 작은 팝업(queue-popups)과 같은 틀.
 *
 *   주둔 부대                       12/80
 *   장창병 Lv.3 ×6 · 장궁병 Lv.2 ×4
 *   ── 군영 대기 병력 ──
 *   장창병 Lv.1 (30)   도착 0:03:10   [20기 보내기]
 *   [본성으로 소환]  도착 0:02:40
 */
import { t, type Skin } from '../skins';
import { el, span } from '../ui/dom';
import type { GarrisonModel } from './holding-model';

export interface GarrisonHandlers {
  send(index: number, soldierId: string, count: number): void;
  recall(index: number): void;
  close(): void;
}

export function buildGarrisonWindow(skin: Skin, m: GarrisonModel, handlers: GarrisonHandlers): HTMLElement {
  const overlay = el('div', { className: 'v2-qp-overlay is-garrison' });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handlers.close();
  });
  const box = el('section', { className: 'v2-qp v2-qp-garrison' });
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', m.title);
  const total = `${m.count}/${m.cap}${m.incoming > 0 ? ` · ${t(skin, 'incoming', '오는 중')} ${m.incoming}` : ''}`;
  box.append(el('div', { className: 'v2-qp-head' }, [el('h3', { className: 'v2-qp-title', textContent: m.title }), span(total, 'v2-gr-total')]));

  box.append(
    m.stacks.length > 0
      ? el('p', { className: 'v2-gr-stacks', textContent: m.stacks.map((s) => `${s.name} Lv.${s.level} ×${s.count}`).join(' · ') })
      : el('p', { className: 'v2-qp-empty', textContent: t(skin, 'noGarrison', '주둔 병력이 없습니다. 군영에서 모집한 병력을 보내 지키게 하세요.') }),
  );

  box.append(el('h4', { className: 'v2-gr-sub', textContent: t(skin, 'reserveTroops', '군영 대기 병력') }));
  const list = el('div', { className: 'v2-qp-list' });
  for (const r of m.reserve) {
    const go = el('button', { className: 'v2-gr-send', type: 'button', textContent: `${r.send}${t(skin, 'troopUnit', '기')} ${t(skin, 'sendTroops', '보내기')}` });
    go.disabled = !r.ok;
    go.dataset.soldier = r.soldierId;
    go.addEventListener('click', () => handlers.send(m.index, r.soldierId, r.send));
    list.append(
      el('div', { className: 'v2-gr-row' }, [
        span(`${r.name} Lv.${r.level} (${r.have})`, 'v2-gr-name'),
        span(r.note, r.ok ? 'v2-qp-time' : 'v2-qp-time is-bad'),
        go,
      ]),
    );
  }
  if (m.reserve.length === 0) list.append(el('p', { className: 'v2-qp-empty', textContent: t(skin, 'noReserve', '보낼 대기 병력이 없습니다(군영에서 모집).') }));
  box.append(list);

  if (m.recall) {
    const back = el('button', { className: 'v2-gr-recall', type: 'button', textContent: t(skin, 'recallTroops', '본성으로 소환') });
    back.disabled = !m.recall.ok;
    back.addEventListener('click', () => handlers.recall(m.index));
    box.append(el('div', { className: 'v2-gr-row is-recall' }, [back, span(m.recall.note, m.recall.ok ? 'v2-qp-time' : 'v2-qp-time is-bad')]));
  }
  overlay.append(box);
  return overlay;
}
