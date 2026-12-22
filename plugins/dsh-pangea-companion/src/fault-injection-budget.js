const MINUTE = 60_000

export const INJECTION_BUDGET_DEFAULTS = Object.freeze({
  softToolCalls: 40,
  softDurationMs: 30 * MINUTE,
  wrapUpDurationMs: 10 * MINUTE,
  progressLeaseMs: 3 * MINUTE,
  stallDurationMs: 10 * MINUTE,
  hardDurationMs: 60 * MINUTE,
  cancelGraceMs: 30_000,
  idleWaitMs: 30_000,
  streamQuietMs: 2_000,
  pollMs: 250,
  maxSessionResumes: 1,
  maxRepairTurns: 1,
})

// Only expose user-facing limits to task requests, never watchdog internals.
const overrideMax = {
  softToolCalls: 10_000,
  softDurationMs: 1440 * MINUTE,
  hardDurationMs: 1440 * MINUTE,
  stallDurationMs: 1440 * MINUTE,
}

export function injectionBudgetOverrides(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('打桩预算必须是对象'), { statusCode: 400 })
  }
  const result = {}
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(overrideMax, key) || !Number.isSafeInteger(value) || value < 1 || value > overrideMax[key]) {
      throw Object.assign(new Error(`打桩预算参数无效（${key}）`), { statusCode: 400 })
    }
    result[key] = value
  }
  return result
}

export function resolveInjectionBudget(record, defaultBudget = {}, callBudget = {}) {
  const overrides = { ...defaultBudget, ...callBudget }
  const limits = { ...INJECTION_BUDGET_DEFAULTS, ...overrides }
  if (overrides.softToolCalls === undefined) {
    const cases = Array.isArray(record?.case_keys) ? record.case_keys.length : 1
    limits.softToolCalls += Math.min(6, Math.max(0, cases - 1)) * 4
  }
  if (overrides.progressLeaseMs === undefined && overrides.wrapUpDurationMs !== undefined) {
    limits.progressLeaseMs = limits.wrapUpDurationMs
  }
  return limits
}
