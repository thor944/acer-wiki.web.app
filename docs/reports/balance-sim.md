# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 36.5초
- 세션: 게임 시간 8시간(대전 1년 = 계절 120분 × 4), 10분 단위로 진행
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 8 | 4 | 67% | 승·겨울 결산 8, 패·겨울 결산 3, 패·겨울 진입 시 유일한 유적 보유 1 |
| 보통 | 20 | 6 | 6 | 50% | 승·겨울 결산 6, 패·겨울 결산 6 |
| 어려움 | 26 | 1 | 11 | 8% | 패·겨울 결산 11, 승·겨울 결산 1 |
| 매우 어려움 | 32 | 0 | 12 | 0% | 패·겨울 결산 12 |

**전체**: 승리 15 · 패배 33 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 54 | 3 | 7 | 플레이어 |
| easy | 2 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 22 | 2 | 6 | 세력 13 |
| easy | 3 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 19 | 1 | 6 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 40 | 2 | 6 | 플레이어 |
| easy | 5 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 54 | 1 | 6 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 18 | 1 | 8 | 플레이어 |
| easy | 7 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 54 | 2 | 6 | 플레이어 |
| easy | 8 | 3 | 패배 | winterSoleHolder | 6:00 | 2/15 | 30 | 0 | 0 | 세력 12 |
| easy | 9 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 16 | 1 | 7 | 플레이어 |
| easy | 10 | 3 | 패배 | winterSettlement | 8:00 | 7/15 | 13 | 0 | 0 | 세력 13 |
| easy | 11 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 24 | 1 | 6 | 세력 14 |
| easy | 12 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 22 | 2 | 6 | 플레이어 |
| normal | 1 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 37 | 2 | 6 | 플레이어 |
| normal | 2 | 3 | 패배 | winterSettlement | 8:00 | 2/21 | 44 | 1 | 6 | 세력 19 |
| normal | 3 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 19 | 1 | 6 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 44 | 2 | 6 | 플레이어 |
| normal | 5 | 3 | 패배 | winterSettlement | 8:00 | 2/21 | 44 | 1 | 6 | 세력 18 |
| normal | 6 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 17 | 1 | 8 | 플레이어 |
| normal | 7 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 44 | 2 | 6 | 플레이어 |
| normal | 8 | 3 | 패배 | winterSettlement | 8:00 | 3/21 | 44 | 1 | 6 | 세력 20 |
| normal | 9 | 3 | 패배 | winterSettlement | 8:00 | 3/21 | 11 | 1 | 6 | 세력 17 |
| normal | 10 | 3 | 패배 | winterSettlement | 8:00 | 6/21 | 26 | 0 | 0 | 세력 13 |
| normal | 11 | 3 | 패배 | winterSettlement | 8:00 | 3/21 | 24 | 1 | 6 | 세력 14 |
| normal | 12 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 27 | 1 | 5 | 플레이어 |
| hard | 1 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 28 | 2 | 6 | 세력 15 |
| hard | 2 | 3 | 패배 | winterSettlement | 8:00 | 4/27 | 34 | 4 | 6 | 세력 19 |
| hard | 3 | 3 | 패배 | winterSettlement | 8:00 | 5/27 | 29 | 0 | 0 | 세력 24 |
| hard | 4 | 3 | 패배 | winterSettlement | 8:00 | 5/27 | 31 | 0 | 0 | 세력 26 |
| hard | 5 | 3 | 패배 | winterSettlement | 8:00 | 8/27 | 19 | 0 | 0 | 세력 26 |
| hard | 6 | 3 | 패배 | winterSettlement | 8:00 | 3/27 | 34 | 1 | 6 | 세력 26 |
| hard | 7 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 34 | 1 | 6 | 세력 15 |
| hard | 8 | 3 | 패배 | winterSettlement | 8:00 | 3/27 | 34 | 1 | 6 | 세력 24 |
| hard | 9 | 3 | 패배 | winterSettlement | 8:00 | 5/27 | 25 | 1 | 5 | 세력 23 |
| hard | 10 | 3 | 패배 | winterSettlement | 8:00 | 5/27 | 34 | 0 | 0 | 세력 24 |
| hard | 11 | 3 | 승리 | winterSettlement | 8:00 | 1/27 | 24 | 1 | 6 | 플레이어 |
| hard | 12 | 3 | 패배 | winterSettlement | 8:00 | 4/27 | 27 | 1 | 5 | 세력 24 |
| brutal | 1 | 3 | 패배 | winterSettlement | 8:00 | 5/33 | 22 | 1 | 4 | 세력 29 |
| brutal | 2 | 3 | 패배 | winterSettlement | 8:00 | 5/33 | 24 | 3 | 6 | 세력 29 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8:00 | 10/33 | 23 | 0 | 0 | 세력 32 |
| brutal | 4 | 3 | 패배 | winterSettlement | 8:00 | 9/33 | 24 | 0 | 0 | 세력 32 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8:00 | 10/33 | 19 | 0 | 0 | 세력 18 |
| brutal | 6 | 3 | 패배 | winterSettlement | 8:00 | 2/33 | 24 | 1 | 6 | 세력 30 |
| brutal | 7 | 3 | 패배 | winterSettlement | 8:00 | 3/33 | 24 | 1 | 6 | 세력 28 |
| brutal | 8 | 3 | 패배 | winterSettlement | 8:00 | 2/33 | 24 | 1 | 7 | 세력 19 |
| brutal | 9 | 3 | 패배 | winterSettlement | 8:00 | 5/33 | 24 | 1 | 6 | 세력 28 |
| brutal | 10 | 3 | 패배 | winterSettlement | 8:00 | 9/33 | 24 | 0 | 0 | 세력 29 |
| brutal | 11 | 3 | 패배 | winterSettlement | 8:00 | 3/33 | 24 | 2 | 6 | 세력 30 |
| brutal | 12 | 3 | 패배 | winterSettlement | 8:00 | 10/33 | 24 | 0 | 0 | 세력 32 |

