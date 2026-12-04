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
  configureOfficialKnowledgePack,
  deleteCommandReference,
  deleteTestCapabilityDraft,
  getCommandReferenceDetail,
  getTestCapabilityDetail,
  importTestCapabilitiesBatch,
  listTestCapabilities,
  parseCapabilityManifest,
  resolveCapabilityConflict,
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

  // Open Excel / CSV command table import panel: disabled hint is visible before input
  nodes().find(n => n.type === 'button' && textOf(n) === '导入 Excel / CSV 命令表').props.onClick()
  render()
  assert.ok(textOf(tree).includes('请先选择 .xlsx / .csv 文件'))

  nodes().find(n => n.props['aria-label'] === '参考表名称').props.onChange({ target: { value: '阵列间文件存储常用命令' } })
  nodes().find(n => n.props['aria-label'] === '适用组网标签').props.onChange({ target: { value: '阵列间文件存储, itest-nas' } })
  nodes().find(n => n.props['aria-label'] === '适用环境前提说明').props.onChange({ target: { value: '双阵列文件存储且对端部署 itest 模拟 NAS' } })
  nodes().find(n => n.props['aria-label'] === '粘贴 Excel 或 CSV 表格内容').props.onChange({
    target: { value: '场景\t操作命令\t节点\t备注\n创建模拟NAS共享\titest_nas create /share1\thost\t验证导出\n' },
  })
  render()

  // Simulate a server error once and verify it renders inline inside the import panel
  const origFetch = sandbox.fetch
  sandbox.fetch = async () => ({
    ok: false,
    status: 400,
    async text() { return JSON.stringify({ status: 'error', error: '模拟表格格式异常' }) },
  })
  await nodes().find(n => n.type === 'button' && textOf(n) === '导入为操作命令参考表').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()
  const importSection = nodes().find(n => n.props['aria-label'] === '导入 Excel / CSV 操作命令表')
  assert.ok(importSection, 'import panel should stay open on error')
  assert.ok(textOf(importSection).includes('导入失败'))
  assert.ok(textOf(importSection).includes('模拟表格格式异常'))

  // Restore fetch and submit successfully
  sandbox.fetch = origFetch
  await nodes().find(n => n.type === 'button' && textOf(n) === '导入为操作命令参考表').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()

  assert.equal(posted.length, 2)
  assert.equal(posted[1].action, 'import_command_reference')
  assert.equal(posted[1].title, '阵列间文件存储常用命令')
  assert.equal(posted[1].topology_tags, '阵列间文件存储, itest-nas')
  assert.equal(posted[1].sanitize_ips, false)
  assert.ok(textOf(tree).includes('操作完成'))
})

test('HTTP routes import free-form .xlsx/CSV/TSV command references and structured spreadsheet capabilities into Knowledge Pack for live verification', async t => {
  const { deflateRawSync } = await import('node:zlib')
  const { buildKnowledgeContextForLiveVerification } = await import('../../dsh-pangea-companion/src/pangea-verify-bridge.js')
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'pangea-sheet-http-'))
  const dataRoot = path.join(workspace, 'pangea-data')

  let route = null
  let dispose = null
  await apply({
    on: () => () => {},
    tools: { register: () => () => {} },
    apiProxy: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  t.after(async () => {
    dispose?.()
    await rm(workspace, { recursive: true, force: true })
  })
  assert.ok(route?.handler)

  const invoke = async (method, query, body = null) => {
    const req = Readable.from(body !== null ? [Buffer.from(JSON.stringify(body), 'utf8')] : [])
    req.method = method
    req.url = `/api/pangea-asset-catalog/state?${query}`
    req.headers = { host: 'localhost', 'sec-fetch-site': 'same-origin' }
    const chunks = []
    let statusCode = 0
    const res = {
      writeHead: code => { statusCode = code },
      end: payload => { chunks.push(String(payload ?? '')) },
    }
    await route.handler(req, res)
    return { statusCode, body: JSON.parse(chunks.join('')) }
  }

  // Minimal valid .xlsx builder (zero dependencies)
  const buildXlsxBase64 = () => {
    const files = {
      'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="文件存储命令" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': '<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>场景</t></is></c><c r="B1" t="inlineStr"><is><t>操作命令</t></is></c><c r="C1" t="inlineStr"><is><t>节点</t></is></c><c r="D1" t="inlineStr"><is><t>工具版本</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>建共享并写入</t></is></c><c r="B2" t="inlineStr"><is><t>itest_nas --target 192.168.88.21 --export /fs0</t></is></c><c r="C2" t="inlineStr"><is><t>host</t></is></c><c r="D2" t="inlineStr"><is><t>v2</t></is></c></row></sheetData></worksheet>',
    }
    const locals = []
    const centrals = []
    let offset = 0
    for (const [name, text] of Object.entries(files)) {
      const nameBuf = Buffer.from(name, 'utf8')
      const rawBuf = Buffer.from(text, 'utf8')
      const payload = deflateRawSync(rawBuf)
      const local = Buffer.alloc(30 + nameBuf.length)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(8, 8)
      local.writeUInt32LE(payload.length, 18)
      local.writeUInt32LE(rawBuf.length, 22)
      local.writeUInt16LE(nameBuf.length, 26)
      nameBuf.copy(local, 30)
      locals.push(local, payload)
      const central = Buffer.alloc(46 + nameBuf.length)
      central.writeUInt32LE(0x02014b50, 0)
      central.writeUInt16LE(20, 4)
      central.writeUInt16LE(20, 6)
      central.writeUInt16LE(8, 10)
      central.writeUInt32LE(payload.length, 20)
      central.writeUInt32LE(rawBuf.length, 24)
      central.writeUInt16LE(nameBuf.length, 28)
      central.writeUInt32LE(offset, 42)
      nameBuf.copy(central, 46)
      centrals.push(central)
      offset += local.length + payload.length
    }
    const cd = Buffer.concat(centrals)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(centrals.length, 8)
    eocd.writeUInt16LE(centrals.length, 10)
    eocd.writeUInt32LE(cd.length, 12)
    eocd.writeUInt32LE(offset, 16)
    return Buffer.concat([...locals, cd, eocd]).toString('base64')
  }

  // 1. Import real .xlsx workbook as free-form command reference (auto-redacts IPv4, keeps extra columns)
  const refRes = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'import_command_reference',
    title: '双阵列文件存储 itest 命令表',
    file_name: 'nas-itest-ops.xlsx',
    file_content_base64: buildXlsxBase64(),
    topology_tags: '阵列间文件存储, itest-nas',
    environment_scope: '仅适用于双阵列文件存储且对端部署 itest 模拟 NAS',
    sanitize_ips: true,
  })
  assert.equal(refRes.statusCode, 200, JSON.stringify(refRes.body))
  assert.equal(refRes.body.saved_reference.entry_count, 1)
  assert.equal(refRes.body.saved_reference.entries[0].command, 'itest_nas --target <IP_PLACEHOLDER> --export /fs0')
  assert.equal(refRes.body.saved_reference.entries[0].extra['工具版本'], 'v2')
  assert.equal(refRes.body.test_capabilities.counts.references, 1)

  const refId = refRes.body.saved_reference.id
  const detailRes = await invoke('GET', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}&reference_id=${encodeURIComponent(refId)}`)
  assert.equal(detailRes.statusCode, 200)
  assert.equal(detailRes.body.reference.entries.length, 1)

  // 2. Import structured capability cards from CSV with default topology scope + attestation
  const csvCards = [
    'ID,手段名称,领域,适用场景,节点角色,类型,执行动作,效果验证',
    'nas.itest.status,查询模拟NAS状态,storage,巡检双阵列文件存储模拟NAS状态,controller,readonly,diag_cli nas status,diag_cli nas status',
  ].join('\n')
  const cardSheetRes = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'import_capabilities_spreadsheet',
    file_name: 'nas-cards.csv',
    file_content_base64: Buffer.from(csvCards, 'utf8').toString('base64'),
    topology_tags: '阵列间文件存储',
    environment_scope: '仅适用于阵列间文件存储组网',
    attest: true,
    attested_by: 'qa-lead',
    reason: '特定组网人工确认',
  })
  assert.equal(cardSheetRes.statusCode, 200, JSON.stringify(cardSheetRes.body))
  assert.equal(cardSheetRes.body.batch_result.saved_count, 1)

  // 3. Verify live verification bridge automatically picks up BOTH scoped cards and bounded command_references
  const bridge = await buildKnowledgeContextForLiveVerification({
    dataRoot,
    targets: [{ target_key: 'R-NAS-01', title: '文件存储建共享异常' }],
    environment: {
      id: 'env-nas',
      name: '双阵列文件存储环境',
      service_topology: '阵列间文件存储 itest-nas',
      array: { ip: '10.10.20.21', port: 22, username: 'root' },
    },
  })
  assert.ok(bridge.context)
  assert.equal(bridge.context.cards.length, 1)
  assert.deepEqual(bridge.context.cards[0].topology_tags, ['阵列间文件存储'])
  assert.equal(bridge.context.command_references.sheets.length, 1)
  assert.equal(bridge.context.command_references.matched_entries[0].command, 'itest_nas --target <IP_PLACEHOLDER> --export /fs0')

  // 4. Delete command reference
  const delRes = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'delete_command_reference',
    reference_id: refId,
  })
  assert.equal(delRes.statusCode, 200)
  assert.equal(delRes.body.test_capabilities.counts.references, 0)

  // 5. Schema-free import: arbitrary headers (所属模块 / 功能 / 命令字 / 参数 / 示例) & freeform .txt command file
  const cmdWordCsv = [
    '所属模块,功能,命令字,参数,示例',
    '端口管理,查看逻辑端口映射,pgd,show port -a,pgd show port -a',
    '缓存诊断,检查脏页水位,diagnose_usr,-m cache -c water_level,',
  ].join('\n')
  const cmdWordRes = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'import_command_reference',
    file_name: 'pgd-dict.csv',
    file_content_base64: Buffer.from(cmdWordCsv, 'utf8').toString('base64'),
  })
  assert.equal(cmdWordRes.statusCode, 200, JSON.stringify(cmdWordRes.body))
  assert.equal(cmdWordRes.body.saved_reference.entries[0].scenario, '端口管理 · 查看逻辑端口映射')
  assert.equal(cmdWordRes.body.saved_reference.entries[0].command, 'pgd show port -a')
  assert.equal(cmdWordRes.body.saved_reference.entries[1].command, 'diagnose_usr -m cache -c water_level')

  const freeformTxt = [
    '# 阵列常用排查命令',
    '// 查询控制器卡槽位状态',
    '$ pgd show iom',
    '命令字: diagnose_usr -m link -c stat',
  ].join('\n')
  const txtRes = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'import_command_reference',
    file_name: 'diag-notes.txt',
    file_content_base64: Buffer.from(freeformTxt, 'utf8').toString('base64'),
  })
  assert.equal(txtRes.statusCode, 200, JSON.stringify(txtRes.body))
  assert.equal(txtRes.body.saved_reference.id, 'diag-notes')
  assert.equal(txtRes.body.saved_reference.entries.length, 2)
  assert.equal(txtRes.body.saved_reference.entries[0].command, 'pgd show iom')
  assert.equal(txtRes.body.saved_reference.entries[1].command, 'diagnose_usr -m link -c stat')
})

test('Dual-layer official + local KnowledgePack merges cards/references, protects official references, and resolves conflicts via HTTP', async t => {
  const { loadPangeaVerify } = await import('../../dsh-pangea-companion/src/pangea-verify-bridge.js')
  const { mod } = await loadPangeaVerify()
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'pangea-dual-layer-'))
  const dataRoot = path.join(workspace, 'pangea-data')
  const officialDir = path.join(workspace, 'official-pack')
  const localDir = path.join(dataRoot, 'knowledge-pack')

  let route = null
  let dispose = null
  await apply({
    on: () => () => {},
    tools: { register: () => () => {} },
    apiProxy: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  t.after(async () => {
    dispose?.()
    await rm(workspace, { recursive: true, force: true })
  })

  const invoke = async (method, query, body = null) => {
    const req = Readable.from(body !== null ? [Buffer.from(JSON.stringify(body), 'utf8')] : [])
    req.method = method
    req.url = `/api/pangea-asset-catalog/state?${query}`
    req.headers = { host: 'localhost', 'sec-fetch-site': 'same-origin' }
    const chunks = []
    let statusCode = 0
    const res = {
      writeHead: code => { statusCode = code },
      end: payload => { chunks.push(String(payload ?? '')) },
    }
    await route.handler(req, res)
    return { statusCode, body: JSON.parse(chunks.join('')) }
  }

  // Seed official layer with 2 formal cards (1 unique official, 1 conflicting) + 1 official command reference
  const officialPack = new mod.KnowledgePack(officialDir)
  const offOnlyDraft = await officialPack.saveDraft({
    id: 'official.net.check',
    title: '官方网口状态巡检',
    domain: 'network',
    intent: '检查网口链路',
    side_effect: 'readonly',
    required_roles: ['host'],
    execute: ['ip -br link show'],
    verify_effect: ['ip -br link show'],
  })
  await officialPack.attestCard({
    cardId: offOnlyDraft.id,
    attestedBy: 'official-team',
    reason: '官方基线巡检',
    expectedRevision: offOnlyDraft.revision,
    expectedContentSha256: offOnlyDraft.content_sha256,
  })

  const offConflictDraft = await officialPack.saveDraft({
    id: 'shared.port.flap',
    title: '官方版网口闪断',
    domain: 'network',
    intent: '官方更新后的网口闪断',
    side_effect: 'mutating',
    required_roles: ['host'],
    precheck: ['ip link show ${resource.data_nic}'],
    execute: ['ip link set ${resource.data_nic} down && sleep 2 && ip link set ${resource.data_nic} up'],
    verify_effect: ['ip -br link show ${resource.data_nic}'],
    cleanup: ['ip link set ${resource.data_nic} up'],
  })
  await officialPack.attestCard({
    cardId: offConflictDraft.id,
    attestedBy: 'official-team',
    reason: '官方基线 v2',
    expectedRevision: offConflictDraft.revision,
    expectedContentSha256: offConflictDraft.content_sha256,
  })

  await officialPack.saveCommandReference({
    id: 'official-pgd-ref',
    title: '官方 PGD 诊断参考表',
    source_filename: 'official-pgd.xlsx',
    topology_tags: ['阵列通用'],
    sheets: ['Sheet1'],
    entries: [{
      row_index: 1,
      sheet: 'Sheet1',
      scenario: '查看端口',
      command: 'anytest show port',
      target_hint: 'controller',
      precondition: '',
      expected: '',
      cleanup: '',
      topology_tags: [],
      notes: '',
      extra: {},
    }],
  })

  // Seed local layer with 1 local-only card + 1 conflicting card with same ID
  const localPack = new mod.KnowledgePack(localDir)
  const localOnlyDraft = await localPack.saveDraft({
    id: 'local.custom.probe',
    title: '本地自定义探针',
    domain: 'diag',
    intent: '个人测试探针',
    side_effect: 'readonly',
    required_roles: ['host'],
    execute: ['uname -a'],
    verify_effect: ['uname -a'],
  })
  await localPack.attestCard({
    cardId: localOnlyDraft.id,
    attestedBy: 'local-eng',
    reason: '本地个人验证',
    expectedRevision: localOnlyDraft.revision,
    expectedContentSha256: localOnlyDraft.content_sha256,
  })

  const localConflictDraft = await localPack.saveDraft({
    id: 'shared.port.flap',
    title: '本地修改版网口闪断',
    domain: 'network',
    intent: '本地定制超时为 5 秒',
    side_effect: 'mutating',
    required_roles: ['host'],
    precheck: ['ip link show ${resource.data_nic}'],
    execute: ['ip link set ${resource.data_nic} down && sleep 5 && ip link set ${resource.data_nic} up'],
    verify_effect: ['ip -br link show ${resource.data_nic}'],
    cleanup: ['ip link set ${resource.data_nic} up'],
  })
  await localPack.attestCard({
    cardId: localConflictDraft.id,
    attestedBy: 'local-eng',
    reason: '本地修改',
    expectedRevision: localConflictDraft.revision,
    expectedContentSha256: localConflictDraft.content_sha256,
  })

  // 1. Save config without sync first, then link existing local directory with sync: true
  const savedCfg = await configureOfficialKnowledgePack(dataRoot, {
    officialPackDir: officialDir,
    sync: false,
  })
  assert.equal(savedCfg.action, 'saved')
  assert.equal(savedCfg.dir, officialDir)

  const syncHttp = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'sync_official_knowledge_pack',
    official_knowledge_pack_dir: officialDir,
    sync: true,
  })
  assert.equal(syncHttp.statusCode, 200, JSON.stringify(syncHttp.body))
  assert.equal(syncHttp.body.sync_result.action, 'linked')
  const caps = syncHttp.body.test_capabilities
  assert.equal(caps.official_mounted, true)
  assert.equal(caps.official_git, null)
  assert.equal(caps.counts.official, 2) // official.net.check + conflicted shared.port.flap (defaults to official)
  assert.equal(caps.counts.local, 1) // local.custom.probe
  assert.equal(caps.conflicts.length, 1)
  assert.equal(caps.conflicts[0].card_id, 'shared.port.flap')
  assert.equal(caps.items.find(c => c.id === 'official.net.check')?.layer, 'official')
  assert.equal(caps.items.find(c => c.id === 'local.custom.probe')?.layer, 'local')
  assert.equal(caps.command_references.find(r => r.id === 'official-pgd-ref')?.layer, 'official')

  // 2. Official command reference detail can be expanded read-only
  const refDetail = await getCommandReferenceDetail(dataRoot, 'official-pgd-ref')
  assert.equal(refDetail.reference.layer, 'official')
  assert.equal(refDetail.reference.entries[0].command, 'anytest show port')

  // 3. Official command reference cannot be deleted locally
  await assert.rejects(
    () => deleteCommandReference(dataRoot, { referenceId: 'official-pgd-ref' }),
    /官方只读层的操作命令参考表不可在本地删除，请在官方 Git 仓库维护/,
  )

  // 4. Resolve conflict in favor of local -> becomes local_override and clears conflicts
  const resLocal = await resolveCapabilityConflict(dataRoot, {
    capabilityId: 'shared.port.flap',
    choice: 'local',
  })
  assert.equal(resLocal.resolution, 'local')
  const afterLocal = await listTestCapabilities(dataRoot)
  assert.equal(afterLocal.conflicts.length, 0)
  assert.equal(afterLocal.counts.official, 1)
  assert.equal(afterLocal.counts.local, 2)
  assert.equal(afterLocal.items.find(c => c.id === 'shared.port.flap')?.layer, 'local_override')

  // 5. Also verify HTTP resolve_capability_conflict works with choice: 'official'
  const resolveHttp = await invoke('POST', `cwd=${encodeURIComponent(workspace)}&data_root=${encodeURIComponent(dataRoot)}`, {
    action: 'resolve_capability_conflict',
    capability_id: 'shared.port.flap',
    choice: 'official',
  })
  assert.equal(resolveHttp.statusCode, 200, JSON.stringify(resolveHttp.body))
  assert.equal(resolveHttp.body.resolution.resolution, 'official')
  assert.equal(resolveHttp.body.test_capabilities.counts.official, 2)
  assert.equal(resolveHttp.body.test_capabilities.counts.local, 1)
})

test('AssetPanel UI renders official git binding panel, layer badges, read-only protection, and conflict actions', async () => {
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
        test_capabilities: {
          available: true,
          pack_dir: '/workspace/pangea-data/knowledge-pack',
          official_pack_dir: '/workspace/pangea-data/official-knowledge-pack',
          official_mounted: true,
          official_git_url: 'ssh://git@intranet.local/official-pack.git',
          official_git_branch: 'main',
          official_git: { is_git_repo: true, branch: 'main', head_sha: 'abc1234', remote_url: 'ssh://git@intranet.local/official-pack.git' },
          items: [
            { id: 'off.card', title: '官方只读卡', domain: 'net', intent: '官方', status: 'verified', side_effect: 'readonly', layer: 'official' },
            { id: 'ovr.card', title: '本地覆盖卡', domain: 'net', intent: '覆盖', status: 'human_attested', side_effect: 'readonly', layer: 'local_override' },
            { id: 'loc.card', title: '本地个人卡', domain: 'net', intent: '个人', status: 'draft', side_effect: 'readonly', layer: 'local' },
          ],
          command_references: [
            { id: 'off-ref', title: '官方命令表', status: 'reference', layer: 'official', entry_count: 1, sheets: ['Sheet1'] },
            { id: 'loc-ref', title: '本地命令表', status: 'reference', layer: 'local', entry_count: 1, sheets: ['Sheet1'] },
          ],
          conflicts: [
            { card_id: 'conflict.card', title: '冲突测试卡', official_status: 'verified', local_status: 'human_attested' },
          ],
          counts: { total: 3, formal: 2, verified: 1, attested: 1, draft: 1, official: 1, local: 2, references: 2 },
        },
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
        async text() {
          return JSON.stringify({
            status: 'ok',
            sync_result: { ok: true, action: 'pulled', message: '已同步官方知识包最新内容' },
            resolution: body?.action === 'resolve_capability_conflict' ? { ok: true, card_id: body.capability_id, resolution: body.choice } : undefined,
            test_capabilities: {
              ...slots[0].test_capabilities,
              conflicts: body?.action === 'resolve_capability_conflict' ? [] : slots[0].test_capabilities.conflicts,
            },
          })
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

  nodes().find(n => n.type === 'button' && textOf(n) === '测试与故障手段').props.onClick()
  render()

  // Layer badges and conflict banner visible
  const fullText = textOf(tree)
  assert.ok(fullText.includes('官方只读'))
  assert.ok(fullText.includes('本地修改版'))
  assert.ok(fullText.includes('本地个人'))
  assert.ok(fullText.includes('同步官方更新'))
  assert.ok(fullText.includes('冲突测试卡'))

  // Official reference hides '删除' button, local reference keeps it
  const offRefCard = nodes().find(n => n.type === 'article' && n.props['aria-label'] === '操作命令参考表 官方命令表')
  const locRefCard = nodes().find(n => n.type === 'article' && n.props['aria-label'] === '操作命令参考表 本地命令表')
  assert.ok(!textOf(offRefCard).includes('删除'))
  assert.ok(textOf(locRefCard).includes('删除'))

  // Click 'Git 导入 / 绑定官方库' and verify prefilled inputs + save config
  nodes().find(n => n.type === 'button' && textOf(n) === 'Git 导入 / 绑定官方库').props.onClick()
  render()
  assert.equal(nodes().find(n => n.props['aria-label'] === '官方 Git 仓库地址').props.value, 'ssh://git@intranet.local/official-pack.git')
  assert.equal(nodes().find(n => n.props['aria-label'] === '官方 Git 分支').props.value, 'main')
  assert.equal(nodes().find(n => n.props['aria-label'] === '本机官方知识包目录路径').props.value, '/workspace/pangea-data/official-knowledge-pack')

  await nodes().find(n => n.type === 'button' && textOf(n) === '仅保存路径配置').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()
  assert.equal(posted[0].action, 'sync_official_knowledge_pack')
  assert.equal(posted[0].sync, false)

  // Click '同步官方更新'
  await nodes().find(n => n.type === 'button' && textOf(n) === '同步官方更新').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()
  assert.equal(posted[1].action, 'sync_official_knowledge_pack')
  assert.equal(posted[1].sync, true)

  // Resolve conflict with '保留本地版'
  await nodes().find(n => n.type === 'button' && textOf(n) === '保留本地版').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  render()
  assert.equal(posted[2].action, 'resolve_capability_conflict')
  assert.equal(posted[2].capability_id, 'conflict.card')
  assert.equal(posted[2].choice, 'local')
})


