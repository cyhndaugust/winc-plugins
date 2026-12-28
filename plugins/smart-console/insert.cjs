const { readFileSync } = require('node:fs')
const { basename, extname } = require('node:path')

const messages = /^zh(?:[-_]|$)/i.test(process.env.SMART_CONSOLE_LOCALE)
  ? require('./locales/zh-CN.json')
  : require('./locales/en-US.json')

function pick(list = '') {
  const choices = list.split(',').map(item => item.trim()).filter(Boolean)
  return choices[Math.floor(Math.random() * choices.length)] ?? ''
}

function quote(text) {
  return "'" + JSON.stringify(text).slice(1, -1).replaceAll("'", "\\'") + "'"
}

function javascriptLog(file, line, name) {
  const env = process.env
  const template = env.SMART_CONSOLE_TEMPLATE ?? '{icon} [{file}:{line}] {name}:'
  const fields = { icon: pick(env.SMART_CONSOLE_ICONS ?? '🚀'), file: basename(file), line, name }
  const label = template.replace(/\{(icon|file|line|name)\}/g, (_, key) => fields[key]).trim()
  if (!label) return `console.log(${name})`

  const color = pick(env.SMART_CONSOLE_FONT_COLORS)
  const background = pick(env.SMART_CONSOLE_BACKGROUND_COLORS)
  const style = [
    color && `color:${color}`,
    background && `background:${background}`,
    env.SMART_CONSOLE_STYLE?.trim()
  ].filter(Boolean).join(';')

  // 文案中的格式符可能消耗后面的变量参数。
  const literal = /%[%a-zA-Z]/.test(label)
  const args = [quote((style ? '%c' : '') + (literal ? '%s' : label))]
  if (style) args.push(quote(style))
  if (literal) args.push(quote(label))
  return `console.log(${args.join(', ')}, ${name})`
}

function logStatement(file, line, name) {
  switch (extname(file).toLowerCase()) {
    case '.py': return `print(f'{${name}=}')`
    case '.rs': return `dbg!(&${name});`
    case '.go': return `fmt.Printf("${name}: %+v\\n", ${name})`
    case '.js': case '.jsx': case '.mjs': case '.cjs':
    case '.ts': case '.tsx': case '.mts': case '.cts':
      return javascriptLog(file, line, name)
    default: throw new Error(messages['error.file'])
  }
}

function insert(text, file, line, start, endLine, end) {
  const lines = text.split('\n')
  if (line !== endLine || !lines[line - 1] || start < 1 || end <= start) {
    throw new Error(messages['error.selection'])
  }
  const source = lines[line - 1].replace(/\r$/, '')
  // Winc 的列号从 1 开始，按 Unicode 码点计数。
  const chars = Array.from(source)
  const name = chars.slice(start - 1, end - 1).join('').trim()
  if (end > chars.length + 1 || !/^[\p{ID_Start}_$][\p{ID_Continue}$]*(?:\.[\p{ID_Start}_$][\p{ID_Continue}$]*)*$/u.test(name)) {
    throw new Error(messages['error.expression'])
  }
  const indent = source.match(/^[ \t]*/)[0]
  const newline = lines[line - 1].endsWith('\r') || (line === lines.length && text.includes('\r\n')) ? '\r\n' : '\n'
  lines[line - 1] = source + newline + indent + logStatement(file, line, name) + lines[line - 1].slice(source.length)
  return lines.join('\n')
}

const [, , file, ...positions] = process.argv
try {
  process.stdout.write(insert(readFileSync(0, 'utf8'), file, ...positions.map(Number)))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
