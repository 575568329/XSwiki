# -*- coding: utf-8 -*-
"""Extract paragraphs containing a name from given chapters.
Usage: extract_ctx.py <name> <ch1> <ch2> ...
Prints [[chN]] markers + paragraphs (and 1 neighbor paragraph before/after when short).
"""
import os, sys, io, re

CHAPTERS = r"D:\cursorObject\小说Wiki\analysis\yewujiang\text\chapters"
GUARD = {
    "沐清": ["沐清月", "谢沐清"],
}

def count_occ(text, name):
    c = text.count(name)
    for g in GUARD.get(name, []):
        c -= text.count(g)
    return c

def main():
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
    name = sys.argv[1]
    chapters = [int(x) for x in sys.argv[2:]]
    for ch in chapters:
        path = os.path.join(CHAPTERS, f"{ch}.txt")
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8", errors="replace") as fh:
            paras = [p.strip() for p in fh.read().split("\n") if p.strip()]
        for i, p in enumerate(paras):
            if count_occ(p, name) > 0:
                print(f"[[ch{ch}|p{i}]]{p}")
        print()

if __name__ == "__main__":
    main()
