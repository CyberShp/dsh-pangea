import { overviewCss } from './topology-overview.js'
import { topologyPortsCss } from './topology-ports.js'

export const studioCss = `
${overviewCss}
.mt-work .ts-mode { font:inherit; font-size:12px; height:35px; padding:4px 8px; border:1px solid var(--edge); border-radius:7px; color:#284259; background:white; max-width:138px }
.mt-work .ts-page { display:flex; flex:1; min-height:0; flex-direction:column; font-size:13px; background:var(--pangea-canvas,#f2f4f9); color:var(--pangea-ink,#1d3555) }
.mt-work .ts-head,.mt-work .ts-tools,.mt-work .ts-row,.mt-work .ts-counts,.mt-work .ts-search,.mt-work .ts-seg { display:flex; align-items:center; gap:9px; flex-wrap:wrap }
.mt-work .ts-head,.mt-work .ts-tools,.mt-work .ts-search { justify-content:space-between; padding:14px 20px }
.mt-work .ts-head { background:white; border-bottom:1px solid var(--edge); flex:none }
.mt-work .ts-head select { text-overflow:ellipsis; max-width:min(65cqw,400px); background:transparent; color:var(--pangea-ink,#1d3555); border:0; padding:0 12px 0 0; font-size:17px; height:auto; font-weight:650; cursor:pointer }
.mt-work .ts-head small { display:block; margin-top:4px; overflow-wrap:anywhere }
.mt-work .ts-tools { padding-block:11px; justify-content:flex-start; gap:14px }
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
.mt-work [data-tone=seen] { --tone:#0967d2 }
.mt-work .ts-seg { flex-wrap:nowrap }
.mt-work .ts-tools .ts-search { gap:7px; min-width:140px; flex:1 1 175px; max-width:310px; flex-wrap:nowrap; height:35px; color:#72869e; padding:0 10px; border:1px solid var(--edge); border-radius:8px; background:white }
.mt-work .ts-search input { flex:1; min-width:0; background:transparent; font:inherit; border:0; padding:0; outline:none; color:#193246 }
.mt-work .ts-search:focus-within { border-color:var(--teal); box-shadow:0 0 0 2px var(--pale) }
.mt-work .ts-counts,.mt-work .ts-device-select { margin-left:auto; gap:7px }
.mt-work .ts-device-select { display:flex; align-items:center; font-size:12px; color:var(--sub) }
.mt-work .ts-device-select select { border:1px solid var(--edge); border-radius:8px; background:white; padding:6px 10px; font:inherit; max-width:min(300px,55cqw); color:#203956; min-height:34px }
.mt-work .ts-layout { flex:1; display:flex; min-height:0; min-width:0; margin:0 18px 17px; gap:14px }
.mt-work .ts-layout>:is(.ts-dock,.tm-map),.mt-work :is(.ts-list,.ts-change) { background:white; border-radius:13px; border:1px solid var(--edge); box-shadow:0 2px 6px #12264607; min-height:0; min-width:0; overflow:hidden }
.mt-work .ts-layout .ts-dock { flex:0 0 clamp(274px,24cqw,360px); display:flex; flex-direction:column; overflow-wrap:anywhere; overflow:auto; container:detail / size }
.ts-layout .ts-body { flex:1; min-height:0; overflow:auto; scrollbar-width:thin; padding:15px 17px }
.ts-layout .ts-body p { line-height:1.65; color:#354e68; margin:8px 0 13px }
.ts-layout .ts-detail-head,.ts-layout .ts-line,.ts-layout .ts-end>span,.ts-layout .ts-light,.ts-layout .ts-wire-tools { display:flex; align-items:center; justify-content:space-between; gap:7px }
.ts-layout .ts-detail-head { padding:11px 15px; border-bottom:1px solid var(--edge); min-height:55px }
.ts-layout .ts-detail-head strong { margin-right:auto; font-size:16px; font-weight:600 }
.ts-layout .ts-detail-head button { min-height:26px; min-width:26px; padding:0; border:0; font-size:19px; color:#59708b }
.ts-layout .ts-line b { font:600 17px/1.45 ui-monospace,monospace; color:#21344c }
.ts-layout .ts-state { background:color-mix(in srgb,var(--tone) 8%,white); padding:3px 8px; border-radius:6px }
.ts-layout .ts-body button.ts-end { display:block; text-align:left; width:100%; padding:10px 12px; border-color:color-mix(in srgb,var(--tone,#98acc9) 29%,white);
  color:var(--tone,#233954); background:color-mix(in srgb,var(--tone,#668fbf) 6%,white); margin-top:10px }
.ts-layout .ts-body button.ts-end:hover { border-color:#78a8ef }
.ts-layout .ts-end b { font:600 15px/1.45 ui-monospace,monospace; margin-top:3px }
.ts-layout .ts-end small { color:var(--tone,#54718d); font-size:12px; text-align:left }
.ts-layout .ts-light { font-size:12px; gap:4px; color:#546d88 }
.ts-layout .ts-light[data-link=up] { color:#087755 }
.ts-layout .ts-light[data-link=down] { color:#c53b45 }
.mt-work .ts-led { display:inline-block; flex:none; width:7px; height:7px; border-radius:50%; border:1px solid #7d8e9b }
.mt-work .ts-led[data-link=up] { background:#0e9d70; border-color:#0e9d70; box-shadow:0 0 0 2px #24b5881c }
.mt-work .ts-led[data-link=down] { background:#c53b45; border-color:#c53b45 }
.ts-layout .ts-evidence { margin-top:17px; padding-top:14px; border-top:1px solid var(--edge) }
.ts-layout .ts-evidence strong { font-size:14px; font-weight:600 }
.ts-layout .ts-evidence p { margin:6px 0 }
.ts-layout .ts-evidence .ts-warning { padding:7px 9px; background:#f5f8fc; font-size:12px; color:#466284; border-radius:7px }
.ts-layout .ts-dock { scrollbar-width:thin }
.ts-layout .ts-host-tools { margin-top:10px; background:#f6f8fc; border:1px solid #d9e2ef; border-radius:9px }
.ts-layout .ts-host-tools button.ts-end { margin:0; background:transparent; border:0 }
.ts-layout .ts-host-tools .hp-locator { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; padding:0 10px 10px }
.ts-layout .ts-host-tools .hp-locator :is(button,select) { min-width:0; width:100%; height:33px; min-height:33px; border:1px solid #cdd9e8; padding:4px 6px; font-size:12px; color:#294460; white-space:nowrap }
.ts-layout .ts-host-tools .hp-locator button:only-child { grid-column:1/-1 }
.ts-layout .ts-wire-tools { margin-top:8px; gap:12px }
.ts-layout .ts-wire-tools button,.ts-layout .ts-foot button { display:flex; gap:6px; justify-content:center; align-items:center; min-width:0; white-space:nowrap }
.ts-layout .ts-wire-tools button { font-size:12px; min-height:32px; padding:4px 7px; border:0 }
.ts-layout .ts-wire-tools button.ts-ghost { color:var(--teal) }
.ts-layout .ts-wire-tools+.ts-evidence { margin-top:7px }
.ts-layout .ts-foot { display:grid; flex:none; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; padding:14px 16px 16px; border-top:1px solid var(--edge); background:#fbfcff }
.ts-layout .ts-foot button { font-size:13px; min-height:37px; padding:6px }
.ts-layout .ts-foot .ts-verify,.ts-layout .ts-foot button:only-child,.ts-layout .ts-foot button:first-child:nth-last-child(2):has(+.ts-verify) { grid-column:1/-1 }
.ts-layout .ts-body p[data-tone=down] { color:var(--tone) }
@container detail (max-height:315px) {
  .ts-layout .ts-body { min-height:90px }
  .ts-layout .ts-detail-head { flex:none }
}
.ts-layout button.ts-entry { width:100%; display:block; text-align:left; border:0; border-radius:0; border-bottom:1px solid var(--edge); padding:11px 0 }
.ts-layout .ts-entry .ts-line b { font-size:14px }
.ts-layout .ts-entry small { display:block; margin-top:3px }
.mt-work :is(.ts-list,.ts-change) { flex:1; overflow:auto; margin:0 18px 17px; scrollbar-width:thin }
.mt-work .ts-list .mt-wire-row { padding-right:12px; min-width:840px }
.mt-work .ts-list .mt-wire-row + .mt-wire-row { border-top:1px solid #edf1f4 }
.mt-work .ts-list [data-wire],.mt-work .ts-change button { border:none; width:100%; text-align:left; padding:13px 14px; border-radius:0; overflow-wrap:anywhere }
.mt-work .ts-change button { border-bottom:1px solid #edf1f4 }
.mt-work .ts-list [data-wire],.mt-work .ts-columns { display:grid; grid-template-columns:46px repeat(3,minmax(0,1fr)) 144px; gap:10px; align-items:center }
.mt-work .ts-list [data-wire] span[data-tone] { color:var(--tone) }
.mt-work .ts-columns { min-width:840px; padding:10px 130px 10px 14px; position:sticky; top:0; background:#f6f8fc; z-index:1; color:#536b83 }
.mt-work .ts-list p { padding:22px; text-align:center }
@container detail (max-height:620px) {
  .ts-layout .ts-body { padding:9px 13px }
  .ts-layout .ts-body p { margin:6px 0 }
  .ts-layout .ts-body button.ts-end { padding:6px 10px; margin-top:6px }
  .ts-layout .ts-detail-head { min-height:43px; padding:7px 13px }
  .ts-layout .ts-evidence { padding-top:10px; margin-top:11px }
  .ts-layout .ts-foot { padding:10px 12px 12px; gap:8px }
  .ts-layout .ts-foot button { min-height:34px }
  .ts-layout .ts-host-tools { margin-top:6px }
  .ts-layout .ts-host-tools button.ts-end { margin-top:0 }
}
@container mt-editor (max-width:1190px) {
  .mt-work .ts-head,.mt-work .ts-tools { padding:8px 12px; gap:8px }
  .mt-work .ts-layout { margin:0 10px 10px; gap:9px }
  .mt-work .ts-counts,.mt-work .ts-row { gap:5px }
  .mt-work .ts-counts button { padding:4px 7px }
  .mt-work .ts-head button { padding:6px 9px; font-size:12px }
  .mt-work .ts-tools .ts-search { flex-basis:150px }
}
@container mt-editor (max-width:790px) {
  .mt-work .ts-layout { display:grid; grid-template-rows:minmax(290px,1.5fr) minmax(235px,1fr); overflow:auto }
  .mt-work .ts-counts { margin-left:0 }
  .mt-work .ts-tools { max-height:150px; overflow:auto }
}
${topologyPortsCss}

/* A trace is a temporary highlight. The cable's own status and dash pattern stay visible. */
.mt-work .ts-page { color:#1f3b5f; --edge:#d6e4f4; --sub:#56718f }
.mt-work .ts-page .ts-tools { column-gap:10px; row-gap:7px; flex-wrap:wrap; min-width:0 }
.mt-work .ts-page .ts-tools select.ts-mode { flex:0 0 auto; width:auto; max-width:100%; padding:0 26px 0 10px; background-color:#fff; border-color:#cbdcf0; border-radius:9px }
.mt-work .ts-page .ts-device-select { white-space:nowrap; min-width:0; gap:10px }
.mt-work .ts-page .ts-device-select select { width:auto; min-width:112px; max-width:clamp(124px,22cqw,290px); padding-right:26px; text-overflow:ellipsis }
.mt-work .ts-page .ts-list { --ts-action-width:0px; --ts-padding-end:14px }
.mt-work .ts-page .ts-list:has(.mt-delete-wire) { --ts-action-width:104px; --ts-padding-end:calc(14px + 8px + var(--ts-action-width) + 12px) }
.mt-work .ts-page .ts-list .ts-columns { padding-right:var(--ts-padding-end); color:#425d7d; font-size:12px; background:#edf5ff }
.mt-work .ts-page .ts-list .mt-wire-row:has(.mt-delete-wire) { grid-template-columns:minmax(0,1fr) var(--ts-action-width) }
.mt-work .ts-page .ts-list .mt-wire-row:not(:has(.mt-delete-wire)) { padding-right:0; grid-template-columns:1fr }
.mt-work .ts-page .ts-list .mt-wire-row .mt-delete-wire { display:inline-flex; align-items:center; gap:6px; justify-content:center; padding-inline:9px; white-space:nowrap }
.mt-work .ts-page .ts-list .mt-delete-wire > span { display:inline-flex }
.mt-work .ts-page .ts-list [data-wire] > b { color:#135aab; font-variant-numeric:tabular-nums }
.mt-work .ts-page .ts-seg { background:#e1ebf9; border:0; gap:2px; padding:3px; border-radius:11px }
.mt-work .ts-page .ts-seg button { border:0; color:#456486; background:transparent; min-height:31px; padding:5px 11px; border-radius:8px }
.mt-work .ts-page .ts-seg button:is(:hover,[aria-pressed=true]) { background:white; color:#095ec9; box-shadow:0 1px 5px #245b9820 }
.mt-work .ts-page .ts-search { border-radius:10px; border-color:#d1e0f3 }
.mt-work .ts-page .ts-search:focus-within { border-color:#3586f9; box-shadow:0 0 0 3px #1472f821 }
.mt-work .ts-page .ts-head select { border-radius:9px; padding-block:6px }
.mt-work .ts-page .ts-head select:hover { background-color:#edf6ff }
.mt-work .ts-layout > :is(.tm-map,.ts-dock),.mt-work :is(.ts-list,.ts-change) {
  border-radius:15px; border-color:#d6e5f6; box-shadow:0 3px 9px #336caa07;
}
.mt-work .ts-layout .ts-detail-head { background:linear-gradient(110deg,#eff7ff,#fafdff); color:#193c62 }
.mt-work .ts-layout .ts-dock .ts-body { padding-inline:13px; overscroll-behavior:contain }
.mt-work .ts-layout button.ts-entry { padding:14px 11px; margin-top:4px; line-height:1.5; border:1px solid transparent; border-radius:11px }
.mt-work .ts-layout button.ts-entry + .ts-entry { margin-top:0; border-top-color:#e1ebf7 }
.mt-work .ts-layout .ts-entry .ts-line b { color:#215990; font-size:14px; font-variant-numeric:tabular-nums }
.mt-work .ts-layout .ts-entry small { color:#405f82; font-size:12px; overflow-wrap:anywhere }
.mt-work .ts-layout .ts-entry:is([data-trace=true],:focus-visible,:hover:enabled) {
  color:#085fc6; background:#edf6ff; border-color:#a9cffb; box-shadow:inset 3px 0 #1a83fa;
}
.mt-work .ts-page .ts-list .mt-wire-row:is(:hover,:focus-within) { background:#f2f8ff }
.mt-work .ts-layout .tm-map { --tm-ink:#19385b; --tm-canvas:#f5faff; --tm-edge:#d2e3f6; --tm-sub:#48698b }
.mt-work .ts-layout .tm-map .tm-scroll {
  background:radial-gradient(circle,#accbe877 1px,transparent 1.25px) center/17px 17px,
    radial-gradient(ellipse at 55% -50%,#e5f2ff 0%,transparent 75%),#f6faff;
}
.mt-work .ts-layout .tm-map .tm-unit { border-radius:12px; border-color:#aec9e9; box-shadow:0 3px 8px #21518513 }
.mt-work .ts-layout .tm-map .tm-picked { border-color:#2583f4; box-shadow:0 0 0 3px #1077f51c,0 6px 16px #005ed11b }
.mt-work .ts-layout .tm-map .tm-face strong { color:#1b3d68; font-size:15px; font-weight:620 }
.mt-work .tm-map .tm-face:hover .tm-model { color:#1a67c2 }
.mt-work .tm-map .tm-scene button.tm-number::before,
.mt-work .tm-map .tm-enclosure .dp-label button.tm-face::before { content:""; position:absolute; inset:-5px; border-radius:inherit }
.mt-work .tm-map .tm-enclosure .dp-label button.tm-face { position:relative }
.mt-work .tm-map .tm-scene button.tm-number { border-radius:8px; font-variant-numeric:tabular-nums; font-size:12px }
.mt-work .tm-map .tm-scene button.tm-number[aria-pressed=true] { box-shadow:0 0 0 3px #eaf4ff,0 5px 10px #155caa21 }
.mt-work .tm-map .tm-highlight .tm-halo { stroke:#b6dbff; stroke-width:9; opacity:.8 }
.mt-work .tm-map .tm-highlight .tm-thread { stroke-width:3.1 }
.mt-work .tm-map .tm-highlight[data-state=manual] .tm-thread { stroke:#0d71db }
.mt-work .tm-map .tm-legend { font-size:12px; background:#fbfdff }
.mt-work .tm-map .tm-scene button[data-tm-port]:is(:hover:enabled,:focus-visible) { outline:2px solid #2175e9; outline-offset:1px }
.mt-work .tm-map .tm-scene button[data-tm-port][aria-pressed=true] { box-shadow:0 0 0 2px var(--tm-wire),0 0 0 5px #cfe7ff }
.mt-work .tm-map [data-state=manual] { --tm-wire:#425e80 }
.mt-work .tm-map .tm-zoom button:enabled:hover { background:#e6f3ff; color:#065fc0 }
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .mt-work {
    & .ts-layout :is(.tm-unit,.tm-cables g,.tm-number,.tm-thread,.tm-halo,.ts-entry,.tm-plug) {
      transition:opacity .2s,border-color .2s,color .14s,box-shadow .23s,stroke-width .21s,stroke .19s,background-color .18s;
    }
    & .ts-layout .tm-highlight .tm-halo { animation:tm-trace .45s cubic-bezier(.17,.82,.26,1) }
    & .ts-layout .ts-dock .ts-body:not(:has(.ts-entry)), & .ts-list, & .ts-change { animation:tm-detail .28s cubic-bezier(.21,.78,.24,1) }
    & .ts-page .ts-seg button svg { transition:transform .25s cubic-bezier(.21,.78,.24,1) }
    & .ts-page .ts-seg button:hover svg { transform:scale(1.1) }
  }
  @keyframes tm-detail { from { opacity:.6; translate:0 5px } }
  @keyframes tm-trace { from { stroke-width:2; opacity:.2 } 57% { stroke-width:12; opacity:.96 } }
}
:root[data-pangea-motion=quiet] .mt-work .tm-map :is(.tm-unit,.tm-cables g) { transition:none }
`
