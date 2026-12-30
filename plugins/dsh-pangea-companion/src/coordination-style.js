// Presentation for the recorded workflow and its independent history cursor.
export const coordinationCss = `
.pangea-companion[data-workflow] .pangea-ui.pangea-run-workspace {
  --pg-run-gap:clamp(7px,calc(3vh - 15px),16px);
  padding-top:clamp(11px,calc(5vh - 25px),24px);
  & .pangea-task-header, & .task-tabs { margin-bottom:var(--pg-run-gap) }
  & .pangea-task-header .pangea-page-header { margin-bottom:3px }
  & .run-status-steps { display:flex; align-items:center; column-gap:3px; margin-top:7px; width:min(178px,100%) }
  & .run-status-steps i { height:6px; flex:1; border-radius:2px; background:#d6e6fc }
  & .run-status-steps i[data-status=completed] { background:linear-gradient(90deg,#68bbff,#1476f5) }
  & .run-status-steps i[data-status=failed] { background:#d45953 }
  & .run-status-steps i[data-status=paused] { background:#e99820 }
  & .run-status-steps i[data-status=running] { background:#1576ee }
  & .run-progress-summary { min-width:135px; font-variant-numeric:tabular-nums }
  & .hero-band:has(+ .run-agent-execution) { padding:clamp(7px,calc(3vh - 15px),14px) 16px; margin-bottom:var(--pg-run-gap); background:linear-gradient(110deg,#fff,#eff7ff); border-color:#d9e9fb; gap:12px }
  & .hero-band:has(+ .run-agent-execution) h2 { color:var(--pangea-ink); font-size:17px }
  & .hero-band:has(+ .run-agent-execution) > div:first-child { display:flex; flex-wrap:wrap; align-items:center; gap:4px 14px; min-width:0 }
  & .hero-band:has(+ .run-agent-execution) p { margin:0; font-size:13px; line-height:1.55 }
  & .hero-band:has(+ .run-agent-execution) .run-progress-summary { font-size:12px; white-space:nowrap }
  & .hero-band:has(+ .run-agent-execution) .run-status-steps { margin-top:5px; height:5px }
  & .hero-band .pangea-stop-progress[data-inline=true] { margin:0; padding:0; background:none; border:0; border-radius:0 }
  & .hero-band .pangea-stop-progress[data-inline=true] summary { width:fit-content; padding:3px 6px; color:var(--pangea-link); border-radius:6px }
  & .hero-band .pangea-stop-progress[data-inline=true] summary:hover { background:#e7f3ff }
  & .hero-band .pangea-stop-progress[data-inline=true]:has(details[open]) { flex:1 0 100% }
  & .hero-band:has(.pangea-stop-progress details[open]) { align-items:flex-start }
  & section.run-agent-execution { padding:0; background:none; border:0; box-shadow:none; border-radius:0 }
}
.pangea-companion .run-agent-execution .pangea-execution-timeline {
  container:pg-execution / inline-size;
  --pg-rule:var(--workflow-line,#e0e9f7);
  --pg-tone:#0a62d6; --pg-tint:#e5f1ff;
  --pg-row:clamp(46px,6vh,62px);
  --pg-slot:clamp(52px,calc(9vh - 13px),78px);
  --pg-head:clamp(35px,calc(4vh + 4px),47px);
  margin:0; padding:0; color:var(--pangea-ink); border:0; box-shadow:none; background:none;
  & :is(.pg-coordination,.pg-time-controls) button { font:inherit; display:inline-flex; gap:6px; align-items:center; color:var(--pangea-link); background:transparent; border:0; padding:3px; border-radius:7px; text-align:left }
  & :is(.pg-coordination,.pg-time-controls) svg { flex-shrink:0 }
  & [data-tone="1"] { --pg-tone:#00736e; --pg-tint:#dcf6f4 }
  & [data-tone="2"] { --pg-tone:#a65c09; --pg-tint:#fff1d9 }
  & [data-tone="3"] { --pg-tone:#087397; --pg-tint:#ddf6ff }
  & .pg-coordination { display:grid; grid-template-columns:minmax(0,1fr) clamp(224px,29%,352px); margin-bottom:var(--pg-run-gap); gap:clamp(9px,1cqw,14px); min-width:0; align-items:stretch }
  & .pg-coordination[data-wide=true] { grid-template-columns:minmax(0,1fr) }
  & :is(.pg-studio,.pg-log) { border:1px solid var(--pg-rule); border-radius:15px; background:white; min-width:0; overflow:hidden; display:flex; flex-direction:column; box-shadow:var(--pangea-card-shadow) }
  & .pg-studio-head { display:flex; align-items:center; gap:9px; min-height:var(--pg-head); padding:4px 14px; border-bottom:1px solid var(--pg-rule); flex-wrap:wrap }
  & .pg-studio-head h3, & > .pangea-timeline-heading h3 { font-size:15px; font-weight:630; color:var(--pangea-ink); margin:0; white-space:nowrap }
  & .pg-studio-head span { color:var(--pangea-muted); font-size:12px }
  & .pg-studio-head button { margin-left:auto; justify-content:center; font-size:12px; padding:4px 6px; color:#496687 }
  & .pg-studio-head button:hover { background:#edf5ff; color:var(--pangea-link) }
  & .pg-studio-head button svg { width:15px; height:15px }
  & .pg-studio { position:relative }
  & [data-wide=true] .pg-map-scroll {
    height:clamp(266px,40vh,520px); flex:none; display:block; cursor:grab; user-select:none;
    overscroll-behavior:contain; overflow-anchor:none; scroll-padding-top:48px;
  }
  & .pg-map-scroll[data-dragging=true] { cursor:grabbing }
  & [data-wide=true] .pg-map { padding-top:48px; box-sizing:border-box; min-width:calc(var(--steps) * 136px) }
  & .pg-map-tools {
    position:absolute; top:calc(var(--pg-head) + 8px); left:12px; z-index:3; padding:3px;
    display:flex; align-items:center; gap:1px; background:#fffffff7; border:1px solid #d5e5fc;
    box-shadow:0 3px 12px #1453ad0c; border-radius:10px; font-variant-numeric:tabular-nums;
  }
  & .pg-map-tools button { font-size:12px; padding:4px 9px; height:26px; justify-content:center }
  & .pg-map-tools button:not(:disabled):hover { background:#eff6ff }
  & .pg-map-tools svg { width:14px; height:14px }
  & .pg-log-list { overflow-anchor:none; overscroll-behavior:contain }
  & .pg-linked-risks { display:flex; gap:6px; overflow:auto; max-width:100%; scrollbar-width:thin }
  & .pg-log-risk .pg-linked-risks button { max-width:100%; flex:none; background:#fff4e2; color:#995204; padding-inline:7px }
  & .pg-missing-record { margin:0; padding:8px 14px; color:#885218; background:#fff7e7; font-size:12px }
  & .pg-time-controls [data-added=true] { color:#075bc8; background:#e4f2ff; font-variant-numeric:tabular-nums }
  & .pg-time-controls[data-pinned=true] > span { display:none }
  & .pg-map-scroll { flex:1; overflow:auto; display:grid; align-items:stretch; scrollbar-width:thin; background:radial-gradient(circle,#cee2fd .7px,transparent .95px) 0 0/17px 17px,linear-gradient(167deg,#fafcff,#f5faff) }
  & .pg-map { display:grid; grid-template-columns:repeat(calc(var(--steps) - 1),minmax(112px,1fr) minmax(24px,.24fr)) minmax(112px,1fr); padding:6px 14px; min-height:max(138px,calc(var(--branches) * var(--pg-slot) + 12px)) }
  & .pg-map[data-single=true] { grid-template-columns:minmax(112px,1fr) }
  & .pg-map[data-single=true] .pg-step { max-width:210px }
  & .pg-map-column { display:grid; grid-auto-rows:1fr; place-items:center; gap:0; min-width:0 }
  & .pg-map .pg-step {
    width:100%; position:relative; min-width:0; gap:7px; padding:4px 9px; min-height:clamp(44px,calc(var(--pg-slot) - 10px),60px);
    border:1px solid #cbe1fa; border-radius:12px; background:white; box-shadow:0 3px 7px #1b60aa09;
    --edge:#75acf9; --pg-tone:#0a64d9; --pg-tint:#e8f4ff;
  }
  & .pg-route { width:100%; height:100%; overflow:visible; fill:none; stroke:#a1c7f6; stroke-width:1.5; pointer-events:none }
  & .pg-route g > path:first-child { stroke:#b8cce7; stroke-dasharray:4 4 }
  & .pg-route-fill { stroke:#77aef4; stroke-dasharray:100 100; stroke-dashoffset:100 }
  & .pg-route :is([data-mode=sent],[data-mode=live],[data-mode=settled],[data-mode=done]) .pg-route-fill { stroke-dashoffset:0 }
  & .pg-route [data-mode=settled] .pg-route-fill { stroke:#64beba }
  & .pg-route [data-mode=sent] .pg-route-fill { stroke:#97c4f9 }
  & .pg-route-pulse { stroke:#197afe; stroke-width:3; stroke-linecap:round; stroke-dasharray:16 84 }
  & .pg-step:is([data-mode=done],[data-mode=live]) {
    &[data-tone="1"] { --pg-tone:#00736e; --pg-tint:#dcf6f4 }
    &[data-tone="2"] { --pg-tone:#a65c09; --pg-tint:#fff1d9 }
    &[data-tone="3"] { --pg-tone:#087397; --pg-tint:#ddf6ff }
  }
  & .pg-map .pg-step:is([data-mode=attention],[data-mode=muted]) { border-style:dashed; box-shadow:none }
  & .pg-map .pg-step[data-mode=muted] { --edge:#b7cbe0; --pg-tone:#5d7695; --pg-tint:#f1f5fa; border-color:#cbdff4 }
  & .pg-map .pg-step[data-mode=attention] { --edge:#edb787; --pg-tone:#ac5f09; --pg-tint:#fff2dd; border-color:#f7c885 }
  & .pg-map .pg-step[data-mode=sent] { --edge:#76aaf0; --pg-tone:#3264a6; --pg-tint:#e6f2ff; border-color:#bddbfa; background:#f5faff }
  & .pg-map .pg-step[data-mode=settled] { --edge:#69b6b4; --pg-tone:#136e73; --pg-tint:#dbf5f2; border-color:#abdeda; background:#f7fffd }
  & .pg-map .pg-step[data-mode=live] { border-color:#78aff9; box-shadow:0 3px 13px #0b76e91a }
  & .pg-map .pg-step::before,& .pg-map .pg-step::after {
    content:""; position:absolute; top:calc(50% - 3.5px); width:7px; height:7px; border-radius:50%; background:white;
    border:1.6px solid var(--edge); box-sizing:border-box;
  }
  & .pg-map .pg-step::before { left:-3px }
  & .pg-map .pg-step::after { right:-3px }
  & .pg-map-column:first-child .pg-step::before, & .pg-map-column:last-child .pg-step::after { display:none }
  & .pg-map .pg-step:is(:hover,:focus-visible,[data-highlight=true]) { border-color:#4698ff; box-shadow:0 0 0 3px #237fff1a,0 6px 16px #2775ce15 }
  & .pg-map .pg-step[data-highlight=true]::after { background:#1878ff; border-color:white; box-shadow:0 0 0 2px #3e8afa66 }
  & .pg-step-icon { display:grid; place-items:center; background:var(--pg-tint); color:var(--pg-tone); width:29px; height:29px; flex:none; border-radius:9px }
  & .pg-step-icon svg { width:17px; height:17px }
  & .pg-step > span:last-child { min-width:0; display:grid; gap:clamp(0px,1vh - 7px,4px) }
  & .pg-step b { color:#1c3b5f; font-weight:600; font-size:13px; display:block; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; line-height:1.4 }
  & .pg-step small { font-size:11px; color:var(--pg-tone); display:flex; align-items:center; gap:5px; line-height:1.4 }
  & .pg-step small i { border-radius:50%; width:6px; height:6px; background:currentColor; color:inherit }
  & .pg-step[data-mode=sent] small i { background:transparent; border-radius:1px; border:solid currentColor; border-width:1.5px 1.5px 0 0; rotate:45deg }
  & .pg-step[data-mode=settled] small i { background:transparent; border:1.5px solid currentColor; width:8px; height:8px }
  & .pg-step[data-mode=done] small { color:#077865 }
  & .pg-step[data-mode=done] small i { width:11px; height:11px; position:relative; background:#10a488 }
  & .pg-step[data-mode=done] small i::after { content:""; display:block; position:absolute; width:5px; height:3px; border:solid white; border-width:0 0 1.45px 1.45px; rotate:-45deg; left:2.5px; top:2.5px }
  & .pg-map-note,& .pg-log-risk { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; min-height:calc(var(--pg-head) - 6px); padding:2px 13px; font-size:12px; color:var(--pangea-muted); line-height:1.5; border-top:1px solid var(--pg-rule) }
  & .pg-map-note button { font-weight:540 }
  & .pg-map-note button svg { width:14px }
  & .pg-map-note > div button { padding-inline:7px; font-size:16px }
  & .pg-log-risk { justify-content:flex-start; flex-wrap:nowrap; align-items:center; gap:6px; background:#f8fbff }
  & .pg-log-risk svg { width:14px; height:14px }
  & .pg-log-risk button { text-overflow:ellipsis; display:block; white-space:nowrap; overflow:hidden; min-width:0 }
  & .pg-not-recorded { display:grid; place-content:center; padding:24px; font-size:13px; color:var(--pangea-muted); flex:1 }
  & .pg-log-list { display:flex; flex:auto; flex-direction:column; overflow:auto; height:134px; scrollbar-gutter:stable; scrollbar-width:thin; padding:4px 4px 4px 7px }
  & .pg-log-list .pg-log-entry {
    flex:none; display:grid; grid-template-columns:59px 11px minmax(0,1fr); gap:4px; min-height:41px; width:100%;
    padding:5px 6px; color:#375370; border:1px solid transparent; border-radius:8px; position:relative;
  }
  & .pg-log-entry time { color:#4b6687; font-variant-numeric:tabular-nums; line-height:1.5; font-size:11px }
  & .pg-log-entry i { width:7px; height:7px; background:var(--pg-tone); border-radius:50%; box-shadow:0 0 0 3px var(--pg-tint); display:block; position:relative; z-index:1 }
  & .pg-log-entry::before { content:""; position:absolute; width:1px; left:73px; background:#daebff; top:0; bottom:0 }
  & .pg-log-entry:first-child::before { top:50% }
  & .pg-log-entry:last-child::before { bottom:50% }
  & .pg-log-entry span { display:grid; min-width:0 }
  & .pg-log-entry :is(b,small) { font-weight:550; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:12px; line-height:1.45 }
  & .pg-log-entry small { color:var(--pangea-muted); font-size:11px; font-weight:450 }
  & .pg-log-entry[data-kind=error] { --pg-tone:#bd3430; --pg-tint:#fff0ec }
  & .pg-log-entry[data-current=true] { color:var(--pg-tone); background:var(--pg-tint); border-color:color-mix(in srgb,var(--pg-tone) 22%,white) }
  & .pg-log-list .pg-log-entry[aria-pressed=true] { box-shadow:inset 3px 0 0 var(--pg-tone) }
  & .pg-log-entry:is(:hover,:focus-visible) { background:var(--pg-tint) }
  & > .pangea-timeline-heading { margin:0; gap:10px; min-height:calc(var(--pg-head) + 6px); padding:5px 14px; border:1px solid var(--pg-rule); border-bottom:none; border-radius:15px 15px 0 0; background:white }
  & > .pangea-timeline-heading .btn { min-height:31px; font-size:12px; margin-left:auto }
  & .pg-time-controls { color:var(--pangea-muted); display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:12px; margin-left:auto }
  & .pg-time-controls + .btn { margin-left:0 }
  & .pg-time-controls > span { margin-right:auto }
  & .pg-time-controls [role=slider] { display:flex; align-items:center; gap:7px; color:#1265d6; padding:4px 8px; background:#eff6ff; border-radius:6px }
  & .pg-log-count { white-space:nowrap; font-variant-numeric:tabular-nums }
  & .pg-time-controls time { font-variant-numeric:tabular-nums; font-weight:550 }
  & .pg-time-controls button { font-size:12px; background:#f4f7fb; padding:4px 8px }
  & .pg-time-controls button svg { width:14px; height:14px }
  & .pg-time-controls button:disabled { opacity:1; color:#6e819b }
  & .pg-time-caption { padding:7px 3px 0; font-size:12px; margin:0; color:var(--pangea-muted) }
  & .pg-log-page { display:flex; gap:2px; margin-left:auto }
  & .pg-log-page button { padding:3px 6px; font-size:15px }
  & .pg-log-page + button { margin-left:0 }
  & .pangea-timeline-scroll { margin:0; border-radius:0 0 15px 15px; background:white }
  & .pangea-timeline-axis { padding-block:clamp(4px,calc(2vh - 10px),8px); min-height:26px }
  & .pangea-timeline-axis time:last-of-type { transform:translateX(-100%) }
  & .pangea-timeline-axis time[data-covered=true] { visibility:hidden }
  & .pg-axis-time {
    position:absolute; top:50%; translate:-50% -50%; padding:2px 5px; border-radius:5px; pointer-events:none;
    background:var(--pg-tone); font:550 11px/16px var(--pangea-font); font-variant-numeric:tabular-nums; color:white;
    white-space:nowrap; box-shadow:0 1px 3px #0a67d834;
  }
  & .pangea-timeline-axis > div,& .pangea-timeline-track { cursor:crosshair }
  & .pangea-timeline-grid { min-width:710px }
  & :is(.pangea-timeline-axis,.pangea-timeline-row) { grid-template-columns:136px minmax(554px,1fr) }
  & .pangea-timeline-row, & .pangea-timeline-track { min-height:var(--pg-row) }
  & .pangea-timeline-unknown:empty { display:none }
  & .pangea-timeline-unknown { padding:var(--pg-row) 4px 5px }
  & .pangea-timeline-track { isolation:isolate; background:repeating-linear-gradient(90deg,transparent 0,transparent calc(25% - 1px),#e6effc calc(25% - 1px),#e6effc 25%) }
  & .pangea-timeline-row .pangea-timeline-label { padding:0 12px; align-content:center; line-height:1.3; background:#f9fbff; border-right:1px solid #e7effb }
  & .pangea-timeline-row[data-current=true] .pangea-timeline-label { background:var(--pg-tint); box-shadow:inset 3px 0 0 var(--pg-tone) }
  & .pangea-timeline-label small { font-variant-numeric:tabular-nums; display:inline-block; vertical-align:middle; margin:0 6px 0 0; font-size:11px; color:var(--pangea-muted) }
  & .pangea-timeline-label button:first-child { display:block; min-height:22px; color:#214878; line-height:1.45; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  & .pangea-timeline-label .pangea-timeline-event-list-toggle {
    position:relative; display:inline-block; min-height:24px; vertical-align:middle; color:var(--pg-tone); margin:0; font-size:11px;
    &::after { content:""; position:absolute; inset:1px -2px; border-radius:5px }
    &:hover::after, &[aria-expanded=true]::after { background:color-mix(in srgb,var(--pg-tone) 9%,transparent) }
  }
  & .pangea-timeline-segment {
    container:pg-window / inline-size; padding:0; min-width:4px;
    height:18px; top:calc(var(--pg-row)*.25 - 8px); border-radius:7px; color:var(--pg-tone); background:var(--pg-tint);
    border:1px solid color-mix(in srgb,var(--pg-tone) 30%,white); font-size:11px; line-height:15px; font-weight:550;
  }
  & .pangea-timeline-segment.running { background:var(--pg-tone); color:white }
  &[data-stale=true] .pangea-timeline-segment.running { background:#edf2f8; color:#506887; border:1px dashed #94acc9; animation:none }
  & .pangea-timeline-segment.paused { background:#fff1d7; color:#945613; border-color:#efbf7b }
  & .pangea-timeline-segment[data-current=true] { box-shadow:0 0 0 3px var(--pg-tint); border-color:var(--pg-tone) }
  & .pangea-timeline-event { top:calc(var(--pg-row)*.75 - 11px); font-size:11px; color:var(--pg-tone); min-height:21px; height:21px }
  & .pangea-timeline-event:not(.cluster) { display:grid; place-items:center; border-radius:50%; width:21px }
  & .pangea-timeline-event i { width:7px; height:7px; box-shadow:0 0 0 2px var(--pg-tint); border-radius:50%; background:currentColor }
  & .pangea-timeline-event[data-current=true] i { box-shadow:none }
  & .pangea-timeline-event.cluster { background:var(--pg-tint); color:var(--pg-tone); font-size:11px }
  & .pangea-timeline-event[aria-expanded=true] { box-shadow:0 0 0 2px white,0 0 0 3px var(--pg-tone) }
  & .pangea-timeline-event-list {
    scroll-margin-block:14px; margin:10px 0 4px; padding:13px 16px 10px;
    background:white; border:1px solid var(--pg-rule); border-radius:13px; box-shadow:var(--pangea-card-shadow);
    &:focus-visible { outline:2px solid color-mix(in srgb,var(--pg-tone) 54%,white); outline-offset:1px }
    & > header { display:flex; align-items:center; gap:10px; font-size:15px }
    & > header::before { content:""; display:block; width:4px; height:15px; border-radius:2px; flex:none; background:var(--pg-tone) }
    & > header strong { overflow-wrap:anywhere }
    & > header span { background:var(--pg-tint); color:var(--pg-tone); padding:3px 7px; border-radius:6px; font-size:12px; white-space:nowrap }
    & > header button { margin-inline-start:auto; background:#f0f6ff; color:#245c9f; border:0; padding:5px 10px; font-size:12px; border-radius:7px; white-space:nowrap }
    & > header button:hover { background:#e1efff }
    & p { margin:3px 0 10px; color:var(--pangea-muted); font-size:12px; line-height:1.6 }
  }
  & .pg-event-entries {
    max-height:clamp(155px,27vh,295px); overflow:auto; scrollbar-gutter:stable; border-top:1px solid var(--pg-rule);
    & button {
      display:grid; align-items:center; gap:10px; grid-template-columns:98px minmax(110px,1fr) minmax(0,1.3fr) 16px;
      color:inherit; background:transparent; width:100%; padding:10px 6px; text-align:start; font:inherit; font-size:13px; border:0;
      border-bottom:1px solid #e5edf7; border-radius:0;
    }
    & button:last-child { border:0 }
    & button:is(:hover,:focus-visible,[data-current=true]) { background:var(--pg-tint); box-shadow:inset 2px 0 0 var(--pg-tone) }
    & button:focus-visible { outline-offset:-2px }
    & time { color:var(--pg-tone); font-size:12px; font-variant-numeric:tabular-nums }
    & strong { font-weight:550; overflow-wrap:anywhere }
    & small { font-size:12px; color:#466184; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    & svg { width:15px; height:15px; color:var(--pg-tone) }
  }
  & .pangea-timeline-event.process_exit { color:#637b9e }
  & .pangea-timeline-event.error { color:var(--pangea-red) }
  & .pangea-timeline-event[data-current=true] { background:var(--pg-tone); color:white; box-shadow:0 1px 3px #0769e728 }
  & .pg-cursor-line { height:100%; width:1.5px; position:absolute; z-index:-1; translate:-1px 0; background:#4e95fc; pointer-events:none }
  & .pg-cursor-line[data-pinned=true] { background:#005ede; box-shadow:0 0 0 2px #1378fd12 }
  & .pangea-timeline-now { pointer-events:none; background:#0ca680; width:2px }
  & > details { margin:10px 0 0; font-size:12px }
}
@media (max-height:805px) {
  .pangea-companion[data-workflow] .pangea-ui.pangea-run-workspace .task-tabs > button { min-height:29px; padding-block:4px !important }
}
@container pg-window (max-width:78px) {
  .pg-window-label[data-long=true] { visibility:hidden }
}
@container pg-window (max-width:47px) {
  .pg-window-label { visibility:hidden }
}
@container pg-execution (max-width:957px) {
  .pangea-companion .run-agent-execution .pangea-execution-timeline {
    & .pg-time-controls > span { display:none }
    & .pg-studio-head { padding-inline:10px; gap:6px }
    & .pg-log .pg-studio-head:has(.pg-log-page) > button { font-size:0; gap:0 }
    & .pg-map:not([data-single=true]) {
      grid-template-columns:repeat(calc(var(--steps) - 1),minmax(100px,1fr) minmax(16px,.2fr)) minmax(100px,1fr);
      padding-inline:9px;
    }
    & .pg-map .pg-step { padding-inline:6px; gap:5px }
    & .pg-step-icon { width:23px; height:25px; border-radius:7px }
    & .pg-step-icon svg { width:15px; height:15px }
    & .pg-map-note, & .pg-log-risk { padding-inline:9px }
  }
}
@container pg-execution (max-width:733px) {
  .pangea-companion .run-agent-execution .pangea-execution-timeline {
    & .pg-coordination { grid-template-columns:minmax(0,1fr) }
    & .pg-map-note { gap:6px }
    & .pg-log-list { height:127px }
    & .pg-coordination[data-wide=true] .pg-map { padding-top:48px }
    & .pg-event-entries button { grid-template-columns:89px 1fr 16px; column-gap:5px; row-gap:2px }
    & .pg-event-entries small { grid-row:2; grid-column:1 / -1 }
    & .pg-map { padding:12px }
    & .pg-log-entry span { grid-template-columns:minmax(0,1fr) minmax(0,34%); align-items:center }
  }
}
@keyframes pg-receive {
  from { transform:translateX(-4px) scale(.83); opacity:.58 }
  to { transform:translateX(0) scale(1); opacity:1 }
}
@keyframes pg-route-pulse { to { stroke-dashoffset:-100 } }
@keyframes pg-progress { from { transform:scaleX(.03) } }
@media(prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .pangea-companion .pangea-execution-timeline {
    & .pg-event-entries button, & .pg-step, & .pg-log-entry, & .pangea-timeline-label, & .pangea-timeline-segment {
      transition:background-color var(--pangea-motion-fast,180ms), color var(--pangea-motion-fast,160ms), border-color var(--pangea-motion-fast,180ms), box-shadow var(--pangea-motion-normal,200ms), translate var(--pangea-motion-normal,250ms) var(--pg-spring);
    }
    & :is(.pg-cursor-line,.pg-axis-time) { transition:left calc(.105s * var(--pangea-motion-scale,1)) var(--pg-settle) }
    & .pangea-timeline-event i { transition:scale var(--pangea-motion-fast,180ms) var(--pg-spring) }
    & .pangea-timeline-event:is(:hover,:focus-visible) i { scale:1.24 }
    & .pg-step:hover { translate:0 -2px }
    & .pg-step:active { translate:0 1px }
    & .pg-route :is([data-mode=sent],[data-mode=live],[data-mode=settled],[data-mode=done]) .pg-route-fill {
      transition:stroke-dashoffset calc(.46s * var(--pangea-motion-scale,1)) var(--pg-settle),stroke var(--pangea-motion-normal,200ms);
    }
    & .pg-map-column .pg-step:nth-child(2), & .pg-route g:nth-child(2) { --pg-travel:.04s }
    & .pg-map-column .pg-step:nth-child(3), & .pg-route g:nth-child(3) { --pg-travel:.08s }
    & .pg-route :is([data-mode=sent],[data-mode=done]) .pg-route-fill { transition-delay:var(--pg-travel,0s) }
    & .pg-step[data-mode=sent] .pg-step-icon { animation:pg-receive var(--pangea-motion-slow,340ms) var(--pg-spring) var(--pg-travel,0s) backwards }
    & .pg-step[data-mode=live] .pg-step-icon { animation:pg-receive var(--pangea-motion-slow,320ms) var(--pg-spring) }
    & .pg-step-icon { transition:color var(--pangea-motion-normal,220ms),background-color var(--pangea-motion-normal,220ms) }
    & .pg-route-pulse { animation:pg-route-pulse calc(1.4s * var(--pangea-motion-scale,1)) linear infinite }
    & .pg-step[data-mode=live] i { animation:pg-heart calc(2s * var(--pangea-motion-scale,1)) ease-in-out infinite }
    & .pg-studio, & .pg-log, & .pangea-timeline-event-list { animation:pg-settle var(--pangea-motion-slow,330ms) var(--pg-settle) backwards }
    & .pg-log { animation-delay:.06s }
    & .pangea-timeline-segment { animation:pg-progress calc(.4s * var(--pangea-motion-scale,1)) var(--pg-settle); transform-origin:left center }
  }
}
.pangea-companion .pg-review-context {
  display:flex; flex-wrap:wrap; align-items:center; gap:8px 14px; min-width:0; padding:11px 14px;
  border:1px solid #cfe3fa; border-radius:11px; background:#f4f9ff; color:#345678;
  font-size:13px; margin-block:0 12px; overflow-wrap:anywhere;
}
.pangea-companion .pg-review-context button { max-width:100%; overflow-wrap:anywhere; white-space:normal; text-align:left }
.pangea-companion .pg-review-context strong { color:#1262be; font-weight:550 }
.pangea-companion .pg-review-context time { font-variant-numeric:tabular-nums }
.pangea-companion .pangea-flow-graph .pg-trace-summary { font-size:13px; padding:7px 10px; margin-bottom:8px; border-radius:8px; background:#edf6ff; color:#255786 }
.pangea-companion .pangea-flow-graph .pg-trace-summary[data-warning=true] { background:#fff5e2; color:#8f5719 }
.pangea-companion .pangea-flow-graph .pg-graph-tools[data-folded=true] > :not(.pg-fold-graph) { display:none }
.pangea-companion .pangea-flow-graph:is(:fullscreen,:popover-open) .pg-graph-tools {
  min-height:44px; box-sizing:border-box; align-items:center; flex-wrap:nowrap; overflow-x:auto;
  max-width:100%; width:fit-content; padding:4px; background:#fff; box-shadow:0 3px 11px #24579b0d;
  border-radius:11px; border:1px solid #d8e7f7; scrollbar-width:thin;
}
.pangea-companion .pangea-flow-graph:is(:fullscreen,:popover-open) .pg-graph-tools > * { flex-shrink:0 }
.pangea-companion .pangea-flow-graph .pg-fold-graph { color:#075fcf; border-color:#d4e6ff; background:#f1f7ff }
@media (prefers-reduced-motion:no-preference) {
  html:not([data-pangea-motion=quiet]) .pg-review-context { animation:pg-review-appear var(--pangea-motion-normal,220ms) ease-out backwards }
  html:not([data-pangea-motion=quiet]) .pg-map-tools button { transition:background var(--pangea-motion-fast,140ms) }
}
@keyframes pg-review-appear { from {opacity:0; translate:0 3px} }
`
