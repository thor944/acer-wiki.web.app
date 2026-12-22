# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 210.6초
- 세션: 게임 시간 192시간(대전 1년 = 계절 2880분 × 4), 봇은 30분마다 판단
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 10 | 2 | 83% | 승·겨울 결산 6, 승·유적 Lv.20 선점 4, 패·겨울 결산 2 |
| 보통 | 20 | 10 | 2 | 83% | 승·유적 Lv.20 선점 5, 승·겨울 결산 5, 패·겨울 결산 2 |
| 어려움 | 26 | 4 | 8 | 33% | 패·겨울 결산 8, 승·유적 Lv.20 선점 4 |
| 매우 어려움 | 32 | 5 | 7 | 42% | 패·겨울 결산 7, 승·유적 Lv.20 선점 4, 승·겨울 결산 1 |

**전체**: 승리 29 · 패배 19 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | ruinMaxLevel | 0일 18:00 | 1/15 | 112 | 8 | 20 | 플레이어 |
| easy | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/15 | 19 | 2 | 6 | 세력 13 |
| easy | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 22 | 1 | 5 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 53 | 2 | 10 | 플레이어 |
| easy | 5 | 3 | 승리 | ruinMaxLevel | 0일 15:00 | 1/15 | 71 | 3 | 20 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 21 | 1 | 7 | 플레이어 |
| easy | 7 | 3 | 승리 | ruinMaxLevel | 1일 09:00 | 1/15 | 202 | 11 | 20 | 플레이어 |
| easy | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 31 | 2 | 5 | 플레이어 |
| easy | 9 | 3 | 승리 | ruinMaxLevel | 0일 11:30 | 1/15 | 73 | 3 | 20 | 플레이어 |
| easy | 10 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 32 | 2 | 7 | 플레이어 |
| easy | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/15 | 20 | 1 | 5 | 세력 14 |
| easy | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 19 | 2 | 6 | 플레이어 |
| normal | 1 | 3 | 승리 | ruinMaxLevel | 0일 18:00 | 1/21 | 112 | 8 | 20 | 플레이어 |
| normal | 2 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 96 | 4 | 11 | 플레이어 |
| normal | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 20 | 1 | 5 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 53 | 2 | 11 | 플레이어 |
| normal | 5 | 3 | 승리 | ruinMaxLevel | 0일 15:30 | 1/21 | 69 | 3 | 20 | 플레이어 |
| normal | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 19 | 1 | 8 | 플레이어 |
| normal | 7 | 3 | 승리 | ruinMaxLevel | 1일 09:00 | 1/21 | 202 | 11 | 20 | 플레이어 |
| normal | 8 | 3 | 승리 | ruinMaxLevel | 0일 11:00 | 1/21 | 70 | 2 | 20 | 플레이어 |
| normal | 9 | 3 | 승리 | ruinMaxLevel | 0일 11:30 | 1/21 | 73 | 3 | 20 | 플레이어 |
| normal | 10 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 27 | 2 | 6 | 플레이어 |
| normal | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 20 | 1 | 5 | 세력 14 |
| normal | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 24 | 1 | 5 | 세력 12 |
| hard | 1 | 3 | 승리 | ruinMaxLevel | 0일 16:30 | 1/27 | 103 | 8 | 20 | 플레이어 |
| hard | 2 | 3 | 승리 | ruinMaxLevel | 0일 22:00 | 1/27 | 136 | 13 | 20 | 플레이어 |
| hard | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 12/27 | 21 | 0 | 0 | 세력 26 |
| hard | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 4/27 | 28 | 1 | 3 | 세력 26 |
| hard | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/27 | 21 | 1 | 3 | 세력 18 |
| hard | 6 | 3 | 패배 | winterSettlement | 8일 00:00 | 4/27 | 23 | 1 | 5 | 세력 26 |
| hard | 7 | 3 | 승리 | ruinMaxLevel | 1일 09:00 | 1/27 | 202 | 11 | 20 | 플레이어 |
| hard | 8 | 3 | 승리 | ruinMaxLevel | 0일 11:00 | 1/27 | 70 | 2 | 20 | 플레이어 |
| hard | 9 | 3 | 패배 | winterSettlement | 8일 00:00 | 6/27 | 21 | 1 | 5 | 세력 23 |
| hard | 10 | 3 | 패배 | winterSettlement | 8일 00:00 | 6/27 | 39 | 0 | 0 | 세력 15 |
| hard | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/27 | 20 | 1 | 5 | 세력 22 |
| hard | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/27 | 24 | 1 | 5 | 세력 24 |
| brutal | 1 | 3 | 패배 | winterSettlement | 8일 00:00 | 4/33 | 20 | 1 | 4 | 세력 29 |
| brutal | 2 | 3 | 승리 | ruinMaxLevel | 0일 22:00 | 1/33 | 136 | 13 | 20 | 플레이어 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 10/33 | 27 | 0 | 0 | 세력 32 |
| brutal | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 6/33 | 28 | 1 | 3 | 세력 32 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/33 | 21 | 1 | 3 | 세력 18 |
| brutal | 6 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/33 | 23 | 1 | 5 | 세력 30 |
| brutal | 7 | 3 | 승리 | ruinMaxLevel | 1일 09:00 | 1/33 | 202 | 11 | 20 | 플레이어 |
| brutal | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/33 | 51 | 1 | 14 | 플레이어 |
| brutal | 9 | 3 | 승리 | ruinMaxLevel | 1일 01:00 | 1/33 | 154 | 9 | 20 | 플레이어 |
| brutal | 10 | 3 | 패배 | winterSettlement | 8일 00:00 | 11/33 | 39 | 0 | 0 | 세력 29 |
| brutal | 11 | 3 | 승리 | ruinMaxLevel | 0일 22:00 | 1/33 | 136 | 10 | 20 | 플레이어 |
| brutal | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 10/33 | 34 | 0 | 0 | 세력 32 |

