# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 3.4초
- 세션: 게임 시간 8시간(대전 1년 = 계절 120분 × 4), 10분 단위로 진행
- 맵 96×96, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 8 | 4 | 67% | 승·겨울 결산 8, 패·겨울 결산 4 |
| 보통 | 20 | 6 | 6 | 50% | 패·겨울 결산 5, 승·겨울 결산 4, 승·겨울 진입 시 유일한 유적 보유 2, 패·거점 함락 1 |
| 어려움 | 26 | 2 | 10 | 17% | 패·겨울 결산 9, 승·겨울 결산 2, 패·거점 함락 1 |
| 매우 어려움 | 32 | 0 | 12 | 0% | 패·겨울 결산 12 |

**전체**: 승리 16 · 패배 32 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 59 | 6 | 12 | 플레이어 |
| easy | 2 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 51 | 3 | 6 | 세력 13 |
| easy | 3 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 51 | 8 | 7 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 56 | 7 | 6 | 플레이어 |
| easy | 5 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 51 | 5 | 6 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 51 | 4 | 6 | 플레이어 |
| easy | 7 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 57 | 4 | 6 | 플레이어 |
| easy | 8 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 21 | 3 | 6 | 플레이어 |
| easy | 9 | 3 | 승리 | winterSettlement | 8:00 | 1/15 | 51 | 5 | 6 | 플레이어 |
| easy | 10 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 21 | 1 | 6 | 세력 14 |
| easy | 11 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 24 | 4 | 6 | 세력 13 |
| easy | 12 | 3 | 패배 | winterSettlement | 8:00 | 2/15 | 23 | 2 | 5 | 세력 14 |
| normal | 1 | 3 | 패배 | capitalLost | 7:20 | 2/21 | 40 | 4 | 12 | 세력 6 |
| normal | 2 | 3 | 승리 | winterSoleHolder | 6:00 | 1/21 | 41 | 3 | 6 | 플레이어 |
| normal | 3 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 47 | 3 | 7 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 51 | 3 | 5 | 플레이어 |
| normal | 5 | 3 | 패배 | winterSettlement | 8:00 | 2/21 | 22 | 1 | 4 | 세력 5 |
| normal | 6 | 3 | 패배 | winterSettlement | 8:00 | 2/21 | 41 | 4 | 6 | 세력 20 |
| normal | 7 | 3 | 패배 | winterSettlement | 8:00 | 3/21 | 40 | 4 | 6 | 세력 20 |
| normal | 8 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 46 | 2 | 6 | 플레이어 |
| normal | 9 | 3 | 승리 | winterSettlement | 8:00 | 1/21 | 41 | 4 | 6 | 플레이어 |
| normal | 10 | 3 | 승리 | winterSoleHolder | 6:00 | 1/21 | 43 | 5 | 6 | 플레이어 |
| normal | 11 | 3 | 패배 | winterSettlement | 8:00 | 2/21 | 50 | 2 | 7 | 세력 15 |
| normal | 12 | 3 | 패배 | winterSettlement | 8:00 | 3/21 | 23 | 2 | 5 | 세력 20 |
| hard | 1 | 3 | 패배 | capitalLost | 7:20 | 2/27 | 30 | 2 | 12 | 세력 6 |
| hard | 2 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 22 | 2 | 5 | 세력 22 |
| hard | 3 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 31 | 3 | 10 | 세력 23 |
| hard | 4 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 31 | 2 | 7 | 세력 21 |
| hard | 5 | 3 | 패배 | winterSettlement | 8:00 | 6/27 | 28 | 1 | 4 | 세력 25 |
| hard | 6 | 3 | 승리 | winterSettlement | 8:00 | 1/27 | 31 | 3 | 6 | 플레이어 |
| hard | 7 | 3 | 패배 | winterSettlement | 8:00 | 5/27 | 31 | 4 | 6 | 세력 26 |
| hard | 8 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 36 | 2 | 6 | 세력 22 |
| hard | 9 | 3 | 승리 | winterSettlement | 8:00 | 1/27 | 31 | 2 | 6 | 플레이어 |
| hard | 10 | 3 | 패배 | winterSettlement | 8:00 | 2/27 | 37 | 4 | 6 | 세력 23 |
| hard | 11 | 3 | 패배 | winterSettlement | 8:00 | 4/27 | 40 | 2 | 7 | 세력 22 |
| hard | 12 | 3 | 패배 | winterSettlement | 8:00 | 4/27 | 23 | 2 | 5 | 세력 26 |
| brutal | 1 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 21 | 3 | 6 | 세력 20 |
| brutal | 2 | 3 | 패배 | winterSettlement | 8:00 | 2/33 | 21 | 1 | 7 | 세력 22 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8:00 | 2/33 | 28 | 1 | 6 | 세력 23 |
| brutal | 4 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 21 | 2 | 7 | 세력 31 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8:00 | 6/33 | 27 | 1 | 4 | 세력 31 |
| brutal | 6 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 21 | 2 | 6 | 세력 32 |
| brutal | 7 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 21 | 3 | 6 | 세력 18 |
| brutal | 8 | 3 | 패배 | winterSettlement | 8:00 | 3/33 | 26 | 1 | 6 | 세력 22 |
| brutal | 9 | 3 | 패배 | winterSettlement | 8:00 | 5/33 | 21 | 2 | 6 | 세력 29 |
| brutal | 10 | 3 | 패배 | winterSettlement | 8:00 | 3/33 | 28 | 3 | 6 | 세력 31 |
| brutal | 11 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 26 | 2 | 3 | 세력 22 |
| brutal | 12 | 3 | 패배 | winterSettlement | 8:00 | 4/33 | 29 | 1 | 10 | 세력 31 |

