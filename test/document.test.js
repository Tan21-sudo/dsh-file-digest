import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelsFor, parseDoc, renderAuto, mergeDoc, disambiguate } from '../src/document.js';

const zh = labelsFor('zh');
const now = new Date(2026, 11, 26, 20, 0);

test('labels fallback', () => {
  assert.equal(labelsFor('xx').notesHead, '## Notes');
});

test('parse keeps notes verbatim', () => {
  const text = '# 文件说明\n\n| a | b |\n\n## 手写备注\n\n我的话 | 带管道\n第二行';
  const { notes } = parseDoc(text, zh);
  assert.ok(notes.startsWith('## 手写备注'));
  assert.ok(notes.includes('我的话 | 带管道\n第二行'));
});

test('no marker -> whole text is notes', () => {
  const { notes } = parseDoc('旧内容\n第二行', zh);
  assert.equal(notes, '旧内容\n第二行');
});

test('pipe and newline escaped in table', () => {
  const out = renderAuto([{ name: 'a|b.md', summary: 'x|y\nz' }], zh, now);
  assert.ok(out.includes('a\\|b.md'));
  assert.ok(out.includes('x\\|y z'));
  assert.ok(!/x\|y\nz/.test(out));
});

test('merge preserves notes across rewrite', () => {
  const first = mergeDoc(null, [{ name: 'a.md', summary: 's1' }], zh, now);
  const withNote = first + '\n用户追加';
  const second = mergeDoc(withNote, [{ name: 'a.md', summary: 's2' }], zh, now);
  assert.ok(second.includes('s2'));
  assert.ok(second.includes('用户追加'));
  assert.ok(!second.includes('s1'));
});

test('merge adopts markerless existing content as notes', () => {
  const out = mergeDoc('手写旧文', [{ name: 'a.md', summary: 's' }], zh, now);
  assert.ok(out.includes('手写旧文'));
  assert.ok(out.indexOf('## 手写备注') < out.indexOf('手写旧文'));
});

test('disambiguation stable', () => {
  const m = disambiguate(['a/SKILL.md', 'b/SKILL.md', 'c.md']);
  assert.equal(m.get('a/SKILL.md'), 'SKILL.md (a)');
  assert.equal(m.get('b/SKILL.md'), 'SKILL.md (b)');
  assert.equal(m.get('c.md'), 'c.md');
});
