export const studioCss = `
.mt-work .ts-page { display:flex; flex:1; min-height:0; flex-direction:column; font-size:13px; background:var(--pangea-canvas,#f2f4f9); color:var(--pangea-ink,#101725) }
.mt-work .ts-scroll { container:ts-space / size; min-height:130px; overflow:auto; scrollbar-width:thin; flex:1; overscroll-behavior:contain }
.mt-work .ts-canvas { min-height:100%; display:flex; flex-direction:column }
.mt-work .ts-canvas>* { flex:1 0 auto }
.mt-work .ts-head,.mt-work .ts-tools,.mt-work .ts-row,.mt-work .ts-counts,.mt-work .ts-search,.mt-work .ts-seg { display:flex; align-items:center; gap:9px; flex-wrap:wrap }
.mt-work .ts-head,.mt-work .ts-tools,.mt-work .ts-search { justify-content:space-between; padding:14px 20px }
.mt-work .ts-head { background:white; border-bottom:1px solid var(--edge); flex:none }
.mt-work .ts-head select { text-overflow:ellipsis; max-width:min(65cqw,400px); background:transparent; color:var(--pangea-ink,#101725); border:0; padding:0 12px 0 0; font-size:17px; height:auto; font-weight:650; cursor:pointer }
.mt-work .ts-head small { display:block; margin-top:4px; overflow-wrap:anywhere }
.mt-work .ts-tools { padding-block:10px }
.mt-work .ts-seg { background:white; border:1px solid var(--edge); border-radius:9px; padding:3px; gap:3px }
.mt-work .ts-seg button,.mt-work .ts-ghost { color:#596f80; display:inline-flex; align-items:center; gap:5px; border:none; min-height:28px; font-size:12px; padding:4px 10px; border-radius:6px }
.mt-work .ts-ghost.ts-danger { color:#a44030 }
.mt-work .ts-ghost.ts-danger:hover:enabled { color:#962e24; background:#fdf0ef }
.mt-work .ts-seg button>span { display:flex }
.mt-work .ts-seg [aria-pressed=true] { color:var(--pangea-link,#075fd4); background:var(--pangea-blue-soft,#e9f2ff); font-weight:650 }
.mt-work [data-tone=ok] { --tone:#167365 }
.mt-work [data-tone=wait] { --tone:#995a00 }
.mt-work [data-tone=manual] { --tone:#596b80 }
.mt-work [data-tone=down] { --tone:#c43446 }
.mt-work [data-tone=diff], .mt-work [data-tone=conflict] { --tone:#c43446 }
.mt-work .ts-state,.mt-work .ts-counts button[data-tone] { display:inline-flex; align-items:center; justify-content:center; gap:7px; font-size:12px; color:var(--tone); font-weight:600; white-space:nowrap }
.mt-work .ts-counts button { padding:5px 9px; min-height:30px }
.mt-work .ts-counts [aria-pressed=true] { background:color-mix(in srgb,var(--tone) 7%,white); border-color:var(--tone) }
.mt-work .ts-state:before,.mt-work .ts-counts button[data-tone]:before { content:''; width:6px; height:6px; border-radius:50%; background:var(--tone) }
.mt-work .ts-dock { flex:none; min-width:0; background:white; padding:12px 20px; border-top:1px solid var(--edge); max-height:max(180px,46%); overflow:auto; scrollbar-width:thin }
.mt-work .ts-fill { flex:1 1 150px; overflow-wrap:anywhere }
.mt-work .ts-row>span.ts-fill { color:#4a6274; font-size:12px }
.mt-work .ts-route,.mt-work .ts-slots { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); margin:10px 0; gap:9px }
.mt-work .ts-slots { grid-template-columns:repeat(auto-fill,minmax(min(100%,244px),1fr)) }
.mt-work .ts-end,.mt-work .ts-slots>div { background:var(--pangea-canvas,#f2f4f9); border:1px solid #e8edf1; border-radius:9px; padding:9px 12px; overflow-wrap:anywhere }
.mt-work .ts-end:nth-child(3) { color:#9d4e0c; border-color:#eed7bc; background:#fff9f1 }
.mt-work .ts-endpoint { display:flex; align-items:center; gap:6px; margin-block:3px }
.mt-work .ts-led { display:inline-block; flex:none; width:7px; height:7px; border-radius:50%; border:1px solid #7d8e9b }
.mt-work .ts-led[data-link=up] { background:#0e9d70; border-color:#0e9d70; box-shadow:0 0 0 2px #24b5881c }
.mt-work .ts-led[data-link=down] { background:#c53b45; border-color:#c53b45 }
.mt-work .ts-slots [data-bank=false] { grid-column:1/-1 }
.mt-work .ts-slots [data-empty=true] { background:repeating-linear-gradient(-45deg,transparent,transparent 4px,var(--pangea-canvas,#f2f4f9) 4px,var(--pangea-canvas,#f2f4f9) 6px); border:1px dashed var(--edge); display:grid; place-items:center; color:var(--sub) }
.mt-work .ts-ports { display:grid; grid-template-columns:repeat(auto-fit,minmax(46px,1fr)); gap:5px; margin-top:7px }
.mt-work [data-bank=false] .ts-ports { grid-template-columns:repeat(auto-fill,minmax(94px,1fr)) }
.mt-work .ts-ports button { padding:5px 1px; display:grid; gap:3px; min-width:0; justify-items:center; align-content:start; font-size:12px; overflow-wrap:anywhere }
.mt-work .ts-ports button small { font-size:11px }
.mt-work .ts-ports button>span { background:#213b48; border-radius:3px; height:13px; width:21px; display:grid; place-items:center; border:1px solid #57707d }
.mt-work .ts-ports .ts-led { width:5px; height:5px }
.mt-work .ts-ports .ts-led[data-link=up] { background:#58edab }
.mt-work .ts-ports .ts-led[data-link=down] { background:#acbac4; border:0; width:7px; height:2px; border-radius:1px }
.mt-work .ts-ports [data-mark=recorded] { border-color:#c66518; background:#fff6ec; opacity:1 }
.mt-work .ts-ports :is([data-mark=seen],[data-mark=located]),.mt-work .ts-ports [aria-pressed=true] { border-color:var(--pangea-blue,#0868ee); background:var(--pale); opacity:1 }
.mt-work .ts-ports [aria-pressed=true] { box-shadow:inset 0 0 0 1px var(--pangea-blue,#0868ee) }
.mt-work .ts-search { padding-block:5px 12px }
.mt-work .ts-search input { min-width:0; flex:1; max-width:430px; border:1px solid var(--edge); background:white; color:#193246; border-radius:8px; padding:8px 12px }
.mt-work .ts-list,.mt-work .ts-change { margin:0 20px 14px; background:white; border:1px solid var(--edge); border-radius:10px; overflow:hidden }
.mt-work .ts-list .mt-wire-row { padding-right:12px }
.mt-work .ts-list .mt-wire-row + .mt-wire-row { border-top:1px solid #edf1f4 }
.mt-work .ts-list [data-wire],.mt-work .ts-change button { border:none; width:100%; text-align:left; padding:13px 14px; border-radius:0; overflow-wrap:anywhere }
.mt-work .ts-change button { border-bottom:1px solid #edf1f4 }
.mt-work .ts-list [data-wire] { display:grid; grid-template-columns:44px 1fr 22px 1fr minmax(100px,max-content); gap:8px; align-items:center }
.mt-work .ts-list p { padding:22px; text-align:center }

.mt-work .ts-dock:has(.ts-slots) { max-height:60% }
.mt-work .ts-slots + .ts-row { position:sticky; bottom:-12px; background:white; padding:8px 0; border-top:1px solid var(--edge) }
@media (max-height:850px) {
  .mt-work .ts-head { padding-block:9px }
  .mt-work .ts-tools,.mt-work .ts-dock { padding-block:7px }
  .mt-work .ts-slots + .ts-row { bottom:-7px }
  .mt-work .ts-route,.mt-work .ts-slots { margin-block:6px }
  .mt-work .ts-end,.mt-work .ts-slots>div { padding-block:5px }
}
@container ts-space (max-height:535px) {
  .ts-page .tm-map .tm-scene { padding-block:10px 6px }
  .ts-page .tm-map .tm-row + .tm-row { margin-top:clamp(48px,calc(50cqh - 148px),86px) }
  .ts-page .tm-map .tm-scene button.tm-face { padding-block:4px; min-height:44px }
  .ts-page .tm-map .tm-scene button.tm-array { padding-block:5px }
  .ts-page .tm-map .tm-legend { padding-block:5px }
}
@container ts-space (max-height:395px) {
  .ts-page .tm-map .tm-scene button.tm-face { min-height:30px; padding-block:2px }
  .ts-page .tm-map .tm-scene .tm-face small { display:none }
  .ts-page .tm-map .tm-scene .tm-face .mt-device-image { height:21px }
  .ts-page .tm-map .tm-row + .tm-row { margin-top:clamp(43px,calc(50cqh - 128px),66px) }
}
@container mt-editor (max-width:685px) {
  .mt-work .ts-head,.mt-work .ts-tools,.mt-work .ts-dock { padding:10px 12px }
  .mt-work .ts-counts,.mt-work .ts-row { gap:5px }
  .mt-work .ts-head button { padding:6px 8px; font-size:12px }
  .mt-work .ts-list [data-wire] { grid-template-columns:34px minmax(0,1fr) auto; gap:5px; padding-inline:8px }
  .mt-work .ts-list [data-wire]>:nth-child(3) { display:none }
  .mt-work .ts-list [data-wire]>:nth-child(4) { grid-area:2/2 }
  .mt-work .ts-list [data-wire]>:last-child { grid-area:1/3/3/4 }
  .mt-work .ts-slots { grid-template-columns:repeat(auto-fit,minmax(min(100%,211px),1fr)) }
}
@container mt-editor (max-width:445px) {
  .mt-work .ts-list { margin-inline:8px }
  .mt-work .ts-list [data-wire] { grid-template-columns:34px minmax(0,1fr) }
  .mt-work .ts-list [data-wire]>:last-child { grid-area:3/2 }
}
`
