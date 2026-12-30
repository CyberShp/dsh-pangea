import { waitMark } from './verification-motion.js'
// Queue/scene data contains only safe summaries. Fetch the selected receipt's
// display text separately and never send a command to the execution gateway.
const labels = { command: '命令', stderr: '错误输出', stdout: '回显', body: '响应正文' }
const pageBudget = 256 * 1024

async function readReceipt({ url, id, run, command }, signal, field, offset) {
  const query = field ? url + '&' + new URLSearchParams({ field, offset }) : url
  const response = await fetch(query, { signal, cache: 'no-store' })
  if (!response.ok) throw Object.assign(new Error('output unavailable'), { status: response.status })
  const data = await response.json()
  signal.throwIfAborted()
  if (data.status !== 'ok' || data.id !== id || (data.run_id ?? '') !== run ||
      data.command_id !== command || data.field !== field) throw new Error('receipt mismatch')
  if (field) {
    if (typeof data.text !== 'string' || (data.next !== null && (!Number.isSafeInteger(data.next) || data.next <= offset))) {
      throw new Error('invalid output page')
    }
  } else if (!Object.keys(labels).every(key => typeof data[key] === 'string')) {
    throw new Error('invalid output preview')
  }
  return data
}

function Field({ React, source, preview, field, active, failed, onInspect }) {
  const h = React.createElement
  const command = field === 'command'
  const label = labels[field]
  const more = preview.more?.[field] === true
  const ref = React.useRef(null)
  const request = React.useRef(null)
  const [clipped, setClipped] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const [page, setPage] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const value = preview[field]

  // Three rendered lines, including wrapped single-line commands. CSS handles
  // the clipping; the raw text used for clipboard writes is never reflowed.
  React.useLayoutEffect(() => {
    if (!command || more || open) return
    const node = ref.current
    const lines = value.split(/\r\n?|\n/).length
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1 || lines > 3)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [command, more, open, value])

  function cancel() {
    request.current?.abort()
    request.current = null
    setBusy(false)
  }

  async function load(action) {
    if (!active || request.current) return
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setBusy(true)
    setMessage('')
    const copy = action === 'copy'
    let writing = false
    try {
      // Previews can contain an ellipsis and a tail. Never concatenate a
      // preview with full pages. Offsets are server cursors, not JS lengths.
      let next = page ? page.next : more ? 0 : null
      const first = next
      let redacted = page?.redacted || preview.redacted
      const parts = [page?.text ?? (more ? '' : value)]
      while (next !== null) {
        const part = await readReceipt(source, signal, field, next)
        if (part.partial && !preview.partial) throw new Error('incomplete output')
        redacted ||= part.redacted
        parts.push(part.text)
        next = part.next
        if (!copy && (action === 'error' || (next != null && next - first >= pageBudget))) break
      }
      signal.throwIfAborted()
      const text = parts.join('')
      if (copy) {
        writing = true
        await navigator.clipboard.writeText(text)
        if (!signal.aborted) setMessage(redacted ? '已复制脱敏内容' : '已复制')
      } else {
        setPage({ text, next, redacted })
        setOpen(true)
      }
    } catch {
      if (!signal.aborted) setMessage(writing ? '复制失败，可手动选中复制' : '读取失败，请重试')
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const showError = failed && field === 'stderr' && more
  React.useEffect(() => {
    if (!active) { setBusy(false); return }
    if (showError && !page && !message) void load('error')
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [active, showError])

  const button = (title, action, attrs) => h('button', {
    type: 'button', disabled: !active, onClick: () => { onInspect?.(); action() }, ...attrs,
  }, title)
  const partial = preview.partial && !command
  const canExpand = more || clipped
  return h('div', { className: 'vo-field', 'data-field': field },
    h('div', { className: 'vo-tools' },
      h('span', null, label),
      open && page.redacted && !preview.redacted && h('span', null, '敏感内容已隐藏'),
      message && h('span', { role: 'status' }, message),
      busy ? button(h(React.Fragment, null, waitMark(h), '取消读取'), cancel) : h(React.Fragment, null,
        canExpand && button(open ? '收起' + label : '展开' + (partial ? '已存' : '完整') + label,
          () => open ? setOpen(false) : page ? setOpen(true) : void load('open'), { 'aria-expanded': open }),
        button('复制' + (partial ? '已存' : '') + label, () => void load('copy')))),
    h('pre', { ref, 'data-folded': command && !open, 'aria-label': label }, open ? page.text : value),
    open && page.next !== null && !busy && button('继续加载' + label, () => void load('next')))
}

function Receipt({ React, source, row, active, onInspect }) {
  const h = React.createElement
  const box = React.useRef(null)
  const [preview, setPreview] = React.useState(null)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    if (!active || preview || error) return
    const controller = new AbortController()
    const { signal } = controller
    const read = () => readReceipt(source, signal).then(data => {
      if (!signal.aborted) setPreview(data)
    }).catch(reason => {
      if (!signal.aborted) setError(reason.status === 403 ? '本条回执的访问受限' :
        reason.status === 404 ? '未找到本条回执' : '本条命令与回显读取失败')
    })
    let observer
    if (typeof IntersectionObserver === 'undefined') void read()
    else {
      observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting) || signal.aborted) return
        observer.disconnect()
        void read()
      })
      observer.observe(box.current)
    }
    return () => { observer?.disconnect(); controller.abort() }
  }, [active, preview, error])

  const fields = preview && Object.keys(labels).filter(key => preview[key] || preview.more?.[key])
  return h('div', { ref: box, className: 'vo-result' },
    !preview && row.subject && h('code', null, row.subject),
    error ? h('div', { className: 'vo-tools' }, error,
      h('button', { type: 'button', disabled: !active, onClick: () => { onInspect?.(); setError('') } }, '重试')) :
    !preview ? h('span', null, active && waitMark(h), active ? '正在读取回显…' : '回显加载已暂停') : h(React.Fragment, null,
      preview.notice || preview.partial ? h('div', { className: 'vo-warning' }, preview.notice || '仅保存了部分回显') : null,
      preview.redacted && h('div', null, '敏感内容已隐藏'),
      fields.map(field => h(Field, { key: field, React, source, field, preview, active, failed: row.state === 'failed', onInspect })),
      !fields.some(field => field !== 'command') && !preview.partial && !row.error && h('div', null, '无回显')))
}

// A live handle never authorizes full-page reads or copying a partial
// transcript as if the device had finished. Replace it with the receipt on
// settlement. Poll only while this task is active, with one request at a time.
function Stream({ React, source, row, active }) {
  const h = React.createElement
  const [preview, setPreview] = React.useState(null)
  const [message, setMessage] = React.useState('')
  React.useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const { signal } = controller
    let timer
    async function read() {
      try {
        const data = await readReceipt(source, signal)
        if (signal.aborted) return
        setPreview(data)
        setMessage('')
      } catch (error) {
        if (signal.aborted) return
        if (error.status === 404) return setMessage({ mode: 'queued', text: '正在同步最终回执…' })
        if (error.status === 403 || error.status === 409) return setMessage({ mode: 'error', text: '本条实时回显不可用' })
        setMessage({ mode: 'queued', text: '回显同步中断，正在重试…' })
      }
      timer = setTimeout(read, 700)
    }
    void read()
    return () => { clearTimeout(timer); controller.abort() }
  }, [active, source.url])

  const fields = Object.keys(labels).filter(key => preview?.[key])
  const waiting = !fields.some(key => key !== 'command')
  return h('div', { className: 'vo-result' },
    !preview?.command && row.subject && h('code', null, row.subject),
    h('div', { className: 'vo-tools' },
      h('span', null, active && waitMark(h, message?.mode || (waiting ? 'queued' : 'working')),
        !active ? '回显加载已暂停' : message?.text || (waiting ? '等待设备输出…' : '实时回显 · 等待最终回执')),
      preview?.redacted && h('span', null, '敏感内容已隐藏')),
    fields.map(key => h('div', { key, className: 'vo-field', 'data-field': key },
      h('div', { className: 'vo-tools' }, labels[key]),
      h('pre', { 'aria-label': labels[key] }, preview[key]))))
}

export function VerificationOutput({ React, row, task, scope = '', active = true, onInspect }) {
  const streaming = row.state === 'running'
  const command = streaming ? row.stream_id : row.command_id
  const id = task?.id
  if (!command || !id) return null
  const run = task.run_id ?? ''
  const url = '/api/pangea-companion/live-verification?' + scope + new URLSearchParams({
    view: 'output', verify_id: id, command_id: command, run_id: run,
  })
  // Reusing a list slot for another task must clear previously expanded text
  // synchronously, including between runs with the same receipt numbers.
  return React.createElement(streaming ? Stream : Receipt, {
    key: url, React, source: { url, id, run, command }, row, active, onInspect,
  })
}

export const outputStyle = `
  .ed-shell .ed-main .vo-result { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:5px; font:12px/1.5 "Segoe UI","Microsoft YaHei",sans-serif; color:var(--pangea-muted,#4d6787); overflow-wrap:anywhere }
  .ed-shell .ed-main .vo-result .vo-field { min-width:0 }
  .ed-shell .ed-main .vo-result .vo-tools { display:flex; gap:3px 9px; align-items:center; flex-wrap:wrap; min-height:24px }
  .ed-shell .ed-main .vo-result .vo-tools>span:first-child { margin-right:auto }
  .ed-shell .ed-main .vo-result button { font:inherit; min-height:24px; padding:2px 6px; color:var(--pangea-link,#1264ce); background:transparent }
  .ed-shell .ed-main .vo-result button:hover { color:#0652b9; background:#dcecff }
  .ed-shell .ed-main .vo-result :is(pre,code) { margin:0; padding:2px 0; width:100%; min-width:0; max-height:none; text-align:left; color:var(--pangea-ink,#1d3b60); background:none; border:none; box-shadow:none; font:13px/1.55 var(--ed-mono,monospace); tab-size:4; user-select:text }
  .ed-shell .ed-main .vo-result pre { overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:thin; scrollbar-color:#96b6e2 transparent; white-space:pre; overflow-wrap:normal }
  .ed-shell .ed-main .vo-result :is(code,[data-field=command] pre) { white-space:pre-wrap; overflow-wrap:anywhere; color:#016f65 }
  .ed-shell .ed-main .vo-result pre[data-folded=true] { max-height:calc(4.65em + 4px); box-sizing:border-box; overflow:hidden }
  .ed-shell .ed-main .vo-result :is(.vo-warning,[data-field=stderr] pre) { color:#b23a2c }
`
