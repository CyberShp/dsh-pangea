"""Local, single-session PTY transport with byte-exact JSONL transcripts."""
import base64
import errno
import json
import math
import os
from pathlib import Path
import pty
import select
import signal
import termios
import time
import tty


def _b64(data):
    return base64.b64encode(data).decode("ascii")


class Terminal:
    """Run one interactive program, with device echo and no TTY translation."""

    def __init__(self, argv: list[str], prompt: bytes, logfile: Path):
        if not isinstance(argv, list) or not argv or not argv[0] or not all(
            isinstance(arg, str) and "\x00" not in arg for arg in argv
        ):
            raise ValueError("expected a nonempty argument vector")
        if not isinstance(prompt, bytes) or not prompt:
            raise ValueError("expected a nonempty prompt in bytes")
        self.prompt = prompt
        self.logfile = Path(logfile)
        self.logfile.parent.mkdir(parents=True, exist_ok=True)
        self.pid, self._master = pty.fork()
        if self.pid == 0:
            try:
                # forkpty provides the controlling terminal. Raw mode disables
                # local echo, signals from input bytes and LF -> CRLF expansion.
                tty.setraw(0, termios.TCSANOW)
                os.execvp(argv[0], argv)
            except BaseException:
                os._exit(127)
        try:
            os.set_blocking(self._master, False)
            self.banner = self._exchange(None, 6.0)
        except BaseException:
            self.close()
            raise

    def send(self, line: str, timeout=6.0) -> str:
        if self._master is None:
            raise RuntimeError("terminal is closed")
        if not isinstance(line, str) or any(c in line for c in "\r\n\x00"):
            raise ValueError("expected one line without CR, LF or NUL")
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("expected a positive finite timeout")
        try:
            return self._exchange(line, timeout)
        except BaseException:
            # A late reply must never be mistaken for the next command's output.
            self.close()
            raise

    def _exchange(self, line, timeout):
        start = time.monotonic_ns()
        deadline = start + int(timeout * 1_000_000_000)
        tx = b"" if line is None else line.encode("utf-8") + b"\n"
        sent = 0
        received = bytearray()
        chunks = []
        status = "error"
        try:
            while True:
                remaining = (deadline - time.monotonic_ns()) / 1_000_000_000
                if remaining <= 0:
                    raise TimeoutError("PTY deadline expired before the complete prompt")
                fd = self._master
                readable, writable, _ = select.select(
                    [fd], [fd] if sent < len(tx) else [], [], remaining
                )
                if writable:
                    try:
                        sent += os.write(fd, tx[sent:])
                    except BlockingIOError:
                        pass
                if not readable:
                    continue
                try:
                    block = os.read(fd, 65536)
                except BlockingIOError:
                    continue
                except OSError as exc:
                    if exc.errno != errno.EIO:
                        raise
                    block = b""
                if not block:
                    raise EOFError("child exited before the complete prompt")
                chunks.append({"monotonic_ns": time.monotonic_ns(), "raw_b64": _b64(block)})
                received.extend(block)
                # Match the entire literal suffix, even when ANSI reset and the
                # prompt arrived in separate reads. Never strip control bytes.
                if sent == len(tx) and received.endswith(self.prompt):
                    status = "ok"
                    return received.decode("utf-8", errors="surrogateescape")
        except TimeoutError:
            status = "timeout"
            raise
        except EOFError:
            status = "eof"
            raise
        finally:
            entry = dict(event="banner" if line is None else "send", pid=self.pid,
                         line=line, start_ns=start, end_ns=time.monotonic_ns(),
                         status=status, tx_b64=_b64(tx[:sent]), raw_b64=_b64(received),
                         chunks=chunks)
            with self.logfile.open("a", encoding="utf-8") as log:
                log.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def close(self):
        """Close the PTY and reap only this instance's own child."""
        fd, self._master = self._master, None
        if fd is None:
            return
        os.close(fd)
        try:
            if os.waitpid(self.pid, os.WNOHANG)[0]:
                return
            try:
                os.kill(self.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            until = time.monotonic() + 0.4
            while time.monotonic() < until:
                if os.waitpid(self.pid, os.WNOHANG)[0]:
                    return
                time.sleep(0.01)
            try:
                os.kill(self.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(self.pid, 0)
        except ChildProcessError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
