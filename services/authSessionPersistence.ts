export const AUTH_SESSION_META_KEY = "infdev_auth_session_meta_v1";

/**
 * Non-sensitive metadata snapshot used ONLY to restore UI continuity smoothly
 * across app restarts, offline cold boots, and in-place APK updates.
 * NEVER stores passwords, access tokens, refresh tokens, or raw ID tokens.
 */
export interface AuthSessionMetadata {
  uid: string;
  displayName: string;
  emailMasked: string;
  providerId: string;
  lastAuthenticatedAt: number;
  lastTokenRefreshAt: number;
  appVersionCode?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface MinimalAuthUser {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  providerData?: Array<{ providerId?: string | null }>;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export type AuthTokenErrorKind = "transient_offline" | "terminal_expired" | "unknown";

export interface SafeTokenRefreshResult {
  status:
    | "refreshed"
    | "cached_offline"
    | "skipped_fresh"
    | "no_user"
    | "session_expired"
    | "transient_error";
  token: string | null;
  shouldPromptReauth: boolean;
  shouldClearSession: boolean;
  errorCode?: string;
  lastTokenRefreshAt?: number;
}

const DEFAULT_PROACTIVE_REFRESH_INTERVAL_MS = 45 * 60 * 1000; // 45 min (< 60 min Firebase ID token TTL)

export function maskEmailForSessionMeta(email: string | null | undefined): string {
  if (!email || typeof email !== "string") return "";
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (!domain) return "";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function buildAuthSessionMetaFromUser(
  user: MinimalAuthUser,
  options?: { now?: number; appVersionCode?: number; previousRefreshAt?: number }
): AuthSessionMetadata {
  const now = options?.now ?? Date.now();
  const primaryProvider =
    user.providerData?.find((p) => p?.providerId)?.providerId || "firebase";
  const displayName =
    user.displayName?.trim() ||
    (user.email ? user.email.split("@")[0] : "") ||
    "Jugador";

  return {
    uid: user.uid,
    displayName,
    emailMasked: maskEmailForSessionMeta(user.email),
    providerId: primaryProvider,
    lastAuthenticatedAt: now,
    lastTokenRefreshAt: options?.previousRefreshAt ?? now,
    ...(typeof options?.appVersionCode === "number"
      ? { appVersionCode: options.appVersionCode }
      : {}),
  };
}

export function sanitizeAuthSessionMeta(raw: unknown): AuthSessionMetadata | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const uid = typeof obj.uid === "string" ? obj.uid.trim() : "";
  if (!uid) return null;

  // Strictly drop any unexpected secret/token fields if ever injected
  const meta: AuthSessionMetadata = {
    uid,
    displayName: typeof obj.displayName === "string" && obj.displayName.trim() ? obj.displayName.trim() : "Jugador",
    emailMasked: typeof obj.emailMasked === "string" ? obj.emailMasked.trim() : "",
    providerId: typeof obj.providerId === "string" && obj.providerId.trim() ? obj.providerId.trim() : "firebase",
    lastAuthenticatedAt: Number.isFinite(Number(obj.lastAuthenticatedAt)) ? Number(obj.lastAuthenticatedAt) : 0,
    lastTokenRefreshAt: Number.isFinite(Number(obj.lastTokenRefreshAt)) ? Number(obj.lastTokenRefreshAt) : 0,
    ...(typeof obj.appVersionCode === "number" && Number.isFinite(obj.appVersionCode)
      ? { appVersionCode: obj.appVersionCode }
      : {}),
  };
  return meta;
}

export function saveAuthSessionMeta(
  meta: AuthSessionMetadata,
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) return false;
  const clean = sanitizeAuthSessionMeta(meta);
  if (!clean) return false;
  try {
    storage.setItem(AUTH_SESSION_META_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function loadAuthSessionMeta(
  storage: StorageLike | null = getDefaultStorage()
): AuthSessionMetadata | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTH_SESSION_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return sanitizeAuthSessionMeta(parsed);
  } catch {
    return null;
  }
}

export function clearAuthSessionMeta(
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTH_SESSION_META_KEY);
  } catch {}
}

export function classifyAuthTokenError(error: unknown): {
  kind: AuthTokenErrorKind;
  code: string;
} {
  const anyErr = error as { code?: unknown; message?: unknown } | null;
  const code = String(anyErr?.code || "").toLowerCase();
  const msg = (error instanceof Error ? error.message : String(anyErr?.message || "")).toLowerCase();

  if (
    code === "auth/user-token-expired" ||
    code === "auth/invalid-user-token" ||
    code === "auth/user-disabled" ||
    code === "auth/user-not-found" ||
    code === "auth/token-expired" ||
    code === "auth/requires-recent-login"
  ) {
    return { kind: "terminal_expired", code: code || "auth/user-token-expired" };
  }

  if (
    code === "auth/network-request-failed" ||
    code === "auth/timeout" ||
    code === "auth/internal-error" ||
    code === "unavailable" ||
    msg.includes("network") ||
    msg.includes("offline") ||
    msg.includes("failed to fetch") ||
    msg.includes("timeout")
  ) {
    return { kind: "transient_offline", code: code || "auth/network-request-failed" };
  }

  return { kind: "unknown", code: code || "unknown" };
}

export function shouldRefreshTokenProactively(
  lastTokenRefreshAt: number,
  now: number = Date.now(),
  minIntervalMs: number = DEFAULT_PROACTIVE_REFRESH_INTERVAL_MS
): boolean {
  if (!Number.isFinite(lastTokenRefreshAt) || lastTokenRefreshAt <= 0) return true;
  return now - lastTokenRefreshAt >= minIntervalMs;
}

/**
 * Safely restores or refreshes a Firebase Auth ID token without ever signing out
 * a user due to temporary offline / network failures.
 * Only flags `shouldPromptReauth` on genuine terminal session invalidation.
 */
export async function refreshIdTokenSafely(options: {
  user: MinimalAuthUser | null;
  isOnline: boolean;
  forceRefresh?: boolean;
  now?: number;
  minIntervalMs?: number;
  storage?: StorageLike | null;
}): Promise<SafeTokenRefreshResult> {
  const { user, isOnline, forceRefresh = false } = options;
  const now = options.now ?? Date.now();
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();

  if (!user) {
    return {
      status: "no_user",
      token: null,
      shouldPromptReauth: false,
      shouldClearSession: false,
    };
  }

  const existingMeta = loadAuthSessionMeta(storage);
  const lastRefreshAt =
    existingMeta && existingMeta.uid === user.uid ? existingMeta.lastTokenRefreshAt : 0;

  if (!isOnline) {
    try {
      const cachedToken = await user.getIdToken(false);
      return {
        status: "cached_offline",
        token: cachedToken || null,
        shouldPromptReauth: false,
        shouldClearSession: false,
        lastTokenRefreshAt: lastRefreshAt,
      };
    } catch {
      // Offline boot or unreachable token server: NEVER sign out a valid local session!
      return {
        status: "cached_offline",
        token: null,
        shouldPromptReauth: false,
        shouldClearSession: false,
        lastTokenRefreshAt: lastRefreshAt,
      };
    }
  }

  const needsProactive =
    forceRefresh || shouldRefreshTokenProactively(lastRefreshAt, now, options.minIntervalMs);

  if (!needsProactive) {
    try {
      const cachedToken = await user.getIdToken(false);
      return {
        status: "skipped_fresh",
        token: cachedToken || null,
        shouldPromptReauth: false,
        shouldClearSession: false,
        lastTokenRefreshAt: lastRefreshAt,
      };
    } catch (err) {
      const classified = classifyAuthTokenError(err);
      if (classified.kind === "terminal_expired") {
        return {
          status: "session_expired",
          token: null,
          shouldPromptReauth: true,
          shouldClearSession: false,
          errorCode: classified.code,
        };
      }
      return {
        status: "transient_error",
        token: null,
        shouldPromptReauth: false,
        shouldClearSession: false,
        errorCode: classified.code,
      };
    }
  }

  try {
    const freshToken = await user.getIdToken(true);
    const updatedMeta = buildAuthSessionMetaFromUser(user, {
      now,
      previousRefreshAt: now,
      appVersionCode: existingMeta?.appVersionCode,
    });
    saveAuthSessionMeta(updatedMeta, storage);
    return {
      status: "refreshed",
      token: freshToken,
      shouldPromptReauth: false,
      shouldClearSession: false,
      lastTokenRefreshAt: now,
    };
  } catch (err) {
    const classified = classifyAuthTokenError(err);
    if (classified.kind === "terminal_expired") {
      // Do NOT wipe local worlds, preferences, or settings! Signal clean re-auth prompt.
      return {
        status: "session_expired",
        token: null,
        shouldPromptReauth: true,
        shouldClearSession: false,
        errorCode: classified.code,
      };
    }
    return {
      status: "transient_error",
      token: null,
      shouldPromptReauth: false,
      shouldClearSession: false,
      errorCode: classified.code,
    };
  }
}
