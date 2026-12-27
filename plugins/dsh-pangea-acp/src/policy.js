// PANGEA ACP · adapted from DeepSeek Harness 0.1.1-rc.2 and the PANGEA Desktop transport. See LICENSE.deepseek.
import { lstat, realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { RequestError } from "@agentclientprotocol/sdk"
// ACP locations describe native file operations, not writes performed by shell commands.
async function isScratchLocation(scratch, location) {
  if (typeof location !== "string" || !isAbsolute(location)) return false;
  let existing = location;
  const missing = [];
  for (;;) {
    try {
      const target = resolve(await realpath(existing), ...missing);
      const inside = relative(await realpath(scratch), target);
      return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
    } catch (error) {
      if (error.code !== "ENOENT") return false;
      // A dangling link is not a new file underneath its lexical parent.
      try { if ((await lstat(existing)).isSymbolicLink()) return false; } catch (statError) {
        if (statError.code !== "ENOENT") return false;
      }
      const parent = dirname(existing);
      if (parent === existing) return false;
      missing.unshift(basename(existing));
      existing = parent;
    }
  }
}
// CodeAgent permission requests carry a single edit target in rawInput.filepath.
// Do not infer delete/move targets or reinterpret malformed explicit locations.
function permissionLocations(toolCall, codeagent) {
  const locations = toolCall.locations;
  if (!codeagent || toolCall.kind !== "edit") return locations;
  const raw = toolCall.rawInput;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("filepath" in raw)) return locations;
  const path = raw.filepath;
  if (typeof path !== "string" || !path.trim()) return [];
  if (locations === void 0) return [{ path }];
  if (!Array.isArray(locations) || locations.length === 0) return locations;
  // Validate both representations; an in-scratch location cannot hide an outside raw target.
  return [...locations, { path }];
}
function rejectedPermission(options) {
  const reject = options.find((option) => option.kind === "reject_once");
  // Never invent an option ID or select a persistent reject_always policy.
  return reject ? { outcome: "selected", optionId: reject.optionId } : { outcome: "cancelled" };
}
function scratchEditPermission(env) {
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? process.env.OPENCODE_CONFIG_CONTENT ?? "{}");
  const objectRule = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const permissionObject = (value) => {
    if (["allow", "ask", "deny"].includes(value)) return { "*": value };
    if (objectRule(value)) return value;
    throw new Error("subagent-acp: OpenCode permission must be allow, ask, deny, or an object");
  };
  const configuredPermissions = permissionObject(config.permission ?? {});
  const permissions = permissionObject(JSON.parse(env.OPENCODE_PERMISSION ?? process.env.OPENCODE_PERMISSION ?? "{}"));
  const effective = { ...configuredPermissions };
  for (const [key, rule] of Object.entries(permissions)) {
    effective[key] = objectRule(effective[key]) && objectRule(rule) ? { ...effective[key], ...rule } : rule;
  }
  let sawEdit = false;
  for (const [key, rule] of Object.entries(effective)) {
    // OpenCode v1.18.28 Wildcard.match also applies to permission names.
    let pattern = key.replaceAll("\\", "/").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    if (pattern.endsWith(" .*")) pattern = pattern.slice(0, -3) + "( .*)?";
    if (key !== "*" && key !== "edit" && new RegExp(`^${pattern}$`, process.platform === "win32" ? "si" : "s").test("edit")) {
      throw new Error(`subagent-acp: OpenCode permission name "${key}" matches edit; scratch constraints require explicit edit rules so existing permissions are preserved`);
    }
    if (sawEdit && key === "*" && (objectRule(rule) ? Object.values(rule) : [rule]).includes("allow")) {
      throw new Error("subagent-acp: OpenCode permission '*' allows operations after edit rules; scratch constraints cannot preserve this order and require per-edit approval");
    }
    if (key === "edit") sawEdit = true;
  }
  // Global defaults and edit exceptions are ordered rules; an edit object inherits
  // unmatched global denials. Moving repeated patterns keeps last-match precedence.
  const edit = { "*": "ask" };
  for (const [key, rule] of Object.entries(effective)) {
    if (key !== "*" && key !== "edit") continue;
    for (const [pattern, action] of Object.entries(objectRule(rule) ? rule : { "*": rule })) {
      if (!["allow", "ask", "deny"].includes(action)) throw new Error("subagent-acp: OpenCode edit permission must contain only allow, ask, or deny");
      delete edit[pattern];
      edit[pattern] = action === "deny" ? "deny" : "ask";
    }
  }
  const restricted = Object.keys(edit).length === 1 ? edit["*"] : edit;
  if (objectRule(configuredPermissions.edit) && objectRule(restricted)) {
    const mergedOrder = Object.keys({ ...configuredPermissions.edit, ...restricted });
    if (JSON.stringify(mergedOrder) !== JSON.stringify(Object.keys(restricted))) {
      throw new Error("subagent-acp: OpenCode inline edit pattern order would change during permission merge; scratch constraints require an explicit '*' default before edit exceptions");
    }
  }
  return JSON.stringify({ ...permissions, edit: restricted });
}
// Only the verification worker requests a local stdio bridge. Never forward
// arbitrary launch options, environment, or a gateway belonging to another task.
function verificationMcpServers(request) {
  const server = request.pangeaVerificationMcp;
  if (server === undefined || request.discoverOnly) return [];
  if (!request.scratchDirectory) throw new Error("Verification requires a dedicated scratch directory");
  const { name, command, args, env } = server ?? {};
  const [entry, flag, config] = Array.isArray(args) ? args : [];
  if (name !== "liveverify" || command !== process.execPath ||
    typeof entry !== "string" || !isAbsolute(entry) || !entry.endsWith(".mjs") ||
    args.length !== 3 || flag !== "--config" || config !== resolve(request.scratchDirectory, ".gateway.json") ||
    !Array.isArray(env)) {
    throw new Error("subagent-acp: invalid verification MCP descriptor");
  }
  // MCP clients may sanitize the parent environment before spawning stdio.
  const allowed = new Map();
  if (process.versions.electron) allowed.set("ELECTRON_RUN_AS_NODE", "1");
  const python = process.env.PANGEA_PYTHON;
  if (python && isAbsolute(python)) allowed.set("PANGEA_PYTHON", python);
  const variables = env.map(item => {
    const { name, value } = item ?? {};
    if (!allowed.has(name) || allowed.get(name) !== value) throw new Error("subagent-acp: invalid verification MCP environment");
    allowed.delete(name);
    return { name, value };
  });
  return [{ name, command, args: [entry, flag, config], env: variables }];
}
// Match only explicit legacy protocol errors. Extra details could indicate an
// authorization failure, a malformed descriptor, or a partially created session.
function unsupportedVerificationMcp(error) {
  if (!(error instanceof RequestError) || error.code !== -32602 || error.data != null) return false;
  const reason = error.message.trim().replace(/^invalid (?:params|parameters):\s*/i, "").replace(/[.。]$/, "");
  return /^(?:unsupported MCP servers?|MCP servers? (?:(?:is|are) )?(?:not supported|unsupported)|(?:this )?agent does not support MCP servers?)$/i.test(reason)
    || /^(?:unknown|unrecognized|unsupported|unexpected) (?:field|parameter|property) [`'"]?mcpServers[`'"]?$/i.test(reason)
    || /^[`'"]?mcpServers[`'"]?(?: field)? (?:is )?(?:not supported|unsupported|unrecognized|unknown)$/i.test(reason)
    || /^(?:不支持\s*MCP\s*(?:servers?|服务器)|mcpServers\s*字段(?:不支持|不识别))$/i.test(reason);
}

export { isScratchLocation, permissionLocations, rejectedPermission, scratchEditPermission, verificationMcpServers, unsupportedVerificationMcp }
