// A removal changes only this draft. Keep a versioned receipt per removed
// selection and its original order, never a second copy of the asset contents.
function receipt(item) {
  const { asset_id:id, title, asset_type:type, input_revision:input, revision } = item
  return { id, title, type, input, revision }
}

export function reconcileRemovals(previous, selected, nextIds) {
  const keep = new Set(nextIds)
  const records = previous.records.filter(record => !keep.has(record.id))
  const missing = selected.filter(item => !keep.has(item.asset_id))
  const order = records.length ? [...previous.order] : []
  const known = new Set(order)
  for (const item of selected) {
    if (!known.has(item.asset_id)) { order.push(item.asset_id); known.add(item.asset_id) }
  }
  const dropped = new Set(missing.map(item => item.asset_id))
  return {
    order, records: [...missing.map(receipt), ...records.filter(record => !dropped.has(record.id))],
  }
}

export function restoreSelection(history, record, fresh, selectedIds) {
  if (!history.records.includes(record) || selectedIds.includes(record.id)) return { error:'选材已更新，请重新核对当前资料。' }
  if (fresh?.asset_id !== record.id || fresh.status !== 'available' || fresh.result_stale || !fresh.title ||
      (record.type && fresh.asset_type !== record.type)) return { error:'资料已失效或不可用，请从资产库重新选择。' }
  // input_revision identifies the exact analysis input. Older catalogs only
  // expose revision. Missing version proof must not silently import new data.
  const valid = record.input != null && record.input !== ''
    ? fresh.input_revision === record.input
    : record.revision != null && record.revision !== '' && fresh.revision === record.revision
  if (!valid) return { error:'资料版本已变化或无法核对，请从资产库重新选择。' }
  const earlier = new Set(history.order.slice(0, history.order.indexOf(record.id)))
  const after = selectedIds.findIndex(id => !earlier.has(id))
  const ids = selectedIds.slice()
  ids.splice(after < 0 ? ids.length : after,0,record.id)
  return { ids }
}

const style = `
.pangea-create-workspace .pg-recovery {
  padding:10px 13px; border-radius:9px; color:#305479; background:#f0f7ff;
  border:1px solid #d4e7fc; margin:12px 0; font-size:13px; line-height:1.5;
}
.pg-recovery .pg-recovery-head { font-size:12px; color:#516c8b; margin-bottom:3px }
.pg-recovery .pg-recovery-row { display:flex; align-items:center; gap:10px; min-width:0 }
.pg-recovery .pg-recovery-row > span { flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.pg-recovery .pg-recovery-row button { flex:none; display:inline-flex; align-items:center; gap:4px; color:#075dc8;
  font:inherit; padding:4px 8px; border:none; border-radius:6px; background:none; cursor:pointer }
.pg-recovery .pg-recovery-row button:is(:disabled,[aria-disabled=true]) { color:#657c97; cursor:default }
.pg-recovery .pg-recovery-row button:enabled:not([aria-disabled=true]):hover { background:#dcecff }
.pg-recovery .pg-recovery-row svg { width:15px; height:15px }
.pg-recovery [role=alert] { font-size:13px; line-height:1.5; color:#9f4302 }
.pg-recovery summary { cursor:pointer; padding:4px 0; font-size:12px; color:#3b6393 }
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .pg-recovery { animation:pg-selection-in var(--pangea-motion-normal,220ms) ease-out }
}
@keyframes pg-selection-in { from { opacity:0; transform:translateY(-4px) } }
`
const empty = { records:[], order:[] }

export function useInputRecovery(React, {scope, cwd, active, ids, read, onRestore, panel, icon}) {
  const h = React.createElement
  const [history, setHistory] = React.useState(empty)
  const [pending, setPending] = React.useState(null)
  const [error, setError] = React.useState(null)
  const operation = React.useRef(null)
  const positions = React.useRef(null)
  const focus = React.useRef(null)
  const useLayout = React.useLayoutEffect || React.useEffect
  const current = scope && history.scope === scope ? history : empty
  const membership = JSON.stringify(ids)
  function cancel() {
    operation.current?.abort()
    operation.current = null
    setPending(null)
  }
  function clear() {
    cancel()
    positions.current = null
    focus.current = null
    setHistory(empty)
    setError(null)
  }

  useLayout(() => {
    // Activity can retain the component across pages. Invalidate outstanding
    // reads on hide, and clear records when a different draft takes its place.
    setPending(null)
    if (scope !== history.scope && history.records.length) clear()
    if (current.records.some(record => ids.includes(record.id))) {
      setHistory({...current,records:current.records.filter(record => !ids.includes(record.id))})
    }
    return () => {
      operation.current?.abort()
      operation.current = null
    }
  },[scope,active,membership])

  function measure(target,trigger) {
    const root = panel.current
    const source=root?.ownerDocument?.activeElement
    focus.current=(!trigger || source===trigger) && source?.matches?.(':focus-visible') ? target : null
    if (!root || root.ownerDocument?.documentElement.dataset.pangeaMotion === 'quiet' ||
      root.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return
    positions.current = new Map([...root.querySelectorAll('[data-pg-material]')].map(el=>[el.dataset.pgMaterial,el.getBoundingClientRect().top]))
  }
  useLayout(() => {
    const before = positions.current
    const nextFocus = focus.current
    focus.current = null
    positions.current = null
    if (!active || !panel.current) return
    if (nextFocus === true) panel.current.querySelector('.pg-recovery button')?.focus()
    if (!before && !nextFocus) return
    const duration=parseFloat(panel.current.ownerDocument.documentElement.style?.getPropertyValue?.('--pangea-motion-normal')) || 220
    for (const el of panel.current.querySelectorAll('[data-pg-material]')) {
      if (nextFocus === el.dataset.pgMaterial) el.querySelector('summary')?.focus()
      if (!before) continue
      const dy = before.get(el.dataset.pgMaterial) - el.getBoundingClientRect().top
      if (!dy && Number.isFinite(dy)) continue
      const from = Number.isFinite(dy) ? {transform:`translateY(${dy}px)`} : {opacity:0, transform:'translateX(6px)'}
      el.animate?.([from, {opacity:1,transform:'none'}], {id:'pangea-material',duration,easing:'cubic-bezier(.22,.78,.24,1)'})
    }
  }, [membership])

  function record(selected, nextIds) {
    cancel()
    measure(selected.some(item=>!nextIds.includes(item.asset_id)))
    setError(null)
    setHistory({scope, ...reconcileRemovals(current,selected,nextIds)})
  }
  async function restore(record,trigger) {
    if (!active || operation.current || !current.records.includes(record)) return
    const controller = new AbortController()
    operation.current = controller
    setPending(record.id)
    setError(null)
    try {
      const fresh = await read({cwd,assetId:record.id,signal:controller.signal})
      if (controller.signal.aborted) return
      const result = restoreSelection(current,record,fresh,ids)
      if (result.error) return setError({record,message:result.error})
      measure(record.id,trigger)
      onRestore(fresh,result.ids)
      setHistory({...current,records:current.records.filter(item => item !== record)})
    } catch {
      if (!controller.signal.aborted) setError({record,message:'暂时无法核对这份资料，请重试或从资产库重新选择。'})
    } finally {
      if (operation.current === controller) { operation.current = null; setPending(null) }
    }
  }
  const rows = current.records.filter(record=> !ids.includes(record.id))
  const row = (record,i) => h('div',{key:record.id},
    h('div',{className:'pg-recovery-row'},
      h('span',{title:record.title},record.title),
      h('button',{type:'button', 'aria-label':`撤销移除 ${record.title}`, disabled:!active,
        'aria-disabled':!!pending, 'aria-busy':pending===record.id,
        onClick:event=>{if(!pending)void restore(record,event.currentTarget)}},icon('Undo2'),pending === record.id ? '核对版本…' : i ? '恢复' : '撤销')),
    error?.record === record && h('div',{role:'alert'},error.message))
  const content = rows.length ? h('aside',{className:'pg-recovery', 'aria-label':'本次移除的资料'},
    h('style',null,style),
    h('div',{className:'pg-recovery-head',role:'status'},`已从本次分析移除 ${rows.length} 份资料，源文件仍保留`),
    row(rows[0],0),
    rows.length > 1 && h('details',null,h('summary',null,`另有 ${rows.length-1} 份已移除资料`),rows.slice(1).map(item=>row(item,1)))) : null
  return {record, clear, content, has:id=>rows.some(item=>item.id === id)}
}
