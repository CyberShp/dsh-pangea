// Read-only projection of a PANGEA report. Keep source markup in an inert
// template. Only text and newly created structural elements reach the UI.
const reportTags = new Set('article aside b blockquote br caption code dd details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i kbd li main mark nav ol p pre s section small span strong sub summary sup table tbody td tfoot th thead time tr ul'.split(' '))

export function renderReportDocument(host, source) {
  const doc = host.ownerDocument
  const template = doc.createElement('template')
  template.innerHTML = source
  const targets = new Map()
  const article = doc.createDocumentFragment()
  const append = (parent, node) => {
    if (node.nodeType === 3) { parent.append(doc.createTextNode(node.data)); return }
    if (node.nodeType !== 1 || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return
    const tag = node.localName
    if (tag === 'a') {
      const href = node.getAttribute('href')
      if (!href?.startsWith('#')) { parent.append(doc.createTextNode(node.textContent)); return }
      const link = doc.createElement('button')
      link.type = 'button'
      link.textContent = node.textContent
      link.onclick = () => {
        const target = targets.get(href.slice(1))
        if (!target) return
        for (let n = target; n && n !== host; n = n.parentElement) {
          if (n.localName === 'details') n.open = true
        }
        target.scrollIntoView({ block: 'start' })
      }
      parent.append(link)
      return
    }
    if (!reportTags.has(tag)) return
    const element = doc.createElement(tag)
    if (node.id) targets.set(node.id, element)
    if (tag === 'details' && node.hasAttribute('open')) element.open = true
    if (tag === 'td' || tag === 'th') {
      element.colSpan = Math.min(100, node.colSpan)
      element.rowSpan = Math.min(100, node.rowSpan)
    }
    for (const child of node.childNodes) append(element, child)
    parent.append(element)
  }
  for (const node of template.content.childNodes) append(article, node)
  if (!article.textContent.trim()) throw Error('没有可显示的报告正文，请打开文字版。')
  host.replaceChildren(article)
}

export function createReportReader(React) {
  const h = React.createElement
  return function ReportReader({ read, sessionId, path, onClose, onMarkdown }) {
    const dialog = React.useRef(null), content = React.useRef(null)
    const [status, setStatus] = React.useState('loading')
    const [attempt, retry] = React.useState(0)
    React.useEffect(() => {
      const root = dialog.current
      root.showModal()
      return () => root.close()
    }, [])
    React.useEffect(() => {
      const controller = new AbortController()
      setStatus('loading')
      read({ sessionId }, path, controller.signal).then(source => {
        if (controller.signal.aborted) return
        renderReportDocument(content.current, source)
        setStatus('ready')
      }).catch(error => {
        if (!controller.signal.aborted) setStatus({ error: error.message || '报告读取失败。' })
      })
      return () => controller.abort()
    }, [sessionId, path, read, attempt])
    return h('dialog', { className: 'pangea-ui pangea-report-reader', ref: dialog, 'aria-labelledby': 'report-reader-title',
      onCancel: event => { event.preventDefault(); onClose() } },
      h('header', null, h('h2', { id: 'report-reader-title' }, '分析报告'), h('span', null, 'report.html'),
        onMarkdown && h('button', { type: 'button', className: 'link', onClick: onMarkdown }, '查看文字版'),
        h('button', { type: 'button', className: 'btn', onClick: onClose }, '关闭')),
      status === 'loading' && h('p', { role: 'status' }, '正在读取已保存的报告…'),
      status.error && h('div', { role: 'alert' }, status.error, h('button', { type: 'button', className: 'btn', onClick: () => retry(v => v + 1) }, '重试')),
      h('article', { ref: content, tabIndex: 0, 'aria-label': '报告正文', hidden: status !== 'ready' }))
  }
}
