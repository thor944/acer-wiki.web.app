#!/usr/bin/env python3
"""
장비 효과 수치 해석표(data/specs/equipment-effects.json)를 만든다. (M4)

- `equipment.json` 의 effectText(원문)는 그대로 두고, 문장을 전투 효과(src/core/effects.ts kind)로
  옮긴 설계값이다(provenance: design).
- 범위([a-b])가 있는 수치는 `range` 를 남긴다. 장비를 제작할 때 인스턴스마다 0~1 의 굴림값을
  하나 정해 모든 range 에 같이 적용한다(원작: 장비 스펙은 제작 시 범위 안에서 무작위).
  `value` 는 범위 중간값(미리보기·굴림값이 없을 때)이다.
- `perLevel` 은 '자신 레벨' 비례 항이다: 실제 값 = value + perLevel × 병사 레벨.
- `growth` 는 명광 갑옷·백참도처럼 재제작마다 +1% 씩 자라는 속성이다(최대 50회).
- `inert` 는 그리드·특수 상태가 필요해 아직 재현하지 않는 효과이며 사유를 적는다.

실행: python3 tools/build_equipment_effects.py
"""

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECS = os.path.join(ROOT, "data", "specs")

MID = lambda a, b: round((a + b) / 2, 2) if (a + b) % 2 else (a + b) // 2  # noqa: E731


def E(kind, value=None, *, rng=None, chance=None, chance_rng=None, threshold=None, rounds=None,
      every=None, targets=None, extra=None, extra_rng=None, per_level=None, note=None):
    out = {"kind": kind, "scope": "unit"}
    if rng is not None:
        out["range"] = list(rng)
        value = MID(*rng) if value is None else value
    out["value"] = value if value is not None else 0
    if chance_rng is not None:
        out["chanceRange"] = list(chance_rng)
        chance = MID(*chance_rng)
    if chance is not None:
        out["chancePct"] = chance
    if threshold is not None:
        out["thresholdPct"] = threshold
    if rounds is not None:
        out["rounds"] = rounds
    if every is not None:
        out["everyRounds"] = every
    if targets is not None:
        out["targets"] = targets
    if extra_rng is not None:
        out["extraRange"] = list(extra_rng)
        extra = MID(*extra_rng)
    if extra is not None:
        out["extra"] = extra
    if per_level is not None:
        out["perLevel"] = per_level
    if note:
        out["note"] = note
    return out


def INERT(reason):
    return {"inert": reason}


GRID = "그리드 전장(칸 단위 배치) 단계에서 연결합니다"

TABLE = {
    # ── 일반 장비 ──────────────────────────────────────────────────────────
    "eq_001": [E("killSplashAtkPct", rng=(50, 100), targets=8)],
    "eq_002": [E("maxHpFixedPct", 2, chance_rng=(15, 35), per_level=1,
                 note="원거리 대상 (1+레벨)% 감소 규칙은 단순화해 근접 기준 비율을 쓴다")],
    "eq_005": [E("splashAtkPct", rng=(30, 60), targets=4)],
    "eq_008": [E("targetAtkBonusPct", 0, per_level=6, note="([4-8]×레벨)% × 대상 공격력 — 중간값 6 사용")],
    "eq_009": [E("firstBelowHeal", 30, threshold=50, extra_rng=(5, 15),
                 note="extra = 보호막(최대 HP %)")],
    "eq_010": INERT("군기 드롭(전장 위치 오브젝트)은 " + GRID),
    "eq_011": INERT("피해 상한·이연 피해는 M5 밸런싱에서 연결합니다"),
    "eq_014": [E("currentHpBonusPct", rng=(1, 5))],
    "eq_015": [E("fixedConvertPct", rng=(20, 50))],
    "eq_017": [E("rangedTakenPct", rng=(-60, -30), note="HP 50% 미만 시 절반 — 단순화해 상시 적용")],
    "eq_019": [E("firstBelowBoost", 0, threshold=50, extra_rng=(10, 30), per_level=3,
                 note="value = 공격력 +(3×레벨), extra = 흡혈 %")],
    "eq_023": [E("growth", 0, note="재제작마다 최대 HP·피해 감소율 중 하나 +1% (최대 50회)")],
    "eq_024": [E("extraActionPct", rng=(5, 25), note="확률적으로 같은 라운드에 한 번 더 행동")],
    "eq_026": [E("meleeTakenPct", rng=(-35, -10), note="HP 50% 미만 시 두 배 — 단순화해 상시 적용")],
    "eq_028": [E("newTargetDealtPct", rng=(20, 50))],
    "eq_029": [E("growth", 0, note="재제작마다 공격력·흡혈률 중 하나 +1% (최대 50회)")],
    "eq_030": [E("skillHealSelf", 4, extra=40, note="value = 최대 HP %, extra = 공격력 %"),
               E("rageOnHitTakenPct", rng=(30, 50))],
    "eq_031": INERT("분심(지속 피해·확산)은 상태이상 단계에서 연결합니다"),
    "eq_033": [E("flatDamageTaken", 5, note="중첩 감소는 단순화해 고정 -5 만 적용")],
    "eq_036": [E("regenPctMaxHp", rng=(1, 4))],
    "eq_037": INERT("계절 성장은 겨울 결산(M5)에서 연결합니다"),
    "eq_039": [E("rageOnAttack", 1), E("skillRageRefundPct", 50, chance_rng=(20, 50))],
    "eq_042": [E("startShieldAlliesPctMaxHp", rng=(5, 10), targets=3,
                 note="액티브 스킬 1회 방어는 단순화해 생략")],
    "eq_043": [E("atkPct", rng=(10, 20), note="턴마다 +1% 중첩은 생략")],
    "eq_044": [E("dealtPct", rng=(20, 50)), E("ignoreReductionPct", 20), E("takenPct", 100)],
    "eq_045": [E("rangeBonus", 1), E("ignoreEvasionPct", rng=(30, 70))],
    "eq_050": [E("shieldEvery", 4, every=3), E("shieldBonusPct", rng=(20, 50))],
    "eq_051": [E("hpPct", rng=(10, 20)), E("healAlliesEvery", 20, every=5, targets=5,
                                             note="자신 + 주변 최대 4명, 잃은 HP 20%")],
    "eq_052": [E("atkPct", rng=(5, 15)), E("takenPct", rng=(-15, -5),
                                           note="두 효과 중 하나 2배 강화는 공격력 쪽으로 고정")],
    "eq_053": [E("healOnAttack", rng=(4, 10), note="40% 아군 회복·원거리 반감은 단순화")],
    "eq_054": [E("turnStartAoeMaxHpPct", 4, chance_rng=(20, 50), targets=4)],
    "eq_055": [E("reflectFlat", 5, chance_rng=(20, 40), extra=1, note="extra = 최대 HP 50당 +1")],
    "eq_056": [E("stunOnFixedTakenPct", rng=(10, 35))],
    "eq_057": [E("newTargetMaxHpFixedPct", rng=(10, 25), extra=40, note="extra = 피해량의 보호막 %")],
    "eq_058": [E("executeBelowPct", rng=(5, 20), extra=1, note="extra = 처치 시 공격력 +")],
    "eq_059": [E("reductionPerHitTaken", 4, extra=12, note="extra = 최대 중첩([10-15] 중간값)")],
    "eq_061": [E("lifestealPerHitTaken", rng=(4, 10), extra=60, note="extra = 최대 흡혈 %")],
    "eq_062": [E("shieldOnHitMaxHpPct", 4, chance_rng=(50, 80), per_level=1)],
    "eq_063": [E("critChancePct", rng=(20, 40), extra_rng=(150, 180), note="extra = 치명타 피해 %")],
    "eq_064": [E("evasionPct", rng=(10, 35))],
    "eq_065": [E("takenBeforeRoundPct", rng=(-80, -40), rounds=5), E("takenAfterRoundPct", 50, rounds=5)],
    "eq_066": [E("lifestealToShield", rng=(10, 50), extra=6,
                 note="value = 흡혈 %, extra × 레벨 = 보호막 상한")],
    # ── 전용 무기(액티브 스킬 강화) ────────────────────────────────────────
    "ex_003": INERT("격퇴(칸 밀어내기)는 " + GRID),
    "ex_004": [E("skillShieldPerTarget", 6)],
    "ex_006": [E("nextAttackOnHitTakenPct", 3)],
    "ex_007": [E("vsMeleeAtkPct", 20)],
    "ex_012": [E("skillExtraPerAllyLevel", 1, extra=40, note="(아군 병사 수, 최대 40) × 레벨")],
    "ex_013": [E("startShieldPctMaxHp", 5, note="보호막 부여 시 +최대 HP 5% → 전투 시작 보호막으로 단순화")],
    "ex_016": INERT("도약 베기 연속 시전은 " + GRID),
    "ex_018": INERT("손도끼 튕김은 " + GRID),
    "ex_020": [E("skillStunChancePct", 0, per_level=10, rounds=1)],
    "ex_021": [E("skillStunChancePct", 100, rounds=1)],
    "ex_022": [E("firstAttacksDealtPct", 20, rounds=3, note="'최대 피해' 를 +20% 로 환산(설계값)")],
    "ex_025": INERT("방어 자세(주변 적 수)는 " + GRID),
    "ex_027": [E("skillRageAllies", 1, note="분노가 절반 미만인 아군 분노 +1")],
    "ex_032": [E("skillHealArmyFlat", 1, per_level=1)],
    "ex_034": [E("skillBonusMaxHpPct", 5)],
    "ex_035": [E("evasionPct", 30, note="거리당 -10% 는 단순화")],
    "ex_038": INERT("받아넘기기는 " + GRID),
    "ex_040": INERT("출혈 회복은 상태이상 단계에서 연결합니다"),
    "ex_041": INERT("찍기 비축은 " + GRID),
    "ex_046": [E("skillDisarmPct", 30, rounds=2, targets=4, note="무장 해제 = 2턴간 공격력 -30%(설계값)")],
    "ex_047": [E("skillTargetsBonus", 1, note="추가 공격 대상 4명 → 스킬 대상 +1")],
    "ex_048": [E("skillLifestealPct", 20)],
    "ex_049": [E("evasionOnHitPct", 15, rounds=3)],
    "ex_060": INERT("화염 연쇄는 상태이상 단계에서 연결합니다"),
}


def build():
    equipment = json.load(open(os.path.join(SPECS, "equipment.json"), encoding="utf-8"))["equipment"]
    items = []
    mapped = 0
    for item in equipment:
        row = TABLE.get(item["id"])
        entry = {"id": item["id"], "name": item["name"], "kind": item["kind"], "source": item["effectText"]}
        if row is None:
            entry["effects"] = []
            entry["inert"] = "해석표에 없음"
        elif isinstance(row, dict):
            entry["effects"] = []
            entry["inert"] = row["inert"]
        else:
            entry["effects"] = row
            mapped += 1
        items.append(entry)
    doc = {
        "specVersion": "1.0.0",
        "provenance": "design",
        "source": {"equipment": "data/specs/equipment.json effectText", "generator": "tools/build_equipment_effects.py"},
        "notes": [
            "effectText 를 전투 효과로 해석한 설계값이다. range 는 제작 굴림값(0~1)으로 보간한다.",
            "원작 규칙: 대전마다 일반 장비 효과 중 8가지가 등장하고, 제작 시 그중 2가지가 선택된다(management.json craft).",
        ],
        "coverage": {"total": len(equipment), "mapped": mapped},
        "items": items,
    }
    with open(os.path.join(SPECS, "equipment-effects.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"equipment-effects.json: {mapped}/{len(equipment)} 장비 효과 수치화")


if __name__ == "__main__":
    build()
