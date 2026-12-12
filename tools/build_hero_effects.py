#!/usr/bin/env python3
"""
영웅 스킬 수치 효과 해석표(data/specs/hero-effects.json)를 만든다.

원칙
- `heroes.json` 의 스킬 문장(원문 그대로)은 건드리지 않는다. 이 파일은 그 문장을
  오토배틀 엔진이 읽을 수 있는 **수치 효과**로 해석한 설계값(provenance: design)이다.
- 범위([a-b])는 중간값(반올림)을 쓰고, 원문 범위를 `range` 에 함께 남긴다.
- 문장의 조건·중첩·발동 주기를 모두 재현할 수 없는 경우, 대표 수치만 옮기고
  `note` 에 무엇을 단순화했는지 적는다(문장 자체는 heroes.json 에 보존된다).

실행: python3 tools/build_hero_effects.py
"""

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECS = os.path.join(ROOT, "data", "specs")

MID = lambda a, b: int(round((a + b) / 2))  # noqa: E731


def E(kind, value=None, *, scope="self", trigger="passive", source="", note=None,
      range=None, threshold=None, rounds=None, every=None, duration=None,
      stacks=None, chance=None, targets=None, extra=None):
    """효과 1건. key 이름은 JSON 스키마(hero-effects.schema.json)와 같다."""
    out = {"kind": kind, "trigger": trigger, "scope": scope}
    if value is not None:
        out["value"] = value
    if range is not None:
        out["range"] = list(range)
    if threshold is not None:
        out["thresholdPct"] = threshold
    if rounds is not None:
        out["rounds"] = rounds
    if every is not None:
        out["everyRounds"] = every
    if duration is not None:
        out["durationRounds"] = duration
    if stacks is not None:
        out["maxStacks"] = stacks
    if chance is not None:
        out["chancePct"] = chance
    if targets is not None:
        out["targets"] = targets
    if source:
        out["source"] = source
    if note:
        out["note"] = note
    if extra:
        out.update(extra)
    return out


def hero(hero_id, name, skill, effects, notes=None):
    return {
        "id": hero_id,
        "name": name,
        "skillName": skill,
        "effects": effects,
        "notes": notes or [],
    }


HEROES = [
    hero("hero_001", "강유_(백약)", "지략", [
        E("rampOnSkill", MID(5, 10), source="폭풍참을 시전할 때마다 자신의 공격력 +4, 피해 감소율 +6%(최대 [5-10]회 중첩)",
          stacks=MID(5, 10), extra={"atkFlatPerStack": 4, "damageReductionPctPerStack": 6},
          note="중첩 수는 원문 범위의 중간값(8회). 액티브 스킬 시전마다 1중첩."),
    ]),
    hero("hero_002", "고순", "함진", [
        E("hpPct", 10, scope="squad", trigger="battleStart", source="전투 시작 시 병기 이외 병사 최대 HP +10%", targets=20),
        E("atkPct", MID(10, 30), scope="squad", trigger="battleStart", range=(10, 30), source="공격력이 [10-30]% 증가", targets=20),
        E("missingHpDamagePct", 1, source="HP를 1% 손실할 때마다 주는 피해가 1% 증가",
          note="잃은 HP 1%당 주는 피해 +1%(최대 50%)로 계산."),
    ]),
    hero("hero_003", "곽거병", "급속", [
        E("rampOnSkill", 8, source="도약 베기 시전 시마다 다음 도약 베기 피해 +[5-10]% (중첩)", range=(5, 10),
          stacks=5, extra={"damageDealtPctPerStack": MID(5, 10)},
          note="중첩 상한이 원문에 없어 5회로 제한(설계값)."),
    ]),
    hero("hero_004", "관우_(운장)", "무성", [
        E("damageDealtPct", MID(20, 50), range=(20, 50), source="새 대상 공격 시 이어지는 3회 찍기 고정 피해 +[20-50]%",
          note="대상 전환 버스트를 상시 주는 피해 증가로 근사."),
    ]),
    hero("hero_005", "관은병", "호랑이의 노호", [
        E("aoeEvery", 75, every=3, targets=4, range=(50, 100), source="호랑이의 노호: 주변 2칸 최대 4명에게 찍기 피해의 [50-100]% 추가 고정 피해",
          note="찍기 시전 주기를 3라운드로 근사."),
        E("stunEvery", 1, every=3, duration=1, targets=1, source="1턴간 기절"),
    ]),
    hero("hero_006", "동탁_(중영)", "학살", [
        E("shredMaxHpOnHit", 8, stacks=MID(5, 10), range=(5, 10), source="충돌 대상 최대 HP -8% (최대 [5-10]회 중첩)",
          note="중첩 수는 중간값(8회). 추가 고정 피해는 최대 HP 감소로 근사."),
    ]),
    hero("hero_007", "등애_(사재)", "개간", [
        E("damageDealtPct", -20, scope="squad", trigger="roundsBefore", rounds=5, targets=30,
          source="첫 5턴간 가장 가까운 아군 30명이 주는 피해 20% 감소"),
        E("damageDealtPct", 10, scope="squad", trigger="afterRounds", rounds=5, targets=30,
          source="5턴 이후 주는 피해 10% 증가"),
        E("regenFlat", MID(10, 30), scope="squad", trigger="afterRounds", rounds=5, range=(10, 30), targets=30,
          source="턴당 HP [10-30] 회복"),
    ]),
    hero("hero_008", "마초_(맹기)", "추격", [
        E("rangeBonus", 1, source="스위프 범위 +1"),
        E("aoeEvery", MID(100, 150), every=3, targets=1, range=(100, 150), source="추격: [100-150]%×공격력 고정 피해"),
    ]),
    hero("hero_009", "맹획", "재기", [
        E("rampOnHitTaken", MID(10, 20), range=(10, 20), stacks=7, source="피격마다 주는 피해 +[10-20]%, 7회 중첩 시 잃은 HP 10% 회복 후 초기화",
          note="7중첩 도달 시 잃은 HP 10% 회복 후 중첩 초기화.",
          extra={"healLostHpPct": 10, "resetAtStacks": True}),
    ]),
    hero("hero_010", "문앙_(차건)", "용감한 전진", [
        E("aoeEvery", 100, every=3, targets=1, chance=MID(40, 70), range=(40, 70), source="난무 시전 시 [40-70]% 확률로 다시 돌진",
          note="추가 돌진을 3라운드마다 확률 발동하는 추가 타격으로 근사."),
    ]),
    hero("hero_011", "배행엄_(수경)", "신력", [
        E("atkPct", MID(15, 30), range=(15, 30), source="자신의 공격력 +[15-30]%"),
        E("damageDealtPct", 12, source="1칸 격퇴당 공격력 35% 추가 피해",
          note="격퇴 추가 피해를 상시 주는 피해 +12%로 근사(엔진에 격퇴 이동 없음)."),
    ]),
    hero("hero_012", "백기", "포위 섬멸", [
        E("debuffEnemyAtkEvery", MID(50, 100), every=4, duration=3, targets=12, range=(50, 100),
          source="무장 해제 시 주변 4칸 최대 12명의 적 공격력 감소 [50-100]% (3턴)",
          note="공격력 감소율은 중간값(75%)."),
    ]),
    hero("hero_013", "번쾌", "광폭", [
        E("burstEvery", MID(50, 100), every=1, range=(50, 100), source="매 턴 최대 HP 5% 차감, 다음 공격 피해 +[50-100]%",
          extra={"selfHpCostPct": 5, "nextAttackPct": MID(50, 100)}),
    ]),
    hero("hero_014", "서황_(공명)", "강공", [
        E("vulnerabilityOnHit", MID(10, 20), duration=3, stacks=10, range=(10, 20),
          source="피해를 입힌 대상이 받는 피해 +[10-20]% (3턴, 최대 10중첩)"),
    ]),
    hero("hero_015", "손권_(중모)", "현명한 왕", [
        E("atkPct", MID(10, 30), scope="squad", trigger="battleStart", targets=4, range=(10, 30),
          source="격려 시 공격력이 가장 높은 아군 4명 공격력 +[10-30]%",
          note="아군 4명(대상 수 제한)에게 전투 시작 버프로 적용."),
    ]),
    hero("hero_016", "손상향", "효희", [
        E("stunEvery", 1, every=5, duration=3, targets=1, source="5턴마다 공격력이 가장 높은 적 1명 기절(3턴)"),
        E("healEvery", MID(10, 30), every=5, targets=1, range=(10, 30), source="HP(%)가 가장 낮은 아군 회복(최대 HP의 [10-30]%)"),
    ]),
    hero("hero_017", "신기질_(유안)", "회수", [
        E("atkPct", MID(30, 50), trigger="roundsBefore", rounds=23, range=(30, 50), source="첫 23턴 공격력 +[30-50]%"),
        E("damageReductionPct", 30, trigger="roundsBefore", rounds=23, source="첫 23턴 받는 피해 30% 감소"),
        E("damageDealtPct", 10, trigger="afterRounds", rounds=23, source="23턴 이후 공격 3회마다 금과 재획득",
          note="이후 효과를 주는 피해 +10%로 근사."),
    ]),
    hero("hero_018", "악진_(문겸)", "선점", [
        E("damageReductionPct", 20, source="건물 공격 80% 회피, 회피 피해의 [20-40]% 추가 피해",
          range=(20, 40), note="건물 공격이 없는 엔진이라 회피를 받는 피해 -20%로 근사."),
    ]),
    hero("hero_019", "양묘진", "간파", [
        E("maxHpDamageOnHit", 15, every=3, targets=1, source="표기된 대상에게 [대상 최대 HP*15%] 추가 고정 피해, 피해량의 [20-50]% 회복",
          range=(20, 50), extra={"healPctOfDamage": MID(20, 50)},
          note="표기 주기를 3라운드로 근사."),
    ]),
    hero("hero_020", "양유기_(숙)", "호원", [
        E("healEvery", MID(10, 30), every=4, targets=1, range=(10, 30), source="야수에게 먹이를 주어 최대 HP의 [10-30]% 회복",
          note="소환은 모델링하지 않고, 야수(자신) 회복만 반영."),
    ]),
    hero("hero_021", "양홍옥", "북치기", [
        E("damageReductionPct", MID(10, 15), scope="squad", range=(10, 15), source="격려 시 아군 피해 감소율 +[10-15]% (최대 레벨 2배)"),
        E("regenPctMaxHp", 2, source="턴당 최대 HP의 2% 회복(전용 장비 효과)"),
    ]),
    hero("hero_022", "여몽_(자명)", "자기 성찰", [
        E("shieldStartFlat", 40, source="보호막 40 획득"),
        E("damageDealtPct", MID(20, 50), range=(20, 50), source="주는 피해 +[20-50]%"),
    ]),
    hero("hero_023", "여포_(봉선)", "무쌍", [
        E("lifestealPct", MID(10, 20), range=(10, 20), source="흡혈률 +[10-20]%"),
        E("damageDealtPct", 15, source="적중 대상이 적을수록 피해 증가",
          note="대상 수 조건부 배율을 주는 피해 +15%로 근사."),
    ]),
    hero("hero_024", "염파", "사수", [
        E("damageDealtPct", 25, scope="squad", trigger="hpAbove", threshold=50, targets=12,
          source="HP 50% 이상일 때 자신·3칸 내 최대 12명 아군 주는 피해 +25%"),
        E("damageReductionPct", 25, scope="squad", trigger="hpBelow", threshold=50, targets=12,
          source="HP 50% 미만일 때 받는 피해 -25%"),
    ]),
    hero("hero_025", "왕이", "독안개", [
        E("debuffEnemyAtkEvery", MID(40, 80), every=3, duration=2, targets=12, range=(40, 80),
          source="적 12명이 [40-80]% 확률로 빗나감 (2턴)",
          note="적중 실패를 적 공격력 감소로 근사."),
    ]),
    hero("hero_026", "우금_(문칙)", "굳셈", [
        E("damageDealtPct", MID(50, 100), scope="squad", trigger="battleStart", targets=20, range=(50, 100),
          source="병기 이외 병사의 주는 피해 +[50-100]%"),
        E("damageTakenPct", MID(50, 100), scope="squad", trigger="battleStart", targets=20, range=(50, 100),
          source="받는 피해 +[50-100]%"),
    ]),
    hero("hero_027", "위효관", "무력 위협", [
        E("debuffEnemyAtkEvery", MID(20, 50), every=4, duration=2, targets=4, range=(20, 50),
          source="4칸 내 최대 12명의 적이 자신을 공격, 이들이 주는 피해 -[20-50]% (2턴)",
          note="도발은 모델링하지 않고 대상 4명의 공격력 감소만 반영."),
    ]),
    hero("hero_028", "유비_(현덕)", "인덕", [
        E("healEvery", MID(10, 20), every=4, targets=1, range=(10, 20), source="HP(%)가 가장 낮은 아군에게 최대 HP의 [10-20]% 회복"),
    ]),
    hero("hero_029", "유총", "정밀", [
        E("aoeEvery", 100, every=2, targets=1, chance=MID(20, 50), range=(20, 50), source="발사 1회당 [20-50]% 확률로 화살 1개 추가(최대 10개)",
          note="추가 화살을 2라운드마다 확률 발동하는 추가 타격으로 근사."),
    ]),
    hero("hero_030", "육손_(백언)", "연영", [
        E("aoeEvery", 80, every=3, targets=4, chance=MID(20, 50), range=(20, 50), source="불이 [20-50]% 확률로 적 방향으로 1칸 확산",
          note="확산 피해를 4명 대상 추가 타격으로 근사."),
    ]),
    hero("hero_031", "이목", "철저한 준비", [
        E("damageReductionPct", 30, scope="squad", trigger="roundsBefore", rounds=1, targets=8,
          source="공격력이 가장 높은 아군 8명 피해 감소율 30% (1턴)"),
        E("damageDealtPct", MID(30, 50), range=(30, 50), source="이후 공격 시 3턴간 공격력 [30-50]% 추가 고정 피해",
          note="추가 고정 피해를 상시 주는 피해 증가로 근사."),
    ]),
    hero("hero_032", "이사업", "용맹", [
        E("atkPerKill", 2, stacks=MID(5, 15), range=(5, 15), source="적이 사망할 때마다 공격력 +2, 회피 +3% (최대 [5-15]중첩)",
          note="회피는 반영하지 않고 공격력 중첩만 반영(중첩 상한 중간값 10)."),
    ]),
    hero("hero_033", "이유_(문우)", "독주", [
        E("aoeEvery", 100, every=3, targets=8, chance=MID(20, 50), range=(20, 50), source="독주 지속 피해의 [20-50]%를 주변 2칸 최대 8명에게 추가",
          note="독주 폭발을 3라운드마다 8명 대상 추가 타격으로 근사."),
    ]),
    hero("hero_034", "장료_(문원)", "기습", [
        E("aoeEvery", MID(20, 50), every=3, targets=8, range=(20, 50), source="대상 주변 2칸 최대 8명에게 [20-50]%×공격력 추가 피해"),
        E("damageReductionPct", 50, trigger="roundsBefore", rounds=1, source="피해 감소율 50% (1턴)"),
    ]),
    hero("hero_035", "장비_(익덕)", "포효", [
        E("aoeEvery", MID(40, 70), every=4, targets=8, range=(40, 70), source="돌격 유효 피해의 [40-70]%를 2칸 내 최대 8명에게 추가"),
        E("stunEvery", 1, every=4, duration=3, targets=1, source="3턴 동안 움직이지 못하도록 두려움",
          note="두려움을 기절로 근사(대상 1명)."),
    ]),
    hero("hero_036", "장합_(준예)", "겁주기", [
        E("damageDealtPct", MID(10, 30), range=(10, 30), source="투사 피해 +[10-30]%"),
        E("stunEvery", 1, every=4, duration=2, targets=1, source="처치 시 주변 1칸 최대 4명 공포(2턴)",
          note="처치 발동을 4라운드마다로 근사."),
    ]),
    hero("hero_037", "전위", "분기", [
        E("rampOnRageGain", 1, stacks=MID(20, 50), range=(20, 50), source="분노치가 1 상승할 때마다 공격력 +1 (최대 [20-50]중첩)",
          note="분노 획득마다 1중첩, 중첩 상한 중간값(35)."),
    ]),
    hero("hero_038", "정교금_(의정)", "삼단 강타", [
        E("aoeEvery", 50, every=3, targets=1, source="첫 공격 피해 +50%"),
        E("healEvery", 5, every=3, targets=1, source="적중 1명당 최대 HP의 5% 회복"),
        E("maxHpDamageOnHit", MID(10, 30), every=3, targets=1, range=(10, 30), source="이미 손실한 HP의 [10-30]% 추가 고정 피해"),
    ]),
    hero("hero_039", "조운_(자룡)", "용의 기운", [
        E("rampOnHitTaken", MID(10, 20), range=(10, 20), stacks=10, source="회피 성공마다 다음 공격 피해 +[10-20]%",
          note="회피를 받는 피해 감소로 대체하고, 피격마다 주는 피해 중첩으로 근사."),
        E("damageReductionPct", 10, source="임의 회피율 +10%"),
    ]),
    hero("hero_040", "조인_(자효)", "강인", [
        E("hpPerHitTaken", 8, stacks=MID(20, 50), range=(20, 50), source="공격 피해를 입을 때마다 최대 HP +8 (최대 [20-50]중첩)",
          extra={"healPctMaxHpAtMax": 1}),
    ]),
    hero("hero_041", "조조_(맹덕)", "효웅", [
        E("hpFlat", 10, scope="squad", trigger="battleStart", targets=20, source="사기 1스택당 최대 HP +10 (최대 [10-20]스택)",
          extra={"maxStacks": MID(10, 20)}),
        E("atkFlat", 1, scope="squad", trigger="battleStart", targets=20, source="사기 1스택당 공격력 +1",
          note="중첩 상한 중간값(15스택)의 1스택 값만 반영."),
    ]),
    hero("hero_042", "조휴_(문열)", "저격", [
        E("damageDealtPct", MID(10, 30), range=(10, 30), source="최대 사거리 대상에게 주는 피해 +[10-30]%"),
    ]),
    hero("hero_043", "주원장", "홍무", [
        E("damageDealtPct", 50, scope="squad", targets=20, source="정염 위 아군 피해 +50%",
          note="정염 생성 조건을 생략하고 상시 아군 피해 증가로 근사."),
        E("regenPctMaxHp", 5, source="정염 위에서 매 턴 최대 HP 5% 회복"),
    ]),
    hero("hero_044", "주유_(공근)", "사슬", [
        E("aoeEvery", MID(30, 50), every=3, targets=8, range=(30, 50), source="연결된 대상이 피해를 입으면 다른 대상도 [30-50]% 피해",
          note="연쇄 피해를 3라운드마다 8명 대상 추가 타격으로 근사."),
    ]),
    hero("hero_045", "주태_(유평)", "원조", [
        E("damageReductionPct", MID(10, 30), scope="squad", targets=20, range=(10, 30), source="5칸 내 아군 피해의 [10-30]%를 대신 감당",
          note="대신 받는 피해를 아군 피해 감소로 근사."),
        E("healEvery", 20, every=5, targets=1, source="빈사 시 최대 HP의 20% 회복"),
    ]),
    hero("hero_046", "진경_(숙보)", "적장 참수", [
        E("aoeEvery", 200, every=3, targets=1, source="돌진 [200%×공격력] 피해"),
        E("maxHpDamageOnHit", MID(15, 30), every=3, targets=1, range=(15, 30), source="다음 2회 일반 공격에 [대상 최대 HP*[15-30]%] 추가 피해"),
        E("damageReductionPct", 20, source="받아넘기기 확률 +20%"),
    ]),
    hero("hero_047", "진도_(숙지)", "공동 소망", [
        E("damageDealtPct", 10, source="군대 총 공격력의 10% 추가 피해",
          note="추가 피해를 주는 피해 +10%로 근사."),
    ]),
    hero("hero_048", "진양옥_(정소)", "회수창", [
        E("aoeEvery", MID(100, 150), every=3, targets=1, range=(100, 150), source="회수 시 [100-150]%×공격력 피해",
          note="창 투사·회수 2턴 주기를 3라운드마다 1회로 근사."),
    ]),
    hero("hero_049", "채문희", "비가", [
        E("healEvery", 5, every=3, targets=3, source="HP가 가장 낮은 아군 3명에게 최대 HP 5% 회복"),
        E("damageDealtPct", 30, trigger="roundsBefore", rounds=3, source="[50-100]% 확률로 공격 시 공격력 30% 고정 피해 (3턴)",
          note="확률 발동을 3턴간 주는 피해 +30%로 근사."),
    ]),
    hero("hero_050", "초선", "폐월", [
        E("stunEvery", 1, every=4, duration=2, targets=1, source="4턴마다 공격력이 가장 높은 적 1명 매혹(2턴)",
          note="매혹을 기절로 근사(아군 공격 전환은 모델링하지 않음)."),
    ]),
    hero("hero_051", "태사자_(자의)", "신속", [
        E("aoeEvery", 100, every=3, targets=1, chance=MID(20, 40), range=(20, 40), source="[20-40]% 확률로 분노 최대 + 1턴 추가 행동",
          note="추가 행동을 3라운드마다 확률 추가 타격으로 근사."),
    ]),
    hero("hero_052", "하후돈_(원양)", "강직", [
        E("regenPctMaxHp", 3, source="누적 피해 10% 초과 시 다음 턴 최대 HP 3% 회복"),
        E("damageReductionPct", MID(10, 20), range=(10, 20), source="받는 피해의 [10-20]%를 반사",
          note="반사 피해를 받는 피해 감소로 근사(엔진에 반사 피해 없음)."),
    ]),
    hero("hero_053", "하후연_(묘재)", "급습", [
        E("rampOnMove", 5, stacks=MID(10, 20), range=(10, 20), source="1칸 이동할 때마다 주는 피해 +5% (최대 [10-20]중첩)",
          note="공격하지 않은 턴에 초기화."),
    ]),
    hero("hero_054", "한당_(의공)", "원비", [
        E("damageDealtPct", MID(30, 50), range=(30, 50), source="현재 분노×[30-50]% 추가 고정 피해",
          note="분노 연동을 상시 주는 피해 증가로 근사."),
    ]),
    hero("hero_055", "항우", "패왕", [
        E("aoeEvery", 100, every=3, targets=4, range=(5, 10), source="스위프 피해가 ([5-10]×적중 대상 수)% 증가",
          note="대상 수 배율을 4명 대상 추가 타격으로 근사."),
        E("stunEvery", 1, every=5, duration=1, targets=1, source="1턴 동안 이동 불가"),
    ]),
    hero("hero_056", "허성_(문향)", "비호", [
        E("lifestealPct", MID(10, 30), scope="squad", trigger="roundsBefore", rounds=5, targets=10, range=(10, 30),
          source="최대 10명 아군 흡혈 [10-30]% (5턴)"),
        E("shieldPct", 10, scope="squad", trigger="battleStart", targets=10, source="보호막 부여"),
    ]),
    hero("hero_057", "허저_(중강)", "호치", [
        E("atkPctDecay", MID(100, 200), range=(100, 200), source="충돌 후 공격력 +[100-200]%, 매턴 20%씩 감소",
          extra={"decayPerRoundPct": 20}),
        E("damageDealtPct", 30, trigger="hpBelow", threshold=50, source="HP 50% 미만 시 주는 피해 +30%"),
    ]),
    hero("hero_058", "황개_(공복)", "고육책", [
        E("selfHpCostPct", 20, trigger="battleStart", source="첫 턴 자신 최대 HP의 20% 감소"),
        E("shieldPct", MID(20, 50), scope="squad", trigger="battleStart", targets=30, range=(20, 50), source="가장 가까운 30명 아군과 자신에게 [20-50]% 보호막"),
        E("atkPct", 10, scope="squad", trigger="battleStart", targets=30, source="공격력 10% 증가"),
    ]),
    hero("hero_059", "황충_(한승)", "명사수", [
        E("executeBelow", MID(15, 30), source="대상 HP 60% 미만이면 [15-30]% 확률 즉시 처치, 30% 미만이면 2배",
          extra={"hpPct": 60, "chancePct": MID(15, 30), "doubleBelowPct": 30}),
    ]),
]


def main():
    heroes_json = json.load(open(os.path.join(SPECS, "heroes.json"), encoding="utf-8"))
    known = {h["id"]: h for h in heroes_json["heroes"]}
    missing = [h for h in known if h not in {e["id"] for e in HEROES}]
    extra = [e["id"] for e in HEROES if e["id"] not in known]
    if missing or extra:
        raise SystemExit(f"hero-effects 표가 heroes.json 과 맞지 않습니다. missing={missing} extra={extra}")

    by_id = {e["id"]: e for e in HEROES}
    entries = []
    for h in heroes_json["heroes"]:
        base = by_id[h["id"]]
        entries.append({
            "id": h["id"],
            "name": h["name"],
            "skillName": (h.get("skill") or {}).get("name"),
            "effects": base["effects"],
            "notes": base["notes"],
        })

    out = {
        "specVersion": "1.0.0",
        "provenance": "design",
        "source": {
            "derivedFrom": ["heroes.json skill.name/description", "docs/PLAN.md §7 M3 영웅 스킬 수치 효과"],
            "note": "원작은 영웅 스킬의 발동 조건·중첩 상한 일부를 공개하지 않는다. 이 파일은 문장에 적힌 수치를 오토배틀 엔진이 계산할 수 있게 해석한 설계값이며, 원문 문장은 heroes.json 에 그대로 남아 있다. 범위([a-b])는 중간값을 쓰고 range 에 원문 범위를 보존한다.",
        },
        "rangePolicy": "midpoint",
        "heroes": entries,
    }
    path = os.path.join(SPECS, "hero-effects.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"wrote {path}: {len(entries)} heroes, {sum(len(e['effects']) for e in entries)} effects")


if __name__ == "__main__":
    main()
