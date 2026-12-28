"""Headless Winc plugin. Request a fresh buffer only when a prompt arrives."""
import json
import os
from pathlib import Path
import select
import socket
import sys

sys.dont_write_bytecode = True
from hook import DIRECTORY, prefix


def snippet(editor, root):
    if not editor or editor.get("remote") or not editor.get("path"):
        return
    path = Path(editor["path"])
    for candidate in (path, path.resolve()):
        parts = candidate.relative_to(root).parts
        for part in parts:
            name = part.lower()
            if (name.startswith((".env", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"))
                    or name.endswith((".pem", ".key", ".p12", ".pfx", ".jks"))
                    or name in {".git", ".ssh", ".aws", ".gnupg", ".npmrc", ".netrc",
                                "credentials", "credentials.json", "secrets.json"}):
                return
    selection = editor["selections"][0]
    (a, x), (b, y) = sorted((p["line"], p["column"])
                            for p in (selection["start"], selection["end"]))
    lines = editor["text"].replace("\r\n", "\n").split("\n")
    if not (1 <= a <= b <= len(lines) and 1 <= x <= len(lines[a-1])+1
            and 1 <= y <= len(lines[b-1])+1):
        return
    cursor = (a, x) == (b, y)
    if cursor:
        text = lines[a-1]
    elif a == b:
        text = lines[a-1][x-1:y-1]
    else:
        text = "\n".join([lines[a-1][x-1:], *lines[a:b-1], lines[b-1][:y-1]])
    data = dict(file=str(path.relative_to(root)), startLine=a,
                endLine=b-1 if b > a and y == 1 else b,
                kind="cursor" if cursor else "selection", modified=editor.get("modified", False))
    if "PRIVATE KEY-----" in text:
        return
    if len(text.encode()) <= 6000:
        data["text"] = text
    else:
        data["omitted"] = "Large selection, location only"
    return data


def read_message(stream):
    length = None
    while True:
        line = stream.readline()
        if not line:
            return
        if not line.strip():
            break
        name, _, value = line.partition(b":")
        if name.lower() == b"content-length":
            length = int(value)
    if length is None:
        return
    body = bytearray()
    while len(body) < length:
        chunk = stream.read(length - len(body))
        if not chunk:
            return
        body.extend(chunk)
    return json.loads(body)


def send(**message):
    body = json.dumps(dict(jsonrpc="2.0", **message)).encode()
    sys.stdout.buffer.write(b"Content-Length: %d\r\n\r\n" % len(body) + body)
    sys.stdout.buffer.flush()


def main():
    os.umask(0o077)
    DIRECTORY.mkdir(mode=0o700, exist_ok=True)
    if DIRECTORY.is_symlink() or DIRECTORY.stat().st_mode & 0o077:
        return
    # select must see every frame, including two notifications in the same pipe write.
    stream = sys.stdin.buffer.raw
    server = address = root = None
    pending = {}
    serial = 0
    try:
        while True:
            ready, _, _ = select.select([stream, server] if server else [stream], [], [])
            if stream not in ready:
                client, _ = server.accept()
                client.settimeout(0.2)
                if not active or len(pending) >= 8:
                    client.close()
                    continue
                serial += 1
                pending[serial] = client
                send(id=serial, method="winc/getEditor", params={"text": True})
                continue
            msg = read_message(stream)
            if not msg or msg.get("method") == "winc/exit":
                return
            method = msg.get("method")
            params = msg.get("params") or {}
            if method in ("winc/initialize", "winc/workspaceChanged"):
                if server:
                    server.close()
                    address.unlink(missing_ok=True)
                    server = None
                for client in pending.values():
                    client.close()
                pending.clear()
                active = True
                workspace = params.get("workspace", params) or {}
                if workspace.get("path") and not workspace.get("remote"):
                    root = Path(workspace["path"]).resolve()
                    address = DIRECTORY / f"{prefix(root)}-{os.getpid()}.sock"
                    address.unlink(missing_ok=True)
                    server = socket.socket(socket.AF_UNIX)
                    server.bind(str(address))
                    server.listen()
                    send(method="winc/watchSelection", params={"enabled": True})
            elif method in ("winc/selectionChanged", "winc/activeEditorChanged") and server:
                # getEditor may return the last text tab while a non-text tab is active.
                active = params.get("document") is not None
                os.utime(address)
            elif msg.get("id") in pending:
                with pending.pop(msg["id"]) as client:
                    try:
                        data = active and snippet(msg.get("result"), root)
                        if data:
                            client.sendall(json.dumps(data, ensure_ascii=False).encode() + b"\n")
                    except (OSError, ValueError, IndexError, TypeError, KeyError, RuntimeError):
                        pass
    finally:
        if server:
            server.close()
            address.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
