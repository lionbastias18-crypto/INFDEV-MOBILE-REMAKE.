package com.infdev.voxelengine;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.View;
import androidx.core.content.ContextCompat;
import androidx.core.util.Consumer;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import androidx.window.layout.WindowMetrics;
import androidx.window.layout.WindowMetricsCalculator;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "InfdevMultiWindow")
public class InfdevMultiWindowPlugin extends Plugin {
    private WindowInfoTrackerCallbackAdapter windowInfoAdapter = null;
    private Consumer<WindowLayoutInfo> layoutInfoConsumer = null;
    private volatile int lastDisplayFeaturesCount = 0;

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        registerWindowLayoutListener();
    }

    @Override
    protected void handleOnStop() {
        unregisterWindowLayoutListener();
        super.handleOnStop();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterWindowLayoutListener();
        super.handleOnDestroy();
    }

    private void registerWindowLayoutListener() {
        Activity activity = getActivity();
        if (activity == null || layoutInfoConsumer != null) return;
        try {
            WindowInfoTracker tracker = WindowInfoTracker.getOrCreate(activity);
            windowInfoAdapter = new WindowInfoTrackerCallbackAdapter(tracker);
            layoutInfoConsumer = windowLayoutInfo -> {
                if (windowLayoutInfo != null && windowLayoutInfo.getDisplayFeatures() != null) {
                    lastDisplayFeaturesCount = windowLayoutInfo.getDisplayFeatures().size();
                } else {
                    lastDisplayFeaturesCount = 0;
                }
                emitWindowStateUpdate();
            };
            windowInfoAdapter.addWindowLayoutInfoListener(
                activity,
                ContextCompat.getMainExecutor(activity),
                layoutInfoConsumer
            );
        } catch (Throwable ignored) {
            windowInfoAdapter = null;
            layoutInfoConsumer = null;
        }
    }

    private void unregisterWindowLayoutListener() {
        if (windowInfoAdapter != null && layoutInfoConsumer != null) {
            try {
                windowInfoAdapter.removeWindowLayoutInfoListener(layoutInfoConsumer);
            } catch (Throwable ignored) {}
        }
        layoutInfoConsumer = null;
        windowInfoAdapter = null;
    }

    public void emitWindowStateUpdate() {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        try {
            JSObject snapshot = buildWindowStateSnapshot(activity);
            notifyListeners("windowStateChanged", snapshot, true);
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getWindowModeState(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android activity unavailable");
            return;
        }

        JSObject ret = buildWindowStateSnapshot(activity);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestFullscreenMode(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                call.reject("Activity is closing");
                return;
            }

            if (activity instanceof MainActivity) {
                ((MainActivity) activity).tryRequestFullscreenExitMultiWindow();
            }

            View decor = activity.getWindow() != null ? activity.getWindow().getDecorView() : null;
            if (decor == null) {
                JSObject out = buildFullscreenResponse(activity);
                call.resolve(out);
                return;
            }

            decor.postDelayed(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) {
                    call.reject("Activity closed during window transition");
                    return;
                }
                if (activity instanceof MainActivity) {
                    ((MainActivity) activity).applyImmersiveModePublic();
                }
                call.resolve(buildFullscreenResponse(activity));
            }, 140L);
        });
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Android activity unavailable");
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", activity.getPackageName(), null));
            activity.startActivity(intent);
            JSObject out = new JSObject();
            out.put("opened", true);
            call.resolve(out);
        } catch (Exception ex) {
            call.reject("Unable to open system app settings: " + ex.getMessage(), ex);
        }
    }

    public JSObject buildWindowStateSnapshot(Activity activity) {
        boolean inMultiWindow = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInMultiWindowMode();
        boolean inPictureInPicture = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInPictureInPictureMode();
        Configuration config = activity.getResources() != null ? activity.getResources().getConfiguration() : null;
        DisplayMetrics dm = activity.getResources() != null ? activity.getResources().getDisplayMetrics() : null;
        float density = (dm != null && dm.density > 0f) ? dm.density : 1f;

        int boundsWidthPx = dm != null ? dm.widthPixels : 0;
        int boundsHeightPx = dm != null ? dm.heightPixels : 0;
        int maxBoundsWidthPx = boundsWidthPx;
        int maxBoundsHeightPx = boundsHeightPx;

        try {
            WindowMetrics currentMetrics = WindowMetricsCalculator.getOrCreate().computeCurrentWindowMetrics(activity);
            Rect bounds = currentMetrics.getBounds();
            if (bounds.width() > 0 && bounds.height() > 0) {
                boundsWidthPx = bounds.width();
                boundsHeightPx = bounds.height();
            }
            WindowMetrics maxMetrics = WindowMetricsCalculator.getOrCreate().computeMaximumWindowMetrics(activity);
            Rect maxBounds = maxMetrics.getBounds();
            if (maxBounds.width() > 0 && maxBounds.height() > 0) {
                maxBoundsWidthPx = maxBounds.width();
                maxBoundsHeightPx = maxBounds.height();
            }
        } catch (Throwable ignored) {}

        int widthDp = boundsWidthPx > 0
            ? Math.round(boundsWidthPx / density)
            : (config != null ? config.screenWidthDp : 0);
        int heightDp = boundsHeightPx > 0
            ? Math.round(boundsHeightPx / density)
            : (config != null ? config.screenHeightDp : 0);
        int smallestWidthDp = config != null && config.smallestScreenWidthDp > 0
            ? config.smallestScreenWidthDp
            : Math.min(widthDp, heightDp);

        String windowMode;
        if (inMultiWindow) {
            windowMode = (widthDp > 0 && (widthDp < 440 || heightDp < 460))
                ? "compact_floating"
                : "split_or_floating";
        } else {
            windowMode = "fullscreen";
        }

        String orientation;
        if (boundsWidthPx > 0 && boundsHeightPx > 0) {
            orientation = boundsWidthPx > boundsHeightPx ? "landscape" : "portrait";
        } else if (config != null && config.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            orientation = "landscape";
        } else {
            orientation = "portrait";
        }

        double aspectRatio = boundsHeightPx > 0
            ? Math.round(((double) boundsWidthPx / (double) boundsHeightPx) * 1000.0) / 1000.0
            : 1.0;

        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "unknown";
        String mfgLower = manufacturer.toLowerCase(Locale.ROOT);
        boolean isVivoFuntouch = mfgLower.contains("vivo") || mfgLower.contains("iqoo");

        String resolvedLaunchMode = resolveActivityLaunchMode(activity);

        JSObject ret = new JSObject();
        ret.put("inMultiWindow", inMultiWindow);
        ret.put("isInPictureInPicture", inPictureInPicture);
        ret.put("supportsMultiWindow", true);
        ret.put("supportsPictureInPicture", false);
        ret.put("windowMode", windowMode);
        ret.put("launchMode", resolvedLaunchMode);
        ret.put("boundsWidthPx", boundsWidthPx);
        ret.put("boundsHeightPx", boundsHeightPx);
        ret.put("maxBoundsWidthPx", maxBoundsWidthPx);
        ret.put("maxBoundsHeightPx", maxBoundsHeightPx);
        ret.put("widthDp", widthDp);
        ret.put("heightDp", heightDp);
        ret.put("smallestWidthDp", smallestWidthDp);
        ret.put("density", Math.round(density * 100.0f) / 100.0f);
        ret.put("aspectRatio", aspectRatio);
        ret.put("orientation", orientation);
        ret.put("displayFeaturesCount", lastDisplayFeaturesCount);
        ret.put("androidSdkInt", Build.VERSION.SDK_INT);
        ret.put("manufacturer", manufacturer);
        ret.put("isVivoFuntouchDevice", isVivoFuntouch);
        return ret;
    }

    private String resolveActivityLaunchMode(Activity activity) {
        try {
            PackageManager pm = activity.getPackageManager();
            ActivityInfo info = pm.getActivityInfo(activity.getComponentName(), 0);
            switch (info.launchMode) {
                case ActivityInfo.LAUNCH_SINGLE_TOP:
                    return "singleTop";
                case ActivityInfo.LAUNCH_SINGLE_TASK:
                    return "singleTask";
                case ActivityInfo.LAUNCH_SINGLE_INSTANCE:
                    return "singleInstance";
                case ActivityInfo.LAUNCH_SINGLE_INSTANCE_PER_TASK:
                    return "singleInstancePerTask";
                default:
                    return "standard";
            }
        } catch (Throwable ignored) {
            return "singleTop";
        }
    }

    private JSObject buildFullscreenResponse(Activity activity) {
        boolean stillMultiWindow = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInMultiWindowMode();
        JSObject out = buildWindowStateSnapshot(activity);
        out.put("fullscreenActive", !stillMultiWindow);
        out.put("requiresSystemWindowControl", stillMultiWindow);
        if (stillMultiWindow) {
            out.put(
                "messageEs",
                "La ventana emergente la gestiona Android/Funtouch OS. Toca el botón expandir del marco de la ventana para volver a pantalla completa."
            );
            out.put(
                "messageEn",
                "Floating window bounds are controlled by Android/Funtouch OS. Tap the window frame maximize control to return to fullscreen."
            );
        } else {
            out.put("messageEs", "Pantalla completa restaurada.");
            out.put("messageEn", "Fullscreen restored.");
        }
        return out;
    }
}
