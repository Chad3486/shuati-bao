/* 导入模板的回归测试：模板必须「自己就能导入」。
   已有核心：模板给用户看、给别的 AI 填，如果示例区本身解析不出题（少答案、题型标记写错、
   选项被并到一行），用户照着改出来的东西也会一路错下去。
   跑法：node --test scripts/template.test.js */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

(0, eval)(
  fs.readFileSync(path.join(__dirname, '..', 'js', 'canon.js'), 'utf8')
  + '\nglobalThis.__Canon = Canon;'
);
(0, eval)(
  fs.readFileSync(path.join(__dirname, '..', 'js', 'template.js'), 'utf8')
  + '\nglobalThis.__TPL = IMPORT_TEMPLATE;'
  + '\nglobalThis.__TPLN = IMPORT_TEMPLATE_NAME;'
  + '\nglobalThis.__TPLC = IMPORT_TEMPLATE_SAMPLE_COUNT;'
);

const Canon = globalThis.__Canon;
const TPL = globalThis.__TPL;

test('模板示例区能直接解析成题，且每题都有答案、无格式错误', () => {
  const r = Canon.parse(TPL);
  assert.strictEqual(r.errors.length, 0, '模板里有格式错误：' + JSON.stringify(r.errors.map(e => e.msg)));
  assert.strictEqual(r.questions.length, globalThis.__TPLC, '示例题数与常量不一致');
  assert.strictEqual(r.stats.missing, 0, '模板示例里有题没答案');
  r.questions.forEach((q) => {
    assert.ok(q.answer, `第 ${q.no} 题缺答案`);
    assert.ok(q.stem && q.stem.trim(), `第 ${q.no} 题题干为空`);
  });
});

test('模板里给 AI 的规则说明不会变成题目', () => {
  const r = Canon.parse(TPL);
  r.questions.forEach((q) => {
    assert.doesNotMatch(q.stem, /^怎么用|^给 AI 的规则|^空白骨架/, `说明行被当成题干：${q.stem.slice(0, 20)}`);
  });
});

test('模板文件名是 .txt，方便直接发给别的工具', () => {
  assert.match(globalThis.__TPLN, /\.txt$/);
});
