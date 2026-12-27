"""Cross-check identities, recovery, device-side PTY bytes and SSH records offline."""
import base64
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path


def _load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _rows(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()
            if line.strip()]


def _plain(text):
    return " ".join(re.sub(r"\x1b\[[0-9;?]*[a-zA-Z]", "", text).split())


def _body(row):return _plain(row["stdout"])

def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _decode(s):
    return base64.b64decode(s, validate=True)


def _execution_receipts(receipts, wire, events):
    """Cross-reference every accepted exec with both its SSH and device record."""
    sent = Counter((w["node"], _plain(w["command"])) for w in wire
                   if w["type"] == "exec" and w["exit_code"] == 0)
    replies = Counter((ev["node"], _plain(ev["command"]), _plain(ev["response"]))
                      for ev in events if ev["event"] == "exec")
    for r in receipts:
        if r["kind"] != "exec":
            continue
        key = r["target"], _plain(r["command"])
        reply = (*key, _plain(r["stdout"]))
        _require(sent[key] and replies[reply], f"{r['command_id']} 命令、节点或原始输出未能对齐")
        _body(r)
        sent[key] -= 1
        replies[reply] -= 1


def _stamp(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
