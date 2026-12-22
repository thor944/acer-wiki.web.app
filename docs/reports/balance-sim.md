# M5 밸런스 시뮬레이션 리포트

- 생성: `npm run sim:report` (tools/sim_report.ts) · 시드 12개 × 난이도 4종 · 실행 513.0초
- 세션: 게임 시간 192시간(대전 1년 = 계절 2880분 × 4), 봇은 30분마다 판단
- 맵 300×300, 봇 전략: 유적에 가까운 후보에서 시작 → 가장 높은 유적 집중 건설 → 가까운 유적 쪽으로 확장·공격 → 장창병 보충
- 봇은 사람보다 단순하므로 승률은 "같은 전략일 때 난이도별 상대 난도"로 읽는다.

## 난이도별 요약

| 난이도 | AI 세력 | 승리 | 패배 | 승률 | 주요 사유 |
|---|---|---|---|---|---|
| 쉬움 | 42 | 11 | 1 | 92% | 승·겨울 결산 7, 승·유적 Lv.20 선점 4, 패·겨울 결산 1 |
| 보통 | 60 | 9 | 3 | 75% | 승·유적 Lv.20 선점 5, 승·겨울 결산 4, 패·겨울 결산 3 |
| 어려움 | 78 | 8 | 4 | 67% | 승·유적 Lv.20 선점 5, 패·겨울 결산 4, 승·겨울 결산 3 |
| 매우 어려움 | 96 | 7 | 5 | 58% | 승·유적 Lv.20 선점 7, 패·겨울 결산 5 |

**전체**: 승리 35 · 패배 13 · 진행 중 0 — 승리와 패배가 모두 발생한다.

## 전체 결과

| 난이도 | 시드 | 봇 확장 시도/틱 | 결과 | 사유 | 종료 | 순위/세력 | 영지 | 유적 | 최고 유적 Lv | 승자 |
|---|---|---|---|---|---|---|---|---|---|---|
| easy | 1 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 14 | 1 | 7 | 플레이어 |
| easy | 2 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 13 | 1 | 6 | 플레이어 |
| easy | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 15 | 1 | 9 | 플레이어 |
| easy | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 16 | 2 | 7 | 플레이어 |
| easy | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 15 | 1 | 8 | 플레이어 |
| easy | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 21 | 1 | 8 | 플레이어 |
| easy | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/43 | 15 | 1 | 6 | 플레이어 |
| easy | 8 | 3 | 승리 | ruinMaxLevel | 1일 17:30 | 1/43 | 87 | 6 | 20 | 플레이어 |
| easy | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/43 | 97 | 8 | 20 | 플레이어 |
| easy | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/43 | 104 | 6 | 20 | 플레이어 |
| easy | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/43 | 66 | 5 | 20 | 플레이어 |
| easy | 12 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/43 | 16 | 1 | 4 | 세력 41 |
| normal | 1 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/61 | 14 | 1 | 7 | 세력 58 |
| normal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/61 | 17 | 1 | 5 | 세력 59 |
| normal | 3 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/61 | 18 | 1 | 8 | 플레이어 |
| normal | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/61 | 15 | 2 | 8 | 플레이어 |
| normal | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/61 | 15 | 1 | 8 | 세력 59 |
| normal | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/61 | 22 | 1 | 7 | 플레이어 |
| normal | 7 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/61 | 17 | 2 | 7 | 플레이어 |
| normal | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/61 | 38 | 2 | 20 | 플레이어 |
| normal | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/61 | 97 | 8 | 20 | 플레이어 |
| normal | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/61 | 104 | 6 | 20 | 플레이어 |
| normal | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/61 | 66 | 5 | 20 | 플레이어 |
| normal | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/61 | 100 | 5 | 20 | 플레이어 |
| hard | 1 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/79 | 14 | 1 | 7 | 세력 73 |
| hard | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/79 | 17 | 1 | 5 | 세력 67 |
| hard | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 2/79 | 18 | 1 | 8 | 세력 72 |
| hard | 4 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/79 | 15 | 2 | 8 | 플레이어 |
| hard | 5 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/79 | 15 | 1 | 8 | 플레이어 |
| hard | 6 | 3 | 승리 | winterSettlement | 8일 00:00 | 1/79 | 22 | 1 | 7 | 플레이어 |
| hard | 7 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/79 | 17 | 2 | 7 | 세력 77 |
| hard | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/79 | 38 | 2 | 20 | 플레이어 |
| hard | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/79 | 97 | 8 | 20 | 플레이어 |
| hard | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/79 | 104 | 6 | 20 | 플레이어 |
| hard | 11 | 3 | 승리 | ruinMaxLevel | 1일 07:00 | 1/79 | 66 | 5 | 20 | 플레이어 |
| hard | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/79 | 100 | 5 | 20 | 플레이어 |
| brutal | 1 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/97 | 104 | 5 | 20 | 플레이어 |
| brutal | 2 | 3 | 패배 | winterSettlement | 8일 00:00 | 12/97 | 16 | 0 | 0 | 세력 95 |
| brutal | 3 | 3 | 패배 | winterSettlement | 8일 00:00 | 12/97 | 20 | 0 | 0 | 세력 72 |
| brutal | 4 | 3 | 승리 | ruinMaxLevel | 2일 16:30 | 1/97 | 133 | 4 | 20 | 플레이어 |
| brutal | 5 | 3 | 패배 | winterSettlement | 8일 00:00 | 3/97 | 15 | 1 | 8 | 세력 84 |
| brutal | 6 | 3 | 승리 | ruinMaxLevel | 2일 02:30 | 1/97 | 105 | 4 | 20 | 플레이어 |
| brutal | 7 | 3 | 패배 | winterSettlement | 8일 00:00 | 13/97 | 15 | 1 | 3 | 세력 77 |
| brutal | 8 | 3 | 승리 | ruinMaxLevel | 0일 17:30 | 1/97 | 38 | 2 | 20 | 플레이어 |
| brutal | 9 | 3 | 승리 | ruinMaxLevel | 1일 22:30 | 1/97 | 97 | 8 | 20 | 플레이어 |
| brutal | 10 | 3 | 승리 | ruinMaxLevel | 2일 02:00 | 1/97 | 104 | 6 | 20 | 플레이어 |
| brutal | 11 | 3 | 패배 | winterSettlement | 8일 00:00 | 5/97 | 16 | 1 | 7 | 세력 88 |
| brutal | 12 | 3 | 승리 | ruinMaxLevel | 2일 00:00 | 1/97 | 100 | 5 | 20 | 플레이어 |

