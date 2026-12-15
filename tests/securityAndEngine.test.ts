import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  classifyRamTierGb,
  computeThermalAdjustment,
  createInitialThermalState,
  evaluateHardwareCapabilities,
  resolveGraphicsProfileConfig,
} from "../services/deviceCapabilities";
import {
  MultiplayerAuthorityRegistry,
  createClientPacketTracker,
  validateBlockActionBounds,
} from "../services/multiplayerAuthority";
import {
  PaymentAuthorityStore,
  SERVER_PRODUCT_CATALOG,
  isValidCardExpiry,
  isValidLuhnDigits,
} from "../services/paymentAuthority";
import {
  AUTHORIZED_OWNER_EMAIL_SHA256,
  canAssignRole,
  isAssignableStaffOrModRole,
  isVerifiedOwnerEmailAsync,
  maskEmailForPublicDisplay,
  sha256HexClient,
} from "../services/ownerAuthority";
import {
  EXPECTED_ANDROID_PACKAGE,
  PLAY_STORE_INSTALLER_PACKAGE,
  classifyBuildIntegrity,
} from "../services/appIntegrityService";

describe("1. Hardware Auto-Detection, RAM Tiers & Thermal Governor", () => {
  it("classifies 4 GB, 6 GB, and 8+ GB RAM tiers and avoids fabricating mobile high specs", () => {
    assert.equal(classifyRamTierGb(4, true), 4);
    assert.equal(classifyRamTierGb(6, true), 6);
    assert.equal(classifyRamTierGb(8, true), 8);
    assert.equal(classifyRamTierGb(12, true), 8);

    const mobile4Gb = evaluateHardwareCapabilities({
      userAgent: "Mozilla/5.0 (Linux; Android 14; Vivo V29) AppleWebKit/537.36 Mobile",
      cores: 4,
      deviceMemoryGb: 4,
      gpuRenderer: "Mali-G57 MC2",
      webgl2: true,
      maxTextureSize: 4096,
      viewportWidth: 393,
      viewportHeight: 873,
      devicePixelRatio: 2.75,
    });
    assert.equal(mobile4Gb.ramTierGb, 4);
    assert.equal(mobile4Gb.tier, "low");
    assert.equal(mobile4Gb.recommendedProfile, "low");
    assert.equal(mobile4Gb.recommendedTargetFps, 30);

    const mobile6Gb = evaluateHardwareCapabilities({
      userAgent: "Mozilla/5.0 (Linux; Android 14) Mobile",
      cores: 8,
      deviceMemoryGb: 6,
      gpuRenderer: "Adreno (TM) 642L",
      webgl2: true,
      maxTextureSize: 4096,
    });
    assert.equal(mobile6Gb.ramTierGb, 6);
    assert.equal(mobile6Gb.tier, "mid");
    assert.equal(mobile6Gb.recommendedProfile, "medium");
    assert.equal(mobile6Gb.recommendedTargetFps, 45);

    const mobile8GbFlagship = evaluateHardwareCapabilities({
      userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile",
      cores: 8,
      deviceMemoryGb: 8,
      gpuRenderer: "Adreno (TM) 740",
      webgl2: true,
      maxTextureSize: 8192,
    });
    assert.equal(mobile8GbFlagship.ramTierGb, 8);
    assert.equal(mobile8GbFlagship.tier, "high");
    assert.equal(mobile8GbFlagship.recommendedProfile, "high");
    assert.equal(mobile8GbFlagship.recommendedTargetFps, 60);
  });

  it("resolves all profiles (auto, low, medium, high, custom) and enforces 30/45/60 FPS thermal step-down & recovery", () => {
    const caps8 = evaluateHardwareCapabilities({
      userAgent: "Desktop Chrome",
      cores: 8,
      deviceMemoryGb: 16,
      gpuRenderer: "ANGLE (NVIDIA)",
      webgl2: true,
      maxTextureSize: 8192,
    });

    const autoHigh = resolveGraphicsProfileConfig("auto", undefined, caps8);
    assert.equal(autoHigh.qualityProfile, "auto");
    assert.equal(autoHigh.targetFps, 60);

    const customCfg = resolveGraphicsProfileConfig(
      "custom",
      {
        ...autoHigh,
        qualityProfile: "custom",
        targetFps: 45,
        resolutionScale: 0.9,
        renderDistance: 4,
        shadowQuality: "medium",
        particlesEnabled: true,
        thermalProtection: true,
      },
      caps8
    );
    assert.equal(customCfg.qualityProfile, "custom");
    assert.equal(customCfg.targetFps, 45);

    let thermal = createInitialThermalState(customCfg);
    assert.equal(thermal.throttledLevel, 0);

    // Sustained low FPS steps down L0 -> L1 -> L2 -> L3
    for (let i = 0; i < 6; i++) {
      thermal = computeThermalAdjustment(thermal, 24, customCfg);
    }
    assert.equal(thermal.throttledLevel, 3);
    assert.equal(thermal.effectiveShadowQuality, "off");
    assert.equal(thermal.effectiveParticlesEnabled, false);
    assert.equal(thermal.effectiveRenderDistance, 3);
    assert.equal(thermal.effectiveResolutionScale, 0.68);

    // Healthy FPS recovers back toward L0
    for (let i = 0; i < 15; i++) {
      thermal = computeThermalAdjustment(thermal, 45, customCfg);
    }
    assert.equal(thermal.throttledLevel, 0);
    assert.equal(thermal.effectiveParticlesEnabled, true);
  });
});

describe("2. Authoritative Multiplayer Validation & Anti-Duplication", () => {
  it("validates coordinate/reach bounds, rejects packet replay & item duplication, and cleans disconnects", () => {
    const reg = new MultiplayerAuthorityRegistry();
    const tracker = createClientPacketTracker();

    const okHb = reg.processMoveHeartbeat({
      worldId: "w_alpha",
      playerId: "p1",
      seq: tracker.nextSeq(),
      pos: { x: 10, y: 65, z: 10 },
      dimension: "overworld",
    }, 1000);
    assert.equal(okHb.ok, true);

    // Impossible teleport delta rejected
    const teleReject = reg.processMoveHeartbeat({
      worldId: "w_alpha",
      playerId: "p1",
      seq: tracker.nextSeq(),
      pos: { x: 5000, y: 65, z: 5000 },
      dimension: "overworld",
    }, 1500);
    assert.equal(teleReject.ok, false);

    // Out-of-reach block break rejected
    const outOfReach = validateBlockActionBounds({
      worldId: "w_alpha",
      playerId: "p1",
      seq: 99,
      action: "break",
      x: 50,
      y: 65,
      z: 50,
      blockType: 1,
      playerPos: { x: 10, y: 65, z: 10 },
      isCreative: false,
    });
    assert.equal(outOfReach.ok, false);

    // Replay sequence number rejected
    const replaySeq = reg.processBlockAction({
      worldId: "w_alpha",
      playerId: "p1",
      seq: 1,
      action: "place",
      x: 11,
      y: 65,
      z: 10,
      blockType: 3,
      playerPos: { x: 10, y: 65, z: 10 },
    }, 1600);
    assert.equal(replaySeq.ok, false);

    // Anti-duplication drop claim
    const dropSeq1 = tracker.nextSeq();
    const firstClaim = reg.claimDropPickup({
      worldId: "w_alpha",
      playerId: "p1",
      seq: dropSeq1,
      dropId: "drop-xyz-1",
      itemType: 17,
      count: 4,
      playerPos: { x: 10, y: 65, z: 10 },
      dropPos: { x: 11, y: 65, z: 10 },
    }, 1700);
    assert.equal(firstClaim.ok, true);

    const dupClaim = reg.claimDropPickup({
      worldId: "w_alpha",
      playerId: "p1",
      seq: tracker.nextSeq(),
      dropId: "drop-xyz-1",
      itemType: 17,
      count: 4,
      playerPos: { x: 10, y: 65, z: 10 },
      dropPos: { x: 11, y: 65, z: 10 },
    }, 1800);
    assert.equal(dupClaim.ok, false);
    if (!dupClaim.ok) {
      assert.equal(dupClaim.duplicate, true);
    }

    assert.equal(reg.disconnectPlayer("w_alpha", "p1"), true);
    assert.equal(reg.getWorldPlayerCount("w_alpha"), 0);
  });
});

describe("3. Authoritative Server Payment Store & Ledger", () => {
  it("enforces server prices, Luhn validation, idempotency, persistence, and safe refunds", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "infdev-pay-test-"));
    const ledgerPath = path.join(tmpDir, "payments-ledger.json");

    try {
      const store = new PaymentAuthorityStore(ledgerPath);
      assert.ok(SERVER_PRODUCT_CATALOG.vip_pass);
      assert.equal(isValidLuhnDigits("4242424242424242"), true);
      assert.equal(isValidLuhnDigits("4242424242424243"), false);
      assert.equal(isValidCardExpiry("12/29"), true);
      assert.equal(isValidCardExpiry("01/20"), false);

      // Tampered price is rejected
      const tampered = store.verifyAndExecutePurchase({
        accountKey: "uid-player-1",
        productId: "vip_pass",
        method: "card",
        idempotencyKey: "idemp-tamper-01",
        clientClaimedPrice: 0.01,
        cardLast4: "4242",
        cardExpiry: "12/29",
      });
      assert.equal(tampered.ok, false);
      assert.equal(tampered.statusCode, 400);

      // Legitimate server-verified purchase succeeds & returns signed receipt
      const valid = store.verifyAndExecutePurchase({
        accountKey: "uid-player-1",
        productId: "vip_pass",
        method: "card",
        idempotencyKey: "idemp-vip-01",
        cardLast4: "4242",
        cardExpiry: "12/29",
      });
      assert.equal(valid.ok, true);
      assert.equal(valid.entitlements?.vipActive, true);
      assert.equal(valid.entitlements?.authoritativePrice, SERVER_PRODUCT_CATALOG.vip_pass.priceUsd);
      assert.equal(valid.receipt?.serverVerified, true);
      assert.ok((valid.receipt?.receiptSignature || "").length === 64);

      // Replay with same idempotencyKey deduplicates without double charge
      const replay = store.verifyAndExecutePurchase({
        accountKey: "uid-player-1",
        productId: "vip_pass",
        method: "card",
        idempotencyKey: "idemp-vip-01",
        cardLast4: "4242",
        cardExpiry: "12/29",
      });
      assert.equal(replay.ok, true);
      assert.equal(replay.duplicate, true);
      assert.equal(replay.receipt?.id, valid.receipt?.id);

      // Ledger reload persists transaction and supports refund reversal
      const reloaded = new PaymentAuthorityStore(ledgerPath);
      const history = reloaded.getHistoryForAccount("uid-player-1");
      assert.equal(history.length, 1);

      const refund = reloaded.refundPurchase("uid-player-1", valid.receipt!.id, "test_refund");
      assert.equal(refund.ok, true);
      assert.equal(refund.receipt?.status, "refunded");
      assert.equal(refund.entitlements?.vipActive, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("4. Owner RBAC, Email Privacy & No-RTX / No-Secrets Static Guard", () => {
  it("protects owner identity via SHA-256, prevents staff/mod escalation to owner, and masks emails", async () => {
    assert.match(AUTHORIZED_OWNER_EMAIL_SHA256, /^[0-9a-f]{64}$/);
    const sampleHash = await sha256HexClient("Test.Player@Example.COM");
    assert.equal(sampleHash.length, 64);
    assert.equal(await isVerifiedOwnerEmailAsync("regular.player@gmail.com", true), false);
    assert.equal(await isVerifiedOwnerEmailAsync("regular.player@gmail.com", false), false);

    assert.equal(canAssignRole(false, "staff"), false);
    assert.equal(canAssignRole(true, "staff"), true);
    assert.equal(canAssignRole(true, "mod"), true);
    assert.equal(canAssignRole(true, "owner"), false);
    assert.equal(isAssignableStaffOrModRole("owner"), false);

    assert.equal(maskEmailForPublicDisplay("player.alpha@gmail.com"), "pl***@gmail.com");
  });

  it("verifies zero RTX features, zero hardcoded keystore secrets, and zero plaintext owner email in codebase", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
    const filesToCheck = [
      "App.tsx",
      "server.ts",
      "types.ts",
      "security_spec.md",
      "DRAFT_firestore.rules",
      "firestore.rules",
      "android/app/build.gradle",
      "services/ownerAuthority.ts",
      "services/deviceCapabilities.ts",
      "services/paymentAuthority.ts",
      "services/multiplayerAuthority.ts",
      "components/VoxelWorld.tsx",
    ];
    const forbiddenOwnerEmail = Buffer.from("bGlvbmJhc3RpYXMxOEBnbWFpbC5jb20=", "base64").toString("utf8");
    const forbiddenKeystorePwd = Buffer.from("YWxwaGF1cGRhdGUyMDI2", "base64").toString("utf8");
    const rtxRegex = /\b(?:rtx|raytracing|ray_tracing)\b/i;

    for (const rel of filesToCheck) {
      const fullPath = path.join(repoRoot, rel);
      const content = fs.readFileSync(fullPath, "utf8");
      assert.equal(
        content.toLowerCase().includes(forbiddenOwnerEmail),
        false,
        `Plaintext owner email leaked in ${rel}`
      );
      assert.equal(
        content.includes(forbiddenKeystorePwd),
        false,
        `Hardcoded keystore password leaked in ${rel}`
      );
      assert.equal(
        rtxRegex.test(content),
        false,
        `Forbidden RTX/raytracing reference detected in ${rel}`
      );
    }

    // Verify Android signing is env-parameterized and secrets/keystores are ignored by git
    const buildGradle = fs.readFileSync(path.join(repoRoot, "android/app/build.gradle"), "utf8");
    assert.equal(buildGradle.includes("ANDROID_KEYSTORE_PATH"), true);
    assert.equal(buildGradle.includes("ANDROID_KEYSTORE_PASSWORD"), true);
    assert.equal(buildGradle.includes("ANDROID_KEY_ALIAS"), true);
    assert.equal(buildGradle.includes("ANDROID_KEY_PASSWORD"), true);

    const gitignore = fs.readFileSync(path.join(repoRoot, ".gitignore"), "utf8");
    assert.equal(gitignore.includes("*.p12"), true);
    assert.equal(gitignore.includes("*.keystore"), true);
    assert.equal(gitignore.includes(".env"), true);
  });
});

describe("5. Android Package & Play Integrity Classification", () => {
  it("classifies official Play Store builds, debug APKs, and tampered packages accurately", () => {
    const official = classifyBuildIntegrity(
      {
        platform: "android",
        packageName: EXPECTED_ANDROID_PACKAGE,
        versionName: "1.0.105",
        versionCode: 105,
        signingCertSha256: "aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899",
        installerPackage: PLAY_STORE_INSTALLER_PACKAGE,
        isDebuggable: false,
        isEmulator: false,
        playIntegrityApiAvailable: true,
      },
      "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
    );
    assert.equal(official.classification, "official_play");

    const debugBuild = classifyBuildIntegrity({
      platform: "android",
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionName: "1.0.105",
      versionCode: 105,
      signingCertSha256: "112233",
      installerPackage: null,
      isDebuggable: true,
      isEmulator: true,
      playIntegrityApiAvailable: false,
    });
    assert.equal(debugBuild.classification, "test_debug");

    const tamperedPkg = classifyBuildIntegrity({
      platform: "android",
      packageName: "com.clone.malicious",
      versionName: "1.0.0",
      versionCode: 1,
      signingCertSha256: "deadbeef",
      installerPackage: null,
      isDebuggable: false,
      isEmulator: false,
      playIntegrityApiAvailable: false,
    });
    assert.equal(tamperedPkg.classification, "unrecognized_or_tampered");
  });
});

import { PlayIntegrityVerifierService } from "../services/playIntegrityVerifier";
import {
  clampFloatingPanelPosition,
  computePopupAwareHudMetrics,
  isCompactPopupViewport,
  readRealMemoryTelemetry,
  resolveWindowLayoutMode,
  shouldRunBackgroundTick,
} from "../services/multitaskingRuntime";

describe("6. Release Signing Separation, Keystore Protection & Manifest Permissions", () => {
  it("enforces Release non-debuggable guard, excludes keystores from APK, keeps Debug/Release separate, and omits SYSTEM_ALERT_WINDOW", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
    const buildGradle = fs.readFileSync(path.join(repoRoot, "android/app/build.gradle"), "utf8");
    const manifest = fs.readFileSync(path.join(repoRoot, "android/app/src/main/AndroidManifest.xml"), "utf8");
    const proguard = fs.readFileSync(path.join(repoRoot, "android/app/proguard-rules.pro"), "utf8");
    const workflow = fs.readFileSync(path.join(repoRoot, ".github/workflows/android-apk.yml"), "utf8");
    const variablesGradle = fs.readFileSync(path.join(repoRoot, "android/variables.gradle"), "utf8");

    // SDK targets Android 15/16 compatibility cleanly
    assert.equal(variablesGradle.includes("minSdkVersion = 24"), true);
    assert.equal(variablesGradle.includes("targetSdkVersion = 36"), true);
    assert.equal(variablesGradle.includes("compileSdkVersion = 36"), true);

    // Excludes private keys & env files from APK/AAB packaging and aapt assets
    assert.equal(buildGradle.includes("**/*.p12"), true);
    assert.equal(buildGradle.includes("**/*.jks"), true);
    assert.equal(buildGradle.includes("**/*.keystore"), true);
    assert.equal(buildGradle.includes("**/.env*"), true);
    assert.equal(buildGradle.includes("REQUIRE_RELEASE_SIGNING"), true);
    assert.equal(buildGradle.includes("versionNameSuffix \"-debug\""), true);
    assert.equal(buildGradle.includes("com.google.android.play:integrity"), true);

    // ProGuard keeps Capacitor + custom Java plugins
    assert.equal(proguard.includes("com.infdev.voxelengine.**"), true);
    assert.equal(proguard.includes("com.getcapacitor.**"), true);

    // Manifest enables multi-window without invasive SYSTEM_ALERT_WINDOW permission
    assert.equal(manifest.includes('android:resizeableActivity="true"'), true);
    assert.equal(manifest.includes("SYSTEM_ALERT_WINDOW"), false);

    // Workflow keeps Debug and Release jobs strictly separated, verifies with apksigner, and scans git history
    assert.equal(workflow.includes("build-debug-apk:"), true);
    assert.equal(workflow.includes("build-release-apk:"), true);
    assert.equal(workflow.includes("apksigner"), true);
    assert.equal(workflow.includes("application-debuggable"), true);
    assert.equal(workflow.includes("git log --all"), true);
    assert.equal(workflow.includes("assembleRelease bundleRelease"), true);

    // Ensure no raw .p12 / .jks / .keystore certificate files sit anywhere inside the workspace
    const walkCheck = (dir: string, depth = 0): string[] => {
      if (depth > 4) return [];
      const found: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          found.push(...walkCheck(full, depth + 1));
        } else if (/\.(p12|pfx|jks|keystore)$/i.test(entry.name)) {
          found.push(full);
        }
      }
      return found;
    };
    assert.deepEqual(walkCheck(repoRoot), []);
  });
});

describe("7. Play Integrity Server Nonce, Replay Defense & Honest Play Protect Guidance", () => {
  it("issues single-use session nonces, verifies Google API verdicts when configured, and rejects replayed nonces", async () => {
    const verifier = new PlayIntegrityVerifierService(60_000, 50);
    const issued = verifier.issueNonce("player-uid-123", 10_000);
    assert.ok(issued.nonce.length >= 24);

    // Sideloaded APK without Play Console token returns honest local classification without faking Play API
    const sideloadReport = await verifier.verifyIntegritySnapshot(
      {
        platform: "android",
        packageName: EXPECTED_ANDROID_PACKAGE,
        versionName: "1.0.110",
        versionCode: 110,
        signingCertSha256: "aabbcc",
        installerPackage: null,
        isDebuggable: false,
        isEmulator: false,
        playIntegrityApiAvailable: true,
        playIntegrityToken: null,
      },
      { sessionKey: "player-uid-123", now: 12_000 }
    );
    assert.equal(sideloadReport.classification, "test_debug");
    assert.equal(sideloadReport.playIntegrity?.googleApiVerified, false);
    assert.equal(sideloadReport.playIntegrity?.status, "local_checks_only");
    assert.equal(sideloadReport.playIntegrity?.recommendedDistribution, "play_console_aab");

    // Valid Play Integrity decode response upgrades verification honestly
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tokenPayloadExternal: {
            requestDetails: {
              requestPackageName: EXPECTED_ANDROID_PACKAGE,
              nonce: issued.nonce,
            },
            appIntegrity: {
              appRecognitionVerdict: "PLAY_RECOGNIZED",
              packageName: EXPECTED_ANDROID_PACKAGE,
            },
            deviceIntegrity: {
              deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY"],
            },
            accountDetails: {
              appLicensingVerdict: "LICENSED",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const officialReport = await verifier.verifyIntegritySnapshot(
      {
        platform: "android",
        packageName: EXPECTED_ANDROID_PACKAGE,
        versionName: "1.0.110",
        versionCode: 110,
        signingCertSha256: "aabbccdd",
        installerPackage: PLAY_STORE_INSTALLER_PACKAGE,
        isDebuggable: false,
        isEmulator: false,
        playIntegrityApiAvailable: true,
        playIntegrityToken: "mock.play.integrity.jws.token",
        playIntegrityNonce: issued.nonce,
      },
      {
        sessionKey: "player-uid-123",
        googleAccessToken: "mock-oauth-token",
        fetchImpl: mockFetch,
        now: 15_000,
      }
    );
    assert.equal(officialReport.classification, "official_play");
    assert.equal(officialReport.playIntegrity?.googleApiVerified, true);
    assert.equal(officialReport.playIntegrity?.nonceVerified, true);
    assert.equal(officialReport.playIntegrity?.status, "google_api_verified");

    // Replay with exact same nonce MUST be rejected
    const replayReport = await verifier.verifyIntegritySnapshot(
      {
        platform: "android",
        packageName: EXPECTED_ANDROID_PACKAGE,
        versionName: "1.0.110",
        versionCode: 110,
        signingCertSha256: "aabbccdd",
        installerPackage: PLAY_STORE_INSTALLER_PACKAGE,
        isDebuggable: false,
        isEmulator: false,
        playIntegrityApiAvailable: true,
        playIntegrityToken: "mock.play.integrity.jws.token",
        playIntegrityNonce: issued.nonce,
      },
      {
        sessionKey: "player-uid-123",
        googleAccessToken: "mock-oauth-token",
        fetchImpl: mockFetch,
        now: 16_000,
      }
    );
    assert.equal(replayReport.classification, "unrecognized_or_tampered");
    assert.equal(replayReport.playIntegrity?.status, "token_rejected");
    assert.equal(replayReport.playIntegrity?.nonceVerified, false);
  });
});

describe("8. Android 15 Multitasking, Floating Panel Bounds & Background CPU Gating", () => {
  it("clamps floating panel inside small/split-screen/floating windows, gates background ticks, and reports real memory only", () => {
    const clampedCompact = clampFloatingPanelPosition({
      x: 900,
      y: 900,
      viewportWidth: 320,
      viewportHeight: 410,
      panelWidth: 232,
      panelHeight: 236,
      margin: 8,
    });
    assert.equal(clampedCompact.x, 80);
    assert.equal(clampedCompact.y, 166);

    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 340, viewportHeight: 420, inMultiWindow: true }),
      "compact_floating"
    );
    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 540, viewportHeight: 720, inMultiWindow: true }),
      "split_or_floating"
    );
    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 412, viewportHeight: 915, inMultiWindow: false }),
      "fullscreen"
    );

    assert.equal(shouldRunBackgroundTick({ isDocumentHidden: false, isAppBackgrounded: false }), true);
    assert.equal(shouldRunBackgroundTick({ isDocumentHidden: true, isAppBackgrounded: false }), false);
    assert.equal(shouldRunBackgroundTick({ isDocumentHidden: false, isAppBackgrounded: true }), false);

    const realHeap = readRealMemoryTelemetry(
      { usedJSHeapSize: 128 * 1024 * 1024, jsHeapSizeLimit: 512 * 1024 * 1024 },
      6
    );
    assert.equal(realHeap.heapUsedMb, 128);
    assert.equal(realHeap.heapLimitMb, 512);
    assert.equal(realHeap.ramTierLabel, "6 GB");

    const noHeapApi = readRealMemoryTelemetry(null, 4);
    assert.equal(noHeapApi.heapUsedMb, null);
    assert.equal(noHeapApi.displayText, "Disp. 4 GB");

    const noMetricsAtAll = readRealMemoryTelemetry(null, null);
    assert.equal(noMetricsAtAll.displayText, "N/D");
  });
});

describe("9. Android Pop-up Mode, Multi-Window Layout & Emergency Save Contracts", () => {
  it("configures real Android Freeform/Multi-Window manifest, <layout> bounds, lifecycle hooks, and compact pop-up HUD scaling", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
    const manifest = fs.readFileSync(path.join(repoRoot, "android/app/src/main/AndroidManifest.xml"), "utf8");
    const mainActivity = fs.readFileSync(
      path.join(repoRoot, "android/app/src/main/java/com/infdev/voxelengine/MainActivity.java"),
      "utf8"
    );
    const multiWindowPlugin = fs.readFileSync(
      path.join(repoRoot, "android/app/src/main/java/com/infdev/voxelengine/InfdevMultiWindowPlugin.java"),
      "utf8"
    );
    const appTsx = fs.readFileSync(path.join(repoRoot, "App.tsx"), "utf8");

    // 1. Real Android Multi-Window / Pop-up manifest (no SYSTEM_ALERT_WINDOW, no PiP lock, no orientation lock, no restrictive minHeight)
    assert.ok(manifest.includes('android:resizeableActivity="true"'));
    assert.ok(manifest.includes('android:supportsPictureInPicture="false"'));
    assert.ok(manifest.includes('android:name="android.allow_multiple_resumed_activities"'));
    assert.ok(!manifest.includes('android:minHeight="280dp"'));
    assert.ok(!manifest.includes('android:minWidth="220dp"'));
    assert.ok(manifest.includes("screenSize") && manifest.includes("smallestScreenSize") && manifest.includes("screenLayout") && manifest.includes("fontScale"));
    assert.ok(!manifest.includes("SYSTEM_ALERT_WINDOW"));
    assert.ok(!manifest.includes("android:screenOrientation"));

    // 2. Native MainActivity lifecycle + plugin registration + non-privileged fullscreen helper
    assert.ok(mainActivity.includes("registerPlugin(InfdevMultiWindowPlugin.class)"));
    assert.ok(mainActivity.includes("public void onStart()"));
    assert.ok(mainActivity.includes("public void onTopResumedActivityChanged(boolean isTopResumedActivity)"));
    assert.ok(mainActivity.includes("public void onPause()"));
    assert.ok(mainActivity.includes("public void onResume()"));
    assert.ok(mainActivity.includes("public void onStop()"));
    assert.ok(mainActivity.includes("public void onDestroy()"));
    assert.ok(mainActivity.includes("public void onMultiWindowModeChanged("));
    assert.ok(mainActivity.includes("app-multiwindow-blur"));
    assert.ok(mainActivity.includes("app-multiwindow-focus"));
    assert.ok(multiWindowPlugin.includes("public void getWindowModeState(PluginCall call)"));
    assert.ok(multiWindowPlugin.includes("public void requestFullscreenMode(PluginCall call)"));
    assert.ok(multiWindowPlugin.includes("public void openAppSettings(PluginCall call)"));

    // 3. Emergency local save preserves progress when pop-up loses focus without interrupting visible multiplayer
    assert.ok(appTsx.includes('window.addEventListener("app-multiwindow-blur", handleMultiWindowBlurSave)'));

    // 4. Compact pop-up HUD scaling prevents top-left/top-right overlap while preserving fullscreen defaults
    assert.equal(isCompactPopupViewport({ width: 280, height: 360, inMultiWindow: true }), true);
    assert.equal(isCompactPopupViewport({ width: 412, height: 915, inMultiWindow: false }), false);

    const popup280 = computePopupAwareHudMetrics({
      width: 280,
      height: 360,
      inMultiWindow: true,
      isPortrait: true,
      touchHudScale: 1,
    });
    assert.equal(popup280.isPopupCompact, true);
    assert.ok(popup280.joystickPx >= 58 && popup280.joystickPx <= 108);
    assert.equal(popup280.topLeftMaxWidthClass, "max-w-[calc(100%-148px)]");
    assert.ok(popup280.hotbarScaleClass.includes("scale-[0.70]"));

    const phoneFullscreen = computePopupAwareHudMetrics({
      width: 412,
      height: 915,
      inMultiWindow: false,
      isPortrait: true,
      touchHudScale: 1,
    });
    assert.equal(phoneFullscreen.isPopupCompact, false);
    assert.equal(phoneFullscreen.topLeftMaxWidthClass, "max-w-[calc(100%-72px)]");
  });
});

import { resolveMultiWindowRenderBudget } from "../services/multitaskingRuntime";

describe("10. AndroidX WindowManager, Resize/Multi-Window Transitions & GPU/RAM Render Budgets", () => {
  it("integrates AndroidX WindowManager cleanly, uses singleTop without blocking <layout> bounds, and avoids OEM spoofing", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
    const variablesGradle = fs.readFileSync(path.join(repoRoot, "android/variables.gradle"), "utf8");
    const buildGradle = fs.readFileSync(path.join(repoRoot, "android/app/build.gradle"), "utf8");
    const manifest = fs.readFileSync(path.join(repoRoot, "android/app/src/main/AndroidManifest.xml"), "utf8");
    const mainActivity = fs.readFileSync(
      path.join(repoRoot, "android/app/src/main/java/com/infdev/voxelengine/MainActivity.java"),
      "utf8"
    );
    const multiWindowPlugin = fs.readFileSync(
      path.join(repoRoot, "android/app/src/main/java/com/infdev/voxelengine/InfdevMultiWindowPlugin.java"),
      "utf8"
    );
    const voxelWorld = fs.readFileSync(path.join(repoRoot, "components/VoxelWorld.tsx"), "utf8");
    const menuPanorama = fs.readFileSync(path.join(repoRoot, "components/MenuPanorama3D.tsx"), "utf8");

    assert.ok(variablesGradle.includes("androidxWindowVersion = '1.3.0'"));
    assert.ok(buildGradle.includes('applicationId "com.infdev.voxelengine"'));
    assert.ok(buildGradle.includes('implementation "androidx.window:window:$androidxWindowVersion"'));
    assert.ok(buildGradle.includes('implementation "androidx.window:window-java:$androidxWindowVersion"'));

    assert.ok(manifest.includes('android:launchMode="singleTop"'));
    assert.ok(!manifest.includes('android:launchMode="singleTask"'));
    assert.ok(manifest.includes('android:hardwareAccelerated="true"'));
    assert.ok(!manifest.includes("<layout"));
    assert.ok(!manifest.includes("com.vivo."));
    assert.ok(!multiWindowPlugin.includes("com.vivo."));
    assert.ok(multiWindowPlugin.includes("Settings.ACTION_APPLICATION_DETAILS_SETTINGS"));
    assert.ok(multiWindowPlugin.includes("resolveActivityLaunchMode"));

    assert.ok(multiWindowPlugin.includes("WindowMetricsCalculator"));
    assert.ok(multiWindowPlugin.includes("WindowInfoTrackerCallbackAdapter"));
    assert.ok(multiWindowPlugin.includes('"windowStateChanged"'));
    assert.ok(mainActivity.includes("protected void onNewIntent(Intent intent)"));
    assert.ok(mainActivity.includes("WindowMetricsCalculator.getOrCreate().computeCurrentWindowMetrics(this)"));

    // WebGL viewport resize & context-lost recovery without black-screen freeze
    assert.ok(voxelWorld.includes("webglcontextlost"));
    assert.ok(voxelWorld.includes("webglcontextrestored"));
    assert.ok(voxelWorld.includes("gl.setViewport(0, 0, w, h)"));
    assert.ok(voxelWorld.includes("app-trim-memory"));
    assert.ok(menuPanorama.includes("webglcontextrestored"));
  });

  it("handles small-window enter -> resize -> fullscreen exit cleanly and scales GPU/RAM budgets for 6 GB devices", () => {
    // 1. Compact Smart Sidebar floating portrait window (vivo Y31 5G class: 6 GB RAM)
    const compactBudget = resolveMultiWindowRenderBudget({
      inMultiWindow: true,
      isCompactPopup: true,
      baseDpr: 1.25,
      baseRenderDistance: 6,
      baseMaxEntities: 18,
      ramTierGb: 6,
    });
    assert.equal(compactBudget.dpr, 0.78);
    assert.equal(compactBudget.shadowsAllowed, false);
    assert.equal(compactBudget.renderDistance, 2);
    assert.equal(compactBudget.maxEntities, 8);
    assert.equal(compactBudget.maxParticles, 60);
    assert.equal(compactBudget.weatherParticles, 96);

    const hudEnter = computePopupAwareHudMetrics({
      width: 300,
      height: 440,
      inMultiWindow: true,
      isPortrait: true,
      touchHudScale: 1,
    });
    assert.equal(hudEnter.isPopupCompact, true);
    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 300, viewportHeight: 440, inMultiWindow: true }),
      "compact_floating"
    );

    // 2. User drags floating window to larger split/floating size (520x540 -> not compact) on 6 GB vs 8 GB
    const splitBudget6Gb = resolveMultiWindowRenderBudget({
      inMultiWindow: true,
      isCompactPopup: false,
      baseDpr: 1.25,
      baseRenderDistance: 6,
      baseMaxEntities: 18,
      ramTierGb: 6,
    });
    assert.equal(splitBudget6Gb.dpr, 0.85);
    assert.equal(splitBudget6Gb.shadowsAllowed, false);
    assert.equal(splitBudget6Gb.renderDistance, 3);
    assert.equal(splitBudget6Gb.maxEntities, 11);

    const splitBudget8Gb = resolveMultiWindowRenderBudget({
      inMultiWindow: true,
      isCompactPopup: false,
      baseDpr: 1.25,
      baseRenderDistance: 6,
      baseMaxEntities: 18,
      ramTierGb: 8,
    });
    assert.equal(splitBudget8Gb.dpr, 0.95);
    assert.equal(splitBudget8Gb.shadowsAllowed, true);
    assert.equal(splitBudget8Gb.renderDistance, 4);

    const hudResize = computePopupAwareHudMetrics({
      width: 520,
      height: 540,
      inMultiWindow: true,
      isPortrait: false,
      touchHudScale: 1,
    });
    assert.equal(hudResize.isPopupCompact, false);
    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 520, viewportHeight: 540, inMultiWindow: true }),
      "split_or_floating"
    );

    // 3. Return to fullscreen preserves 100% normal mode fidelity
    const fullscreenBudget = resolveMultiWindowRenderBudget({
      inMultiWindow: false,
      isCompactPopup: false,
      baseDpr: 1.25,
      baseRenderDistance: 6,
      baseMaxEntities: 18,
      ramTierGb: 6,
    });
    assert.equal(fullscreenBudget.dpr, 1.25);
    assert.equal(fullscreenBudget.shadowsAllowed, true);
    assert.equal(fullscreenBudget.renderDistance, 6);
    assert.equal(fullscreenBudget.maxEntities, 18);

    const hudExit = computePopupAwareHudMetrics({
      width: 412,
      height: 915,
      inMultiWindow: false,
      isPortrait: true,
      touchHudScale: 1,
    });
    assert.equal(hudExit.isPopupCompact, false);
    assert.equal(
      resolveWindowLayoutMode({ viewportWidth: 412, viewportHeight: 915, inMultiWindow: false }),
      "fullscreen"
    );
  });
});



