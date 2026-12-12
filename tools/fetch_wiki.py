#!/usr/bin/env python3
"""
《9만 에이커》 공개 위키(https://acer-wiki.web.app/)를 받아 data/sources/acer-wiki/*.md 로 저장한다.

- 위키는 VitePress 정적 사이트라 각 도감 페이지가 미리 렌더된 HTML 로 내려온다.
- 도감 목록에서 링크를 따라가며 병사·영웅·장비·정책 상세 페이지를 모두 받고,
  본문만 뽑아 마크다운으로 바꾼다(표는 그대로 유지).
- 나무위키 미러(https://namu.moe)에서 전장 규칙·몹·병종 보강 문서도 함께 받는다.

사용: python3 tools/fetch_wiki.py
그 다음: python3 tools/build_specs.py
"""
import html as H
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://acer-wiki.web.app"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "sources", "acer-wiki")
NAMU_OUT = os.path.join(ROOT, "data", "sources", "namu")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"


def get(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8")


def cell_text(x: str) -> str:
    x = re.sub(r"<br\s*/?>", " / ", x)
    x = re.sub(r"<[^>]+>", " ", x)
    return re.sub(r"\s+", " ", H.unescape(x)).strip()


def conv_table(tb: str) -> str:
    rows = re.findall(r"<tr[^>]*>([\s\S]*?)</tr>", tb)
    out = []
    for i, r in enumerate(rows):
        cells = re.findall(r"<t[hd][^>]*>([\s\S]*?)</t[hd]>", r)
        cells = [cell_text(c).replace("|", "\\|") for c in cells]
        out.append("| " + " | ".join(cells) + " |")
        if i == 0:
            out.append("|" + "---|" * len(cells))
    return "\n".join(out)


def to_md(page: str, page_path: str) -> str:
    page = re.sub(r"<script[\s\S]*?</script>", "", page)
    page = re.sub(r"<style[\s\S]*?</style>", "", page)
    m = re.search(r"<main[^>]*>([\s\S]*?)</main>", page)
    s = m.group(1) if m else page
    tables: list[str] = []

    def stash(mm: re.Match) -> str:
        tables.append(conv_table(mm.group(0)))
        return "\n\n@@T%d@@\n\n" % (len(tables) - 1)

    s = re.sub(r"<table[\s\S]*?</table>", stash, s)
    s = re.sub(
        r"<h([1-6])[^>]*>([\s\S]*?)</h\1>",
        lambda mm: "\n\n" + "#" * int(mm.group(1)) + " " + cell_text(mm.group(2)) + "\n",
        s,
    )
    s = re.sub(r"<li[^>]*>", "\n- ", s)
    s = re.sub(r"</?(p|div|ul|ol|section|article|blockquote)[^>]*>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = H.unescape(s)
    s = re.sub(r"[ \t]+", " ", s)
    s = "\n".join(line.strip() for line in s.split("\n"))
    s = re.sub(r"\n{3,}", "\n\n", s)
    for i, tb in enumerate(tables):
        s = s.replace("@@T%d@@" % i, tb)
    title = re.search(r"<title>(.*?)</title>", page)
    return "# " + (H.unescape(title.group(1)) if title else page_path) + "\n#PATH " + page_path + "\n\n" + s.strip()


def collect_paths() -> list[str]:
    """도감 목록 페이지에서 상세 페이지 경로를 모은다."""
    seeds = ["/", "/soldiers/", "/equipment/", "/hero/", "/heroes/", "/policies/", "/tiers/soldiers"]
    paths: set[str] = set()
    queue = list(seeds)
    for i in range(1, 80):
        queue.append("/policies/list/%03d" % i)
    while queue:
        path = queue.pop(0)
        if path in paths:
            continue
        paths.add(path)
        try:
            page = get(BASE + urllib.parse.quote(path, safe="/%"))
        except urllib.error.HTTPError:
            continue
        except Exception as exc:  # 네트워크 순간 오류는 건너뛴다
            print("  skip", path, exc)
            continue
        for m in re.finditer(r'href="([^"]+)"', page):
            href = H.unescape(m.group(1)).split("#")[0]
            full = urllib.parse.urljoin(BASE + path, href)
            if not full.startswith(BASE):
                continue
            p = full[len(BASE):] or "/"
            if p.startswith(("/assets", "/images")):
                continue
            if re.search(r"\.(png|jpe?g|svg|css|js|woff2?|ico|xml|txt|webp|json)$", p):
                continue
            if p not in paths:
                queue.append(p)
        time.sleep(0.05)
    return sorted(paths)


def namu_docs() -> None:
    docs = {
        "main": "9만 에이커",
        "병종": "9만 에이커/병종",
        "몹": "9만 에이커/몹",
        "영웅": "9만 에이커/영웅",
        "장비": "9만 에이커/장비",
    }
    for name, title in docs.items():
        url = "https://namu.moe/w/" + urllib.parse.quote(title)
        try:
            page = get(url)
        except Exception as exc:
            print("  namu skip", title, exc)
            continue
        s = re.sub(r"<script[\s\S]*?</script>", "", page)
        s = re.sub(r"<style[\s\S]*?</style>", "", s)
        i = s.find("<h2><a id='s-1'")
        if i > 0:
            s = s[i:]
        j = s.find('<div class="footnote')
        if j > 0:
            s = s[:j]
        s = re.sub(r"<pre><code>#!if[\s\S]*?</code></pre>", "", s)
        s = re.sub(r"<noscript>[\s\S]*?</noscript>", "", s)
        s = re.sub(
            r"<h([1-6])[^>]*>([\s\S]*?)</h\1>",
            lambda mm: "\n\n" + "#" * int(mm.group(1)) + " " + re.sub(r"<[^>]+>", "", mm.group(2)) + "\n",
            s,
        )
        s = re.sub(r"<li[^>]*>", "\n- ", s)
        s = re.sub(r"</?(p|div|ul|ol|br|table|tr)[^>]*>", "\n", s)
        s = re.sub(r"</t[dh]>", " | ", s)
        s = re.sub(r"<[^>]+>", "", s)
        s = H.unescape(s)
        s = re.sub(r"[ \t]+", " ", s)
        s = re.sub(r"\n\s*\n+", "\n\n", s).strip()
        with open(os.path.join(NAMU_OUT, name + ".md"), "w", encoding="utf-8") as f:
            f.write("# " + title + "\n\n" + s)
        print("  namu", name)
        time.sleep(0.2)


def main() -> int:
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(NAMU_OUT, exist_ok=True)
    print("위키 목록 수집 중…")
    paths = collect_paths()
    print("경로 %d개" % len(paths))
    saved = 0
    for path in paths:
        fname = (path.strip("/").replace("/", "__") or "index") + ".md"
        try:
            page = get(BASE + urllib.parse.quote(path, safe="/%"))
        except urllib.error.HTTPError:
            continue
        except Exception as exc:
            print("  skip", path, exc)
            continue
        with open(os.path.join(OUT, fname), "w", encoding="utf-8") as f:
            f.write(to_md(page, path.strip("/")))
        saved += 1
        time.sleep(0.05)
    print("저장 %d개 → %s" % (saved, OUT))
    print("나무위키 보강 문서…")
    namu_docs()
    return 0


if __name__ == "__main__":
    sys.exit(main())
