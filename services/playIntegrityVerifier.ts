import crypto from "node:crypto";
import {
  buildPlayProtectGuidance,
  classifyBuildIntegrity,
  EXPECTED_ANDROID_PACKAGE,
  NativeAppIntegritySnapshot,
  PlayIntegrityServerReport,
  VerifiedIntegrityReport,
} from "./appIntegrityService";

interface StoredNonceEntry {
  nonce: string;
  sessionKey: string;
  issuedAt: number;
  expiresAt: number;
}

export interface PlayIntegrityDecodePayload {
  tokenPayloadExternal?: {
    requestDetails?: {
      requestPackageName?: string;
      timestampMillis?: string;
      nonce?: string;
    };
    appIntegrity?: {
      appRecognitionVerdict?: string;
      packageName?: string;
      certificateSha256Digest?: string[];
      versionCode?: string;
    };
    deviceIntegrity?: {
      deviceRecognitionVerdict?: string[];
    };
    accountDetails?: {
      appLicensingVerdict?: string;
    };
  };
}

export class PlayIntegrityVerifierService {
  private readonly nonces = new Map<string, StoredNonceEntry>();
  private readonly ttlMs: number;
  private readonly maxNonces: number;

  constructor(ttlMs = 5 * 60 * 1000, maxNonces = 500) {
    this.ttlMs = ttlMs;
    this.maxNonces = maxNonces;
  }

  issueNonce(sessionKey: string, now = Date.now()): { nonce: string; expiresAt: number } {
    this.pruneExpired(now);
    const nonce = crypto.randomBytes(24).toString("base64url");
    const expiresAt = now + this.ttlMs;
    this.nonces.set(nonce, {
      nonce,
      sessionKey: String(sessionKey || "anonymous"),
      issuedAt: now,
      expiresAt,
    });
    return { nonce, expiresAt };
  }

  consumeNonce(nonce: string, sessionKey: string, now = Date.now()): boolean {
    this.pruneExpired(now);
    const normalized = String(nonce || "").trim();
    if (!normalized) return false;
    const entry = this.nonces.get(normalized);
    if (!entry) return false;
    this.nonces.delete(normalized);
    if (entry.expiresAt < now) return false;
    if (entry.sessionKey !== String(sessionKey || "anonymous")) return false;
    return true;
  }

  private pruneExpired(now: number): void {
    for (const [k, v] of this.nonces.entries()) {
      if (v.expiresAt < now) {
        this.nonces.delete(k);
      }
    }
    while (this.nonces.size >= this.maxNonces) {
      const oldestKey = this.nonces.keys().next().value;
      if (!oldestKey) break;
      this.nonces.delete(oldestKey);
    }
  }

  async verifyIntegritySnapshot(
    snapshot: NativeAppIntegritySnapshot,
    options?: {
      sessionKey?: string;
      expectedReleaseCertSha256?: string;
      googleAccessToken?: string;
      fetchImpl?: typeof fetch;
      now?: number;
    }
  ): Promise<VerifiedIntegrityReport> {
    const now = options?.now ?? Date.now();
    const baseReport = classifyBuildIntegrity(snapshot, options?.expectedReleaseCertSha256);
    const guidance = buildPlayProtectGuidance(snapshot, baseReport.classification);

    const hasNonce = typeof snapshot.playIntegrityNonce === "string" && snapshot.playIntegrityNonce.trim().length > 0;
    const nonceVerified = hasNonce
      ? this.consumeNonce(snapshot.playIntegrityNonce!, options?.sessionKey || "anonymous", now)
      : false;

    const token = typeof snapshot.playIntegrityToken === "string" ? snapshot.playIntegrityToken.trim() : "";
    const accessToken = (options?.googleAccessToken || "").trim();

    if (snapshot.platform === "web") {
      return {
        ...baseReport,
        serverVerified: true,
        playIntegrity: {
          status: "unavailable",
          googleApiVerified: false,
          nonceVerified,
          ...guidance,
        },
      };
    }

    if (!token || !accessToken) {
      const reasons = [...baseReport.reasons];
      if (!token) {
        reasons.push("Play Integrity token not present (expected on non-Play/debug builds)");
      } else if (!accessToken) {
        reasons.push("Server GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN not configured; external Google verification skipped");
      }
      const playIntegrity: PlayIntegrityServerReport = {
        status: "local_checks_only",
        googleApiVerified: false,
        nonceVerified,
        ...guidance,
      };
      return {
        ...baseReport,
        serverVerified: true,
        reasons,
        playIntegrity,
      };
    }

    if (hasNonce && !nonceVerified) {
      return {
        ...baseReport,
        classification: "unrecognized_or_tampered",
        labelEs: "Token / Nonce Inválido o Reutilizado",
        labelEn: "Invalid or Replayed Integrity Nonce",
        serverVerified: true,
        reasons: [...baseReport.reasons, "Play Integrity nonce expired, mismatched, or replayed"],
        playIntegrity: {
          status: "token_rejected",
          googleApiVerified: false,
          nonceVerified: false,
          ...guidance,
        },
      };
    }

    const doFetch = options?.fetchImpl ?? fetch;
    try {
      const apiUrl = `https://playintegrity.googleapis.com/v1/${encodeURIComponent(
        EXPECTED_ANDROID_PACKAGE
      )}:decodeIntegrityToken`;
      const resp = await doFetch(apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ integrity_token: token }),
      });

      if (!resp.ok) {
        return {
          ...baseReport,
          serverVerified: true,
          reasons: [...baseReport.reasons, `Google Play Integrity API returned HTTP ${resp.status}`],
          playIntegrity: {
            status: "token_rejected",
            googleApiVerified: false,
            nonceVerified,
            ...guidance,
          },
        };
      }

      const decoded = (await resp.json()) as PlayIntegrityDecodePayload;
      const ext = decoded?.tokenPayloadExternal;
      const pkg = ext?.requestDetails?.requestPackageName || ext?.appIntegrity?.packageName || "";
      const tokenNonce = ext?.requestDetails?.nonce || "";
      const appVerdict = ext?.appIntegrity?.appRecognitionVerdict || null;
      const deviceVerdicts = Array.isArray(ext?.deviceIntegrity?.deviceRecognitionVerdict)
        ? ext!.deviceIntegrity!.deviceRecognitionVerdict!
        : [];
      const licensingVerdict = ext?.accountDetails?.appLicensingVerdict || null;

      if (pkg !== EXPECTED_ANDROID_PACKAGE) {
        return {
          ...baseReport,
          classification: "unrecognized_or_tampered",
          labelEs: "Paquete Rechazado por Play Integrity",
          labelEn: "Package Rejected by Play Integrity",
          serverVerified: true,
          reasons: [...baseReport.reasons, `Play Integrity package mismatch: ${pkg || "missing"}`],
          playIntegrity: {
            status: "token_rejected",
            googleApiVerified: true,
            nonceVerified,
            appRecognitionVerdict: appVerdict,
            deviceRecognitionVerdict: deviceVerdicts,
            appLicensingVerdict: licensingVerdict,
            ...guidance,
          },
        };
      }

      if (hasNonce && tokenNonce !== snapshot.playIntegrityNonce) {
        return {
          ...baseReport,
          classification: "unrecognized_or_tampered",
          labelEs: "Nonce de Play Integrity No Coincide",
          labelEn: "Play Integrity Nonce Mismatch",
          serverVerified: true,
          reasons: [...baseReport.reasons, "Play Integrity decoded nonce mismatch"],
          playIntegrity: {
            status: "token_rejected",
            googleApiVerified: true,
            nonceVerified: false,
            appRecognitionVerdict: appVerdict,
            deviceRecognitionVerdict: deviceVerdicts,
            appLicensingVerdict: licensingVerdict,
            ...guidance,
          },
        };
      }

      const isRecognizedApp = appVerdict === "PLAY_RECOGNIZED";
      const meetsDevice = deviceVerdicts.some(
        (v) =>
          v === "MEETS_DEVICE_INTEGRITY" ||
          v === "MEETS_STRONG_INTEGRITY" ||
          v === "MEETS_BASIC_INTEGRITY"
      );

      if (isRecognizedApp && meetsDevice && !snapshot.isDebuggable) {
        const officialGuidance = buildPlayProtectGuidance(snapshot, "official_play");
        return {
          ...baseReport,
          classification: "official_play",
          labelEs: "Oficial Verificado (Google Play Integrity)",
          labelEn: "Verified Official (Google Play Integrity)",
          serverVerified: true,
          reasons: [
            ...baseReport.reasons,
            `Google Play Integrity: ${appVerdict} (${deviceVerdicts.join(", ")})`,
          ],
          playIntegrity: {
            status: "google_api_verified",
            googleApiVerified: true,
            nonceVerified,
            appRecognitionVerdict: appVerdict,
            deviceRecognitionVerdict: deviceVerdicts,
            appLicensingVerdict: licensingVerdict,
            ...officialGuidance,
          },
        };
      }

      return {
        ...baseReport,
        classification: appVerdict === "UNRECOGNIZED_VERSION" ? "test_debug" : baseReport.classification,
        serverVerified: true,
        reasons: [
          ...baseReport.reasons,
          `Play Integrity verdict: app=${appVerdict || "unknown"}, device=${deviceVerdicts.join(",") || "none"}`,
        ],
        playIntegrity: {
          status: "google_api_verified",
          googleApiVerified: true,
          nonceVerified,
          appRecognitionVerdict: appVerdict,
          deviceRecognitionVerdict: deviceVerdicts,
          appLicensingVerdict: licensingVerdict,
          ...guidance,
        },
      };
    } catch (err: any) {
      return {
        ...baseReport,
        serverVerified: true,
        reasons: [
          ...baseReport.reasons,
          `Google Play Integrity lookup error: ${err?.message || "network error"}`,
        ],
        playIntegrity: {
          status: "local_checks_only",
          googleApiVerified: false,
          nonceVerified,
          ...guidance,
        },
      };
    }
  }
}

export const playIntegrityVerifier = new PlayIntegrityVerifierService();
