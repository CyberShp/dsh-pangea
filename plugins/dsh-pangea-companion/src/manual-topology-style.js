import { doradoPanelCss } from './dorado-panel.js'
import { switchPanelCss } from './switch-panel.js'

export const topologyCss = `
  ${doradoPanelCss}
  ${switchPanelCss}
  .lv-environments.vd-workspace { --vd-ink:var(--pangea-ink,#1d3555); --vd-line:var(--pangea-line,#dce2ed); --vd-blue:var(--pangea-blue,#0868ee); --vd-wash:var(--pangea-canvas,#f2f4f9) }
  .lv-environments.vd-workspace>.vd-bar { background:white; min-height:58px; gap:32px; padding:0 22px; border-bottom:1px solid var(--pangea-line,#dce2ed) }
  .lv-environments.vd-workspace>.vd-bar h2 { display:flex; align-items:center; gap:10px; color:var(--pangea-ink,#1d3555); font-size:17px }
  .lv-environments.vd-workspace>.vd-bar h2 svg { width:31px; height:31px; color:white; background:var(--pangea-blue,#0868ee); border-radius:9px; padding:6px }
  .lv-environments.vd-workspace .vd-bar .vd-tabs button { display:flex; align-items:center; gap:7px; font-size:14px }
  .lv-environments .mt-shell { --edge:var(--pangea-line,#dce2ed); --sub:#4e6682; --teal:var(--pangea-blue,#0868ee); --pale:var(--pangea-blue-soft,#e9f2ff); --paper:var(--pangea-canvas,#f2f4f9);
    flex:1; min-height:0; display:flex; flex-direction:column; color:var(--pangea-ink,#1d3555); font-variant-numeric:tabular-nums }
  .mt-shell[hidden],.mt-shell > [hidden] { display:none!important }
  .mt-shell .mt-library,.mt-shell .mt-work { flex:1; min-height:0; display:flex }
  .mt-shell .mt-work { overflow:auto }
  .mt-work button,.mt-message button { font:inherit; font-size:13px; font-weight:520; min-height:34px; padding:7px 13px; border-radius:8px; border:1px solid var(--edge); background:#fff; color:#2a4056; cursor:pointer; line-height:1.4 }
  .mt-work button:disabled,.mt-message button:disabled { opacity:.52; cursor:default }
  .mt-work button:hover:enabled,.mt-message button:hover:enabled { border-color:#9cbceb; background:#f4f8ff; color:var(--pangea-link,#075fd4) }
  .mt-work button.mt-detect { background:var(--pangea-blue-soft,#e9f2ff); border-color:#9cbceb; color:var(--pangea-link,#075fd4); font-weight:600 }
  .mt-work button.mt-primary { background:var(--teal); border-color:var(--teal); color:white; box-shadow:0 2px 3px #103f4414; padding-inline:16px }
  .mt-work button.mt-primary:disabled { background:var(--pangea-blue,#0868ee); border-color:var(--pangea-blue,#0868ee); opacity:.81 }
  .mt-work button.mt-primary:hover:enabled { background:var(--pangea-link,#075fd4); color:white }
  .mt-work button:has(>svg),.mt-work .mt-saved { display:inline-flex; align-items:center; gap:7px; justify-content:center }
  .mt-work svg.vd-icon { display:block; flex:none; width:var(--glyph,16px); height:var(--glyph,16px) }
  .mt-work :is(button,select,input,summary):focus-visible { outline:2px solid var(--pangea-blue,#0868ee); outline-offset:2px }
  .mt-work button.mt-danger,.mt-message button.mt-danger { color:#a44030 }
  .mt-work .mt-wire-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:center }
  .mt-work .mt-wire-row button.mt-delete-wire { width:auto; padding:5px 9px; min-height:30px; font-size:12px; white-space:nowrap; border-color:#f1d9d4 }
  .mt-work button.mt-delete-wire:hover:enabled { color:#962e24; border-color:#dbb8b1; background:#fdf0ef }
  .mt-work :is(h3,h4,p) { margin:0; color:inherit }
  .mt-work :is(small,p) { font-size:12px; color:var(--sub); line-height:1.5 }
  .mt-shell .mt-wait { flex:1; display:grid; place-items:center; color:var(--sub) }
  .mt-shell .mt-message { display:flex; flex-wrap:wrap; align-items:center; gap:9px; padding:9px 22px; margin:0; color:#923b2a; background:#fff3ee; border-bottom:1px solid #f0d7cf; overflow-wrap:anywhere }
  .mt-shell .mt-message span { flex:1 }
  .mt-work .mt-rail { flex:0 0 clamp(228px,19cqw,272px); background:#fff; border-right:1px solid var(--edge); display:flex; flex-direction:column; min-width:0 }
  .mt-work[data-fold=true] .mt-rail { display:none }
  .mt-work :is(.mt-picker,.mt-heading) { display:flex; align-items:center; gap:8px; min-height:62px; padding:11px 15px; border-bottom:1px solid var(--edge); background:white }
  .mt-work .mt-picker select { min-width:0; flex:1; width:0; padding:0 5px; background:#f6f8fb; color:#293c53; border:1px solid #e2e9f1; height:36px; border-radius:8px; font-weight:600; font-size:13px; text-overflow:ellipsis }
  .mt-work .mt-picker button { color:var(--teal); font-weight:600; padding-inline:9px; gap:4px }
  @container verification (755px < width < 1340px) {
    .mt-work .mt-picker button { font-size:0; gap:0; --glyph:18px }
  }
  .mt-work .mt-pool { flex:1; min-height:0; padding:22px 14px 16px; display:flex; flex-direction:column; gap:15px }
  .mt-work .mt-pool header { display:flex; justify-content:space-between; align-items:baseline; gap:8px; padding-inline:4px; font-size:14px }
  .mt-work .mt-pool header span { font-size:12px; color:var(--sub) }
  .mt-work .mt-members { overflow:auto; min-height:0; flex:1; scrollbar-width:thin }
  .mt-work .mt-members .mt-member { display:flex; align-items:center; gap:6px; border-radius:10px; padding:11px 8px 11px 11px; margin-bottom:9px; border:1px solid #e6ebf1 }
  .mt-work .mt-members .mt-member:hover { background:#f6f9fb }
  .mt-work .mt-members .mt-member[data-chosen=true] { background:#f4f8ff; border-color:#b8d2fb }
  .mt-work .mt-members .mt-member[data-chosen=true]:hover { border-color:#9cbceb }
  .mt-work .mt-members label { display:flex; align-items:center; cursor:pointer; gap:10px; flex:1; min-width:0 }
  .mt-work .mt-members input[type=checkbox] { appearance:auto; order:2; margin:0 0 0 auto; width:15px; height:15px; flex:none; accent-color:var(--teal); cursor:pointer }
  .mt-work .mt-members .mt-member-del { flex:none; min-height:28px; padding:5px; border-color:transparent; background:transparent; color:#74889b; --glyph:15px }
  .mt-work .mt-members .mt-member-del:hover:enabled { color:#a44030; background:#fdf0ef; border-color:#f0c9c3 }
  .mt-work .mt-symbol { --glyph:18px; display:inline-grid; place-items:center; height:31px; width:31px; flex:none; border-radius:8px; background:var(--pangea-blue-soft,#e9f2ff); color:var(--pangea-blue,#0868ee) }
  .mt-work [data-kind=array] .mt-symbol { color:#4768bf; background:#e4eafb }
  .mt-work [data-kind=switch] .mt-symbol { color:#07746d; background:#dff7f2 }
  .mt-work .mt-meta { min-width:0 }
  .mt-work .mt-members b { display:block; font-size:13.5px; font-weight:600; line-height:1.45; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .mt-work .mt-members small { font-size:11.5px; margin-top:4px; display:block; overflow-wrap:anywhere }
  .mt-work .mt-members p { margin:8px }
  .mt-work .mt-pool > button { min-height:38px; color:var(--teal); border:1px dashed #9cbceb }
  .mt-work .mt-editor { flex:1; display:flex; flex-direction:column; min-width:0; min-height:0; background:var(--paper); container:mt-editor / inline-size }
  .mt-work .mt-verify-options { padding:6px 18px; background:white; border-bottom:1px solid var(--edge); color:#43596a; overflow:auto; max-height:36%; flex-shrink:0 }
  .mt-work .mt-verify-options summary { cursor:pointer; font-weight:550 }
  .mt-work .mt-verify-options>div { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr)); margin-top:6px }
  .mt-work .mt-verify-options textarea { display:block; resize:vertical; width:100%; box-sizing:border-box; border:1px solid var(--edge); border-radius:6px; padding:6px; font:inherit }
  .mt-work .mt-heading { padding-inline:18px 22px; flex-wrap:wrap }
  .mt-work .mt-heading .mt-fold { padding:6px; border:0; --glyph:18px; color:#526a7d }
  .mt-work .mt-title { flex:1; display:flex; align-items:center; gap:12px; min-width:0 }
  .mt-work .mt-title label { display:flex; align-items:center; gap:2px; min-width:0; color:#8a9bab; --glyph:13px; cursor:text }
  .mt-work .mt-title label:focus-within { flex:1 }
  .mt-work .mt-actions { display:flex; flex-wrap:wrap; gap:8px; margin-left:auto; align-items:center }
  .mt-work .mt-actions button { max-width:100%; overflow-wrap:anywhere }
  .mt-work .mt-heading input:not([type=checkbox]) { min-width:0; max-width:100%; height:36px; padding:5px 6px; font-weight:650; font-size:17px; color:var(--pangea-ink,#1d3555); letter-spacing:-.25px; background:transparent; border-color:transparent; text-overflow:ellipsis }
  .mt-work .mt-heading input:not([type=checkbox]):is(:placeholder-shown,:hover,:focus) { background:#f6f9fc; border-color:var(--edge) }
  .mt-work .mt-heading input:focus { flex:1 }
  .mt-work .mt-heading small { color:#965a11; white-space:nowrap }
  .mt-work .mt-heading .mt-saved { font-size:12px; gap:3px; --glyph:14px; color:#5b7396 }
  .mt-work .mt-more { position:relative; font-size:13px }
  .mt-work .mt-more summary { display:flex; gap:8px; align-items:center; min-height:34px; padding:6px 10px; cursor:pointer; border:1px solid var(--edge); border-radius:8px }
  .mt-work .mt-more summary:after { content:""; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); width:5px; height:5px; margin-top:-3px }
  .mt-work .mt-more[open] summary { background:var(--pale); color:var(--teal) }
  .mt-work .mt-more > div { z-index:5; position:absolute; top:calc(100% + 5px); right:0; width:156px; background:white; border:1px solid var(--edge); border-radius:10px; padding:5px; box-shadow:0 8px 28px #19332d26 }
  .mt-work .mt-more button { width:100%; text-align:left; border-color:transparent }
  .mt-work .mt-more .mt-danger { border-top:1px solid var(--edge); margin-top:4px }
  .mt-work .mt-pool input[type=search] { flex:none; width:100%; min-width:0; height:34px; font-size:13px }
  .mt-work .mt-annotate { display:flex; flex-wrap:wrap; align-items:flex-end; padding:12px 18px; gap:10px; background:white; border-top:1px solid var(--edge) }
  .mt-work .mt-annotate label { display:grid; min-width:0; flex:1 1 100px; gap:5px; font-size:12px; color:var(--sub) }
  .mt-work .mt-annotate label:nth-child(2) { flex:2 1 135px }
  .mt-work .mt-annotate input { min-width:0; height:34px; width:100% }
  .mt-work .mt-legend .mt-sections { gap:6px }
  .mt-work .mt-changes small b { color:#965013 }
  .mt-work .mt-bay[data-located=true] { box-shadow:0 0 0 2px var(--teal) }
  .mt-shell .mt-message { max-height:min(145px,20vh); overflow:auto; flex:none }
  @container verification (max-width:755px) {
    .mt-work .mt-pool input[type=search] { width:clamp(80px,24cqw,154px) }
  }
  .mt-work :is(.mt-scroll,.mt-intro) { background:radial-gradient(circle,#cfdae5 .85px,transparent 1.1px) 50% 50%/20px 20px,var(--paper); flex:1 }
  .mt-work .mt-intro { display:flex; flex-direction:column; gap:12px; align-items:center; justify-content:center; text-align:center; padding:26px 18px 10vh; overflow-wrap:anywhere }
  .mt-work .mt-intro h3 { font-size:19px; font-weight:610 }
  .mt-work .mt-intro p { font-size:13px; max-width:440px }
  .mt-work .mt-intro svg { color:var(--pangea-blue,#0868ee); margin-bottom:8px }
  .mt-work .mt-intro button { margin-top:6px }
  .mt-work .mt-map { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0 }
  .mt-work .mt-scroll { overflow:auto; min-height:140px; scrollbar-width:thin; overscroll-behavior:contain; position:relative; display:flex }
  .mt-work .mt-stage { margin:auto; flex:none; overflow:clip }
  .mt-work .mt-shortcuts { display:none }
  .mt-work .mt-scene { position:relative; width:max-content; transform-origin:0 0; isolation:isolate; padding:14px 24px; user-select:none }
  .mt-work .mt-gap { height:clamp(84px,9cqw,114px); min-height:calc(12px + var(--line-count) * 21px); flex:none }
  .mt-work .mt-row { display:flex; justify-content:space-evenly; align-items:flex-start; gap:24px }
  .mt-work .mt-top { align-items:flex-end }
  .mt-work .mt-node { display:flex; flex-direction:column-reverse; flex:none; width:max(300px,calc(var(--count) * 35px + 22px)); padding:0 10px 9px; border:1px solid #d3deea; border-radius:13px; background:white; box-shadow:0 2px 4px #16293e08,0 8px 20px #152e4710 }
  .mt-work .mt-top .mt-node { flex-direction:column }
  .mt-work .mt-node:not(.mt-enclosure) { padding-block:10px 0 }
  .mt-work .mt-top .mt-node:not(.mt-enclosure) { padding-block:0 10px }
  .mt-work .mt-node:has(.mt-port[aria-pressed=true]) { border-color:#9cbceb; box-shadow:0 0 0 3px var(--pangea-blue-soft,#e9f2ff),0 4px 14px #152e4714 }
  .mt-work .mt-caption { display:flex; align-items:center; gap:10px; min-height:49px; padding:7px 4px }
  .mt-work .mt-caption h4 { font-weight:650; font-size:15px; min-width:0; max-width:60% }
  .mt-work .mt-caption .mt-symbol { --glyph:17px; width:27px; height:27px; border-radius:7px }
  .mt-work .mt-caption :is(h4,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .mt-work .mt-caption span { font-size:12px; color:var(--sub) }
  .mt-work .mt-caption small { margin-left:auto; white-space:nowrap; color:#63758a }
  .mt-work .mt-caption small b { color:#21384d; font-size:13px }
  .mt-work .mt-caption .mt-source { flex:none; background:#f0f3f5; color:#48545e; padding:3px 6px; border-radius:4px; font-size:11px }
  .mt-work .mt-caption .mt-caption-remove { flex:none; min-height:26px; padding:3px 9px; font-size:12px; color:#5c7186 }
  .mt-work .mt-caption .mt-caption-remove:hover:enabled { color:#a44030; background:#fdf0ef; border-color:#ecc6c0 }
  /* Keep the name legible on a four-port device, even with a collection badge. */
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption {
    display:grid; grid-template-columns:27px minmax(0,1fr) auto auto;
    grid-template-areas:"icon name count remove" "icon model source remove"; gap:2px 8px; padding:8px 2px
  }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption .mt-symbol { grid-area:icon }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption h4 { grid-area:name; max-width:none; line-height:1.35 }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption span:not(.mt-source) { grid-area:model; line-height:1.4 }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption small { grid-area:count }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption .mt-source { grid-area:source; justify-self:end; padding-block:1px }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption .mt-caption-remove { grid-area:remove }
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption:not(:has(.mt-source)) small,
  .mt-work .mt-node:not(.mt-enclosure) .mt-caption:not(:has(span:not(.mt-source))) h4 { grid-row:1 / 3 }
  .mt-work .mt-jacks { display:flex; gap:4px; padding:7px 6px; border:1px solid #777a7c; box-shadow:inset 0 0 0 1px #fff,inset 0 0 0 3px #b8b9ba; background:linear-gradient(115deg,#d5d6d7,#f3f3f3 34%,#dbdcdd); border-radius:5px }
  .mt-map .mt-node.mt-switch { --swp-width:30px; --swp-gap:3px; width:clamp(320px,calc(var(--swp-size) * 17px + 96px),1050px) }
  .mt-map .swp-ports .mt-port { min-width:0; min-height:54px; padding:9px 0 1px; display:flex; flex-direction:column; align-items:center; justify-content:flex-start; gap:3px; background:transparent; color:#21262b; border:none; border-radius:3px; font-size:12px }
  .mt-map .mt-top .swp-ports .mt-port { padding:1px 0 9px; flex-direction:column-reverse }
  .mt-work .mt-jacks .mt-port { flex:1; min-width:0; height:60px; border:0; padding:2px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:7px; font-size:12px; font-weight:550; color:#1d252b; border-radius:4px; background:transparent }
  .mt-work .mt-node:has(.mt-bank-label) { width:max(330px,calc(var(--count) * 35px + 100px)) }
  .mt-work .mt-jack-stack { display:grid; gap:5px; padding-inline:5px }
  .mt-work .mt-jack-stack .mt-jacks { padding-block:5px; gap:2px }
  .mt-work .mt-jack-stack .mt-port { height:49px; gap:4px }
  .mt-work .mt-bank-label { align-self:center; max-width:72px; font-size:11px; overflow-wrap:anywhere; color:#334550 }
  .mt-work .mt-pending { padding:6px 10px; font-size:12px; color:#905318; background:#fff7e7; overflow-wrap:anywhere }
  .mt-work .mt-top .mt-jacks .mt-port { flex-direction:column-reverse }
  .mt-work .mt-port span { display:flex; align-items:center; max-width:100%; justify-content:center; gap:4px; line-height:16px }
  .mt-work .mt-port b { font-weight:inherit; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .mt-work .mt-led { display:inline-block; height:7px; width:7px; flex:none; background:#128550; border-radius:50%; box-shadow:0 0 0 2px #15844d1a }
  .mt-work .mt-led[data-link=unknown] { background:transparent; box-shadow:none; border:1.4px solid currentColor }
  .mt-work .mt-led[data-link=down] { height:3px; border-radius:2px; background:#8596a6; box-shadow:none }
  .mt-work .mt-port .mt-led[data-link=up] { background:#19d76d; box-shadow:0 0 3px #33c77fb0,0 0 0 1px #095631 }
  .mt-work .mt-port .mt-led[data-link=down] { background:#c13745 }
  .mt-work .mt-node button.mt-port:has(.mt-down) { gap:1px; background:#fff2f1; color:#a32437; outline:1px solid #e4a2a6 }
  .mt-work .mt-port small.mt-down { line-height:11px; color:#ac273a; font-size:9px; font-weight:650; letter-spacing:-.3px }
  .mt-work .mt-port .mt-socket { display:flex; flex:none; position:relative; align-items:center; justify-content:center; width:21px; height:15px; border-radius:2px; background:linear-gradient(#284663,#4b6983); border:1px solid #ccd0d2; box-shadow:0 0 0 1px #365270,inset 0 2px #284663,0 2px 0 0 white }
  .mt-work .mt-port[data-suggestion=true]:not([aria-pressed=true]) .mt-socket { outline:1.8px dashed #bb8000; outline-offset:2px }
  .mt-work .mt-socket:after { position:absolute; content:""; height:2px; width:13px; bottom:2px; background:repeating-linear-gradient(to right,#b8a387 0 1px,transparent 1px 2.8px) }
  .mt-work [data-used=true] .mt-socket:after { bottom:auto; width:15px; height:9px; background:var(--cord); border-radius:2px }
  .mt-work .mt-node[data-kind=switch] .mt-port span { gap:3px; font-size:11.5px }
  .mt-work .mt-node .hp-label { font-size:12px }
  .mt-work .mt-node .mt-face .mt-port span { gap:3px }
  .mt-work .mt-node .mt-face .mt-led { width:6px; max-height:6px }
  @container (max-width:24px) {
    .mt-work .mt-node .mt-face .mt-port span { font-size:10px; gap:1px }
  }
  .mt-work .mt-cables { position:absolute; inset:0; width:100%; height:100%; z-index:2; pointer-events:none }
  .mt-work .mt-line { fill:none; stroke-linecap:round; stroke-linejoin:round; transition:opacity .12s }
  .mt-work .mt-line .mt-actual { stroke:currentColor; stroke-width:3 }
  .mt-work .mt-line .mt-rim { stroke:var(--paper); stroke-width:4.6 }
  .mt-work .mt-line.mt-hot .mt-actual { stroke-width:4.3 }
  .mt-work .mt-line.mt-hot .mt-rim { stroke-width:6 }
  .mt-work .mt-line.mt-faint { opacity:.19 }
  .mt-work .mt-ghost .mt-actual { stroke-dasharray:6 6; stroke-width:2.5 }
  .mt-work .mt-hit { stroke:transparent; pointer-events:stroke; cursor:pointer; stroke-width:18 }
  .mt-work .mt-legend,.mt-work .mt-legend div,.mt-work .mt-legend span { display:flex; align-items:center; gap:14px; flex-wrap:wrap }
  .mt-work .mt-legend { padding:7px 19px; gap:8px; justify-content:space-between; color:var(--sub); font-size:12px; border-top:1px solid var(--edge); background:#fbfcfe }
  .mt-work .mt-legend span { gap:5px }
  .mt-work .mt-key span { white-space:nowrap; flex-wrap:nowrap }
  .mt-work .mt-key b { color:#263649; font-weight:650 }
  .mt-work .mt-key svg { flex:none; display:block }
  .mt-work .mt-legend .mt-key { gap:11px }
  .mt-work .mt-sections button { padding:5px 10px; min-height:30px; font-weight:600; color:var(--teal); border-color:#b8d2fb; background:#f4f8ff }
  .mt-work .mt-sections button[aria-expanded=true] { color:white; background:var(--teal); border-color:var(--teal) }
  .mt-work .mt-legend .mt-zoom { gap:0; flex-wrap:nowrap; border-radius:8px; border:1px solid var(--edge); padding:2px; background:white }
  .mt-work .mt-zoom button { background:transparent; border:0; padding:3px 6px; min-height:26px; border-radius:5px; font-size:12px; color:#395168; --glyph:15px }
  .mt-work .mt-zoom button:nth-child(2) { min-width:48px }
  .mt-work .mt-zoom button:last-child { margin-left:5px; position:relative }
  .mt-work .mt-zoom button:last-child:before { content:""; position:absolute; height:14px; width:1px; background:var(--edge); left:-3px }
  .mt-work .mt-zoom button[aria-pressed=true] { background:var(--pangea-blue-soft,#e9f2ff); color:var(--teal) }
  .mt-work .mt-dock { border-top:1px solid var(--edge); background:white; padding:12px 20px; display:flex; align-items:center; gap:10px; flex-wrap:wrap; max-height:36vh; overflow:auto }
  .mt-work .mt-dock [role=status] { flex:1 1 206px; display:grid; grid-template-columns:auto minmax(0,1fr); gap:3px 11px; overflow-wrap:anywhere; min-width:0 }
  .mt-work .mt-dock [role=status]>svg { grid-row:1 / 3; align-self:center; width:34px; height:34px; background:var(--pale); color:var(--teal); padding:8px; border-radius:10px }
  .mt-work .mt-dock strong { font-size:14px; font-weight:550 }
  .mt-work .mt-dock .mt-jump { min-height:22px; max-width:100%; padding:1px 2px; border:0; color:var(--teal); text-decoration:underline; text-decoration-color:#9cbceb; text-underline-offset:3px; text-align:left; overflow-wrap:anywhere; font-weight:600 }
  .mt-work .mt-dock small[data-down=true] { color:#945416; font-weight:500 }
  .mt-work .mt-warn { width:100%; color:#a5442f; overflow-wrap:anywhere }
  .mt-work .mt-lines { background:white; border-top:1px solid var(--edge); max-height:164px; overflow:auto; padding:5px 12px }
  .mt-work .mt-lines button { display:flex; align-items:center; justify-content:space-between; gap:12px; overflow-wrap:anywhere; width:100%; text-align:left; border-color:transparent }
  .mt-work .mt-lines small { flex:0 1 auto; text-align:right }
  .mt-work .mt-index { display:inline-block; min-width:28px; height:18px; color:white; margin-right:10px; border-radius:6px; font:600 11px/18px "Segoe UI",sans-serif; text-align:center }
  .mt-work .mt-restore { align-self:flex-end; position:absolute; bottom:14px; right:16px }
  .mt-work { position:relative }
  .mt-work .mt-row .mt-node.mt-enclosure { width:clamp(664px,calc(100cqw - 50px),1220px); padding-block:10px 0 }
  .mt-work .mt-top .mt-node.mt-enclosure { padding-block:0 10px }
  .mt-work .mt-row:has(.mt-host + .mt-node,.mt-node + .mt-host) .mt-host { width:clamp(664px,calc(100cqw - 516px),755px) }
  .mt-work .mt-host .hp-panel>.hp-guide { display:none }
  .mt-work .mt-host .hp-frame ~ .hp-more .hp-groups { grid-template-columns:var(--hp-cols); padding-inline:9px }
  .mt-work .hp-frame ~ .hp-more .hp-bay:nth-child(3n+1) { grid-column:1 }
  .mt-work .hp-frame[data-height="2U"] ~ .hp-more .hp-bay:nth-child(3n+2) { grid-column:3 }
  .mt-work .mt-controllers { display:flex; gap:9px }
  .mt-work .mt-controller { display:flex; flex-direction:column-reverse; justify-content:flex-end; gap:5px; flex:1 1 255px; min-width:254px; padding:6px; border:1px solid #696b6d; border-radius:5px; background:#c0c1c2 }
  .mt-work .mt-top .mt-controller { flex-direction:column }
  .mt-work .mt-controller strong { white-space:nowrap; color:#365270; font-size:12px; line-height:15px; margin-right:auto; font-weight:600 }
  .mt-work .mt-cage { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(86px,100%),1fr)); gap:5px 12px }
  .mt-work .mt-controller[data-controller]:not([data-controller=""]) .mt-cage { grid-template-columns:repeat(3,minmax(0,1fr)) }
  .mt-work .mt-bay { min-width:0; background:linear-gradient(100deg,#e1e2e3,#f8f8f8 28%,#e5e6e7 94%,#d2d3d4); border:1px solid #707376; box-shadow:inset 0 1px white,0 1px #5557; padding:4px; border-radius:2px; color:#23282e }
  .mt-work .mt-bay header { display:flex; margin:0 1px 2px; align-items:baseline; justify-content:space-between; gap:4px; line-height:15px; font-size:12px; padding:0 2px }
  .mt-work .mt-bay header :is(b,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .mt-work .mt-bay header b { font-weight:600; flex-shrink:0; max-width:65% }
  .mt-work .mt-bay header span { color:#365270 }
  .mt-work .mt-bay .mt-bay-state { display:block; min-width:0; font:11px/1.4 monospace; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:center; color:#991f15 }
  .mt-work .mt-bay[data-empty=true] { background:linear-gradient(95deg,#bcbec0,#e1e2e3 22%,#cccdce 90%,#b0b1b3); color:#365270 }
  .mt-work .mt-bay[data-empty=true] header b { color:#fff; background:#696d71; padding:0 5px; border-radius:2px }
  .mt-work .mt-blank { min-height:11px; margin:2px 4% 0; border-top:1px solid #8d9093; border-bottom:1px solid #f3f4f5; border-radius:2px; background:linear-gradient(#b9babc,#d3d4d5 5px,#c8c9cb) }
  .mt-work .mt-bay:has([data-state=selected]) { border-color:var(--pangea-link,#075fd4); box-shadow:0 0 0 1px var(--pangea-link,#075fd4) }
  .mt-work .mt-face { display:grid; grid-template-columns:repeat(auto-fit,minmax(22px,1fr)); gap:2px; margin-top:2px }
  .mt-work .mt-face .mt-port { container-type:inline-size; min-width:0; min-height:45px; padding:13px 0 0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; background:transparent; color:#21262b; border:none; border-radius:4px; font-size:12px }
  .mt-work .mt-top .mt-face .mt-port { padding:0 0 13px; flex-direction:column-reverse }
  .mt-work .mt-face .mt-socket { width:19px; height:14px }
  .mt-work .mt-node .mt-port[data-used=true] { color:#1d3555; font-weight:650; background:color-mix(in srgb,var(--cord) 12%,transparent) }
  .mt-work .mt-node .mt-port[data-state=dim] { color:#676a6e }
  .mt-work .mt-node .mt-port[data-state=valid] { box-shadow:inset 0 0 0 1px #5b7396; background:#f4f8ff }
  .mt-work .mt-port[data-state=valid] .mt-socket:after { width:8px; height:8px; bottom:auto; background:linear-gradient(white,white) center/2px 8px no-repeat,linear-gradient(white,white) center/8px 2px no-repeat }
  .mt-work .mt-node button.mt-port:is(:hover:enabled,[data-state=selected],:focus-visible) { background:white; color:#172326; box-shadow:inset 0 0 0 1.5px var(--pangea-link,#075fd4) }
  .mt-work .mt-node .mt-port[data-state=replace] { box-shadow:inset 0 0 0 1.5px #ffb571 }
  .mt-work .mt-scene:has(.mt-top .mt-host + .mt-node,.mt-top .mt-node + .mt-host) .mt-dorado:only-child { width:100% }
  .mt-work .mt-row .mt-node.mt-dorado[data-layout=matrix] { min-width:856px }
  .mt-work .mt-dorado .dp-scroll { overflow:visible; padding:0 }
  .mt-work .mt-dorado :is(.dp-grid,.dp-tier) { column-gap:12px }
  .mt-work .mt-dorado .mt-bay { display:flex; flex-direction:column; align-items:stretch; justify-content:center }
  .mt-work .mt-dorado .mt-blank { flex:1 }
  .mt-work .mt-dorado .dp-fixed:has(.mt-built-in) { min-width:108px }
  .mt-work .mt-dorado .mt-built-in { width:100%; min-width:0; color:#1d3555; background:#f1f1f1; border-radius:4px; padding:3px; text-align:center }
  .mt-work .mt-dorado :is(.mt-built-in,.mt-extra) strong { font-size:11px; font-weight:600 }
  .mt-work .mt-dorado .mt-extra { margin-top:4px; padding:6px; background:#dedfe0; color:#1d3555; border-radius:6px }
  .mt-work .mt-dorado .mt-extra .mt-face { grid-template-columns:repeat(auto-fit,minmax(100px,1fr)) }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay { justify-content:flex-start; padding:3px 2px }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay header { flex-direction:column; align-items:center; gap:0 }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay header :is(b,span) { max-width:100% }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay .mt-face { grid-template-columns:minmax(0,1fr) }
  @container verification (max-width:755px) {
    .lv-environments.vd-workspace>.vd-bar { gap:10px; padding:0 10px; min-height:50px }
    .lv-environments.vd-workspace>.vd-bar h2 svg { display:none }
    .mt-shell .mt-work { flex-direction:column }
    .mt-work .mt-rail { flex:0 0 auto; border-right:0; border-bottom:1px solid var(--edge) }
    .mt-work .mt-picker { padding:7px 12px; min-height:48px }
    .mt-work .mt-pool { display:flex; flex-direction:row; align-items:center; padding:6px 12px; gap:8px }
    .mt-work .mt-pool header { display:none }
    .mt-work .mt-members { display:flex; gap:4px }
    .mt-work .mt-members .mt-member { margin:0; flex:none; padding:6px 9px }
    .mt-work .mt-pool > button { font-size:12px; padding-inline:7px; min-height:32px }
    .mt-work .mt-editor { min-height:430px }
  }
  @container verification (max-width:485px) {
    .lv-environments.vd-workspace>.vd-bar h2 { font-size:15px }
    .lv-environments.vd-workspace>.vd-bar { justify-content:space-between; padding:0 12px; gap:6px }
    .lv-environments.vd-workspace>.vd-bar .vd-tabs { gap:12px }
    .lv-environments.vd-workspace>.vd-bar .vd-tabs button { font-size:13px }
    .lv-environments.vd-workspace>.vd-bar button svg { display:none }
    .mt-work .mt-pool .mt-symbol { display:none }
    .mt-work .mt-pool > button { font-size:0; gap:0 }
    .mt-work .mt-members { mask-image:linear-gradient(to right, white calc(100% - 16px), transparent) }
    .mt-work .mt-members .mt-member { gap:7px; padding:5px 8px }
  }
  @container mt-editor (min-width:906px) {
    .mt-work .mt-map[data-rest=true] { display:grid; grid-template: minmax(140px,1fr) auto / minmax(318px,1fr) minmax(0,auto) }
    .mt-work .mt-map[data-rest=true] .mt-scroll { grid-area:1 / 1 / 2 / 3 }
    .mt-work .mt-map[data-rest=true] .mt-dock { grid-area:2 / 1; padding-right:8px }
    .mt-work .mt-map[data-rest=true] .mt-legend { grid-area:2 / 2; background:white; gap:clamp(14px,2.2cqw,34px); padding-left:8px }
  }
  @container mt-editor (min-width:906px) and (max-width:1210px) {
    .mt-work .mt-map[data-rest=true] { grid-template-rows:auto minmax(140px,1fr) auto }
    .mt-work .mt-map[data-rest=true] .mt-shortcuts { grid-area:1 / 1 / 2 / 3 }
    .mt-work .mt-map[data-rest=true] .mt-scroll { grid-area:2 / 1 / 3 / 3 }
    .mt-work .mt-map[data-rest=true] :is(.mt-legend,.mt-dock) { grid-row:3 }
    .mt-work .mt-map[data-rest=true] .mt-legend { gap:12px; padding:7px 12px }
    .mt-work .mt-map[data-rest=true] .mt-legend .mt-key { display:grid; grid-template-columns:repeat(3,auto); gap:5px 12px }
    .mt-work .mt-map[data-rest=true] .mt-dock { padding:8px 10px; gap:6px }
    .mt-work .mt-map[data-rest=true] .mt-dock small { font-size:12px }
  }
  @container mt-editor (max-width:1210px) {
    .mt-work .mt-shortcuts { display:flex; padding:7px 12px; overflow:auto; gap:6px; border-bottom:1px solid var(--edge); background:#fbfcfe; scrollbar-width:thin }
    .mt-work .mt-shortcuts button { font-size:12px; padding:5px 9px; min-height:31px; flex:1 0 auto; gap:6px; --glyph:14px }
    .mt-work .mt-shortcuts button[aria-pressed=true] { border-color:#9cbceb; background:var(--pale); color:var(--pangea-link,#075fd4) }
  }
  @container mt-editor (max-width:660px) {
    .mt-work .mt-heading,.mt-work .mt-dock { padding:9px 12px; gap:6px }
    .mt-work .mt-title { min-width:170px; gap:7px }
    .mt-work .mt-actions { gap:6px }
    .mt-work .mt-actions button { padding:6px 9px }
    .mt-work .mt-dock .mt-actions button { font-size:12px; padding:5px 7px }
    .mt-work .mt-legend { padding:7px 12px }
    .mt-work .mt-legend div:nth-child(2) { order:1; flex:1 0 100%; justify-content:center }
    .mt-work .mt-legend .mt-sections { margin-right:auto }
    .mt-work .mt-lines { padding:4px }
    .mt-work .mt-lines button { padding:7px }
    .mt-work .mt-lines small { flex-shrink:0 }
  }
  @container mt-editor (max-width:540px) {
    .mt-work .mt-title { flex-basis:calc(100% - 48px); min-width:0 }
    .mt-work .mt-heading .mt-actions { width:100%; justify-content:space-between }
    .mt-work .mt-heading .mt-actions>button { flex:1 }
    .mt-work .mt-heading .mt-actions:has(>button:nth-of-type(3))>button { flex:1 0 auto; padding-inline:5px; gap:4px; font-size:12px }
    .mt-work .mt-heading .mt-actions:has(>button:nth-of-type(3))>button svg { display:none }
    .mt-work .mt-scene { padding-inline:12px }
    .mt-work .mt-dock strong { font-size:13px }
    .mt-work .mt-lines button { flex-wrap:wrap; gap:4px; justify-content:space-between }
    .mt-work .mt-lines button>small { padding-left:38px }
  }
  @media (prefers-reduced-motion:reduce) { .mt-work .mt-line { transition:none } }
`
