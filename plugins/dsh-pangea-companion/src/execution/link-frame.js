import { physicalMac } from '../switch-discovery.js'

function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

const rounds = [7, 13]
const nicName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/

// Local experimental EtherType, fixed-size test frame. Protocol 0 on the
// packet socket disables reception. No listener, file, IP or bond change.
export function sendCommand(nic, count, tag, nearTag) {
  const tagged = tag !== undefined
  const mixed = nearTag !== undefined
  if (tagged && (typeof tag !== 'string' || !/^[a-f0-9]{32}$/.test(tag) || count !== 3)) {
    throw failure('标记帧参数无效。', 400)
  }
  if (mixed && (!tagged || typeof nearTag !== 'string' || !/^[a-f0-9]{32}$/.test(nearTag) ||
      nearTag.slice(0, 24) === tag.slice(0, 24) || nearTag.slice(24) !== tag.slice(24) ||
      tag.slice(24, 26) !== '00' || tag.endsWith('00000000'))) {
    throw failure('混合组网标记帧参数无效。', 400)
  }
  const { name, bond = '', bdf = '' } = nic || {}
  if (![name, bond, bdf].every(v => typeof v === 'string') || (!tagged && !rounds.includes(count)) || !nicName.test(name) || (bond && !nicName.test(bond)) ||
      (bdf && !/^[a-f\d]{4}:[a-f\d]{2}:[a-f\d]{2}\.[0-7]$/i.test(bdf))) {
    throw failure('请选择采集到的物理口。', 400)
  }
  // A mixed network may reuse an interface name. Compare the selected
  // port's current (not permanent or parent) MAC with the actual sender.
  const expected = physicalMac(nic.currentMac).replaceAll(':', '')
  return `command -v python3 >/dev/null 2>&1 || exit 127
python3 - '${name}' '${bond}' '${bdf}' ${count} <<'PANGEA_FRAME'
import os, socket, subprocess, sys
from pathlib import Path
name, master, address, count = sys.argv[1:]
root = Path('/sys/class/net')
port = root / name
device = port / 'device'
# An administratively down link can return EINVAL instead of carrier=0.
try:
    carrier = (port / 'carrier').read_text().strip()
except OSError:
    sys.exit(42)
if not device.exists() or (device / 'physfn').exists() or carrier != '1':
    sys.exit(42)
if address and device.resolve().name.lower() != address.lower():
    sys.exit(42)
actual = (port / 'master').resolve().name if (port / 'master').is_symlink() else ''
if actual != master:
    sys.exit(42)
if actual and (root / actual / 'bonding' / 'mode').read_text().split()[-1] != '4':
    sys.exit(43)
# Never send through the current SSH path, including a VLAN over a bond.
client = os.environ.get('SSH_CONNECTION', '').split()
if len(client) != 4:
    sys.exit(44)
try:
    route = subprocess.check_output(['ip', '-o', 'route', 'get', client[0]]).decode().split()
except (OSError, subprocess.CalledProcessError):
    sys.exit(44)
if 'dev' not in route or route[-1] == 'dev':
    sys.exit(44)
pending, seen = [route[route.index('dev') + 1]], set()
while pending:
    current = pending.pop()
    if current == name:
        sys.exit(44)
    if current not in seen:
        seen.add(current)
        pending.extend(p.name[6:] for p in (root / current).glob('lower_*'))
${mixed ? `try:
    src = bytes.fromhex((port / 'address').read_text().strip().replace(':', ''))
except (OSError, ValueError):
    sys.exit(42)` : "src = bytes.fromhex((port / 'address').read_text().strip().replace(':', ''))"}
if len(src) != 6 or not any(src) or src[0] & 1:
    sys.exit(42)
${mixed || expected ? `if src.hex() != '${expected}':
    sys.exit(42)` : ''}
${mixed ? `frames = [(bytes([255])*6, bytes.fromhex('${tag}')),
          (bytes.fromhex('0180c200000e'), bytes.fromhex('${nearTag}'))]`
    : `frame = (bytes([255])*6 + src + bytes([136,181]) + ${tagged ? "bytes.fromhex('" + tag + "')" : "b'PANGEA-LINK'"}).ljust(60, bytes(1))`}
try:
    with socket.socket(socket.AF_PACKET, socket.SOCK_RAW, 0) as sock:
        sock.bind((name, 0))
${mixed ? `        for dest, tag in frames:
            for seq in range(int(count)):
                payload = tag[:12] + bytes([seq]) + tag[13:]
                frame = (dest + src + bytes([136,181]) + payload).ljust(60, bytes(1))
                if sock.send(frame) != len(frame):
                    sys.exit(45)`
    : `        for i in range(int(count)):
            if sock.send(frame) != len(frame):
                sys.exit(45)`}
except PermissionError:
    sys.exit(46)
print('PANGEA_SENT', count)
PANGEA_FRAME`
}
