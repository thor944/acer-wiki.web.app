> **정식 타이틀 《아사달 연대기》** (2026-12-12 총괄 확정) 을 이 PR 에 함께 반영했습니다 — 스킨 타이틀·`index.html`·`appName`·Android `app_name`·문서.

## 요약

`origin/main`(M1 MVP + `.github/workflows/ci.yml`) 위에 **원작 《9만 에이커》 인터페이스**, **스킨 스프라이트·사계절/날씨 레이어**, **정식 타이틀 《아사달 연대기》** 를 올렸습니다. 게임 규칙·수치(`data/specs/*.json`, `src/core/`)는 원작 위키 스펙 그대로이고, **`core` 는 `skins` 를 import 하지 않는 4레이어 단방향 의존**을 유지했습니다(테스트로 고정).

Closes #3

## 1. 원작 인터페이스 (`src/ui`)

| 위치 | 구현 |
|---|---|
| 무대 | 모바일 세로 **9:16** 풀스크린 캔버스 + 양피지 팔레트(`#FBF5E6`·`#5A4636`·`#A98262`·`#F9CA53`·붉은 깃발), `env(safe-area-inset-*)` 반응형. 캔버스 위에 날씨 캔버스 → HUD → 팝업 → 모달 순으로 겹침 |
| 좌상단 | 자원 3종 진행바(**현재량 + 시간당 생산량**) · 보조 재화 배지 3(철·위안바오·보상 포인트) · 골드(`수량 +`) · 시각 |
| 날씨·계절 | 날씨 아이콘 + **봄/여름/가을/겨울 4칸 게이지**(지난 계절 1, 현재 계절 진행도) |
| 우상단 | 세로 반투명 알약형 아이콘 바 5(전체 메뉴·연맹/세력·도움말·알림·랭킹) + 이벤트·보관함 2 |
| 우하단 | 건설/제작 타이머 슬롯 2 · 퀘스트 바 · 두루마리 퀘스트 버튼 |
| 좌하단 | 세로 사각 버튼 3(내 거점 점프 · 로그/메시지 · 내성↔필드) |
| 최하단 | 가로 사각 버튼 4(영웅 · 상점/내정 · 지도 · 부대 편성) |

- **타일/거점 선택 팝업**: 선택 타일 위 `이름 · (x,y)` 말풍선 + 정보 카드(체력·레벨·소속·휴전 타이머·주둔 팀) + 액션(진입/행군/공격/확장). 조건이 안 맞으면 사유를 붙여 비활성. 위쪽 여유가 없으면 아래로 뒤집힘(`.popup.below`). 탭과 드래그를 분리해, 지도를 끌 때는 팝업을 띄우지 않고 손을 뗀 지점에서 탭일 때만 선택합니다.
- **모달 창**: 상단 **붉은 깃발 3개**가 얹힌 갈색 프레임, **우드 탭**(건물 정보·내정·장비·전용), 하단 **`되돌리기`**(패널 이동 기록) + **노란 CTA**(건설·반포·재제작). Esc·바깥 탭으로 닫힘.
- 퀘스트 문장은 요청 형식 그대로 `[영지]을(를) 10칸으로 확장 (3/10)` 이며 값은 실제 영지·자원지 수에서 계산합니다(가짜 진행률 없음). 건설 슬롯·모달 CTA·모집/전투처럼 **아직 없는 시스템은 감추지 않고 "다음 단계(M2)에서 연결됩니다"로 표시**했습니다.

## 2. 스킨·에셋 레지스트리 (`src/skins/assets`)

- 키 규칙: `tile.<terrain>.<season>.<variant>` · `plot.<plot>.<season>.<variant>` · `structure.*` · `building.*` · `soldier.*` · `hero.*` · `ui.*`
- 해석: 정확한 키 → 계절 키 → 기본 지형 키 → `null`(벡터 폴백), `fallbackKey` 사슬 지원
- **계절별 타일 3변형**: 변형은 `tileVariant(seed,x,y,season)` 으로 결정론적
- 안전한 로더: **실패 경로를 기억**(매 프레임 404 방지), 로드되면 콜백으로 재드로잉, DOM 없는 환경(vitest)에서도 예외 없음
- 파일은 `public/sprites/<스킨>/` → 빌드 시 `dist/sprites` 로 복사, Capacitor 앱에도 포함. 예시 SVG(직접 그린 자리표시자) 8+7개 포함 → 브라우저에서 실제 스프라이트 경로가 그려집니다.

## 3. 사계절·날씨 (`src/skins/season`)

- 시계: 하루 1440분 · **한 계절 10일(1년 40일)** · **날씨 슬롯 180분**. `seasonAt()`·`weatherAt(seed, clock, skin)` 결정론적
- 파티클: 비·폭우(선) · 눈(점) · 낙엽(회전) · 벚꽃 · 바람 — **별도 캔버스 오버레이**, 개수는 화면 넓이 비례, 시드 재현
- 설정(`전체 메뉴 → 설정`): **날씨 효과 토글 · 계절 미리보기 · 날씨 미리보기** → HUD·타일맵·파티클에 즉시 반영, `localStorage:acres-game.ui` 에만 저장(**세이브·규칙 불변**), `prefers-reduced-motion` 존중

## 4. 정식 타이틀 《아사달 연대기》 · 한국사(삼국~조선)

- 노출 타이틀을 《아사달 연대기》로 확정 반영: `src/skins/{default,korea}/skin.json` `strings.title`, `korea` 스킨명 `아사달 연대기 (한국사 스킨)`, `index.html <title>`, `capacitor.config.ts appName`, Android `app_name`/`title_activity_main`, 제목 화면 `document.title` 동기화. **`appId`(`kr.acres.game`)·저장소명·`data/specs` 원작 명칭은 그대로** 둡니다(설치·세이브·스펙 호환, core 무변경).
- `src/skins/korea/`: 한지·단청 팔레트, 사계절 한반도 타일맵, 시대별 병종·영웅·정책 명칭 매핑 예시, 스프라이트 자리(`sprites/korea`)
- [`docs/SKIN-KOREA.md`](docs/SKIN-KOREA.md): 타이틀 반영 위치표, 시대별 명칭 배치표, 키 규칙, 매니페스트 예시, 계절/날씨 규칙, 한반도 맵 적용 절차, 새 스킨 체크리스트

## 검증 (로컬)

```
tsc --noEmit                  : 통과
eslint .                      : 통과 (0 problems)
vitest run                    : Test Files 16 passed (16) / Tests 136 passed (136)
vite build                    : ✓ built (JS 327KB gzip 57KB, CSS 16KB, sprites 복사)
npx cap sync android          : ✔ copy + update (NODE_OPTIONS=--require ./tools/cap-preload.cjs)
```

신규·추가 테스트(총 136): `tests/hud.test.ts`(10) · `tests/popup-modal.test.ts`(10) · `tests/ui-original.test.ts`(11: 원작 UI 흐름 + 정식 타이틀·드래그·Esc) · `tests/assets.test.ts`(13) · `tests/season-weather.test.ts`(13) · `tests/layering.test.ts`(4) · `tests/renderer.test.ts` +3(계절 팔레트·스프라이트 경로·미로드 폴백)

## 미확인·한계

- 작업 환경에 브라우저/실기기가 없어 **9:16 실제 배치·세이프에어리어·터치 영역을 눈으로 확인하지 못했습니다.** DOM 구조·상태 전환은 jsdom 으로 고정했고, 픽셀 배치는 `npm run dev`/APK 실기기 확인이 필요합니다.
- 건설·모집·전투·제작은 원래 M2~M4 범위라 CTA 는 비활성 + 안내 문구입니다(가짜 동작 없음).
- `.github/workflows/*` 는 이번 PR 에서 건드리지 않았습니다.

머지는 총괄 측에서 부탁드립니다.
