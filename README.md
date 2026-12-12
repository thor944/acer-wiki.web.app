# 아사달 연대기 (Acres)

**정식 타이틀: 《아사달 연대기》** (2026-12-12 총괄 확정 · 배경: 한국사 삼국시대~조선)
《9만 에이커》 스타일의 **싱글모드(완전 오프라인) 영토 쟁탈 · 턴제 오토배틀** 안드로이드 게임입니다.
저장소 이름(`acer-wiki.web.app`)·앱 패키지(`kr.acres.game`)·스펙 명칭은 원작 조사 기준을 그대로 두고, 노출되는 타이틀·스킨명만 《아사달 연대기》로 맞춥니다.
TypeScript + HTML5 Canvas + Vite + Capacitor 로 만들고, **스펙(수치·명칭)과 스킨(그래픽·UI)을 로직에서 완전히 분리**해
스토어 배포 시 코드 수정 없이 스킨과 명칭만 교체할 수 있게 설계했습니다.

- 기획·설계 문서: [`docs/PLAN.md`](docs/PLAN.md)
- 스펙 조사 보고서(확인값/설계값 구분): [`docs/SPEC-RESEARCH.md`](docs/SPEC-RESEARCH.md)
- 정식 타이틀 한국사 스킨(`korea`)·에셋·사계절 날씨 가이드: [`docs/SKIN-KOREA.md`](docs/SKIN-KOREA.md)
- CI 워크플로 초안: [`docs/ci/ci.yml`](docs/ci/ci.yml)

## 빠른 시작

```bash
npm install
npm run dev        # 브라우저에서 즉시 플레이
npm run check      # 타입체크 + 린트 + 테스트
npm run build      # dist/ 생성
npx cap sync android
cd android && ./gradlew assembleDebug   # APK
```

## 현재 상태 (M1 + M1.5)

- 랜덤 맵 생성(지형·자원지·중립 야수), 소형~대형 AI 적군 영지 생성
- 난이도 4단계(쉬움 5 / 보통 3 / 어려움 2 / 매우 어려움 1 후보) 시작 거점 직접 선택
- 인접 영토 확장 + 오토배틀(분노 → 액티브 스킬 규칙), 자원 생산·식량 소비
- Canvas 렌더러(카메라 팬·줌), localStorage 저장/복원
- **원작 인터페이스**: 세로 9:16 풀스크린 무대, 양피지 HUD(자원 진행바·골드·날씨/계절 4칸·아이콘 바·건설 슬롯·퀘스트 바·버튼 3+4), 타일 선택 팝업, 붉은 깃발 모달(탭 4개·되돌리기·노란 CTA)
- **스킨 레이어**: PNG/SVG 스프라이트 매핑 레지스트리 + 실패를 기억하는 로더(미로드 시 벡터 폴백), 계절별 타일 3변형
- **사계절·날씨**: 시계 기반 계절/날씨 결정 + 비·눈·낙엽·벚꽃·바람 파티클 오버레이, 설정에서 끄기/미리보기
- 테스트 136개(16파일) · 타입체크 · 린트 · 프로덕션 빌드 · `cap sync` 통과

## 구조

```
data/specs/    병종 26 · 영웅 59 · 장비 66 · 정책 51 · 몹 21 · 전투/맵/난이도 수치 (JSON)
src/core/      규칙·계산 (스킨을 모른다)
src/skins/     테마·글리프·문자열·명칭 오버라이드 (default, steppe, korea=아사달 연대기) + assets/(스프라이트) + season/(계절·날씨)
src/ui/        화면·입력 (app·hud·popup·modal·panels·model)
public/sprites/ 스킨 PNG/SVG (없으면 벡터 폴백)
tools/         위키 수집·스펙 생성 스크립트
```

## 라이선스·고지

원작 《9만 에이커》(DH-Publisher / LITTLE SNAIL)와 무관한 개인 학습·개발 프로젝트입니다.
원작의 이미지·사운드 에셋은 사용하지 않으며, 병종·영웅·정책 명칭과 수치는 공개 팬 위키를 조사해 스펙 JSON 에 참고용으로 보존했습니다.
**스토어 배포 전에는 스킨의 `names` 레이어로 모든 원작 명칭을 자체 명칭으로 교체해야 합니다**(`docs/PLAN.md` §4.6, §10).
노출 타이틀은 《아사달 연대기》로 확정되었습니다(`src/skins/*/skin.json` 의 `strings.title`, `capacitor.config.ts` 의 `appName`).
