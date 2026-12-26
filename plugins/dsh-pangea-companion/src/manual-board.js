import { manualDeviceImage } from './manual-devices.js'
import { socketKey, sameSocket, otherSocket, wireIndex, connectionError, deviceRows, visibleBank, cableRoutes } from './manual-wiring.js'
import { fullPortName, slotBanks, slotNames } from './manual-slots.js'
import { doradoProfile } from './dorado-catalog.js'
import { doradoPanel } from './dorado-panel.js'
import { cardObservation, displayPortLink, portObservationText } from './dorado-editor.js'

const lights = { up: 'Link Up', down: 'Down', unknown: '未知' }
const kinds = { host: '主机', array: '阵列', switch: '交换机' }

export function createManualBoard(React) {
  const h = React.createElement

  function WireLayer({ gap, rows, links, ghost, focus, onPick, onHover, busy }) {
    const [layout, setLayout] = React.useState(null)
    const layer = React.useRef(null)
    const target = ghost && socketKey(ghost.b)
    React.useLayoutEffect(() => {
      const node = layer.current.parentElement
      const measure = () => {
        if (!node?.offsetWidth || !gap.current) return
        const box = node.getBoundingClientRect()
        const middle = gap.current.getBoundingClientRect()
        const positions = new Map()
        for (const socket of node.querySelectorAll('[data-socket]')) {
          const rect = socket.getBoundingClientRect()
          positions.set(socket.dataset.socket, {
            x: rect.left + rect.width / 2 - box.left, y: rect.top + rect.height / 2 - box.top,
            top: rect.top < middle.top,
          })
        }
        setLayout({ positions, gap: { top: middle.top - box.top, bottom: middle.bottom - box.top } })
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      for (const el of node.querySelectorAll('.mt-gap,.mt-node,.mt-jacks')) observer.observe(el)
      return () => observer.disconnect()
    }, [gap, rows, target])
    const wirePaths = layout ? cableRoutes(ghost ? [...links, ghost] : links, layout.positions, layout.gap) : []
    function plug(p) {
      return h('g', { transform: 'translate(' + p.x + ' ' + p.y + ') scale(1 ' + (p.top ? 1 : -1) + ')' },
        h('rect', { x: -8, y: -4, rx: 1.4, width: 16, height: 9, fill: 'currentColor' }),
        h('path', { d: 'M-5 4v4l2 3v5h6v-5l2-3V4', fill: 'currentColor' }),
        h('path', { d: 'M-5 0H5M-3 6h6M-2 9h4M-2 12h4', stroke: 'white', opacity: .55, strokeWidth: 1.2 }))
    }
    return h('svg', { className: 'mt-cables', ref: layer, 'aria-hidden': true }, wirePaths.map((path, i) => {
      const draft = i === links.length
      const wire = draft ? ghost : links[i]
      return h('g', {
        key: (draft ? 'draft:' : '') + socketKey(wire.a) + ':' + socketKey(wire.b),
        className: 'mt-line' + (draft ? ' mt-ghost' : focus === i ? ' mt-hot' : focus !== null ? ' mt-faint' : ''),
      },
      h('path', { className: 'mt-rim', d: path.path }),
      h('path', { className: 'mt-actual', d: path.path, pathLength: draft ? undefined : 1 }),
      plug(path.start), plug(path.end),
      !busy && !draft && h('path', { className: 'mt-hit', 'data-line': i, d: path.hit,
        onMouseEnter: () => onHover(i), onMouseLeave: () => onHover(null),
        onClick: e => { e.stopPropagation(); onPick(i) } }))
    }))
  }

  return function ManualBoard({ devices, links, onChange, onUndo, canUndo, busy, visible, note }) {
    const gap = React.useRef(null)
    const [source, setSource] = React.useState(null)
    const [editing, setEditing] = React.useState(null)
    const [hover, setHover] = React.useState(null)
    const [warning, setWarning] = React.useState('')
    const [list, setList] = React.useState(false)
    const socketIndex = React.useMemo(() => wireIndex(links), [links])
    const ports = React.useMemo(() => {
      const result = new Map()
      for (const device of devices) {
        const slots = slotNames(device)
        for (const port of device.ports) {
          const name = fullPortName(port.name, slots.get(port.id))
          result.set(socketKey({ deviceId: device.id, portId: port.id }), { device, port, name })
        }
      }
      return result
    }, [devices])
    const rows = React.useMemo(() => {
      const banks = new Map(devices.map(d => [d, slotBanks(d)]))
      const chassis = devices.filter(d => {
        const list = banks.get(d)
        return list.length > 1 || list[0]?.cards.length > 1 || (list.length && (d.slots || d.ports.length > 4))
      })
      const groups = chassis.length === 1
        ? [devices.filter(d => !chassis.includes(d)), chassis]
        : deviceRows(devices)
      return groups.map(row => row.map(device => chassis.includes(device)
        ? { device, banks: banks.get(device) }
        : { device, ...visibleBank(device, socketIndex, source) }))
    }, [devices, socketIndex, source])
    const hasChassis = rows.some(row => row.some(n => n.banks))
    const selected = links.indexOf(editing)
    const line = links[selected]
    const replacing = source && line && otherSocket(line, source)
    const value = end => ports.get(socketKey(end))
    const text = end => {
      const ref = value(end)
      return ref ? ref.device.name + ' · ' + ref.name : '端口不可用'
    }
    const label = wire => text(wire.a) + '  ↔  ' + text(wire.b)
    const reset = React.useCallback(() => {
      setSource(null)
      setEditing(null)
      setHover(null)
      setWarning('')
    }, [])
    React.useEffect(reset, [links, devices, visible, reset])
    React.useEffect(() => {
      if (!visible || !(line || source || list)) return
      function escape(e) {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        if (source || line) reset()
        else setList(false)
      }
      document.addEventListener('keydown', escape)
      return () => document.removeEventListener('keydown', escape)
    }, [visible, line, source, list, reset])

    function inspect(i) {
      if (source) {
        setWarning('请先选好对端，或取消本次接线。')
        return
      }
      reset()
      setList(false)
      if (selected !== i) setEditing(links[i])
    }
    function change(next, message, status) {
      reset()
      onChange(next, { message, status })
    }
    function choose(end) {
      if (busy) return
      const i = socketIndex.get(socketKey(end))
      if (!source) {
        if (i !== undefined) return inspect(i)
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
      const wire = { a: source, b: end }
      const next = links.slice()
      next[line ? selected : links.length] = wire
      change(next, (line ? '已改接' : '已接线') + ' · ' + label(wire), lightSummary(wire))
    }

    const aiming = source && hover && typeof hover === 'object' && !connectionError(source, hover, socketIndex)
    const ghost = aiming ? { a: source, b: hover } : null
    const focus = source ? selected : typeof hover === 'number' ? hover : line ? selected : null
    function portButton(device, port, prefix, face = false) {
      const end = { deviceId: device.id, portId: port.id }
      const key = socketKey(end)
      const i = socketIndex.get(key)
      const valid = source && !connectionError(source, end, socketIndex)
      const active = sameSocket(source, end) || (i !== undefined && i === focus)
      const tag = sameSocket(replacing, end) ? 'replace' : active ? 'selected' : valid ? 'valid' : source ? 'dim' : ''
      const title = text(end) + ' · ' + portObservationText(device, port) +
        (i === undefined ? ' · 未记录接线' : ' · 已接至 ' + text(otherSocket(links[i], end)))
      const peek = () => setHover(valid ? end : i ?? null)
      return h('button', {
        type: 'button', disabled: busy, key, className: 'mt-port', 'aria-label': title, title,
        'aria-pressed': !!active, 'data-name': port.name, 'data-state': tag, 'data-used': i !== undefined,
        onMouseEnter: peek, onMouseLeave: () => setHover(null),
        onFocus: e => { if (e.currentTarget.matches(':focus-visible')) peek() }, onBlur: () => setHover(null),
        onClick: () => choose(end),
      }, h('i', { className: 'mt-socket', 'data-socket': face ? undefined : key }),
      h('span', null, h('i', { className: 'mt-led', 'data-link': displayPortLink(device, port) }), h('b', null, port.name.slice(prefix.length))))
    }
    function enclosure(device, banks) {
      const cards = banks.flatMap(bank => bank.cards).filter(card => card.name)
      const count = cards.filter(card => card.observed || card.ports.length).length
      // Project only the ends of cables onto the lip of the chassis. This
      // keeps lines clear of every other slot, including cards on lower rows.
      const ends = portsOnFace => portsOnFace.flatMap(port => {
        const end = { deviceId: device.id, portId: port.id }
        const key = socketKey(end)
        const index = socketIndex.get(key)
        if (index === undefined && !sameSocket(source, end) && !sameSocket(ghost?.b, end)) return []
        return [h('button', { key, type: 'button', className: 'mt-termination', disabled: busy,
          title: text(end), 'aria-label': '定位 ' + text(end), 'data-lit': index === focus || sameSocket(source, end),
          onClick: () => choose(end), onMouseEnter: () => setHover(index ?? null), onMouseLeave: () => setHover(null) },
          h('i', { 'data-socket': key }), h('span', null, ports.get(key).name))]
      })
      const bay = card => {
        const info = cardObservation(device, card)
        return h('section', { className: 'mt-bay', key: card.name, 'data-bay': card.name,
          'data-empty': !info.present, 'aria-label': card.name || card.label, title: info.detail },
          h('header', null, h('b', { title: card.name }, card.label),
            h('span', null, info.label)),
          info.state && h('small', { className: 'mt-bay-state' }, info.state),
          card.ports.length ? h('div', { className: 'mt-face' }, card.ports.map(port => {
            const prefix = card.name && fullPortName(port.name, card.name) === port.name ? card.name + '.' : ''
            return portButton(device, port, prefix, true)
          })) : info.present ? h('small', { className: 'mt-bay-state' }, '未采到端口')
            : h('div', { className: 'mt-blank', 'aria-hidden': true }))
      }
      const caption = h('div', { className: 'mt-caption' }, manualDeviceImage(h, device), h('h4', { title: device.name }, device.name),
        h('span', { title: device.model }, device.model === '2288H' ? 'FusionServer Pro' : device.model),
        h('small', null, cards.length + ' 槽 · ' + count + ' 张卡 · ' + device.ports.length + ' 口'))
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
              h('div', { className: 'mt-face' }, group.map(p => portButton(device, p, prefix, true))))))
        }
        const renderSlot = name => bay({ ...slots.get(name), label: name.split('.').pop() })
        const terminals = ends(device.ports)
        // Keep the cable anchors outside the scrollable face. Panning a dense
        // panel only moves the jacks; the wiring layer still has one anchor per end.
        return h('section', { className: 'mt-node mt-enclosure mt-dorado', key: device.id, 'data-device': device.name,
          'data-kind': device.kind, 'data-layout': model.layout, 'aria-label': device.name,
          style: { '--terminations': terminals.length } },
          caption,
          extra.length > 0 && h('div', { className: 'mt-extra' }, h('strong', null, '独立端口'),
            h('div', { className: 'mt-face' }, extra.map(p => portButton(device, p, '', true)))),
          doradoPanel(h, model, renderSlot, onboard),
          h('div', { className: 'mt-terminations' }, terminals))
      }
      const groups = banks.map(bank => ({ ...bank, ends: ends(bank.cards.flatMap(card => card.ports)) }))
      const width = Math.max(...groups.map(b => b.ends.length)) * groups.length
      return h('section', { className: 'mt-node mt-enclosure', key: device.id, 'data-device': device.name,
        'data-kind': device.kind, 'aria-label': device.name, style: { '--terminations': width, minWidth: groups.length * 273 + 24 } },
        caption,
        h('div', { className: 'mt-controllers' }, groups.map(bank =>
          h('div', { className: 'mt-controller', key: bank.name || bank.cards[0].name, 'data-controller': bank.name },
            h('div', { className: 'mt-terminations' },
              bank.name && h('strong', null, '控制器 ' + bank.name),
              bank.ends),
            h('div', { className: 'mt-cage' }, bank.cards.map(bay))))))
    }
    function node({ device, slots, overflow, banks }) {
      if (banks) return enclosure(device, banks)
      const prefix = device.ports[0]?.name.match(/^.+[./:]/)?.[0] || ''
      const common = prefix && device.ports.every(p => p.name.startsWith(prefix) && p.name.length > prefix.length) ? prefix : ''
      const sub = [device.model === '2288H' ? 'FusionServer Pro' : device.model || kinds[device.kind], common.slice(0, -1)].filter(Boolean).join(' · ')
      return h('section', {
        className: 'mt-node', 'data-kind': device.kind, 'data-device': device.name,
        key: device.id, 'aria-label': device.name, style: { '--count': slots.length },
      },
      h('div', { className: 'mt-node-title' }, manualDeviceImage(h, device),
        h('div', null, h('h4', { title: device.name }, device.name), h('span', { title: sub }, sub))),
      h('div', { className: 'mt-jacks', role: 'group', 'aria-label': device.name + ' 端口' },
        slots.map(port => portButton(device, port, common)),
        overflow.length > 0 && h('label', { className: 'mt-overflow' }, '+' + overflow.length,
          h('select', { 'aria-label': device.name + ' 更多端口', disabled: busy, value: '',
            onChange: e => e.target.value && choose({ deviceId: device.id, portId: e.target.value }) },
          h('option', { disabled: true, value: '' }, '更多端口'),
          overflow.map(p => h('option', { key: p.id, value: p.id }, p.name + ' · ' + portObservationText(device, p)))))))
    }
    const row = (banks, top) => banks.length ? h('div', { className: 'mt-row' + (top ? ' mt-top' : '') },
      banks.map(node)) : null
    function lightSummary(wire, detailed = false) {
      return [wire.a, wire.b].map(end => {
        const ref = value(end)
        if (!ref) return '未知'
        const state = lights[displayPortLink(ref.device, ref.port)]
        if (ref.port.observed) return detailed ? state + ' · ' + portObservationText(ref.device, ref.port) : state
        return state === '未知' ? state : '手动 ' + state
      }).join('  /  ')
    }
    const action = (name, onClick, props) => h('button', { type: 'button', onClick, disabled: busy, ...props }, name)
    let headline = note?.message || note || '点选两个端口，记录接线'
    const status = source ? '' : line ? lightSummary(line, true) : note?.status || ''
    let detail = status ? '两端状态  ' + status : '点线或已接端口，可改接或移除'
    if (source) {
      headline = replacing ? '改接 ' + text(replacing) : text(source) + '  →  选择对端'
      detail = replacing ? '保留 ' + text(source) + '，选好新端口后换线' : '带加号的端口可选，按 Esc 取消'
      if (!devices.some(d => d.id !== source.deviceId && d.ports.some(p => !socketIndex.has(socketKey({ deviceId: d.id, portId: p.id }))))) detail = '其他设备没有可选端口'
      const ref = value(source)
      if (ref?.port.observed) detail = portObservationText(ref.device, ref.port) + ' · ' + detail
    } else if (line) {
      headline = label(line)
    }
    const replace = end => action('改接 ' + (value(end)?.name || '端口'), () => {
      setSource(otherSocket(line, end)); setHover(null); setWarning('')
    }, { 'aria-label': '改接 ' + text(end), title: '改接 ' + text(end) })
    return h('div', { className: 'mt-map' + (hasChassis ? ' mt-has-chassis' : ''), 'data-testid': 'mt-wiring' },
      h('div', { className: 'mt-scroll' },
        h('div', { className: 'mt-scene', onClick: e => { if (!e.target.closest('button,select,label')) reset() } },
          row(rows[0], true),
          h('div', { className: 'mt-gap', ref: gap, style: { '--line-count': links.length } }),
          row(rows[1], false),
          h(WireLayer, { gap, rows, links, ghost, focus, onPick: inspect, onHover: setHover, busy }))),
      h('div', { className: 'mt-legend' },
        action(links.length + ' 条接线 ' + (list ? '⌃' : '⌄'), () => setList(!list), { 'aria-expanded': list, 'aria-label': '接线清单' }),
        h('div', null, devices.some(d => d.discovery) ? '端口状态' : '手动标注', Object.keys(lights).map(k => h('span', { key: k },
          h('i', { className: 'mt-led', 'data-link': k }), lights[k])))),
      list && h('div', { className: 'mt-lines', 'aria-label': '接线清单' },
        !links.length ? '还没有接线' : links.map((wire, i) => action(
          h(React.Fragment, null, h('span', null, label(wire)), h('small', null, lightSummary(wire))),
          () => inspect(i), { key: i, onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(null) }))),
      h('div', { className: 'mt-dock' },
        h('div', { role: 'status' }, h('strong', null, headline), h('small', { 'data-down': status.includes('Down') }, detail)),
        h('div', { className: 'mt-actions' }, source ? action('取消', reset) : line ? h(React.Fragment, null,
          replace(line.a), replace(line.b),
          action('移除接线', () => change(links.filter(l => l !== line), '已移除 ' + label(line)), { className: 'mt-danger' }),
          action('完成', reset)) : action('撤销', () => { reset(); onUndo() }, { disabled: busy || !canUndo })),
        warning && h('div', { className: 'mt-warn', role: 'alert' }, warning)))
  }
}
