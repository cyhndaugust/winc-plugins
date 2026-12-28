const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { openArgs } = require('../plugins/open-with-terminal/terminal.cjs')
const en = require('../plugins/open-with-terminal/locales/en-US.json')
const zh = require('../plugins/open-with-terminal/locales/zh-CN.json')

const terminal = 'com.apple.Terminal'
const warp = 'dev.warp.Warp-Stable'
const installed = [terminal, 'com.googlecode.iterm2', 'com.mitchellh.ghostty', 'com.superlogical.rex', warp]

test('opens the containing folder with the associated terminal or Terminal.app', () => {
  for (const handler of [...installed.slice(0, 4), 'unknown', undefined]) {
    const expected = installed.includes(handler) ? handler : terminal
    assert.deepEqual(openArgs('default', __filename, { handler, installed }), ['-b', expected, __dirname])
  }
})

test('explicit choices keep the selected directory intact, including Warp URI parameters', t => {
  const folder = mkdtempSync(join(tmpdir(), "中文 ' $(test) &?#%"))
  t.after(() => rmdirSync(folder))
  for (const id of installed.slice(0, 4)) {
    assert.deepEqual(openArgs(id, folder, { installed }), ['-b', id, folder])
  }
  const [flag, app, url] = openArgs(warp, folder, { installed })
  assert.deepEqual([flag, app], ['-b', warp])
  assert.deepEqual([...new URL(url).searchParams], [['path', folder]])
})

test('rejects missing terminals and invalid paths with localized errors', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const [locale, messages] of [['zh-CN', zh], ['en-US', en], ['fr', en], [undefined, en]]) {
    assert.throws(() => openArgs(warp, __dirname, { installed: [terminal] }, locale),
      { message: messages['error.missing'] })
    assert.throws(() => openArgs(terminal, __filename + '/missing', { installed }, locale),
      { message: messages['error.path'] })
  }
})
