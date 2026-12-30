import { hash, randomUUID } from 'node:crypto'
import { isIPv6 } from 'node:net'

const hidden = '[已隐去]'
const privacyError = (reason, offset) => Object.assign(new Error(reason + '，请脱敏后再提交'), {reason, offset})
// Reject compound credentials and common token formats before treating a
// value as a login. Git URLs use the raw name, without decoding delimiters.
export function plainAccount(value) {
  return /^[\p{L}\p{N}_.+][\p{L}\p{N}_.+-]{0,63}$/u.test(value) &&
    !/^(?:gh[pousr]_|github_pat_|glpat-|gldt-|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.)|^[a-z\d_-]{32,}$/i.test(value)
}
function accountInText(value) {
  // An unpunctuated second label can be part of the same token in Chinese.
  if (/(?:密码|口令|密钥|令牌)/u.test(value)) return false
  const name = value.replace(/^\*{1,2}|\*{1,2}$|[（(][\p{Script=Han}]+[）)]$|[,;，；)）\]]+$/gu,'')
  const parts = name.split(/[@\\]/)
  return parts.length <= 2 && parts.every(plainAccount)
}
const passwordKey = /(?:password|passwd|pwd|passphrase|passcode|pass|密码|口令|sshpass\s+-p)["']?\s*(?:[:：=]|为|是)?\s*$/iu
const blocked = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:(?:access[_-]?|refresh[_-]?)?token|secret|api[_-]?key|authorization|access[_-]?key)["']?\s*[:：=]\s*\S+|(?:密钥|令牌)["']?\s*(?:[:：=]|为|是)\s*\S+|\bBearer\s+\S+|\b[A-Za-z]:[\\/]|\/(?:Users|home|Volumes)\//iu
const restrictedKey = /(?:^|[_-])(?:token|secret|api[_-]?key|authorization|access[_-]?key|密钥|令牌)$/iu
const accountLabel = /(?:(?:admin|array|host|device|mgmt|ssh|db|api|login|auth))?(?:user(?:[_-]?name)?|login(?:[_-]?(?:name|user))?|account(?:[_-]?name)?|password|passwd|pwd|passphrase|passcode|pass)/.source
const localLabel = /(?:账号|帐号|账户|用户名|用户|登录名|密码|口令)/.source
const accountKey = new RegExp('(?:^|[_-])(?:' + accountLabel + '|' + localLabel + ')$', 'iu')
const label = String.raw`(?:\b(?:[a-z0-9]+[_-]){0,4}${accountLabel}|${localLabel})`
const assignment = String.raw`${label}["']?[ \t]*(?:[:：=]|为|是)\s*`
const option = /(?:--(?:user(?:name)?|login|account|password|passwd|pwd)|\bsshpass\s+-p|\bcurl\s+(?:-\S+\s+)*-u)[ \t]+/.source
const quotedOrBare = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`\n]*`|\[已隐去\]|[^\s，。；、|\x60]+)/.source
const credential = new RegExp('(' + assignment + '|' + option + '|(?:账号|帐号|用户名|密码|口令)[ \\t]+)' + quotedOrBare, 'giu')
const reference = /^(?:\[已隐去\]|\*{3,}|\$?\{[\w.]+\}|\$(?:\w+_)?(?:password|passwd|pwd|user|username|account)|(?:topo|request|params?)(?:\.\w+|\[["']\w+["']\])+)$/iu

// Handle values, not whole lines. The same recognizer records source values and
// checks the outgoing copy. Never turn arbitrary source content into a regex.
function credentials(text, hide, publishing = false, allowAccounts = false) {
  return text
    .replace(/\b([a-z][a-z\d+.-]{0,31}:\/\/)([^/\s?#]+)@/gi, (match, scheme, pair) => {
      if (allowAccounts && /^(?:ssh|git\+ssh|sftp|https):/i.test(scheme) && (plainAccount(pair) || reference.test(pair))) return match
      for (const piece of pair.split(/:(.*)/s)) if (piece) hide(piece)
      return scheme + hidden + '@'
    })
    .replace(/(<(user(?:name)?|account|login|password|passwd|pwd|账号|用户名|密码|口令)>)([^<]+)(?=<\/\2>)/giu,
      (match, tag, key, value) => allowAccounts && !passwordKey.test(key) && accountInText(value) ? match : tag + hide(value))
    .replace(/(\b(?:user(?:name)?|account)\s+)([\w.-]+)(\s+(?:password|passwd|pwd)\s+)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi,
      (_, userKey, user, passKey, pass) => userKey + (allowAccounts && plainAccount(user) ? user : hide(user)) + passKey + hide(pass))
    .replace(credential, (_, key, token, offset) => {
      const quoted = /^["'`]/.test(token) && token.at(-1) === token[0] && token.length > 1
      if (publishing && !quoted && /^["'`]/.test(token)) throw privacyError('凭据引号不完整', offset)
      const value = quoted ? token.slice(1, -1) : token
      if (!value || reference.test(value)) return key + token
      if (allowAccounts && !passwordKey.test(key) && accountInText(value)) return key + token
      if (key.includes('curl') || key.includes('--user')) {
        for (const piece of value.split(/:(.*)/s)) if (piece) hide(piece)
      }
      return key + (quoted ? token[0] + hide(value) + token[0] : hide(value))
    })
    .replace(/(\b(?:ssh|scp|sftp)\s+(?:-[^\s]+\s+|\d+\s+)*)([\w.+-]+)(?::([^/\s@]+))?(?=@)/gi,
      (match, command, user, password) => {
        if (allowAccounts && !password && plainAccount(user)) return match
        if (password) hide(password)
        return command + hide(user)
      })
    .replace(/(?<![\w.:-])([\w.-]+)(?::([^/\s@]+))?@(?=\[?[\d.:a-f]+(?:\]|\b))/gi, (match, user, password) => {
      if (allowAccounts && !password && plainAccount(user)) return match
      if (password) hide(password)
      return hide(user) + '@'
    })
}

function addresses(text) {
  // Validate complete IPv6 candidates, including mapped IPv4 and zone IDs.
  // A lone :: inside a qualified name or slice is not an address.
  return text.replace(/[\da-f:]+(?:\.\d{1,3}){0,3}(?:%[a-z\d_.-]+)?/gi, (candidate, index) => {
    if (!candidate.includes(':') || candidate.length > 128) return candidate
    const before = text[index - 1] || ''
    const after = text[index + candidate.length] || ''
    if (/\w/.test(after)) return candidate
    if (/\w/.test(before)) {
      // The hex tail of a label such as 'IPv6:' belongs to the label.
      const prefix = candidate.indexOf(':') + 1
      return isIPv6(candidate.slice(prefix)) ? candidate.slice(0, prefix) + hidden : candidate
    }
    if (/^::\d*$/.test(candidate) && before === '[' && after === ']' && /\w/.test(text[index - 2] || '')) return candidate
    if (isIPv6(candidate)) return hidden
    if (candidate.startsWith(':') && isIPv6(candidate.slice(1))) return ':' + hidden
    return candidate
  }).replace(/(?:\d{1,3}\.){3}\d{1,3}\b/g, hidden)
}

function fingerprint(salt, value) {
  return hash('sha256', salt + '\0' + value)
}

// Persist only per-draft salted fingerprints of labelled inputs, never a
// second plaintext secret list. An incomplete index blocks sharing, not study.
export function privateInputs({allowAccounts = false} = {}) {
  const salt = randomUUID()
  const values = new Map()
  const lengths = new Set()
  let overflow = false
  function remember(value) {
    if (overflow || !value || reference.test(value)) return hidden
    if (value.length > 1024 || (lengths.size >= 64 && !lengths.has(value.length)) || values.size >= 4096) {
      overflow = true
      return hidden
    }
    lengths.add(value.length)
    values.set(fingerprint(salt, value), value.length)
    return hidden
  }
  function add(text) {
    if (typeof text === 'string') credentials(text, remember, false, allowAccounts)
  }
  function collect(data) {
    const stack = [data]
    while (stack.length) {
      const item = stack.pop()
      if (!item || typeof item !== 'object') { add(item); continue }
      for (const [key, value] of Object.entries(item)) {
        if (accountKey.test(key) && ['string', 'number'].includes(typeof value)) remember(String(value))
        else stack.push(value)
      }
    }
  }
  function snapshot() {
    if (overflow) return { overflow }
    if (values.size) return { salt, values: [...values] }
  }
  return { add, collect, snapshot }
}

function knownValues(index) {
  if (!index) return text => text
  if (index.overflow || !Array.isArray(index.values) || !index.salt) {
    throw new Error('无法完整核对本机资料中的凭据，请缩小资料范围重新学习后再提交')
  }
  if (index.values.some(pair => !Array.isArray(pair) || !Number.isSafeInteger(pair[1]) || pair[1] < 1 || pair[1] > 1024)) {
    throw new Error('本机凭据检查记录无效，请重新学习后再提交')
  }
  const digests = new Map(index.values)
  const lengths = [...new Set(digests.values())].sort((a, b) => b - a)
  return text => {
    let result = '', start = 0
    for (let pos = 0; pos < text.length; pos++) {
      // Do not replace user names embedded in a different identifier.
      if (pos && /\w/.test(text[pos - 1]) && /\w/.test(text[pos])) continue
      for (const len of lengths) {
        const end = pos + len
        if (end > text.length || (end < text.length && /\w/.test(text[end - 1]) && /\w/.test(text[end]))) continue
        if (digests.get(fingerprint(index.salt, text.slice(pos, end))) !== len) continue
        result += text.slice(start, pos) + hidden
        start = end
        pos = end - 1
        break
      }
    }
    return result + text.slice(start)
  }
}

export function publicationGuard(index, draft, {allowAccounts = false} = {}) {
  // A manual draft can repeat a labelled credential elsewhere without a label.
  const local = privateInputs({allowAccounts})
  if (draft) { local.add(draft.title); local.add(draft.body) }
  const maskLocal = knownValues(local.snapshot())
  const maskKnown = knownValues(index)
  function copy(text, names = allowAccounts) {
    const match = blocked.exec(text)
    if (match) throw privacyError('发现疑似密钥、令牌或本机路径', match.index)
    return maskKnown(maskLocal(addresses(credentials(text, () => hidden, true, names))))
  }
  function check(text, names = allowAccounts) {
    const masked = copy(text, names)
    if (masked === text) return
    let offset = 0
    while (offset < text.length && masked[offset] === text[offset]) offset++
    const reason = names ? '发现疑似密码、凭据或 IP' : '发现疑似账号、密码或 IP'
    throw privacyError(reason, offset)
  }
  function checkAttachment(item, label) {
    if (!item) return
    try {
      const stack = [item]
      while (stack.length) {
        const value = stack.pop()
        if (value && typeof value === 'object') {
          for (const [key, child] of Object.entries(value)) {
            if (restrictedKey.test(key)) throw new Error()
            if (accountKey.test(key) && child != null && !reference.test(String(child))) throw new Error()
            check(key, false)
            stack.push(child)
          }
        } else if (typeof value === 'string' || typeof value === 'number') check(String(value), false)
      }
    } catch {
      throw new Error(label + '含疑似凭据、IP 或本机路径，不能改写已核对的附件。请改用参数并重新精准学习')
    }
  }
  return { copy, check, checkAttachment }
}

export const checkForPrivateContent = publicationGuard().check
