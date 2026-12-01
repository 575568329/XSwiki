# -*- coding: utf-8 -*-
import json, re, io, sys, os

BASE = r"D:\cursorObject\小说Wiki\analysis\zhetian"
CH = os.path.join(BASE, "text", "chapters")
PROFILES = os.path.join(BASE, "profiles")
NAMES = ["杨云腾","齐云","伯逸","石中轩","姬云腾","兽神","大鹏皇","柳云","灵皇","白虎道人","姜婷婷"]

roster = set()
with io.open(os.path.join(BASE, "roster.txt"), encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if line:
            roster.add(line)

cache = {}
def chapter_text(n):
    if n not in cache:
        with io.open(os.path.join(CH, "%d.txt" % n), encoding="utf-8") as f:
            cache[n] = f.read()
    return cache[n]

ok = True
summary = []
for name in NAMES:
    p = os.path.join(PROFILES, name + ".json")
    with io.open(p, encoding="utf-8") as f:
        d = json.load(f)
    errs = []
    # evidence verbatim
    ev = d.get("evidence", [])
    for e in ev:
        m = re.match(r"【第(\d+)章】(.*)$", e)
        if not m:
            errs.append("evidence格式: " + e[:20]); continue
        ch, quote = int(m.group(1)), m.group(2)
        if quote not in chapter_text(ch):
            errs.append("引文未命中 第%d章: %s" % (ch, quote[:25]))
        if len(quote) > 50:
            errs.append("引文超50字 第%d章" % ch)
    # relationships in roster
    rels = d.get("relationships", [])
    for r in rels:
        if r["name"] not in roster:
            errs.append("对方不在roster: " + r["name"])
        if len(r["relation"]) > 6:
            errs.append("relation超6字: " + r["relation"])
    # persona lengths
    per = d.get("persona", {})
    if "arc" not in per: errs.append("persona缺arc或结构错误")
    if len(per.get("appearance","")) > 60: errs.append("appearance超60字")
    if not (2 <= len(per["personality"]) <= 4): errs.append("personality条数")
    for x in per["personality"]:
        if len(x) > 6: errs.append("personality超6字: " + x)
    if len(per["motivation"]) > 40: errs.append("motivation超40字")
    if len(per.get("arc","")) > 50: errs.append("arc超50字")
    # timeline
    tl = d.get("timeline", [])
    if not (3 <= len(tl) <= 6): errs.append("timeline条数=%d" % len(tl))
    for t in tl:
        if len(t["event"]) > 24: errs.append("event超24字: " + t["event"])
        if not isinstance(t["chapter"], int): errs.append("chapter非整数")
    # stages
    st = d.get("stages", [])
    if not (2 <= len(st) <= 3): errs.append("stages条数=%d" % len(st))
    for s in st:
        if len(s["title"]) > 10: errs.append("title超10字: " + s["title"])
        if len(s["situation"]) > 40: errs.append("situation超40字: " + s["situation"])
    gn = d.get("genderNote", "")
    if not gn: errs.append("genderNote缺失")
    # 最低合格线
    if len(ev) < 2: errs.append("evidence<2")
    if len(st) < 2: errs.append("stages<2")
    status = "PASS" if not errs else "FAIL"
    if errs: ok = False
    summary.append("%s %s evidence=%d timeline=%d relationships=%d stages=%d gender=%s" % (
        name, status, len(ev), len(tl), len(rels), len(st), gn.split("：")[0]))
    for e in errs:
        summary.append("    !! " + e)

print("\n".join(summary))
print("\nALL PASS" if ok else "\nHAS FAILURES")
