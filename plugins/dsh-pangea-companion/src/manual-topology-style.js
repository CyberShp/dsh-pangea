import { doradoPanelCss } from './dorado-panel.js'

export const topologyCss = `
  ${doradoPanelCss}
  .lv-environments .mt-shell { --edge:#dce4e1; --sub:#586e6a; --teal:#11695f; --pale:#e9f5f1; --paper:#f5f8f7; flex:1; min-height:0; display:flex; flex-direction:column; color:var(--vd-ink) }
  .mt-shell[hidden],.mt-shell > [hidden] { display:none!important }
  .mt-shell .mt-library,.mt-shell .mt-work { flex:1; min-height:0; display:flex }
  .mt-shell .mt-work { overflow:auto }
  .mt-work button,.mt-message button { font:inherit; font-weight:500; min-height:32px; padding:6px 12px; border-radius:8px; border:1px solid var(--edge); background:white; color:var(--vd-ink); cursor:pointer; line-height:1.42 }
  .mt-work button:disabled,.mt-message button:disabled { opacity:.5; cursor:default }
  .mt-work button:hover:enabled,.mt-message button:hover:enabled { border-color:#afc7c0; background:#f7fbfa }
  .mt-work button.mt-primary { background:#1d3836; border-color:#1d3836; color:white; box-shadow:0 1px 3px #0a252324; padding-inline:16px }
  .mt-work button.mt-primary:hover:enabled { background:#265953 }
  .mt-work button.mt-danger,.mt-message button.mt-danger { color:#a44030 }
  .mt-work :is(h3,h4,p) { margin:0; color:inherit }
  .mt-work :is(small,p) { font-size:12px; color:var(--sub); line-height:1.5 }
  .mt-shell .mt-wait { flex:1; display:grid; place-items:center; color:var(--sub) }
  .mt-shell .mt-message { display:flex; flex-wrap:wrap; align-items:center; gap:9px; padding:9px 22px; margin:0; color:#923b2a; background:#fff3ee; border-bottom:1px solid #f0d7cf; overflow-wrap:anywhere }
  .mt-shell .mt-message span { flex:1 }
  .mt-work .mt-rail { flex:0 0 clamp(203px,21cqw,270px); background:white; border-right:1px solid var(--edge); display:flex; flex-direction:column; min-width:0 }
  .mt-work :is(.mt-picker,.mt-heading) { display:flex; gap:9px; align-items:center; padding:14px 16px; min-height:68px; border-bottom:1px solid var(--edge); background:white }
  .mt-work .mt-picker select { flex:1; width:0; background:#f4f7f6; color:var(--vd-ink); font-weight:550; border-color:var(--edge); height:36px; min-width:0; text-overflow:ellipsis }
  .mt-work .mt-picker button { padding-inline:9px }
  .mt-work .mt-pool { flex:1; min-height:0; padding:18px 12px 16px; display:flex; flex-direction:column; gap:16px }
  .mt-work .mt-pool header { display:flex; justify-content:space-between; align-items:baseline; gap:8px; padding-inline:8px; font-size:14px }
  .mt-work .mt-pool header span { font-size:12px; color:var(--sub) }
  .mt-work .mt-members { overflow:auto; min-height:0; flex:1; scrollbar-width:thin }
  .mt-work .mt-members label { display:flex; align-items:center; cursor:pointer; gap:10px; border-radius:10px; padding:12px 9px; margin-bottom:4px; border:1px solid transparent; overflow-wrap:anywhere }
  .mt-work .mt-members label:hover { background:#f5f8f7 }
  .mt-work .mt-members label[data-chosen=true] { background:#ecf4f1; border-color:#d9eae5; color:var(--teal) }
  .mt-work .mt-members input[type=checkbox] { appearance:auto; margin:0; width:15px; height:15px; flex:none; accent-color:var(--teal); cursor:pointer }
  .mt-work .mt-members b { font-weight:560; display:block; font-size:13px; line-height:1.45 }
  .mt-work .mt-members small { font-size:11.5px; margin-top:4px; display:block; font-variant-numeric:tabular-nums }
  .mt-work .mt-members p { margin:8px }
  .mt-work .mt-pool > button { min-height:36px; color:var(--teal) }
  .mt-work .mt-editor { flex:1; display:flex; flex-direction:column; min-width:0; min-height:0; background:var(--paper); container:mt-editor / inline-size }
  .mt-work .mt-heading { padding-inline:20px; flex-wrap:wrap }
  .mt-work .mt-actions { display:flex; flex-wrap:wrap; gap:8px; margin-left:auto; align-items:center }
  .mt-work .mt-actions button { max-width:100%; overflow-wrap:anywhere }
  .mt-work .mt-heading input:not([type=checkbox]) { flex:1; min-width:90px; height:36px; padding:5px 7px; font-weight:610; font-size:17px; color:var(--vd-ink); letter-spacing:-.3px; background:transparent; border-color:transparent }
  .mt-work .mt-heading input:not([type=checkbox]):is(:placeholder-shown,:hover,:focus) { background:#f5f8f7; border-color:var(--edge) }
  .mt-work .mt-heading small { color:#955711 }
  .mt-work :is(.mt-scroll,.mt-intro) { background:radial-gradient(circle,#d9e3df .85px,transparent 1.1px) 50% 50%/18px 18px,var(--paper); flex:1 }
  .mt-work .mt-intro { display:flex; flex-direction:column; gap:12px; align-items:center; justify-content:center; text-align:center; padding:26px 18px 10vh; overflow-wrap:anywhere }
  .mt-work .mt-intro h3 { font-size:19px; font-weight:610 }
  .mt-work .mt-intro p { font-size:13px; max-width:440px }
  .mt-work .mt-intro svg { color:#498b81; margin-bottom:8px }
  .mt-work .mt-intro button { margin-top:6px }
  .mt-work .mt-map { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0 }
  .mt-work .mt-scroll { overflow:auto; min-height:125px; scrollbar-width:thin; overscroll-behavior:contain }
  .mt-work .mt-scene { min-width:100%; width:max-content; min-height:100%; display:flex; flex-direction:column; justify-content:center; align-items:stretch; position:relative; isolation:isolate; padding:24px clamp(14px,3.2cqw,38px); user-select:none }
  .mt-work .mt-gap { height:clamp(92px,16cqw,166px); min-height:calc(34px + var(--line-count) * 19px); flex:none }
  .mt-work .mt-row { display:flex; justify-content:space-evenly; align-items:flex-start; gap:clamp(12px,5cqw,60px) }
  .mt-work .mt-top { align-items:flex-end }
  .mt-work .mt-node { display:flex; flex-direction:column-reverse; flex:0 0 auto; width:max(256px, min(41cqw,330px), calc(var(--count) * 51px + 16px)); border:1px solid var(--edge); border-radius:14px; background:white; box-shadow:0 2px 4px #1d413709,0 7px 18px #1d41370a }
  .mt-work .mt-top .mt-node { flex-direction:column; width:max(300px, min(54cqw,390px), calc(var(--count) * 52px + 16px)) }
  .mt-work .mt-node:has(.mt-port[aria-pressed=true]) { border-color:#87b7ae; box-shadow:0 0 0 3px #dff1ec,0 5px 12px #1d413710 }
  .mt-work .mt-node-title { display:flex; justify-content:center; align-items:center; min-height:76px; gap:clamp(8px,1.8cqw,20px); padding:12px }
  .mt-work .mt-device-image { display:block; width:43%; max-width:138px; height:46px; object-fit:contain; filter:drop-shadow(0 4px 3px #182e2e10) }
  .mt-work .mt-node-title div { min-width:0 }
  .mt-work .mt-node-title :is(h4,span) { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; line-height:1.55 }
  .mt-work .mt-node-title h4 { font-size:15px; font-weight:600 }
  .mt-work .mt-node-title span { font-size:12px; color:var(--sub); margin-top:2px }
  .mt-work .mt-jacks { display:flex; justify-content:center; gap:4px; padding:6px 8px; border-bottom:1px solid var(--edge); font-variant-numeric:tabular-nums }
  .mt-work .mt-top .mt-jacks { border-top:1px solid var(--edge); border-bottom:0 }
  .mt-work .mt-jacks .mt-port,.mt-work .mt-overflow { flex:1; min-width:0; max-width:80px; height:54px; border:0; padding:2px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; font-size:12px; font-weight:500; color:var(--sub); border-radius:8px; background:transparent; transition:background .15s,box-shadow .15s }
  .mt-work .mt-overflow { flex:0 0 36px; position:relative; background:#edf4f2 }
  .mt-work .mt-overflow:focus-within { outline:2px solid var(--teal) }
  .mt-work .mt-overflow select { position:absolute; inset:0; opacity:0; cursor:pointer; height:100%; padding:0 }
  .mt-work .mt-top .mt-jacks .mt-port { flex-direction:column-reverse }
  .mt-work .mt-port span { display:flex; align-items:center; max-width:100%; justify-content:center; gap:5px; line-height:16px }
  .mt-work .mt-port b { font-weight:inherit; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .mt-work .mt-led { display:inline-block; height:7px; width:7px; flex:none; background:#16844e; border-radius:50%; box-shadow:0 0 0 2px #15844d1a }
  .mt-work .mt-led[data-link=unknown] { background:transparent; box-shadow:none; border:1.4px solid var(--sub) }
  .mt-work .mt-led[data-link=down] { height:3px; border-radius:2px; background:#bb600e; box-shadow:none }
  .mt-work .mt-port .mt-socket { display:flex; flex:none; position:relative; align-items:center; justify-content:center; width:29px; height:18px; border-radius:3px; background:linear-gradient(165deg,#b7c3c6,#e2e8e8 50%,#a8b6b8); border:1px solid #88999b; box-shadow:0 1px 2px #1d413711 }
  .mt-work .mt-socket:before { content:""; display:block; width:23px; height:12px; background:linear-gradient(#202d31,#384246); border:1px solid #142427; border-radius:2px }
  .mt-work .mt-socket:after { position:absolute; content:""; height:3px; width:15px; bottom:3px; background:repeating-linear-gradient(to right,#b3a181 0 1.5px,transparent 1.5px 3.35px) }
  .mt-work [data-used=true] .mt-socket:after { bottom:auto; width:19px; height:10px; background:linear-gradient(#617079,#435259); border:1px solid #8da3a5; border-radius:2px }
  .mt-work .mt-jacks button[data-used=true] { color:var(--vd-ink); font-weight:600; background:#f1f5f4 }
  .mt-work .mt-jacks button[data-state=valid] { background:var(--pale); color:var(--teal); box-shadow:inset 0 0 0 1px #7bb4a8 }
  .mt-work .mt-jacks [data-state=valid] .mt-socket:after { width:9px; height:9px; bottom:auto; background:linear-gradient(#d1fff2,#d1fff2) center/2px 9px no-repeat,linear-gradient(#d1fff2,#d1fff2) center/9px 2px no-repeat }
  .mt-work .mt-jacks button:is([data-state=selected],:hover:enabled,:focus-visible) { background:var(--pale); color:var(--teal); box-shadow:inset 0 0 0 1.7px var(--teal) }
  .mt-work .mt-jacks [data-state=dim] .mt-socket { opacity:.45 }
  .mt-work .mt-jacks [data-state=replace] { box-shadow:inset 0 0 0 1.5px #bd6a2e }
  .mt-work .mt-cables { position:absolute; inset:0; width:100%; height:100%; z-index:2; pointer-events:none }
  .mt-work .mt-line { fill:none; stroke-linecap:round; stroke-linejoin:round; color:#358980; transition:opacity .14s,color .14s }
  .mt-work .mt-line .mt-actual { stroke:currentColor; stroke-width:3.5; animation:mt-connect .28s ease-out }
  .mt-work .mt-line .mt-rim { stroke:var(--paper); stroke-width:8 }
  .mt-work .mt-line .mt-hit { stroke:transparent; pointer-events:stroke; cursor:pointer; stroke-width:22 }
  .mt-work .mt-hot { color:#076358 }
  .mt-work .mt-hot .mt-actual { stroke-width:4.5 }
  .mt-work .mt-line.mt-faint { opacity:.38 }
  .mt-work .mt-ghost .mt-actual { stroke-dasharray:6 6; stroke-width:2.5; color:var(--teal); animation:none }
  @keyframes mt-connect { from { stroke-dasharray:0 1 } to { stroke-dasharray:1 0 } }
  .mt-work .mt-legend,.mt-work .mt-legend div,.mt-work .mt-legend span { display:flex; align-items:center; gap:14px; flex-wrap:wrap }
  .mt-work .mt-legend { padding:3px 20px 10px; gap:6px; justify-content:space-between; color:var(--sub); font-size:12px }
  .mt-work .mt-legend span { gap:6px }
  .mt-work .mt-legend button { display:flex; align-items:center; gap:8px; background:transparent; border-color:transparent; color:var(--teal); padding:4px }
  .mt-work .mt-legend button:before { content:""; height:3px; border-radius:3px; width:18px; background:#358980 }
  .mt-work .mt-dock { border-top:1px solid var(--edge); background:white; padding:15px 22px; display:flex; align-items:center; gap:10px; flex-wrap:wrap }
  .mt-work .mt-dock [role=status] { flex:1 1 212px; overflow-wrap:anywhere; min-width:0 }
  .mt-work .mt-dock strong { font-size:14px; font-weight:550 }
  .mt-work .mt-dock small { display:block; margin-top:3px }
  .mt-work .mt-dock small[data-down=true] { color:#945416; font-weight:500 }
  .mt-work .mt-warn { width:100%; color:#a5442f; overflow-wrap:anywhere }
  .mt-work .mt-lines { background:white; border-top:1px solid var(--edge); max-height:150px; overflow:auto; padding:6px 16px }
  .mt-work .mt-lines button { display:flex; align-items:center; justify-content:space-between; gap:12px; overflow-wrap:anywhere; width:100%; text-align:left; border-color:transparent }
  .mt-work .mt-lines small { flex:0 1 auto; text-align:right }
  .mt-work .mt-restore { align-self:flex-end; position:absolute; bottom:14px; right:16px }
  .mt-work { position:relative }
  @container mt-editor (max-width:650px) {
    .mt-work .mt-scene { padding:12px 10px }
    .mt-work .mt-gap { height:90px; min-height:calc(26px + var(--line-count) * 15px) }
    .mt-work .mt-row { gap:12px }
    .mt-work .mt-node { width:max(232px,calc(var(--count) * 49px + 10px)) }
    .mt-work .mt-node-title { gap:9px; padding:8px 10px; min-height:64px }
    .mt-work .mt-device-image { width:39%; height:38px }
    .mt-work .mt-node-title span { font-size:11px }
    .mt-work .mt-heading,.mt-work .mt-dock { padding:12px }
    .mt-work .mt-actions { gap:6px }
    .mt-work .mt-actions button { padding:6px 9px }
  }
  @container verification (max-width:755px) {
    .mt-shell .mt-work { flex-direction:column }
    .mt-work .mt-rail { flex:0 0 auto; border-right:0; border-bottom:1px solid var(--edge) }
    .mt-work .mt-picker { padding:7px 12px; min-height:48px }
    .mt-work .mt-pool { display:flex; flex-direction:row; align-items:center; padding:6px 12px; gap:8px }
    .mt-work .mt-pool header { display:none }
    .mt-work .mt-members { display:flex; gap:4px }
    .mt-work .mt-members label { margin:0; flex:none; padding:6px 9px }
    .mt-work .mt-editor { min-height:495px }
  }
  .mt-work .mt-has-chassis .mt-scene { padding:14px 16px }
  .mt-work .mt-has-chassis .mt-top { gap:18px }
  .mt-work .mt-has-chassis .mt-top .mt-node { width:max(236px,min(40cqw,320px),calc(var(--count) * 44px + 16px)) }
  .mt-work .mt-has-chassis .mt-node-title { min-height:54px; padding:6px 12px }
  .mt-work .mt-has-chassis .mt-node-title .mt-device-image { height:36px }
  .mt-work .mt-has-chassis .mt-jacks { padding-block:4px }
  .mt-work .mt-has-chassis .mt-jacks .mt-port { height:49px }
  .mt-work .mt-has-chassis .mt-gap { height:clamp(78px,13cqw,135px); min-height:calc(20px + var(--line-count) * 15px) }
  .mt-work .mt-row .mt-node.mt-enclosure { width:max(min(92cqw,880px),588px,calc(var(--terminations) * 91px + 158px)); min-height:0; border-color:#c8d7d2; border-radius:12px }
  .mt-work .mt-caption { display:flex; align-items:center; gap:10px; padding:5px 14px; min-height:44px; border-top:1px solid var(--edge) }
  .mt-work .mt-caption .mt-device-image { width:94px; height:32px }
  .mt-work .mt-caption h4 { font-size:14px; font-weight:600; min-width:0 }
  .mt-work .mt-caption :is(h4,span) { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .mt-work .mt-caption span { color:var(--sub); font-size:12px }
  .mt-work .mt-caption small { white-space:nowrap; margin-left:auto }
  .mt-work .mt-controllers { display:flex; gap:9px; padding:10px 11px }
  .mt-work .mt-controller { display:flex; flex-direction:column; flex:1 1 255px; min-width:254px; padding:6px; border:1px solid #d6e0dd; border-radius:8px; background:#eff3f2 }
  .mt-work .mt-top .mt-controller { flex-direction:column-reverse }
  .mt-work .mt-controller strong { white-space:nowrap; color:#30514d; font-size:12px; line-height:15px; margin-right:auto; font-weight:600 }
  .mt-work .mt-cage { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(86px,100%),1fr)); gap:5px }
  .mt-work .mt-controller[data-controller]:not([data-controller=""]) .mt-cage { grid-template-columns:repeat(3,minmax(0,1fr)) }
  .mt-work .mt-bay { min-width:0; background:#fff; border:1px solid #c1d1cd; box-shadow:0 1px 2px #1b403509; padding:4px 4px 3px; border-radius:5px; color:#193c37 }
  .mt-work .mt-bay header { display:flex; align-items:baseline; justify-content:space-between; gap:4px; line-height:15px; font-size:11px; padding:0 1px }
  .mt-work .mt-bay header :is(b,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .mt-work .mt-bay header b { font-weight:600; flex-shrink:0; max-width:65% }
  .mt-work .mt-bay header span { color:var(--sub); font-size:10px }
  .mt-work .mt-bay .mt-bay-state { display:block; min-width:0; font:11px/1.4 monospace; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:center; color:#40595a }
  .mt-work .mt-bay[data-empty=true] { background:#e6edea; border-color:#d3dfdb; box-shadow:none; color:#637671 }
  .mt-work .mt-blank { height:32px; background:radial-gradient(#becdc9 1.05px,transparent 1.2px) 50% / 5px 5px; mask-image:linear-gradient(90deg,transparent,#111 15%,#111 85%,transparent) }
  .mt-work .mt-bay:has([data-state=selected]) { border-color:var(--teal); box-shadow:0 0 0 1px var(--teal) }
  .mt-work .mt-terminations { min-height:36px; display:flex; align-items:center; justify-content:space-around; gap:6px; padding:0 2px 5px }
  .mt-work .mt-terminations .mt-termination { background:#eff5f2; display:inline-flex; align-items:center; min-height:26px; padding:3px 7px; border-color:#d6e6e1; gap:6px; font-variant-numeric:tabular-nums; font-weight:550; font-size:11px; color:var(--teal); max-width:170px; min-width:0 }
  .mt-work .mt-termination span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .mt-work .mt-termination i { flex:none; width:16px; height:14px; border-radius:3px; background:#236760 }
  .mt-work .mt-termination[data-lit=true] { box-shadow:0 0 0 1px var(--teal); background:#d9f1e9 }
  .mt-work .mt-face { display:grid; grid-template-columns:repeat(auto-fit,minmax(18px,1fr)); gap:1px; margin-top:2px }
  .mt-work .mt-face .mt-port { min-width:0; min-height:34px; padding:3px 0 0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1px; position:relative; background:transparent; border:none; border-radius:4px; font-size:10px }
  .mt-work .mt-face .mt-socket { position:relative; display:block; background:linear-gradient(#14252a,#3d5356); border:1px solid #96a6a7; border-radius:2px; width:16px; height:12px }
  .mt-work .mt-face .mt-socket:before { display:none }
  .mt-work .mt-face .mt-socket:after { width:10px; height:2px; left:2px; bottom:1px }
  .mt-work .mt-face .mt-led { position:absolute; right:calc(50% - 9px); top:2px; width:6px; height:6px; border:1px solid white; box-shadow:0 0 0 1px #b2d8c1; background:#109b55 }
  .mt-work .mt-face .mt-led[data-link=unknown] { background:white; border:1px solid #839592; box-shadow:none }
  .mt-work .mt-face .mt-led[data-link=down] { background:#ca6714; height:5px; box-shadow:none }
  .mt-work .mt-face .mt-port[data-used=true] { color:#085d50; font-weight:650; background:#d9eee7 }
  .mt-work .mt-face [data-used=true] .mt-socket:after { height:6px; border:0; background:#7894a4; box-shadow:none; bottom:2px }
  .mt-work .mt-face .mt-port[data-state=dim] { color:#6e817c }
  .mt-work .mt-face .mt-port[data-state=valid] { box-shadow:inset 0 0 0 1px #78baab; background:#e3f5ef }
  .mt-work .mt-face [data-state=valid] .mt-socket:after { width:8px; height:8px; left:3px; bottom:1px; background:linear-gradient(white,white) center/2px 8px no-repeat,linear-gradient(white,white) center/8px 2px no-repeat }
  .mt-work .mt-face .mt-port:is(:hover:enabled,[data-state=selected]) { background:#d4efe8; box-shadow:inset 0 0 0 1.5px #11695f }
  .mt-work .mt-face .mt-port[data-state=replace] { box-shadow:inset 0 0 0 1.5px #bd6a2e }
  .mt-work .mt-row .mt-node.mt-dorado {
    width:max(300px,min(calc(96cqw - 32px),980px),calc(var(--terminations) * 29px + 24px));
    padding:0 9px; overflow:hidden; font-variant-numeric:tabular-nums
  }
  .mt-work .mt-dorado .mt-caption { padding-inline:4px; flex-wrap:wrap; gap:4px 10px; padding-block:5px }
  .mt-work .mt-dorado .mt-bay { display:flex; flex-direction:column; align-items:stretch; justify-content:center }
  .mt-work .mt-dorado .mt-blank { flex:1; min-height:30px }
  .mt-work .mt-dorado .mt-face { grid-template-columns:repeat(auto-fit,minmax(22px,1fr)); max-height:174px; overflow:auto; scrollbar-width:thin }
  .mt-work .mt-dorado .mt-face .mt-port { font-size:11px }
  .mt-work .mt-dorado .dp-fixed:has(.mt-built-in) { min-width:108px }
  .mt-work .mt-dorado .mt-built-in { width:100%; min-width:0; color:#193c37; background:#eff5f2; border-radius:4px; padding:3px; text-align:center }
  .mt-work .mt-dorado :is(.mt-built-in,.mt-extra) strong { font-size:11px; font-weight:600 }
  .mt-work .mt-dorado .mt-extra { padding:6px 4px }
  .mt-work .mt-dorado .mt-extra .mt-face { grid-template-columns:repeat(auto-fit,minmax(100px,1fr)) }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay { justify-content:flex-start; padding:3px 2px }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay header { flex-direction:column; align-items:center; gap:0 }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay header :is(b,span) { max-width:100% }
  .mt-work .mt-dorado[data-layout=matrix] .mt-bay .mt-face { grid-template-columns:minmax(0,1fr) }
  .mt-work .mt-dorado .mt-terminations { padding:4px 0; gap:3px }
  .mt-work .mt-dorado .mt-terminations .mt-termination {
    container:mt-anchor / inline-size; flex:0 1 126px; padding:3px 4px; min-width:26px; justify-content:center
  }
  @container mt-anchor (max-width:65px) {
    .mt-work .mt-dorado .mt-termination span { display:none }
  }
  @container mt-editor (max-width:730px) {
    .mt-work .mt-has-chassis .mt-scene { padding:7px }
    .mt-work .mt-has-chassis .mt-row { gap:9px }
    .mt-work .mt-has-chassis .mt-node-title { min-height:46px; padding:3px 8px }
    .mt-work .mt-has-chassis .mt-gap { height:68px; min-height:calc(10px + var(--line-count) * 14px) }
    .mt-work .mt-has-chassis .mt-jacks .mt-port { height:44px; gap:3px }
    .mt-work .mt-has-chassis .mt-controllers { padding:6px; gap:5px }
    .mt-work .mt-controller { padding:4px }
    .mt-work .mt-cage { gap:3px }
    .mt-work .mt-bay { padding:2px 3px }
    .mt-work .mt-face { margin-top:0 }
    .mt-work .mt-caption { min-height:32px; padding:2px 10px }
    .mt-work .mt-terminations { min-height:33px }
    .mt-work .mt-row .mt-node.mt-dorado { width:max(265px,calc(100cqw - 18px),calc(var(--terminations) * 29px + 24px)); padding:0 5px }
    .mt-work .mt-dorado .mt-caption .mt-device-image { display:none }
  }
  @media (prefers-reduced-motion:reduce) {
    .mt-work .mt-line .mt-actual { animation:none }
    .mt-work .mt-line,.mt-work .mt-jacks .mt-port { transition:none }
  }
`
