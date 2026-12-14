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
| 시작 스킨 (`DEFAULT_SKIN_ID`) | `korea` — 앱을 켜면 바로 한국사 스킨으로 시작한다(폴백은 `default`) |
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

### 3.2 명칭(`names`) — 확정 262키

`names` 는 `스펙 id → 표시 이름` 이고, 이름을 비워 두면 원작 명칭이 그대로 노출된다.
`korea` 스킨은 총괄이 확정해 전달한 **262키(264줄) 명칭표를 전량** 담고 있다.

| 파일 | 역할 |
|---|---|
| `src/skins/korea/names.json` | 확정 명칭 **원본 그대로**(262키). 명칭의 유일한 원천이다. |
| `src/skins/korea/skin.json` | 테마·문자열·스프라이트 매핑. `names` 는 비어 있고 `index.ts` 가 names.json 을 병합한다. |
| `tests/korea-skin.test.ts` | 262키 개수·전수 커버리지·대표 표본·원본 스펙 이름 보존을 검증한다. |

**키 네임스페이스** — 같은 id 가 여러 분류에 나올 수 있어 접두사를 쓴다.

| 접두사 | 대상 | 키 수 | 예 |
|---|---|---|---|
| (없음) | 병종 26 | 26 | `long_spear` → 고구려 장창병 |
| (없음) | 영웅 59 | 59 | `hero_045` → 이순신 |
| (없음) | 장비 66 (`eq_`·`ex_`) | 66 | `eq_001` → 삼지창(三枝槍) |
| (없음) | 정책 51 | 51 | `policy_016` → 대동법 시행 |
| `monster:` | 몹 21 | 21 | `monster:고릴라` → 불가사리 |
| `terrain:` | 지형 5 | 5 | `terrain:forest` → 송림 |
| `res:` | 자원 7 | 7 | `res:coin` → 엽전(상평통보) |
| `plot:` | 자원지 4 | 4 | `plot:crop` → 논밭 |
| `bld:` | 건물 14 | 14 | `bld:capital` → 읍성(치소) |
| `str:` | 구조물 4 | 4 | `str:ruin` → 고도(古都) 터 |
| `class:` | 병과 5 | 5 | `class:siege` → 병기(火器) |
| **합계** | | **262** | |

명칭 해석은 `src/skins/index.ts` 의 헬퍼 한 곳으로 모은다.
`displayName(skin, id, fallback, kind)` 가 `kind:id` 키를 먼저 보고, 없으면 맨 id 키, 그다음 스펙 원본 이름 순으로 폴백한다.
UI 는 `soldierName` · `heroName` · `equipmentName` · `policyName` · `monsterName` · `terrainName` · `plotName` ·
`buildingName` · `structureName` · `resourceName` · `classLabel` 만 쓴다(직접 `names[...]` 를 읽지 않는다).

명칭표를 고칠 때는 `names.json` 만 고치면 게임 전체에 반영된다. 새 병종·영웅·장비·정책이 스펙에 추가되면
`tests/korea-skin.test.ts` 가 "누락: `<id>`" 로 실패해 채워야 할 키를 알려준다.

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
| 병종 | `soldier.<soldierId>` | `units/soldier_long_spear.png` |
| 몹 | `monster.boar` · `monster.bear` · `enemy.bandit_chief` | `units/monster_boar.png` |
| 영웅 그림 | `hero.general` · `hero.strategist` · `hero.archer` | `units/hero_general.png` |
| 영웅(규격) | `hero.<heroId>` | `hero.hero_004.svg` |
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

### 4.4 유닛·몹·영웅 도트 그림 (32종)

한국사 스킨은 병종·몹·영웅을 2등신 도트 PNG 로 그린다. 파일은 `public/sprites/korea/units/` 에 있고,
`skin.json` 의 `assets.sprites` 가 스펙 id 와 1:1 로 잇는다.

| 그림 | 키 | 파일 | 쓰이는 곳 |
|---|---|---|---|
| 병종 26 | `soldier.<soldierId>` | `units/soldier_<soldierId>.png` | 영토 판 병사·정찰 판 수비군·부대/모집 목록·전장 요약 |
| 몹 | `monster.boar`(멧돼지) · `monster.bear`(곰) · `enemy.bandit_chief`(도적 두목) | `units/monster_*.png` · `units/enemy_bandit_chief.png` | 필드 지도 야수 표식·정찰 판 가운데 |
| 영웅 | `hero.general` · `hero.strategist` · `hero.archer` | `units/hero_*.png` | 영웅 패널 초상 |

* 그림 조회는 `src/skins/assets/units.ts` 한 곳을 지난다(`soldierSpriteUrl`·`monsterSpriteUrl`·`heroSpriteUrl`).
* 몹은 그림이 준비된 3종만 표에 있고, 나머지 몹은 null 이라 렌더러가 기존 픽셀 그림(`FIELD_SPRITES.beast`)을 그린다.
* 영웅은 그림이 3종뿐이라 영웅 id 가 아니라 **모습**으로 고른다: 아군을 돕는 스킬(버프·회복·보호막)은 책사,
  궁병 계열은 여궁수, 나머지는 장군. 표시 전용이며 수치·판정에는 영향이 없다.
* 그림이 없거나(다른 스킨) 404 면 `<img>` 가 스스로 사라지고 픽셀아트(`soldierArt`)가 드러난다(`src/ui/sprites.ts`).
* 원본은 500px 안팎의 투명 PNG 다. 게임용 파일은 투명 여백을 자른 뒤 정사각 캔버스 아래 가운데에 붙이고
  긴 변을 192px 로 줄여 저장했다. 정사각이 아니면 정사각 상자에 그릴 때 캐릭터가 늘어난다(32장 합계 1.5MB).
  다시 만들 때는 워크스페이스 `downloads/asadal_sprites/prepare_unit_sprites.py`(Pillow)를 쓴다 — 원본 32장이 같은 폴더에 있다.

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
