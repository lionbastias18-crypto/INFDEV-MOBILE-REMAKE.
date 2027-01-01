import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  checkForAppUpdate,
  checkSignatureCompatibility,
  classifyUpdateError,
  compareVersionCodes,
  isValidApkDownloadUrl,
  normalizeCertSha256,
  validateUpdateManifest,
} from "../services/appUpdaterService";
import {
  AUTH_SESSION_META_KEY,
  buildAuthSessionMetaFromUser,
  classifyAuthTokenError,
  clearAuthSessionMeta,
  loadAuthSessionMeta,
  maskEmailForSessionMeta,
  refreshIdTokenSafely,
  sanitizeAuthSessionMeta,
  saveAuthSessionMeta,
  shouldRefreshTokenProactively,
  StorageLike,
} from "../services/authSessionPersistence";
import { EXPECTED_ANDROID_PACKAGE } from "../services/appIntegrityService";
import { ensureMcpRegistryBootstrapped } from "../services/mcp/protocolServer";
import { mcpRegistry } from "../services/mcp/toolRegistry";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

const SAMPLE_CERT_A = "aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99";
const SAMPLE_CERT_A_HEX = SAMPLE_CERT_A.replace(/:/g, "").toLowerCase();
const SAMPLE_CERT_B_HEX = "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";

describe("1. APK In-Place Update Config, Signing & Manifest Contracts", () => {
  it("preserves applicationId, production signing config, monotonic versionCode, and official installer permissions", () => {
    const versionJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "version.json"), "utf8"));
    const buildGradle = fs.readFileSync(path.join(REPO_ROOT, "android/app/build.gradle"), "utf8");
    const manifest = fs.readFileSync(path.join(REPO_ROOT, "android/app/src/main/AndroidManifest.xml"), "utf8");
    const filePaths = fs.readFileSync(path.join(REPO_ROOT, "android/app/src/main/res/xml/file_paths.xml"), "utf8");
    const updaterPlugin = fs.readFileSync(
      path.join(REPO_ROOT, "android/app/src/main/java/com/infdev/voxelengine/InfdevAppUpdaterPlugin.java"),
      "utf8"
    );
    const mainActivity = fs.readFileSync(
      path.join(REPO_ROOT, "android/app/src/main/java/com/infdev/voxelengine/MainActivity.java"),
      "utf8"
    );
    const ciWorkflow = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/android-apk.yml"), "utf8");
    const manualWorkflow = fs.readFileSync(path.join(REPO_ROOT, "android-build.yml"), "utf8");

    // 1. Single-source version.json > 100
    assert.equal(versionJson.appId, EXPECTED_ANDROID_PACKAGE);
    assert.equal(typeof versionJson.versionCode, "number");
    assert.ok(versionJson.versionCode > 100);
    assert.ok(typeof versionJson.versionName === "string" && versionJson.versionName.length > 0);

    // 2. Gradle keeps exact package ID, reads version.json fallback, preserves release signing
    assert.ok(buildGradle.includes(`applicationId "${EXPECTED_ANDROID_PACKAGE}"`));
    assert.ok(buildGradle.includes(`namespace = "${EXPECTED_ANDROID_PACKAGE}"`));
    assert.ok(buildGradle.includes("version.json"));
    assert.ok(buildGradle.includes("Math.max(envVersionCode.toInteger(), fallbackVersionCode)"));
    assert.ok(buildGradle.includes("signingConfigs.releaseEnv"));
    assert.ok(buildGradle.includes("ANDROID_KEYSTORE_PATH"));
    assert.ok(buildGradle.includes("REQUIRE_RELEASE_SIGNING"));

    // 3. Manifest & FileProvider allow official user-authorized APK install without invasive permissions
    assert.ok(manifest.includes('android:allowBackup="true"'));
    assert.ok(manifest.includes("android.permission.REQUEST_INSTALL_PACKAGES"));
    assert.ok(manifest.includes("androidx.core.content.FileProvider"));
    assert.ok(!manifest.includes("SYSTEM_ALERT_WINDOW"));
    assert.ok(filePaths.includes('path="apk_updates/"'));

    // 4. Native updater enforces package, versionCode, signing cert compatibility, HTTPS, and official ACTION_VIEW installer
    assert.ok(updaterPlugin.includes("getPackageArchiveInfo"));
    assert.ok(updaterPlugin.includes("SIGNATURE_MISMATCH"));
    assert.ok(updaterPlugin.includes("DOWNGRADE_NOT_ALLOWED"));
    assert.ok(updaterPlugin.includes("PACKAGE_MISMATCH"));
    assert.ok(updaterPlugin.includes("canRequestPackageInstalls"));
    assert.ok(updaterPlugin.includes("ACTION_MANAGE_UNKNOWN_APP_SOURCES"));
    assert.ok(updaterPlugin.includes("Intent.ACTION_VIEW"));
    assert.ok(updaterPlugin.includes("FileProvider.getUriForFile"));
    assert.ok(updaterPlugin.includes("isPathInsideDir"));
    assert.ok(!updaterPlugin.includes("ACTION_DELETE"));
    assert.ok(!updaterPlugin.includes("ACTION_UNINSTALL_PACKAGE"));

    // 5. MainActivity registers updater plugin & hardens WebView cookie persistence
    assert.ok(mainActivity.includes("registerPlugin(InfdevAppUpdaterPlugin.class)"));
    assert.ok(mainActivity.includes("setDomStorageEnabled(true)"));
    assert.ok(mainActivity.includes("setDatabaseEnabled(true)"));
    assert.ok(mainActivity.includes("setAcceptThirdPartyCookies"));
    assert.ok(mainActivity.includes("flushCookiesSafely()"));
    assert.ok(mainActivity.includes("activeAuthDialog != null && activeAuthDialog.isShowing()"));

    // 6. Both CI workflows enforce monotonic ANDROID_VERSION_CODE >= version.json
    assert.ok(ciWorkflow.includes("BASE_CODE=$(node -p"));
    assert.ok(manualWorkflow.includes("BASE_CODE=$(node -p"));
  });
});

describe("2. APK Version Comparison, Signature Compatibility & Update Check Flow", () => {
  it("compares versionCode accurately and validates HTTPS URLs & manifests", () => {
    assert.equal(compareVersionCodes(113, 114), 1);
    assert.equal(compareVersionCodes(113, 113), 0);
    assert.equal(compareVersionCodes(115, 113), -1);
    assert.equal(compareVersionCodes(100, 113), 1);

    assert.equal(isValidApkDownloadUrl("https://cdn.example.com/app-release.apk"), true);
    assert.equal(isValidApkDownloadUrl("http://localhost:3000/app-debug.apk"), true);
    assert.equal(isValidApkDownloadUrl("http://evil.example.com/app.apk"), false);
    assert.equal(isValidApkDownloadUrl("javascript:alert(1)"), false);
    assert.equal(isValidApkDownloadUrl("file:///sdcard/app.apk"), false);

    assert.equal(normalizeCertSha256(SAMPLE_CERT_A), SAMPLE_CERT_A_HEX);
    assert.equal(normalizeCertSha256("not-a-sha256"), null);

    const compatMatch = checkSignatureCompatibility(SAMPLE_CERT_A, SAMPLE_CERT_A_HEX);
    assert.equal(compatMatch.compatible, true);
    assert.equal(compatMatch.reason, "matched");

    const compatMismatch = checkSignatureCompatibility(SAMPLE_CERT_A, SAMPLE_CERT_B_HEX);
    assert.equal(compatMismatch.compatible, false);
    assert.equal(compatMismatch.reason, "signature_mismatch");

    const manifest = validateUpdateManifest({
      available: true,
      packageName: EXPECTED_ANDROID_PACKAGE,
      latestVersionCode: 120,
      latestVersionName: "1.0.120",
      apkUrl: "http://insecure.example.com/update.apk",
      expectedCertSha256: SAMPLE_CERT_A,
    });
    assert.ok(manifest);
    assert.equal(manifest.apkUrl, null); // insecure HTTP URL stripped
    assert.equal(manifest.expectedCertSha256, SAMPLE_CERT_A_HEX);
  });

  it("handles update-available, up-to-date, signature mismatch, permission-required, and network errors cleanly", async () => {
    const installedAndroid = {
      platform: "android" as const,
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionCode: 113,
      versionName: "1.0.113",
      signingCertSha256: SAMPLE_CERT_A_HEX,
      canRequestPackageInstalls: false,
    };

    // Compatible higher versionCode requiring Android user authorization
    const availRes = await checkForAppUpdate({
      installedOverride: installedAndroid,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            available: true,
            packageName: EXPECTED_ANDROID_PACKAGE,
            latestVersionCode: 114,
            latestVersionName: "1.0.114",
            apkUrl: "https://infdev-mobile-voxel-mcp-5pii.onrender.com/releases/1.0.114.apk",
            expectedCertSha256: SAMPLE_CERT_A_HEX,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    });
    assert.equal(availRes.status, "update_available");
    assert.equal(availRes.requiresInstallPermission, true);

    // Same or older versionCode is reported up-to-date
    const upToDateRes = await checkForAppUpdate({
      installedOverride: { ...installedAndroid, versionCode: 115 },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            available: true,
            packageName: EXPECTED_ANDROID_PACKAGE,
            latestVersionCode: 114,
            latestVersionName: "1.0.114",
            apkUrl: "https://infdev-mobile-voxel-mcp-5pii.onrender.com/releases/1.0.114.apk",
            expectedCertSha256: SAMPLE_CERT_A_HEX,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    });
    assert.equal(upToDateRes.status, "up_to_date");

    // Signature mismatch is blocked clearly without requesting uninstall
    const mismatchRes = await checkForAppUpdate({
      installedOverride: installedAndroid,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            available: true,
            packageName: EXPECTED_ANDROID_PACKAGE,
            latestVersionCode: 120,
            latestVersionName: "1.0.120",
            apkUrl: "https://infdev-mobile-voxel-mcp-5pii.onrender.com/releases/1.0.120.apk",
            expectedCertSha256: SAMPLE_CERT_B_HEX,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    });
    assert.equal(mismatchRes.status, "signature_mismatch");
    assert.equal(mismatchRes.errorCode, "SIGNATURE_MISMATCH");
    assert.equal(mismatchRes.messageEs.toLowerCase().includes("desinstala"), false);

    // Wrong package name rejected
    const wrongPkgRes = await checkForAppUpdate({
      installedOverride: installedAndroid,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            available: true,
            packageName: "com.other.clone",
            latestVersionCode: 999,
            latestVersionName: "9.9.9",
            apkUrl: "https://evil.example.com/clone.apk",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    });
    assert.equal(wrongPkgRes.status, "error");
    assert.equal(wrongPkgRes.errorCode, "PACKAGE_MISMATCH");

    // Network outage handled gracefully
    const offlineRes = await checkForAppUpdate({
      installedOverride: installedAndroid,
      fetchImpl: async () => {
        throw new Error("ECONNRESET");
      },
    });
    assert.equal(offlineRes.status, "error");
    assert.equal(offlineRes.errorCode, "NETWORK_ERROR");

    // Error classifications
    assert.equal(classifyUpdateError("PERMISSION_REQUIRED").requiresPermissionSettings, true);
    assert.equal(classifyUpdateError("SIGNATURE_MISMATCH").requiresPermissionSettings, false);
    assert.equal(classifyUpdateError("CHECKSUM_MISMATCH").code, "CHECKSUM_MISMATCH");
  });
});

describe("3. Google / Firebase Persistent Session, Token Refresh & Offline Resilience", () => {
  it("persists non-sensitive metadata across app close/reopen & device restart without storing passwords or tokens", () => {
    const storage = new MemoryStorage();
    assert.equal(maskEmailForSessionMeta("player.alpha@gmail.com"), "pl***@gmail.com");

    const meta = buildAuthSessionMetaFromUser(
      {
        uid: "uid-google-123",
        displayName: "Player One",
        email: "player.alpha@gmail.com",
        providerData: [{ providerId: "google.com" }],
        getIdToken: async () => "fake-jwt",
      },
      { now: 1_000_000, appVersionCode: 113 }
    );
    assert.equal(saveAuthSessionMeta(meta, storage), true);

    // Ensure injected secret fields are stripped on sanitize
    const sanitized = sanitizeAuthSessionMeta({
      ...meta,
      password: "secret-password",
      idToken: "raw-id-token",
      refreshToken: "raw-refresh-token",
    });
    assert.ok(sanitized);
    assert.equal("password" in sanitized, false);
    assert.equal("idToken" in sanitized, false);
    assert.equal("refreshToken" in sanitized, false);

    // Simulate app close/reopen and device restart by loading from storage cleanly
    const restored = loadAuthSessionMeta(storage);
    assert.ok(restored);
    assert.equal(restored.uid, "uid-google-123");
    assert.equal(restored.providerId, "google.com");
    assert.equal(restored.emailMasked, "pl***@gmail.com");
    assert.equal(restored.appVersionCode, 113);

    const rawStored = storage.getItem(AUTH_SESSION_META_KEY) || "";
    assert.equal(rawStored.includes("player.alpha@gmail.com"), false);
    assert.equal(rawStored.includes("raw-id-token"), false);

    // Clearing auth meta on explicit logout does NOT touch unrelated world keys
    storage.setItem("infdev_worlds_v1", '[{"id":"w1"}]');
    clearAuthSessionMeta(storage);
    assert.equal(loadAuthSessionMeta(storage), null);
    assert.equal(storage.getItem("infdev_worlds_v1"), '[{"id":"w1"}]');
  });

  it("handles proactive token refresh, offline survival, transient errors, and terminal expiration recovery", async () => {
    const storage = new MemoryStorage();
    let refreshCount = 0;

    const healthyUser = {
      uid: "uid-persist-1",
      displayName: "Hero",
      email: "hero@example.com",
      providerData: [{ providerId: "google.com" }],
      getIdToken: async (force?: boolean) => {
        if (force) refreshCount++;
        return force ? `fresh-token-${refreshCount}` : "cached-token";
      },
    };

    // 1. First boot refreshes & saves timestamp
    const first = await refreshIdTokenSafely({
      user: healthyUser,
      isOnline: true,
      now: 100_000,
      storage,
    });
    assert.equal(first.status, "refreshed");
    assert.equal(first.token, "fresh-token-1");
    assert.equal(first.shouldPromptReauth, false);
    assert.equal(first.shouldClearSession, false);

    // 2. Reopen 10 minutes later skips forced refresh
    assert.equal(shouldRefreshTokenProactively(100_000, 100_000 + 10 * 60_000), false);
    const warm = await refreshIdTokenSafely({
      user: healthyUser,
      isOnline: true,
      now: 100_000 + 10 * 60_000,
      storage,
    });
    assert.equal(warm.status, "skipped_fresh");
    assert.equal(warm.token, "cached-token");
    assert.equal(refreshCount, 1);

    // 3. Temporary offline boot keeps session alive even if getIdToken throws!
    const offlineUser = {
      ...healthyUser,
      getIdToken: async () => {
        throw Object.assign(new Error("network down"), { code: "auth/network-request-failed" });
      },
    };
    const offline = await refreshIdTokenSafely({
      user: offlineUser,
      isOnline: false,
      now: 100_000 + 60 * 60_000,
      storage,
    });
    assert.equal(offline.status, "cached_offline");
    assert.equal(offline.shouldPromptReauth, false);
    assert.equal(offline.shouldClearSession, false);

    // 4. Online transient network glitch still does NOT sign out user
    assert.equal(classifyAuthTokenError({ code: "auth/network-request-failed" }).kind, "transient_offline");
    assert.equal(classifyAuthTokenError({ code: "auth/timeout" }).kind, "transient_offline");
    const transient = await refreshIdTokenSafely({
      user: offlineUser,
      isOnline: true,
      forceRefresh: true,
      now: 100_000 + 65 * 60_000,
      storage,
    });
    assert.equal(transient.status, "transient_error");
    assert.equal(transient.shouldPromptReauth, false);
    assert.equal(transient.shouldClearSession, false);

    // 5. Genuine expired token prompts clean re-auth WITHOUT wiping local data
    assert.equal(classifyAuthTokenError({ code: "auth/user-token-expired" }).kind, "terminal_expired");
    const expiredUser = {
      ...healthyUser,
      getIdToken: async () => {
        throw Object.assign(new Error("expired"), { code: "auth/user-token-expired" });
      },
    };
    const expired = await refreshIdTokenSafely({
      user: expiredUser,
      isOnline: true,
      forceRefresh: true,
      now: 100_000 + 120 * 60_000,
      storage,
    });
    assert.equal(expired.status, "session_expired");
    assert.equal(expired.shouldPromptReauth, true);
    assert.equal(expired.shouldClearSession, false);

    // 6. Re-login after expired session succeeds cleanly and updates timestamp
    const recovered = await refreshIdTokenSafely({
      user: healthyUser,
      isOnline: true,
      forceRefresh: true,
      now: 100_000 + 125 * 60_000,
      storage,
    });
    assert.equal(recovered.status, "refreshed");
    assert.equal(recovered.token, "fresh-token-2");
    assert.equal(recovered.shouldPromptReauth, false);
  });
});

describe("4. Data Preservation & Existing MCP Regression Guard", () => {
  it("confirms zero destructive storage wipes and preserves all 118 MCP tools", () => {
    const storageEngine = fs.readFileSync(path.join(REPO_ROOT, "services/storageEngine.ts"), "utf8");
    const worldPersistence = fs.readFileSync(path.join(REPO_ROOT, "services/worldPersistence.ts"), "utf8");
    const firebaseService = fs.readFileSync(path.join(REPO_ROOT, "services/firebaseService.ts"), "utf8");

    assert.equal(storageEngine.includes("deleteDatabase"), false);
    assert.equal(worldPersistence.includes("localStorage.clear"), false);
    assert.equal(firebaseService.includes("localStorage.clear"), false);
    assert.equal(firebaseService.includes("indexedDB.deleteDatabase"), false);

    // Verify zero MCP tools removed or broken
    ensureMcpRegistryBootstrapped();
    assert.equal(mcpRegistry.listTools({ includeDeprecated: true }).length, 118);
  });
});
