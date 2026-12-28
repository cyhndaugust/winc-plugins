# Winc Plugins

English · [简体中文](README.zh-CN.md)

Each plugin lives in its own `plugins/<name>/` directory. You can load or package each one independently.

- [Open with Terminal](plugins/open-with-terminal/README.md) · [简体中文](plugins/open-with-terminal/README.zh-CN.md) · Open a folder in an installed macOS terminal.
- [Smart Console](plugins/smart-console/README.md) · [简体中文](plugins/smart-console/README.zh-CN.md) · Insert a debug log on the line below the selected variable. Customize JS/TS labels and styles.

Run these commands from the repository root. The development environment uses Winc 0.3.1030 and Node.js 22. No npm dependencies are required.

```sh
node --test tests/*.test.cjs
winc plugin check .
winc plugin pack plugins/smart-console -o ../smart-console-0.1.1.zip
```
