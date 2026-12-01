# -*- coding: utf-8 -*-
"""Scan chapters for bundle-5 character mentions; output per-chapter counts."""
import os, sys, json, re

CHAPTERS = r"D:\cursorObject\小说Wiki\analysis\yewujiang\text\chapters"
NAMES = ["玄土","季星然","赵梓渊","陆泽","金垣","冯易安","蒲恒","徐源","云望舒","青牛","程晟","沐清","崔宏","陆虞","崔贺","高禅"]
# substring guards: name -> set of longer strings that contain it (to exclude)
GUARD = {
    "沐清": ["沐清月","谢沐清"],
    "青牛": [],
    "崔宏": [],
}

def count_occ(text, name):
    total = 0
    # count all occurrences of name, then subtract occurrences that are part of guarded longer names
    total = text.count(name)
    for g in GUARD.get(name, []):
        total -= text.count(g)
    return total

def main():
    files = [f for f in os.listdir(CHAPTERS) if f.endswith(".txt")]
    result = {n: {"total": 0, "chapters": {}} for n in NAMES}
    for f in files:
        m = re.match(r"(\d+)\.txt", f)
        if not m:
            continue
        ch = int(m.group(1))
        with open(os.path.join(CHAPTERS, f), encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        for n in NAMES:
            c = count_occ(text, n)
            if c > 0:
                result[n]["total"] += c
                result[n]["chapters"][str(ch)] = c
    out = {}
    for n in NAMES:
        chs = sorted(result[n]["chapters"].items(), key=lambda kv: (-kv[1], int(kv[0])))
        out[n] = {"total": result[n]["total"], "top": chs[:25], "all_chapters": sorted(int(k) for k in result[n]["chapters"])}
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "scan_out.json"), "w", encoding="utf-8") as fh:
        fh.write(json.dumps(out, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    main()
