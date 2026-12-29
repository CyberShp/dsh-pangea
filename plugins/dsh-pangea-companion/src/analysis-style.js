// Keep reading surfaces in the analysis workspace. SVG and report downloads stay static.
export const analysisCss = `
.pangea-companion[data-workflow] {
  & .pg-starting {
    padding:clamp(16px,2cqw,24px); display:grid; gap:14px; background:white;
    border:1px solid #deebfc; border-radius:16px; box-shadow:var(--pangea-card-shadow); margin-block:15px;
    & .pg-starting-banner { display:flex; flex-wrap:wrap; gap:12px 15px; align-items:center }
    & .pg-starting-banner > div { flex:1 1 300px; min-width:0 }
    & h2 { margin:0; color:#19395e; font-size:18px; line-height:1.4 }
    & p { color:#4c6788; font-size:13px; line-height:1.6; margin:4px 0 0; overflow-wrap:anywhere }
    & .pg-starting-mark { width:46px; height:46px; border-radius:14px; display:grid; place-items:center; color:#126ae4; background:linear-gradient(#edfbff,#d6eaff) }
    & .pg-starting-mark svg { width:24px; height:24px }
    & .pg-starting-phase { font-size:12px; color:#2665b0; background:#ecf5ff; padding:5px 10px; border-radius:8px }
    & .pg-starting-error { padding:13px 16px; border-radius:10px; font-size:14px }
    & .pg-starting-error, & .pg-starting-phase[data-failed=true] { color:#b53d38; background:#fff3f1 }
    & [role=alert] p { user-select:text }
    & details { border-radius:10px !important; color:#38597b; border:1px solid #e3edf9 !important; background:#f7fbff !important; margin:0 !important }
    & details summary { color:#376393; line-height:1.6; outline-offset:2px }
    & .b03-task-action { justify-self:start }
  }
  & .pg-starting[data-active=true] { background:linear-gradient(115deg,#fff 55%,#eef7ff) }
  & .pangea-stop-progress {
    margin:14px 0; border-radius:14px; background:#f7fbff; padding:16px 20px;
    border:1px solid #d6e6f8; overflow-wrap:anywhere; font-size:13px; line-height:1.6;
  }
  & .pangea-stop-progress[data-result=complete] { background:#effaf7; color:#087562; border-color:#c8ebe2; padding-block:12px }
  & .pangea-stop-progress[data-result=blocked] { background:#fff9f0; color:#955409; border-color:#f5dfb6 }
  & .pangea-stop-progress summary { display:flex; flex-wrap:wrap; justify-content:space-between; gap:10px; cursor:pointer; list-style:none }
  & .pangea-stop-progress :is(summary>span,strong,.pg-stop-actions) { display:inline-flex; gap:7px; align-items:center }
  & .pangea-stop-progress summary>span { margin-left:auto; font-size:12px }
  & .pangea-stop-progress details[open] summary>span svg { rotate:90deg }
  & .pangea-stop-progress p { color:#476484; font-size:13px; margin:9px 0 6px }
  & .pangea-stop-progress ol { list-style:none; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,237px),1fr)); gap:14px; padding:0; margin:17px 0 }
  & .pangea-stop-progress li { display:block; position:relative; color:#577293; padding:0 0 0 15px; overflow-wrap:anywhere }
  & .pangea-stop-progress li>div { color:#55708c; font-size:12px; line-height:1.65; margin-top:4px }
  & .pangea-stop-progress li::before { position:absolute; content:""; left:0; top:7px; width:7px; height:7px; border-radius:50%; background:#a2b4ca }
  & .pangea-stop-progress li[data-step=done] { color:#087460 }
  & .pangea-stop-progress li[data-step=done]::before { background:#0bb58d }
  & .pangea-stop-progress li[data-step=running]::before { background:#1479ee; box-shadow:0 0 0 4px #d3e8ff }
  & .pangea-stop-progress li:is([data-step=waiting],[data-step=blocked])::before { background:#e89920 }
  & .pangea-stop-progress .pg-stop-actions { flex-wrap:wrap; margin-top:10px }
  & .pangea-info-button { display:inline-flex; align-items:center; gap:5px; font-weight:500 }
  & .pangea-info-button svg { width:15px; height:15px }
  & .pangea-info-overlay {
    justify-content:flex-end; align-items:stretch; padding:12px; background:#22466d36; backdrop-filter:blur(2px);
  }
  & .pangea-info-overlay > .pangea-info-drawer {
    width:min(484px,100%); max-height:100%; height:100%; font-size:14px; padding:0 24px 26px;
    border-radius:20px; box-shadow:0 16px 58px #1847752e; scrollbar-width:thin; overscroll-behavior:contain;
    background:linear-gradient(170deg,#eff7ff,white 230px); color:#183857; overflow-y:auto; text-align:left;
  }
  & .pangea-info-drawer .pangea-page-actions {
    position:sticky; top:0; z-index:1; padding-block:20px 15px; background:linear-gradient(170deg,#eff7ff,#f5faff);
    justify-content:space-between; border-bottom:1px solid #d9e7f6;
  }
  & .pangea-info-drawer section { margin:22px 0; text-align:left }
  & .pangea-info-drawer section h3 { font-size:13px; font-weight:520; margin:0 0 6px; color:#526f94 }
  & .pangea-info-drawer section p { line-height:1.75; font-size:14px; color:#223f60; overflow-wrap:anywhere; white-space:pre-wrap; margin:0 }
  & .pangea-info-drawer section:first-of-type p { font-size:17px; font-weight:600; line-height:1.65; text-wrap:pretty }
  & .pangea-info-drawer dl {
    grid-template-columns:6em minmax(0,1fr); gap:0; padding:4px 14px; font-size:13px;
    border:1px solid #ddeafa; background:#f6faff; font-variant-numeric:tabular-nums;
  }
  & .pangea-info-drawer dl :is(dt,dd) { padding:11px 0; line-height:1.55; border-bottom:1px solid #e4edf8 }
  & .pangea-info-drawer dl :nth-last-child(-n+2) { border:0 }
  & .pangea-info-drawer dt, & .pangea-info-drawer dd[data-empty=true] { color:#4e688b; font-weight:450 }
  & .pangea-info-drawer dd { user-select:text; color:#21405d }
  & :is(.pangea-bottom-layer,.b04-source-overlay,.b05-source-layer,.b05-modal-backdrop,
        .pangea-task-action-overlay,.pangea-derivation-overlay,.agent-sessions-overlay,.run-overlay) {
    background:#1a45723d; backdrop-filter:blur(2px)
  }
  & :is(.b03-overview-summary,.b05-metrics,.b03-report-stats) strong { font-variant-numeric:tabular-nums; letter-spacing:-.025em }
  & .pangea-result-group[data-status] {
    --pg-state-tint:#e9f4ff;
    background:radial-gradient(ellipse 55% 170px at 100% 0,var(--pg-state-tint),transparent),white;
    &[data-status=complete] { --pg-state-tint:#e7f9fa }
    &[data-status=failed] { --pg-state-tint:#fff1ed }
    &:is([data-status=stopped],[data-status=attention]) { --pg-state-tint:#fff5e4 }
    & .b03-overview-hero { align-items:center; flex-wrap:wrap; gap:12px 18px }
    & .b03-overview-hero > div:first-child { flex:1 1 275px }
    & .b03-overview-hero p { color:#4e6584; line-height:1.65; overflow-wrap:anywhere; text-wrap:pretty }
    & .pangea-result-actions { justify-content:flex-start }
    & .b03-overview-hero-action { gap:7px }
  }
  & .pangea-result-summary { container:pg-result / inline-size }
  & .b03-overview-summary.pangea-result-counts > div {
    display:flex; border-color:#e1edfb;
    & .pg-result-stat {
      display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px 5px; width:100%; align-items:center;
      min-width:0; padding:3px 2px; margin:0; background:transparent; color:inherit; border:none;
      font:inherit; text-align:start; border-radius:8px; white-space:normal;
      & > span { display:inline-flex; align-items:center; gap:6px; font-size:13px; font-weight:560; color:#234674 }
      & > span svg { width:17px; height:17px; flex:none; color:var(--pg-stat,#1268e5) }
      & strong { font-size:23px; color:#17375c; font-weight:650; text-align:right }
      & strong[data-text=true] { font-size:14px; letter-spacing:0; line-height:1.6 }
      & small { grid-column:1/-1; display:flex; align-items:center; gap:4px; font-size:12px; color:#526d8f }
      & small svg { width:13px; height:13px; color:#1b68ce }
    }
    &:nth-child(2) { --pg-stat:#ba6405 }
    &:last-child { --pg-stat:#078279 }
    & button.pg-result-stat:is(:hover,:focus-visible) {
      color:#075bbf; background:#f2f8ff; box-shadow:0 0 0 6px #f2f8ff;
      & small { color:#075bbf }
    }
  }
  @container pg-result (max-width:550px) {
    & .pangea-result-counts > div + div { padding-inline-start:10px }
    & .pangea-result-counts > div:not(:last-child) { padding-inline-end:10px }
    & .b03-overview-summary .pg-result-stat:has(strong[data-text=true]) > span svg { display:none }
  }
  & .b03-overview-main .pangea-finding-row { padding-block:14px }
  & .pangea-finding-heading h4 { color:#1b3d61; letter-spacing:.005em }
  & .pangea-finding-row:hover h4 { color:#1266d2 }
  & .pangea-finding-row .pangea-preview-copy { color:#4e6785 }
  & .b03-overview-aside .b03-overview-kv {
    gap:10px 12px; grid-template-columns:minmax(4em,33%) minmax(0,1fr);
    & dt { text-wrap:balance }
    & dd { display:block; overflow:visible; text-wrap:pretty; font-variant-numeric:tabular-nums }
  }
  & .b03-overview-aside .b03-overview-aside-note { text-wrap:pretty }
  & .b03-overview-aside .b03-overview-aside-divider { border-color:#e1ebf7 }
  & .b03-overview-kv dt, & .b03-overview-aside .b03-overview-aside-note { color:#5a7496 }
  & .pg-risk-heading + .b05-metrics {
    display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:0; padding:16px 4px;
    background:linear-gradient(112deg,#fff 46%,#f5faff)
  }
  & .pg-risk-heading + .b05-metrics .b05-metric {
    display:flex; flex-flow:column; align-items:flex-start; justify-content:center; gap:4px; padding-inline:20px;
    border-right:1px solid #e2eaf5;
  }
  & .pg-risk-heading + .b05-metrics .b05-metric:last-child { border:0 }
  & .pg-risk-heading + .b05-metrics .b05-metric > strong { font-size:24px; line-height:1.25; color:#183d69; order:1 }
  & .pg-risk-heading + .b05-metrics .b05-metric > small { display:flex; align-items:center; gap:7px; font-weight:540; color:#3d5b7e; order:0 }
  & .pg-risk-heading + .b05-metrics .b05-metric > small::before {
    content:""; width:7px; height:7px; border-radius:2.5px; background:var(--pg-metric,#277ff6);
  }
  & .pg-risk-heading + .b05-metrics .b05-metric:first-child { --pg-metric:#ea6670 }
  & .pg-risk-heading + .b05-metrics .b05-metric:nth-child(2) { --pg-metric:#f3a316 }
  & .pg-risk-heading + .b05-metrics .b05-metric:last-child { --pg-metric:#0bb890 }
  & .pg-risk-heading + .b05-metrics .b05-metric > span { color:#587393; order:2 }
  & .pg-risk-heading ~ .b05-toolbar { justify-content:flex-start; align-items:center; gap:10px }
  & .pg-risk-heading ~ .b05-toolbar input { flex:1 1 214px; min-width:min(100%,190px); padding-inline:13px }
  & .pg-risk-heading ~ .b05-toolbar .b05-filters { max-width:100%; flex-wrap:wrap; border-radius:10px; background:#e6edf7; padding:3px }
  & .pg-risk-heading ~ .b05-toolbar .b05-filters button { min-height:28px; font-size:12px; padding:4px 10px; color:#516886; border-radius:7px; border:0 }
  & .pg-risk-heading ~ .b05-toolbar .b05-filters button[aria-pressed=true] { background:#fff; color:#125fc7; box-shadow:0 2px 5px #14427816 }
  & .pangea-risk-group { padding:17px 20px 15px; overflow-wrap:anywhere }
  & .pangea-risk-group .b05-group-label { color:#55759b; font-size:12px; font-weight:520; gap:16px; flex-wrap:wrap }
  & .pangea-risk-group .b05-risk-row {
    --pg-level:#d99a32;
    grid-template-columns:minmax(0,1fr) minmax(94px,14%) minmax(125px,20%) 24px;
    gap:18px; align-items:center; padding:16px 0; cursor:pointer;
  }
  & .pangea-risk-group .b05-risk-row[data-level=High] { --pg-level:#dc4854 }
  & .pangea-risk-group .b05-risk-row[data-level=Low] { --pg-level:#2583eb }
  & .pangea-risk-group .b05-risk-row[data-level=Ungraded] { --pg-level:#7795b5 }
  & .pangea-risk-group .b05-risk-row > div { min-width:0; overflow-wrap:anywhere }
  & .pangea-risk-group .b05-risk-row h3 { margin:0 0 5px; font-size:16px; line-height:1.55; text-wrap:pretty; color:#1b3a60 }
  & .pangea-risk-group .b05-risk-row h3 small { font-size:12px; color:#4c6b91; font-weight:550 }
  & .pangea-risk-group .b05-risk-row p { color:#42607f; margin:0 0 11px; font-size:13px; line-height:1.75 }
  & .pangea-risk-group .b05-risk-row strong { font-size:13px; font-weight:580; color:#274666 }
  & .pangea-risk-group .b05-risk-row strong + small { margin-top:5px; color:#557293; line-height:1.6 }
  & .pangea-risk-group .b05-risk-meta { display:flex; flex-wrap:wrap; align-items:center; gap:5px 6px; min-width:0 }
  & .pangea-risk-group .b05-risk-meta > span {
    flex:none; max-width:100%; box-sizing:border-box; line-height:1.5; font-size:12px; padding:3px 7px; border-radius:6px;
    background:#f0f5fb; color:#466789; overflow-wrap:anywhere;
  }
  & .pangea-risk-group .b05-risk-meta > span[data-severity]::before {
    display:inline-block; margin-right:5px; vertical-align:2px; content:""; width:6px; height:6px; border-radius:50%; background:var(--pg-level);
  }
  & .pangea-risk-group .b05-risk-meta > span[data-severity=High] { color:#b1283e; background:#fff0f2 }
  & .pangea-risk-group .b05-risk-meta > span[data-severity=Medium] { color:#945102; background:#fff4df }
  & .pangea-risk-group .b05-risk-meta > span[data-severity=Low] { color:#1562b6; background:#e9f4ff }
  & .pangea-risk-group .b05-risk-meta > span[data-status=adopted] { background:#e1f8ef; color:#067155 }
  & .pangea-risk-group .b05-risk-meta > span[data-status=danger] { background:#ffeced; color:#b43244 }
  & .pangea-risk-group .b05-risk-meta > span[data-status=warn] { background:#fff1da; color:#925710 }
  & .pangea-risk-group .b05-risk-meta .pg-source-location {
    display:flex; flex-basis:100%; align-items:center; gap:5px; color:#577798; margin-top:3px;
    font:12px/1.6 var(--pangea-mono,ui-monospace,monospace); font-variant-ligatures:none;
  }
  & .pg-source-location svg { width:14px; height:14px; flex-shrink:0 }
  & .pangea-risk-group .b05-risk-row > span:last-child { display:grid; place-items:center; height:26px; color:#4377ba; border-radius:8px }
  & .pangea-risk-group .b05-risk-row:is(:focus-visible,:hover) > span:last-child { background:#e9f3ff; color:#0b6fe5 }
  & .pangea-risk-group .b05-risk-row:is(:focus-visible,:hover) :is(h3,strong) { color:#075ebf }
  & .pg-no-risks { display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:center; color:#4f6f94 }
  & .b04-flow-workspace .b04-flow-tab {
    position:relative; color:#344e70; line-height:1.5; border-radius:9px;
    & small { font-weight:450; color:#526d8f; line-height:1.45; overflow-wrap:anywhere }
    &:is(:hover,:focus-visible) strong { color:#095ec4 }
    &[aria-selected=true] { background:#eaf4ff; color:#075abf; box-shadow:inset 3px 0 #167aff }
    &[aria-selected=true] small { color:#33669c }
  }
  & .pg-flow-switch { display:none }
  & .b04-flow-directory-heading small { color:#536b8d; font-weight:500; font-size:12px }
  & :is(.b04-flow-directory,.pangea-case-search-row) input[type=search] {
    color:#1f3a60; background:#f3f7fc; border:1px solid #e0e9f5; border-radius:9px;
    &:focus { background:#fff; border-color:#78b0ff; box-shadow:0 0 0 3px #0d70fc10 }
    &::placeholder { color:#596f8c }
  }
  & :is(.b05-subtle,.b04-overline,.b04-flow-definition dt,.b04-flow-side p,.b04-flow-description,
    .b05-section-head p,.pangea-case-goal,.execution-metric dt,.execution-metric p,.b05-mono,.pangea-case-preparation) { color:#516a88 }
  & .pangea-case-workspace .b05-case-table {
    border-color:#e2ecf7; table-layout:fixed;
    & :is(th,td) { overflow-wrap:anywhere; padding-inline:11px; border-color:#e6edf6 }
    & th { background:#f5f9fe; color:#435d80; font-weight:560 }
    & td { padding-block:13px }
    & :is(td,th):first-child { width:46px; text-align:center }
    & :is(td,th):nth-child(2) { width:103px; white-space:normal }
    & td:nth-child(3)>small { color:#526784 }
    & .b05-risk-chip { display:inline-block; background:#fff3e0; color:#955011; white-space:normal; border-radius:5px; padding:1px 6px; margin:2px 3px 2px 0 }
    & .pangea-case-preparation .pangea-preview-title { white-space:pre-line; text-wrap:pretty; -webkit-line-clamp:3; line-height:1.65 }
  }
  & .pangea-case-workspace .pangea-case-filters {
    & label { white-space:nowrap; min-width:min(190px,100%); flex:1 1 180px }
    & select { min-width:0; flex:1; text-overflow:ellipsis; max-width:100% }
  }
  & .pg-cases-empty { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:10px; color:#425f87; font-size:14px; margin-top:9px }
  & .pg-cases-empty svg { color:#1a70e7 }
  & .pangea-case-workspace .b05-case-table tr:hover td { background:#f3f9ff }
  & .pangea-case-workspace .b05-case-table tbody tr:has(input:checked) td { background:#e8f3ff }
  & .pangea-case-workspace .b05-case-table tbody tr:has(input:checked) td:first-child { box-shadow:inset 3px 0 #1b76f6 }
  & .pangea-case-workspace .b05-case-table td .b05-text-link { font-weight:550; color:#26507c }
  & .pangea-case-workspace .b05-case-table tr:hover .b05-text-link { color:#0866d8 }
  & .pangea-case-workspace .b05-case-table input { width:15px; height:15px; accent-color:#116cf7 }
  & .b05-table-scroll { border-radius:0 0 14px 14px }
  & .b05-selected-bar { border-radius:12px; color:#244971; box-shadow:0 5px 12px #21477413 }
}
@container (max-width:950px) {
  .pangea-companion[data-workflow] .b04-flow-workspace {
    grid-template-columns:minmax(0,1fr);
    & .b04-flow-directory {
      display:grid; gap:6px 12px; align-items:center; grid-template-columns:minmax(138px,24%) 1fr; padding:10px 12px;
      & > input[type=search] { margin:0 !important; min-width:0; height:32px; padding-inline:9px; font-size:12px }
      & .b04-flow-directory-heading { border:0; padding:0 3px; margin:0; font-size:14px; line-height:1.4 }
      & .b04-flow-tabs {
        flex-direction:row; grid-row:1 / 3; grid-column:2; min-width:0; gap:4px; padding:3px;
        overflow:auto hidden; scrollbar-gutter:auto; align-items:stretch;
      }
      & .b04-flow-tab { min-width:132px; width:auto; flex:1 0 30%; padding-block:7px; padding-right:8px }
      & .b04-flow-tab[data-flow-parent] { padding-left:12px !important }
      & .b04-flow-tab :is(strong,small) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
      & .b04-flow-tab small { margin-top:3px; font-size:11.5px }
      &:has(.pg-flow-switch) { grid-template-columns:minmax(138px,24%) minmax(0,1fr) auto }
      &:has(.b04-flow-tabs:empty) { grid-template-columns:auto minmax(0,1fr) }
      & .b04-flow-tabs:empty { display:none }
    }
    & .pg-flow-switch {
      grid-area:1 / 3 / 3 / 4; display:grid; grid-template-columns:repeat(2,27px); justify-items:center; align-items:center; gap:4px;
      & button { color:#1c60b3; border:1px solid #d9e7fc; border-radius:7px; background:#f3f8ff; width:27px; height:26px; display:grid; place-items:center; padding:0 }
      & button:is(:focus-visible,:hover) { background:#e2efff }
      & button:first-child svg { rotate:180deg }
      & span { grid-row:2; grid-column:1/-1; color:#516e8f; font-size:12px; font-variant-numeric:tabular-nums }
    }
  }
}
@container pangea-panel (611px <= width <= 950px) {
  .pangea-companion[data-workflow] .pangea-case-workspace .b05-case-table {
    & :is(th,td) { padding-inline:8px }
    & :is(th,td):nth-child(2) { width:86px }
    & :is(th,td):is(:nth-child(4),:nth-child(5)) { display:table-cell; width:12% }
    & :is(th,td):nth-child(6) { width:23% }
    & td:nth-child(3) { min-width:0 }
  }
}
@container pangea-panel (max-width:610px) {
  .pangea-companion[data-workflow] .b04-flow-workspace .b04-flow-directory {
    &, &:has(.pg-flow-switch) { grid-template-columns:1fr auto }
    & .b04-flow-directory-heading { display:none }
    & .pg-flow-switch { grid-area:1 / 2; display:flex; gap:8px }
    & .b04-flow-tabs { grid-row:2; grid-column:1/-1 }
  }
  .pangea-companion[data-workflow] .pangea-case-workspace .b05-case-table {
    & tr :is(td,th):nth-child(n) { width:auto; white-space:normal; padding:4px 0 }
    & tr td:is(:nth-child(4),:nth-child(5)) { display:block; grid-column:2; color:#516987 }
    & td:nth-child(4)::before { content:"类型　" }
    & td:nth-child(5)::before { content:"关联风险　" }
  }
}
@container pangea-panel (max-width:880px) {
  .pangea-companion[data-workflow] .pangea-risk-group .b05-risk-row { grid-template-columns:minmax(0,1fr) minmax(0,1fr) 24px; gap:14px }
  .pangea-risk-group .b05-risk-row > div:first-child { grid-column:1/3 }
  .pangea-risk-group .b05-risk-row > span:last-child { grid-row:1; grid-column:3 }
  .pangea-risk-group .b05-risk-row > div:nth-child(3) { grid-column:2/4 }
}
@container pangea-panel (max-width:680px) {
  .pangea-companion[data-workflow] .pg-risk-heading + .b05-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); gap:18px 0 }
  .pangea-companion[data-workflow] .pg-risk-heading + .b05-metrics .b05-metric:nth-child(2) { border:0 }
  .pangea-companion[data-workflow] .pangea-risk-group { padding:14px }
}

.pangea-companion[data-workflow] .pangea-flow-graph {
  container:pg-graph / inline-size; scroll-margin-block:15px; min-width:0;
  &:not(:fullscreen) { padding:10px 12px 12px }
  &:popover-open {
    display:flex; flex-direction:column; position:fixed; inset:0; gap:0;
    height:100dvh; width:100vw; max-width:none; max-height:none; box-sizing:border-box;
    border:0; outline:0; border-radius:0; overflow:auto; overscroll-behavior:contain; margin:0;
    padding:clamp(12px,1.65vw,25px); background:#f6faff; color:#173c69;
    & > .pg-graph-title { display:flex; align-items:center; gap:10px; font-size:18px; margin-bottom:12px; flex:none }
    & > .pg-graph-title strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    & > .pg-graph-title svg { flex:none; color:#1168e3 }
    & > .pg-graph-title span { margin-inline-start:auto; font-size:12px; color:#496b93; white-space:nowrap }
    & > .pangea-graph-body { min-height:340px; flex:1 1 0; flex-wrap:nowrap !important; align-items:stretch !important }
    & .pangea-graph-canvas { height:auto !important; min-height:340px }
    & .pangea-graph-body aside { overflow:auto; max-height:calc(100vh - 200px) }
    & > :not(.pangea-graph-body) { flex-shrink:0 }
  }
  & > .pg-graph-tools {
    margin:0 0 10px; min-height:34px; gap:6px; flex-wrap:wrap;
    & select { min-width:106px; max-width:min(22cqw,235px); text-overflow:ellipsis }
  }
  & .pangea-graph-body { display:flex; gap:12px; min-width:0; align-items:stretch }
  & .pg-graph-readout {
    flex:0 0 clamp(230px,23cqw,285px); min-width:0; display:grid; align-content:start;
    gap:8px; max-height:clamp(388px,100vh - 211px,660px); overflow:auto; overscroll-behavior:contain;
    font-size:13px; line-height:1.65; scroll-margin-block:14px; border-radius:11px;
    & small { color:#4e698b; font-size:12px }
    & strong { color:#163e70; font-size:14px }
    & p { margin:5px 0 0; line-height:1.6 }
    & :is(aside,.pangea-diagram-caption) { margin:0; padding:11px 13px; border:1px solid #deebfb; overflow-wrap:anywhere }
    & .pangea-diagram-caption button { font-size:12px; white-space:normal; overflow-wrap:anywhere; min-height:28px; padding:4px 8px }
    & .pangea-diagram-caption button[aria-pressed=true] { color:#0a57b6; background:#dcecff; border-color:#5ba5f9 }
  }
  @container pg-graph (max-width:1020px) {
    & .pangea-graph-body { flex-direction:column }
    & .pg-graph-readout {
      grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)); flex:auto; max-height:clamp(125px,25vh,250px);
      & > :nth-child(3) { grid-column:1/-1 }
    }
    &:not(:fullscreen,:popover-open) .pangea-graph-canvas { flex:none !important }
    &:is(:fullscreen,:popover-open) .pg-graph-readout { flex:none }
    &:is(:fullscreen,:popover-open) .pangea-graph-body > .pangea-graph-canvas { min-height:240px; height:auto !important }
    & .pg-fit-path:disabled { display:none }
  }
  & .b04-canvas-actions { align-items:center; gap:7px; color:#3b5b7b }
  & .b04-canvas-actions :is(select,button) {
    font:510 12px/1.45 var(--pangea-font,system-ui); min-height:32px; padding:6px 9px; max-width:100%;
    border-radius:8px; border:1px solid #d7e5f4; background:#fff; color:#365474; white-space:nowrap;
  }
  & .b04-canvas-actions select { color:#175bb5; background:#eff6ff; border-color:#c9def9; min-width:108px; flex:0 1 auto }
  & .b04-canvas-actions :is(select,button):hover:not(:disabled) { background:#e4f2ff; color:#0064d4; border-color:#8fc5ff }
  & .b04-canvas-actions button:disabled { opacity:.68; color:#647796; cursor:not-allowed; background:#f9fbff }
  & .b04-canvas-controls {
    display:inline-flex; flex-wrap:wrap; align-items:center; font-size:12px; line-height:1.3;
    padding:2px; gap:2px; border-radius:10px; background:#f0f5fb; font-variant-numeric:tabular-nums
  }
  & .b04-canvas-controls button { background:transparent; min-height:28px; border-color:transparent; padding:4px 7px }
  & .b04-canvas-controls button:is(:first-child,:nth-child(3)) {
    display:grid; place-items:center; width:28px; background:white; color:#186ce4; box-shadow:0 1px 4px #37629116;
    padding:0; font-weight:540; font-size:17px;
  }
  & .b04-canvas-controls button[aria-pressed=true] { color:white; background:#0b66e5 }
  & .pg-graph-exports { margin-left:auto; display:flex; gap:5px; flex-wrap:wrap }
  & .pg-graph-exports button { color:#1b60ae; padding-inline:7px }
  & .pg-graph-tools .b04-canvas-controls button { min-height:28px; border-color:transparent }
  & .pg-graph-tools .b04-canvas-controls button:not(:first-child,:nth-child(3),[aria-pressed=true]) { background:transparent }
  & .pg-graph-tools .b04-canvas-controls button:hover:not(:disabled) { color:#0a5fd2; background:#e1efff }
  @container pg-graph (max-width:830px) {
    & .pg-graph-tools { gap:6px; font-size:12px }
    & .pg-graph-tools > select { max-width:18cqw }
    & .pg-graph-tools :is(select,button) { padding-inline:6px }
    & .pg-graph-tools .pg-graph-exports { gap:1px }
    & .pg-graph-tools .pg-graph-exports button { padding:5px; border-color:transparent }
  }
  & .pangea-diagram-caption { border-radius:10px; background:#eff7ff; padding:10px 14px; color:#365c84; overflow-wrap:anywhere }
  & .pangea-graph-body aside {
    border-color:#cfe3fa; border-radius:11px; line-height:1.65; background:#f8fbff;
    color:#2a496f; box-shadow:0 8px 19px #2c528b0d; overflow-wrap:anywhere; max-width:100%; box-sizing:border-box;
  }
  & .pangea-graph-canvas {
    border:1px solid #d8e7f8 !important; border-radius:14px !important;
    background:radial-gradient(circle,#adcbe994 1px,transparent 1.15px) 50% 50%/18px 18px,
      linear-gradient(#f3f9ff,#f9fcff) !important;
    box-shadow:inset 0 5px 10px #38588305; overflow:clip; isolation:isolate;
  }
  & .pangea-graph-canvas svg>g>rect { fill:transparent }
  & :is([data-node-id],[data-edge-id])[opacity]:not([opacity="1"]) {
    opacity:1;
    & :is([data-node-shape],[data-edge-label-box]) { fill:#f7fbff; stroke:#d0dff0; filter:none }
    & [data-edge-line] { stroke:#b6c9de }
    & text { fill:#506889 }
  }
  & [data-node-id] { --pg-node:#2378c8; outline:none }
  & [data-node-kind=entry] { --pg-node:#0673f4 }
  & [data-node-kind=branch] { --pg-node:#c97800 }
  & [data-node-kind=error] { --pg-node:#dc4954 }
  & [data-node-kind=exit] { --pg-node:#466a9f }
  & [data-node-kind=recovery] { --pg-node:#049875 }
  & [data-node-kind=propagation] { --pg-node:#0887a3 }
  & [data-node-id] [data-node-shape] {
    rx:15px; fill:white; stroke:color-mix(in srgb,var(--pg-node),white 60%);
    stroke-width:1.6; filter:drop-shadow(0 4px 6px #18498413)
  }
  & [data-node-id] [data-node-shape]+rect { opacity:0 }
  & [data-node-id] [data-node-shape]+rect+text {
    font-size:11px; font-weight:650; transform:translate(-7px,-1px); fill:color-mix(in srgb,var(--pg-node),#194477 18%);
  }
  & [data-node-id] text[text-anchor=middle] { font-size:14px; font-weight:550; letter-spacing:.01em; fill:#193a62 }
  & [data-node-id]:is(:hover,:focus-visible,[data-selected=true],[data-highlighted=true]) [data-node-shape] {
    fill:color-mix(in srgb,var(--pg-node),white 94%); stroke:var(--pg-node); stroke-width:2.7;
    filter:drop-shadow(0 4px 8px #2477df29);
  }
  & [data-node-id]:focus-visible [data-node-shape] { stroke-width:4 }
  & [data-edge-id] { outline:none }
  & [data-edge-id] [data-edge-line] { stroke-linejoin:round; stroke-linecap:round }
  & [data-edge-id] [data-edge-label-box] { rx:7px; stroke:#bfd6f1; fill:#fff }
  & [data-edge-label] text { font-size:12px; font-weight:530; fill:#35577e }
  & [data-edge-id]:is(:hover,:focus-visible,[data-focused=true]) [data-edge-line] { stroke:#0677ff; stroke-width:3 }
  & [data-edge-id]:is(:hover,:focus-visible,[data-highlighted=true]) [data-edge-label-box] { stroke:#2886fd; fill:#e8f4ff }
  & [data-edge-id]:is(:hover,:focus-visible,[data-highlighted=true]) [data-edge-label] text { fill:#085ebf; font-weight:600 }
}
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .pg-starting {
    animation:pg-settle .28s var(--pg-settle);
    &[data-active=true] .pg-starting-mark svg path:last-child { animation:pg-scan 1.6s ease-in-out infinite }
  }
  :root:not([data-pangea-motion=quiet]) .pangea-companion {
    & .b04-flow-directory .b04-flow-tab { transition:color .16s, background-color .18s, box-shadow .21s }
    & .b04-flow-directory .b04-flow-tab > strong { transition:translate .27s var(--pg-spring) }
    & .b04-flow-directory .b04-flow-tab[aria-selected=true] > strong { translate:2px 0 }
    & .b04-flow-workspace [role=tabpanel] { animation:pg-reader-in .21s var(--pg-settle) backwards }
    & button.pg-result-stat { transition:background-color .2s, box-shadow .23s, scale .19s var(--pg-spring) }
    & button.pg-result-stat small svg { transition:translate .25s var(--pg-spring) }
    & button.pg-result-stat:is(:hover,:focus-visible) small svg { translate:3px -1px }
    & button.pg-result-stat:active { scale:.978 }
    & :is(.pangea-stop-progress,.page-actions button[aria-busy=true]) svg[data-pangea-icon=LoaderCircle] { animation:pg-work-pending .9s linear infinite }
    & .pangea-stop-progress summary>span svg { transition:rotate .2s ease-out }
    & .pangea-info-overlay { animation:pg-reading-veil .2s ease-out }
    & .pangea-info-overlay .pangea-info-drawer { animation:pg-reading-slide .35s cubic-bezier(.17,.84,.21,1) }
    & .pangea-flow-graph:popover-open { animation:pg-reader-in .24s var(--pg-settle) backwards }
    & .pangea-graph-canvas[data-camera=step] > svg > g {
      transform-box:view-box; transform-origin:0 0; transition:transform .255s var(--pg-settle)
    }
    & .pangea-flow-graph .pg-graph-readout { animation:pg-reader-in .2s var(--pg-settle) backwards }
    & .pangea-flow-graph :is([data-node-id],[data-edge-id]) { transition:opacity .2s ease-out }
    & .pangea-flow-graph :is([data-node-shape],[data-edge-label-box],[data-edge-line]) {
      transition:fill .16s,stroke .18s,stroke-width .17s,filter .22s;
    }
    & .pangea-flow-graph .nodes > g:nth-child(-n+12) > [data-node-shape] { animation:pg-node-light .35s ease-out }
    & .pangea-flow-graph .nodes > g:nth-child(n+2):nth-child(-n+6) > [data-node-shape] { animation-delay:45ms }
    & .pangea-flow-graph .nodes > g:nth-child(n+7):nth-child(-n+12) > [data-node-shape] { animation-delay:85ms }
    & .b05-risk-row > span:last-child svg { transition:translate .22s cubic-bezier(.2,.75,.3,1) }
    & .b05-risk-row:hover > span:last-child svg { translate:1px -1px }
    & :is(.b05-case-table td,.b05-risk-row h3,.b05-risk-row strong,.pangea-finding-heading h4) {
      transition:background-color .16s ease-out,color .16s ease-out;
    }
    & .pg-risk-heading + .b05-metrics .b05-metric small::before { animation:pg-node-light .36s ease-out }
  }
  @keyframes pg-work-pending { to { rotate:1turn } }
  @keyframes pg-node-light { from { opacity:.45 } }
  @keyframes pg-reading-veil { from { background-color:transparent } }
  @keyframes pg-reader-in { from { opacity:.5; translate:0 4px } }
  @keyframes pg-reading-slide { from { opacity:.4; transform:translateX(40px) } to { opacity:1; transform:translateX(0) } }
}
/* Report reader. The side column follows the document, then becomes
   an in-flow file list and a compact chapter strip when space is tight. */
.pangea-companion[data-workflow] .b03-report-layout {
  container:pg-report / inline-size; display:flex; flex-wrap:wrap; align-items:flex-start;
  gap:16px; min-width:0; width:100%; color:#223f67;
  & .b03-report-document { flex:1 1 0; min-width:0; padding:clamp(17px,2.1cqw,26px);
    background:#fff; border:1px solid #dce8f7; border-radius:16px; overflow-wrap:anywhere;
    box-shadow:var(--pangea-card-shadow) }
  & .b03-report-document > section { scroll-margin-top:20px; border-top:1px solid #e5edf8; padding:20px 0 18px }
  & .b03-report-document > section:last-child { padding-bottom:0 }
  & .b03-report-document > section > h3 { display:flex; gap:10px; align-items:center; font-size:16px; color:#173256;
    font-weight:630; margin:0 0 12px; width:fit-content; border-radius:6px; scroll-margin-top:20px }
  & .b03-report-document > section > h3 > span { color:#1264d2; font:620 12px/25px var(--pangea-font);
    font-variant-numeric:tabular-nums; background:#eaf3ff; padding:0 7px; border-radius:7px }
  & .b03-report-document > section > h3:focus-visible { outline:2px solid #74adfc; outline-offset:4px }
  & .b03-report-document > .b03-report-divider { display:none }
  & .b03-report-document p { line-height:1.75; margin:6px 0; font-size:14px; color:#415c7f }
  & .b03-report-head {
    position:relative; isolation:isolate; padding:17px 19px; margin:0; align-items:flex-start; gap:12px;
    border-radius:12px; border:1px solid #deecff;
    background:linear-gradient(112deg,#f4f9ff,#e6f2ff 63%,#def6fc);
    &::after { content:""; z-index:-1; position:absolute; inset:0 0 0 55%; border-radius:inherit; pointer-events:none;
      mask-image:linear-gradient(92deg,transparent,#fff); background:radial-gradient(#3094e244 1px, transparent 1.1px) center/13px 13px }
    & > div { min-width:0 }
    & .pg-report-kicker { display:flex; width:fit-content; align-items:center; gap:6px; margin-bottom:8px;
      font:560 13px/1.4 var(--pangea-font); color:#0a5bca }
    & .pg-report-kicker svg { width:16px; height:16px }
    & h2 { color:#15345c; font-size:clamp(19px,2.1cqw,24px); line-height:1.45; font-weight:650; margin:0 }
    & p { font-size:13px; color:#425f83; line-height:1.6; margin:6px 0 0 }
    & .b03-report-status { background:#e3f9f1; color:#076c58; border:1px solid #bae9dd; flex:none;
      font-size:12px; padding:4px 8px; border-radius:7px }
    & .b03-report-status.partial { background:#fff3da; color:#8d5008; border-color:#f5debb }
  }
  & .b03-report-stats { margin:18px 0; gap:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)) }
  & .b03-report-stats > div { padding-inline:clamp(8px,1.8cqw,21px) }
  & .b03-report-stats > div:first-child { padding-left:4px }
  & .b03-report-stats > div:last-child { padding-right:4px }
  & .b03-report-stats .pg-result-stat { align-items:center }
  & .b03-report-stats .pg-result-stat > strong { line-height:1.35; font-size:22px }
  & .b03-report-stats .pg-result-stat > strong[data-text=true] { font-size:14px }
  & .b03-report-findings { list-style:none; display:grid; gap:7px; padding:0; margin:0 }
  & .b03-report-findings li { margin:0; padding:0; min-width:0 }
  & .b03-report-findings .pangea-text-preview { padding:5px 12px; border-left:3px solid #e1edfc; border-radius:4px;
    background:#f8faff }
  & button.pg-report-risk {
    width:100%; display:grid; grid-template-columns:auto 1fr auto; align-items:center;
    gap:4px 9px; text-align:left; min-width:0; background:white; border:1px solid #deebf9;
    font:inherit; border-radius:10px; padding:11px 13px; color:#24466d; white-space:normal;
    & > span { color:#9b5108; background:#fff3e1; max-width:10em; font-size:12px; font-weight:550;
      border-radius:6px; padding:2px 6px; line-height:1.45; font-variant-numeric:tabular-nums; overflow-wrap:anywhere }
    & > svg { width:15px; height:15px; color:#2878e2 }
    & > strong { font-size:14px; font-weight:600; margin:0; line-height:1.55; color:inherit; overflow-wrap:anywhere }
    & > small { grid-column:2/-1; font-size:13px; line-height:1.6; text-wrap:pretty;
      color:#51698a; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical }
    &:is(:hover,:focus-visible) { background:#f4f9ff; border-color:#a6cbfd; color:#0d5ec5 }
  }
  & .pg-report-more { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:10px; font-size:13px }
  & .b03-report-document ul[aria-label] {
    list-style:none; padding:0; display:flex; flex-wrap:wrap; gap:5px; margin:12px 0;
    & > li { background:#f1f6fe; border-radius:7px; padding:6px 9px; line-height:1.5; color:#294d78;
      font-size:13px; margin:0; font-variant-numeric:tabular-nums }
  }
  & .b03-report-nav {
    flex:0 0 clamp(248px,28cqw,310px); min-width:0; position:sticky; top:10px; align-content:start;
    gap:13px; max-height:calc(100vh - 85px); overflow:auto; overscroll-behavior:auto; scrollbar-width:thin;
    scrollbar-color:#b0cded transparent; border-radius:15px;
    & .b03-overview-card { padding:17px; min-width:0; line-height:1.6; border-radius:14px; border:1px solid #dce8f7 }
    & .b03-overview-card > h3 { font-size:16px; margin:0 0 12px; padding-bottom:10px; border-color:#e4edf9; color:#19365d }
    & .b03-task-subtitle { color:#506987; font-size:12px; line-height:1.65; margin-top:5px }
    & input[type=checkbox] { flex:none; margin:0 2px 0 0; width:16px; height:16px; accent-color:#0969ef }
    & .b03-report-file { padding:11px 0; border-color:#e3ecf8; color:#26466d }
    & .b03-report-file > svg { color:#327be0; width:18px; height:18px }
    & .b03-report-file > button { color:#095fce; padding:6px 9px; border-radius:8px; line-height:1.5 }
    & .b03-report-file > button:hover { background:#eaf4ff }
    & .pg-report-exports { display:grid; gap:7px; margin:12px 0; grid-template-columns:minmax(0,1fr) }
    & .pg-download { min-width:0 }
    & .pg-download p {
      display:flex; align-items:flex-start; gap:6px; margin:5px 0 0; padding:6px;
      font-size:12px; line-height:1.55; overflow-wrap:anywhere; background:#ecfaf6; border-radius:8px; color:#08685e;
      &[role=alert] { background:#fff2ed; color:#a03928 }
      & svg { flex:none; width:15px; height:15px; margin-top:2px }
    }
    & button.pg-report-save {
      display:flex; align-items:center; gap:7px; box-shadow:none; color:#115cb6;
      background:#f4f9ff; border:1px solid #d8e9fe; min-height:38px; padding:7px 9px;
      border-radius:9px; white-space:normal; font:550 13px/1.45 var(--pangea-font);
      & svg { width:16px; height:16px; flex:none }
      &:hover:enabled { color:#084fa7; border-color:#91bffb; background:#ebf5ff }
      &:disabled { color:#395a7c; background:#eef4fa; opacity:1 }
    }
    & .pg-chapter-items {
      isolation:isolate; display:grid; position:relative;
      &::before { content:""; position:absolute; inset:0 0 auto; border-radius:9px; background:#eaf4ff; height:36px;
        z-index:-1; transform:translateY(calc(100% * var(--pg-chapter))) }
    }
    & button.b03-report-outline-link {
      display:flex; align-items:center; gap:10px; height:36px; background:transparent; border:none;
      font:500 14px/1.35 var(--pangea-font); padding:4px 10px; margin:0; border-radius:9px; color:#455f80;
      & span { color:#577193; font-variant-numeric:tabular-nums; font-size:12px; line-height:1.3 }
      & svg { width:14px; height:14px; margin-left:auto; opacity:0 }
      &[aria-current], &:hover { color:#055dc9 }
      &:hover:not([aria-current]) { background:#f4f8fe }
      &[aria-current] span { color:inherit }
      &[aria-current] svg { opacity:1 }
    }
  }
}
@container pg-report (max-width:840px) {
  .pangea-companion[data-workflow] .b03-report-layout .b03-report-stats .pg-result-stat {
    grid-template-columns:minmax(0,1fr); gap:3px;
    & > strong { text-align:left; padding-inline-start:2px }
  }
}
@container pg-report (max-width:722px) {
  .pangea-companion[data-workflow] .b03-report-layout {
    & .b03-report-document { flex-basis:100%; padding:14px }
    & .b03-report-document > section { scroll-margin-top:72px }
    & .b03-report-nav { display:contents }
    & .b03-report-nav > * { flex:1 1 100% }
    & .b03-report-nav .pg-chapters {
      order:-1; z-index:4; position:sticky; top:0; padding:5px; background:white; box-shadow:0 4px 10px #2557990d;
      & > h3 { display:none }
      & .pg-chapter-items { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)) }
      & .pg-chapter-items::before { transform:translateX(calc(100% * var(--pg-chapter))); width:25% }
      & .b03-report-outline-link { font-size:13px; white-space:nowrap; gap:6px; justify-content:center; padding:3px }
      & .b03-report-outline-link svg { display:none }
    }
  }
}
@container pg-report (max-width:485px) {
  .pangea-companion[data-workflow] .b03-report-layout {
    & .b03-report-nav .pg-chapters .b03-report-outline-link span, & .b03-report-stats span svg { display:none }
    & .b03-report-head { flex-wrap:wrap; padding:13px }
    & button.pg-report-risk small { grid-column:1/-1 }
  }
}
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .b03-report-layout {
    & .pg-chapter-items::before { transition:transform .35s var(--pg-settle) }
    & .b03-report-outline-link svg { transition:opacity .18s }
    & .pg-report-risk svg { transition:translate .28s var(--pg-spring) }
    & .pg-report-risk:hover svg { translate:2px -2px }
    & .pg-report-save[aria-busy=true] svg { animation:pg-work-pending 1s linear infinite }
  }
}
`
