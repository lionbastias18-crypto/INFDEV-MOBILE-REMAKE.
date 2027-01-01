import { Capacitor, registerPlugin } from "@capacitor/core";
import { resolveApiUrl } from "./sessionClient";
import { EXPECTED_ANDROID_PACKAGE } from "./appIntegrityService";

export interface InstalledAppInfo {
  platform: "android" | "web";
  packageName: string;
  versionCode: number;
  versionName: string;
  signingCertSha256: string | null;
  canRequestPackageInstalls: boolean;
  androidSdkInt?: number;
}

export interface UpdateManifest {
  available: boolean;
  packageName: string;
  latestVersionCode: number;
  latestVersionName: string;
  apkUrl: string | null;
  apkSha256: string | null;
  expectedCertSha256: string | null;
  releaseNotesEs: string;
  releaseNotesEn: string;
  mandatory: boolean;
  checkedAt: number;
}

export type UpdateErrorCode =
  | "PERMISSION_REQUIRED"
  | "SIGNATURE_MISMATCH"
  | "DOWNGRADE_NOT_ALLOWED"
  | "PACKAGE_MISMATCH"
  | "CHECKSUM_MISMATCH"
  | "INVALID_APK"
  | "INSECURE_URL"
  | "INVALID_URL"
  | "HTTP_ERROR"
  | "DOWNLOAD_IN_PROGRESS"
  | "DOWNLOAD_FAILED"
  | "INSTALLER_UNAVAILABLE"
  | "CANCELLED"
  | "FILE_TOO_LARGE"
  | "WEB_UNSUPPORTED"
  | "NETWORK_ERROR"
  | "UNKNOWN";

export interface UpdateProgressEvent {
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  stage: "downloading" | "verifying";
}

export interface UpdateCheckResult {
  status: "up_to_date" | "update_available" | "signature_mismatch" | "error" | "not_configured";
  installed: InstalledAppInfo;
  manifest: UpdateManifest | null;
  messageEs: string;
  messageEn: string;
  requiresInstallPermission: boolean;
  errorCode?: UpdateErrorCode;
}

export interface UpdateInstallResult {
  ok: boolean;
  compatible: boolean;
  status?: "installer_launched";
  code?: UpdateErrorCode | "COMPATIBLE";
  error?: string;
  messageEs: string;
  messageEn: string;
  requiresPermissionSettings: boolean;
  sha256?: string;
}

interface InfdevAppUpdaterPluginInterface {
  getInstalledAppInfo(): Promise<Partial<InstalledAppInfo>>;
  canInstallUnknownApps(): Promise<{ granted?: boolean; requiresSettingsAuthorization?: boolean }>;
  openInstallPermissionSettings(): Promise<{ opened?: boolean; granted?: boolean }>;
  cancelDownload(): Promise<{ cancelled?: boolean }>;
  cleanupUpdateCache(): Promise<{ cleaned?: boolean }>;
  downloadAndInstallApk(options: {
    url: string;
    expectedVersionCode?: number;
    expectedCertSha256?: string | null;
    expectedSha256?: string | null;
  }): Promise<{
    ok?: boolean;
    compatible?: boolean;
    status?: string;
    code?: string;
    error?: string;
    sha256?: string;
  }>;
  addListener(
    eventName: "updateDownloadProgress",
    listenerFunc: (event: UpdateProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const InfdevAppUpdaterPlugin = registerPlugin<InfdevAppUpdaterPluginInterface>(
  "InfdevAppUpdater"
);

export function normalizeCertSha256(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.replace(/:/g, "").trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(clean) ? clean : null;
}

export function compareVersionCodes(
  installedVersionCode: number,
  candidateVersionCode: number
): -1 | 0 | 1 {
  const a = Number.isFinite(installedVersionCode) ? Math.floor(installedVersionCode) : 0;
  const b = Number.isFinite(candidateVersionCode) ? Math.floor(candidateVersionCode) : 0;
  if (b > a) return 1;
  if (b < a) return -1;
  return 0;
}

export function isValidApkDownloadUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === "https:" && Boolean(parsed.hostname)) return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export function checkSignatureCompatibility(
  installedCertSha256: string | null | undefined,
  candidateCertSha256: string | null | undefined
): { compatible: boolean; reason: "matched" | "unverified_missing_cert" | "signature_mismatch" } {
  const installed = normalizeCertSha256(installedCertSha256);
  const candidate = normalizeCertSha256(candidateCertSha256);
  if (!installed || !candidate) {
    return { compatible: true, reason: "unverified_missing_cert" };
  }
  if (installed === candidate) {
    return { compatible: true, reason: "matched" };
  }
  return { compatible: false, reason: "signature_mismatch" };
}

export function validateUpdateManifest(raw: unknown): UpdateManifest | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const latestVersionCode = Number(obj.latestVersionCode);
  if (!Number.isFinite(latestVersionCode) || latestVersionCode < 0) return null;

  const packageName =
    typeof obj.packageName === "string" && obj.packageName.trim()
      ? obj.packageName.trim()
      : EXPECTED_ANDROID_PACKAGE;
  const latestVersionName =
    typeof obj.latestVersionName === "string" && obj.latestVersionName.trim()
      ? obj.latestVersionName.trim()
      : `1.0.${Math.floor(latestVersionCode)}`;
  const rawApkUrl = typeof obj.apkUrl === "string" && obj.apkUrl.trim() ? obj.apkUrl.trim() : null;
  const apkUrl = rawApkUrl && isValidApkDownloadUrl(rawApkUrl) ? rawApkUrl : null;

  return {
    available: Boolean(obj.available),
    packageName,
    latestVersionCode: Math.floor(latestVersionCode),
    latestVersionName,
    apkUrl,
    apkSha256: normalizeCertSha256(typeof obj.apkSha256 === "string" ? obj.apkSha256 : null),
    expectedCertSha256: normalizeCertSha256(
      typeof obj.expectedCertSha256 === "string" ? obj.expectedCertSha256 : null
    ),
    releaseNotesEs:
      typeof obj.releaseNotesEs === "string"
        ? obj.releaseNotesEs
        : "Actualización disponible manteniendo tus mundos, ajustes y sesión.",
    releaseNotesEn:
      typeof obj.releaseNotesEn === "string"
        ? obj.releaseNotesEn
        : "Update available while keeping your worlds, settings, and session intact.",
    mandatory: Boolean(obj.mandatory),
    checkedAt: typeof obj.checkedAt === "number" ? obj.checkedAt : Date.now(),
  };
}

export function classifyUpdateError(
  rawCode: string | undefined,
  fallbackMessage?: string
): { code: UpdateErrorCode; messageEs: string; messageEn: string; requiresPermissionSettings: boolean } {
  const code = String(rawCode || "UNKNOWN").toUpperCase();
  switch (code) {
    case "PERMISSION_REQUIRED":
      return {
        code: "PERMISSION_REQUIRED",
        messageEs:
          "Android necesita tu autorización para instalar actualizaciones desde esta app. Toca 'Autorizar' y vuelve a intentarlo; tus datos no se borrarán.",
        messageEn:
          "Android needs your permission to install updates from this app. Tap 'Authorize' and try again; your data will not be erased.",
        requiresPermissionSettings: true,
      };
    case "SIGNATURE_MISMATCH":
      return {
        code: "SIGNATURE_MISMATCH",
        messageEs:
          "La firma del APK nuevo no coincide con la instalación actual. No se instalará para proteger tus mundos, configuraciones y sesión de Google. Usa un APK firmado con la misma clave oficial.",
        messageEn:
          "The new APK signing certificate does not match the installed app. Installation was blocked to protect your worlds, settings, and Google session. Use an APK signed with the same official key.",
        requiresPermissionSettings: false,
      };
    case "DOWNGRADE_NOT_ALLOWED":
      return {
        code: "DOWNGRADE_NOT_ALLOWED",
        messageEs:
          "El APK encontrado tiene un versionCode igual o menor que el instalado. Ya tienes la versión más reciente o compatible.",
        messageEn:
          "The found APK has an equal or lower versionCode than the installed version. You already have the latest or compatible build.",
        requiresPermissionSettings: false,
      };
    case "PACKAGE_MISMATCH":
      return {
        code: "PACKAGE_MISMATCH",
        messageEs:
          "El identificador del paquete del APK no coincide con com.infdev.voxelengine. Actualización cancelada por seguridad.",
        messageEn:
          "The APK package ID does not match com.infdev.voxelengine. Update cancelled for safety.",
        requiresPermissionSettings: false,
      };
    case "CHECKSUM_MISMATCH":
      return {
        code: "CHECKSUM_MISMATCH",
        messageEs:
          "La verificación SHA-256 del archivo descargado falló. Reintenta la descarga desde una conexión estable.",
        messageEn:
          "The SHA-256 checksum of the downloaded file failed. Retry downloading on a stable connection.",
        requiresPermissionSettings: false,
      };
    case "INSECURE_URL":
    case "INVALID_URL":
      return {
        code: code === "INSECURE_URL" ? "INSECURE_URL" : "INVALID_URL",
        messageEs: "El enlace de descarga de la actualización no es válido o no usa HTTPS.",
        messageEn: "The update download URL is invalid or does not use HTTPS.",
        requiresPermissionSettings: false,
      };
    case "CANCELLED":
      return {
        code: "CANCELLED",
        messageEs: "Descarga de actualización cancelada.",
        messageEn: "Update download cancelled.",
        requiresPermissionSettings: false,
      };
    case "DOWNLOAD_IN_PROGRESS":
      return {
        code: "DOWNLOAD_IN_PROGRESS",
        messageEs: "Ya hay una descarga de actualización en curso.",
        messageEn: "An update download is already in progress.",
        requiresPermissionSettings: false,
      };
    case "WEB_UNSUPPORTED":
      return {
        code: "WEB_UNSUPPORTED",
        messageEs:
          "La instalación directa de APK solo está disponible en la app Android instalada.",
        messageEn:
          "Direct APK installation is only available in the installed Android app.",
        requiresPermissionSettings: false,
      };
    case "INSTALLER_UNAVAILABLE":
      return {
        code: "INSTALLER_UNAVAILABLE",
        messageEs:
          "No se pudo abrir el instalador oficial de Android en este dispositivo.",
        messageEn:
          "Could not open the official Android package installer on this device.",
        requiresPermissionSettings: false,
      };
    case "INVALID_APK":
      return {
        code: "INVALID_APK",
        messageEs: "El archivo descargado está dañado o no es un APK de Android válido.",
        messageEn: "The downloaded file is corrupted or not a valid Android APK.",
        requiresPermissionSettings: false,
      };
    case "FILE_TOO_LARGE":
      return {
        code: "FILE_TOO_LARGE",
        messageEs: "El APK excede el tamaño máximo permitido.",
        messageEn: "The APK exceeds the maximum allowed size.",
        requiresPermissionSettings: false,
      };
    case "HTTP_ERROR":
    case "DOWNLOAD_FAILED":
    case "NETWORK_ERROR":
      return {
        code: code as UpdateErrorCode,
        messageEs:
          fallbackMessage ||
          "No se pudo descargar la actualización. Revisa tu conexión e inténtalo de nuevo.",
        messageEn:
          fallbackMessage ||
          "Could not download the update. Check your connection and try again.",
        requiresPermissionSettings: false,
      };
    default:
      return {
        code: "UNKNOWN",
        messageEs:
          fallbackMessage ||
          "No se pudo completar la actualización. Tus datos y sesión permanecen intactos.",
        messageEn:
          fallbackMessage ||
          "Could not complete the update. Your data and session remain intact.",
        requiresPermissionSettings: false,
      };
  }
}

export function isNativeAndroidUpdaterAvailable(): boolean {
  return (
    typeof Capacitor !== "undefined" &&
    Capacitor.isNativePlatform?.() &&
    Capacitor.getPlatform?.() === "android"
  );
}

export async function getInstalledAppInfo(fallbackVersion?: {
  versionCode: number;
  versionName: string;
}): Promise<InstalledAppInfo> {
  if (!isNativeAndroidUpdaterAvailable()) {
    return {
      platform: "web",
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionCode: fallbackVersion?.versionCode ?? 113,
      versionName: fallbackVersion?.versionName ?? "1.0.113",
      signingCertSha256: null,
      canRequestPackageInstalls: false,
    };
  }

  try {
    const info = await InfdevAppUpdaterPlugin.getInstalledAppInfo();
    return {
      platform: "android",
      packageName: String(info.packageName || EXPECTED_ANDROID_PACKAGE),
      versionCode: typeof info.versionCode === "number" ? info.versionCode : 0,
      versionName: String(info.versionName || "unknown"),
      signingCertSha256: normalizeCertSha256(info.signingCertSha256),
      canRequestPackageInstalls: Boolean(info.canRequestPackageInstalls),
      androidSdkInt: typeof info.androidSdkInt === "number" ? info.androidSdkInt : undefined,
    };
  } catch {
    return {
      platform: "android",
      packageName: EXPECTED_ANDROID_PACKAGE,
      versionCode: fallbackVersion?.versionCode ?? 0,
      versionName: fallbackVersion?.versionName ?? "unknown",
      signingCertSha256: null,
      canRequestPackageInstalls: false,
    };
  }
}

export async function checkForAppUpdate(options?: {
  fetchImpl?: typeof fetch;
  installedOverride?: InstalledAppInfo;
  endpointPath?: string;
}): Promise<UpdateCheckResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const installed = options?.installedOverride ?? (await getInstalledAppInfo());
  const url = resolveApiUrl(options?.endpointPath ?? "/api/app-update/latest");

  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return {
        status: "error",
        installed,
        manifest: null,
        errorCode: "HTTP_ERROR",
        requiresInstallPermission: false,
        messageEs: `No se pudo comprobar actualizaciones (HTTP ${res.status}).`,
        messageEn: `Could not check for updates (HTTP ${res.status}).`,
      };
    }

    const raw = await res.json();
    const manifest = validateUpdateManifest(raw);
    if (!manifest) {
      return {
        status: "not_configured",
        installed,
        manifest: null,
        requiresInstallPermission: false,
        messageEs: "No hay canal de actualización configurado en este servidor.",
        messageEn: "No update channel is configured on this server.",
      };
    }

    if (manifest.packageName !== EXPECTED_ANDROID_PACKAGE) {
      return {
        status: "error",
        installed,
        manifest,
        errorCode: "PACKAGE_MISMATCH",
        requiresInstallPermission: false,
        messageEs: "El manifiesto de actualización no corresponde a com.infdev.voxelengine.",
        messageEn: "The update manifest does not match com.infdev.voxelengine.",
      };
    }

    const cmp = compareVersionCodes(installed.versionCode, manifest.latestVersionCode);
    if (cmp <= 0 || !manifest.available) {
      return {
        status: "up_to_date",
        installed,
        manifest,
        requiresInstallPermission: false,
        messageEs: `Ya tienes la versión más reciente (${installed.versionName} · código ${installed.versionCode}).`,
        messageEn: `You are up to date (${installed.versionName} · code ${installed.versionCode}).`,
      };
    }

    const sigCheck = checkSignatureCompatibility(
      installed.signingCertSha256,
      manifest.expectedCertSha256
    );
    if (!sigCheck.compatible) {
      const err = classifyUpdateError("SIGNATURE_MISMATCH");
      return {
        status: "signature_mismatch",
        installed,
        manifest,
        errorCode: err.code,
        requiresInstallPermission: false,
        messageEs: err.messageEs,
        messageEn: err.messageEn,
      };
    }

    const requiresInstallPermission =
      installed.platform === "android" && !installed.canRequestPackageInstalls;

    return {
      status: "update_available",
      installed,
      manifest,
      requiresInstallPermission,
      messageEs: `Nueva versión disponible: ${manifest.latestVersionName} (código ${manifest.latestVersionCode}). Se instalará encima de tu app actual sin borrar mundos ni sesión.`,
      messageEn: `New version available: ${manifest.latestVersionName} (code ${manifest.latestVersionCode}). Installs over your current app without deleting worlds or session.`,
    };
  } catch {
    return {
      status: "error",
      installed,
      manifest: null,
      errorCode: "NETWORK_ERROR",
      requiresInstallPermission: false,
      messageEs: "Sin conexión para comprobar actualizaciones. Tus datos locales siguen seguros.",
      messageEn: "Offline — could not check for updates. Your local data remains safe.",
    };
  }
}

export async function subscribeUpdateDownloadProgress(
  listener: (event: UpdateProgressEvent) => void
): Promise<() => void> {
  if (!isNativeAndroidUpdaterAvailable()) {
    return () => {};
  }
  try {
    const handle = await InfdevAppUpdaterPlugin.addListener("updateDownloadProgress", listener);
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}

export async function openUnknownAppsPermissionSettings(): Promise<boolean> {
  if (!isNativeAndroidUpdaterAvailable()) return false;
  try {
    const res = await InfdevAppUpdaterPlugin.openInstallPermissionSettings();
    return Boolean(res?.opened || res?.granted);
  } catch {
    return false;
  }
}

export async function startInPlaceApkUpdate(manifest: UpdateManifest): Promise<UpdateInstallResult> {
  if (!isNativeAndroidUpdaterAvailable()) {
    const err = classifyUpdateError("WEB_UNSUPPORTED");
    return {
      ok: false,
      compatible: false,
      code: err.code,
      error: err.messageEs,
      messageEs: err.messageEs,
      messageEn: err.messageEn,
      requiresPermissionSettings: false,
    };
  }

  if (!manifest.apkUrl || !isValidApkDownloadUrl(manifest.apkUrl)) {
    const err = classifyUpdateError("INSECURE_URL");
    return {
      ok: false,
      compatible: false,
      code: err.code,
      error: err.messageEs,
      messageEs: err.messageEs,
      messageEn: err.messageEn,
      requiresPermissionSettings: false,
    };
  }

  try {
    const res = await InfdevAppUpdaterPlugin.downloadAndInstallApk({
      url: manifest.apkUrl,
      expectedVersionCode: manifest.latestVersionCode,
      expectedCertSha256: manifest.expectedCertSha256,
      expectedSha256: manifest.apkSha256,
    });

    if (res?.ok && res?.compatible && res?.status === "installer_launched") {
      return {
        ok: true,
        compatible: true,
        status: "installer_launched",
        code: "COMPATIBLE",
        sha256: res.sha256,
        messageEs:
          "Instalador oficial de Android abierto. Confirma la actualización para instalar sobre la versión actual conservando tus mundos, ajustes y sesión.",
        messageEn:
          "Official Android installer opened. Confirm the update to install over your current version while keeping your worlds, settings, and session.",
        requiresPermissionSettings: false,
      };
    }

    const mapped = classifyUpdateError(res?.code, res?.error);
    return {
      ok: false,
      compatible: false,
      code: mapped.code,
      error: res?.error || mapped.messageEs,
      messageEs: mapped.messageEs,
      messageEn: mapped.messageEn,
      requiresPermissionSettings: mapped.requiresPermissionSettings,
    };
  } catch (e: any) {
    const mapped = classifyUpdateError("DOWNLOAD_FAILED", e?.message ? String(e.message) : undefined);
    return {
      ok: false,
      compatible: false,
      code: mapped.code,
      error: mapped.messageEs,
      messageEs: mapped.messageEs,
      messageEn: mapped.messageEn,
      requiresPermissionSettings: false,
    };
  }
}

export async function cancelApkDownload(): Promise<void> {
  if (!isNativeAndroidUpdaterAvailable()) return;
  try {
    await InfdevAppUpdaterPlugin.cancelDownload();
  } catch {}
}
