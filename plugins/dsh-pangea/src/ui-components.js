export function createProductUi(React, selectionRef) {
  const h = React.createElement
  function PageHeader({ title, onBack, backLabel = '返回', infoAction, actions }) {
    return h('header', { className: 'pangea-page-header' },
      h('div', { className: 'pangea-page-heading-row' },
        onBack ? h('button', { type: 'button', className: 'pangea-back-button', onClick: onBack, 'aria-label': backLabel, title: backLabel }, '←') : null,
        h('h1', { title }, title)),
      h('div', { className: 'pangea-page-actions' }, infoAction, actions))
  }
  function PageTabs({ items, active, onChange, label = '页面导航' }) {
    return h('nav', { className: 'pangea-page-tabs', 'aria-label': label }, items.map(item => h('button', {
      key: item.id, type: 'button', ref:active === item.id ? selectionRef : null, 'aria-current': active === item.id ? 'page' : undefined,
      disabled: item.disabled, onClick: () => onChange(item.id),
    }, item.label, item.count != null ? h('span', null, item.count) : null)))
  }
  function StatusBadge({ label, tone = 'neutral' }) {
    return h('span', { className: `pangea-status pangea-status-${tone}` }, label)
  }
  function EmptyState({ title, description, action, error = false }) {
    return h('section', { className: 'pangea-empty-state', role: error ? 'alert' : 'status' },
      h('h2', null, title), description ? h('p', null, description) : null, action)
  }
  function MaterialIllustration({ chart = false }) {
    const uid = 'pg-illustration-' + (React.useId?.() ?? 'base').replace(/[^\w-]/g, '')
    const paint = name => `url(#${uid}-${name})`
    const gradient = (name, colors, x2 = '.44', y2 = '1') =>
      h('linearGradient', { id:`${uid}-${name}`, x1:0, y1:0, x2, y2 },
        colors.map((stopColor,index) => h('stop', {key:index,stopColor,offset:index/(colors.length-1)})))
    const path = (d, fill, extra) => h('path', { d, fill, ...extra })
    const ink = (d, stroke, strokeWidth = 3) => path(d, 'none', {stroke,strokeWidth,strokeLinecap:'round',strokeLinejoin:'round'})
    const paper = h('g', {className:'pg-paper'},
      path('M47 10H98L113 25V86Q113 92 107 92H47Q41 92 41 86V16Q41 10 47 10Z',paint('paper'),{stroke:'#a4cfff',strokeWidth:1.4}),
      path('M97 10V21Q97 26 102 26H113Z',paint('fold')),
      ink('M53 24H77','#478ef6',4),ink('M53 33H88','#a2caff',3),
      chart
        ? [27,40,22,49].map((height,i) => h('rect',{key:i,x:52+i*14,y:82-height*.8,width:9,height:height*.8,rx:3,fill:paint(i===2?'sea':'front'),className:'pg-bar',style:{'--pg-index':i}}))
        : h('g',null,ink('M53 42H67M79 42H98M53 51H75','#c1dfff'),ink('M93 32H100','#00b7a3')))
    return h('span', {className:`studio-art ${chart ? 'chart' : 'folder'}`, 'aria-hidden':true},
      h('svg', {viewBox:'0 0 148 118', fill:'none', focusable:'false'},
        h('defs',null,gradient('back',['#5cb9ff','#1268ea','#1148bd']),
          gradient('paper',['#fff','#f6fbff','#dcecff']),gradient('fold',['#c1e4ff','#70b5ff']),
          gradient('front',['#88dcff','#379cff','#0968f5','#1255d9'],'.68'),
          gradient('edge',['#eaffff','#abdfff','#56b8ff'],'1','.12'),
          gradient('sea',['#66f4d3','#00aa9c']),
          h('radialGradient',{id:`${uid}-shadow`},h('stop',{stopColor:'#126af1',stopOpacity:.23}),h('stop',{offset:1,stopColor:'#126af1',stopOpacity:0}))),
        h('ellipse',{cx:75,cy:103,rx:69,ry:12,fill:paint('shadow')}),
        chart ? h('g',{transform:'rotate(-6 74 65)'},
          h('rect',{x:29,y:18,width:76,height:83,rx:10,fill:paint('back')}),paper,
          h('path',{className:'pg-chart-path',d:'M49 68L70 52L83 60L107 38',stroke:'#13b39b',strokeWidth:3,strokeLinecap:'round',strokeLinejoin:'round'}),
          h('circle',{cx:107,cy:38,r:4,stroke:'#fff',strokeWidth:2,fill:'#10b69a'}))
        : h('g',{transform:'rotate(-6 74 64)'},
          path('M15 37Q15 28 24 28H49L59 37H115Q123 37 123 45V92Q123 101 114 101H29Q20 101 20 93Z',paint('back'),{stroke:'#70bcff',strokeWidth:1.3}),
          path('M18 37Q18 32 24 32H47L58 41H116Q120 41 120 46V91H24Z','#1054c9',{opacity:.64}),
          h('g',{className:'pg-sheet'},h('rect',{x:30,y:18,width:70,height:67,rx:7,fill:paint('sea'),stroke:'#a1f5ed',strokeWidth:1.3}),
            ink('M40 27H65M40 35H80','#f3ffff',2.5)),
          paper,
          h('g',{className:'pg-folder-lip'},
            path('M21 90L29 57Q31 49 39 49H127Q136 49 134 59L124 94Q122 102 114 102H31Q19 102 21 90Z',paint('front'),{stroke:'#4398fc',strokeWidth:1.4}),
            path('M22 89L30 57Q32 50 39 50H127Q135 50 133 58L124 91Q121 99 114 99H32Q22 99 22 89Z','none',{stroke:paint('edge'),strokeWidth:1.5}),
            path('M39 51H128Q134 51 132 58L130 65Q68 59 24 85L31 57Q33 51 39 51Z','#fff',{opacity:.16}),
            h('g',{className:'pg-folder-code'},ink('M69 66L59 74L67 81M87 66L95 73L85 81M81 63L73 84','#f5fcff',3.6)),
            h('g',{className:'pg-folder-branch',stroke:'#fff',strokeWidth:3},
              path('M68 65V82M89 66Q89 75 78 75H68','none'),[ [68,64],[68,84],[89,64] ].map(([cx,cy],i)=>h('circle',{key:i,cx,cy,r:3.5,fill:'#2082f6'})))))
      ))
  }
  return Object.freeze({ PageHeader, PageTabs, StatusBadge, EmptyState, MaterialIllustration })
}
