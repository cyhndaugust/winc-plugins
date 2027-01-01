'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const PLUGIN_DIR = path.join(__dirname, '..', 'plugins', 'eslint-live');
const {
  applyChanges,
  toWincDiagnostics,
  normalizeSettings,
  formatStatus,
  resolveEslintContext,
  EslintCache,
  encodeMessage,
  createMessageParser,
} = require(path.join(PLUGIN_DIR, 'server.cjs'));

function createMockProject(eslintSource) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-live-'));
  const eslintDir = path.join(tmpDir, 'node_modules', 'eslint');
  fs.mkdirSync(eslintDir, { recursive: true });
  fs.writeFileSync(
    path.join(eslintDir, 'package.json'),
    JSON.stringify({ name: 'eslint', version: '8.57.0', main: 'index.js' })
  );
  fs.writeFileSync(path.join(eslintDir, 'index.js'), eslintSource);
  fs.writeFileSync(path.join(tmpDir, '.eslintrc.json'), '{}');
  return tmpDir;
}

function spawnServer() {
  const child = cp.spawn(process.execPath, [path.join(PLUGIN_DIR, 'server.cjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const received = [];
  const listeners = [];
  child.stdout.on(
    'data',
    createMessageParser((msg) => {
      received.push(msg);
      for (const fn of listeners.splice(0)) fn();
    })
  );
  const waitFor = (predicate, timeoutMs = 4000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const hit = received.find(predicate);
        if (hit) {
          clearTimeout(timer);
          resolve(hit);
          return true;
        }
        return false;
      };
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for message. Got: ${JSON.stringify(received)}`)),
        timeoutMs
      );
      if (check()) return;
      const onMsg = () => {
        if (!check()) listeners.push(onMsg);
      };
      listeners.push(onMsg);
    });
  const send = (method, params) => child.stdin.write(encodeMessage({ jsonrpc: '2.0', method, params }));
  const close = async () => {
    send('winc/exit', {});
    await new Promise((resolve) => child.on('exit', resolve));
  };
  return { child, received, waitFor, send, close };
}

test('locale files have matching keys and cover plugin.json placeholders', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en-US.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));

  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim().length > 0);
    assert.ok(zh[key].trim().length > 0);
  }
  const refs = JSON.stringify(manifest).match(/%([^%]+)%/g) || [];
  for (const ref of refs) {
    const key = ref.slice(1, -1);
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `Missing locale key: ${key}`);
  }
});

test('normalizeSettings clamps bounds and preserves defaults', () => {
  assert.deepEqual(normalizeSettings(null), { enabled: true, debounceMs: 300, showStatus: true });
  assert.deepEqual(normalizeSettings({ enabled: false, debounceMs: -50, showStatus: false }), {
    enabled: false,
    debounceMs: 0,
    showStatus: false,
  });
  assert.deepEqual(normalizeSettings({ debounceMs: 99999 }), {
    enabled: true,
    debounceMs: 5000,
    showStatus: true,
  });
});

test('formatStatus formats clean, problems and error states', () => {
  assert.equal(formatStatus(null), null);
  assert.equal(formatStatus({ kind: 'ok', errors: 0, warnings: 0, version: '8.57.0', durationMs: 12, cwd: '/p' }).text, 'ESLint ✓');
  assert.equal(formatStatus({ kind: 'ok', errors: 2, warnings: 1, version: '8.57.0', durationMs: 12, cwd: '/p' }).text, 'ESLint 2E 1W');
  const err = formatStatus({ kind: 'error', error: 'Invalid config' });
  assert.equal(err.text, 'ESLint !');
  assert.match(err.tooltip, /Invalid config/);
});

test('applyChanges handles multi-line edits, CRLF and emoji character columns', () => {
  const initial = 'const a = "🚀1";\r\nconst b = 2;\r\n';
  const updated = applyChanges(initial, [
    { start: { line: 1, column: 13 }, end: { line: 1, column: 14 }, text: '99' },
    { start: { line: 2, column: 11 }, end: { line: 2, column: 12 }, text: '3\r\nconst c = 4' },
  ]);
  assert.equal(updated, 'const a = "🚀99";\r\nconst b = 3\r\nconst c = 4;\r\n');
});

test('toWincDiagnostics maps severities, codes, missing end ranges and emoji columns', () => {
  const text = 'const s = "🚀"; var x = 1\n';
  const items = toWincDiagnostics(
    [
      {
        line: 1,
        column: 17,
        endLine: 1,
        endColumn: 20,
        severity: 2,
        message: 'Unexpected var',
        ruleId: 'no-var',
      },
      {
        line: 1,
        column: 1,
        severity: 1,
        message: 'Missing semicolon',
      },
    ],
    text
  );

  assert.deepEqual(items, [
    {
      start: { line: 1, column: 16 },
      end: { line: 1, column: 19 },
      severity: 'error',
      message: 'Unexpected var',
      code: 'no-var',
    },
    {
      start: { line: 1, column: 1 },
      end: { line: 1, column: 2 },
      severity: 'warning',
      message: 'Missing semicolon',
    },
  ]);
});

test('resolveEslintContext returns null when project has no local eslint', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-none-'));
  try {
    const file = path.join(tmpDir, 'index.js');
    fs.writeFileSync(file, 'const x = 1;\n');
    assert.equal(resolveEslintContext(file), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server reports diagnostics, updates status bar, handles settingsChanged and clears on close', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText(code) {
        const idx = code.indexOf('var ');
        if (idx === -1) return [{ messages: [] }];
        return [{
          messages: [{
            line: 1,
            column: idx + 1,
            endLine: 1,
            endColumn: idx + 4,
            severity: 2,
            message: 'Unexpected var',
            ruleId: 'no-var'
          }]
        }];
      }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'demo.js');
  fs.writeFileSync(filePath, 'var a = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/initialize', { settings: { enabled: true, debounceMs: 50, showStatus: true } });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'var a = 1;\n',
    });

    const diag1 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 1);
    assert.equal(diag1.params.files[0].items.length, 1);
    assert.equal(diag1.params.files[0].items[0].code, 'no-var');

    const status1 = await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint 1E');
    assert.match(status1.params.tooltip, /ESLint 8\.57\.0/);

    // Disable via settingsChanged clears diagnostics and hides status
    srv.send('winc/settingsChanged', { settings: { enabled: false, showStatus: true } });
    await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.replace === true);
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === null);

    // Re-enable and fix the issue via incremental change + save
    srv.send('winc/settingsChanged', { settings: { enabled: true, debounceMs: 50, showStatus: true } });
    srv.send('winc/documentChanged', {
      document: 1,
      baseRevision: 1,
      revision: 2,
      changes: [{ start: { line: 1, column: 1 }, end: { line: 1, column: 4 }, text: 'const' }],
    });
    srv.send('winc/documentSaved', { document: 1, revision: 2, path: filePath, language: 'javascript' });

    const diag2 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 2);
    assert.deepEqual(diag2.params.files[0].items, []);
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint ✓');

    // Close document clears diagnostics and status
    srv.send('winc/documentClosed', { document: 1 });
    await srv.waitFor(
      (m) =>
        m.method === 'winc/setDiagnostics' &&
        m.params.files[0]?.path === filePath &&
        m.params.files[0]?.revision === undefined &&
        m.params.files[0]?.items.length === 0
    );

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server survives ESLint runtime error and surfaces error status without crashing', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText() { throw new Error('Broken eslintrc config'); }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'broken.js');
  fs.writeFileSync(filePath, 'const a = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'const a = 1;\n',
    });

    const errStatus = await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint !');
    assert.match(errStatus.params.tooltip, /Broken eslintrc config/);

    // Switching to non-text tab clears status
    srv.send('winc/activeEditorChanged', { document: null });
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === null);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('EslintCache invalidates when parent config changes and respects workspaceRoot boundary', async () => {
  const rootDir = createMockProject(`
    let seq = 0;
    class ESLint {
      constructor(opts) {
        this.id = ++seq;
        this.cwd = opts.cwd;
      }
    }
    module.exports = { ESLint };
  `);
  try {
    const appDir = path.join(rootDir, 'packages', 'app');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, '.eslintrc.json'), '{}');
    const filePath = path.join(appDir, 'index.js');
    fs.writeFileSync(filePath, 'debugger;\n');

    // Workspace boundary stops lookup before rootDir/node_modules/eslint and rejects files outside workspaceRoot
    assert.equal(resolveEslintContext(filePath, appDir), null);
    assert.equal(resolveEslintContext(path.join(rootDir, 'outside.js'), appDir), null);
    assert.equal(resolveEslintContext(filePath, rootDir).cwd, appDir);

    const cache = new EslintCache();
    const first = await cache.get(filePath, rootDir);
    const second = await cache.get(filePath, rootDir);
    assert.equal(first.eslint.id, second.eslint.id);

    // Mutating parent config in rootDir must invalidate the cached instance for packages/app
    const parentCfg = path.join(rootDir, '.eslintrc.json');
    fs.writeFileSync(parentCfg, '{"rules":{"no-debugger":"off"}}');
    const nextTime = new Date(Date.now() + 2000);
    fs.utimesSync(parentCfg, nextTime, nextTime);

    const third = await cache.get(filePath, rootDir);
    assert.notEqual(third.eslint.id, first.eslint.id);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('workspaceChanged drops in-flight lint results and clears doc state', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText() {
        await new Promise((r) => setTimeout(r, 120));
        return [{
          messages: [{ line: 1, column: 1, severity: 2, message: 'Unexpected debugger', ruleId: 'no-debugger' }]
        }];
      }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'old.js');
  fs.writeFileSync(filePath, 'debugger;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/initialize', { workspace: { path: tmpDir }, settings: { enabled: true, debounceMs: 0 } });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'debugger;\n',
    });

    await new Promise((r) => setTimeout(r, 30));
    srv.send('winc/workspaceChanged', { workspace: { path: os.tmpdir() } });
    await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.replace === true);

    const countAtSwitch = srv.received.length;
    await new Promise((r) => setTimeout(r, 200));

    const afterSwitch = srv.received.slice(countAtSwitch);
    const leakedDiag = afterSwitch.find(
      (m) => m.method === 'winc/setDiagnostics' && m.params.files?.some((f) => f.items.length > 0)
    );
    const leakedStatus = afterSwitch.find((m) => m.method === 'winc/setStatus' && m.params.text);
    assert.equal(leakedDiag, undefined);
    assert.equal(leakedStatus, undefined);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server clears stale diagnostics on ESLint error and missing local eslint, and restores cwd', async () => {
  const cwdFile = path.join(os.tmpdir(), `winc-eslint-cwd-${process.pid}-${Date.now()}.json`);
  const tmpDir = createMockProject(`
    const fs = require('fs');
    const path = require('path');
    const cwdFile = ${JSON.stringify(cwdFile)};
    class ESLint {
      constructor(opts) { this.cwd = opts.cwd; }
      async isPathIgnored() { return false; }
      async lintText() {
        const during = process.cwd();
        setTimeout(() => {
          try { fs.writeFileSync(cwdFile, JSON.stringify({ during, after: process.cwd() })); } catch (_) {}
        }, 10);
        const cfg = fs.readFileSync(path.join(this.cwd, '.eslintrc.json'), 'utf8');
        if (cfg.includes('BROKEN')) throw new Error('Broken config');
        return [{
          messages: [{ line: 1, column: 1, severity: 2, message: 'Bad code', ruleId: 'no-debugger' }]
        }];
      }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'a.js');
  fs.writeFileSync(filePath, 'debugger;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'debugger;\n',
    });
    const diag1 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 1);
    assert.equal(diag1.params.files[0].items.length, 1);

    await new Promise((r) => setTimeout(r, 30));
    const cwds = JSON.parse(fs.readFileSync(cwdFile, 'utf8'));
    assert.equal(fs.realpathSync(cwds.during), fs.realpathSync(tmpDir));
    assert.equal(fs.realpathSync(cwds.after), fs.realpathSync(process.cwd()));

    // Break config and trigger re-lint: stale diagnostics must be cleared
    const cfgPath = path.join(tmpDir, '.eslintrc.json');
    fs.writeFileSync(cfgPath, 'BROKEN');
    const t = new Date(Date.now() + 2000);
    fs.utimesSync(cfgPath, t, t);
    srv.send('winc/documentSaved', { document: 1, revision: 2 });

    const diag2 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 2);
    assert.deepEqual(diag2.params.files[0].items, []);
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint !');

    // Fix config back so diagnostics appear again, then remove local eslint
    fs.writeFileSync(cfgPath, '{}');
    const t2 = new Date(Date.now() + 4000);
    fs.utimesSync(cfgPath, t2, t2);
    srv.send('winc/documentSaved', { document: 1, revision: 3 });
    const diag3 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 3);
    assert.equal(diag3.params.files[0].items.length, 1);

    fs.rmSync(path.join(tmpDir, 'node_modules'), { recursive: true, force: true });
    srv.send('winc/documentSaved', { document: 1, revision: 4 });
    const diag4 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 4);
    assert.deepEqual(diag4.params.files[0].items, []);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(cwdFile, { force: true });
  }
});

test('desynced document recovers on save and serial queue deduplicates pending lints', async () => {
  const countFile = path.join(os.tmpdir(), `winc-eslint-count-${process.pid}-${Date.now()}.txt`);
  const tmpDir = createMockProject(`
    const fs = require('fs');
    const countFile = ${JSON.stringify(countFile)};
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText(code) {
        fs.appendFileSync(countFile, '1');
        await new Promise((r) => setTimeout(r, 60));
        const hasVar = code.includes('var ');
        return [{
          messages: hasVar ? [{ line: 1, column: 1, severity: 2, message: 'No var', ruleId: 'no-var' }] : []
        }];
      }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'sync.js');
  fs.writeFileSync(filePath, 'var a = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/initialize', { settings: { enabled: true, debounceMs: 0 } });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'var a = 1;\n',
    });
    const diag1 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 1);
    assert.equal(diag1.params.files[0].items.length, 1);

    // Force desync with wrong baseRevision -> clears stale diagnostics and status immediately
    srv.send('winc/documentChanged', {
      document: 1,
      baseRevision: 99,
      revision: 2,
      changes: [{ start: { line: 1, column: 1 }, end: { line: 1, column: 4 }, text: 'const' }],
    });
    await srv.waitFor(
      (m) =>
        m.method === 'winc/setDiagnostics' &&
        m.params.files[0]?.path === filePath &&
        m.params.files[0]?.revision === undefined &&
        m.params.files[0]?.items.length === 0
    );
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === null);

    // Save clean content on disk -> should recover from desync and clear diagnostics
    fs.writeFileSync(filePath, 'const a = 1;\n');
    srv.send('winc/documentSaved', { document: 1, revision: 3 });
    const diag3 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 3);
    assert.deepEqual(diag3.params.files[0].items, []);

    // Trigger burst of 5 saves while lint is in-flight -> queue should coalesce pending runs
    fs.writeFileSync(countFile, '');
    for (let rev = 4; rev <= 8; rev++) {
      srv.send('winc/documentSaved', { document: 1, revision: rev });
    }
    await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 8);
    await new Promise((r) => setTimeout(r, 120));
    const runs = fs.readFileSync(countFile, 'utf8').length;
    assert.ok(runs <= 2, `Expected coalesced lint runs (<= 2), got ${runs}`);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(countFile, { force: true });
  }
});

test('EslintCache invalidates when ancestor config outside workspace changes and supports ESLint 9 loadESLint', async () => {
  const outerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-outer-'));
  try {
    const outerCfg = path.join(outerDir, '.eslintrc.json');
    fs.writeFileSync(outerCfg, '{"rules":{"no-debugger":"error"}}');

    const projectDir = path.join(outerDir, 'project');
    const eslintDir = path.join(projectDir, 'node_modules', 'eslint');
    fs.mkdirSync(eslintDir, { recursive: true });
    fs.writeFileSync(
      path.join(eslintDir, 'package.json'),
      JSON.stringify({ name: 'eslint', version: '9.0.0', main: 'index.js' })
    );
    fs.writeFileSync(
      path.join(eslintDir, 'index.js'),
      `
        let seq = 0;
        class FlatESLint {
          constructor(opts) {
            this.id = ++seq;
            this.cwd = opts.cwd;
            this.flat = true;
          }
        }
        async function loadESLint(opts) {
          return class extends FlatESLint {
            constructor(innerOpts) { super({ ...opts, ...innerOpts }); }
          };
        }
        module.exports = { loadESLint };
      `
    );
    const flatCfg = path.join(projectDir, 'eslint.config.mjs');
    fs.writeFileSync(flatCfg, 'export default [];\n');
    const filePath = path.join(projectDir, 'index.js');
    fs.writeFileSync(filePath, 'debugger;\n');

    const cache = new EslintCache();
    const first = await cache.get(filePath, projectDir);
    assert.equal(first.version, '9.0.0');
    assert.equal(first.eslint.flat, true);

    // Changing ancestor config outside workspaceRoot must invalidate cache to match ESLint cascading
    fs.writeFileSync(outerCfg, '{"rules":{"no-debugger":"off"}}');
    const t1 = new Date(Date.now() + 2000);
    fs.utimesSync(outerCfg, t1, t1);
    const second = await cache.get(filePath, projectDir);
    assert.notEqual(second.eslint.id, first.eslint.id);

    // Changing eslint.config.mjs also invalidates cache
    fs.writeFileSync(flatCfg, 'export default [{ rules: {} }];\n');
    const t2 = new Date(Date.now() + 4000);
    fs.utimesSync(flatCfg, t2, t2);
    const third = await cache.get(filePath, projectDir);
    assert.notEqual(third.eslint.id, second.eslint.id);
  } finally {
    fs.rmSync(outerDir, { recursive: true, force: true });
  }
});

test('reused document ID does not receive diagnostics or status from closed document', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText(code, opts) {
        if (opts.filePath.endsWith('old.js')) {
          await new Promise((r) => setTimeout(r, 120));
          return [{
            messages: [{ line: 1, column: 1, severity: 2, message: 'Old error', ruleId: 'no-debugger' }]
          }];
        }
        return [{ messages: [] }];
      }
    }
    module.exports = { ESLint };
  `);
  const oldPath = path.join(tmpDir, 'old.js');
  const newPath = path.join(tmpDir, 'new.js');
  fs.writeFileSync(oldPath, 'debugger;\n');
  fs.writeFileSync(newPath, 'const ok = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/initialize', { workspace: { path: tmpDir }, settings: { enabled: true, debounceMs: 0 } });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: oldPath,
      language: 'javascript',
      text: 'debugger;\n',
    });

    await new Promise((r) => setTimeout(r, 25));
    srv.send('winc/documentClosed', { document: 1 });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: newPath,
      language: 'javascript',
      text: 'const ok = 1;\n',
    });

    await srv.waitFor(
      (m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.path === newPath && m.params.files[0]?.revision === 1
    );
    await new Promise((r) => setTimeout(r, 180));

    const leakedOldDiag = srv.received.find(
      (m) =>
        m.method === 'winc/setDiagnostics' &&
        m.params.files?.some((f) => f.path === oldPath && f.items.length > 0)
    );
    const leakedErrorStatus = srv.received.find((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint 1E');
    assert.equal(leakedOldDiag, undefined);
    assert.equal(leakedErrorStatus, undefined);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
