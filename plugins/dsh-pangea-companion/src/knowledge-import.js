// Both the browser and the local host validate the envelope. Only a single
// selected Markdown body crosses the request boundary. No host paths are used.
const fields = ['id','batch','file','category','topic','title','deployment','model','version',
  'action','articleId','base','ver','body_sha256']
const namePattern = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/
const digestPattern = /^[a-f0-9]{64}$/

// A business domain is a display label. Only id/batch/file select paths.
export function validGuideTopic(topic) {
  return typeof topic === 'string' && topic.length > 0 && topic.length <= 64 &&
    topic.trim() === topic && !/[\x00-\x1f\x7f]/.test(topic)
}

export function guideImportRow(input) {
  if (!input || fields.some(k => typeof input[k] !== 'string' || input[k].trim() !== input[k])) {
    throw Error('清单字段不全或格式有误，请检查导出文件')
  }
  const row = Object.fromEntries(fields.map(k => [k,input[k]]))
  if (!namePattern.test(row.id) || !namePattern.test(row.batch) || row.file !== 'guides/'+row.id+'.md') {
    throw Error('条目标识、批次或 guides 文件位置有误')
  }
  if (!digestPattern.test(row.ver) || !digestPattern.test(row.body_sha256)) throw Error('任务版本或正文摘要格式有误')
  if (!row.category || !validGuideTopic(row.topic)) throw Error('请检查知识空间和用例领域')
  if (row.action === 'new') {
    if (row.articleId || row.base) throw Error('新增条目不能指定原文和基版')
  } else if (row.action === 'revise') {
    if (!row.articleId || !digestPattern.test(row.base)) throw Error('修订缺少原文标识或基版摘要')
  } else throw Error('清单操作应为 new 或 revise')
  return row
}

// kb.py emits one record per line. Fields never contain line breaks. Embedded
// quotes are doubled and spreadsheet-sensitive values have an apostrophe prefix.
function csvRecord(line) {
  const values = []
  const next = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y
  while (true) {
    const match = next.exec(line)
    if (!match) throw Error('CSV 引号或分隔符有误')
    const value = match[1] === undefined ? match[2] : match[1].replace(/""/g,'"')
    values.push(value.replace(/^'(?=[=+@-])/,''))
    if (!match[3]) return values
  }
}

function parseRows(name, text) {
  if (name === 'manifest.json') {
    try { return JSON.parse(text) } catch { throw Error('manifest.json 格式有误，请重新导出') }
  }
  const [first,...lines] = text.split(/\r?\n/).filter(Boolean)
  const headers = csvRecord(first || '')
  if (new Set(headers).size !== headers.length || fields.some(k => !headers.includes(k))) {
    throw Error('fields.csv 表头重复或缺少必需列')
  }
  return lines.map(line => {
    try {
      const values = csvRecord(line)
      if (values.length === headers.length) return Object.fromEntries(headers.map((k,i) => [k,values[i]]))
    } catch { /* A malformed record must not absorb subsequent rows. */ }
    return null
  })
}

async function decodeFile(file) {
  const bytes = await file.arrayBuffer()
  try { return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes) }
  catch { throw Error('文件不是有效的 UTF-8 文本') }
}

export async function importGuideFolder(files, request, progress, signal) {
  const selected = new Map()
  let root
  for (const file of files) {
    const [folder,...parts] = (file.webkitRelativePath || '').split('/')
    if (!folder || !parts.length || (root && root !== folder)) throw Error('请选择一个导出批次目录')
    root = folder
    const path = parts.join('/')
    if (path !== 'manifest.json' && path !== 'fields.csv' && !/^guides\/[^/]+\.md$/.test(path)) continue
    if (selected.has(path)) throw Error('批次目录存在重复文件')
    selected.set(path,file)
  }
  const name = selected.has('manifest.json') ? 'manifest.json' : 'fields.csv'
  const manifest = selected.get(name)
  if (!manifest) throw Error('请选中包含 manifest.json 或 fields.csv 和 guides 子目录的单个导出目录')
  if (manifest.size > 16 * 1024 * 1024) throw Error('清单超过 16 MiB，请按批次导出')
  const rows = parseRows(name,(await decodeFile(manifest)).replace(/^\uFEFF/,''))
  if (!Array.isArray(rows) || !rows.length) throw Error('清单中没有可导入的条目')
  const counts = new Map()
  for (const row of rows) {
    const key = typeof row?.id === 'string' ? row.id.toLowerCase() : null
    if (key) counts.set(key,(counts.get(key) || 0)+1)
  }
  const result = {total:rows.length,done:0,created:0,skipped:0,conflict:0,failed:0,issues:[],stopped:false}
  let last = 0
  progress({...result})
  for (const input of rows) {
    if (signal?.aborted) break
    const label = typeof input?.id === 'string' && namePattern.test(input.id) ? input.id : '第 '+(result.done+1)+' 项'
    try {
      const row = guideImportRow(input)
      if (counts.get(row.id.toLowerCase()) !== 1) throw Error('清单内条目标识重复')
      const selectedBody = selected.get(row.file)
      if (!selectedBody) throw Error('缺少 '+row.file)
      if (selectedBody.size > 80000) throw Error('正文超过 80,000 字节')
      const body = await decodeFile(selectedBody)
      if (signal?.aborted) break
      const response = await request('import-guide',{row,body},signal)
      if (!['created','skipped','conflict'].includes(response?.status)) throw Error('未收到草稿回执，请重选目录核对')
      result[response.status]++
      if (response.status === 'conflict') result.issues.push({label,message:response.message,draftId:response.draftId})
    } catch (error) {
      if (signal?.aborted) break
      result.failed++
      result.issues.push({label,message:error.message || '导入失败'})
    }
    result.done++
    if (Date.now()-last >= 100) {
      progress({...result})
      last = Date.now()
    }
  }
  result.stopped = result.done < result.total
  progress({...result})
  return result
}
