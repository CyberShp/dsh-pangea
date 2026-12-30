// Disambiguate read-only options and diagnostic phrases before applying each
// destination's own filters. This string is for detection only. Never rewrite
// command bytes or offsets in the saved receipt.
const query = /^[ \t]*(?:sudo[ \t]+)?(?:\/(?:usr\/)?s?bin\/)?(?:journalctl|ss)(?=[ \t])[-\w./@ \t]+$/
const diagnostic = /(?<![\w-])(?:(?:密码|口令|密钥)[ \t]*(?:校验|验证|认证)(?:失败|成功|通过|出错)|password[ \t]+(?:authentication|verification)[ \t]+(?:failed|succeeded)|token[ \t]+计数器)(?=[，,。；;！!、\s]|$)/gi

export function sensitiveVerificationText(text, pattern) {
  if (!pattern.test(text)) return false
  const inspected = text.replace(diagnostic, '').replace(/^.*$/gm, line =>
    query.test(line) ? line.replace(/[ \t]-(?:u|p)(?=[ \t]|$)/g, '') : line)
  return pattern.test(inspected)
}
