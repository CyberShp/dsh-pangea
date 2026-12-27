export const SCENE_PROFILE = 'behavior-test-v2'

// Opt in only on new source-first depth tasks. Historical tasks keep
// their original shape and the engine owns the frozen policy on resume.
export function reviewSettings(input, capabilities) {
  const policy = input?.analysis_settings?.review_policy
  if (policy == null || policy === 'disabled') return {}
  if (policy !== 'enabled' || input.analysis_profile !== SCENE_PROFILE || (input.mode ?? 'depth') !== 'depth') {
    throw new Error('模型复审仅支持当前业务场景的标准型分析')
  }
  if (!capabilities?.source_first?.review_policies?.includes('enabled')) {
    throw new Error('当前分析引擎不支持模型复审，请更新配套组件')
  }
  return { review_policy: 'enabled' }
}

export function analysisOptions(capabilities, profile) {
  if (profile === SCENE_PROFILE) {
    const options = capabilities?.source_first?.analysis_options_by_profile?.[profile]
    if (!options) throw new Error('当前分析引擎不支持所选场景版本，请更新配套组件')
    return options
  }
  return capabilities?.source_first?.analysis_options ?? { scenarios: ['module-analysis'], modes: ['depth'], coverage_input: false }
}

export function riskApplicable(run) {
  if (run?.analysis_profile === SCENE_PROFILE) return run.analysis_scene?.presentation?.risks === true
  return run?.scenario !== 'coverage-analysis'
}
