// 本地立绘库测试（P0-a，方案 §3.2）：注入 NOVEL_WIKI_CACHE 隔离目录，直测 preload 的 window.services
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nwiki-portraits-'));
process.env.NOVEL_WIKI_CACHE = TMP;
globalThis.window = globalThis;

// plugin-src/package.json 带 type:module，preload.js 无法直接 require —— 拷为 .cjs 再加载
//（preload 立绘函数只依赖 NOVEL_WIKI_CACHE；tmp 下无 config.json/data/ 均走默认空分支）
fs.copyFileSync(path.join(ROOT, 'plugin-src', 'public', 'preload.js'), path.join(TMP, 'preload.cjs'));
createRequire(import.meta.url)(path.join(TMP, 'preload.cjs'));
const S = globalThis.services;

const B = 'xuanjianxianzu', CID = 'liqinghong';
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');

test('save → list 往返：落盘 + sidecar + dataUrl 直显', () => {
  const r = S.saveLocalPortrait(B, CID, PNG, { seed: 12345, prompt: '测试提示词', model: 'doubao-seedream', channel: 'ark' });
  assert.equal(r.ok, true, '保存应成功: ' + JSON.stringify(r));
  assert.match(r.file, /^liqinghong-\d{14}\d{3}-2345\.png$/, '文件名=角色-时间戳(秒+毫秒)-seed后缀');
  const list = S.listLocalPortraits(B, CID);
  assert.equal(list.length, 1);
  assert.equal(list[0].src, 'generated');
  assert.equal(list[0].prompt, '测试提示词');
  assert.ok(list[0].dataUrl.startsWith('data:image/png;base64,'));
  const sidecar = path.join(TMP, 'portraits', r.file.replace(/\.png$/, '.json'));
  assert.ok(fs.existsSync(sidecar), 'sidecar 应存在');
});

test('选中记忆：official / 文件名 / null 清空', () => {
  assert.equal(S.getPortraitSelection(B, CID), null, '初始无选中');
  S.setPortraitSelection(B, CID, 'official');
  assert.equal(S.getPortraitSelection(B, CID), 'official');
  const f = S.listLocalPortraits(B, CID)[0].f;
  S.setPortraitSelection(B, CID, f);
  assert.equal(S.getPortraitSelection(B, CID), f);
  S.setPortraitSelection(B, CID, null);
  assert.equal(S.getPortraitSelection(B, CID), null);
});

test('上限 20 淘汰最旧，evicted 回传', () => {
  for (let i = 0; i < 20; i++) {
    const r = S.saveLocalPortrait(B, 'tier3char0', PNG, {});
    assert.equal(r.ok, true);
  }
  const r21 = S.saveLocalPortrait(B, 'tier3char0', PNG, {});
  assert.equal(r21.ok, true);
  assert.ok(Array.isArray(r21.evicted) && r21.evicted.length === 1, '第 21 张应淘汰 1 张');
  assert.equal(S.listLocalPortraits(B, 'tier3char0').length, 20);
});

test('删除：文件+sidecar+索引+选中联动清理', () => {
  const before = S.listLocalPortraits(B, CID);
  const f = before[0].f;
  S.setPortraitSelection(B, CID, f);
  const r = S.deleteLocalPortrait(B, CID, f);
  assert.equal(r.ok, true);
  assert.equal(S.listLocalPortraits(B, CID).length, before.length - 1);
  assert.ok(!fs.existsSync(path.join(TMP, 'portraits', f)), '图文件应删除');
  assert.ok(!fs.existsSync(path.join(TMP, 'portraits', f.replace(/\.png$/, '.json'))), 'sidecar 应删除');
  assert.equal(S.getPortraitSelection(B, CID), null, '删除选中项应清空选中');
});

test('防路径逃逸与非法输入', () => {
  assert.equal(S.deleteLocalPortrait(B, CID, '../evil.png').ok, false, '路径逃逸应拒绝');
  assert.equal(S.deleteLocalPortrait(B, CID, 'otherchar-1.png').ok, false, '他角色文件名应拒绝');
  assert.equal(S.saveLocalPortrait(B, CID, 'not-a-dataurl', {}).ok, false, '非法 dataUrl 应拒绝');
  assert.equal(S.saveLocalPortrait(B, CID, 'data:image/png;base64,', {}).ok, false, '空 body 应拒绝');
});

test('列表按书/角色隔离 + 索引自愈（文件丢失项剔除）', () => {
  const r = S.saveLocalPortrait('guimizhizhu', 'klein', PNG, { src: 'community', from: 'a1b2c3', fromAuthor: '书友_张三' });
  assert.equal(r.ok, true);
  assert.equal(S.listLocalPortraits('guimizhizhu', 'klein').length, 1);
  assert.equal(S.listLocalPortraits(B, 'klein').length, 0, '跨书隔离');
  // 删掉磁盘文件 → 下次列表自愈剔除
  fs.unlinkSync(path.join(TMP, 'portraits', r.file));
  assert.equal(S.listLocalPortraits('guimizhizhu', 'klein').length, 0, '丢失文件应自愈剔除');
});

// 清理临时目录（Windows 上文件被占用时静默失败无妨，tmp 目录系统会清）
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });
