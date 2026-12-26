import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';

/** Whether a file name's extension is in the configured text whitelist. */
export function isTextFile(name, cfg) {
  const ext = extname(name).toLowerCase().replace(/^\./, '');
  return ext !== '' && cfg.textExtensions.includes(ext);
}

/**
 * Read a text sample and its sha256. Files within maxFileBytes are hashed in
 * full; larger files contribute only their first headBytes (hash covers the
 * sample). Non-UTF-8 content and read failures return null.
 */
export async function readTextSample(absPath, cfg) {
  let buf;
  try {
    buf = await readFile(absPath);
  } catch {
    return null;
  }
  const bytes = buf.length > cfg.maxFileBytes ? buf.subarray(0, cfg.headBytes) : buf;
  let sample;
  try {
    sample = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const hash = createHash('sha256').update(bytes).digest('hex');
  return { hash, sample };
}
