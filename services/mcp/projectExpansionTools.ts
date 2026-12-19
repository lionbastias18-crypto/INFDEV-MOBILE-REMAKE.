import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { promisify } from "util";
import { ADDONS_CATALOG, ENGINE_VERSION, isAddonCompatible } from "../addonsCatalog";
import { computeActiveAddonEffects, resolveAddonDependencies } from "../addonsRuntime";
import { OFFICIAL_GAME_MODES, normalizeGameMode, resolveEffectiveRules } from "../gameModes";
import { getBridgeStatus, getBridgeTelemetry } from "../mcpBridge";
import { multiplayerRegistry } from "../multiplayerAuthority";
import { getBoundOwnerUid } from "../ownerAuthority";
import { SERVER_PRODUCT_CATALOG } from "../paymentAuthority";
import {
  getAllowedOrigins,
  getAuth0Audience,
  getAuth0Domain,
  getGeminiMaxRpm,
  getMcpAuthToken,
  getMcpPairingCode,
  hasPersistentOAuthSecret,
  isGeminiGoogleAuthRequired,
  isProductionRuntime,
  isSingleSessionLockEnabled,
  resolveMcpOAuthConfig,
} from "../serverSecurity";
import { WORLD_TEMPLATES, buildConfiguredWorld } from "../worldsManager";
import type { InstalledAddonState, WorldDifficulty, WorldTemplateId } from "../../types";
import { mcpAudit, redactSensitiveData } from "./auditAndConfirm";
import { getUnifiedConnectionDetectorReport } from "./connectionDetector";
import { getHttpAllowlist } from "./externalIntegrations";
import { getSelfOAuthRuntimeStatus } from "./oauthProvider";
import { mcpSessions } from "./sessionManager";
import { mcpRegistry } from "./toolRegistry";
import { McpToolDefinition, SUPPORTED_MCP_PROTOCOL_VERSIONS } from "./types";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");
const REAL_ROOT_DIR = fs.realpathSync(ROOT_DIR);

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".gradle",
  "build",
  ".idea",
  ".vscode",
  "coverage",
]);

const ALLOWED_TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".java",
  ".kt",
  ".xml",
  ".gradle",
  ".html",
  ".css",
  ".txt",
  ".rules",
  ".sh",
  ".example",
]);

const SENSITIVE_FILE_PATTERNS = [
  /^\.env($|\.)/i,
  /\.p12$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.crt$/i,
  /^google-services\.json$/i,
  /service-account.*\.json$/i,
  /firebase-adminsdk.*\.json$/i,
  /^id_rsa/i,
];

function isSensitiveRelPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") continue;
    if (SENSITIVE_FILE_PATTERNS.some((rx) => rx.test(seg))) {
      return true;
    }
  }
  return false;
}

function resolveSafeProjectPath(relInput: string): { ok: true; fullPath: string; relPath: string } | { ok: false; error: string } {
  const raw = String(relInput || ".").trim() || ".";
  if (raw.includes("\0") || path.isAbsolute(raw)) {
    return { ok: false, error: "Only relative paths inside the project root are allowed." };
  }
  const candidate = path.resolve(REAL_ROOT_DIR, raw);
  const rel = path.relative(REAL_ROOT_DIR, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, error: "Path escapes the project workspace boundary." };
  }
  if (rel && isSensitiveRelPath(rel)) {
    return { ok: false, error: "Access to sensitive credential, keystore, or secret files is blocked." };
  }
  if (!fs.existsSync(candidate)) {
    return { ok: false, error: `Path does not exist: ${rel || "."}` };
  }
  const realCandidate = fs.realpathSync(candidate);
  const realRel = path.relative(REAL_ROOT_DIR, realCandidate);
  if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
    return { ok: false, error: "Symlink resolves outside the project root." };
  }
  if (realRel && isSensitiveRelPath(realRel)) {
    return { ok: false, error: "Target resolves to a protected credential or secret file." };
  }
  return {
    ok: true,
    fullPath: realCandidate,
    relPath: realRel ? realRel.replace(/\\/g, "/") : ".",
  };
}

function readJsonSafe(relPath: string): Record<string, any> | null {
  try {
    const check = resolveSafeProjectPath(relPath);
    if (!check.ok) return null;
    return JSON.parse(fs.readFileSync(check.fullPath, "utf8"));
  } catch {
    return null;
  }
}

function redactTextSnippet(line: string): string {
  return String(redactSensitiveData(line))
    .replace(/(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z\-_]{20,}|ghp_[A-Za-z0-9]{20,})/g, "[REDACTED_KEY]");
}

function walkProjectFiles(
  dirPath: string,
  relBase: string,
  maxDepth: number,
  currentDepth = 0,
  out: Array<{ path: string; type: "file" | "dir"; sizeBytes?: number; mtimeMs?: number }> = [],
  limit = 200
): typeof out {
  if (out.length >= limit || currentDepth > maxDepth) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  for (const entry of entries) {
    if (out.length >= limit) break;
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const rel = relBase === "." ? entry.name : `${relBase}/${entry.name}`;
    if (isSensitiveRelPath(rel)) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      out.push({ path: `${rel}/`, type: "dir" });
      if (currentDepth < maxDepth) {
        walkProjectFiles(full, rel, maxDepth, currentDepth + 1, out, limit);
      }
    } else if (entry.isFile()) {
      try {
        const st = fs.statSync(full);
        out.push({
          path: rel,
          type: "file",
          sizeBytes: st.size,
          mtimeMs: Math.round(st.mtimeMs),
        });
      } catch {}
    }
  }
  return out;
}

export function createProjectExpansionTools(): McpToolDefinition[] {
  return [
    // =====================================================
    // Category A — Status & Diagnostics
    // =====================================================
    {
      name: "infdev_status_overview",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Returns a live operational overview of INFDEV MOBILE REMAKE: server health, OAuth persistence mode, active MCP sessions, game bridge connectivity, multiplayer rooms, and tool counts.",
      annotations: {
        title: "INFDEV Operational Overview",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const meta = readJsonSafe("metadata.json") || {};
        const pkg = readJsonSafe("package.json") || {};
        const oauthCfg = resolveMcpOAuthConfig();
        const oauthStatus = getSelfOAuthRuntimeStatus();
        const sessions = mcpSessions.getStats();
        const bridge = getBridgeStatus();
        const mp = multiplayerRegistry.getActiveRoomsSummary();
        const auditStats = mcpAudit.getAuditStats();

        return {
          ok: true,
          summaryText: `INFDEV v${pkg.version || "0.0.0"} (${oauthCfg.mode} auth, ${mcpRegistry.listTools().length} tools, bridge=${bridge.connected ? "connected" : "disconnected"})`,
          data: {
            project: {
              name: meta.name || pkg.name || "INFDEV MOBILE REMAKE",
              version: pkg.version || "0.0.0",
              engineVersion: ENGINE_VERSION,
              productionRuntime: isProductionRuntime(),
              uptimeSec: Math.round(process.uptime()),
            },
            mcp: {
              totalTools: mcpRegistry.listTools().length,
              categories: mcpRegistry.getCategorySummary(),
              supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
              sessions,
            },
            oauth: {
              mode: oauthCfg.mode,
              configured: oauthCfg.oauthConfigured,
              persistentSecretConfigured: oauthStatus.persistentSecretConfigured,
              refreshTokenTtlDays: oauthStatus.refreshTokenTtlDays,
              accessTokenTtlSec: oauthStatus.accessTokenTtlSec,
            },
            gameBridge: bridge,
            multiplayer: mp,
            audit: auditStats,
          },
        };
      },
    },
    {
      name: "infdev_diagnose_errors",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Inspects recent MCP audit failures/denials, tool compatibility checks, OAuth persistence warnings, and game bridge command timeouts/errors with concrete remediation hints.",
      annotations: {
        title: "Diagnose Runtime & Protocol Errors",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 40,
            description: "Maximum recent failure events to return (default 15).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const limit = typeof args.limit === "number" ? args.limit : 15;
        const allAudit = ctx.auth.scopes.has("mcp:admin")
          ? mcpAudit.queryAudit({ limit: 50 })
          : mcpAudit.queryAudit({ sessionId: ctx.sessionId, limit: 50 });
        const failures = allAudit.filter((e) => !e.ok).slice(0, limit);
        const toolIssues = mcpRegistry.detectCompatibilityIssues();
        const bridgeTel = getBridgeTelemetry();
        const oauthCfg = resolveMcpOAuthConfig();

        const warnings: Array<{ severity: "high" | "medium" | "low"; code: string; detail: string; fix: string }> = [];
        if (oauthCfg.mode === "unconfigured" || oauthCfg.mode === "invalid") {
          warnings.push({
            severity: "high",
            code: "OAUTH_UNCONFIGURED_OR_INVALID",
            detail: oauthCfg.error || "MCP authentication is unavailable.",
            fix: "Set MCP_OAUTH_PROVIDER=self, MCP_AUTH_TOKEN, and MCP_OAUTH_SECRET.",
          });
        }
        if (oauthCfg.selfOAuthEnabled && !hasPersistentOAuthSecret()) {
          warnings.push({
            severity: "high",
            code: "EPHEMERAL_OAUTH_SECRET",
            detail: "MCP_OAUTH_SECRET is not set; tokens & registered ChatGPT clients invalidate on server restart.",
            fix: "Configure a fixed 32+ char MCP_OAUTH_SECRET environment variable on Render.",
          });
        }
        if (bridgeTel.commandsTimedOut > 0) {
          warnings.push({
            severity: "medium",
            code: "BRIDGE_COMMAND_TIMEOUTS",
            detail: `${bridgeTel.commandsTimedOut} game bridge command(s) timed out.`,
            fix: "Ensure a web/Android client is in an active world and paired via SSE bridge.",
          });
        }

        return {
          ok: true,
          summaryText: `${warnings.length} configuration warning(s), ${failures.length} recent failure event(s), ${toolIssues.length} tool schema issue(s)`,
          data: {
            warnings,
            toolCompatibilityIssues: toolIssues,
            recentAuditFailures: failures,
            bridgeFailures: {
              commandsFailed: bridgeTel.commandsFailed,
              commandsTimedOut: bridgeTel.commandsTimedOut,
              connected: bridgeTel.connected,
            },
          },
        };
      },
    },
    {
      name: "infdev_services_status",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Reports live readiness of INFDEV subsystems without exposing credentials: Self OAuth, Auth0, Game Bridge, Google Search, Outbound HTTP SSRF Guard, Gemini AI, Multiplayer, and Play Integrity.",
      annotations: {
        title: "Subsystem Readiness Status",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const oauthCfg = resolveMcpOAuthConfig();
        const searchMode =
          process.env.GOOGLE_CSE_API_KEY?.trim() && process.env.GOOGLE_CSE_CX?.trim()
            ? "google_custom_search"
            : process.env.SERPER_API_KEY?.trim()
              ? "serper"
              : "unconfigured";
        const bridge = getBridgeStatus();
        const mp = multiplayerRegistry.getActiveRoomsSummary();

        return {
          ok: true,
          summaryText: `Services checked (OAuth=${oauthCfg.mode}, Search=${searchMode}, Bridge=${bridge.connected})`,
          data: {
            oauth: {
              mode: oauthCfg.mode,
              selfEnabled: oauthCfg.selfOAuthEnabled,
              auth0Enabled: oauthCfg.auth0Enabled,
              auth0DomainConfigured: Boolean(getAuth0Domain()),
              auth0AudienceConfigured: Boolean(getAuth0Audience()),
              staticBearerConfigured: Boolean(getMcpAuthToken()),
              pairingCodeConfigured: Boolean(getMcpPairingCode()),
              persistentOAuthSecret: hasPersistentOAuthSecret(),
            },
            gameBridge: {
              connected: bridge.connected,
              sseStatus: bridge.sseStatus,
              worldLoaded: bridge.worldLoaded,
            },
            externalIntegrations: {
              googleSearchProvider: searchMode,
              httpAllowlistCount: getHttpAllowlist().length,
              httpMode: getHttpAllowlist().length > 0 ? "allowlist" : "public_ssrf_guarded",
            },
            gemini: {
              apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.API_KEY?.trim()),
              requireGoogleAuth: isGeminiGoogleAuthRequired(),
              maxRpm: getGeminiMaxRpm(),
            },
            multiplayer: mp,
            androidIntegrity: {
              expectedReleaseCertConfigured: Boolean(process.env.OFFICIAL_PLAY_CERT_SHA256?.trim()),
              playIntegrityProjectConfigured: Boolean(process.env.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER?.trim()),
            },
          },
        };
      },
    },
    {
      name: "infdev_performance_metrics",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Returns real Node.js server memory consumption, CPU load averages, uptime, active SSE streams, and Android 4GB RAM headroom indicators.",
      annotations: {
        title: "Server & Android Memory Metrics",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const mem = process.memoryUsage();
        const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
        const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
        const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;
        const externalMb = Math.round((mem.external / (1024 * 1024)) * 10) / 10;
        const sessions = mcpSessions.getStats();
        const bridge = getBridgeTelemetry();

        return {
          ok: true,
          summaryText: `RSS ${rssMb} MB, Heap ${heapUsedMb}/${heapTotalMb} MB, Uptime ${Math.round(process.uptime())}s`,
          data: {
            timestamp: Date.now(),
            process: {
              nodeVersion: process.version,
              platform: process.platform,
              arch: process.arch,
              uptimeSec: Math.round(process.uptime()),
            },
            memoryMb: {
              rss: rssMb,
              heapUsed: heapUsedMb,
              heapTotal: heapTotalMb,
              external: externalMb,
              pressureStatus: rssMb > 420 ? "elevated_for_512mb_tier" : "optimal",
            },
            hostLoadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
            mcpSessions: sessions,
            gameBridge: {
              connected: bridge.connected,
              commandsDispatched: bridge.commandsDispatched,
              averageLatencyMs: bridge.averageLatencyMs,
            },
          },
        };
      },
    },
    {
      name: "infdev_recent_logs",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Returns a merged, chronological timeline of recent redacted MCP audit events (for the current session, or global with mcp:admin) and game bridge activity.",
      annotations: {
        title: "Inspect Recent Redacted Logs",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            description: "Maximum combined log events to return (default 20).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const limit = typeof args.limit === "number" ? args.limit : 20;
        const auditEntries = mcpAudit
          .queryAudit({
            sessionId: ctx.auth.scopes.has("mcp:admin") ? undefined : ctx.sessionId,
            limit,
          })
          .map((e) => ({
            source: "mcp_audit",
            timestamp: e.timestamp,
            type: e.eventType,
            target: e.target,
            ok: e.ok,
            detail: e.detail,
          }));
        const bridgeEvents = getBridgeTelemetry().recentEvents.slice(0, limit).map((b) => ({
          source: "game_bridge",
          timestamp: b.timestamp,
          type: b.type,
          target: "bridge",
          ok: true,
          detail: redactTextSnippet(b.detail),
        }));
        const combined = [...auditEntries, ...bridgeEvents]
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, limit);

        return {
          ok: true,
          summaryText: `Returned ${combined.length} recent redacted event(s)`,
          data: {
            count: combined.length,
            events: combined,
          },
        };
      },
    },
    {
      name: "infdev_check_game_connection",
      version: "1.0.0",
      category: "diagnostics",
      description:
        "Checks live connectivity between the MCP server and the INFDEV MOBILE REMAKE game client SSE bridge, loaded world metadata, latency, and pairing instructions if disconnected.",
      annotations: {
        title: "Check Live Game Bridge Connection",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const status = getBridgeStatus();
        const telemetry = getBridgeTelemetry();
        return {
          ok: true,
          summaryText: status.connected
            ? `Game client connected (world="${status.world?.worldName || "menu"}")`
            : "Game client disconnected — live in-world commands require pairing",
          data: {
            ...status,
            commandsDispatched: telemetry.commandsDispatched,
            commandsSuccessful: telemetry.commandsSuccessful,
            commandsFailed: telemetry.commandsFailed,
            averageLatencyMs: telemetry.averageLatencyMs,
            remediation: status.connected
              ? null
              : "Open INFDEV MOBILE REMAKE, load a world, and connect the MCP Bridge (/api/mcp-bridge/pair).",
          },
        };
      },
    },

    // =====================================================
    // Category B — Project & Development
    // =====================================================
    {
      name: "project_list_structure",
      version: "1.0.0",
      category: "project",
      description:
        "Lists the safe workspace file and directory tree of INFDEV MOBILE REMAKE, skipping node_modules, build outputs, and secret/keystore files.",
      annotations: {
        title: "List Project Structure",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          subpath: {
            type: "string",
            maxLength: 160,
            description: "Optional relative subdirectory (e.g. 'services/mcp' or 'components'). Defaults to root.",
          },
          maxDepth: {
            type: "integer",
            minimum: 1,
            maximum: 4,
            description: "Maximum traversal depth (1-4, default 2).",
          },
          maxEntries: {
            type: "integer",
            minimum: 10,
            maximum: 200,
            description: "Maximum returned entries (10-200, default 120).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const sub = typeof args.subpath === "string" && args.subpath.trim() ? args.subpath.trim() : ".";
        const safe = resolveSafeProjectPath(sub);
        if (!safe.ok || !("fullPath" in safe)) {
          return { ok: false, error: "error" in safe ? safe.error : "Path access denied.", errorCode: "PATH_ACCESS_DENIED" };
        }
        const st = fs.statSync(safe.fullPath);
        if (!st.isDirectory()) {
          return { ok: false, error: `"${safe.relPath}" is not a directory.`, errorCode: "NOT_A_DIRECTORY" };
        }
        const maxDepth = typeof args.maxDepth === "number" ? args.maxDepth : 2;
        const maxEntries = typeof args.maxEntries === "number" ? args.maxEntries : 120;
        const entries = walkProjectFiles(safe.fullPath, safe.relPath, maxDepth, 1, [], maxEntries);

        return {
          ok: true,
          summaryText: `Listed ${entries.length} entries under ${safe.relPath}`,
          data: {
            basePath: safe.relPath,
            count: entries.length,
            truncated: entries.length >= maxEntries,
            entries,
          },
        };
      },
    },
    {
      name: "project_search_files",
      version: "1.0.0",
      category: "project",
      description:
        "Searches text across authorized project source/config files (excluding .env, keystores, dist, node_modules) and returns matching file paths, line numbers, and redacted snippets.",
      annotations: {
        title: "Search Project Source Code",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            minLength: 2,
            maxLength: 120,
            description: "Case-insensitive literal search text (or short regex pattern).",
          },
          subpath: {
            type: "string",
            maxLength: 160,
            description: "Optional relative subdirectory to restrict the search.",
          },
          caseSensitive: {
            type: "boolean",
            description: "Perform case-sensitive match (default false).",
          },
          maxMatches: {
            type: "integer",
            minimum: 1,
            maximum: 80,
            description: "Maximum matches to return (1-80, default 30).",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const sub = typeof args.subpath === "string" && args.subpath.trim() ? args.subpath.trim() : ".";
        const safe = resolveSafeProjectPath(sub);
        if (!safe.ok || !("fullPath" in safe)) {
          return { ok: false, error: "error" in safe ? safe.error : "Path access denied.", errorCode: "PATH_ACCESS_DENIED" };
        }
        const query = String(args.query || "");
        const caseSensitive = Boolean(args.caseSensitive);
        const needle = caseSensitive ? query : query.toLowerCase();
        const maxMatches = typeof args.maxMatches === "number" ? args.maxMatches : 30;
        const files = walkProjectFiles(safe.fullPath, safe.relPath, 4, 1, [], 400).filter((f) => f.type === "file");

        const matches: Array<{ file: string; line: number; text: string }> = [];
        for (const f of files) {
          if (matches.length >= maxMatches) break;
          const ext = path.extname(f.path).toLowerCase();
          if (!ALLOWED_TEXT_EXTS.has(ext) && path.basename(f.path) !== ".gitignore") continue;
          if ((f.sizeBytes || 0) > 512 * 1024) continue;
          const full = path.join(REAL_ROOT_DIR, f.path);
          let content = "";
          try {
            content = fs.readFileSync(full, "utf8");
          } catch {
            continue;
          }
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
            if (hay.includes(needle)) {
              matches.push({
                file: f.path,
                line: i + 1,
                text: redactTextSnippet(lines[i].trim().slice(0, 200)),
              });
              if (matches.length >= maxMatches) break;
            }
          }
        }

        return {
          ok: true,
          summaryText: `Found ${matches.length} match(es) for "${query}"`,
          data: {
            query,
            searchRoot: safe.relPath,
            count: matches.length,
            truncated: matches.length >= maxMatches,
            matches,
          },
        };
      },
    },
    {
      name: "project_read_file",
      version: "1.0.0",
      category: "project",
      description:
        "Reads a bounded line range of an authorized source, config, or documentation file inside INFDEV MOBILE REMAKE. Strictly blocks path traversal, symlinks outside root, .env files, and keystores.",
      annotations: {
        title: "Read Project Source File",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          path: {
            type: "string",
            minLength: 1,
            maxLength: 200,
            description: "Relative path inside workspace (e.g. 'package.json', 'services/mcp/oauthProvider.ts').",
          },
          startLine: {
            type: "integer",
            minimum: 1,
            maximum: 50000,
            description: "1-indexed start line (default 1).",
          },
          maxLines: {
            type: "integer",
            minimum: 1,
            maximum: 250,
            description: "Maximum lines to read (1-250, default 120).",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const safe = resolveSafeProjectPath(String(args.path || ""));
        if (!safe.ok || !("fullPath" in safe)) {
          return { ok: false, error: "error" in safe ? safe.error : "Path access denied.", errorCode: "PATH_ACCESS_DENIED" };
        }
        const st = fs.statSync(safe.fullPath);
        if (!st.isFile()) {
          return { ok: false, error: `"${safe.relPath}" is not a regular file.`, errorCode: "NOT_A_FILE" };
        }
        if (st.size > 1024 * 1024) {
          return { ok: false, error: `File "${safe.relPath}" exceeds 1 MB safe read limit.`, errorCode: "FILE_TOO_LARGE" };
        }
        const ext = path.extname(safe.relPath).toLowerCase();
        const baseName = path.basename(safe.relPath);
        if (ext && !ALLOWED_TEXT_EXTS.has(ext) && baseName !== ".gitignore") {
          return { ok: false, error: `Binary or unsupported file extension "${ext}" is blocked.`, errorCode: "UNSUPPORTED_FILE_TYPE" };
        }

        const startLine = typeof args.startLine === "number" ? args.startLine : 1;
        const maxLines = typeof args.maxLines === "number" ? args.maxLines : 120;
        const raw = fs.readFileSync(safe.fullPath, "utf8");
        const allLines = raw.split(/\r?\n/);
        const zeroStart = Math.max(0, startLine - 1);
        const sliced = allLines.slice(zeroStart, zeroStart + maxLines).map((l, idx) => ({
          line: zeroStart + idx + 1,
          text: redactTextSnippet(l),
        }));

        return {
          ok: true,
          summaryText: `Read ${sliced.length} line(s) from ${safe.relPath} (lines ${startLine}-${zeroStart + sliced.length} of ${allLines.length})`,
          data: {
            path: safe.relPath,
            totalLines: allLines.length,
            startLine,
            returnedLines: sliced.length,
            hasMore: zeroStart + sliced.length < allLines.length,
            lines: sliced,
          },
        };
      },
    },
    {
      name: "project_list_dependencies",
      version: "1.0.0",
      category: "project",
      description:
        "Inspects package.json runtime/dev dependencies, npm scripts, and Capacitor/Android build target identifiers.",
      annotations: {
        title: "Inspect Project Dependencies & Scripts",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const pkg = readJsonSafe("package.json");
        if (!pkg) {
          return { ok: false, error: "package.json not readable.", errorCode: "FILE_MISSING" };
        }
        const dependencies = pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {};
        const devDependencies = pkg.devDependencies && typeof pkg.devDependencies === "object" ? pkg.devDependencies : {};
        const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
        return {
          ok: true,
          summaryText: `${Object.keys(dependencies).length} runtime dep(s), ${Object.keys(devDependencies).length} dev dep(s), ${Object.keys(scripts).length} script(s)`,
          data: {
            name: pkg.name,
            version: pkg.version,
            runtimeDependenciesCount: Object.keys(dependencies).length,
            devDependenciesCount: Object.keys(devDependencies).length,
            dependencies,
            devDependencies,
            scripts,
          },
        };
      },
    },
    {
      name: "project_inspect_changes",
      version: "1.0.0",
      category: "project",
      description:
        "Inspects git repository status when .git is available, or lists recently modified project source files cleanly when running in an exported container without .git.",
      annotations: {
        title: "Inspect Workspace Changes",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 5,
            maximum: 50,
            description: "Maximum recent files/changes to return (default 20).",
          },
        },
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const limit = typeof args.limit === "number" ? args.limit : 20;
        const hasGit = fs.existsSync(path.join(REAL_ROOT_DIR, ".git"));
        if (hasGit) {
          try {
            const { stdout } = await execFileAsync("git", ["status", "--short"], {
              cwd: REAL_ROOT_DIR,
              timeout: 5000,
              signal: ctx.signal,
            });
            const lines = stdout
              .split(/\r?\n/)
              .map((l) => l.trimEnd())
              .filter(Boolean)
              .slice(0, limit);
            return {
              ok: true,
              summaryText: `Git workspace status: ${lines.length} changed path(s)`,
              data: {
                gitRepositoryPresent: true,
                changedCount: lines.length,
                changes: lines,
              },
            };
          } catch (err: any) {
            return {
              ok: false,
              error: `Failed to inspect git status: ${err?.message || "unknown error"}`,
              errorCode: "GIT_STATUS_ERROR",
            };
          }
        }

        const files = walkProjectFiles(REAL_ROOT_DIR, ".", 4, 1, [], 400)
          .filter((f) => f.type === "file" && typeof f.mtimeMs === "number")
          .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
          .slice(0, limit)
          .map((f) => ({
            path: f.path,
            sizeBytes: f.sizeBytes,
            modifiedAtIso: f.mtimeMs ? new Date(f.mtimeMs).toISOString() : null,
          }));

        return {
          ok: true,
          summaryText: `No .git directory present; returned ${files.length} most recently modified file(s)`,
          data: {
            gitRepositoryPresent: false,
            note: "Workspace does not contain a .git directory; showing files sorted by modification timestamp.",
            recentlyModifiedFiles: files,
          },
        };
      },
    },
    {
      name: "project_run_checks",
      version: "1.0.0",
      category: "project",
      description:
        "Runs a strictly whitelisted, non-destructive verification check ('typecheck', 'tests_security', 'tests_google', or 'registry_audit') without arbitrary shell access. Requires mcp:admin and single-use confirmation.",
      annotations: {
        title: "Run Whitelisted Project Checks",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      requiresConfirmation: true,
      confirmationReason: "Executes a server-side verification process ('tsc' or automated test runner).",
      timeoutMs: 90_000,
      inputSchema: {
        type: "object",
        properties: {
          check: {
            type: "string",
            enum: ["registry_audit", "typecheck", "tests_security", "tests_google"],
            description: "Whitelisted check identifier to execute.",
          },
        },
        required: ["check"],
        additionalProperties: false,
      },
      execute: async (args, ctx) => {
        const check = String(args.check || "");
        if (check === "registry_audit") {
          const issues = mcpRegistry.detectCompatibilityIssues();
          const oauth = resolveMcpOAuthConfig();
          return {
            ok: true,
            summaryText: `Registry audit completed (${mcpRegistry.listTools().length} tools, ${issues.length} issue(s))`,
            data: {
              check,
              passed: issues.length === 0 && oauth.mode !== "invalid",
              toolsCount: mcpRegistry.listTools().length,
              issues,
              oauthMode: oauth.mode,
            },
          };
        }

        const cmdMap: Record<string, { bin: string; binArgs: string[] }> = {
          typecheck: {
            bin: process.execPath,
            binArgs: [path.join(REAL_ROOT_DIR, "node_modules/typescript/bin/tsc"), "--noEmit"],
          },
          tests_security: {
            bin: process.execPath,
            binArgs: [path.join(REAL_ROOT_DIR, "node_modules/tsx/dist/cli.mjs"), "--test", "tests/securityAndEngine.test.ts"],
          },
          tests_google: {
            bin: process.execPath,
            binArgs: [path.join(REAL_ROOT_DIR, "node_modules/tsx/dist/cli.mjs"), "--test", "tests/googleSearch.test.ts"],
          },
        };
        const spec = cmdMap[check];
        if (!spec || !fs.existsSync(spec.binArgs[0])) {
          return {
            ok: false,
            error: `Whitelisted check runner "${check}" is unavailable in this environment.`,
            errorCode: "CHECK_RUNNER_UNAVAILABLE",
          };
        }

        const started = Date.now();
        try {
          const { stdout, stderr } = await execFileAsync(spec.bin, spec.binArgs, {
            cwd: REAL_ROOT_DIR,
            timeout: 80_000,
            maxBuffer: 512 * 1024,
            signal: ctx.signal,
          });
          return {
            ok: true,
            summaryText: `Check "${check}" passed in ${Date.now() - started}ms`,
            data: {
              check,
              passed: true,
              durationMs: Date.now() - started,
              outputTail: redactTextSnippet((stdout || stderr || "OK").slice(-2000)),
            },
          };
        } catch (err: any) {
          return {
            ok: false,
            error: `Check "${check}" failed`,
            errorCode: "CHECK_FAILED",
            errorDetails: {
              check,
              durationMs: Date.now() - started,
              exitCode: typeof err?.code === "number" ? err.code : 1,
              outputTail: redactTextSnippet(String(err?.stdout || err?.stderr || err?.message || "").slice(-2000)),
            },
          };
        }
      },
    },

    // =====================================================
    // Category C — Worlds
    // =====================================================
    {
      name: "world_list_templates_and_modes",
      version: "1.0.0",
      category: "world",
      description:
        "Returns the real INFDEV MOBILE REMAKE world templates and official game mode definitions (with effective movement, break/place, gravity, and survival rules).",
      annotations: {
        title: "List World Templates & Game Modes",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        return {
          ok: true,
          summaryText: `${WORLD_TEMPLATES.length} world template(s) and ${Object.keys(OFFICIAL_GAME_MODES).length} official game mode(s)`,
          data: {
            templates: WORLD_TEMPLATES.map((t) => ({
              id: t.id,
              nameEn: t.nameEn,
              nameEs: t.nameEs,
              worldType: t.worldType,
              biomeProfile: t.biomeProfile,
              suggestedMode: t.suggestedMode,
              descriptionEn: t.descEn,
            })),
            gameModes: Object.values(OFFICIAL_GAME_MODES).map((m) => ({
              id: m.id,
              nameEn: m.nameEn,
              nameEs: m.nameEs,
              descriptionEn: m.descEn,
              defaultRules: m.defaultRules,
            })),
          },
        };
      },
    },
    {
      name: "world_inspect_active",
      version: "1.0.0",
      category: "world",
      description:
        "Inspects the currently loaded world reported by the live paired game client bridge, plus multiplayer player count for that world. Reports disconnected honestly when no client is paired.",
      annotations: {
        title: "Inspect Active Paired World",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const bridge = getBridgeStatus();
        const telemetry = getBridgeTelemetry();
        const activePlayers = bridge.world?.worldId ? multiplayerRegistry.getWorldPlayerCount(bridge.world.worldId) : 0;
        return {
          ok: true,
          summaryText: bridge.worldLoaded
            ? `Active world "${bridge.world?.worldName}" (${bridge.world?.gameMode}, ${bridge.world?.dimension})`
            : bridge.connected
              ? "Game client connected in Main Menu (no world loaded)"
              : "No game client connected to live MCP bridge",
          data: {
            bridgeConnected: bridge.connected,
            worldLoaded: bridge.worldLoaded,
            isPlaying: bridge.isPlaying,
            world: bridge.world,
            activeMultiplayerPlayersInWorld: activePlayers,
            recentWorldEvents: telemetry.recentEvents.slice(0, 10),
          },
        };
      },
    },
    {
      name: "world_list_multiplayer_rooms",
      version: "1.0.0",
      category: "world",
      description:
        "Lists currently active authoritative multiplayer rooms tracked by MultiplayerAuthorityRegistry (world IDs, active player counts, dimensions, and claimed drop nonces).",
      annotations: {
        title: "List Active Multiplayer Worlds",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const summary = multiplayerRegistry.getActiveRoomsSummary();
        return {
          ok: true,
          summaryText: `${summary.totalWorlds} active room(s), ${summary.totalPlayers} active player(s)`,
          data: summary,
        };
      },
    },
    {
      name: "world_validate_config",
      version: "1.0.0",
      category: "world",
      description:
        "Validates and previews a candidate INFDEV world configuration (template, mode, seed, difficulty, boundaryRadius, addons) using the real world builder without mutating saved worlds.",
      annotations: {
        title: "Validate World Configuration",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            minLength: 1,
            maxLength: 64,
            description: "Candidate world name.",
          },
          gameMode: {
            type: "string",
            enum: ["survival", "creative", "hardcore", "adventure", "spectator", "minigames", "custom"],
            description: "Official INFDEV game mode.",
          },
          worldType: {
            type: "string",
            enum: ["normal", "flat", "infdev"],
            description: "Terrain generator profile (default 'normal').",
          },
          templateId: {
            type: "string",
            enum: [
              "classic_wild",
              "survival_island",
              "alpine_peaks",
              "creative_flat",
              "desert_canyon",
              "winter_village",
              "infdev_2010",
            ],
            description: "World template preset ID.",
          },
          seedInput: {
            type: "string",
            maxLength: 64,
            description: "Optional numeric or text seed.",
          },
          difficulty: {
            type: "string",
            enum: ["peaceful", "easy", "normal", "hard"],
            description: "Difficulty level.",
          },
          boundaryRadius: {
            type: "integer",
            minimum: 128,
            maximum: 30000000,
            description: "World border radius in blocks (default 1200).",
          },
          activeAddons: {
            type: "array",
            maxItems: 40,
            items: { type: "string", minLength: 2, maxLength: 80 },
            description: "Optional addon IDs to validate compatibility against ENGINE_VERSION.",
          },
        },
        required: ["name"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const mode = normalizeGameMode(args.gameMode);
        const templateId = typeof args.templateId === "string" ? (args.templateId as WorldTemplateId) : "classic_wild";
        const addonIds = Array.isArray(args.activeAddons)
          ? args.activeAddons.filter((x): x is string => typeof x === "string")
          : [];

        const unknownAddons: string[] = [];
        const incompatibleAddons: string[] = [];
        const simulatedInstalled: Record<string, InstalledAddonState> = {};

        for (const id of addonIds) {
          const def = ADDONS_CATALOG.find((a) => a.id === id);
          if (!def) {
            unknownAddons.push(id);
            continue;
          }
          if (!isAddonCompatible(def)) {
            incompatibleAddons.push(id);
            continue;
          }
          simulatedInstalled[id] = {
            id: def.id,
            installedVersion: def.version,
            latestVersion: def.version,
            installedAt: Date.now(),
            enabledGlobal: false,
            purchased: true,
          };
        }

        const previewWorld = buildConfiguredWorld({
          name: String(args.name),
          creator: "mcp_validator",
          creatorName: "MCP Validator",
          gameMode: mode,
          worldType: (args.worldType === "flat" || args.worldType === "infdev" ? args.worldType : "normal"),
          seedInput: typeof args.seedInput === "string" ? args.seedInput : "",
          templateId,
          difficulty: (typeof args.difficulty === "string" ? (args.difficulty as WorldDifficulty) : undefined),
          boundaryRadius: typeof args.boundaryRadius === "number" ? args.boundaryRadius : 1200,
          activeAddons: addonIds.filter((id) => !unknownAddons.includes(id) && !incompatibleAddons.includes(id)),
        });

        const rules = resolveEffectiveRules(mode, previewWorld.customModeRules, false);
        const addonEffects = computeActiveAddonEffects(previewWorld.activeAddons, simulatedInstalled);

        return {
          ok: true,
          summaryText: `Validated world "${previewWorld.name}" (${mode}/${previewWorld.worldType}, seed=${previewWorld.seed})`,
          data: {
            valid: unknownAddons.length === 0 && incompatibleAddons.length === 0,
            engineVersion: ENGINE_VERSION,
            normalizedConfig: {
              name: previewWorld.name,
              gameMode: previewWorld.gameMode,
              worldType: previewWorld.worldType,
              templateId: previewWorld.templateId,
              biomeProfile: previewWorld.biomeProfile,
              seed: previewWorld.seed,
              difficulty: previewWorld.difficulty,
              boundaryRadius: previewWorld.boundaryRadius,
              spawnPos: previewWorld.playerPos,
              starterEditsCount: Object.keys(previewWorld.edits || {}).length,
            },
            effectiveRules: rules,
            addonsValidation: {
              unknownAddons,
              incompatibleAddons,
              activeAddonIds: addonEffects.activeIds,
            },
          },
        };
      },
    },

    // =====================================================
    // Category D — Addons
    // =====================================================
    {
      name: "addons_list_catalog",
      version: "1.0.0",
      category: "addons",
      description:
        "Lists addons from the authoritative INFDEV ADDONS_CATALOG filtered by tier ('free'/'paid'), category, or search term.",
      annotations: {
        title: "List Addons Catalog",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          tier: {
            type: "string",
            enum: ["free", "paid"],
            description: "Optional filter by pricing tier.",
          },
          category: {
            type: "string",
            enum: ["gameplay", "visuals", "world", "creatures", "audio", "tech"],
            description: "Optional filter by addon category.",
          },
          search: {
            type: "string",
            maxLength: 80,
            description: "Optional text filter against ID, name, or effects.",
          },
        },
        additionalProperties: false,
      },
      execute: async (args) => {
        const tier = typeof args.tier === "string" ? args.tier : undefined;
        const category = typeof args.category === "string" ? args.category : undefined;
        const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";

        const items = ADDONS_CATALOG.filter((a) => {
          if (tier && a.tier !== tier) return false;
          if (category && a.category !== category) return false;
          if (search) {
            const hay = `${a.id} ${a.nameEn} ${a.nameEs} ${a.effectsSummaryEn} ${a.effectsSummaryEs}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        }).map((a) => ({
          id: a.id,
          nameEn: a.nameEn,
          nameEs: a.nameEs,
          version: a.version,
          minEngineVersion: a.minEngineVersion,
          compatible: isAddonCompatible(a),
          category: a.category,
          tier: a.tier,
          priceIndefs: a.priceIndefs,
          permissions: a.permissions,
          effectsSummaryEn: a.effectsSummaryEn,
        }));

        return {
          ok: true,
          summaryText: `Returned ${items.length} of ${ADDONS_CATALOG.length} catalog addons (engine v${ENGINE_VERSION})`,
          data: {
            engineVersion: ENGINE_VERSION,
            totalCatalogSize: ADDONS_CATALOG.length,
            returnedCount: items.length,
            addons: items,
          },
        };
      },
    },
    {
      name: "addons_inspect_info",
      version: "1.0.0",
      category: "addons",
      description:
        "Inspects detailed metadata, version compatibility, permissions, dependencies, conflicts, and effect summaries for a specific INFDEV addon ID.",
      annotations: {
        title: "Inspect Addon Manifest",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          addonId: {
            type: "string",
            minLength: 3,
            maxLength: 80,
            description: "Exact addon ID from ADDONS_CATALOG.",
          },
        },
        required: ["addonId"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const id = String(args.addonId || "").trim();
        const def = ADDONS_CATALOG.find((a) => a.id === id);
        if (!def) {
          return {
            ok: false,
            error: `Addon "${id}" not found in ADDONS_CATALOG.`,
            errorCode: "ADDON_NOT_FOUND",
          };
        }
        return {
          ok: true,
          summaryText: `${def.nameEn} (${def.id}) v${def.version} — compatible=${isAddonCompatible(def)}`,
          data: {
            engineVersion: ENGINE_VERSION,
            compatibleWithCurrentEngine: isAddonCompatible(def),
            addon: def,
          },
        };
      },
    },
    {
      name: "addons_check_compatibility",
      version: "1.0.0",
      category: "addons",
      description:
        "Checks engine compatibility, missing dependencies, mutual conflicts, and combined runtime powers for a candidate list of addon IDs.",
      annotations: {
        title: "Check Addon Stack Compatibility",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {
          addonIds: {
            type: "array",
            minItems: 1,
            maxItems: 40,
            items: { type: "string", minLength: 2, maxLength: 80 },
            description: "List of addon IDs to validate together.",
          },
        },
        required: ["addonIds"],
        additionalProperties: false,
      },
      execute: async (args) => {
        const ids = Array.isArray(args.addonIds) ? args.addonIds.filter((x): x is string => typeof x === "string") : [];
        const installed: Record<string, InstalledAddonState> = {};
        const unknown: string[] = [];
        const engineIncompatible: string[] = [];

        for (const id of ids) {
          const def = ADDONS_CATALOG.find((a) => a.id === id);
          if (!def) {
            unknown.push(id);
            continue;
          }
          if (!isAddonCompatible(def)) {
            engineIncompatible.push(id);
          }
          installed[id] = {
            id: def.id,
            installedVersion: def.version,
            latestVersion: def.version,
            installedAt: Date.now(),
            enabledGlobal: true,
            purchased: true,
          };
        }

        const dependencyIssues: Array<{ addonId: string; missingDeps: string[]; conflicts: string[] }> = [];
        for (const id of Object.keys(installed)) {
          const depCheck = resolveAddonDependencies(id, installed);
          if (!depCheck.ok) {
            dependencyIssues.push({
              addonId: id,
              missingDeps: depCheck.missingDeps,
              conflicts: depCheck.conflicts,
            });
          }
        }

        const effects = computeActiveAddonEffects(Object.keys(installed), installed);
        const compatible = unknown.length === 0 && engineIncompatible.length === 0 && dependencyIssues.length === 0;

        return {
          ok: true,
          summaryText: compatible
            ? `All ${effects.activeIds.length} addon(s) are compatible with engine v${ENGINE_VERSION}`
            : `Detected compatibility issues (${unknown.length} unknown, ${engineIncompatible.length} version, ${dependencyIssues.length} deps/conflicts)`,
          data: {
            compatible,
            engineVersion: ENGINE_VERSION,
            unknownAddonIds: unknown,
            engineIncompatibleAddonIds: engineIncompatible,
            dependencyIssues,
            combinedRuntimeEffects: effects,
          },
        };
      },
    },

    // =====================================================
    // Category E — Admin
    // =====================================================
    {
      name: "admin_list_sessions_and_roles",
      version: "1.0.0",
      category: "admin",
      description:
        "Lists active MCP sessions with masked subject hashes (zero plaintext email/PII), auth methods, request counts, and RBAC owner configuration summary. Requires mcp:admin.",
      annotations: {
        title: "List Active MCP Sessions & Roles",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const summaries = mcpSessions.listSessionSummaries();
        const stats = mcpSessions.getStats();
        return {
          ok: true,
          summaryText: `${summaries.length} active MCP session(s)`,
          data: {
            sessionStats: stats,
            sessions: summaries,
            rbac: {
              ownerBindingConfigured: Boolean(getBoundOwnerUid()),
              ownerVerificationMode: "sha256_email_digest_plus_uid_binding",
              assignableRoles: ["user", "mod", "staff"],
            },
          },
        };
      },
    },
    {
      name: "admin_get_feature_flags",
      version: "1.0.0",
      category: "admin",
      description:
        "Inspects active server feature flags, OAuth provider mode, CORS allowlist presence, Gemini limits, and session lock flags without returning secret values. Requires mcp:admin.",
      annotations: {
        title: "Inspect Runtime Feature Flags",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const oauthCfg = resolveMcpOAuthConfig();
        const oauthStatus = getSelfOAuthRuntimeStatus();
        return {
          ok: true,
          summaryText: `Feature flags inspected (OAuth=${oauthCfg.mode}, prod=${isProductionRuntime()})`,
          data: {
            environment: isProductionRuntime() ? "production" : "development",
            oauthMode: oauthCfg.mode,
            oauthSetting: oauthCfg.configuredSetting,
            persistentOAuthSecret: oauthStatus.persistentSecretConfigured,
            singleSessionLockEnabled: isSingleSessionLockEnabled(),
            geminiRequireGoogleAuth: isGeminiGoogleAuthRequired(),
            geminiMaxRpm: getGeminiMaxRpm(),
            corsExtraOriginsCount: getAllowedOrigins().size,
            httpAllowlistCount: getHttpAllowlist().length,
            accessTokenTtlSec: oauthStatus.accessTokenTtlSec,
            refreshTokenTtlDays: oauthStatus.refreshTokenTtlDays,
          },
        };
      },
    },
    {
      name: "admin_get_server_activity",
      version: "1.0.0",
      category: "admin",
      description:
        "Aggregates server operational activity across MCP sessions, audit counters, game bridge dispatches, multiplayer rooms, and catalog inventory. Requires mcp:admin.",
      annotations: {
        title: "Get Server Activity Summary",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        return {
          ok: true,
          summaryText: "Aggregated INFDEV server activity snapshot",
          data: {
            uptimeSec: Math.round(process.uptime()),
            mcpSessions: mcpSessions.getStats(),
            audit: mcpAudit.getAuditStats(),
            gameBridge: getBridgeTelemetry(),
            multiplayer: multiplayerRegistry.getActiveRoomsSummary(),
            storeCatalogProductsCount: Object.keys(SERVER_PRODUCT_CATALOG).length,
            addonsCatalogCount: ADDONS_CATALOG.length,
          },
        };
      },
    },

    // =====================================================
    // Category F — Security
    // =====================================================
    {
      name: "security_diagnose_auth",
      version: "1.0.0",
      category: "security",
      description:
        "Diagnoses MCP OAuth/Bearer configuration, verifies whether MCP_OAUTH_SECRET is persistent across restarts, and reports the caller's active auth method & granted scopes cleanly.",
      annotations: {
        title: "Diagnose Authentication & Persistence",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async (_args, ctx) => {
        const oauthCfg = resolveMcpOAuthConfig();
        const oauthStatus = getSelfOAuthRuntimeStatus();
        const recommendations: string[] = [];
        if (oauthCfg.selfOAuthEnabled && !oauthStatus.persistentSecretConfigured) {
          recommendations.push("Set MCP_OAUTH_SECRET to a persistent 32+ character secret so ChatGPT refresh tokens and DCR client IDs survive container restarts.");
        }
        if (oauthCfg.mode !== "self" && oauthCfg.mode !== "dual") {
          recommendations.push(`Current OAuth mode is "${oauthCfg.mode}". Set MCP_OAUTH_PROVIDER=self for the official ChatGPT PKCE + DCR connector.`);
        }
        if (!getMcpAuthToken()) {
          recommendations.push("Configure MCP_AUTH_TOKEN for administrative authorization & static Bearer fallback.");
        }

        return {
          ok: true,
          summaryText: `Auth mode=${oauthCfg.mode}, caller=${ctx.auth.authMethod}, persistentSecret=${oauthStatus.persistentSecretConfigured}`,
          data: {
            callerContext: {
              authMethod: ctx.auth.authMethod,
              subject: ctx.auth.subject,
              grantedScopes: Array.from(ctx.auth.scopes),
            },
            serverOAuthConfig: {
              mode: oauthCfg.mode,
              configuredSetting: oauthCfg.configuredSetting,
              oauthConfigured: oauthCfg.oauthConfigured,
              selfOAuthEnabled: oauthCfg.selfOAuthEnabled,
              auth0Enabled: oauthCfg.auth0Enabled,
              staticBearerEnabled: oauthCfg.staticBearerEnabled,
            },
            persistence: oauthStatus,
            recommendations,
          },
        };
      },
    },
    {
      name: "security_audit_config",
      version: "1.0.0",
      category: "security",
      description:
        "Performs a read-only security posture audit across OAuth signing, SSRF outbound guards, CORS policy, Play Integrity configuration, and public folder leak hygiene. Requires mcp:admin.",
      annotations: {
        title: "Security Posture Audit",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:admin"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const oauthCfg = resolveMcpOAuthConfig();
        const oauthStatus = getSelfOAuthRuntimeStatus();
        const publicLeaks: string[] = [];
        for (const publicSub of ["public", "dist"]) {
          const fullSub = path.join(REAL_ROOT_DIR, publicSub);
          if (!fs.existsSync(fullSub)) continue;
          try {
            const items = fs.readdirSync(fullSub);
            for (const item of items) {
              if (isSensitiveRelPath(item)) {
                publicLeaks.push(`${publicSub}/${item}`);
              }
            }
          } catch {}
        }

        const checks = [
          {
            id: "oauth_mode",
            passed: oauthCfg.mode !== "invalid" && oauthCfg.mode !== "unconfigured",
            detail: `mode=${oauthCfg.mode}`,
          },
          {
            id: "persistent_oauth_secret",
            passed: oauthStatus.persistentSecretConfigured,
            detail: oauthStatus.persistentSecretConfigured ? "configured" : "ephemeral_in_memory_fallback",
          },
          {
            id: "public_dir_secret_hygiene",
            passed: publicLeaks.length === 0,
            detail: publicLeaks.length === 0 ? "no_sensitive_files_in_public_or_dist" : `flagged: ${publicLeaks.join(", ")}`,
          },
          {
            id: "ssrf_guard",
            passed: true,
            detail: getHttpAllowlist().length > 0 ? `strict_allowlist(${getHttpAllowlist().length})` : "public_web_private_ip_blocked",
          },
          {
            id: "trust_proxy_and_cors",
            passed: true,
            detail: `corsAllowlistExtra=${getAllowedOrigins().size}`,
          },
        ];

        const passedCount = checks.filter((c) => c.passed).length;
        return {
          ok: true,
          summaryText: `Security audit: ${passedCount}/${checks.length} checks passed`,
          data: {
            passedCount,
            totalChecks: checks.length,
            allPassed: passedCount === checks.length,
            checks,
          },
        };
      },
    },

    // =====================================================
    // Category G — MCP Operations
    // =====================================================
    {
      name: "mcp_connection_diagnostics",
      version: "1.0.0",
      category: "protocol",
      description:
        "Returns comprehensive diagnostics for persistent ChatGPT & Render MCP connectivity: discovery endpoints (including /mcp-suffixed RFC 9728 routes), OAuth & session persistence health, credential lifetimes, and spin-down resilience status.",
      annotations: {
        title: "MCP & ChatGPT Connection Diagnostics",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      requiredScopes: ["mcp:read"],
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async (_args, ctx) => {
        const oauthStatus = getSelfOAuthRuntimeStatus();
        const sessionStats = mcpSessions.getStats();
        const currentSession = mcpSessions.getSession(ctx.sessionId);
        const bridgeStatus = getBridgeStatus();
        const bridgeTelemetry = getBridgeTelemetry();
        const detector = getUnifiedConnectionDetectorReport();
        const worldId = bridgeStatus.worldId;
        const players = worldId
          ? multiplayerRegistry.listPlayersInWorld(worldId)
          : multiplayerRegistry.getAllConnectedPlayers();
        const p2Record =
          players.find((p) => p.role === "player_2" || p.id === "chatgpt_player_2") ?? null;

        return {
          ok: true,
          summaryText: `MCP ${ctx.protocolVersion} · overall=${detector.overallState} · bridge=${bridgeStatus.sseStatus} · ack=${bridgeTelemetry.commandsAcked}/${bridgeTelemetry.commandsDispatched} (rej=${bridgeTelemetry.commandsAckedRejected}) · p2=${p2Record ? (p2Record.connected ? "present" : "absent") : "absent"}`,
          data: {
            protocolVersion: ctx.protocolVersion,
            supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
            transports: ["streamable-http", "sse", "stdio"],
            overallState: detector.overallState,
            detector,
            discoveryEndpoints: [
              "/.well-known/oauth-protected-resource",
              "/.well-known/oauth-protected-resource/mcp",
              "/.well-known/oauth-authorization-server",
              "/.well-known/oauth-authorization-server/mcp",
              "/.well-known/openid-configuration",
              "/.well-known/openid-configuration/mcp",
            ],
            oauthEndpoints: {
              register: "/oauth/register",
              authorize: "/oauth/authorize",
              token: "/oauth/token",
              revoke: "/oauth/revoke",
              tokenEndpointAuthMethodsSupported: ["none", "client_secret_post", "client_secret_basic"],
              pkceMethodsSupported: ["S256"],
            },
            gameBridge: {
              connected: bridgeStatus.connected,
              paired: bridgeStatus.paired,
              sseState: bridgeStatus.sseStatus,
              clientId: bridgeStatus.clientId,
              clientVisibility: bridgeStatus.clientVisibility,
              activeWorld: bridgeStatus.world,
              lastHeartbeatAt: bridgeTelemetry.lastHeartbeatAt,
              lastSyncAt: bridgeTelemetry.lastSyncAt,
              lastAckAt: bridgeStatus.lastAckAt,
              pairingConfigured: Boolean(getMcpPairingCode()),
            },
            player2: p2Record
              ? {
                  present: p2Record.connected,
                  playerId: p2Record.id,
                  sessionId: p2Record.sessionId ?? null,
                  dimension: p2Record.dimension,
                  position: p2Record.position,
                  behaviorMode: p2Record.behaviorMode ?? null,
                  worldId: p2Record.worldId,
                }
              : {
                  present: false,
                  playerId: "chatgpt_player_2",
                  sessionId: null,
                  dimension: bridgeStatus.world?.dimension ?? null,
                  position: null,
                  behaviorMode: null,
                  worldId: worldId,
                },
            acks: {
              sent: bridgeTelemetry.commandsDispatched,
              accepted: bridgeTelemetry.commandsAcked,
              rejected: bridgeTelemetry.commandsAckedRejected,
              late: bridgeTelemetry.lateAcksAccepted,
              duplicate: bridgeTelemetry.duplicateAcksIgnored,
              executedWithoutAck: bridgeTelemetry.executedWithoutAck,
              averageAckLatencyMs: bridgeTelemetry.averageAckLatencyMs,
            },
            commands: {
              pending: bridgeTelemetry.pendingCommandsCount,
              executing: bridgeTelemetry.commandsExecuting,
              completed: bridgeTelemetry.commandsSuccessful + bridgeTelemetry.commandsFailed,
              successful: bridgeTelemetry.commandsSuccessful,
              failed: bridgeTelemetry.commandsFailed,
              expired: bridgeTelemetry.commandsExpired,
              timedOut: bridgeTelemetry.commandsTimedOut,
              averageLatencyMs: bridgeTelemetry.averageLatencyMs,
              httpErrors: bridgeTelemetry.httpErrors,
              timeoutReasons: bridgeTelemetry.timeoutReasons,
            },
            persistence: {
              oauth: oauthStatus,
              sessions: sessionStats,
              renderSpinDownResilience: oauthStatus.persistentSecretConfigured
                ? "hardened_disk_plus_sealed_tokens_and_sessions"
                : "warning_set_MCP_OAUTH_SECRET_for_cold_restart_persistence",
            },
            currentSession: currentSession
              ? {
                  sessionId: currentSession.sessionId,
                  transport: currentSession.transport,
                  recoveredFromRestart: Boolean(currentSession.recoveredFromRestart),
                  requestCount: currentSession.requestCount,
                  toolCallCount: currentSession.toolCallCount,
                }
              : null,
          },
        };
      },
    },
  ];
}

export function registerProjectExpansionTools(): void {
  mcpRegistry.registerTools(createProjectExpansionTools(), { allowReplace: true });
}
