import sys, os, re, json, collections

CH_DIR = sys.argv[1]
OUT_DIR = sys.argv[2]
CFG = json.loads(sys.argv[3])

# roster names -> short keys for co-occurrence
ROSTER = CFG["roster"]  # list of full names
SHORT = {}
for n in ROSTER:
    s = n.split("·")[0]
    SHORT[s] = n

chapters = []
for fn in os.listdir(CH_DIR):
    if fn.endswith(".txt"):
        num = int(fn.split(".")[0])
        chapters.append((num, os.path.join(CH_DIR, fn)))
chapters.sort()

def read_text(p):
    with open(p, "rb") as f:
        b = f.read()
    for enc in ("utf-8", "gb18030"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            continue
    return b.decode("utf-8", "ignore")

targets = CFG["targets"]  # [{"name":..., "aliases":[...]}]
counts = {t["name"]: collections.Counter() for t in targets}
cooc = {t["name"]: collections.Counter() for t in targets}

# windows to save: first 3 chapters where each name appears + its top chapters (by count)
MAXC = 14
keep = {t["name"]: set() for t in targets}
# first pass: count
texts_cache = {}
for num, p in chapters:
    t = read_text(p)
    texts_cache[num] = t
    present_roster = []
    for s, full in SHORT.items():
        if s in t:
            present_roster.append(full)
    for tgt in targets:
        name = tgt["name"]
        c = sum(t.count(a) for a in tgt["aliases"])
        if c:
            counts[name][num] = c
            for full in present_roster:
                if full != name:
                    cooc[name][full] += 1

# second: choose chapters
for tgt in targets:
    name = tgt["name"]
    cc = counts[name]
    if not cc:
        continue
    nums = sorted(cc.keys())
    sel = nums[:3] + [n for n, _ in cc.most_common(MAXC)]
    keep[name] = sorted(set(sel))[:MAXC + 3]

def windows(t, aliases, limit=8, radius=130):
    out = []
    for a in aliases:
        for m in re.finditer(re.escape(a), t):
            s = max(0, m.start() - radius)
            e = min(len(t), m.end() + radius)
            frag = t[s:e].replace("\r", " ").replace("\n", " ")
            out.append(frag)
            if len(out) >= limit:
                return out
    return out

os.makedirs(OUT_DIR, exist_ok=True)
for tgt in targets:
    name = tgt["name"]
    fn = os.path.join(OUT_DIR, "dump_" + name + ".txt")
    with open(fn, "w", encoding="utf-8") as f:
        cc = counts[name]
        if not cc:
            f.write(f"=== {name}: NO MATCH ===\n")
            continue
        nums = sorted(cc.keys())
        f.write(f"=== {name} ===\n")
        f.write(f"total_chapters={len(cc)} total_mentions={sum(cc.values())} first={nums[0]} last={nums[-1]}\n")
        f.write("top: " + ", ".join(f"{n}({c})" for n, c in cc.most_common(30)) + "\n")
        f.write("cooc: " + ", ".join(f"{n}({c})" for n, c in cooc[name].most_common(14)) + "\n")
        for n in keep[name]:
            f.write(f"\n--- ch {n} (cnt={cc.get(n,0)}) ---\n")
            for w in windows(texts_cache[n], tgt["aliases"]):
                f.write("| " + w + "\n")
    print("wrote", fn, "chapters:", len(cc))
