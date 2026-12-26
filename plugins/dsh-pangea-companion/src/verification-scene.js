import { manualDeviceImage } from './manual-devices.js'
import { deskIcon } from './verification-workspace-ui.js'

const labels = { host: '主机', array: '阵列', switch: '交换机', target: '目标', control: '对照' }
const sources = { manual: '手动接线', lldp: 'LLDP', lacp: 'LACP', arp: 'ARP', mac: 'MAC 表',
  dual_marker: '双端标记帧', tcpdump: '抓包记录', counter: '端口计数' }
const problem = row => ['issue', 'failed'].includes(row?.state)
const textTime = time => new Date(time).toLocaleString('zh-CN', { hour12: false })
const btn = (h, props, ...content) => h('button', { type: 'button', ...props }, ...content)
const model = label => /2288H V6/.test(label) ? '2288H-V6' : /TaiShan.*2280/.test(label) ? 'TS200-2280' : label

function WireEvidence({ React, path, readings, jump }) {
  const h = React.createElement
  const ends = readings.filter(item => item.roles.includes(path.role))
  return h('div', { className: 'vs-details', 'aria-label': labels[path.role] + '接线依据' },
    path.wires.map(({ a, b, checked_at, source, strength, stale }, i) => h('div', { key: i },
      h('b', null, a.device, ' · ', a.port, ' — ', b.device, ' · ', b.port),
      h('span', null, [sources[source] || '来源未记录', strength === 'candidate' && '候选', stale && '需重查',
        checked_at && textTime(checked_at)].filter(Boolean).join(' · ')))),
    ends.map((item, i) => h('div', { key: 'check-' + i, 'data-changed': item.status === 'changed' },
      h('b', null, labels[item.target], ' · ', item.port, item.field === 'link' ? '  Link' : '  地址'),
      item.before_ids.map(id => btn(h, { key: id, title: '预检 ' + id, onClick: () => jump(id) }, '预检 ', item.before || id)),
      item.after_ids.map(id => btn(h, { key: id, title: '复查 ' + id, onClick: () => jump(id) }, '复查 ', item.after || id)),
      item.status === 'changed' ? '有变化' : item.status === 'unknown' ? '未采全' : '一致')),
    h('small', null, '接线来自任务创建时的组网快照。端口复查只核对两端状态。'))
}

export function VerificationScene({ React, trace, records, selected, onSelect, jump, onEnvironment, pinned, replay }) {
  const h = React.createElement
  const [expanded, expand] = React.useState('')
  const scene = trace.scene
  if (!scene || !Object.keys(scene.devices).length) return null
  const { paths, devices, readings } = scene
  const env = trace.task.environment
  const pending = !pinned && !replay && trace.running && !trace.stale ? records.filter(r => r.state === 'running') : []
  const watching = pending.length > 0
  const current = watching ? pending : selected?.target ? [selected] : []
  const detail = paths.find(path => path.role === expanded)
  const stale = trace.stale || (pinned && selected?.state === 'running' && !records.some(r => r.key === selected.key))
  function device(kind) {
    const d = devices[kind]
    if (!d) return null
    const active = current.filter(row => row.target === kind)
    const target = active.at(-1) || records.findLast(row => row.target === kind)
    const state = !active.length ? '' : stale ? 'snapshot' : problem(target) ? 'failed' : target.state
    const info = state === 'running' ? pinned ? '固定操作' : active.length + ' 项执行中' : state === 'failed' ? '操作异常' :
      state === 'snapshot' ? '历史快照' : state ? '选中回执' : d.login ? '登录 ' + d.login + ' 控' : labels[kind]
    return btn(h, { className: 'vs-node', 'data-device': kind, 'data-state': state,
      'aria-label': [labels[kind], d.name, info, target?.message].filter(Boolean).join(' · '),
      disabled: !target, title: [d.model, target?.message, target?.command_id].filter(Boolean).join(' · '),
      onClick: () => onSelect(target) },
      manualDeviceImage(h, { kind, model: model(d.model) }),
      h('b', null, d.name || labels[kind]), h('small', null, info))
  }
  function pathRow(path) {
    const { role, wires } = path
    const nodes = [wires[0].a, ...wires.map(w => w.b)]
    const switches = nodes.filter(n => n.kind === 'switch')
    const relevant = current.filter(row => row.query_path === role)
    const focused = kind => relevant.some(row => row.target === kind)
    const changed = !replay && !pinned && readings.some(item => item.roles.includes(role) && item.status === 'changed')
    const warning = wires.some(w => w.stale || w.strength === 'candidate')
    const port = end => h('span', { className: 'vs-end', 'data-lit': focused(end.kind) }, end.port)
    const names = switches.map(n => n.device).join('、')
    return btn(h, { key: role, className: 'vs-line', 'data-role': role, 'data-focus': !!relevant.length,
      'data-alert': changed || relevant.some(problem), 'data-pending': warning, 'aria-expanded': expanded === role,
      onClick: () => expand(detail === path ? '' : role),
      title: [labels[role] + '路径', ...nodes.map(n => n.device + ' · ' + n.port), '查看接线依据'].join(' ｜ ') },
      port(nodes[0]), h('i', null),
      h('b', null, labels[role], switches.length ? ' · ' : ' · 直连',
        switches.length > 0 && deskIcon(h, 'server', 13), switches.length > 0 && h('span', null, switches.length > 1 ? switches.length + ' 台交换机' : names),
        (changed || warning) && h('small', null, changed ? '有变化' : '待核对')),
      h('i', null), port(nodes.at(-1)))
  }
  const liveMode = watching ? (pending.some(r => r.query_path) ? '查询端口' : '执行中') : '等待上报'
  const mode = stale ? '上次同步' : replay ? '回放' : pinned ? '已固定' : trace.running ? liveMode : '执行记录'
  const hasWiring = paths.length > 0
  return h('section', { className: 'vs-scene', 'aria-label': '核验拓扑', 'data-live': watching && !stale },
    h('header', null, deskIcon(h, 'topology', 16), h('strong', null, env?.name || '执行设备'),
      scene.revision != null && h('small', null, '快照 v' + scene.revision),
      h('span', { className: 'vs-mode' }, mode),
      onEnvironment && env?.id && btn(h, { className: 'vs-open', onClick: () => onEnvironment(env.id),
        title: '在环境管理中查看当前配置' }, '环境管理', deskIcon(h, 'next', 13))),
    h('div', { className: 'vs-diagram', 'data-single': !(devices.array && devices.host) }, device(devices.host ? 'host' : 'array'),
      h('div', { className: 'vs-paths' }, hasWiring ? paths.map(pathRow) :
        h('small', null, scene.revision != null ? '任务未选择接线' : '未记录物理接线')),
      devices.host && device('array')),
    detail && h(WireEvidence, { React, path: detail, readings, jump }))
}

// Results belong to the verification. A failed command may be an intentional
// rejection, and a successful exit does not establish a business outcome.
export function VerificationFacts({ React, trace, records, jump, row }) {
  const h = React.createElement
  const [pick, choose] = React.useState(null)
  const facts = trace.scene?.facts || []
  const id = row?.command_id
  const identity = fact => JSON.stringify([fact.label, fact.key, fact.value, fact.ids])
  const [more, showMore] = React.useState(false)
  const fact = facts.find(f => identity(f) === pick) || row?.assessment || (id && facts.find(f => f.ids.includes(id))) ||
    facts.find(problem) || facts.find(f => f.label === '业务' || f.label === '判定') || facts.at(-1)
  if (!fact) return null
  const valid = new Set(records.map(r => r.command_id).filter(Boolean))
  const ids = fact.ids.includes(id) ? [id, ...fact.ids.filter(other => other !== id)] : fact.ids
  return h('section', { className: 'vs-facts', 'aria-label': '核验证据' },
    h('div', { className: 'vs-verdicts' }, facts.map((item, i) =>
      btn(h, { key: i, 'aria-pressed': item === fact, 'data-state': item.state, title: item.key || item.label,
        onClick: () => { choose(identity(item)); showMore(false) } }, item.label, h('b', null, item.value)))),
    h('div', { className: 'vs-observed' },
      fact.key && h('b', null, fact.key),
      fact.expected && h('div', null, '预期　', fact.expected),
      fact.detail && h('div', null, '记录　', fact.detail),
      ids.length > 0 && h('div', { className: 'vs-refs' }, '关联回执', ids.slice(0, more ? undefined : 4).map(id =>
        btn(h, { key: id, disabled: !valid.has(id), onClick: () => jump(id) }, id)),
        ids.length > 4 && btn(h, { onClick: () => showMore(!more) }, more ? '收起' : '全部 ' + ids.length + ' 条'))))
}

export const sceneStyle = `

  .ed-shell .ed-main .vs-scene {
    --vs-key:#0b7064; --vs-dim:#5b706e; --vs-rule:#b6c9c5; color:#193431;
    margin:15px 0 9px; border:1px solid #dce6e2; border-radius:13px; overflow:hidden;
    background:radial-gradient(#d6e4df80 .8px,transparent .9px) center / 14px 14px, linear-gradient(165deg,#fff,#f6faf8);
    container:vs / inline-size
  }
  .ed-shell .ed-main .vs-scene header { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 16px 0; background:none; border:none; font-size:13px; color:#355651 }
  .ed-shell .ed-main .vs-scene strong { font-weight:620; max-width:46%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .ed-shell .ed-main .vs-scene :is(small,.vs-mode) { font-size:12px; color:var(--vs-dim) }
  .ed-shell .ed-main .vs-scene .vs-mode { padding-left:9px; border-left:1px solid #d1dfda }
  .ed-shell .ed-main .vs-scene .vs-open { color:var(--vs-key); margin-left:auto; font-size:12px; gap:2px; padding:3px }
  .ed-main .vs-diagram { display:grid; grid-template-columns:minmax(0,19fr) minmax(0,62fr) minmax(0,19fr); align-items:center; padding:5px 18px 13px; gap:8px }
  .ed-main .vs-diagram[data-single=true] { grid-template-columns:minmax(115px,22%) 1fr }
  .ed-shell .ed-main .vs-node {
    display:grid; height:100%; grid-template-rows:40px 20px auto; align-content:center; justify-content:stretch;
    justify-items:center; line-height:1.3; padding:5px; gap:2px; text-align:center; border-radius:10px; position:relative;
    border:1px solid transparent; width:100%; min-height:90px; font-size:13px
  }
  .ed-shell .ed-main .vs-node:disabled { cursor:default; opacity:1 }
  .ed-shell .ed-main .vs-node .mt-device-image { width:min(122px,95%); height:37px; display:block; max-width:100%; object-fit:contain; filter:drop-shadow(0 4px 3px #112d2a21) }
  .ed-shell .ed-main .vs-node b { display:block; font-weight:610; max-width:100%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .ed-shell .ed-main .vs-node[data-state=running],.ed-shell .ed-main .vs-node[data-state=done] { border-color:#99c9ba; background:#e5f5ee }
  .ed-shell .ed-main .vs-node[data-state=failed] { border-color:#e6afa6; background:#fff2ed }
  .ed-shell .ed-main .vs-node[data-state=failed] small { color:var(--ed-bad) }
  .ed-shell .ed-main .vs-node[data-state=running] small { color:var(--vs-key); font-weight:600 }
  .ed-main .vs-node[data-state=running] small:before { content:""; width:6px; height:6px; border-radius:50%; display:inline-block; vertical-align:2px; margin-right:6px; background:currentColor }
  .ed-main .vs-paths { display:grid; gap:4px; text-align:center; min-width:0 }
  .ed-shell .ed-main .vs-line {
    display:grid; grid-template-columns:minmax(0,1fr) minmax(12px, .65fr) auto minmax(12px, .65fr) minmax(0,1fr);
    padding:6px 4px; gap:6px; align-items:center; color:#526d67; font-size:12px; min-height:38px
  }
  .ed-shell .ed-main .vs-line i { display:block; position:relative; border-top:1.5px solid var(--vs-rule) }
  .ed-shell .ed-main .vs-line i:after { content:""; position:absolute; background:var(--vs-rule); left:0; top:-3.5px; width:6px; height:6px; border-radius:50% }
  .ed-shell .ed-main .vs-line i:last-of-type:after { left:auto; right:0 }
  .ed-shell .ed-main .vs-line[data-role=control] i { border-top-style:dashed }
  .ed-shell .ed-main .vs-line b { display:flex; gap:4px; align-items:center; font-weight:580; justify-content:center; min-width:72px; max-width:30cqw }
  .ed-shell .ed-main .vs-line span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .ed-shell .ed-main .vs-line .vs-end { font:12px/1.6 var(--ed-mono); text-align:left }
  .ed-shell .ed-main .vs-line .vs-end:last-child { text-align:right }
  .ed-shell .ed-main .vs-line[aria-expanded=true] { outline:1px solid #b8d8cf; background:#f2f8f4 }
  .ed-shell .ed-main .vs-line[data-focus=true] { color:#006658; --vs-rule:#55a391; background:#e6f5ee }
  .ed-shell .ed-main .vs-line .vs-end[data-lit=true] { font-weight:680; text-decoration:underline; text-underline-offset:3px }
  .ed-shell .ed-main .vs-line[data-pending=true] small { color:#956022 }
  .ed-shell .ed-main .vs-line[data-alert=true] { color:var(--ed-bad); --vs-rule:#bd4a3b; background:#fff1ed }
  .ed-shell .ed-main .vs-details { border-top:1px solid var(--vd-line); padding:10px 18px; background:#fff; display:grid; gap:4px; font-size:12px }
  .ed-shell .ed-main .vs-details>div { display:flex; gap:6px 16px; flex-wrap:wrap; align-items:center; overflow-wrap:anywhere }
  .ed-shell .ed-main .vs-details b { font-weight:550 }
  .ed-shell .ed-main .vs-details span { color:var(--vs-dim) }
  .ed-shell .ed-main .vs-details button { color:var(--vs-key); text-decoration:underline; text-underline-offset:3px; padding:4px }
  .ed-shell .ed-main .vs-details [data-changed=true] { color:var(--ed-bad) }
  .ed-shell .ed-main .vs-facts { border:1px solid var(--vd-line); border-radius:12px; padding:11px 16px; margin:0 0 14px; font-size:13px; background:white; overflow-wrap:anywhere }
  .ed-main .vs-verdicts,.ed-main .vs-refs { display:flex; gap:6px; align-items:center; overflow:auto; padding:2px 0 }
  .ed-shell .ed-main .vs-verdicts button { color:#546966; padding:6px 10px; flex:none; white-space:nowrap }
  .ed-shell .ed-main .vs-verdicts button[aria-pressed=true] { background:#eef5f1 }
  .ed-shell .ed-main .vs-verdicts b { color:var(--ed-green); font-weight:630 }
  .ed-shell .ed-main .vs-verdicts [data-state=info] b { color:#956022 }
  .ed-shell .ed-main .vs-verdicts :is([data-state=failed],[data-state=issue]) b { color:var(--ed-bad) }
  .ed-main .vs-observed { padding:9px 5px 0; display:grid; gap:5px; color:#415d56 }
  .ed-main .vs-observed b { font-weight:590 }
  .ed-main .vs-refs { font-size:12px; flex-wrap:wrap; gap:4px }
  .ed-shell .ed-main .vs-refs button { padding:2px 6px; font-family:var(--ed-mono); background:#eff4f1; color:var(--ed-green) }
  .ed-shell .ed-main .vs-refs button:hover { background:#d8ece3 }
  .ed-shell .ed-main .vs-step { display:grid; gap:3px; margin:0 20px 8px; padding-top:10px; color:#c5d5d0; border-top:1px solid #ffffff21; font-size:12px }
  .ed-shell .ed-main .vs-step b { font-weight:600 }
  .ed-shell .ed-main .vs-live .ed-subhead { margin:11px 0 6px }
  .ed-shell .ed-main .vr-replay .ed-output { min-height:166px; margin-top:10px }
  .ed-shell .ed-main .vr-replay .vr-transport { margin-top:10px }
  .ed-shell .ed-main .vr-replay .vr-tools { margin:12px 0 0 }
  .ed-shell .ed-main:has(.vr-workspace) .ed-inner { padding-block:18px 26px }
  .ed-shell .ed-main:has(.vr-workspace) .ed-heading { margin-bottom:10px }
  .ed-shell .ed-main:has(.vr-workspace) .ed-tasks { --ed-h:76px }
  .ed-shell .ed-main:has(.vr-workspace) .vr-bar { margin-top:7px }
  .ed-shell .ed-main .vs-line { grid-template-columns:auto minmax(12px,1fr) auto minmax(12px,1fr) auto }
  .ed-shell .ed-main .vs-line .vs-end { max-width:16cqw }
  .ed-shell .ed-main .vs-line .vs-end:first-child { min-width:52px }
  .ed-shell .ed-main .vs-line .vs-end:last-child { min-width:75px }
  .ed-shell .ed-main .vs-line b { min-width:min(115px,23cqw) }
  .ed-shell .ed-main .vr-content .vt-flow .vt-plot { max-height:184px }
  .ed-shell .ed-main .vr-content .vs-live .vt-flow .vt-track { height:21px }
  .ed-shell .ed-main .vr-content .vs-live .vt-flow .vt-bar { max-height:16px; line-height:16px }
  .ed-shell .ed-main .vs-verdicts { padding-block:0 }
  .ed-shell .ed-main button.vs-more { color:var(--ed-green); font-size:12px; grid-column:1 / -1; padding-block:3px }
  .ed-shell .ed-main .vr-archive .vr-tools { margin:10px 0 }
  .ed-shell .ed-main .vs-observed { padding-top:4px }
  .ed-shell .ed-main .vs-observed > b { font-size:12px; color:#6e817e }
  @container ed (min-width:920px) {
    .ed-shell .ed-main .vr-content :is(.vs-live,.vr-replay):has(.vs-scene) {
      display:grid; grid-template-columns:minmax(0,1.72fr) minmax(318px,1fr);
      align-items:start; gap:11px 18px; padding-top:15px
    }
    .ed-shell .ed-main .vs-live:has(.vs-scene) :is(.ed-inspect,.ed-grid) { display:contents }
    .ed-shell .ed-main :is(.vs-live,.vr-replay):has(.vs-scene) .vs-scene { grid-area:1 / 1; margin:0 }
    .ed-shell .ed-main :is(.vs-live,.vr-replay):has(.vs-scene) .vt-flow { grid-area:2 / 1; margin:0; align-self:stretch }
    .ed-shell .ed-main :is(.vs-live,.vr-replay):has(.vs-scene) :is(.ed-subhead,.vr-tools) {
      grid-area:1 / 2; margin:0; min-height:28px; flex-wrap:nowrap; gap:7px; align-self:start
    }
    .ed-shell .ed-main :is(.vs-live,.vr-replay):has(.vs-scene) .ed-output {
      grid-area:1 / 2 / 3 / 3; align-self:stretch; margin:39px 0 0; min-height:210px
    }
    .ed-shell .ed-main :is(.vs-live,.vr-replay):has(.vs-scene) :is(.ed-stages,.vr-transport) { grid-area:3 / 1 / 4 / 3; margin:2px 0 }
    .ed-shell .ed-main .vs-live:has(.vs-scene) .ed-stages { grid-template-columns:repeat(5,minmax(0,1fr)); gap:6px; padding:8px 0 0; border-top:1px solid var(--vd-line) }
    .ed-shell .ed-main .vs-live:has(.vs-scene) button.ed-stage { padding-inline:8px; gap:7px; font-size:13px; height:38px }
    .ed-shell .ed-main .vs-live:has(.vs-scene) button.ed-stage:after { display:none }
    .ed-shell .ed-main :is(.vs-live,.vr-replay) .ed-body { padding-block:12px }
    .ed-shell .ed-main :is(.vs-live,.vr-replay) .ed-action { gap:5px }
    .ed-shell .ed-main :is(.vs-live,.vr-replay) .ed-foot { padding-bottom:12px }
    .ed-shell .ed-main .vs-live:has(.vs-scene):not(:has(.vt-flow)) .vs-scene { grid-row:1 / 3; align-self:stretch; display:grid; align-content:center }
  }
  .ed-shell .ed-main .ed-actions button.vs-replay-at { color:var(--ed-green); font-size:12px; white-space:nowrap }
  @media (max-height:795px) {
    @container ed (min-width:920px) {
      .ed-shell .ed-main .ed-inner:has(.vr-workspace):has(.ed-tasks):not(:has(>.ed-warn)) {
        position:relative; padding-top:12px; padding-bottom:10px
      }
      .ed-shell .ed-main .ed-inner:has(.vr-workspace):has(.ed-tasks):not(:has(>.ed-warn)) .ed-heading {
        position:absolute; top:84px; right:clamp(22px,4.5cqw,60px); height:45px; z-index:1; gap:7px
      }
      .ed-shell .ed-main .ed-inner:has(.vr-workspace):has(.ed-tasks):not(:has(>.ed-warn)) .ed-heading h2 {
        position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden
      }
      .ed-shell .ed-main .ed-inner:has(.vr-workspace) .ed-tasks { --ed-h:66px }
      .ed-shell .ed-main .ed-inner:has(.ed-tasks):not(:has(>.ed-warn)) .vr-bar { padding-right:154px; margin-top:4px }
      .ed-shell .ed-main .vr-bar .vr-tabs button { height:44px }
      .ed-shell .ed-main .vr-content :is(.vs-live,.vr-replay):has(.vs-scene) { padding-top:12px }
    }
  }
  @media (prefers-reduced-motion:no-preference) {
    .ed-main .vs-node, .ed-main .vs-line { transition:background .22s,border-color .22s,color .18s }
    .ed-main .vs-scene[data-live=true] .vs-node[data-state=running] small:before { animation:vs-reading 1.5s ease-out infinite }
    @keyframes vs-reading { 0% { box-shadow:0 0 0 0 #0c827945 } 100% { box-shadow:0 0 0 6px #0c827900 } }
  }
  @container vs (max-width:680px) {
    .ed-main .vs-diagram { padding:4px 8px 9px; gap:3px; grid-template-columns:minmax(0,18fr) minmax(0,64fr) minmax(0,18fr) }
    .ed-shell .ed-main .vs-line { grid-template-columns:auto minmax(10px,1fr) auto minmax(10px,1fr) auto; gap:4px }
    .ed-shell .ed-main .vs-line b { min-width:min(105px,23cqw) }
    .ed-shell .ed-main .vs-line .vs-end:first-child { min-width:44px }
    .ed-shell .ed-main .vs-line .vs-end:last-child { min-width:66px }
    .ed-shell .ed-main .vs-line .vs-end { font-size:11px }
  }
  @container vs (max-width:545px) {
    .ed-main .vs-diagram { grid-template-columns:1fr 1fr }
    .ed-main .vs-paths { grid-column:1 / -1; grid-row:2 }
    .ed-shell .ed-main .vs-node { min-height:68px; grid-template-rows:28px 18px auto }
    .ed-shell .ed-main .vs-node .mt-device-image { height:26px }
    .ed-shell .ed-main .vs-line { padding:4px; min-height:28px; grid-template-columns:minmax(0,.85fr) 8px auto 8px minmax(0,1.15fr) }
    .ed-shell .ed-main .vs-scene header { padding:8px 10px 0; gap:5px }
    .ed-shell .ed-main .vs-scene .vs-mode { display:none }
    .ed-shell .ed-main .vs-line b { max-width:36cqw }
  }

`
