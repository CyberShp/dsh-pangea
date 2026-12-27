"""Loopback-only, three-timestamp exchange for the isolated device simulator."""
import heapq
import json
import os
from pathlib import Path
import random
import select
import socket
import threading
import time

_LOOP = '127.0.0.1'


def _mono():
    return time.clock_gettime_ns(time.CLOCK_MONOTONIC)


def stamp(root: Path, cfg: dict, node: str, ns: int) -> int:
    start_ns = int((root / 'audit' / 'clock-origin').read_text())
    clock = cfg['clocks'][node]
    return round((ns - start_ns) / 1e6 * (1 + clock['ppm'] / 1e6)) + clock['offset']


def start(root: Path, cfg: dict):
    """Run the array responder in one thread, including concurrent delayed replies."""
    audit = root / 'audit'
    audit.mkdir(parents=True, exist_ok=True)
    port_file = audit / 'clockwire-port'
    mode = cfg.get('calibration', 'normal')
    link = cfg.get('link', {})
    rng = random.Random(str(cfg.get('seed', 0)) + '/clockwire')
    base = min(26, max(17, 13 + 0.55 * link.get('delay_ms', 8)))
    jitter = min(5, max(1, link.get('jitter_ms', 5) * 0.45))
    if mode == 'wide':
        base, jitter = 957, 32
    loss = min(100, max(0, link.get('loss_pct', 0))) / 100
    halted = threading.Event()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((_LOOP, 0))
    port = str(sock.getsockname()[1])

    def serve():
        queue = []
        while not halted.is_set():
            now = _mono()
            while queue and queue[0][0] <= now:
                _, peer, nonce, reading = heapq.heappop(queue)
                if reading is None:
                    # Sample at the controller, after the simulated outbound transit.
                    reading = stamp(root, cfg, 'array', _mono())
                    back = base + 1 + rng.uniform(-jitter, jitter)
                    heapq.heappush(queue, (_mono() + round(back * 1e6), peer, nonce, reading))
                else:
                    sock.sendto(nonce + str(reading).encode('ascii'), peer)
                now = _mono()
            wait = min(0.04, (queue[0][0] - now) / 1e9) if queue else 0.04
            if not select.select([sock], [], [], max(0, wait))[0]:
                continue
            packet, peer = sock.recvfrom(64)
            if peer[0] != _LOOP or len(packet) != 17 or mode == 'absent':
                continue
            # At most one injected timeout. Wide probes already spend ~2 s in transit.
            if mode == 'normal' and packet[0] == 1 and rng.random() < loss:
                continue
            forward = base - 1 + rng.uniform(-jitter, jitter)
            heapq.heappush(queue, (_mono() + round(forward * 1e6), peer, packet[1:], None))

    thread = threading.Thread(target=serve, name='clockwire', daemon=True)

    def stop():
        if halted.is_set():
            return
        halted.set()
        thread.join()
        sock.close()
        if port_file.exists() and port_file.read_text() == port:
            port_file.unlink(missing_ok=True)

    thread.start()
    try:
        port_file.write_text(port)
    except BaseException:
        stop()
        raise
    return stop


def probe(root: Path, cfg: dict, node: str) -> str:
    """Return just the observed timestamps of one successful request, or UNAVAILABLE."""
    audit = root / 'audit'
    mode = cfg.get('calibration', 'normal')
    started = _mono()
    record = dict(node=node, status='unavailable', tx=None, remote=None, rx=None,
                  rtt_ms=None, attempts=0, text='UNAVAILABLE')
    try:
        if mode == 'absent' or node not in cfg['clocks']:
            return record['text']
        port = int((audit / 'clockwire-port').read_text())
        if not 0 < port <= 65535:
            return record['text']
        timeout = 2.35 if mode == 'wide' else min(0.5, max(0.1, cfg.get('link', {}).get('rto_ms', 46)/1000))
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.bind((_LOOP, 0))
            sock.connect((_LOOP, port))
            for attempt in (1, 2, 3):
                record['attempts'] = attempt
                nonce = os.urandom(16)
                packet = bytes([attempt]) + nonce
                sent = _mono()
                sock.send(packet)
                while True:
                    remaining = timeout - (_mono() - sent) / 1e9
                    if remaining <= 0:
                        break
                    sock.settimeout(remaining)
                    try:
                        answer = sock.recv(96)
                    except socket.timeout:
                        break
                    received = _mono()
                    if not answer.startswith(nonce):
                        continue
                    remote = int(answer[len(nonce):])
                    tx = stamp(root, cfg, node, sent)
                    rx = stamp(root, cfg, node, received)
                    record.update(status='ok', tx=tx, remote=remote, rx=rx,
                                  rtt_ms=round((received-sent)/1e6, 3),
                                  text=f'TX={tx} REMOTE={remote} RX={rx}')
                    return record['text']
    except (OSError, ValueError, KeyError):
        pass
    finally:
        record['elapsed_ms'] = round((_mono()-started)/1e6, 3)
        audit.mkdir(parents=True, exist_ok=True)
        with (audit/'clockwire.jsonl').open('a', encoding='utf-8') as log:
            log.write(json.dumps(record, ensure_ascii=False, separators=(',', ':')) + '\n')
    return record['text']
