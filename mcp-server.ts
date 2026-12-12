import readline from "readline";
import { handleMcpJsonRpc } from "./services/mcp/protocolServer";
import { mcpSessions } from "./services/mcp/sessionManager";
import type { JsonRpcNotification, JsonRpcRequest } from "./services/mcp/types";

const STDIO_SESSION_ID = "mcp_stdio_primary";

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

function emitStdout(payload: unknown) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function emitNotification(notification: JsonRpcNotification) {
  emitStdout(notification);
}

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  try {
    const parsed = JSON.parse(trimmed) as JsonRpcRequest | JsonRpcRequest[];
    if (Array.isArray(parsed)) {
      const responses = [];
      for (const item of parsed) {
        const outcome = await handleMcpJsonRpc(item, {
          sessionId: STDIO_SESSION_ID,
          transport: "stdio",
          onNotification: emitNotification,
        });
        if (outcome.response) responses.push(outcome.response);
      }
      if (responses.length > 0) emitStdout(responses);
      return;
    }

    const outcome = await handleMcpJsonRpc(parsed, {
      sessionId: STDIO_SESSION_ID,
      transport: "stdio",
      onNotification: emitNotification,
    });
    if (outcome.response) {
      emitStdout(outcome.response);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Parse error";
    emitStdout({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message },
    });
  }
});

const shutdown = () => {
  mcpSessions.terminateSession(STDIO_SESSION_ID, "stdio_shutdown");
  rl.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
