const { execFileSync } = require('node:child_process')
const { statSync } = require('node:fs')
const { dirname, isAbsolute } = require('node:path')

const apps = new Map([
  ['com.apple.Terminal', 'Terminal'],
  ['com.googlecode.iterm2', 'iTerm2'],
  ['com.mitchellh.ghostty', 'Ghostty'],
  ['com.superlogical.rex', 'Rex'],
  ['dev.warp.Warp-Stable', 'Warp']
])

function detect() {
  const script = `
    ObjC.import("AppKit")
    ObjC.bindFunction("LSCopyDefaultRoleHandlerForContentType", ["id", ["id", "unsigned int"]])
    const handler = ObjC.unwrap($.LSCopyDefaultRoleHandlerForContentType("com.apple.terminal.shell-script", 0xffffffff))
    const installed = ${JSON.stringify([...apps.keys()])}.filter(id =>
      ObjC.unwrap($.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id).path))
    JSON.stringify({handler, installed})
  `
  return JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' }))
}

function translations(locale) {
  return /^zh(?:[-_]|$)/i.test(locale) ? require('./locales/zh-CN.json') : require('./locales/en-US.json')
}

function openArgs(choice, target, { handler, installed }, locale) {
  const messages = translations(locale)
  const preferred = installed.find(id => id.toLowerCase() === handler?.toLowerCase())
  const id = choice === 'default' ? preferred ?? 'com.apple.Terminal' : choice
  if (!apps.has(id) || !installed.includes(id)) throw new Error(messages['error.missing'])
  const stat = target && isAbsolute(target) && statSync(target, { throwIfNoEntry: false })
  if (!stat || !(stat.isDirectory() || stat.isFile())) throw new Error(messages['error.path'])
  const folder = stat.isDirectory() ? target : dirname(target)
  const destination = id === 'dev.warp.Warp-Stable'
    ? 'warp://action/new_window?path=' + encodeURIComponent(folder)
    : folder
  return ['-b', id, destination]
}

if (require.main === module) {
  const locale = process.env.TERMINAL_LOCALE
  try {
    const [action, choice, target] = process.argv.slice(2)
    const detected = detect()
    if (action === 'list') {
      for (const id of detected.installed) console.log(id + '\t' + apps.get(id))
    } else {
      execFileSync('/usr/bin/open', openArgs(choice, target, detected, locale))
    }
  } catch (error) {
    console.error(error.status == null ? error.message : translations(locale)['error.failed'])
    process.exitCode = 1
  }
}

module.exports = { openArgs }
