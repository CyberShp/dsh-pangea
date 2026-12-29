import { createBundleCanvas, canvasCss } from './topology-canvas.js'
import { bundleZones } from './topology-zones.js'
import { wireNumber } from './manual-wiring.js'

export function groupName(group) {
  const title = (device, controller) => device.name + (controller ? ' · ' + controller + ' 控' : '')
  return title(group.from, group.fromController) + ' ↔ ' + title(group.to, group.toController)
}

function summary(group) {
  const { down, abnormal, lines } = group
  return lines.length + ' 根' + (down ? ' · ' + down + ' DOWN' : '') +
    (abnormal > down ? ' · 另 ' + (abnormal - down) + ' 异常' : '')
}

export function overviewModel(devices, model, scope, filter) {
  const zones = devices.length > 8 ? bundleZones(devices, model.groups) : []
  const chosen = devices.find(d => d.id === scope.device)
  const defaultZone = devices.length > 20 ? 'zones' : zones[0]?.id
  const target = chosen ? 'all' : scope.zone ?? (filter ? 'all' : defaultZone)
  const zone = zones.find(z => z.id === target)
  const base = zone?.groups || model.groups
  const eligible = base.filter(g => !chosen || g.from === chosen || g.to === chosen)
  const faults = eligible.filter(g => g.abnormal).length
  const navigation = eligible.filter(g => !scope.faults || g.abnormal)
  const groups = navigation.filter(g => !filter || g.lines.some(l => filter.has(l.index)))
  const visible = new Set(groups.flatMap(g => [g.from, g.to]))
  if (chosen) visible.add(chosen)
  const panel = zone?.devices || (zones.length && (chosen || filter || scope.faults) && visible.size
    ? devices.filter(d => visible.has(d)) : devices)
  const totals = new Map()
  for (const g of model.groups) for (const d of [g.from, g.to]) totals.set(d.id, (totals.get(d.id) || 0) + g.lines.length)
  return { zones, zone, chosen, faults, groups, navigation, panel, totals,
    partitioned: !!zones.length && target === 'zones' && !scope.list, missing: model.missing.filter(i => !filter || filter.has(i)) }
}

export function createBundleOverview(React) {
  const h = React.createElement
  const Canvas = createBundleCanvas(React)
  return function BundleOverview({ devices, model, scope, update, filter, busy, camera, onGroup, onPair, onMissing, onDevice }) {
    const [picking, setPicking] = React.useState(false)
    const [pair, setPair] = React.useState([])
    const { chosen, zones, zone, groups, panel, partitioned, missing, faults } = model
    const inspect = id => update({ ...scope, device: id === chosen?.id ? '' : id })
    const chooseZone = zone => update({ zone, faults: scope.faults })
    const count = groups.reduce((n, g) => n + g.lines.length, 0)
    const toggle = () => update({ ...scope, list: !scope.list })
    const title = g => groupName(g) + ' · ' + summary(g)
    const button = (text, onClick, props) => h('button', { type: 'button', disabled: busy, onClick, ...props }, text)
    const selectDevice = (label, id, onChange) => h('select', { 'aria-label': label, disabled: busy,
      value: id || '', onChange: e => onChange(e.target.value) },
      h('option', { value: '' }, label),
      devices.map(d => h('option', { value: d.id, key: d.id }, d.name)))
    const names = pair.map(id => devices.find(d => d.id === id))
    const pairPicker = picking && h('div', { className: 'bo-tools' },
      selectDevice('选择本端设备', pair[0], id => setPair([id, pair[1]])), '↔',
      selectDevice('选择对端设备', pair[1], id => setPair([pair[0], id])),
      button('打开卡槽图', () => onPair(names), { className: 'mt-primary', disabled: busy || !names[0] || !names[1] || names[0] === names[1] }),
      button('取消', () => setPicking(false)))
    const toolbar = h('div', { className: 'bo-tools' },
      !!zones.length && button('分区总览', () => update({ zone: 'zones' }), { 'aria-pressed': partitioned }),
      !!zones.length && !partitioned && h('select', { 'aria-label': '切换分区', value: zone?.id || 'all', disabled: busy,
        onChange: e => chooseZone(e.target.value) }, h('option', { value: 'all' }, '所有分区'),
        zones.map(z => h('option', { key: z.id, value: z.id }, z.name))),
      button('全部设备', () => update({ zone: 'all' }), { 'aria-pressed': !chosen && !scope.faults && !zone && !partitioned }),
      button('只看异常组 · ' + faults, () => update({ ...scope, faults: !scope.faults }), { 'aria-pressed': !!scope.faults, 'data-alert': true }),
      selectDevice('聚焦设备', chosen?.id, inspect),
      chosen && button('查看端口', () => onDevice(chosen)),
      h('span', { className: 'bo-count' }, groups.length + ' 组 · ' + count + ' 根' + (filter ? '（含匹配接线的整组）' : '')),
      !!missing.length && button('缺失端口 · ' + missing.length, () => onMissing(missing[0]), { 'data-alert': true }),
      button(scope.list ? '返回图示' : '线束清单', toggle),
      button('选择两端接线', () => { setPair([chosen?.id, '']); setPicking(!picking) }, { className: 'mt-primary', disabled: busy || devices.length < 2 }))
    const inView = new Set(groups)
    const partitions = partitioned && h('div', { className: 'bo-list bo-zones' },
      zones.map(z => {
        const here = z.groups.filter(g => inView.has(g))
        if (!here.length && (scope.faults || filter)) return null
        const n = here.reduce((sum, g) => sum + g.lines.length, 0)
        const bad = here.filter(g => g.abnormal).length
        return button(h(React.Fragment, null, h('b', null, z.name), h('span', null, n + ' 根'),
          h('small', null, z.devices.map(d => d.name).join(' · ')),
          h('span', null, z.devices.length + ' 台设备 · ' + here.length + ' 组' + (bad ? ' · ' + bad + ' 组异常' : ''))),
        () => chooseZone(z.id), { key: z.id, 'data-zone': z.id, 'data-alert': !!bad })
      }), !groups.length && (scope.faults || filter) && h('p', null, '没有符合条件的接线组'))
    const rows = scope.list && h('div', { className: 'bo-list' },
      !groups.length && h('p', null, '当前范围没有接线组。可切换设备或选择两端接线。'),
      groups.map(g => button(h(React.Fragment, null,
        h('b', null, groupName(g)), h('span', null, summary(g)),
        h('small', null, g.lines.slice(0, 6).map(l => '#' + wireNumber(l.index)).join('　') + (g.lines.length > 6 ? ' …' : ''))),
      () => onGroup(g), { key: g.key, 'data-group': g.key, 'data-alert': !!g.abnormal, title: title(g) })))
    return h('section', { className: 'bo-overview', 'aria-label': '线束总览' }, toolbar, pairPicker,
      partitions || rows || h(Canvas, { devices: panel, groups, totals: model.totals, chosen, title, inspect, busy, onGroup, camera, list: toggle }))
  }
}

export const overviewCss = `
  ${canvasCss}
  .mt-work .bo-overview { margin:0 18px 16px; flex:1; min-width:0; min-height:0; display:flex; flex-direction:column;
    border:1px solid var(--edge); border-radius:12px; overflow:hidden; background:white; color:#21384d }
  .mt-work .bo-tools { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:8px 12px; background:white; border-bottom:1px solid var(--edge) }
  .mt-work .bo-tools :is(button,select) { font:inherit; font-size:13px; line-height:1.3; border-radius:6px; padding:5px 10px; min-height:31px }
  .mt-work .bo-tools select { border:1px solid var(--edge); color:#284259; background:white; max-width:180px }
  .mt-work .bo-tools button[aria-pressed=true] { color:#075fd4; border-color:#9ebde8; background:#eaf2ff }
  .mt-work .bo-tools button[data-alert=true] { color:#ac293b }
  .mt-work .bo-tools button[data-alert=true][aria-pressed=true] { border-color:#efb3ba; background:#fff0f1 }
  .mt-work .bo-count { color:#52667b; margin-right:auto; font-variant-numeric:tabular-nums }
  .mt-work .bo-list { min-height:0; overflow:auto; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,325px),1fr)); gap:10px;
    align-content:start; padding:12px; background:#f7faff; scrollbar-width:thin }
  .mt-work .bo-list button { display:grid; grid-template-columns:1fr auto; text-align:left; gap:7px; padding:12px; overflow-wrap:anywhere; font-size:13px; min-width:0 }
  .mt-work .bo-zones button { grid-template-rows:auto 1fr auto; gap:12px; border-radius:9px; padding:16px; align-items:start }
  .mt-work .bo-zones button span:last-child { grid-column:1/-1; font-size:12px; color:#315d8b }
  .mt-work .bo-zones button[data-alert=true] span:last-child { color:#b21d35 }
  .mt-work .bo-list button b { font-weight:600 }
  .mt-work .bo-list button small { grid-column:1/-1; font-size:12px; color:#586c81 }
  .mt-work .bo-list [data-alert=true] span { color:#b21d35 }
  .mt-work .bo-local { margin:0 18px 9px; border:1px solid var(--edge); border-radius:9px }
  .mt-work .bo-local button { display:inline-flex; align-items:center; gap:5px; white-space:nowrap }
  .mt-work .bo-local button>span { display:inline-flex }
  .mt-work .bo-local b { max-width:53%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  @container (max-width:1180px) { .mt-work :is(.bo-overview,.bo-local) { margin-inline:10px } }
`
