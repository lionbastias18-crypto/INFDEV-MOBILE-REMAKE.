import readline from "readline";
import { handleMcpRequest, JsonRpcRequest } from "./services/mcpCore";

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  try {
    const parsed = JSON.parse(trimmed) as JsonRpcRequest;
    const response = await handleMcpRequest(parsed);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Parse error";
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message },
      })}\n`
    );
  }
});
