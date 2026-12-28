const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

export function normalizeRepositoryId(value) {
  if (typeof value !== 'string') throw new Error('repository name is required')
  const name = value.trim()
  if (!name) throw new Error('repository name is required')
  if (name === '.' || name === '..' || /[\\/]/.test(name)) throw new Error('repository name cannot contain a path separator')
  if (/[\u0000-\u001f<>:"|?*]/.test(name)) throw new Error('repository name contains characters unsupported by Windows')
  if (/[. ]$/.test(name) || WINDOWS_RESERVED_NAME.test(name)) throw new Error('repository name is not supported by Windows')
  if (/^\.pangea-import-/i.test(name)) throw new Error('repository name is reserved for import staging')
  return name
}

// Persisted IDs are exact directory names. Only the import form trims input.
export function isRepositoryId(value) {
  try { return normalizeRepositoryId(value) === value } catch { return false }
}
