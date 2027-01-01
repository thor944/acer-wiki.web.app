#!/usr/bin/env python3
"""
《9만 에이커》 위키(https://acer-wiki.web.app/) 스냅샷을 data/specs/*.json 으로 변환한다.

입력: data/sources/acer-wiki/*.md   (tools/fetch_wiki.py 로 받은 원문의 텍스트 변환본)
      data/sources/namu/*.md        (나무위키 미러: 전장 규칙·몹·식량 소비 보강)
출력: data/specs/soldiers.json, heroes.json, equipment.json, policies.json
      data/specs/monsters.json, battle.json, map.json, difficulty.json

원칙:
- 위키에서 확인된 값은 그대로 옮기고, 파싱 불가능한 서술은 raw_text 로 보존한다.
- 위키에 없는 규칙(맵·전투 수식·경제)은 design(설계값)으로 표시해 구분한다.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "sources", "acer-wiki")
OUT = os.path.join(ROOT, "data", "specs")
SPEC_VERSION = "1.0.0"
RETRIEVED = "2026-12-12"

# ---------------------------------------------------------------- 파싱 도구


def parse_page(path):
    """마크다운 페이지를 블록 목록으로 바꾼다."""
    text = open(path, encoding="utf-8").read()
    path_line = re.search(r"^#PATH (.*)$", text, re.M)
    page_path = path_line.group(1).strip() if path_line else ""
    lines = text.split("\n")
    blocks = []
    i = 0
    while i < len(lines):
        line = lines[i]
        m = re.match(r"^(#{1,6}) (.*?)(?: ​)?$", line)
        if m:
            blocks.append(("h", len(m.group(1)), m.group(2).strip()))
            i += 1
            continue
        if line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                raw = lines[i].strip()
                if not re.match(r"^\|[\s\-:|]+\|$", raw):
                    cells = [c.strip() for c in raw.strip("|").split("|")]
                    rows.append(cells)
                i += 1
            if rows:
                blocks.append(("table", rows[0], rows[1:]))
            continue
        if line.startswith("- "):
            items = []
            while i < len(lines) and lines[i].startswith("- "):
                items.append(lines[i][2:].strip())
                i += 1
            blocks.append(("list", items))
            continue
        if line.strip():
            stripped = line.strip()
            # 이미지 대체텍스트만 있는 줄은 버린다
            if re.fullmatch(r"(!\[[^\]]*\])+", stripped):
                i += 1
                continue
            blocks.append(("p", stripped))
        i += 1
    return page_path, blocks


def find_table(blocks, start_idx):
    for j in range(start_idx, len(blocks)):
        if blocks[j][0] == "table":
            return j, blocks[j]
        if blocks[j][0] == "h" and blocks[j][1] <= 2 and j > start_idx:
            return None, None
    return None, None


def kv_table(table):
    out = {}
    for row in table[2]:
        if len(row) >= 2:
            out[row[0]] = row[1]
    return out


def num(s):
    if s is None:
        return None
    m = re.search(r"-?\d+", s.replace(",", ""))
    return int(m.group(0)) if m else None


def parse_range(s):
    """'[20-40]' / '[10]' / '20~50' → {min,max}. 단일 수치는 min==max."""
    if s is None:
        return None
    m = re.search(r"\[?\s*(\d+)\s*(?:[-~]\s*(\d+))?\s*\]?", s)
    if not m:
        return None
    lo = int(m.group(1))
    hi = int(m.group(2)) if m.group(2) else lo
    return {"min": lo, "max": hi}


def parse_slash_levels(s):
    """'[100/150/200]' → [100,150,200]."""
    m = re.search(r"\[\s*([\d\s/.\-~]+)\]", s or "")
    if not m:
        return None
    parts = re.split(r"\s*/\s*", m.group(1).strip())
    vals = []
    for p in parts:
        r = parse_range(p)
        vals.append(r["min"] if r and r["min"] == r["max"] else p.strip())
    return vals


def slug_num(s):
    return re.sub(r"[^0-9a-zA-Z가-힣]+", "_", s).strip("_")


NAME_FIX = {"덩쿨 방패": "덩굴 방패"}

SOLDIER_SLUGS = {
    "장창": "long_spear",
    "긴 창": "long_pike",
    "장과": "ji_halberd",
    "맥도": "mo_dao",
    "장검": "long_sword",
    "쌍창": "twin_spear",
    "칼과 방패": "sword_shield",
    "무거운 방패": "heavy_shield",
    "창과 방패": "spear_shield",
    "망치와 방패": "mace_shield",
    "검과 방패": "greatsword_shield",
    "도끼와 방패": "axe_shield",
    "장궁": "longbow",
    "쇠뇌": "crossbow",
    "독궁": "poison_bow",
    "사냥꾼": "hunter",
    "강화 쇠뇌": "heavy_crossbow",
    "화궁": "fire_bow",
    "기병 검": "cavalry_sword",
    "기병 창": "cavalry_spear",
    "기병 대도": "cavalry_saber",
    "중기병": "heavy_cavalry",
    "기병 활": "cavalry_bow",
    "기병 도끼": "cavalry_axe",
    "투석차": "catapult",
    "쇠뇌차": "ballista_cart",
}

# 영웅 문서의 '빙의 병종' 표기는 병종 이름을 줄여 쓴 경우가 있어 정규 이름으로 맞춘다.
HERO_SOLDIER_ALIAS = {
    "칼방": "칼과 방패",
    "칼과 방패": "칼과 방패",
    "창방": "창과 방패",
    "망치방패": "망치와 방패",
    "도끼방패": "도끼와 방패",
    "도끼&방패": "도끼와 방패",
    "검&방패": "검과 방패",
    "검기병": "기병 검",
    "창기병": "기병 창",
    "대도기병": "기병 대도",
    "궁기병": "기병 활",
    "기병(도끼)": "기병 도끼",
    "기병(검)": "기병 검",
    "기병(창)": "기병 창",
    "기병(활)": "기병 활",
    "기병(대도)": "기병 대도",
    "장창": "장창",
    "긴 창": "긴 창",
    "긴창": "긴 창",
    "쇠뇌": "쇠뇌",
    "장궁": "장궁",
    "강화 쇠뇌": "강화 쇠뇌",
}

# 나무위키 장비 문서에서 병종 대응이 확인된 전용 무기 (나머지는 대응 미확인)
EXCLUSIVE_OWNER = {
    "장창": "장창",
    "긴창": "긴 창",
    "나무 방패": "칼과 방패",
    "장궁": "장궁",
    "대검": "기병 검",
    # 원작 동일화(2026-12-26): 전용 무기 효과 문장의 스킬 이름으로 병종을 찾았다.
    "개산부": "기병 도끼",
    "망치": "중기병",
    "무쇠망치": "망치와 방패",
    "사냥활": "사냥꾼",
    "삭": "창과 방패",
    "쌍극": "쌍창",
    "양손검": "장검",
    "언월도": "기병 대도",
    "장극": "기병 창",
    "곡궁": "기병 활",  # Gamerch 장비표: 弓騎兵専用(토르 확인)
}

CLASS_SLUGS = {"창병": "spear", "방패병": "shield", "궁병": "bow", "기병": "cavalry", "병기": "siege"}

# 나무위키 병종 문서에서만 확인되는 값 (식량 소비, 병기 특성)
# 사용자 지정 공격 거리(칸, 2026-12-23): 창병·보병·기병은 1칸, 사냥꾼 4·장궁 5·화궁 4칸.
# 위키 값과 다른 병종만 적는다(장과 2→1, 장궁 4→5).
ATTACK_RANGE_OVERRIDES = {"장과": 1, "장궁": 5}
ATTACK_RANGE_NOTE = ("공격 거리(칸)는 사용자 지정(2026-12-23): 창병·보병(방패)·기병은 1칸, 사냥꾼 4칸, 장궁 5칸, 화궁 4칸. "
                     "위키 값과 다른 장과(2→1)·장궁(4→5)은 tools/build_specs.py ATTACK_RANGE_OVERRIDES 로 덮어쓴다.")

NAMU_UPKEEP = {
    "장창": 2, "긴 창": 2, "장과": 2, "칼과 방패": 3, "장궁": 3, "기병 창": 4, "투석차": 5, "쇠뇌차": 5,
}
NAMU_HEROES = {
    "장창": ["진도", "조운", "양묘진"],
    "긴 창": ["장합", "진양옥"],
    "장과": ["이목", "주유", "백기"],
    "칼과 방패": ["허성", "악진"],
    "도끼와 방패": ["맹획", "번쾌"],
    "검과 방패": ["조조", "등애"],
    "장궁": ["황충", "한당"],
    "기병 창": ["여포", "항우", "마초"],
}


def build_soldiers():
    pages = {}
    for fn in os.listdir(SRC):
        if not fn.startswith("soldiers__"):
            continue
        page_path, blocks = parse_page(os.path.join(SRC, fn))
        if page_path.count("/") < 1:
            continue
        page_name = page_path.split("/", 1)[1].replace("_", " ").strip()
        pages[NAME_FIX.get(page_name, page_name)] = blocks

    soldiers = []
    for name, blocks in pages.items():
        base = {}
        levels = []
        skills = []
        current = None
        for idx, b in enumerate(blocks):
            if b[0] == "p" and b[1].startswith("병과:"):
                base["_class_name"] = b[1].split(":", 1)[1].strip()
            elif b[0] == "h" and b[2].startswith("기본 능력치"):
                _, t = find_table(blocks, idx)
                if t:
                    base.update(kv_table(t))
            elif b[0] == "h" and b[2].startswith("레벨별"):
                _, t = find_table(blocks, idx)
                if t:
                    for row in t[2]:
                        if len(row) >= 3 and num(row[0]):
                            levels.append({"level": num(row[0]), "hp": num(row[1]), "atk": num(row[2])})
            elif b[0] == "h" and b[1] == 2 and b[2].startswith("사용자 공략"):
                current = None
            elif b[0] == "h" and b[1] == 3 and "—" in b[2]:
                title, kind = [x.strip() for x in b[2].split("—", 1)]
                current = {"name": title, "type": kind, "description": "", "notes": [], "levels": None, "raw_text": ""}
                skills.append(current)
            elif current is not None and b[0] == "p":
                if b[1].startswith("레벨 1~6"):
                    current["notes"].append(b[1])
                elif not b[1].startswith("←") and "Google 로그인" not in b[1] and b[1] != "COMMUNITY":
                    current["description"] = (current["description"] + " " + b[1]).strip()
            elif current is not None and b[0] == "list":
                current["notes"].extend(b[1])
            elif current is not None and b[0] == "table":
                hdr = b[1]
                rows = []
                for row in b[2]:
                    d = {hdr[i]: row[i] for i in range(min(len(hdr), len(row)))}
                    rows.append(d)
                current["levels"] = rows
        rage = base.get("분노", "")
        rm = re.match(r"\s*(\d+)\s*/\s*(\d+)", rage)
        fixed_stats = None
        if not levels and base.get("HP"):
            hp = num(str(base.get("HP", "")).split("/")[0])
            atk = num(base.get("공격력"))
            if hp is not None and atk is not None:
                levels = [{"level": 1, "hp": hp, "atk": atk}]
                fixed_stats = True
        sid = SOLDIER_SLUGS.get(name, "soldier_" + slug_num(name))
        if name in ATTACK_RANGE_OVERRIDES:
            base["공격 범위"] = str(ATTACK_RANGE_OVERRIDES[name])
        cls = base.get("_class_name", "")
        stats = {
            "rageStart": (int(rm.group(1)) or None) if rm else None,
            "rageMax": (int(rm.group(2)) or None) if rm else None,
            "moveRange": num(base.get("이동 범위")),
            "attackRange": num(base.get("공격 범위")),
            "attackSpeed": num(base.get("공격 속도")),
            "marchSpeed": num(base.get("행군 속도")),
            "foodUpkeep": NAMU_UPKEEP.get(name),
        }
        for sk in skills:
            sk["raw_text"] = " ".join(x for x in [sk["description"], *sk["notes"]] if x).strip()
        soldiers.append({
            "id": sid,
            "name": name,
            "classId": CLASS_SLUGS.get(cls, "unknown"),
            "className": cls,
            "isSiege": cls == "병기",
            "stats": stats,
            "levels": levels,
            "levelsFixed": bool(fixed_stats),
            "skills": [dict(s, id="%s_%d" % (sid, i + 1)) for i, s in enumerate(skills)],
            "heroesAllowed": NAMU_HEROES.get(name, []),
            "exclusiveWeaponName": name,
            "source": {"page": "soldiers/" + name, "upkeepFrom": "namu/병종" if name in NAMU_UPKEEP else None},
        })
    order = ["장창", "긴 창", "장과", "맥도", "장검", "쌍창", "칼과 방패", "무거운 방패", "창과 방패",
             "망치와 방패", "검과 방패", "도끼와 방패", "장궁", "쇠뇌", "독궁", "사냥꾼", "강화 쇠뇌",
             "화궁", "기병 검", "기병 창", "기병 대도", "중기병", "기병 활", "기병 도끼", "투석차", "쇠뇌차"]
    soldiers.sort(key=lambda s: order.index(s["name"]) if s["name"] in order else 99)
    classes = [
        {"id": "spear", "name": "창병", "marchSpeed": 62, "description": "기병에 강한 근접 병과"},
        {"id": "shield", "name": "방패병", "marchSpeed": 62, "description": "높은 HP로 전열을 지키는 방어 병과"},
        {"id": "bow", "name": "궁병", "marchSpeed": 62, "description": "사거리가 긴 원거리 병과"},
        {"id": "cavalry", "name": "기병", "marchSpeed": 74, "description": "이동력이 높은 돌격 병과"},
        {"id": "siege", "name": "병기", "marchSpeed": 46, "description": "훈련 불가·분노 없음·건물 공격 특화"},
    ]
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "wiki",
        "source": {"site": "https://acer-wiki.web.app/", "pages": "soldiers/*", "retrievedAt": RETRIEVED},
        "notes": [
            "능력치·스킬 수치는 위키 병사 도감 표를 그대로 옮겼다.",
            "foodUpkeep(식량 소비)와 heroesAllowed(공봉 영웅)는 나무위키 병종 문서에서 보강했고, 확인된 병종만 값이 있다.",
            ATTACK_RANGE_NOTE,
        ],
        "classes": classes,
        "soldiers": soldiers,
    }


# ---------------------------------------------------------------- 영웅


def build_heroes():
    heroes = []
    files = sorted(f for f in os.listdir(SRC) if f.startswith("hero__"))
    for i, fn in enumerate(files):
        page_path, blocks = parse_page(os.path.join(SRC, fn))
        name = page_path.split("/", 1)[1]
        info = {}
        skill = None
        talents = {}
        mode = None
        for idx, b in enumerate(blocks):
            if b[0] == "table" and not info:
                info = kv_table(b)
            elif b[0] == "h" and b[1] == 2 and b[2] not in ("재능",):
                skill = {"name": b[2], "description": ""}
                mode = "skill"
            elif b[0] == "h" and b[1] == 2 and b[2] == "재능":
                mode = "talents"
            elif b[0] == "h" and b[1] == 3 and b[2].endswith("재능"):
                mode = b[2]
            elif b[0] == "p" and mode == "skill" and skill is not None:
                if b[1].startswith("영웅 도감으로"):
                    continue
                skill["description"] = (skill["description"] + " " + b[1]).strip()
            elif b[0] == "table" and isinstance(mode, str) and mode.endswith("재능"):
                lst = []
                for row in b[2]:
                    if len(row) >= 2:
                        lst.append({"text": row[0], "maxStack": num(row[1])})
                talents[mode] = lst
        if skill and skill["description"]:
            desc = skill["description"]
            skill["ranges"] = [parse_range(x) for x in re.findall(r"\[[^\]]+\]", desc)]
        heroes.append({
            "id": "hero_%03d" % (i + 1),
            "name": name,
            "boundSoldierName": info.get("빙의 병종"),
            "boundSoldierId": SOLDIER_SLUGS.get(HERO_SOLDIER_ALIAS.get(info.get("빙의 병종", ""), info.get("빙의 병종", "")), None),
            "stats": {"hp": parse_range(info.get("HP")), "atk": parse_range(info.get("공격력"))},
            "skill": skill,
            "talents": {
                "basic": talents.get("초급재능", []),
                "intermediate": talents.get("중급재능", []),
                "advanced": talents.get("고급재능", []),
            },
            "source": {"page": page_path},
        })
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "wiki",
        "source": {"site": "https://acer-wiki.web.app/", "pages": "hero/*", "retrievedAt": RETRIEVED},
        "notes": ["영웅의 HP·공격력은 위키 표기 범위([min-max])를 그대로 옮겼다.",
                  "고급 재능은 영웅별 8개 항목·중첩 한도까지 위키 표를 따랐다."],
        "heroes": heroes,
    }


# ---------------------------------------------------------------- 장비


def build_equipment():
    items = []
    files = sorted(f for f in os.listdir(SRC) if f.startswith("equipment__"))
    idx = 0
    for fn in files:
        page_path, blocks = parse_page(os.path.join(SRC, fn))
        name = page_path.split("/", 1)[1].replace("_", " ").strip()
        name = NAME_FIX.get(name, name)
        info = {}
        effect = ""
        mode = None
        for b in blocks:
            if b[0] == "h" and b[2].startswith("기본 정보"):
                mode = "info"
            elif b[0] == "h" and b[2].startswith("효과"):
                mode = "effect"
            elif b[0] == "h" and b[2].startswith("사용자 공략"):
                mode = None
            elif b[0] == "table" and mode == "info":
                info = kv_table(b)
            elif b[0] == "p" and mode == "effect":
                if b[1].startswith("←") or b[1] in ("COMMUNITY", "사용자 공략 · 팁"):
                    continue
                if "로그인 후 상세페이지" in b[1] or "아직 등록된 글" in b[1]:
                    continue
                effect = (effect + " " + b[1]).strip()
        idx += 1
        exclusive = info.get("분류") == "전용 무기"
        unlock = num(info.get("해금 조건"))
        items.append({
            "id": ("ex_%03d" if exclusive else "eq_%03d") % idx,
            "name": name,
            "kind": "exclusive" if exclusive else "general",
            "slot": "exclusive_weapon" if exclusive else "general",
            "forSoldierId": SOLDIER_SLUGS.get(HERO_SOLDIER_ALIAS.get(EXCLUSIVE_OWNER.get(name, name), EXCLUSIVE_OWNER.get(name, name)), None) if exclusive else None,
            "unlock": {"smithyLevel": unlock} if unlock else {"smithyLevel": None, "note": "전용 무기: 대장간 Lv.10·18에 해금(나무위키)" if exclusive else None},
            "stats": {"hp": parse_range(info.get("HP")), "atk": parse_range(info.get("공격력"))},
            "effectText": effect,
            "effectRanges": [parse_range(x) for x in re.findall(r"\[[^\]]+\]", effect)],
            "source": {"page": page_path},
        })
    general = [x for x in items if x["kind"] == "general"]
    exclusive = [x for x in items if x["kind"] == "exclusive"]
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "wiki",
        "source": {"site": "https://acer-wiki.web.app/", "pages": "equipment/*", "retrievedAt": RETRIEVED},
        "notes": ["일반 장비 42종·전용 무기 24종. 능력치는 위키 표기 범위를 그대로 쓴다.",
                  "위키 기준 스펙은 범위(랜덤)이며, 실제 제작 시 범위 안에서 무작위로 결정된다(나무위키 장비 문서)."],
        "counts": {"general": len(general), "exclusive": len(exclusive)},
        "equipment": items,
    }


# ---------------------------------------------------------------- 정책


# 위키에 없는 설계 정책(사용자 기획 2026-12-22): 외교·동맹 정책 3종. 효과는 policy-effects.json 의 diplomacy 값.
DESIGN_POLICY_NOTE = ("policy_052~054(외교·동맹 정책 3종)는 위키가 아닌 사용자 기획(설계값)이다. 조건 건물은 대사관"
                      "(korea 스킨 표기 예조) Lv.1 — 예조가 없으면 내정 후보에 나오지 않는다. 효과는 레벨과 무관하게"
                      " policy-effects.json 의 diplomacy 값을 쓴다.")
DESIGN_POLICIES = [
    {"id": "policy_" + code, "code": code, "name": name, "effectText": text, "levelValues": levels,
     "requires": "대사관 Lv.1", "provenance": "design",
     "source": {"page": "design/alliance-policies (사용자 기획 2026-12-22)"}}
    for code, name, text, levels in [
        ("052", "교린 외교", "선물 우호도 +50%, 불가침·동맹 체결 우호도 문턱 -10(불가침 20+·동맹 50+), 신의도(신뢰) 자연 회복 속도 ×1.5", [50, 50, 50]),
        ("053", "합종연횡", "최대 동맹 수 +1곳(예조 Lv.10 기준 3→4곳), 동맹 공동 공격 요청 수락률 +25%, 내 거점 침공 시 동맹 지원군 출병 확률 +20%", [1, 1, 1]),
        ("054", "원교근공", "정당한 명분이 있을 때 배신 패널티 -50% 추가 감면, 동맹 영토 통과 행군 속도 +20%. 단, 명분 없는 배신은 소문이 1턴 빨리 퍼진다", [50, 50, 50]),
    ]
]


def build_policies():
    items = []
    for i in range(1, 80):
        p = os.path.join(SRC, "policies__list__%03d.md" % i)
        if not os.path.exists(p):
            continue
        page_path, blocks = parse_page(p)
        name = page_path.rsplit("/", 1)[-1]
        info = {}
        for b in blocks:
            if b[0] == "table":
                info = kv_table(b)
                break
        # 페이지 제목이 정책 이름이다 (첫 h1)
        title = None
        for b in blocks:
            if b[0] == "h" and b[1] == 1:
                t = b[2].split(" | ")[0].strip()
                if t and t != name:
                    title = t
                    break
        effect = info.get("효과", "")
        items.append({
            "id": "policy_%03d" % i,
            "code": "%03d" % i,
            "name": title or name,
            "effectText": effect,
            "levelValues": parse_slash_levels(effect),
            "requires": info.get("필요 조건", ""),
            "source": {"page": page_path},
        })
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "wiki",
        "source": {"site": "https://acer-wiki.web.app/", "pages": "policies/list/001..%03d" % len(items), "retrievedAt": RETRIEVED},
        "notes": ["정책 51종. 효과 수치는 [1레벨/2레벨/3레벨] 순서이며 위키 표기를 그대로 보존했다.",
                  "정책 슬롯 수·해금 비용·연구소 연계 수치는 위키에 없어 map.json(설계값)에서 정의한다.",
                  DESIGN_POLICY_NOTE],
        "policies": items + DESIGN_POLICIES,
    }


# ---------------------------------------------------------------- 몹 (나무위키)


def build_monsters():
    path = os.path.join(ROOT, "data", "sources", "namu", "몹.md")
    text = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
    blocks = []
    cur = None
    for line in text.split("\n"):
        m = re.match(r"^####[\s\d.]*\s*(\S.*?)\s*$", line)
        if m:
            cur = {"name": m.group(1).strip(), "lines": []}
            blocks.append(cur)
            continue
        if line.startswith("### "):
            cur = None
            continue
        if cur is not None and line.strip().startswith("- "):
            cur["lines"].append(line.strip()[2:])
    monsters = []
    for m in blocks:
        e = {"name": m["name"], "traits": [], "raw_lines": m["lines"]}
        for ln in m["lines"]:
            mm = re.search(r"이동\s*(?:거리|범위)\s*(\d+),?\s*공격\s*범위\s*(\d+)", ln)
            if mm:
                e["moveRange"] = int(mm.group(1))
                e["attackRange"] = int(mm.group(2))
            mm = re.search(r"기본 분노\s*(\d+),?\s*최대 분노\s*(\d+)", ln)
            if mm:
                e["rageStart"] = int(mm.group(1))
                e["rageMax"] = int(mm.group(2))
            mm = re.search(r"등장\s*:\s*(.*)", ln)
            if mm:
                e["appearsIn"] = mm.group(1)
            if "패시브" in ln or "액티브" in ln:
                e["traits"].append(ln)
        monsters.append(e)
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "secondary",
        "source": {"site": "https://namu.moe/w/9만 에이커/몹 (나무위키 미러)", "retrievedAt": RETRIEVED},
        "notes": ["위키(acer-wiki)에 없는 중립 몹 정보를 2차 출처에서 옮겼다. HP·공격력 수치는 공개돼 있지 않아 비어 있다.",
                  "MVP에서는 몹 수치를 map.json 의 levelScale 로 생성한다(설계값)."],
        "monsters": monsters,
    }


# ---------------------------------------------------------------- 전투·맵·난이도 (설계값)


def build_battle():
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "design",
        "source": {"derivedFrom": ["namu/9만 에이커 §2.3, §7", "namu/9만 에이커/병종", "acer-wiki soldiers/*"]},
        "verified": {
            "rageGainOnAttack": 1,
            "rageGainOnHit": 1,
            "activeAtRageMax": True,
            "rageStartFromSoldierSpec": True,
            "unitsWithoutRage": ["cavalry_axe", "mo_dao", "heavy_crossbow", "catapult", "ballista_cart"],
            "note": "분노는 공격하거나 공격받을 때 1씩 오르고, 최대에 도달하면 다음 공격이 액티브 스킬로 나간다. 병기는 분노가 없다."
        },
        "design": {
            "gridMovement": {
                "metric": "manhattan",
                "blockedByTerrain": ["water", "mountain"],
                "attackLine": "orthogonal",
                "note": "기본 공격은 같은 가로줄·세로줄(앞뒤·양옆)의 적만 칠 수 있다(대각선 불가, 근접·원거리 모두). 액티브 스킬·버프·회복·범위 피해는 줄 제한 없이 스킬 특성(대상 수·칸 수 거리)대로."
            },
            "damage": {
                "formula": "max(1, round(atk * skillCoef * (1 - damageReduction) * terrainMod * affinityMod))",
                "critable": True,
                "minDamage": 1
            },
            "turnOrder": {
                "by": "attackSpeedDesc",
                "tieBreak": "sideThenIndex",
                "note": "공격 속도가 높을수록 먼저 행동한다. 같은 값이면 아군→적군, 유닛 인덱스 순."
            },
            "affinity": {
                # 병과 압도(위키 병사 패시브 문구, Lv.1~6 동일). 계산은 src/core/classCounter.ts.
                "spearVsCavalry": {"atkPct": 40, "ignoreReductionPct": 20, "incomingAtkPct": -40},
                "cavalryVsShield": {"atkPct": 40, "ignoreReductionPct": 20, "incomingAtkPct": -40},
                "shieldVsBow": {"atkPct": 40, "ignoreReductionPct": 20, "incomingAtkPct": -40},
                "bowVsSpear": {"atkPct": 40, "ignoreReductionPct": 20, "incomingAtkPct": -40},
                "cavalry_bowVsShield": {"atkPct": 20, "ignoreReductionPct": 10, "incomingAtkPct": -20},
                "catapultVsBuilding": {"flatAtk": 2},
                "note": "병과 압도(위키 병사 Lv.1~6 동일): 창병→기병→방패병→궁병→창병. 우위 병과가 공격하면 공격력 +40%·피해 감소 20% 무시, 열세 병과가 공격하면 공격력 -40%. 키 `<병과>Vs<병과>`는 병과 공통, `<병사id>Vs<병과>`는 병사 예외(기병 활: +20%·10% 무시·피격 시 -20%), `<병사id>VsBuilding`은 건물 공격 고정 공격력(투석차 +2). 계산은 src/core/classCounter.ts 한 곳."
            },
            "maxTargetsPerSkill": 20,
            "battleTimeoutTurns": 60,
            "retreatAllowedDuringBattle": False,
        },
        "notes": ["피해 공식·턴 순서는 위키에 공개되지 않아 우리가 정의한 값이다. 병과 압도 수치(design.affinity)는 위키 병사 패시브 문구 그대로다."]
    }


def build_map():
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "design",
        "source": {"derivedFrom": ["9to5gaming 가이드(건물·자원 목록)", "namu/9만 에이커 §2.1-2.2", "store 설명"]},
        "grid": {"width": 96, "height": 96, "mvpWidth": 48, "mvpHeight": 48, "tilePx": 48},
        "terrain": [
            {"id": "plain", "name": "평지", "moveCost": 1, "passable": True, "defenseMod": 0},
            {"id": "forest", "name": "숲", "moveCost": 2, "passable": True, "defenseMod": 0.1},
            {"id": "hill", "name": "구릉", "moveCost": 2, "passable": True, "defenseMod": 0.2},
            {"id": "water", "name": "물", "moveCost": 99, "passable": False, "defenseMod": 0},
            {"id": "mountain", "name": "산", "moveCost": 99, "passable": False, "defenseMod": 0}
        ],
        "plots": [
            {"id": "crop", "name": "식량 자원지", "resource": "food", "yieldPerHour": 120, "levels": [1, 2, 3], "rewardItem": "food", "defenseBase": 60},
            {"id": "wood", "name": "목재 자원지", "resource": "wood", "yieldPerHour": 90, "levels": [1, 2, 3], "rewardItem": "scroll", "defenseBase": 60},
            {"id": "stone", "name": "석재 자원지", "resource": "stone", "yieldPerHour": 70, "levels": [1, 2, 3], "rewardItem": "iron", "defenseBase": 60},
            {"id": "iron", "name": "철광", "resource": "iron", "yieldPerHour": 30, "levels": [1, 2], "rewardItem": "iron", "defenseBase": 80}
        ],
        "plotLevelScale": {"1": 1.0, "2": 1.6, "3": 2.6},
        "levelDistanceScale": 0.12,
        "resources": [
            {"id": "food", "name": "식량", "capBuilding": "barn"},
            {"id": "wood", "name": "목재", "capBuilding": "warehouse"},
            {"id": "stone", "name": "석재", "capBuilding": "warehouse"},
            {"id": "iron", "name": "철", "capBuilding": "warehouse"},
            {"id": "ingot", "name": "위안바오", "premium": True},
            {"id": "coin", "name": "동전", "premium": False},
            {"id": "scroll", "name": "경험치 두루마리", "item": True},
            {"id": "levelUp", "name": "승급패", "item": True},
            {"id": "fixer", "name": "고정기", "item": True}
        ],
        "buildings": [
            {"id": "capital", "name": "거점", "maxLevel": 20, "cost": {"wood": 120, "stone": 120, "food": 80}, "effect": "모든 건물 레벨의 상한"},
            {"id": "barn", "name": "식량 창고", "maxLevel": 20, "cost": {"wood": 80, "stone": 60}, "effect": "식량 저장량"},
            {"id": "warehouse", "name": "창고", "maxLevel": 20, "cost": {"wood": 80, "stone": 80}, "effect": "목재·석재 저장량"},
            {"id": "barracks", "name": "군영", "maxLevel": 20, "cost": {"wood": 100, "stone": 80}, "effect": "모든 병종(창병·방패병·궁병·기병·병기) 모집, 병사 최대 레벨 해금(5/10/15/20 → 3/4/5/6)"},
            {"id": "smithy", "name": "대장간", "maxLevel": 20, "cost": {"wood": 120, "stone": 120, "iron": 30}, "effect": "장비 제작·해금(1,3,5,7,12,14,16,20레벨 + 전용 10·18레벨)"},
            {"id": "research", "name": "연구소", "maxLevel": 20, "cost": {"wood": 150, "stone": 150}, "effect": "반포한 정책 연구(Lv.2·3), 연구 시간 단축"},
            {"id": "drill", "name": "훈련장", "maxLevel": 20, "cost": {"wood": 100, "stone": 80}, "effect": "병사 훈련"},
            {"id": "heroHall", "name": "영웅 전당", "maxLevel": 20, "cost": {"wood": 150, "stone": 120}, "effect": "영웅 공봉(1/10/15/20레벨마다 1명)"},
            {"id": "embassy", "name": "대사관", "maxLevel": 20, "cost": {"wood": 100, "stone": 100}, "effect": "다른 세력과 외교(선물·불가침·동맹, 1/5/10레벨 동맹 1/2/3곳, 10레벨 혼인·인질 동맹)"},
            {"id": "frontier", "name": "국경 수비대", "maxLevel": 20, "cost": {"wood": 90, "stone": 90}, "effect": "내성(본성) 수비 피해 감소 +2%/레벨"},
            {"id": "watchtower", "name": "봉수대", "maxLevel": 20, "cost": {"wood": 80, "stone": 100}, "effect": "초소 수비 피해 감소 +3%/레벨, 침공 조기 경보"},
            {"id": "unionMarket", "name": "연맹 시장", "maxLevel": 20, "cost": {"wood": 100, "stone": 100}, "effect": "동맹과 자원·아이템 교환(수수료 30%→11%, 하루 거래량 레벨×1000)"},
            {"id": "hospital", "name": "병원", "maxLevel": 20, "cost": {"wood": 145, "stone": 115}, "effect": "병사가 전패한 후 일정 확률로 병원에 돌아오며, 치료를 마친 후 다시 전장에 나갈 수 있다. 병원 레벨이 높을수록 치료 시간이 단축된다."}
        ],
        "structures": [
            {"id": "ruin", "name": "유적", "maxLevel": 20, "victoryLevel": 20, "levelsForWin": 3, "levelsForWinAt": 12, "captureDecay": 3},
            {"id": "fortress", "name": "요새", "maxLevel": 5, "limitPerPlayer": 8},
            {"id": "watchtowerStructure", "name": "감시탑", "maxLevel": 5, "limitPerPlayer": 8},
            {"id": "wall", "name": "성벽", "maxLevel": 10}
        ],
        "capture": {
            "protectionMinutesAfterCapture": 30,
            "neutralBeastRespawnHours": 6,
            "note": "땅을 점령하면 보호 시간이 붙고 보물상자를 하나 받는다(treasure.json). 보상 포인트(공훈)는 없앴다. 수치는 설계값."
        },
        "economy": {
            "startResources": {"food": 500, "wood": 600, "stone": 400, "iron": 0, "coin": 300},
            "tickMinutes": 10,
            "storage": {"baseCap": 3000, "capPerBuildingLevel": 500},
            "claimCost": {"foodPerTile": 15, "foodPerPlotLevel": 10, "foodPerStructure": 20},
            "foodConsumptionPerSoldier": "spec.soldiers.stats.foodUpkeep per hour",
            "note": "10분 틱마다 자원지 산출×(점령 타일 수)을 더하고, 병사 식량 소비를 뺀다."
        }
    }


def build_difficulty():
    return {
        "specVersion": SPEC_VERSION,
        "provenance": "design",
        "source": {"basis": "기획 요구사항(난이도별 시작 거점 수, AI 공격성·성장 속도 차등)"},
        "difficulties": [
            {"id": "easy", "name": "쉬움", "startCandidates": 5, "aiLordCount": {"small": 6, "medium": 3, "large": 1},
             "aiAggression": 0.5, "aiGrowthPerHour": 0.8, "playerBonus": {"startSoldiers": 2}},
            {"id": "normal", "name": "보통", "startCandidates": 3, "aiLordCount": {"small": 8, "medium": 5, "large": 2},
             "aiAggression": 0.75, "aiGrowthPerHour": 1.0, "playerBonus": {"startSoldiers": 2}},
            {"id": "hard", "name": "어려움", "startCandidates": 2, "aiLordCount": {"small": 10, "medium": 7, "large": 3},
             "aiAggression": 1.0, "aiGrowthPerHour": 1.3, "playerBonus": {"startSoldiers": 2}},
            {"id": "brutal", "name": "매우 어려움", "startCandidates": 1, "aiLordCount": {"small": 12, "medium": 8, "large": 4},
             "aiAggression": 1.25, "aiGrowthPerHour": 1.6, "playerBonus": {"startSoldiers": 2}}
        ],
        "aiLords": {
            "small": {"tiles": [2, 4], "hpMul": 0.8, "atkMul": 0.8},
            "medium": {"tiles": [6, 10], "hpMul": 1.0, "atkMul": 1.0},
            "large": {"tiles": [14, 24], "hpMul": 1.25, "atkMul": 1.2}
        },
        "notes": ["난이도별 시작 후보 수(5/3/2/1)와 AI 공격성·성장 배율은 기획 요구에서 정한 설계값이다.",
                  "위키에는 난이도·AI 세력 규칙이 없다."]
    }


def main():
    os.makedirs(OUT, exist_ok=True)
    builders = {
        "soldiers.json": build_soldiers,
        "heroes.json": build_heroes,
        "equipment.json": build_equipment,
        "policies.json": build_policies,
        "monsters.json": build_monsters,
        "battle.json": build_battle,
        "map.json": build_map,
        "difficulty.json": build_difficulty,
    }
    for fname, fn in builders.items():
        data = fn()
        with open(os.path.join(OUT, fname), "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        print("wrote", fname)


if __name__ == "__main__":
    sys.exit(main())
