import { rackSignals, useTopologyPan } from './topology-map.js'
import { bundleRoutes } from './topology-routes.js'
import { miniRack, miniCss } from './topology-mini.js'
import { wireNumber } from './manual-wiring.js'

const chassis = { host: [236, 348, 126], switch: [334, 650, 119], array: [384, 960, 176] }
const colors = ['#1664d8', '#007e77', '#c45137', '#a46212', '#23688d']
function scene(devices, groups, viewport) {
  const rows = Object.keys(chassis).map(kind => devices.filter(d => d.kind === kind)).filter(row => row.length)
  const gap = 20
  const width = Math.max(720, Math.min(1536, viewport), ...rows.map(row =>
    80 + row.length * (chassis[row[0].kind][0] + gap) - gap))
  let top = 18
  const boxes = rows.flatMap(row => {
    const [, max, height] = chassis[row[0].kind]
    const cell = (width - 80 + gap) / row.length
    const result = row.map(({ id }, i) => {
      const w = Math.min(max, cell - gap)
      return { id, width: w, height, left: width / 2 + (i - (row.length - 1) / 2) * cell - w / 2, top }
    })
    top += height + 116
    return result
  })
  const height = top + 18 - (rows.length > 1 || !groups.length ? 116 : 0)
  const legend = new Map(devices.filter(d => d.kind === 'switch').map((d, i) => [d.id, colors[i % colors.length]]))
  const entries = groups.map(g => {
    const ctrl = [g.fromController, g.toController].filter(Boolean).join('→')
    const label = (ctrl ? ctrl + ' 控 · ' : '') + g.lines.length + ' 根' +
      (g.abnormal ? ' · ' + g.abnormal + (g.abnormal === g.down ? ' DOWN' : ' 异常') : '')
    const labelWidth = Math.max(62, 20 + [...label].reduce((n, ch) => n + (/[^\x00-\x7f]/.test(ch) ? 14 : 9), 0))
    const color = g.abnormal ? '#be2d44' : legend.get(g.from.id) || legend.get(g.to.id) || '#376ab0'
    return { key: g.key, from: g.from, to: g.to, priority: g.abnormal ? 1 : 0, labelWidth, label, color }
  })
  return { boxes, width, height, legend, entries, paths: bundleRoutes(boxes, entries, width) }
}

export function createBundleCanvas(React) {
  const h = React.createElement
  const rack = (d, box, chosen, muted, color, count, total, inspect, busy) => {
    const model = d.model && d.model !== 'auto' ? d.model : d.hostDiscovery?.system?.product
    const { down, failed } = rackSignals(d)
    const { id, ...style } = box
    const detail = [d.name, model, '共 ' + total + ' 根完整接线', count !== total && '当前显示 ' + count + ' 根', failed ? '采集失败 · 状态未知' : down ? down + ' 个端口 DOWN' : ''].filter(Boolean).join(' · ')
    return h('button', { type: 'button', className: 'bo-card', key: id, style, 'data-device': id, disabled: busy,
      'aria-label': '聚焦 ' + d.name, 'aria-pressed': chosen, 'data-muted': muted, title: detail, onClick: () => inspect(id) },
    h('span', { className: 'bo-head' }, color && h('i', { style: { background: color } }),
      h('strong', null, d.name), h('span', null, model), h('b', { 'data-alert': !!(down || failed) }, failed ? '采集失败' : down ? down + ' DOWN' : count === total ? count + ' 根线' : count + ' / ' + total + ' 根')),
    miniRack(h, d))
  }
  return function BundleCanvas({ devices, groups, totals, chosen, inspect, title, busy, onGroup, camera, list }) {
    const view = React.useRef(null)
    const [size, setSize] = React.useState({ w: 1200, h: 690 })
    const [zoom, setZoom] = React.useState(camera.current.zoom)
    const [hover, setHover] = React.useState(null)
    React.useLayoutEffect(() => {
      const el = view.current
      const measure = () => {
        const w = el.clientWidth, h = el.clientHeight
        if (w && h) setSize(prev => prev.w === w && prev.h === h ? prev : { w, h })
      }
      measure()
      if (typeof ResizeObserver !== 'function') return
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }, [])
    const layout = React.useMemo(() => scene(devices, groups, size.w), [devices, groups, size.w])
    const { boxes, width, height, legend, entries, paths } = layout
    const fit = Math.min(1, (size.w - 2) / width, (size.h - 2) / height)
    const scale = zoom === 'fit' ? fit : zoom || Math.max(.72, fit)
    const clipped = paths.filter(p => !p.label).length
    const counts = new Map()
    for (const g of groups) for (const d of [g.from, g.to]) counts.set(d.id, (counts.get(d.id) || 0) + g.lines.length)
    React.useLayoutEffect(() => {
      const el = view.current
      el.scrollLeft = camera.current.left || 0
      el.scrollTop = camera.current.top || 0
      if (camera.current.target !== chosen?.id) {
        camera.current.target = chosen?.id
        const target = el.querySelector('.bo-card[aria-pressed=true]')
        if (!target) return
        const rect = target.getBoundingClientRect(), viewport = el.getBoundingClientRect()
        if (rect.left < viewport.left || rect.right > viewport.right)
          el.scrollLeft += rect.left + rect.width / 2 - viewport.left - el.clientWidth / 2
        if (rect.top < viewport.top + 30 || rect.bottom > viewport.bottom - 30)
          el.scrollTop += rect.top + rect.height / 2 - viewport.top - el.clientHeight / 2
        camera.current.left = el.scrollLeft
        camera.current.top = el.scrollTop
      }
    }, [size, scale, camera, chosen?.id])
    const change = value => {
      const el = view.current
      const delta = value === 'fit' ? 0 : value / scale
      camera.current = { zoom: value, target: chosen?.id, left: (el.scrollLeft + size.w / 2) * delta - size.w / 2,
        top: (el.scrollTop + size.h / 2) * delta - size.h / 2 }
      setZoom(value)
    }
    const pan = {
      ...useTopologyPan(React),
      onScroll(e) { camera.current.left = e.currentTarget.scrollLeft; camera.current.top = e.currentTarget.scrollTop },
    }
    const wires = [], badges = []
    paths.forEach(({ a, b, path, label }, i) => {
      if (!path) return
      const g = groups[i], entry = entries[i], selected = hover === g.key
      const text = title(g)
      const hot = { onMouseEnter: () => setHover(g.key), onMouseLeave: () => setHover(null),
        onClick: () => !busy && onGroup(g), key: g.key }
      const strokeWidth = (selected ? 3 : 1.8) + Math.min(3.6, Math.sqrt(g.lines.length))
      wires.push(h('g', { key: g.key, 'data-trace': g.key, stroke: entry.color, opacity: hover && !selected ? .24 : 1 },
        h('path', { d: path, stroke: 'white', strokeWidth: strokeWidth + 3 }),
        h('path', { d: path, strokeWidth, strokeDasharray: g.abnormal ? '8 5' : undefined }),
        [a, b].map(({ x, y }, j) => h('circle', { key: j, cx: x, cy: y, r: 4, fill: entry.color })),
        h('path', { ...hot, d: path, className: 'bo-hit' }, h('title', null, text))))
      if (label) badges.push(h('button', { ...hot, type: 'button', title: text, 'aria-label': text, disabled: busy,
        onFocus: hot.onMouseEnter, onBlur: hot.onMouseLeave, 'data-group': g.key, 'data-alert': !!g.abnormal,
        'data-wires': g.lines.map(l => '#' + wireNumber(l.index)).join(' '), className: 'bo-tag',
        style: { left: label.x, top: label.y, width: entry.labelWidth, '--cable': entry.color } }, entry.label))
    })
    const zoomBtn = (name, label, value, disabled) => h('button', { type: 'button', 'aria-label': name, title: name,
      disabled, onClick: () => change(value) }, label)
    return h(React.Fragment, null,
      h('div', { ref: view, className: 'bo-scroll', ...pan },
        h('div', { className: 'bo-stage', style: { width: width * scale, height: height * scale } },
          h('div', { className: 'bo-canvas', style: { width, height, transform: 'scale(' + scale + ')' } },
            boxes.map(box => rack(devices.find(d => d.id === box.id), box, chosen?.id === box.id,
              !!groups.length && !counts.has(box.id), legend.get(box.id), counts.get(box.id) || 0, totals.get(box.id) || 0, inspect, busy)),
            h('svg', { width, height, fill: 'none', strokeLinecap: 'round', 'aria-hidden': true }, wires), badges))),
      h('div', { className: 'bo-scale' },
        clipped ? h('button', { type: 'button', onClick: list }, clipped + ' 组标签已折叠，查看清单') :
          h('span', null, groups.length ? '点设备聚焦，点线束展开两端卡槽。红色虚线标记异常组。' : '当前范围没有接线组，可选择两端接线。'),
        zoomBtn('缩小总览', '−', Math.max(.35, scale - .15), scale <= .35),
        h('output', null, Math.round(scale * 100) + '%'),
        zoomBtn('放大总览', '+', Math.min(2, scale + .15), scale >= 2),
        zoomBtn('适应画布', '适应画布', 'fit')))
  }
}

export const canvasCss = `
  .bo-scroll { flex:1; display:flex; min-height:0; overflow:auto; scrollbar-width:thin; cursor:grab; user-select:none;
    background:radial-gradient(#cdddec 1px,transparent 1px) 0 0/16px 16px,#f7faff }
  .bo-scroll:active { cursor:grabbing }
  .bo-stage { position:relative; flex:none; margin:auto; overflow:clip }
  .bo-canvas { position:absolute; top:0; left:0; transform-origin:0 0 }
  .bo-canvas>svg { position:absolute; inset:0; pointer-events:none; overflow:visible }
  .bo-hit { stroke:transparent; stroke-width:14; pointer-events:stroke; cursor:pointer }
  .mt-work .bo-canvas .bo-tag { position:absolute; transform:translate(-50%,-50%); height:28px; min-height:28px;
    font-size:13px; font-weight:600; line-height:1; white-space:nowrap; padding:0; color:var(--cable); border-color:var(--cable);
    background:white; border-radius:7px; box-shadow:0 0 0 2px #f7faff }
  .mt-work .bo-canvas .bo-tag:is([data-alert=true],:hover:enabled,:focus-visible) { background:var(--cable); border-color:var(--cable); color:#fff }
  .mt-work .bo-canvas .bo-tag[data-alert=true]:hover:enabled { background:#932038 }
  .mt-work .bo-canvas .bo-card { box-sizing:border-box; position:absolute; display:grid; grid-template-rows:23px auto;
    text-align:left; padding:5px 7px 7px; gap:4px; border:1px solid #b5cbe0; border-radius:11px;
    color:#18344d; background:white; box-shadow:0 2px 3px #133e6710 }
  .mt-work .bo-canvas .bo-card:is([aria-pressed=true],:hover:enabled) { background:#eef6ff; border-color:#2876da; box-shadow:0 0 0 2px #97bcea66 }
  .bo-card[data-muted=true]:not(:hover) { opacity:.48 }
  .bo-card .bo-head { display:flex; gap:9px; align-items:center; min-width:0; padding:0 4px }
  .bo-head i { height:9px; width:9px; border-radius:50%; flex:none }
  .bo-head :is(strong,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0 }
  .bo-head strong { font-size:15px; font-weight:620; max-width:70%; flex-shrink:.3 }
  .bo-head span { font-size:12px; color:#536c87 }
  .bo-head b { flex:none; margin-left:auto; color:#3b5877; background:#eff4fa; border-radius:5px; padding:2px 9px; font-weight:600; font-size:12px; line-height:1.5 }
  .bo-head b[data-alert=true] { color:#ae1b33; background:#ffeff0 }
  .mt-work .bo-scale { border-top:1px solid var(--edge); padding:5px 12px; display:flex; align-items:center; gap:6px; color:#51677f; font-size:12px }
  .mt-work .bo-scale>:first-child { margin-right:auto }
  .mt-work .bo-scale button { min-height:26px; font-size:12px; padding:2px 9px; line-height:18px; border-radius:5px }
  .bo-scale output { min-width:42px; text-align:center }
  ${miniCss}
`
