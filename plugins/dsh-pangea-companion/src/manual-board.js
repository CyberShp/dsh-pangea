import { deskIcon } from './verification-workspace-ui.js'
import { socketKey, sameSocket, otherSocket, wireIndex, connectionError, boardRows, jackRows, pendingPortLabels, cableRoutes, cableStatus, cableStates, wireNumber, wireStates } from './manual-wiring.js'
import { endpointLabel, fullPortName, slotBanks, slotNames } from './manual-slots.js'
import { doradoProfile } from './dorado-catalog.js'
import { arrayDisplayDevice, portStateText } from './dorado-discovery.js'
import { doradoPanel } from './dorado-panel.js'
import { cardObservation, displayPortLink, portObservationText, portState } from './dorado-editor.js'
import { hostProfile, hasHostPanel, hostPanel } from './host-panel.js'
import { switchPanel } from './switch-panel.js'
import { genericRack } from './rack-face.js'

const lights = { up: 'Link Up', down: 'Down', unknown: '未知' }
const kinds = { host: '主机', array: '阵列', switch: '交换机' }
function modelLabel(device) {
  if (device.kind === 'host' && device.model === 'auto') return hostProfile(device).label
  return device.model === '2288H' ? 'FusionServer Pro' : device.model || kinds[device.kind]
}

export function createWireLayer(React) {
  const h = React.createElement

  return function WireLayer({ gap, rows, links, ghost, focus, onPick, onHover, busy, statuses }) {
    const [layout, setLayout] = React.useState(null)
    const layer = React.useRef(null)
    React.useLayoutEffect(() => {
      const node = layer.current.parentElement
      const measure = () => {
        if (!node?.offsetWidth || !gap.current) return
        const box = node.getBoundingClientRect()
        const middle = gap.current.getBoundingClientRect()
        const scale = layer.current.getScreenCTM?.()?.a || 1
        const positions = new Map()
        for (const socket of node.querySelectorAll('[data-socket]')) {
          const rect = socket.getBoundingClientRect()
          const slot = socket.closest('[data-bay],.dp-cell,.dp-fixed,.mt-extra,.mt-jack-stack .mt-jacks')?.getBoundingClientRect()
          positions.set(socket.dataset.socket, {
            x: (rect.left + rect.width / 2 - box.left) / scale, y: (rect.top + rect.height / 2 - box.top) / scale,
            top: rect.top < middle.top,
            card: slot && { left: (slot.left - box.left) / scale, right: (slot.right - box.left) / scale },
          })
        }
        setLayout({ positions, gap: { top: (middle.top - box.top) / scale, bottom: (middle.bottom - box.top) / scale } })
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      // The compact layout changes the scene's outer padding even when
      // the chassis have the same dimensions.
      observer.observe(node, { box: 'border-box' })
      for (const el of node.querySelectorAll('.mt-gap,.mt-node,.mt-jacks,.mt-face')) observer.observe(el)
      return () => observer.disconnect()
    }, [gap, rows])
    const wirePaths = layout ? cableRoutes(ghost ? [...links, ghost] : links, layout.positions, layout.gap) : []
    function plug(p) {
      const size = p.card ? .68 : .85
      return h('g', { transform: 'translate(' + p.x + ' ' + p.y + ') scale(' + size + ' ' + (p.top ? size : -size) + ')' },
        h('rect', { x: -8, y: -4, rx: 1.4, width: 16, height: 9, fill: 'currentColor' }),
        h('path', { d: 'M-5 4v4l2 3v5h6v-5l2-3V4', fill: 'currentColor' }),
        h('path', { d: 'M-5 0H5M-3 6h6M-2 9h4M-2 12h4', stroke: 'white', opacity: .55, strokeWidth: 1.2 }))
    }
    const cables = wirePaths.map((path, i) => {
      const draft = i === links.length
      const wire = draft ? ghost : links[i]
      const status = draft ? cableStates.unknown : statuses[i]
      return h('g', {
        key: (draft ? 'draft:' : '') + socketKey(wire.a) + ':' + socketKey(wire.b),
        'data-from': socketKey(wire.a), 'data-to': socketKey(wire.b),
        'data-card': !!(path.start.card || path.end.card),
        'data-link': status.state, style: { color: status.color },
        className: 'mt-line' + (draft ? ' mt-ghost' : focus === i ? ' mt-hot' : focus !== null ? ' mt-faint' : ''),
      },
      h('path', { className: 'mt-rim', d: path.path }),
      h('path', { className: 'mt-actual', d: path.path, strokeDasharray: status.dash }),
      plug(path.start), plug(path.end),
      !draft && path.badge && h('g', { className: 'mt-badge', transform: 'translate(' + path.badge.x + ' ' + path.badge.y + ')' },
        h('rect', { x: -14, y: -9, rx: 6, width: 28, height: 18, fill: 'currentColor', stroke: '#fff', strokeWidth: 1.4 }),
        h('text', { x: 0, y: 4, textAnchor: 'middle', fill: status.ink, fontSize: 11.5, fontWeight: 650 }, wireNumber(i))))
    })
    // Draw the active cable over any shared section, keeping the hit targets
    // in a stable order and strictly in the open space between the devices.
    if (!ghost && cables[focus]) cables.push(...cables.splice(focus, 1))
    return h('svg', { className: 'mt-cables', ref: layer, 'aria-hidden': true }, cables,
      !busy && wirePaths.map((path, i) => i < links.length && h('path', { key: i, className: 'mt-hit', 'data-line': i, d: path.hit, fill: 'none',
        onMouseEnter: () => onHover(i), onMouseLeave: () => onHover(null),
        onClick: e => { e.stopPropagation(); onPick(i) } }))
    )
  }
}

export function createManualBoard(React) {
  const h = React.createElement
  const WireLayer = createWireLayer(React)
  return function ManualBoard({ devices, links, changes = [], suggestions = [], wireStatuses, onChange, onDeleteWire, onUndo, canUndo, busy, visible, note, renderLocate, onRemoveDevice }) {
    const gap = React.useRef(null)
    const [source, setSource] = React.useState(null)
    const scroller = React.useRef(null)
    const [view, setView] = React.useState({ zoom: 0 })
    const setZoom = zoom => setView({ zoom })
    const [percent, setPercent] = React.useState(100)
    // Scale the diagram as one surface so the cable overlay stays in the
    // same local coordinate space as the jacks, even during a resize.
    React.useLayoutEffect(() => {
      const { zoom, unit } = view
      const frame = scroller.current
      const scene = gap.current.parentElement
      const stage = scene.parentElement
      const fit = () => {
        if (!frame?.clientWidth || !scene.offsetWidth) return
        const ideal = Math.min(frame.clientWidth / scene.offsetWidth, frame.clientHeight / scene.offsetHeight, 1.12)
        const factor = zoom || Math.max(.28, ideal)
        const old = Number(stage.dataset.scale || 1)
        const center = (frame.scrollLeft + frame.clientWidth / 2 - stage.offsetLeft) / old
        const middle = (frame.scrollTop + frame.clientHeight / 2 - stage.offsetTop) / old
        stage.dataset.scale = factor
        stage.style.width = Math.floor(scene.offsetWidth * factor) + 'px'
        stage.style.height = Math.floor(scene.offsetHeight * factor) + 'px'
        scene.style.transform = 'scale(' + factor + ')'
        if (old !== factor) {
          frame.scrollLeft = zoom ? Math.max(0, center * factor - frame.clientWidth / 2) : 0
          frame.scrollTop = zoom ? Math.max(0, middle * factor - frame.clientHeight / 2) : 0
        }
        setPercent(Math.round(factor * 100))
      }
      fit()
      if (unit) {
        const node = [...scene.querySelectorAll('[data-unit]')].find(el => el.dataset.unit === unit)
        // On small screens, open a rack at its first occupied jack.
        if (node) {
          const port = (node.querySelector('[data-used=true]') || node.querySelector('.mt-port') || node).getBoundingClientRect()
          const panel = node.getBoundingClientRect()
          const box = frame.getBoundingClientRect()
          const left = port.right - panel.left < frame.clientWidth - 20
            ? panel.left - Math.max(12, (frame.clientWidth - panel.width) / 2)
            : port.left + (port.width - frame.clientWidth) / 2
          const row = panel.height <= frame.clientHeight ? panel : port
          frame.scrollLeft += left - box.left
          frame.scrollTop += row.top + (row.height - frame.clientHeight) / 2 - box.top
        }
      }
      if (typeof ResizeObserver === 'undefined') return
      const resize = new ResizeObserver(fit)
      resize.observe(frame)
      resize.observe(scene, { box: 'border-box' })
      return () => resize.disconnect()
    }, [view, visible])
    const [editing, setEditing] = React.useState(null)
    const [hover, setHover] = React.useState(null)
    const [warning, setWarning] = React.useState('')
    const [list, setList] = React.useState('')
    const [located, setLocated] = React.useState(null)
    const [tagging, setTagging] = React.useState(false)
    const socketIndex = React.useMemo(() => wireIndex(links), [links])
    const suggested = React.useMemo(() => {
      const peers = new Map()
      for (const { a, b, status } of suggestions) {
        if (b && ['matched', 'candidate'].includes(status)) {
          peers.set(socketKey(a), b)
          peers.set(socketKey(b), a)
        }
      }
      return peers
    }, [suggestions])
    const ports = React.useMemo(() => {
      const result = new Map()
      for (const device of devices) {
        const slots = slotNames(device)
        for (const port of device.ports) {
          const name = endpointLabel(port, slots.get(port.id))
          result.set(socketKey({ deviceId: device.id, portId: port.id }), { device, port, name })
        }
      }
      return result
    }, [devices])
    const statuses = React.useMemo(() => {
      if (wireStatuses) return wireStatuses.map(({ state, label }) => ({ ...wireStates[state], label }))
      const state = end => {
        const ref = ports.get(socketKey(end))
        return ref ? displayPortLink(ref.device, ref.port) : 'unknown'
      }
      return links.map(({ a, b }) => cableStatus(state(a), state(b)))
    }, [links, ports, wireStatuses])
    const rows = React.useMemo(() => {
      const banks = new Map(devices.map(d => [d, slotBanks(arrayDisplayDevice(d))]))
      const chassis = devices.filter(d => {
        const list = banks.get(d)
        return hasHostPanel(d) || list.length > 1 || list[0]?.cards.length > 1 || (list.length && (d.kind === 'array' || d.slots || d.ports.length > 4))
      })
      const groups = boardRows(devices, chassis)
      return groups.map(row => row.map(device => chassis.includes(device)
        ? { device, banks: banks.get(device) }
        : { device, jacks: jackRows(device) }))
    }, [devices])
    const hasChassis = rows.some(row => row.some(n => n.banks))
    const selected = links.indexOf(editing)
    const line = links[selected]
    const replacing = source && line && otherSocket(line, source)
    const value = end => ports.get(socketKey(end))
    const text = end => {
      const ref = value(end)
      return ref ? ref.device.name + ' · ' + ref.name : '端口不可用'
    }
    const label = wire => (wire.label ? wire.label + '  ·  ' : '') + text(wire.a) + '  ↔  ' + text(wire.b)
    const deviceById = new Map(devices.map(d => [d.id, d]))
    const review = changes.map(row => {
      const device = deviceById.get(row.deviceId)
      const ids = row.portId ? [row.portId] : device?.slots?.find(s => s.name === row.slot)?.portIds || []
      const i = ids.map(portId => socketIndex.get(socketKey({ deviceId: row.deviceId, portId }))).find(n => n !== undefined)
      return { row, device, i }
    }).sort((a, b) => Number(b.i !== undefined) - Number(a.i !== undefined))
    React.useLayoutEffect(() => {
      if (!located) return
      const nodes = gap.current.parentElement.querySelectorAll('[data-unit]')
      const node = [...nodes].find(el => el.dataset.unit === located.deviceId)
      if (!node) return
      const detail = located.portId
        ? [...node.querySelectorAll('[data-port-id]')].find(el => el.dataset.portId === located.portId)
        : located.slot && [...node.querySelectorAll('[data-bay]')].find(el => el.dataset.bay === located.slot)
      const target = detail || node
      target.scrollIntoView?.({ block: 'nearest', inline: 'center' })
    }, [located])
    const reset = React.useCallback(() => {
      setSource(null)
      setTagging(false)
      setLocated(null)
      setEditing(null)
      setHover(null)
      setWarning('')
    }, [])
    React.useEffect(reset, [links, devices, visible, reset])
    React.useEffect(() => {
      if (!visible || !(line || source || list || located)) return
      function escape(e) {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        if (source || line || located) reset()
        else setList(false)
      }
      document.addEventListener('keydown', escape)
      return () => document.removeEventListener('keydown', escape)
    }, [visible, line, source, list, located, reset])

    function inspect(i, end) {
      if (source) {
        setWarning('请先选好对端，或取消本次接线。')
        return
      }
      reset()
      setList(false)
      if (selected !== i) {
        setEditing(links[i])
        if (end) setLocated(end)
      }
    }
    function change(next, message, status) {
      reset()
      onChange(next, { message, status })
    }
    function choose(end) {
      if (busy) return
      const i = socketIndex.get(socketKey(end))
      if (!source) {
        if (i !== undefined) {
          const peer = value(otherSocket(links[i], end))
          const bothHosts = peer?.device.kind === 'host' && value(end)?.device.kind === 'host'
          return inspect(i, bothHosts ? end : null)
        }
        reset()
        setList(false)
        setSource(end)
        return
      }
      if (sameSocket(source, end) || sameSocket(replacing, end)) return reset()
      if (i !== undefined) {
        setWarning(text(end) + ' 已接至 ' + text(otherSocket(links[i], end)) + '，请选择其他端口。')
        return
      }
      const error = connectionError(source, end, socketIndex)
      if (error) return setWarning(error)
      const wire = { ...line, a: source, b: end }
      const next = links.slice()
      next[line ? selected : links.length] = wire
      change(next, (line ? '已改接' : '已接线') + ' · ' + label(wire), lightSummary(wire))
    }

    const aiming = source && hover && typeof hover === 'object' && !connectionError(source, hover, socketIndex)
    const ghost = aiming ? { a: source, b: hover } : null
    const focus = source ? (ghost ? -1 : selected) : typeof hover === 'number' ? hover : line ? selected : null
    function portButton(device, port, shortLabel, bayName) {
      const end = { deviceId: device.id, portId: port.id }
      const key = socketKey(end)
      if (port.displayOnly) {
        const title = [device.name, port.name, portObservationText(device, port), '未登记'].join(' · ')
        return h('button', { key, type: 'button', disabled: true, className: 'mt-port', 'data-name': port.name,
          'aria-label': title, title }, h('i', { className: 'mt-socket' }),
        h('span', null, h('i', { className: 'mt-led', 'data-link': 'unknown' }), h('b', null, shortLabel || port.name)))
      }
      const link = displayPortLink(device, port)
      const i = socketIndex.get(key)
      const valid = source && !connectionError(source, end, socketIndex)
      const active = sameSocket(located, end) || sameSocket(source, end) || (i !== undefined && i === focus)
      const tag = sameSocket(replacing, end) ? 'replace' : active ? 'selected' : valid ? 'valid' : source ? 'dim' : ''
      const location = bayName ? device.name + ' · ' + fullPortName(port.hostObserved?.name || port.name, bayName) : text(end)
      const title = location + ' · ' + portObservationText(device, port) +
        (i === undefined ? suggested.has(key) ? ' · 待核对接线 → ' + text(suggested.get(key)) : ' · 未记录接线' : ' · 已接至 ' + text(otherSocket(links[i], end)) + ' · ' + wireNumber(i) + ' 号线 · ' + statuses[i].label)
      const peek = () => setHover(valid ? end : i ?? null)
      return h('button', {
        type: 'button', disabled: busy, key, className: 'mt-port', 'aria-label': title, title,
        'aria-pressed': !!active, 'data-port-id': port.id, 'data-name': port.name, 'data-state': tag, 'data-used': i !== undefined, 'data-suggestion': suggested.has(key),
        style: i !== undefined ? { '--cord': statuses[i].color } : undefined,
        onMouseEnter: peek, onMouseLeave: () => setHover(null),
        onFocus: e => { if (e.currentTarget.matches(':focus-visible')) peek() }, onBlur: () => setHover(null),
        onClick: () => choose(end),
      }, h('i', { className: 'mt-socket', 'data-socket': key }),
      h('span', null, h('i', { className: 'mt-led', 'data-link': link }), h('b', null, shortLabel || port.name)),
      link === 'down' && h('small', { className: 'mt-down' }, 'DOWN'))
    }
    function nameplate(device, model) {
      const used = device.ports.filter(port => socketIndex.has(socketKey({ deviceId: device.id, portId: port.id }))).length
      return h('div', { className: 'mt-caption' },
        h('i', { className: 'mt-symbol' }, deskIcon(h, device.kind === 'host' ? 'server' : device.kind, 17)),
        h('h4', { title: device.name }, device.name),
        model && model !== device.name && h('span', { title: model }, model + (genericRack(device) ? ' · 通用示意' : '')),
        device.kind === 'switch' && h('span', {
          className: 'mt-source', title: device.switchDiscovery ? '最近采集 · ' + new Date(device.switchDiscovery.collectedAt).toLocaleString('zh-CN') :
            device.simulated ? '状态由演示接线和模拟故障决定' : '交换机未接入采集，端口 Link 在设备管理中手动设置',
        }, device.switchDiscovery?.failedAt ? '采集失败' : device.switchDiscovery ? (device.simulated ? '模拟采集' : 'SSH 采集') : device.simulated ? '模拟端口' : '手动端口'),
        h('small', { title: '当前组网已接端口 / 设备端口总数' }, h('b', null, used), ' / ' + arrayDisplayDevice(device).ports.length + ' 已接'),
        onRemoveDevice && h('button', {
          type: 'button', className: 'mt-caption-remove', disabled: busy,
          'aria-label': '从当前组网移出 ' + device.name, title: '从当前组网移出（设备仍保留在设备库）',
          onClick: () => onRemoveDevice(device),
        }, '移出'))
    }

    function pendingNotice(device) {
      const pending = pendingPortLabels(device)
      return !!pending.length && h('div', { className: 'mt-pending' }, '待定位 · ' + pending.join('、') + ' · 请在设备管理中确认槽位')
    }
    function enclosure(device, banks) {
      const cards = banks.flatMap(bank => bank.cards).filter(card => card.name)
      const bay = card => {
        const info = cardObservation(device, card)
        return h('section', { className: 'mt-bay', key: card.name, 'data-bay': card.name,
          'data-located': located?.deviceId === device.id && located.slot === card.name, 'data-empty': !info.present, 'aria-label': card.name || card.label, title: info.detail },
          h('header', null, h('b', { title: card.name }, card.label),
            h('span', null, info.label)),
          info.state && info.state !== 'RUNNING' && h('small', { className: 'mt-bay-state' }, info.state),
          card.ports.length ? h('div', { className: 'mt-face' }, card.ports.map(port => {
            const prefix = card.name && fullPortName(port.name, card.name) === port.name ? card.name + '.' : ''
            return portButton(device, port, port.name.slice(prefix.length))
          })) : info.present ? h('small', { className: 'mt-bay-state' }, '未采到端口')
            : h('div', { className: 'mt-blank', 'aria-hidden': true }))
      }
      const caption = h(React.Fragment, null, nameplate(device, modelLabel(device)), pendingNotice(device))
      const model = doradoProfile(device)
      if (model) {
        const slots = new Map(cards.map(card => [card.name, card]))
        const loose = banks.flatMap(bank => bank.cards).filter(card => !card.name).flatMap(card => card.ports)
        const byName = new Map(loose.map(port => [port.name, port]))
        const extra = loose.filter(port => !model.onboardPorts?.includes(port.name))
        const onboard = (controller, names) => {
          const groups = new Map()
          for (const name of names) {
            const port = byName.get(name)
            if (!port) continue
            const prefix = name.slice(0, name.lastIndexOf('.') + 1)
            if (!groups.has(prefix)) groups.set(prefix, [])
            groups.get(prefix).push(port)
          }
          if (!groups.size) return null
          return h('div', { className: 'mt-built-in', 'aria-label': controller + ' 板载口' },
            [...groups].map(([prefix, group]) => h('div', { key: prefix },
              h('strong', null, prefix.slice(0, -1).split('.').pop()),
              h('div', { className: 'mt-face' }, group.map(p => portButton(device, p, p.name.slice(prefix.length)))))))
        }
        const renderSlot = name => bay({ ...slots.get(name), label: name.split('.').pop() })
        return h('section', { className: 'mt-node mt-enclosure mt-dorado', key: device.id, 'data-unit': device.id, 'data-device': device.name,
          'data-kind': device.kind, 'data-layout': model.layout, 'aria-label': device.name },
          caption,
          extra.length > 0 && h('div', { className: 'mt-extra' }, h('strong', null, '独立端口'),
            h('div', { className: 'mt-face' }, extra.map(p => portButton(device, p)))),
          doradoPanel(h, model, renderSlot, onboard))
      }
      return h('section', { className: 'mt-node mt-enclosure', key: device.id, 'data-unit': device.id, 'data-device': device.name,
        'data-kind': device.kind, 'aria-label': device.name, style: { minWidth: banks.length * 296 + 24 } },
        caption,
        h('div', { className: 'mt-controllers' }, banks.map(bank =>
          h('div', { className: 'mt-controller', key: bank.name || bank.cards[0].name, 'data-controller': bank.name },
            bank.name && h('strong', null, '控制器 ' + bank.name),
            h('div', { className: 'mt-cage' }, bank.cards.map(bay))))))
    }
    function node({ device, jacks, banks }) {
      if (hasHostPanel(device)) {
        const model = hostProfile(device).label
        return h('section', { className: 'mt-node mt-enclosure mt-host', key: device.id, 'data-unit': device.id,
          'data-device': device.name, 'data-kind': device.kind, 'aria-label': device.name },
          nameplate(device, model),
          hostPanel(h, device, (port, shortLabel, bayName) => portButton(device, port, shortLabel, bayName)))
      }
      if (device.kind === 'switch') {
        return h('section', { className: 'mt-node mt-switch', key: device.id, 'data-unit': device.id,
          'data-device': device.name, 'data-kind': device.kind, 'aria-label': device.name, style: { '--swp-size': device.ports.length } },
          nameplate(device, modelLabel(device)),
          switchPanel(h, device, (port, shortLabel) => portButton(device, port, shortLabel)))
      }
      if (banks) return enclosure(device, banks)
      const firstName = device.ports[0]?.name || ''
      const prefix = firstName.match(/^.+[./:]/)?.[0] || ''
      const common = prefix && device.ports.every(p => p.name.startsWith(prefix) && p.name.length > prefix.length) ? prefix : ''
      const sub = [modelLabel(device), common.replace(/[./:]$/, '')].filter(Boolean).join(' · ')
      return h('section', {
        className: 'mt-node', 'data-kind': device.kind, 'data-unit': device.id, 'data-device': device.name,
        key: device.id, 'aria-label': device.name, style: { '--count': Math.max(0, ...jacks.map(row => row.ports.length)) },
      },
      nameplate(device, sub), pendingNotice(device),
      h('div', { className: jacks.length > 1 ? 'mt-jack-stack' : '', role: 'group', 'aria-label': device.name + ' 端口' },
        jacks.map(({ slot, ports }) => h('div', { key: ports[0].id, className: 'mt-jacks' },
          slot && slot !== common && h('strong', { className: 'mt-bank-label' }, slot),
          ports.map(p => portButton(device, p, p.name.slice((slot || common).length)))))))
    }
    const row = (banks, top) => banks.length ? h('div', { className: 'mt-row' + (top ? ' mt-top' : '') },
      banks.map(node)) : null
    function lightSummary(wire, detailed = false) {
      return [wire.a, wire.b].map(end => {
        const ref = value(end)
        if (!ref) return '未知'
        const kind = portState(ref.device, ref.port)
        const state = lights[kind] || portStateText(kind)
        if (ref.device.switchDiscovery) return detailed ? portObservationText(ref.device, ref.port) : state
        if (ref.port.observed || ref.port.hostObserved) return detailed ? state + ' · ' + portObservationText(ref.device, ref.port) : state
        return (ref.device.simulated ? '模拟 ' : '手动 ') + state
      }).join('  /  ')
    }
    const action = (name, onClick, props) => h('button', { type: 'button', onClick, disabled: busy, ...props }, name)
    const remove = (wire, i) => action('删除接线', () => {
      reset()
      if (onDeleteWire) onDeleteWire(wire)
      else onChange(links.filter(l => l !== wire), { message: '已删除接线 ' + label(wire) })
    }, { className: 'mt-danger mt-delete-wire', title: '仅从草稿中删除该接线，可撤销',
      'aria-label': '删除接线 #' + wireNumber(i) + ' ' + label(wire) })
    const jump = end => !value(end) ? text(end) : action(text(end), () => {
      if (percent < 75) setZoom(1)
      setLocated({ ...end })
    }, {
      className: 'mt-jump', 'aria-label': '定位 ' + text(end), title: '在面板上定位 ' + text(end),
    })
    const host = (source ? [source] : line ? [located, line.a, line.b] : [located])
      .filter(end => end?.portId).map(value).find(ref => ref?.device.kind === 'host')
    let headline = note?.message || note || '点选两个端口，记录接线'
    const status = source ? '' : line ? lightSummary(line, true) : note?.status || ''
    let detail = status ? ((line || !note?.suggestion) ? '两端状态  ' : '') + status : '点线或已接端口，可改接或删除接线'
    if (source) {
      headline = replacing ? '改接 ' + text(replacing) : text(source) + '  →  选择对端'
      detail = replacing ? '保留 ' + text(source) + '，选好新端口后换线' : '带加号的端口可选，按 Esc 取消'
      if (!devices.some(d => d.id !== source.deviceId && d.ports.some(p => !socketIndex.has(socketKey({ deviceId: d.id, portId: p.id }))))) detail = '其他设备没有可选端口'
      const ref = value(source)
      if (ref?.device.switchDiscovery || ref?.port.observed || ref?.port.hostObserved) detail = portObservationText(ref.device, ref.port) + ' · ' + detail
    } else if (line) {
      headline = hasChassis ? h(React.Fragment, null, line.label && line.label + ' · ', jump(line.a), ' ↔ ', jump(line.b)) : label(line)
      detail = wireNumber(selected) + ' 号线 · ' + statuses[selected].label + ' · ' + detail
      if (line.note) detail = line.note + ' · ' + detail
    } else if (located) {
      headline = deviceById.get(located.deviceId)?.name + ' · ' + located.name
      detail = located.field + '  ' + located.before + ' → ' + located.after
    }
    const toggle = kind => {
      reset()
      setList(list === kind ? '' : kind)
    }
    function annotate(e) {
      e.preventDefault()
      if (busy || !line) return
      const label = e.currentTarget.elements.namedItem('label').value.trim()
      const note = e.currentTarget.elements.namedItem('note').value.trim()
      if (label === (line.label || '') && note === (line.note || '')) return setTagging(false)
      const updated = { a: line.a, b: line.b, ...(label && { label }), ...(note && { note }) }
      change(links.map(l => l === line ? updated : l), '已更新接线信息 · ' + (label || text(line.a)))
    }
    const replace = end => action('改接 ' + (value(end)?.name || '端口'), () => {
      setSource(otherSocket(line, end)); setHover(null); setWarning('')
    }, { 'aria-label': '改接 ' + text(end), title: '改接 ' + text(end) })
    return h('div', { className: 'mt-map' + (hasChassis ? ' mt-has-chassis' : ''), 'data-testid': 'mt-wiring',
      'data-rest': !(source || line || located || list || warning || note || review.length) },
      h('div', { className: 'mt-shortcuts', role: 'group', 'aria-label': '画布定位' },
        action('全图', () => setZoom(0), { 'aria-pressed': !view.zoom }),
        rows.flat().map(({ device }) => action(h(React.Fragment, null,
          deskIcon(h, device.kind === 'host' ? 'server' : device.kind),
          devices.some(d => d !== device && d.kind === device.kind) ? device.name : kinds[device.kind]),
        () => setView({ zoom: 1, unit: device.id }), {
          key: device.id, title: device.name, 'aria-label': '放大查看 ' + device.name, 'aria-pressed': view.unit === device.id,
        }))),
      h('div', { className: 'mt-scroll', ref: scroller },
        h('div', { className: 'mt-stage' }, h('div', { className: 'mt-scene', onClick: e => { if (!e.target.closest('button,select,label')) reset() } },
          row(rows[0], true),
          h('div', { className: 'mt-gap', ref: gap, style: { '--line-count': links.length } }),
          row(rows[1], false),
          h(WireLayer, { gap, rows, links, statuses, ghost, focus, onPick: inspect, onHover: setHover, busy })))),
      h('div', { className: 'mt-legend' },
        h('div', { className: 'mt-sections' },
          action(h(React.Fragment, null, deskIcon(h, 'cable'), links.length + ' 条接线'), () => toggle('wires'), { disabled: busy || !!source, 'aria-expanded': list === 'wires', 'aria-label': '接线清单' }),
          !!review.length && action(review.length + ' 项变化', () => toggle('changes'), {
            disabled: busy || !!source, 'aria-expanded': list === 'changes', 'aria-label': '最近采集变化' })),
        h('div', { className: 'mt-key', 'aria-label': '接线状态', title: '连线颜色表示接线核对结果，端口指示灯显示 Link 状态' },
          Object.values(wireStatuses ? wireStates : cableStates).map(item => h('span', { key: item.state, 'data-link': item.state },
            h('svg', { width: 20, height: 8, 'aria-hidden': true },
              h('path', { d: 'M1.5 4H18.5', strokeWidth: 3, strokeLinecap: 'round', stroke: item.color, strokeDasharray: item.dash })),
            item.label, h('b', null, statuses.filter(s => s.state === item.state).length)))),
        h('div', { className: 'mt-zoom' },
          action(deskIcon(h, 'minus'), () => setZoom(Math.max(.25, (percent - 15) / 100)), { 'aria-label': '缩小', disabled: percent <= 25 }),
          action(percent + '%', () => setZoom(1), { 'aria-label': '实际大小', title: '实际大小' }),
          action(deskIcon(h, 'add'), () => setZoom(Math.min(2, (percent + 15) / 100)), { 'aria-label': '放大', disabled: percent >= 200 }),
          action(deskIcon(h, 'fit'), () => setZoom(0), { 'aria-label': '适应画布', title: '适应画布', 'aria-pressed': !view.zoom }))),
      list === 'changes' && !!review.length && h('div', { className: 'mt-lines mt-changes', 'aria-label': '采集变化列表' },
        review.map(({ row, device, i }, k) => {
          const peer = i !== undefined && row.portId && text(otherSocket(links[i], row))
          return action(h(React.Fragment, null,
            h('span', null, device.name + ' · ' + row.name, peer && ' ↔ ' + peer),
            h('small', null, row.field + '　' + row.before + ' → ', h('b', null, row.after))),
            () => { reset(); setLocated(row); if (i !== undefined) setEditing(links[i]); setList('') },
            { key: k, onMouseEnter: () => setHover(i ?? null), onMouseLeave: () => setHover(null) })
        })),
      list === 'wires' && h('div', { className: 'mt-lines', 'aria-label': '接线清单' },
        !links.length ? '还没有接线' : links.map((wire, i) => h('div', { className: 'mt-wire-row', key: socketKey(wire.a),
          onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(null), onFocus: () => setHover(i), onBlur: () => setHover(null) },
          action(h(React.Fragment, null,
            h('span', null, h('i', { className: 'mt-index', style: { background: statuses[i].color, color: statuses[i].ink } }, wireNumber(i)),
              label(wire), wire.note && h('small', null, '　' + wire.note)),
            h('small', null, statuses[i].label + ' · ' + lightSummary(wire))), () => {
            const panelEnd = [wire.a, wire.b].find(end => value(end)?.device.kind === 'array')
            inspect(i, hasChassis && (panelEnd || wire.a))
          }, { 'data-wire': wireNumber(i) }),
          remove(wire, i)))),
      tagging && line && h('form', { className: 'mt-annotate', onSubmit: annotate, 'aria-label': '编辑接线信息' },
        h('label', null, '业务标签', h('input', { autoFocus: true, maxLength: 48, name: 'label', placeholder: '如 NVMe/TCP',
          defaultValue: line.label || '', disabled: busy })),
        h('label', null, '接线备注', h('input', { maxLength: 160, name: 'note', placeholder: '如交换机上行口', defaultValue: line.note || '', disabled: busy })),
        action('取消', () => setTagging(false)), h('button', { type: 'submit', className: 'mt-primary', disabled: busy }, '应用')),
      h('div', { className: 'mt-dock' },
        h('div', { role: 'status' }, deskIcon(h, 'cursor', 18), h('strong', null, headline), h('small', { 'data-down': status.includes('Down') }, detail)),
        !tagging && h('div', { className: 'mt-actions' }, host && renderLocate?.(host.device, host.port),
          source ? action('取消', reset) : line ? h(React.Fragment, null,
          value(line.a) && value(line.b) && h(React.Fragment, null,
            action('标签与备注', () => setTagging(true)), replace(line.a), replace(line.b)),
          remove(line, selected),
          action('完成', reset)) : located ? action('完成', reset) : action(h(React.Fragment, null, deskIcon(h, 'undo', 15), '撤销'), () => { reset(); onUndo() }, { disabled: busy || !canUndo })),
        warning && h('div', { className: 'mt-warn', role: 'alert' }, warning)))
  }
}
