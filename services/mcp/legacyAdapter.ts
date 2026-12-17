import {
  getAllBlocksCatalog,
  handleMcpRequest as handleLegacyMcpRequest,
  MCP_PROMPTS as LEGACY_MCP_PROMPTS,
  MCP_TOOLS as LEGACY_MCP_TOOLS,
} from "../mcpCore";
import { mcpRegistry } from "./toolRegistry";
import { McpToolDefinition, ToolCategory, ToolScope } from "./types";

const READ_ONLY_LEGACY_TOOLS = new Set([
  "get_project_info",
  "search_blocks",
  "get_game_commands",
  "check_gemini_status",
  "get_player_state",
  "observe_environment",
  "get_inventory",
  "get_nearby_entities",
  "get_block_at",
  "get_survival_status",
  "gameplay_plan",
  "get_autonomous_agent_status",
  "get_autonomous_agent_tasks",
  "get_autonomous_agent_memory",
  "get_autonomous_agent_telemetry",
  "get_autonomous_agent_decision",
  "get_game_connection_status",
  "inspect_block",
  "get_block_neighbors",
  "get_reachable_positions",
  "verify_block_action",
  "get_furnace_status",
  "get_chest_contents",
  "find_nearby_chests",
  "get_crafting_recipes",
  "find_item_storage",
  "get_server_diagnostics",
  "get_session_info",
  "get_world_state",
  "get_dimension_info",
  "get_active_players",
  "get_game_events",
  "get_system_compatibility",
]);

function inferLegacyCategory(name: string): ToolCategory {
  if (name === "get_project_info" || name === "search_blocks" || name === "get_game_commands" || name === "check_gemini_status") {
    return "project";
  }
  if (name.includes("diagnostics") || name.includes("session_info") || name.includes("connection_status") || name.includes("compatibility") || name === "get_game_events") {
    return "diagnostics";
  }
  if (name.includes("autonomous")) return "autonomous";
  if (name.includes("furnace") || name.includes("cook") || name.includes("chest") || name.includes("inventory") || name.includes("craft") || name.includes("item")) {
    return "inventory";
  }
  if (name.includes("block") || name.includes("mine")) return "building";
  if (name.includes("entities")) return "entities";
  if (name.includes("world") || name.includes("dimension") || name.includes("observe")) return "world";
  if (name.includes("players")) return "multiplayer";
  return "player";
}

function inferLegacyScopes(name: string, readOnly: boolean): ToolScope[] {
  if (name === "get_project_info" || name === "search_blocks" || name === "get_game_commands" || name === "check_gemini_status" || name === "get_server_diagnostics" || name === "get_session_info" || name === "get_game_connection_status") {
    return ["mcp:read"];
  }
  return readOnly ? ["mcp:read", "game:command"] : ["mcp:write", "game:command"];
}

export function registerPreservedLegacyAssets() {
  for (const rawTool of LEGACY_MCP_TOOLS) {
    const readOnly = READ_ONLY_LEGACY_TOOLS.has(rawTool.name);
    const adapted: McpToolDefinition = {
      name: rawTool.name,
      version: "2.8.0",
      category: inferLegacyCategory(rawTool.name),
      description: rawTool.description,
      inputSchema: rawTool.inputSchema as McpToolDefinition["inputSchema"],
      annotations: {
        title: rawTool.name.replace(/_/g, " "),
        readOnlyHint: readOnly,
        destructiveHint: rawTool.name.includes("break_") || rawTool.name === "attack",
        idempotentHint: readOnly,
        openWorldHint: false,
      },
      requiredScopes: inferLegacyScopes(rawTool.name, readOnly),
      timeoutMs: rawTool.name === "execute_action_sequence" || rawTool.name === "navigate_to" ? 120_000 : 20_000,
      execute: async (args) => {
        const resp = await handleLegacyMcpRequest({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: rawTool.name, arguments: args },
        });
        if (!resp) {
          return { ok: false, error: "Empty response from legacy tool handler" };
        }
        if (resp.error) {
          return {
            ok: false,
            error: resp.error.message,
            isProtocolInvalidParams: resp.error.code === -32602,
          };
        }
        const text = resp.result?.content?.[0]?.text;
        let parsed: any = text;
        if (typeof text === "string") {
          try {
            parsed = JSON.parse(text);
          } catch {}
        }
        if (resp.result?.isError) {
          return {
            ok: false,
            error: typeof parsed === "object" && parsed?.error ? String(parsed.error) : String(text || "Tool failed"),
            ...(typeof parsed === "object" && typeof parsed?.errorCode === "string"
              ? { errorCode: parsed.errorCode }
              : {}),
            errorDetails: typeof parsed === "object" ? parsed : undefined,
          };
        }
        return {
          ok: true,
          summaryText: `${rawTool.name} completed`,
          data: parsed,
        };
      },
    };
    mcpRegistry.registerTool(adapted, { allowReplace: true });
  }

  mcpRegistry.registerResource({
    uri: "voxel://blocks/catalog",
    name: "Block & Item Catalog",
    description: "Complete list of BlockType IDs, names, colors, and properties.",
    mimeType: "application/json",
    subscribable: false,
    read: async () => ({
      mimeType: "application/json",
      text: JSON.stringify(getAllBlocksCatalog(), null, 2),
    }),
  });

  mcpRegistry.registerResourceTemplate({
    uriTemplate: "voxel://blocks/{query}",
    name: "Search Block Catalog Resource",
    description: "Lookup blocks and items by ID, enum key, or name via URI template.",
    mimeType: "application/json",
    matchAndRead: async (uri) => {
      const prefix = "voxel://blocks/";
      if (!uri.startsWith(prefix) || uri === "voxel://blocks/catalog") {
        return { matched: false };
      }
      const q = decodeURIComponent(uri.slice(prefix.length)).trim().toLowerCase();
      const matches = getAllBlocksCatalog()
        .filter((b) => String(b.id) === q || b.key.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
        .slice(0, 30);
      return {
        matched: true,
        mimeType: "application/json",
        text: JSON.stringify({ query: q, count: matches.length, blocks: matches }, null, 2),
      };
    },
    completeParam: async (paramName, prefix) => {
      if (paramName !== "query") return [];
      const p = prefix.toLowerCase();
      return getAllBlocksCatalog()
        .map((b) => b.key.toLowerCase())
        .filter((k) => k.startsWith(p))
        .slice(0, 15);
    },
  });

  for (const p of LEGACY_MCP_PROMPTS) {
    mcpRegistry.registerPrompt({
      name: p.name,
      description: p.description,
      arguments: p.arguments,
      getMessages: async (args) => {
        const res = await handleLegacyMcpRequest({
          jsonrpc: "2.0",
          id: 1,
          method: "prompts/get",
          params: { name: p.name, arguments: args },
        });
        return res?.result || { messages: [] };
      },
      completeArgument: async (argName, prefix) => {
        if (argName !== "block_name") return [];
        const pfx = prefix.toUpperCase();
        return getAllBlocksCatalog()
          .map((b) => b.key)
          .filter((k) => k.startsWith(pfx))
          .slice(0, 15);
      },
    });
  }
}
