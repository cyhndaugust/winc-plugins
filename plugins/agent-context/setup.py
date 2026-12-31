"""Install or remove only Agent Context's hook, preserving other hooks."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import sys
import tempfile

home = Path.home()
directory = home / ".winc-agent"
target = directory / "hook.py"
command = "python3 -I " + shlex.quote(str(target))
files = {
    "codex": Path(os.environ.get("CODEX_HOME", home / ".codex")) / "hooks.json",
    "claude": Path(os.environ.get("CLAUDE_CONFIG_DIR", home / ".claude")) / "settings.json",
}


def configure_antigravity(remove):
    root = home / ".gemini/config/plugins/winc-agent-context"
    schema = "https://agent-plugins.org/schemas/1.1.0/"
    manifests = {
        "plugin.json": {
            "$schema": schema + "plugin.schema.json",
            "name": root.name,
            "version": "1.0.0",
            "description": "Attach the Winc selection or current line to prompts.",
        },
        "hooks.json": {
            "$schema": schema + "hooks.schema.json",
            "hooks": {"UserPromptSubmit": [
                {"command": "python3", "args": ["-I", str(target), "--antigravity"]}
            ]},
        },
    }
    if root.is_symlink():
        sys.exit(f"Refusing to modify symlink: {root}")
    if root.exists():
        # Only remove files that still match our installation.
        for name, expected in manifests.items():
            path = root / name
            if path.is_symlink() or not path.is_file() or json.loads(path.read_bytes()) != expected:
                sys.exit(f"Unexpected Antigravity configuration: {path}")
        if remove:
            for name in manifests:
                (root / name).unlink()
            if not any(root.iterdir()):
                root.rmdir()
    elif not remove:
        root.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
            for name, data in manifests.items():
                (Path(tmp) / name).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
            Path(tmp).rename(root)
    print(root)


def configure(path, remove):
    if path.is_symlink():
        raise ValueError(path)
    original = path.read_bytes() if path.exists() else None
    config = json.loads(original) if original is not None else {}
    groups = config.setdefault("hooks", {}).setdefault("UserPromptSubmit", [])
    found = False
    for group in groups[:]:
        handlers = group["hooks"]
        for handler in handlers[:]:
            if handler.get("command") == command:
                found = True
                if remove:
                    handlers.remove(handler)
                    if not handlers:
                        groups.remove(group)
    if found != remove:
        return
    if not remove:
        groups.append({"hooks": [{"type": "command", "command": command, "timeout": 3}]})
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write((json.dumps(config, ensure_ascii=False, indent=2) + "\n").encode())
    try:
        if (path.read_bytes() if path.exists() else None) != original:
            raise ValueError(path)
        if original is not None:
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + ".bak-", delete=False) as backup:
                backup.write(original)
        os.replace(out.name, path)
    finally:
        Path(out.name).unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("agent", choices=["codex", "claude", "both", "antigravity"])
    parser.add_argument("--remove", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    if not args.remove:
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or directory.stat().st_mode & 0o077 or target.is_symlink():
            sys.exit(str(directory))
        shutil.copyfile(Path(__file__).with_name("hook.py"), target)
    if args.agent == "antigravity":
        configure_antigravity(args.remove)
    for name, path in files.items():
        if args.agent in (name, "both"):
            configure(path, args.remove)
            print(path)
