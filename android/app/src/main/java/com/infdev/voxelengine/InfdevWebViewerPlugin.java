package com.infdev.voxelengine;

import android.app.Dialog;
import android.content.ComponentCallbacks2;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Message;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Collections;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "InfdevWebViewer")
public class InfdevWebViewerPlugin extends Plugin {

    private static final int MAX_CONSOLE_MESSAGE_CHARS = 240;

    private FrameLayout overlayHost = null;
    private WebView externalWebView = null;
    private Dialog popupDialog = null;
    private WebView popupWebView = null;

    private String currentUrl = "";
    private String currentTitle = "";
    private int currentProgress = 0;
    private boolean isLoading = false;
    private boolean isVisible = true;
    private volatile long navigationGeneration = 0L;

    private float lastX = 0f;
    private float lastY = 0f;
    private float lastWidth = 0f;
    private float lastHeight = 0f;
    private float lastViewportWidth = 0f;
    private float lastViewportHeight = 0f;

    private int appliedLeftPx = -1;
    private int appliedTopPx = -1;
    private int appliedWidthPx = -1;
    private int appliedHeightPx = -1;
    private boolean appliedVisible = false;

    @PluginMethod
    public void open(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String safeUrl = sanitizePublicHttpUrl(rawUrl);
        if (safeUrl == null) {
            call.reject("Blocked or invalid URL. Only public http:// and https:// URLs are allowed.");
            return;
        }

        final float x = getFloatArg(call, "x", 0f);
        final float y = getFloatArg(call, "y", 0f);
        final float width = getFloatArg(call, "width", 0f);
        final float height = getFloatArg(call, "height", 0f);
        final float viewportWidth = getFloatArg(call, "viewportWidth", 0f);
        final float viewportHeight = getFloatArg(call, "viewportHeight", 0f);
        final boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));

        if (getBridge() == null) {
            call.reject("Capacitor bridge unavailable.");
            return;
        }

        getBridge().executeOnMainThread(() -> {
            try {
                ensureOverlayAndWebView();
                navigationGeneration += 1L;
                isVisible = visible;
                applyBoundsInternal(x, y, width, height, viewportWidth, viewportHeight, visible);
                currentUrl = safeUrl;
                currentTitle = safeUrl;
                currentProgress = 5;
                isLoading = true;
                emitNavigationState();
                externalWebView.loadUrl(safeUrl);

                JSObject res = buildStatePayload();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Failed to open Chromium WebView: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void navigate(PluginCall call) {
        final String rawUrl = call.getString("url", "");
        final String safeUrl = sanitizePublicHttpUrl(rawUrl);
        if (safeUrl == null) {
            call.reject("Blocked or invalid URL.");
            return;
        }
        if (getBridge() == null) {
            call.reject("Capacitor bridge unavailable.");
            return;
        }

        getBridge().executeOnMainThread(() -> {
            if (externalWebView == null) {
                ensureOverlayAndWebView();
            }
            navigationGeneration += 1L;
            applyBoundsInternal(lastX, lastY, lastWidth, lastHeight, lastViewportWidth, lastViewportHeight, isVisible);
            currentUrl = safeUrl;
            currentProgress = 5;
            isLoading = true;
            emitNavigationState();
            externalWebView.loadUrl(safeUrl);
            call.resolve(buildStatePayload());
        });
    }

    @PluginMethod
    public void updateBounds(PluginCall call) {
        final float x = getFloatArg(call, "x", lastX);
        final float y = getFloatArg(call, "y", lastY);
        final float width = getFloatArg(call, "width", lastWidth);
        final float height = getFloatArg(call, "height", lastHeight);
        final float viewportWidth = getFloatArg(call, "viewportWidth", lastViewportWidth);
        final float viewportHeight = getFloatArg(call, "viewportHeight", lastViewportHeight);
        final boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", isVisible));

        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            isVisible = visible;
            applyBoundsInternal(x, y, width, height, viewportWidth, viewportHeight, visible);
            call.resolve();
        });
    }

    @PluginMethod
    public void setVisible(PluginCall call) {
        final boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            isVisible = visible;
            applyVisibilityInternal(visible);
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            boolean navigated = false;
            if (externalWebView != null && externalWebView.canGoBack()) {
                externalWebView.goBack();
                navigated = true;
            }
            JSObject res = buildStatePayload();
            res.put("navigated", navigated);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            boolean navigated = false;
            if (externalWebView != null && externalWebView.canGoForward()) {
                externalWebView.goForward();
                navigated = true;
            }
            JSObject res = buildStatePayload();
            res.put("navigated", navigated);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            if (externalWebView != null) {
                isLoading = true;
                currentProgress = 5;
                emitNavigationState();
                externalWebView.reload();
            }
            call.resolve(buildStatePayload());
        });
    }

    @PluginMethod
    public void stopLoading(PluginCall call) {
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            if (externalWebView != null) {
                externalWebView.stopLoading();
                isLoading = false;
                currentProgress = 100;
                emitNavigationState();
            }
            call.resolve(buildStatePayload());
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        if (getBridge() == null) {
            call.resolve();
            return;
        }

        getBridge().executeOnMainThread(() -> {
            destroyExternalWebViewInternal();
            call.resolve();
        });
    }

    @PluginMethod
    public void getState(PluginCall call) {
        if (getBridge() == null) {
            call.resolve(buildStatePayload());
            return;
        }

        getBridge().executeOnMainThread(() -> call.resolve(buildStatePayload()));
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (externalWebView != null) {
            externalWebView.onPause();
        }
        if (popupWebView != null) {
            popupWebView.onPause();
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (externalWebView != null) {
            externalWebView.onResume();
        }
        if (popupWebView != null) {
            popupWebView.onResume();
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyExternalWebViewInternal();
        super.handleOnDestroy();
    }

    public void handleTrimMemory(int level) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN && getBridge() != null) {
            getBridge().executeOnMainThread(() -> {
                if (externalWebView != null && !isVisible) {
                    // Trim volatile decoded resources without discarding disk cookies/auth
                    externalWebView.clearCache(false);
                }
            });
        }
    }

    private void ensureOverlayAndWebView() {
        if (externalWebView != null && overlayHost != null) {
            return;
        }

        WebView mainWebView = getBridge() != null ? getBridge().getWebView() : null;
        if (mainWebView == null || !(mainWebView.getParent() instanceof ViewGroup)) {
            throw new IllegalStateException("Main Capacitor container view is unavailable.");
        }

        ViewGroup rootParent = (ViewGroup) mainWebView.getParent();
        if (overlayHost == null) {
            overlayHost = new FrameLayout(getContext());
            overlayHost.setClickable(false);
            overlayHost.setFocusable(false);
            overlayHost.setBackgroundColor(Color.TRANSPARENT);
            rootParent.addView(
                overlayHost,
                new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
        }

        externalWebView = new WebView(getContext());
        externalWebView.setBackgroundColor(Color.WHITE);
        // Use native Chromium GPU compositor (LAYER_TYPE_HARDWARE breaks top-layer <dialog>/touch hit-testing on Android WebView)
        externalWebView.setLayerType(View.LAYER_TYPE_NONE, null);
        externalWebView.setFocusable(true);
        externalWebView.setFocusableInTouchMode(true);
        externalWebView.setClickable(true);
        externalWebView.setOnTouchListener((v, event) -> {
            if (event != null && event.getAction() == MotionEvent.ACTION_DOWN && !v.hasFocus()) {
                v.requestFocus();
            }
            return false;
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            externalWebView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
        }

        configureIsolatedBrowserWebView(externalWebView, true);

        externalWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri == null) return true;
                String validated = sanitizePublicHttpUrl(uri.toString());
                if (validated == null) {
                    emitLoadError(
                        uri.toString(),
                        -10,
                        "Esquema o destino bloqueado por política de aislamiento INFDEV.",
                        false,
                        request.isForMainFrame()
                    );
                    return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (view != externalWebView) return;
                currentUrl = url != null ? url : currentUrl;
                isLoading = true;
                if (currentProgress < 10) {
                    currentProgress = 10;
                }
                emitNavigationState();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (view != externalWebView) return;
                if (url != null && !url.isEmpty()) {
                    currentUrl = url;
                }
                String pageTitle = view.getTitle();
                if (pageTitle != null && !pageTitle.isEmpty()) {
                    currentTitle = pageTitle;
                }
                isLoading = false;
                currentProgress = 100;
                emitNavigationState();
                inspectPageMetadataReadOnly(view, currentUrl, navigationGeneration);
                CookieManager.getInstance().flush();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                super.doUpdateVisitedHistory(view, url, isReload);
                if (view != externalWebView) return;
                // Synchronizes React/Vue/Angular History API pushState/replaceState changes
                if (url != null && !url.isEmpty() && !"about:blank".equals(url)) {
                    currentUrl = url;
                }
                emitNavigationState();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (view != externalWebView) return;
                if (request != null) {
                    boolean isMain = request.isForMainFrame();
                    if (isMain) {
                        isLoading = false;
                    }
                    CharSequence desc = error != null ? error.getDescription() : "Error de carga";
                    int code = error != null ? error.getErrorCode() : -1;
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                    emitLoadError(
                        failingUrl,
                        code,
                        desc != null ? desc.toString() : "Error de red",
                        false,
                        isMain
                    );
                    if (isMain) {
                        emitNavigationState();
                    }
                }
            }

            @Override
            public void onReceivedHttpError(
                WebView view,
                WebResourceRequest request,
                WebResourceResponse errorResponse
            ) {
                super.onReceivedHttpError(view, request, errorResponse);
                if (view != externalWebView) return;
                if (request != null && errorResponse != null) {
                    int statusCode = errorResponse.getStatusCode();
                    if (statusCode >= 400) {
                        String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                        emitLoadError(
                            failingUrl,
                            statusCode,
                            "Error HTTP " + statusCode,
                            true,
                            request.isForMainFrame()
                        );
                    }
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean crashed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null && detail.didCrash();
                emitLoadError(
                    currentUrl,
                    crashed ? -1001 : -1002,
                    "El motor Chromium reinició la pestaña para liberar memoria.",
                    false,
                    true
                );
                destroyExternalWebViewInternal();
                return true;
            }
        });

        externalWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (view != externalWebView) return;
                currentProgress = Math.max(0, Math.min(100, newProgress));
                isLoading = currentProgress < 100;
                emitNavigationState();
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (view != externalWebView) return;
                if (title != null && !title.isEmpty()) {
                    currentTitle = title;
                    emitNavigationState();
                }
            }

            @Override
            public void onReceivedIcon(WebView view, Bitmap icon) {
                super.onReceivedIcon(view, icon);
                if (view != externalWebView) return;
                if (icon != null && !icon.isRecycled()) {
                    emitReceivedFavicon(currentUrl, icon);
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                if (externalWebView != null && consoleMessage != null) {
                    emitConsoleMessage(consoleMessage);
                }
                return super.onConsoleMessage(consoleMessage);
            }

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
                openIsolatedPopupWindow(resultMsg);
                return true;
            }

            @Override
            public void onCloseWindow(WebView window) {
                dismissPopupWindow();
                super.onCloseWindow(window);
            }
        });

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        lp.gravity = Gravity.TOP | Gravity.START;
        overlayHost.addView(externalWebView, lp);
    }

    private void configureIsolatedBrowserWebView(WebView target, boolean enableZoom) {
        // Strict isolation: no JS-to-Java native bridge objects attached to external web pages
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(target, true);

        WebSettings settings = target.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setLoadsImagesAutomatically(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        // Hardened isolation: block device local files, content URIs, and geolocation
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setGeolocationEnabled(false);

        if (enableZoom) {
            settings.setSupportZoom(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            WebSettingsCompat.setSafeBrowsingEnabled(settings, true);
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(settings, Collections.emptySet());
        }

        String currentUa = settings.getUserAgentString();
        if (currentUa != null && !currentUa.isEmpty()) {
            String modernUa = currentUa
                .replaceAll(";\\s*wv\\b", "")
                .replaceAll("Version/\\d+\\.\\d+\\s*", "");
            settings.setUserAgentString(modernUa);
        }
    }

    private void openIsolatedPopupWindow(Message resultMsg) {
        dismissPopupWindow();
        if (getActivity() == null) return;

        final Dialog dialog = new Dialog(getActivity(), android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        LinearLayout root = new LinearLayout(getActivity());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#09090b"));

        LinearLayout header = new LinearLayout(getActivity());
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(Color.parseColor("#18181b"));
        float density = getContext().getResources().getDisplayMetrics().density;
        int padH = Math.round(14 * density);
        int padV = Math.round(10 * density);
        header.setPadding(padH, padV, padH, padV);

        final TextView titleView = new TextView(getActivity());
        titleView.setText("Ventana segura · Visor INFDEV");
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(13);
        header.addView(
            titleView,
            new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        );

        TextView closeBtn = new TextView(getActivity());
        closeBtn.setText("✕");
        closeBtn.setTextColor(Color.parseColor("#e4e4e7"));
        closeBtn.setTextSize(18);
        closeBtn.setPadding(padH, 4, padH, 4);
        closeBtn.setOnClickListener(v -> dismissPopupWindow());
        header.addView(closeBtn);

        final WebView popup = new WebView(getActivity());
        popup.setBackgroundColor(Color.WHITE);
        popup.setLayerType(View.LAYER_TYPE_NONE, null);
        popup.setFocusable(true);
        popup.setFocusableInTouchMode(true);
        configureIsolatedBrowserWebView(popup, true);

        popup.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri == null) return true;
                String raw = uri.toString();
                if ("about:blank".equalsIgnoreCase(raw)) return false;
                return sanitizePublicHttpUrl(raw) == null;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && !url.isEmpty()) {
                    try {
                        Uri parsed = Uri.parse(url);
                        String host = parsed.getHost();
                        if (host != null && !host.isEmpty()) {
                            titleView.setText(host);
                        }
                    } catch (Exception ignored) {}
                }
                CookieManager.getInstance().flush();
            }
        });

        popup.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onCloseWindow(WebView window) {
                dismissPopupWindow();
            }
        });

        root.addView(
            header,
            new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        );
        root.addView(
            popup,
            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        );

        dialog.setContentView(root);
        dialog.setCancelable(true);
        dialog.setOnDismissListener(d -> {
            if (popupWebView != null) {
                try {
                    popupWebView.stopLoading();
                    popupWebView.loadUrl("about:blank");
                    popupWebView.removeAllViews();
                    popupWebView.destroy();
                } catch (Exception ignored) {}
                popupWebView = null;
            }
            if (popupDialog == dialog) {
                popupDialog = null;
            }
            CookieManager.getInstance().flush();
        });

        popupDialog = dialog;
        popupWebView = popup;
        dialog.show();

        WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
        transport.setWebView(popup);
        resultMsg.sendToTarget();
    }

    private void dismissPopupWindow() {
        if (popupDialog != null) {
            Dialog d = popupDialog;
            popupDialog = null;
            try {
                if (d.isShowing()) {
                    d.dismiss();
                }
            } catch (Exception ignored) {}
        }
    }

    private void applyBoundsInternal(
        float x,
        float y,
        float width,
        float height,
        float viewportWidth,
        float viewportHeight,
        boolean visible
    ) {
        lastX = x;
        lastY = y;
        lastWidth = width;
        lastHeight = height;
        lastViewportWidth = viewportWidth;
        lastViewportHeight = viewportHeight;

        if (externalWebView == null || overlayHost == null) {
            return;
        }

        WebView mainWebView = getBridge() != null ? getBridge().getWebView() : null;
        float density = getContext().getResources().getDisplayMetrics().density;
        float scaleX = density;
        float scaleY = density;
        int originOffsetX = 0;
        int originOffsetY = 0;

        if (mainWebView != null && mainWebView.getWidth() > 0 && mainWebView.getHeight() > 0) {
            originOffsetX = mainWebView.getLeft();
            originOffsetY = mainWebView.getTop();
            if (viewportWidth > 0f) {
                scaleX = (float) mainWebView.getWidth() / viewportWidth;
            }
            if (viewportHeight > 0f) {
                scaleY = (float) mainWebView.getHeight() / viewportHeight;
            }
        }

        int targetW = Math.max(1, Math.round(width * scaleX));
        int targetH = Math.max(1, Math.round(height * scaleY));
        int targetLeft = Math.max(0, originOffsetX + Math.round(x * scaleX));
        int targetTop = Math.max(0, originOffsetY + Math.round(y * scaleY));

        if (width <= 1f || height <= 1f) {
            applyVisibilityInternal(false);
            return;
        }

        if (
            targetW != appliedWidthPx ||
            targetH != appliedHeightPx ||
            targetLeft != appliedLeftPx ||
            targetTop != appliedTopPx
        ) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) externalWebView.getLayoutParams();
            if (lp == null) {
                lp = new FrameLayout.LayoutParams(targetW, targetH);
            }
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.width = targetW;
            lp.height = targetH;
            lp.leftMargin = targetLeft;
            lp.topMargin = targetTop;
            externalWebView.setLayoutParams(lp);
            appliedWidthPx = targetW;
            appliedHeightPx = targetH;
            appliedLeftPx = targetLeft;
            appliedTopPx = targetTop;
        }

        applyVisibilityInternal(visible);
    }

    private void applyVisibilityInternal(boolean visible) {
        if (overlayHost == null || externalWebView == null) {
            appliedVisible = false;
            return;
        }

        boolean wasVisible = appliedVisible;
        appliedVisible = visible;
        int vis = visible ? View.VISIBLE : View.GONE;

        if (overlayHost.getVisibility() != vis) {
            overlayHost.setVisibility(vis);
        }
        if (externalWebView.getVisibility() != vis) {
            externalWebView.setVisibility(vis);
        }

        if (visible && !wasVisible) {
            WebView mainWebView = getBridge() != null ? getBridge().getWebView() : null;
            if (mainWebView != null) {
                mainWebView.clearFocus();
            }
            externalWebView.onResume();
            overlayHost.bringToFront();
            externalWebView.requestFocusFromTouch();
        } else if (!visible && wasVisible) {
            externalWebView.clearFocus();
            externalWebView.onPause();
        }
    }

    private void destroyExternalWebViewInternal() {
        navigationGeneration += 1L;
        dismissPopupWindow();

        if (externalWebView != null) {
            try {
                externalWebView.stopLoading();
                externalWebView.loadUrl("about:blank");
                externalWebView.clearHistory();
                externalWebView.removeAllViews();
                if (externalWebView.getParent() instanceof ViewGroup) {
                    ((ViewGroup) externalWebView.getParent()).removeView(externalWebView);
                }
                externalWebView.destroy();
            } catch (Exception ignored) {}
            externalWebView = null;
        }

        if (overlayHost != null) {
            try {
                overlayHost.removeAllViews();
                if (overlayHost.getParent() instanceof ViewGroup) {
                    ((ViewGroup) overlayHost.getParent()).removeView(overlayHost);
                }
            } catch (Exception ignored) {}
            overlayHost = null;
        }

        currentUrl = "";
        currentTitle = "";
        currentProgress = 0;
        isLoading = false;
        isVisible = false;
        appliedLeftPx = -1;
        appliedTopPx = -1;
        appliedWidthPx = -1;
        appliedHeightPx = -1;
        appliedVisible = false;
    }

    private JSObject buildStatePayload() {
        JSObject data = new JSObject();
        data.put("url", currentUrl);
        data.put("title", currentTitle);
        data.put("loading", isLoading);
        data.put("progress", currentProgress);
        data.put("visible", isVisible);
        data.put("active", externalWebView != null);
        data.put("canGoBack", externalWebView != null && externalWebView.canGoBack());
        data.put("canGoForward", externalWebView != null && externalWebView.canGoForward());
        return data;
    }

    private void emitNavigationState() {
        notifyListeners("navigationState", buildStatePayload());
    }

    private void emitConsoleMessage(ConsoleMessage msg) {
        String text = msg.message() != null ? msg.message() : "";
        if (text.length() > MAX_CONSOLE_MESSAGE_CHARS) {
            text = text.substring(0, MAX_CONSOLE_MESSAGE_CHARS);
        }
        String level = "info";
        if (msg.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
            level = "error";
        } else if (msg.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
            level = "warn";
        } else if (msg.messageLevel() == ConsoleMessage.MessageLevel.DEBUG || msg.messageLevel() == ConsoleMessage.MessageLevel.TIP) {
            return;
        }

        JSObject payload = new JSObject();
        payload.put("level", level);
        payload.put("message", text);
        payload.put("sourceId", msg.sourceId() != null ? msg.sourceId() : "");
        payload.put("lineNumber", msg.lineNumber());
        notifyListeners("consoleMessage", payload);
    }

    private void emitLoadError(
        String url,
        int errorCode,
        String description,
        boolean isHttpError,
        boolean isMainFrame
    ) {
        JSObject payload = new JSObject();
        payload.put("url", url != null ? url : "");
        payload.put("errorCode", errorCode);
        payload.put("description", description != null ? description : "");
        payload.put("isHttpError", isHttpError);
        payload.put("isMainFrame", isMainFrame);
        notifyListeners("loadError", payload);
    }

    private void emitReceivedFavicon(String pageUrl, Bitmap icon) {
        Bitmap scaled = null;
        try {
            int w = icon.getWidth();
            int h = icon.getHeight();
            if (w <= 0 || h <= 0) return;
            Bitmap source = icon;
            if (w > 48 || h > 48) {
                scaled = Bitmap.createScaledBitmap(icon, 48, 48, true);
                source = scaled;
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            source.compress(Bitmap.CompressFormat.PNG, 90, baos);
            byte[] bytes = baos.toByteArray();
            if (bytes.length > 32768) return;
            String dataUrl = "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
            String domain = "";
            try {
                Uri parsed = Uri.parse(pageUrl != null ? pageUrl : "");
                if (parsed.getHost() != null) domain = parsed.getHost().toLowerCase(Locale.ROOT);
            } catch (Exception ignored) {}

            JSObject payload = new JSObject();
            payload.put("url", pageUrl != null ? pageUrl : "");
            payload.put("dataUrl", dataUrl);
            payload.put("domain", domain);
            payload.put("width", source.getWidth());
            payload.put("height", source.getHeight());
            notifyListeners("faviconUpdated", payload);
        } catch (Exception ignored) {
        } finally {
            if (scaled != null && scaled != icon && !scaled.isRecycled()) {
                scaled.recycle();
            }
        }
    }

    private void inspectPageMetadataReadOnly(WebView view, String pageUrl, final long expectedGeneration) {
        if (view == null || view != externalWebView) return;
        // Strictly read-only query (no page mutation, no bridge exposed to JS)
        final String script =
            "(function(){try{" +
            "var links=[].slice.call(document.querySelectorAll('link[rel],meta[property=\"og:image\"],meta[name=\"msapplication-TileImage\"]'),0,12);" +
            "var favs=[];" +
            "for(var i=0;i<links.length;i++){" +
            "var el=links[i],tag=el.tagName;" +
            "if(tag==='LINK'){" +
            "var rel=(el.getAttribute('rel')||'').toLowerCase();" +
            "if(rel.indexOf('icon')!==-1&&el.href){favs.push({url:String(el.href),rel:rel,type:String(el.getAttribute('type')||''),sizes:String(el.getAttribute('sizes')||'')});}" +
            "}else{" +
            "var c=el.getAttribute('content')||'';" +
            "if(c){try{favs.push({url:new URL(c,document.baseURI).href,rel:String(el.getAttribute('property')||el.getAttribute('name')||'meta'),type:'',sizes:''});}catch(e){}}" +
            "}" +
            "}" +
            "var apis={realOrigin:false,indexedDB:false,cacheStorage:false,localStorage:false,sessionStorage:false,cookies:false,serviceWorker:false,historyApi:false};" +
            "try{apis.realOrigin=Boolean(window.location&&window.location.origin&&window.location.origin!=='null'&&window.location.protocol!=='about:');}catch(e){}" +
            "try{apis.indexedDB=apis.realOrigin&&typeof window.indexedDB!=='undefined';}catch(e){}" +
            "try{apis.cacheStorage=apis.realOrigin&&typeof window.caches!=='undefined';}catch(e){}" +
            "try{void window.localStorage.length;apis.localStorage=apis.realOrigin;}catch(e){}" +
            "try{void window.sessionStorage.length;apis.sessionStorage=apis.realOrigin;}catch(e){}" +
            "try{void document.cookie;apis.cookies=apis.realOrigin;}catch(e){}" +
            "try{apis.serviceWorker=apis.realOrigin&&typeof navigator!=='undefined'&&Boolean(navigator.serviceWorker);}catch(e){}" +
            "try{apis.historyApi=apis.realOrigin&&Boolean(window.history&&window.history.pushState);}catch(e){}" +
            "return JSON.stringify({url:location.href,documentOrigin:window.location.origin||'',readyState:document.readyState||'',title:document.title||'',scriptsCount:document.querySelectorAll('script').length,formsCount:document.forms.length,apiAvailability:apis,favicons:favs});" +
            "}catch(e){return '';}})();";

        try {
            view.evaluateJavascript(script, rawJson -> {
                if (externalWebView == null || view != externalWebView || expectedGeneration != navigationGeneration) {
                    return;
                }
                if (rawJson == null || rawJson.isEmpty() || "null".equals(rawJson) || "\"\"".equals(rawJson)) {
                    return;
                }
                try {
                    String unwrapped = new JSONArray("[" + rawJson + "]").optString(0, "");
                    if (unwrapped.isEmpty()) return;
                    JSONObject parsed = new JSONObject(unwrapped);

                    JSObject payload = new JSObject();
                    payload.put("url", parsed.optString("url", pageUrl != null ? pageUrl : ""));
                    payload.put("title", parsed.optString("title", ""));
                    payload.put("documentOrigin", parsed.optString("documentOrigin", ""));
                    payload.put("readyState", parsed.optString("readyState", ""));
                    payload.put("hydrationComplete", "complete".equalsIgnoreCase(parsed.optString("readyState", "")));
                    payload.put("scriptsCount", parsed.optInt("scriptsCount", 0));
                    payload.put("formsCount", parsed.optInt("formsCount", 0));

                    JSONObject srcApis = parsed.optJSONObject("apiAvailability");
                    if (srcApis != null) {
                        JSObject apiObj = new JSObject();
                        apiObj.put("realOrigin", srcApis.optBoolean("realOrigin", false));
                        apiObj.put("indexedDB", srcApis.optBoolean("indexedDB", false));
                        apiObj.put("cacheStorage", srcApis.optBoolean("cacheStorage", false));
                        apiObj.put("localStorage", srcApis.optBoolean("localStorage", false));
                        apiObj.put("sessionStorage", srcApis.optBoolean("sessionStorage", false));
                        apiObj.put("cookies", srcApis.optBoolean("cookies", false));
                        apiObj.put("serviceWorker", srcApis.optBoolean("serviceWorker", false));
                        apiObj.put("historyApi", srcApis.optBoolean("historyApi", false));
                        payload.put("apiAvailability", apiObj);
                    }

                    JSArray favArray = new JSArray();
                    JSONArray srcFavs = parsed.optJSONArray("favicons");
                    if (srcFavs != null) {
                        for (int i = 0; i < srcFavs.length(); i++) {
                            JSONObject item = srcFavs.optJSONObject(i);
                            if (item == null) continue;
                            JSObject favObj = new JSObject();
                            favObj.put("url", item.optString("url", ""));
                            favObj.put("rel", item.optString("rel", ""));
                            favObj.put("type", item.optString("type", ""));
                            favObj.put("sizes", item.optString("sizes", ""));
                            favArray.put(favObj);
                        }
                    }
                    payload.put("favicons", favArray);
                    notifyListeners("pageMetadata", payload);
                } catch (Exception ignored) {}
            });
        } catch (Exception ignored) {}
    }

    private static float getFloatArg(PluginCall call, String name, float fallback) {
        Float v = call.getFloat(name);
        return v != null && !Float.isNaN(v) && !Float.isInfinite(v) ? v : fallback;
    }

    static String sanitizePublicHttpUrl(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > 2048) return null;

        Uri uri;
        try {
            uri = Uri.parse(trimmed);
        } catch (Exception ignored) {
            return null;
        }

        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!"http".equals(scheme) && !"https".equals(scheme)) {
            return null;
        }
        if (uri.getUserInfo() != null && !uri.getUserInfo().isEmpty()) {
            return null;
        }

        String host = uri.getHost();
        if (host == null || host.trim().isEmpty()) {
            return null;
        }

        String lowerHost = host.trim().toLowerCase(Locale.ROOT);
        if (lowerHost.startsWith("[") && lowerHost.endsWith("]")) {
            lowerHost = lowerHost.substring(1, lowerHost.length() - 1);
        }

        if (
            "localhost".equals(lowerHost) ||
            lowerHost.endsWith(".localhost") ||
            lowerHost.endsWith(".local") ||
            lowerHost.endsWith(".internal")
        ) {
            return null;
        }

        if (isPrivateOrReservedIpLiteral(lowerHost)) {
            return null;
        }

        return uri.toString();
    }

    private static boolean isPrivateOrReservedIpLiteral(String host) {
        // Fast literal check for numeric IPv4 or bracketed/hex IPv6 without blocking UI thread on DNS
        if (host.matches("^\\d{1,3}(?:\\.\\d{1,3}){3}$")) {
            try {
                InetAddress addr = InetAddress.getByName(host);
                return isBlockedInetAddress(addr);
            } catch (UnknownHostException ignored) {
                return true;
            }
        }
        if (host.contains(":")) {
            try {
                InetAddress addr = InetAddress.getByName(host);
                return isBlockedInetAddress(addr);
            } catch (UnknownHostException ignored) {
                return true;
            }
        }
        return false;
    }

    private static boolean isBlockedInetAddress(InetAddress addr) {
        if (addr == null) return true;
        if (
            addr.isAnyLocalAddress() ||
            addr.isLoopbackAddress() ||
            addr.isLinkLocalAddress() ||
            addr.isSiteLocalAddress() ||
            addr.isMulticastAddress()
        ) {
            return true;
        }
        byte[] bytes = addr.getAddress();
        if (bytes.length == 4) {
            int a = bytes[0] & 0xff;
            int b = bytes[1] & 0xff;
            // 100.64.0.0/10 CGNAT or 0.0.0.0/8 or 240.0.0.0/4
            if (a == 0 || a >= 224 || (a == 100 && b >= 64 && b <= 127)) {
                return true;
            }
        } else if (bytes.length == 16) {
            int first = bytes[0] & 0xff;
            // Unique local IPv6 fc00::/7
            if ((first & 0xfe) == 0xfc) {
                return true;
            }
        }
        return false;
    }
}
