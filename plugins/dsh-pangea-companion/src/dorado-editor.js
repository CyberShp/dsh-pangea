import { doradoCards, doradoDevice, doradoProfile, doradoSetCard } from './dorado-catalog.js'
import { doradoPanel, doradoPanelCss } from './dorado-panel.js'

// Upgrading old inventories is explicit. Keep names, IDs, and connections for
// matching bays, including custom cards. Never move a card to a different bay.
export function fitDorado(device, modelId, makeId) {
  const next = doradoDevice(modelId, makeId)
  const old = new Map(device.slots.map(s => [s.name, s]))
  const names = new Set(next.slots.map(s => s.name))
  const mismatch = device.slots.find(s => (s.observed || s.portIds.length) && !names.has(s.name))
  if (mismatch) throw new Error('目标机型没有 ' + mismatch.name + '，请先处理该槽位的卡件。')
  const before = doradoProfile(device)
  const obsolete = new Set(before?.onboardPorts.filter(name => !next.ports.some(p => p.name === name)))
  const retained = device.ports.filter(p => !obsolete.has(p.name))
  const existing = new Set(retained.map(p => p.name))
  return {
    model: next.model,
    slots: next.slots.map(s => old.get(s.name) ?? s),
    ports: [...retained, ...next.ports.filter(p => !existing.has(p.name))],
  }
}

// Wiring can outlive a scan. Keep older observations for inspection, but
// never light a socket from an earlier or manual observation after a refresh.
function fresh(device, item) {
  return !device.discovery || Boolean(item.observed?.collectedAt && item.observed.collectedAt === device.discovery.collectedAt)
}

export function displayPortLink(device, port) {
  return fresh(device, port) ? port.link : 'unknown'
}

export function portObservationText(device, port) {
  const observation = port.observed
  const current = fresh(device, port)
  if (!observation) {
    if (port.link === 'unknown') return 'Link 未知'
    const manual = '手动 ' + (port.link === 'up' ? 'Up' : 'Down')
    return current ? manual : '本次未知 · 原' + manual
  }
  return [current ? '采集' : '本次未知 · 旧记录', observation.slotPort,
    'PortId ' + observation.portId, observation.linkStatus || 'Link 未知'].join(' · ')
}

export function cardObservation(device, slot) {
  const captured = slot.observed
  const count = slot.portIds?.length ?? slot.ports.length
  const present = !!(captured || count)
  const empty = device.discovery ? '未确认' : '空槽'
  const label = present ? (captured?.model || slot.type || (count ? count + ' 口' : '卡件')) : empty
  const current = fresh(device, slot)
  const state = captured
    ? current ? captured.runningState || '状态未知' : '旧记录'
    : count && device.discovery ? '卡件未确认' : ''
  const summary = captured
    ? [current ? '采集' : '旧记录', captured.controller + ' 控', 'BoardID ' + captured.boardId,
      '运行 ' + (captured.runningState || '未知'), '健康 ' + (captured.healthState || '未知')].join(' · ')
    : state
  const detail = [slot.name, label, summary, captured && !count && '未采到端口'].filter(Boolean).join(' · ')
  return { present, label, state, summary, detail }
}

export const doradoEditorCss = doradoPanelCss + `
  .mt-devices .md-array-form { display:grid; gap:14px; grid-template-columns:minmax(0,1fr); }
  .mt-devices .md-array-fields { grid-template-columns:1fr 1.35fr 2fr 1.4fr; align-items:end; }
  .mt-devices .md-array-form .md-column { min-width:0; }
  .mt-devices .md-array-panel { display:grid; grid-template-columns:minmax(0,1fr); row-gap:14px; min-width:0; }
  .mt-devices .md-array-panel .md-row { min-width:0; }
  .mt-devices .md-faces { display:flex; gap:3px; padding:3px; background:#eff3f2; border-radius:8px; }
  .mt-devices .md-faces .md-btn { background:transparent; border:1px solid transparent; min-height:29px; padding:4px 9px; font-size:12px; }
  .mt-devices .md-faces .md-btn[aria-pressed=true] { background:white; color:#086453; border-color:#d8e2df; border-radius:6px; }
  .mt-devices .dp-grid .dp-cell { min-height:61px; }
  .mt-devices .md-bay { display:flex; flex-direction:column; justify-content:center; gap:5px; min-width:0; align-items:center;
    border:1px solid #74888c; border-radius:2px; background:#516267; color:#f2f7f7; cursor:pointer; line-height:1.3;
    padding:6px 4px; overflow:hidden; font-family:inherit; font-size:12px; }
  .mt-devices .md-bay:enabled:hover,.mt-devices .md-bay:focus-visible { border-color:#82dcc7; }
  .mt-devices .md-bay[data-filled=true] { color:#22383b; background:#d3dedf; border-color:#aababc; }
  .mt-devices .md-bay[aria-pressed=true] { border-color:#7ce8cb; box-shadow:inset 0 0 0 2px #7ce8cb; background:#235b55; color:#fff; }
  .mt-devices .md-bay[data-filled=true][aria-pressed=true] { color:#11473c; background:#d3f2e8; box-shadow:inset 0 0 0 2px #31ba99; }
  .mt-devices .md-bay-name { display:flex; justify-content:center; gap:6px; max-width:100%; overflow:hidden; white-space:nowrap; }
  .mt-devices .md-bay-name span { text-overflow:ellipsis; overflow:hidden; }
  .mt-devices .md-bay-state { max-width:100%; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; font-size:11px; }
  .mt-devices .md-sockets { display:flex; flex-wrap:wrap; justify-content:center; gap:3px; max-width:100%; }
  .mt-devices .md-sockets i { display:block; width:20px; height:13px; border:1px solid #8fa3a7; border-radius:2px; background:#172529; box-shadow:inset 0 -2px #415357; }
  .mt-devices .md-sockets i[data-link=up] { box-shadow:inset 0 -3px #41db8e; }
  .mt-devices .md-sockets i[data-link=down] { box-shadow:inset 0 -3px #eca041; }
  .mt-devices .dp-matrix .md-bay { min-height:115px; }
  .mt-devices .dp-matrix .md-sockets { flex-direction:column; }
  .mt-devices .dp-matrix .md-bay-name { flex-direction:column; max-width:100%; }
  .mt-devices .dp-matrix .md-bay-name span { font-size:11px; }
  .mt-devices .md-station { border-top:1px solid #e4ece8; padding-top:12px; display:grid; grid-template-columns:minmax(0,1fr); gap:12px; overflow-wrap:anywhere; }
  .mt-devices .md-station .md-field { flex:1 1 165px; max-width:370px; }
  .mt-devices .md-station .md-field.md-number { flex:0 0 76px; }
  .mt-devices .md-station .md-row { align-items:end; }
  .mt-devices .md-port-tags { display:flex; gap:6px; flex-wrap:wrap; max-height:145px; overflow-y:auto; }
  .mt-devices .md-port-chip { background:#f3f6f5; border:1px solid #dce6e1; display:inline-flex; gap:7px; align-items:center; max-width:100%; flex-wrap:wrap;
    padding:7px 10px; border-radius:6px; font-size:12px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  .mt-devices .md-port-chip[data-wired=true] { color:#165e50; background:#e2f4ec; }
  .mt-devices .md-port-chip .md-led[data-link=down] { background:#bb600e; border-color:#bb600e; height:4px; }
  .mt-devices .md-port-chip .md-muted { min-width:0; white-space:normal; overflow-wrap:anywhere; }
  .mt-devices .md-drive-face { display:flex; border-radius:4px; gap:2px; background:#26383c; padding:7px 18px; }
  .mt-devices .md-drive { flex:1; min-width:0; min-height:132px; text-align:center; font:12px/2 monospace; background:#5a6d72; color:#f5fbfc; }
  .mt-devices .md-drive::after { content:""; display:block; height:90px; background:radial-gradient(#17292d 1px, transparent 1.5px) center/5px 5px; border-top:4px solid #9fb1b3; }
  @container(max-width:900px){.mt-devices .md-array-fields { grid-template-columns:minmax(0,1fr) minmax(0,1fr); }}
  @container(max-width:510px){.mt-devices .md-array-fields { grid-template-columns:minmax(0,1fr); }}
`

export function createDoradoEditor(React) {
  const h = React.createElement
  return function DoradoEditor({ model, draft, reserved, locked, change, makeId, custom, setCustom, setError }) {
    const [front, setFront] = React.useState(false)
    const byName = new Map(draft.slots.map(s => [s.name, s]))
    const byId = new Map(draft.ports.map(p => [p.id, p]))
    const scanned = draft.discovery?.collectedAt
    const currentBay = s => Boolean(s?.observed && fresh(draft, s))
    const first = () => draft.slots.find(currentBay)?.name ||
      draft.slots.find(s => s.portIds.some(id => byId.get(id)?.observed && fresh(draft, byId.get(id))))?.name ||
      draft.slots[0].name
    const [picked, setPicked] = React.useState(first)
    React.useEffect(() => {
      if (!scanned) return
      setFront(false)
      setPicked(name => currentBay(byName.get(name)) ? name : first())
    }, [scanned, draft.discovery?.unplaced?.length])
    const selected = byName.get(picked)
    const assigned = new Set(draft.slots.flatMap(s => s.portIds))
    const loose = draft.ports.filter(p => !assigned.has(p.id))
    const available = selected ? selected.portIds.map(id => byId.get(id)) : loose
    const occupied = draft.slots.filter(s => s.observed || s.portIds.length).length
    const chosen = selected && cardObservation(draft, selected)
    const wired = selected?.portIds.some(pid => reserved.has(pid))
    const existing = doradoCards.find(c => c.label === selected?.type && c.count === available.length)
    const matrix = model.layout === 'matrix'
    const button = (label, onClick, props = {}) =>
      h('button', { className: 'md-btn', type: 'button', disabled: locked, onClick, ...props }, label)
    function pick(name) {
      if (custom) return setError('请先应用或取消自定义卡件')
      setPicked(name)
      setError('')
    }
    function install(name, card) {
      if (locked || byName.get(name).portIds.some(id => reserved.has(id))) return
      try {
        const next = doradoSetCard(draft, name, card, makeId)
        if (new Set(next.ports.map(p => p.name.toLowerCase())).size !== next.ports.length) {
          return setError('该槽位的端口名与已有端口重复，请检查独立端口。')
        }
        change(next)
        setCustom(null)
      } catch (e) { setError(e.message) }
    }
    function setCard(value) {
      if (value === 'custom') return setCustom({ label: selected.type, count: String(available.length || 4) })
      install(picked, value ? doradoCards.find(c => c.id === value) : null)
    }
    const sockets = ports => h('span', { className: 'md-sockets', 'aria-hidden': true },
      ports.slice(0, 8).map(p => h('i', { key: p.id, 'data-link': displayPortLink(draft, p) })), ports.length > 8 && '+' + (ports.length - 8))
    function renderSlot(name) {
      const slot = byName.get(name)
      const count = slot.portIds.length
      const info = cardObservation(draft, slot)
      return h('button', { type: 'button', className: 'md-bay', disabled: locked, 'data-slot': name,
        'aria-pressed': name === picked, 'aria-label': '选择 ' + name, title: info.detail,
        'data-filled': info.present, onClick: () => pick(name) },
      h('span', { className: 'md-bay-name' }, h('b', null, name.split('.').pop()),
        info.present && h('span', null, matrix && count ? count + ' 口' : info.label)),
      info.state && h('span', { className: 'md-bay-state' }, info.state),
      count ? sockets(slot.portIds.map(pid => byId.get(pid))) :
        h('span', { className: 'md-bay-state' }, info.present ? '未采到端口' : info.label))
    }
    function renderOnboard(ctrl, names) {
      const ports = loose.filter(p => names.includes(p.name))
      return button(h(React.Fragment, null, '板载', sockets(ports)), () => pick(''), {
        className: 'md-bay', title: names.join('、'), 'aria-label': ctrl + ' 控板载接口 ' + names.join('、'),
        'aria-pressed': !selected, disabled: locked || !ports.length,
      })
    }
    function oppositeSlot() {
      const idx = model.rows.flat().indexOf(picked)
      const half = model.rows.flat().length / 2
      const other = byName.get(model.rows.flat()[idx >= half ? idx - half : idx + half])
      if (!available.length || !other || other.observed || other.portIds.length || !selected.type) return null
      return button('同卡装入 ' + other.name, () => install(other.name, { label: selected.type, count: available.length }))
    }
    const station = selected && h('div', { className: 'md-row' },
      h('label', { className: 'md-field' }, '卡件型号',
        h('select', { value: custom ? 'custom' : existing?.id || (chosen.present ? 'original' : ''),
          'aria-label': '卡件型号', disabled: locked || wired, onChange: e => setCard(e.target.value) },
        h('option', { value: '' }, draft.discovery && !chosen.present ? '未确认' : '空槽'),
        !existing && chosen.present && h('option', { value: 'original', disabled: true }, chosen.label),
        doradoCards.map(c => h('option', { key: c.id, value: c.id }, c.label + ' · ' + c.count + ' 口')),
        h('option', { value: 'custom' }, '其他卡件…'))),
      custom ? h(React.Fragment, null,
        h('label', { className: 'md-field' }, '其他卡件型号', h('input', { value: custom.label, maxLength: 64,
          'aria-label': '其他卡件型号', disabled: locked, onChange: e => setCustom({ ...custom, label: e.target.value }) })),
        h('label', { className: 'md-field md-number' }, '端口数', h('input', { inputMode: 'numeric', value: custom.count,
          'aria-label': '端口数', disabled: locked, maxLength: 3, onChange: e => setCustom({ ...custom, count: e.target.value }) })),
        button('应用卡件', () => install(picked, { label: custom.label.trim(), count: Number(custom.count) }), {
          disabled: locked || !custom.label.trim() || !/^\d{1,3}$/.test(custom.count) || +custom.count < 1 || +custom.count > 256 }),
        button('取消自定义', () => setCustom(null))) :
        h(React.Fragment, null, oppositeSlot(),
          chosen.present && button('拔出卡件', () => install(picked, null), { disabled: locked || wired })),
      wired && h('span', { className: 'md-muted' }, '已接线，换卡前请先移除相关接线。'))
    return h('section', { className: 'md-card md-array-panel', 'aria-label': 'Dorado 机框' },
      h('div', { className: 'md-row md-between' },
        h('div', null, h('h4', null, model.label),
          h('span', { className: 'md-muted' }, draft.slots.length + ' 个卡槽 · ' + occupied + ' 张卡 · ' + draft.ports.length + ' 个端口')),
        !!model.frontSlots && h('div', { className: 'md-faces' },
          button('接口面 · 后', () => setFront(false), { 'aria-pressed': !front }),
          button('硬盘面 · 前', () => setFront(true), { 'aria-pressed': front, disabled: locked || !!custom }))),
      front ? h('div', { className: 'dp-scroll', tabIndex: 0 },
        h('div', { className: 'md-drive-face', style: { minWidth: model.frontSlots * 23 + 36 }, 'aria-label': '盘槽位置' },
          Array.from({ length: model.frontSlots }, (_, i) => h('span', { className: 'md-drive', key: i }, i)))) :
        h(React.Fragment, null,
          doradoPanel(h, model, renderSlot, renderOnboard),
          h('div', { className: 'md-row md-between' },
            h('span', { className: 'md-muted' }, model.onboard || '选择槽位配置卡件'),
            loose.length > 0 && button('板载及独立端口 · ' + loose.length, () => pick(''), { 'aria-pressed': !selected })),
          h('div', { className: 'md-station' },
            h('h4', null, picked || '板载及独立端口', chosen?.present && ' · ' + chosen.label),
            chosen?.summary && h('span', { className: 'md-muted', title: selected.observed?.collectedAt },
              chosen.summary, selected.observed && !available.length && ' · 未采到端口'),
            station,
            !custom && !!available.length && h('div', { className: 'md-port-tags', 'aria-label': '物理端口' },
              available.map(p => h('span', { key: p.id, className: 'md-port-chip', 'data-wired': reserved.has(p.id),
                title: p.observed?.collectedAt },
                h('i', { className: 'md-led', 'data-link': displayPortLink(draft, p) }), p.name, reserved.has(p.id) && ' · 已接线',
                h('span', { className: 'md-muted' }, portObservationText(draft, p))))))))
  }
}
