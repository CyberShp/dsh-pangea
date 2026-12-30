// Native DSH panel. Cordis owns UI placement and session selection.
// Feature plugins register business pages and route handoffs through ctx.pangea.
window.__ModuleLoader__.load({
  id: 'dsh-pangea',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    /* PRODUCT_UI_COMPONENTS */
    /* PRODUCT_MOTION */
    /* WAIT_FEEDBACK */
    const productUi = createProductUi(React, selectionRef)

    const inject = ['slots', 'layout', 'remoteAccess', 'remote', 'remote.workspaceFiles', 'uiWorkspace', 'uiSession', 'workspaces', 'sessions', 'sidebarRight', 'sidebarRightTabs']
    const PANEL_ID = 'pangea'
    const PAGE_PREFIX = 'dsh-pangea:'
    const PRODUCT_STYLE_ID = 'dsh-pangea-product-shell'
    const DEFAULT_PRODUCT_STATE = Object.freeze({
      systemState: Object.freeze({ state: 'checking', label: '系统检查中' }),
    })
    const productStateByWorkspace = new Map()
    /* PRODUCT_NAVIGATION */
    /* QUICK_ACTIONS */
    /* NATIVE_SPACES */
    function installProductStyles() {
      if (typeof document === 'undefined') return () => {}
      installWaitFeedback()
      if (document.getElementById(PRODUCT_STYLE_ID)) return () => {}
      const style = document.createElement('style')
      style.id = PRODUCT_STYLE_ID
      style.dataset.plugin = 'dsh-pangea'
      style.textContent = `
        :root {
          --pangea-ai-width: clamp(380px, 27vw, 452px);
          --pangea-topbar-height: 53px;
          --pangea-sidebar: clamp(176px, 14.6vw, 210px);
          --pangea-blue: #0868ee;
          --pangea-blue-hover: #0759d1;
          --pangea-link: #075fd4;
          --pangea-blue-soft: #e9f2ff;
          --pangea-surface: #fff;
          --pangea-canvas: #f2f4f9;
          --pangea-hairline: #1a325616;
          --pangea-ink: #142744;
          --pangea-muted: #53617b;
          --pangea-line: #dce2ed;
          --pangea-red: #bc2937;
          --pangea-red-hover: #981f2b;
          --pangea-red-soft: #fceff1;
          --pangea-success: #167247;
          --pangea-warning: #8c5a12;
          --pangea-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
          --pangea-subtle: #eff2f7;
          --pangea-card-shadow: 0 2px 7px #152a4907, 0 8px 24px #152a4904;
          --pangea-control-border: #c8d1df;
          --pangea-dialog-shadow: 0 32px 84px #111e3d38, 0 7px 22px #1524431f;
          --pangea-veil: rgb(30 68 114 / 28%);
          --pangea-radius: 16px;
          --pangea-gutter: clamp(18px, 2.55vw, 42px);
          --pangea-panel: var(--pangea-surface);
          --pangea-bg: var(--pangea-canvas);
        }

        [data-pangea-shell] {
          color-scheme: light !important;
          background: var(--pangea-canvas) !important;
          font: 14px/1.6 var(--pangea-font);
          --dsw-alias-bg-base: var(--pangea-canvas);
          --dsw-alias-bg-layer-1: #ffffff;
          --dsw-alias-bg-layer-2: #f8f9fa;
          --dsw-alias-bg-layer-3: #eef1f4;
          --dsw-alias-label-primary: var(--pangea-ink);
          --dsw-alias-label-secondary: #4d5560;
          --dsw-alias-label-tertiary: #7a828d;
          --dsw-alias-label-on-primary: #ffffff;
          --dsw-alias-border-l1: rgba(32,74,123,.08);
          --dsw-alias-border-l2: #dfe3e8;
          --dsw-alias-interactive-bg-hover: #f0f2f4;
          --dsw-alias-state-business-primary: var(--pangea-blue);
          --dsw-alias-state-business-secondary: var(--pangea-link);
          --dsw-alias-state-business-tertiary: var(--pangea-blue-soft);
        }

        [data-pangea-shell] {
          width: 100%; height: 100%; min-width: 0; min-height: 0;
          display: grid; grid-template: var(--pangea-topbar-height) minmax(0, 1fr) / minmax(0, 1fr);
          color: var(--pangea-ink); background: var(--pangea-canvas);
          font-family: var(--pangea-font);
          font-synthesis: none;
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }
        [data-pangea-topbar] {
          grid-column: 1 / -1; min-width: 0; overflow: hidden; box-sizing: border-box;
          width: 100%;
          height: var(--pangea-topbar-height); display: flex; align-items: center;

        }
        [data-pangea-topbar] button, [data-pangea-topbar] [role="button"] { -webkit-app-region: no-drag; }
        [data-pangea-system-state] {
          display: inline-flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px;
          color: #25292f; font-size: 14px; font-weight: 570; white-space: nowrap;
        }
        [data-pangea-system-dot] {
          width: 18px; height: 18px; display: grid; place-items: center; border-radius: 50%;
          color: #fff; background: #2da44e; font-size:12px; font-weight: 800;
        }
        [data-pangea-system-state][data-state="warning"] [data-pangea-system-dot] { background: #e58a00; }
        [data-pangea-system-state][data-state="error"] [data-pangea-system-dot] { background: var(--pangea-red); }
        [data-pangea-system-state][data-state="checking"] [data-pangea-system-dot] { color: transparent; background: #a8afb9; }
        [data-pangea-product-nav] {
          box-sizing: border-box; min-width: 0; min-height: 0; display: flex; flex-direction: column;
          overflow-y: auto; scrollbar-width: thin;
        }
        [data-pangea-nav-label] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        [data-pangea-shell] :is(button,select):focus-visible,
        [data-pangea-assistant-head] :is(button,select):focus-visible {
          outline: 2px solid var(--pangea-blue); outline-offset: 3px;
        }
        [data-pangea-page] { position: relative; min-width: 0; min-height: 0; display: flex; overflow: hidden; background: var(--pangea-canvas); }
        [data-pangea-page] > * { flex: 1; min-width: 0; min-height: 0; }

        [data-pangea-product-content] { height: 100%; }
        [data-pangea-native-models] { padding: 20px; background: var(--dsw-alias-bg-layer-1, white); }
        [data-pangea-topbar] [data-pangea-assistant-narrow-toggle] {
          display: block; padding: 6px 10px; border: 0; border-radius: 8px;
          background: var(--pangea-blue-soft); color: var(--pangea-link); cursor: pointer;
        }
      `
      style.textContent += '\n' + /* PRODUCT_UI_CSS */ ''
      document.head.appendChild(style)
      const stopPolicy = motionStore.mount(document)
      const stopOutput = installOutputMotion(document)
      const stopMotion = installTaskTransitions(document)
      const stopHints = installQuickHints(document)
      return () => { stopHints(); stopOutput(); stopMotion(); stopPolicy(); releaseLight(); style.remove() }
    }

    function ProductMark() {
      return h('span', { 'data-pangea-mark': true, 'aria-hidden': true }, h('i'), h('i'), h('i'))
    }

    function lineIcon(paths, size = 24, strokeWidth = 1.8) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, paths)
    }

    // Lucide 1.8.0, ISC; paths from the approved design's icon set.
    const productNavIcons = {"workbench":[["rect",{"width":"7","height":"9","x":"3","y":"3","rx":"1"}],["rect",{"width":"7","height":"5","x":"14","y":"3","rx":"1"}],["rect",{"width":"7","height":"9","x":"14","y":"12","rx":"1"}],["rect",{"width":"7","height":"5","x":"3","y":"16","rx":"1"}]],"analysis":[["path",{"d":"M3 7V5a2 2 0 0 1 2-2h2"}],["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],["path",{"d":"M21 17v2a2 2 0 0 1-2 2h-2"}],["path",{"d":"M7 21H5a2 2 0 0 1-2-2v-2"}],["path",{"d":"M7 12h10"}]],"injection":[["path",{"d":"M6 3v12"}],["circle",{"cx":"18","cy":"6","r":"3"}],["circle",{"cx":"6","cy":"18","r":"3"}],["path",{"d":"M18 9a9 9 0 0 1-9 9"}],["path",{"d":"M15 6h6"}],["path",{"d":"M18 3v6"}]],"execution":[["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}],["path",{"d":"m9 12 2 2 4-4"}]],"assets":[["path",{"d":"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"}],["path",{"d":"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"}],["path",{"d":"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"}]],"file":[["path",{"d":"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"}]],"terminal":[["path",{"d":"m7 11 2-2-2-2"}],["path",{"d":"M11 13h4"}],["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2"}]],"browser":[["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"}],["path",{"d":"M2 12h20"}]],"settings":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]],"workspace":[["path",{"d":"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"}]]}
    function productIcon(kind, size = 24) {
      if (kind === 'knowledge') return lineIcon([h('path', {key:'book',d:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14'})], size, 1.65)
      if (productNavIcons[kind]) return lineIcon(productNavIcons[kind].map(([tag, props], key) => h(tag, { ...props, key })), size, 1.65)
      if (kind === 'environments') return lineIcon([
        h('rect', { key: 'top', x: 3, y: 3, width: 18, height: 7, rx: 2 }),
        h('rect', { key: 'bottom', x: 3, y: 14, width: 18, height: 7, rx: 2 }),
        h('path', { key: 'lights', d: 'M7 6.5h.01M7 17.5h.01M14 6.5h3M14 17.5h3' }),
      ], size, 1.65)
      const paths = kind === 'workbench'
        ? [h('path', { key: 'a', d: 'M3.5 10.5 12 3.8l8.5 6.7V20H15v-5.8H9V20H3.5Z' })]
        : kind === 'analysis'
          ? [h('path', { key: 'a', d: 'M4 19V5' }), h('path', { key: 'b', d: 'M4 19h16' }), h('path', { key: 'c', d: 'm7 15 4-5 3 3 5-7' })]
          : kind === 'execution'
            ? [h('path', { key: 'a', d: 'M8.2 3.8h7.6l4.2 6.6-4.2 6.8H8.2L4 10.4Z' }), h('circle', { key: 'b', cx: 12, cy: 10.5, r: 2.6 }), h('path', { key: 'c', d: 'M9.5 20h5' })]
            : kind === 'assets'
              ? [h('path', { key: 'a', d: 'm12 3 8 4-8 4-8-4Z' }), h('path', { key: 'b', d: 'm4 12 8 4 8-4' }), h('path', { key: 'c', d: 'm4 17 8 4 8-4' })]
              : kind === 'agent-runtime'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5 7 7M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5' })]
              : kind === 'settings'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06L7.06 3.8l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06-.06A1.7 1.7 0 0 0 19.4 9c.12.39.33.74.6 1 .3.3.68.5 1.1.6h.1v4h-.1a1.7 1.7 0 0 0-1.7.4Z' })]
              : kind === 'terminal'
                ? [h('path', { key: 'a', d: 'm5 7 4 4-4 4' }), h('path', { key: 'b', d: 'M11 16h7' })]
                : kind === 'browser'
                  ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 8 }), h('path', { key: 'b', d: 'M4 12h16M12 4c2.2 2.3 3.2 5 3.2 8s-1 5.7-3.2 8c-2.2-2.3-3.2-5-3.2-8S9.8 6.3 12 4Z' })]
                  : [h('path', { key: 'a', d: 'M5 3.5h9l5 5V20H5Z' }), h('path', { key: 'b', d: 'M14 3.5V9h5' })]
      return lineIcon(paths, size)
    }

    function utilityIcon(kind) {
      return h('span', { 'data-pangea-nav-icon': true }, productIcon(kind, 21))
    }

    function workspaceLabel(scope, workspaceList) {
      const items = Array.isArray(workspaceList?.items) ? workspaceList.items : []
      const workspace = typeof scope?.cwd === 'string'
        ? items.find(item => item.path === scope.cwd)
        : items.find(item => item.workspaceId === workspaceList?.recentWorkspaceId)
      const title = workspace?.title?.trim()
      if (title) return title
      const cwd = typeof scope?.cwd === 'string' ? scope.cwd.replace(/[\\/]+$/, '') : ''
      const name = cwd.split(/[\\/]/).pop()
      return name || '未选择工作区'
    }

    function ProductHeader({ service, scope, taskRoot, pageId, workspaceList, systemState, assistantVisible, assistantOpen, onToggleAssistant }) {
      const TaskInbox = scope?.cwd && service?.getPages?.().find(page => page.id === 'workbench')?.taskInbox
      return h('header', { 'data-pangea-topbar': true },
        h('div', { 'data-pangea-topbar-title': true }, h('span', { key:pageId, 'data-pangea-topbar-subtitle': true }, pageId === 'workbench' ? '测试工作台' : pageLabels[pageId] || 'PANGEA')),
        h('button', { type:'button', onClick:()=>service.openPage(scope,'workspaces'), 'data-pangea-project': true,
          'data-pangea-workspace': scope?.cwd || undefined, 'data-pangea-hint': scope?.cwd || undefined, 'aria-label': `当前项目：${workspaceLabel(scope, workspaceList)}` },
          productIcon('workspace', 14), h('span', null, workspaceLabel(scope, workspaceList))),
        scope?.sessionId && h(QuickActions, { key:JSON.stringify([scope.sessionId, pageId]), service, scope, pageId }),
        globalThis.dshDesktop ? h('span', { 'data-pangea-platform': true }, 'DESKTOP') : null,
        h('span', { 'data-pangea-topbar-spacer': true }),
        TaskInbox ? h(TaskInbox, { key:JSON.stringify([scope.cwd,taskRoot]), scope, taskRoot }) : null,
        h(MotionControl),
        assistantVisible ? h('button', {
          type: 'button', 'data-pangea-assistant-narrow-toggle': true,
          'aria-expanded': assistantOpen ? 'true' : 'false', onClick: onToggleAssistant,
        }, assistantOpen ? '返回分析' : 'AI 助手') : null,
        systemState && h('div', { 'data-pangea-system-state': true, 'data-state': systemState.state, role: 'status' },
          systemState.state === 'checking' ? waitMark('working') : h('span', { 'data-pangea-system-dot': true, 'aria-hidden': true }, systemState.state === 'ok' ? '✓' : '!'),
          h('span', null, systemState.label)))
    }

    function updateStatusCopy(status) {
      if (!status) return '正在读取 Desktop 版本信息…'
      if (status.phase === 'up-to-date') return '当前通道已是最新版本。'
      if (status.phase === 'checking') return status.source === 'intranet' ? '正在检查 内网更新…' : '正在读取并校验升级包…'
      if (status.phase === 'downloading' && status.activity === 'download') return `正在下载升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloading') return `正在校验升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloaded') return `${status.availableVersion ?? '升级包'} 已就绪`
      if (status.phase === 'install-error') return status.message ?? '升级未完成，当前版本已保留。'
      if (status.phase === 'error') return status.message ?? '升级包校验失败。'
      if (status.phase === 'unsupported') return status.message ?? '当前环境不支持应用内升级。'
      return '当前没有待安装的升级包。'
    }

    const settingsIcons = {"Cpu":[["path",{"d":"M12 20v2"}],["path",{"d":"M12 2v2"}],["path",{"d":"M17 20v2"}],["path",{"d":"M17 2v2"}],["path",{"d":"M2 12h2"}],["path",{"d":"M2 17h2"}],["path",{"d":"M2 7h2"}],["path",{"d":"M20 12h2"}],["path",{"d":"M20 17h2"}],["path",{"d":"M20 7h2"}],["path",{"d":"M7 20v2"}],["path",{"d":"M7 2v2"}],["rect",{"x":"4","y":"4","width":"16","height":"16","rx":"2"}],["rect",{"x":"8","y":"8","width":"8","height":"8","rx":"1"}]],"PackageCheck":[["path",{"d":"M12 22V12"}],["path",{"d":"m16 17 2 2 4-4"}],["path",{"d":"M21 11.127V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.729l7 4a2 2 0 0 0 2 .001l1.32-.753"}],["path",{"d":"M3.29 7 12 12l8.71-5"}],["path",{"d":"m7.5 4.27 8.997 5.148"}]],"SlidersHorizontal":[["path",{"d":"M10 5H3"}],["path",{"d":"M12 19H3"}],["path",{"d":"M14 3v4"}],["path",{"d":"M16 17v4"}],["path",{"d":"M21 12h-9"}],["path",{"d":"M21 19h-5"}],["path",{"d":"M21 5h-7"}],["path",{"d":"M8 10v4"}],["path",{"d":"M8 12H3"}]],"ArrowLeft":[["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]],"ArrowRight":[["path",{"d":"M5 12h14"}],["path",{"d":"m12 5 7 7-7 7"}]],"ChevronRight":[["path",{"d":"m9 18 6-6-6-6"}]],"Pencil":[["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],"Plus":[["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],"Settings2":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]]}
    settingsIcons.Inbox = [["polyline",{"points":"22 12 16 12 14 15 10 15 8 12 2 12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}]]
    settingsIcons.FileArchive = [["path",{"d":"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"}],["path",{"d":"M14 2v6h6"}],["path",{"d":"M10 12h4"}],["path",{"d":"M10 16h4"}],["path",{"d":"M10 8h4"}]]
    settingsIcons.Unplug = [["path",{"d":"m4 16 3-3m7-7 3-3m-5 8 3 3m-1-8 3 3m-3 5-3 3m-4-4-3-3"}],["path",{"d":"M9 6 6 9a4 4 0 0 0 0 6l3 3a4 4 0 0 0 6 0l3-3"}]]
    settingsIcons.FolderOpen = [["path",{"d":"M6 14 7.5 11a2 2 0 0 1 1.8-1H20a2 2 0 0 1 1.9 2.5l-1.5 6A2 2 0 0 1 18.5 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.7.9l.8 1.2A2 2 0 0 0 12 6H18a2 2 0 0 1 2 2v2"}]]
    settingsIcons.Activity = [["path",{"d":"M2 12h4l3-8 4 16 3-8h6"}]]
    settingsIcons.Upload = [["path",{"d":"M12 16V3m-4 4 4-4 4 4"}],["path",{"d":"M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"}]]
    settingsIcons.Plug = [["path",{"d":"M12 22v-5M6 8V3m12 5V3M4 8h16m-2 0v3a6 6 0 0 1-12 0V8"}]]
    settingsIcons.BookOpen = [["path",{"d":"M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"}]]
    function settingsIcon(name) {
      return React.cloneElement(lineIcon(settingsIcons[name].map(([tag, props], key) => h(tag, { ...props, key })), 17, 1.65), { className: 'lucide' })
    }

    function SettingsPage({ scope, visible = true, service, renderFactorySlot }) {
      const packageSettings = service.getPages?.().find(p => p.id === 'injection')?.packageSettings
      const knowledgeSettings = service.getPages?.().find(p => p.id === 'knowledge')?.knowledgeSettings
      const bridge = globalThis.dshDesktop
      const updateAvailable = typeof bridge?.getUpdateStatus === 'function'
        && typeof bridge?.importUpdatePackage === 'function'
        && typeof bridge?.installUpdate === 'function'
      const onlineAvailable = updateAvailable && typeof bridge?.checkForUpdates === 'function'
      const [updateStatus, setUpdateStatus] = React.useState(null)
      const [busyAction, setBusyAction] = React.useState(null)
      const [helperHandoff, setHelperHandoff] = React.useState(false)
      const [actionError, setActionError] = React.useState('')
      const [blockedDismissed, setBlockedDismissed] = React.useState(false)
      const [selectedSection, selectSection] = React.useState('general')
      const destination = service.getBindingTarget(scope)
      const section = destination?.panel === 'motion' ? 'motion' : destination ? 'bindings' : selectedSection
      const setSection = id => {
        if (destination) service.clearBindingTarget()
        selectSection(id)
      }
      const bindingPanels = () => node('div', 'settings-groups',
        ['extensions', 'build'].map(id => {
          const Panel = service.getBindingPanel(id)
          return h('div', { key: id, 'data-binding-panel': id,
            ref: visible && destination?.panel === id ? destination.focus : undefined },
          Panel ? h(Panel, { scope, visible, service, renderFactorySlot })
            : h('p', { className: 'panel settings-form-note', role: 'status' },
                (id === 'build' ? '自动构建' : '工具与技能') + '暂不可用，请检查对应插件是否已加载。'))
        }))
      React.useEffect(() => {
        if (!updateAvailable) return undefined
        let active = true
        void bridge.getUpdateStatus()
          .then(status => { if (active) setUpdateStatus(status) })
          .catch(() => { if (active) setActionError('版本状态读取失败，请重试。') })
        const subscriptionId = typeof bridge.subscribeUpdateStatus === 'function'
          ? bridge.subscribeUpdateStatus(status => { if (active) setUpdateStatus(status) })
          : undefined
        return () => {
          active = false
          if (typeof subscriptionId === 'number') bridge.unsubscribeUpdateStatus?.(subscriptionId)
        }
      }, [bridge, updateAvailable])

      const openModels = () => setSection('models')
      const openExtensions = id => service.openPage(scope,id)
      const checkOnline = async () => {
        if (!onlineAvailable || busyAction) return
        setBusyAction('check')
        setActionError('')
        try {
          const status = await bridge.checkForUpdates()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const importPackage = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('import')
        setActionError('')
        try {
          const status = await bridge.importUpdatePackage()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const installPackage = async () => {
        if (!updateAvailable || busyAction || updateStatus?.phase !== 'downloaded') return
        setBusyAction('install')
        setBlockedDismissed(false)
        setHelperHandoff(false)
        setActionError('')
        try {
          const result = await bridge.installUpdate()
          if (result?.helperLaunched === true) {
            setHelperHandoff(true)
            return
          }
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const refreshUpdateStatus = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('refresh')
        setActionError('')
        try {
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch {
          setActionError('版本状态读取失败，请重试。')
        } finally {
          setBusyAction(null)
        }
      }
      const updateError = actionError
        || (['error', 'install-error', 'unsupported'].includes(updateStatus?.phase) ? updateStatus?.message : '')

      const node = (tag, className, ...children) => h(tag, { className }, ...children)
      const button = (label, action, primary = false, icon = label === '返回工作台' ? 'ArrowLeft' : 'ArrowRight') => h('button', { type: 'button', className: `btn ${primary ? 'primary' : ''}`, onClick: action }, settingsIcon(icon), label)
      const badge = (label, tone = '') => node('span', `badge ${tone}`, label)
      const updateAction = (label, action, primary = false, icon = 'ArrowRight', disabled = false) => h('button', {
        type: 'button', className: `btn ${primary ? 'primary' : ''}`,
        'data-pangea-update-action': action, disabled,
        onClick: action === 'check' ? checkOnline : action === 'import' ? importPackage : action === 'refresh' ? refreshUpdateStatus : installPackage,
      }, settingsIcon(icon), label)
      const updateNotice = (title, message, tone = 'warn') => h('div', {
        className: `settings-update-notice ${tone}`, role: tone === 'danger' ? 'alert' : 'status',
      }, h('strong', null, title), h('p', null, message))
      const updatePackageFile = status => node('div', 'settings-update-file',
        settingsIcon('FileArchive'),
        h('div', null, h('strong', null, status?.packageName ?? (status?.source === 'intranet' ? '内网更新源' : '本地 ZIP 升级包')), h('p', null, status?.source === 'intranet' ? '签名升级包 · 内网' : status?.packageType === 'patch' ? '增量补丁 · 本地导入' : '完整升级 ZIP · 本地导入')),
        badge(status?.packageName ? '已选择' : '正在读取'))
      const updateRoute = (status, patch = status?.packageType === 'patch', tone = 'good') => node('div', 'settings-update-route',
        node('div', '', h('p', null, tone === 'danger' ? '当前安装' : '当前版本'), h('strong', null, status?.currentVersion ?? '正在读取')),
        settingsIcon(tone === 'danger' ? 'Unplug' : 'ArrowRight'),
        node('div', '', h('p', null, tone === 'danger' ? '补丁要求基线' : patch ? '目标版本 · 基线' : '目标版本'), h('strong', null, tone === 'danger' ? status?.baseVersion ?? '—' : status?.availableVersion ?? '—'), patch && tone !== 'danger' && status?.baseVersion ? h('span', { className: 'settings-update-base' }, `补丁基线 ${status.baseVersion}`) : null),
        badge(patch ? tone === 'danger' ? '不匹配' : '增量补丁' : '完整升级包', tone))
      const updatePanel = () => {
        const online = updateStatus?.source === 'intranet'
        const transferring = updateStatus?.activity === 'download'
        const phase = updateStatus?.phase ?? (actionError ? 'status-error' : updateAvailable ? 'loading' : 'unsupported')
        const unpackagedEnvironment = phase === 'unsupported' && /已打包的 Windows/.test(updateStatus?.message ?? '')
        const baseMismatch = phase === 'error' && updateStatus?.packageType === 'patch' && Boolean(updateStatus.baseVersion) && updateStatus.baseVersion !== updateStatus.currentVersion
        const activeBlocked = phase === 'downloaded' && !blockedDismissed && /分析.*(?:运行|进行)/.test(updateStatus?.message ?? '')
        const phaseTitle = helperHandoff ? '正在准备重启' : activeBlocked ? '先完成正在运行的分析' : phase === 'downloaded' && busyAction === 'install' ? '正在检查安装条件' : ({
          available: '发现新版本', loading: '正在读取版本状态', idle: '当前没有待安装的升级包', checking: online ? '正在检查 内网更新' : '正在读取升级包', 'up-to-date': '已是最新版本',
          downloading: transferring ? '正在下载升级包' : '正在校验升级包', downloaded: '升级已就绪', error: online ? '在线更新未完成' : baseMismatch ? '补丁基线与当前版本不一致' : '这个升级包未通过校验',
          'install-error': '升级未完成，当前版本可继续使用', unsupported: '当前环境不支持应用内升级', 'status-error': '暂时无法读取版本状态',
        }[phase] ?? '版本状态暂不可用')
        const descriptions = {
          available: '查看更新说明，再决定是否下载。',
          loading: '正在读取当前 Desktop 与本地升级包状态。',
          idle: onlineAvailable ? '检查 内网更新，或从本机导入签名升级包。' : '从本机选择完整升级包或增量补丁。',
          'up-to-date': '当前发布通道没有更高版本。',
          checking: online ? '正在查找当前通道的新版本并验证更新清单。' : '正在识别包类型并准备校验。',
          downloading: transferring ? '正在从内网下载已锁定版本的升级包，完成后自动校验。' : '检查包的完整性、签名与版本兼容性。',
          downloaded: '升级包已验证。完成当前工作后，可以安排安装并重启。',
          error: baseMismatch
            ? `请选择以 ${updateStatus.currentVersion} 为基线的补丁，或使用完整升级包。`
            : '当前版本保持不变，尚未准备任何安装操作。',
          'install-error': `目标版本 ${updateStatus?.availableVersion ?? '—'} 未能完成安装，当前可用版本已经恢复启动。`,
          unsupported: updateStatus?.message ?? 'ZIP 升级仅在已打包的 Windows Desktop 中可用。',
          'status-error': '尚未确认是否有准备完成的升级包。',
        }
        const content = []
        const busyImport = (busyAction === 'import' || busyAction === 'check') || phase === 'checking' || phase === 'downloading'
        const busyInstall = busyAction === 'install'
        const hasError = Boolean(updateError)
        if (helperHandoff) {
          content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在重启', 'aria-busy': 'true' }, h('span')))
          content.push(h('p', { className: 'settings-form-note' }, 'Desktop 将退出并重新启动，请等待升级完成。'))
        } else if (activeBlocked) {
          content.push(updateNotice('分析会话正在运行', '升级包已保留。任务结束后，返回版本设置重试安装。'))
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('Activity'), h('span', { className: 'small' }, '你可以返回任务列表查看运行状态。'))))
        } else if (busyInstall && phase === 'downloaded') {
          content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': '正在检查安装条件', 'aria-busy': 'true' }, h('span', { style: { width: '34%' } })))
          content.push(h('p', { className: 'settings-form-note' }, '请保持 Desktop 打开，确认安装条件后将开始升级。'))
        } else if (phase === 'checking' || phase === 'downloading') {
          content.push(updatePackageFile(updateStatus))
          if (phase === 'downloading') {
            const percent = Math.round(Math.max(0, Math.min(100, updateStatus?.percent ?? 0)))
            content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': transferring ? '升级包下载进度' : '升级包校验进度', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent }, h('span', { style: { width: `${percent}%` } })))
            content.push(node('div', 'settings-update-progress-label', h('span', null, transferring ? '下载中' : '校验中'), h('strong', null, `${percent}%`)))
          } else {
            content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': online ? '正在检查在线更新' : '正在读取本地升级包', 'aria-busy': 'true' }, h('span')))
            content.push(h('p', { className: 'settings-form-note' }, '请保持 PANGEA Desktop 打开。'))
          }
        } else if (phase === 'downloaded') {
          content.push(updateRoute(updateStatus))
          content.push(node('div', 'settings-update-check', settingsIcon('PackageCheck'), h('span', null, '签名与文件完整性校验已完成。')))
          if (updateStatus?.packageType === 'patch' && updateStatus.baseVersion) {
            const matches = updateStatus.baseVersion === updateStatus.currentVersion
            content.push(node('div', `settings-update-check ${matches ? '' : 'warning'}`, settingsIcon(matches ? 'PackageCheck' : 'ArrowRight'), h('span', null, `补丁基线 ${updateStatus.baseVersion}${matches ? ' 与当前版本一致。' : ` 与当前版本 ${updateStatus.currentVersion} 不一致，不能安装。`}`)))
          }
          if (updateStatus?.message) content.push(updateNotice('安装暂未开始', updateStatus.message))
          if (busyInstall) content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在准备安全重启', 'aria-busy': 'true' }, h('span')))
        } else if (phase === 'error' || phase === 'install-error' || phase === 'unsupported') {
          if (baseMismatch) content.push(updateRoute(updateStatus, true, 'danger'))
          else if (phase === 'error' && updateStatus?.packageName) content.push(updatePackageFile(updateStatus))
          const signatureFailure = phase === 'error' && /签名/.test(updateStatus?.message ?? '')
          content.push(updateNotice(phase === 'unsupported' ? '升级能力不可用' : phase === 'install-error' ? '安装助手报告升级失败' : baseMismatch ? '不能应用这份补丁' : signatureFailure ? '签名校验失败' : online ? '在线更新失败' : '升级包没有通过校验', unpackagedEnvironment ? '当前运行环境没有提供升级包导入与安装能力。' : baseMismatch ? '增量包仅适用于它声明的原始版本。当前安装尚未发生变更。' : phase === 'install-error' ? updateStatus?.message ?? '安装助手未返回失败详情。' : signatureFailure ? '请选择由 PANGEA Desktop 构建生成的签名完整包或补丁包。' : updateStatus?.message ?? updateError ?? descriptions[phase], phase === 'unsupported' ? 'info' : baseMismatch || phase === 'install-error' ? 'warn' : 'danger'))
        } else if (phase === 'status-error') {
          content.push(updateNotice('状态读取失败', '请重新读取最新版本状态。', 'warn'))
        } else if (phase === 'available') {
          content.push(updateNotice(`发现 v${updateStatus.availableVersion}`, '查看更新日志，了解新增功能、问题修复和升级注意事项。', 'info'))
        } else if (phase === 'idle' || phase === 'up-to-date') {
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('FolderOpen'), h('span', { className: 'small' }, onlineAvailable ? '启动后自动检查；下载与安装均由你确认。也可导入离线 ZIP。' : '选择原始 ZIP 文件，无需提前解压。'))))
        } else {
          content.push(node('div', 'settings-update-progress indeterminate', h('span')))
        }
        if (actionError && phase !== 'status-error' && updateStatus?.phase !== 'error' && updateStatus?.phase !== 'install-error') {
          content.push(updateNotice('操作未完成', actionError))
        } else if (hasError && phase === 'loading') {
          content.push(updateNotice('状态读取失败', updateError, 'danger'))
        }

        const actions = []
        if (helperHandoff) {
          actions.push(updateAction('正在重启…', 'install', true, 'PackageCheck', true))
        } else if (activeBlocked) {
          actions.push(button('查看分析任务', () => service.openPage(scope, 'analysis'), true))
          actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => setBlockedDismissed(true) }, '返回版本设置'))
        } else if (busyInstall && phase === 'downloaded') {
          actions.push(updateAction('正在检查…', 'install', true, 'PackageCheck', true))
        } else if (phase === 'status-error') {
          actions.push(updateAction(busyAction === 'refresh' ? '正在重新读取…' : '重新读取状态', 'refresh', true, 'PackageCheck', busyAction === 'refresh' || !updateAvailable))
        } else if (phase === 'available' && typeof bridge?.showUpdateNotes === 'function') {
          actions.push(button('查看更新日志', () => { void bridge.showUpdateNotes().catch(() => setActionError('更新说明未能打开，请重试。')) }, true))
        } else if (phase === 'downloaded') {
          const baseMatches = updateStatus?.packageType !== 'patch' || !updateStatus.baseVersion || updateStatus.baseVersion === updateStatus.currentVersion
          actions.push(updateAction(busyInstall ? '正在准备重启…' : updateStatus?.message ? '重试安装' : '安装并重启', 'install', true, 'PackageCheck', busyInstall || busyImport || !baseMatches))
          actions.push(updateAction(busyImport ? '正在读取…' : '重新导入', 'import', false, 'FileArchive', busyImport || busyInstall))
        } else if (phase === 'checking' || phase === 'downloading' || busyInstall) {
          actions.push(updateAction(phase === 'downloading' ? (transferring ? '正在下载…' : '正在校验…') : busyInstall ? '正在准备重启…' : '正在读取…', 'import', true, 'PackageCheck', true))
        } else if (phase !== 'unsupported') {
          if (onlineAvailable) actions.push(updateAction('检查在线更新', 'check', true, 'PackageCheck', phase === 'loading' || busyImport || busyInstall))
          actions.push(updateAction(busyImport ? (phase === 'checking' ? '正在读取…' : '正在打开…') : baseMismatch ? '选择兼容升级包' : phase === 'install-error' ? '重新导入升级包' : phase === 'error' ? '重新选择升级包' : '导入升级包', 'import', true, phase === 'error' || baseMismatch ? 'FolderOpen' : 'Upload', phase === 'loading' || !updateAvailable || busyImport || busyInstall))
          if (phase === 'install-error') actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => service.openPage(scope, 'workbench') }, '返回工作台'))
        } else {
          actions.push(updateAction('导入升级包', 'import', true, 'FileArchive', true))
        }

        return h(React.Fragment, null,
          node('div', 'settings-section-head', node('div', '', h('h2', null, '版本与升级'), h('p', null, onlineAvailable ? '从内网获取更新，或导入签名升级包；校验后选择合适的时间安装。' : '导入签名升级包，校验后选择合适的时间安装。'))),
          node('div', 'settings-main-cols',
            h('section', { className: 'panel settings-update-card', 'data-pangea-update-state': phase },
              node('div', 'settings-version-hero', h(ProductMark), node('div', '', h('h3', null, 'PANGEA Desktop'), h('p', null, '当前版本 ', h('strong', null, updateStatus?.currentVersion ?? (hasError ? '读取失败' : '正在读取')), ' · Windows'))),
              node('div', 'divider'), node('div', 'settings-fine-label', 'DESKTOP UPDATE'),
              h('h3', { className: 'settings-update-title' },
                activeBlocked ? waitMark('waiting') : helperHandoff || busyInstall || busyImport || phase === 'loading' ? waitMark('working') : null,
                phaseTitle),
              h('p', { className: 'settings-update-description' }, helperHandoff ? '安装助手已经接管接下来的版本替换。' : activeBlocked ? '当前仍有分析会话运行，安装与重启未执行。' : busyInstall && phase === 'downloaded' ? '正在检查运行中的分析并准备已验证升级包。' : descriptions[phase] ?? updateStatusCopy(updateStatus)),
              ...content,
              node('div', 'settings-update-actions', ...actions)),
            h('aside', { className: 'panel settings-help', 'aria-label': '升级前了解' },
              h('h2', { className: 'panel-title' }, updateAvailable && phase !== 'unsupported' ? '升级前了解' : '当前环境'),
              h('p', null, updateAvailable && phase !== 'unsupported' ? '使用 PANGEA Desktop 构建生成的原始签名 ZIP。' : unpackagedEnvironment ? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。' : updateStatus?.message ?? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。'),
              updateAvailable && phase !== 'unsupported' ? h(React.Fragment, null,
                node('div', 'divider'), h('h3', null, '完整包'), h('p', null, '完整校验后准备替换当前版本。'),
                h('h3', null, '增量补丁'), h('p', null, '只接受与当前版本严格匹配的补丁基线。'),
                node('div', 'divider'), h('p', null, '有分析会话运行时，安装与重启会被阻止。可以先完成当前分析。')) : null)))
      }
      const card = (title, description, icon, state, metrics, note, action) => h('section', { className: 'settings-overview-card', 'data-icon': icon },
        node('div', 'settings-overview-head', node('div', 'settings-brand-icon', settingsIcon(icon)), node('div', 'settings-overview-copy', node('div', 'settings-overview-title', h('h3', null, title), state), h('p', null, description)), action),
        metrics, note && node('div', 'settings-overview-foot', node('span', 'settings-form-note', note)))

      const modelCard = card('讨论助手模型', '管理讨论时使用的模型和接口。', 'Cpu', null, null, null, button('打开模型设置', openModels, true))
      const executorCard = card('分析执行器', '在新建分析时选择外部 Agent 和模型。', 'Activity', badge('创建时检查'), null, null, button('选择分析执行器', () => service.requestRunCreation(scope)))

      const extensionCard = card('MCP 与 Skills', '安装技能，管理服务，按流程选择可用的工具。', 'Plug', null, null, null,
        h('div',{className:'settings-shortcuts'},
        button('打开流程绑定', () => setSection('bindings'), true),
        h('button', { type: 'button', className: 'btn', 'data-pangea-native-extensions': 'mcp', onClick: () => openExtensions('mcp') }, '管理 MCP'),
        h('button', { type:'button', className:'btn', 'data-pangea-native-extensions':'skills', onClick:()=>openExtensions('skills') }, '管理 Skills')))
      const versionCard = card('版本与升级', '导入并校验 PANGEA Desktop 签名升级包。', 'PackageCheck', badge('Windows'),
        node('div', 'settings-overview-metrics', node('div', '', node('span', '', '当前版本'), node('strong', '', updateStatus?.currentVersion ?? (updateAvailable ? '待读取' : '未打包'))), node('div', '', node('span', '', '升级状态'), node('strong', '', !updateAvailable ? '当前环境不支持' : actionError ? '读取失败' : !updateStatus ? '正在读取' : updateStatus.phase === 'idle' ? '暂无待安装包' : updateStatusCopy(updateStatus)))),
        '支持完整包与严格匹配基线的增量补丁', button('管理版本', () => setSection('update')))
      const help = node('aside', 'panel settings-help', h('h2', { className: 'panel-title' }, '设置作用范围'), h('p', null, '分析使用外部 Agent，在新建分析中选择并检查就绪状态；讨论助手使用这里配置的内部模型。两类配置分别生效。'), node('div', 'divider'), h('h3', null, '升级你的 Desktop'), h('p', null, '选择原始签名 ZIP，无需提前解压。完成校验后，再决定何时安装并重启。'), h(WaitStylePicker))
      return node('section', 'pangea-ui pangea-settings-workspace',
        h(productUi.PageHeader, { title: '设置', onBack: () => service.openPage(scope, destination?.source || 'workbench'), backLabel: destination ? '返回原页面' : '返回工作台' }),
        node('div', 'settings-layout', h('nav', { className: 'settings-nav', 'aria-label': '设置分类' },
          [['general', '概览', 'SlidersHorizontal'], ['motion', '外观与动效', 'Activity'], ['models', '讨论助手模型', 'Cpu'], ['bindings', '流程绑定', 'Plug'],
            ...(knowledgeSettings ? [['knowledge', '团队知识库', 'BookOpen']] : []),
            ...(packageSettings ? [['build-packages', '构建包管理', 'PackageCheck']] : []),
            ['update', '版本与升级', 'PackageCheck']].map(([id, title, icon]) => h('button', { key: id, type: 'button', ref: section === id ? selectionRef : null, className: section === id ? 'active' : '', 'aria-current': section === id ? 'page' : undefined, onClick: () => setSection(id) }, settingsIcon(icon), title))),
          h('div', { key: section, className: 'settings-content', 'data-settings-section': section }, section === 'update' ? updatePanel()
            : section === 'motion' ? h(AppearanceSettings)
            : section === 'bindings' ? bindingPanels()
            : section === 'knowledge' && knowledgeSettings ? h(knowledgeSettings, { scope, visible })
            : section === 'build-packages' && packageSettings ? h(packageSettings, { scope, visible })
            : section === 'models' ? h('div', { 'data-pangea-native-models': true },
              renderFactorySlot('settings.section.view', { id: 'models', close: () => setSection('general') }))
            : node('div', 'settings-groups',
              h('section', { className: 'panel settings-group', 'aria-label': '执行器和模型' }, executorCard, modelCard),
              h('section', { className: 'panel settings-group', 'aria-label': '工具与技能' }, extensionCard),
              knowledgeSettings && h('section', { className: 'panel settings-group', 'aria-label': '团队知识库' },
                card('团队知识库', '连接 CodeHub，设置自动同步和合并请求审核。', 'BookOpen', null, null, null,
                  button('配置知识源', () => setSection('knowledge')))),
              h('section', { className: 'panel settings-group', 'aria-label': '版本' }, versionCard),
              help))))
    }

    function assistantGlyph() {
      return lineIcon([
        h('path', { key: 'a', d: 'M4 16.5 8.5 12l3.2 2.8L19.5 6' }),
        h('path', { key: 'b', d: 'M5 4h14v16H5Z' }),
        h('circle', { key: 'c', cx: 8.5, cy: 12, r: 1 }),
      ], 28, 1.8)
    }

    function chinesePhase(value) {
      return { PREPARING: '准备中', PLANNING: '规划中', ANALYZING: '分析中', REVIEWING: '检查分析结果', REVIEW: '检查分析结果', INDEPENDENT_REVIEW: '独立检查', COMPARISON_REVIEW: '对照检查', TARGETED_CLOSURE: '完善结果', COMPLETED: '已完成', COMPLETE: '已完成', FAILED: '需要处理', STOPPED: '已停止', INTERRUPTED: '已中断', PENDING: '等待开始', QUEUED: '等待处理', RUNNING: '运行中', FINALIZING: '保存结果' }[String(value ?? '').toUpperCase()] ?? value
    }

    function AssistantPageHeader({ context, onClose }) {
      const record = context?.activeConversationKind === 'analysis' || context?.activeConversationKind === 'architecture'
      const tabs = [
        ['overview', '概览'],
        ['flows', '业务流程'],
        ...(context?.riskApplicable === false ? [] : [['risks', '风险']]),
        ['cases', '测试用例'],
        ['workflow', '运行过程'],
      ]
      const tabCounts = context?.tabCounts ?? {}
      const title = context?.taskTitle || context?.title || '当前分析'
      return h('header', { 'data-pangea-assistant-page-head': true },
        h('div', { 'data-pangea-assistant-page-title-row': true },
          h('div', null, h('h1', { title }, title)),
          h('button', { type: 'button', 'data-pangea-assistant-back': true, onClick: onClose }, lineIcon([h('path', { key:'back', d:'M20 12H4m7-7-7 7 7 7' })],16), '返回任务')),
        h('nav', { 'data-pangea-assistant-task-tabs': true, 'aria-label': '任务页面' }, tabs.map(([type, label]) =>
          h('button', { key: type, type: 'button', 'aria-current': type === (record ? 'workflow' : 'overview') ? 'page' : undefined,
            onClick: () => { onClose(); context?.onOpenTab?.(type) },
          }, label, Number.isFinite(tabCounts[type]) ? h('small', null, ` ${tabCounts[type]}`) : null))))
    }

    function AssistantHeader({ context }) {
      const [detailsExpanded, setDetailsExpanded] = React.useState(false)
      const [pending, setPending] = React.useState(null)
      const [failure, setFailure] = React.useState(null)
      const operationRef = React.useRef(null)
      const percent = Number.isFinite(context?.percent) ? Math.max(0, Math.min(100, context.percent)) : undefined
      const conversations = Array.isArray(context?.conversations) ? context.conversations : []
      const activeConversation = conversations.find(item => item.conversation_id === context?.activeConversationId)
      const kind = activeConversation?.kind ?? context?.activeConversationKind
      const kindLabel = item => item.kind_label || ({ analysis: '分析记录', architecture: '图表', assistant: '讨论' }[item.kind] ?? '讨论')
      const discussionContext = context?.discussionContext ?? {}
      const focus = discussionContext.focus
      const relatedItems = Array.isArray(discussionContext.relatedItems) ? discussionContext.relatedItems : []
      const relatedCases = relatedItems.filter(item => item.kind === 'case')
      const relatedLinks = relatedCases.length > 1
        ? [{ kind: 'cases', id: '', label: `测试用例（${relatedCases.length}） ↗` }, ...relatedItems.filter(item => item.kind !== 'case')]
        : relatedItems
      const sources = Array.isArray(discussionContext.sources) ? discussionContext.sources : []
      const analysisConversation = conversations.find(item => item.kind === 'analysis' && item.session_id
        && (!context.ownerSessionId || item.session_id === context.ownerSessionId))
      const pendingType = context?.conversationPending || (pending?.taskId === context?.taskId ? pending?.type : '')
      const busy = Boolean(pendingType)
      const error = !busy && context?.taskId && failure?.taskId === context.taskId ? failure.message : ''
      const taskTitle = context?.taskTitle || context?.title || '选择一个分析任务'
      const runAction = async (type, conversationId) => {
        if (!context?.taskId || busy || operationRef.current?.taskId === context.taskId) return
        const callback = type === 'create' ? context.onCreateConversation : context.onSelectConversation
        if (typeof callback !== 'function' || (type === 'select' && conversationId === context.activeConversationId)) return
        const operation = { taskId: context.taskId, type, conversationId }
        operationRef.current = operation
        setPending(operation)
        setFailure(null)
        try {
          await callback(conversationId)
        } catch (reason) {
          if (operationRef.current === operation) setFailure({ taskId: operation.taskId,
            message: `${type === 'create' ? '新建讨论失败' : '切换会话失败'}：${reason?.message || String(reason)}` })
        } finally {
          if (operationRef.current === operation) {
            operationRef.current = null
            setPending(null)
          }
        }
      }
      const feedback = busy ? pendingType === 'create' ? '正在创建讨论会话…' : '正在切换会话…'
        : error || (kind === 'analysis' ? '分析记录只读；可新建讨论，继续提问。'
          : kind === 'architecture' ? '当前图表的生成记录。' : '讨论会话，可以继续提问。')
      const conversationTitle = activeConversation?.display_title || activeConversation?.title || '新讨论'
      if (kind === 'assistant') return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind, 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-discussion-top': true },
          h('div', null,
            h('h2', null, '讨论当前分析'),
            h('p', { title: `${taskTitle} · ${conversationTitle}` }, `${taskTitle} · ${conversationTitle}`)),
          h('div', { 'data-pangea-assistant-discussion-controls': true },
            h('div', { 'data-pangea-assistant-session-badge': true },
              h('span', { 'aria-hidden': 'true' }, '讨论会话'),
              h('select', { 'data-pangea-assistant-select': true, 'aria-label': '切换任务会话',
                disabled: busy || !conversations.length, value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`)))),
            h('div', { 'data-pangea-assistant-discussion-actions': true },
              h('button', { type: 'button', 'data-pangea-assistant-new': true, disabled: busy || !context?.taskId,
                onClick: () => runAction('create') }, pendingType === 'create' ? '创建中…' : '新建讨论')))),
        h('div', { 'data-pangea-assistant-discussion-callout': true },
          lineIcon([h('path', { key: 'link', d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }), h('path', { key: 'chain', d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' })], 16),
          `上下文：当前任务 / ${discussionContext.runId || context?.runId ? `RUN ${String(discussionContext.runId || context.runId).replace(/^run[-_ ]/i, '')}` : '待启动'}${focus ? ` / ${focus.kind === 'risk' ? '风险' : '用例'} ${focus.id}` : ''}`,
          h('button', {
            type: 'button', 'data-pangea-assistant-context-toggle': true, 'aria-expanded': detailsExpanded,
            onClick: () => setDetailsExpanded(!detailsExpanded),
          }, detailsExpanded ? '收起详情' : '查看详情')),
        h('div', { 'data-pangea-assistant-right': true, 'data-expanded': detailsExpanded },
        h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('h3', null, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '任务'), h('strong', null, taskTitle)),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${String(discussionContext.runId).replace(/^run[-_ ]/i, '')}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '关注对象'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          analysisConversation ? h('button', { type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id) }, '查看分析记录 ↗') : null),
        h('section', { 'data-pangea-assistant-related': true, 'aria-label': '相关内容' },
          h('h3', null, '相关内容'),
          focus ? h('button', { type: 'button', onClick: () => context.onNavigateTo?.(focus.kind, focus.id) }, focus.kind === 'risk' ? '风险详情 ↗' : '用例详情 ↗') : null,
          ...relatedLinks.map(item => h('button', { key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id) }, item.label)),
          ...sources.map((item, index) => h('button', { key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location }, item.label)))),
        h('p', { 'data-pangea-assistant-discussion-status': true, role: 'status' }, busy && waitMark('working'), feedback),
        error ? h('p', { role: 'alert', 'data-pangea-assistant-discussion-error': true }, error) : null)
      return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind || 'analysis', 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-title': true }, h('span', null, kind === 'assistant' ? '讨论当前分析' : 'AI 助手')),
        h('div', { 'data-pangea-assistant-card': true },
          h('span', { 'data-pangea-assistant-icon': true }, assistantGlyph()),
          h('span', { style: { minWidth: 0 } },
            h('span', { 'data-pangea-assistant-section-label': true }, '当前任务'),
            h('span', { 'data-pangea-assistant-name': true, style: { display: 'block' }, title: taskTitle }, taskTitle),
            (context?.repository || (context?.target && context.target !== taskTitle)) ? h('span', { 'data-pangea-assistant-meta': true }, [context.repository, context.target !== taskTitle && context.target].filter(Boolean).join(' · ')) : null)),
        context?.taskId ? h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('div', { 'data-pangea-assistant-context-heading': true }, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${discussionContext.runId}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, focus.kind === 'risk' ? '关注风险' : '关注用例'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          relatedItems.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '关联内容'),
            h('div', { 'data-pangea-assistant-context-links': true }, relatedItems.map(item => h('button', {
              key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id),
            }, item.label)))) : null,
          sources.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '源码依据'),
            h('div', { 'data-pangea-assistant-context-links': true }, sources.map((item, index) => h('button', {
              key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location,
            }, item.label)))) : null,
          kind === 'assistant' && analysisConversation ? h('button', {
            type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id),
          }, '查看分析记录') : null) : null,
        h('div', { 'data-pangea-assistant-conversations': true, 'aria-busy': busy },
          h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '当前会话'),
            h('div', { 'data-pangea-assistant-actions': true },
              h('select', {
                'data-pangea-assistant-select': true,
                'aria-label': '切换任务会话',
                disabled: busy || !conversations.length,
                value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.length
                ? conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`))
                : h('option', { value: '' }, '尚未创建会话')),
              h('button', { type: 'button', 'data-pangea-assistant-new': true,
                disabled: busy || !context?.taskId,
                onClick: () => runAction('create'),
              }, lineIcon([
                h('path', { key: 'outline', d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8A8.5 8.5 0 0 1 12.5 3H13' }),
                h('path', { key: 'horizontal', d: 'M17 3v8' }), h('path', { key: 'vertical', d: 'M13 7h8' }),
              ], 14), pendingType === 'create' ? '创建中…' : '新建讨论'))),
          context?.phase && kind !== 'assistant' ? h('div', { 'data-pangea-assistant-meta': true },
            `${chinesePhase(context.phase)}${kind === 'analysis' && percent !== undefined ? ` · ${percent}%` : ''}`) : null,
          h('p', { 'data-pangea-assistant-feedback': error ? 'error' : 'status', role: error ? 'alert' : 'status', 'aria-live': 'polite' },
            !busy && !error && kind === 'analysis'
              ? [h('strong', { key: 'heading' }, '本次分析记录为只读'), h('span', { key: 'description' }, '新建讨论会自动带入当前分析的上下文。')]
              : h(React.Fragment,null,busy && waitMark('working'),feedback))))
    }

    function shouldShowAssistantProcess(context) {
      return Boolean(context?.taskId) && (!context.activeConversationKind && !context.activeConversationId && !context.activeConversationSessionId
        || context.activeConversationKind === 'analysis'
        || context.activeConversationKind === 'architecture'
        || (!context.activeConversationKind && context.activeConversationSessionId === context.ownerSessionId))
    }

    function AssistantProcess({ context }) {
      if (!shouldShowAssistantProcess(context)) return null
      const process = context.process ?? {}
      const lastActivity = process.last_activity_at ? new Date(process.last_activity_at).getTime() : NaN
      const activityAge = Number.isFinite(lastActivity) ? Math.max(0, Date.now() - lastActivity) : NaN
      const activityLabel = !Number.isFinite(activityAge) ? '' : activityAge < 60000
        ? `${Math.max(1, Math.round(activityAge / 1000))} 秒前`
        : activityAge < 3600000 ? `${Math.round(activityAge / 60000)} 分钟前`
          : activityAge < 86400000 ? `${Math.round(activityAge / 3600000)} 小时前`
            : new Date(lastActivity).toLocaleString('zh-CN')
      const events = Array.isArray(process.events) ? [...process.events].reverse() : []
      const output = typeof process.output === 'string' && process.output.trim() !== ''
        ? process.output
        : ['stopped','failed','interrupted','killed','completed'].includes(process.status) ? '本次执行没有记录文本输出。' : '等待 Agent 产生可显示的过程输出…'
      const status = process.status ?? 'preparing'
      const feedbackMode = ({
        preparing:'working', pending:'queued', queued:'queued', starting:'working', finalizing:'working',
        running:events.length || process.output ? 'working' : 'thinking', stopping:'stopping',
        completed:'success', failed:'error', interrupted:'error', stopped:'idle', killed:'idle',
        waiting_for_input:'waiting', awaiting_confirmation:'waiting',
      })[status]
      const statusLabel = {
        waiting_for_input: '等待输入', awaiting_confirmation: '等待确认',
        preparing: '准备中', pending: '等待开始', finalizing: '保存结果', starting: '正在启动', queued: '排队中', running: context.activeConversationKind === 'architecture' ? '生成中' : '运行中', stopping: '正在停止',
        completed: '已完成', failed: '失败', killed: '已停止', stopped: '已停止', interrupted: '已中断',
      }[status] ?? chinesePhase(status)
      return h(React.Fragment, null,
        h('section', { 'data-pangea-assistant-process': true, 'aria-label': '当前任务分析过程' },
        h('div', { 'data-pangea-assistant-process-head': true },
          status === 'running' && waitMark(feedbackMode,'wave'),
          h('span', null, h('strong', null, context.activeConversationKind === 'architecture' ? '图表生成 · 执行记录' : '源码区域分析 · 执行记录'),
            context.runId ? h('small', { 'data-pangea-assistant-process-run': true }, `RUN ${String(context.runId).replace(/^run[-_ ]/i, '')}${context?.sourceFileCount ? ` · ${context.sourceFileCount} 个文件` : ''}${context?.sourceFrozen ? ' · 冻结源码' : ''}`) : null),
          h('span', { 'data-pangea-assistant-process-status': status }, feedbackMode && waitMark(feedbackMode), statusLabel)),
        process.error ? h('div', { 'data-pangea-assistant-process-error': true, role: 'alert' }, process.error) : null,
        events.length ? h('ol', { 'data-pangea-assistant-process-events': true, 'aria-label': '最近的执行步骤，按时间倒序' }, events.map((event, index) => {
          const date = event.at != null && event.at !== '' ? new Date(event.at) : null
          const timed = date && Number.isFinite(date.getTime())
          const title = event.title || event.label || chinesePhase(event.stage) || '运行事件'
          const hasDiagnostic = event.label && event.label !== title
          const headline = h(React.Fragment, null, h('strong', null, title),
            event.note ? h('small', { 'data-pangea-event-note': true }, event.note) : null,
            event.duration ? h('small', { 'data-pangea-event-duration': true }, event.duration) : null)
          return h('li', {
            key:`${context.runId || context.taskId}:${event.at ?? index}:${event.stage ?? ''}:${event.tone ?? ''}:${event.ordinal ?? index}`,
            'data-pangea-assistant-process-event': event.tone || 'info',
          },
            h('span', { 'data-pangea-assistant-process-dot': true, 'aria-hidden': true }),
            h('div', null,
              hasDiagnostic ? h('details', { 'data-pangea-event-data': true },
                h('summary', { title:'展开或收起执行详情' }, headline, lineIcon([h('path', { key:'more', d:'m6 9 6 6 6-6' })], 16)),
                h('div', null, event.label)) : headline,
              event.summary ? h('div', { 'data-pangea-assistant-process-summary': true }, event.summary) : null,
              event.source ? h('code', null, event.source) : null,
              event.flowId && context.onNavigateTo ? h('button', { type: 'button', 'data-pangea-assistant-process-flow': true,
                onClick: () => context.onNavigateTo('flow', event.flowId) }, '查看对应流程 ↗') : null),
            timed ? h('time', { dateTime: date.toISOString(), title: date.toLocaleString('zh-CN') },
              date.toLocaleTimeString('zh-CN', { hour12:false })) : null)
        })) : null,
        h(ProcessOutput, { key:JSON.stringify([context.taskId,context.runId,context.attemptId,context.activeConversationId]),
          initiallyOpen:!events.length, active:status==='running' && !!process.output,
          updating:['preparing','pending','queued','starting','running','finalizing','stopping'].includes(status),
          raw:typeof process.output==='string'?process.output:'' },
          context.renderProcessOutput ? context.renderProcessOutput(output) : output)),
        h('footer', { 'data-pangea-assistant-process-footer': true },
          h('span', null, activityLabel ? `最近活动 · ${activityLabel}` : ''),
          h('button', { type: 'button', onClick: () => context.onOpenTab?.('workflow') }, '← 返回运行过程')))
    }

    function assistantSessionId(context) {
      if (!context?.taskId || !context.activeConversationSessionId) return null
      const conversation = context.conversations?.find(item => item.conversation_id === context.activeConversationId)
      if (!conversation || conversation.session_id !== context.activeConversationSessionId) return null
      // A retry can still list the previous analysis conversation before its
      // new owner session has been bound. Do not reopen that old attempt.
      if (conversation.kind === 'analysis' && context.attemptId && conversation.session_id !== context.ownerSessionId) return null
      return conversation.session_id
    }

    // Analysis records remain read-only. Only discussion sessions route to
    // the native composer. The business process view never edits DSH DOM.
    function TaskAssistant({ context, service, onClose }) {
      const sessionId = assistantSessionId(context)
      const routed = {
        ...context,
        onOpenTab: type => { onClose(); context.onOpenTab?.(type) },
        onNavigateTo: (type, id) => { onClose(); context.onNavigateTo?.(type, id) },
      }
      return h('section', { 'data-pangea-task-panel': true, 'aria-label': '任务助手' },
        h(AssistantPageHeader, { context, onClose }),
        h(AssistantHeader, { context: routed }),
        shouldShowAssistantProcess(routed)
          ? h(AssistantProcess, { context: routed })
          : sessionId && context.activeConversationKind === 'assistant' ? h('button', {
            type: 'button', 'data-pangea-discussion-open': true, onClick: () => service.openSession(sessionId),
          }, '在会话中继续讨论') : null)
    }

    function ProductShell({ service, workspaces, page, scope, children }) {
      const selectedTaskId = React.useSyncExternalStore(service.subscribeTaskSelection, service.getSelectedTaskId, service.getSelectedTaskId)
      const workspaceList = React.useSyncExternalStore(
        React.useCallback(listener => workspaces?.list?.subscribe(listener) ?? (() => {}), [workspaces]),
        React.useCallback(() => workspaces?.list?.getSnapshot() ?? null, [workspaces]),
      )
      const productStateKey = scope.cwd
      const initialProductState = productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE
      const [systemState, setSystemState] = React.useState(initialProductState.systemState)
      const [cachedAssistantContext, setAssistantContext] = React.useState(null)
      const assistantContext = cachedAssistantContext
        && (!selectedTaskId || cachedAssistantContext.taskId === selectedTaskId)
        && (!scope?.cwd || cachedAssistantContext.workspaceKey === scope.cwd)
        ? cachedAssistantContext : null

      const [assistantOpen, setAssistantOpen] = React.useState(false)
      const assistantVisible = page.id === 'analysis' && Boolean(assistantContext?.taskId)
      React.useEffect(() => { setAssistantOpen(false) }, [page.id, assistantContext?.taskId])
      React.useEffect(() => {
        const open = () => setAssistantOpen(true)
        window.addEventListener('pangea:open-assistant', open)
        return () => window.removeEventListener('pangea:open-assistant', open)
      }, [])
      React.useLayoutEffect(() => {
        const cached = productStateByWorkspace.get(productStateKey)
        if (cached) {
          setSystemState(cached.systemState)
        }
        const remember = patch => {
          const next = { ...(productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE), ...patch }
          productStateByWorkspace.set(productStateKey, next)
          return next
        }
        const onSystemState = event => {
          const next = event.detail ?? DEFAULT_PRODUCT_STATE.systemState
          remember({ systemState: next })
          setSystemState(next)
        }
        const onRunContext = event => {
          const next = event.detail ?? null
          setAssistantContext(next)
        }
        window.addEventListener('pangea:system-state', onSystemState)
        window.addEventListener('pangea:run-context', onRunContext)
        return () => {
          window.removeEventListener('pangea:system-state', onSystemState)
          window.removeEventListener('pangea:run-context', onRunContext)
        }
      }, [productStateKey])
      const positions = React.useRef(new Map())
      const mountContent = React.useCallback(node => {
        if (!node) return
        const offset = positions.current.get(page.id)
        node.scrollTop = offset?.top || 0
        node.scrollLeft = offset?.left || 0
        pageArrival(node)
      }, [page.id])
      const rememberScroll = event => {
        const node = event.currentTarget
        if (!node.hidden) positions.current.set(page.id, { top:node.scrollTop, left:node.scrollLeft })
      }
      return h('div', { 'data-pangea-shell': true, ...lightEvents },
        h(ProductHeader, { service, scope, taskRoot:productStateKey, pageId:page.id, workspaceList, systemState: managementPages.has(page.id) ? null : systemState, assistantVisible, assistantOpen,
          onToggleAssistant: () => setAssistantOpen(open => !open),
        }),
        h('main', { 'data-pangea-page': page.id },
          h('div', { 'data-pangea-product-content': true, ref:mountContent, onScroll:rememberScroll, hidden: assistantVisible && assistantOpen }, children),
          assistantVisible && assistantOpen ? h(TaskAssistant, {
            context: assistantContext, service, onClose: () => setAssistantOpen(false),
          }) : null))
    }

    function nativePageId(pageId) {
      return `${PAGE_PREFIX}${pageId}`
    }

    function pageIsAvailable(page, scope) {
      return typeof page?.available !== 'function' || page.available(undefined, scope) !== false
    }

    function showProductPageInNavigation(page, scope) {
      return ['workbench', 'analysis', 'assets'].includes(page?.id) || pageIsAvailable(page, scope)
    }

    // Equivalent to the DSH session file grammar. The native file service resolves
    // relative paths against the target session on the host.
    function sessionFileAddress(sessionId, path) {
      const encode = value => encodeURIComponent(value).replace(/%3A/gi, ':')
      const segments = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').split('/').map(encode)
      return 'dsh-resource://file/session/' + encode(sessionId) + '/' + segments.join('/')
    }

    function productScope(sessionId, sessions, workspaces) {
      if (!sessionId) return null
      const visited = new Set()
      let cursor = sessionId
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const row = sessions.byId[cursor]
        const workspace = workspaces.items.find(item => item.sessionIds.includes(cursor))
        const cwd = row?.cwd || workspace?.path
        if (cwd) return { sessionId, cwd, workspaceId: workspace?.workspaceId }
        cursor = row?.parentId
      }
      return null
    }

    function createPangeaService(ctx) {
      const pages = new Map()
      const bindingPanels = new Map()
      let bindingTarget
      const listeners = new Set()
      const runDraftListeners = new Set()
      const injectionDraftListeners = new Set()
      const liveVerificationDraftListeners = new Set()
      const taskSelectionListeners = new Set()
      let sequence = 0
      let revision = 0
      let defaultPageId
      let snapshot = Object.freeze({ revision, pages: Object.freeze([]) })
      let runDraft = Object.freeze({ revision: 0, requestId: 0, intent: 'create', runId: null, assetIds: Object.freeze([]) })
      let injectionDraft = Object.freeze({ revision: 0, requestId: 0, runId: null, taskId: null, caseKeys: Object.freeze([]) })
      let liveVerificationDraft = Object.freeze({ revision: 0, requestId: 0, mode: 'fault_injection', runId: null, faultInjectionTaskId: null, faultInjectionBuildId: null, targets: Object.freeze([]) })
      let nextHandoff = 0
      let selectedTaskId
      const lastPageBySession = new Map()
      let noSessionPage = 'workspaces'

      // Drafts and task IDs belong to one working directory. Moving to a
      // different DSH workspace must not open the previous project's task.
      const empty = { runDraft, injectionDraft, liveVerificationDraft }
      const workspaceState = new Map()
      let currentWorkspace
      function syncWorkspace() {
        const scope = productScope(current.getSnapshot().key, ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot())
        if (!scope || scope.cwd === currentWorkspace) return
        if (currentWorkspace) workspaceState.set(currentWorkspace, {
          runDraft, injectionDraft, liveVerificationDraft, selectedTaskId,
        })
        currentWorkspace = scope.cwd
        const saved = workspaceState.get(scope.cwd) ?? empty
        runDraft = saved.runDraft
        injectionDraft = saved.injectionDraft
        liveVerificationDraft = saved.liveVerificationDraft
        selectedTaskId = saved.selectedTaskId
        for (const group of [runDraftListeners, injectionDraftListeners, liveVerificationDraftListeners, taskSelectionListeners]) {
          for (const listener of [...group]) listener()
        }
        rebuild()
      }

      const tools = { editor: 'files', terminal: 'terminal', browser: 'browser' }
      const current = ctx.uiSession.adapter.current
      const openSession = id => ctx.uiWorkspace.openSession(id)
      const toolAvailable = type => Boolean(tools[type] && ctx.sidebarRightTabs.get(tools[type]))

      function registerProductSession(sessionId, pageId) {
        if (typeof sessionId !== 'string' || !sessionId.trim()) return false
        if (pages.has(pageId)) lastPageBySession.set(sessionId, pageId)
        return true
      }

      function activePage(scope) {
        if (!scope?.sessionId) return pages.get(noSessionPage)
        const page = pages.get(lastPageBySession.get(scope.sessionId))
        return page && pageIsAvailable(page, scope) ? page : pages.get(defaultPageId)
      }

      function rebuild() {
        revision += 1
        const ordered = [...pages.values()].sort((left, right) =>
          (left.order ?? 100) - (right.order ?? 100)
          || left.sequence - right.sequence
          || left.id.localeCompare(right.id))
        snapshot = Object.freeze({ revision, pages: Object.freeze(ordered) })
        for (const listener of [...listeners]) listener()
      }

      function registerBindingPanel(id, component) {
        if (!['extensions', 'build'].includes(id) || typeof component !== 'function') {
          throw new TypeError('Invalid PANGEA binding panel')
        }
        if (bindingPanels.has(id)) throw new Error('PANGEA binding panel already registered: ' + id)
        bindingPanels.set(id, component)
        rebuild()
        return () => {
          if (bindingPanels.get(id) !== component) return
          bindingPanels.delete(id)
          rebuild()
        }
      }

      function registerPage(descriptor) {
        if (!descriptor || typeof descriptor.id !== 'string' || descriptor.id.trim() === '') {
          throw new TypeError('PANGEA page id must be a non-empty string')
        }
        if ((typeof descriptor.title !== 'string' && typeof descriptor.title !== 'function') || typeof descriptor.component !== 'function') {
          throw new TypeError(`PANGEA page "${descriptor.id}" requires title and component`)
        }
        const id = descriptor.id.trim()
        if (pages.has(id)) throw new Error(`PANGEA page id already registered: ${id}`)
        if (descriptor.default === true && defaultPageId && defaultPageId !== id) {
          throw new Error(`PANGEA default page already registered: ${defaultPageId}`)
        }
        const nativeId = nativePageId(id)
        const page = Object.freeze({ ...descriptor, id, nativeId, sequence: sequence++ })
        pages.set(id, page)

        if (descriptor.default === true) defaultPageId = id
        rebuild()
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          if (pages.get(id) !== page) return

          for (const [sessionId, activeId] of lastPageBySession) {
            if (activeId === id) lastPageBySession.delete(sessionId)
          }
          pages.delete(id)
          if (defaultPageId === id) defaultPageId = undefined
          rebuild()
        }
      }

      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      function getSnapshot() { return snapshot }
      function getPages() { return snapshot.pages }

      function getRunDraft() { return runDraft }

      function updateRunDraft(patch = {}) {
        const assetIds = Array.isArray(patch.assetIds)
          ? [...new Set(patch.assetIds.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
          : [...runDraft.assetIds]
        runDraft = Object.freeze({
          ...runDraft,
          ...patch,
          revision: runDraft.revision + 1,
          assetIds: Object.freeze(assetIds),
        })
        for (const listener of [...runDraftListeners]) listener()
        return runDraft
      }

      function subscribeRunDraft(listener) {
        runDraftListeners.add(listener)
        return () => runDraftListeners.delete(listener)
      }

      function selectTask(taskId) {
        const next = typeof taskId === 'string' && taskId.trim() !== '' ? taskId.trim() : undefined
        if (next === selectedTaskId) return selectedTaskId
        selectedTaskId = next
        for (const listener of [...taskSelectionListeners]) listener()
        return selectedTaskId
      }

      function getSelectedTaskId() { return selectedTaskId }

      function subscribeTaskSelection(listener) {
        taskSelectionListeners.add(listener)
        return () => taskSelectionListeners.delete(listener)
      }

      // Activity keeps the settings page mounted. Include the destination in
      // the same navigation update so a previous tab cannot swallow a jump.
      function openBindings(scope, panel = 'extensions') {
        return openPage(scope, 'settings', {
          panel, source: activePage(scope)?.id,
          sessionId: scope?.sessionId, cwd: scope?.cwd,
          focus: element => { element?.scrollIntoView?.({ block: 'start' }) },
        })
      }

      function openPage(scope, pageId, destination) {
        const page = pages.get(pageId)
        if (!page || !pageIsAvailable(page, scope)) return false
        const sessionId = scope?.sessionId ?? current.getSnapshot().key
        if (!sessionId) {
          if (!managementPages.has(page.id)) return false
          noSessionPage = page.id
        } else {
          if (!registerProductSession(sessionId, page.id)) return false
          if (current.getSnapshot().key !== sessionId) openSession(sessionId)
        }
        bindingTarget = page.id === 'settings' ? destination : undefined
        if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) ctx.layout.selectPanel(PANEL_ID)
        rebuild()
        return true
      }

      function openTool(scope, type, { path } = {}) {
        const id = scope?.sessionId
        if (!id || current.getSnapshot().key !== id || !toolAvailable(type)) return false
        const { layout, sidebarRight } = ctx
        let panel = layout.panelInfo.getSnapshot().activePanelId
        if (panel !== null && panel !== PANEL_ID) return false
        const page = panel === PANEL_ID ? activePage(scope) : undefined
        if (panel === PANEL_ID) {
          if (typeof sidebarRight.showForPangea === 'function') {
            try {
              if (!sidebarRight.showForPangea(id)) return false
            } catch (error) {
              console.warn('PANGEA: unable to show the tool sidebar', error)
              return false
            }
          } else if (sidebarRight.mounted.getSnapshot() !== id) {
            // Legacy standalone Web DSH only mounts tools in the conversation.
            // A missing Desktop adapter must never route the user into chat.
            if (globalThis.__PANGEA_INITIAL_CHAT__ || globalThis.__PANGEA_WORKBENCH__ ||
                globalThis.__PANGEA_SETUP__ || globalThis.dshDesktop) return false
            layout.selectPanel(null)
            panel = null
          }
        }
        // The native tab store commits with the next render. A later navigation
        // must win even when the previous session's sidebar is still mounted.
        requestAnimationFrame(() => {
          if (current.getSnapshot().key !== id || layout.panelInfo.getSnapshot().activePanelId !== panel ||
              (panel === PANEL_ID && activePage(scope) !== page) || sidebarRight.mounted.getSnapshot() !== id ||
              !toolAvailable(type)) return
          try {
            if (type === 'editor' && path) sidebarRight.openResource(sessionFileAddress(id, path))
            else sidebarRight.openTab(tools[type])
          } catch (error) {
            console.warn('PANGEA: unable to open the selected tool', error)
          }
        })
        return true
      }

      function openFile(scope, path) {
        return typeof path === 'string' && Boolean(path.trim()) && openTool(scope, 'editor', { path })
      }

      // Use the same session-bound file service as the native viewer. Its HTML
      // frame needs scripts that Desktop blocks, so reports are read as data.
      async function readReport(scope, path, signal) {
        const id = scope?.sessionId
        if (!id || id !== current.getSnapshot().key || !/(?:^|[\\/])report\.html$/i.test(path)) throw Error('当前会话无法读取此报告。')
        const decoder = new TextDecoder('utf-8', { fatal: true })
        const chunks = []
        let offset = 0, version
        for (;;) {
          signal.throwIfAborted()
          const result = await ctx.remote.workspaceFiles.readBytes(id, path, { range: { offset } }, signal)
          signal.throwIfAborted()
          if (!result.ok) throw Error(result.error?.message || '无法读取报告，请检查文件是否仍在当前项目中。')
          const page = result.value
          if (id !== current.getSnapshot().key || page.offset !== offset || (offset && version !== page.version)) {
            throw Error('项目或报告已变化，请重新打开。')
          }
          const size = page.data.byteLength
          if ((page.bytes ?? 0) > 16 * 1024 * 1024 || offset + size > 16 * 1024 * 1024) throw Error('报告超过 16 MB，请打开文字版或导出离线报告。')
          if (!page.eof && !size) throw Error('报告内容不完整，请重新打开。')
          chunks.push(decoder.decode(page.data, { stream: !page.eof }))
          if (page.eof) return chunks.join('')
          offset += size
          version = page.version
        }
      }

      function requestRunCreation(scope, patch = {}) {
        updateRunDraft({ ...patch, intent: 'create', runId: null, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function requestRunSelection(scope, runId, destination) {
        const value = typeof runId === 'string' ? runId.trim() : ''
        if (!value) return false
        updateRunDraft({ intent: 'select-run', runId: value, destination: destination === 'report' ? 'report' : undefined, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function getInjectionDraft() { return injectionDraft }
      function updateInjectionDraft(patch = {}) {
        const caseKeys = Array.isArray(patch.caseKeys)
          ? [...new Set(patch.caseKeys.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean))]
          : [...injectionDraft.caseKeys]
        injectionDraft = Object.freeze({ ...injectionDraft, ...patch, revision: injectionDraft.revision + 1, caseKeys: Object.freeze(caseKeys) })
        for (const listener of [...injectionDraftListeners]) listener()
        return injectionDraft
      }
      function subscribeInjectionDraft(listener) { injectionDraftListeners.add(listener); return () => injectionDraftListeners.delete(listener) }
      function requestFaultInjection(scope, patch = {}) {
        if (!pages.has('injection')) return false
        updateInjectionDraft({
          runId: null, taskId: null, reuseTaskId: null, openTaskId: null, buildId: null, caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, 'injection')
      }
      // A later tab mount must not replay a navigation. The current panel keeps
      // its own immutable copy for the lifetime of the selection or draft.
      function consumeInjectionDraft(requestId) {
        if (requestId && requestId === injectionDraft.requestId) {
          injectionDraft = Object.freeze({ revision: injectionDraft.revision, requestId: 0, caseKeys: Object.freeze([]) })
        }
      }

      function getLiveVerificationDraft() { return liveVerificationDraft }
      function publishLiveVerificationDraft(draft) {
        liveVerificationDraft = Object.freeze(draft)
        for (const listener of [...liveVerificationDraftListeners]) listener()
        return liveVerificationDraft
      }
      function updateLiveVerificationDraft(patch = {}) {
        const targets = Array.isArray(patch.targets) ? Object.freeze([...patch.targets]) : liveVerificationDraft.targets
        return publishLiveVerificationDraft({ ...liveVerificationDraft, ...patch, revision: liveVerificationDraft.revision + 1, targets })
      }
      function subscribeLiveVerificationDraft(listener) { liveVerificationDraftListeners.add(listener); return () => liveVerificationDraftListeners.delete(listener) }
      function requestLiveVerification(scope, patch = {}) {
        // Older companions can configure an environment inside verification,
        // but interpret an unknown view_environment request as a new task.
        const viewEnvironment = patch.mode === 'view_environment'
        if (viewEnvironment && (typeof patch.environmentId !== 'string' || !patch.environmentId.trim())) return false
        const pageId = viewEnvironment || (patch.mode === 'configure_environment' && pages.has('environments'))
          ? 'environments' : 'execution'
        if (!pages.has(pageId)) return false
        updateLiveVerificationDraft({
          mode: 'fault_injection', name: '', runId: null, verifyId: null, environmentId: null, faultInjectionTaskId: null,
          faultInjectionBuildId: null, taskBuildId: null, targets: [], caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, pageId)
      }
      function consumeLiveVerificationDraft(requestId) {
        if (requestId && requestId === liveVerificationDraft.requestId) {
          // Both native pages may stay mounted. Clear the pending request in both.
          publishLiveVerificationDraft({ revision: liveVerificationDraft.revision, requestId: 0, targets: Object.freeze([]) })
        }
      }

      return Object.freeze({
        activePage, openSession, toolAvailable, refreshTools: rebuild, syncWorkspace,
        isCurrentScope: scope => Boolean(scope?.cwd && scope.cwd === currentWorkspace &&
          scope.sessionId && scope.sessionId === current.getSnapshot().key),
        ui: productUi,
        registerPage,
        registerBindingPanel,
        getBindingPanel: id => bindingPanels.get(id),
        getBindingTarget: scope => bindingTarget?.sessionId === scope?.sessionId && bindingTarget?.cwd === scope?.cwd ? bindingTarget : undefined,
        clearBindingTarget: () => { bindingTarget = undefined; rebuild() },
        openBindings,
        openPage,
        openTool,
        openFile,
        readReport,
        getPages,
        subscribe,
        getRunDraft,
        updateRunDraft,
        subscribeRunDraft,
        requestRunCreation,
        requestRunSelection,
        getInjectionDraft,
        updateInjectionDraft,
        subscribeInjectionDraft,
        requestFaultInjection,
        consumeInjectionDraft,
        getLiveVerificationDraft,
        updateLiveVerificationDraft,
        subscribeLiveVerificationDraft,
        requestLiveVerification,
        consumeLiveVerificationDraft,
        registerProductSession,
        selectTask,
        getSelectedTaskId,
        subscribeTaskSelection,
        getSnapshot,

      })
    }

    function useSource(source) {
      return React.useSyncExternalStore(
        React.useCallback(subscribe => source.subscribe(subscribe), [source]),
        React.useCallback(() => source.getSnapshot(), [source]),
      )
    }

    function PageStack({ page, service, scope, renderFactorySlot, useRemoteAccess }) {
      // Keep the user's unsaved form fields when switching business pages.
      // React disconnects effects for hidden pages, including polling requests.
      const [visited, setVisited] = React.useState([page.id])
      const ids = visited.includes(page.id) ? visited : [...visited, page.id]
      React.useLayoutEffect(() => {
        if (!visited.includes(page.id)) setVisited(previous => [...new Set([...previous, page.id])])
      }, [page.id, visited])
      return service.getPages().filter(item => ids.includes(item.id)).map(item => {
        const visible = item.id === page.id
        return h(React.Activity, { key: item.id, mode: visible ? 'visible' : 'hidden' },
          h(item.component, { visible, scope, service, renderFactorySlot, useRemoteAccess }))
      })
    }

    function NativePanel({ ctx, service, renderFactorySlot, useRemoteAccess }) {
      const { key: sessionId } = useSource(ctx.uiSession.adapter.current)
      const sessions = useSource(ctx.sessions.list)
      const workspaces = useSource(ctx.workspaces.list)
      useSource(service)
      const scope = React.useMemo(() => productScope(sessionId, sessions, workspaces), [sessionId, sessions, workspaces])
      const page = service.activePage(scope)
      if (!page) {
        return h('section', { role: 'status', className:'pg-wait-welcome', 'aria-busy': true },
          waitMark('working','hero'), h('h2', null, 'PANGEA'),
          h('p', null, '正在加载工作台…'),waitMark('working','skeleton'))
      }
      const binding = scope ?? {sessionId:null, cwd:'', workspaceId:null}
      return h(ProductShell, { key: binding.cwd, service, workspaces: ctx.workspaces, page, scope:binding },
        h(PageStack, { page, scope:binding, service, renderFactorySlot, useRemoteAccess }))
    }

    // Wait for DSH's initial navigation to commit. A crash handoff only
    // selects an existing conversation; it never creates or resumes a job.
    function initialNavigation(ctx, service) {
      const current = ctx.uiSession.adapter.current
      const panel = ctx.layout.panelInfo
      let initial, committing, stopped = false
      const cleanup = []
      const stop = () => {
        stopped = true
        for (const dispose of cleanup.splice(0)) dispose()
      }
      const unchanged = () => !stopped && current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null
      const workbench = () => {
        const show = unchanged()
        stop()
        if (show) ctx.layout.selectPanel(PANEL_ID)
      }
      const bridge = globalThis.__PANGEA_INITIAL_CHAT__
      if (bridge?.take) {
        // Input while the native workspace is still being restored also wins.
        for (const event of ['pointerdown', 'keydown']) {
          globalThis.addEventListener?.(event, stop, true)
          cleanup.push(() => globalThis.removeEventListener?.(event, stop, true))
        }
      }
      async function restore() {
        if (!unchanged()) return stop()
        if (!bridge?.take) return workbench()
        // Neither a missing IPC reply nor a stale catalog can block startup.
        let timeout = setTimeout(workbench, 2000)
        cleanup.push(() => clearTimeout(timeout), panel.subscribe(() => { if (!unchanged()) stop() }))
        let target
        try { target = await bridge.take() } catch { return workbench() }
        if (!unchanged()) return stop()
        const { workspaceId, sessionId, taskId } = target ?? {}
        if (![workspaceId, sessionId, taskId].every(id => typeof id === 'string' && id.trim())) return workbench()
        // Only a validated crash handoff may show this message. Do not delay navigation.
        const display = setTimeout(() => {
          const doc = globalThis.document
          if (!unchanged() || !doc?.body?.append || !doc.createElement) return
          const card = doc.createElement('div')
          card.className = 'pg-wait-line pg-wait-restore'
          card.setAttribute('role','status')
          const glyph = doc.createElement('pangea-wait')
          glyph.setAttribute('mode','queued')
          glyph.setAttribute('aria-hidden','true')
          card.append(glyph,'正在恢复上次会话…')
          doc.body.append(card)
          cleanup.push(() => card.remove())
        },180)
        cleanup.push(() => clearTimeout(display))
        // IPC and the native catalogs become ready independently. Do not spend
        // the catalog budget waiting for the one-shot desktop reply.
        clearTimeout(timeout)
        timeout = setTimeout(workbench, 12000)
        const tryOpen = () => {
          if (!unchanged()) return stop()
          const spaces = ctx.workspaces.list.getSnapshot()
          const sessions = ctx.sessions.list.getSnapshot()
          if (spaces.phase !== 'ready' || sessions.phase !== 'ready') return
          const space = spaces.items.find(item => item.workspaceId === workspaceId)
          if (!space || spaces.archivedSessionIds.includes(sessionId)) return workbench()
          // byId also contains retained subagents. Only ids is the Host list.
          if (!space.sessionIds.includes(initial) || !space.sessionIds.includes(sessionId) || !sessions.ids.includes(sessionId)) return
          const row = sessions.byId[sessionId]
          if (row?.id !== sessionId || row.origin === 'side' || row.origin === 'subagent' ||
              (row.cwd && row.cwd !== space.path)) return workbench()
          stop()
          try {
            ctx.uiWorkspace.openSession(sessionId)
          } catch {
            if (current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null) ctx.layout.selectPanel(PANEL_ID)
            return
          }
          if (current.getSnapshot().key === sessionId) service.selectTask(taskId)
        }
        cleanup.push(ctx.sessions.list.subscribe(tryOpen), ctx.workspaces.list.subscribe(tryOpen))
        tryOpen()
      }
      const onCurrent = () => {
        const key = current.getSnapshot().key
        if (stopped || committing === key) return
        if (initial || (committing && key)) return stop()
        // A transient retain may disappear before replaceMain commits. Only
        // the first stable native selection is eligible for a startup handoff.
        committing = key
        if (!key) return
        queueMicrotask(() => {
          if (stopped || initial || committing !== key || current.getSnapshot().key !== key) return
          initial = key
          void restore()
        })
      }
      cleanup.push(current.subscribe(onCurrent))
      onCurrent()
      return stop
    }

    function apply(ctx) {
      ctx.effect(installProductStyles, 'dsh-pangea: product shell styles')
      const service = createPangeaService(ctx)
      ctx.effect(() => {
        const sources = [ctx.uiSession.adapter.current, ctx.sessions.list, ctx.workspaces.list]
        const dispose = sources.map(source => source.subscribe(service.syncWorkspace))
        service.syncWorkspace()
        return () => dispose.forEach(stop => stop())
      }, 'dsh-pangea: workspace scope')
      ctx.effect(() => ctx.sidebarRightTabs.subscribe(service.refreshTools), 'dsh-pangea: native tool availability')
      ctx.effect(() => service.registerPage({ id: 'settings', title: '设置', order: 1000, component: SettingsPage }),
        'dsh-pangea: settings')
      ctx.provide('pangea', service)
      for(const view of ['sessions','workspaces']) {
        ctx.effect(()=>service.registerPage({
          id:view, order:view==='sessions'?710:720, title:pageLabels[view],
          component:props=>h(NativeSpaces, {...props,ctx,view}),
        }), 'pangea: '+view)
      }
      registerNavigation(ctx, service)
      ctx.slots.inject('main', function* () {
        yield ctx.slots.register({ name: 'main', key: PANEL_ID },
          props => h(NativePanel, { ...props, ctx, service }))
        yield initialNavigation(ctx, service)
      })
    }

    exports.inject = inject
    exports.nativePageId = nativePageId
    exports.pageIsAvailable = pageIsAvailable
    exports.sessionFileAddress = sessionFileAddress
    exports.productScope = productScope
    exports.createPangeaService = createPangeaService
    exports.TaskAssistant = TaskAssistant
    exports.AssistantPageHeader = AssistantPageHeader
    exports.AssistantHeader = AssistantHeader
    exports.AssistantProcess = AssistantProcess
    exports.shouldShowAssistantProcess = shouldShowAssistantProcess
    exports.assistantSessionId = assistantSessionId
    exports.apply = apply
    return module.exports
  },
})
