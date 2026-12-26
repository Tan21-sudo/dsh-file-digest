const PATCH_PREFIXES = ['*** Add File: ', '*** Update File: ', '*** Move to: '];
const EXTRA_PATH_KEYS = ['file_path', 'path', 'source', 'target'];

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * File paths a successful tool result contributes to the pending set:
 * write/edit via file_path, apply_patch via its patch header lines, and
 * configured extra trigger tools via common path argument keys.
 */
export function extractWritePaths(name, args, cfg) {
  const a = args ?? {};
  if (name === 'write' || name === 'edit') {
    return nonEmptyString(a.file_path) ? [a.file_path] : [];
  }
  if (name === 'apply_patch') {
    const out = [];
    for (const line of String(a.input ?? '').split('\n')) {
      for (const prefix of PATCH_PREFIXES) {
        if (line.startsWith(prefix)) {
          const path = line.slice(prefix.length).trim();
          if (path) out.push(path);
        }
      }
    }
    return out;
  }
  if (cfg.extraTriggerTools.includes(name)) {
    return EXTRA_PATH_KEYS.filter((key) => nonEmptyString(a[key])).map((key) => a[key]);
  }
  return [];
}
