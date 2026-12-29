import { parameterValues } from './build-parameters.js'

// A saved empty dictionary is deliberate: clearing an optional field must not
// resurrect its Skill default on the next visit or on a rebuild.
export function parameterDefaults(fields, saved) {
  return saved ?? Object.fromEntries(fields.filter(f => Object.hasOwn(f, 'default')).map(f => [f.key, f.default]))
}

// Keep the editor's raw string while typing. Only send fields declared by the
// selected Skill. Zero and an explicit boolean false are both meaningful.
export function parameterDraft(fields, draft, partial = false) {
  const values = {}
  const errors = {}
  for (const field of fields) {
    const value = draft[field.key]
    const populated = value !== undefined && !(typeof value === 'string' && value.trim() === '')
    const typed = field.type === 'integer' && typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value
    try {
      Object.assign(values, parameterValues([field], populated ? { [field.key]: typed } : {}, { partial }))
    } catch (e) { errors[field.key] = e.message }
  }
  return { values, errors, valid: !Object.keys(errors).length }
}

const format = value => typeof value === 'boolean' ? (value ? '是' : '否') : String(value)

export function ParameterFields({ React, fields, draft, errors, update, reset, disabled, title, note }) {
  const h = React.createElement
  // A datalist may be resolved with a CSS ID selector. Keep the per-form ID safe across React versions.
  const uid = 'ci-' + React.useId().replace(/[^a-zA-Z0-9_-]/g, '_') + '-'
  const control = field => {
    const { key, type, label, required, placeholder, options, description, min, max } = field
    const id = uid + key
    const message = errors[key] || description
    const props = {
      id, 'aria-label': label, 'aria-required': !!required,
      'aria-invalid': !!errors[key], 'aria-describedby': message ? id + '-note' : undefined,
      disabled, value: draft[key] ?? '',
    }
    const change = value => update({ ...draft, [key]: value })
    const select = type === 'select' || type === 'boolean'
    const integer = type === 'integer'
    const choices = type === 'boolean' ? [true, false] : options
    const suggestions = type === 'branch' && options?.length > 0
    const range = integer && [min != null && '最小 ' + min, max != null && '最大 ' + max].filter(Boolean).join('，')
    return h('div', { className: 'ci-param-field', key },
      h('label', { htmlFor: id }, label, required && h('span', { 'aria-hidden': true }, ' *')),
      select ? h('select', { ...props, value: String(props.value), onChange: e => {
        const value = e.currentTarget.value
        change(type === 'boolean' && value !== '' ? value === 'true' : value)
      } }, h('option', { value: '' }, placeholder || (required ? '请选择' : '未指定')),
      choices.map(option => h('option', { key: String(option), value: String(option) }, format(option))))
        : h('input', { ...props, type: integer ? 'number' : 'text', autoComplete: 'off',
          placeholder: placeholder || range || (type === 'branch' ? '输入或选择基线分支' : ''),
          ...(integer ? { min, max, step: 1 } : { maxLength: 256, list: suggestions ? id + '-list' : undefined }),
          // Browsers expose an incomplete number such as "2e" as an
          // empty value. Mark it invalid instead of silently omitting it.
          onInput: e => change(integer && e.currentTarget.validity?.badInput ? null : e.currentTarget.value) }),
      suggestions && h('datalist', { id: id + '-list' }, options.map(value => h('option', { key: value, value }))),
      message && h('small', { id: id + '-note', role: errors[key] ? 'alert' : undefined }, message))
  }
  return h('section', { className: 'ci-params', 'aria-label': title },
    h('div', { className: 'ci-param-title' }, h('b', null, title),
      h('button', { type: 'button', disabled, onClick: reset }, '恢复默认值')),
    h('div', { className: 'ci-param-grid' }, fields.map(control)),
    h('small', null, note + '请勿填写凭据。'))
}

export function submittedParameters(h, parameters, fields) {
  if (!parameters) return null
  const entries = Object.entries(parameters)
  return h('details', { className: 'ci-submitted' },
    h('summary', null, '已提交参数 · ' + entries.length),
    h('dl', { className: 'ci-param-grid' }, entries.map(([key, value]) =>
      h('div', { key }, h('dt', null, fields?.find(f => f.key === key)?.label || key), h('dd', null, format(value))))))
}

export function businessVersions(h, record) {
  const rows = record?.skill?.request?.repositories
  if (!rows?.length) return null
  return h('section', { className: 'ci-params', 'aria-label': '业务仓版本' },
    h('div', { className: 'ci-param-title' }, h('b', null, '业务仓版本'), h('small', null, '已推送 · 只读')),
    h('div', { className: 'ci-versions' }, rows.map(({ repo_id, branch, commit }) =>
      h('div', { key: repo_id }, h('b', null, repo_id), h('span', null, '分支 ', branch),
        h('code', { title: commit }, commit.slice(0, 10))))))
}

export const parameterStyle = `
.ci-params {
  min-width:0; display:grid; grid-template-columns:minmax(0,1fr); gap:12px;
  padding:16px; border:1px solid var(--vd-line, var(--pangea-hairline,#dfe6f1)); border-radius:10px;
  color:var(--vd-ink, var(--pangea-ink,#22334a)); overflow-wrap:anywhere; font-size:14px
}
.ci-param-title {display:flex; align-items:center; justify-content:space-between; gap:8px 14px; flex-wrap:wrap}
:is(.build-bindings,.ed-shell .iw-main .iw-panel) .ci-param-title button {
  background:transparent; color:var(--pangea-link,#175bc3); padding:4px; border:none; cursor:pointer; font-size:13px
}
.ci-param-grid {display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); gap:14px 18px}
.ci-params .ci-param-field {display:flex; flex-direction:column; gap:6px; min-width:0}
.ci-params .ci-param-field label {display:block; margin:0; font-size:13px; line-height:1.45; color:inherit}
.ci-params .ci-param-field label span {color:#b3273d}
:is(.build-bindings,.ed-shell .iw-main .iw-desk) .ci-param-field :is(input,select) {
  box-sizing:border-box; width:100%; min-width:0; min-height:36px; border:1px solid var(--vd-line,#d5dfeb);
  background:white; color:inherit; font:inherit; padding:7px 10px; margin:0; border-radius:8px
}
:is(.build-bindings,.ed-shell .iw-main .iw-desk) .ci-param-field :is(input,select)[aria-invalid=true] {border-color:#c83d53}
:is(.build-bindings,.ed-shell .iw-main .iw-ci) .ci-params small {
  margin:0; color:var(--vd-muted,#556780); line-height:1.55; font-size:12px
}
:is(.build-bindings,.ed-shell .iw-main .iw-ci) .ci-params small[role=alert] {color:#b3273d}
.ci-versions {display:grid; gap:8px; max-height:170px; overflow:auto}
.ci-versions>div {display:grid; grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto; align-items:baseline; gap:12px; font-size:13px}
.ci-submitted dl {margin:8px 0; overflow-wrap:anywhere}
.ci-submitted dd {margin:4px 0 0; color:var(--vd-ink,#24354a)}
`
