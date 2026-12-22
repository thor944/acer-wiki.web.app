# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 333.3초
- 세션: 게임 시간 192시간(대전 1년 = 계절 2880분 × 4), 봇은 30분마다 판단
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 14 | 12 | 0 | 100% | 승·겨울 결산 8, 승·유적 Lv.20 선점 4 |
| 보통 | 20 | 12 | 0 | 100% | 승·유적 Lv.20 선점 6, 승·겨울 결산 6 |
| 어려움 | 26 | 10 | 2 | 83% | 승·유적 Lv.20 선점 5, 승·겨울 결산 5, 패·겨울 결산 2 |
| 매우 어려움 | 32 | 7 | 5 | 58% | 승·유적 Lv.20 선점 6, 패·겨울 결산 5, 승·겨울 결산 1 |

**전체**: 승리 41 · 패배 7 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | ruinMaxLevel | 1일 19:00 | 1/15 | 90 | 7 | 20 | 플레이어 |
| easy | 2 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 17 | 2 | 6 | 플레이어 |
| easy | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 16 | 1 | 8 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 27 | 2 | 9 | 플레이어 |
| easy | 5 | 3 | 승리 | ruinMaxLevel | 0일 22:30 | 1/15 | 49 | 2 | 20 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 12 | 1 | 8 | 플레이어 |
| easy | 7 | 3 | 승리 | ruinMaxLevel | 2일 18:00 | 1/15 | 136 | 7 | 20 | 플레이어 |
| easy | 8 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 23 | 1 | 9 | 플레이어 |
| easy | 9 | 3 | 승리 | ruinMaxLevel | 1일 01:00 | 1/15 | 54 | 2 | 20 | 플레이어 |
| easy | 10 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 20 | 1 | 8 | 플레이어 |
| easy | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 17 | 1 | 8 | 플레이어 |
| easy | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/15 | 15 | 1 | 6 | 플레이어 |
| normal | 1 | 3 | 승리 | ruinMaxLevel | 1일 19:00 | 1/21 | 90 | 7 | 20 | 플레이어 |
| normal | 2 | 3 | 승리 | ruinMaxLevel | 2일 08:00 | 1/21 | 115 | 5 | 20 | 플레이어 |
| normal | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 17 | 1 | 8 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 27 | 2 | 8 | 플레이어 |
| normal | 5 | 3 | 승리 | ruinMaxLevel | 0일 22:30 | 1/21 | 49 | 2 | 20 | 플레이어 |
| normal | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 12 | 1 | 8 | 플레이어 |
| normal | 7 | 3 | 승리 | ruinMaxLevel | 2일 18:00 | 1/21 | 136 | 7 | 20 | 플레이어 |
| normal | 8 | 3 | 승리 | ruinMaxLevel | 1일 03:00 | 1/21 | 58 | 2 | 20 | 플레이어 |
| normal | 9 | 3 | 승리 | ruinMaxLevel | 1일 01:00 | 1/21 | 54 | 2 | 20 | 플레이어 |
| normal | 10 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 21 | 1 | 8 | 플레이어 |
| normal | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 19 | 1 | 7 | 플레이어 |
| normal | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/21 | 17 | 1 | 6 | 플레이어 |
| hard | 1 | 3 | 승리 | ruinMaxLevel | 1일 19:00 | 1/27 | 90 | 7 | 20 | 플레이어 |
| hard | 2 | 3 | 승리 | ruinMaxLevel | 1일 23:30 | 1/27 | 99 | 10 | 20 | 플레이어 |
| hard | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/27 | 17 | 0 | 0 | 세력 26 |
| hard | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 26 | 1 | 6 | 플레이어 |
| hard | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 23 | 1 | 7 | 플레이어 |
| hard | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 14 | 1 | 7 | 플레이어 |
| hard | 7 | 3 | 승리 | ruinMaxLevel | 2일 18:00 | 1/27 | 136 | 7 | 20 | 플레이어 |
| hard | 8 | 3 | 승리 | ruinMaxLevel | 1일 03:00 | 1/27 | 58 | 2 | 20 | 플레이어 |
| hard | 9 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/27 | 17 | 1 | 6 | 세력 17 |
| hard | 10 | 3 | 승리 | ruinMaxLevel | 1일 13:30 | 1/27 | 79 | 3 | 20 | 플레이어 |
| hard | 11 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 19 | 1 | 7 | 플레이어 |
| hard | 12 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/27 | 17 | 1 | 6 | 플레이어 |
| brutal | 1 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/33 | 11 | 0 | 0 | 세력 10 |
| brutal | 2 | 3 | 승리 | ruinMaxLevel | 1일 23:30 | 1/33 | 99 | 10 | 20 | 플레이어 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 6/33 | 21 | 0 | 0 | 세력 32 |
| brutal | 4 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/33 | 26 | 1 | 6 | 세력 30 |
| brutal | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/33 | 23 | 1 | 7 | 플레이어 |
| brutal | 6 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/33 | 14 | 1 | 7 | 세력 30 |
| brutal | 7 | 3 | 승리 | ruinMaxLevel | 2일 18:00 | 1/33 | 136 | 7 | 20 | 플레이어 |
| brutal | 8 | 3 | 승리 | ruinMaxLevel | 1일 10:30 | 1/33 | 73 | 2 | 20 | 플레이어 |
| brutal | 9 | 3 | 승리 | ruinMaxLevel | 2일 05:30 | 1/33 | 111 | 6 | 20 | 플레이어 |
| brutal | 10 | 3 | 승리 | ruinMaxLevel | 1일 13:30 | 1/33 | 79 | 3 | 20 | 플레이어 |
| brutal | 11 | 3 | 승리 | ruinMaxLevel | 1일 19:30 | 1/33 | 91 | 5 | 20 | 플레이어 |
| brutal | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/33 | 20 | 0 | 0 | 세력 32 |

