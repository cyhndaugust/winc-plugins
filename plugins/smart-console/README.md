# Smart Console

English · [简体中文](README.zh-CN.md)

Select a variable or property in a complete statement. Press **Ctrl + Option + L** on macOS or **Ctrl + Alt + L** on Windows and Linux. You can also run **Smart Console: Insert Debug Log** from the command palette.

For example, select `orderInfo` on line 128 of `order-detail.ts` to insert the second line below.

```ts
const orderInfo = getOrder()
console.log('🚀 [order-detail.ts:128] orderInfo:', orderInfo)
```

The log keeps the original indentation. The file name and line number refer to the selection at insertion time.

| Language | Output for `user` |
| --- | --- |
| JavaScript and TypeScript, including JSX, TSX and module extensions | `console.log('🚀 [app.ts:8] user:', user)` |
| Python 3.8+ | `print(f'{user=}')` |
| Rust | `dbg!(&user);` |
| Go | `fmt.Printf("user: %+v\n", user)` |

## Customize JS/TS logs

Open **Settings → Plugins → Smart Console**. Changes apply to the next insertion.

| Setting | Example |
| --- | --- |
| JS/TS log label | `Line:{line} {icon} Order {name}` |
| JS/TS icons | `🍏,🍎` |
| JS/TS text colors | `#fff` |
| JS/TS background colors | `#333` |
| JS/TS label CSS | `font-size:16px` |

The default label is `{icon} [{file}:{line}] {name}:`. Remove any placeholder to hide the icon, file name, selection line number or variable name. Clear the label to log only the value. Each insertion picks one entry at random from each comma-separated list of icons and colors. Put color functions containing commas in the CSS field.

Selecting `user.id` on line 8 might produce the following code. The plugin adds `%c` automatically to style only the label in consoles that support it.

```js
console.log('%cLine:8 🍏 Order user.id', 'color:#fff;background:#333;font-size:16px', user.id)
```

## Installation

1. Use Winc 0.3.1030 or later with Node.js on Winc's PATH. Node.js 22 is recommended.
2. Open **Settings → Plugins → Add Plugin** and select the ZIP archive. For development, choose **Load Development Plugin** and select the folder containing `plugin.json`.
3. Enable the plugin and allow Node.js to run the bundled `insert.cjs` script. You can change the shortcut in Winc's keyboard settings.

## Limitations

- Only the primary selection is used. Select a single variable or a property such as `user.id`. Empty selections, multiple lines, calls and indexed expressions are rejected.
- The script receives the current document through standard input. Winc replaces the editor contents on success. The script never writes to the source file or saves it.
- The log goes immediately below the selected line. Avoid inserting it inside multiline statements, after an early return or directly below a control flow header. Go requires the `fmt` import. Rust values must implement `Debug`.
