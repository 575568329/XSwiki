# -*- coding: utf-8 -*-
"""Self-check for bundle-3 expanded profiles: verbatim evidence, roster, limits."""
import json, re, os, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

BASE = r"D:\cursorObject\小说Wiki\analysis\yewujiang"
PROF = os.path.join(BASE, "profiles")
CH = os.path.join(BASE, "text", "chapters")

names = ["凌御","黎青云","六欲","钱诚","唐瑾","许岳平","孔渊行","紫电兽","徐晟"]

roster = set()
with open(os.path.join(BASE, "roster.txt"), encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if line:
            roster.add(line)

fails = []
summary = []
for nm in names:
    p = os.path.join(PROF, nm + ".json")
    with open(p, encoding="utf-8") as f:
        d = json.load(f)
    # evidence verbatim check
    ev_ok = ev_total = 0
    for ev in d["evidence"]:
        m = re.match(r"【第(\d+)章】(.+)", ev)
        if not m:
            fails.append(f"{nm}: evidence格式错误 {ev[:20]}")
            continue
        chn, quote = int(m.group(1)), m.group(2)
        fp = os.path.join(CH, f"{chn}.txt")
        with open(fp, encoding="utf-8") as f:
            txt = f.read()
        ev_total += 1
        if quote in txt:
            ev_ok += 1
        else:
            fails.append(f"{nm}: 第{chn}章引文未逐字命中: {quote}")
        if len(quote) > 50:
            fails.append(f"{nm}: 引文超50字: {quote}")
    # roster check
    for r in d["relationships"]:
        if r["name"] not in roster:
            fails.append(f"{nm}: 关系对象不在roster: {r['name']}")
        if len(r["relation"]) > 6:
            fails.append(f"{nm}: relation超6字: {r['relation']}")
    if len(d["relationships"]) > 8:
        fails.append(f"{nm}: relationships超过8条")
    # structure counts / limits
    if not (2 <= len(d["evidence"]) <= 4):
        fails.append(f"{nm}: evidence条数{len(d['evidence'])}不在2-4")
    if not (4 <= len(d["timeline"]) <= 8):
        fails.append(f"{nm}: timeline条数{len(d['timeline'])}不在4-8")
    if not (2 <= len(d["stages"]) <= 5):
        fails.append(f"{nm}: stages条数{len(d['stages'])}不在2-5")
    pe = d["persona"]
    if len(pe["appearance"]) > 60: fails.append(f"{nm}: appearance超60字")
    if not (3 <= len(pe["personality"]) <= 5): fails.append(f"{nm}: personality条数不在3-5")
    for x in pe["personality"]:
        if len(x) > 6: fails.append(f"{nm}: personality项超6字: {x}")
    if len(pe["motivation"]) > 40: fails.append(f"{nm}: motivation超40字")
    if len(pe["arc"]) > 50: fails.append(f"{nm}: arc超50字")
    for t in d["timeline"]:
        if len(t["event"]) > 24: fails.append(f"{nm}: timeline事件超24字: {t['event']}")
        if not (1 <= t["chapter"] <= 858): fails.append(f"{nm}: 章号越界{t['chapter']}")
    for s in d["stages"]:
        if len(s["title"]) > 10: fails.append(f"{nm}: stage标题超10字: {s['title']}")
        if len(s["situation"]) > 40: fails.append(f"{nm}: situation超40字: {s['situation']}")
        if not (1 <= s["chapterStart"] <= s["chapterEnd"] <= 858):
            fails.append(f"{nm}: stage章区间异常 {s['chapterStart']}-{s['chapterEnd']}")
    if not re.match(r"^(男|女|不明)：.{1,12}$", d["genderNote"]):
        fails.append(f"{nm}: genderNote格式/超长: {d['genderNote']}")
    summary.append((nm, len(d["evidence"]), len(d["timeline"]), len(d["relationships"]),
                    len(d["stages"]), d["genderNote"].split("：")[0]))

for row in summary:
    print(f"{row[0]}: evidence={row[1]} timeline={row[2]} relationships={row[3]} stages={row[4]} gender={row[5]}")
print("---")
if fails:
    print("FAILED CHECKS:")
    for x in fails:
        print(" -", x)
else:
    print("ALL CHECKS PASSED")
