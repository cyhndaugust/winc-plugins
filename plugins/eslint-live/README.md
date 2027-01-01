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

## Settings

- **Enable live diagnostics** (`enabled`, default `true`): turn live ESLint diagnostics on or off without disabling the plugin.
- **Edit debounce (ms)** (`debounceMs`, default `300`, range `0–5000`): wait time after typing stops before re-linting.
- **Show status bar item** (`showStatus`, default `true`): show ESLint status, problem counts, timing and config errors in the status bar.

## How It Works

- Runs ESLint immediately when you open or save a supported file (`javascript`, `jsx`, `typescript`, `tsx`, `vue`).
- Debounces edits and reuses a cached `ESLint` instance per project root (up to 8 roots, LRU) to avoid cold-starting Node on every change.
- Automatically invalidates the cached `ESLint` instance when ESLint config files (including inherited ancestor configs), `.eslintignore`, or `package.json` change.
- Clears diagnostics and hides the status bar item when switching to unsupported files, closing a file, or changing the workspace.

## Data, Privacy & Security

- Reads only the in-memory text of opened workspace documents, local `node_modules/eslint` inside the workspace, and ESLint config files (note: ESLint 8 `.eslintrc.*` still cascades to ancestor directories outside the workspace unless `root: true` is set, or you use ESLint 9 Flat Config).
- Writes no files to disk and caches no source code on disk.
- Makes no network requests and sends no data to any external service.
- **Trusted projects only**: ESLint loads the workspace's local `node_modules/eslint`, plugins, parsers, and JavaScript config files (`eslint.config.*`, `.eslintrc.js`), which executes project-provided code with your user privileges. Only enable this plugin for workspaces you trust.

## Limitations

- Local workspace files only (SSH/remote files, files outside the active workspace, unsaved untitled buffers, and files larger than 2 MiB are skipped).
- Projects without a local `node_modules/eslint` are silently ignored.
- Editing secondary modules imported by `eslint.config.*` or `.eslintrc.js` (e.g. an external `rules.mjs`) does not automatically invalidate the cached `ESLint` instance or Node's module cache; switch workspaces or restart the plugin to pick up those changes.
- Read-only diagnostics only (no auto-fix); use `winc.javascript` or project scripts for `--fix`.
