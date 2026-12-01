import sys, os, re, json

CH_DIR = r"D:\cursorObject\小说Wiki\analysis\liming\text\chapters"
ROSTER_PATH = r"D:\cursorObject\小说Wiki\analysis\liming\roster.txt"
PROF_DIR = r"D:\cursorObject\小说Wiki\analysis\liming\profiles"
NAMES = ["安达尔","罗佩妮","白银女皇","索尼娅","诺里斯","巴洛格尔","娜瑞提尔","安德鲁子爵","芬迪尔","桑提斯","罗伦","雯娜"]

roster = [l.strip() for l in open(ROSTER_PATH, encoding="utf-8") if l.strip()]
chcache = {}
def chap(n):
    if n not in chcache:
        p = os.path.join(CH_DIR, f"{n}.txt")
        if not os.path.exists(p):
            chcache[n] = None
        else:
            b = open(p, "rb").read()
            try:
                chcache[n] = b.decode("utf-8")
            except UnicodeDecodeError:
                chcache[n] = b.decode("gb18030", "ignore")
    return chcache[n]

stats = {}
allok = True
for name in NAMES:
    p = os.path.join(PROF_DIR, name + ".json")
    d = json.load(open(p, encoding="utf-8"))
    errs = []
    # evidence
    ev_ok = 0
    for e in d.get("evidence", []):
        m = re.match(r"【第(\d+)章】(.+)", e, re.S)
        if not m:
            errs.append(f"evidence格式错: {e[:20]}")
            continue
        ch, q = int(m.group(1)), m.group(2)
        if len(q) > 50:
            errs.append(f"evidence>50字 ch{ch}")
        t = chap(ch)
        if t is None:
            errs.append(f"章节不存在 ch{ch}")
        elif q in t:
            ev_ok += 1
        else:
            # find hint
            key = q[:6]
            idx = t.find(key)
            hint = t[max(0,idx-10):idx+60].replace("\n"," ") if idx>=0 else "(未找到开头)"
            errs.append(f"引文未逐字命中 ch{ch}: {q[:18]}... | 实际: {hint}")
    # timeline
    tl = d.get("timeline", [])
    for x in tl:
        if len(x.get("event","")) > 24: errs.append(f"timeline event>24: {x['event']}")
    # relationships
    rel = d.get("relationships", [])
    for r in rel:
        if r["name"] not in roster:
            errs.append(f"关系不在roster: {r['name']}")
        if len(r["relation"]) > 6: errs.append(f"relation>6: {r['relation']}")
    # stages
    st = d.get("stages", [])
    for s in st:
        if len(s.get("title","")) > 10: errs.append(f"title>10: {s['title']}")
        if len(s.get("situation","")) > 40: errs.append(f"situation>40: {s['situation']}")
    # persona
    pe = d.get("persona", {})
    if len(pe.get("appearance","")) > 60: errs.append("appearance>60")
    for x in pe.get("personality", []):
        if len(x) > 6: errs.append(f"personality>6: {x}")
    if len(pe.get("motivation","")) > 40: errs.append("motivation>40")
    if len(pe.get("arc","")) > 50: errs.append("arc>50")
    gn = d.get("genderNote","")
    if not re.match(r"^(男|女|不明)：", gn): errs.append("genderNote格式")
    if not (2 <= ev_ok and len(d.get("evidence",[])) <= 4): pass
    if ev_ok != len(d.get("evidence",[])):
        allok = False
    if errs:
        allok = False
    stats[name] = {
        "evidence": f"{ev_ok}/{len(d.get('evidence',[]))}",
        "timeline": len(tl),
        "relationships": len(rel),
        "stages": len(st),
        "gender": gn.split("：")[0],
        "errors": errs,
    }

for n, s in stats.items():
    flag = "OK " if not s["errors"] else "ERR"
    print(f"[{flag}] {n}: evidence={s['evidence']} timeline={s['timeline']} relationships={s['relationships']} stages={s['stages']} gender={s['gender']}")
    for e in s["errors"]:
        print("   -", e)
print("ALL_OK" if allok else "HAS_ERRORS")
