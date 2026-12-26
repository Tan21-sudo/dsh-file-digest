# dsh-file-digest

A general-purpose DeepSeek Harness host plugin that keeps a plain Markdown index of
what each file in your workspace does.

## What it does

- Tracks files written by agent tools (`write`, `edit`, `apply_patch`).
- After the whole workspace stays quiet for `idleMs` (default 5 minutes), it asks a
  model for a one-line function summary of each pending file and rewrites the index.
- The index lives at the workspace root as `文件说明.md` (configurable `docName`):
  a `File | Function` table plus a user-notes section the plugin never touches.
- `folderIndexDirs` (glob patterns) gives matched directories their own index file;
  rows follow files as they move between root and those directories.
- A model tool `workspace_catalog` performs an on-demand full scan (including
  existing files) and merges results into the indexes.
- Summaries are cached by content hash; unchanged files never re-call the model.

## Configuration (cordis.patch.yml row override)

| Key | Default | Meaning |
| --- | --- | --- |
| `idleMs` | `300000` | Quiet period before an auto update |
| `models` | `[]` | Candidate `{provider, model}` chain; empty = profile default model |
| `language` | `en` | Summary and document label language (`zh` supported) |
| `docName` | `文件说明.md` | Index file name |
| `textExtensions` | common text extensions | Whitelist; binary files are never listed |
| `maxFileBytes` / `headBytes` | `524288` / `32768` | Size cap / truncation for model input |
| `excludeDirs` | `node_modules`, `.git`, … | Skipped directories (hidden dirs always skipped) |
| `excludeFiles` | `[docName]` | Skipped base names |
| `folderIndexDirs` | `[]` | Directories that maintain their own index |
| `extraTriggerTools` | `[]` | Extra tool names that reset the quiet timer |

## Limitations

- Only agent writes trigger updates; edits made in your own editor are picked up
  only by the next agent write to that file or by a manual catalog scan.
- User-created files enter the index only through a manual catalog scan.
- Binary files (docx, pdf, images, archives, …) are never read or listed.
- Host-only: no settings UI; configure through the profile patch layer.

## 中文简介

跟踪 agent 写入的文本文件，工作区安静 5 分钟后用模型写一句话功能描述，维护工作区
根部（及配置目录内）的「文件说明.md」。手写备注段永不覆盖；二进制文件不列；
说「识别工作区文件」可触发全量建档。
