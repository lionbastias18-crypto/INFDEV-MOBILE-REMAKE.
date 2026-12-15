package com.infdev.voxelengine;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Task;
import com.google.android.play.core.integrity.IntegrityManager;
import com.google.android.play.core.integrity.IntegrityManagerFactory;
import com.google.android.play.core.integrity.IntegrityTokenRequest;
import com.google.android.play.core.integrity.IntegrityTokenResponse;
import java.security.MessageDigest;

@CapacitorPlugin(name = "InfdevAppIntegrity")
public class InfdevAppIntegrityPlugin extends Plugin {

    @PluginMethod
    public void getAppIntegrityInfo(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }

        JSObject ret = new JSObject();
        try {
            PackageManager pm = context.getPackageManager();
            String packageName = context.getPackageName();

            PackageInfo pkgInfo;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkgInfo = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES);
            } else {
                @SuppressWarnings("deprecation")
                PackageInfo legacyInfo = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES);
                pkgInfo = legacyInfo;
            }

            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? pkgInfo.getLongVersionCode()
                : (long) pkgInfo.versionCode;

            String versionName = pkgInfo.versionName != null ? pkgInfo.versionName : "unknown";
            String certSha256 = extractPrimaryCertSha256(pkgInfo);
            String installerPackage = resolveInstallerPackage(pm, packageName);

            ApplicationInfo appInfo = context.getApplicationInfo();
            boolean isDebuggable = appInfo != null && (appInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            boolean isEmulator = detectEmulatorEnvironment();
            boolean playIntegrityAvailable = isPlayIntegritySdkLinked();

            ret.put("platform", "android");
            ret.put("packageName", packageName);
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            ret.put("signingCertSha256", certSha256 != null ? certSha256 : JSONObjectNullFallback());
            ret.put("installerPackage", installerPackage != null ? installerPackage : JSONObjectNullFallback());
            ret.put("isDebuggable", isDebuggable);
            ret.put("isEmulator", isEmulator);
            ret.put("playIntegrityApiAvailable", playIntegrityAvailable);
            ret.put("playIntegrityToken", JSONObjectNullFallback());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to collect Android app integrity info: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void requestPlayIntegrityToken(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }

        String nonce = call.getString("nonce");
        if (nonce == null || nonce.trim().length() < 16) {
            JSObject out = new JSObject();
            out.put("available", isPlayIntegritySdkLinked());
            out.put("token", JSONObjectNullFallback());
            out.put("error", "Valid Base64 server nonce (>= 16 chars) is required.");
            call.resolve(out);
            return;
        }

        try {
            IntegrityManager integrityManager = IntegrityManagerFactory.create(context.getApplicationContext());
            IntegrityTokenRequest.Builder builder = IntegrityTokenRequest.builder().setNonce(nonce.trim());
            Long cloudProjectNumber = null;
            Object rawProjectNum = call.getData() != null ? call.getData().opt("cloudProjectNumber") : null;
            if (rawProjectNum instanceof Number) {
                cloudProjectNumber = ((Number) rawProjectNum).longValue();
            } else if (rawProjectNum instanceof String && !((String) rawProjectNum).trim().isEmpty()) {
                try {
                    cloudProjectNumber = Long.parseLong(((String) rawProjectNum).trim());
                } catch (NumberFormatException ignored) {}
            }
            if (cloudProjectNumber != null && cloudProjectNumber > 0L) {
                builder.setCloudProjectNumber(cloudProjectNumber);
            }

            Task<IntegrityTokenResponse> task = integrityManager.requestIntegrityToken(builder.build());
            task.addOnSuccessListener(response -> {
                JSObject out = new JSObject();
                out.put("available", true);
                out.put("token", response != null && response.token() != null ? response.token() : JSONObjectNullFallback());
                out.put("error", JSONObjectNullFallback());
                call.resolve(out);
            }).addOnFailureListener(err -> {
                JSObject out = new JSObject();
                out.put("available", false);
                out.put("token", JSONObjectNullFallback());
                out.put("error", err != null && err.getMessage() != null ? err.getMessage() : "Play Integrity request failed");
                call.resolve(out);
            });
        } catch (Throwable err) {
            JSObject out = new JSObject();
            out.put("available", false);
            out.put("token", JSONObjectNullFallback());
            out.put("error", err.getMessage() != null ? err.getMessage() : "Play Integrity unavailable on this device");
            call.resolve(out);
        }
    }

    private Object JSONObjectNullFallback() {
        return org.json.JSONObject.NULL;
    }

    private String extractPrimaryCertSha256(PackageInfo pkgInfo) {
        try {
            Signature[] signatures = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                SigningInfo signingInfo = pkgInfo.signingInfo;
                if (signingInfo != null) {
                    signatures = signingInfo.hasMultipleSigners()
                        ? signingInfo.getApkContentsSigners()
                        : signingInfo.getSigningCertificateHistory();
                }
            } else {
                @SuppressWarnings("deprecation")
                Signature[] legacySigs = pkgInfo.signatures;
                signatures = legacySigs;
            }

            if (signatures == null || signatures.length == 0 || signatures[0] == null) {
                return null;
            }
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(signatures[0].toByteArray());
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (Exception ignored) {
            return null;
        }
    }

    private String resolveInstallerPackage(PackageManager pm, String packageName) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                InstallSourceInfo info = pm.getInstallSourceInfo(packageName);
                if (info != null) {
                    String installing = info.getInstallingPackageName();
                    if (installing != null && !installing.isEmpty()) {
                        return installing;
                    }
                    String initiating = info.getInitiatingPackageName();
                    if (initiating != null && !initiating.isEmpty()) {
                        return initiating;
                    }
                }
                return null;
            } else {
                @SuppressWarnings("deprecation")
                String legacyInstaller = pm.getInstallerPackageName(packageName);
                return legacyInstaller;
            }
        } catch (Exception ignored) {
            return null;
        }
    }

    private boolean detectEmulatorEnvironment() {
        String fingerprint = Build.FINGERPRINT != null ? Build.FINGERPRINT : "";
        String model = Build.MODEL != null ? Build.MODEL : "";
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "";
        String brand = Build.BRAND != null ? Build.BRAND : "";
        String device = Build.DEVICE != null ? Build.DEVICE : "";
        String product = Build.PRODUCT != null ? Build.PRODUCT : "";

        return (
            fingerprint.startsWith("generic") ||
            fingerprint.startsWith("unknown") ||
            model.contains("google_sdk") ||
            model.contains("Emulator") ||
            model.contains("Android SDK built for x86") ||
            manufacturer.contains("Genymotion") ||
            (brand.startsWith("generic") && device.startsWith("generic")) ||
            "google_sdk".equals(product) ||
            "sdk_gphone_x86_64".equals(product)
        );
    }

    private boolean isPlayIntegritySdkLinked() {
        try {
            Class.forName("com.google.android.play.core.integrity.IntegrityManagerFactory");
            return true;
        } catch (ClassNotFoundException ignored) {
            return false;
        }
    }
}
