import { auth } from "./firebaseService";

// Strictly in-memory session state (never persisted in localStorage/sessionStorage or bundled secrets)
let cachedSessionToken: string | null = null;
let cachedSessionExpiresAt = 0;
let inflightSessionPromise: Promise<string | null> | null = null;
let runtimePairingCode = "";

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

export function getRuntimePairingCode(): string {
  return runtimePairingCode;
}

export function setRuntimePairingCode(code: string): void {
  runtimePairingCode = String(code || "").trim().slice(0, 128);
}

export interface SessionDiagnostics {
  hasToken: boolean;
  expiresAt: number;
  remainingSec: number;
  pairingCodeConfigured: boolean;
  runtimePairingCode: string;
}

export function getSessionDiagnostics(): SessionDiagnostics {
  const now = Date.now();
  const remainingSec = cachedSessionExpiresAt > now ? Math.floor((cachedSessionExpiresAt - now) / 1000) : 0;
  return {
    hasToken: Boolean(cachedSessionToken && remainingSec > 0),
    expiresAt: cachedSessionExpiresAt,
    remainingSec,
    pairingCodeConfigured: Boolean(runtimePairingCode),
    runtimePairingCode,
  };
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      const remaining = cachedSessionExpiresAt - Date.now();
      if (remaining > 0 && remaining < 15 * 60 * 1000) {
        void ensureGameSessionToken(true);
      }
    }
  });
}

export async function getFirebaseIdTokenSafe(): Promise<string | null> {
  try {
    const user = auth?.currentUser;
    if (!user) return null;
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function ensureGameSessionToken(forceRefresh = false): Promise<string | null> {
  if (typeof window === "undefined") return null;

  const now = Date.now();
  if (!forceRefresh && cachedSessionToken && now < cachedSessionExpiresAt - 60_000) {
    return cachedSessionToken;
  }

  if (inflightSessionPromise && !forceRefresh) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = (async () => {
    try {
      const res = await fetch("/api/game-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

export async function authorizedFetch(
  input: string,
  init: RequestInit = {}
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

  const token = await ensureGameSessionToken(false);
  let res = await fetch(input, {
    ...init,
    headers: await buildHeaders(token),
  });

  if (res.status === 401) {
    const refreshed = await ensureGameSessionToken(true);
    if (refreshed) {
      res = await fetch(input, {
        ...init,
        headers: await buildHeaders(refreshed),
      });
    }
  }

  return res;
}
