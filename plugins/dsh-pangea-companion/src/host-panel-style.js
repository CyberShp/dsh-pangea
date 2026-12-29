export const hostPanelStyle = `
  .hp-panel {
    --hp-cols:minmax(0,1fr) 54px repeat(2,minmax(0,1fr));
    width:100%; min-width:0; font-variant-numeric:tabular-nums;
  }
  .hp-panel[data-profile="1288H-V6"] { --hp-cols:repeat(3,minmax(0,1fr)) minmax(92px,.68fr); }
  .hp-panel .hp-frame {
    display:grid; grid-template-columns:var(--hp-cols);
    grid-template-areas:"s1 vent s4 s7" "s2 vent s5 s8" "s3 vent s6 psu" "nic1 admin nic2 psu";
    min-width:630px; gap:5px 12px; padding:9px; border:1px solid #777a7e; border-radius:5px;
    background:linear-gradient(115deg,#c9cbcd,#a5a7aa 52%,#c4c6c8);
    box-shadow:inset 0 1px #f8f8f8,inset 0 -2px #8a8c90,0 1px 2px #1b477124;
  }
  .hp-panel .hp-frame[data-height="1U"] {
    grid-template-areas:"s1 s2 s3 psu" "nic1 admin nic2 psu";
  }
  .hp-panel .hp-bay {
    min-width:0; display:flex; flex-direction:column; justify-content:center;
    padding:4px 6px; color:#25292f; background:linear-gradient(#fafafa,#f1f1f1 38%,#e4e5e6);
    border:1px solid #67696c; border-radius:3px; box-shadow:inset 0 1px white,inset 0 -2px #c5c7c9,0 1px #ffffff8c;
  }
  .hp-panel .hp-bay[data-known=false] {
    min-height:26px; background:linear-gradient(#e5e6e7,#d5d6d7); color:#365270;
    box-shadow:inset 0 1px #f7f7f7,inset 0 -2px #c0c1c3,0 1px #ffffff8c;
  }
  .hp-panel .hp-label { display:flex; align-items:center; gap:6px; line-height:15px; font-size:11px; }
  .hp-panel .hp-label b { max-width:100%; flex-shrink:0; font-weight:600; }
  .hp-panel .hp-label span { color:#454b52; margin-inline-start:auto; }
  .hp-panel .hp-label :is(b,span) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .hp-panel .hp-label i {
    flex:1; height:12px; background:radial-gradient(#575a5e 1px,transparent 1.4px) 50% / 5px 5px;
  }
  .hp-panel .hp-vent {
    grid-area:vent; border:3px solid #d5d6d7; border-radius:3px;
    background:linear-gradient(#d5d6d7 1.5px,transparent 1.5px) center/7px 7px,
      linear-gradient(90deg,#d5d6d7 1.5px,transparent 1.5px) center/7px 7px,#284663;
    box-shadow:0 0 0 1px #737679,0 2px 0 #ececec;
  }
  .hp-panel .hp-admin,.hp-panel .hp-power {
    display:flex; align-items:center; justify-content:center; color:#365270; text-align:center;
    border:1px solid #67696c; background:linear-gradient(#eee,#d1d2d4); box-shadow:inset 0 1px white,0 1px #ffffff8c;
    border-radius:3px; gap:3px; padding:3px; font:500 10px/1.35 "Segoe UI","Microsoft YaHei UI",sans-serif;
  }
  .hp-panel .hp-admin { grid-area:admin; flex-direction:column; }
  .hp-panel .hp-admin div { display:flex; gap:2px; }
  .hp-panel .hp-admin i { width:11px; height:9px; border:1px solid #696c70; background:#284663; box-shadow:0 1px white; }
  .hp-panel .hp-admin i:last-child { background:#4385b6; border-color:#2d5e83; width:15px; border-radius:2px; }
  .hp-panel .hp-power {
    grid-area:psu; gap:8px; justify-content:space-around;
    background:linear-gradient(90deg,#888a8d 1px,#fafafa 1px) center/2px 100% no-repeat,linear-gradient(#eee,#d1d2d4);
  }
  .hp-panel .hp-power div { display:grid; justify-items:center; gap:3px; position:relative; }
  .hp-panel .hp-power i {
    position:relative; width:29px; height:29px; border:1px solid #626466; border-radius:50%; box-shadow:0 1px 0 white;
    background:radial-gradient(circle,#e4e5e6 0 27%,#595c5e 28% 32%,transparent 33%),repeating-conic-gradient(#284663 0deg 66deg,#d5d6d7 68deg 90deg);
  }
  .hp-panel .hp-power i::after {
    content:""; position:absolute; top:11px; left:-3px; right:-3px; height:5px; border-radius:1px;
    background:linear-gradient(#fafafa,#a4a5a7); box-shadow:0 0 0 1px #636568;
  }
  .hp-panel .hp-frame[data-height="2U"] .hp-power div { padding-right:28px; }
  .hp-panel .hp-frame[data-height="2U"] .hp-power i { transform:scale(1.15); }
  .hp-panel .hp-frame[data-height="2U"] .hp-power div::after {
    content:""; position:absolute; top:2px; right:1px; width:20px; height:25px; border-radius:2px;
    background:linear-gradient(#d4d5d6,#d4d5d6) 50% 25% / 4px 2px no-repeat,
      linear-gradient(#d4d5d6,#d4d5d6) 28% 68% / 2px 5px no-repeat,
      linear-gradient(#d4d5d6,#d4d5d6) 72% 68% / 2px 5px no-repeat,#284663;
    box-shadow:0 0 0 1px #686a6c,0 2px white;
  }
  .hp-panel .hp-face.mt-face {
    display:grid; gap:3px; align-items:center; min-width:0; margin-top:2px;
    --hp-short:min(var(--hp-min-port,38px),calc(25% - 2.5px));
    grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--hp-port-width,var(--hp-short))),1fr));
  }
  .hp-panel .hp-bay:has([aria-pressed=true]) { border-color:var(--pangea-link,#075fd4); box-shadow:0 0 0 1px var(--pangea-link,#075fd4),inset 0 1px white; }
  .hp-panel .hp-more { margin-top:3px; }
  .hp-panel .hp-groups { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,183px),1fr)); gap:3px 12px; }
  .hp-panel .hp-missing,.hp-panel .hp-guide { color:#576e85; font-size:11px; line-height:1.4; }
  .hp-panel .hp-missing { color:#494d54; }
  .hp-panel .hp-guide { padding:3px 0; }
  .hp-panel .hp-more .hp-guide { font-weight:550; color:#365a55; }
`
