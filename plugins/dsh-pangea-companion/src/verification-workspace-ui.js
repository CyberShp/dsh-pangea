// Shared by the live verification and fault injection workspaces. All artwork
// is local and decorative. Task state comes only from the visible labels.
const paths = {
  play: 'M6 4v16l14-8Z',
  stop: 'M5 5h14v14H5z',
  list: 'M4 6h1m3 0h12M4 12h1m3 0h12M4 18h1m3 0h12',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  server: 'M4 3h16q1 0 1 1v6H3V4q0-1 1-1ZM3 14h18v6q0 1-1 1H4q-1 0-1-1ZM6.5 6.5h.1m-.1 11h.1m7.4-11h3m-3 11h3',
  array: 'M3 6C3 1.5 21 1.5 21 6S3 10.5 3 6Zm0 0v12c0 4.5 18 4.5 18 0V6M3 12c0 4.5 18 4.5 18 0',
  switch: 'M3 5h18q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V6q0-1 1-1Zm3 5h12m-3-2.5L18 10l-3 2.5M18 14H6m3-2.5L6 14l3 2.5',
  topology: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  save: 'M4 3h13l4 4v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 3v6h9V3M7 21v-8h10v8',
  undo: 'M8 5 3 10l5 5M3 10h11a6 6 0 0 1 6 6v2',
  fit: 'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M8 9h8v6H8z',
  minus: 'M5 12h14',
  panel: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1Zm5 0v16',
  cable: 'M5 3v4m4-4v4M3 7h8v2a4 4 0 0 1-8 0ZM7 13v2a4 4 0 0 0 4 4h2a4 4 0 0 0 4-4v-4m-4 0h8V7a4 4 0 1 0-8 0Zm2 0v3m4-3v3',
  cursor: 'M4 3l6 17 2.9-7.1L20 10 4 3Zm9 10 7 7',
  pen: 'M4 16 16 4l4 4L8 20l-5 1 1-5Zm10-10 4 4',
  checked: 'M5 12l4.5 4.5L19 7',
  add: 'M12 5v14M5 12h14',
  back: 'M20 12H4m6-6-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  next: 'm9 6 6 6-6 6',
  refresh: 'M20 5v5h-5M4 19v-5h5M20 10a8.1 8.1 0 0 0-14.8-2.5M4 14a8.1 8.1 0 0 0 14.8 2.5',
  book: 'M5 19V6a3 3 0 0 1 3-3h11v14H8a2 2 0 1 0 0 4h11M10 7h5M17 17v4',
  expert: 'M13 3c-.6 5.5-2.4 7.3-8 8 5.6.7 7.4 2.6 8 8 .6-5.4 2.4-7.3 8-8-5.6-.7-7.4-2.5-8-8ZM5 16v5m-2.5-2.5h5',
  host: 'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM8 21h8m-4-4v4',
  link: 'M8.5 10.5 6 13a4 4 0 1 0 5.5 5.8l3.1-3.2a4 4 0 0 0 0-5.6M15.5 13.5 18 11a4 4 0 1 0-5.5-5.8L9.4 8.4a4 4 0 0 0 0 5.6',
  branch: 'M6 8v8M3 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M18 9c0 6-9 2-11 7',
  box: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  time: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2',
  search: 'M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0M16 16l5 5',
  filter: 'M3 7h3m5 0h10 M3 17h10m5 0h3 M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13q0 1 1 1h8q1 0 1-1l1-13M10 11v6m4-6v6',
}
export function deskIcon(h, name, size = 17) {
  return h('svg', { className: 'vd-icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: paths[name] }))
}

// A single projection for the optical scanner and the layered patch. Keep
// bevels, reflections and shadow within the viewBox even in a narrow pane.
function instrument(scanner) {
  const gradient = (id, colors, diagonal = false) =>
    `<linearGradient id="${id}" x2="1" y2="${diagonal ? 1 : 0}">${colors.map((color, i) =>
      `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('')}</linearGradient>`
  const tile = 'M-94 -9 -16 -49 Q0 -57 16 -49 L94 -9 Q111 0 94 9 L16 49 Q0 57 -16 49 L-94 9 Q-111 0 -94 -9Z'
  const edge = 'M-102.5 0 Q-102.5 5 -94 9 L-16 49 Q0 57 16 49 L94 9 Q102.5 5 102.5 0'
  const layer = (y, face, rim, depth) => `
    <g transform="translate(0 ${y})">
      <path d="${edge}v${depth}q0 5-8.5 9l-78 40q-16 8-32 0l-78-40q-8.5-4-8.5-9Z" fill="url(#${rim})"/>
      <path d="${edge}" transform="translate(0 ${depth - 1})" fill="none" stroke="#fff" opacity=".55"/>
      <path d="${tile}" fill="url(#${face})" stroke="#fff" stroke-width="1.25"/>
      <path d="${tile}" transform="scale(.953)" fill="none" stroke="#fff" stroke-opacity=".52"/>
    </g>`
  // Separate plates share a viewBox so the assembly scales without redrawing
  // gradients and filters during pointer movement or an active scan.
  const frame = (drawing) => 'url("data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 342 248" fill="none">
    <defs>
      ${gradient('glass',['#effaff','#ffffff','#b3d7ff','#f1fbff','#ffffff'], true)}
      ${gradient('rim',['#add2fb','#fcffff','#c8e3ff','#87b7f4','#ffffff','#91bff5','#639dea','#badfff','#f5ffff'])}
      ${gradient('blue',['#b7edff','#78c8ff','#2875fc','#1145dc','#116cff'], true)}
      ${gradient('cobalt',['#1372fa','#4aaaff','#1165f8','#1e56dd','#79c3ff','#0438cd','#092ec0','#205df7','#7dc8ff'])}
      ${gradient('lens',['#b9f9ff','#289aff','#326dff','#0c46d9'],true)}
      ${gradient('shine',['#e6fcff','#ffffff','#a5ffff'],true)}
      <filter id="shadow" x="-60%" y="-150%" width="220%" height="400%"><feGaussianBlur stdDeviation="10"/></filter>
      <filter id="frost" x="-60%" y="-100%" width="220%" height="300%"><feGaussianBlur stdDeviation="4"/></filter>
      <pattern id="lines" width="48" height="24" patternUnits="userSpaceOnUse"><path d="m0 0 48 24m0-24L0 24" stroke="#89b8ed" opacity=".32" stroke-width=".7"/></pattern>
      <radialGradient id="fade"><stop offset=".38" stop-color="white"/><stop offset="1"/></radialGradient>
      <mask id="fadeGrid"><ellipse cx="171" cy="145" rx="170" ry="102" fill="url(#fade)"/></mask>
    </defs>
    ${drawing}
  </svg>`) + '")'
  const plate = drawing => frame('<g transform="translate(171 121)">' + drawing + '</g>')
  return {
    base: frame(`
    <path d="M0 0H342V248H0Z" fill="url(#lines)" mask="url(#fadeGrid)"/>
    <g transform="translate(171 121)">
      <path d="${tile}" fill="#2f65c4" opacity=".33" transform="translate(5 62)" filter="url(#shadow)"/>
      ${layer(40,'glass','rim',13)}
      <path d="${tile}" transform="translate(0 32) scale(.87)" fill="#347cfb" opacity=".6" filter="url(#shadow)"/>
    </g>`),
    core: plate(`
      ${layer(13,'blue','cobalt',12)}
      <path d="${edge}" transform="translate(0 17)" stroke="#80eaff" stroke-opacity=".55"/>
      <g transform="translate(-73 35) skewY(27)" fill="#c9ffff"><rect width="13" height="2.3" rx="1"/><rect x="16" width="3" height="2.3" rx="1"/></g>`),
    deck: plate(scanner ? `
        ${layer(-11,'glass','rim',9)}
        <ellipse cy="-8" rx="73" ry="38" fill="#1e66fd" opacity=".4" filter="url(#frost)"/>
        <path d="M-73-17a73 38 0 0 0 146 0v10A73 38 0 0 1-73-7Z" fill="url(#rim)"/>
        <ellipse cy="-17" rx="73" ry="38" fill="url(#glass)" stroke="white" stroke-width="1.5"/>
        <ellipse cy="-17" rx="62" ry="32" fill="url(#lens)" stroke="white" stroke-width="2"/>
        <g stroke="#fff"><ellipse cy="-17" rx="52" ry="26" opacity=".5"/><ellipse cy="-17" rx="31" ry="16" opacity=".48"/>
          <path d="M-48 -17h23l8-7 10 17L7-33l9 16h30" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        </g>` : `
        ${layer(-17,'glass','rim',10)}
        <path d="${tile}" transform="translate(0 -23) scale(.76)" fill="#1e65eb" opacity=".38" filter="url(#shadow)"/>`),
    cap: plate(scanner ? `
        <path d="M-60-17V-53a60 30 0 0 1 120 0v36a60 30 0 0 1-120 0" fill="url(#shine)" fill-opacity=".19" stroke="#f9ffff" stroke-width="1.2"/>
        <ellipse cy="-53" rx="60" ry="30" stroke="white" stroke-width="2" fill="url(#glass)" fill-opacity=".31"/>
        <ellipse cy="-53" rx="53" ry="26" stroke="#67aaff" stroke-width="1" stroke-dasharray="1 4"/>
        <path d="M-39-30v36M42-32V5" stroke="#fff" stroke-width="5" opacity=".38"/>` : `
        ${layer(-41,'blue','cobalt',12)}
        <g transform="translate(0 -41) matrix(1 .51 -1 .51 0 0)" stroke="url(#shine)" stroke-width="5.7" stroke-linecap="round">
          <path d="M-16-14v31m32-30v5q0 12-15 12h-4q-13 0-13 12"/>
          <circle cx="-16" cy="-21" r="7"/><circle cx="-16" cy="23" r="7"/><circle cx="16" cy="-20" r="7"/>
        </g>
        <path d="M-91-47l77-40q14-7 28 0l58 30-141 30-22-11q-9-4 0-9" fill="white" opacity=".16"/>`),
  }
}

const artwork = { live: instrument(true), patch: instrument(false) }

function light(h, kind) {
  const halo = (x, y, r) => h('circle', { className: 'vd-halo', cx: x, cy: y, r })
  return h('svg', { className: 'vd-light', viewBox: '0 0 342 248', fill: 'none', stroke: '#dfffff', strokeWidth: 2 },
    kind === 'live'
      ? h('g', { transform: 'translate(171 68) scale(1 .5)' },
          h('g', { className: 'vd-radar' },
            h('path', { d: 'M0 0L-12-58A59 59 0 0 1 59 0Z', fill: '#39ccff', opacity: .22, stroke: 'none' }),
            h('path', { d: 'M0 0L44-39A59 59 0 0 1 59 0Z', fill: '#53ecff', opacity: .52, stroke: 'none' }),
            h('path', { d: 'M0 0H59', stroke: '#f2ffff', strokeWidth: 3 }),
            h('circle', { cx: 59, r: 4, fill: '#078afa', stroke: '#fff' })),
          halo(0, 0, 58))
      : h('g', { transform: 'translate(171 80) matrix(1 .51 -1 .51 0 0)' },
          h('path', { className: 'vd-signal', d: 'M-16 22V16Q-16 4-3 4H1Q16 4 16-8V-20',
            pathLength: 100, stroke: '#59fbff', strokeWidth: 5, strokeLinecap: 'round' }),
          halo(16, -20, 9), halo(-16, 23, 9)))
}

function tiltArt(event) {
  if (event.pointerType !== 'mouse' || globalThis.document?.documentElement?.dataset?.pangeaMotion === 'quiet' || !globalThis.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return
  const el = event.currentTarget
  const rect = el.getBoundingClientRect()
  el.style.setProperty('--vd-yaw', ((event.clientX - rect.left) / rect.width - .5) * 20 + 'deg')
  el.style.setProperty('--vd-pitch', (.5 - (event.clientY - rect.top) / rect.height) * 14 + 'deg')
}

export function deskArt(h, kind, selection) {
  const layers = artwork[kind]
  const plane = (name, detail) => h('span', { className: 'vd-plane vd-' + name, style: { backgroundImage: layers[name] } }, detail)
  return h('span', { className: 'vd-art', 'aria-hidden': true, key: selection, onPointerMove: tiltArt,
    style: { backgroundImage: layers.base } },
    h('span', { className: 'vd-stack' }, plane('core'), plane('deck'), plane('cap', light(h, kind))))
}

// Measure only on a selection change. Native focus, row geometry and scroll
// positions are left alone. A different page or filter can remove the old row.
export function useDeskMarker(React, axis) {
  const previous = React.useRef(null)
  return React.useCallback(node => {
    if (!node) return
    const old = previous.current
    previous.current = node
    if (!old?.isConnected || old === node || old.closest('.vd-tabs,table') !== node.closest('.vd-tabs,table')) return
    const delta = old.getBoundingClientRect()[axis] - node.getBoundingClientRect()[axis]
    node.style.setProperty('--vd-shift', (Math.abs(delta) < 380 ? delta : 0) + 'px')
  }, [axis])
}

export function deskEmpty(h, kind, title, hint) {
  return h('div', { className: 'vd-empty', role: 'status' },
    deskArt(h, kind), h('strong', null, title), hint ? h('p', null, hint) : null)
}

// Both panes share the same spacing and type ramp. All selectors below apply
// only to these two workspaces, including when mounted beside the analysis UI.
export const deskCss = `
  .vd-workspace {
    --vd-ink:var(--pangea-ink,#1d3555); --vd-muted:var(--pangea-muted,#53617b);
    --vd-line:var(--pangea-line,#dce2ed); --vd-blue:var(--pangea-link,#075fd4);
    --vd-wash:var(--pangea-canvas,#f2f4f9); --vd-width:clamp(296px,28cqw,362px); --vd-page-width:1680px;
    --vd-pad:clamp(22px,3.4cqw,46px); --vd-gutter:clamp(20px,2.4cqw,32px);
    --vd-shadow:0 1px 2px #26467409,0 8px 26px #2b4f8010;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .vd-workspace .vd-empty { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:240px; padding:20px 20px clamp(24px,9vh,100px); color:var(--vd-ink); text-align:center; background:radial-gradient(ellipse 320px 200px at 50% 42%,#eaf2ff,transparent) }
  .vd-workspace .vd-empty .vd-art { width:180px; height:130px; background:center / contain no-repeat; margin-bottom:10px }
  .vd-workspace .vd-empty strong { font-size:18px; font-weight:600 }
  .vd-workspace .vd-empty p { margin:8px 0 0; color:var(--vd-muted); font-size:13px; line-height:1.6 }
  .vd-workspace.vd-subpage { flex:1; width:100%; min-width:0; container-type:inline-size; background:var(--vd-wash); color:var(--vd-ink) }
  .vd-workspace .vd-bar .vd-source { min-width:0; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; color:var(--vd-muted) }
  .vd-workspace:is(.pangea-injection-panel,.pangea-injection-page) { --vd-page-width:1500px }
  .vd-workspace .vd-content { box-sizing:border-box; max-width:var(--vd-page-width); padding:clamp(20px,3cqw,42px); margin-inline:auto; overflow-wrap:anywhere }
  .vd-workspace .vd-content .pangea-injection-panel { --fi-quiet:var(--vd-muted); --fi-hairline:var(--vd-line); color:var(--vd-ink) }
  .vd-workspace .vd-content .fi-form-heading h3 { font-size:clamp(22px,2.35cqw,30px); font-weight:650; letter-spacing:-.5px }
  .vd-workspace .vd-content .fi-form-heading { margin-bottom:22px }
  .vd-workspace .vd-content .fi-issues { background:linear-gradient(100deg,#fff6e8,#fffdfa); padding:8px 20px; border-radius:16px; margin-bottom:18px }
  .vd-workspace .vd-content .fi-receipt-issue strong { font-size:16px; color:#934704 }
  .vd-workspace .vd-content .fi-receipt-issue button { color:#253a56; font-weight:550 }
  .vd-workspace :is(.pangea-fi-task-card,[data-testid=lv-create-form]) > details > summary { list-style:none; display:flex; align-items:center; gap:10px; font-size:14px; color:var(--vd-ink); min-height:36px }
  .vd-workspace :is(.pangea-fi-task-card,[data-testid=lv-create-form]) > details > summary::before { content:""; border:solid #607998; border-width:0 1.5px 1.5px 0; flex:none; width:7px; height:7px; transform:rotate(-45deg); margin-right:3px }
  .vd-workspace :is(.pangea-fi-task-card,[data-testid=lv-create-form]) > details[open] > summary::before { transform:rotate(45deg) }
  .vd-workspace .vd-icon { flex:none; vertical-align:middle }
  .vd-workspace .vd-bar { background:#fff; flex:none; display:flex; gap:12px 26px; align-items:center; flex-wrap:wrap; min-height:66px; padding:0 24px; border-bottom:1px solid var(--vd-line); color:var(--vd-ink); margin:0 }
  .vd-workspace .vd-bar h2 { font-size:18px; font-weight:650; letter-spacing:-.4px; line-height:1.4; margin:0 }
  .vd-workspace .vd-tabs,.vd-workspace .vd-tools,.vd-workspace .vd-queue-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
  .vd-workspace .vd-tools { margin-left:auto; gap:10px }
  .vd-workspace .vd-tabs { align-self:stretch; gap:22px; background:none; padding:0 }
  .vd-workspace .vd-tabs button,.vd-workspace .vd-bar button.vd-subtle,.vd-workspace .vd-queue-head button.vd-subtle {
    display:inline-flex; align-items:center; justify-content:center; gap:7px; font-size:13px; font-weight:500;
    margin:0; position:relative; padding:0 6px; min-height:32px; border:0; border-radius:8px;
    color:var(--vd-muted); box-shadow:none; background:transparent; cursor:pointer
  }
  .vd-workspace .vd-tabs button { padding:0 2px; min-height:42px; align-self:stretch; border-radius:0; font-size:14px }
  .vd-workspace .vd-tabs button:disabled { opacity:.5; cursor:default }
  .vd-workspace .vd-tabs button:is([aria-selected=true],[aria-pressed=true]) { color:var(--vd-blue); font-weight:600; background:transparent; box-shadow:none }
  .vd-workspace .vd-tabs button:is([aria-selected=true],[aria-pressed=true]):after {
    content:""; position:absolute; bottom:-1px; inset-inline:1px; height:3px; background:#246cf1; border-radius:2px 2px 0 0
  }
  .vd-workspace .vd-tabs button:hover:not(:disabled) { background:none; color:var(--vd-blue) }
  .vd-workspace .vd-bar button.vd-subtle:hover:not(:disabled),.vd-workspace .vd-queue-head button.vd-subtle:hover:not(:disabled) { background:var(--vd-wash); color:var(--vd-blue) }
  .vd-workspace .vd-bar button.vd-create,.vd-workspace .vd-result button.vd-action {
    display:inline-flex; align-items:center; justify-content:center; flex:none; gap:7px; padding:0 15px; margin:0; cursor:pointer;
    min-height:36px; border:1px solid #154eba40; border-radius:10px; color:white; font-size:13px; font-weight:560;
    background:linear-gradient(180deg,#2d78f6,#155de1); box-shadow:0 2px 4px #123d9724,inset 0 1px #ffffff38;
  }
  .vd-workspace .vd-bar button.vd-create:hover:not(:disabled) { background:#1455cd }
  .vd-workspace .vd-bar button.vd-create:active,.vd-workspace .vd-result button.vd-action:active { transform:translateY(1px) }
  .vd-workspace .vd-grid { display:grid; grid-template-columns:var(--vd-width) minmax(0,1fr); min-height:0; background:var(--vd-wash); border:none; border-radius:0 }
  .vd-workspace .vd-queue { background:#fff; padding:18px 12px 12px; border-right:1px solid var(--vd-line); min-height:0; display:flex; flex-direction:column; gap:12px; color:var(--vd-ink); --lv-line:var(--vd-line); --lv-dim:var(--vd-muted); --fi-quiet:var(--vd-muted) }
  .vd-workspace .vd-queue .vd-queue-head { margin:0 4px 0 9px; justify-content:space-between }
  .vd-workspace .vd-queue-head h3 { display:flex; align-items:baseline; gap:9px; font-size:15px; line-height:1.5; letter-spacing:-.2px; font-weight:620; margin:0 }
  .vd-workspace .vd-queue-head h3 small { font-weight:450; font-size:12px; letter-spacing:0; color:var(--vd-muted); font-variant-numeric:tabular-nums; margin:0 }
  .vd-workspace .vd-queue-head button.vd-subtle { width:30px; height:30px; min-height:30px; color:var(--vd-muted) }
  .vd-workspace .vd-search { position:relative; display:flex; align-items:center; min-width:0; color:#708097 }
  .vd-workspace .vd-search > svg { position:absolute; left:10px; pointer-events:none }
  .vd-workspace .vd-queue .vd-search input[type=search],.vd-workspace .vd-queue .pangea-lv-tools select {
    width:100%; height:36px; min-width:0; font-weight:400; background:#f3f6fa; margin:0; padding:0 9px 0 33px;
    border:1px solid #e7edf4; border-radius:10px; font-size:13px; color:var(--vd-ink)
  }
  .vd-workspace .vd-queue .vd-search input::placeholder { color:#66778e }
  .vd-workspace .vd-queue .pangea-lv-tools select { padding:0 5px; font-size:12px }
  .vd-workspace .vd-queue .vd-search input:focus { background:#fff; border-color:#6ba7ff }
  .vd-workspace .vd-queue .vd-row { min-height:70px; border-radius:11px; margin-bottom:2px }
  .vd-workspace .vd-queue .vd-row[aria-selected=true],.vd-workspace .vd-queue tr[aria-current=true] .vd-row { background:#eaf2ff; color:#124dae; box-shadow:inset 0 0 0 1px #d4e5ff; --lv-dim:#435e86 }
  .vd-workspace .vd-queue .vd-row:has(:is(.fi-pick,.lv-preview):focus-visible) { outline:2px solid #3075e0; outline-offset:-2px }
  .vd-workspace .vd-queue .vd-row :is(.fi-pick,.lv-preview):focus-visible { outline:none !important }
  .vd-workspace .vd-queue .vd-search input:focus-visible { outline:2px solid #4587e952 !important; outline-offset:0 }
  .vd-workspace .vd-queue .vd-row :is(.lv-clock,time) { font-size:11.5px; font-variant-numeric:tabular-nums }
  .vd-workspace .vd-sheet { display:flex; flex-direction:column; gap:22px; color:var(--vd-ink); padding:var(--vd-pad); overflow-wrap:anywhere; scrollbar-width:thin; background:linear-gradient(170deg,#f9fbfe 0%,var(--vd-wash) 58%) }
  .vd-workspace .vd-sheet > * { width:100%; max-width:950px; margin:0 auto; min-width:0; flex:none }
  @container (min-width:1200px) {
    .vd-workspace :is(.vd-content,.vd-sheet) { padding-inline:24px }
    .vd-workspace .vd-sheet > * { max-width:var(--vd-page-width) }
  }
  .vd-workspace .vd-heading { display:flex; align-items:center; justify-content:space-between; padding:0 2px; gap:12px; flex-wrap:wrap }
  .vd-workspace .vd-heading > div { min-width:0; flex:1 1 200px }
  .vd-workspace .vd-heading :is(h2,h3) { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; margin:0; font-size:clamp(23px,2.35cqw,30px); line-height:1.35; font-weight:650; letter-spacing:-.6px; color:var(--vd-ink) }
  .vd-workspace .vd-heading .vd-meta { display:flex; align-items:center; gap:7px; margin:9px 0 0; color:var(--vd-muted); font-size:13px; font-weight:400; line-height:1.5; font-variant-numeric:tabular-nums }
  .vd-workspace .vd-heading .vd-meta span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .vd-workspace .vd-heading .vd-meta svg { color:#7589a3 }
  .vd-workspace .vd-sheet .vd-panel {
    background:#fff; border:1px solid #dce5f1; border-radius:19px; padding:0; overflow:clip;
    box-shadow:var(--vd-shadow); container: deskPanel / inline-size
  }
  .vd-workspace .vd-result {
    display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:28px 16px;
    padding:clamp(22px,4.5cqw,38px) var(--vd-gutter); min-height:clamp(208px,32cqw,242px);
    background:linear-gradient(155deg,#f2f7ff 0%,#f8fbff 45%,#fff 100%)
  }
  .vd-workspace .vd-result:is([data-tone=danger],[data-stage=attention]) { background:linear-gradient(155deg,#fff4ef,#fff 75%) }
  .vd-workspace .vd-result[data-stage=passed] { background:linear-gradient(155deg,#eefaf7,#fff 75%) }
  .vd-workspace .vd-result .vp-prior { display:block; font-size:13px; color:#65758c; margin-top:8px; overflow-wrap:anywhere }
  .vd-workspace .vd-empty .vd-art { position:relative }
  .vd-workspace .vd-stack,.vd-workspace .vd-plane,.vd-workspace .vd-light { display:block; position:absolute; inset:0; width:100%; height:100%; pointer-events:none; background:center / contain no-repeat }
  .vd-workspace .vd-core { --lift:-1.5%; --lag:0ms }
  .vd-workspace .vd-deck { --lift:-4%; --lag:60ms }
  .vd-workspace .vd-cap { --lift:-7%; --lag:110ms }
  .vd-workspace .vd-light { opacity:0 }
  .vd-workspace .vd-result > div { min-width:0; max-width:100% }
  .vd-workspace .vd-result :is(h3,h4) { display:flex; align-items:center; flex-wrap:wrap; gap:8px; font-size:14px; font-weight:550; line-height:1.5; color:#42546c; margin:0 }
  .vd-workspace .vd-result :is(h3,h4):only-child { font-size:19px; font-weight:600; color:var(--vd-ink) }
  .vd-workspace .vd-result :is(h3,h4):before { content:""; width:8px; height:8px; margin:0 3px; border-radius:50%; background:var(--vd-status,#3b78ec); box-shadow:0 0 0 4px color-mix(in srgb,var(--vd-status,#3b78ec) 12%,transparent) }
  .vd-workspace .vd-result:is([data-tone=warn],[data-stage=attention]) { --vd-status:#da7900 }
  .vd-workspace .vd-result:is([data-tone=danger],[data-stage=attention]) :is(h3,h4) { color:#975209 }
  .vd-workspace .vd-result[data-tone=danger] { --vd-status:#df4b40 }
  .vd-workspace .vd-result[data-tone=danger] h3 { color:#b32c29 }
  .vd-workspace .vd-result[data-tone=warn] h3 { color:#975209 }
  .vd-workspace .vd-result[data-stage=passed] { --vd-status:#0e9370 }
  .vd-workspace .vd-result[data-tone=neutral] { --vd-status:#77859a }
  .vd-workspace .vd-sheet .vd-result p { margin:10px 0 0; font-weight:600; line-height:1.45; color:var(--vd-ink); font-size:clamp(21px,3.6cqw,30px); letter-spacing:-.45px; white-space:pre-wrap; overflow-wrap:anywhere }
  .vd-workspace .vd-sheet .vd-result p.vd-copy { font-size:16px; font-weight:500; letter-spacing:0; line-height:1.65; max-height:6.6em; overflow:auto; scrollbar-width:thin }
  .vd-workspace .vd-result button.vd-action { background:linear-gradient(#1170f4,#075dde); border-color:#126fe7; min-height:37px; box-shadow:0 2px 4px #0d245221,inset 0 1px #ffffff2e; gap:12px }
  .vd-workspace .vd-result button.vd-action:hover:not(:disabled) { background:#095ed9 }
  .vd-workspace .vd-sheet .vd-section { margin-inline:var(--vd-gutter); border-top:1px solid var(--vd-line) }
  .vd-workspace .vd-sheet .vd-result + .vd-section { border-color:transparent }
  .vd-workspace .vd-section .vd-fold { cursor:pointer; width:100%; display:flex; align-items:center; gap:12px; min-height:66px; font-size:14px; font-weight:550; color:#243750; margin:0; border:0; border-radius:0; padding:0; background:none; text-align:left; list-style:none }
  .vd-workspace .vd-section .vd-fold:hover { color:var(--vd-blue) }
  .vd-workspace .vd-fold .vd-icon { color:#607998 }
  .vd-workspace .vd-fold .vd-chevron { margin-left:auto; margin-right:4px; flex:none; width:16px; height:16px; display:grid; place-items:center }
  .vd-workspace .vd-fold small { font-size:13px; font-weight:400; text-align:right; color:var(--vd-muted); margin-left:auto }
  .vd-workspace .vd-fold small + .vd-chevron { margin-left:0 }
  .vd-workspace details[open] > .vd-fold .vd-chevron,.vd-workspace .vd-fold[aria-expanded=true] .vd-chevron { transform:rotate(90deg) }
  .vd-workspace .vd-section :is(summary,button):focus-visible { outline:2px solid #3473cf; outline-offset:-2px; border-radius:6px }
  @media (prefers-reduced-motion:no-preference) {
    .vd-workspace { --vd-ease:cubic-bezier(.22,.82,.22,1) }
    @keyframes vd-read { from { opacity:.45; transform:translateY(8px) } }
    @keyframes vd-tab { from { transform:translateX(var(--vd-shift,0)) } }
    @keyframes vd-row { from { transform:translateY(var(--vd-shift,0)) } }
    @keyframes vd-assemble {
      from { opacity:.14; transform:translateY(10%) scale(.95) }
      66% { opacity:1; transform:translateY(-1.7%) }
      to { transform:none }
    }
    @keyframes vd-hover { 0%,100% { translate:0 0 } 50% { translate:0 var(--lift) } }
    @keyframes vd-spin { to { transform:rotate(1turn) } }
    @keyframes vd-flash { 0%,100% { opacity:0 } 18%,74% { opacity:1 } }
    @keyframes vd-ping {
      0% { opacity:0; transform:scale(.9) }
      25% { opacity:1 }
      90%,100% { opacity:0; transform:scale(1.48) }
    }
    @keyframes vd-send { from { stroke-dashoffset:30 } to { stroke-dashoffset:-106 } }
    .vd-workspace .vd-heading > div,.vd-workspace .vd-result > div,
    .vd-workspace .fi-section:not(.vd-section),.vd-workspace .vd-empty,
    .vd-workspace .vd-content,.vd-workspace [data-testid=lv-detail-view],
    .vd-workspace [data-testid=lv-create-form] { animation:vd-read .32s var(--vd-ease) }
    .vd-workspace .vd-tabs button:is([aria-selected=true],[aria-pressed=true]):after { animation:vd-tab .32s var(--vd-ease) }
    .vd-workspace :is(.lv-entries,.pangea-fi-home-list) { isolation:isolate }
    .vd-workspace .vd-queue .vd-row[aria-selected=true],.vd-workspace .vd-queue tr[aria-current=true] .vd-row { background:transparent; box-shadow:none }
    .vd-workspace .vd-queue .vd-row[aria-selected=true]:after,.vd-workspace .vd-queue tr[aria-current=true] .vd-row:after {
      content:""; position:absolute; pointer-events:none; inset:0; height:auto; border-radius:inherit; background:#eaf2ff;
      box-shadow:inset 0 0 0 1px #d4e5ff; z-index:-1; animation:vd-row .28s var(--vd-ease)
    }
    .vd-workspace .vd-queue .vd-row { transition:color .18s }
    .vd-workspace .vd-bar button,.vd-workspace .vd-queue-head button,.vd-workspace .vd-result button {
      transition:transform .22s var(--vd-ease),box-shadow .22s,background-color .22s,color .22s
    }
    .vd-workspace .vd-bar button.vd-create:hover:not(:disabled),.vd-workspace .vd-result button.vd-action:hover:not(:disabled) {
      transform:translateY(-1px); box-shadow:0 4px 9px #123d9736,inset 0 1px #ffffff38
    }
    .vd-workspace .vd-chevron,.vd-workspace .vd-result button svg { transition:transform .26s var(--vd-ease) }
    .vd-workspace .vd-result button.vd-action:hover svg { transform:translateX(3px) }
    .vd-workspace .vd-subtle[aria-busy=true] svg { animation:vd-spin 1.05s linear infinite }

    /* One assembly per selection. Polls leave the mounted layers untouched. */
    .vd-workspace .vd-plane { animation:vd-assemble .5s var(--vd-ease) var(--lag) backwards; transition:translate .45s var(--vd-ease) }
    .vd-workspace .vd-stack { transition:transform .42s var(--vd-ease) }
    :root:not([data-pangea-motion=quiet]) .vd-workspace .vd-art:hover .vd-stack { transform:perspective(620px) rotateX(var(--vd-pitch,0deg)) rotateY(var(--vd-yaw,0deg)) }
    :root:not([data-pangea-motion=quiet]) .vd-workspace .vd-art:hover .vd-plane { translate:0 var(--lift) }
    .vd-workspace .vd-light { animation:vd-flash 1.55s .42s both }
    .vd-workspace .vd-radar { transform-origin:0 0; animation:vd-spin 1.55s linear .42s }
    .vd-workspace .vd-signal { stroke-dasharray:26 112; animation:vd-send 1.55s ease-in-out .42s both }
    .vd-workspace .vd-halo { transform-box:fill-box; transform-origin:center; animation:vd-ping 1.55s .42s both }
    .vd-workspace .vd-signal + .vd-halo { animation-delay:1.25s }
    /* Keep the platform's native disclosure semantics, including Enter and Space. */
    @supports (interpolate-size:allow-keywords) and (transition-behavior:allow-discrete) {
      .vd-workspace .vd-section { interpolate-size:allow-keywords }
      .vd-workspace :is(details.vd-section,.vd-section > details)::details-content,
      .vd-workspace .vd-reveal {
        overflow:clip; block-size:0; opacity:0;
        transition:block-size .32s var(--vd-ease), opacity .18s, content-visibility .32s allow-discrete, display .32s allow-discrete
      }
      .vd-workspace :is(details.vd-section,.vd-section > details)[open]::details-content,
      .vd-workspace .vd-reveal:not([hidden]) { block-size:auto; opacity:1 }
      @starting-style { .vd-workspace .vd-reveal:not([hidden]) { block-size:0; opacity:0 } }
    }
    .vd-workspace .lv-setup details[open] .lv-device,.vd-workspace .vd-reveal:not([hidden]) .fi-step { animation:vd-read .36s var(--vd-ease) backwards }
    .vd-workspace .vd-reveal:not([hidden]) .fi-step:nth-child(3) { animation-delay:.06s }
    .vd-workspace .lv-setup details[open] .lv-device:last-child,.vd-workspace .vd-reveal:not([hidden]) .fi-step:last-child { animation-delay:.12s }
  }
  @media (prefers-reduced-motion:reduce) {
    .vd-workspace .vd-bar button:active,.vd-workspace .vd-result button.vd-action:active { transform:none }
    .vd-workspace *,.vd-workspace *::before,.vd-workspace *::after,.vd-workspace details::details-content {
      transition:none !important; animation:none !important
    }
  }
  @container deskPanel (max-width:440px) {
    .vd-workspace .vd-result { gap:22px 10px; padding:22px 15px; min-height:186px }
    .vd-workspace .vd-result button.vd-action { padding-inline:10px; gap:4px }
  }
  @container (max-width:1000px) {
    .vd-workspace .vd-bar { padding:0 18px; gap:8px 20px; min-height:60px }
    .vd-workspace .vd-tools { gap:6px }
    .vd-workspace .vd-tabs { gap:16px }
    .vd-workspace .vd-sheet { padding:22px; gap:18px }
    .vd-workspace .vd-queue { padding:14px 10px 10px; gap:10px }
  }
  @container (max-width:780px) {
    .vd-workspace .vd-grid { grid-template-columns:274px minmax(0,1fr) }
    .vd-workspace .vd-sheet { padding:16px }
    .vd-workspace .vd-bar { gap:8px 14px; padding-inline:14px }
    .vd-workspace .vd-queue .pangea-lv-tools { grid-template-columns:minmax(0,1fr) 88px }
    .vd-workspace .vd-queue .vd-search input[type=search] { font-size:12px }
  }
  @container (max-width:649px) {
    .vd-workspace .vd-grid { display:flex; flex-direction:column; height:auto; flex-basis:auto }
    .vd-workspace .vd-bar { padding-block:8px }
    .vd-workspace .vd-queue { max-height:340px; border-bottom:1px solid var(--vd-line); border-right:none }
    .vd-workspace .vd-sheet { padding:16px; overflow:visible }
    .vd-workspace .vd-tools { margin-left:0 }
  }
  .vd-workspace:is(.ed-shell,.lv-environments) {
    --ed-accent:var(--vd-blue); --ed-quiet:var(--vd-muted); --ed-pick:var(--pangea-blue-soft,#e9f2ff);
    --ed-bad:var(--pangea-red,#b24032);
    --ed-mono:"SFMono-Regular",Menlo,Consolas,"Liberation Mono",monospace;
    background:var(--vd-wash); color:var(--vd-ink)
  }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-bar { background:var(--vd-wash); border-color:transparent }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-tabs button:is([aria-selected=true],[aria-pressed=true]):after { background:var(--ed-accent) }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-bar h2 { color:var(--vd-ink) }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-tabs button:not([aria-selected=true],[aria-pressed=true]),:is(.ed-shell,.lv-environments).vd-workspace .vd-tools button.vd-subtle { color:#526361 }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-tools button.vd-create { color:#fff; background:var(--pangea-blue,#0868ee); box-shadow:0 1px 3px #1b477124; border-color:transparent; border-radius:9px }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-tools button.vd-create:hover:not(:disabled) { background:var(--pangea-blue-hover,#0759d1); box-shadow:0 3px 9px #133c361f }
  :is(.ed-shell,.lv-environments).vd-workspace .vd-tools button.vd-subtle:hover:not(:disabled) { background:var(--ed-pick); color:var(--ed-accent) }

  /* Execution, verification and network editing keep the same title and view switcher. */
  :is(.ed-shell,.pangea-lv,.lv-environments,.pangea-injection-page,.pangea-injection-panel).vd-workspace > .vd-bar {
    min-height:74px; padding:14px clamp(18px,3cqw,42px); gap:10px clamp(16px,2.1cqw,30px);
    border-bottom:1px solid var(--vd-line); background:var(--vd-wash); box-sizing:border-box
  }
  :is(.ed-shell,.pangea-lv,.lv-environments,.pangea-injection-page,.pangea-injection-panel).vd-workspace > .vd-bar h2 { font:650 clamp(21px,2.3cqw,27px)/1.4 var(--pangea-font,system-ui); letter-spacing:-.02em }
  .vd-workspace .vd-bar .vd-tabs { align-self:center; padding:3px; gap:2px; background:#e3e9f2; border-radius:11px }
  .vd-workspace .vd-bar .vd-tabs button { min-height:32px; padding:5px 14px; border-radius:8px; white-space:nowrap; line-height:1.4 }
  .vd-workspace .vd-bar .vd-tabs button:hover:enabled { background:#ffffff69; color:var(--vd-blue) }
  .vd-workspace .vd-bar .vd-tabs button { position:relative; isolation:isolate; color:#4a6384 }
  .vd-workspace .vd-bar .vd-tabs button:is([aria-selected=true],[aria-pressed=true]) {
    background:transparent; color:var(--vd-ink); box-shadow:none
  }
  .vd-workspace .vd-bar .vd-tabs button:is([aria-selected=true],[aria-pressed=true])::before {
    content:""; position:absolute; z-index:-1; inset:0; border-radius:inherit; transform-origin:0 0; pointer-events:none;
    background:#fff; box-shadow:0 1px 4px #18295517,0 0 0 1px #1229560b
  }
  .vd-workspace .vd-bar .vd-tabs button:after { display:none }
  .vd-workspace .vd-bar .vd-tools button { border-radius:10px; padding-inline:12px; min-height:37px; font-size:14px }
  .vd-workspace .vd-bar .vd-tools .vd-subtle { color:var(--vd-muted); border:1px solid var(--vd-line); background:white }
  .vd-workspace .vd-tools button.vd-create { background:var(--pangea-blue,#0868ee); box-shadow:0 1px 3px #113c7815 }
  .vd-workspace .vd-tools button.vd-create:not(:disabled):hover { background:var(--pangea-blue-hover,#0759d1) }
  .vd-workspace .ed-main .ed-tasks { box-shadow:var(--pangea-card-shadow); border-radius:15px }
  .vd-workspace .ed-main .ed-heading h2 { font-size:19px; letter-spacing:0 }
  .vd-workspace .ed-main .ed-heading { margin-bottom:13px }
  .vd-workspace .ed-main .ed-row[data-state=done]:before { background:var(--pangea-success,#218855) }
  .vd-workspace .ed-main .ed-row[data-state=done] .ed-progress { color:var(--pangea-success,#218855) }
  .vd-workspace .ed-main .ed-stage[data-state=done] .ed-phase-icon { color:var(--pangea-success,#218855); background:#e6f5ed }
  .vd-workspace .ed-main .ed-stage[data-state=running] .ed-phase-icon { color:var(--vd-blue); background:var(--ed-pick) }
  .vd-workspace .ed-main .ed-picker .ed-menu { border-radius:14px; box-shadow:0 10px 42px #0b214321,0 1px 4px #0e254514 }
  .vd-workspace .ed-main .vc-split { border-radius:14px }
  .vd-workspace .vd-sheet .vd-panel { border-radius:var(--pangea-radius,16px); box-shadow:var(--pangea-card-shadow) }
  @container (max-width:950px) {
    :is(.ed-shell,.pangea-lv,.lv-environments,.pangea-injection-page,.pangea-injection-panel).vd-workspace > .vd-bar { padding:12px 17px; min-height:62px; gap:8px 12px }
    .vd-workspace .vd-bar .vd-tools { gap:6px; flex-wrap:wrap }
    .vd-workspace .vd-bar .vd-tools button,.vd-workspace .vd-bar .vd-tabs button { font-size:13px; min-height:32px; padding:4px 8px; gap:4px }
  }
  @container (max-width:670px) {
    :is(.ed-shell,.pangea-lv,.lv-environments,.pangea-injection-page,.pangea-injection-panel).vd-workspace > .vd-bar { padding:9px 14px }
    .vd-workspace .vd-tools { margin-left:0 }
  }
`

export function styleOnce(h, id, css) {
  const doc = globalThis.document
  if (!doc?.head?.appendChild || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function') {
    return h('style', null, css)
  }
  let node = doc.getElementById(id)
  if (!node) {
    node = doc.createElement('style')
    node.id = id
    node.textContent = css
    doc.head.appendChild(node)
  } else if (node.textContent !== css) {
    node.textContent = css
  }
  return null
}

