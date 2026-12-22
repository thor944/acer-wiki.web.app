# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 256.4초
- 세션: 게임 시간 192시간(대전 1년 = 계절 2880분 × 4), 봇은 30분마다 판단
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 12 | 0 | 100% | 승·겨울 결산 8, 승·유적 Lv.20 선점 4 |
| 보통 | 20 | 11 | 1 | 92% | 승·겨울 결산 6, 승·유적 Lv.20 선점 5, 패·겨울 결산 1 |
| 어려움 | 26 | 10 | 2 | 83% | 승·겨울 결산 5, 승·유적 Lv.20 선점 5, 패·겨울 결산 2 |
| 매우 어려움 | 32 | 8 | 4 | 67% | 승·유적 Lv.20 선점 7, 패·겨울 결산 4, 승·겨울 결산 1 |

**전체**: 승리 41 · 패배 7 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 14 | 1 | 7 | 플레이어 |
| easy | 2 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 13 | 1 | 6 | 플레이어 |
| easy | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 15 | 1 | 9 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 16 | 2 | 7 | 플레이어 |
| easy | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 15 | 1 | 8 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 21 | 1 | 8 | 플레이어 |
| easy | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 15 | 1 | 6 | 플레이어 |
| easy | 8 | 3 | 승리 | ruinMaxLevel | 1일 17:30 | 1/15 | 87 | 6 | 20 | 플레이어 |
| easy | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/15 | 97 | 8 | 20 | 플레이어 |
| easy | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/15 | 104 | 6 | 20 | 플레이어 |
| easy | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/15 | 66 | 5 | 20 | 플레이어 |
| easy | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 16 | 1 | 4 | 플레이어 |
| normal | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 14 | 1 | 7 | 플레이어 |
| normal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/21 | 17 | 1 | 5 | 세력 18 |
| normal | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 18 | 1 | 8 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 15 | 2 | 8 | 플레이어 |
| normal | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 15 | 1 | 8 | 플레이어 |
| normal | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 22 | 1 | 7 | 플레이어 |
| normal | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 17 | 2 | 7 | 플레이어 |
| normal | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/21 | 38 | 2 | 20 | 플레이어 |
| normal | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/21 | 97 | 8 | 20 | 플레이어 |
| normal | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/21 | 104 | 6 | 20 | 플레이어 |
| normal | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/21 | 66 | 5 | 20 | 플레이어 |
| normal | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/21 | 100 | 5 | 20 | 플레이어 |
| hard | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 14 | 1 | 7 | 플레이어 |
| hard | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/27 | 17 | 1 | 5 | 세력 19 |
| hard | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 18 | 1 | 8 | 플레이어 |
| hard | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 15 | 2 | 8 | 플레이어 |
| hard | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/27 | 15 | 1 | 8 | 세력 24 |
| hard | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 22 | 1 | 7 | 플레이어 |
| hard | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 17 | 2 | 7 | 플레이어 |
| hard | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/27 | 38 | 2 | 20 | 플레이어 |
| hard | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/27 | 97 | 8 | 20 | 플레이어 |
| hard | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/27 | 104 | 6 | 20 | 플레이어 |
| hard | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/27 | 66 | 5 | 20 | 플레이어 |
| hard | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/27 | 100 | 5 | 20 | 플레이어 |
| brutal | 1 | 3 | 승리 | ruinMaxLevel | 1일 19:00 | 1/33 | 90 | 4 | 20 | 플레이어 |
| brutal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 4/33 | 16 | 0 | 0 | 세력 19 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 7/33 | 20 | 0 | 0 | 세력 32 |
| brutal | 4 | 3 | 승리 | ruinMaxLevel | 2일 16:30 | 1/33 | 133 | 4 | 20 | 플레이어 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 15 | 1 | 8 | 세력 31 |
| brutal | 6 | 3 | 승리 | ruinMaxLevel | 2일 02:30 | 1/33 | 105 | 4 | 20 | 플레이어 |
| brutal | 7 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/33 | 15 | 1 | 3 | 세력 30 |
| brutal | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/33 | 38 | 2 | 20 | 플레이어 |
| brutal | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/33 | 97 | 8 | 20 | 플레이어 |
| brutal | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/33 | 104 | 6 | 20 | 플레이어 |
| brutal | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/33 | 16 | 1 | 7 | 플레이어 |
| brutal | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/33 | 100 | 5 | 20 | 플레이어 |

