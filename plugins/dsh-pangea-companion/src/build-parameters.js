// Shared by the form, the scheduler, and Desktop's Skill loader. Fields are
// public build configuration, never commands, checkout overrides or secrets.
const allowed = new Set(['key', 'label', 'type', 'required', 'default', 'description', 'placeholder', 'options', 'min', 'max'])
const reserved = new Set(['build_id', 'request_id', 'job_id', 'repositories', 'repo_id', 'branch', 'commit', 'version', 'parameters',
  'prototype', ...Object.getOwnPropertyNames(Object.prototype).map(name => name.toLowerCase())])
const sensitive = /password|passwd|secret|token|credential|authorization|bearer|cookie|(?:api|private|access)_?key|(?:^|_)(?:pwd|auth)(?:_|$)/i
// Only typed controls can describe credential-related behaviour. A text
// field or a branch suggestion still accepts arbitrary values.
function credentialInput(key, type) {
  if (!sensitive.test(key)) return false
  const name = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
  if (type === 'boolean') return false
  if (type === 'integer') return !/(?:^|_)(?:count|limit|length|size|ttl|timeout|retries|seconds|minutes|days)$/.test(name)
  if (type === 'select') return !/_(?:mode|type|method|policy|strategy|level|algorithm)$/.test(name)
  return true
}
const kinds = new Set(['text', 'integer', 'boolean', 'select', 'branch'])
const variants = new Set(['debug', 'hitest', 'product', 'asan'])
const object = value => value && typeof value === 'object' && !Array.isArray(value)

function check(ok, message = '请检查构建参数声明。') {
  if (!ok) throw Object.assign(new Error(message), { code: 'INVALID_BUILD_PARAMETERS' })
}

function text(value, limit = 256, message) {
  check(typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value), message)
  const result = value.trim()
  check(result.length > 0 && result.length <= limit, message)
  return result
}

function branch(value, message) {
  // A short branch name, not a refspec, revision expression or full ref.
  check(!/^(?:-|refs\/|HEAD$|@$)|\.\.|@\{|[\s~^:?*\[\\]|\.$/.test(value) &&
    value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock')), message)
  return value
}

function valueOfField(field, value) {
  const { label, type, min, max, options } = field
  const message = '请检查构建参数「' + label + '」。'
  if (type === 'boolean') {
    check(typeof value === 'boolean', message)
    return value
  }
  if (type === 'integer') {
    check(Number.isSafeInteger(value) && (min === undefined || value >= min) && (max === undefined || value <= max), message)
    return value
  }
  const string = text(value, 256, message)
  if (type === 'branch') return branch(string, '请填写有效的「' + label + '」短分支名。')
  if (type === 'select') check(options.includes(string), message)
  return string
}

export function parameterSchema(raw) {
  if (raw === undefined) return
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 32)
  const keys = new Set()
  return raw.map((entry, index) => {
    check(object(entry) && Object.keys(entry).every(key => allowed.has(key)))
    const { key, type } = entry
    check(typeof key === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) &&
      !keys.has(key) && kinds.has(type))
    const issue = reserved.has(key.toLowerCase()) ? 'reserved' : credentialInput(key, type) ? 'credential' : null
    if (issue) throw Object.assign(new Error('请核对第 ' + (index + 1) + ' 个构建参数的名称和类型。'), {
      code: 'INVALID_BUILD_PARAMETERS', parameterIndex: index + 1, parameterIssue: issue,
    })
    keys.add(key)
    const field = { key, label: text(entry.label, 64), type }
    if (Object.hasOwn(entry, 'required')) {
      check(typeof entry.required === 'boolean')
      field.required = entry.required
    }
    for (const hint of ['description', 'placeholder']) {
      if (Object.hasOwn(entry, hint)) field[hint] = text(entry[hint])
    }
    for (const bound of ['min', 'max']) {
      if (Object.hasOwn(entry, bound)) {
        check(type === 'integer' && Number.isSafeInteger(entry[bound]))
        field[bound] = entry[bound]
      }
    }
    if (field.min !== undefined && field.max !== undefined) check(field.min <= field.max)
    if (type === 'select' || Object.hasOwn(entry, 'options')) {
      const { options } = entry
      check((type === 'branch' || type === 'select') && Array.isArray(options) && options.length > 0 && options.length <= 64)
      field.options = options.map(option => type === 'branch' ? branch(text(option)) : text(option))
      check(new Set(field.options).size === field.options.length)
    }
    if (key === 'manifest_branch') check(type === 'branch')
    if (key === 'build_variant') check(type === 'select' && field.required && field.options.every(option => variants.has(option)))
    if (Object.hasOwn(entry, 'default')) field.default = valueOfField(field, entry.default)
    return field
  })
}

// Missing optional values are omitted. Defaults are applied by the scheduler
// before freezing the request, never looked up again when replaying a job.
export function parameterValues(fields, values, { partial = false } = {}) {
  check(Array.isArray(fields) && object(values), '构建参数格式无效。')
  const result = {}
  for (const field of fields) {
    if (Object.hasOwn(values, field.key)) result[field.key] = valueOfField(field, values[field.key])
    else check(partial || !field.required, '请填写构建参数「' + field.label + '」。')
  }
  check(Object.keys(result).length === Object.keys(values).length, '存在未声明的构建参数，请刷新后重试。')
  return result
}
