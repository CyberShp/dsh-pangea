export const studioStyle=`
.kl-synced{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:#506680;font-variant-numeric:tabular-nums}
.kl-synced:before{content:"";border-radius:50%;background:#199475;width:7px;height:7px}
.kl-synced.warning:before{background:#be6a13}
.kl-mr-receipt{margin:-4px 0 14px;padding:0 6px}
.kl .kl-mr-receipt code{color:var(--muted);font-size:12px}
.kl .kl-mr-diff{padding:16px;margin-top:16px;background:#f5f7fb;border:1px solid var(--line);border-radius:10px;max-height:52vh;overflow:auto;overscroll-behavior:contain}
.kl-mr-diff .added{background:#d9f4e9;color:#0b604b}
.kl-mr-diff .removed{background:#ffe8e8;color:#8a2e3c}
.kl-mr-diff .file{font-weight:600;color:#365c99}
.kl-meta dd{overflow-wrap:anywhere}
.kl-precision{display:grid;grid-template-columns:minmax(0,1fr) clamp(232px,23cqi,294px);gap:24px;align-items:start}
.kl-precision.kl-column{display:flex;align-items:stretch;flex-direction:column}
.kl-precision .kl-context{display:flex;flex-direction:column;gap:8px;padding:26px}
.kl .kl-context .kl-rule{margin:12px 0}
.kl .kl-context h3{font-size:14px}
.kl .kl-context p,.kl-resolution p{color:#526782;line-height:1.85;overflow-wrap:anywhere}
.kl .kl-context .kl-head{margin-bottom:13px}
.kl .kl-context summary,.kl-checkGroups summary{color:#23568d;cursor:pointer;font-size:13px}
.kl .kl-precision .kl-title{border:0;padding-bottom:0}
.kl-steps,.kl-progress{display:flex;align-items:center;list-style:none;padding:0;gap:12px;margin:24px 0 26px;flex-wrap:wrap}
.kl .kl-steps{margin:18px 0 26px;background:#eef3fb;border-radius:12px;display:grid;grid-template-columns:repeat(3,1fr);gap:0;padding:5px}
.kl .kl-steps li{display:flex;align-items:center}
.kl .kl-steps .kl-btn{gap:9px;flex:1;justify-content:center;padding:10px 6px;font-weight:530;color:var(--muted);border-radius:7px}
.kl .kl-steps b{display:inline-grid;place-items:center;font-size:12px;width:21px;height:21px;color:#415d80;background:#dce7f6;border-radius:50%;font-weight:600}
.kl .kl-steps .kl-btn[aria-current=step]{color:#104fc7;background:white;box-shadow:0 1px 5px #1b407421}
.kl .kl-steps .kl-btn[aria-current=step] b{color:white;background:var(--blue)}
.kl .kl-stepBody{min-height:280px}
.kl .kl-btn.method:first-child{grid-row:span 2;background:linear-gradient(125deg,#e4efff,#f0f6ff);border:1px solid #c9ddf8;padding:24px;gap:15px;align-items:flex-start;justify-content:flex-start}
.kl .kl-btn.method:first-child:hover{background:#e7f2ff;border-color:#81adec}
.kl .kl-btn.method:first-child .kl-badge{background:var(--blue);color:white}
.kl .kl-btn.method:first-child strong{font-size:18px;line-height:1.7}
.kl .kl-btn.method:first-child p{color:#3e5876;max-width:40em;font-size:13px}
.kl .kl-btn.method:first-child .kl-begin{margin-top:auto;display:flex;align-items:center;gap:10px;color:var(--blue);font-size:13px}
.kl .kl-create .kl-methods{grid-template-columns:1.16fr 1fr;gap:14px}
.kl .kl-create .method:not(:first-child){flex-direction:row;align-items:center;justify-content:flex-start;gap:16px;padding:17px 35px 17px 17px}
.kl .kl-create .method:not(:first-child)>svg{top:calc(50% - 8px);right:14px}
.kl .kl-diff{border-top:1px solid var(--line);padding-top:20px;margin-top:20px}
.kl .kl-diff .kl-head{margin:0 0 13px}
.kl .kl-diff summary{padding:10px 13px;cursor:pointer;color:#243d60;background:var(--soft);line-height:1.7;border-radius:7px}
.kl .kl-diff details{margin:9px 0 0}
.kl .kl-diff summary small{margin-left:14px}
.kl .kl-diff pre{font-size:14px;line-height:1.8;white-space:pre-wrap;text-wrap:pretty;overflow-wrap:anywhere;margin:7px 0 0;padding:12px 15px;border-radius:5px;max-height:195px;overflow:auto}
.kl .kl-diff pre b{font-size:12px;margin-right:16px}
.kl .kl-diff pre.old{background:#fff1ef;color:#873939}
.kl .kl-diff pre.new{background:#eaf8f1;color:#0f634a}
.kl .kl-steps .kl-btn:disabled{opacity:1;color:#6c7b91}
.kl .kl-steps .kl-btn:disabled b{background:#e5edf5;color:#617999}
.kl .kl-doc-title h1{font-size:clamp(21px,1.95cqi,26px);line-height:1.5;text-wrap:pretty}
@container kl (max-width:830px){
 .kl .kl-create .kl-methods{grid-template-columns:1fr}
 .kl .kl-btn.method:first-child{grid-row:auto;padding:18px;gap:9px}
 .kl .kl-steps{margin:14px 0 22px}
}
@media (max-height:800px){
 .kl .kl-stepBody .kl-local{padding:20px 16px;margin:12px 0}
 .kl .kl-precision .kl-title{margin-bottom:14px}
 .kl .kl-precision .kl-end{margin-top:14px;padding-top:16px}
}
.kl .kl-stepBody .kl-grid{grid-template-columns:1fr 1fr;margin:18px 0;gap:17px 20px}
.kl .kl-stepBody .kl-grid>:last-child:nth-child(odd){grid-column:1/-1}
.kl .kl-stepBody .kl-head h2{font-size:16px}
.kl .kl-stepBody details{padding:10px 0 2px}
.kl .kl-precision .kl-end{justify-content:space-between;padding-top:20px}
.kl .kl-stepBody .kl-local{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
 padding:30px 24px;margin:20px 0 14px;background:#f9fbff;border:1px dashed #b7cbe7;border-radius:12px;text-align:center}
.kl .kl-local p{color:var(--muted);font-size:13px}
.kl .kl-local button{margin-top:8px}
.kl-progress li{display:flex;gap:9px;align-items:center;font-size:13px;color:var(--muted)}
.kl-progress li:not(:last-child):after{content:"";height:1px;width:20px;background:#c4d4e9}
.kl-progress li[aria-current]{font-weight:640;color:var(--blue)}
.kl-activeStep{padding:17px;background:var(--wash);color:#224577;border-radius:9px;word-break:break-word}
.kl-files{max-height:280px;overflow:auto;display:grid;gap:6px;margin:16px 0;padding:16px;background:#f4f7fb;border-radius:8px}
.kl-files code,.kl .kl-trace code{font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap}
.kl .kl-resolution{border-left:4px solid #c27212;padding:23px 26px}
.kl .kl-resolution .kl-head{margin-bottom:8px}
.kl-boundary{display:flex;align-items:center;gap:8px;line-height:1.7;font-size:13px;color:#435f7e}
.kl .kl-checkGroups{width:100%;display:grid;gap:4px}
.kl .kl-checkGroups details{border-top:1px solid #d9e4f1;padding:4px 0 9px}
.kl .kl-checkGroups summary{margin:0;padding:8px 0 5px;line-height:1.58}
.kl .kl-checkGroups .kl-checks{margin-top:9px}
.kl .kl-filter .kl-btn.kind{background:white;border:1px solid #d3dfef;color:var(--muted);padding:7px 12px}
.kl .kl-filter .kl-btn.kind[aria-pressed=true]{color:#134db4;background:#e4eeff;border-color:#a2bff4}
.kl .kl-catalog>.kl-filter{gap:12px;padding:12px 15px}
.kl .kl-catalog .kl-actions{gap:14px}
.kl .kl-mainLink:focus-visible,.kl .kl-btn:focus-visible,.kl summary:focus-visible{outline-offset:2px;outline:2px solid #2469d1}
.kl .kl-taskError{color:#9b3b27}
@container kl (max-width:1010px){
 .kl-synced time{display:none}
 .kl-precision{grid-template-columns:1fr}
 .kl .kl-precision .kl-context{display:grid;grid-template-columns:1fr 2fr;gap:10px 24px}
 .kl .kl-context :is(.kl-rule,.kl-head){display:none}
 .kl .kl-precision .kl-stepBody{min-height:auto}
 .kl .kl-catalog .kl-actions{gap:9px}
}
@container kl (max-width:640px){
 .kl-synced{font-size:0;gap:0}
 .kl .kl-steps .kl-btn{flex-direction:column;gap:5px;font-size:12px;padding:6px 3px}
 .kl .kl-steps .kl-btn b{display:none}
 .kl .kl-stepBody .kl-grid{grid-template-columns:1fr}
 .kl .kl-precision .kl-context{display:flex}
 .kl .kl-catalog .kl-actions{gap:10px;justify-content:start}
}
`
