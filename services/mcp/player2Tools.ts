import { callRunningGame } from "../mcpCore";
import type { McpGameBridgeResult } from "../mcpBridge";
import { CANONICAL_PLAYER_2_ID } from "../player2Service";
import { infdevExtensions } from "./extensibility";
import { mcpRegistry } from "./toolRegistry";
import type { McpToolDefinition, ToolHandlerResult } from "./types";

function validateOptionalPlayer2Id(raw: unknown): ToolHandlerResult | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    return {
      ok: false,
      error: `playerId must be a string matching '${CANONICAL_PLAYER_2_ID}'`,
      errorCode: "INVALID_PLAYER_ID",
      isProtocolInvalidParams: true,
    };
  }
  const trimmed = raw.trim();
  if (trimmed !== CANONICAL_PLAYER_2_ID) {
    return {
      ok: false,
      error: `Invalid playerId '${trimmed}'. Expected canonical Player 2 ID '${CANONICAL_PLAYER_2_ID}'.`,
      errorCode: "INVALID_PLAYER_ID",
      isProtocolInvalidParams: true,
    };
  }
  return null;
}

const OPTIONAL_PLAYER_2_ID_PROP = {
  type: "string" as const,
  minLength: 1,
  maxLength: 128,
  description: `Optional Player 2 identifier; when provided must equal '${CANONICAL_PLAYER_2_ID}'.`,
};

function bridgeResultToToolResult(res: McpGameBridgeResult, fallbackSummary: string): ToolHandlerResult {
  if (!res.ok) {
    const errorDetails: Record<string, any> = {
      ...(res.data && typeof res.data === "object" ? res.data : {}),
      ...(res.errorCode ? { errorCode: res.errorCode } : {}),
      ...(res.commandId ? { commandId: res.commandId } : {}),
      ...(res.commandStatus ? { commandStatus: res.commandStatus } : {}),
      ...(res.possiblyExecuted !== undefined ? { possiblyExecuted: res.possiblyExecuted } : {}),
      ...(res.shouldRetryAutomatically !== undefined
        ? { shouldRetryAutomatically: res.shouldRetryAutomatically }
        : {}),
      ...(res.ackLatencyMs !== undefined ? { ackLatencyMs: res.ackLatencyMs } : {}),
      ...(res.executionLatencyMs !== undefined ? { executionLatencyMs: res.executionLatencyMs } : {}),
    };
    return {
      ok: false,
      error: res.error || "Player 2 command failed",
      ...(res.errorCode ? { errorCode: res.errorCode } : {}),
      ...(Object.keys(errorDetails).length > 0 ? { errorDetails } : {}),
    };
  }
  return {
    ok: true,
    summaryText: fallbackSummary,
    data: res.data ?? { ok: true },
  };
}

export function createPlayer2Tools(): McpToolDefinition[] {
  return [
    {
      name: "join_world",
      version: "1.0.0",
      category: "player2",
      description:
        "Spawns or activates ChatGPT as independent Player 2 inside the active INFDEV world without affecting Player 1.",
      annotations: {
        title: "Player 2 Join World",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 12000,
      inputSchema: {
        type: "object",
        properties: {
          behaviorMode: {
            type: "string",
            enum: ["autonomous", "orders"],
            description: "Initial Player 2 behavior mode: 'autonomous' (explore & accompany) or 'orders' (wait for explicit commands).",
          },
          name: {
            type: "string",
            minLength: 1,
            maxLength: 24,
            description: "Display name for Player 2 (default 'ChatGPT').",
          },
          skinId: {
            type: "string",
            enum: ["cyber", "knight", "explorer", "mage", "classic", "shadow", "dragon", "angel"],
            description: "Voxel character skin preset for Player 2.",
          },
          accentColor: {
            type: "string",
            pattern: "^#[0-9a-fA-F]{6}$",
            description: "Hex badge accent color (#RRGGBB).",
          },
          followPlayer1: {
            type: "boolean",
            description: "Whether Player 2 immediately begins following Player 1 (defaults to true in autonomous mode).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = await callRunningGame("join_world", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "ChatGPT Player 2 joined active world");
      },
    },
    {
      name: "leave_world",
      version: "1.0.0",
      category: "player2",
      description:
        "Disconnects ChatGPT Player 2 from the active world cleanly while keeping Player 1 and MCP pairing intact.",
      annotations: {
        title: "Player 2 Leave World",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 6000,
      inputSchema: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            maxLength: 120,
            description: "Optional reason stored in Player 2 memory.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = await callRunningGame("leave_world", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "ChatGPT Player 2 disconnected from world");
      },
    },
    {
      name: "get_player_2_status",
      version: "1.0.0",
      category: "player2",
      description:
        "Reads Player 2 (ChatGPT) full live status: joined state, behaviorMode, position, rotation, health, food, held item, and active order.",
      annotations: {
        title: "Get Player 2 Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read", "game:command"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const res = await callRunningGame("get_player_2_status", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Fetched Player 2 live status");
      },
    },
    {
      name: "get_player_2_position",
      version: "1.0.0",
      category: "player2",
      description:
        "Reads Player 2 (ChatGPT) live 3D coordinates, velocity, rotation, grounded state, and distance to Player 1.",
      annotations: {
        title: "Get Player 2 Position",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read", "game:command"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const res = await callRunningGame("get_player_2_position", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Fetched Player 2 position");
      },
    },
    {
      name: "move_player_2",
      version: "1.0.0",
      category: "player2",
      description:
        "Moves Player 2 independently by direction or toward target world (targetX, targetZ) coordinates without moving Player 1.",
      annotations: {
        title: "Move Player 2",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 12000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
          direction: {
            type: "string",
            enum: ["forward", "backward", "left", "right", "stop"],
            description: "Movement direction relative to Player 2 yaw, or 'stop'.",
          },
          distanceBlocks: {
            type: "number",
            minimum: 0.2,
            maximum: 25,
            description: "Optional distance in blocks for directional movement.",
          },
          speed: {
            type: "number",
            minimum: 0.2,
            maximum: 1.2,
            description: "Movement speed multiplier (0.2 to 1.2, default 1.0).",
          },
          jump: {
            type: "boolean",
            description: "Trigger jump at start of move.",
          },
          targetX: {
            type: "number",
            description: "Destination world X coordinate.",
          },
          targetY: {
            type: "number",
            description: "Optional destination world Y coordinate.",
          },
          targetZ: {
            type: "number",
            description: "Destination world Z coordinate.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const hasDir = typeof args.direction === "string";
        const hasCoords = typeof args.targetX === "number" && typeof args.targetZ === "number";
        if (!hasDir && !hasCoords) {
          return {
            ok: false,
            error: "Provide either 'direction' or numeric 'targetX' and 'targetZ'",
            isProtocolInvalidParams: true,
          };
        }
        const res = await callRunningGame("move_player_2", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Updated Player 2 movement");
      },
    },
    {
      name: "follow_player_1",
      version: "1.0.0",
      category: "player2",
      description:
        "Commands ChatGPT Player 2 to follow (or stop following) Player 1 at a safe non-overlapping distance.",
      annotations: {
        title: "Player 2 Follow Player 1",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 6000,
      inputSchema: {
        type: "object",
        properties: {
          enabled: {
            type: "boolean",
            description: "True to follow Player 1, false to pause following (default true).",
          },
          distance: {
            type: "number",
            minimum: 1.8,
            maximum: 12,
            description: "Follow spacing distance in blocks (default 3.0).",
          },
          sprint: {
            type: "boolean",
            description: "Allow sprinting to catch up (default false).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = await callRunningGame("follow_player_1", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Updated Player 2 follow mode");
      },
    },
    {
      name: "set_player_2_behavior",
      version: "1.0.0",
      category: "player2",
      description:
        "Switches Player 2 between 'autonomous' (explores nearby & accompanies Player 1) and 'orders' (waits for explicit commands).",
      annotations: {
        title: "Set Player 2 Behavior Mode",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          mode: {
            type: "string",
            enum: ["autonomous", "orders"],
            description: "Target behavior mode: 'autonomous' or 'orders'.",
          },
        },
        required: ["mode"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const res = await callRunningGame("set_player_2_behavior", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, `Player 2 behavior set to ${args.mode}`);
      },
    },
    {
      name: "get_player_2_inventory",
      version: "1.0.0",
      category: "player2",
      description:
        "Reads Player 2 (ChatGPT) independent inventory and currently held item without accessing Player 1 inventory.",
      annotations: {
        title: "Get Player 2 Inventory",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read", "game:command"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const res = await callRunningGame("get_player_2_inventory", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Fetched Player 2 inventory");
      },
    },
    {
      name: "player_2_interact",
      version: "1.0.0",
      category: "player2",
      description:
        "Executes a verified Player 2 world interaction ('break_block', 'place_block', 'interact', 'attack_entity', or 'eat') using Player 2 reach and inventory.",
      annotations: {
        title: "Player 2 World Interact",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:write", "game:command"],
      timeoutMs: 12000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
          action: {
            type: "string",
            enum: ["break_block", "place_block", "interact", "attack_entity", "eat"],
            description: "Real engine interaction for Player 2 to perform.",
          },
          x: { type: "number", description: "World X block coordinate (required for block actions)." },
          y: { type: "number", description: "World Y block coordinate (required for block actions)." },
          z: { type: "number", description: "World Z block coordinate (required for block actions)." },
          blockId: { type: "integer", minimum: 1, description: "Optional BlockType ID to place." },
          blockName: { type: "string", description: "Optional block name to place from Player 2 inventory." },
          entityId: { type: "string", description: "Optional target entity ID for 'attack_entity'." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const act = String(args.action || "");
        if (act === "break_block" || act === "place_block" || act === "interact") {
          if (
            typeof args.x !== "number" ||
            typeof args.y !== "number" ||
            typeof args.z !== "number" ||
            !Number.isFinite(args.x) ||
            !Number.isFinite(args.y) ||
            !Number.isFinite(args.z)
          ) {
            return {
              ok: false,
              error: `Numeric coordinates x, y, z are required for Player 2 action '${act}'`,
              isProtocolInvalidParams: true,
            };
          }
        }
        const res = await callRunningGame("player_2_interact", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, `Player 2 action '${act}' confirmed`);
      },
    },
    {
      name: "get_player_2_memory",
      version: "1.0.0",
      category: "player2",
      description:
        "Reads Player 2 recent action and event memory entries persisted for the active world.",
      annotations: {
        title: "Get Player 2 Memory",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read", "game:command"],
      timeoutMs: 8000,
      inputSchema: {
        type: "object",
        properties: {
          playerId: OPTIONAL_PLAYER_2_ID_PROP,
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 100,
            description: "Maximum number of recent memory entries to return (default 25).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const err = validateOptionalPlayer2Id(args.playerId);
        if (err) return err;
        const res = await callRunningGame("get_player_2_memory", args, undefined, { signal: ctx.signal });
        return bridgeResultToToolResult(res, "Fetched Player 2 memory");
      },
    },
  ];
}

export function registerPlayer2Tools(): void {
  const tools = createPlayer2Tools();
  void infdevExtensions.mountModule(
    {
      namespace: "infdev.player2",
      version: "1.0.0",
      minProtocolVersion: "2025-03-26",
      requiresLiveGameBridge: true,
      tools,
    },
    (moduleTools) => {
      mcpRegistry.registerTools(moduleTools, { allowReplace: true });
    }
  );
}
