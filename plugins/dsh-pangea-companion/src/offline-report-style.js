// Embedded in saved documents. Keep navigation, zoom and printing functional
// with scripts and all external resources disabled.
export const reportStyle = `
* { box-sizing:border-box }
html { color-scheme:light; background:#f1f6fe; scroll-padding-top:75px }
body { max-width:1152px; margin:auto; padding:0 24px 40px; color:#324f72; overflow-wrap:anywhere;
  font:15px/1.72 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif }
a { color:#095ec7; text-underline-offset:4px; text-decoration-color:#a0cafa }
a:hover { color:#074ca0; text-decoration-color:currentColor }
:focus-visible { outline:2px solid #2173da; outline-offset:3px }
h1,h2,figcaption { font-weight:660; line-height:1.45; color:#18365f; margin:0 }
h1 { font-size:clamp(22px,3vw,30px); letter-spacing:-.02em }
h2 { font-size:20px }
p { margin:8px 0 }
header,section,.paper { padding:clamp(16px,3vw,31px); background:white; border:1px solid #d9e7f9;
  border-radius:16px; margin:16px 0; box-shadow:0 2px 6px #31579705 }
header { background:radial-gradient(ellipse at 100% 0,#d0f8f5,transparent 46%),
  linear-gradient(120deg,#fff,#ecf5ff 85%) }
#run-summary { font-variant-numeric:tabular-nums }
#run-summary p:last-child { color:#0c579b; margin-top:15px; font-weight:620 }
nav { display:flex; align-items:center; position:sticky; top:0; z-index:2; gap:20px; padding:14px 3px;
  border-bottom:1px solid #d3e3f9; background:#f1f6fefa; font-size:14px }
nav strong { color:#16467e; letter-spacing:.06em; margin-right:auto }
nav a { text-decoration:none; font-weight:570 }
nav a:hover { text-decoration:underline }
section:target { border-color:#8ebffc; box-shadow:0 0 0 3px #dcecff }
#modules > ul { display:grid; gap:9px; grid-template-columns:repeat(auto-fit,minmax(min(270px,100%),1fr)); padding:0; list-style:none }
#modules > ul > li { border:1px solid #dfebfc; border-radius:10px; padding:14px; font-weight:630; color:#1b406d }
#modules li ul { margin-top:5px; padding-left:1.2em; color:#49698a; font-weight:400; font-size:14px }
li::marker { color:#3984df }
details { margin-top:14px; font-size:14px }
summary { cursor:pointer; border-radius:9px; color:#285581; background:#f2f7ff; padding:10px 14px; font-weight:560 }
summary:hover { background:#e5f0ff }
summary::marker { color:#1b70d6 }
pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#f5f8fd; padding:16px; border-radius:10px;
  font:13px/1.72 ui-monospace,"SFMono-Regular",Consolas,monospace }
.diagnostic { color:#824813; background:#fff3da }
figure { margin:18px 0 0; display:grid; grid-template-columns:1fr auto; align-items:center; gap:10px }
figure > :not(label,figcaption) { grid-column:1/-1; min-width:0 }
figcaption { font-size:16px }
label { color:#275684; cursor:pointer; display:inline-flex; gap:6px; align-items:center; font-size:14px }
label input { accent-color:#146de4; width:16px; height:16px }
.diagram { overflow:auto; overscroll-behavior-inline:contain; background:#f8fbff; border:1px solid #deebf9; border-radius:11px }
img { display:block; max-width:100%; margin:auto; height:auto }
figure:has(:checked) img { max-width:none }
section footer { text-align:right; margin-top:15px; font-size:14px }
section footer a { padding:6px 0 6px 20px }
#checks pre { font-size:13px; margin-bottom:0 }
@media(max-width:600px) {
  body { padding:0 11px 26px; font-size:14px }
  nav { font-size:13px; gap:12px }
  header,section,.paper { margin:10px 0; border-radius:12px }
  h2 { font-size:17px }
  pre { padding:11px }
}
@media(prefers-reduced-motion:no-preference) {
  html { scroll-behavior:smooth }
  section,summary,a { transition:background-color .24s,border-color .4s,box-shadow .42s,color .19s }
}
@page { size:auto; margin:15mm }
@media print {
  html { background:white }
  body { max-width:none; padding:0; font-size:10.5pt }
  h1 { font-size:19pt }
  h2 { font-size:15pt }
  nav,section footer,figure label,details:not([open]) { display:none }
  header,section,.paper,section:target { background:white; border:none; border-radius:0; box-shadow:none; margin:0; padding:0 0 6mm }
  h2,figcaption,summary { break-after:avoid }
  #modules > ul { display:block }
  #modules > ul > li { margin:0 0 2mm; break-inside:avoid; padding:8px 14px }
  section { break-before:page }
  figure { display:block; margin:5mm 0; break-inside:avoid }
  .diagram { overflow:visible; margin-top:3mm; border:none }
  .diagram img,figure:has(:checked) img { max-width:100%; max-height:65vh; width:auto; height:auto; object-fit:contain }
  #checks { break-inside:avoid }
  pre,#checks pre { font-size:9pt; line-height:1.52; padding:9px }
}
`

export const sourceStyle = `
body { color:#294769; max-width:1000px; padding:0 20px; margin:24px auto; font:15px/1.7 system-ui,sans-serif }
h1 { overflow-wrap:anywhere; font-size:20px; color:#173559 }
pre { font:14px/1.7 ui-monospace,Consolas,monospace; background:#f3f8ff; padding:16px;
  white-space:pre-wrap; overflow-wrap:anywhere; border-radius:12px }
span { scroll-margin-top:18vh }
span:target { color:#15529d; background:#cfe6ff }
`
