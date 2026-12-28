# Agent Context

English · [简体中文](README.zh-CN.md)

Select code in Winc, switch to Codex or Claude Code in the same project and ask “Why does this fail?” With no selection, the agent receives the line under the cursor. No panel, shortcut or save is required.

## Install

Requires macOS or Linux, Winc 0.4.0+, Python 3.9+ on PATH and a client supporting UserPromptSubmit.

1. In Winc, use Settings → Plugins → Add Plugin to install the ZIP or load this directory as a development plugin. Enable it and approve python3 and workspace file access. Open a project folder and a text file.
2. Run the following in this directory or the extracted ZIP directory containing setup.py. Replace both with codex or claude for just one client.

   ```sh
   python3 setup.py both
   ```

3. In Codex CLI using the same configuration directory, open `/hooks`, review and trust the UserPromptSubmit command pointing to `~/.winc-agent/hook.py`. Codex skips untrusted hooks. Restart Codex Desktop or Claude Code and start a new chat in the same project. Clients may request separate hook approval.

Setup copies the hook into ~/.winc-agent and merges ~/.codex/hooks.json and ~/.claude/settings.json, respecting CODEX_HOME and CLAUDE_CONFIG_DIR. Existing files get adjacent backups with a .bak- suffix and random identifier before changes. Repeat setup after updates. To uninstall, run `python3 setup.py both --remove` and disable the Winc plugin. Backups and the local hook file remain.

## Verification and limits

- Run this from the project root to preview the context locally. Empty output means no context. Check the working directory, plugin permissions and Python version. Use a local project in Desktop. For a separate worktree open its directory in Winc.

  ```sh
  printf '%s' '{"hook_event_name":"UserPromptSubmit","cwd":"'"$PWD"'"}' | python3 -I ~/.winc-agent/hook.py
  ```

- Only when the agent matches the last focused project recorded in Winc’s `state.json` under `last` does the prompt include the primary selection or current line, relative path, line numbers and modification state, including unsaved edits. Above 6000 UTF-8 bytes only location metadata is sent. Local text files with paths only, subject to Winc buffer limits. Parent directory lookup stops at the closest Git root. Missing focus state, a project change during the read or a mismatch skips injection without falling back to background projects. Focus updates may lag until Winc writes its state. The latest selection event breaks ties within one project.
- The plugin reads on demand via Unix sockets in a user-private directory and does not cache code. Common sensitive files such as .env, .pem and .key are excluded. This cannot catch all secrets. Source content can enter model requests and chat history. Disable the plugin before handling sensitive material.
- Clients may hide the injected context. Outbound requests were checked with simulated Winc messages and a local mock model using Codex Desktop's bundled app-server 0.180.0-alpha.5.1 and Claude Code CLI 2.1.357. Full desktop UI integration remains unverified.
