import { verificationDeviceArt } from './verification-device-art.js'
import { deskIcon } from './verification-workspace-ui.js'
import { deviceSlots } from './manual-slots.js'
import { doradoModels, doradoProfile } from './dorado-catalog.js'
import { createDoradoEditor, displayPortLink, doradoEditorCss, fitDorado } from './dorado-editor.js'
import { createDoradoDiscovery, discoveryCss, scanSummary } from './dorado-discovery-view.js'

const kinds = { host: '主机', array: '阵列', switch: '交换机' }
const hostModels = { '2288H': 'FusionServer Pro', TaiShan: 'TaiShan', DP: 'DP' }
const linkLabels = { unknown: '未知', up: 'Link Up', down: 'Link Down' }
const templates = {
  host: { model: '2288H', prefix: 'eth', start: '0' },
  array: { model: 'OceanStor', prefix: 'A.IOM0.P', start: '0' },
  switch: { model: '', prefix: '', start: '01' },
}

export function manualDeviceImage(h, device) {
  const className = 'mt-device-image'
  const image = device.kind === 'array' ? verificationDeviceArt.OceanStor
    : device.kind === 'host' && Object.hasOwn(hostModels, device.model) ? verificationDeviceArt[device.model] : null
  if (image) return h('img', { className, src: image.src, alt: image.model + ' 系列示意图', draggable: false })
  // Unidentified hardware uses an illustration, never a guessed vendor model.
  return h('svg', { className, role: 'img', 'aria-label': kinds[device.kind] + '示意图', viewBox: '0 0 200 54' },
    h('path', { fill: '#b6c0c6', d: 'M5 18 35 4h159l-12 14Z' }),
    h('path', { fill: '#cdd6db', d: 'M8 17 35 4h159l-7 7Z' }),
    h('path', { fill: '#697682', d: 'M182 18 194 4v29l-12 13Z' }),
    h('rect', { x: 5, y: 18, width: 177, height: 28, rx: 1.6, fill: '#2d3940' }),
    h('path', { stroke: '#8997a2', d: 'M7 19h174M7 44h173' }),
    h('path', { stroke: '#414d54', strokeWidth: 10, d: 'M6 25h175' }),
    Array.from({ length: 14 }, (_, i) => h('path', { key: i, transform: 'translate(' + (19 + i * 10 + 3 * Math.floor(i / 4)) + ' 23)',
      fill: '#12191d', stroke: '#8997a2', d: 'M0 0h8v8H0zm0 10h8v8H0zM1 6h6m-6 10h6' })),
    h('path', { stroke: '#b7c4ca', strokeWidth: 2, d: 'M9 24h5m-5 4h5m159 9h5' }))
}

const id = () => globalThis.crypto.randomUUID()
const keyOf = name => name.trim().toLowerCase()
const series = (prefix, start, count) => Array.from({ length: count }, (_, index) => ({
  id: id(), link: 'unknown', name: prefix + String(Number(start) + index).padStart(start.length, '0'),
}))

function newDevice(kind, manual = false) {
  if (kind === 'array' && !manual) return { id: id(), name: '', kind, model: '', address: '', ports: [], slots: [] }
  const { model, prefix, start } = templates[kind]
  const device = { id: id(), name: '', kind, model, address: '', ports: series(prefix, start, 4) }
  return { ...device, slots: deviceSlots(device) }
}

function nextSlotName(device) {
  const prefix = { array: 'A.IOM', host: 'NIC', switch: 'Slot' }[device.kind]
  const used = new Set(device.slots.map(slot => keyOf(slot.name)))
  let i = 0
  while (used.has(keyOf(prefix + i))) i++
  return prefix + i
}

function validate(device, devices) {
  if (!device.name) return '请填写设备名称'
  if (devices.some(item => item.id !== device.id && keyOf(item.name) === keyOf(device.name))) return '设备名称已存在，请换一个名称'
  if (/[\s/\\@?#]/.test(device.address)) return '管理地址只填写 IP 或主机名，请去掉账号、路径和空格'
  if (!device.ports.length && !doradoProfile(device)) return device.kind === 'array' ? '请选择阵列机型或添加端口' : '请至少保留一个端口'
  const names = new Set()
  for (const [index, port] of device.ports.entries()) {
    if (!port.name) return '请填写第 ' + (index + 1) + ' 个端口的名称'
    if (port.name.length > 96) return '端口名称不能超过 96 个字符'
    if (names.has(keyOf(port.name))) return '端口名称重复，请检查 ' + port.name
    names.add(keyOf(port.name))
  }
  return ''
}

function nextRange(device, bank, slot) {
  const last = bank.at(-1)?.name.trim()
  const number = last?.match(/(\d+)$/)
  if (!number || number[1].length > 6) {
    const { prefix, start } = slot ? { prefix: slot.name + '.P', start: '0' } : templates[device.kind]
    const used = new Set(device.ports.map(port => keyOf(port.name)))
    let next = Number(start)
    while (used.has(keyOf(prefix + String(next).padStart(start.length, '0')))) next++
    return { prefix, start: String(next).padStart(start.length, '0'), count: '4' }
  }
  const start = String(Number(number[1]) + 1).padStart(number[1].length, '0')
  return { prefix: last.slice(0, number.index), start, count: '4' }
}

const css = doradoEditorCss + discoveryCss + `
  .mt-devices { flex:1; min-height:0; overflow:auto; color:#1c3433; background:#f5f7f6; container-type:inline-size; }
  .mt-devices * { box-sizing:border-box; }
  .mt-devices .md-page { max-width:1360px; margin:auto; padding:clamp(14px,2.5cqw,32px); }
  .mt-devices .md-row { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .mt-devices .md-between { justify-content:space-between; }
  .mt-devices .md-heading { margin-bottom:18px; }
  .mt-devices .md-heading h3 { letter-spacing:-.3px; font-size:20px; color:#192f2f; }
  .mt-devices :is(h3,h4) { margin:0; font-size:15px; font-weight:600; line-height:1.5; }
  .mt-devices .md-muted { color:#607370; font-size:12px; line-height:1.6; font-weight:400; }
  .mt-devices .md-card { min-width:0; border-radius:14px; border:1px solid #dce4e0; background:#fff; box-shadow:0 3px 12px #17393406; padding:20px; }
  .mt-devices .md-btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; font:inherit; font-size:13px; font-weight:500; min-height:34px; padding:6px 12px; border:1px solid #d6e0dc; background:#fff; border-radius:8px; color:#264641; white-space:nowrap; cursor:pointer; }
  .mt-devices .md-btn.md-light { border-color:transparent; color:#526b66; padding-inline:6px; }
  .mt-devices .md-btn.md-use { background:#edf6f2; color:#195f52; border-color:#d3e9df; }
  .mt-devices .md-btn.md-danger { color:#ab3e34; }
  .mt-devices .md-btn.md-primary { background:#1c3936; border-color:#1c3936; color:#fff; padding-inline:16px; }
  .mt-devices .md-btn:enabled:hover { border-color:#86ada3; background:#eff8f4; color:#145e55; }
  .mt-devices .md-btn.md-primary:enabled:hover { color:#fff; background:#15544d; }
  .mt-devices .md-btn.md-danger:enabled:hover { border-color:#e6b8b3; background:#fdf0ef; color:#962e24; }
  .mt-devices :is(button,input,select):disabled { opacity:.5; cursor:default; }
  .mt-devices .md-alert { color:#a33126; padding:8px 12px; border-radius:7px; background:#fff0ee; font-size:13px; overflow-wrap:anywhere; margin-bottom:10px; }
  .mt-devices .md-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,265px),1fr)); gap:16px; }
  .mt-devices .md-item { display:flex; flex-direction:column; gap:14px; padding:17px; }
  .mt-devices .md-tag { color:#226458; background:#edf6f2; border-radius:5px; padding:3px 8px; font-size:12px; }
  .mt-devices .md-item h4 { font-size:17px; overflow-wrap:anywhere; }
  .mt-devices .md-item .md-muted { overflow-wrap:anywhere; min-height:1.6em; }
  .mt-devices .mt-device-image { width:100%; object-fit:contain; max-width:225px; height:74px; display:block; margin:0 auto; }
  .mt-devices .md-status { display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:12px; color:#435d58; }
  .mt-devices .md-led { display:inline-block; width:8px; height:8px; border-radius:50%; border:1px solid #80928c; flex:none; }
  .mt-devices .md-led[data-link=up] { background:#208354; border-color:#208354; box-shadow:0 0 0 3px #e1f3e8; }
  .mt-devices .md-led[data-link=down] { background:#72837e; border-color:#72837e; height:2px; border-radius:1px; }
  .mt-devices .md-footer { margin-top:auto; padding-top:12px; border-top:1px solid #e5ece9; gap:4px; }
  .mt-devices .md-footer .md-row { gap:4px; }
  .mt-devices .md-empty { text-align:center; margin:clamp(22px,11cqw,130px) auto; max-width:650px; }
  .mt-devices .md-empty h3 { font-size:22px; margin-bottom:6px; }
  .mt-devices .md-gallery { display:flex; align-items:center; gap:4%; margin-bottom:32px; }
  .mt-devices .md-gallery .mt-device-image { width:30%; }
  .mt-devices .md-empty button { margin-top:22px; }
  .mt-devices .md-columns { display:grid; grid-template-columns:minmax(225px, .85fr) minmax(330px, 1.45fr); align-items:start; gap:16px; }
  .mt-devices .md-column { display:grid; gap:13px; }
  .mt-devices .md-field { display:grid; min-width:0; gap:6px; font-weight:500; font-size:13px; }
  .mt-devices .md-card input:not([type=checkbox]),.mt-devices .md-card select { display:block; min-width:0; min-height:35px; width:100%; font-size:13px; font-weight:400; font-family:inherit; padding:6px 9px; background:#fff; border:1px solid #d7e1dd; border-radius:7px; color:#1f3532; }
  .mt-devices .md-card :is(input,select):focus-visible { border-color:#247d70; outline:2px solid #e3f3ef; }
  .mt-devices .md-ports { max-height:314px; overflow:auto; padding:3px; margin:-3px; display:grid; gap:9px; }
  .mt-devices .md-port { display:grid; gap:10px; align-items:center; grid-template-columns:minmax(0,1fr) 8px 115px 32px; }
  .mt-devices .md-range { display:grid; align-items:end; grid-template-columns:minmax(70px,1fr) 75px 65px auto; gap:8px; padding:12px; border-radius:9px; background:#f0f6f3; }
  .mt-devices .md-stage { padding:6px 0; }
  .mt-devices .md-stage .mt-device-image { height:63px; }
  .mt-devices .md-slots { display:flex; flex-wrap:wrap; gap:6px; max-height:132px; overflow:auto; padding:3px; margin:-3px; }
  .mt-devices .md-slots .md-row { gap:0; border:1px solid #dce4e0; border-radius:8px; max-width:100%; }
  .mt-devices .md-slots .md-row:has([aria-pressed=true]) { background:#edf6f2; border-color:#237565; }
  .mt-devices .md-slots .md-btn { min-height:30px; padding:4px 8px; background:transparent; border:0; gap:6px; font-size:12px; white-space:normal; overflow-wrap:anywhere; }
  .mt-devices .md-slots .md-btn[aria-pressed=true] { color:#145c50; font-weight:600; }
  .mt-devices .md-slots .md-btn+.md-btn { color:#23685c; border-left:1px solid #dce4e0; border-radius:0 7px 7px 0; }
  .mt-devices .md-slot-config { display:flex; align-items:center; gap:8px; }
  .mt-devices .md-slot-config input { flex:1; }
  .mt-devices .md-slot-form { display:flex; align-items:end; flex-wrap:wrap; gap:8px; padding:12px; border-radius:9px; background:#f0f6f3; }
  .mt-devices .md-slot-form .md-field { flex:1 1 105px; }
  .mt-devices .md-slot-form .md-field:last-of-type:not(:only-of-type) { flex:0 1 74px; }
  .mt-devices .md-tools { display:flex; align-items:center; flex-wrap:wrap; gap:5px; }
  .mt-devices .md-tools .md-btn { padding-inline:8px; }
  .mt-devices .md-form-bottom { position:sticky; bottom:0; display:flex; flex-wrap:wrap; align-items:center; gap:12px; justify-content:flex-end; padding-block:16px; background:#f5f7f6; }
  .mt-devices .md-form-bottom .md-alert { margin:0 auto 0 0; flex:1 1 220px; }
  @container(max-width:900px) {
    .mt-devices .md-grid { grid-template-columns:repeat(auto-fill,minmax(min(100%,231px),1fr)); gap:12px; }
    .mt-devices .md-item { padding:14px; }
    .mt-devices .md-footer .md-btn { padding-inline:7px; }
  }
  @container(max-width:670px) {
    .mt-devices .md-columns { grid-template-columns:minmax(0,1fr); }
    .mt-devices .md-card { padding:14px; }
    .mt-devices .md-range { grid-template-columns:minmax(80px,1fr) 72px 72px; }
    .mt-devices .md-port { gap:6px; grid-template-columns:minmax(0,1fr) 8px 95px 28px; }
  }
`

export function createManualDevices(React, request) {
  const h = React.createElement
  const DoradoEditor = createDoradoEditor(React)
  const Discovery = request && createDoradoDiscovery(React, request)
  const button = (label, onClick, cls = '', attrs = {}) =>
    h('button', { type: 'button', className: 'md-btn ' + cls, onClick, ...attrs }, label)
  const iconLabel = (icon, text) => h(React.Fragment, null, deskIcon(h, icon, 15), text)
  const field = (label, child) => h('label', { className: 'md-field' }, label, child)
  const options = map => Object.entries(map).map(([value, label]) => h('option', { key: value, value }, label))
  const status = link => h('span', { className: 'md-led', 'data-link': link, 'aria-hidden': true })
  const title = device => device.kind === 'host' && Object.hasOwn(hostModels, device.model) ? hostModels[device.model] : device.model

  return function ManualDevices({ devices = [], networks = [], onSave, busy, initialKind, onBuild, onDirtyChange, addRequest,
    active = true, onDirect, onRefresh }) {
    const [draft, setDraft] = React.useState(() => initialKind ? newDevice(initialKind) : null)
    const [confirm, setConfirm] = React.useState(null)
    const [customCard, setCustomCard] = React.useState(null)
    const [range, setRange] = React.useState(null)
    const [selectedSlot, selectSlot] = React.useState(null)
    const [slotForm, setSlotForm] = React.useState(null)
    const [error, setError] = React.useState('')
    const [pending, setPending] = React.useState(false)
    const [collecting, setCollecting] = React.useState(false)
    const saving = React.useRef(false)
    const page = React.useRef(null)
    const ports = React.useRef(null)
    const revealEnd = React.useRef(false)
    const sent = React.useRef(null)
    const locked = pending || busy || collecting
    const existing = draft && devices.find(d => d.id === draft.id)
    const profile = doradoProfile(draft)
    const choosing = draft?.kind === 'array' && !draft.ports.length && !draft.slots.length && !draft.model
    const slots = draft?.slots || []
    const slot = selectedSlot === null ? slots[0] : slots.find(s => s.name === selectedSlot)
    const grouped = new Set(slot ? slot.portIds : slots.flatMap(s => s.portIds))
    const bank = draft?.ports.filter(p => grouped.has(p.id) === !!slot) || []
    const occupied = slots.filter(s => s.observed || s.portIds.length).length
    const editing = !!draft
    const uses = device => networks.filter(network => network.deviceIds.includes(device.id))
    const reserved = new Set()
    if (existing) for (const network of uses(existing)) {
      for (const { a, b } of network.links) {
        if (a.deviceId === existing.id) reserved.add(a.portId)
        if (b.deviceId === existing.id) reserved.add(b.portId)
      }
    }

    function open(value) {
      setCustomCard(null)
      setDraft(value ? { ...value, slots: deviceSlots(value) } : null)
      selectSlot(null)
      setSlotForm(null)
      setConfirm(null)
      setRange(null)
      setError('')
      if (page.current) page.current.scrollTop = 0
    }

    React.useEffect(() => {
      if (addRequest && sent.current !== addRequest) {
        sent.current = addRequest
        if (!editing && !locked) open(newDevice(initialKind || 'host'))
      }
    }, [addRequest, editing, locked, initialKind])
    React.useEffect(() => { onDirtyChange?.(editing) }, [editing, onDirtyChange])
    React.useLayoutEffect(() => {
      if (revealEnd.current && ports.current) ports.current.scrollTop = ports.current.scrollHeight
      revealEnd.current = false
    }, [draft?.ports.length])

    async function persist(next) {
      if (locked || saving.current) return
      saving.current = true
      setPending(true)
      setError('')
      try {
        await onSave(next)
        open(null)
      } catch (e) {
        setError(e.message || '设备保存失败，请重试')
      } finally {
        saving.current = false
        setPending(false)
      }
    }

    function submit(e) {
      e.preventDefault()
      if (customCard) return setError('请先应用或取消自定义卡件')
      if (slotForm) return applySlot()
      const device = { ...draft, name: draft.name.trim(), model: draft.model.trim(), address: draft.address.trim(),
        ports: draft.ports.map(port => ({ ...port, name: port.name.trim() })) }
      const problem = validate(device, devices)
      if (problem) return setError(problem)
      const next = existing ? devices.map(d => d.id === device.id ? device : d) : [...devices, device]
      return persist(next)
    }

    function card(device) {
      const refs = uses(device)
      const up = device.ports.filter(p => displayPortLink(device, p) === 'up').length
      const marked = device.ports.some(p => displayPortLink(device, p) !== 'unknown')
      const inUse = refs.length > 0
      const inventory = deviceSlots(device)
      const cards = inventory.filter(s => s.observed || s.portIds.length).length
      return h('article', { key: device.id, className: 'md-item md-card', 'data-device-id': device.id, 'aria-label': device.name },
        h('div', { className: 'md-row md-between' },
          h('span', { className: 'md-tag' }, kinds[device.kind]),
          h('span', { className: 'md-muted', title: refs.map(n => n.name).join('、') }, inUse ? refs.length + ' 套组网' : '未组网')),
        manualDeviceImage(h, device),
        h('div', null, h('h4', null, device.name),
          h('div', { className: 'md-muted' }, [title(device), device.address].filter(Boolean).join(' · ')),
          device.discovery ? h('div', { className: 'md-muted' }, '上次采集 · ' + new Date(device.discovery.collectedAt).toLocaleString())
            : inventory.length > 0 && h('div', { className: 'md-muted' }, cards + ' 张卡 · ' + (inventory.length - cards) + ' 个空槽')),
        h('div', { className: 'md-status' },
          status(up ? 'up' : marked ? 'down' : 'unknown'),
          device.discovery ? scanSummary(device) : device.ports.length + ' 个端口 · ' + (marked ? '手动标记 ' + up + ' 个 Link Up' : 'Link 未知')),
        device.discovery && onRefresh && button('刷新卡件和端口', () => onRefresh([device]), 'md-use',
          { disabled: locked, 'aria-label': '刷新 ' + device.name + ' 卡件和端口' }),
        confirm === device.id
          ? h('div', { className: 'md-row md-between md-footer' },
            h('strong', null, '确认删除设备？'), h('div', { className: 'md-row' },
              button('取消', () => setConfirm(null), 'md-light', { disabled: locked }),
              button('确认删除', () => persist(devices.filter(d => d.id !== device.id)), 'md-danger',
                { disabled: locked || inUse, 'data-testid': 'mt-device-confirm' })))
          : h('div', { className: 'md-row md-between md-footer' },
            button('删除', () => { setConfirm(device.id); setError('') }, 'md-light', {
              disabled: locked || inUse, title: inUse ? '请先从组网中移除设备' : '删除设备', 'data-testid': 'mt-device-delete' }),
            h('div', { className: 'md-row' },
              button('编辑', () => open(device), '', { disabled: locked, 'data-testid': 'mt-device-edit' }),
              button('加入组网', () => onBuild(device.id), 'md-use', { disabled: locked || !device.ports.length,
                title: !device.ports.length ? '请先在设备中插入卡件' : undefined, 'data-testid': 'mt-device-use' }))))
    }

    function change(patch) { setDraft({ ...draft, ...patch }); setError('') }
    function changeKind(kind) {
      const reset = newDevice(kind)
      // Type changes must not silently replace ports entered by the user.
      const { prefix, start } = templates[draft.kind]
      const defaultSlots = draft.kind === 'array' ? slots.length === 1 && slots[0].name === 'A.IOM0' &&
        !slots[0].type && slots[0].portIds.length === 4 : !slots.length
      const pristine = choosing || (profile && !occupied && draft.ports.every(p => profile.onboardPorts.includes(p.name))) ||
        defaultSlots && draft.ports.length === 4 && draft.ports.every((port, i) =>
        port.link === 'unknown' && port.name === prefix + String(Number(start) + i).padStart(start.length, '0'))
      if (profile && occupied) return setError('切换设备类型前，请先拔出卡件。')
      setCustomCard(null)
      change({ kind, model: reset.model, discovery: undefined, ...(pristine ? { ports: reset.ports, slots: reset.slots } : {}) })
      if (pristine) selectSlot(null)
      setSlotForm(null)
      setRange(null)
    }

    function changeModel(value) {
      try {
        let next
        if (value === 'manual') {
          if (draft.discovery && slots.some(s => s.observed && (!s.portIds.length || s.type.length > 64))) {
            return setError('存在无端口或型号过长的采集卡件，请先处理这些槽位再转为自定义阵列。')
          }
          if (choosing || !draft.ports.length) {
            const manual = newDevice('array', true)
            next = { model: manual.model, slots: manual.slots, ports: manual.ports }
          } else {
            next = { model: 'OceanStor', slots, ports: draft.ports }
          }
        } else {
          next = fitDorado(draft, value, id)
        }
        if (draft.discovery && value === 'manual') {
          next.discovery = undefined
          next.slots = next.slots.map(({ observed, ...slot }) => slot)
          next.ports = next.ports.map(({ observed, ...port }) => observed ? { ...port, link: 'unknown' } : port)
        }
        if (reserved.size && [...reserved].some(pid => !next.ports.some(p => p.id === pid))) {
          return setError('目标机型缺少已接线的板载口，请先解除相关接线。')
        }
        change(next)
        setCustomCard(null)
        chooseSlot(null)
      } catch (e) { setError(e.message) }
    }

    function modelPicker(input) {
      if (draft.kind === 'host') return field('设备型号', h('select', {
        value: draft.model, 'aria-label': '设备型号', disabled: locked, onChange: e => change({ model: e.target.value }),
      }, !Object.hasOwn(hostModels, draft.model) && h('option', { value: draft.model }, draft.model || '未填写'), options(hostModels)))
      if (draft.kind === 'switch') return field('设备型号', input('设备型号', 'model', 128, '交换机型号（可选）'))
      return h(React.Fragment, null,
        field('阵列机型', h('select', { value: choosing ? '' : profile?.id ?? 'manual', 'aria-label': '阵列机型',
          disabled: locked || !!customCard || !!slotForm, onChange: e => changeModel(e.target.value) },
          choosing && h('option', { value: '', disabled: true }, '请选择阵列机型'),
          doradoModels.map(item => h('option', { key: item.id, value: item.id }, item.label)),
          h('option', { value: 'manual' }, '其他阵列（自定义）'))),
        !profile && !choosing && field('设备型号', input('设备型号', 'model', 128, '阵列型号')))
    }

    function append(next) {
      revealEnd.current = true
      change({ ports: [...draft.ports, ...next], slots: slots.map(s => s === slot
        ? { ...s, portIds: [...s.portIds, ...next.map(p => p.id)] } : s) })
      setRange(null)
    }
    function addOne() {
      const { prefix, start } = nextRange(draft, bank, slot)
      append(series(prefix, start, 1))
    }
    function addRange() {
      if (!/^\d{1,6}$/.test(range.start) || !/^\d{1,3}$/.test(range.count) || +range.count < 1 || +range.count > 256) {
        return setError('起始编号应为 1 到 6 位数字，每次可添加 1 到 256 个端口')
      }
      const next = series(range.prefix.trim(), range.start, Number(range.count))
      const names = new Set(draft.ports.map(port => keyOf(port.name)))
      const conflict = next.find(p => names.has(keyOf(p.name)))
      if (conflict) return setError('端口 ' + conflict.name + ' 已存在，请调整起始编号')
      append(next)
    }
    function chooseSlot(name) {
      selectSlot(name)
      setRange(null)
      setSlotForm(null)
      setError('')
      if (ports.current) ports.current.scrollTop = 0
    }
    function beginSlot(empty, target) {
      chooseSlot(target?.name ?? selectedSlot)
      setSlotForm({ name: target?.name || nextSlotName(draft), type: '', count: '4', empty, target })
    }
    function applySlot() {
      const { empty, target, count } = slotForm
      const name = slotForm.name.trim()
      if (!name) return setError('请填写槽位名称')
      if (slots.some(s => s !== target && keyOf(s.name) === keyOf(name))) return setError('同一设备不能重复添加槽位 ' + name)
      if (!empty && (!/^\d{1,3}$/.test(count) || +count < 1 || +count > 256)) return setError('请填写 1 到 256 之间的端口数')
      const next = empty ? [] : series(name + '.P', '0', Number(count))
      const names = new Set(draft.ports.map(p => keyOf(p.name)))
      const conflict = next.find(p => names.has(keyOf(p.name)))
      if (conflict) return setError('端口 ' + conflict.name + ' 已存在，请检查槽位或其他端口的名称')
      const item = { name, type: empty ? '' : slotForm.type.trim(), portIds: next.map(p => p.id) }
      change({ ports: [...draft.ports, ...next], slots: target ? slots.map(s => s === target ? item : s) : [...slots, item] })
      chooseSlot(name)
    }
    function removePorts(ids) {
      const remove = new Set(ids)
      if (ids.some(pid => reserved.has(pid))) return setError('请先解除端口接线')
      const ports = draft.ports.filter(p => !remove.has(p.id))
      change({ ports, slots: slots.map(s => {
        if (s !== slot) return s
        const portIds = s.portIds.filter(pid => !remove.has(pid))
        return { ...s, portIds, type: portIds.length ? s.type : '' }
      }) })
      setRange(null)
    }
    function slotEditor() {
      const input = (label, key, maxLength, attrs) => field(label, h('input', { value: slotForm[key], maxLength,
        'aria-label': label, disabled: locked, onChange: e => { setSlotForm({ ...slotForm, [key]: e.target.value }); setError('') }, ...attrs }))
      return h('div', { className: 'md-slot-form' },
        input('槽位名称', 'name', 48, { readOnly: !!slotForm.target, autoFocus: !slotForm.target }),
        !slotForm.empty && input('卡件型号', 'type', 64, { placeholder: '可选', autoFocus: !!slotForm.target }),
        !slotForm.empty && input('卡件端口数', 'count', 3, { inputMode: 'numeric' }),
        button(slotForm.empty ? '创建空槽' : '插入卡件', applySlot, 'md-use', { 'data-testid': 'mt-slot-apply', disabled: locked }),
        button('取消添加', () => chooseSlot(selectedSlot), 'md-light', { disabled: locked }))
    }
    function slotPicker() {
      const free = draft.ports.length - slots.reduce((n, s) => n + s.portIds.length, 0)
      return h('div', { className: 'md-slots', role: 'group', 'aria-label': '槽位' },
        slots.map(s => h('div', { key: s.name, className: 'md-row', 'data-slot': s.name },
          button(s.name + (s.portIds.length ? ' · ' + s.portIds.length + ' 口' : ' · 空槽'), () => chooseSlot(s.name), '',
            { disabled: locked, 'aria-pressed': slot === s, title: s.type || undefined, 'data-testid': 'mt-slot-select' }),
          !s.portIds.length && button('插卡', () => beginSlot(false, s), '', { disabled: locked, 'data-testid': 'mt-slot-fill' }))),
        h('div', { className: 'md-row' }, button('独立端口 · ' + free, () => chooseSlot(''), '',
          { disabled: locked, 'aria-pressed': !slot })))
    }
    function slotConfig() {
      const used = slot.portIds.some(pid => reserved.has(pid))
      const remove = () => {
        if (slot.portIds.length) return removePorts(slot.portIds)
        change({ slots: slots.filter(s => s !== slot) })
        chooseSlot(null)
      }
      return h('div', { className: 'md-slot-config' },
        slot.portIds.length
          ? h('input', { value: slot.type || '', maxLength: 64, 'aria-label': '已选卡件型号', placeholder: '卡件型号（可选）',
            disabled: locked, onChange: e => change({ slots: slots.map(s => s === slot ? { ...s, type: e.target.value } : s) }) })
          : h('span', { className: 'md-muted' }, '此槽位未插卡'),
        button(slot.portIds.length ? '拔出卡件' : '删除空槽', remove, 'md-light', { 'data-testid': 'mt-slot-remove',
          disabled: locked || used, title: used ? '卡件已接线，无法拔出' : undefined }))
    }
    function portRow(port, i) {
      const label = '端口 ' + (i + 1)
      const rename = patch => change({ ports: draft.ports.map(p => p.id === port.id ? { ...p, ...patch } : p) })
      const used = reserved.has(port.id)
      return h('div', { key: port.id, className: 'md-port' },
        h('input', { value: port.name, 'aria-label': label + ' 名称', maxLength: 96, disabled: locked || used,
          title: used ? '已接线，改名或移除前请先解除接线' : undefined, onChange: e => rename({ name: e.target.value }) }),
        status(port.link),
        h('select', { value: port.link, 'aria-label': label + ' Link', disabled: locked,
          onChange: e => rename({ link: e.target.value }) }, options(linkLabels)),
        button('−', () => removePorts([port.id]), 'md-light', {
          'aria-label': '移除' + label, title: used ? '已接线，无法移除' : '移除端口', disabled: locked || used || draft.ports.length === 1 }))
    }

    function portPanel() {
      const order = new Map(draft.ports.map((p, i) => [p.id, i]))
      const canAdd = !slot || slot.portIds.length > 0
      const rangeField = (label, key, maxLength) => field(label, h('input', { value: range[key], 'aria-label': label, maxLength, disabled: locked,
        inputMode: key === 'prefix' ? 'text' : 'numeric', onChange: e => { setRange({ ...range, [key]: e.target.value }); setError('') } }))
      return h('div', { className: 'md-card md-column' },
        h('div', { className: 'md-row md-between' }, h('h4', null, '卡件与端口'),
          h('span', { className: 'md-muted' }, (slots.length ? occupied + ' 张卡 · ' + (slots.length - occupied) + ' 个空槽 · ' : '') +
            draft.ports.length + ' 个端口 · 手动 Link')),
        slots.length > 0 && slotPicker(),
        slotForm ? slotEditor() : slot && slotConfig(),
        !slotForm && bank.length > 0 && h('div', { className: 'md-ports', ref: ports }, bank.map(p => portRow(p, order.get(p.id)))),
        !slotForm && bank.some(p => reserved.has(p.id)) && h('div', { className: 'md-muted' }, '已接线的端口仅可更新 Link 状态'),
        !slotForm && h('div', { className: 'md-tools' },
          button(iconLabel('add', '添加卡件'), () => beginSlot(false), 'md-use', { disabled: locked, 'data-testid': 'mt-slot-add' }),
          button('添加空槽', () => beginSlot(true), '', { disabled: locked, 'data-testid': 'mt-slot-empty' }),
          canAdd && button('添加端口', addOne, 'md-light', { disabled: locked }),
          canAdd && button(range ? '取消批量添加' : '批量添加', () => { setRange(range ? null : nextRange(draft, bank, slot)); setError('') },
            'md-light', { disabled: locked })),
        range && h('div', { className: 'md-range' }, rangeField('端口前缀', 'prefix', 86),
          rangeField('起始编号', 'start', 6), rangeField('数量', 'count', 3), button('添加', addRange, '', { disabled: locked })))
    }

    function form() {
      const input = (label, key, maxLength, placeholder) =>
        h('input', { value: draft[key], 'aria-label': label, disabled: locked, maxLength, placeholder, autoFocus: key === 'name',
          onChange: e => change({ [key]: e.target.value }) })
      return h('form', { onSubmit: submit },
        h('div', { className: 'md-heading md-row md-between' },
          h('h3', null, existing ? '编辑设备' : '添加设备')),
        h('div', { className: profile || choosing ? 'md-array-form' : 'md-columns' },
          h('div', { className: 'md-card md-column' + (profile || choosing ? ' md-array-fields' : '') },
            !profile && !choosing && h('div', { className: 'md-stage' }, manualDeviceImage(h, draft)),
            field('设备类型', h('select', { value: draft.kind, disabled: !!existing || locked || !!customCard, 'aria-label': '设备类型',
              onChange: e => changeKind(e.target.value) }, options(kinds))),
            field('设备名称', input('设备名称', 'name', 96, kinds[draft.kind] + '名称')),
            modelPicker(input),
            field('管理地址（可选）', input('管理地址', 'address', 255, 'IP 或主机名'))),
          profile && Discovery && h(Discovery, { key: draft.id + profile.id, device: draft, model: profile,
            locked: locked || !!customCard, change, setCollecting, active, goDirect: onDirect }),
          choosing ? h('div', { className: 'md-card md-empty' },
            manualDeviceImage(h, draft), h('h4', null, '选择机型后显示实际槽位'),
            h('span', { className: 'md-muted' }, '选择阵列直连配置自动采集，也可以手动装卡。')) :
            profile ? h(DoradoEditor, { key: profile.id, model: profile, draft, reserved, locked, change, makeId: id,
              custom: customCard, setCustom: setCustomCard, setError }) : portPanel()),
        h('div', { className: 'md-form-bottom' },
          error && h('div', { role: 'alert', className: 'md-alert' }, error),
          button('取消', () => open(null), '', { disabled: locked, 'data-testid': 'mt-device-cancel' }),
          h('button', { type: 'submit', className: 'md-btn md-primary', disabled: locked || !!slotForm || !!customCard || choosing, 'data-testid': 'mt-device-save' }, pending ? '保存中…' : '保存设备')))
    }

    const add = button(iconLabel('add', '添加设备'), () => open(newDevice('host')), 'md-primary', { disabled: locked, 'data-testid': 'mt-device-add' })
    return h('div', { className: 'mt-devices', ref: page },
      h('style', null, css),
      h('div', { className: 'md-page' }, draft ? form() : h(React.Fragment, null,
        error && h('div', { className: 'md-alert', role: 'alert' }, error),
        devices.length === 0
          ? h('div', { className: 'md-empty' },
            h('div', { className: 'md-gallery' }, ...['host', 'switch', 'array'].map(kind => manualDeviceImage(h, { kind, model: templates[kind].model }))),
            h('h3', null, '添加第一台设备'), h('div', { className: 'md-muted' }, '添加主机、阵列或交换机，再选择两台以上设备组网。'), add)
          : h(React.Fragment, null,
            h('div', { className: 'md-heading md-row md-between' },
              h('div', { className: 'md-row' }, h('h3', null, '设备库'), h('span', { className: 'md-muted' }, devices.length + ' 台')), add),
            h('div', { className: 'md-grid' }, devices.map(card))))))
  }
}
