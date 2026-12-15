import { Capacitor, registerPlugin } from "@capacitor/core";

export type IntegrityClassification =
  | "official_play"
  | "test_debug"
  | "unrecognized_or_tampered";

export type PlayIntegrityServerStatus =
  | "google_api_verified"
  | "local_checks_only"
  | "token_rejected"
  | "unavailable";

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
  playIntegrityNonce?: string | null;
  playIntegrityError?: string | null;
}

export interface PlayIntegrityServerReport {
  status: PlayIntegrityServerStatus;
  googleApiVerified: boolean;
  nonceVerified: boolean;
  deviceRecognitionVerdict?: string[];
  appRecognitionVerdict?: string | null;
  appLicensingVerdict?: string | null;
  recommendedDistribution: "play_console_aab" | "sideload_debug";
  playProtectNoteEs: string;
  playProtectNoteEn: string;
}

export interface VerifiedIntegrityReport extends NativeAppIntegritySnapshot {
  classification: IntegrityClassification;
  labelEs: string;
  labelEn: string;
  verifiedAt: number;
  serverVerified: boolean;
  reasons: string[];
  playIntegrity?: PlayIntegrityServerReport;
}

interface InfdevAppIntegrityPluginInterface {
  getAppIntegrityInfo(options?: { nonce?: string }): Promise<Partial<NativeAppIntegritySnapshot>>;
  requestPlayIntegrityToken(options: {
    nonce: string;
    cloudProjectNumber?: number | string;
  }): Promise<{ available?: boolean; token?: string | null; error?: string | null }>;
}

const InfdevAppIntegrityPlugin = registerPlugin<InfdevAppIntegrityPluginInterface>(
  "InfdevAppIntegrity"
);

export const EXPECTED_ANDROID_PACKAGE = "com.infdev.voxelengine";
export const PLAY_STORE_INSTALLER_PACKAGE = "com.android.vending";

export function buildPlayProtectGuidance(
  snapshot: NativeAppIntegritySnapshot,
  classification: IntegrityClassification
): Pick<PlayIntegrityServerReport, "recommendedDistribution" | "playProtectNoteEs" | "playProtectNoteEn"> {
  if (classification === "official_play") {
    return {
      recommendedDistribution: "play_console_aab",
      playProtectNoteEs:
        "Instalado desde Google Play con firma Release verificada. Play Integrity debe validarse también en el servidor con credenciales de Play Console.",
      playProtectNoteEn:
        "Installed via Google Play with Release signing. Validate Play Integrity tokens server-side with Play Console credentials.",
    };
  }
  if (snapshot.platform === "web") {
    return {
      recommendedDistribution: "sideload_debug",
      playProtectNoteEs:
        "Entorno web activo. Para distribución oficial sin alertas de Google Play Protect, publica un .aab firmado en Google Play Console.",
      playProtectNoteEn:
        "Running in Web runtime. Publish a signed .aab on Google Play Console for Play Protect recognition.",
    };
  }
  if (snapshot.isDebuggable) {
    return {
      recommendedDistribution: "sideload_debug",
      playProtectNoteEs:
        "APK Debug sideload (debuggable=true): Google Play Protect muestra aviso porque no es un Release distribuido ni firmado por Google Play Console.",
      playProtectNoteEn:
        "Sideloaded Debug APK (debuggable=true): Google Play Protect warns because this build is not a Play Console signed Release.",
    };
  }
  return {
    recommendedDistribution: "play_console_aab",
    playProtectNoteEs:
      "APK instalado fuera de Google Play o con certificado sin reputación en Play Console: por eso Android / Play Protect muestra 'Aplicación no verificada' hasta publicarse vía Play Console (.aab).",
    playProtectNoteEn:
      "APK sideloaded outside Google Play or lacking Play Console certificate reputation; Android / Play Protect shows 'Unrecognized app' until distributed as a Play Console signed .aab.",
  };
}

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
    const guidance = buildPlayProtectGuidance(snapshot, "test_debug");
    return {
      ...snapshot,
      classification: "test_debug",
      labelEs: "Compilación Web / Prueba (Desarrollo)",
      labelEn: "Web / Test Build (Dev Mode)",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
      playIntegrity: {
        status: "unavailable",
        googleApiVerified: false,
        nonceVerified: false,
        ...guidance,
      },
    };
  }

  if (normalizedPkg !== EXPECTED_ANDROID_PACKAGE) {
    reasons.push(`Unexpected package name: ${normalizedPkg || "empty"}`);
    const guidance = buildPlayProtectGuidance(snapshot, "unrecognized_or_tampered");
    return {
      ...snapshot,
      classification: "unrecognized_or_tampered",
      labelEs: "Paquete No Reconocido o Alterado",
      labelEn: "Unrecognized or Tampered Package",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
      playIntegrity: {
        status: "local_checks_only",
        googleApiVerified: false,
        nonceVerified: false,
        ...guidance,
      },
    };
  }

  if (expectedCert && normalizedCert && normalizedCert !== expectedCert && !snapshot.isDebuggable) {
    reasons.push("Release signing certificate mismatch");
    const guidance = buildPlayProtectGuidance(snapshot, "unrecognized_or_tampered");
    return {
      ...snapshot,
      classification: "unrecognized_or_tampered",
      labelEs: "Firma Digital No Reconocida",
      labelEn: "Unrecognized Signing Certificate",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
      playIntegrity: {
        status: "local_checks_only",
        googleApiVerified: false,
        nonceVerified: false,
        ...guidance,
      },
    };
  }

  if (
    !snapshot.isDebuggable &&
    snapshot.installerPackage === PLAY_STORE_INSTALLER_PACKAGE &&
    Boolean(normalizedCert)
  ) {
    reasons.push("Play Store installer + Release certificate verified");
    const guidance = buildPlayProtectGuidance(snapshot, "official_play");
    return {
      ...snapshot,
      classification: "official_play",
      labelEs: "Oficial de Google Play",
      labelEn: "Official Google Play Build",
      verifiedAt: Date.now(),
      serverVerified: false,
      reasons,
      playIntegrity: {
        status: "local_checks_only",
        googleApiVerified: false,
        nonceVerified: false,
        ...guidance,
      },
    };
  }

  reasons.push(
    snapshot.isDebuggable
      ? "Debuggable APK / Sideloaded development build allowed"
      : `Sideloaded / non-Play installer (${snapshot.installerPackage || "direct APK"})`
  );
  const guidance = buildPlayProtectGuidance(snapshot, "test_debug");
  return {
    ...snapshot,
    classification: "test_debug",
    labelEs: "Compilación de Prueba / Desarrollo",
    labelEn: "Test / Development Build",
    verifiedAt: Date.now(),
    serverVerified: false,
    reasons,
    playIntegrity: {
      status: "local_checks_only",
      googleApiVerified: false,
      nonceVerified: false,
      ...guidance,
    },
  };
}

export async function collectNativeIntegritySnapshot(
  nonce?: string,
  cloudProjectNumber?: number | string
): Promise<NativeAppIntegritySnapshot> {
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
    let playIntegrityToken = typeof res.playIntegrityToken === "string" ? res.playIntegrityToken : null;
    let playIntegrityError: string | null = null;

    if (!playIntegrityToken && nonce && Boolean(res.playIntegrityApiAvailable)) {
      try {
        const tokenRes = await InfdevAppIntegrityPlugin.requestPlayIntegrityToken({
          nonce,
          ...(cloudProjectNumber ? { cloudProjectNumber } : {}),
        });
        playIntegrityToken = typeof tokenRes?.token === "string" ? tokenRes.token : null;
        playIntegrityError = typeof tokenRes?.error === "string" ? tokenRes.error : null;
      } catch (err: any) {
        playIntegrityError = err?.message ? String(err.message) : "Play Integrity bridge error";
      }
    }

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
      playIntegrityToken,
      playIntegrityNonce: nonce || null,
      playIntegrityError,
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
