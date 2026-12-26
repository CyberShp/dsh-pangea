export const injectionStyle = `
.ed-shell .iw-main .ed-inner { max-width:1160px; padding:clamp(15px,3.1vh,32px) clamp(18px,4.4cqw,56px) 24px }
.ed-shell .iw-main .ed-heading { margin:0 0 10px }
.ed-shell .iw-main .ed-heading h2 { font-size:15px; letter-spacing:.2px }
.ed-shell .iw-main .ed-tasks { --ed-h:84px; border-radius:12px; box-shadow:0 4px 12px -8px #213f3624 }
.ed-shell .iw-main .ed-ident b { font-size:17px }
.ed-shell .iw-main .ed-now b { font-weight:600 }
.ed-shell .iw-main .iw-desk { margin-top:12px; min-width:0 }
.ed-shell .iw-main .iw-nav,.ed-shell .iw-main [role=tablist] { display:flex; gap:clamp(14px,3cqw,32px); align-items:center; min-width:0 }
.ed-shell .iw-main .iw-nav { justify-content:space-between; flex-wrap:wrap; gap:6px; border-bottom:1px solid var(--vd-line); margin-bottom:20px }
.ed-shell .iw-main .iw-nav button { padding:9px 0; color:#536663; border-radius:0; min-height:42px; position:relative; white-space:nowrap }
.ed-shell .iw-main .iw-nav button:hover { background:none; color:var(--ed-green) }
.ed-shell .iw-main .iw-nav button[aria-selected=true] { font-weight:620; color:var(--ed-green) }
.ed-shell .iw-main .iw-nav button[aria-selected=true]:after { content:""; position:absolute; inset:auto 0 -1px; height:2.5px; background:var(--ed-green); border-radius:4px }
.ed-shell .iw-main .iw-nav button.ed-manage { font-size:13px }
.ed-shell .iw-main .iw-nav button.ed-manage:after { content:"›"; font:20px/1 sans-serif; margin-top:-2px }
.ed-shell .iw-main .ed-grid { grid-template-columns:minmax(218px,28fr) minmax(0,72fr); gap:clamp(18px,2.5cqw,30px) }
.ed-shell .iw-main .ed-grid>div,.ed-shell .iw-main .ed-grid>section { min-width:0 }
.ed-shell .iw-main button:disabled { cursor:default }
.ed-shell .iw-main .iw-desk button:not(.ed-stage):disabled { opacity:.52 }
.ed-shell .iw-main .ed-stage { height:46px }
.ed-shell .iw-main .ed-stage[data-state=running] { color:var(--ed-green) }
.ed-shell .iw-main .ed-output { background:#182725; box-shadow:none; min-height:226px }
.ed-shell .iw-main .ed-output[data-state=failed] .ed-result { color:#ffafa0 }
.ed-shell .iw-main .iw-panel,.ed-shell .iw-main .iw-focus { background:white; border-radius:14px; border:1px solid var(--vd-line); padding:18px 20px; overflow-wrap:anywhere; box-shadow:0 4px 14px -10px #092c2522 }
.ed-shell .iw-main .iw-focus { padding:10px }
.ed-shell .iw-main .iw-focus .ed-output { border-radius:9px }
.ed-shell .iw-main .iw-focus .iw-bottom { padding:0 2px; margin-top:10px }
.ed-shell .iw-main :is(.iw-bottom,.iw-path,.iw-track-head,.iw-keep,.iw-chain,.iw-fact) { display:flex; flex-wrap:wrap; align-items:center; gap:10px; min-width:0 }
.ed-shell .iw-main .iw-bottom { margin-top:18px; justify-content:flex-end; gap:6px }
.ed-shell .iw-main .iw-bottom button,.ed-shell .iw-main .iw-track-head button,.ed-shell .iw-main .iw-panel button { padding:7px 11px; font-size:13px; color:#425f5b }
.ed-shell .iw-main .iw-bottom button.ed-follow { margin-right:auto }
.ed-shell .iw-main .iw-bottom button.iw-primary,.ed-shell .iw-main .iw-panel button.iw-primary { color:#fff; background:#193d37; font-weight:550; padding:8px 14px; border-radius:8px }
.ed-shell .iw-main .iw-bottom button.iw-primary:hover:not(:disabled) { background:#11675b }
.ed-shell .iw-main .iw-track { margin-top:20px }
.ed-shell .iw-main .iw-track-head { gap:6px }
.ed-shell .iw-main .iw-track-head b { font-weight:600 }
.ed-shell .iw-main .iw-track-head small { margin-right:auto; font:12px var(--ed-mono); color:var(--ed-quiet) }
.ed-shell .iw-main .iw-rail { display:flex; gap:6px; position:relative; overflow-x:auto; padding:6px 0 2px; scrollbar-width:thin; overscroll-behavior-inline:contain }
.ed-shell .iw-main .iw-rail button.ed-log { display:grid; grid-template-columns:16px minmax(0,1fr); flex:0 0 auto; width:auto; min-width:122px; max-width:225px; padding:8px 11px; gap:3px 7px; border-radius:8px; border:1px solid var(--vd-line); background:#ffffff9e }
.ed-shell .iw-main .iw-rail button.ed-log[aria-pressed=true] { color:#0b5f51; border-color:#6ba99d; background:#e3f2ec }
.ed-shell .iw-main .iw-rail button.ed-log:is([data-state=failed],[data-state=issue]) { color:var(--ed-bad); border-color:#ddb1aa; background:#fff2ee }
.ed-shell .iw-main .iw-rail button.ed-log:hover { border-color:#65968e }
.ed-shell .iw-main .iw-rail time { margin:0; grid-column:2 }
.ed-shell .iw-main .iw-menu { display:grid; gap:4px; overflow:auto; max-height:clamp(230px,48vh,550px); scrollbar-width:thin }
.ed-shell .iw-main .iw-menu button { width:100%; padding:12px; gap:10px; justify-content:flex-start; min-width:0; color:#435e59; line-height:1.45 }
.ed-shell .iw-main .iw-menu button[aria-pressed=true] { background:#e0ede8; color:#11473e; font-weight:590 }
.ed-shell .iw-main .iw-menu button span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.ed-shell .iw-main .iw-menu button small { max-width:46%; font-size:12px; margin-left:auto; color:var(--ed-quiet); overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.ed-shell .iw-main .iw-panel h3 { font-size:16px; font-weight:610; margin-bottom:7px }
.ed-shell .iw-main :is(.iw-panel,.iw-focus) p { font-size:14px; line-height:1.7; margin:12px 0; color:#455956 }
.ed-shell .iw-main .iw-panel small,.ed-shell .iw-main .iw-repo { color:var(--ed-quiet); font:12px/1.7 var(--ed-mono); display:block; margin-bottom:10px }
.ed-shell .iw-main .iw-panel :is(pre,code),.ed-shell .iw-main .iw-path code { font:13px/1.6 var(--ed-mono); white-space:pre-wrap; overflow-wrap:anywhere; min-width:0 }
.ed-shell .iw-main .iw-panel pre { background:#f1f6f4; color:#34534d; padding:12px; border-radius:8px; max-height:300px; overflow:auto }
.ed-shell .iw-main .iw-path,.ed-shell .iw-main .iw-points { padding:4px 8px 11px; color:var(--ed-green); font-size:13px }
.ed-shell .iw-main .iw-points { color:#526762; font:12px var(--ed-mono) }
.ed-shell .iw-main .iw-panel a { display:block; color:var(--ed-green); margin-block:8px }
.ed-shell .iw-main .iw-panel .iw-fact { justify-content:space-between; padding-block:11px; border-bottom:1px solid #e6edea }
.ed-shell .iw-main .iw-receipt { border-top:1px solid var(--vd-line); padding-top:15px }
.ed-shell .iw-main .iw-receipt h3 { color:var(--ed-green); font-size:14px }
.ed-shell .iw-main .iw-keep { margin-block:14px; color:#435751; font-size:13px }
.ed-shell .iw-main .iw-keep span { color:#12644f; background:#e3f4eb; border-radius:6px; padding:3px 7px }
.ed-shell .iw-main .iw-chain { margin:12px 0; background:#172e2a; color:#daeee7; padding:14px 17px; border-radius:9px; font-size:13px }
.ed-shell .iw-main .iw-chain del { color:#ffaf98; text-decoration-thickness:1px }
.ed-shell .iw-main .iw-chain svg { color:#80b7a9; flex:1; min-width:24px; max-width:65px }
.ed-shell .iw-main .iw-desk .iw-caution { color:#9c3c2d; overflow-wrap:anywhere }
.ed-shell .iw-main .iw-desk .iw-notice { padding:6px 10px; color:#7d4813; background:#fff1dc; margin-bottom:12px; font-size:13px }
.ed-shell .iw-main .iw-desk select { border-radius:7px; padding:7px; color:inherit; background:white; border:1px solid var(--vd-line); margin:0 0 10px; max-width:100% }
@media (prefers-reduced-motion:no-preference) {
  .iw-main .iw-nav [aria-selected=true]:after { animation:iw-select .18s ease-out; transform-origin:left }
  .iw-main [role=tabpanel]>.ed-grid,.iw-main .iw-chain,.iw-main .iw-receipt h3 { animation:ed-event .18s ease-out }
  @keyframes iw-select { from { transform:scaleX(.25) } }
}
@container ed (max-width:680px) {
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
