import os, re, sys, json
ch_dir = r"D:\cursorObject\小说Wiki\analysis\shenmi\text\chapters"
names = ["爱德蒙","馆长","文森特","温特沃斯","克罗夫特","罗杰斯","霍兰德","彭德尔顿"]
# exclusion patterns for false positives
exclude = {"克罗夫特":["克罗夫特郡"]}
res = {}
for f in os.listdir(ch_dir):
    if not f.endswith(".txt"): continue
    n = int(f[:-4])
    with open(os.path.join(ch_dir,f),encoding="utf-8") as fh:
        t = fh.read()
    for name in names:
        tt = t
        for pat in exclude.get(name,[]):
            tt = tt.replace(pat,"")
        c = tt.count(name)
        if c>0:
            res.setdefault(name,{})[n]=c
for name in names:
    chs = res.get(name,{})
    total = sum(chs.values())
    top = sorted(chs.items(), key=lambda x:-x[1])[:40]
    bynum = sorted(chs.keys())
    print(f"=== {name} total={total} chapters={len(chs)} ===")
    print("top:", ",".join(f"{c}({v})" for c,v in top))
    print("first10:", bynum[:12], "last5:", bynum[-5:])
