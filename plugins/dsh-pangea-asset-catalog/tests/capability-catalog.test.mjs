import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import {
  attestTestCapability,
  deleteTestCapabilityDraft,
  getTestCapabilityDetail,
  importTestCapabilitiesBatch,
  listTestCapabilities,
  parseCapabilityManifest,
} from '../src/capability-catalog.js'
import { apply } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.resolve(here, '..', 'lib', 'client.js')

test('parseCapabilityManifest parses Markdown sections, Markdown tables, and JSON arrays', () => {
  const mdSections = parseCapabilityManifest(`
## net.port.link_flap: 业务网口链路闪断
- 领域: network
- 适用场景: 验证业务网口瞬断后的连接恢复
- 关联模块: conn_mgr, link_mon
- 节点角色: host
- 类型: mutating
- 前置检查: ip link show \${resource.data_nic}
- 执行动作: ip link set \${resource.data_nic} down; sleep 2
- 效果验证: ip -br link show \${resource.data_nic}
- 清理恢复: ip link set \${resource.data_nic} up

## queue.health.hole_check (只读队列空洞巡检)
- 领域: queue
- 适用场景: 检查完成队列与提交队列指针一致性
- 类型: 只读巡检
- 执行动作: cat /sys/kernel/debug/queue_stat
- 效果验证: grep -q "hole=0" /sys/kernel/debug/queue_stat
`)
  assert.equal(mdSections.length, 2)
  assert.equal(mdSections[0].id, 'net.port.link_flap')
  assert.equal(mdSections[0].side_effect, 'mutating')
  assert.deepEqual(mdSections[0].source_modules, ['conn_mgr', 'link_mon'])
  assert.equal(mdSections[0].execute.length, 2)
  assert.equal(mdSections[1].id, 'queue.health.hole_check')
  assert.equal(mdSections[1].side_effect, 'readonly')

  const mdTable = parseCapabilityManifest(`
| ID | 手段名称 | 领域 | 适用场景 | 角色 | 类型 | 前置检查 | 执行动作 | 效果验证 | 清理恢复 |
|---|---|---|---|---|---|---|---|---|---|
| hw.pcie.flr | 接口卡功能级复位 | hardware | 验证FLR后业务恢复 | host | mutating | lspci -s \${resource.bdf} | echo 1 > /sys/bus/pci/devices/\${resource.bdf}/reset | lspci -s \${resource.bdf} | test -e /sys/bus/pci/devices/\${resource.bdf} |
`)
  assert.equal(mdTable.length, 1)
  assert.equal(mdTable[0].id, 'hw.pcie.flr')
  assert.equal(mdTable[0].cleanup[0], 'test -e /sys/bus/pci/devices/${resource.bdf}')

  const jsonList = parseCapabilityManifest(JSON.stringify([{
    id: 'proc.service.restart',
    title: '守护进程重启恢复',
    domain: 'process',
    intent: '验证进程重启后连接自愈',
    side_effect: 'mutating',
    required_roles: ['host'],
    precheck: ['systemctl is-active ${resource.svc}'],
    execute: ['systemctl restart ${resource.svc}'],
    verify_effect: ['systemctl is-active ${resource.svc}'],
    cleanup: ['systemctl start ${resource.svc}'],
  }]))
  assert.equal(jsonList.length, 1)
  assert.equal(jsonList[0].id, 'proc.service.restart')
})

test('KnowledgePack gates reject /dev/sda and missing cleanup, while valid batch import + attestation persist', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-cap-catalog-'))
  try {
    // Empty directory must not eagerly create folders or fail
    const initial = await listTestCapabilities(tempRoot)
    assert.equal(initial.counts.total, 0)

    // Gate 1 (/dev/sda) + Gate 2 (mutating without cleanup) must be rejected
    await assert.rejects(
      () => importTestCapabilitiesBatch(tempRoot, {
        cards: [
          {
            id: 'bad.boot.disk',
            title: '误写系统首盘',
            domain: 'storage',
            intent: '应被门禁拒绝',
            side_effect: 'mutating',
            required_roles: ['host'],
            precheck: ['lsblk /dev/sda'],
            execute: ['dd if=/dev/zero of=/dev/sda count=1'],
            verify_effect: ['lsblk'],
            cleanup: ['sync'],
          },
          {
            id: 'bad.no.cleanup',
            title: '缺少对偶恢复',
            domain: 'network',
            intent: '应被门禁拒绝',
            side_effect: 'mutating',
            required_roles: ['host'],
            precheck: ['ip link show ${resource.data_nic}'],
            execute: ['ip link set ${resource.data_nic} down'],
            verify_effect: ['ip link show ${resource.data_nic}'],
            cleanup: [],
          },
        ],
      }),
      /系统首盘.*cleanup 对偶恢复步骤/,
    )

    // Save as draft first, then attest, plus batch-import directly as human_attested
    const draftBatch = await importTestCapabilitiesBatch(tempRoot, {
      manifestText: `
## net.conn.flap: 连接闪断重连检查
- 领域: network
- 适用场景: 验证连接短暂中断后会话重连
- 类型: mutating
- 前置检查: ss -tn state established
- 执行动作: ss -K dst \${resource.data_ip}
- 效果验证: ss -tn state established
- 清理恢复: test -n "\${resource.data_ip}"
`,
      attest: false,
    })
    assert.equal(draftBatch.saved_count, 1)
    assert.equal(draftBatch.saved[0].status, 'draft')

    const attestedCard = await attestTestCapability(tempRoot, {
      capabilityId: 'net.conn.flap',
      attestedBy: 'qa-lead',
      reason: '标准连接闪断规程',
    })
    assert.equal(attestedCard.status, 'human_attested')

    const detail = await getTestCapabilityDetail(tempRoot, 'net.conn.flap')
    assert.equal(detail.capability.attestation.attested_by, 'qa-lead')

    // Draft deletion works on draft-only cards
    await importTestCapabilitiesBatch(tempRoot, {
      cards: [{
        id: 'tmp.draft.card',
        title: '临时草稿',
        domain: 'diag',
        intent: '待删草稿',
        side_effect: 'readonly',
        required_roles: ['host'],
        execute: ['uptime'],
        verify_effect: ['uptime'],
      }],
      attest: false,
    })
    await deleteTestCapabilityDraft(tempRoot, { capabilityId: 'tmp.draft.card' })
    const after = await listTestCapabilities(tempRoot)
    assert.equal(after.counts.formal, 1)
    assert.equal(after.counts.draft, 0)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('HTTP route handles capability batch import and detail query without spawning Python', async t => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-cap-http-'))
  let route, dispose
  await apply({
    on: () => () => {},
    tools: { register: () => () => {} },
    apiProxy: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  t.after(async () => {
    dispose?.()
    await rm(tempRoot, { recursive: true, force: true })
  })

  const postBody = {
    action: 'import_capabilities_batch',
    manifest_text: `## hw.card.power_cycle: 接口卡上下电恢复验证\n- 领域: hardware\n- 适用场景: 验证接口卡上下电后驱动重初始化与业务恢复\n- 类型: mutating\n- 前置检查: lspci -s \${resource.bdf}\n- 执行动作: ipmitool raw 0x30 0x70 \${resource.slot_id} 0x00 && sleep 3 && ipmitool raw 0x30 0x70 \${resource.slot_id} 0x01\n- 效果验证: lspci -s \${resource.bdf}\n- 清理恢复: ipmitool raw 0x30 0x70 \${resource.slot_id} 0x01`,
    attest: true,
    attested_by: 'lab-owner',
    reason: '硬件靶场标准上下电手册',
  }
  const postReq = Readable.from([Buffer.from(JSON.stringify(postBody))])
  postReq.method = 'POST'
  postReq.url = `/api/pangea-asset-catalog/state?cwd=${encodeURIComponent(tempRoot)}&data_root=${encodeURIComponent(tempRoot)}`
  postReq.headers = { 'sec-fetch-site': 'same-origin' }
  const postRes = {}
  await route.handler(postReq, {
    writeHead(status) { postRes.status = status },
    end(raw) { postRes.body = JSON.parse(raw) },
  })
  assert.equal(postRes.status, 200)
  assert.equal(postRes.body.batch_result.saved_count, 1)
  assert.equal(postRes.body.test_capabilities.counts.formal, 1)

  const getReq = Readable.from([])
  getReq.method = 'GET'
  getReq.url = `/api/pangea-asset-catalog/state?cwd=${encodeURIComponent(tempRoot)}&data_root=${encodeURIComponent(tempRoot)}&capability_id=hw.card.power_cycle`
  getReq.headers = { 'sec-fetch-site': 'same-origin' }
  const getRes = {}
  await route.handler(getReq, {
    writeHead(status) { getRes.status = status },
    end(raw) { getRes.body = JSON.parse(raw) },
  })
  assert.equal(getRes.status, 200)
  assert.equal(getRes.body.capability.id, 'hw.card.power_cycle')
  assert.equal(getRes.body.capability.status, 'human_attested')
})

test('AssetPanel UI renders 测试与故障手段 sub-tab and submits batch capability import', async () => {
  const slots = []
  let cursor = 0, exported, tree
  const posted = []
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = i === 0 ? {
        status: 'ok',
        assets: [],
        summary: { total: 0 },
        pagination: { page: 1, page_size: 20, total: 0, total_pages: 1 },
        methodologies: { items: [] },
        test_capabilities: { available: true, pack_dir: '/workspace/pangea-data/knowledge-pack', items: [], counts: { total: 0, formal: 0, verified: 0, attested: 0, draft: 0 } },
      } : typeof initial === 'function' ? initial() : initial
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
    },
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i] },
    useEffect() {},
    useCallback(fn) { return fn },
  }
  const sandbox = {
    URLSearchParams, AbortController, console, setTimeout, clearTimeout,
    fetch: async (_url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null
      if (body) posted.push(body)
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            status: 'ok',
            batch_result: { saved_count: 2, failed_count: 0, saved: [], errors: [] },
            test_capabilities: {
              available: true,
              pack_dir: '/workspace/pangea-data/knowledge-pack',
              items: [{ id: 'net.port.link_flap', title: '业务网口链路闪断与恢复', domain: 'network', intent: '验证重连', status: 'human_attested', side_effect: 'mutating' }],
              counts: { total: 1, formal: 1, verified: 0, attested: 1, draft: 0 },
            },
          }
        },
      }
    },
  }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(() => react) } } }
  vm.runInNewContext(await readFile(clientPath, 'utf8'), sandbox)
  const pages = []
  exported.apply({ pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } })
  const panel = pages[0].component({ scope: { cwd: '/workspace' }, visible: true })
  const render = () => { cursor = 0; tree = panel.type(panel.props) }
  const nodes = () => {
    const out = []
    const visit = v => { if (Array.isArray(v)) v.forEach(visit); else if (v?.children) { out.push(v); v.children.forEach(visit) } }
    visit(tree); return out
  }
  const textOf = n => (n?.children ?? []).flat(Infinity).map(v => typeof v === 'string' || typeof v === 'number' ? String(v) : textOf(v)).join('')
  render()

  // Navigate to 测试与故障手段
  nodes().find(n => n.type === 'button' && textOf(n) === '测试与故障手段').props.onClick()
  render()
  assert.ok(textOf(tree).includes('外置测试与故障手段库'))

  // Open batch import panel & fill sample template
  nodes().find(n => n.type === 'button' && textOf(n) === '批量导入 / 录入手段').props.onClick()
  render()
  nodes().find(n => n.type === 'button' && textOf(n) === '填入参数化模板示例').props.onClick()
  render()
  nodes().find(n => n.props['aria-label'] === '背书人').props.onChange({ target: { value: 'zhangsan' } })
  nodes().find(n => n.props['aria-label'] === '背书依据').props.onChange({ target: { value: '标准手册' } })
  render()

  await nodes().find(n => n.type === 'button' && textOf(n) === '校验并背书入库').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()

  assert.equal(posted.length, 1)
  assert.equal(posted[0].action, 'import_capabilities_batch')
  assert.equal(posted[0].attest, true)
  assert.equal(posted[0].attested_by, 'zhangsan')
  assert.ok(textOf(tree).includes('业务网口链路闪断与恢复'))
})
