# 《아사달 연대기》 — 스킨·에셋 매핑·사계절 날씨 가이드 (한국사 삼국~조선)

> **정식 타이틀: 《아사달 연대기》** (2026-12-12 총괄 확정) · 대상: `thor944/acer-wiki.web.app` · `src/skins/` · 작성 2026-12-12
> 원칙: **게임 규칙·수치(`data/specs/*.json`, `src/core/`)는 원작 위키 스펙 그대로** 두고,
> 배경·명칭·이미지·날씨만 스킨 레이어에서 갈아 끼운다.

---

## 1. 레이어 구조

```
src/skins/
├── types.ts                 Skin 타입 (theme · ui · seasons · strings · names · assets)
├── index.ts                 스킨 레지스트리 + 명칭 해석 단일 통로(displayName)
├── default/, steppe/, korea/  skin.json (+ 필요하면 renderer.ts)
├── assets/
│   ├── registry.ts          키 규칙 · 매니페스트 · 해석(폴백) · basePath · 점검
│   └── loader.ts            안전한 이미지 로더(실패 기억) + ManifestSprites
└── season/
    ├── defs.ts              계절·날씨 기본 팔레트, UI 크롬 기본 팔레트
    ├── time.ts              게임 시계 → 계절·날씨 (결정론적)
    ├── particles.ts         비·눈·낙엽·벚꽃·바람 파티클 모델(순수 계산)
    └── overlay.ts           Canvas 파티클 오버레이 드로잉
public/sprites/<스킨>/        실제 PNG/SVG 파일 (없으면 벡터 폴백)
```

의존 방향은 그대로다: `ui → skins → core(타입·view) → specs`, 그리고 **`core` 는 `skins` 를 절대 import 하지 않는다**.
계절·날씨는 `GameState.clockMinutes`·`seed` 를 **읽기만** 하며 세이브에 아무것도 쓰지 않는다.

---

## 2. 《아사달 연대기》 타이틀

노출되는 게임 이름은 `strings.title` 한 곳에서 정한다(브라우저 탭·제목 화면 모두 이 값).

| 위치 | 값 |
|---|---|
| `src/skins/default/skin.json` → `strings.title` | `아사달 연대기` |
| `src/skins/korea/skin.json` → `name` / `strings.title` | `아사달 연대기 (한국사 스킨)` / `아사달 연대기` |
| `index.html` → `<title>` | `아사달 연대기` |
| `capacitor.config.ts` → `appName` | `아사달 연대기` |
| `android/app/src/main/res/values/strings.xml` → `app_name` | `아사달 연대기` |

`appId`(`kr.acres.game`)·저장소 이름·`data/specs` 의 원작 명칭은 그대로 둔다(설치·세이브·스펙 호환).
다른 시대를 다루는 스킨을 추가할 때도 `strings.title` 만 바꾸면 타이틀이 따라온다.

## 3. 한국사 테마 얹는 방법

### 3.1 스킨 복제

1. `src/skins/korea/`(정식 타이틀 스킨)를 복사해 `src/skins/<새id>/skin.json` 을 만든다.
2. `src/skins/index.ts` 의 `skins` 객체에 한 줄 등록한다.
3. 앱 제목 화면과 `전체 메뉴 → 스킨` 탭에 자동으로 나온다.

### 3.2 명칭(`names`)

`names` 는 `스펙 id → 표시 이름` 이다. 비워 두면 원작 명칭이 그대로 노출되므로 **배포 전 전수 확인**한다.

| 시대 | 병종 예시(스펙 id) | 영웅 예시(스펙 id) | 정책 예시 |
|---|---|---|---|
| 삼국(고구려) | `long_pike` → 고구려 창병 | `hero_002` → 을지문덕 | `policy_001` → 농사 장려 |
| 삼국(백제) | `ji_halberd` → 백제 장과병 | `hero_003` → 계백 | `policy_002` → 수공업 진흥 |
| 삼국(신라·가야) | `long_spear` → 신라 보병, `twin_spear` → 가야 쌍창병 | `hero_004` → 김유신 | `policy_003` → 상무 정신 |
| 고려 | `heavy_shield` → 고려 중갑보병, `heavy_cavalry` → 고려 철기병 | `hero_007` → 강감찬, `hero_008` → 척준경 | `policy_004` → 야간 행군 |
| 조선 | `sword_shield` → 조선 수군 방패병, `crossbow` → 조선 쇠뇌병, `cavalry_bow` → 조선 기마궁수 | `hero_012` → 이순신 | `policy_005` → 훈련 강화 |

시대별로 한 세트를 고르고(`era`) 나머지 병종은 그 시대의 이웃 나라·부대 명칭으로 채우는 방식을 권한다.
`korea` 프리셋은 위 표를 예시로 넣어 두었고, 나머지는 원작 이름으로 폴백된다.

### 3.3 팔레트

- `theme` : 지도 바탕·격자·글자·영토 색 (Canvas)
- `ui` : HUD·팝업·모달 크롬 — 양피지(`parchment`) · 먹/갈색 테두리(`ink`) · 우드 탭(`wood`) · 노란 CTA(`cta`) · 붉은 깃발(`flag`)
- `seasons` : 계절별 타일맵 색(`tile.plain/forest/hill/water/mountain`) · 파티클 색(`particleTint`) · 그 계절에 나올 날씨(`weather`)

값을 일부만 적어도 되고, 빠진 값은 `src/skins/season/defs.ts` 의 기본값이 채운다.
《아사달 연대기》 스킨은 **한지 톤(#F6EFDD)** + **단청(쪽빛 초록 #2F6B4F · 붉은 #B23A2E · 금색 #E3B23C)** 을 쓴다.

---

## 4. 스프라이트 매핑 레지스트리

### 4.1 키 규칙

`종류.이름.계절.변형` (점 표기). 뒤쪽 두 마디는 생략 가능하다.

| 종류 | 키 | 파일 예 |
|---|---|---|
| 타일 | `tile.<terrain>.<season>.<variant 1~3>` | `tile.plain.spring.2.svg` |
| 자원지 | `plot.<plot>.<season>.<variant>` | `plot.crop.autumn.1.svg` |
| 구조물 | `structure.<ruin\|fortress\|watchtower>` | `structure.ruin.svg` |
| 건물 | `building.<buildingId>` | `building.capital.svg` |
| 병종 | `soldier.<soldierId>` | `soldier.long_spear.svg` |
| 영웅 | `hero.<heroId>` | `hero.hero_004.svg` |
| UI | `ui.<name>` | `ui.frame.svg` |

`terrain` = `plain·forest·hill·water·mountain`, `season` = `spring·summer·autumn·winter`,
`plot` = `crop·wood·stone·iron`, `variant` = 1~3(계절마다 3변형을 권장).

변형 번호는 `tileVariant(seed, x, y, season)` 로 정해진다 — 같은 세이브면 같은 타일이 항상 같은 그림이라
지도가 새로고침마다 바뀌지 않는다.

### 4.2 해석 순서(폴백)

```
tile.plain.spring.2  →  tile.plain.spring(배열 [1,2,3])  →  tile.plain  →  null(벡터 드로잉)
```

* 매니페스트에는 **실제로 준비된 키만** 적는다.
* 파일이 없거나 404 면 로더가 실패를 기억하고 다시 요청하지 않으며, 렌더러는 기존 벡터/픽셀 드로잉으로 그린다.
* `fallbackKey` 로 키 사이 대체 관계를 명시할 수 있다(예: `tile.stone.spring → tile.plain`).

### 4.3 skin.json 예시 항목

```json
"assets": {
  "id": "korea-hanji",
  "basePath": "sprites/korea",
  "sprites": {
    "tile.plain.spring": [
      { "src": "tile.plain.spring.1.svg" },
      { "src": "tile.plain.spring.2.svg" },
      { "src": "tile.plain.spring.3.svg" }
    ],
    "tile.forest.summer": { "src": "tile.forest.summer.1.svg", "scale": 1 },
    "building.capital": { "src": "building.capital.svg", "scale": 0.9, "anchor": "bottom" }
  }
}
```

* `basePath` 는 `public/` 아래 경로. 빌드되면 `dist/sprites/...` 로 복사되고, Capacitor 앱에도 그대로 들어간다.
* `frame` 을 주면 스프라이트 시트의 한 칸을 잘라 쓴다(px). `scale` 은 타일 한 칸 대비 배율, `anchor: bottom` 은 아래 정렬.

---

## 5. 사계절 한반도 맵·날씨

### 5.1 시계 규칙 (설계값, 표시 전용)

| 항목 | 값 | 근거 |
|---|---|---|
| 하루 | 1440분 | `GameState.clockMinutes` |
| 한 계절 | 10일 = 14400분 | 1년 = 40일 |
| 날씨 슬롯 | 180분(3시간) | 시드·슬롯 해시로 결정 |
| 계절 순서 | 봄 → 여름 → 가을 → 겨울 | `SEASON_ORDER` |

`seasonAt(clockMinutes)` · `weatherAt(seed, clockMinutes, skin)` 이 전부 결정론적이라
같은 세이브를 다시 열면 같은 계절·날씨가 나온다. 전환은 `tests/season-weather.test.ts` 가 지킨다.

### 5.2 날씨 프리셋

| 날씨 | 파티클 | 주로 나오는 계절 |
|---|---|---|
| `clear` | 없음 | 모두 |
| `blossom` 벚꽃 | 분홍 꽃잎(회전·흔들림) | 봄 |
| `rain` 비 | 파란 선 | 봄·여름 |
| `storm` 폭우 | 굵고 빠른 선(개수 2배) | 여름 |
| `leaves` 낙엽 | 주황 조각(빠른 회전) | 가을 |
| `wind` 바람 | 긴 가로선 | 가을·겨울 |
| `snow` 눈 | 흰 점(느린 낙하) | 겨울 |

파티클은 **맵 캔버스 위의 별도 캔버스**에 그려서 날씨만 끄거나 강도를 낮출 수 있다.
설정(`전체 메뉴 → 설정`)에서 `날씨 효과` 토글, `계절 미리보기`(자동/봄~겨울), `날씨 미리보기` 를 바꿀 수 있고
이 값은 `localStorage:acres-game.ui` 에만 저장된다(세이브 파일과 분리 — 세이브에는 스킨·계절·날씨가 들어가지 않는다).
`prefers-reduced-motion` 이면 애니메이션을 켜지 않는다.

### 5.3 한반도 맵으로 바꿀 때

1. `data/specs/map.json` 의 지형 분포·맵 크기는 **규칙**이므로 원작 스펙 값을 유지한다.
2. 지형을 한반도처럼 보이게 하려면 `src/core/mapgen.ts` 의 노이즈 시드·임계값을 바꾸는 것이 아니라,
   **타일 스프라이트**(`tile.*.*.*`)와 `seasons[].tile` 색만 바꾼다.
3. 지역 명칭(예: 평양·한양)을 쓰고 싶으면 `names` 에 지형·구조물 id 를 넣는다 — 수치·판정은 그대로다.
4. 바다·산맥 경계를 강조하려면 `theme.gridStrong`·`theme.water`·`theme.mountain` 을 조정한다.

---

## 6. 새 스킨 체크리스트

- [ ] `src/skins/<id>/skin.json` 작성 (id·name·version·description·`strings.title`)
- [ ] `theme` · `ui` · `seasons` 값 채우기(빈 값은 기본값으로 폴백)
- [ ] `names` 로 원작 명칭 전수 교체 — **비어 있으면 원작 이름이 노출된다**
- [ ] `assets.basePath` 아래에 실제 PNG/SVG 배치(`public/sprites/<id>/`)
- [ ] `src/skins/index.ts` 등록
- [ ] `npm run check` (타입·린트·테스트) — `tests/assets.test.ts` 가 매니페스트를 점검한다
- [ ] `npm run build && NODE_OPTIONS=--require ./tools/cap-preload.cjs npx cap sync android`
- [ ] 실기기에서 9:16 세이프에어리어·터치 영역 확인
