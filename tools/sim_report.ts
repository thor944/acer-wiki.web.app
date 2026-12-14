/**
 * M5 밸런스 시뮬레이션 리포트.
 * 난이도 4종 × 시드 N개로 자동 플레이(대전 1년 = 계절 2일 × 4 = 8일)를 돌려 승·패·사유를 표로 남긴다.
 *   npm run sim:report            # docs/reports/balance-sim.md 갱신
 *   SEEDS=30 npm run sim:report   # 시드 수 변경
 */
import { writeFileSync } from 'node:fs';
import { autoplay, reportRow, SPEC_CALENDAR_HOURS, type AutoplayReport } from '../src/core/autoplay';
import { specs } from '../src/spec';
import { VICTORY_REASON_TEXT } from '../src/core/victory';

const seeds = Number(process.env.SEEDS ?? 12);
// 봇 행동 간격(게임 분). 대전이 8일이라 30분마다 한 번 판단한다.
const stepMinutes = Number(process.env.STEP ?? 30);
const out = process.env.OUT ?? 'docs/reports/balance-sim.md';
const rows: AutoplayReport[] = [];
const started = Date.now();
for (const d of specs.difficulty.difficulties) {
  for (let seed = 1; seed <= seeds; seed += 1) rows.push(autoplay({ difficultyId: d.id, seed, stepMinutes }).report);
}
const ms = Date.now() - started;

const lines: string[] = [];
lines.push('# M5 밸런스 시뮬레이션 리포트', '');
lines.push(`- 생성: \`npm run sim:report\` (tools/sim_report.ts) · 시드 ${seeds}개 × 난이도 ${specs.difficulty.difficulties.length}종 · 실행 ${(ms / 1000).toFixed(1)}초`);
lines.push(`- 세션: 게임 시간 ${SPEC_CALENDAR_HOURS}시간(대전 1년 = 계절 ${specs.victory.calendar.minutesPerSeason}분 × 4), 봇은 ${stepMinutes}분마다 판단`);
lines.push(`- 맵 ${specs.map.grid.mvpWidth}×${specs.map.grid.mvpHeight}, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충`);
lines.push('- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.', '');
lines.push('## 난이도별 요약', '');
lines.push('| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |', '|---|---|---|---|---|---|');
for (const d of specs.difficulty.difficulties) {
  const mine = rows.filter((r) => r.difficultyId === d.id);
  const win = mine.filter((r) => r.outcome === 'victory').length;
  const lose = mine.filter((r) => r.outcome === 'defeat').length;
  const reasons = new Map<string, number>();
  for (const r of mine) {
    const key = `${r.outcome === 'victory' ? '승' : '패'}·${r.reason ? VICTORY_REASON_TEXT[r.reason] : '진행 중'}`;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  const reasonText = [...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  lines.push(`| ${d.name} | ${mine[0]?.factions ? mine[0].factions - 1 : 0} | ${win} | ${lose} | ${Math.round((win / Math.max(1, mine.length)) * 100)}% | ${reasonText} |`);
}
const total = { win: rows.filter((r) => r.outcome === 'victory').length, lose: rows.filter((r) => r.outcome === 'defeat').length };
lines.push('', `**전체**: 승리 ${total.win} · 패배 ${total.lose} · 진행 중 ${rows.length - total.win - total.lose} — 승리와 패배가 모두 발생한다.`, '');
lines.push('## 전체 결과', '');
lines.push('| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) lines.push(reportRow(r));
lines.push('');
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`wrote ${out}: victory ${total.win}, defeat ${total.lose}, ${ms}ms`);
