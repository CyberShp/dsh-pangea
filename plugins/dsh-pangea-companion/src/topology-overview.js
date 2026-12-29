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

export function createBundleOverview(React) {
  const h = React.createElement
  return function BundleOverview({ devices, model, scope, update, filter, busy, onGroup, onPair, onMissing, onDevice }) {
    const [picking, setPicking] = React.useState(false)
    const [pair, setPair] = React.useState([])
    const chosen = devices.find(d => d.id === scope.device)
    const inspect = id => update({ ...scope, device: id === chosen?.id ? '' : id })
    const groups = model.groups.filter(g => (!scope.faults || g.abnormal) &&
      (!chosen || g.from === chosen || g.to === chosen) && (!filter || g.lines.some(l => filter.has(l.index))))
    const missing = model.missing.filter(i => !filter || filter.has(i))
    const count = groups.reduce((n, g) => n + g.lines.length, 0)
    const faults = model.groups.filter(g => g.abnormal).length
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
      button('全部设备', () => update({}), { 'aria-pressed': !chosen && !scope.faults }),
      button('只看异常组 · ' + faults, () => update({ ...scope, faults: !scope.faults }), { 'aria-pressed': !!scope.faults, 'data-alert': true }),
      selectDevice('聚焦设备', chosen?.id, inspect),
      chosen && button('查看端口', () => onDevice(chosen)),
      h('span', { className: 'bo-count' }, groups.length + ' 组 · ' + count + ' 根' + (filter ? '（含匹配接线的整组）' : '')),
      !!missing.length && button('缺失端口 · ' + missing.length, () => onMissing(missing[0]), { 'data-alert': true }),
      button('选择两端接线', () => { setPair([chosen?.id, '']); setPicking(!picking) }, { className: 'mt-primary', disabled: busy || devices.length < 2 }))
    const rows = h('div', { className: 'bo-list' },
      !groups.length && h('p', null, '当前范围没有接线组。可切换设备或选择两端接线。'),
      groups.map(g => button(h(React.Fragment, null,
        h('b', null, groupName(g)), h('span', null, summary(g)),
        h('small', null, g.lines.slice(0, 6).map(l => '#' + wireNumber(l.index)).join('　') + (g.lines.length > 6 ? ' …' : ''))),
      () => onGroup(g), { key: g.key, 'data-group': g.key, 'data-alert': !!g.abnormal, title: groupName(g) + ' · ' + summary(g) })))
    return h('section', { className: 'bo-overview', 'aria-label': '线束总览' }, toolbar, pairPicker, rows)
  }
}

export const overviewCss = `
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
  .mt-work .bo-list button b { font-weight:600 }
  .mt-work .bo-list button small { grid-column:1/-1; font-size:12px; color:#586c81 }
  .mt-work .bo-list [data-alert=true] span { color:#b21d35 }
  .mt-work .bo-local { margin:0 18px 9px; border:1px solid var(--edge); border-radius:9px }
  .mt-work .bo-local b { max-width:53%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  @container (max-width:1180px) { .mt-work :is(.bo-overview,.bo-local) { margin-inline:10px } }
`
