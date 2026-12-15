import { Capacitor, registerPlugin } from "@capacitor/core";

export type IntegrityClassification =
  | "official_play"
  | "test_debug"
  | "unrecognized_or_tampered";

export interface NativeAppIntegritySnapshot {
  platform: "android" | "web";
  packageName: string;
  versionName: string;
  versionCode: number;
  signingCertSha256: string | null;
  installerPackage: string | null;
  isDebuggable: boolean;
  isEmulator: boolean;
  playIntegrityApiAvailable: boolean;
  playIntegrityToken?: string | null;
}

export interface VerifiedIntegrityReport extends NativeAppIntegritySnapshot {
  classification: IntegrityClassification;
  labelEs: string;
  labelEn: string;
  verifiedAt: number;
  serverVerified: boolean;
  reasons: string[];
}

interface InfdevAppIntegrityPluginInterface {
  getAppIntegrityInfo(options?: { nonce?: string }): Promise<Partial<NativeAppIntegritySnapshot>>;
}

const InfdevAppIntegrityPlugin = registerPlugin<InfdevAppIntegrityPluginInterface>(
  "InfdevAppIntegrity"
);

export const EXPECTED_ANDROID_PACKAGE = "com.infdev.voxelengine";
export const PLAY_STORE_INSTALLER_PACKAGE = "com.android.vending";

export function classifyBuildIntegrity(
  snapshot: NativeAppIntegritySnapshot,
  expectedReleaseCertSha256?: string
): VerifiedIntegrityReport {
  const reasons: string[] = [];
  const normalizedPkg = String(snapshot.packageName || "").trim();
  const normalizedCert = snapshot.signingCertSha256
    ? snapshot.signingCertSha256.replace(/:/g, "").toLowerCase()
    : null;
  const expectedCert = expectedReleaseCertSha256
    ? expectedReleaseCertSha256.replace(/:/g, "").toLowerCase()
    : null;

  if (snapshot.platform === "web") {
    reasons.push("Browser / Preview Web runtime");
    return {
      ...snapshot,
      classification: "test_debug",
      labelEs: "Compilación Web / Prueba (Desarrollo)",
      labelEn: "Web / Test Build (Dev Mode)",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
    };
  }

  if (normalizedPkg !== EXPECTED_ANDROID_PACKAGE) {
    reasons.push(`Unexpected package name: ${normalizedPkg || "empty"}`);
    return {
      ...snapshot,
      classification: "unrecognized_or_tampered",
      labelEs: "Paquete No Reconocido o Alterado",
      labelEn: "Unrecognized or Tampered Package",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
    };
  }

  if (expectedCert && normalizedCert && normalizedCert !== expectedCert && !snapshot.isDebuggable) {
    reasons.push("Release signing certificate mismatch");
    return {
      ...snapshot,
      classification: "unrecognized_or_tampered",
      labelEs: "Firma Digital No Reconocida",
      labelEn: "Unrecognized Signing Certificate",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
    };
  }

  if (
    !snapshot.isDebuggable &&
    snapshot.installerPackage === PLAY_STORE_INSTALLER_PACKAGE &&
    Boolean(normalizedCert)
  ) {
    reasons.push("Play Store installer + Release certificate verified");
    return {
      ...snapshot,
      classification: "official_play",
      labelEs: "Oficial de Google Play",
      labelEn: "Official Google Play Build",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
    };
  }

  reasons.push(
    snapshot.isDebuggable
      ? "Debuggable APK / Sideloaded development build allowed"
      : `Sideloaded / non-Play installer (${snapshot.installerPackage || "direct APK"})`
  );
  return {
    ...snapshot,
    classification: "test_debug",
    labelEs: "Compilación de Prueba / Desarrollo",
    labelEn: "Test / Development Build",
    verifiedAt: Date.now(),
    serverVerified: false,
    reasons,
  };
}

export async function collectNativeIntegritySnapshot(nonce?: string): Promise<NativeAppIntegritySnapshot> {
  const isNativeAndroid =
    typeof Capacitor !== "undefined" &&
    Capacitor.isNativePlatform?.() &&
    Capacitor.getPlatform?.() === "android";

  if (!isNativeAndroid) {
    return {
      platform: "web",
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionName: "web",
      versionCode: 0,
      signingCertSha256: null,
      installerPackage: null,
      isDebuggable: true,
      isEmulator: false,
      playIntegrityApiAvailable: false,
    };
  }

  try {
    const res = await InfdevAppIntegrityPlugin.getAppIntegrityInfo(nonce ? { nonce } : {});
    return {
      platform: "android",
      packageName: String(res.packageName || EXPECTED_ANDROID_PACKAGE),
      versionName: String(res.versionName || "unknown"),
      versionCode: typeof res.versionCode === "number" ? res.versionCode : 0,
      signingCertSha256: typeof res.signingCertSha256 === "string" ? res.signingCertSha256 : null,
      installerPackage: typeof res.installerPackage === "string" ? res.installerPackage : null,
      isDebuggable: Boolean(res.isDebuggable),
      isEmulator: Boolean(res.isEmulator),
      playIntegrityApiAvailable: Boolean(res.playIntegrityApiAvailable),
      playIntegrityToken: typeof res.playIntegrityToken === "string" ? res.playIntegrityToken : null,
    };
  } catch {
    return {
      platform: "android",
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionName: "android",
      versionCode: 0,
      signingCertSha256: null,
      installerPackage: null,
      isDebuggable: true,
      isEmulator: false,
      playIntegrityApiAvailable: false,
    };
  }
}
