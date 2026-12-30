// Only mounted with the read-only Agent session dialog.
export const sessionCss = `
.agent-sessions-overlay {
  position:fixed; inset:0; z-index:1200; padding:clamp(10px,3.2vw,44px);
  background:#22497336; display:flex; align-items:center; justify-content:center;
}
.agent-sessions-overlay .agent-sessions-dialog {
  --session-rule:var(--workflow-line,#dfe9f8);
  --session-note:var(--pangea-muted,#527095);
  --session-gap:clamp(14px,1.5vw,24px);
  width:min(1270px,100%); height:min(960px,100%); background:white; color:var(--pangea-ink);
  display:flex; flex-direction:column; min-width:0; overflow:hidden; text-align:left; line-height:1.55;
  & :is(.agent-sessions-head,.agent-session-footer) { display:flex; justify-content:space-between; align-items:center; gap:12px }
  & .agent-sessions-head { padding:14px var(--session-gap) 7px; background:linear-gradient(130deg,#f6faff,white 55%) }
  & .agent-sessions-head h2 { margin:0 0 3px; font-size:20px; font-weight:650 }
  & .agent-sessions-head p { margin:0; color:var(--session-note); font-size:12px; overflow-wrap:anywhere }
  & .agent-sessions-actions { display:flex; gap:8px; flex-shrink:0 }
  & button { font:inherit; cursor:pointer }
  & button:disabled { cursor:default; opacity:.6 }
  & :is(button,summary):focus-visible { outline:2px solid #3484ed; outline-offset:2px }
  & button.agent-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; color:#27436c; background:white; font-size:13px; padding:6px 12px; border-radius:8px; border:1px solid #c6d9f1; white-space:nowrap }
  & button.agent-button:hover { color:var(--pangea-link); border-color:#80b7ff; background:#f4f9ff }
  & .agent-button svg, & .pangea-session-filters svg { width:15px; height:15px; flex-shrink:0 }
  & .pangea-session-filters {
    display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:0; padding:9px var(--session-gap) 14px;
    border-bottom:1px solid var(--session-rule); background:linear-gradient(to right,#f7fbff,white 55%);
  }
  & .pangea-session-filters :is(select,input) { min-height:34px; border:1px solid #dbe7f7; border-radius:8px; color:#315070; font-size:13px; padding:6px 10px; background-color:#f4f8fd; max-width:min(20vw,258px); text-overflow:ellipsis }
  & .pangea-session-filters :is(select,input):focus-visible { background:white; outline:2px solid #86baff; outline-offset:0 }
  & .pangea-session-filters label { position:relative; margin:0 0 0 auto; display:flex; align-items:center }
  & .pangea-session-filters label svg { position:absolute; left:10px; color:var(--session-note); pointer-events:none }
  & .pangea-session-filters label input { padding-left:32px; width:clamp(160px,17vw,230px) }
  & .pangea-session-filters span { font-size:12px; color:var(--session-note); font-variant-numeric:tabular-nums }
  & .pg-session-clear { padding:6px 8px; background:transparent; font-size:12px; border:0; color:var(--pangea-link); border-radius:8px }
  & .pg-session-clear:hover { background:#e7f3ff }
  & .agent-sessions-body { display:grid; grid-template-columns:clamp(247px,24vw,310px) minmax(0,1fr); min-height:0; flex:1 }
  & :is(.agent-sessions-list,.agent-session-main) { scrollbar-gutter:stable; scrollbar-width:thin; overflow:auto; overscroll-behavior:contain; min-width:0 }
  & .agent-sessions-list { background:#f6faff; padding:14px 10px; border-right:1px solid var(--session-rule) }
  & .agent-sessions-list > h3 { font-size:12px; color:var(--session-note); margin:0 9px 9px; font-weight:550 }
  & .agent-sessions-list .agent-session-option {
    --session-ink:#0c6feb; --session-bg:#e1efff;
    display:grid; grid-template-columns:minmax(0,1fr); gap:4px; text-align:left; width:100%; margin:0 0 6px; padding:10px 12px;
    border:1px solid transparent; border-radius:12px; background:transparent; min-width:0; color:var(--pangea-ink);
    &[data-tone="1"] { --session-ink:#007b74; --session-bg:#dcf6f4 }
    &[data-tone="2"] { --session-ink:#a65c09; --session-bg:#fff1d9 }
    &[data-tone="3"] { --session-ink:#087397; --session-bg:#ddf6ff }
    &:hover { background:#ebf4ff }
    &[aria-pressed=true] { background:white; border-color:#a7ccff; color:#115bb7; box-shadow:0 4px 13px #287ac612, inset 3px 0 #2582ff }
    & small { color:var(--session-note); font-size:12px; overflow-wrap:anywhere }
  }
  & .pg-session-name { display:flex; align-items:center; gap:8px; min-width:0 }
  & .pg-session-name b { font-size:12px; color:var(--session-ink); background:var(--session-bg); border-radius:7px; width:25px; height:25px; font-variant-numeric:tabular-nums; display:grid; place-items:center; flex:none }
  & .pg-session-name strong { font-size:14px; font-weight:620; overflow-wrap:anywhere }
  & .pg-session-model { white-space:nowrap; text-overflow:ellipsis; overflow:hidden }
  & .agent-session-main { padding:12px var(--session-gap) 18px; font-size:14px; overflow-anchor:none }
  & .pg-session-follow { color:#075dce; background:#eff7ff; border-color:#c9dfff; font-variant-numeric:tabular-nums }
  & .agent-session-meta { border-bottom:1px solid var(--session-rule); margin:0 0 10px; overflow-wrap:anywhere }
  & .agent-session-meta > summary { display:flex; gap:6px 12px; flex-wrap:wrap; align-items:center; padding:4px 0 12px; color:var(--pangea-link); cursor:pointer }
  & .agent-session-meta > summary::-webkit-details-marker { display:none }
  & .agent-session-meta > summary strong { min-width:0; color:#1a3a61; font-size:16px }
  & .agent-session-meta > summary > span { font-size:12px }
  & .agent-session-meta > summary > span:last-child { display:inline-flex; align-items:center; gap:8px; margin-left:auto; color:#31659c; white-space:nowrap; padding:4px 6px; border-radius:6px }
  & .agent-session-meta > summary > span:last-child::after { content:''; width:5px; height:5px; border:solid currentColor; border-width:0 1.5px 1.5px 0; rotate:45deg; margin:-3px 2px 0 0 }
  & .agent-session-meta[open] > summary > span:last-child::after { rotate:225deg; margin-top:3px }
  & .agent-session-meta > summary:hover > span:last-child { color:#075dce; background:#eff7ff }
  & .agent-session-meta h3 { display:inline-block; margin:0 10px 0 0; font-size:14px }
  & :is(.agent-session-meta,.agent-event) dl { display:grid; grid-template-columns:110px minmax(0,1fr); font-size:12px; gap:7px; margin:12px 0 }
  & :is(.agent-session-meta,.agent-event) dt { color:var(--session-note) }
  & :is(.agent-session-meta,.agent-event) dd { margin:0; overflow-wrap:anywhere }
  & .agent-session-muted { font-size:12px; line-height:1.8; color:var(--session-note) }
  & .agent-session-alert { padding:10px 12px; margin:12px 0; border:1px solid #f6d8a8; background:#fff8eb; color:#84500b; border-radius:9px; font-size:13px; overflow-wrap:anywhere }
  & .agent-session-alert button { margin-left:7px }
  & .pg-session-scope { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px 14px; align-items:start; margin:0 0 12px; padding:11px 14px; font-size:12px; color:#31567e; border-radius:10px; background:#f0f7ff; border:1px solid #d8eaff }
  & .pg-session-scope strong { margin-right:9px; color:#1657a8; font-size:13px }
  & .pg-session-scope summary { width:fit-content; cursor:pointer; color:var(--pangea-link); margin-top:3px }
  & .pg-session-scope code { display:block; margin-top:6px; overflow-wrap:anywhere; user-select:all }
  & .pg-session-scope p { grid-column:1/-1; margin:0 }
  & .agent-session-transcript { position:relative; padding-left:22px }
  & .agent-session-transcript::before { content:""; position:absolute; inset:18px auto 10px 5px; width:1px; background:#d8e6f7 }
  & .agent-session-transcript .agent-event {
    --dot:#6096d3; position:relative; overflow-wrap:anywhere; min-width:0; margin:0 0 9px; padding:11px 15px;
    border:1px solid var(--session-rule); background:white; border-radius:11px;
    &::before { content:""; position:absolute; left:-21px; top:17px; border-radius:50%; width:8px; height:8px; background:var(--dot); box-shadow:0 0 0 3px white,0 0 0 4px #dae9fa }
    &:is(.agent-tool,.agent-agent,.agent-turn_end) { --dot:#17a48c }
    &:is(.agent-host,.agent-host_event,.agent-session_bound,.agent-process_exit) { --dot:#82a9d5; background:#f8fbff }
    &:is(.agent-error,.agent-recording_error,.agent-tool-lifecycle) { --dot:#cf5547; border-color:#f1ccc5; background:#fff9f7 }
    &.agent-permission { --dot:#d58011 }
  }
  & .agent-event-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; line-height:1.6; overflow-wrap:anywhere }
  & .agent-event-head strong { font-size:14px; min-width:0; color:#1b3a5d }
  & .agent-event-head time { font-size:12px; color:var(--session-note); flex-shrink:0; font-variant-numeric:tabular-nums }
  & .agent-event pre { font:12px/1.75 ui-monospace,SFMono-Regular,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere; word-break:break-word; max-width:100%; margin:8px 0 }
  & .agent-event summary { font-size:12px; cursor:pointer; padding:5px 0 1px; color:var(--pangea-link) }
  & .agent-event details+details { border-top:1px solid var(--session-rule); margin-top:5px }
  & .agent-tool-state { display:flex; align-items:center; gap:10px; flex-wrap:wrap; font-size:12px; margin-top:6px }
  & .agent-tool-state code { overflow-wrap:anywhere }
  & .agent-tool-update { padding:10px; background:#f3f7fd; margin-top:6px; border-radius:8px }
  & .agent-tool-update > div { font-size:12px; color:var(--session-note) }
  & .agent-session-footer { padding:10px var(--session-gap); border-top:1px solid var(--session-rule); font-size:12px; color:var(--session-note); flex-wrap:wrap }
  & .agent-sessions-empty, & .pg-no-session-match { padding:24px 12px; color:var(--session-note); font-size:14px; line-height:1.85 }
}
@media (max-width:900px) {
  .agent-sessions-overlay .agent-sessions-dialog {
    & .agent-sessions-body { grid-template-columns:214px minmax(0,1fr) }
    & .pangea-session-filters label { margin:0 }
    & .agent-event-head { flex-wrap:wrap; gap:2px 9px }
    & .agent-session-footer { gap:4px }
    & .agent-sessions-head h2 { font-size:18px }
    & .agent-sessions-actions { flex-wrap:wrap; justify-content:flex-end }
    & .agent-session-meta dl { grid-template-columns:1fr }
  }
}
@media(prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .agent-sessions-dialog {
    & .agent-session-main { animation:pg-settle var(--pangea-motion-normal,220ms) var(--pg-settle) backwards }
    & .agent-session-option { transition:background-color var(--pangea-motion-fast,160ms),border-color var(--pangea-motion-fast,180ms),box-shadow var(--pangea-motion-fast,160ms) }
    & .agent-event::before, & .pg-session-name b { transition:scale var(--pangea-motion-normal,250ms) var(--pg-spring) }
    & .agent-session-meta > summary > span:last-child::after { transition:rotate var(--pangea-motion-fast,145ms) var(--pg-settle) }
    & .agent-event:focus-within::before, & .agent-session-option:hover .pg-session-name b { scale:1.09 }
  }
}
`
