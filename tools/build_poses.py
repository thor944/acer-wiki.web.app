"""
병종 동작(포즈) 그림 만들기 — 사용자가 준 동작 시트(흰 배경, 한 장에 6동작)를 잘라
전장 리플레이용 투명 PNG 로 만든다.

    python3 tools/build_poses.py <시트 폴더> <기본 병사 그림 폴더(orig)> <기본 병사 그림 폴더(steppe)>

<시트 폴더>/{default,steppe}/*.webp 를 읽는다(파일 이름 = SHEETS 의 키).
- 배경: 테두리에서 이어진 흰색 + 안쪽에 갇힌 아주 흰 구멍(활시위 안쪽 등). 흰 말처럼 음영이 있는 흰색은 남긴다.
- 동작: 덩어리마다 하나(읽는 순서: 위 줄 왼→오, 아래 줄). 떨어져 나온 화살·반짝이는 버린다(코드가 그린다).
- 크기: 시트의 서기(idle) 몸집(칠해진 넓이)을 그 병종 기본 그림(192×192)에 맞춘다. 같은 시트의 모든 동작에 같은 배율.
- 자리: 몸통 가운데(아래 65% 무게중심)를 기본 그림의 몸통 가운데에 맞춘다. 캔버스는 384×288(기본 상자 192×192 가 가운데 아래),
  무기를 내지르거나 치켜들어도 잘리지 않는다.
출력: public/sprites/{orig,steppe}/poses/<시트>_<번호>.png, src/skins/{default,steppe}/poses.json
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CANVAS_W, CANVAS_H = 384, 288
BOX_X, BOX_Y = 96, 96  # 기본 192×192 상자의 캔버스 안 위치

# 시트 → (크기 기준 병종, 동작 번호). attack/skill 은 순서대로 넘기는 동작들(준비 → 타격).
# 번호는 시트를 보고 정했다(시트마다 동작 순서가 조금씩 다르다).
def melee(windup, strike, skill):
    return {'idle': 0, 'walk': 1, 'attack': [windup, strike], 'skill': [windup, skill], 'buff': 5}

RANGED = {'idle': 0, 'walk': 1, 'attack': [2, 3, 4], 'skill': [2, 3, 4], 'buff': 5}

SHEETS = {
    'default': {
        'motion1-spear': ('long_spear', melee(3, 2, 4)),
        'motion2-shield': ('sword_shield', melee(3, 2, 2)),
        'motion3-archer': ('longbow', RANGED),
        'motion4-cavalry': ('cavalry_spear', melee(3, 2, 2)),
        'janggwa': ('ji_halberd', melee(4, 2, 3)),
        'maekdo': ('mo_dao', melee(2, 3, 4)),
        'janggeom': ('long_sword', melee(3, 2, 4)),
        'ssangchang': ('twin_spear', melee(4, 2, 3)),
        'spear-shield': ('spear_shield', melee(4, 2, 3)),
        'hammer-shield': ('mace_shield', melee(2, 3, 3)),
        'axe-shield': ('axe_shield', melee(2, 3, 3)),
        'crossbow': ('crossbow', RANGED),
        'heavy-crossbow': ('heavy_crossbow', RANGED),
        'cav-sword': ('cavalry_sword', melee(3, 2, 4)),
        'cav-blade': ('cavalry_saber', melee(3, 2, 4)),
        'cav-axe': ('cavalry_axe', melee(2, 3, 4)),
        'cav-bow': ('cavalry_bow', RANGED),
    },
    'steppe': {
        'motion1-spear': ('long_spear', melee(3, 2, 4)),
        'motion2-shield': ('sword_shield', melee(3, 2, 2)),
        'motion3-archer': ('longbow', RANGED),
        'motion4-cavalry': ('cavalry_spear', melee(3, 2, 2)),
        'janggwa': ('ji_halberd', melee(3, 2, 4)),
        'maekdo': ('mo_dao', melee(2, 3, 4)),
        'janggeom': ('long_sword', melee(3, 2, 4)),
        'ssangchang': ('twin_spear', melee(4, 2, 3)),
        'spear-shield': ('spear_shield', melee(3, 2, 2)),
        'hammer-shield': ('mace_shield', melee(3, 2, 2)),
        'axe-shield': ('axe_shield', melee(3, 2, 2)),
        'crossbow': ('crossbow', RANGED),
        'heavy-crossbow': ('heavy_crossbow', RANGED),
        'cav-sword': ('cavalry_sword', melee(3, 2, 4)),
        'cav-blade': ('cavalry_saber', melee(3, 2, 4)),
        'cav-axe': ('cavalry_axe', melee(3, 2, 4)),
        'cav-bow': ('cavalry_bow', RANGED),
    },
}
# 병기: 투석차·쇠뇌차는 한 시트(motion5)에 대기·발사 2장씩.
SIEGE = {
    'catapult': {'idle': 0, 'walk': 0, 'attack': [0, 1], 'skill': [0, 1], 'buff': 0},
    'ballista_cart': {'idle': 2, 'walk': 2, 'attack': [2, 3], 'skill': [2, 3], 'buff': 2},
}
# 병종 → 동작 세트. 무기가 닮은 병종은 같은 세트를 같이 쓴다.
UNITS = {
    'long_spear': 'motion1-spear', 'long_pike': 'motion1-spear',
    'ji_halberd': 'janggwa', 'mo_dao': 'maekdo', 'long_sword': 'janggeom', 'twin_spear': 'ssangchang',
    'sword_shield': 'motion2-shield', 'greatsword_shield': 'motion2-shield', 'heavy_shield': 'motion2-shield',
    'spear_shield': 'spear-shield', 'mace_shield': 'hammer-shield', 'axe_shield': 'axe-shield',
    'longbow': 'motion3-archer', 'hunter': 'motion3-archer', 'poison_bow': 'motion3-archer', 'fire_bow': 'motion3-archer',
    'crossbow': 'crossbow', 'heavy_crossbow': 'heavy-crossbow',
    'cavalry_spear': 'motion4-cavalry', 'heavy_cavalry': 'motion4-cavalry',
    'cavalry_sword': 'cav-sword', 'cavalry_saber': 'cav-blade', 'cavalry_axe': 'cav-axe', 'cavalry_bow': 'cav-bow',
    'catapult': 'catapult', 'ballista_cart': 'ballista_cart',
}
OUT_DIR = {'default': 'orig', 'steppe': 'steppe'}


def cut_frames(path):
    im = np.array(Image.open(path).convert('RGB')).astype(np.int16)
    light = (im.min(axis=2) > 215) & ((im.max(axis=2) - im.min(axis=2)) < 28)
    lab, n = ndi.label(light)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))
    # 안쪽에 갇힌 아주 흰 구멍(활시위 안쪽·바퀴살 사이)도 배경. 흰 말(음영 236 안팎)은 남는다.
    sizes = ndi.sum(light, lab, range(1, n + 1))
    means = ndi.mean(im.min(axis=2), lab, range(1, n + 1))
    holes = [i + 1 for i in range(n) if i + 1 not in border and sizes[i] >= 40 and means[i] >= 248]
    bg |= np.isin(lab, holes)
    fg = ndi.binary_opening(~bg, iterations=1)
    big = ndi.binary_dilation(fg, iterations=6)
    lab2, n2 = ndi.label(big)
    sz = ndi.sum(fg, lab2, range(1, n2 + 1))
    comps = []
    for i, s in enumerate(sz, 1):
        if s < sz.max() * 0.12:
            continue
        ys, xs = np.where(lab2 == i)
        comps.append((ys.mean(), xs.mean(), i))
    comps.sort()
    rows = []
    for c in comps:
        if rows and abs(rows[-1][-1][0] - c[0]) < im.shape[0] * 0.18:
            rows[-1].append(c)
        else:
            rows.append([c])
    frames = []
    for c in [c for r in rows for c in sorted(r, key=lambda c: c[1])]:
        m = (lab2 == c[2]) & fg
        ys, xs = np.where(m)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        rgba = np.dstack([im[y0:y1, x0:x1].clip(0, 255).astype(np.uint8), np.where(m[y0:y1, x0:x1], 255, 0).astype(np.uint8)])
        frames.append(rgba)
    return frames


def largest_part(frame):
    """조금만 부풀려 이어 본 덩어리 중 가장 큰 것만 남긴다."""
    m = frame[..., 3] > 0
    lab, n = ndi.label(ndi.binary_dilation(m, iterations=2))
    if n <= 1:
        return frame
    sz = ndi.sum(m, lab, range(1, n + 1))
    keep = (lab == (int(np.argmax(sz)) + 1)) & m
    ys, xs = np.where(keep)
    out = frame.copy()
    out[..., 3] = np.where(keep, 255, 0)
    return out[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def feet_x(alpha):
    """몸통 가운데: 아래 65% 줄의 칠해진 픽셀 무게중심. 창 자루·칼날처럼 가는 무기는 거의 영향이 없다."""
    h = alpha.shape[0]
    ys, xs = np.where(alpha[int(h * 0.35):] > 0)
    return float(xs.mean()) if len(xs) else alpha.shape[1] / 2


def base_metrics(path):
    """기본 그림의 (칠해진 넓이, 발 x, 바닥 y)."""
    a = np.array(Image.open(path).convert('RGBA'))[..., 3]
    ys, xs = np.where(a > 0)
    sub = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    return int((a > 0).sum()), xs.min() + feet_x(sub), ys.max() + 1


def place(frame, scale, base_feet_x, base_bottom):
    h, w = frame.shape[:2]
    img = Image.fromarray(frame)
    nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    img = img.resize((nw, nh), Image.LANCZOS)
    arr = np.array(img)
    arr[..., 3] = np.where(arr[..., 3] >= 110, 255, 0)
    fx = feet_x(arr[..., 3])
    canvas = Image.new('RGBA', (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    x = round(BOX_X + base_feet_x - fx)
    y = round(BOX_Y + base_bottom - nh)
    canvas.alpha_composite(Image.fromarray(arr), (max(0, x), max(0, y)), (max(0, -x), max(0, -y)))
    return canvas


def main():
    sheet_dir, base_dirs = sys.argv[1], {'default': sys.argv[2], 'steppe': sys.argv[3]}
    for skin, sheets in SHEETS.items():
        out = os.path.join(ROOT, 'public/sprites', OUT_DIR[skin], 'poses')
        os.makedirs(out, exist_ok=True)
        sets = {}
        todo = dict(sheets)
        todo['motion5-siege-hero-beast'] = None
        for sheet, spec in todo.items():
            frames = cut_frames(os.path.join(sheet_dir, skin, sheet + '.webp'))
            if not spec:
                # 병기 시트: 투석차 옆에 선 병사(steppe)처럼 붙어 나온 작은 덩어리는 떼어 낸다.
                frames = [largest_part(f) for f in frames]
            groups = [(sheet, spec[0], spec[1])] if spec else [(k, k, v) for k, v in SIEGE.items()]
            for set_id, ref_unit, roles in groups:
                barea, bfx, bb = base_metrics(os.path.join(base_dirs[skin], f'soldier_{ref_unit}.png'))
                # 몸집(칠해진 넓이)을 맞춘다 — 높이로 맞추면 창끝이 높은 그림이 작아진다.
                scale = (barea / (frames[roles['idle']][..., 3] > 0).sum()) ** 0.5
                used = sorted({roles['idle'], roles['walk'], roles['buff'], *roles['attack'], *roles['skill']})
                files = {}
                for k in used:
                    name = f'{set_id}_{k}.png'
                    place(frames[k], scale, bfx, bb).quantize(256, method=Image.Quantize.FASTOCTREE).save(os.path.join(out, name), optimize=True)
                    files[k] = name
                sets[set_id] = {
                    'idle': files[roles['idle']],
                    'walk': files[roles['walk']],
                    'attack': [files[k] for k in roles['attack']],
                    'skill': [files[k] for k in roles['skill']],
                    'buff': files[roles['buff']],
                }
        manifest = {
            'note': '전장 리플레이 동작 그림(tools/build_poses.py 가 만든다). 캔버스 384×288 = 기본 192×192 상자를 가운데 아래에 둔 크기.',
            'basePath': f'sprites/{OUT_DIR[skin]}/poses',
            'units': UNITS,
            'sets': sets,
        }
        with open(os.path.join(ROOT, 'src/skins', skin, 'poses.json'), 'w', encoding='utf-8') as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print(skin, len(sets), 'sets')


if __name__ == '__main__':
    main()
