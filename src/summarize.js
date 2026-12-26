const TIMEOUT_MS = 30000;

/** Candidate model routes: configured chain, else the profile default selection. */
export function resolveCandidates(ctx, cfg) {
  if (cfg.models.length > 0) {
    return cfg.models.map(({ provider, model }) => ({ provider, model }));
  }
  const sel = ctx.agentDefaultModel.currentSelection();
  return [{ provider: sel.provider, model: sel.model }];
}

function systemPrompt(labels) {
  return labels.title === '文件说明'
    ? '你为文件写一句话功能描述。只输出这句话，不超过 40 字，无引号、无 markdown、无解释。'
    : 'You write one-line file function summaries. Output only the sentence, at most 40 words, no quotes, no markdown, no explanation.';
}

/**
 * Summarize one file sample through the candidate chain. A candidate fails on
 * error/aborted finish, thrown error, timeout, or empty output; the next
 * candidate is tried. All failing yields a localized failure placeholder
 * (never thrown, never cached by callers).
 */
export async function summarizeSample(ctx, cfg, name, sample, labels) {
  const system = systemPrompt(labels);
  let lastReason = 'unknown';
  for (const { provider, model } of resolveCandidates(ctx, cfg)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const prepared = await ctx.llm.prepareCall(
        { provider, model, maxTokens: 1024, temperature: 0.2 },
        controller.signal,
      );
      let text = '';
      let failed = null;
      for await (const chunk of prepared.stream({
        ...prepared.config,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: `File: ${name}\n\n${sample}` }] }],
        signal: controller.signal,
      })) {
        if (chunk.type === 'text-delta') {
          text += chunk.text;
        } else if (chunk.type === 'finish') {
          if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
            failed = chunk.reason.failure?.message ?? chunk.reason.kind;
          }
          break;
        }
      }
      if (failed) {
        lastReason = failed;
        continue;
      }
      const out = text.trim();
      if (out) return out;
      lastReason = 'empty output';
    } catch (e) {
      lastReason = e?.message ?? String(e);
    } finally {
      clearTimeout(timer);
    }
  }
  return labels.failedPrefix + lastReason + labels.failedSuffix;
}
