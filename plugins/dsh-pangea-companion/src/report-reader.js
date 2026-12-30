// Read-only projection of a PANGEA report. Keep source markup in an inert
// template. Only text and newly created structural elements reach the UI.
const reportTags = new Set('article aside b blockquote br caption code dd details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i kbd li main mark nav ol p pre s section small span strong sub summary sup table tbody td tfoot th thead time tr ul'.split(' '))

// Only project links from the document's own outline. A report can have
// thousands of links in the body, so scrolling should only visit the chapters.
function followChapters(host, links, targets) {
  const nav = host.querySelector('nav')
  const chapters = []
  for (const [button, key] of links) {
    const target = targets.get(key)
    if (!target) {
      button.disabled = true
      button.title = '这节内容未包含在已保存的报告中'
    } else if (nav?.contains(button)) chapters.push({ button, target })
  }
  if (!chapters.length) return {}
  const view = host.ownerDocument.defaultView
  nav.setAttribute('aria-label', '报告导航')
  let selected, pending, frame
  function show(item) {
    if (!item || item === selected) return
    selected?.button.removeAttribute('aria-current')
    selected = item
    item.button.setAttribute('aria-current', 'location')
    const row = item.button.getBoundingClientRect(), box = nav.getBoundingClientRect()
    if (row.left < box.left || row.right > box.right) nav.scrollLeft += row.left - box.left - 12
    if (row.top < box.top || row.bottom > box.bottom) nav.scrollTop += row.top - box.top - 12
  }
  function update() {
    frame = null
    if (!host.clientHeight || pending) return
    const top = host.getBoundingClientRect().top
    const offset = parseFloat(view.getComputedStyle(host).scrollPaddingTop) || 0
    let current = chapters[0]
    for (const item of chapters) {
      if (!item.target.getClientRects().length) continue
      if (item.target.getBoundingClientRect().top <= top + offset + 42) current = item
    }
    if (host.scrollTop > 0 && host.scrollTop + host.clientHeight >= host.scrollHeight - 1) {
      current = chapters.findLast(({ target }) => target.getClientRects().length) ?? current
    }
    show(current)
  }
  function schedule() {
    if (!pending && frame == null) frame = view.requestAnimationFrame(update)
  }
  function release() { pending = null }
  host.addEventListener('scroll', schedule, { passive:true })
  host.addEventListener('scrollend', release)
  const interrupts = ['wheel','touchstart','pointerdown','keydown']
  for (const type of interrupts) host.addEventListener(type, release, { passive:true })
  const observer = view.ResizeObserver && new view.ResizeObserver(schedule)
  observer?.observe(host)
  show(chapters[0])
  return {
    jump(target) {
      pending = chapters.find(item => item.target === target)
      show(pending)
    },
    close() {
      if (frame != null) view.cancelAnimationFrame(frame)
      observer?.disconnect()
      host.removeEventListener('scroll', schedule)
      host.removeEventListener('scrollend', release)
      for (const type of interrupts) host.removeEventListener(type, release)
    },
  }
}

// Style only the known header emitted by the analysis report writer, after
// the allowlist pass. Never parse a paragraph or an evidence snippet as UI.
function formatReportFields(doc, article) {
  const main=article.querySelector('nav + main')
  const title=main?.querySelector(':scope > h1:first-child')
  if (!title || !/^PANGEA .{1,48}报告$/.test(title.textContent.trim())) return
  const list=main.querySelector(':scope > h1 + p + ul')
  if (!list) return
  const fields=new Map([['Run','运行编号'],['Analysis profile','分析配置'],['Lifecycle','运行状态'],['Quality','质量判定']])
  const rows=Array.from(list.children)
  const keys=rows.map(row=>row.firstChild?.nodeType===3 ? row.firstChild.data.trim().replace(/:$/,'') : '')
  if (rows.length!==6 || !keys[1].startsWith('分析语言：') || !keys[5].startsWith('质量范围：')) return
  if ([...fields.keys()].some((key,i)=>{
    const index=[0,2,3,4][i], row=rows[index]
    return keys[index]!==key || row.localName!=='li' || row.childNodes.length!==2 ||
      row.lastChild.localName!=='code' || row.lastChild.childElementCount
  })) return
  if (rows[1].childElementCount || rows[5].childElementCount) return
  list.className='pg-report-fields'
  for (let i=0;i<5;i++) {
    const row=rows[i], key=keys[i]
    const label=doc.createElement('span')
    label.textContent=fields.get(key) ?? '分析语言'
    if (fields.has(key)) label.title=key
    if (i===1) row.firstChild.data=row.firstChild.data.trim().slice('分析语言：'.length)
    else row.firstChild.remove()
    row.prepend(label)
    const code=row.querySelector('code')
    if (!code) continue
    const description = key==='Lifecycle' && code.textContent==='complete' ? '已完成'
      : key==='Quality' && code.textContent==='UNRESOLVED' ? '未判定' : ''
    if (description) code.before(doc.createTextNode(description+'  '))
  }
  for (const heading of main.querySelectorAll(':scope > h2')) {
    if (heading.textContent.trim()!=='覆盖数据来源与匹配诊断') continue
    const summary=heading.nextElementSibling
    const sources=summary?.nextElementSibling
    if (summary?.localName==='ul' && sources?.localName==='p' && !sources.childElementCount &&
        sources.textContent.trim()==='[]' && summary.textContent.trim().startsWith('输入来源：0；')) {
      sources.title='[]'
      sources.textContent='覆盖数据来源清单为空。'
      sources.className='pg-report-empty'
    }
  }
  const captions=new Map([['trigger','触发条件'],['system result','系统表现'],['external observation','外部观察'],
    ['impact','影响'],['exclusion condition','排除条件'],['residual effect','残留影响']])
  for (const label of main.querySelectorAll(':scope > details > div > ul > li > strong:first-child')) {
    if (label.childElementCount || label.nextSibling?.nodeType!==3 || !label.nextSibling.data.startsWith('：')) continue
    if (!label.closest('details')?.querySelector(':scope > summary > code')) continue
    const caption=captions.get(label.textContent)
    if (!caption) continue
    label.title=label.textContent
    label.textContent=caption
  }
}

export function renderReportDocument(host, source) {
  const doc = host.ownerDocument
  const template = doc.createElement('template')
  template.innerHTML = source
  const targets = new Map(), links = new Map()
  let outline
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
      links.set(link, href.slice(1))
      link.onclick = () => {
        const target = targets.get(href.slice(1))
        if (!target) return
        for (let n = target; n && n !== host; n = n.parentElement) {
          if (n.localName === 'details') n.open = true
        }
        outline.jump?.(target)
        target.tabIndex = -1
        target.focus({ preventScroll:true })
        target.scrollIntoView({ block:'start', inline:'nearest' })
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
  formatReportFields(doc,article)
  host.replaceChildren(article)
  outline = followChapters(host, links, targets)
  // An expanded record near the lower edge can otherwise expose just its
  // heading. Only move on a direct activation, not on initial open attributes
  // or a chapter link that opens an ancestor in order to reach a child.
  const view=doc.defaultView
  let revealFrame
  function openRecord(event) {
    if (event.defaultPrevented || event.target?.closest?.('button')) return
    const item=event.target?.closest?.('summary')?.parentElement
    if (item?.localName!=='details' || !view?.requestAnimationFrame) return
    if (revealFrame!=null) view.cancelAnimationFrame(revealFrame)
    revealFrame=view.requestAnimationFrame(()=>{
      revealFrame=null
      if (!item.open || !host.contains(item)) return
      const box=host.getBoundingClientRect(), rect=item.getBoundingClientRect()
      const top=box.top+(parseFloat(view.getComputedStyle(host).scrollPaddingTop) || 0)
      const room=box.bottom-top-14
      if (room>0 && (rect.top<top || rect.bottom>box.bottom-14)) {
        item.scrollIntoView({block:rect.height>room?'start':'nearest',inline:'nearest'})
      }
    })
  }
  host.addEventListener('click',openRecord)
  return ()=>{
    if (revealFrame!=null) view.cancelAnimationFrame(revealFrame)
    host.removeEventListener('click',openRecord)
    outline.close?.()
  }
}

// Keep one position in the owning panel, never a copy of the report. A rebuilt
// report can have the same path and Run but a different ordering of evidence.
export async function reportReadingKey(identity, sessionId, path, source) {
  if (!identity || !sessionId || !path || !globalThis.crypto?.subtle) return null
  try {
    const bytes = new TextEncoder().encode(source)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return JSON.stringify([identity, sessionId, path, ...new Uint8Array(digest)])
  } catch { return null } // Reading still works without a version identifier.
}

const reportFocusables = 'button, summary'
export function saveReportPlace(host, key) {
  if (!host || !key) return null
  const nav = host.querySelector('nav')
  const active = host.ownerDocument.activeElement
  return {
    key, top:host.scrollTop, left:host.scrollLeft, navTop:nav?.scrollTop, navLeft:nav?.scrollLeft,
    expanded:[...host.querySelectorAll('details')].map(node => node.open),
    focus:[...host.querySelectorAll(reportFocusables)].indexOf(active), bodyFocus:host.contains(active) && !active.matches(reportFocusables),
  }
}

export function resumeReportPlace(host, key, saved, mayFocus) {
  if (!key || saved?.key !== key) return
  const nav = host.querySelector('nav')
  host.querySelectorAll('details').forEach((node, i) => { node.open = saved.expanded[i] })
  // Separate axis writes cancel one another when chapter navigation uses smooth scrolling.
  host.scrollTo({top:saved.top, left:saved.left, behavior:'instant'})
  nav?.scrollTo({top:saved.navTop, left:saved.navLeft, behavior:'instant'})
  if (mayFocus) {
    const target = saved.bodyFocus ? host : host.querySelectorAll(reportFocusables)[saved.focus]
    target?.focus({preventScroll:true})
  }
}

export function createReportReader(React) {
  const h = React.createElement
  return function ReportReader({ read, sessionId, path, onClose, onMarkdown, identity, readingPlace }) {
    const version = React.useRef(null)
    const initialFocus = React.useRef(null)
    const dialog = React.useRef(null), content = React.useRef(null)
    const [status, setStatus] = React.useState('loading')
    const [attempt, retry] = React.useState(0)
    ;(React.useLayoutEffect || React.useEffect)(() => {
      const root = dialog.current
      const trigger = root.ownerDocument.activeElement
      const host = content.current
      root.showModal()
      initialFocus.current = root.ownerDocument.activeElement
      return () => {
        if (readingPlace && version.current) readingPlace.current = saveReportPlace(host, version.current)
        root.close()
        if (trigger?.isConnected) trigger.focus?.({ preventScroll:true })
      }
    }, [])
    ;(React.useLayoutEffect || React.useEffect)(() => {
      if (status !== 'ready' || !content.current || !readingPlace) return
      const host = content.current
      resumeReportPlace(host, version.current, readingPlace.current, host.ownerDocument.activeElement === initialFocus.current)
    }, [status, readingPlace])
    React.useEffect(() => {
      const controller = new AbortController()
      let disconnect
      setStatus('loading')
      version.current = null
      read({ sessionId }, path, controller.signal).then(async source => {
        if (controller.signal.aborted) return
        const key = readingPlace && reportReadingKey(identity, sessionId, path, source)
        disconnect = renderReportDocument(content.current, source)
        const next = await key
        if (controller.signal.aborted) return
        version.current = next
        setStatus('ready')
      }).catch(error => {
        if (!controller.signal.aborted) setStatus({ error: error.message || '报告读取失败。' })
      })
      return () => { controller.abort(); disconnect?.() }
    }, [identity, sessionId, path, read, attempt, readingPlace])
    return h('dialog', { className: 'pangea-ui pangea-report-reader', ref: dialog, 'aria-labelledby': 'report-reader-title',
      onCancel: event => { event.preventDefault(); onClose() } },
      h('header', null, h('h2', { id: 'report-reader-title' }, '分析报告'), h('span', null, 'report.html'),
        onMarkdown && h('button', { type: 'button', className: 'link', onClick: onMarkdown }, '查看文字版'),
        h('button', { type: 'button', className: 'btn', onClick: onClose }, '关闭')),
      status === 'loading' && h('p', { role: 'status' }, h('pangea-wait',{mode:'working',kind:'inline','aria-hidden':'true'}), '正在读取已保存的报告…'),
      status.error && h('div', { role: 'alert' }, status.error, h('button', { type: 'button', className: 'btn', onClick: () => retry(v => v + 1) }, '重试')),
      h('article', { ref: content, tabIndex: 0, 'aria-busy':status === 'loading', 'aria-label': '报告正文', hidden: status !== 'ready' }))
  }
}
