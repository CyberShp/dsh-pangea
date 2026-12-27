// PANGEA ACP · adapted from DeepSeek Harness 0.1.1-rc.2 and the PANGEA Desktop transport. See LICENSE.deepseek.
import { createHash } from "node:crypto"
// SDK 0.25.1 exposes this validator only in its generated schema.
// Keep this import local so a future SDK change cannot alter the wire client.
import { zSessionNotification } from "@agentclientprotocol/sdk/dist/schema/zod.gen.js"
// Metadata-only evidence at the parsed-JSON / SDK-validation boundary. This is
// deliberately separate from the execution maps: receiving a tool event is not
// proof that the SDK accepted it or that a process started/finished.
function createToolLifecycleObserver(context) {
  const MAX_EVIDENCE = 256, MAX_TOOLS = 50, MAX_ERRORS = 16;
  const evidence = new Map(), latest = new Map(), acceptedTools = new Map();
  const statuses = new Set(["pending", "in_progress", "completed", "failed"]);
  const kinds = new Set(["read", "edit", "delete", "move", "search", "execute", "think", "fetch", "switch_mode", "other"]);
  const pathFields = new Set(["sessionId", "update", "sessionUpdate", "toolCallId", "status", "kind", "title", "rawInput", "rawOutput", "content", "type", "text", "data", "mimeType", "uri", "resource", "locations", "path", "line", "_meta"]);
  const identity = value => typeof value === "string" ? value.slice(0, 256) : null;
  const status = value => statuses.has(value) ? value : "unknown";
  const kind = value => kinds.has(value) ? value : null;
  const hash = values => createHash("sha256").update(JSON.stringify(values)).digest("hex");
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const nonempty = value => value != null && (typeof value === "object" ? Object.keys(value).length > 0 : typeof value === "string" ? value.length > 0 : true);
  let received = 0, accepted = 0, invalid = 0, evicted = 0, observerErrors = 0, errors = [], errorsTruncated = false;
  const remember = (params, update, receiving) => {
    const toolKey = hash([params.sessionId ?? null, update.toolCallId ?? null]);
    let key = latest.get(toolKey), entry = evidence.get(key);
    if (!entry || (receiving && update.sessionUpdate === "tool_call" && entry.request_id !== context.requestId())) {
      key = hash([toolKey, context.requestId()]);
      entry = evidence.get(key);
      if (!entry) {
        if (evidence.size >= MAX_EVIDENCE) {
          // Keep the oldest unresolved tools useful even after a long run of
          // unrelated completions; all other evidence remains bounded.
          const protectedKeys = new Set();
          for (const toolId of context.toolStarts.keys()) {
            protectedKeys.add(acceptedTools.get(hash([toolId])));
            if (protectedKeys.size >= MAX_TOOLS) break;
          }
          const oldest = [...evidence].find(([, value]) => ["completed", "failed"].includes(value.status))?.[0]
            ?? [...evidence.keys()].find(value => !protectedKeys.has(value)) ?? evidence.keys().next().value;
          const removed = evidence.get(oldest);
          evidence.delete(oldest);
          if (latest.get(removed.tool_key) === oldest) latest.delete(removed.tool_key);
          if (acceptedTools.get(removed.accepted_tool_key) === oldest) acceptedTools.delete(removed.accepted_tool_key);
          evicted++;
        }
        entry = { tool_key: toolKey, tool_id: identity(update.toolCallId), status: "unknown", kind: null,
          request_id: update.sessionUpdate === "tool_call" ? context.requestId() : null, remote_session_id: identity(params.sessionId),
          first_seen_at_ms: Date.now(), last_update_at_ms: null, last_received_at_ms: null,
          seen_in_progress: false, input_observed: false, input_nonempty: false, output_observed: false,
          received_update_count: 0, accepted_update_count: 0, last_received_status: null };
        evidence.set(key, entry);
      }
      latest.set(toolKey, key);
    }
    return { key, entry };
  };
  const presence = (entry, update) => {
    entry.input_observed ||= own(update, "rawInput");
    entry.input_nonempty ||= own(update, "rawInput") && nonempty(update.rawInput);
    entry.output_observed ||= own(update, "rawOutput") || (Array.isArray(update.content) && update.content.length > 0);
  };
  return {
    reset() { received = accepted = invalid = evicted = observerErrors = 0; errors = []; errorsTruncated = false; acceptedTools.clear(); },
    receive(message) {
      try {
        if (message?.method !== "session/update") return;
        const params = message.params, update = params?.update;
        if (!update || typeof update !== "object" || (!["tool_call", "tool_call_update"].includes(update.sessionUpdate) && !own(update, "toolCallId"))) return;
        received++;
        const { entry } = remember(params, update, true), at = Date.now();
        entry.received_update_count++;
        entry.last_received_at_ms = at;
        if (own(update, "status")) entry.last_received_status = status(update.status);
        presence(entry, update);
        // Use the same pinned schema as ClientSideConnection, without substituting
        // its parsed/defaulted result for the original transport object.
        const validation = zSessionNotification.safeParse(params);
        const issues = validation.success ? [] : validation.error.issues.slice(0, MAX_ERRORS).map(issue => ({
          tool_id: entry.tool_id, remote_session_id: entry.remote_session_id, request_id: entry.request_id,
          code: String(issue.code).slice(0, 64), at_ms: at,
          path: issue.path.slice(0, 12).map(part => typeof part === "number" ? part : pathFields.has(part) ? part : "*")
        }));
        if (!validation.success) {
          invalid++;
          errorsTruncated ||= validation.error.issues.length > issues.length || errors.length + issues.length > MAX_ERRORS;
          errors.push(...issues.slice(0, MAX_ERRORS - errors.length));
        }
        context.emit("acp_tool_transport", { phase: "received", request_id: entry.request_id,
          remote_session_id: entry.remote_session_id, tool_id: entry.tool_id,
          session_update: ["tool_call", "tool_call_update"].includes(update.sessionUpdate) ? update.sessionUpdate : "unknown",
          status: own(update, "status") ? status(update.status) : null, status_present: own(update, "status"), kind: kind(update.kind),
          input_observed: own(update, "rawInput"), input_nonempty: own(update, "rawInput") && nonempty(update.rawInput),
          output_observed: own(update, "rawOutput") || (Array.isArray(update.content) && update.content.length > 0),
          schema_valid: validation.success, validation_errors: issues, validation_errors_truncated: !validation.success && validation.error.issues.length > issues.length,
          replay: context.replay(), received_at_ms: at });
      } catch { observerErrors++; }
    },
    accept(params, effectiveStatus) {
      try {
        accepted++;
        const { key, entry } = remember(params, params.update, false);
        entry.accepted_update_count++;
        entry.status = status(effectiveStatus);
        if (params.update.kind != null) entry.kind = kind(params.update.kind);
        entry.last_update_at_ms = Date.now();
        entry.seen_in_progress ||= entry.status === "in_progress";
        presence(entry, params.update);
        const toolKey = hash([params.update.toolCallId]);
        // A separate bounded index mirrors which accepted event the existing
        // execution map used. It does not change cross-session accounting.
        entry.accepted_tool_key = toolKey;
        acceptedTools.set(toolKey, key);
      } catch { observerErrors++; }
    },
    snapshot() {
      try {
        let pending = 0, inProgress = 0, unknown = 0;
        const tools = [];
        for (const [toolId, started] of context.toolStarts) {
          const effectiveStatus = status(context.toolStatuses.get(toolId));
          if (effectiveStatus === "pending") pending++; else if (effectiveStatus === "in_progress") inProgress++; else unknown++;
          if (tools.length >= MAX_TOOLS) continue;
          const entry = evidence.get(acceptedTools.get(hash([toolId])));
          if (entry) {
            const { tool_key, accepted_tool_key, ...copy } = entry;
            tools.push({ ...copy, status: effectiveStatus });
          } else tools.push({ tool_id: identity(toolId), status: effectiveStatus, kind: null,
            request_id: null, remote_session_id: null, first_seen_at_ms: started, last_update_at_ms: null,
            seen_in_progress: false, input_observed: false, input_nonempty: false, output_observed: false,
            received_update_count: 0, accepted_update_count: 0, last_received_status: null, evidence_missing: true });
        }
        return { schema_version: 1, captured_at_ms: Date.now(), request_id: context.requestId(), remote_session_id: identity(context.sessionId()),
          unclosed_count: context.toolStarts.size, pending_count: pending, in_progress_count: inProgress, unknown_count: unknown,
          tools, tools_truncated: context.toolStarts.size > tools.length,
          received_tool_events: received, accepted_tool_events: accepted, unaccepted_tool_events: Math.max(0, received - accepted),
          validation_error_count: invalid, validation_errors: errors.map(error => ({ ...error, path: [...error.path] })),
          validation_errors_truncated: errorsTruncated, evidence_evicted_count: evicted, observer_error_count: observerErrors };
      } catch {
        // Evidence collection must never turn a successful prompt into an
        // execution failure, including when constructing the final snapshot.
        observerErrors++;
        return { schema_version: 1, captured_at_ms: Date.now(), request_id: context.requestId(), remote_session_id: identity(context.sessionId()),
          unclosed_count: context.toolStarts.size,
          tools: [], tools_truncated: context.toolStarts.size > 0, received_tool_events: received, accepted_tool_events: accepted,
          unaccepted_tool_events: Math.max(0, received - accepted), validation_error_count: invalid,
          validation_errors: [], validation_errors_truncated: invalid > 0, evidence_evicted_count: evicted, observer_error_count: observerErrors };
      }
    }
  };
}

export { createToolLifecycleObserver }
