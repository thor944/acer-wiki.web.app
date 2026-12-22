# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 359.2초
- 세션: 게임 시간 192시간(대전 1년 = 계절 2880분 × 4), 봇은 30분마다 판단
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 10 | 2 | 83% | 승·겨울 결산 9, 패·겨울 결산 2, 승·유적 Lv.20 선점 1 |
| 보통 | 20 | 7 | 5 | 58% | 승·겨울 결산 6, 패·겨울 결산 5, 승·유적 Lv.20 선점 1 |
| 어려움 | 26 | 6 | 6 | 50% | 승·겨울 결산 6, 패·겨울 결산 6 |
| 매우 어려움 | 32 | 1 | 11 | 8% | 패·겨울 결산 11, 승·겨울 결산 1 |

**전체**: 승리 24 · 패배 24 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 46 | 3 | 9 | 플레이어 |
| easy | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/15 | 17 | 2 | 6 | 세력 13 |
| easy | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 12 | 1 | 7 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 14 | 1 | 7 | 플레이어 |
| easy | 5 | 3 | 승리 | ruinMaxLevel | 4일 18:00 | 1/15 | 38 | 1 | 20 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 11 | 1 | 8 | 플레이어 |
| easy | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 58 | 3 | 11 | 플레이어 |
| easy | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 18 | 1 | 8 | 플레이어 |
| easy | 9 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 44 | 2 | 14 | 플레이어 |
| easy | 10 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/15 | 14 | 1 | 6 | 세력 13 |
| easy | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 14 | 1 | 7 | 플레이어 |
| easy | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 13 | 1 | 8 | 플레이어 |
| normal | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 46 | 3 | 9 | 플레이어 |
| normal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/21 | 46 | 3 | 8 | 세력 19 |
| normal | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 13 | 1 | 7 | 플레이어 |
| normal | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 14 | 1 | 7 | 세력 19 |
| normal | 5 | 3 | 승리 | ruinMaxLevel | 3일 22:30 | 1/21 | 37 | 1 | 20 | 플레이어 |
| normal | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 13 | 1 | 8 | 플레이어 |
| normal | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 58 | 3 | 11 | 플레이어 |
| normal | 8 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 37 | 1 | 8 | 세력 20 |
| normal | 9 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 44 | 2 | 14 | 플레이어 |
| normal | 10 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/21 | 15 | 1 | 6 | 세력 13 |
| normal | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 15 | 1 | 7 | 세력 14 |
| normal | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 14 | 1 | 7 | 플레이어 |
| hard | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 43 | 3 | 9 | 플레이어 |
| hard | 2 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 59 | 5 | 10 | 플레이어 |
| hard | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 15/27 | 15 | 0 | 0 | 세력 26 |
| hard | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 11/27 | 18 | 0 | 0 | 세력 26 |
| hard | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/27 | 17 | 1 | 7 | 세력 18 |
| hard | 6 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/27 | 14 | 1 | 7 | 세력 26 |
| hard | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 58 | 3 | 11 | 플레이어 |
| hard | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 37 | 1 | 8 | 플레이어 |
| hard | 9 | 3 | 패배 | winterSettlement | 8일 00:00 | 6/27 | 16 | 1 | 5 | 세력 23 |
| hard | 10 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 41 | 2 | 9 | 플레이어 |
| hard | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 15 | 1 | 7 | 플레이어 |
| hard | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/27 | 14 | 1 | 7 | 세력 24 |
| brutal | 1 | 3 | 패배 | winterSettlement | 8일 00:00 | 30/33 | 9 | 0 | 0 | 세력 29 |
| brutal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/33 | 59 | 5 | 10 | 세력 29 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 18/33 | 13 | 0 | 0 | 세력 32 |
| brutal | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 14/33 | 18 | 0 | 0 | 세력 32 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 17 | 1 | 7 | 세력 18 |
| brutal | 6 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 14 | 1 | 7 | 세력 30 |
| brutal | 7 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 58 | 3 | 11 | 세력 30 |
| brutal | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/33 | 68 | 2 | 14 | 플레이어 |
| brutal | 9 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 56 | 3 | 11 | 세력 28 |
| brutal | 10 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 41 | 2 | 9 | 세력 29 |
| brutal | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 50 | 4 | 9 | 세력 30 |
| brutal | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 16/33 | 17 | 0 | 0 | 세력 32 |

