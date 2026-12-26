import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkDangerousCommand } from '../src/execution/ssh.js'
import { counterCommand, parseCounters, counterDelta } from '../src/execution/port-counters.js'

const sample = (nic, ...lines) => ['PORT_COUNTERS\t' + nic, ...lines, 'PORT_COUNTERS_END', ''].join('\r\n')
const read = (...lines) => parseCounters(sample('ens2f0', ...lines)).get('ens2f0')

test('按物理口独立选择双向广播统计，保留 64 位整数，忽略队列、字节和组播', () => {
  const data = parseCounters('Welcome\n' +
    sample('ens1', 'rx_broadcast_packets: 5', 'tx_packets_phy: 45', 'rx_broadcast_phy: 18446744073709551615',
      'tx_broadcast_phy: 0', 'rx_packets_phy: 123', 'tx_broadcast: 987') +
    sample('ens10', 'rx_packets_phy: 99', 'rx_broadcast: 7', 'tx_packets: 999', 'tx_packets_phy: 102') +
    sample('eno1', 'rx_broadcast_bytes: 22', 'rx_0_packets: 10', 'rx_multicast_phy: 25',
      'rx_packets_queue_0: 1', 'rx_broadcast_pkts_vport: 20', 'rx_broadcast_phy: -1', 'tx_packets: 1.1'))
  assert.equal(data.size, 2)
  assert.deepEqual(data.get('ens1'), {
    rx: { field: 'rx_broadcast_phy', value: 18446744073709551615n }, tx: { field: 'tx_broadcast_phy', value: 0n },
  })
  assert.deepEqual(data.get('ens10'), {
    rx: { field: 'rx_broadcast', value: 7n }, tx: { field: 'tx_packets_phy', value: 102n },
  })
})

test('逐口增量按两个窗口独立计算，缺失、字段切换、复位或不完整快照不会产生伪命中', () => {
  const a = read('rx_packets: 9007199254740992', 'tx_packets: 888')
  const b = read('rx_packets: 9007199254740999', 'tx_packets: 1')
  const c = read('rx_packets: 9007199254741012')
  assert.equal(counterDelta(a, b, 'rx'), 7n)
  assert.equal(counterDelta(b, c, 'rx'), 13n)
  assert.equal(counterDelta(a, a, 'rx'), 0n)
  assert.equal(counterDelta(a, b, 'tx'), null)
  assert.equal(counterDelta(b, c, 'tx'), null)
  assert.equal(counterDelta(a, read('rx_packets_phy: 9007199254740999'), 'rx'), null)
  assert.equal(counterDelta(null, b, 'rx'), null)
  assert.equal(counterDelta(a, undefined, 'rx'), null)
  assert.equal(counterDelta(a, b, 'bytes'), null)
  assert.equal(read('rx_packets: 123', 'rx_packets: 122'), undefined)
  assert.equal(parseCounters('PORT_COUNTERS\tens1\nrx_packets: 8').size, 0)
  assert.equal(parseCounters(sample('ens1', 'rx_packets: 1') + sample('ens1', 'rx_packets: 2')).size, 0)
})

test('拒绝不合法的接口名，SSH 仅允许读取统计', () => {
  for (const bad of [null, 'eth0', [], [null], [''], ['-a'], ['en 1'], ['eth0\nexit'], ['a;cmd'],
    [`eth0'`], ['$(cmd)'], ['eth0/..'], ['eth0', '0123456789012345']]) {
    assert.throws(() => counterCommand(bad), { statusCode: 400 })
  }
  const command = counterCommand(['ens1f0', 'port-2.1', 'eth_a'])
  assert.equal(checkDangerousCommand(command).blocked, false)
  assert.doesNotMatch(command, /tcpdump|ping|sleep|ethtool -[spK]/)
})

test('执行模拟脚本，排除虚拟口及 VF，对 HINIC、mlx5、通用 MAC 和旧驱动选择兼容字段',
  { skip: process.platform === 'win32' }, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'port-counters-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const names = ['eth0', 'eth1', 'eth2', 'eth3', 'eth4', 'eth5', 'bond0', 'vf0']
    for (const nic of names) await mkdir(path.join(root, nic, 'device'), { recursive: true })
    await mkdir(path.join(root, 'vf0', 'device', 'physfn'))
    await mkdir(path.join(root, 'bond0', 'bonding'))
    const command = counterCommand([...names, 'missing', 'eth0']).replace('/sys/class/net', '$MOCK_NET')
    const stub = `ethtool() {
      [ "$1" = -S ] || exit 91
      case "$2/$3" in
        eth0/) printf '  rx_broadcast_phy: 9007199254740993\\n tx_broadcast_phy: 100\\n rx_queue_42_packets: 0\\n' ;;
        eth1/) printf 'mac_rx_broad_pkt_num: 22\\nmac_tx_broad_pkt_num: 21\\n' ;;
        eth2/) printf 'rx_packets: 333\\ntx_packets: 444\\n' ;;
        eth2/--groups) [ "$4" = eth-mac ] && printf 'eth-mac-BroadcastFramesReceivedOK: 10\\neth-mac-BroadcastFramesXmittedOK: 11\\n' ;;
        eth3/) printf 'rx_packets: 77\\ntx_packets: 88\\n' ;;
        eth3/--groups) return 1 ;;
        eth4/*) printf 'rx_broadcast_phy: 1000\\n'; return 1 ;;
        eth5/) printf 'rx_broadcast: 123\\ntx_broadcast: 321\\n' ;;
        *) printf 'error: unexpected call\\n' ;;
      esac
    }
    `
    const out = spawnSync('sh', ['-c', stub + command], { encoding: 'utf8', env: { PATH: process.env.PATH, MOCK_NET: root } })
    assert.equal(out.status, 0, out.stderr)
    assert.doesNotMatch(out.stdout, /unexpected|queue|bond0|vf0|missing|1000/)
    const parsed = parseCounters(out.stdout)
    assert.equal(parsed.size, 5)
    assert.equal(parsed.get('eth0').rx.value, 9007199254740993n)
    assert.equal(parsed.get('eth1').tx.value, 21n)
    assert.equal(parsed.get('eth2').rx.value, 10n)
    assert.equal(parsed.get('eth2').tx.value, 11n)
    assert.equal(parsed.get('eth3').rx.value, 77n)
    assert.equal(parsed.get('eth5').rx.value, 123n)
  })
