# -*- coding: utf-8 -*-
"""Verify bundle-5 profiles: evidence verbatim hit, roster check, field limits."""
import os, sys, io, json, re

BASE = r"D:\cursorObject\小说Wiki\analysis\yewujiang"
CHAPTERS = os.path.join(BASE, "text", "chapters")
PROFILES = os.path.join(BASE, "profiles")
NAMES = ["玄土","季星然","赵梓渊","陆泽","金垣","冯易安","蒲恒","徐源","云望舒","青牛","程晟","沐清","崔宏","陆虞","崔贺","高禅"]

def main():
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
    roster = set(l.strip() for l in open(os.path.join(BASE, "roster.txt"), encoding="utf-8") if l.strip())
    ch_cache = {}
    ok_all = True
    stats = []
    for n in NAMES:
        path = os.path.join(PROFILES, n + ".json")
        try:
            d = json.load(open(path, encoding="utf-8"))
        except Exception as e:
            print(f"[FAIL] {n}: JSON parse error {e}")
            ok_all = False
            continue
        errs = []
        # evidence verbatim
        ev = d.get("evidence", [])
        for s in ev:
            m = re.match(r"【第(\d+)章】(.*)", s)
            if not m:
                errs.append(f"evidence format: {s[:20]}")
                continue
            ch, q = int(m.group(1)), m.group(2)
            if ch not in ch_cache:
                p = os.path.join(CHAPTERS, f"{ch}.txt")
                ch_cache[ch] = open(p, encoding="utf-8", errors="replace").read() if os.path.exists(p) else None
            if ch_cache[ch] is None:
                errs.append(f"ch{ch} file missing")
            elif q not in ch_cache[ch]:
                errs.append(f"ch{ch} NOT verbatim: {q[:30]}")
        # counts
        n_ev, n_tl = len(ev), len(d.get("timeline", []))
        n_rl, n_st = len(d.get("relationships", [])), len(d.get("stages", []))
        if not (2 <= n_ev <= 3): errs.append(f"evidence count {n_ev}")
        if not (3 <= n_tl <= 6): errs.append(f"timeline count {n_tl}")
        if not (1 <= n_rl <= 4): errs.append(f"relationships count {n_rl}")
        if not (2 <= n_st <= 3): errs.append(f"stages count {n_st}")
        # roster
        for r in d.get("relationships", []):
            if r["name"] not in roster:
                errs.append(f"relationship '{r['name']}' NOT in roster")
        # genderNote
        gn = d.get("genderNote", "")
        if not gn or not re.match(r"^(男|女|不明)", gn):
            errs.append(f"genderNote bad: {gn}")
        # timeline chapters ordered
        tl_chs = [t["chapter"] for t in d.get("timeline", [])]
        if tl_chs != sorted(tl_chs): errs.append("timeline not ordered")
        if errs:
            ok_all = False
            for e in errs:
                print(f"[FAIL] {n}: {e}")
        stats.append((n, n_ev, n_tl, n_rl, n_st, gn))
    print()
    for n, a, b, c, e, g in stats:
        print(f"{n}: evidence={a} timeline={b} relationships={c} stages={e} gender={g}")
    print()
    print("ALL PASS" if ok_all else "HAS FAILURES")

if __name__ == "__main__":
    main()
