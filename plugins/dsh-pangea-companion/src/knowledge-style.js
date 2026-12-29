// Decorative vector, packaged with the view so an offline Desktop never needs a CDN.
const bookLayer=body=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 510 192" fill="none">
<defs>
 <linearGradient id="top" x2="0.85" y2="1"><stop stop-color="#8ce9ff"/><stop offset=".6" stop-color="#2e91ef"/><stop offset="1" stop-color="#1e63ec"/></linearGradient>
 <linearGradient id="edge"><stop stop-color="#649bff"/><stop offset=".53" stop-color="#a6eaff"/><stop offset=".54" stop-color="#4773dc"/><stop offset="1" stop-color="#70d7ff"/></linearGradient>
 <linearGradient id="page" x2=".96" y2=".25"><stop stop-color="white"/><stop offset=".7" stop-color="#e3f3ff"/><stop offset="1" stop-color="#9ac4fa"/></linearGradient>
 <radialGradient id="glow"><stop stop-color="#85baff" stop-opacity=".28"/><stop offset="1" stop-color="#447cf6" stop-opacity="0"/></radialGradient>
 <pattern id="grid" width="100" height="44" patternUnits="userSpaceOnUse"><path d="M0 22 50 0l50 22-50 22Z" stroke="#93bbf4" stroke-width=".6" opacity=".35"/></pattern>
 <g id="point"><circle r="10" fill="#aed3ff" opacity=".16"/><circle r="4" stroke="#76b4ff" stroke-width="2" fill="#f0ffff"/></g>
</defs>
${body}</svg>`)
export const bookArt=bookLayer(`<rect width="510" height="192" fill="url(#grid)"/>
<ellipse cx="293" cy="113" rx="215" ry="105" fill="url(#glow)"/>
<g stroke="#a3caf8" opacity=".68" stroke-linejoin="round">
 <path d="m290 47-147 65 147 64 147-64zM290 55l-147 65 147 64 147-64Z"/>
 <path d="m73 62 68 30 51-22M92 173l93-41m200-70 57-25 68 30M355 155l43 19 110-48M205 35l-43-19-47 21"/>
</g>
<use href="#point" x="73" y="62"/><use href="#point" x="141" y="92"/><use href="#point" x="443" y="37"/><use href="#point" x="398" y="174"/><use href="#point" x="143" y="150"/><use href="#point" x="467" y="144"/>
<path d="m175 96 115-50 115 50v11l-115 51-115-51z" fill="url(#edge)" stroke="#a9ecff"/>
<path d="m175 96 115-50 115 50-115 51z" fill="url(#top)" stroke="#c5f6ff"/>
`)
// The cover and the leaves share the same spine in a 510 × 192 viewBox.
export const bookCover=bookLayer(`<g transform="translate(0,-7)">
 <path d="m188 91 89-46 113 37v9l-98 54q-9 5-17 0l-87-45Z" fill="#1242b8" stroke="#7feaff"/>
 <path d="m192 84 89 32 105-43v15l-101 54-93-45Z" fill="url(#edge)"/>
 <path d="m192 84 90 47 9-11-22-78Z" fill="#c7e6ff"/>
 <path d="m192 84 81-44q21-3 43 18l-32 74q-14-13-35-20Z" fill="url(#page)" stroke="white"/>
 <path d="M284 132q-1-20 19-36l64-54q8 23 19 32l-79 43q-14 8-23 15Z" fill="#d3e9ff"/>
 <path d="M284 132q-5-17 5-25l4-52q17-19 78-14l11 28-75 42q-16 8-23 21Z" fill="#effaff"/>
</g>`)
export const bookPages=bookLayer(`<g transform="translate(0,-7)">
 <path d="M284 132q-4-15-13-22l-72-34 76-41q13-4 25 14l-7 14Z" fill="url(#page)" stroke="white"/>
 <path d="M284 132q-5-18 5-26l77-45q-6-13 3-28l-74 32q-17 7-11 67Z" fill="white" stroke="#ddf9ff"/>
 <g stroke="#6eb4f2" stroke-width="2.4" stroke-linecap="round">
  <path d="m230 74 41-23m-32 28 34-19m-24 24 22-12m49 14 31-18m-52 21 51-29m-51 20 51-28"/>
 </g>
</g>`)
export const bookRibbon=bookLayer(`<g transform="translate(0,-7)">
 <path d="m330 84 11-6 10 31-7-3-5 10Z" fill="#2ad0c1"/>
</g>
<path d="M164 45v-16m-8 8h16m239 23V42m-9 9h18M244 142v10m-5-5h10" stroke="#adf7ff" stroke-width="2"/>
`)

export const libraryStyle=`
.kl{
 --ink:var(--pangea-ink,#152840);--muted:var(--pangea-muted,#556880);--blue:var(--pangea-link,#095fcd);
 --line:var(--pangea-hairline,#dee6f0);--wash:var(--pangea-blue-soft,#e9f2ff);--soft:#f4f7fc;
 --gap:clamp(16px,2.3vh,24px);--pad:28px;--edge:var(--pangea-gutter,32px);
 --shadow:var(--pangea-card-shadow,0 2px 8px #19365b08);
 container:kl / inline-size;display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;flex:1 1 0%;color:var(--ink);background:var(--pangea-canvas,#f2f4f9);font:14px/1.55 var(--pangea-font,system-ui);text-align:left}
.kl *{box-sizing:border-box;min-width:0}
.kl :is(h1,h2,h3,h4,p,dl,dd,ol,ul,pre,blockquote,form){margin:0}
.kl :is(h1,h2,h3,h4,strong){font-weight:620;color:inherit;overflow-wrap:anywhere}
.kl h1{font-size:27px;line-height:1.4;letter-spacing:-.02em}
.kl h2{font-size:17px;line-height:1.45}.kl h3{font-size:14px}
.kl small,.kl time,.kl-muted,.kl-label p,.kl-methods p{font-size:12.5px;color:var(--muted);font-weight:400}
.kl :is(input,button,textarea,select){font:inherit;color:inherit;box-shadow:none;letter-spacing:normal}
.kl button{border:0;padding:0;background:transparent;cursor:pointer;transition:background .13s,color .13s,border-color .13s;text-align:left}
.kl button:disabled{opacity:.48;cursor:default}.kl :is(button,summary):focus-visible{outline:2px solid #3481f1;outline-offset:2px}
.kl svg{flex:none}.kl :is(code,pre){font:12.8px/1.75 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.kl-btn,.kl-actions,.kl-head,.kl-tabs,.kl-title,.kl-nav,.kl-nav nav,.kl-inline,.kl-crumbs,.kl-filter,.kl-rowTitle,.kl-mini-head,.kl-row,.kl-mainLink,.kl-end,.kl-toast,.kl-note,.kl-inputs{display:flex;align-items:center;gap:9px}
.kl-head,.kl-title,.kl-nav,.kl-filter,.kl-rowTitle,.kl-mini-head,.kl-toast{justify-content:space-between}
.kl :is(.kl-actions,.kl-end,.kl-filter,.kl-title,.kl-inputs,.kl-rowTitle,.kl-head){flex-wrap:wrap}
.kl .kl-btn{font-weight:520;font-size:14px;line-height:1.5;justify-content:center;gap:7px;padding:7px 14px;border-radius:9px;background:white;border:1px solid var(--pangea-control-border,#d6dfed);white-space:nowrap}
.kl .kl-btn:not(:disabled):hover{background:var(--wash);color:var(--blue);border-color:#adcbfb}
.kl .kl-btn.primary,.kl-search.large button{background:var(--pangea-blue,#0868ee);border-color:var(--pangea-blue,#0868ee);color:white}
.kl .kl-btn.primary:not(:disabled):hover,.kl-search.large button:hover{background:#084ebc;color:white;border-color:#084ebc}
.kl .kl-btn.danger{color:#ba3440}.kl .kl-btn.danger:not(:disabled):hover{color:#aa1f35;border-color:#f6c8cd;background:#fff2f3}
.kl .kl-btn:is(.nav,.tab,.tiny,.link,.flat,.menuLine,.plain),.kl-crumbs .kl-btn{border:0;padding:0;background:transparent}
.kl .kl-btn.tiny{width:32px;height:32px;flex:none;color:var(--muted)}
.kl .tiny[aria-pressed=true]{color:var(--blue);background:var(--wash)}.kl .tiny[aria-pressed=true] svg{fill:currentColor}
.kl .kl-btn.link,.kl .kl-btn.plain{color:var(--blue);font-weight:500;gap:4px;padding:4px}
.kl .kl-btn.link:hover{background:transparent;text-decoration:underline}
.kl-tag{display:inline-flex;align-items:center;justify-content:center;font-size:12px;line-height:21px;background:#eff2f7;padding:1px 8px;border-radius:6px;white-space:nowrap;color:#576781;font-weight:500}
.kl-tag.blue{color:var(--blue);background:var(--wash)}.kl-tag.green{color:#067a5f;background:#e4f7f1}.kl-tag.red{color:#b8353d;background:#fff0f1}
.kl-nav{background:#f8faff;min-height:66px;gap:14px;border-bottom:1px solid var(--line);padding:10px var(--edge);flex:none}
.kl-nav nav{gap:2px;padding:4px;border-radius:12px;background:#e5ebf4;overflow-x:auto;scrollbar-width:thin}
.kl .kl-btn.nav,.kl .kl-btn.tab{position:relative;flex:none;color:#53647e;font-size:14px;border-radius:0;padding:0 2px;height:60px}
.kl .kl-btn.tab{height:52px;font-size:15px}
.kl .kl-btn:is(.nav,.tab):not(:disabled):hover{background:transparent;color:var(--blue)}
.kl .kl-btn.tab[aria-pressed=true]{color:var(--blue);font-weight:600}
.kl .kl-nav nav .kl-btn.nav{padding:7px 14px;height:35px;color:#374966;border-radius:9px}
.kl .kl-nav nav .kl-btn.nav[aria-current]{background:white;color:var(--ink);font-weight:590;box-shadow:0 1px 4px #162f581a}
.kl .kl-nav nav .kl-btn.nav[aria-current] svg{color:var(--blue)}
.kl .kl-nav nav .kl-btn.nav:not([aria-current]):hover{background:#ffffff99;color:var(--blue)}
.kl .tab[aria-pressed=true]:after{content:"";background:var(--blue);position:absolute;left:2px;right:2px;bottom:0;height:3px;border-radius:3px 3px 0 0}
.kl-tabs{gap:28px;overflow:auto;scrollbar-width:thin;border-bottom:1px solid var(--line)}
.kl-sync{flex:none;gap:14px}
.kl .kl-role{display:flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap;font-size:13px;color:var(--muted);background:#f5f8fc;padding:7px 9px;border:1px solid var(--line);border-radius:8px}
.kl .kl-role:hover{color:var(--blue);background:var(--wash);border-color:#bcd4fd}
.kl-role:focus-visible{outline:2px solid #81b4ff}
.kl-role svg{display:block}
.kl-trail,.kl-history,.kl-crumbs span,.kl-doc-title,.kl-doc-meta,.kl-topics{display:flex;align-items:center}
.kl-trail{gap:12px;margin-bottom:16px;min-height:32px}
.kl-history{gap:3px;flex:none}
.kl-crumbs{flex:1;gap:9px;font-size:13px;color:#98a5b7;padding-left:17px;border-left:1px solid var(--line);overflow:auto;scrollbar-width:thin}
.kl-crumbs span{gap:9px;max-width:205px;flex:none}
.kl .kl-crumbs .kl-btn{color:var(--muted);padding:0;display:block;overflow:hidden;text-overflow:ellipsis}
.kl .kl-btn.tree-toggle{display:none;margin-left:auto}
.kl-search{border:1px solid #dce3ee;border-radius:8px;background:white;padding:0 10px;display:flex;align-items:center;gap:9px;width:240px;max-width:100%;height:35px;color:#7b8da6}
.kl-search:focus-within,.kl .kl-field :focus,.kl-editor textarea:focus{outline:2px solid #81b4ff;outline-offset:1px}
.kl-search input{flex:1;padding:0;background:none;margin:0;border:0;outline:0;font-size:13px;color:var(--ink);height:100%}
.kl input::placeholder,.kl textarea::placeholder{color:#8594aa}
.kl-wrapper{flex:1;min-height:0}.kl-scroll{height:100%;overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain}
.kl-page{max-width:1680px;margin:auto;padding:15px var(--edge) 56px}
.kl-page:not(:has(>.kl-trail)){padding-top:26px}
.kl-page:has(>.kl-editor){max-width:990px}
@container kl (min-width:1200px){
 .kl-page,.kl-nav{--edge:24px}
}
.kl-home,.kl-topic,.kl-column{display:flex;flex-direction:column;gap:var(--gap)}
.kl-spaces,.kl-feed,.kl-menu,.kl-card,.reading>.kl-content,.kl-topic-head,.kl-section,.kl-topic>.kl-empty{
 background:white;border:1px solid var(--line);border-radius:var(--pangea-radius,16px);box-shadow:var(--shadow)}
.kl-card,.reading>.kl-content{padding:var(--pad);overflow-wrap:anywhere}
.kl-card.kl-paper{max-width:none;margin:0}
.kl-hero{position:relative;overflow:hidden;background:linear-gradient(116deg,#e2eeff 2%,#eaf4ff 55%,#d9eaff);border:1px solid #d6e7fe;border-radius:17px}
.kl-hero img{height:100%;width:43%;position:absolute;right:0;object-fit:contain;object-position:center;mask-image:linear-gradient(90deg,transparent,white 32%,white 91%,#fff8);pointer-events:none}
.kl-heroText{position:relative;padding:29px 36px 26px;width:64%}
.kl-library-title{display:flex;gap:8px 19px;align-items:baseline;flex-wrap:wrap;margin-bottom:18px}
.kl-hero h1{color:var(--ink);font-size:27px;letter-spacing:.01em}
.kl-library-title span{color:var(--muted);font-size:14px}
.kl-search.large{width:100%;height:52px;border-radius:12px;border:1px solid #c4d8f3;padding:5px 5px 5px 15px;box-shadow:0 3px 10px #16478109}
.kl-search.large input{font-size:15px}.kl-search.large button{padding:0 24px;height:100%;border-radius:7px;font-weight:560}
.kl-topics{gap:22px;color:var(--muted);margin-top:17px;font-size:13px}
.kl-topics span{flex:none}
.kl .kl-topics .kl-btn.flat{width:auto;display:block;overflow:hidden;text-overflow:ellipsis;color:var(--pangea-link,#125bc3);background:none;padding:2px 0;font-size:13px}
.kl .kl-topics .kl-btn.flat:hover{text-decoration:underline;text-underline-offset:4px}
.kl-panels,.kl-categories,.kl-methods,.kl-grid,.kl-compare{display:grid;gap:var(--gap);align-items:start}
.kl-head{gap:12px;margin-bottom:19px}
.kl-grid,.kl-compare.pair{grid-template-columns:repeat(2,minmax(0,1fr))}
.kl-compare{gap:24px}
.kl-spaces{padding:17px var(--pad) 22px}
.kl-spaces .kl-head{margin-bottom:15px}
.kl-categories{gap:0;grid-template-columns:repeat(4,minmax(0,1fr))}
.kl .kl-btn:is(.category,.method){white-space:normal;gap:16px;border-radius:10px;align-self:stretch;font-size:15px;text-align:left;justify-content:flex-start}
.kl .kl-btn.method{border:1px solid var(--line)}
.kl .kl-btn.category{position:relative;padding:9px 10px 9px 12%;border:none}
.kl .kl-btn.category:first-child{padding-left:4px}
.kl .kl-btn.category+.category:before{content:"";position:absolute;left:0;top:7px;bottom:7px;width:1px;background:var(--line)}
.kl .kl-btn:is(.category,.method):hover{border-color:#a9c8fa;background:#f4f8ff}
.kl-badge{display:grid;place-items:center;width:41px;height:41px;border-radius:11px;flex:none}
.kl-categories .kl-badge{width:46px;height:46px;border-radius:13px}
.kl-categories .kl-badge svg{width:25px;height:25px}
.kl-badge.tone0{background:#eaf2ff;color:#246add}.kl-badge.tone1{background:#dff7f3;color:#098b81}.kl-badge.tone2{background:#ffefea;color:#be5432}.kl-badge.tone3{background:#fff3df;color:#b66b11}
.kl-stack{display:flex;flex-direction:column;gap:5px;flex:1;align-items:start;overflow-wrap:anywhere;white-space:normal}
.kl .kl-stack strong{font-weight:580}
.kl-btn:is(.flat,.category,.method)>svg:last-child,.kl-topicLine>svg{color:#93a3bb;margin-left:auto}
.kl .kl-btn.flat,.kl .kl-mainLink{width:100%;justify-content:flex-start;gap:18px;font-size:15px;line-height:1.5;border-radius:7px;padding:17px 6px}
.kl-list>:not(:last-child){border-bottom:1px solid #edf0f5}
.kl-list .kl-stack small{font-size:13px}.kl-mainLink>svg,.kl .flat>svg:first-child{color:#6681aa}
.kl .kl-mainLink:hover{color:var(--blue);background:#f7faff}
.kl-mainLink time{white-space:nowrap;font-size:12px}
.kl-feed,.kl-section{padding:0 var(--pad) 6px}
.kl-feed .kl-rowTitle{border-bottom:1px solid var(--line);padding-top:4px}
.kl-feed .kl-tabs,.kl-topic .kl-tabs{border:none}
.kl-feed .kl-list{padding-top:2px}
.kl-home .kl-row>.tiny,.kl-topic .kl-row>.tiny{margin-left:10px}
.kl .kl-mainLink{padding-block:15px;gap:15px}
.kl-mainLink>svg{color:#3675cb;background:#eff5fc;border-radius:8px;box-sizing:content-box;padding:8px}
.kl-mainLink:hover>svg{background:#e2edff}
.kl-panels.has-menu{grid-template-columns:218px minmax(0,1fr)}
.kl-panels.reading{grid-template-columns:246px minmax(0,1fr)}
.kl-menu{position:sticky;top:16px;max-height:calc(100vh - 165px);overflow:auto;scrollbar-width:thin;padding:13px}
.kl-menu:has(.kl-leaves){padding:9px}
.kl-mini-head{margin:0 0 14px}.kl-menu .kl-mini-head{padding:8px 10px;margin-bottom:7px}
.kl .kl-btn.menuLine{width:100%;justify-content:flex-start;padding:11px 12px;font-size:14px;color:#40516b;gap:11px;margin:3px 0;font-weight:460}
.kl .kl-btn.menuLine[aria-current]{color:var(--blue);background:var(--wash);font-weight:620}
.kl .kl-btn.menuLine>small{margin-left:auto;font-size:12px;font-variant-numeric:tabular-nums}
.kl-menuText{display:flex;flex-direction:column;gap:2px}
.kl-truncate{overflow:hidden;text-overflow:ellipsis}
.kl-menuText small{font-size:12px;color:var(--muted);white-space:normal;overflow-wrap:anywhere}
.kl-leaves{padding-left:8px;margin:0 0 6px 13px;border-left:1px solid var(--line)}
.kl .kl-btn.leaf{padding:8px 10px;font-size:13px}
.kl .kl-btn.menuLine.root{font-size:16px;color:var(--ink);font-weight:630;border-radius:0;padding-bottom:15px;border-bottom:1px solid var(--line)}
.kl .leaf span{white-space:normal;overflow-wrap:anywhere}
.kl-rule{height:1px;background:var(--line);margin:16px 0}
.kl-title{margin-bottom:28px;gap:15px}
.kl-label{flex:1 1 190px}.kl-label p{margin-top:5px;font-size:13px}
.kl-filter{background:var(--soft);border-radius:9px;padding:9px 13px;margin-bottom:12px}
.kl-filter .kl-tabs{border:0}.kl-filter .kl-btn.tab{height:36px}
.kl-filter .kl-field{display:flex;flex-flow:row nowrap;align-items:center;white-space:nowrap;color:var(--muted);font-weight:400}
.kl-methods{gap:14px;grid-template-columns:repeat(3,minmax(0,1fr))}
.kl .kl-topicLine{display:grid;grid-template-columns:minmax(0,1fr) 16% 28% 11% 16px;align-items:center;gap:12px;text-align:left;padding:14px 10px;width:100%;font-size:14px;white-space:normal;border:none;border-radius:0}
.kl .kl-tableHead{color:var(--muted);font-size:13px;padding-block:9px}
.kl .kl-topicLine>:nth-child(4){text-align:right;font-variant-numeric:tabular-nums}
.kl .kl-btn.topicBlock{border-top:1px solid var(--line)}
.kl .kl-btn.topicBlock:hover{border-color:var(--line);background:var(--soft)}
.kl-topicLine small{font-size:13px}
.kl-folder{display:flex;align-items:center;gap:13px;font-size:15px}
.kl-folder .kl-badge{width:33px;height:33px;border-radius:8px}
.kl-folder svg{width:19px;height:19px;fill:color-mix(in srgb,currentColor 10%,transparent)}
.kl-leafList{position:relative;max-height:clamp(148px,calc(100vh - 485px),590px);overflow:auto;scrollbar-width:thin;overscroll-behavior:contain}
.kl-dialog .kl-leafList{max-height:max(146px,calc(100vh - 436px))}
.kl-leafList .kl-truncate{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}
.kl-leafList .kl-btn:focus-visible{outline-offset:-2px}
.kl-topic-head{padding:23px var(--pad) 0}
.kl-topic .kl-title{margin-bottom:12px}
.kl-topic .kl-label{display:flex;align-items:baseline;gap:15px;flex-wrap:wrap}
.kl-topic .tab small{background:#edf2f8;border-radius:6px;padding:1px 6px;font-size:12px}
.kl-topic .tab[aria-pressed=true] small{color:var(--blue);background:var(--wash)}
.kl-section .kl-mini-head{margin:0;padding:17px 0 15px;border-bottom:1px solid var(--line)}
.kl-section .kl-mini-head h2{display:flex;align-items:center;gap:10px;font-size:17px;min-height:28px}
.kl-section .kl-mini-head h2 svg{color:var(--blue)}
.kl-section .kl-mainLink{padding-block:17px}
.kl-byShape{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--gap);align-items:start}
.kl-byShape time{display:none}
.kl-byShape .kl-section{padding-inline:24px}
.kl-section.distributed .kl-mini-head h2 svg,.kl-section.distributed .kl-mainLink>svg{color:#007e76}
.kl-section.distributed .kl-mainLink>svg{background:#e6f7f3}
.kl-section.single{display:flex;align-items:center;padding-block:3px;gap:20px}
.kl-section.single .kl-mini-head{padding:0 19px 0 0;border:0;border-right:1px solid var(--line);flex-shrink:0}
.kl-section.single .kl-list{flex:1}
.kl-section.single .kl-mainLink>svg{display:none}
.kl-pager,.kl-pager-actions{display:flex;align-items:center;gap:9px;color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
.kl-pager{justify-content:space-between;flex-wrap:wrap;margin:12px 0 14px}
.kl-pager.bottom{margin:4px 0;padding-top:13px;border-top:1px solid var(--line)}
.kl-section .kl-pager{margin-block:14px}
.kl-pager-actions{gap:7px;white-space:nowrap}
.kl-pager .kl-btn.tiny{border:1px solid var(--line);height:30px;width:30px}
.kl-pager input{background:white;border:1px solid #ccd9e9;color:var(--ink);border-radius:7px;text-align:center;height:30px;width:46px;padding:0 3px;appearance:textfield}
.kl-pager input::-webkit-inner-spin-button,.kl-pager input::-webkit-outer-spin-button{appearance:none}
.kl-pager input:focus{outline:2px solid #81b4ff;outline-offset:1px}
.kl-pager.tree{justify-content:center;margin:8px 0}
.kl-pager.tree input{width:36px}
.kl-leaves .kl-search{width:100%}
.kl-paper{max-width:790px;margin-inline:auto;overflow-wrap:anywhere}
.kl-doc-title{justify-content:space-between;gap:20px;align-items:flex-start}
.kl-doc-title .kl-actions{flex:none;gap:10px}
.kl-doc-title .kl-btn.plain{color:var(--muted);flex-direction:row-reverse}
.kl-doc-meta{gap:14px;color:var(--muted);font-size:13px;flex-wrap:wrap;margin-top:10px}
.kl-doc-meta>span+span,.kl-doc-meta time{border-left:1px solid var(--line);padding-left:14px}
.kl-doc-meta .kl-warnText{margin-top:0;font-size:13px}
.kl-trial{padding:18px 0 10px;max-width:860px;min-width:0}
.kl-trial.kl-column,.kl-trial .kl-column{gap:14px}
.kl-trial .kl-note{margin:0}
.kl-trial .kl-head strong{overflow-wrap:anywhere}
.kl-trial .kl-head .kl-tag{max-width:50%;overflow:hidden;text-overflow:ellipsis}
.kl-trial .kl-head .kl-btn{min-height:30px;height:auto}
.kl-trial .kl-field{gap:5px}
.kl-trial-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px}
.kl-trial-fields.reply{grid-template-columns:min(100px,26%) minmax(0,1fr)}
.kl-trial .kl-field{min-width:0;overflow-wrap:anywhere}
.kl-trial .kl-field textarea{min-height:68px;resize:vertical}
.kl-trial .reply textarea{min-height:40px;height:40px}
.kl-trial .kl-field .kl-trial-json{min-height:212px;font-family:ui-monospace,monospace}
.kl-trial pre{font:13px/1.65 ui-monospace,monospace;overflow-wrap:anywhere;white-space:pre-wrap;max-height:320px;overflow:auto;margin:0}
.kl-trial .kl-trial-wire{padding:14px 18px;border-radius:9px;background:#f1f7ff;color:#27496d;border:1px solid #d8e8fd}
.kl-process-record{min-width:0;max-width:100%;color:var(--muted);font-size:13px}
.kl-process-record summary{cursor:pointer;font-weight:550;color:#315f8e;line-height:1.7}
.kl-process-record dl{display:grid;grid-template-columns:5em minmax(0,1fr);gap:6px 12px;margin:14px 0}
.kl-process-record dd{margin:0;overflow-wrap:anywhere;color:#243e5d}
.kl-process-record pre{border:1px solid var(--line);padding:12px 15px;border-radius:8px;background:var(--soft)}
.kl-trial-history{border-top:1px solid var(--line);padding-top:15px;color:var(--muted)}
.kl-trial-history summary{cursor:pointer;font-weight:550}
.kl-trial-history>div{display:grid;gap:10px;margin-top:12px;background:var(--soft);padding:14px;border-radius:10px;min-width:0}
.kl-trial-history .kl-btn{justify-self:start}
.kl-paper>.kl-tabs{margin-top:22px}.kl-paper>.kl-list{margin-top:12px}
.kl-details{overflow-wrap:anywhere}
.kl-details>.kl-actions:not(:empty){margin-top:22px}
.kl-details .danger{margin-top:24px}
.kl-details .kl-meta{margin:18px 0}
.kl-meta>div{display:flex;gap:14px;justify-content:space-between;font-size:13px;margin-top:10px}
.kl-meta dt{color:var(--muted);flex:none}.kl-meta dd{text-align:right}
.kl-meta+.kl-note{margin-top:22px}.kl-details summary{cursor:pointer;font-size:13px;margin-top:10px}
.kl .kl-anchor .kl-btn{display:block;white-space:normal;text-align:left;font-size:14px;padding:9px 0;color:#476385}
.kl-markdown{margin-top:27px;line-height:1.95;font-size:15px;color:#34465e;overflow-wrap:anywhere}
.kl-markdown :is(h2,h3,h4){margin:1.4em 0 .65em;color:var(--ink);scroll-margin:18px}
.kl-markdown h2{font-size:20px}.kl-markdown h3{font-size:18px}.kl-markdown h4{font-size:15px}
.kl-markdown p{white-space:pre-wrap;margin:.85em 0}
.kl-markdown> :first-child{margin-top:0}.kl-markdown strong{font-weight:650;color:var(--ink)}
.kl-markdown :is(ul,ol){padding-left:23px;margin:.85em 0}
.kl-markdown li+li{margin-top:6px}.kl-markdown li p{margin:0}
.kl-markdown :is(ol,ul) li::marker{color:#3373cc;font-weight:600}
.kl-markdown .kl-change{padding:10px 12px;margin:10px 0;border-radius:6px;background:#eaf9f1;border-left:3px solid #27a578}
.kl-markdown .kl-change.before{background:#fff0ed;border-color:#e38773}
.kl-change> :first-child{margin-top:0}.kl-change> :last-child{margin-bottom:0}
.kl-markdown blockquote{border-left:3px solid #93b8ee;background:#f5f9ff;padding:4px 14px;color:#476484;margin:1.1em 0;font-size:13.5px}
.kl-markdown code,.kl-inputs code{padding:2px 6px;background:var(--wash);color:#174e96;border-radius:4px}
.kl-markdown pre,.kl-capacity .kl-head{margin-bottom:12px}
.kl-capacity .kl-head span,.kl-capacity p{font-size:13px;color:var(--muted)}
.kl-capacity progress{display:block;accent-color:var(--blue);width:100%;height:12px;margin-bottom:12px}
.kl-capacity:has(.warn) progress{accent-color:#c27b16}
.kl-quality{padding:14px 16px;border:1px solid var(--line);border-radius:9px}
.kl-quality strong{margin-left:10px;font-size:14px}
.kl-quality p,.kl-checks{margin:8px 0 0;font-size:13px;line-height:1.6}
.kl-checks{display:flex;flex-wrap:wrap;gap:6px 18px;font-variant-numeric:tabular-nums}
.kl-trace{background:#f1f7ff;color:#27496d;border:1px solid #d8e8fd;border-radius:9px;padding:15px 18px}
.kl-markdown pre code{background:none;padding:0;color:inherit}
.kl-table{overflow:auto;margin:15px 0;border-radius:8px;border:1px solid var(--line)}
.kl-table table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.6}
.kl-table :is(td,th){text-align:left;vertical-align:top;padding:13px 17px}
.kl-table td{border-top:1px solid var(--line)}
.kl-table th{background:var(--soft);font-weight:620}
.kl-inputs,.kl-timeline{margin-top:16px}
.kl-kinds{display:flex;gap:9px;flex-wrap:wrap;padding:20px 0;border-bottom:1px solid var(--line)}
.kl .kl-btn.kind{padding:5px 9px;color:#556784;background:var(--soft);border:0;font-size:12px}
.kl .kl-btn.kind[aria-pressed=true]{color:#134fb7;background:#e1edff;font-weight:600}
.kl-commands{padding:0;list-style:none}.kl-step{min-width:26px}.kl-kind{align-self:flex-start}
.kl .kl-btn.flat.static{cursor:default;background:none}.kl .kl-btn.flat.static:hover{color:inherit;background:none}
.kl .kl-dialog textarea{min-height:90px}
.kl-editor summary,.kl-content summary{cursor:pointer;font-size:13px;color:var(--blue);margin-top:8px}
.kl-command,.kl-event{display:flex;align-items:baseline;gap:14px;padding:18px 0;border-bottom:1px solid var(--line);font-size:13px}
.kl-step{color:var(--muted);font-variant-numeric:tabular-nums}
.kl-kind{border-radius:5px;color:#275fab;background:var(--wash);padding:2px 6px;font-size:12px;flex:none}
.kl-command[data-kind=send] .kl-kind{background:#e5f6fc;color:#09638c}
.kl-command[data-kind=cleanup] .kl-kind{color:#9c5114;background:#fff4de}
.kl-command[data-kind=check] .kl-kind{color:#077057;background:#dff7ed}
.kl-event>strong{width:74px;color:var(--blue)}
.kl .kl-btn.method{position:relative;flex-direction:column;align-items:flex-start;padding:18px}
.kl-methods p{margin-top:4px;line-height:1.75}.kl-methods .method>svg{position:absolute;top:17px;right:16px}
.kl-grid{gap:21px 26px;margin:22px 0 30px}
.kl-field{display:flex;flex-direction:column;gap:7px;font-weight:550;font-size:14px}
.kl .kl-field :is(input,select,textarea),.kl-editor textarea{border:1px solid var(--pangea-control-border,#d4dfec);border-radius:9px;background:white;font-size:14px;padding:9px 12px;line-height:1.55;font-weight:400;color:var(--ink);width:100%}
.kl .kl-field :disabled{background:var(--soft);color:var(--muted)}
.kl textarea{resize:vertical;min-height:115px}.kl-editor textarea{min-height:245px}
.kl .kl-filter .kl-field select{width:auto;font-size:13px;padding:6px 10px}
.kl-file{margin:11px 0;display:flex;align-items:center;gap:12px;font-size:13px;flex-wrap:wrap}
.kl-file input{color:var(--muted)}
.kl-file input::file-selector-button{border-radius:8px;background:white;color:var(--blue);padding:7px 12px;margin-right:12px;border:1px solid var(--line);cursor:pointer}
.kl-editor .kl-limits{background:#f5f8fe;border-radius:11px;padding:14px 17px;overflow-wrap:anywhere}
.kl-editor .kl-limits summary{font-weight:540;font-size:14px;margin:0}
.kl-limits summary span{font-weight:400;color:var(--muted);margin-left:16px}
.kl-limits .kl-grid{margin:15px 0 0}
.kl-editor:has(.kl-limits)>.kl-grid{margin-bottom:17px}
.kl .kl-menu .kl-btn.menuLine{border-radius:10px}
.kl .kl-btn.method{border-radius:13px}
.kl .kl-editor .kl-end{gap:12px}
.kl .kl-markdown{line-height:1.85;color:#203651}
.kl .kl-markdown pre{border-radius:12px}
.kl .kl-table{border-radius:11px}
.kl-table tbody tr:hover{background:#f7faff}
.kl-editor .kl-title{padding-bottom:16px;border-bottom:1px solid var(--line)}
.kl-end{justify-content:flex-end;margin-top:22px;padding-top:16px;border-top:1px solid var(--line)}
.kl-trace{max-height:265px;overflow:auto;display:grid;gap:5px}
.kl-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:var(--muted);font-size:13px;padding:36px 20px;gap:9px}
.kl-empty strong{color:var(--ink);font-size:15px}.kl-empty>.kl-btn{margin-top:7px}.kl-empty svg{color:#7998c4}
.kl-toast,.kl-note{padding:11px 16px;background:#e9f3ff;color:#235791;font-size:13px;overflow-wrap:anywhere}
.kl-note{border-radius:8px;margin:13px 0;align-items:flex-start}.kl-note svg{margin-top:2px}
.kl-toast{padding:7px 24px;max-height:112px;overflow:auto;flex:none}
.kl-toast.error{background:#feeef0;color:#962a35}
.kl-note.warn{background:#fff5de;color:#844b12}.kl-warnText{font-size:12.5px;color:#925018;margin-top:10px}
.kl-dialog{border:1px solid var(--line);width:510px;max-width:calc(100vw - 44px);max-height:calc(100vh - 56px);overflow:auto;overscroll-behavior:contain;border-radius:19px;box-shadow:var(--pangea-dialog-shadow,0 24px 90px #14223c30);padding:clamp(19px,3vh,28px);color:var(--ink)}
.kl-dialog::backdrop{background:var(--pangea-veil,#18284480);backdrop-filter:blur(3px)}
.kl-dialog p{line-height:1.75;margin:14px 0;color:#455774;overflow-wrap:anywhere}
@container kl (max-width:1080px){
 .kl-page,.kl-nav{--edge:32px;--gap:20px;--pad:24px}
 .kl .kl-btn.category{gap:11px;padding-left:8%}
 .kl-panels.has-menu{grid-template-columns:200px minmax(0,1fr)}
 .kl .kl-topicLine{gap:8px;padding-inline:6px}
 .kl-heroText{padding:32px;width:68%}
 .kl-nav nav{gap:2px}
 .kl-methods{grid-template-columns:1fr}
 .kl .kl-btn.method{flex-direction:row;align-items:center;padding-right:40px}
}
@container kl (max-width:960px){
 .kl-panels.has-menu{grid-template-columns:minmax(0,1fr);gap:16px}
 .kl-menu{display:flex;flex-wrap:wrap;position:static;overflow:auto;max-height:none;padding:8px;gap:6px}
 .kl-menu .kl-mini-head,.kl-menu .kl-rule,.kl-menu .kl-btn small,.reading .kl-menu{display:none}
 .kl-menu .kl-tree{display:contents}
 .kl-menu .kl-btn.menuLine{margin:0;flex:none;width:auto;padding:9px 11px}
 .kl .kl-btn.tree-toggle{display:flex}
 .kl-compare.pair{grid-template-columns:1fr}
 .kl-categories{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:12px}
 .kl .kl-btn.category:nth-child(odd){padding-left:4px}
 .kl .kl-btn.category:nth-child(3):before{display:none}
 .kl-hero img{object-fit:contain}
 .kl-heroText{width:70%}
 .kl-topic-head .kl-search{width:205px}
 .kl-sync{gap:9px}

 .kl-search.large input{font-size:14px}
 .kl-nav nav{gap:2px}
 .kl-trail{margin-bottom:20px}
 .kl-doc-title{gap:12px}
}
@container kl (max-width:880px){
 .kl-byShape{grid-template-columns:1fr}
 .kl-byShape time{display:block}
}
@container kl (max-width:760px){
 .kl-page,.kl-nav{--edge:16px;--gap:16px;--pad:18px}
 .kl-nav nav svg,.kl-menu .menuLine svg{display:none}
 .kl-paper>.kl-tabs{gap:23px}
 .kl .kl-nav nav .kl-btn.nav{padding-inline:9px}
 .kl-sync{gap:6px}.kl-role span{display:none}.kl .kl-role{padding:6px}
 .kl-trail{gap:8px;margin-bottom:17px}
 .kl-crumbs{gap:4px;padding-left:10px}.kl-crumbs span{gap:4px}
 .kl-page{padding-top:14px}.kl-page:not(:has(>.kl-trail)){padding-top:25px}
 .kl-hero img{display:none}.kl-heroText{width:100%;padding:28px}
 .kl-hero h1,.kl h1{font-size:24px}
 .kl-categories{row-gap:4px}
 .kl-spaces{padding-block:14px}
 .kl-spaces .kl-head{margin-bottom:7px}
 .kl-topic-head{padding-top:16px}
 .kl-panels.reading>.kl-content{padding-inline:12px}
 .kl .kl-filter .kl-field select{padding-inline:6px}
 .kl-catalog .kl-filter .kl-actions{gap:13px}
 .kl-filter .kl-tabs{gap:14px}
 .kl-filter .kl-btn.tab{height:34px}
 .kl-mainLink time,.kl-list .flat time{display:none}
 .kl-tabs{gap:20px}.kl .kl-btn.tab{font-size:14px;height:46px}
 .kl-grid{grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
 .kl-paper>.kl-tabs{margin-top:13px}.kl-markdown{margin-top:20px}
 .kl-topic .kl-rowTitle{flex-direction:column-reverse;align-items:stretch}
 .kl-topic .kl-search{width:100%}
}
@container kl (max-width:540px){
 .kl-page,.kl-nav{--edge:18px;--pad:16px}
 .kl .kl-nav nav .kl-btn.nav{font-size:13px;padding-inline:8px}
 .kl-sync{gap:2px}
 .kl-crumbs span:not(:last-child),.kl-crumbs span:last-child svg,.kl-nav .kl-history .tiny:disabled{display:none}
 .kl-topics{gap:12px}.kl-heroText{padding:20px}
 .kl-search.large button{padding-inline:15px}
 .kl .kl-btn.category{padding:10px;gap:6px;font-size:14px}
 .kl-badge,.kl-categories .kl-badge{width:34px;height:34px}
 .kl .kl-topicLine{grid-template-columns:minmax(0,1fr) 30% 15% 12px}
 .kl-topicLine>:nth-child(2){display:none}
 .kl-section.single{gap:8px}
 .kl-section.single .kl-mini-head{padding-right:10px}
 .kl-section.single h2 svg{display:none}
 .kl-byShape .kl-section{padding-inline:var(--pad)}
 .kl .kl-mainLink>svg{display:none}
 .kl .kl-tabs .tab small{display:none}
 .kl-tabs{gap:14px}.kl .kl-btn.tab{font-size:13px}
 .kl-doc-title{flex-wrap:wrap}.kl-doc-meta{gap:9px}
 .kl .kl-mainLink,.kl .kl-btn.flat{gap:10px}
 .kl-home .kl-row>.tiny,.kl-topic .kl-row>.tiny{margin:0}
}
/* The page stack moves as one book. Typing opens the top spread a little farther. */
.kl .kl-hero {
  background:linear-gradient(106deg,#e7f2ff 0%,#dfedff 58%,#cfe6ff); isolation:isolate; overflow:hidden;
}
.kl .kl-book { position:absolute; inset:0; pointer-events:none; perspective:900px }
.kl .kl-hero .kl-book img { inset-block:0; user-select:none; transform-origin:55.7% 63% }
.kl .kl-hero .kl-book img:nth-child(n+2) { mask-image:none }
.kl .kl-library-title { color:#264663 }
.kl .kl-search.large { border-color:#bed8fa; outline:none; box-shadow:0 5px 18px #4579bc10 }
.kl .kl-search.large:focus-within { border-color:#428aff; box-shadow:0 0 0 3px #2f82f527,0 4px 18px #2175eb14 }
.kl .kl-search.large svg { color:#6686af }
.kl .kl-search.large:focus-within svg { color:#0667da }
.kl .kl-search.large button { box-shadow:inset 0 1px #ffffff54,0 3px 6px #106ec92b }
.kl .kl-nav nav { background:#e7effa }
.kl .kl-nav .kl-sync { font-variant-numeric:tabular-nums }
.kl .kl-hero .kl-heroText { padding-inline:clamp(22px,3.6cqi,38px) }
.kl .kl-card,.kl .kl-menu,.kl .kl-feed,.kl .kl-spaces { border-color:#dce7f6; box-shadow:0 3px 12px #38618d06 }
.kl .kl-dialog::backdrop { background:#2048743d; backdrop-filter:blur(2px) }
.kl .kl-dialog { border-radius:18px; box-shadow:0 18px 54px #26548724; overscroll-behavior:contain }
.kl .kl-dialog .kl-head { margin-bottom:18px }
.kl .kl-btn.category { padding-block:11px; min-height:69px; gap:clamp(8px,1.05cqi,16px) }
.kl .kl-btn.category:is(:hover,:focus-visible) strong { color:#0a5ecc }
.kl .kl-stack small { color:#547094 }
.kl .kl-empty { line-height:1.65; color:#5b7495 }
.kl .kl-empty>svg { width:48px; height:48px; padding:10px; border-radius:15px; box-sizing:border-box; background:#eaf4ff; color:#337fdf }
.kl .kl-btn.tab { font-weight:520 }
.kl .kl-list .kl-row { transition:background-color .18s ease }
.kl .kl-list .kl-row:hover { background:#f5faff }
.kl .kl-btn.method .kl-stack p { font-size:13px; line-height:1.7; color:#486687 }
.kl .kl-btn.method:focus-visible, .kl .kl-btn.method:not(:disabled):hover { border-color:#82b8ff; box-shadow:0 4px 12px #386caa10 }
.kl .kl-btn.method:hover .kl-begin { color:#045cc8 }
.kl .kl-steps { font-variant-numeric:tabular-nums }
.kl .kl-toast { border-color:#c8e0ff; border-radius:12px }
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .kl {
    & .kl-hero .kl-book img {
      transition:transform .48s cubic-bezier(.17,.8,.22,1),filter .4s;
    }
    & .kl-hero:is(:hover,:focus-within) { --kl-open:-6px; --kl-angle:14deg }
    & .kl-hero:focus-within { --kl-open:-10px; --kl-angle:31deg }
    & .kl-hero .kl-book img:first-child { transform:translate(calc(var(--kl-x,0px) * -.4),calc(var(--kl-y,0px) * -.4)) }
    & .kl-hero .kl-book img:nth-child(2) {
      transform:translate(var(--kl-x,0px),calc(var(--kl-y,0px) + var(--kl-open,0px)));
      filter:drop-shadow(0 6px 6px #1e6cbd2b)
    }
    & .kl-hero .kl-book img:nth-child(3) {
      transform:translate(var(--kl-x,0px),calc(var(--kl-y,0px) + var(--kl-open,0px))) rotate3d(.18,1,0,var(--kl-angle,0deg));
      filter:drop-shadow(0 3px 2px #3e7dd631)
    }
    & .kl-hero .kl-book img:nth-child(4) {
      transform:translate(var(--kl-x,0px),calc(var(--kl-y,0px) + var(--kl-open,0px))) rotate3d(.18,1,0,var(--kl-angle,0deg)) translateY(calc(var(--kl-open,0px) * -.35));
      transition-delay:.035s
    }
    & :is(.kl-search.large,.kl-search.large svg,.kl-badge,.kl-btn.method svg,.kl-btn.category svg,.kl-begin svg) {
      transition:color .2s,transform .32s cubic-bezier(.2,.78,.3,1),background-color .2s,box-shadow .26s,border-color .22s;
    }
    & .kl-search.large:focus-within svg { transform:rotate(-12deg) scale(1.08) }
    & .kl-btn:is(.category,.method):is(:hover,:focus-visible) .kl-badge { transform:translateY(-2px) }
    & .kl-btn:is(.category,.method):is(:hover,:focus-visible) .kl-badge svg { transform:scale(1.085) rotate(-5deg) }
    & .kl-btn.method:hover :is(.kl-begin svg,svg:last-child:not(.kl-badge svg)) { transform:translateX(3px) }
    & .kl-btn.tab[aria-pressed=true]::after { animation:kl-underline .23s cubic-bezier(.18,.76,.32,1) }
    & :is(.kl-home>.kl-spaces,.kl-home>.kl-feed,.kl-panels>.kl-content,.kl-page>.kl-card,.kl-empty>svg,.kl-stepBody) { animation:kl-arrive .31s cubic-bezier(.18,.8,.32,1) }
    & .kl-home>.kl-feed { animation-delay:.06s }
  }
  @keyframes kl-underline { from { scale:.28 1; opacity:.35 } }
  @keyframes kl-arrive { from { opacity:.62; translate:0 5px } }
}
`
