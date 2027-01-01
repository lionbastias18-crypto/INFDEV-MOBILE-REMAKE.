package com.infdev.voxelengine;

import android.app.ActivityOptions;
import android.app.Dialog;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import androidx.window.layout.WindowMetrics;
import androidx.window.layout.WindowMetricsCalculator;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.PluginHandle;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    private static final String FIREBASE_AUTH_HOST = "scenic-beaker-7nzsc.firebaseapp.com";
    private Dialog activeAuthDialog = null;
    private WebView activePopupWebView = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(InfdevWebViewerPlugin.class);
        registerPlugin(InfdevAppIntegrityPlugin.class);
        registerPlugin(InfdevMultiWindowPlugin.class);
        registerPlugin(InfdevAppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        if (getWindow() != null) {
            getWindow().getDecorView().setBackgroundColor(Color.parseColor("#09090b"));
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                getWindow().setAttributes(lp);
            }
            applyImmersiveMode();
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            final WebView mainWebView = getBridge().getWebView();
            mainWebView.setBackgroundColor(Color.parseColor("#09090b"));
            mainWebView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

            ViewCompat.setOnApplyWindowInsetsListener(mainWebView, (view, windowInsets) -> {
                if (isInMultiWindowModeCompat()) {
                    Insets sysBars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    view.setPadding(sysBars.left, sysBars.top, sysBars.right, sysBars.bottom);
                } else {
                    view.setPadding(0, 0, 0, 0);
                }
                return windowInsets;
            });

            configureOAuthFriendlyWebView(mainWebView, true);

            getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri url = request != null ? request.getUrl() : null;
                    if (isFirebaseNetworkAuthUrl(url)) {
                        // Bypass Capacitor local asset server so /__/auth/* & /__/firebase/* load live from Firebase
                        return null;
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    if (url != null && (url.contains(FIREBASE_AUTH_HOST) || url.contains("accounts.google.com"))) {
                        flushCookiesSafely();
                    }
                    if (isDisallowedUserAgentUrl(url)) {
                        notifyAndroidOAuthError("auth/disallowed-useragent");
                        view.post(() -> view.loadUrl("https://" + FIREBASE_AUTH_HOST + "/"));
                    }
                }
            });

            mainWebView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public boolean onCreateWindow(
                    WebView view,
                    boolean isDialog,
                    boolean isUserGesture,
                    Message resultMsg
                ) {
                    if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                        return false;
                    }
                    openOAuthPopupDialog(resultMsg);
                    return true;
                }

                @Override
                public void onCloseWindow(WebView window) {
                    dismissAuthPopupDialog();
                    super.onCloseWindow(window);
                }
            });
        }
    }

    private void configureOAuthFriendlyWebView(WebView targetWebView, boolean enableZoomSupport) {
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(targetWebView, true);

        WebSettings settings = targetWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        if (enableZoomSupport) {
            settings.setSupportZoom(false);
        }

        // Prevent Google OAuth 403 disallowed_useragent inside Android WebView
        String currentUa = settings.getUserAgentString();
        if (currentUa != null && !currentUa.isEmpty()) {
            String sanitizedUa = currentUa
                .replaceAll(";\\s*wv\\b", "")
                .replaceAll("Version/\\d+\\.\\d+\\s*", "");
            settings.setUserAgentString(sanitizedUa);
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, Collections.emptySet());
        }
    }

    private boolean isFirebaseNetworkAuthUrl(Uri url) {
        if (url == null) return false;
        String host = url.getHost();
        String path = url.getPath();
        if (host == null || path == null) return false;
        if (!FIREBASE_AUTH_HOST.equalsIgnoreCase(host)) return false;
        return (
            path.startsWith("/__/auth/") ||
            path.startsWith("/__/firebase/") ||
            path.startsWith("/.well-known/")
        );
    }

    private boolean isDisallowedUserAgentUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase();
        return (
            lower.contains("accounts.google.com") &&
            (lower.contains("disallowed_useragent") || lower.contains("v3/signin/rejected"))
        );
    }

    private void notifyAndroidOAuthError(final String code) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView mainWebView = getBridge().getWebView();
        mainWebView.post(() -> {
            String safeCode = code.replace("'", "");
            mainWebView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('android-oauth-error', { detail: { code: '" + safeCode + "' } }));",
                null
            );
        });
    }

    private void openOAuthPopupDialog(Message resultMsg) {
        dismissAuthPopupDialog();

        final Dialog dialog = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#09090b"));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(Color.parseColor("#18181b"));
        int padH = (int) (14 * getResources().getDisplayMetrics().density);
        int padV = (int) (10 * getResources().getDisplayMetrics().density);
        header.setPadding(padH, padV, padH, padV);

        TextView titleView = new TextView(this);
        titleView.setText("Google Sign-In");
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(14);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        header.addView(titleView, titleLp);

        TextView closeBtn = new TextView(this);
        closeBtn.setText("✕");
        closeBtn.setTextColor(Color.parseColor("#e4e4e7"));
        closeBtn.setTextSize(18);
        closeBtn.setPadding(padH, 4, padH, 4);
        closeBtn.setOnClickListener(v -> dismissAuthPopupDialog());
        header.addView(closeBtn);

        final WebView popupWebView = new WebView(this);
        popupWebView.setBackgroundColor(Color.WHITE);
        configureOAuthFriendlyWebView(popupWebView, false);

        popupWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    return true;
                } catch (Exception ignored) {
                    return true;
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                flushCookiesSafely();
                if (isDisallowedUserAgentUrl(url)) {
                    notifyAndroidOAuthError("auth/disallowed-useragent");
                    dismissAuthPopupDialog();
                }
            }

            @Override
            public void onReceivedHttpError(
                WebView view,
                WebResourceRequest request,
                WebResourceResponse errorResponse
            ) {
                super.onReceivedHttpError(view, request, errorResponse);
                if (
                    request != null &&
                    request.isForMainFrame() &&
                    errorResponse != null &&
                    errorResponse.getStatusCode() == 403 &&
                    request.getUrl() != null &&
                    request.getUrl().toString().contains("accounts.google.com")
                ) {
                    notifyAndroidOAuthError("auth/disallowed-useragent");
                    dismissAuthPopupDialog();
                }
            }
        });

        popupWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onCloseWindow(WebView window) {
                dismissAuthPopupDialog();
            }
        });

        FrameLayout webContainer = new FrameLayout(this);
        webContainer.addView(
            popupWebView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        root.addView(
            header,
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        );
        root.addView(
            webContainer,
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        );

        dialog.setContentView(root);
        dialog.setCancelable(true);
        dialog.setOnDismissListener(d -> {
            if (activePopupWebView != null) {
                try {
                    activePopupWebView.stopLoading();
                    activePopupWebView.removeAllViews();
                    activePopupWebView.destroy();
                } catch (Exception ignored) {}
                activePopupWebView = null;
            }
            if (activeAuthDialog == dialog) {
                activeAuthDialog = null;
            }
            CookieManager.getInstance().flush();
        });

        activeAuthDialog = dialog;
        activePopupWebView = popupWebView;
        dialog.show();

        WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
        transport.setWebView(popupWebView);
        resultMsg.sendToTarget();
    }

    private void dismissAuthPopupDialog() {
        if (activeAuthDialog != null) {
            Dialog d = activeAuthDialog;
            activeAuthDialog = null;
            try {
                if (d.isShowing()) {
                    d.dismiss();
                }
            } catch (Exception ignored) {}
        }
    }

    private boolean isWebViewSuspended = false;
    private final Handler bgPauseHandler = new Handler(Looper.getMainLooper());
    private Runnable pendingWebViewPauseRunnable = null;

    private boolean isInMultiWindowModeCompat() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInMultiWindowMode();
    }

    private void cancelPendingWebViewPause() {
        if (pendingWebViewPauseRunnable != null) {
            bgPauseHandler.removeCallbacks(pendingWebViewPauseRunnable);
            pendingWebViewPauseRunnable = null;
        }
    }

    private void suspendWebViewForBackground(boolean pauseTimersAndJs) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        webView.evaluateJavascript(
            "window.dispatchEvent(new Event('app-background'));",
            null
        );
        flushCookiesSafely();
        boolean authDialogActive = activeAuthDialog != null && activeAuthDialog.isShowing();
        if (pauseTimersAndJs && !authDialogActive && !isWebViewSuspended && pendingWebViewPauseRunnable == null) {
            pendingWebViewPauseRunnable = () -> {
                pendingWebViewPauseRunnable = null;
                if (activeAuthDialog != null && activeAuthDialog.isShowing()) return;
                if (getBridge() == null || getBridge().getWebView() == null) return;
                if (!isWebViewSuspended) {
                    isWebViewSuspended = true;
                    final WebView target = getBridge().getWebView();
                    target.onPause();
                    target.pauseTimers();
                }
            };
            // Brief window so JS emergency save, cookie persistence, and MCP background beacon complete cleanly
            bgPauseHandler.postDelayed(pendingWebViewPauseRunnable, 160);
        }
    }

    private void resumeWebViewFromBackground() {
        boolean hadPendingPause = pendingWebViewPauseRunnable != null;
        cancelPendingWebViewPause();
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        if (isWebViewSuspended || hadPendingPause) {
            isWebViewSuspended = false;
            webView.onResume();
            webView.resumeTimers();
        } else {
            webView.onResume();
        }
        webView.post(() -> webView.evaluateJavascript(
            "window.dispatchEvent(new Event('app-foreground'));",
            null
        ));
    }

    @Override
    public void onStart() {
        super.onStart();
        resumeWebViewFromBackground();
        dispatchMultiWindowStateToWebView(
            isInMultiWindowModeCompat(),
            getResources() != null ? getResources().getConfiguration() : null
        );
    }

    @Override
    public void onTopResumedActivityChanged(boolean isTopResumedActivity) {
        super.onTopResumedActivityChanged(isTopResumedActivity);
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        if (isTopResumedActivity) {
            resumeWebViewFromBackground();
            webView.post(() -> webView.evaluateJavascript(
                "window.dispatchEvent(new Event('app-multiwindow-focus'));",
                null
            ));
            applyImmersiveMode();
        } else if (isInMultiWindowModeCompat()) {
            webView.post(() -> webView.evaluateJavascript(
                "window.dispatchEvent(new Event('app-multiwindow-blur'));",
                null
            ));
        }
    }

    @Override
    public void onPause() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            if (isInMultiWindowModeCompat()) {
                // In split-screen / Funtouch floating window, losing focus keeps the window visible:
                // notify JS for safe emergency flush without halting visible split-screen rendering.
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('app-multiwindow-blur'));",
                    null
                );
            } else {
                suspendWebViewForBackground(true);
            }
        }
        flushCookiesSafely();
        super.onPause();
    }

    @Override
    public void onStop() {
        suspendWebViewForBackground(true);
        flushCookiesSafely();
        super.onStop();
    }

    @Override
    public void onResume() {
        super.onResume();
        resumeWebViewFromBackground();
        dispatchMultiWindowStateToWebView(
            isInMultiWindowModeCompat(),
            getResources() != null ? getResources().getConfiguration() : null
        );
        applyImmersiveMode();
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (getBridge() != null) {
            PluginHandle viewerHandle = getBridge().getPlugin("InfdevWebViewer");
            if (viewerHandle != null && viewerHandle.getInstance() instanceof InfdevWebViewerPlugin) {
                ((InfdevWebViewerPlugin) viewerHandle.getInstance()).handleTrimMemory(level);
            }
            if (getBridge().getWebView() != null) {
                final WebView webView = getBridge().getWebView();
                final int lvl = level;
                webView.post(() -> webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('app-trim-memory', { detail: { level: " + lvl + " } }));",
                    null
                ));
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null) {
            setIntent(intent);
        }
        resumeWebViewFromBackground();
        dispatchMultiWindowStateToWebView(
            isInMultiWindowModeCompat(),
            getResources() != null ? getResources().getConfiguration() : null
        );
        applyImmersiveMode();
    }

    @Override
    public void onMultiWindowModeChanged(boolean isInMultiWindowMode, Configuration newConfig) {
        super.onMultiWindowModeChanged(isInMultiWindowMode, newConfig);
        dispatchMultiWindowStateToWebView(isInMultiWindowMode, newConfig);
        applyImmersiveMode();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        dispatchMultiWindowStateToWebView(isInMultiWindowModeCompat(), newConfig);
        applyImmersiveMode();
    }

    private void dispatchMultiWindowStateToWebView(boolean inMultiWindow, Configuration config) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView webView = getBridge().getWebView();
        DisplayMetrics dm = getResources() != null ? getResources().getDisplayMetrics() : null;
        float density = (dm != null && dm.density > 0f) ? dm.density : 1f;

        int resolvedBoundsW = dm != null ? dm.widthPixels : 0;
        int resolvedBoundsH = dm != null ? dm.heightPixels : 0;
        try {
            WindowMetrics currentMetrics = WindowMetricsCalculator.getOrCreate().computeCurrentWindowMetrics(this);
            Rect bounds = currentMetrics.getBounds();
            if (bounds.width() > 0 && bounds.height() > 0) {
                resolvedBoundsW = bounds.width();
                resolvedBoundsH = bounds.height();
            }
        } catch (Throwable ignored) {}

        final int boundsWidthPx = resolvedBoundsW;
        final int boundsHeightPx = resolvedBoundsH;
        final int widthDp = boundsWidthPx > 0
            ? Math.round(boundsWidthPx / density)
            : (config != null ? config.screenWidthDp : 0);
        final int heightDp = boundsHeightPx > 0
            ? Math.round(boundsHeightPx / density)
            : (config != null ? config.screenHeightDp : 0);
        final String orientation = boundsWidthPx > 0 && boundsHeightPx > 0
            ? (boundsWidthPx > boundsHeightPx ? "landscape" : "portrait")
            : ((config != null && config.orientation == Configuration.ORIENTATION_LANDSCAPE) ? "landscape" : "portrait");

        final String windowMode;
        if (inMultiWindow) {
            windowMode = (widthDp > 0 && (widthDp < 440 || heightDp < 460))
                ? "compact_floating"
                : "split_or_floating";
        } else {
            windowMode = "fullscreen";
        }

        PluginHandle mwHandle = getBridge().getPlugin("InfdevMultiWindow");
        if (mwHandle != null && mwHandle.getInstance() instanceof InfdevMultiWindowPlugin) {
            ((InfdevMultiWindowPlugin) mwHandle.getInstance()).emitWindowStateUpdate();
        }

        webView.post(() -> {
            webView.requestLayout();
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('app-multiwindow', { detail: { inMultiWindow: " + inMultiWindow +
                ", widthDp: " + widthDp +
                ", heightDp: " + heightDp +
                ", boundsWidthPx: " + boundsWidthPx +
                ", boundsHeightPx: " + boundsHeightPx +
                ", orientation: '" + orientation + "'" +
                ", windowMode: '" + windowMode + "' } }));" +
                "window.dispatchEvent(new Event('resize'));",
                null
            );
        });
    }

    private void flushCookiesSafely() {
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        if (!isWebViewSuspended && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('app-background'));",
                    null
                );
            } catch (Exception ignored) {}
        }
        flushCookiesSafely();
        dismissAuthPopupDialog();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveMode();
        }
    }

    public void applyImmersiveModePublic() {
        applyImmersiveMode();
    }

    public boolean tryRequestFullscreenExitMultiWindow() {
        applyImmersiveMode();
        if (!isInMultiWindowModeCompat()) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                Intent intent = new Intent(this, MainActivity.class);
                intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                ActivityOptions options = ActivityOptions.makeBasic();
                options.setLaunchBounds(null);
                startActivity(intent, options.toBundle());
                return true;
            } catch (Exception ignored) {}
        }
        return false;
    }

    private void applyImmersiveMode() {
        if (getWindow() == null) return;
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            boolean inMultiWindow = isInMultiWindowModeCompat();
            if (inMultiWindow) {
                controller.show(WindowInsetsCompat.Type.systemBars());
            } else {
                controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
                controller.hide(WindowInsetsCompat.Type.systemBars());
            }
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
            ViewCompat.requestApplyInsets(getBridge().getWebView());
        }
    }
}
