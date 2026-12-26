import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCandidates, summarizeSample } from '../src/summarize.js';
import { normalizeConfig } from '../src/config.js';
import { labelsFor } from '../src/document.js';

const zh = labelsFor('zh');

function fakeCtx(chunksByProvider, selection) {
  return {
    agentDefaultModel: { currentSelection: () => selection },
    llm: { prepareCall: async ({ provider }) => ({ stream: async function* () { yield* chunksByProvider[provider](); } }) },
  };
}

const ok = (t) => [{ type: 'text-delta', index: 0, text: t }, { type: 'finish', reason: { kind: 'stop' } }];

test('empty models falls back to profile default', () => {
  const ctx = fakeCtx({}, { provider: 'p', model: 'm', reasoningEffort: 'x' });
  assert.deepEqual(resolveCandidates(ctx, normalizeConfig({})), [{ provider: 'p', model: 'm' }]);
});

test('first candidate wins', async () => {
  const ctx = fakeCtx({ a: () => ok('一句话') }, {});
  const cfg = normalizeConfig({ models: [{ provider: 'a', model: 'm1' }] });
  assert.equal(await summarizeSample(ctx, cfg, 'f.md', 'body', zh), '一句话');
});

test('error finish falls through to next', async () => {
  const ctx = fakeCtx({
    a: () => [{ type: 'finish', reason: { kind: 'error', failure: { message: '限速', code: 'RATE' } } }],
    b: () => ok('备用句'),
  }, {});
  const cfg = normalizeConfig({ models: [{ provider: 'a', model: 'm' }, { provider: 'b', model: 'm' }] });
  assert.equal(await summarizeSample(ctx, cfg, 'f.md', 'body', zh), '备用句');
});

test('all fail returns placeholder, not throw', async () => {
  const ctx = fakeCtx({ a: () => { throw new Error('boom'); } }, {});
  const cfg = normalizeConfig({ models: [{ provider: 'a', model: 'm' }] });
  const out = await summarizeSample(ctx, cfg, 'f.md', 'body', zh);
  assert.ok(out.startsWith('（总结失败：'));
});

test('I13: dispatch reuses the prepared config (controls passed to prepareCall)', async () => {
  let captured = null;
  let preparedWith = null;
  const ctx = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    llm: {
      prepareCall: async (config) => {
        preparedWith = config;
        return {
          config: { ...config, reasoningEffort: 'low' },
          stream: async function* (options) {
            captured = options;
            yield { type: 'text-delta', index: 0, text: '句' };
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      },
    },
  };
  const cfg = normalizeConfig({ models: [{ provider: 'a', model: 'm1' }] });
  await summarizeSample(ctx, cfg, 'f.md', 'body', zh);
  assert.equal(preparedWith.maxTokens, 1024);
  assert.equal(preparedWith.temperature, 0.2);
  assert.equal(captured.maxTokens, 1024);
  assert.equal(captured.temperature, 0.2);
  assert.equal(captured.reasoningEffort, 'low', 'materialized effort carried into dispatch');
  assert.equal(captured.provider, 'a');
  assert.equal(captured.model, 'm1');
});
