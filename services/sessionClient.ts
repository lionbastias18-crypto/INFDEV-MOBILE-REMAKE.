export const DEFAULT_PRODUCTION_MCP_ORIGIN = "https://infdev-mobile-voxel-mcp-5pii.onrender.com";
const SERVER_ORIGIN_PREF_KEY = "infdev_mcp_server_origin_v1";

// Strictly in-memory session state (never persisted in localStorage/sessionStorage or bundled secrets)
let cachedSessionToken: string | null = null;
let cachedSessionExpiresAt = 0;
let inflightSessionPromise: Promise<string | null> | null = null;
let runtimePairingCode = "";
let testServerOriginOverride: string | null = null;

// Extract optional pairing code from URL (?pair= or #pair=) into memory and remove it from the address bar immediately
if (typeof window !== "undefined") {
  try {
    const url = new URL(window.location.href);
    let foundCode = url.searchParams.get("pair") || "";
    if (foundCode) {
      url.searchParams.delete("pair");
    }
    if (!foundCode && url.hash) {
      const hashBody = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
      const hashParams = new URLSearchParams(hashBody);
      const hp = hashParams.get("pair");
      if (hp) {
        foundCode = hp;
        hashParams.delete("pair");
        const nextHash = hashParams.toString();
        url.hash = nextHash ? `#${nextHash}` : "";
      }
    }
    if (foundCode.trim()) {
      runtimePairingCode = foundCode.trim().slice(0, 128);
      window.history.replaceState(null, "", url.toString());
    }
  } catch {}
}

export function normalizeServerOrigin(rawUrl: string): string | null {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalHost)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const cap = (window as any).Capacitor;
    if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
      return true;
    }
    if (window.location.protocol === "capacitor:" || window.location.protocol === "file:") {
      return true;
    }
    // Capacitor Android config uses hostname scenic-beaker-7nzsc.firebaseapp.com for local bundled assets
    if (
      window.location.hostname === "scenic-beaker-7nzsc.firebaseapp.com" &&
      cap !== undefined
    ) {
      return true;
    }
    return window.location.hostname === "scenic-beaker-7nzsc.firebaseapp.com";
  } catch {
    return false;
  }
}

export function setServerOriginOverrideForTests(origin: string | null): void {
  testServerOriginOverride = origin ? normalizeServerOrigin(origin) : null;
}

export function getSavedCustomServerOrigin(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage?.getItem(SERVER_ORIGIN_PREF_KEY) || "";
    return normalizeServerOrigin(raw);
  } catch {
    return null;
  }
}

export function setSavedCustomServerOrigin(rawUrl: string | null): string | null {
  if (typeof window === "undefined") return null;
  try {
    if (!rawUrl || !rawUrl.trim()) {
      window.localStorage?.removeItem(SERVER_ORIGIN_PREF_KEY);
      return null;
    }
    const normalized = normalizeServerOrigin(rawUrl);
    if (!normalized) return null;
    window.localStorage?.setItem(SERVER_ORIGIN_PREF_KEY, normalized);
    return normalized;
  } catch {
    return null;
  }
}

export function getServerBaseUrl(): string {
  if (testServerOriginOverride) {
    return testServerOriginOverride;
  }
  const custom = getSavedCustomServerOrigin();
  if (custom) {
    return custom;
  }
  try {
    const envUrl = normalizeServerOrigin((import.meta as any)?.env?.VITE_MCP_SERVER_URL || "");
    if (envUrl) return envUrl;
  } catch {}

  if (isNativeCapacitorRuntime()) {
    return DEFAULT_PRODUCTION_MCP_ORIGIN;
  }
  return "";
}

export function getDisplayMcpEndpointUrl(): string {
  const base = getServerBaseUrl();
  if (base) return `${base}/mcp`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/mcp`;
  }
  return `${DEFAULT_PRODUCTION_MCP_ORIGIN}/mcp`;
}

export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalizedPath = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  const base = getServerBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function getRuntimePairingCode(): string {
  return runtimePairingCode;
}

export function setRuntimePairingCode(code: string): void {
  runtimePairingCode = String(code || "").trim().slice(0, 128);
}

export function clearRuntimePairingCode(): void {
  runtimePairingCode = "";
}

export function resetClientSessionCache(): void {
  cachedSessionToken = null;
  cachedSessionExpiresAt = 0;
  inflightSessionPromise = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.removeItem("infdev_mcp_seen_cmds_v1");
    } catch {}
  }
}

export interface SessionDiagnostics {
  hasToken: boolean;
  expiresAt: number;
  remainingSec: number;
  pairingCodeConfigured: boolean;
  runtimePairingCode: string;
  serverOrigin: string;
  nativeCapacitor: boolean;
}

export function getSessionDiagnostics(): SessionDiagnostics {
  const now = Date.now();
  const remainingSec = cachedSessionExpiresAt > now ? Math.floor((cachedSessionExpiresAt - now) / 1000) : 0;
  return {
    hasToken: Boolean(cachedSessionToken && remainingSec > 0),
    expiresAt: cachedSessionExpiresAt,
    remainingSec,
    pairingCodeConfigured: Boolean(runtimePairingCode),
    runtimePairingCode: "",
    serverOrigin: getServerBaseUrl() || (typeof window !== "undefined" ? window.location.origin : DEFAULT_PRODUCTION_MCP_ORIGIN),
    nativeCapacitor: isNativeCapacitorRuntime(),
  };
}

if (typeof document !== "undefined") {
  const maybeRefreshSessionOnResume = () => {
    if (document.visibilityState === "hidden") return;
    const remaining = cachedSessionExpiresAt - Date.now();
    if (cachedSessionToken && remaining < 15 * 60 * 1000) {
      void ensureGameSessionToken(true);
    }
  };
  document.addEventListener("visibilitychange", maybeRefreshSessionOnResume);
  if (typeof window !== "undefined") {
    window.addEventListener("app-foreground", maybeRefreshSessionOnResume);
  }
}

export async function getFirebaseIdTokenSafe(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  try {
    const { ensureFreshFirebaseIdToken } = await import("./firebaseService");
    const result = await ensureFreshFirebaseIdToken({ forceRefresh: false });
    return result.token;
  } catch {
    return null;
  }
}

export async function ensureGameSessionToken(
  forceRefresh = false,
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (typeof window === "undefined" && !testServerOriginOverride) return null;

  const now = Date.now();
  if (!forceRefresh && cachedSessionToken && now < cachedSessionExpiresAt - 60_000) {
    return cachedSessionToken;
  }

  if (inflightSessionPromise && !forceRefresh) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = (async () => {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 12_000) : null;
    try {
      const res = await fetchImpl(resolveApiUrl("/api/game-session"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) {
        return null;
      }
      const data = await res.json().catch(() => null);
      if (data?.ok && typeof data?.token === "string") {
        cachedSessionToken = data.token;
        cachedSessionExpiresAt = typeof data.expiresAt === "number" ? data.expiresAt : Date.now() + 3_600_000;
        return cachedSessionToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

export async function authorizedFetch(
  input: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const buildHeaders = async (token: string | null) => {
    const headers = new Headers(init.headers || {});
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    const firebaseIdToken = await getFirebaseIdTokenSafe();
    if (firebaseIdToken) {
      headers.set("X-Firebase-Id-Token", firebaseIdToken);
    }
    return headers;
  };

  const targetUrl = resolveApiUrl(input);
  const token = await ensureGameSessionToken(false, fetchImpl);
  let res = await fetchImpl(targetUrl, {
    ...init,
    credentials: init.credentials ?? "include",
    headers: await buildHeaders(token),
  });

  if (res.status === 401) {
    const refreshed = await ensureGameSessionToken(true, fetchImpl);
    if (refreshed) {
      res = await fetchImpl(targetUrl, {
        ...init,
        credentials: init.credentials ?? "include",
        headers: await buildHeaders(refreshed),
      });
    }
  }

  return res;
}
