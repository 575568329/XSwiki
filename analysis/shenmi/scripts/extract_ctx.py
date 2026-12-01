import sys
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
import sys, re, os
ch_dir = r"D:\cursorObject\小说Wiki\analysis\shenmi\text\chapters"
name = sys.argv[1]
chs = [int(x) for x in sys.argv[2:]]
for n in chs:
    p = os.path.join(ch_dir, f"{n}.txt")
    if not os.path.exists(p): continue
    with open(p, encoding="utf-8") as fh:
        paras = [l.strip() for l in fh.read().split("\n") if l.strip()]
    print(f"\n########## 第{n}章 ##########")
    hit = set()
    for i,para in enumerate(paras):
        if name in para:
            for j in range(max(0,i-1), min(len(paras), i+2)):
                hit.add(j)
    prev = -2
    for j in sorted(hit):
        if j != prev+1: print("...")
        print(paras[j])
        prev = j
