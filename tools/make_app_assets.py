#!/usr/bin/env python3
"""《아사달 연대기》 앱 아이콘·스플래시 리소스 생성기 (M5 스토어 준비).

원작 이미지를 쓰지 않는 **자체 픽셀 아트** 문장(紋章)이다. 쪽빛 하늘, 붉은 해, 기와지붕 성문(문루), 성벽으로 이루어진다.
32×32 격자를 코드로 그리고 최근접 확대만 하므로 픽셀 경계가 흐려지지 않는다.

출력
- assets/            : @capacitor/assets 원본 규격(icon-only, icon-foreground, icon-background, splash, splash-dark)
- android/app/src/main/res : 런처 아이콘(mipmap 5밀도, 원형 포함) · 적응형 아이콘 전경 · 스플래시(세로/가로 5밀도)
- public/icon-512.png : 웹(PWA/파비콘) 아이콘

사용: python3 tools/make_app_assets.py   (Pillow 필요)
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android/app/src/main/res"

SKY = (35, 50, 74, 255)  # 쪽빛 #23324A
SKY_DEEP = (24, 34, 52, 255)
SUN = (217, 71, 58, 255)
SUN_HI = (240, 120, 84, 255)
OUTLINE = (59, 42, 30, 255)
ROOF = (61, 71, 82, 255)
ROOF_HI = (93, 107, 120, 255)
PILLAR = (142, 43, 34, 255)
WALL_PAPER = (246, 239, 221, 255)
STONE = (211, 206, 192, 255)
STONE_DARK = (167, 162, 154, 255)
GATE = (110, 70, 40, 255)
GATE_DARK = (59, 42, 30, 255)
GRASS = (63, 127, 53, 255)
GRASS_HI = (124, 191, 78, 255)
CLEAR = (0, 0, 0, 0)

N = 32


def emblem(with_sky: bool) -> list[list[tuple[int, int, int, int]]]:
    """32×32 문장 격자. with_sky=False 면 하늘·해를 빼고(적응형 아이콘 전경) 투명으로 둔다."""
    g = [[SKY if with_sky else CLEAR for _ in range(N)] for _ in range(N)]
    shape = [[False] * N for _ in range(N)]

    def put(x: int, y: int, c, solid: bool = True) -> None:
        if 0 <= x < N and 0 <= y < N:
            g[y][x] = c
            if solid:
                shape[y][x] = True

    if with_sky:
        for y in range(N):
            for x in range(N):
                if y > 20:
                    g[y][x] = SKY_DEEP
        # 붉은 해
        for y in range(N):
            for x in range(N):
                d = (x - 22.5) ** 2 + (y - 6.5) ** 2
                if d <= 4.6 ** 2:
                    g[y][x] = SUN_HI if (x - 21.5) ** 2 + (y - 5.5) ** 2 <= 3 else SUN
        # 구름 한 줄기
        for x, y in ((5, 6), (6, 6), (7, 6), (8, 6), (6, 5), (7, 5), (9, 7), (10, 7), (4, 7), (5, 7)):
            g[y][x] = (93, 107, 140, 255)

    # 기와지붕(양 끝이 들린 처마)
    for x in range(10, 22):
        put(x, 12, ROOF_HI)
    for x in range(8, 24):
        put(x, 13, ROOF)
    for x in range(6, 26):
        put(x, 14, ROOF)
    put(5, 13, ROOF)
    put(26, 13, ROOF)
    put(4, 12, ROOF)
    put(27, 12, ROOF)
    for x in range(7, 25):
        put(x, 15, OUTLINE)
    # 문루 몸체: 붉은 기둥과 흰 벽
    for y in range(16, 19):
        for x in range(9, 23):
            put(x, y, PILLAR if x in (9, 13, 18, 22) else WALL_PAPER)
    # 성벽과 여장(凹凸)
    for x in range(3, 29):
        if x % 3 != 2:
            put(x, 19, STONE)
    for y in range(20, 28):
        for x in range(3, 29):
            stripe = (y % 3 == 0) or ((x + (y // 3) * 2) % 6 == 0)
            put(x, y, STONE_DARK if stripe else STONE)
    # 홍예문(아치)
    for y in range(22, 28):
        for x in range(13, 19):
            put(x, y, GATE_DARK if x in (13, 18) else GATE)
    for x in range(14, 18):
        put(x, 21, GATE_DARK)
    # 풀밭
    for x in range(1, 31):
        put(x, 28, GRASS_HI if x % 4 else GRASS)
        put(x, 29, GRASS)

    # 외곽선: 모양 둘레 1칸
    outline = []
    for y in range(N):
        for x in range(N):
            if shape[y][x]:
                continue
            if any(0 <= x + dx < N and 0 <= y + dy < N and shape[y + dy][x + dx] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                outline.append((x, y))
    for x, y in outline:
        g[y][x] = OUTLINE
    return g


def render(grid, scale: int) -> Image.Image:
    img = Image.new("RGBA", (N, N))
    img.putdata([c for row in grid for c in row])
    return img.resize((N * scale, N * scale), Image.NEAREST)


def fit(grid, size: int, fraction: float, background) -> Image.Image:
    """정수 배율로 size×size 안의 fraction 크기만큼 가운데에 놓는다."""
    scale = max(1, int(size * fraction) // N)
    art = render(grid, scale)
    canvas = Image.new("RGBA", (size, size), background)
    off = (size - art.width) // 2
    canvas.alpha_composite(art, (off, off))
    return canvas


def icon_only(size: int) -> Image.Image:
    if size % N == 0:
        return render(emblem(True), size // N)
    return render(emblem(True), max(1, -(-size // N))).resize((size, size), Image.NEAREST)


def round_mask(img: Image.Image) -> Image.Image:
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, img.width - 1, img.height - 1), fill=255)
    out = Image.new("RGBA", img.size, CLEAR)
    out.paste(img, (0, 0), mask)
    return out


def splash(width: int, height: int, background) -> Image.Image:
    canvas = Image.new("RGBA", (width, height), background)
    side = min(width, height)
    scale = max(1, int(side * 0.42) // N)
    art = render(emblem(True), scale)
    # 문장 테두리(액자)
    frame = Image.new("RGBA", (art.width + 2 * scale, art.height + 2 * scale), OUTLINE)
    frame.alpha_composite(art, (scale, scale))
    canvas.alpha_composite(frame, ((width - frame.width) // 2, (height - frame.height) // 2))
    return canvas


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print(f"  {path.relative_to(ROOT)} {img.width}x{img.height}")


def main() -> None:
    print("assets/ (@capacitor/assets 원본)")
    save(icon_only(1024), ROOT / "assets/icon-only.png")
    save(fit(emblem(False), 1024, 0.62, CLEAR), ROOT / "assets/icon-foreground.png")
    save(Image.new("RGBA", (1024, 1024), SKY), ROOT / "assets/icon-background.png")
    save(splash(2732, 2732, SKY_DEEP), ROOT / "assets/splash.png")
    save(splash(2732, 2732, (16, 20, 24, 255)), ROOT / "assets/splash-dark.png")
    save(icon_only(512), ROOT / "public/icon-512.png")

    print("android res")
    for density, size in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        icon = icon_only(size)
        save(icon, RES / f"mipmap-{density}/ic_launcher.png")
        save(round_mask(icon), RES / f"mipmap-{density}/ic_launcher_round.png")
        fg = size * 108 // 48
        save(fit(emblem(False), fg, 0.62, CLEAR), RES / f"mipmap-{density}/ic_launcher_foreground.png")
    splashes = {
        "mdpi": (320, 480),
        "hdpi": (480, 800),
        "xhdpi": (720, 1280),
        "xxhdpi": (960, 1600),
        "xxxhdpi": (1280, 1920),
    }
    for density, (w, h) in splashes.items():
        save(splash(w, h, SKY_DEEP), RES / f"drawable-port-{density}/splash.png")
        save(splash(h, w, SKY_DEEP), RES / f"drawable-land-{density}/splash.png")
    save(splash(480, 320, SKY_DEEP), RES / "drawable/splash.png")
    (RES / "values/ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#23324A</color>\n</resources>\n',
        encoding="utf-8",
    )
    print("  android/app/src/main/res/values/ic_launcher_background.xml #23324A")


if __name__ == "__main__":
    main()
