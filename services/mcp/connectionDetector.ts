import { getBridgeStatus, getBridgeTelemetry, hasActiveBridgeClient } from "../mcpBridge";
import { resolveMcpOAuthConfig } from "../serverSecurity";
import { getOAuthDetectorSignals, getSelfOAuthRuntimeStatus, pruneExpiredOAuthArtifacts } from "./oauthProvider";
import { mcpSessions } from "./sessionManager";

export type ConnectionDetectorState = "connected" | "disconnected" | "authorizing" | "error";

export interface ComponentDetectorSnapshot {
  state: ConnectionDetectorState;
  healthy: boolean;
  reason: string;
  lastCheckedAt: number;
  details: Record<string, any>;
}

export interface UnifiedConnectionDetectorReport {
  overallState: ConnectionDetectorState;
  chatgpt: ComponentDetectorSnapshot;
  gameBridge: ComponentDetectorSnapshot;
  oauth: {
    mode: string;
    oauthConfigured: boolean;
    selfOAuthEnabled: boolean;
    persistentSecretConfigured: boolean;
    state: ConnectionDetectorState;
  };
  recoveryAvailable: boolean;
  recommendedActions: string[];
  checkedAt: number;
}

interface ToolResponsivenessTracker {
  lastToolCallAt: number | null;
  lastSuccessfulToolCallAt: number | null;
  lastFailedToolCallAt: number | null;
  lastToolError: string | null;
  lastToolDurationMs: number | null;
  consecutiveFailures: number;
  totalCalls: number;
  totalSuccesses: number;
  totalFailures: number;
  lastProbeAt: number | null;
  lastProbeOk: boolean | null;
  lastProbeLatencyMs: number | null;
}

const TOOL_ACTIVE_WINDOW_MS = 10 * 60_000; // 10 min without successful tool response = stale/unverified
const AUTHORIZING_WINDOW_MS = 3 * 60_000;
const AUTH_ERROR_WINDOW_MS = 5 * 60_000;
const CONSECUTIVE_FAILURE_ERROR_THRESHOLD = 3;

const toolTracker: ToolResponsivenessTracker = {
  lastToolCallAt: null,
  lastSuccessfulToolCallAt: null,
  lastFailedToolCallAt: null,
  lastToolError: null,
  lastToolDurationMs: null,
  consecutiveFailures: 0,
  totalCalls: 0,
  totalSuccesses: 0,
  totalFailures: 0,
  lastProbeAt: null,
  lastProbeOk: null,
  lastProbeLatencyMs: null,
};

export function recordMcpToolOutcome(outcome: {
  toolName: string;
  ok: boolean;
  durationMs: number;
  error?: string;
  errorCode?: string;
  isClientCaller?: boolean;
}): void {
  const now = Date.now();
  toolTracker.lastToolCallAt = now;
  toolTracker.lastToolDurationMs = Math.max(0, Math.round(outcome.durationMs));
  toolTracker.totalCalls += 1;

  // Don't treat pure client validation errors or confirmation prompts as infrastructure failures
  const nonInfraError =
    outcome.errorCode === "CONFIRMATION_REQUIRED" ||
    outcome.errorCode === "FORBIDDEN_SCOPE" ||
    outcome.errorCode === "RATE_LIMITED" ||
    outcome.errorCode === "INVALID_PARAMS";

  if (outcome.ok) {
    toolTracker.lastSuccessfulToolCallAt = now;
    toolTracker.consecutiveFailures = 0;
    toolTracker.totalSuccesses += 1;
    toolTracker.lastToolError = null;
  } else if (!nonInfraError) {
    toolTracker.lastFailedToolCallAt = now;
    toolTracker.consecutiveFailures += 1;
    toolTracker.totalFailures += 1;
    toolTracker.lastToolError = String(outcome.error || outcome.errorCode || "tool_error").slice(0, 200);
  }
}

export function recordMcpProbeResult(ok: boolean, latencyMs: number, error?: string): void {
  const now = Date.now();
  toolTracker.lastProbeAt = now;
  toolTracker.lastProbeOk = ok;
  toolTracker.lastProbeLatencyMs = Math.max(0, Math.round(latencyMs));
  if (ok) {
    toolTracker.lastSuccessfulToolCallAt = now;
    toolTracker.consecutiveFailures = 0;
    toolTracker.lastToolError = null;
  } else {
    toolTracker.lastFailedToolCallAt = now;
    toolTracker.lastToolError = String(error || "probe_failed").slice(0, 200);
  }
}

export function resetConnectionDetectorForTests(): void {
  toolTracker.lastToolCallAt = null;
  toolTracker.lastSuccessfulToolCallAt = null;
  toolTracker.lastFailedToolCallAt = null;
  toolTracker.lastToolError = null;
  toolTracker.lastToolDurationMs = null;
  toolTracker.consecutiveFailures = 0;
  toolTracker.totalCalls = 0;
  toolTracker.totalSuccesses = 0;
  toolTracker.totalFailures = 0;
  toolTracker.lastProbeAt = null;
  toolTracker.lastProbeOk = null;
  toolTracker.lastProbeLatencyMs = null;
}

export function evaluateChatGptDetector(now = Date.now()): ComponentDetectorSnapshot {
  const oauthCfg = resolveMcpOAuthConfig();
  const oauthSignals = getOAuthDetectorSignals();
  const sessions = mcpSessions.listSessionSummaries();
  const remoteSessions = sessions.filter((s) => s.transport !== "stdio");
  const activeRemoteSessions = remoteSessions.filter((s) => now - s.lastActivityAt <= TOOL_ACTIVE_WINDOW_MS);
  const expiredOrIdleSessions = remoteSessions.length - activeRemoteSessions.length;

  const hasRecentAuthActivity =
    (oauthSignals.lastAuthorizeStartedAt !== null && now - oauthSignals.lastAuthorizeStartedAt <= AUTHORIZING_WINDOW_MS) ||
    oauthSignals.pendingAuthCodesCount > 0;

  const hasRecentTokenIssued =
    oauthSignals.lastTokenIssuedAt !== null && now - oauthSignals.lastTokenIssuedAt <= TOOL_ACTIVE_WINDOW_MS;

  const hasRecentAuthError =
    oauthSignals.lastAuthErrorAt !== null &&
    now - oauthSignals.lastAuthErrorAt <= AUTH_ERROR_WINDOW_MS &&
    (oauthSignals.lastTokenIssuedAt === null || oauthSignals.lastAuthErrorAt > oauthSignals.lastTokenIssuedAt);

  if (oauthCfg.mode === "invalid" || oauthCfg.mode === "unconfigured") {
    return {
      state: "error",
      healthy: false,
      reason: oauthCfg.error || "OAuth SELF no está configurado correctamente en el servidor.",
      lastCheckedAt: now,
      details: {
        oauthMode: oauthCfg.mode,
        activeRemoteSessions: activeRemoteSessions.length,
        expiredOrIdleSessions,
        toolResponsivenessVerified: false,
      },
    };
  }

  // Recent explicit OAuth failure without subsequent token issuance
  if (hasRecentAuthError && activeRemoteSessions.length === 0) {
    return {
      state: "error",
      healthy: false,
      reason: `Error reciente de autorización OAuth: ${oauthSignals.lastAuthError || "unknown_error"}`,
      lastCheckedAt: now,
      details: {
        oauthMode: oauthCfg.mode,
        lastAuthError: oauthSignals.lastAuthError,
        lastAuthErrorAt: oauthSignals.lastAuthErrorAt,
        toolResponsivenessVerified: false,
      },
    };
  }

  // Tool responsiveness failure dominates even if an OAuth session exists (prevents false positives!)
  if (
    toolTracker.consecutiveFailures >= CONSECUTIVE_FAILURE_ERROR_THRESHOLD ||
    (toolTracker.lastProbeOk === false &&
      toolTracker.lastProbeAt !== null &&
      now - toolTracker.lastProbeAt <= AUTH_ERROR_WINDOW_MS)
  ) {
    return {
      state: "error",
      healthy: false,
      reason: `Las herramientas MCP no están respondiendo correctamente (${toolTracker.consecutiveFailures} fallos consecutivos: ${toolTracker.lastToolError || "sin respuesta"}).`,
      lastCheckedAt: now,
      details: {
        activeRemoteSessions: activeRemoteSessions.length,
        consecutiveFailures: toolTracker.consecutiveFailures,
        lastToolError: toolTracker.lastToolError,
        lastSuccessfulToolCallAt: toolTracker.lastSuccessfulToolCallAt,
        lastProbeOk: toolTracker.lastProbeOk,
        toolResponsivenessVerified: false,
      },
    };
  }

  // Active authorizing flow in progress (DCR/authorize started or pending auth code)
  if (hasRecentAuthActivity && activeRemoteSessions.length === 0) {
    return {
      state: "authorizing",
      healthy: false,
      reason: "Autorización OAuth SELF en progreso; esperando intercambio de código PKCE y primera llamada de herramienta.",
      lastCheckedAt: now,
      details: {
        pendingAuthCodesCount: oauthSignals.pendingAuthCodesCount,
        lastRegisterAt: oauthSignals.lastRegisterAt,
        lastAuthorizeStartedAt: oauthSignals.lastAuthorizeStartedAt,
        toolResponsivenessVerified: false,
      },
    };
  }

  // Avoid false positive: OAuth token or session exists, but NO tool call/response has been verified recently
  const hasRecentVerifiedToolResponse =
    (toolTracker.lastSuccessfulToolCallAt !== null &&
      now - toolTracker.lastSuccessfulToolCallAt <= TOOL_ACTIVE_WINDOW_MS) ||
    activeRemoteSessions.some((s) => s.toolCallCount > 0 && now - s.lastActivityAt <= TOOL_ACTIVE_WINDOW_MS);

  if (activeRemoteSessions.length > 0 && hasRecentVerifiedToolResponse) {
    const initializedCount = activeRemoteSessions.filter((s) => s.initialized).length;
    const totalToolCalls = activeRemoteSessions.reduce((acc, s) => acc + s.toolCallCount, 0);
    return {
      state: "connected",
      healthy: true,
      reason: `ChatGPT/MCP conectado y verificado (${activeRemoteSessions.length} sesión activa, ${totalToolCalls} llamadas de herramientas).`,
      lastCheckedAt: now,
      details: {
        activeRemoteSessions: activeRemoteSessions.length,
        initializedSessions: initializedCount,
        expiredOrIdleSessions,
        totalSessionToolCalls: totalToolCalls,
        lastSuccessfulToolCallAt: toolTracker.lastSuccessfulToolCallAt,
        lastToolDurationMs: toolTracker.lastToolDurationMs,
        consecutiveFailures: toolTracker.consecutiveFailures,
        toolResponsivenessVerified: true,
      },
    };
  }

  if (hasRecentTokenIssued || activeRemoteSessions.length > 0) {
    return {
      state: "authorizing",
      healthy: false,
      reason:
        "Existe una sesión o token OAuth reciente, pero todavía no se ha verificado respuesta real de herramientas MCP (evitando falso positivo).",
      lastCheckedAt: now,
      details: {
        activeRemoteSessions: activeRemoteSessions.length,
        expiredOrIdleSessions,
        lastTokenIssuedAt: oauthSignals.lastTokenIssuedAt,
        lastSuccessfulToolCallAt: toolTracker.lastSuccessfulToolCallAt,
        toolResponsivenessVerified: false,
      },
    };
  }

  if (expiredOrIdleSessions > 0) {
    return {
      state: "disconnected",
      healthy: false,
      reason: `Sesión MCP expirada o inactiva (${expiredOrIdleSessions} sesión(es) sin actividad reciente). Se requiere reconexión.`,
      lastCheckedAt: now,
      details: {
        activeRemoteSessions: 0,
        expiredOrIdleSessions,
        lastSuccessfulToolCallAt: toolTracker.lastSuccessfulToolCallAt,
        toolResponsivenessVerified: false,
      },
    };
  }

  return {
    state: "disconnected",
    healthy: false,
    reason: "No hay sesiones activas de ChatGPT/MCP conectadas.",
    lastCheckedAt: now,
    details: {
      activeRemoteSessions: 0,
      expiredOrIdleSessions: 0,
      lastSuccessfulToolCallAt: toolTracker.lastSuccessfulToolCallAt,
      toolResponsivenessVerified: false,
    },
  };
}

export function evaluateGameBridgeDetector(now = Date.now()): ComponentDetectorSnapshot {
  const status = getBridgeStatus();
  const telemetry = getBridgeTelemetry();
  const connected = hasActiveBridgeClient() && status.connected;

  if (!connected) {
    return {
      state: "disconnected",
      healthy: false,
      reason: "Ningún cliente de INFDEV está conectado actualmente al Game Bridge SSE.",
      lastCheckedAt: now,
      details: {
        sseStatus: status.sseStatus,
        clientId: null,
        worldLoaded: false,
        pendingCommands: status.pendingCount,
        commandsTimedOut: telemetry.commandsTimedOut,
      },
    };
  }

  if (status.clientVisibility === "background_suspended") {
    return {
      state: "error",
      healthy: false,
      reason: "INFDEV está suspendido en segundo plano por el sistema operativo; los comandos pueden quedar en estado UNKNOWN.",
      lastCheckedAt: now,
      details: {
        sseStatus: status.sseStatus,
        clientId: status.clientId,
        clientVisibility: status.clientVisibility,
        worldLoaded: status.worldLoaded,
        pendingCommands: status.pendingCount,
        lastAckAt: status.lastAckAt,
      },
    };
  }

  const recentCommands = telemetry.recentCommands || [];
  const lastThree = recentCommands.slice(0, 3);
  const allRecentUnknownOrFailed =
    lastThree.length >= 3 &&
    lastThree.every((c) => c.state === "UNKNOWN" || c.state === "FAILED");

  if (allRecentUnknownOrFailed) {
    return {
      state: "error",
      healthy: false,
      reason: "El cliente Game Bridge está conectado por SSE, pero los últimos 3 comandos fallaron o quedaron en UNKNOWN (posible bloqueo).",
      lastCheckedAt: now,
      details: {
        sseStatus: status.sseStatus,
        clientId: status.clientId,
        clientVisibility: status.clientVisibility,
        worldLoaded: status.worldLoaded,
        recentStates: lastThree.map((c) => ({ action: c.action, state: c.state, errorCode: c.errorCode })),
        pendingCommands: status.pendingCount,
      },
    };
  }

  const ackVerified = status.lastAckAt !== null || status.lastSuccessfulCommandAt !== null;
  return {
    state: "connected",
    healthy: true,
    reason: status.worldLoaded
      ? `Game Bridge conectado y activo en el mundo "${status.world?.worldName || status.world?.worldId}"${ackVerified ? " (ACK verificado)" : " (esperando primer comando)"}.`
      : `Game Bridge conectado en el menú principal${ackVerified ? " (ACK verificado)" : ""}.`,
    lastCheckedAt: now,
    details: {
      sseStatus: status.sseStatus,
      clientId: status.clientId,
      clientVisibility: status.clientVisibility,
      worldLoaded: status.worldLoaded,
      isPlaying: status.isPlaying,
      worldId: status.worldId,
      ackVerified,
      lastAckAt: status.lastAckAt,
      lastSuccessfulCommandAt: status.lastSuccessfulCommandAt,
      averageAckLatencyMs: telemetry.averageAckLatencyMs,
      averageLatencyMs: telemetry.averageLatencyMs,
      pendingCommands: status.pendingCount,
      commandsTimedOut: telemetry.commandsTimedOut,
    },
  };
}

export function getUnifiedConnectionDetectorReport(now = Date.now()): UnifiedConnectionDetectorReport {
  const oauthCfg = resolveMcpOAuthConfig();
  const oauthStatus = getSelfOAuthRuntimeStatus();
  const chatgpt = evaluateChatGptDetector(now);
  const gameBridge = evaluateGameBridgeDetector(now);

  let oauthState: ConnectionDetectorState = "disconnected";
  if (oauthCfg.mode === "invalid" || oauthCfg.mode === "unconfigured") {
    oauthState = "error";
  } else if (chatgpt.state === "authorizing") {
    oauthState = "authorizing";
  } else if (oauthCfg.oauthConfigured) {
    oauthState = chatgpt.state === "error" && String(chatgpt.details.lastAuthError || "") ? "error" : "connected";
  }

  let overallState: ConnectionDetectorState = "disconnected";
  if (chatgpt.state === "error" || gameBridge.state === "error" || oauthState === "error") {
    overallState = "error";
  } else if (chatgpt.state === "connected" && gameBridge.state === "connected") {
    overallState = "connected";
  } else if (chatgpt.state === "authorizing") {
    overallState = "authorizing";
  } else if (chatgpt.state === "connected" || gameBridge.state === "connected") {
    overallState = "connected";
  }

  const recommendedActions: string[] = [];
  if (oauthState === "error") {
    recommendedActions.push("Verifica MCP_OAUTH_PROVIDER=self, MCP_AUTH_TOKEN y MCP_OAUTH_SECRET sin exponer sus valores.");
  }
  if (!oauthStatus.persistentSecretConfigured && oauthCfg.selfOAuthEnabled) {
    recommendedActions.push("Configura MCP_OAUTH_SECRET persistente para evitar pérdida de sesiones/DCR al reiniciar.");
  }
  if (chatgpt.state === "disconnected") {
    recommendedActions.push("Reconecta el conector MCP desde ChatGPT y ejecuta mcp_health_check para verificar respuesta real.");
  }
  if (chatgpt.state === "authorizing") {
    recommendedActions.push("Completa la autorización OAuth SELF y ejecuta una herramienta de lectura (p. ej. mcp_health_check) para confirmar conectividad.");
  }
  if (chatgpt.state === "error" && toolTracker.consecutiveFailures >= CONSECUTIVE_FAILURE_ERROR_THRESHOLD) {
    recommendedActions.push("Ejecuta recuperación de estado (diagnose_game_bridge con attemptRecovery=true) y valida los últimos errores de herramientas.");
  }
  if (gameBridge.state === "disconnected") {
    recommendedActions.push("Abre INFDEV MOBILE, verifica emparejamiento del Game Bridge y entra a un mundo activo.");
  }
  if (gameBridge.state === "error") {
    recommendedActions.push("Trae INFDEV MOBILE a primer plano o revisa comandos pendientes/UNKNOWN en diagnose_game_bridge.");
  }

  return {
    overallState,
    chatgpt,
    gameBridge,
    oauth: {
      mode: oauthCfg.mode,
      oauthConfigured: oauthCfg.oauthConfigured,
      selfOAuthEnabled: oauthCfg.selfOAuthEnabled,
      persistentSecretConfigured: oauthStatus.persistentSecretConfigured,
      state: oauthState,
    },
    recoveryAvailable: true,
    recommendedActions,
    checkedAt: now,
  };
}

export function recoverConnectionDetectorState(): {
  prunedSessions: number;
  prunedOAuthArtifacts: number;
  clearedToolErrorStreak: boolean;
  report: UnifiedConnectionDetectorReport;
} {
  const prunedSessions = mcpSessions.pruneIdleSessions();
  const prunedOAuthArtifacts = pruneExpiredOAuthArtifacts();
  const clearedToolErrorStreak = toolTracker.consecutiveFailures > 0 || toolTracker.lastProbeOk === false;
  toolTracker.consecutiveFailures = 0;
  toolTracker.lastToolError = null;
  if (toolTracker.lastProbeOk === false) {
    toolTracker.lastProbeOk = null;
  }
  return {
    prunedSessions,
    prunedOAuthArtifacts,
    clearedToolErrorStreak,
    report: getUnifiedConnectionDetectorReport(),
  };
}
