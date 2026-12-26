// Both the equipment editor and the wiring canvas use this physical order.
// Labels A/B describe the rear elevation. They never infer ownership from BoardId.
export const doradoPanelCss = `
  .dp-scroll { max-width:100%; min-width:0; width:100%; overflow-x:auto; padding:3px 2px 6px; container-type:inline-size; }
  .dp-scroll .dp-pan { display:none; position:sticky; left:2px; font-size:12px; color:#506563; padding:0 0 5px; }
  @container(max-width:519px) { .dp-scroll .dp-pan { display:block; } }
  @container(max-width:759px) { .dp-scroll .dp-pan.dp-wide { display:block; } }
  .dp-rack { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; min-width:var(--dp-min-width,520px);
    background:#35454b; padding:5px; border:1px solid #27363b; box-shadow:inset 0 0 0 1px #718287; border-radius:5px; }
  .dp-rack.dp-matrix { min-width:var(--dp-min-width,760px); }
  .dp-tier { display:flex; align-items:stretch; gap:4px; min-width:0; }
  .dp-tier+.dp-tier { border-top:2px solid #192b2f; padding-top:5px; }
  .dp-grid { flex:1 1 0; min-width:0; display:grid; align-items:stretch; gap:3px; }
  .dp-cell { min-width:0; display:grid; grid-template-columns:minmax(0,1fr); position:relative; }
  .dp-label,.dp-fixed,.dp-power { display:flex; flex-direction:column; flex-shrink:0; align-items:center;
    justify-content:space-evenly; background:#495e65; color:#eef4f3; border-radius:2px; text-align:center; gap:5px;
    padding:6px 2px; font:500 11px/1.3 "Segoe UI","Microsoft YaHei UI",sans-serif; }
  .dp-label { width:25px; font-size:16px; justify-content:space-between; background:#61767a; }
  .dp-label::before,.dp-label::after { content:""; background:#243338; width:7px; height:7px; border-radius:50%; box-shadow:0 1px #a9b5b8; }
  .dp-fixed { width:17%; min-width:80px; max-width:160px; }
  .dp-admin { display:flex; gap:4px; justify-content:center; width:100%; }
  .dp-admin i { width:22%; max-width:21px; height:14px; border:1px solid #a5b7bc; border-radius:1px;
    background:#15252a; box-shadow:inset 0 -3px #30474c; }
  .dp-power { width:10%; max-width:96px; min-width:53px; color:#d4e2e4; }
  .dp-fan { flex:none; width:32px; height:32px; border-radius:50%; border:2px solid #90a5a8;
    background:radial-gradient(circle,#263539 0 22%,transparent 24%),repeating-conic-gradient(#182628 0deg 33deg,#84999c 34deg 43deg,#182628 44deg 45deg); }
  .dp-matrix .dp-fixed { width:38px; min-width:38px; }
  .dp-matrix .dp-admin { flex-direction:column; align-items:center; }
  .dp-matrix .dp-admin i { width:19px; }
  .dp-matrix .dp-power { flex-basis:7%; }
`

export function doradoPanel(h, model, renderSlot, renderOnboard) {
  const matrix = model.layout === 'matrix'
  const rowsPerTier = matrix ? 1 : model.rows.length / 2
  const admin = () => h('div', { className: 'dp-admin', 'aria-hidden': true }, h('i'), h('i'), h('i'))
  const fan = () => h('span', { className: 'dp-fan', 'aria-hidden': true })
  const tiers = []
  for (let start = 0; start < model.rows.length; start += rowsPerTier) {
    const index = start / rowsPerTier
    const ctrl = matrix ? '' : ['A', 'B'][index]
    const rows = model.rows.slice(start, start + rowsPerTier)
    const sideNames = (model.onboardSidePorts ?? model.onboardPorts ?? []).filter(name => name.startsWith(ctrl + '.'))
    const separateAdmin = rows.some((row, r) => row.includes('') && !model.onboardRows[start + r].length)
    const side = h('div', { className: 'dp-fixed' },
      matrix ? 'SMM ' + index : separateAdmin ? null : '管理 · 维护 · 串口', !separateAdmin && admin(),
      sideNames.length ? renderOnboard(ctrl, sideNames) : !matrix && h('span', { title: model.onboard }, '板载接口'))
    tiers.push(h('div', { className: 'dp-tier', key: start, 'data-controller': ctrl || undefined },
      !matrix && h('div', { className: 'dp-label' }, ctrl),
      !matrix && side,
      h('div', { className: 'dp-grid', style: { gridTemplateColumns: 'repeat(' + rows[0].length + ', minmax(0, 1fr))' } },
        rows.map((row, r) => row.map((name, col) => h('div', { key: name || 'fixed-' + col, className: 'dp-cell' },
          name ? renderSlot(name) : model.onboardRows[start + r].length
            ? renderOnboard(ctrl, model.onboardRows[start + r])
            : h('div', { className: 'dp-fixed', style: { width: '100%', maxWidth: 'none' } }, '管理 · 维护 · 串口', admin()))))),
      matrix && side,
      h('div', { className: 'dp-power' }, fan(), matrix ? fan() : '电源 BBU')))
  }
  return h('div', { className: 'dp-scroll', role: 'group', 'aria-label': model.label + ' 接口面', tabIndex: 0 },
    h('span', { className: 'dp-pan' + (matrix ? ' dp-wide' : '') }, '左右滑动查看全部槽位'),
    h('div', { className: 'dp-rack' + (matrix ? ' dp-matrix' : '') }, tiers))
}
