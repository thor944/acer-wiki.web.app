# 영지 쟁탈 · 9만 에이커 (Acres)

《9만 에이커》 스타일의 **싱글모드(완전 오프라인) 영토 쟁탈 · 턴제 오토배틀** 안드로이드 게임입니다.
TypeScript + HTML5 Canvas + Vite + Capacitor 로 만들고, **스펙(수치·명칭)과 스킨(그래픽·UI)을 로직에서 완전히 분리**해
스토어 배포 시 코드 수정 없이 스킨과 명칭만 교체할 수 있게 설계했습니다.

- 기획·설계 문서: [`docs/PLAN.md`](docs/PLAN.md)
- 스펙 조사 보고서(확인값/설계값 구분): [`docs/SPEC-RESEARCH.md`](docs/SPEC-RESEARCH.md)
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

## 현재 상태 (1단계 MVP)

- 랜덤 맵 생성(지형·자원지·중립 야수), 소형~대형 AI 적군 영지 생성
- 난이도 4단계(쉬움 5 / 보통 3 / 어려움 2 / 매우 어려움 1 후보) 시작 거점 직접 선택
- 인접 영토 확장 + 오토배틀(분노 → 액티브 스킬 규칙), 자원 생산·식량 소비
- Canvas 렌더러(카메라 팬·줌), localStorage 저장/복원
- 테스트 72개(코어 68 + jsdom UI 스모크 4) · 타입체크 · 린트 · 프로덕션 빌드 통과

## 구조

```
data/specs/    병종 26 · 영웅 59 · 장비 66 · 정책 51 · 몹 21 · 전투/맵/난이도 수치 (JSON)
src/core/      규칙·계산 (스킨을 모른다)
src/skins/     테마·글리프·문자열·명칭 오버라이드 (default, steppe)
src/ui/        화면·입력
tools/         위키 수집·스펙 생성 스크립트
```

## 라이선스·고지

원작 《9만 에이커》(DH-Publisher / LITTLE SNAIL)와 무관한 개인 학습·개발 프로젝트입니다.
원작의 이미지·사운드 에셋은 사용하지 않으며, 병종·영웅·정책 명칭과 수치는 공개 팬 위키를 조사해 스펙 JSON 에 참고용으로 보존했습니다.
**스토어 배포 전에는 스킨의 `names` 레이어로 모든 원작 명칭을 자체 명칭으로 교체해야 합니다**(`docs/PLAN.md` §4.3, §10).
