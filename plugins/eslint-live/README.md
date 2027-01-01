# ESLint Live

English · [简体中文](README.zh-CN.md)

Show live ESLint errors and warnings in Winc when opening, editing and saving JavaScript, TypeScript and Vue files, using each project's local `eslint` installation and configuration.

## Requirements

- Winc 0.4.0 or later
- Node.js on `PATH`
- `eslint` installed in your project's `node_modules` (supports both ESLint 8 `.eslintrc.*` and ESLint 9 `eslint.config.*`)

## Permissions

- `process` (`node ${plugin:dir}/server.cjs`): runs the resident Node.js worker for live linting.
- `file` (`workspace`): receives opened/changed workspace documents and reports diagnostics for them.

## How It Works

- Runs ESLint immediately when you open or save a supported file (`javascript`, `jsx`, `typescript`, `tsx`, `vue`).
- Debounces edits (300 ms) and reuses a cached `ESLint` instance per project root to avoid cold-starting Node on every change.
- Automatically invalidates the cached `ESLint` instance when ESLint config files or `package.json` change.
- Clears diagnostics when a document is closed or the workspace changes.

## Limitations

- Local workspace files only (SSH/remote files and unsaved untitled buffers are skipped).
- Projects without a local `node_modules/eslint` are silently ignored.
- Read-only diagnostics only (no auto-fix); use `winc.javascript` or project scripts for `--fix`.
