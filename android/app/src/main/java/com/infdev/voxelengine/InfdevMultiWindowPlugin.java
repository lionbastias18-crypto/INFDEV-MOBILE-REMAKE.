package com.infdev.voxelengine;

import android.app.Activity;
import android.content.res.Configuration;
import android.os.Build;
import android.view.View;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "InfdevMultiWindow")
public class InfdevMultiWindowPlugin extends Plugin {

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

    private JSObject buildWindowStateSnapshot(Activity activity) {
        boolean inMultiWindow = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInMultiWindowMode();
        boolean inPictureInPicture = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInPictureInPictureMode();
        Configuration config = activity.getResources() != null ? activity.getResources().getConfiguration() : null;
        int widthDp = config != null ? config.screenWidthDp : 0;
        int heightDp = config != null ? config.screenHeightDp : 0;
        int smallestWidthDp = config != null ? config.smallestScreenWidthDp : 0;

        String windowMode;
        if (inMultiWindow) {
            windowMode = (widthDp > 0 && (widthDp < 420 || heightDp < 440))
                ? "compact_floating"
                : "split_or_floating";
        } else {
            windowMode = "fullscreen";
        }

        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "unknown";
        String mfgLower = manufacturer.toLowerCase(Locale.ROOT);
        boolean isVivoFuntouch = mfgLower.contains("vivo") || mfgLower.contains("iqoo");

        JSObject ret = new JSObject();
        ret.put("inMultiWindow", inMultiWindow);
        ret.put("isInPictureInPicture", inPictureInPicture);
        ret.put("supportsMultiWindow", true);
        ret.put("supportsPictureInPicture", false);
        ret.put("windowMode", windowMode);
        ret.put("widthDp", widthDp);
        ret.put("heightDp", heightDp);
        ret.put("smallestWidthDp", smallestWidthDp);
        ret.put("androidSdkInt", Build.VERSION.SDK_INT);
        ret.put("manufacturer", manufacturer);
        ret.put("isVivoFuntouchDevice", isVivoFuntouch);
        return ret;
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
