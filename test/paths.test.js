import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractWritePaths } from '../src/paths.js';
import { normalizeConfig } from '../src/config.js';

const cfg = normalizeConfig({ extraTriggerTools: ['conv_rename'] });

test('write/edit', () => {
  assert.deepEqual(extractWritePaths('write', { file_path: '/w/a.md' }, cfg), ['/w/a.md']);
  assert.deepEqual(extractWritePaths('edit', { file_path: '/w/b.md' }, cfg), ['/w/b.md']);
});

test('apply_patch multi-op', () => {
  const input = '*** Begin Patch\n*** Add File: x/new.md\n+hi\n*** Update File: y/old.md\n@@\n-a\n+b\n*** Move to: z/moved.md\n*** End Patch';
  assert.deepEqual(extractWritePaths('apply_patch', { input }, cfg), ['x/new.md', 'y/old.md', 'z/moved.md']);
});

test('extra trigger collects source/target', () => {
  assert.deepEqual(extractWritePaths('conv_rename', { source: 'a', target: 'b' }, cfg), ['a', 'b']);
});

test('unknown tool -> empty', () => {
  assert.deepEqual(extractWritePaths('read', { file_path: 'a' }, cfg), []);
});
