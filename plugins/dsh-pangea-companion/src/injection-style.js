export const injectionStyle = `
.ed-shell .iw-main .ed-inner { padding:clamp(12px,2vh,22px) var(--ed-wide-inset,clamp(18px,3cqw,42px)) 24px }
.ed-shell .iw-main .ed-heading { margin:0 0 10px }
.ed-shell .iw-main .ed-heading h2 { font-size:19px; letter-spacing:0 }
.ed-shell .iw-main .ed-tasks { --ed-h:84px; border-radius:12px; box-shadow:0 4px 12px -8px #213f3624 }
.ed-shell .iw-main .ed-ident b { font-size:17px }
.ed-shell .iw-main .ed-now b { font-weight:600 }
.ed-shell .iw-main .iw-desk { margin-top:12px; min-width:0 }
.ed-shell .iw-main .iw-nav,.ed-shell .iw-main [role=tablist] { display:flex; gap:clamp(14px,3cqw,32px); align-items:center; min-width:0 }
.ed-shell .iw-main .iw-nav { justify-content:space-between; flex-wrap:wrap; gap:6px; border-bottom:1px solid var(--vd-line); margin-bottom:20px }
.ed-shell .iw-main .iw-nav button { padding:9px 0; color:var(--vd-muted); border-radius:0; min-height:42px; position:relative; white-space:nowrap }
.ed-shell .iw-main .iw-nav button:hover { background:none; color:var(--ed-accent) }
.ed-shell .iw-main .iw-nav button[aria-selected=true] { font-weight:620; color:var(--ed-accent) }
.ed-shell .iw-main .iw-nav button[aria-selected=true]:after { content:""; position:absolute; inset:auto 0 -1px; height:2.5px; background:var(--ed-accent); border-radius:4px }
.ed-shell .iw-main .iw-nav button.ed-manage { font-size:13px }
.ed-shell .iw-main .iw-nav button.iw-origin { margin-left:auto; font-size:13px; color:#815019; gap:5px }
.ed-shell .iw-main .iw-nav .iw-origin[data-verified=true] { color:var(--ed-accent) }
.ed-shell .iw-main .iw-nav button.ed-manage:after { content:"›"; font:20px/1 sans-serif; margin-top:-2px }
.ed-shell .iw-main .ed-grid { grid-template-columns:minmax(218px,28fr) minmax(0,72fr); gap:clamp(18px,2.5cqw,30px) }
.ed-shell .iw-main .ed-grid>div,.ed-shell .iw-main .ed-grid>section { min-width:0 }
.ed-shell .iw-main button:disabled { cursor:default }
.ed-shell .iw-main .iw-desk button:not(.ed-stage):disabled { opacity:.52 }
.ed-shell .iw-main .ed-stage { height:46px }
.ed-shell .iw-main .ed-stage[data-state=running] { color:var(--ed-accent) }
.ed-shell .iw-main .ed-output { background:#152238; box-shadow:none; min-height:226px }
.ed-shell .iw-main .ed-output[data-state=failed] .ed-result { color:#ffafa0 }
.ed-shell .iw-main .iw-panel,.ed-shell .iw-main .iw-focus { background:white; border-radius:14px; border:1px solid var(--vd-line); padding:18px 20px; overflow-wrap:anywhere; box-shadow:0 4px 14px -10px #092c2522 }
.ed-shell .iw-main .iw-focus { padding:10px }
.ed-shell .iw-main .iw-focus .ed-output { border-radius:9px }
.ed-shell .iw-main .iw-focus .iw-bottom { padding:0 2px; margin-top:10px }
.ed-shell .iw-main :is(.iw-bottom,.iw-path,.iw-track-head,.iw-keep,.iw-chain,.iw-fact) { display:flex; flex-wrap:wrap; align-items:center; gap:10px; min-width:0 }
.ed-shell .iw-main .iw-bottom { margin-top:18px; justify-content:flex-end; gap:6px }
.ed-shell .iw-main .iw-bottom button,.ed-shell .iw-main .iw-track-head button,.ed-shell .iw-main .iw-panel button { padding:7px 11px; font-size:13px; color:var(--vd-muted) }
.ed-shell .iw-main .iw-bottom button.ed-follow { margin-right:auto }
.ed-shell .iw-main .iw-bottom button.iw-primary,.ed-shell .iw-main .iw-panel button.iw-primary { color:#fff; background:var(--pangea-blue,#0868ee); font-weight:550; padding:8px 14px; border-radius:8px }
.ed-shell .iw-main .iw-bottom button.iw-primary:hover:not(:disabled) { background:var(--ed-accent) }
.ed-shell .iw-main .iw-track { margin-top:20px }
.ed-shell .iw-main .iw-track-head { gap:6px }
.ed-shell .iw-main .iw-track-head b { font-weight:600 }
.ed-shell .iw-main .iw-track-head small { margin-right:auto; font:12px var(--ed-mono); color:var(--ed-quiet) }
.ed-shell .iw-main .iw-rail { display:flex; gap:6px; position:relative; overflow-x:auto; padding:6px 0 2px; scrollbar-width:thin; overscroll-behavior-inline:contain }
.ed-shell .iw-main .iw-rail button.ed-log { display:grid; grid-template-columns:16px minmax(0,1fr); flex:0 0 auto; width:auto; min-width:122px; max-width:225px; padding:8px 11px; gap:3px 7px; border-radius:8px; border:1px solid var(--vd-line); background:#ffffff9e }
.ed-shell .iw-main .iw-rail button.ed-log[aria-pressed=true] { color:var(--ed-accent); border-color:#91b7f0; background:var(--ed-pick) }
.ed-shell .iw-main .iw-rail button.ed-log:is([data-state=failed],[data-state=issue]) { color:var(--ed-bad); border-color:#ddb1aa; background:#fff2ee }
.ed-shell .iw-main .iw-rail button.ed-log:hover { border-color:#91b7f0 }
.ed-shell .iw-main .iw-rail time { margin:0; grid-column:2 }
.ed-shell .iw-main .iw-menu { display:grid; gap:4px; overflow:auto; max-height:clamp(230px,48vh,550px); scrollbar-width:thin }
.ed-shell .iw-main .iw-menu button { width:100%; padding:12px; gap:10px; justify-content:flex-start; min-width:0; color:var(--vd-muted); line-height:1.45 }
.ed-shell .iw-main .iw-menu button[aria-pressed=true] { background:var(--ed-pick); color:#134ea5; font-weight:590 }
.ed-shell .iw-main .iw-menu button span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.ed-shell .iw-main .iw-menu button small { max-width:46%; font-size:12px; margin-left:auto; color:var(--ed-quiet); overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.ed-shell .iw-main .iw-panel h3 { font-size:16px; font-weight:610; margin-bottom:7px }
.ed-shell .iw-main :is(.iw-panel,.iw-focus) p { font-size:14px; line-height:1.7; margin:12px 0; color:var(--vd-muted) }
.ed-shell .iw-main .iw-panel small,.ed-shell .iw-main .iw-repo { color:var(--ed-quiet); font:12px/1.7 var(--ed-mono); display:block; margin-bottom:10px }
.ed-shell .iw-main .iw-panel :is(pre,code),.ed-shell .iw-main .iw-path code { font:13px/1.6 var(--ed-mono); white-space:pre-wrap; overflow-wrap:anywhere; min-width:0 }
.ed-shell .iw-main .iw-panel pre { background:var(--vd-wash); color:var(--vd-muted); padding:12px; border-radius:8px; max-height:300px; overflow:auto }
.ed-shell .iw-main .iw-path,.ed-shell .iw-main .iw-points { padding:4px 8px 11px; color:var(--ed-accent); font-size:13px }
.ed-shell .iw-main .iw-points { color:var(--vd-muted); font:12px var(--ed-mono) }
.ed-shell .iw-main .iw-panel a { display:block; color:var(--ed-accent); margin-block:8px }
.ed-shell .iw-main .iw-panel .iw-fact { justify-content:space-between; padding-block:11px; border-bottom:1px solid var(--vd-line) }
.ed-shell .iw-main .iw-receipt { border-top:1px solid var(--vd-line); padding-top:15px }
.ed-shell .iw-main .iw-receipt h3 { color:var(--ed-accent); font-size:14px }
.ed-shell .iw-main .iw-keep { margin-block:14px; color:var(--vd-muted); font-size:13px }
.ed-shell .iw-main .iw-keep span { color:var(--ed-accent); background:#e3f4eb; border-radius:6px; padding:3px 7px }
.ed-shell .iw-main .iw-chain { margin:12px 0; background:#1e304e; color:#daeee7; padding:14px 17px; border-radius:9px; font-size:13px }
.ed-shell .iw-main .iw-chain del { color:#ffaf98; text-decoration-thickness:1px }
.ed-shell .iw-main .iw-chain svg { color:#91b7f0; flex:1; min-width:24px; max-width:65px }
.ed-shell .iw-main .iw-desk .iw-caution { color:#9c3c2d; overflow-wrap:anywhere }
.ed-shell .iw-main .iw-desk .iw-notice { padding:6px 10px; color:#7d4813; background:#fff1dc; margin-bottom:12px; font-size:13px }
.ed-shell .iw-main .iw-desk select { border-radius:7px; padding:7px; color:inherit; background:white; border:1px solid var(--vd-line); margin:0 0 10px; max-width:100% }
.ed-shell .iw-main .iw-panel.iw-point-panel { padding:0; overflow:hidden }
.ed-shell .iw-main .iw-point-panel p { margin:8px 20px 14px; font-size:13px }
.ed-shell .iw-main .iw-point-head { display:flex; flex-wrap:wrap; align-items:center; gap:6px; min-height:61px; padding:9px 15px 9px 20px }
.ed-shell .iw-main .iw-point-head h3 { margin:0 5px 0 0 }
.ed-shell .iw-main .iw-point-head>span { font-size:13px; color:var(--ed-quiet); margin-right:auto }
.ed-shell .iw-main .iw-point-head button.iw-rebuild { color:#815019; background:#fff3e4 }
.ed-shell .iw-main .iw-ownership { display:grid; gap:4px; padding:9px 20px; color:#815019; background:#fff6e9; font-size:13px; line-height:1.6 }
.ed-shell .iw-main .iw-ownership[data-verified=true] { color:#176950; background:#f6f9fe }
.ed-shell .iw-main .iw-ownership :is(summary,summary>span,[role=status]) { display:flex; align-items:center; flex-wrap:wrap; gap:4px 7px }
.ed-shell .iw-main .iw-ownership b { font-weight:590 }
.ed-shell .iw-main .iw-ownership summary { cursor:pointer; justify-content:space-between }
.ed-shell .iw-main .iw-ownership summary::-webkit-details-marker { display:none }
.ed-shell .iw-main .iw-ownership details[open] summary>span:last-child svg { transform:rotate(90deg) }
.ed-shell .iw-main .iw-basis { margin-block:8px 4px; max-height:24vh; overflow:auto; color:var(--vd-muted); scrollbar-width:thin }
.ed-shell .iw-main .iw-basis>div { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,2fr); gap:10px; margin-top:5px }
.ed-shell .iw-main .iw-point-list { max-height:clamp(210px,43vh,520px); overflow-y:auto; scrollbar-width:thin }
.ed-shell .iw-main .iw-point { display:grid; grid-template-columns:18px minmax(0,1.45fr) minmax(0,1fr) 70px 54px; align-items:center; gap:4px clamp(8px,1.6cqw,20px); padding:12px 16px 12px 20px; border-top:1px solid var(--vd-line) }
.ed-shell .iw-main .iw-point:hover { background:var(--vd-wash) }
.ed-shell .iw-main .iw-point[data-picked=true] { background:#f6f9fe; box-shadow:inset 3px 0 #187568 }
.ed-shell .iw-main .iw-point input[type=checkbox] { margin:0; width:16px; height:16px; accent-color:var(--ed-accent); cursor:pointer; padding:0 }
.ed-shell .iw-main .iw-point input:disabled { cursor:default }
.ed-shell .iw-main .iw-point-ident { display:flex; align-items:center; flex-wrap:wrap; gap:3px 7px; min-width:0 }
.ed-shell .iw-main .iw-point-ident b { color:var(--pangea-blue,#0868ee); font-weight:580; line-height:1.4; overflow-wrap:anywhere }
.ed-shell .iw-main .iw-point-ident small { width:100%; margin:0; font-size:12px; line-height:1.5 }
.ed-shell .iw-main .iw-point-ident .iw-shared { padding:1px 6px; display:inline-flex; align-items:center; gap:4px; border-radius:5px; background:#edf1f6; color:#465c71; font-size:12px }
.ed-shell .iw-main button.iw-point-file { justify-content:flex-start; padding:6px; color:var(--vd-muted); font:12px var(--ed-mono) }
.ed-shell .iw-main .iw-point-file span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; direction:rtl; text-align:left }
.ed-shell .iw-main .iw-point-state { display:flex; gap:6px; align-items:center; color:var(--vd-muted); font-size:13px }
.ed-shell .iw-main .iw-point-state:before { content:""; width:6px; height:6px; border-radius:100%; background:currentColor; opacity:.6 }
.ed-shell .iw-main .iw-point-state[data-present=true] { color:var(--ed-accent) }
.ed-shell .iw-main .iw-point-state[data-present=true]:before { opacity:.9 }
.ed-shell .iw-main .iw-point button.iw-point-action { color:#134ea5; font-weight:570; border:1px solid var(--vd-line); background:white; padding:6px }
.ed-shell .iw-main .iw-point button.iw-point-action:hover:not(:disabled) { background:#f6f9fe; border-color:#91b7f0 }
.ed-shell .iw-main .iw-back { display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding-bottom:10px; font-size:12px; color:var(--ed-quiet) }
.ed-shell .iw-main .iw-back button { padding:5px 8px; font-size:13px; color:var(--ed-accent); background:var(--ed-pick) }
.ed-shell .iw-main .iw-build-points { display:grid; gap:5px; padding:12px 14px; border-radius:8px; background:#f6f9fe; margin:12px 0; font-size:13px; line-height:1.6; color:var(--vd-muted) }
.ed-shell .iw-main .iw-build-points b { font-weight:610 }
.ed-shell .iw-main .iw-build-points summary { cursor:pointer }
.ed-shell .iw-main .iw-build-points p { margin:0; font-size:13px; color:#815019 }
.ed-shell .iw-main .iw-register { display:grid; gap:10px; font-size:13px; color:var(--vd-muted) }
.ed-shell .iw-main .iw-register label { display:grid; gap:5px; min-width:0 }
.ed-shell .iw-main .iw-register input { width:100%; min-width:0; border:1px solid var(--vd-line); border-radius:7px; padding:8px 10px; font:inherit; color:var(--vd-ink); background:white; box-shadow:none; height:auto }
.ed-shell .iw-main .iw-register .iw-bottom { margin-top:2px }
.ed-shell .iw-main .iw-ci { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; font-size:13px; color:var(--vd-muted); margin:12px 0 }
.ed-shell .iw-main .iw-ci:empty { display:none }
.ed-shell .iw-main .iw-ci :is(.iw-ci-line,.iw-ci-actions,.iw-ci-artifact b,.iw-ci-consent) { display:flex; align-items:center; flex-wrap:wrap; gap:6px 9px; min-width:0 }
.ed-shell .iw-main .iw-ci b { font-weight:600; color:var(--vd-ink) }
.ed-shell .iw-main .iw-ci .iw-ci-line>b { margin-right:auto }
.ed-shell .iw-main .iw-ci .iw-ci-actions { justify-content:flex-end }
.ed-shell .iw-main .iw-ci .iw-ci-line button,.ed-shell .iw-main .iw-ci-actions button { border:1px solid var(--vd-line); max-width:100% }
.ed-shell .iw-main .iw-ci button.iw-primary { border-color:transparent }
.ed-shell .iw-main .iw-ci small,.ed-shell .iw-main .iw-ci p,.ed-shell .iw-main .iw-ci select { margin:0; font:inherit; line-height:1.6 }
.ed-shell .iw-main .iw-ci small { font-size:12px }
.ed-shell .iw-main .iw-ci .iw-ci-warning { background:#fff5e6; padding:9px 12px; border-radius:7px; color:#815019 }
.ed-shell .iw-main .iw-ci .iw-ci-settings { border-block:1px solid var(--vd-line); padding:14px 0; gap:14px }
.ed-shell .iw-main .iw-ci .iw-ci-fields { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)) }
.ed-shell .iw-main .iw-ci select { width:100%; min-width:0; text-overflow:ellipsis }
.ed-shell .iw-main .iw-ci .iw-ci-consent { display:grid; grid-template-columns:16px minmax(0,1fr) }
.ed-shell .iw-main .iw-ci input[type=checkbox] { width:16px; height:16px; margin:0; padding:0; accent-color:var(--ed-accent) }
.ed-shell .iw-main .iw-ci .iw-ci-receipt { display:grid; gap:7px; grid-template-columns:minmax(0,1fr); padding:14px; border-radius:9px; background:var(--vd-wash) }
.ed-shell .iw-main .iw-ci .iw-ci-receipt .iw-ci-line>b { color:var(--ed-accent) }
.ed-shell .iw-main .iw-ci .iw-ci-receipt:is([data-state=failed],[data-state=mismatch]) .iw-ci-line>b { color:var(--ed-bad) }
.ed-shell .iw-main .iw-ci .iw-ci-receipt[data-state=paused] .iw-ci-line>b { color:#815019 }
.ed-shell .iw-main .iw-ci progress { width:100%; min-width:0; height:7px; accent-color:var(--ed-accent) }
.ed-shell .iw-main .iw-ci .iw-ci-artifact { display:grid; gap:4px; padding:10px 0 4px; border-top:1px solid var(--vd-line) }
.ed-shell .iw-main .iw-ci summary { cursor:pointer }
.ed-shell .iw-main .iw-ci details>.iw-ci-receipt { margin-top:8px }
@media (prefers-reduced-motion:no-preference) {
  .iw-main .iw-nav [aria-selected=true]:after { animation:iw-select .18s ease-out; transform-origin:left }
  .iw-main [role=tabpanel]>.ed-grid,.iw-main .iw-chain,.iw-main .iw-receipt h3 { animation:ed-event .18s ease-out }
  @keyframes iw-select { from { transform:scaleX(.25) } }
}
@container ed (max-width:610px) {
  .ed-shell .iw-main .ed-tasks { --ed-h:112px }
  .ed-shell .iw-main .ed-progress { grid-area:1/2; font-size:11px }
  .ed-shell .iw-main .ed-ident b { font-size:14px }
}
@container ed (max-width:680px) {
  .ed-shell .iw-main .iw-point-head { padding:9px 12px }
  .ed-shell .iw-main .iw-ownership { padding-inline:12px }
  .ed-shell .iw-main .iw-point { grid-template-columns:16px minmax(0,1fr) 61px 47px; padding:10px 12px }
  .ed-shell .iw-main .iw-point-file { grid-area:2/2/3/5; justify-self:start; max-width:100% }
  .ed-shell .iw-main button.iw-point-file { padding:2px 0 }
  .ed-shell .iw-main .iw-point-ident .iw-shared { font-size:11px }
  .ed-shell .iw-main .iw-point-ident b { font-size:13px }

  .ed-shell .iw-main .ed-grid { display:flex; flex-direction:column; gap:12px }
  .ed-shell .iw-main .ed-grid>* { width:100% }
  .ed-shell .iw-main .iw-menu,.ed-shell .iw-main .ed-stages { display:flex; overflow:auto; max-height:none; padding-bottom:3px }
  .ed-shell .iw-main .iw-menu button,.ed-shell .iw-main button.ed-stage { flex:none; width:auto; font-size:13px; padding:8px; white-space:nowrap; height:36px }
  .ed-shell .iw-main .ed-stage:after,.ed-shell .iw-main .ed-stage small { display:none }
  .ed-shell .iw-main .iw-nav [role=tablist] { gap:13px; overflow-x:auto }
  .ed-shell .iw-main .iw-nav button { font-size:13px }
  .ed-shell .iw-main .iw-track-head button { padding:5px }
  .ed-shell .iw-main .iw-panel { padding:14px }
}
`
