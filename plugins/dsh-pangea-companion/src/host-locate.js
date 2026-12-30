import { waitMark } from './verification-motion.js'
export function canIdentify(device, port) {
  const scan = device?.hostDiscovery
  const seen = port?.hostObserved
  return !!(device?.kind === 'host' && scan?.profile?.ip && scan.profile.ip === device.address &&
    !scan.system?.virtual && device.model !== 'virtual' && seen?.kind === 'physical' && !seen.wwpn &&
    seen.name && seen.collectedAt === scan.collectedAt)
}

const api = '/api/pangea-companion/environments'
const durations = [[0, '持续闪灯'], [15, '15 秒'], [300, '5 分钟'], [900, '15 分钟']]

export function createPortLocator(React, request) {
  const h = React.createElement
  function Selector({ start, disabled, name }) {
    const [seconds, choose] = React.useState(0)
    return h('span', { className: 'hp-locator' },
      h('select', { value: seconds, disabled, 'aria-label': '闪灯时长', onChange: e => choose(Number(e.target.value)) },
        durations.map(([n, text]) => h('option', { key: n, value: n }, text))),
      h('button', { type: 'button', className: 'md-btn md-use', disabled,
        onClick: e => { e.stopPropagation(); start(seconds) }, title: seconds ? '可提前停止' : '持续到手动停止或 SSH 会话结束',
        'aria-label': '闪灯定位 ' + name, 'data-testid': 'host-locate' }, '闪灯定位'))
  }

  // All entry points share one list. Opening a new view recovers active handles
  // from the desktop service, independently of any saved wiring snapshot.
  return function useLights(visible) {
    const [rows, setRows] = React.useState([])
    const [message, notify] = React.useState(null)
    const [sending, setPending] = React.useState(null)
    const pending = Boolean(sending)
    const counter = React.useRef(0)
    const running = React.useRef(false)
    const accept = result => {
      const ended = result.ended?.at(-1)
      if (ended) notify({ text: ended.nic + ' · ' + ended.message })
      setRows(result.lights || [])
    }
    async function send(data) {
      if (running.current) return
      running.current = true
      ++counter.current
      setPending(data)
      notify(null)
      try {
        const response = await request(api, { method: 'POST', body: JSON.stringify(data) })
        accept(response)
      } catch (error) {
        notify({ error: true, text: error.message || '无法更新网口闪灯状态。' })
        // The request may have reached the service even if the response was lost.
        try { setRows((await request(api + '?host_lights=1')).lights || []) } catch {}
      } finally {
        setPending(false)
        running.current = false
      }
    }
    React.useEffect(() => {
      if (!visible || pending || !rows.length) return
      let closed = false
      let timeout
      async function check() {
        const seq = counter.current
        try {
          const result = await request(api + '?host_lights=1')
          if (!closed && seq === counter.current) {
            accept(result)
            if (!result.ended?.length) notify(cur => cur?.offline ? null : cur)
          }
        } catch {
          if (!closed && seq === counter.current) notify({ error: true, offline: true, text: '暂时无法读取闪灯状态，正在重试。' })
        }
        if (!closed) timeout = setTimeout(check, 3000)
      }
      timeout = setTimeout(check, 1000)
      return () => { closed = true; clearTimeout(timeout) }
    }, [visible, pending, rows.length])

    function stop(row) {
      return h('button', { type: 'button', className: 'md-btn', disabled: pending, 'aria-label': '停止闪灯 ' + row.nic,
        onClick: e => { e.stopPropagation(); send({ action: 'stop_host_light', id: row.id }) } }, '停止闪灯')
    }
    const banner = h(React.Fragment, null,
      sending?.action === 'identify_host_port' &&
        h('div', { role: 'status', className: 'mt-message' }, waitMark(h), '正在请求网口闪灯 · ' + sending.nic),
      rows.map(row => {
      const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(row.startedAt)) / 60000))
      const duration = durations.find(([seconds]) => seconds === row.seconds)?.[1] || '持续闪灯'
      return h('div', { className: 'mt-message hp-active', role: 'status', key: row.id },
        h('span', null, waitMark(h, sending?.id === row.id ? 'stopping' : message?.offline ? 'queued' : 'working'), h('b', null, row.ip + ' · ' + row.nic), '　', row.simulated ? '模拟定位 · ' : '',
          duration, row.seconds ? '后自动停止' : ' · 手动停止', minutes > 0 ? ' · 已运行 ' + minutes + ' 分钟' : ''), stop(row))
    }), message && h('div', { className: 'mt-message' + (message.error ? '' : ' hp-done'), role: message.error ? 'alert' : 'status' },
      h('span', null, message.text), h('button', { type: 'button', onClick: () => notify(null) }, '关闭')))
    function renderLocate(device, port, disabled) {
      if (!canIdentify(device, port)) return null
      const { id, ip } = device.hostDiscovery.profile
      const { name: nic, bdf } = port.hostObserved
      const row = rows.find(r => r.ip === ip)
      if (row?.nic === nic) return h('span', { className: 'hp-locator' }, stop(row))
      return h(Selector, { key: device.id + '/' + port.id, disabled: !!disabled || pending, name: nic,
        start: seconds => send({ action: 'identify_host_port', profile: { id, ip }, nic, bdf, seconds }) })
    }
    return { renderLocate, banner, restore: data => setRows(data.lights || []) }
  }
}

export const locatorStyle = `
.hp-locator { display:inline-flex; align-items:center; flex-wrap:wrap; gap:6px; max-width:100%; }
.hp-locator select, .mt-devices .md-card .hp-locator select { width:auto; color:#25423c; font-size:13px; padding:6px 8px; background:#fff; border:1px solid #cadad5; border-radius:7px; min-height:34px; }
.mt-shell .mt-message:is(.hp-active,.hp-done) { background:#e7f6ef; color:#1c574a; font-size:13px; }
.mt-shell .hp-active span { min-width:150px; overflow-wrap:anywhere; }
.mt-shell .hp-active button { color:#124f41; }
.mt-shell .hp-active b::before, .hp-locator button[data-testid=host-locate]::before { content:""; display:inline-block; width:7px; height:7px; border-radius:50%; background:#258876; box-shadow:0 0 0 3px #268b7622; margin-right:7px; }
.mt-shell .hp-active b::before { animation:hp-light 1s ease-in-out infinite alternate; }
@keyframes hp-light { from { opacity:.3 } to { opacity:1 } }
@media(prefers-reduced-motion:reduce) { .mt-shell .hp-active b::before { animation:none; } }
`
