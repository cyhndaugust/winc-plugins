import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import unittest

plugin = Path(__file__).resolve().parents[1] / "plugins/agent-context"
sys.path.insert(0, str(plugin))
import main


class AgentContext(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir="/tmp")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.root = self.home / "project"
        self.root.mkdir()
        self.env = dict(os.environ, HOME=str(self.home), XDG_CONFIG_HOME=str(self.home / ".config"),
                        CODEX_HOME=str(self.home / ".codex"),
                        CLAUDE_CONFIG_DIR=str(self.home / ".claude"))
        self.antigravity = self.home / ".gemini/config/plugins/winc-agent-context"
        self.editor = dict(path=str(self.root / "a.ts"), text="prefix🚀中文\r\nnext!\r\n",
                           modified=True, selections=[dict(start=dict(line=1, column=7),
                                                           end=dict(line=2, column=5))])

    def test_ranges(self):
        def read():
            return main.snippet(self.editor, self.root)
        self.assertEqual(read()["text"], "🚀中文\nnext")
        sel = self.editor["selections"][0]
        sel["end"]["column"] = 1
        self.assertEqual(read()["endLine"], 1)
        sel["end"] = dict(line=1, column=8)
        self.assertEqual(read()["text"], "🚀")
        sel["start"], sel["end"] = sel["end"], sel["start"]
        self.assertEqual(read()["text"], "🚀")
        sel["end"] = sel["start"]
        self.editor["text"] = "x" * 6001
        self.assertNotIn("text", read())
        for name in (".env.local", "id_rsa", "a.pem", "a.key", ".ssh/config"):
            self.editor["path"] = str(self.root / name)
            self.assertIsNone(read())
        (self.root / "link").symlink_to(self.home / "other")
        self.editor["path"] = str(self.root / "link")
        with self.assertRaises(ValueError):
            read()

    def test_setup(self):
        def setup(*args):
            return subprocess.run([sys.executable, plugin / "setup.py", "both", *args],
                                  env=self.env, capture_output=True)
        existing = {"hooks": {"UserPromptSubmit": [{"hooks": [{"command": "existing"}]}]}}
        path = self.home / ".codex/hooks.json"
        path.parent.mkdir()
        path.write_text(json.dumps(existing))
        for _ in range(2):
            self.assertEqual(setup().returncode, 0)
        self.assertFalse(self.antigravity.exists())
        for config in (path, self.home / ".claude/settings.json"):
            items = json.loads(config.read_text())["hooks"]["UserPromptSubmit"]
            self.assertEqual(sum("hook.py" in item["hooks"][0]["command"] for item in items), 1)
        self.assertEqual(setup("--remove").returncode, 0)
        self.assertEqual(json.loads(path.read_text()), existing)
        path.write_text("{broken")
        self.assertNotEqual(setup().returncode, 0)
        self.assertEqual(path.read_text(), "{broken")

    def test_antigravity_setup(self):
        def setup(*args):
            return subprocess.run([sys.executable, plugin / "setup.py", "antigravity", *args],
                                  env=self.env, capture_output=True)

        for _ in range(2):
            self.assertEqual(setup().returncode, 0)
        self.assertFalse((self.home / ".codex/hooks.json").exists())
        self.assertFalse((self.home / ".claude/settings.json").exists())
        for name in ("plugin", "hooks"):
            data = json.loads((self.antigravity / f"{name}.json").read_text())
            self.assertEqual(data["$schema"], f"https://agent-plugins.org/schemas/1.1.0/{name}.schema.json")
        self.assertEqual(setup("--remove").returncode, 0)
        self.assertFalse(self.antigravity.exists())
        self.antigravity.mkdir()
        path = self.antigravity / "plugin.json"
        path.write_text("{}")
        for args in ([], ["--remove"]):
            self.assertNotEqual(setup(*args).returncode, 0)
            self.assertEqual(path.read_text(), "{}")

    def test_prompt(self):
        subprocess.run([sys.executable, plugin / "setup.py", "antigravity"], env=self.env,
                       check=True, capture_output=True)
        config = json.loads((self.antigravity / "hooks.json").read_text())
        handler, = config["hooks"]["UserPromptSubmit"]
        portable = [handler["command"], *handler["args"]]

        def hook(cwd, cmd=None):
            p = subprocess.Popen(cmd or [sys.executable, "-I", plugin / "hook.py"], env=self.env,
                                 cwd=self.antigravity,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            p.stdin.write(json.dumps(dict(cwd=str(cwd), hook_event_name="UserPromptSubmit")).encode())
            p.stdin.close()
            return p

        binary = os.getenv("AGENT_CONTEXT_BIN")
        command = [binary] if binary else [sys.executable, plugin / "main.py"]
        with subprocess.Popen(command, env=self.env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0) as winc:
            def send(**msg):
                body = json.dumps(msg).encode()
                winc.stdin.write(b"Content-Length: %d\r\n\r\n" % len(body) + body)

            def receive():
                self.assertTrue(select.select([winc.stdout], [], [], 10 if binary else 2)[0])
                return main.read_message(winc.stdout)

            try:
                send(method="winc/initialize", params={"workspace": {"path": str(self.root)}})
                self.assertEqual(receive()["method"], "winc/watchSelection")
                config = "Library/Application Support" if sys.platform == "darwin" else ".config"
                state = self.home / config / "winc/state.json"
                state.parent.mkdir(parents=True)
                other = self.home / "other"
                other.mkdir()
                with hook(other, portable) as client:
                    self.assertEqual(client.stdout.read(), b"")
                with hook(other) as client:
                    self.assertEqual(client.stdout.read(), b"")
                with hook(self.home) as client:
                    self.assertEqual(client.stdout.read(), b"")
                subdir = self.root / "src"
                subdir.mkdir()
                (subdir / ".git").mkdir()
                with hook(subdir) as client:
                    self.assertEqual(client.stdout.read(), b"")
                (subdir / ".git").rmdir()
                for kind, text in [("selection", "🚀中文\nnext"), ("cursor", "prefix🚀中文")]:
                    if kind == "cursor":
                        state.write_text(json.dumps({"last": str(other)}))
                    with hook(self.root if kind == "selection" else subdir) as client:
                        request = receive()
                        self.assertEqual(request["method"], "winc/getEditor")
                        send(id=request["id"], result=self.editor)
                        output = json.load(client.stdout)["hookSpecificOutput"]
                        self.assertEqual(output["hookEventName"], "UserPromptSubmit")
                        value = json.loads(output["additionalContext"].split(": ", 1)[1])
                        self.assertEqual(value["text"], text)
                        self.assertEqual(value["kind"], kind)
                        self.assertTrue(value["modified"])
                    with hook(subdir, portable) as client:
                        request = receive()
                        self.assertEqual(request["method"], "winc/getEditor")
                        send(id=request["id"], result=self.editor)
                        self.assertEqual(json.load(client.stdout), {"additional_context": output["additionalContext"]})
                    sel = self.editor["selections"][0]
                    sel["end"] = sel["start"]
                send(method="winc/activeEditorChanged", params={"document": None})
                with hook(self.root) as client:
                    self.assertEqual(client.stdout.read(), b"")
                self.assertFalse(select.select([winc.stdout], [], [], 0)[0])
            finally:
                if winc.poll() is None:
                    send(method="winc/exit")
        with hook(self.root) as client:
            self.assertEqual(client.stdout.read(), b"")


if __name__ == "__main__":
    unittest.main()
