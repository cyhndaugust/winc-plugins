# Open with Terminal

English · [简体中文](README.zh-CN.md)

For local macOS projects in Winc 0.3.1030 or later. Requires Node.js (tested with 22). No npm packages are needed.

1. In Settings → Plugins → Add Plugin → Load Development Plugin, select this folder.
2. In the plugin settings, open **Terminal** to discover installed apps. Choose System default, Terminal, iTerm2, Ghostty, Rex or Warp. Reopen the list after installing a terminal.
3. Right-click a folder to open it, or use **Open with Terminal** on a file, editor or tab to open its parent directory. The tab bar button does the same. For example, opening `src/main.ts` starts the terminal in `src`. Use **Open Project in Terminal** on the project name for the root.

System default uses the macOS handler for `.command` files when it is a supported installed terminal, otherwise Terminal.app. If a selected app is removed, choose another in settings.

The process permission runs Node.js with this plugin’s script. It queries Launch Services via macOS osascript and passes the folder to open. Warp uses its [new window URI](https://docs.warp.dev/terminal/more-features/uri-scheme/). No document content is passed or shell command constructed.
