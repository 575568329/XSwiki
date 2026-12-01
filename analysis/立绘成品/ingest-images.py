# -*- coding: utf-8 -*-
"""入库（layout v2，2026-12-01 数据结构重设计）：把当前候选图登记进插件数据层。
设计：docs/plans/2026-12-01-数据结构重设计-design.md §三 §六

做什么（每个 id）：
  ① books/<书id>/<人物id>/candidate.jpg → 宽 1024 等比 WebP（q90）→ plugin/data/books/<书id>/images/<人物id>.webp
     与 plugin-src/public/data/books/<书id>/images/ 同名副本
  ② 在该书 portraits.json 里登记 { file, added, prompt, archive }（提示词 / 档案取自人物文件夹的 prompt.txt / archive.md）
  ③ 人物文件夹 meta.json 标 ingested=true；默认清掉 candidates/（定稿即清；挂起待用户挑图的不要跑本脚本，或加 --keep-candidates）
用法：python ingest-images.py <人物id | 书id/人物id> ... [--keep-candidates]
入库前必须已过审（盲审 accept 系，或用户人工验收）；本脚本不判断过审，analysis/立绘成品/audit.mjs 负责核对。
入库后依次跑：node analysis/sync-data.mjs → cd plugin-src && npx vite build → cd .. && npm test → node analysis/立绘成品/audit.mjs
"""
import sys, os, re, json, io, shutil, datetime
from PIL import Image

_d = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(_d))
DATA = os.path.join(REPO, 'plugin', 'data')
PUB = os.path.join(REPO, 'plugin-src', 'public', 'data')
CHAR_ID_RE = re.compile(r'^[a-z][a-z0-9]*(-[a-z0-9]+)*$')

args = [a for a in sys.argv[1:] if a != '--keep-candidates']
keep = '--keep-candidates' in sys.argv
if not args:
    print(__doc__); sys.exit(1)

def load(p):
    with io.open(p, encoding='utf-8') as f: return json.load(f)

owner = {}
cat = load(os.path.join(DATA, 'books.json'))
books = {b['id']: load(os.path.join(DATA, b['file'])) for b in cat['books']}
for bid, j in books.items():
    for c in j['characters']: owner[c['id']] = bid

def resolve(arg):
    m = re.match(r'^(?:([a-z0-9]+)/)?(.+)$', arg)
    want, cid = m.group(1), m.group(2)
    if not CHAR_ID_RE.match(cid): return None, None, f'人物 id 格式不合规（须纯 ASCII 小写）：{cid}'
    bid = owner.get(cid)
    if not bid: return None, None, f'人物不在任何书目里：{cid}'
    if want and want != bid: return None, None, f'人物归属不符：{cid} 属于 {bid}，不是 {want}'
    return bid, cid, None

ok = 0
for arg in args:
    bid, cid, err = resolve(arg)
    if err: print('✗ ' + err); continue
    cdir = os.path.join(REPO, 'analysis', '立绘成品', 'books', bid, cid)
    src = os.path.join(cdir, 'candidate.jpg')
    if not os.path.isfile(src): print(f'✗ 缺候选图：{os.path.relpath(src, REPO)}'); continue
    im = Image.open(src).convert('RGB')
    if im.width != 1024:
        im = im.resize((1024, round(im.height * 1024 / im.width)), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, 'WEBP', quality=90, method=6)
    for base in (DATA, PUB):                              # ① 图片双副本（编辑源 + vite 构建源）
        os.makedirs(os.path.join(base, 'books', bid, 'images'), exist_ok=True)
        with open(os.path.join(base, 'books', bid, 'images', cid + '.webp'), 'wb') as f: f.write(buf.getvalue())
    # ② 登记进该书 portraits.json
    pf = os.path.join(DATA, 'books', bid, 'portraits.json')
    portraits = load(pf)
    rec = dict(portraits.get(cid, {}))
    rec.update(file=cid + '.webp', added=datetime.date.today().isoformat())
    for key, fname in (('prompt', 'prompt.txt'), ('archive', 'archive.md')):
        fp = os.path.join(cdir, fname)
        if os.path.isfile(fp):
            with io.open(fp, encoding='utf-8') as f: txt = f.read().strip()
            if txt: rec[key] = txt
            else: rec.pop(key, None)
        else: rec.pop(key, None)
    portraits[cid] = rec
    ordered = {k: portraits[k] for k in sorted(portraits)}          # 键按人物 id 排序，文件内容稳定、便于比对
    with io.open(pf, 'w', encoding='utf-8', newline='\n') as f: f.write(json.dumps(ordered, ensure_ascii=False, separators=(',', ':')))
    # ③ meta.json 与候选清理
    mf = os.path.join(cdir, 'meta.json')
    meta = load(mf) if os.path.isfile(mf) else {'book': bid, 'name': cid}
    meta['ingested'] = True; meta['ingested_at'] = datetime.date.today().isoformat()
    with io.open(mf, 'w', encoding='utf-8', newline='\n') as f: f.write(json.dumps(meta, ensure_ascii=False, indent=1) + '\n')
    cand = os.path.join(cdir, 'candidates')
    if not keep and os.path.isdir(cand):
        shutil.rmtree(cand); print(f'🧹 候选已清: books/{bid}/{cid}/candidates/（定稿即清，SKILL 规则 35）')
    ok += 1
    print(f"✓ {bid}/{cid} → books/{bid}/images/{cid}.webp（{im.width}x{im.height}，{len(buf.getvalue()) // 1024}KB）｜已登记 portraits.json")
print(f'完成 {ok}/{len(args)}')
if ok:
    print('下一步：node analysis/sync-data.mjs → cd plugin-src && npx vite build → cd .. && npm test → node analysis/立绘成品/audit.mjs')
sys.exit(0 if ok == len(args) else 1)
