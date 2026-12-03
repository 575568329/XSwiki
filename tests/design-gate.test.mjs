// 书目设计语言机器闸（SKILL 规则 42）：设计锁自检 + 四道检查的正反向测试
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLock, validateLock, checkTexts, positiveHits } from '../analysis/立绘成品/check-design.mjs';

const lock = loadLock();

test('设计锁：9 书、锁词全部在条目里有据、无跨书通用词', () => {
  assert.ok(lock && lock.books, '读不到 skills/dbst/books/design-lock.json');
  assert.equal(Object.keys(lock.books).length, 9);
  const v = validateLock(lock);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
});

test('否定句里的通用件不算带进（中英文都认）', () => {
  assert.equal(positiveHits('画面中不出现发髻、发簪、耳饰', '发髻'), 0, '顿号并列共享否定');
  assert.equal(positiveHits('no bun, no hairpin, no earrings', 'hairpin'), 0);
  assert.equal(positiveHits('long loose black hair with nothing put up — no topknot', 'topknot'), 0);
  assert.equal(positiveHits('乌发挽成发髻，插一支玉簪', '发髻'), 1, '正向提及要算');
  assert.equal(positiveHits('衣料素面无纹，腰间束素色丝绦', '丝绦'), 1, '前一分句的「无」不波及后一分句');
});

test('夜无疆：旧模板句 + 通用件的提示词不过闸，按条目写的过闸', () => {
  const bad = checkTexts('yewujiang',
    '画面以墨色浓淡与青绿淡彩为基调，仅以一线蓝金作点睛色。一位交领长袍、腰束带、束发玉冠的男子立于白昼日光下。',
    '1. [硬] 书目辨识度：①交领②腰带③发髻', lock);
  assert.equal(bad.pass, false);
  assert.ok(bad.problems.some(p => /禁用项/.test(p)), '模板句与禁用件要报出来');
  assert.ok(bad.problems.some(p => /色彩谱/.test(p)), '旧模板句要报「未按本书色彩谱」');
  assert.ok(bad.problems.some(p => /专属锚词/.test(p)), '清单锚全是通用件要报');
  const good = checkTexts('yewujiang',
    '画面以墨蓝近黑的夜雾底色与素白为基调，仅以一束火泉橘红的暖光作点睛色。长发披散垂腰，素白大袖长衣，腰束一条白色丝带，白鞋白袜；身后一座铜殿，脚下一泓火泉。',
    '1. [硬] 书目辨识度：①服制锚——大袖长衣＋白色丝带＋披散垂腰；②色彩锚——墨蓝近黑＋火泉橘红；③场景锚——铜殿', lock);
  assert.equal(good.pass, true, good.problems.join('；'));
  assert.equal(good.anchors.specific, 3);
});

test('清单没有「书目辨识度」条款、或锚数不足，都不过闸', () => {
  const p = '画面以墨蓝近黑的夜雾底色与素白为基调，仅以火泉橘红作点睛色。长发披散垂腰，素白大袖长衣，腰束白色丝带；身后一座铜殿。';
  assert.ok(checkTexts('yewujiang', p, '1. [硬] 姿态\n2. [硬] 裁切', lock).problems.some(x => /书目辨识度/.test(x)));
  const two = checkTexts('yewujiang', p, '1. [硬] 书目辨识度：①大袖长衣②铜殿', lock);
  assert.equal(two.pass, false);
  assert.ok(checkTexts('yewujiang', null, '1. [硬] 书目辨识度：①大袖长衣②铜殿③火泉', lock).problems.includes('缺 prompt.txt'));
});

test('露肤尺度不归机器闸管：诡秘「低胸」无论是否妩媚型都不拦；「大面积裸露」这类露骨边界照拦', () => {
  const p = '画面以炭黑与深蓝近黑为基调，仅以黄铜与绯红作点睛色。一位成年女子身穿低胸晚礼服，鲸骨裙撑，红手套，金链怀表，白纱手套；街角淡黄色雾霾，苍白黯淡的太阳。';
  const plain = '1. [硬] 书目辨识度：①服制锚——鲸骨裙撑＋红手套；②色彩锚——炭黑＋黄铜；③场景锚——淡黄色雾霾\n类型标签：女｜成年｜气质端庄｜正面';
  const mei = plain.replace('气质端庄', '气质妩媚');
  const a = checkTexts('guimizhizhu', p, plain, lock);
  assert.equal(a.mei, false);
  assert.equal(a.pass, true, a.problems.join('；'));
  const b = checkTexts('guimizhizhu', p, mei, lock);
  assert.equal(b.mei, true);
  assert.equal(b.pass, true, b.problems.join('；'));
  const c = checkTexts('zhetian', '画面以玄黑浓墨与月白留白为基调，青铜锈青与荒古紫为辅，赤金点睛。大袖飘飘，披发不冠，腰束玉带，大面积裸露；血色夕阳，荒古禁地。', '1. [硬] 书目辨识度：①大袖飘飘②腰束玉带③血色夕阳\n类型标签：女｜成年｜气质妩媚｜正面', lock);
  assert.ok(c.problems.some(x => /禁用项.*大面积裸露/.test(x)), '露骨边界对全员生效');
  const d = checkTexts('guimizhizhu', p + '，大面积裸露。', mei, lock);
  assert.ok(d.problems.some(x => /禁用项.*大面积裸露/.test(x)), '露骨边界对全 9 书全局生效');
});
