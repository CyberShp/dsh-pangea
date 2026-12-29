// Both the equipment editor and the wiring canvas use this physical order.
// Labels A/B describe the rear elevation. They never infer ownership from BoardId.
export const doradoPanelCss = `
  .dp-scroll { max-width:100%; min-width:0; width:100%; overflow-x:auto; padding:3px 2px 6px; container-type:inline-size; }
  .dp-scroll .dp-pan { display:none; position:sticky; left:2px; font-size:12px; color:#506563; padding:0 0 5px; }
  @container(max-width:519px) { .dp-scroll .dp-pan { display:block; } }
  @container(max-width:759px) { .dp-scroll .dp-pan.dp-wide { display:block; } }
  .dp-rack { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; min-width:var(--dp-min-width,520px);
    background:linear-gradient(#a7a9ab,#d4d6d7 45%,#a7aaac 50%,#d1d2d3 55%,#a5a7a9);
    padding:9px; border:1px solid #66696d; border-radius:5px; box-shadow:inset 0 0 0 2px #f0f1f1,inset 0 0 0 4px #9b9d9f,0 1px 2px #174b7720; }
  .dp-rack.dp-matrix { min-width:var(--dp-min-width,760px); }
  .dp-tier { display:flex; align-items:stretch; gap:7px; min-width:0; }
  .dp-tier+.dp-tier { border-top:2px solid #4a4c4e; padding-top:5px; }
  .dp-grid { flex:1 1 0; min-width:0; display:grid; align-items:stretch; gap:5px 7px; }
  .dp-cell { min-width:0; display:grid; grid-template-columns:minmax(0,1fr); position:relative; }
  .dp-label,.dp-fixed,.dp-power { display:flex; flex-direction:column; flex-shrink:0; align-items:center;
    justify-content:space-evenly; background:linear-gradient(100deg,#d4d5d6,#f0f0f0 37%,#dadbdc 88%,#cacbcd); border:1px solid #737678; color:#365270;
    box-shadow:inset 0 1px white,0 1px #5557; border-radius:2px; text-align:center; gap:5px;
    padding:6px 2px; font:500 11px/1.3 "Segoe UI","Microsoft YaHei UI",sans-serif; }
  .dp-label { width:30px; font-size:17px; font-weight:700; justify-content:space-between; background:linear-gradient(90deg,#adadae,#e0e0e0 47%,#bcbdbe); }
  .dp-label::before,.dp-label::after { content:""; background:linear-gradient(40deg,#808183 42%,#4b6983 42% 55%,#9d9e9f 55%); width:7px; height:7px; border-radius:50%; box-shadow:0 1px #fff,0 -1px #365270; }
  .dp-fixed { width:17%; min-width:80px; max-width:160px; }
  .dp-admin { display:flex; gap:7px; justify-content:center; width:100%; }
  .dp-admin i { width:22%; max-width:21px; height:14px; border:1px solid #dcdede; border-radius:1px;
    background:repeating-linear-gradient(90deg,#bba475 0 1px,transparent 1px 2px) center bottom 2px / 70% 2px no-repeat,#284663;
    box-shadow:0 0 0 1px #495055,inset 0 -2px #4b6983; }
  .dp-admin i:last-child { box-shadow:0 0 0 1px #495055,0 -3px #95ab49,inset 0 -2px #4b6983; }
  .dp-power { width:10%; max-width:96px; min-width:53px; }
  .dp-fan { flex:none; width:75%; max-width:49px; aspect-ratio:1; position:relative; border:2px solid #b0b0b1;
    border-radius:5px; box-shadow:0 0 0 1px #646568,inset 0 0 5px #284764ac;
    background:linear-gradient(45deg,transparent 46%,#acadae 47%,#eee 52%,transparent 53%),linear-gradient(-45deg,transparent 46%,#adaeb0 47%,#eee 52%,transparent 53%),#1d3555; }
  .dp-fan:after { content:""; position:absolute; left:-4%; top:41%; width:108%; height:16%; border:1px solid #6a6b6d; border-radius:2px; background:linear-gradient(#f7f7f7,#9b9b9b); }
  .dp-matrix .dp-fixed { width:38px; min-width:38px; }
  .dp-matrix .dp-admin { flex-direction:column; align-items:center; }
  .dp-matrix .dp-admin i { width:19px; }
  .dp-matrix .dp-power { flex-basis:7%; }
`

export function doradoPanel(h, model, renderSlot, renderOnboard, renderController) {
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
      !matrix && h('div', { className: 'dp-label' }, renderController ? renderController(ctrl) : ctrl),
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
