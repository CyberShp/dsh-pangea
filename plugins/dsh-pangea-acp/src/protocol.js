// PANGEA ACP · adapted from DeepSeek Harness 0.1.1-rc.2 and the PANGEA Desktop transport. See LICENSE.deepseek.
function acpStopReason(reason) {
  switch (reason) {
    case "end_turn": return "completed";
    case "max_tokens": return "max-tokens";
    case "refusal": return "refusal";
    case "cancelled": return "aborted";
    case "max_turn_requests": return "error";
    default: return "error";
  }
}
/**
* Collect the text of an ACP content block (non-text blocks contribute nothing).
* @param content - the content block off a streamed `agent_message_chunk`.
* @returns the block's text, or `''` for a non-text block.
*/
function acpContentText(content) {
  return content.type === "text" ? content.text : "";
}
/**
* Translate the harness prompt blocks into ACP prompt blocks (text only).
* @param prompt - the harness prompt; non-text blocks are dropped.
* @returns the ACP text blocks, in order.
*/
function toAcpPrompt(prompt) {
  const blocks = [];
  for (const block of prompt) if (block.type === "text") blocks.push({
    type: "text",
    text: block.text
  });
  return blocks;
}
// ACP has no tokenizer and does not expose the executor's private token estimate.
// Use the UTF-8 byte count as a conservative upper bound for text-only prompts
// (byte-fallback tokenizers cannot emit more tokens than input bytes). Keep units
// explicit here: context usage and both budgets are tokens, never bytes.
function estimatePromptTokensUpperBound(prompt) {
  return prompt.filter((item) => item.type === "text").reduce((total, item) => total + Buffer.byteLength(item.text, "utf8"), 0);
}
// ACP's prompt request has no max-output-token field. Reserve one eighth of the
// advertised context, capped at 8192 tokens, as the next-turn output allowance.
function continuationOutputBudget(size) {
  return Math.min(8192, Math.max(256, Math.floor(size / 8)));
}
/** Normalize an unknown thrown value to an Error (the catch binding is `unknown`). */
function toError(value) {

  return value instanceof Error ? value : new Error(String(value));
}
function launchError(value, details) {
  const error = toError(value);
  for (const [key, detail] of Object.entries(details)) {
    if (detail !== void 0 && error[key] === void 0) error[key] = detail;
  }
  return error;
}
function selectValues(option) {
  if (option?.type !== "select" || !Array.isArray(option.options)) return [];
  return option.options.flatMap((entry) => Array.isArray(entry?.options) ? entry.options : [entry]).map((entry) => entry?.value).filter((value) => typeof value === "string");
}
function sessionModels(session) {
  const option = session.configOptions?.find((entry) => entry.category === "model" && entry.type === "select");
  return {
    current_model: option?.currentValue ?? session.models?.currentModelId ?? null,
    models: option ? option.options.flatMap((entry) => entry.options ?? [entry]).map((entry) => ({ id: entry.value, label: entry.name ?? entry.value }))
      : (session.models?.availableModels ?? []).map((entry) => ({ id: entry.modelId, label: entry.name ?? entry.modelId }))
  };
}
async function applyRequestedSessionConfig(conn, sessionId, session, agentOptions, resumed = false, verificationDiagnostics) {
  let options = Array.isArray(session.configOptions) ? session.configOptions : [];
  let model = sessionModels(session).current_model;
  let legacyModelChange = false;
  for (const [category, requested, label] of [
    ["model", agentOptions?.model, "model"],
    ["thought_level", agentOptions?.reasoningEffort, "reasoning effort"]
  ]) {
    if (typeof requested !== "string" || requested.length === 0) continue;
    const option = options.find((entry) => entry?.category === category);
    if (option === void 0) {
      if (category === "model") legacyModelChange = true;
      if (category === "model" && session.models?.availableModels?.some((entry) => entry.modelId === requested)) {
        await conn.extMethod("session/set_model", { sessionId, modelId: requested });
        model = requested;
        continue;
      }
      // ACP LoadSessionResponse does not include legacy models; when a resumed
      // session omits both configOptions[model] and models.availableModels,
      // preserve the session's bound model rather than rejecting session/load.
      if (resumed && category === "model" && !Array.isArray(session.models?.availableModels)) {
        if (model !== requested) await conn.extMethod("session/set_model", { sessionId, modelId: requested });
        model = requested;
        continue;
      }
      throw new Error(`subagent-acp: child did not advertise requested ${label} "${requested}"`);
    }
    if (!selectValues(option).includes(requested)) throw new Error(`subagent-acp: child does not support requested ${label} "${requested}"`);
    const response = await conn.setSessionConfigOption({ sessionId, configId: option.id, value: requested });
    options = Array.isArray(response?.configOptions) ? response.configOptions : options;
    if (category === "model") {
      model = options.find((entry) => entry.id === option.id)?.currentValue;
      if (model !== requested) throw new Error(`subagent-acp: child did not apply requested model "${requested}"`);
    }
  }
  // A verification preference can fall back to the provider's current level.
  // Explicit reasoningEffort above remains strict. Legacy set_model returns no
  // new capabilities, so never use the previous model's choices after a switch.
  const effort = agentOptions?.verificationEffort;
  const levels = ["low", "medium", "high"];
  if (verificationDiagnostics && !agentOptions?.reasoningEffort && levels.includes(effort)) {
    const option = legacyModelChange ? undefined : options.find(entry => entry.category === "thought_level");
    let actual = option?.currentValue;
    const supported = selectValues(option).includes(effort);
    if (supported && actual !== effort) {
      const response = await conn.setSessionConfigOption({ sessionId, configId: option.id, value: effort });
      const updated = response?.configOptions ?? [];
      const selected = updated.find(entry => entry.category === "model")?.currentValue;
      if (model && selected && selected !== model) throw new Error("subagent-acp: model changed while setting verification effort");
      actual = updated.find(entry => entry.id === option.id && entry.category === "thought_level")?.currentValue;
    }
    verificationDiagnostics.verificationEffortRequested = effort;
    verificationDiagnostics.verificationEffortStatus = !supported ? "unsupported" : actual === effort ? "applied" : "unconfirmed";
    verificationDiagnostics.verificationEffortActual = levels.includes(actual) ? actual : null;
  }
  return model;
}

export { acpStopReason, acpContentText, toAcpPrompt, estimatePromptTokensUpperBound, continuationOutputBudget, toError, launchError, sessionModels, applyRequestedSessionConfig }
