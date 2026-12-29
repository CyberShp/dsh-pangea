// Shared composition for task creation, monitoring and result reading.
export const workflowLayoutCss = `
.pangea-companion {
 --workflow-accent:var(--pangea-blue,#0079f8);
 --workflow-link:var(--pangea-link,#075fd4);
 --workflow-hover:#eef5ff;
 --workflow-line:var(--pangea-hairline,#e3e5ea);
 --workflow-muted:var(--pangea-muted,#53617b);
 --workflow-canvas:var(--pangea-canvas,#f3f4f7);
 --workflow-surface:var(--pangea-surface,#fff);
 --workflow-field:#f1f2f6;
 --workflow-shadow:var(--pangea-card-shadow,0 1px 3px #19243b09);
 --workflow-gap:clamp(13px,1.85vh,20px);
 --workflow-inset:clamp(16px,2.1vh,22px) clamp(17px,2.2cqw,26px);
 --workflow-outer:clamp(17px,2.65vh,30px) clamp(16px,3cqw,42px) 32px;
}
.pangea-companion .pangea-task-header { margin-bottom:16px; }
.pangea-companion .pangea-task-header .pangea-page-header { margin-bottom:4px; }
.pangea-companion .pangea-task-header h1 { display:block; -webkit-line-clamp:unset; overflow:visible; }
.pangea-companion .pangea-task-context { margin:0 0 0 48px; font-size:12px; line-height:1.5; color:var(--workflow-muted); }
.pangea-companion :is(.pangea-task-info-name,.pangea-task-request) { margin-top:22px; }
.pangea-companion :is(.pangea-task-info-name,.pangea-task-request) h3 { margin:0 0 8px; font-size:12px; font-weight:500; color:var(--workflow-muted); }
.pangea-companion .pangea-task-info-name p { margin:0; font-size:17px; font-weight:600; }
.pangea-companion .pangea-task-request p { margin:0; font-size:14px; line-height:1.8; white-space:pre-wrap; overflow-wrap:anywhere; }
.pangea-companion .pangea-task-request { padding-bottom:22px; border-bottom:1px solid var(--workflow-line); }
.pangea-companion .pangea-create-request { margin:16px 0; padding:12px 0; border-bottom:1px solid var(--workflow-line); }
.pangea-companion :is(button,input,select,textarea):focus-visible { outline:2px solid var(--workflow-accent); outline-offset:2px; }
.pangea-companion :is(.b03-task-metrics,.b06-metrics,.b05-metrics) { margin:0 0 16px; border:1px solid var(--workflow-line); border-radius:16px; background:var(--workflow-surface); padding:14px 16px; gap:16px; }
.pangea-companion :is(.b03-task-stat,.b05-metric) { display:grid; grid-template-columns:auto 1fr; align-items:baseline; gap:3px 12px; padding:0 16px 0 0; min-width:0; }
.pangea-companion :is(.b03-task-stat,.b05-metric) strong { font-size:22px; font-weight:650; margin:0; }
.pangea-companion .b05-metric small { order:1; font-size:13px; color:var(--workflow-muted); }
.pangea-companion .b05-metric strong { order:0; }
.pangea-companion .b05-metric>span { order:2; grid-column:1/-1; font-size:12px; color:var(--workflow-muted); }
.pangea-companion .b03-task-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); }
.pangea-companion :is(.b03-task-action-primary,.b03-task-action.primary) { background:var(--workflow-accent); border-color:var(--workflow-accent); color:#fff; }
.pangea-companion .b03-task-stat { display:flex; flex-direction:row-reverse; justify-content:flex-end; flex:1; }
.pangea-companion .b03-task-controls { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:0; padding:0 0 16px; }
.pangea-companion .b03-task-search { flex:1 1 200px; min-width:0; max-width:310px; margin:0; }
.pangea-companion .b03-task-control-row { flex:2 1 505px; flex-wrap:wrap; gap:12px; margin:0; }
.pangea-companion .b03-task-panel { border-radius:16px; }
.pangea-companion .b03-task-table td { padding-top:14px; padding-bottom:14px; }
.pangea-companion .b03-task-first-use,.pangea-companion .b03-task-filter-empty { min-height:260px; padding:40px 24px; }
.pangea-companion .b06-head-actions { margin-top:0; }
.pangea-companion .b06-metrics { gap:0; grid-template-columns:repeat(5,minmax(0,1fr)); }
.pangea-companion .b06-verification { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:12px; width:100%; align-items:center; text-align:left; color:inherit; background:none; font:inherit; padding:12px 0; border:0; border-top:1px solid var(--workflow-line); cursor:pointer; }
.pangea-companion .b06-verification:hover:not(:disabled) { background:var(--workflow-hover,#f7f8fa); }
.pangea-companion .b06-verification:disabled { cursor:default; opacity:.68; }
.pangea-companion .b06-verification-info { display:grid; gap:4px; min-width:0; }
.pangea-companion .b06-verification-info > * { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.pangea-companion .b06-verification-info small { color:var(--workflow-muted); }
.pangea-companion .b06-queue-warning { color:#8c4d10; }
.pangea-companion .b06-queue-pages { display:flex; gap:12px; align-items:center; justify-content:flex-end; }
@container pangea-panel (max-width:960px) {
 .pangea-companion .b06-metrics .b06-metric { padding:0 8px; gap:6px; }
 .pangea-companion .b06-metrics .b06-icon { display:none; }
}
@container pangea-panel (max-width:520px) {
 .pangea-companion .b06-verification { grid-template-columns:minmax(0,1fr) auto; }
 .pangea-companion .b06-verification-info { grid-area:2 / 1 / 3 / 3; }
 .pangea-companion .b06-verification .b06-badge { justify-self:start; }
}
.pangea-companion .b06-metric { min-height:56px; padding:0 16px; gap:12px; border:0; border-right:1px solid var(--workflow-line); box-shadow:none; border-radius:0; }
.pangea-companion .b06-metric:last-child { border:0; }
.pangea-companion .b06-metric strong { font-size:24px; }
.pangea-companion .b06-metric .b06-icon { width:32px; height:32px; flex-basis:32px; }
.pangea-companion .b06-home-grid { grid-template-columns:minmax(0,1.7fr) minmax(260px,1fr); gap:20px; }
.pangea-companion .b06-panel { padding:18px; }
.pangea-companion .b06-section-head { margin-bottom:12px; }
.pangea-companion .b06-attention { padding:12px 0; border:0; background:transparent; }
.pangea-companion .b06-attention + .b06-attention { margin-top:0; border-top:1px solid var(--workflow-line); }
.pangea-companion .b06-attention h3 { font-size:15px; line-height:1.55; margin:10px 0 6px; }
.pangea-companion .b06-attention-foot { margin-top:12px; gap:16px; }
.pangea-companion .b06-attention-foot .b06-meta { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pangea-companion .b06-attention-foot button { flex-shrink:0; }
.pangea-companion :is(.b06-report,.b06-running) { min-width:0; padding:14px 0; gap:12px; }
.pangea-companion :is(.b06-report,.b06-running)>:nth-child(2) { min-width:0; }
.pangea-companion :is(.b06-report,.b06-running) strong { line-height:1.55; font-weight:600; }
.pangea-companion .b06-report .b06-meta { display:block; margin-top:6px; }
.pangea-companion :is(.pangea-preview-title,.b06-attention h3,.b06-report strong,.b06-running strong,.b03-run-record-summary-title) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; }
.pangea-companion :is(.b06-attention>p,.b06-running p) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.pangea-companion .b03-task-repository small { margin-top:4px; color:var(--workflow-muted); }
.pangea-companion .b03-unlinked-row .b03-task-subtitle { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pangea-companion .pangea-text-preview { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px 16px; align-items:end; min-width:0; }
.pangea-companion .pangea-preview-copy { margin:0; font-size:13px; line-height:1.65; color:var(--workflow-muted); display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; overflow-wrap:anywhere; }
.pangea-companion .pangea-preview-open { white-space:nowrap; font-size:12px; min-height:28px; }
.pangea-companion .pangea-full-text { white-space:pre-wrap; overflow-wrap:anywhere; font-size:14px; line-height:1.8; max-width:900px; }
.pangea-companion .pangea-finding-list { list-style:none; padding:0; margin:0; }
.pangea-companion .pangea-finding-row { padding:16px 0; border-top:1px solid var(--workflow-line); }
.pangea-companion .pangea-finding-row:first-child { border-top:0; padding-top:4px; }
.pangea-companion .pangea-finding-heading { display:flex; gap:16px; justify-content:space-between; align-items:flex-start; margin-bottom:8px; }
.pangea-companion .pangea-finding-heading h4 { margin:0; min-width:0; font-size:14px; line-height:1.55; font-weight:600; }
.pangea-companion .pangea-finding-heading>span { flex-shrink:0; white-space:nowrap; }
.pangea-companion .pangea-finding-row .pangea-preview-copy { -webkit-line-clamp:2; }
.pangea-companion .pangea-finding-actions { display:flex; flex-wrap:wrap; gap:16px; padding-top:16px; }
.pangea-companion .pangea-basis-original pre { white-space:pre-wrap; overflow-wrap:anywhere; }
.pangea-companion .b06-shortcuts { gap:12px; }
.pangea-companion .pangea-create-workspace .create-subhead { margin:16px 0 10px; }
.pangea-companion .pangea-create-workspace .create-copy { line-height:1.65; margin:8px 0 16px; color:var(--workflow-muted); }
.pangea-companion .pangea-create-workspace .create-review-row { padding:14px 0; }
.pangea-companion .pangea-run-workspace .run-context-actions { margin:0; flex-wrap:wrap; }
.pangea-companion .pangea-run-workspace .hero-band { padding:var(--workflow-inset); margin-bottom:var(--workflow-gap); gap:20px; }
.pangea-companion .pangea-run-workspace .hero-band h2 { font-size:19px; }
.pangea-companion .pangea-run-workspace .hero-band .metrics { gap:20px; flex-shrink:0; }
.pangea-companion .pangea-run-workspace .hero-band .stat strong { font-size:21px; }
.pangea-companion .pangea-run-workspace .run-execution-details { padding:12px 20px; margin-bottom:var(--workflow-gap); }
.pangea-companion .pangea-run-workspace .run-layout { gap:16px; grid-template-columns:minmax(0,1fr) 250px; }
.pangea-companion .pangea-run-workspace .run-stages .stage { padding:10px 12px; min-width:130px; }
.pangea-companion .pangea-run-workspace .run-stage-heading { padding:16px; gap:12px; }
.pangea-companion .pangea-run-workspace .run-focus .activity { padding:16px; }
.pangea-companion .pangea-run-workspace .run-aside { padding:16px; border:1px solid var(--workflow-line); border-radius:8px; background:#fff; }
.pangea-companion :is(.run-output-heading strong,.run-stage-heading h2,.b03-report-head h2) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; }
.pangea-companion .run-output-heading { min-width:0; }
.pangea-companion .run-output-verdict { font-size:12px; font-weight:500; line-height:1.6; color:#926316; }
.pangea-companion .pangea-result-status h2 { font-size:20px; }
.pangea-companion .b03-overview-hero { margin:0; padding:0; border-bottom:0; }
.pangea-companion .b03-overview-layout { gap:var(--workflow-gap); grid-template-columns:minmax(0,1fr) clamp(260px,24cqw,340px); }
.pangea-companion :is(.b03-overview-card,.b03-run-record-card) { padding:18px; }
.pangea-companion .b03-overview-card h3 { font-size:16px; }
.pangea-companion :is(.b03-overview-kv dd,.pangea-case-review-list button span,.pangea-bottom-drawer>header p) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; }
.pangea-companion .pangea-bottom-drawer>header>div { min-width:0; }
.pangea-companion .pangea-bottom-drawer>header>button { flex-shrink:0; }
.pangea-companion .b05-section-head { margin-bottom:14px; gap:12px; }
.pangea-companion .b05-section-head h2 { font-size:19px; line-height:1.4; }
.pangea-companion .b05-section-head p { font-size:13px; line-height:1.55; }
.pangea-companion .b05-card { padding:18px; margin-bottom:16px; }
.pangea-companion .b05-toolbar { display:flex; align-items:center; gap:12px; margin:10px 0; }
.pangea-companion .b05-toolbar input { flex:1; max-width:480px; min-width:180px; }
.pangea-companion .pangea-case-filters { gap:10px 16px; padding:10px 0 0; margin:0; }
.pangea-companion .pangea-case-filters label { gap:6px; font-size:13px; }
.pangea-companion .b05-case-table td { padding:12px 14px; }
.pangea-companion .pangea-detail-head.b05-section-head { margin:16px 0 12px; }
.pangea-companion .b05-case-layout { gap:16px; grid-template-columns:minmax(0,1fr) 240px; }
.pangea-companion .b05-bullet > span:last-child { min-width:0; overflow-wrap:anywhere; }
.pangea-companion .b05-detail-grid,.pangea-companion .b05-detail-bottom { gap:16px; }
.pangea-companion .pangea-case-review-actions { padding:12px 18px; margin-bottom:var(--workflow-gap); }
.pangea-companion .b04-workspace,.pangea-companion .b04-flow-layout { gap:16px; }
.pangea-companion .b04-modebar { margin-bottom:14px; gap:12px; }
.pangea-companion .pangea-flow-reader { padding:16px; }
.pangea-companion .pangea-bottom-layer[aria-hidden="true"] { visibility:hidden; }
.pangea-companion .pangea-bottom-drawer { max-height:78vh; }
.pangea-companion .pangea-bottom-drawer>header { padding:16px 24px; }
.pangea-companion .pangea-bottom-content { padding:16px 24px 24px; }
.pangea-companion .pangea-case-code-links { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.pangea-case-code-links h4 { grid-column:1/-1; margin:8px 0; }
.pangea-companion .pangea-case-code-links button { display:flex; flex-direction:column; align-items:flex-start; text-align:left; gap:4px; padding:10px 12px; border:1px solid var(--workflow-line); border-radius:6px; background:#fff; }
.pangea-case-code-links button strong { font-size:13px; font-weight:500; overflow-wrap:anywhere; }
.pangea-case-code-links button small { font-size:12px; color:var(--workflow-muted); overflow-wrap:anywhere; }
.pangea-basis-original { margin:16px 0; padding:12px 0; border-top:1px solid var(--workflow-line); }
.pangea-basis-original summary { cursor:pointer; font-weight:600; font-size:14px; }
.pangea-companion .b05-source-drawer { width:min(1080px,94vw); display:flex; flex-direction:column; padding:0; overflow:hidden; }
.pangea-companion .b05-source-drawer>header { flex:none; padding:16px 20px; }
.pangea-companion .b05-source-drawer h2 { margin:2px 0; font-size:18px; }
.pangea-companion .b05-source-drawer>footer { flex:none; margin:0; padding:12px 20px; gap:12px; flex-wrap:wrap; }
.pangea-source-workspace { min-height:0; flex:1; display:grid; grid-template-columns:minmax(0,1fr); overflow:hidden; }
.pangea-source-workspace.with-index { grid-template-columns:260px minmax(0,1fr); }
.pangea-companion .pangea-evidence-options { overflow:auto; padding:12px; margin:0; border-right:1px solid var(--workflow-line); gap:6px; background:#f8f9fa; }
.pangea-companion .pangea-evidence-options button { display:flex; flex-direction:column; align-items:flex-start; text-align:left; gap:6px; padding:10px; flex:none; }
.pangea-evidence-options strong { font-size:13px; line-height:1.55; font-weight:500; overflow-wrap:anywhere; }
.pangea-evidence-options small { color:var(--workflow-muted); font-size:11px; overflow-wrap:anywhere; }
.pangea-source-reading { overflow:auto; min-width:0; padding:0 20px 20px; }
.pangea-companion .b05-source-meta { padding:12px 0; }
.pangea-companion .b05-source-context { margin:12px 0; padding:12px; font-size:13px; }
.pangea-companion .b05-source-code { font-size:12px; line-height:1.85; }
.pangea-case-workspace .b05-section-head { align-items:center; margin:0 0 16px; }
.pangea-case-workspace .b05-selected-bar { position:sticky; bottom:0; z-index:2; }
.pangea-selected-verification { scroll-margin-top:16px; }
.pangea-selected-verification:focus-visible { outline:2px solid #1264db; outline-offset:3px; }
@media (max-height:520px), (max-width:620px) {
  .pangea-case-workspace .b05-selected-bar { position:static; }
}
.pangea-companion :is(h1,h2)[tabindex="-1"]:focus { outline:none!important; }
.pangea-case-workspace .b05-section-head h2 { font-size:20px; font-weight:600; }
.pangea-case-workspace .b05-section-head p { margin:6px 0 0; color:#68727c; }
.pangea-case-tools { position:relative; padding:14px 16px; border:1px solid var(--workflow-line); border-bottom:0; border-radius:16px 16px 0 0; background:#fff; }
.pangea-case-search-row { display:flex; align-items:center; gap:16px; padding-right:96px; }
.pangea-case-search-row input { width:min(480px,65%); min-width:180px; height:36px; padding:8px 12px; border:1px solid #d7dce0; border-radius:6px; background:#fff; font-size:13px; }
.pangea-case-search-row>span { margin-left:auto; white-space:nowrap; }
.pangea-case-filter-panel>summary { position:absolute; top:14px; right:16px; display:flex; align-items:center; gap:7px; min-height:36px; padding:0 10px; border:1px solid #d7dce0; border-radius:6px; list-style:none; cursor:pointer; font-size:13px; }
.pangea-case-filter-panel>summary::-webkit-details-marker { display:none; }
.pangea-case-filter-panel>summary svg { width:14px; height:14px; }
.pangea-case-filter-panel[open]>summary { color:var(--workflow-accent); background:var(--workflow-hover); border-color:#acd2ff; }
.pangea-case-workspace .pangea-case-filters { margin:14px 0 0; padding:14px 0 0; border-top:1px solid var(--workflow-line); gap:12px 20px; }
.pangea-case-workspace .pangea-case-filters select { max-width:260px; min-height:34px; font-size:13px; }
.pangea-case-workspace .b05-table-scroll { border:1px solid var(--workflow-line); border-radius:0 0 16px 16px; background:#fff; }
.pangea-case-workspace .b05-case-table { border:0; border-radius:0; table-layout:fixed; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(1) { width:44px; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(2) { width:106px; }
.pangea-injection-task-card { display:block; width:100%; padding:16px 18px; text-align:left; border:0; border-radius:10px; background:var(--workflow-surface); cursor:pointer; transition:background .13s ease; }
.pangea-injection-task-card:hover:not(:disabled) { background:var(--workflow-hover); }
.pangea-injection-task-card:disabled { opacity:.6; cursor:not-allowed; background:#f8f9fa; }
.pangea-review-pill { display:inline-flex; align-items:center; gap:4px; padding:1px 7px; border-radius:999px; font-size:11px; font-weight:500; line-height:1.5; white-space:nowrap; background:#eef1f5; color:#5e6773; }
.pangea-review-pill[data-status="adopted"] { background:#eaf5ee; color:#20765a; font-weight:600; }
.pangea-review-pill[data-status="excluded"] { background:#f3f4f6; color:#6b7280; }
.pangea-review-pill[data-status="danger"] { background:#fbefef; color:#9c2330; font-weight:600; }
.pangea-review-pill[data-status="warn"] { background:#fbf4e6; color:#8c5a12; font-weight:600; }
.pangea-review-pill[data-status="info"] { background:#edf3f8; color:#365a7d; }
.pangea-companion .b05-risk-meta>.pangea-review-pill[data-status="adopted"] { background:#eaf5ee; color:#20765a; font-weight:600; }
.pangea-companion .b05-risk-meta>.pangea-review-pill[data-status="danger"] { background:#fbefef; color:#9c2330; font-weight:600; }
.pangea-companion .b05-risk-meta>.pangea-review-pill[data-status="warn"] { background:#fbf4e6; color:#8c5a12; font-weight:600; }
.pangea-case-review-list button .pangea-review-item-top { display:flex; align-items:center; justify-content:space-between; gap:8px; font-family:Consolas,monospace; font-size:12px; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(4) { width:100px; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(5) { width:100px; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(6) { width:180px; }
.pangea-case-workspace .b05-case-table :is(th,td):nth-child(7) { width:72px; }
.pangea-case-workspace .b05-case-table th { background:#f8f9fa; color:#5e6872; font-size:12px; font-weight:500; }
.pangea-case-workspace .b05-case-table td { padding:16px 14px; }
.pangea-case-workspace .b05-case-table td:nth-child(3)>button { font-size:14px; font-weight:500; color:#252b32; line-height:1.5; text-align:left; }
.pangea-case-workspace .b05-case-table td:nth-child(3)>small { margin-top:5px; color:#6d7780; font-size:12px; line-height:1.55; }
.pangea-case-workspace .b05-case-table td:nth-child(3)>:is(button,small) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; }
.pangea-case-workspace .b05-case-table tr:hover td { background:#f8fbff; }
.pangea-case-preparation { max-width:220px; color:#656b72; font-size:12px; line-height:1.6; overflow-wrap:anywhere; }
.pangea-case-preparation-note { margin-top:16px; padding:12px 14px; border-left:2px solid #c49b56; background:#fcfaf5; }
.pangea-case-preparation-note h4 { margin:0 0 6px; font-size:13px; font-weight:500; }
.pangea-case-preparation-note p { margin:0; font-size:13px; line-height:1.6; }
.pangea-case-preparation-source { margin-top:14px; font-size:12px; color:#68727c; }
.pangea-case-beats-strip { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:0; padding:10px 0; border:1px solid var(--workflow-line); border-radius:16px; background:var(--workflow-surface); }
.pangea-case-beat-pill { display:flex; align-items:center; gap:9px; padding:5px 12px; border:0; border-inline-start:1px solid var(--workflow-line); min-width:0; }
.pangea-case-beat-pill>em { font-style:normal; font-family:Consolas,monospace; font-size:11px; font-weight:650; padding:2px 6px; border-radius:5px; background:#f2f4f7; color:#475467; flex-shrink:0; }
.pangea-case-beat-pill>div { min-width:0; display:flex; flex-direction:column; line-height:1.35; }
.pangea-case-beat-pill strong { font-size:13px; font-weight:600; color:#1f2937; }
.pangea-case-beat-pill small { font-size:11px; color:var(--workflow-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.pangea-case-beat-head { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:12px; }
.pangea-case-beat-head-main { display:flex; align-items:center; gap:9px; min-width:0; }
.pangea-case-beat-head-main h3 { margin:0!important; font-size:16px; font-weight:600; }
.pangea-case-beat-num { font-family:Consolas,monospace; font-size:11px; font-weight:700; padding:2px 7px; border-radius:5px; background:#f1f3f5; color:#495057; }
.pangea-case-beat-card.is-steps .pangea-case-beat-num { background:var(--workflow-hover); color:var(--workflow-link); }
.pangea-case-beat-card.is-cleanup .pangea-case-beat-num { background:#eaf5ee; color:#20765a; }
.pangea-case-entry-chip { font-size:12px; color:#475467; background:#f8f9fa; border:1px solid #e5e7eb; border-radius:6px; padding:3px 9px; max-width:100%; overflow-wrap:anywhere; }
.pangea-companion .b05-step-table th:first-child,.pangea-companion .b05-step-table td:first-child { width:56px; text-align:center; vertical-align:top; }
.pangea-companion .b05-step-table td { vertical-align:top; line-height:1.7; font-size:13.5px; white-space:pre-wrap; overflow-wrap:anywhere; }
.pangea-step-expected-cell { background:#fafcfb; border-left:2px solid #d5e6dc; }
.pangea-step-beat-tag { display:inline-block; margin:0 6px 2px 0; padding:1px 7px; border-radius:4px; background:#edf2f7; color:#334155; font-size:12px; font-weight:600; line-height:1.5; }
.pangea-case-whitebox-fold { padding:0!important; overflow:hidden; }
.pangea-case-whitebox-fold>summary { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 18px; cursor:pointer; list-style:none; font-size:14px; font-weight:600; color:#344054; }
.pangea-case-whitebox-fold>summary::-webkit-details-marker { display:none; }
.pangea-case-whitebox-fold[open]>summary { border-bottom:1px solid var(--workflow-line); background:#f4f6f8; }
.pangea-case-whitebox-body { padding:16px 18px; display:grid; gap:14px; }
.pangea-case-whitebox-body .b05-card { margin-bottom:0; border:0; border-radius:0; padding:0; box-shadow:none; }
.pangea-case-whitebox-body .b05-card+.b05-card { padding-top:16px; border-top:1px solid var(--workflow-line); }
@container pangea-panel (max-width:950px) {
 .pangea-case-beats-strip { grid-template-columns:repeat(2,minmax(0,1fr)); }
 .pangea-case-workspace .b05-case-table { min-width:0; }
 .pangea-case-workspace .b05-case-table :is(th,td):is(:nth-child(4),:nth-child(5),:nth-child(7)) { display:none; }
 .pangea-case-workspace .b05-case-table td:nth-child(2) { white-space:nowrap; }
 .pangea-case-workspace .b05-case-table td:nth-child(3) { min-width:180px; }
 .pangea-case-workspace .b05-case-table td:nth-child(6) { width:170px; }

 .pangea-companion .b06-home-grid { grid-template-columns:minmax(0,1fr); }
 .pangea-companion .b05-case-layout { grid-template-columns:minmax(0,1fr); }
}
@container pangea-panel (max-width:600px) {
 .pangea-companion :is(.b03-task-metrics,.b05-metrics,.b06-metrics) { grid-template-columns:repeat(2,minmax(0,1fr)); display:grid; gap:12px; }
 .pangea-companion .b03-task-controls { align-items:stretch; }.pangea-companion .b03-task-search { max-width:none; width:100%; }
 .pangea-companion .b03-task-control-row { flex-wrap:wrap; }
 .pangea-companion .pangea-case-code-links { grid-template-columns:minmax(0,1fr); }
}
@media(max-width:760px) {
 .pangea-source-workspace.with-index { grid-template-columns:minmax(0,1fr); grid-template-rows:150px minmax(0,1fr); }
 .pangea-companion .pangea-evidence-options { border-right:0; border-bottom:1px solid var(--workflow-line); }
 .pangea-companion .b05-source-drawer { width:100vw; }
}

@media (prefers-reduced-motion:reduce) {
 .pangea-companion .b06-copy-progress::before { animation:none; }
}

/* Apply page composition to the analysis and home routes only. The verification
   and injection workspaces provide their own split panes and controls. */
.pangea-companion[data-workflow] {
 color:var(--pangea-ink,#1e2128);
 background:var(--workflow-canvas);
 -webkit-font-smoothing:antialiased;
 & > .pangea-content, & > .pangea-run-workspace {
  max-width:1800px; margin-inline:auto; padding:var(--workflow-outer);
 }
 & > .pangea-content:has(> .pangea-create-workspace) { padding:0; }
 & :is(.pangea-run-workspace,.pangea-create-workspace:where(:not([data-step]))) { background:var(--workflow-canvas); padding:var(--workflow-outer); }
 @container pangea-panel (min-width:1200px) {
  & > .pangea-content, & :is(.pangea-run-workspace,.pangea-create-workspace:where(:not([data-step]))) { padding-inline:24px; }
 }
 & :where(:not(.pangea-create-workspace)) > .pangea-page-header { margin-block:0 var(--workflow-gap); align-items:center; }
 & .pangea-page-heading-row h1 { font-size:clamp(23px,2.45cqw,28px)!important; font-weight:650!important; letter-spacing:-.5px; }
 & .pangea-task-context { font-size:13px; }
 & :is(.task-tabs,.b03-overview-nav,.b03-report-tabs) { margin:0 0 var(--workflow-gap); padding:3px; gap:2px!important; }
 & :is(button,input,select,textarea) { font-family:inherit; }
 & :is(input[type=checkbox],input[type=radio]) { accent-color:var(--workflow-accent); }
 & :is(.b03-task-action,.b06-button,.b03-report-page-action,.pangea-case-review-actions button,
  .b05-head-actions button,.b05-export-modal footer button,.b05-selected-bar button,.agent-button,.b03-overview-hero-action,.b04-canvas-actions button,.b04-canvas-controls button) {
  min-height:36px; padding:6px 13px; border:1px solid var(--pangea-control-border,#ccd5df); border-radius:10px;
  font-size:14px; line-height:1.5; font-weight:500; cursor:pointer;
 }
 & :is(.b03-task-action,.b06-button,.b03-report-page-action,.b05-head-actions button,.pangea-case-review-actions button,.agent-button,.b05-export-modal footer button,.b05-selected-bar button):not(:disabled):hover { background:var(--workflow-field); }
 & :is(.b03-task-action-primary,.b03-task-action.primary,.b06-button.primary,
   .b03-overview-hero-action,.b03-task-new,.b05-head-actions .primary,.b05-export-modal footer button.primary) {
  background:var(--workflow-accent)!important; color:#fff!important; border-color:transparent!important;
  box-shadow:inset 0 1px #fff2,0 1px 2px #0064de1c;
 }
 & :is(.b03-task-action-primary,.b03-task-action.primary,.b06-button.primary,
   .b03-overview-hero-action,.b03-task-new,.b05-head-actions .primary,.b05-export-modal footer button.primary):not(:disabled):hover { background:#006ae1!important; }
 & :is(.b06-link,.b03-task-run,.b04-link,.b05-text-link,.link,.pangea-preview-open,.b03-task-sort,.b05-variant-preview summary) { color:var(--workflow-link); }
 & :is(.b06-link,.b03-task-run,.b04-link,.b05-text-link,.link):not(:disabled):hover { text-decoration:underline; text-underline-offset:3px; }
 & :is(.b04-flow-directory input,.pangea-session-filters input,.b03-task-search,.pangea-case-search-row input,.b05-toolbar input) {
  min-height:34px; line-height:1.4; border:1px solid transparent; border-radius:10px; padding:7px 12px;
  font-size:13px; background:var(--workflow-field); color:inherit;
 }
 & :is(.b03-task-panel,.b06-panel,.b03-overview-card,.b03-run-record-card,.pangea-result-group,.b03-report-document,
   .b04-flow-directory,.b04-module-overview,.b04-flow-panel,.pangea-risk-group,.b05-card,.pangea-case-review-list,.pangea-case-review-head,
   .b03-task-metrics,.b06-metrics,.b05-metrics,.pangea-run-workspace .hero-band,.run-agent-execution,.run-detail-disclosure,:where(.pangea-ui) .panel) {
  min-width:0; border:1px solid var(--workflow-line); border-radius:16px;
  background:var(--workflow-surface); box-shadow:var(--workflow-shadow);
 }
 & :is(.b06-panel,.b03-overview-card,.pangea-result-group,.b03-report-document,.run-agent-execution,.b05-card,.pangea-case-review-head,.pangea-risk-group,.b03-task-panel:not(.first-use)) { padding:var(--workflow-inset); }
 & :is(.b06-section-head h2,.b03-overview-card h3,.pangea-section-heading h3,.b05-card h3,.pangea-timeline-heading h3) {
  font-size:16px; font-weight:600; line-height:1.4; letter-spacing:-.2px; color:var(--pangea-ink,#1e2128);
 }
 & :is(.b06-stack,.b06-home-grid,.b03-overview-main,.b03-overview-aside,.b03-report-layout,.b03-report-nav,.b04-flow-workspace,.pangea-case-review-shell,.b05-case-layout) { gap:var(--workflow-gap); }
 & :is(.b06-badge,.b03-task-status,.b03-overview-status,.b03-overview-validation,.pangea-status,.pangea-result-tag,.badge) { border-radius:7px; font-size:12px; }
 & :is(.b03-overview-status,.b03-task-status) { gap:6px; padding:3px 9px; }
 & :is(.b03-overview-status,.b03-task-status)::before { content:""; width:6px; height:6px; border-radius:50%; background:currentColor; }
 & :is(.b03-overview-status-running,.b03-task-status.blue,.b06-badge.blue) { background:var(--workflow-hover); color:var(--workflow-link); }
 & :is(.b03-task-actions,.b06-head-actions) { margin-top:0; gap:9px; flex-wrap:wrap; }
}

/* The home feed uses grouped disclosures. Inline actions stay visible when closed. */
.pangea-companion .b06-section-head { cursor:pointer; list-style:none; user-select:none; margin:0; flex-wrap:wrap; }
.pangea-companion .b06-section-head::-webkit-details-marker { display:none; }
.pangea-companion .b06-section-head h2 { display:flex; gap:7px; align-items:center; }
.pangea-companion .b06-section-head h2 svg { width:14px; height:14px; color:#858995; }
.pangea-companion .b06-section-head:hover h2 svg { color:var(--workflow-accent); }
.pangea-companion .b06-panel[open] > summary { padding-bottom:14px; margin-bottom:5px; border-bottom:1px solid var(--workflow-line); }
.pangea-companion .b06-panel[open] > summary h2 svg { transform:rotate(90deg); }
.pangea-companion .b06-panel summary + .b06-verification { border-top:0; }
.pangea-companion .b06-panel .b06-muted { font-size:13px; line-height:1.6; padding:12px 0 2px; color:var(--workflow-muted); }
.pangea-companion .b06-muted strong { font-weight:550; color:var(--pangea-ink,#1e2128); }
.pangea-companion .b06-muted p { margin:4px 0 0; }
.pangea-companion .b06-home .b06-icon { border-radius:10px; background:#eaf3ff; color:var(--workflow-accent); }
.pangea-companion .b06-metric[data-glyph=CircleAlert] .b06-icon { background:#fff3df; color:#d57600; }
.pangea-companion .b06-metric[data-glyph=ScanLine] .b06-icon { background:#fff0e8; color:#bb512a; }
.pangea-companion .b06-metric[data-glyph=CircleCheck] .b06-icon { background:#e5f8ea; color:#199b50; }
.pangea-companion .b06-metric[data-glyph=FileText] .b06-icon { background:#eef0f5; color:#646e82; }
.pangea-companion .b06-home .b06-metric { background:none; border-inline-start:0; }
.pangea-companion .b06-home .b06-metric:has(+ .b06-metric) { border-inline-end:1px solid var(--workflow-line); }
.pangea-companion .b06-report { border-color:var(--workflow-line); }
.pangea-companion .b06-report:hover strong { color:var(--workflow-link); }
.pangea-companion .b06-home .b06-shortcut:hover { background:var(--workflow-hover); }
.pangea-companion .b06-panel .b06-repo { margin-top:14px; padding:10px 12px; border-radius:10px; background:var(--workflow-field); overflow-wrap:anywhere; }
.pangea-companion .b06-stack .pangea-repo-settings { border-inline:0; border-radius:0; padding:12px 0; }
.pangea-companion .b06-stack .pangea-repo-toggle { color:var(--workflow-link); }
.pangea-companion .b06-stack .pangea-repo-toggle::after { color:inherit; }
.pangea-companion .b06-running + .b06-running { border-top:1px solid var(--workflow-line); }

.pangea-companion .b03-task-metrics .b03-task-stat-btn {
 align-items:center; justify-content:center; gap:10px; padding:9px; border:0; border-radius:11px;
}
.pangea-companion .b03-task-stat-btn[aria-pressed=true] { background:var(--workflow-hover); box-shadow:none; }
.pangea-companion .b03-task-stat-btn[aria-pressed=true] :is(span,strong) { color:var(--workflow-link); }
.pangea-companion .b03-task-table-wrap { border-radius:10px; }
.pangea-companion .b03-task-table th { height:39px; color:var(--workflow-muted); background:#f6f7fa; }
.pangea-companion .b03-task-table td { vertical-align:middle; border-color:var(--workflow-line); }
.pangea-companion .b03-task-title { font-weight:580; color:var(--pangea-ink,#1e2128); }
.pangea-companion .b03-task-icon { border:0; background:var(--workflow-hover); color:var(--workflow-accent); border-radius:10px; }
.pangea-companion .b03-task-icon:is([data-status=failed],[data-status=needs_attention]) { background:#fff3df; color:#bf6600; }
.pangea-companion .pangea-injection-page > .b03-task-panel { margin-top:16px; background:var(--workflow-surface); box-shadow:var(--workflow-shadow); border-color:var(--workflow-line); }
.pangea-companion .pangea-injection-page > .b03-task-panel :is(.b03-task-search,.b03-task-action) { border-color:var(--workflow-line); border-radius:10px; }
.pangea-injection-page .pangea-injection-choices { display:grid; gap:0; }
.pangea-injection-choices .pangea-injection-task-card + .pangea-injection-task-card { border-top:1px solid var(--workflow-line); }

/* Status, context and primary actions belong to a single section. */
.pangea-companion[data-workflow] {
 & .b03-overview-nav { margin:0 0 var(--workflow-gap)!important; }
 & .pangea-result-group { margin-bottom:var(--workflow-gap); }
 & .b03-run-record-notice { background:var(--workflow-hover); color:var(--workflow-link); border-radius:12px; }
 & .b03-run-record-card > h2 { padding-bottom:12px; border-bottom:1px solid var(--workflow-line); }
 & .pangea-result-group .pangea-result-execution {
  border:0; border-top:1px solid var(--workflow-line); margin:14px 0 0; padding:12px 0 0;
 }
 & :is(.run-detail-disclosure,.pangea-result-execution,.b04-module-overview) > summary { color:var(--workflow-link); cursor:pointer; font-size:13px; font-weight:500; }
 & :is(.b03-overview-card > h3,.pangea-section-heading,.pangea-case-beat-head,.b05-card > h3,.b04-flow-directory-heading,.pangea-timeline-heading) {
  border-bottom:1px solid var(--workflow-line); padding-bottom:12px; margin:0 0 12px;
 }
 & .pangea-section-heading h3 { margin:0; }
 & .pangea-result-summary .pangea-text-preview { margin-top:14px; }
 & .pangea-finding-actions { padding-top:12px; border-top:1px solid var(--workflow-line); align-items:center; }
 & .b03-report-document h3 { scroll-margin-top:15px; }
 & .b03-report-outline-link { padding:9px 10px; border-radius:8px; }
 & .b03-report-outline-link:hover { background:var(--workflow-hover); color:var(--workflow-link); }
 & .run-agent-execution { margin-bottom:var(--workflow-gap); }
 & .run-agent-execution .pangea-execution-timeline { margin:0; border:0; padding:0; }
 & .pangea-timeline-heading { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
 & .pangea-timeline-heading h3 { margin:0; }
 & .pangea-timeline-heading > span { margin-inline-end:auto; color:var(--workflow-muted); }
 & .run-detail-disclosure[open] > summary { border-bottom:1px solid var(--workflow-line); padding-bottom:12px; margin-bottom:12px; }
 & .run-detail-disclosure :is(.run-focus,.run-aside) { border-radius:12px; box-shadow:none; border:1px solid var(--workflow-line); }
 & .run-context-actions .btn:not(.primary) { background:var(--workflow-surface); }
 & .run-context-actions .btn:not(.primary):hover { background:var(--workflow-field); }
}

/* Related filters share a background. Keep separate tables and diagrams readable. */
.pangea-companion[data-workflow] {
 & :is(.pangea-flow-modes,.b05-filters,.pangea-derivation-dialog [aria-label="继续分析方式"]) {
  flex-wrap:wrap; gap:2px; background:#e8e9ee; padding:3px; border-radius:11px; border:0;
 }
 & :is(.pangea-flow-modes button,.b05-filters button,.pangea-derivation-choice) {
  border:0; background:transparent; color:#464852; min-height:30px; font-size:13px; border-radius:8px; padding:5px 12px; cursor:pointer;
 }
 & :is(.pangea-flow-modes button,.b05-filters button,.pangea-derivation-choice):hover { background:#dde0e7; }
 & :is(.pangea-flow-modes button,.b05-filters button,.pangea-derivation-choice)[aria-pressed=true] {
  background:var(--workflow-surface); color:var(--pangea-ink,#1e2128); font-weight:560; box-shadow:0 1px 3px #10182f26;
 }
 & .pangea-derivation-choice { flex:1; min-height:34px; }
 & .b04-module-overview { margin-bottom:var(--workflow-gap); padding:13px 19px; }
 & .b04-flow-directory { padding:14px; }
 & .b04-flow-directory-heading { font-size:15px; }
 & .b04-flow-tab { border-radius:10px; }
 & .b04-flow-tab:not([aria-selected=true]):hover { background:var(--workflow-hover); color:var(--workflow-link); }
 & .b04-flow-panel { padding:0; }
 & .b04-flow-panel > .b04-flow-card { border:0; border-radius:16px; margin:0; padding:var(--workflow-inset); }
 & .pangea-flow-section-head { align-items:baseline; padding-bottom:12px; border-bottom:1px solid var(--workflow-line); margin:0; }
 & .pangea-flow-section-head h3 { font-size:16px; font-weight:600; }
 & :is(.pangea-flow-node-fields dt,.pangea-flow-node-meta,.pangea-flow-meta,.pangea-flow-section-head span) { color:var(--workflow-muted); }
 & .b04-flow-sequence .pangea-flow-node { border:0; padding:16px 0; }
 & .b04-flow-sequence .pangea-flow-node+.pangea-flow-node { border-top:1px solid var(--workflow-line); }
 & .b05-head-actions, & .b05-selected-bar { flex-wrap:wrap; }
 & .b05-toolbar { margin:var(--workflow-gap) 0; }
 & .b05-toolbar input { background:var(--workflow-surface); border-color:var(--workflow-line); }
 & .pangea-risk-group+.pangea-risk-group { margin-top:var(--workflow-gap); }
 & .pangea-risk-group .b05-group-label { margin:0; padding:0 0 12px; }
 & .pangea-risk-group .b05-risk-row {
  margin:0; padding:16px 0; border:0; border-top:1px solid var(--workflow-line); border-radius:0; color:inherit;
 }
 & .pangea-risk-group .b05-risk-row:last-child { padding-bottom:4px; }
 & .b05-risk-row:hover strong { color:var(--workflow-link); }
 & .b05-risk-meta > span[data-severity=Medium] { background:#fff2dd; color:#915000; }
 & .b05-risk-meta > span[data-severity=Low] { background:var(--workflow-hover); color:var(--workflow-link); }
 & .b05-risk-meta > span[data-severity=Ungraded] { background:var(--workflow-field); color:var(--workflow-muted); }
}

/* The review bar stays sticky, independently of the title and preparation notes. */
.pangea-companion[data-workflow] {
 & .pangea-case-workspace .b05-case-table tr:hover td { background:var(--workflow-hover); }
 & .pangea-case-review-list { padding:0 8px 8px; scrollbar-gutter:stable; }
 & .pangea-case-review-list h3 { position:sticky; top:0; z-index:1; background:var(--workflow-surface); border-bottom:1px solid var(--workflow-line); padding:15px 9px; margin-bottom:7px; }
 & .pangea-case-review-list button { padding:11px 10px; border-radius:10px; border:0; margin-bottom:2px; color:var(--workflow-muted); }
 & .pangea-case-review-list button:not([aria-current=true]):hover { background:var(--workflow-hover); }
 & .pangea-case-review-list button[aria-current=true] { color:#fff; background:var(--workflow-accent); box-shadow:none; }
 & .pangea-case-review-list button[aria-current=true] :is(span,strong) { color:inherit; }
 & .pangea-case-review-detail .pangea-case-review-head { border-radius:16px 16px 0 0; border-bottom:0; box-shadow:none; }
 & .pangea-case-review-head .pangea-detail-head { margin:0; }
 & .pangea-case-review-head .notice.warn { padding:10px 12px; margin:14px 0 0; background:#fff6e6; color:#8f5100; border:0; border-radius:10px; font-size:13px; }
 & .pangea-case-review-actions {
  background:var(--workflow-surface); border:1px solid var(--workflow-line); border-radius:0 0 16px 16px;
  box-shadow:var(--workflow-shadow); padding:12px clamp(17px,2.2cqw,26px); margin-bottom:var(--workflow-gap);
 }
 & .pangea-case-review-actions button { font-size:13px; }
 & .pangea-case-beat-pill:first-child { border:0; }
 & .pangea-case-setup { display:block; }
 & .pangea-case-preparation-note { border:0; border-radius:10px; background:#fff6e6; }
 & .b05-case-layout > :is(main,aside) { gap:var(--workflow-gap); }
 & .b05-case-layout .b05-card { margin-bottom:0; }
 & .pangea-case-whitebox-body .b05-card { border:0; box-shadow:none; border-radius:0; padding:0; }
 & .pangea-case-whitebox-body .b05-card+.b05-card { padding-top:16px; border-top:1px solid var(--workflow-line); }
}

.pangea-companion[data-workflow] {
 & :is(.pangea-task-action-dialog,.b05-export-modal,.agent-sessions-dialog,.modal,.pangea-derivation-dialog) {
  border-radius:20px; border:1px solid var(--workflow-line); box-shadow:0 18px 54px #15233d29; background:var(--workflow-surface);
 }
 & .b05-export-modal header button { padding:0; display:grid; place-items:center; color:var(--workflow-muted); border:0; border-radius:50%; background:var(--workflow-field); }
 & .b05-export-modal header button:hover { color:var(--pangea-ink,#1e2128); background:#e5e6eb; }
 & .b05-export-modal fieldset { border:0; background:var(--workflow-field); padding:12px; border-radius:12px; margin:16px 0; }
 & .b05-export-modal legend { float:left; padding:0 0 7px; font-weight:600; }
 & .b05-export-modal .pangea-export-scope-option { clear:both; }
 & .b05-export-modal > label { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
 & .b05-export-modal select { padding:7px 9px; border:1px solid var(--workflow-line); border-radius:9px; flex:1; background:var(--workflow-surface); }
 & .b05-selected-bar { border:1px solid var(--workflow-line); border-radius:14px; background:var(--workflow-surface); box-shadow:0 3px 16px #13284917; }
 & .b05-selected-bar small { color:var(--workflow-muted); }
 & .agent-sessions-dialog { color:inherit; font-family:inherit; }
 & .agent-sessions-dialog .agent-button { color:inherit; }
 & :is(.agent-session-muted,.agent-session-footer,.agent-session-option small) { color:var(--workflow-muted); }
 & .agent-session-main .agent-event { border-color:var(--workflow-line); border-radius:14px; }
 & .agent-session-main .agent-tool summary { color:var(--workflow-link); }
 & .pangea-session-filters select { min-height:34px; border-radius:9px; background:var(--workflow-field); padding:6px 9px; }
 & .pangea-info-drawer .pangea-page-actions button { border-radius:9px; border-color:var(--workflow-line); }
 & .agent-sessions-list { background:var(--workflow-canvas); border-color:var(--workflow-line); }
 & .agent-session-option:not([aria-pressed=true]):hover { background:var(--workflow-field); }
 & .agent-session-option[aria-pressed=true] { background:var(--workflow-accent); color:white; border-color:transparent; }
 & .agent-session-option[aria-pressed=true] small { color:inherit; }
 & :is(button,summary,input,select,textarea,a):focus-visible { outline:2px solid var(--workflow-accent); outline-offset:2px; }
 & button:disabled { cursor:default; }
}
@container pangea-panel (max-width:850px) {
 .pangea-companion .b03-overview-layout { grid-template-columns:minmax(0,1fr); }
}
@container pangea-panel (max-width:760px) {
 .pangea-companion[data-workflow] .pangea-timeline-heading { gap:8px; }
 .pangea-companion[data-workflow] .pangea-case-beat-pill:nth-child(odd) { border:0; }
}
/* With the discussion pane open the table can be narrower than 400px.
   Keep the name and preparation together instead of clipping either column. */
@container pangea-panel (max-width:610px) {
 .pangea-case-workspace .pangea-case-search-row { align-items:start; flex-direction:column; gap:7px; padding-right:100px; }
 .pangea-case-workspace .pangea-case-search-row input { width:100%; min-width:0; }
 .pangea-case-workspace .pangea-case-search-row>span { margin-left:0; }
 .pangea-case-workspace .pangea-case-filters select { max-width:100%; }
 .pangea-case-workspace .b05-case-table {
  display:block;
  & :is(thead,tbody) { display:block; }
  & tr { display:grid; grid-template-columns:32px minmax(0,1fr); align-items:center; padding:9px 12px; }
  & thead tr { grid-template-columns:32px 78px auto; background:#f7f8fa; }
  & :is(th,td):nth-child(n) { min-width:0; max-width:none; width:auto; padding:4px 0; border:0; }
  & tr+tr { border-top:1px solid var(--workflow-line); }
  & th:nth-child(6) { display:none; }
  & td:nth-child(2) { display:flex; flex-wrap:wrap; gap:6px; align-items:center; white-space:normal; }
  & td:nth-child(3), & td:nth-child(6) { grid-column:2; }
 }
 .pangea-companion .pangea-case-paging { gap:8px; flex-wrap:wrap; }
 .pangea-companion .b05-selected-bar > div { flex-wrap:wrap; }
}

@container pangea-panel (max-width:950px) {
 .pangea-companion .b03-task-table {
  display:block; min-width:0;
  & colgroup { display:none; }
  & thead { position:absolute; height:1px; width:1px; overflow:hidden; clip-path:inset(50%); }
  & tbody { display:block; }
  & tr { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,.9fr) auto; align-items:center; gap:8px 14px; padding:14px 5px; border-top:1px solid var(--workflow-line); }
  & td { border:0; padding:0; min-width:0; font-size:13px; overflow-wrap:anywhere; }
  & td:nth-child(3), & td:nth-child(6) { justify-self:end; }
  & .b03-task-first-cell { min-width:0; }
  & .pangea-task-row-actions { flex-wrap:wrap; justify-content:flex-end; }
 }
}
@container pangea-panel (max-width:700px) {
 .pangea-companion .b03-task-table {
  & tr { grid-template-columns:minmax(0,1fr) auto; }
  & td:nth-child(1) { grid-area:1 / 1; }
  & td:nth-child(2) { grid-area:2 / 1; }
  & td:nth-child(3) { grid-area:1 / 2; }
  & td:nth-child(4) { grid-area:3 / 1 / 4 / -1; }
  & td:nth-child(5) { grid-area:2 / 2; justify-self:end; }
  & td:nth-child(6) { grid-area:4 / 1 / 5 / -1; }
  & .b03-task-repository { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
  & .b03-task-repository small { margin:0; }
  & .pangea-task-row-actions { gap:14px; }
 }
 .pangea-companion .pangea-create-workspace .wizard-footer { flex-wrap:wrap; gap:12px; }
 .pangea-companion .pangea-create-workspace :is(.create-import-shell input,.create-import-shell select) { min-width:0; max-width:100%; }
}
.pangea-case-beat-card.is-steps { container:case-steps / inline-size; }
@container case-steps (max-width:540px) {
 .pangea-companion .b05-step-table {
  display:block; min-width:0; border:0;
  & thead { position:absolute; height:1px; width:1px; overflow:hidden; clip-path:inset(50%); }
  & tbody { display:block; }
  & tr { display:grid; grid-template-columns:27px minmax(0,1fr); gap:6px; padding:12px 0; }
  & tr+tr { border-top:1px solid var(--workflow-line); }
  & td:nth-child(n) { padding:0; width:auto; min-width:0; border:0; }
  & td:first-child { color:var(--workflow-link); }
  & td:nth-child(3) { grid-column:2; color:var(--workflow-muted); }
  & td:nth-child(3)::before { content:"预期结果"; display:block; font-weight:550; font-size:12px; }
 }
}

/* Workbench */
.pangea-companion .b06-home {
 & .b06-start { margin-bottom:var(--workflow-gap); padding:clamp(23px,4.2vh,46px) clamp(20px,3.4cqw,48px); border-radius:var(--pangea-radius); background:linear-gradient(115deg,#e3efff,#edf5ff); border:1px solid #d9e8fd; }
 & .b06-start p { margin:6px 0 0; color:var(--workflow-muted); font-size:15px; line-height:1.7; overflow-wrap:anywhere; }
 & .b06-start b { color:var(--workflow-link); font-weight:560; }
 & .b06-start .b06-button { font-size:16px; min-height:46px; padding-inline:22px; }
 & .b06-metrics, & .b06-panel { border-radius:var(--pangea-radius); border:1px solid var(--workflow-line); }
 & .b06-panel h2 { font-weight:610; font-size:17px; }
 & .b06-icon { flex-shrink:0; }
 & .b06-repo, & .b06-shortcut { gap:12px; }
 & .b06-repo strong, & .b06-running strong, & .b06-report strong { overflow-wrap:anywhere; }
 & .b06-repo-note, & .b06-shortcut p { line-height:1.65; font-size:13px; color:var(--workflow-muted); }
 & .b06-shortcut { padding:21px 18px; }
 & .b06-shortcut:hover { border-color:#b8d6ff; background:#f8fbff; }
 & .b06-shortcut strong { font-size:16px; }
 & .b06-badge { border-radius:7px; padding:3px 8px; }
 & .b06-meta { color:var(--workflow-muted); }
}
.pangea-companion .b03-task-first-use-content .studio-art { margin-bottom:22px; }
.pangea-companion .b03-task-first-use-content p { text-wrap:balance; }
@container pangea-panel (max-width:700px) {
 .pangea-companion .b06-home .b06-start { flex-wrap:wrap; gap:12px; }
 .pangea-companion .b06-start .studio-art { font-size:52px; }
 .pangea-companion .b06-start .b06-button { margin-left:auto; }
 .pangea-companion .b06-shortcuts { grid-template-columns:1fr; }
}

/* Review dialogs retain their independent scroll positions when opening evidence. */
.pangea-companion {
 & .pangea-derivation-overlay { position:fixed; inset:0; z-index:1200; }
 & .pangea-derivation-dialog { width:min(772px,100%); padding:26px; overflow-y:auto; }
 & :is(.pangea-info-overlay,.pangea-bottom-layer,.b04-source-overlay,.b05-source-layer,.b05-modal-backdrop,
        .pangea-task-action-overlay,.pangea-derivation-overlay,.agent-sessions-overlay,.run-overlay) {
  box-sizing:border-box; display:flex; align-items:center; justify-content:center; padding:clamp(12px,2.8vh,30px);
  background:var(--pangea-veil,#18284480); backdrop-filter:blur(3px); overscroll-behavior:contain;
 }
 & .pangea-diagram-dialog::backdrop { background:var(--pangea-veil,#18284480); backdrop-filter:blur(3px); }
 & :is(.pangea-info-drawer,.pangea-bottom-drawer,.b04-source-drawer,.b05-source-drawer,.b05-export-modal,
        .pangea-task-action-dialog,.pangea-derivation-dialog,.agent-sessions-dialog,.run-overlay>.modal) {
  box-sizing:border-box; max-width:100%; max-height:100%; min-width:0; border:1px solid #dde5f1;
  color:var(--pangea-ink); background:var(--workflow-surface); border-radius:19px; box-shadow:var(--pangea-dialog-shadow);
 }
 & .pangea-info-drawer { width:min(670px,100%); height:auto; padding:clamp(18px,3.3vh,32px); }
 & .pangea-info-drawer .pangea-page-actions { display:flex; align-items:center; width:100%; }
 & .pangea-info-drawer h2 { margin:0; font-size:21px; letter-spacing:-.25px; }
 & .pangea-info-drawer dl { border-radius:13px; background:#f5f8fd; margin:18px 0 0; padding:20px; gap:13px 16px; }
 & .pangea-info-drawer dd { margin:0; font-weight:500; overflow-wrap:anywhere; }
 & .pangea-task-request { padding-bottom:0; border:0; }
 & .pangea-bottom-drawer { width:min(970px,100%); min-height:0; height:auto; max-height: min(88vh,980px); overflow:hidden; }
 & .pangea-bottom-drawer > header { padding:22px clamp(18px,2.4vw,30px) 18px; align-items:center; border-color:var(--workflow-line); }
 & .pangea-bottom-drawer > header h2 { line-height:1.5; overflow-wrap:anywhere; font-size:20px; }
 & .pangea-bottom-content { padding:18px clamp(18px,2.4vw,30px) 28px; font-size:14px; line-height:1.78; }
 & :is(.b04-source-drawer,.b05-source-drawer) { position:relative; inset:auto; height:min(88vh,1050px); width:min(1100px,100%); min-height:0; overflow:hidden; }
 & :is(.b04-source-drawer,.b05-source-drawer) > header { padding:20px 24px; background:white; border-color:var(--workflow-line); }
 & :is(.b04-source-drawer,.b05-source-drawer,.pangea-bottom-drawer)>header button,
 & .pangea-info-drawer .pangea-page-actions button { font:510 14px/1.4 var(--pangea-font); padding:7px 14px; border:1px solid var(--pangea-control-border); border-radius:9px; background:white; color:var(--pangea-ink); }
 & .pangea-task-action-dialog { width:min(535px,100%); padding:28px; }
 & .b05-export-modal { width:min(540px,100%); padding:26px; }
 & .pangea-diagram-dialog { border-radius:18px; box-shadow:var(--pangea-dialog-shadow); }
}
.pangea-companion[data-workflow] {
 & .b03-overview-page-hero, & .b03-overview-hero, & .pangea-result-group { border-radius:var(--pangea-radius); }
 & .b03-overview-nav { background:#e4e9f2; }
 & .b03-task-table :is(td,th) { font-size:13px; }
 & .b03-task-title { font-size:15px; }
 & .b03-task-panel .b03-task-search { min-height:38px; font-size:14px; }
 & .b04-flow-empty { display:block; }
 & .b04-flow-card.b04-empty-content { padding:clamp(40px,10vh,120px) 24px; border:1px solid var(--workflow-line); border-radius:var(--pangea-radius); min-height:0; box-shadow:var(--workflow-shadow); }
 & .b04-empty-content p { font-size:14px; max-width:54ch; color:var(--workflow-muted); }
 & .b04-progress-icon { width:68px; height:68px; border-radius:19px; background:linear-gradient(145deg,#e4f1ff,#f3f8ff); color:var(--workflow-accent); }
 & .b04-progress-icon svg { width:31px; height:31px; }
 & .b04-empty-actions { margin-top:22px; gap:12px; flex-wrap:wrap; }
 & .b04-empty-actions button { font-size:14px; line-height:1.5; min-height:39px; border-radius:10px; padding:8px 16px; }
 & .b04-empty-actions button:first-child { background:var(--workflow-accent); border-color:transparent; color:white; }
 & .b04-flow-directory, & .b04-flow-panel { border-color:var(--workflow-line); }
 & .b04-flow-tab[aria-selected=true] { background:#e6f0ff; color:var(--workflow-link); }
 & .b04-flow-tab[aria-selected=true] small { color:#3a669b; }
 & .b04-flow-tab[aria-selected=true] strong { color:var(--workflow-link); }
 & :is(.pangea-behavior-column,.pangea-feasibility-metrics > div,.b05-case-code,.pangea-evidence-options) { border-color:var(--workflow-line); background:#f5f8fd; border-radius:12px; }
 & .pangea-behavior-card { border-radius:11px; border-color:var(--workflow-line); }
}

/* One horizontal scale for live and archived sessions. */
.pangea-companion .pangea-execution-timeline {
 & .pangea-timeline-scroll { border-color:var(--workflow-line); border-radius:13px; background:#f7faff; }
 & .pangea-timeline-grid { padding:0; min-width:760px; }
 & :is(.pangea-timeline-axis,.pangea-timeline-row) { grid-template-columns:184px minmax(548px,1fr); padding-right:16px; border-color:var(--workflow-line); }
 & .pangea-timeline-axis { color:var(--workflow-muted); padding-block:11px; font-size:12px; font-variant-numeric:tabular-nums; background:#f3f6fc; }
 & .pangea-timeline-axis > span { position:sticky; left:0; z-index:2; background:inherit; padding:0 16px; }
 & .pangea-timeline-axis time:first-child { transform:none; }
 & .pangea-timeline-axis time:last-child { transform:translateX(-100%); }
 & .pangea-timeline-label { background:#f7faff; padding:14px 16px; font-size:13px; }
 & .pangea-timeline-label button { color:var(--workflow-link); padding:0; }
 & .pangea-timeline-label small { color:var(--workflow-muted); font-size:11px; }
 & .pangea-timeline-track { background:repeating-linear-gradient(90deg,#eaf0fa 0,#eaf0fa 1px,transparent 1px,transparent 25%); }
 & .pangea-timeline-segment { background:#dcecff; color:#18549b; border-color:#a6cbfd; font:550 12px/1.4 var(--pangea-font); top:16px; border-radius:7px; }
 & .pangea-timeline-segment.running { background:var(--workflow-accent); color:#fff; }
 & .pangea-timeline-segment.paused { background:#fff4dc; color:#925207; border-color:#eace8a; }
 & .pangea-timeline-event { top:53px; color:#336bac; min-width:18px; min-height:23px; border-radius:7px; }
 & .pangea-timeline-event.cluster { background:#edf4ff; min-width:24px; font-weight:610; font-size:12px; }
 & .pangea-timeline-event:is(.error,.process_exit) { color:var(--pangea-red); }
 & :is(.pangea-timeline-event,.pangea-timeline-segment):enabled:hover { outline:2px solid var(--workflow-accent); outline-offset:1px; }
}


/* Read-only, script-free presentation of saved report.html files. */
dialog.pangea-ui.pangea-report-reader {
  position:fixed; inset:0; margin:auto; padding:0; width:min(1150px,94vw); height:min(920px,90vh);
  background:white; color:#17335a; border:1px solid #dbe8fa;
  border-radius:18px; box-shadow:var(--pangea-dialog-shadow); overflow:hidden;
  font-family:var(--pangea-font)
}
dialog.pangea-ui.pangea-report-reader[open] {display:flex; flex-direction:column}
.pangea-report-reader::backdrop {background:var(--pangea-veil); backdrop-filter:blur(4px)}
.pangea-report-reader > header, .pangea-report-reader > [role] {
  display:flex; align-items:center; padding:15px 24px; gap:14px; border-bottom:1px solid #dce9f8;
  background:linear-gradient(115deg,#edf6ff,white 70%)
}
.pangea-report-reader > header > span {color:#45658b; margin-right:auto; font-size:13px}
.pangea-report-reader > header h2 {font-size:20px; margin:0}
.pangea-report-reader > article {
  overflow:auto; min-height:0; padding:25px 26px 40px; line-height:1.8; font-size:15px; color:#314e72;
  overflow-wrap:anywhere; overscroll-behavior:contain; scroll-padding-top:23px
}
.pangea-report-reader > article div:has(> nav + main) {display:grid; grid-template-columns:clamp(175px,19vw,240px) minmax(0,1fr); gap:32px}
.pangea-report-reader > article nav {
  display:grid; align-self:start; position:sticky; top:0; z-index:1; max-height:65vh; overflow:auto; gap:4px;
  background:#f2f7ff; padding:12px; border-radius:13px; border:1px solid #dfecff; font-size:14px;
  scrollbar-width:thin; scrollbar-color:#b2c9ea transparent; overscroll-behavior:contain
}
.pangea-report-reader > article nav > strong {padding:4px 10px 7px; color:#24436c}
.pangea-report-reader > article button {
  border:none; background:none; color:#165bba; text-align:left; font:inherit; cursor:pointer;
  border-radius:7px; padding:4px 9px; overflow-wrap:anywhere
}
.pangea-report-reader > article button:hover {background:#e2edff}
.pangea-report-reader > article button:disabled {cursor:default; color:#61738d}
.pangea-report-reader > article button[aria-current] {
  color:#085bdb; background:white; box-shadow:0 2px 7px #23457a0d, inset 0 0 0 1px #c4defe; font-weight:630
}
.pangea-report-reader > article :is(h1,h2,h3,h4) {line-height:1.45; margin:1.2em 0 .7em; color:#17345c}
.pangea-report-reader > article h1 {margin:0; font-size:24px; letter-spacing:-.015em}
.pangea-report-reader > article h2 {border-top:1px solid #dce9f8; padding-top:20px; font-size:19px}
.pangea-report-reader > article :is(ul,ol) {padding-left:23px}
.pangea-report-reader > article li::marker {color:#3278ca}
.pangea-report-reader > article main {min-width:0}
.pangea-report-reader > article main :is(li,code,summary,td) {overflow-wrap:anywhere}
.pangea-report-reader > article ul.pg-report-fields {
  display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:13px 16px; list-style:none;
  background:linear-gradient(115deg,#f1f7ff,#f6fbff); border:1px solid #deebfa; border-radius:13px;
  padding:15px 18px; margin:17px 0 22px; font-size:14px; line-height:1.55
}
.pg-report-fields > li {grid-column:span 2; color:#1a426e; min-width:0; font-weight:570}
.pg-report-fields > li:nth-child(n+4) {grid-column:span 3}
.pg-report-fields > li > span {display:block; color:#526d8f; font-size:12px; font-weight:500; margin-bottom:3px}
.pg-report-fields > li:last-child {
  grid-column:1 / -1; padding-top:10px; border-top:1px solid #dce9f8; font-weight:440; color:#445f82; font-size:13px
}
.pangea-report-reader > article .pg-report-fields code {color:#255785; font-size:13px; font-weight:520}
.pangea-report-reader > article .pg-report-fields li:nth-child(n+4) code {font-size:12px; color:#4b6a8d}
.pangea-report-reader > article .pg-report-empty {font-size:14px; color:#506e91; margin:10px 0}
.pangea-report-reader > article blockquote {border-inline-start:3px solid #7eb3f9}
.pangea-report-reader > article details li + li {margin-top:4px}
.pangea-report-reader > article h5 {font-size:15px; line-height:1.5; margin:1.2em 0 .6em; color:#244971}
.pangea-report-reader > article h5 + ul {margin-top:0}
@media(max-width:600px) {
  .pangea-report-reader > article ul.pg-report-fields {grid-template-columns:repeat(2,minmax(0,1fr)); padding:12px; gap:10px}
  .pg-report-fields > li:nth-child(n) {grid-column:span 1}
  .pg-report-fields > li:nth-child(3), .pg-report-fields > li:last-child {grid-column:1/-1}
}
.pangea-report-reader > article :is(pre,blockquote,details) {
  white-space:pre-wrap; background:#f5f8fd; margin:12px 0; padding:13px 16px; border-radius:10px
}
.pangea-report-reader > article details {white-space:normal; scroll-margin-bottom:14px; padding:0; border:1px solid transparent}
.pangea-report-reader > article details[open] {background:white; border-color:#cfdef3; padding:0 15px 10px}
.pangea-report-reader > article summary {
  padding:12px 15px; cursor:pointer; font-weight:550; list-style:none; border-radius:9px
}
.pangea-report-reader > article summary::before {
  content:""; display:inline-block; margin:0 13px 2px 1px; width:6px; height:6px;
  border:solid #2f75d9; border-width:2px 2px 0 0; rotate:45deg
}
.pangea-report-reader > article details[open] > summary {color:#1557a8; background:#eff7ff; margin:0 -15px 12px}
.pangea-report-reader > article summary:hover {background:#e8f3ff}
.pangea-report-reader > article details[open] > summary::before {rotate:135deg}
.pangea-report-reader > article :is(code,pre) {font:13px/1.72 ui-monospace,monospace}
.pangea-report-reader > article table {display:block; overflow:auto; max-width:100%; border-collapse:collapse; font-size:14px}
.pangea-report-reader > article :is(td,th) {padding:10px; border:1px solid #dbe8f8; text-align:left}
.pangea-report-reader > article th {color:#24436c; background:#f0f6ff}
.pangea-report-reader > article [tabindex="-1"]:focus {outline:none}
.pangea-report-reader > article :is(button,summary):focus-visible {outline:2px solid #1969da; outline-offset:-2px}
@media(max-width:850px) {
  .pangea-report-reader > article div:has(> nav + main) {display:block}
  .pangea-report-reader > article nav {
    position:sticky; top:0; display:flex; flex-wrap:nowrap; gap:3px; align-items:center;
    white-space:nowrap; padding:8px; margin-bottom:19px; box-shadow:0 -19px white, 0 4px 9px #2955850c
  }
  .pangea-report-reader > article nav > :not(button):not(:has(button)) {display:none}
  .pangea-report-reader > article nav :is(ol,ul,li,p,div):has(button) {display:contents}
  .pangea-report-reader > article nav button {flex:none; font-size:13px; padding-inline:10px; max-width:80vw; overflow:hidden; text-overflow:ellipsis}
  .pangea-report-reader > article {padding:16px; scroll-padding-top:76px}
  .pangea-report-reader > header {padding:12px 16px; gap:9px}
}
@media(max-width:540px) {
  .pangea-report-reader > header > span {display:none}
  .pangea-report-reader > header h2 {font-size:17px; margin-right:auto}
  .pangea-report-reader > article h1 {font-size:21px}
}
@media(prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .pangea-report-reader > article {
    scroll-behavior:smooth;
    & summary::before {transition:rotate .32s var(--pg-spring)}
    & details[open] > div {animation:pg-tab-in .25s var(--pg-settle) backwards}
    & .pg-report-fields {animation:pg-tab-in .3s var(--pg-settle) backwards}
    & button, & summary {transition:background-color .2s,color .2s,box-shadow .27s}
    & [tabindex="-1"]:focus {animation:pg-report-locate .88s var(--pg-settle) both}
  }
}
@keyframes pg-report-locate {
  from {background-color:#dceeff}
  to {background-color:transparent}
}

.pangea-companion .studio-injection-title { margin:0; font-size:21px; font-weight:620; color:var(--pangea-ink) }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface { border-radius:17px; padding:clamp(18px,2.6cqw,30px) }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface > header strong { font-size:22px; color:var(--pangea-ink); font-weight:640 }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface > header { padding-bottom:10px; gap:15px; flex-wrap:wrap }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface > small { padding:14px 16px; margin:8px 0 0; border-radius:12px; background:var(--pangea-blue-soft); color:#365883; font-size:14px }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface button { font-size:14px; min-height:36px; border-radius:9px }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface .fi-sync-row { padding:13px 0; font-size:14px }
.pangea-companion .pangea-injection-panel .fi-sync.pangea-fi-surface .fi-sync-row strong { font-size:16px }
.pangea-companion .pangea-injection-panel .fi-sync .pangea-repo-settings { border:none; padding:0 }
.pangea-companion .pangea-injection-panel .fi-sync .pangea-repo-body { gap:16px }

`
