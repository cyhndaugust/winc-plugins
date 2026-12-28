const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const plugin = path.resolve(__dirname, '../plugins/agent-context')

test('Agent Context runs without a page and has matching translations', () => {
  const manifest = require(path.join(plugin, 'plugin.json'))
  assert.deepEqual(manifest.main.documents, ['*'])
  assert.deepEqual(manifest.contributes, {})
  const locales = ['en-US', 'zh-CN'].map(lang => require(path.join(plugin, 'locales', lang + '.json')))
  assert.deepEqual(Object.keys(locales[0]).sort(), Object.keys(locales[1]).sort())
  for (const locale of locales) {
    assert.equal(locale['plugin.name'], 'Agent Context')
    assert.ok(locale['plugin.description'])
  }
})

test('Agent Context Winc protocol, hook and installation', { skip: process.platform === 'win32' }, () => {
  const result = spawnSync('python3', ['-B', path.join(__dirname, 'agent_context.py')], {
    encoding: 'utf8', timeout: 15000
  })
  assert.equal(result.status, 0, result.stderr || String(result.error))
})
