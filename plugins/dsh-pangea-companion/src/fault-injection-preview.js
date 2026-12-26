// These projections operate exclusively on an already checked replacement or
// the recorded Git patch. A filename is a lookup key, never a filesystem path.
const MAX_INPUT = 256 * 1024
const MAX_ROWS = 3
const unsafe = /secret|pass(?:word|phrase|wd)|token|auth|cookie|credential|private|api[_-]?key|bearer|ssh|prompt|instruction|pangea|hit:|sk-[\w-]+|(?:^|[^a-z])(?:fi|key|env|config|cert)(?:[^a-z]|$)/i
function sourceFile(file) {
  return typeof file === 'string' && file.length <= 320 && !unsafe.test(file) &&
    /^(?:[a-z0-9_+-][a-z0-9_+.-]*\/)*[a-z0-9_+-][a-z0-9_+.-]*\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|java|go|kt|rs|swift|js|ts|py)$/i.test(file)
}

// Avoid comments, strings, prompts, long opaque values and control sequences.
// A suppressed side must not turn a replacement into an apparent insertion.
function safeLine(line) {
  if (!/^[\t\x20-\x7e]{1,120}$/.test(line) || !line.trim() || unsafe.test(line)) return false
  const bare = line.replace(/'[a-z0-9]'/ig, '')
  return !/["'\x60\\#$@]|\/\/|\/\*|\*\/|:\/\/|[a-z0-9]{24}|\d{9}|(?:\d+\.){3}\d+/i.test(bare) &&
    /[();{}=]|^\s*(?:return|break|continue|raise|throw)\b/.test(line)
}

function snippet(mode, line, removed, added) {
  if (!Number.isSafeInteger(line) || line < 1 || line > 1_000_000 || (!removed.length && !added.length)) return
  const take = rows => {
    const result = []
    for (const row of rows.slice(0, MAX_ROWS)) {
      if (!safeLine(row)) break
      result.push(row)
    }
    return result
  }
  const before = take(removed), after = take(added)
  if ((removed.length && !before.length) || (added.length && !after.length)) return
  const truncated = before.length < removed.length || after.length < added.length
  return { mode, line, before, after, ...(truncated ? { truncated } : {}) }
}

function lines(text) {
  const rows = text.split(/\r?\n/)
  if (rows.at(-1) === '') rows.pop()
  return rows
}

// The host has already found a unique match. Compare whole lines so even a
// replacement in the middle of a line has its actual boundary and line number.
export function replacementPreview(file, previous, next, dryRun) {
  if (!sourceFile(file) || previous.length > MAX_INPUT || next.length > MAX_INPUT || previous === next) return
  const a = lines(previous), b = lines(next)
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let endA = a.length, endB = b.length
  while (endA > i && endB > i && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  // A single edit can span several changes. End the first block at a nearby
  // matching line instead of presenting unchanged context as a removal.
  outer: for (let distance = 1; distance <= 12; distance++) {
    for (let left = 0; left <= distance; left++) {
      const right = distance - left
      if (i + left < endA && i + right < endB && a[i + left] === b[i + right]) {
        endA = i + left; endB = i + right
        break outer
      }
    }
  }
  return snippet(dryRun ? 'preflight' : 'check', i + 1, a.slice(i, endA), b.slice(i, endB))
}

// Replay only the first changed block of this exact file. Reject quoted,
// renamed, binary and ambiguous patches instead of guessing their location.
function firstBlock(file, diff) {
  if (!sourceFile(file) || typeof diff !== 'string' || diff.length > MAX_INPUT) return
  const rows = lines(diff)
  const header = 'diff --git a/' + file + ' b/' + file
  const start = rows.indexOf(header)
  if (start < 0 || start !== rows.lastIndexOf(header)) return
  let i = start + 1
  while (/^(?:index |new file mode |old mode |new mode )/.test(rows[i])) i++
  if (rows[i] !== '--- a/' + file && rows[i] !== '--- /dev/null') return
  if (rows[++i] !== '+++ b/' + file) return
  const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rows[++i])
  if (!hunk) return
  let context = 0
  while (rows[++i]?.startsWith(' ')) context++
  const removed = [], added = []
  while (rows[i]?.startsWith('-')) removed.push(rows[i++].slice(1))
  if (rows[i]?.startsWith('\\ ')) i++ // Git's "No newline at end of file" marker
  while (rows[i]?.startsWith('+')) added.push(rows[i++].slice(1))
  const line = Number(added.length ? hunk[2] : hunk[1]) + context
  if (removed.length || added.length) return { line, removed, added }
}

export function patchPreview(file, diff) {
  const block = firstBlock(file, diff)
  if (block) return snippet('write', block.line, block.removed, block.added)
}

// Even if a literal prevents showing the code, its hunk can be located.
// This is the first block only, not a line count for the whole file.
export function patchLocation(file, diff) {
  const block = firstBlock(file, diff)
  if (block && Number.isSafeInteger(block.line) && block.line > 0) {
    return { line: block.line, removed: block.removed.length, added: block.added.length }
  }
}
