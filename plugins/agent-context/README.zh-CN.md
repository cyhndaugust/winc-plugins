# Agent Context

[English](README.md) · 简体中文

在 Winc 中选中代码，切换到同一项目的 Codex、Claude Code 或 Antigravity App，直接问「这里为什么会报错？」。没有选择时附上光标所在行。无需打开面板、按快捷键或保存文件。

## 安装

需要 macOS 或 Linux、Winc 0.4.0+、PATH 中的 Python 3.9+，以及支持 UserPromptSubmit 的客户端。

在 Winc 插件市场安装 Agent Context（需要高于 0.4.0 的版本）。本地开发时，从[发行页](https://github.com/cyhndaugust/winc-plugins/releases/tag/agent-context-v0.1.2)下载对应系统和架构的 ZIP，核对 plugin.json 中的 SHA-256，解压到插件目录下的 `.winc-bin/`，再加载开发插件。启用插件并批准运行 agent-context 和读取工作区文件。打开项目文件夹和一个文本文件。以下步骤请使用同一版本的 [setup.py](setup.py) 和 [hook.py](hook.py)。

### Codex 和 Claude Code

在本目录中运行以下命令。只接入一个客户端时可将 both 换成 codex 或 claude。

```sh
python3 setup.py both
```

在相同配置目录下启动 Codex CLI，执行 `/hooks`，核对并信任指向 `~/.winc-agent/hook.py` 的 UserPromptSubmit。未信任时 Codex 会跳过它。重启 Codex 桌面端或 Claude Code，打开同一项目的新会话。客户端可能要求另行审核 Hook。

安装脚本复制 Hook 到 ~/.winc-agent，合并 ~/.codex/hooks.json 和 ~/.claude/settings.json，支持 CODEX_HOME 和 CLAUDE_CONFIG_DIR。修改已有配置前会在旁边创建 .bak- 开头后缀的备份。更新插件后重新运行安装命令。卸载时运行 `python3 setup.py both --remove`，再禁用 Winc 插件。脚本保留备份及本地 Hook 文件。

### Antigravity App

在本目录中单独运行以下命令。仅支持实现 [Agent Plugins 1.1.0](https://antigravity.google/docs/build-plugins/) 的桌面 App。`both` 仍只配置 Codex 和 Claude Code。

```sh
python3 setup.py antigravity
```

脚本在 `~/.gemini/config/plugins/winc-agent-context/` 创建全局插件，调用共享的 `~/.winc-agent/hook.py`。重启 App，确认插件已启用，在同一项目中新建对话。更新后重新运行安装命令。卸载用 `python3 setup.py antigravity --remove`，共享脚本会保留。

## 验证与边界

- 在项目根目录运行以下命令查看本次会附加的内容。验证 Antigravity 时，在命令末尾加上 `--antigravity`。输出仅在本机显示，空输出表示本次未关联。若没有输出，检查工作目录、插件权限和 Python 版本。桌面端请使用本地项目，独立工作树需要在 Winc 中打开对应目录。

  ```sh
  printf '%s' '{"hook_event_name":"UserPromptSubmit","cwd":"'"$PWD"'"}' | python3 -I ~/.winc-agent/hook.py
  ```

- 按 Agent 工作目录匹配已打开的 Winc 项目，后台窗口也可关联。匹配成功时附加当前主选区或整行、相对路径、行号和修改状态，包括尚未保存的编辑。超过 6000 个 UTF-8 字节只传位置。仅支持有路径的本地文本文件，受 Winc 缓冲区大小限制。Agent 可在项目子目录运行，向上查找止于最近的 Git 根目录。同项目多窗口以最近的选区事件区分。
- 插件通过当前用户私有目录中的 Unix 套接字按需读取，不缓存源码。常见敏感文件如 .env、.pem 和 .key 会被跳过。过滤不能识别所有密钥，普通代码里的秘密仍可能进入模型请求和会话历史。处理敏感内容前请禁用插件。
- 这是对话上下文，界面不一定显示附件。已用模拟 Winc 消息和本地模拟模型检查 Codex Desktop 自带的 app-server 0.180.0-alpha.5.1 与 Claude Code CLI 2.1.357 的请求。尚未验证完整桌面界面流程。
