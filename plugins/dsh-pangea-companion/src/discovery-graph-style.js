export const graphCss = `
  .mt-work .sp-pane[data-mixed=true] { width:min(1040px,100%); box-shadow:0 22px 82px #152e4840; border:1px solid #cbd9df }
  .mt-work .sp-pane[data-mixed=true] :is(.sp-title,.sp-footer) { padding:11px 18px }
  .sp-pane[data-mixed=true] .ep-log { flex-shrink:0 }
  .sp-pane .sp-view { display:flex; gap:2px; margin-left:auto; padding:3px; border-radius:8px; background:#edf2f5 }
  .sp-pane .sp-view button { padding:3px 10px; min-height:26px }
  .sp-pane .sp-view button[aria-pressed=true] { color:#164c53; background:white; box-shadow:0 1px 3px #19293b20 }
  .sp-graph { flex:1 1 auto; overflow:auto; overflow-anchor:none; overscroll-behavior:contain; min-height:185px; max-height:55vh;
    background:radial-gradient(#dfe7ed .8px,transparent 1px) 0 0 / 16px 16px,#f6f9fb; scrollbar-gutter:stable }
  .dg-canvas { position:relative; isolation:isolate; padding:16px 20px 18px; min-width:604px;
    --ok:#078477; --maybe:#bf7619; --muted:#889faf; --alert:#cc4a47; --side:21%; --hub:32%; --rail:34px }
  .dg-canvas:before,.dg-canvas:after { content:""; position:absolute; top:16px; bottom:15px; width:calc((100% - 40px)*.21);
    background:white; border:1px solid #d4e0e7; border-radius:12px; z-index:-1; box-shadow:0 3px 5px #14395007 }
  .dg-canvas:before { left:20px }
  .dg-canvas:after { right:20px }
  .dg-canvas>header { display:grid; grid-template-columns:var(--side) 1fr var(--side); margin-bottom:5px }
  .dg-legend { display:flex; gap:17px; align-items:center; justify-content:center; color:#5f7181; font-size:12px }
  .dg-legend span { display:flex; align-items:center; gap:6px }
  .dg-legend span:before { content:""; width:23px; border-top:2px solid var(--ok) }
  .dg-legend span:nth-child(2):before { border-top:2px dashed var(--maybe) }
  .dg-legend span:nth-child(3):before { border-top:2px dotted var(--muted) }
  .dg-canvas .dg-box { display:flex; justify-content:center; align-items:center; flex-wrap:wrap; gap:4px 7px;
    padding:9px 4px; border-radius:11px 11px 0 0; border-bottom:1px solid #dde7ec; min-width:0; color:#243a4c }
  .dg-canvas .dg-box strong { max-width:100%; font-size:13px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .dg-canvas .dg-box small { font-size:11px; margin:0 }
  .mt-work .dg-canvas .dg-box .mt-device-image { width:54px; height:24px; object-fit:contain; flex:none; margin:0 }
  .dg-canvas .dg-box[data-active=true] { background:#e2f5f2; border-color:#189a86 }
  .dg-canvas .dg-box[data-error=true] { background:#fdece8; border-color:var(--alert) }
  .dg-bank { position:relative; padding-bottom:6px; margin-block:6px 9px }
  .dg-bank:before { content:""; position:absolute; inset:0 34%; background:#fff; border:1px solid #bfcfdb; border-radius:12px; z-index:-1; box-shadow:0 4px 10px #153f6410 }
  .dg-bank .dg-box { width:var(--hub); margin:0 auto 4px; background:#e9f0f5; padding:5px 4px }
  .dg-bank .dg-none { text-align:center; margin:10px auto; width:var(--hub) }
  .dg-legs { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) }
  .dg-legs>div+div { border-left:1px solid #e3eaf0 }
  .sp-graph .dg-canvas button.dg-link,.sp-graph .dg-canvas button.dg-link:hover:enabled {
    position:relative; display:grid; grid-template-columns:var(--side) 1fr var(--side); width:100%; padding:0; align-items:center;
    border:0; border-radius:6px; min-height:var(--rail); line-height:1.35; color:#33495b; background:none }
  .dg-link { --wire:var(--ok); --tint:#e6f6f2 }
  .sp-graph .dg-canvas .dg-legs button.dg-link { grid-template-columns:42% 1fr 32% }
  .sp-graph .dg-canvas .dg-legs .dg-arrays.dg-link { grid-template-columns:32% 1fr 42% }
  .sp-graph .dg-canvas button.dg-pending.dg-link { width:50%; grid-template-columns:42% 1fr 13% }
  .sp-graph .dg-canvas button.dg-unknown.dg-link { grid-template-columns:42% 1fr 32% }
  .sp-graph .dg-canvas button.dg-unknown.dg-link .dg-unknown { margin-right:4px }
  .sp-graph .dg-canvas button.dg-link[data-state=candidate] { --wire:var(--maybe); --tint:#fff2d8 }
  .sp-graph .dg-canvas button.dg-link:is([data-state=ready],[data-state=unresolved]) { --wire:var(--muted); --tint:#eaf0f5 }
  .sp-graph .dg-canvas button.dg-link[data-state=conflict] { --wire:var(--alert); --tint:#fff0ec }
  .sp-graph .dg-canvas button.dg-link[data-active=true] { --wire:#157fc1; --tint:#e1f3ff }
  .dg-pin { display:flex; align-items:center; min-width:0; gap:8px; padding-block:3px }
  .dg-pin[data-side=left] { justify-content:flex-end; text-align:right; padding-left:9px }
  .dg-pin[data-side=right] { text-align:left; padding-right:9px }
  .dg-pin>span { border-radius:5px; padding:3px 5px; min-width:0 }
  .dg-pin b,.dg-pin small { margin:0; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .dg-pin b { font:550 12px/1.4 ui-monospace,Menlo,monospace }
  .dg-pin i { margin-right:4px; font:500 11px/1.4 system-ui; color:#647789 }
  .dg-pin[data-kind=switch] b { font-size:11px }
  .dg-pin:before { content:""; display:block; flex:none; width:9px; height:9px; background:var(--wire); border-radius:3px; box-shadow:0 0 0 2px white,0 0 0 3px var(--wire) }
  .dg-pin[data-side=left]:before { order:1; margin-right:-4px }
  .dg-pin[data-side=right]:before { margin-left:-4px }
  .dg-span { display:grid; place-items:center; position:relative; min-width:0; height:100%; z-index:-1 }
  .dg-span .dg-line { height:0; width:100%; position:absolute; border-top:2px solid var(--wire) }
  .dg-link[data-state=candidate] .dg-line { border-top-style:dashed }
  .dg-link[data-state=conflict] .dg-line { border-top:3px double var(--wire) }
  .dg-link:is([data-state=ready],[data-state=unresolved]) .dg-line { border-top-style:dotted }
  .dg-link:is(:hover,:focus-visible,[aria-pressed=true]) .dg-pin>span { background:var(--tint); color:#162a38 }
  .dg-link:is(:hover,:focus-visible,[aria-pressed=true]) .dg-line { box-shadow:0 0 0 3px var(--tint) }
  .dg-link[aria-pressed=true] .dg-pin:before { border-radius:50%; box-shadow:0 0 0 2px white,0 0 0 4px var(--wire) }
  .dg-link .dg-caption { position:relative; font-size:11px; font-weight:600; padding:2px 8px; border:1px solid var(--wire);
    line-height:1.35; border-radius:12px; background:white; color:#435668 }
  .dg-link[aria-pressed=true] .dg-caption { background:var(--tint) }
  .dg-link .dg-unknown { justify-self:start; width:21px; height:21px; display:grid; place-items:center;
    background:white; border:1px dashed var(--wire); font-size:13px; border-radius:50% }
  .dg-unknown:first-child { justify-self:end }
  .dg-link[data-state=conflict] .dg-caption { color:#b42c2c }
  .sp-pane[data-mixed=true] .sp-view button { white-space:nowrap }
  .dg-link[data-active=true] .dg-line:after { content:""; position:absolute; inset:-2px 0 auto; height:3px;
    background:linear-gradient(90deg,transparent 25%,#047abb 50%,transparent 75%) 0 0/45% 100% no-repeat;
    animation:dg-signal 1.4s linear infinite }
  @keyframes dg-signal { from { background-position:-90% 0 } to { background-position:190% 0 } }
  @media (prefers-reduced-motion:reduce) { .dg-link[data-active=true] .dg-line:after { animation:none } }
  .sp-inspect { display:flex; align-items:center; justify-content:space-between; padding:10px 18px; gap:12px;
    background:#fcfdfd; border-top:1px solid #dce6eb; overflow-wrap:anywhere }
  .sp-inspect>div { min-width:0 }
  .sp-inspect em { font-style:normal; font-size:12px; color:#217364; padding:3px 8px; border-radius:5px; background:#def3ea; margin-left:9px; white-space:nowrap }
  .sp-inspect:is([data-state=ready],[data-state=unresolved]) em { color:#566975; background:#e8eff5 }
  .sp-inspect label { display:flex; flex:none; align-items:center; gap:5px; cursor:pointer; font-size:13px }
  .sp-inspect input { width:16px; height:16px; accent-color:var(--pangea-blue,#0868ee); margin:0 }
  @container mt-editor (max-width:820px) {
    .dg-canvas { padding-inline:12px; --rail:34px }
    .dg-canvas:before,.dg-canvas:after { width:calc((100% - 24px)*.21) }
    .dg-canvas:before { left:12px }
    .dg-canvas:after { right:12px }
    .dg-legend { gap:10px }
    .dg-pin { gap:5px }
    .dg-pin b { font-size:11px }
    .dg-pin[data-side=left] { padding-left:3px }
    .dg-pin[data-side=right] { padding-right:3px }
    .dg-canvas header .dg-box small { width:100%; text-align:center; font-size:10px }
    .dg-canvas header .dg-box { flex-direction:column; flex-wrap:nowrap }
    .dg-canvas header .dg-box strong { min-width:0 }
    .dg-pin[data-kind=switch] b { font-size:10px }
    .sp-pane .sp-tabs { padding-inline:10px; gap:2px }
    .sp-pane .sp-tabs button { padding-inline:7px }
  }
`
