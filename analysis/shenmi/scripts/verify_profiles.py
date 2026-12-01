import json, re, os, sys
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
base = r"D:\cursorObject\小说Wiki\analysis\shenmi"
ch_dir = os.path.join(base, "text", "chapters")
prof_dir = os.path.join(base, "profiles")
roster = set(l.strip() for l in open(os.path.join(base,"roster.txt"),encoding="utf-8") if l.strip())
names = ["爱德蒙","馆长","文森特","温特沃斯","克罗夫特","罗杰斯","霍兰德","彭德尔顿"]
ok = True
for nm in names:
    p = os.path.join(prof_dir, nm+".json")
    d = json.load(open(p, encoding="utf-8"))
    issues = []
    # evidence verbatim
    for ev in d["evidence"]:
        m = re.match(r"【第(\d+)章】(.*)", ev, re.S)
        if not m: issues.append(f"evidence格式: {ev[:20]}"); continue
        ch, q = int(m.group(1)), m.group(2).strip()
        t = open(os.path.join(ch_dir, f"{ch}.txt"), encoding="utf-8").read()
        if q not in t:
            issues.append(f"引文未命中 ch{ch}: {q[:30]}")
        if len(q) > 50: issues.append(f"引文超50字 ch{ch}")
    # roster
    for r in d["relationships"]:
        if r["name"] not in roster: issues.append(f"roster外: {r['name']}")
    if len(d["relationships"]) > 8: issues.append("关系超8条")
    # counts
    print(f"== {nm}: evidence={len(d['evidence'])} timeline={len(d['timeline'])} rel={len(d['relationships'])} stages={len(d['stages'])} gender={d['genderNote'][:2]}")
    # lengths
    pa = d["persona"]
    if len(pa["appearance"])>60: issues.append(f"appearance超60:{len(pa['appearance'])}")
    if len(pa["motivation"])>40: issues.append(f"motivation超40:{len(pa['motivation'])}")
    if len(pa["arc"])>50: issues.append(f"arc超50:{len(pa['arc'])}")
    for w in pa["personality"]:
        if len(w)>6: issues.append(f"性格词超6字:{w}")
    if not (3<=len(pa["personality"])<=5): issues.append(f"性格词数{len(pa['personality'])}")
    for tl in d["timeline"]:
        if len(tl["event"])>24: issues.append(f"timeline超24字 ch{tl['chapter']}:{tl['event']}")
    if not (4<=len(d["timeline"])<=8): issues.append(f"timeline条数{len(d['timeline'])}")
    for r in d["relationships"]:
        if len(r["relation"])>6: issues.append(f"relation超6字:{r['relation']}")
    for s in d["stages"]:
        if len(s["title"])>10: issues.append(f"stage标题超10:{s['title']}")
        if len(s["situation"])>40: issues.append(f"situation超40:{s['situation']}")
        if s["chapterStart"]>s["chapterEnd"]: issues.append(f"stage区间倒置:{s['title']}")
    if len(d["genderNote"])>16: issues.append("genderNote过长")
    if issues:
        ok = False
        for i in issues: print("   [问题]", i)
    else:
        print("   [通过] 全部检查")
print("ALL OK" if ok else "HAS ISSUES")
