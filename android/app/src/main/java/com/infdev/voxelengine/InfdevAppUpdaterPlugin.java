package com.infdev.voxelengine;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "InfdevAppUpdater")
public class InfdevAppUpdaterPlugin extends Plugin {
    private static final String UPDATES_SUBDIR = "apk_updates";
    private static final String UPDATE_FILENAME = "infdev-update.apk";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";
    private static final long MAX_APK_BYTES = 300L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;

    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @Override
    protected void handleOnDestroy() {
        cancelRequested.set(true);
        downloadExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getInstalledAppInfo(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }
        try {
            PackageManager pm = context.getPackageManager();
            String packageName = context.getPackageName();
            PackageInfo pkgInfo = getPackageInfoCompat(pm, packageName);
            long versionCode = extractVersionCode(pkgInfo);
            String versionName = pkgInfo.versionName != null ? pkgInfo.versionName : "unknown";
            List<String> certs = extractCertSha256List(pkgInfo);
            boolean canInstall = canRequestPackageInstallsCompat(context);

            JSObject out = new JSObject();
            out.put("platform", "android");
            out.put("packageName", packageName);
            out.put("versionCode", versionCode);
            out.put("versionName", versionName);
            out.put("signingCertSha256", certs.isEmpty() ? org.json.JSONObject.NULL : certs.get(0));
            out.put("canRequestPackageInstalls", canInstall);
            out.put("androidSdkInt", Build.VERSION.SDK_INT);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Failed to read installed app info: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void canInstallUnknownApps(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }
        JSObject out = new JSObject();
        out.put("granted", canRequestPackageInstallsCompat(context));
        out.put("requiresSettingsAuthorization", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O);
        call.resolve(out);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        Activity activity = getActivity();
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject out = new JSObject();
            out.put("opened", false);
            out.put("granted", true);
            call.resolve(out);
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            if (activity != null && !activity.isFinishing()) {
                activity.startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            }
            JSObject out = new JSObject();
            out.put("opened", true);
            out.put("granted", canRequestPackageInstallsCompat(context));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Unable to open unknown app install settings: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject out = new JSObject();
        out.put("cancelled", true);
        call.resolve(out);
    }

    @PluginMethod
    public void cleanupUpdateCache(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }
        boolean deleted = deleteCachedUpdateFile(context);
        JSObject out = new JSObject();
        out.put("cleaned", deleted);
        call.resolve(out);
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Android context unavailable");
            return;
        }

        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            resolveError(call, "INVALID_URL", "Missing APK download URL.");
            return;
        }
        String urlStr = rawUrl.trim();
        if (!isAllowedDownloadUrl(urlStr)) {
            resolveError(call, "INSECURE_URL", "APK downloads must use HTTPS.");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !canRequestPackageInstallsCompat(context)) {
            resolveError(
                call,
                "PERMISSION_REQUIRED",
                "Android requires user permission to install updates from this app."
            );
            return;
        }

        if (!isDownloading.compareAndSet(false, true)) {
            resolveError(call, "DOWNLOAD_IN_PROGRESS", "An update download is already in progress.");
            return;
        }

        cancelRequested.set(false);
        final String expectedSha256 = normalizeHex(call.getString("expectedSha256"));
        final String expectedCertSha256 = normalizeHex(call.getString("expectedCertSha256"));
        final long expectedVersionCode = call.getData() != null && call.getData().has("expectedVersionCode")
            ? call.getData().optLong("expectedVersionCode", 0L)
            : 0L;

        final Context appContext = context.getApplicationContext();
        downloadExecutor.execute(() -> {
            File targetFile = null;
            HttpURLConnection conn = null;
            try {
                File updatesDir = resolveUpdatesDir(appContext);
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IOException("Could not create APK cache directory.");
                }
                targetFile = new File(updatesDir, UPDATE_FILENAME);
                if (!isPathInsideDir(targetFile, updatesDir)) {
                    throw new SecurityException("Resolved APK path escapes cache directory.");
                }
                if (targetFile.exists()) {
                    // Remove only the previous downloaded installer temp file, never app data
                    //noinspection ResultOfMethodCallIgnored
                    targetFile.delete();
                }

                conn = openValidatedConnection(urlStr);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    resolveError(call, "HTTP_ERROR", "Server returned HTTP " + status + " while downloading APK.");
                    return;
                }

                long contentLength = conn.getContentLengthLong();
                if (contentLength > MAX_APK_BYTES) {
                    resolveError(call, "FILE_TOO_LARGE", "APK exceeds maximum permitted download size.");
                    return;
                }

                MessageDigest fileDigest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0L;
                int lastReportedPercent = -1;
                byte[] buffer = new byte[16 * 1024];

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(targetFile, false)) {
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        if (cancelRequested.get()) {
                            safeDelete(targetFile);
                            resolveError(call, "CANCELLED", "Update download cancelled.");
                            return;
                        }
                        downloaded += read;
                        if (downloaded > MAX_APK_BYTES) {
                            safeDelete(targetFile);
                            resolveError(call, "FILE_TOO_LARGE", "APK exceeded maximum allowed size during download.");
                            return;
                        }
                        out.write(buffer, 0, read);
                        fileDigest.update(buffer, 0, read);

                        int percent = contentLength > 0
                            ? (int) Math.min(100L, Math.round((downloaded * 100.0) / contentLength))
                            : -1;
                        if (percent != lastReportedPercent && (percent == -1 || percent == 100 || percent >= lastReportedPercent + 2)) {
                            lastReportedPercent = percent;
                            emitDownloadProgress(downloaded, contentLength, percent, "downloading");
                        }
                    }
                    out.flush();
                }

                String actualFileSha256 = toLowerHex(fileDigest.digest());
                if (expectedSha256 != null && !expectedSha256.equals(actualFileSha256)) {
                    safeDelete(targetFile);
                    resolveError(call, "CHECKSUM_MISMATCH", "Downloaded APK SHA-256 checksum does not match.");
                    return;
                }

                emitDownloadProgress(downloaded, contentLength, 100, "verifying");

                JSObject compatibility = verifyArchiveAgainstInstalled(
                    appContext,
                    targetFile,
                    expectedVersionCode,
                    expectedCertSha256
                );
                if (!compatibility.optBoolean("compatible", false)) {
                    safeDelete(targetFile);
                    call.resolve(compatibility);
                    return;
                }

                // Launch official user-authorized Android Package Installer via FileProvider
                Uri apkUri = FileProvider.getUriForFile(
                    appContext,
                    appContext.getPackageName() + ".fileprovider",
                    targetFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, APK_MIME_TYPE);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

                Activity currentActivity = getActivity();
                if (currentActivity != null && !currentActivity.isFinishing()) {
                    currentActivity.startActivity(installIntent);
                } else {
                    appContext.startActivity(installIntent);
                }

                compatibility.put("ok", true);
                compatibility.put("status", "installer_launched");
                compatibility.put("sha256", actualFileSha256);
                compatibility.put("bytesDownloaded", downloaded);
                call.resolve(compatibility);
            } catch (ActivityNotFoundException e) {
                safeDelete(targetFile);
                resolveError(call, "INSTALLER_UNAVAILABLE", "Android package installer could not be opened.");
            } catch (SecurityException e) {
                safeDelete(targetFile);
                resolveError(call, "SECURITY_ERROR", e.getMessage() != null ? e.getMessage() : "Security validation failed.");
            } catch (Exception e) {
                safeDelete(targetFile);
                resolveError(call, "DOWNLOAD_FAILED", e.getMessage() != null ? e.getMessage() : "Failed to download or verify APK.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
                isDownloading.set(false);
                cancelRequested.set(false);
            }
        });
    }

    private JSObject verifyArchiveAgainstInstalled(
        Context context,
        File apkFile,
        long expectedVersionCode,
        String expectedCertSha256
    ) {
        JSObject result = new JSObject();
        result.put("compatible", false);
        result.put("ok", false);
        try {
            PackageManager pm = context.getPackageManager();
            String installedPackage = context.getPackageName();
            PackageInfo installedInfo = getPackageInfoCompat(pm, installedPackage);
            long installedVersionCode = extractVersionCode(installedInfo);
            List<String> installedCerts = extractCertSha256List(installedInfo);

            PackageInfo archiveInfo = getArchiveInfoCompat(pm, apkFile.getAbsolutePath());
            if (archiveInfo == null) {
                result.put("code", "INVALID_APK");
                result.put("error", "The downloaded file is not a valid Android APK package.");
                return result;
            }

            String archivePackage = archiveInfo.packageName != null ? archiveInfo.packageName : "";
            long archiveVersionCode = extractVersionCode(archiveInfo);
            String archiveVersionName = archiveInfo.versionName != null ? archiveInfo.versionName : "unknown";
            List<String> archiveCerts = extractCertSha256List(archiveInfo);

            result.put("installedPackage", installedPackage);
            result.put("installedVersionCode", installedVersionCode);
            result.put("archivePackage", archivePackage);
            result.put("archiveVersionCode", archiveVersionCode);
            result.put("archiveVersionName", archiveVersionName);
            result.put("installedCertSha256", installedCerts.isEmpty() ? org.json.JSONObject.NULL : installedCerts.get(0));
            result.put("archiveCertSha256", archiveCerts.isEmpty() ? org.json.JSONObject.NULL : archiveCerts.get(0));

            if (!installedPackage.equals(archivePackage)) {
                result.put("code", "PACKAGE_MISMATCH");
                result.put("error", "APK package name does not match installed app (" + archivePackage + ").");
                return result;
            }

            if (archiveVersionCode <= installedVersionCode) {
                result.put("code", "DOWNGRADE_NOT_ALLOWED");
                result.put(
                    "error",
                    "APK versionCode (" + archiveVersionCode + ") must be higher than installed (" + installedVersionCode + ")."
                );
                return result;
            }

            if (expectedVersionCode > 0L && archiveVersionCode < expectedVersionCode) {
                result.put("code", "VERSION_MISMATCH");
                result.put("error", "Downloaded APK versionCode is older than advertised update.");
                return result;
            }

            if (expectedCertSha256 != null && !archiveCerts.isEmpty() && !archiveCerts.contains(expectedCertSha256)) {
                result.put("code", "SIGNATURE_MISMATCH");
                result.put("error", "Downloaded APK signing certificate does not match the expected release certificate.");
                return result;
            }

            if (!installedCerts.isEmpty() && !archiveCerts.isEmpty()) {
                boolean sharesSigner = false;
                for (String cert : archiveCerts) {
                    if (installedCerts.contains(cert)) {
                        sharesSigner = true;
                        break;
                    }
                }
                if (!sharesSigner) {
                    result.put("code", "SIGNATURE_MISMATCH");
                    result.put(
                        "error",
                        "Downloaded APK is signed with a different certificate than the installed app. Refusing incompatible install to protect your worlds and login session."
                    );
                    return result;
                }
            }

            result.put("compatible", true);
            result.put("code", "COMPATIBLE");
            return result;
        } catch (Exception e) {
            result.put("code", "VERIFY_FAILED");
            result.put("error", e.getMessage() != null ? e.getMessage() : "Could not verify APK archive.");
            return result;
        }
    }

    private HttpURLConnection openValidatedConnection(String initialUrl) throws IOException {
        String currentUrl = initialUrl;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            if (!isAllowedDownloadUrl(currentUrl)) {
                throw new SecurityException("Redirect blocked: APK updates require HTTPS.");
            }
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
            conn.connect();

            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_MOVED_PERM ||
                status == HttpURLConnection.HTTP_MOVED_TEMP ||
                status == HttpURLConnection.HTTP_SEE_OTHER ||
                status == 307 ||
                status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("Empty redirect location.");
                }
                URL next = new URL(url, location.trim());
                currentUrl = next.toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects while downloading APK.");
    }

    private boolean isAllowedDownloadUrl(String rawUrl) {
        try {
            URL parsed = new URL(rawUrl);
            String scheme = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.ROOT) : "";
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.ROOT) : "";
            if ("https".equals(scheme) && !host.isEmpty()) {
                return true;
            }
            return "http".equals(scheme) && ("localhost".equals(host) || "127.0.0.1".equals(host));
        } catch (Exception ignored) {
            return false;
        }
    }

    private PackageInfo getPackageInfoCompat(PackageManager pm, String packageName) throws PackageManager.NameNotFoundException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES);
        }
        @SuppressWarnings("deprecation")
        PackageInfo legacy = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES);
        return legacy;
    }

    private PackageInfo getArchiveInfoCompat(PackageManager pm, String archivePath) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageInfo info = pm.getPackageArchiveInfo(archivePath, PackageManager.GET_SIGNING_CERTIFICATES);
            if (info != null && info.applicationInfo != null) {
                info.applicationInfo.sourceDir = archivePath;
                info.applicationInfo.publicSourceDir = archivePath;
            }
            return info;
        }
        @SuppressWarnings("deprecation")
        PackageInfo legacy = pm.getPackageArchiveInfo(archivePath, PackageManager.GET_SIGNATURES);
        if (legacy != null && legacy.applicationInfo != null) {
            legacy.applicationInfo.sourceDir = archivePath;
            legacy.applicationInfo.publicSourceDir = archivePath;
        }
        return legacy;
    }

    private long extractVersionCode(PackageInfo info) {
        if (info == null) return 0L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        @SuppressWarnings("deprecation")
        int legacy = info.versionCode;
        return legacy;
    }

    private List<String> extractCertSha256List(PackageInfo pkgInfo) {
        List<String> out = new ArrayList<>();
        if (pkgInfo == null) return out;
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
            if (signatures == null) return out;
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (Signature sig : signatures) {
                if (sig == null) continue;
                md.reset();
                byte[] digest = md.digest(sig.toByteArray());
                out.add(toLowerHex(digest));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private boolean canRequestPackageInstallsCompat(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                return context.getPackageManager().canRequestPackageInstalls();
            } catch (Exception ignored) {
                return false;
            }
        }
        return true;
    }

    private File resolveUpdatesDir(Context context) {
        return new File(context.getCacheDir(), UPDATES_SUBDIR);
    }

    private boolean isPathInsideDir(File file, File dir) {
        try {
            String dirPath = dir.getCanonicalPath() + File.separator;
            String filePath = file.getCanonicalPath();
            return filePath.startsWith(dirPath);
        } catch (IOException ignored) {
            return false;
        }
    }

    private boolean deleteCachedUpdateFile(Context context) {
        File f = new File(resolveUpdatesDir(context), UPDATE_FILENAME);
        return safeDelete(f);
    }

    private boolean safeDelete(File file) {
        try {
            return file != null && file.exists() && file.delete();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void emitDownloadProgress(long bytesDownloaded, long totalBytes, int percent, String stage) {
        JSObject data = new JSObject();
        data.put("bytesDownloaded", bytesDownloaded);
        data.put("totalBytes", totalBytes);
        data.put("percent", percent);
        data.put("stage", stage);
        notifyListeners("updateDownloadProgress", data);
    }

    private void resolveError(PluginCall call, String code, String message) {
        JSObject out = new JSObject();
        out.put("ok", false);
        out.put("compatible", false);
        out.put("code", code);
        out.put("error", message);
        call.resolve(out);
    }

    private String normalizeHex(String raw) {
        if (raw == null) return null;
        String clean = raw.replace(":", "").trim().toLowerCase(Locale.ROOT);
        return clean.matches("^[0-9a-f]{64}$") ? clean : null;
    }

    private String toLowerHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
