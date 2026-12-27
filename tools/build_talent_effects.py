#!/usr/bin/env python3
"""
영웅 재능 수치 효과 해석표(data/specs/talent-effects.json)를 만든다. (M4)

원칙
- `heroes.json` 의 재능 문장(원문 그대로)은 건드리지 않는다. 이 파일은 문장을
  오토배틀 엔진이 읽을 수 있는 **전투 효과(combat effect)** 로 해석한 설계값이다
  (provenance: design). 엔진은 `src/core/effects.ts` 가 같은 kind 어휘로 읽는다.
- 문장은 "주어 + 서술" 로 나눈다.
    주어  병사(장검)·기병(창)·중기병·사냥꾼 → 그 병종(soldierId)
          창병·방패병·궁병·기병           → 그 병과(classId)
          영웅                             → 영웅이 빙의한 부대
          전체 아군·아군 전원·모든 아군     → 아군 전체
  주어가 병종/병과면 효과는 **출전 부대 중 조건에 맞는 부대 전체**에 붙는다(원작에서
  영웅 재능은 그 영웅이 이끄는 군대의 병사에게 적용된다).
- 서술은 아래 PREDICATES 정규식으로 수치 효과에 대응시킨다. 대응이 없으면
  `inert` 로 남기고 사유를 적는다(대부분 병종 고유 스킬의 세부 동작 — 그리드 전장 필요).

실행: python3 tools/build_talent_effects.py
"""

import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECS = os.path.join(ROOT, "data", "specs")

N = r"(\d+(?:\.\d+)?)"

CLASS_NAMES = {"창병": "spear", "방패병": "shield", "궁병": "bow", "기병": "cavalry"}
ARMY_SUBJECTS = ["전체 아군", "아군 전원", "모든 아군", "아군 전체", "전체 병사들", "전체 병사"]

# 고유 스킬 세부 동작(그리드·특수 상태)이라 현재 엔진에서 재현하지 않는 키워드.
SKILL_SPECIFIC = [
    "난무", "찌르기", "연사", "손도끼", "방어 자세", "방어자세", "활시위", "투창", "투사", "불길", "화염",
    "불화살", "도약 베기", "찍기", "스위프", "충돌", "돌격", "돌파", "차단", "지진 해머", "분산 사격",
    "격려", "격퇴", "침묵", "중독", "출혈", "무장 해제", "전용 장비", "전속 장비", "보호막을 부여",
    "보호막에 피해", "보호막을 파괴", "압도 효과", "주변에 아군이 없", "건물", "칸 이동할 때마다",
    "사격을", "분노치를 상한을 초과", "적이 전사할 시", "아군이 전사할 시", "HP를 N% 잃을 때마다",
]


def num(s):
    v = float(s)
    return int(v) if v.is_integer() else v


def soldier_lookup():
    soldiers = json.load(open(os.path.join(SPECS, "soldiers.json"), encoding="utf-8"))["soldiers"]
    return {norm_name(s["name"]): s["id"] for s in soldiers}


def norm_name(name):
    """'칼&방패'·'칼과 방패' → '칼방패' 처럼 표기 차이를 지운다."""
    compact = re.sub(r"[\s&]", "", name)
    return re.sub(r"(?<=\S)[과와](?=방패$)", "", compact)


SOLDIERS = soldier_lookup()


def soldier_id(name):
    key = norm_name(name)
    if key in SOLDIERS:
        return SOLDIERS[key]
    if ("기병" + key) in SOLDIERS:
        return SOLDIERS["기병" + key]
    return None


def split_subject(text):
    """(subject dict, rest) — subject: {scope, soldierId?, classId?}."""
    t = text.strip()
    m = re.match(r"^병사\(([^)]+)\)\s*", t)
    if m:
        sid = soldier_id(m.group(1))
        if sid:
            return {"scope": "army", "soldierId": sid}, t[m.end():]
    m = re.match(r"^기병\(([^)]+)\)\s*", t)
    if m:
        sid = soldier_id(m.group(1))
        if sid:
            return {"scope": "army", "soldierId": sid}, t[m.end():]
    for name in ("중기병", "사냥꾼"):
        if t.startswith(name):
            return {"scope": "army", "soldierId": soldier_id(name)}, t[len(name):]
    for name in ARMY_SUBJECTS:
        if t.startswith(name):
            return {"scope": "army"}, t[len(name):]
    if t.startswith("영웅"):
        return {"scope": "unit"}, t[len("영웅"):]
    for name, cid in CLASS_NAMES.items():
        if t.startswith(name):
            return {"scope": "army", "classId": cid}, t[len(name):]
    return None, t


def strip_particle(rest):
    return re.sub(r"^\s*(이\(가\)|의|이|가|은|는|에게|)\s*", "", rest).strip()


def eff(kind, value, **extra):
    out = {"kind": kind, "value": value}
    out.update({k: v for k, v in extra.items() if v is not None})
    return out


# (정규식, 효과 생성 함수) — 순서대로 첫 일치를 쓴다. 정규식은 주어·조사를 뗀 서술부에 맞춘다.
PREDICATES = [
    (rf"^공격력 \+{N}%$", lambda m: [eff("atkPct", num(m[1]))]),
    (rf"^공격력 \+{N}$", lambda m: [eff("atkFlat", num(m[1]))]),
    (rf"^공격력이 {N}, 피해 감소율이 {N}% 증가한다$", lambda m: [eff("atkFlat", num(m[1])), eff("damageReductionPct", num(m[2]))]),
    (rf"^(?:최대 )?HP ?\+{N}%$", lambda m: [eff("hpPct", num(m[1]))]),
    (rf"^(?:최대 )?HP ?\+{N}$", lambda m: [eff("hpFlat", num(m[1]))]),
    (rf"^최대 HP \+{N}, 공격력 \+{N}$", lambda m: [eff("hpFlat", num(m[1])), eff("atkFlat", num(m[2]))]),
    (rf"^주는 피해(?:가)? \+?{N}%(?: 증가한다)?$", lambda m: [eff("dealtPct", num(m[1]))]),
    (rf"^받는 피해(?:가)? -{N}%$", lambda m: [eff("takenPct", -num(m[1]))]),
    (rf"^받는 피해 -{N}$", lambda m: [eff("flatDamageTaken", num(m[1]))]),
    (rf"^주는 피해(?:가)? \+?{N}%(?: 증가하고)?, 받는 피해(?:가)? -?{N}%(?: 감소한다)?$",
     lambda m: [eff("dealtPct", num(m[1])), eff("takenPct", -num(m[2]))]),
    (rf"^공격력 \+{N}%, 주는 피해 \+{N}%$", lambda m: [eff("atkPct", num(m[1])), eff("dealtPct", num(m[2]))]),
    (rf"^최대 분노치 \+{N}, 주는 피해 \+{N}%$", lambda m: [eff("rageMaxDelta", num(m[1])), eff("dealtPct", num(m[2]))]),
    (rf"^턴당 HP를 ?{N} ?회복한다$", lambda m: [eff("regenFlat", num(m[1]))]),
    (rf"^HP를 {N} 회복한다$", lambda m: [eff("regenFlat", num(m[1]))]),
    (rf"^스킬 시전 후,? 분노(?:치)?(?:가)? {N} 보류(?:된다)?$", lambda m: [eff("rageRetainOnSkill", num(m[1]))]),
    (rf"^흡혈률 \+{N}%$", lambda m: [eff("lifestealPct", num(m[1]))]),
    (rf"^회피률 \+{N}%$", lambda m: [eff("evasionPct", num(m[1]))]),
    (rf"^회피(?:률|율)을 \+?{N}% 무시한다$", lambda m: [eff("ignoreEvasionPct", num(m[1]))]),
    (rf"^임의 회피 \+{N}%, 회피 후 분노치 \+{N}$", lambda m: [eff("evasionPct", num(m[1])), eff("rageOnEvade", num(m[2]))]),
    (rf"^최대 분노치 -{N}$", lambda m: [eff("rageMaxDelta", -num(m[1]))]),
    (rf"^최대 분노치 -{N}%$", lambda m: [eff("rageMaxPct", -num(m[1]))]),
    (rf"^대상을 처치할 시 공격력 \+{N}$", lambda m: [eff("atkPerKill", num(m[1]), maxStacks=20)]),
    (rf"^공격을 시전할 시, 이미 잃은 HP {N}%당 이번에 주는 피해 \+{N}%$",
     lambda m: [eff("missingHpDealtPct", round(num(m[2]) / num(m[1]), 4))]),
    (rf"^받는 HP 회복 효과 \+{N}%$", lambda m: [eff("healReceivedPct", num(m[1]))]),
    (rf"^공격 범위 \+{N}$", lambda m: [eff("rangeBonus", num(m[1]))]),
    (rf"^이동 범위 \+{N}$", lambda m: [eff("moveBonus", num(m[1]))]),
    (rf"^과 대상의 거리에 따라, {N}칸당 궁병이 주는 피해가 {N}% 증가한다$",
     lambda m: [eff("distanceDealtPct", round(num(m[2]) / num(m[1]), 4))]),
    (rf"^공격 시 분노치가 {N} 추가 증가한다$", lambda m: [eff("rageOnAttack", num(m[1]))]),
    (rf"^디버프 효과를 받을 시 {N}% 확률로 해당 효과에 면역한다$", lambda m: [eff("debuffImmunityPct", num(m[1]))]),
    (rf"^매 턴마다 \[{N}%\*현재 HP\]에 해당하는 HP를 회복한다$", lambda m: [eff("regenPctCurrentHp", num(m[1]))]),
    (rf"^턴당 {N}% 확률로 {N}칸 범위 내 최대 {N}명의 적에게 \[자신 최대 HP\*{N}%\]에 해당하는 고정 피해를 추가 부여한다$",
     lambda m: [eff("turnStartAoeMaxHpPct", num(m[4]), chancePct=num(m[1]), targets=int(num(m[3])))]),
    (rf"^HP가 처음 {N}% 미만으로 떨어질 경우, \[최대 HP\*{N}%\]에 해당하는 HP를 회복한다$",
     lambda m: [eff("firstBelowHeal", num(m[2]), thresholdPct=num(m[1]))]),
    (rf"^HP가 처음 {N}% 미만으로 떨어질 경우, 최대 HP의 {N}%에 해당하는 HP를 회복한다$",
     lambda m: [eff("firstBelowHeal", num(m[2]), thresholdPct=num(m[1]))]),
    (rf"^처음으로 빈사 상태에 빠질 시, \[최대 HP\*{N}%\]에 해당하는 HP를 회복한다$",
     lambda m: [eff("firstBelowHeal", num(m[1]), thresholdPct=10, note="빈사 = HP 10% 미만으로 해석")]),
    (rf"^HP가 처음으로 {N}%로 떨어질 시 공격력 \+{N}%$",
     lambda m: [eff("firstBelowBoost", num(m[2]), thresholdPct=num(m[1]))]),
    (rf"^HP가 {N}% 미만인 상태에서 턴당 \[최대 HP\*{N}%\]에 해당하는 HP를 회복한다$",
     lambda m: [eff("regenBelowPctMaxHp", num(m[2]), thresholdPct=num(m[1]))]),
    (rf"^공격할 시, 대상에게 현재 HP의 {N}%에 해당하는 추가 피해를 입힌다$", lambda m: [eff("currentHpBonusPct", num(m[1]))]),
    (rf"^공격할 시, 대상에게 최대 HP의 {N}%에 해당하는 추가 고정 피해를 입힌다$",
     lambda m: [eff("maxHpFixedPct", num(m[1]), chancePct=100)]),
    (rf"^준 피해의 {N}%가 고정 피해로 전환된다$", lambda m: [eff("fixedConvertPct", num(m[1]))]),
    (rf"^공격 시 {N}% 확률로 \[{N}%\*공격력\]에 해당하는 고정 피해를 추가 부여한다$",
     lambda m: [eff("procFixedAtkPct", num(m[2]), chancePct=num(m[1]))]),
    (rf"^공격 시 추가로 대상 주변 {N}칸 범위 내 최대 {N}명의 적군에게 \[공격력\*{N}%\]에 해당하는 추가 고정 피해를 입힌다$",
     lambda m: [eff("splashAtkPct", num(m[3]), targets=int(num(m[2])))]),
    (rf"^공격 시 \({N}\*자신의 레벨\)에 해당하는 HP를 회복한다$", lambda m: [eff("healOnAttack", 0, perLevel=num(m[1]))]),
    (rf"^회피 성공 시 최대 HP의 {N}%에 해당하는 HP를 회복한다$", lambda m: [eff("healOnEvadePct", num(m[1]))]),
    (rf"^야외 몬스터를 공격할 시, 공격력 \+{N}%$", lambda m: [eff("dealtVsMonsterPct", num(m[1]))]),
    (rf"^기절된 대상에게 주는 피해 \+{N}%$", lambda m: [eff("dealtVsStunnedPct", num(m[1]))]),
    (r"^초기 분노치가 최대치로 적용$", lambda m: [eff("rageStartFull", 1)]),
    (rf"^보호막 효과 \+{N}%$", lambda m: [eff("shieldBonusPct", num(m[1]))]),
    (rf"^공격측으로 전투 시 공격력이 {N}% 증가한다$", lambda m: [eff("attackerAtkPct", num(m[1]))]),
    (rf"^첫 {N}회의 공격으로 주는 피해가 {N}% 증가한다$",
     lambda m: [eff("firstAttacksDealtPct", num(m[2]), rounds=int(num(m[1])))]),
    (rf"^HP가 최대치인 상태에서 주는 피해가 {N}% 증가한다$", lambda m: [eff("dealtAtFullHpPct", num(m[1]))]),
    (rf"^피해 감소율 \+{N}%$", lambda m: [eff("damageReductionPct", num(m[1]))]),
    (rf"^피해 감면율을 {N}% 무시한다$", lambda m: [eff("ignoreReductionPct", num(m[1]))]),
    (rf"^HP가 {N}% 이상 남은 대상에게 주는 피해 \+{N}%$",
     lambda m: [eff("dealtVsHighHpPct", num(m[2]), thresholdPct=num(m[1]))]),
    (rf"^공격력이 자신보다 낮은 대상에게 주는 피해 \+{N}%$", lambda m: [eff("dealtVsLowerAtkPct", num(m[1]))]),
    (rf"^전투 돌입 후 첫 {N}턴간 받는 피해가 {N}% 감소한다$",
     lambda m: [eff("takenBeforeRoundPct", -num(m[2]), rounds=int(num(m[1])))]),
    (rf"^공격 받을 때 {N}% 확률로 최대 HP {N}%의 추가 고정 피해를 공격자에게 반사한다$",
     lambda m: [eff("reflectMaxHpPct", num(m[2]), chancePct=num(m[1]))]),
    (rf"^피해를 받을 시, 공격자의 공격력이 자신보다 더 높을 경우, 해당 피해는 {N}%감소되어 적용된다$",
     lambda m: [eff("takenVsHigherAtkPct", -num(m[1]))]),
    (rf"^이 주는 피해 \+{N}%$", lambda m: [eff("dealtPct", num(m[1]))]),
    (rf"^이 받는 피해 -{N}%$", lambda m: [eff("takenPct", -num(m[1]))]),
    (rf"^이\(가\) 영웅에게 주는 피해 \+{N}%$", lambda m: [eff("dealtVsHeroPct", num(m[1]))]),
]

# 주어 뒤 서술이 아니라 문장 전체로 맞추는 규칙(주어가 문장 가운데에 있는 경우).
WHOLE = [
    (rf"^교전 {N}분 경과 후, 전체 병사들이 부여하는 피해 \+{N}%$",
     lambda m: ({"scope": "army"}, [eff("dealtAfterRoundPct", num(m[2]), rounds=int(num(m[1])) * 2,
                                         note="교전 1분 = 2라운드로 환산(설계값)")])),
    (rf"^적군 병사가 아군보다 많을 경우, 전체 아군 병사가 주는 피해 \+{N}%$",
     lambda m: ({"scope": "army"}, [eff("dealtWhenOutnumberedPct", num(m[1]))])),
    (rf"^턴 시작 시마다 아군 전체는 HP를 {N} 회복한다$",
     lambda m: ({"scope": "army"}, [eff("regenFlat", num(m[1]))])),
    # ── 재능 ④-1 일반 조건(2026-12-27): 병종 스킬 없이 엔진 조건으로 재현 ──
    (rf"^(기병\(창\))이 피격당해 고정 피해를 받을 시, 그 피해의 {N}%에 해당하는 HP를 회복한다$",
     lambda m: (subj(m[1]), [eff("healOnFixedTakenPct", num(m[2]))])),
    (rf"^(병사\(도끼&방패\))가 HP를 {N}% 잃을 때마다 흡혈을 {N}% 획득한다$",
     lambda m: (subj(m[1]), [eff("lifestealPerMissingHp", num(m[3]), extra=num(m[2]))])),
    (rf"^(기병\(도끼\))이 공격을 {N}회 진행할 때마다 해당 회차 공격으로 주는 피해가 {N}% 증가한다$",
     lambda m: (subj(m[1]), [eff("everyNthAttackDealtPct", num(m[3]), everyRounds=int(num(m[2])))])),
    (rf"^(병사\(칼&방패\))가 보호막 보유 시 받는 피해가 {N}% 감소한다$",
     lambda m: (subj(m[1]), [eff("takenWhileShieldedPct", -num(m[2]))])),
    (rf"^(기병\(활\))의 분노치가 가득 찬 후, 다음 공격으로 주는 피해가 {N}% 증가한다$",
     lambda m: (subj(m[1]), [eff("dealtOnFullRagePct", num(m[2]))])),
    (rf"^(기병)이 주변에 아군이 없는 대상에게 주는 피해 \+{N}%$",
     lambda m: (subj(m[1]), [eff("dealtVsIsolatedPct", num(m[2]))])),
    (rf"^(방패병) 주변에 아군이 없을 시 받는 피해 -{N}%$",
     lambda m: (subj(m[1]), [eff("takenWhenIsolatedPct", -num(m[2]))])),
    (rf"^(병사\(창&방패\))가 주변에 아군이 없을 시 주는 피해 -{N}%$",
     lambda m: (subj(m[1]), [eff("dealtWhenIsolatedPct", -num(m[2]))])),
    (rf"^적이 전사할 시,? {N}칸 내 최대 {N}명의 아군 공격력 \+{N} ?\(최대 {N}회 중첩 가능\)$",
     lambda m: ({"scope": "army"}, [eff("enemyDeathAtkFlat", num(m[3]), extra=num(m[1]), targets=int(num(m[2])), maxStacks=int(num(m[4])))])),
    (rf"^적이 전사할 시,? {N}칸 범위 내 HP\(%\)가 가장 낮은 아군에게 \[최대 HP\*{N}%\]에 해당하는 HP를 회복시킨다$",
     lambda m: ({"scope": "army"}, [eff("enemyDeathHealLowestPct", num(m[2]), extra=num(m[1]))])),
    (rf"^아군이 전사할 시,? {N}칸 범위 내 최대 {N}명의 최대 HP \+{N} ?\(최대 {N}회 중첩 가능\)$",
     lambda m: ({"scope": "army"}, [eff("allyDeathHpFlat", num(m[3]), extra=num(m[1]), targets=int(num(m[2])), maxStacks=int(num(m[4])))])),
    (rf"^(기병\(활\))이 1칸 이동할 때마다 공격력 \+{N}% ?\(최대 {N}회 중첩 가능\)$",
     lambda m: (subj(m[1]), [eff("atkPctPerMove", num(m[2]), maxStacks=int(num(m[3])))])),
    (r"^모든 아군이 분노치를 상한을 초과하도록 획득할 수 있다$",
     lambda m: ({"scope": "army"}, [eff("rageOverflow", 1)])),
    (rf"^아군 전원이 {N}% 확률로 건물의 공격을 회피한다$",
     lambda m: ({"scope": "army"}, [eff("evadeBuildingPct", num(m[1]))])),
    (r"^(기병\(도끼\))이 대상의 보호막에 피해를 줄 시, 피해량에 해당하는 보호막을 획득한다$",
     lambda m: (subj(m[1]), [eff("shieldStealPct", 100)])),
    (rf"^(기병\(도끼\))이 보호막을 파괴할 시, 대상 주변 {N}칸 범위 내 최대 {N}명의 적에게 보호막의 {N}%에 해당하는 추가 고정 피해를 입힌다$",
     lambda m: (subj(m[1]), [eff("shieldBreakSplashPct", num(m[4]), extra=num(m[2]), targets=int(num(m[3])))])),
    (rf"^(병사\(맥도\))의 기병 압도 효과를 {N}%\(으\)로 변경한다$",
     lambda m: (subj(m[1]), [eff("counterAtkPctSet", num(m[2]))])),
    # ── 재능 ④-2 창병 스킬(2026-12-27): 찌르기·투사·무장 해제·폭풍참 출혈·난무 ──
    (rf"^(병사\(장창\))가 찌르기 공격 시전 시, HP 회복 효과는 \[{N}%\*이미 손실한 HP\]에 해당하는 값으로 변경된다$",
     lambda m: (subj(m[1]), [eff("skillHealMissingPct", num(m[2]))])),
    (rf"^(병사\(장창\))가 찌르기 공격 시전 시, 소속 군대 중 HP\(%\)가 가장 낮은 병사에게 손실된 HP의 {N}%에 해당하는 HP를 회복시킨다$",
     lambda m: (subj(m[1]), [eff("skillHealLowestAlly", num(m[2]))])),
    (rf"^(병사\(긴창\)) 투사 범위 \+{N}$", lambda m: (subj(m[1]), [eff("skillReachBonus", num(m[2]))])),
    (rf"^(병사\(긴창\))가 투사 공격으로 대상을 처치한 후 분노치 \+{N}$", lambda m: (subj(m[1]), [eff("skillKillRage", num(m[2]))])),
    (rf"^(병사\(긴창\))의 전용 장비 효과는 고정적으로 {N}명의 병사를 기준으로 계산된다$",
     lambda m: (subj(m[1]), [eff("skillAlliesFixed", num(m[2]))])),
    (rf"^(병사\(긴창\))의 투창 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("skillDealtPct", num(m[2]))])),
    (rf"^전체 아군이 무장 해제된 대상에게 주는 피해 \+{N}%$",
     lambda m: ({"scope": "army"}, [eff("dealtVsDisarmedPct", num(m[1]))])),
    (rf"^(병사\(장검\)) 전용 장비 효과가 피해량의 {N}%에 해당하는 HP를 회복하는 것으로 변경된다$",
     lambda m: (subj(m[1]), [eff("bleedHealPctSet", num(m[2]))])),
    (rf"^(병사\(장검\))가 출혈 효과 부여 시, 추가로 대상의 HP 회복 효과를 {N}% 차감한다$",
     lambda m: (subj(m[1]), [eff("bleedHealCutPct", num(m[2]))])),
    (rf"^(병사\(쌍창\)) 난무 공격 단계 \+{N}$", lambda m: (subj(m[1]), [eff("skillHitsBonus", num(m[2]))])),
    (rf"^(병사\(쌍창\))가 난무 시전 후 공격 받아넘기기 확률 \+{N}%$", lambda m: (subj(m[1]), [eff("parryPctBonus", num(m[2]))])),
    (rf"^(병사\(쌍창\))가 난무 시전 후 공격 받아넘기기 확률이 {N}% 증가하고, 받아넘기기 후 분노치가 {N} 증가한다$",
     lambda m: (subj(m[1]), [eff("parryPctBonus", num(m[2])), eff("rageOnParry", num(m[3]))])),
    (rf"^(병사\(쌍창\))의 난무 돌진 범위 \+{N}$", lambda m: (subj(m[1]), [eff("skillReachBonus", num(m[2]))])),
    (rf"^(병사\(쌍창\))의 난무 피해 \+?{N}%$", lambda m: (subj(m[1]), [eff("skillDealtPct", num(m[2]))])),
    # ── 재능 ④-3 방패병 스킬(2026-12-27): 보호막·방어 자세·돌격·지진 해머·수호의 검·손도끼 ──
    (rf"^(병사\(칼&방패\))가 추가로 {N}명의 아군에게 보호막을 부여한다$", lambda m: (subj(m[1]), [eff("skillTargetsBonus", num(m[2]))])),
    (rf"^(병사\(무거운 방패\))의 방어 자세 지속 시간 \+{N}턴$", lambda m: (subj(m[1]), [eff("skillRoundsBonus", num(m[2]))])),
    (rf"^(병사\(무거운 방패\))가 방어자세 종료 후 \[잃은 HP\*{N}%\]에 해당하는 HP를 회복한다$",
     lambda m: (subj(m[1]), [eff("stanceEndHealPct", num(m[2]))])),
    (rf"^(병사\(창&방패\))가 주는 돌격 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("skillDealtPct", num(m[2]))])),
    (rf"^(병사\(창&방패\))의 차단 횟수 \+{N}$", lambda m: (subj(m[1]), [eff("blockBonus", num(m[2]))])),
    (rf"^(병사\(망치&방패\))가 부여하는 침묵 효과 지속 시간 \+{N}턴$", lambda m: (subj(m[1]), [eff("skillRoundsBonus", num(m[2]))])),
    (rf"^(병사\(망치&방패\))가 지진 해머 시전 시 대상의 현재 분노치를 {N}% 감소시킨다$",
     lambda m: (subj(m[1]), [eff("skillRageCutPct", num(m[2]))])),
    (rf"^(병사\(검&방패\))에게 돌파가 최대 스택까지 중첩된 후 HP \+{N}%, 공격력 \+{N}%$",
     lambda m: (subj(m[1]), [eff("breakthroughFullPct", num(m[3]), extra=num(m[2]))])),
    (rf"^(병사\(검&방패\))의 전용 장비 효과 중 피해 증가량이 {N}%\(으\)로 변경된다$",
     lambda m: (subj(m[1]), [eff("nextAttackOnHitTakenSet", num(m[2]))])),
    (rf"^(병사\(도끼&방패\))가 손도끼 투척 시 손도끼가 추가로 {N}회 튕긴다\. 방패 공격으로 대상을 기절시키는 확률이 {N}% 증가한다$",
     lambda m: (subj(m[1]), [eff("skillBounceBonus", num(m[2])), eff("skillStunChancePct", num(m[3]), rounds=1)])),
    (rf"^(병사\(도끼&방패\))의 손도끼 투척 시전 선택 범위 \+{N}, 손도끼 투척의 피해 \+{N}%$",
     lambda m: (subj(m[1]), [eff("skillReachBonus", num(m[2])), eff("skillDealtPct", num(m[3]))])),
    # ── 재능 ④-4 궁병 스킬(2026-12-27): 분산 사격·연사·독화살·격려·시위 당기기·불화살 ──
    (rf"^(사냥꾼) 전용 장비 효과로 회복하는 아군 HP \+{N}$", lambda m: (subj(m[1]), [eff("skillHealArmyFlat", num(m[2]))])),
    (rf"^(병사\(강화 쇠뇌\))가 대상을 격퇴할 시, 해당 대상은 {N}턴간 이동하지 못한다$",
     lambda m: (subj(m[1]), [eff("knockbackRootRounds", num(m[2]))])),
    (rf"^(병사\(강화 쇠뇌\))가 활시위를 당긴 후, {N}턴간 사격한다$", lambda m: (subj(m[1]), [eff("drawShots", num(m[2]))])),
    (r"^(병사\(강화 쇠뇌\))의 활시위를 끝까지 당기기 효과가 항상 가장 먼 거리를 기준으로 계산된다$",
     lambda m: (subj(m[1]), [eff("drawMaxDistance", 1)])),
    (rf"^(사냥꾼)이 시전한 격려의 지속 시간 \+{N}턴$", lambda m: (subj(m[1]), [eff("skillRoundsBonus", num(m[2]))])),
    (rf"^(사냥꾼)이 격려를 시전 시 {N}% 확률로 아군의 디버프 효과를 1개 제거한다$",
     lambda m: (subj(m[1]), [eff("cleanseOnEncouragePct", num(m[2]))])),
    (rf"^전체 아군이 중독된 대상에게 주는 피해 \+{N}%$", lambda m: ({"scope": "army"}, [eff("dealtVsPoisonedPct", num(m[1]))])),
    (rf"^(병사\(독궁\))가 주는 중독 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("poisonDmgPct", num(m[2]))])),
    (rf"^(병사\(독궁\))가 부여한 중독 효과에 의한 대상 HP 회복 효과 감소량 \+{N}%$",
     lambda m: (subj(m[1]), [eff("poisonHealCutPct", num(m[2]))])),
    (rf"^(병사\(독궁\))의 전용 장비 효과 중 대상 마비 확률 \+{N}%$", lambda m: (subj(m[1]), [eff("gearStunBonusPct", num(m[2]))])),
    (rf"^(병사\(쇠뇌\))가 연사 시 {N}% 확률로 1회 추가 사격한다$", lambda m: (subj(m[1]), [eff("extraShotPct", num(m[2]))])),
    (rf"^(병사\(쇠뇌\))가 사격을 {N}회 진행할 때마다 \[{N}%대상의 최대 HP\]에 해당하는 추가 피해를 입힌다$",
     lambda m: (subj(m[1]), [eff("everyNthShotMaxHpPct", num(m[3]), everyRounds=int(num(m[2])))])),
    (rf"^(병사\(쇠뇌\))의 연사 횟수 \+{N}$", lambda m: (subj(m[1]), [eff("skillHitsBonus", num(m[2]))])),
    (rf"^(병사\(쇠뇌\)) 전속 장비의 기본 회피 확률 \+{N}%$", lambda m: (subj(m[1]), [eff("gearEvasionBonusPct", num(m[2]))])),
    (rf"^(병사\(장궁\))가 분산 사격 시 {N}% 확률로 1명의 대상을 추가로 공격한다$", lambda m: (subj(m[1]), [eff("extraTargetPct", num(m[2]))])),
    (rf"^(병사\(화궁\))의 불길 최고 레벨 \+{N}$", lambda m: (subj(m[1]), [eff("fireMaxLevelBonus", num(m[2]))])),
    (rf"^(병사\(화궁\))가 주는 화염 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("fireDmgPct", num(m[2]))])),
    (rf"^(병사\(화궁\))가 불화살 발사 시 {N}% 확률로 공격이 적군 방향으로 1칸 확산된다$", lambda m: (subj(m[1]), [eff("fireSpreadPct", num(m[2]))])),
    (rf"^아군 화염 효과 안의 대상에게 입히는 피해가 {N}% 증가한다$", lambda m: ({"scope": "army"}, [eff("dealtVsBurningPct", num(m[1]))])),
    # ── 재능 ④-5 기병 스킬(2026-12-27): 도약 베기·찍기·충돌·스위프 ──
    (rf"^(기병\(검\))의 전용 스킬 도약 베기의 연속 발동 확률 \+{N}%$", lambda m: (subj(m[1]), [eff("skillKillRecastPct", num(m[2]))])),
    (rf"^(기병\(검\))의 도약 베기 범위 \+{N}$", lambda m: (subj(m[1]), [eff("skillReachBonus", num(m[2]))])),
    (rf"^(기병\(대도\))의 찍기 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("chopDmgPct", num(m[2]))])),
    (rf"^(기병\(대도\))의 전용 장비 변경 시 보류되는 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("gearChopReserveBonusPct", num(m[2]))])),
    (rf"^(기병\(중기병\))이 충돌로 부여하는 기절 효과 지속 시간 \+{N}턴$", lambda m: (subj(m[1]), [eff("skillRoundsBonus", num(m[2]))])),
    (rf"^(중기병)의 충돌 피해가 {N}% 증가한다$", lambda m: (subj(m[1]), [eff("skillDealtPct", num(m[2]))])),
    (rf"^(기병\(창\))이 스위프 시전 시 공격 범위 내 가장 먼 대상에게 주는 피해 \+{N}%$", lambda m: (subj(m[1]), [eff("sweepFarDealtPct", num(m[2]))])),
    (rf"^(기병\(창\))이 스위프 시전 시 흡혈률이 {N}% 증가한다$", lambda m: (subj(m[1]), [eff("skillLifestealPct", num(m[2]))])),
]


def subj(prefix):
    """문장 앞 주어(병사(장검)·기병·방패병 …) → subject dict."""
    subject, _ = split_subject(prefix)
    return subject or {"scope": "unit"}


def parse_talent(text):
    t = re.sub(r"\s+", " ", text.strip())
    for pattern, fn in WHOLE:
        m = re.match(pattern, t)
        if m:
            subject, effects = fn(m)
            return subject, effects, None
    for kw in SKILL_SPECIFIC:
        if kw.replace("N", "") and kw in t:
            return None, [], f"병종 고유 동작('{kw}')은 그리드 전장 단계에서 연결합니다"
    subject, rest = split_subject(t)
    if subject is None:
        # 주어가 없는 문장("첫 20회의 공격으로 …")은 영웅이 빙의한 부대의 효과로 본다.
        subject = {"scope": "unit"}
    pred = strip_particle(rest)
    # "궁병과 대상의 거리" 처럼 조사 없이 붙는 서술은 원형 그대로도 시도한다.
    for candidate in (pred, rest.strip()):
        for pattern, fn in PREDICATES:
            m = re.match(pattern, candidate)
            if m:
                return subject, fn(m), None
    return subject, [], "현재 엔진이 지원하지 않는 서술입니다"


def build():
    heroes = json.load(open(os.path.join(SPECS, "heroes.json"), encoding="utf-8"))["heroes"]
    out_heroes = []
    total = mapped = 0
    for hero in heroes:
        tiers = {}
        for tier in ("basic", "intermediate", "advanced"):
            rows = []
            for talent in hero.get("talents", {}).get(tier, []):
                total += 1
                subject, effects, reason = parse_talent(talent["text"])
                row = {"text": talent["text"], "maxStack": talent.get("maxStack", 1)}
                if effects:
                    mapped += 1
                    for e in effects:
                        e["scope"] = subject["scope"]
                        if subject.get("soldierId"):
                            e["soldierId"] = subject["soldierId"]
                        if subject.get("classId"):
                            e["classId"] = subject["classId"]
                    row["effects"] = effects
                else:
                    row["effects"] = []
                    row["inert"] = reason
                rows.append(row)
            tiers[tier] = rows
        out_heroes.append({"id": hero["id"], "name": hero["name"], "boundSoldierId": hero.get("boundSoldierId"), "tiers": tiers})
    doc = {
        "specVersion": "1.0.0",
        "provenance": "design",
        "source": {
            "talents": "data/specs/heroes.json (talents.basic/intermediate/advanced 원문)",
            "generator": "tools/build_talent_effects.py",
        },
        "notes": [
            "재능 문장을 전투 효과(src/core/effects.ts 의 kind)로 해석한 설계값이다. 원문은 heroes.json 에 그대로 있다.",
            "scope=army 효과는 출전 부대 중 soldierId/classId 조건에 맞는 부대에, scope=unit 은 영웅이 빙의한 부대에 붙는다.",
            "inert 는 병종 고유 스킬 세부 동작(그리드 전장 필요) 등 아직 재현하지 않는 재능이며 사유를 적는다.",
        ],
        "coverage": {"total": total, "mapped": mapped},
        "heroes": out_heroes,
    }
    path = os.path.join(SPECS, "talent-effects.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"talent-effects.json: {mapped}/{total} 재능 수치화 ({mapped * 100 // max(1, total)}%)")


if __name__ == "__main__":
    build()
