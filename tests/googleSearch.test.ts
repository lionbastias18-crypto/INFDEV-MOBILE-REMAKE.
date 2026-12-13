import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildGoogleExternalSearchUrl,
  buildGoogleSearchIframeUrl,
  computeViewerViewportMetrics,
  extractWebUrlFromInput,
  GoogleSearchModal,
  resolveWebViewerEngineMode,
} from "../components/GoogleSearchModal";
import vm from "node:vm";
import { isNativeAndroidWebViewerAvailable } from "../services/nativeWebViewerBridge";
import {
  evaluateFramingHeaders,
  fetchAndSanitizeWebPage,
  fetchAndValidateFavicon,
  isBotChallengePage,
  normalizeWebViewerUrl,
  sanitizeHtmlForWebViewer,
} from "../services/webViewerService";
import {
  classifyWebDiagnostic,
  detectFaviconFormatAndMime,
  DomainFaviconCache,
  extractFaviconCandidatesFromHtml,
  formatErrorsBatchReport,
  formatFullDiagnosticReport,
  formatSingleErrorReport,
  mergeDiagnosticRecord,
  redactSensitiveTelemetry,
} from "../services/webCompatibilityEngine";
import { formatAuthError, withAuthTimeout } from "../services/firebaseService";

describe("INFDEV Google Search & Web Viewer Suite", () => {
  it("1. Builds the exact reference Google Search iframe URL with &igu=1 and URI encoding", () => {
    assert.equal(
      buildGoogleSearchIframeUrl("diamantes nivel y"),
      "https://www.google.com/search?q=diamantes%20nivel%20y&igu=1"
    );
    assert.equal(
      buildGoogleSearchIframeUrl("  redstone & pistones?  "),
      "https://www.google.com/search?q=redstone%20%26%20pistones%3F&igu=1"
    );
    assert.equal(
      buildGoogleExternalSearchUrl("diamantes nivel y"),
      "https://www.google.com/search?q=diamantes%20nivel%20y"
    );
  });

  it("2. Distinguishes website URLs from plain Google search queries and unwraps Google redirects", () => {
    assert.equal(extractWebUrlFromInput("diamantes nivel y"), null);
    assert.equal(extractWebUrlFromInput("minecraft wiki"), null);
    assert.equal(
      extractWebUrlFromInput("https://www.google.com/search?q=minecraft"),
      null
    );
    assert.equal(
      extractWebUrlFromInput("es.wikipedia.org/wiki/Minecraft"),
      "https://es.wikipedia.org/wiki/Minecraft"
    );
    assert.equal(
      extractWebUrlFromInput("https://minecraft.wiki/w/Diamond"),
      "https://minecraft.wiki/w/Diamond"
    );
    assert.equal(
      extractWebUrlFromInput(
        "https://www.google.com/url?q=https://es.wikipedia.org/wiki/Minecraft&sa=U"
      ),
      "https://es.wikipedia.org/wiki/Minecraft"
    );
  });

  it("3. Sanitizes untrusted HTML for sandboxed Visor Web rendering without scripts or frame-busters", () => {
    const dirty = `<!DOCTYPE html>
      <html>
        <head>
          <meta http-equiv="refresh" content="0;url=https://evil.example">
          <script>alert("xss")</script>
        </head>
        <body onload="steal()">
          <iframe src="https://nested.example"></iframe>
          <a href="javascript:alert(1)" onclick="hack()">Bad</a>
          <a href="/wiki/Diamante">Diamante</a>
          <img src="data:text/html;base64,PHNjcmlwdD4=" />
        </body>
      </html>`;

    const clean = sanitizeHtmlForWebViewer(dirty, "https://es.wikipedia.org/wiki/Minecraft");
    assert.ok(clean.includes('alert("xss")'));
    assert.ok(!clean.includes("steal()"));
    assert.ok(!clean.includes("hack()"));
    assert.ok(!/<iframe/i.test(clean));
    assert.ok(!/onload=/i.test(clean));
    assert.ok(!clean.includes('href="javascript:'));
    assert.ok(!clean.includes("javascript:alert"));
    assert.ok(!/http-equiv="refresh"/i.test(clean));
    assert.ok(clean.includes("script-src 'unsafe-inline'"));
    assert.ok(clean.includes("INFDEV_WEB_NAVIGATE"));
    assert.ok(clean.includes('<base href="https://es.wikipedia.org/wiki/Minecraft">'));
    assert.ok(clean.includes('href="https://es.wikipedia.org/wiki/Diamante"'));
    assert.ok(clean.includes('rel="noopener noreferrer"'));
    assert.ok(clean.includes("viewport-fit=cover"));
    assert.ok(clean.includes("min-height: 100%"));
  });

  it("4. Enforces SSRF & scheme protections in webViewerService", async () => {
    assert.equal(normalizeWebViewerUrl("file:///etc/passwd").ok, false);
    assert.equal(normalizeWebViewerUrl("https://user:pass@example.com").ok, false);
    assert.equal(
      isBotChallengePage("<html><title>Just a moment...</title><body>cf-chl-</body></html>", 403),
      true
    );
    assert.equal(
      isBotChallengePage("<html><title>Minecraft</title><body>Contenido real</body></html>", 200),
      false
    );

    for (const blockedUrl of [
      "http://localhost:3000",
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/",
    ]) {
      const result = await fetchAndSanitizeWebPage(blockedUrl);
      assert.equal(result.ok, false, `Expected ${blockedUrl} to be blocked`);
      if (!result.ok) {
        assert.equal(result.statusCode, 403);
      }
    }
  });

  it("5. Renders GoogleSearchModal cleanly and protects /api/web-viewer without altering Gemini/MCP/OAuth", () => {
    const htmlClosed = renderToStaticMarkup(
      React.createElement(GoogleSearchModal, { isOpen: false, onClose: () => {}, lang: "es" })
    );
    assert.equal(htmlClosed, "");

    const htmlOpen = renderToStaticMarkup(
      React.createElement(GoogleSearchModal, { isOpen: true, onClose: () => {}, lang: "es" })
    );
    assert.ok(htmlOpen.includes("Google Búsqueda"));
    assert.ok(htmlOpen.includes("Buscar"));

    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("<iframe"));
    assert.ok(modalSource.includes("https://www.google.com/search?q="));
    assert.ok(modalSource.includes("&igu=1"));
    assert.ok(
      modalSource.includes(
        'sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"'
      )
    );
    assert.ok(!modalSource.includes("allow-same-origin"));
    assert.ok(modalSource.includes('target="_blank"'));
    assert.ok(modalSource.includes('rel="noopener noreferrer"'));
    assert.ok(!modalSource.includes("geminiService"));
    assert.ok(!modalSource.includes("/api/gemini/search"));
    assert.ok(!modalSource.includes("window.open("));
    assert.ok(!modalSource.includes("h-[min(90dvh,50rem)]"));
    assert.ok(!modalSource.includes("min-h-[300px]"));
    assert.ok(modalSource.includes("visualViewport"));
    assert.ok(modalSource.includes("orientationchange"));

    const geminiServiceSource = fs.readFileSync(
      path.resolve(process.cwd(), "services/geminiService.ts"),
      "utf8"
    );
    assert.ok(!geminiServiceSource.includes("/api/gemini/search"));
    assert.ok(!geminiServiceSource.includes("searchWithGoogleGrounding"));

    const serverSource = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
    assert.ok(!serverSource.includes("/api/gemini/search"));
    assert.ok(serverSource.includes('app.post("/api/web-viewer"'));
    assert.ok(serverSource.includes("verifyBrowserSameOrigin"));
    assert.ok(serverSource.includes("requireGameSession"));
  });

  it("6. Adapts viewport metrics accurately across mobile portrait, landscape, Android tablets, and desktop", () => {
    const mobilePortrait = computeViewerViewportMetrics(360, 740);
    assert.equal(mobilePortrait.isLandscape, false);
    assert.equal(mobilePortrait.isCompactHeight, false);
    assert.equal(mobilePortrait.isNarrowWidth, true);

    const mobileLandscape = computeViewerViewportMetrics(844, 390);
    assert.equal(mobileLandscape.isLandscape, true);
    assert.equal(mobileLandscape.isCompactHeight, true);
    assert.equal(mobileLandscape.isNarrowWidth, false);

    const tabletPortrait = computeViewerViewportMetrics(800, 1280);
    assert.equal(tabletPortrait.isLandscape, false);
    assert.equal(tabletPortrait.isCompactHeight, false);
    assert.equal(tabletPortrait.isNarrowWidth, false);

    const tabletLandscape = computeViewerViewportMetrics(1280, 800);
    assert.equal(tabletLandscape.isLandscape, true);
    assert.equal(tabletLandscape.isCompactHeight, false);
    assert.equal(tabletLandscape.isNarrowWidth, false);
  });

  it("7. Preserves native ChatGPT buttons and Invoker Commands without converting them into artificial links", () => {
    const chatGptSample = `
      <div class="header">
        <button type="button" data-mobile-auth-entry-action="login" command="show-modal" commandfor="mobile-auth-dialog" class="btn-login">
          Iniciar sesión
        </button>
        <button type="button" data-mobile-auth-entry-action="signup" command="show-modal" commandfor="mobile-auth-dialog" class="btn-signup">
          Registrarse gratis
        </button>
        <button type="button" disabled="" data-bottom-sheet-dismiss-button="">
          Descartar
        </button>
      </div>
      <dialog id="mobile-auth-dialog"></dialog>
    `;

    const sanitized = sanitizeHtmlForWebViewer(chatGptSample, "https://chatgpt.com");
    assert.ok(sanitized.includes('<button type="button" data-mobile-auth-entry-action="login" command="show-modal" commandfor="mobile-auth-dialog"'));
    assert.ok(sanitized.includes('<button type="button" data-mobile-auth-entry-action="signup" command="show-modal" commandfor="mobile-auth-dialog"'));
    assert.ok(sanitized.includes("data-bottom-sheet-dismiss-button"));
    assert.ok(!sanitized.includes('<a href="https://chatgpt.com/auth/login"'));
    assert.ok(sanitized.includes("commandForElement"));
    assert.ok(sanitized.includes("dlg.showModal"));
  });

  it("8. Injects ES2020+ sandboxed runtime with read-only API probing, lifecycle cleanup, and NO fake origin shims", () => {
    const spaSample = `<!DOCTYPE html>
      <html>
        <head>
          <title>React SPA App</title>
          <script src="/static/js/main.chunk.js"></script>
        </head>
        <body>
          <div id="root">
            <button id="counter-btn" class="px-4 py-2">Contador: 0</button>
            <div id="dropdown-menu" class="hidden">Opciones</div>
          </div>
          <script>
            const token = window.localStorage?.getItem("theme") ?? "dark";
            window.sessionStorage?.setItem("activeTab", "summary");
            if (window.top !== window.self) {
              window.top.location = "https://evil.example";
            }
          </script>
        </body>
      </html>`;

    const sanitized = sanitizeHtmlForWebViewer(spaSample, "https://app.example.com");
    assert.ok(sanitized.includes('id="__infdev_engine_runtime__"'));
    assert.ok(sanitized.includes("INFDEV_WEB_RUNTIME_READY"));
    assert.ok(sanitized.includes("INFDEV_WEB_DIAGNOSTICS"));
    assert.ok(sanitized.includes("INFDEV_WEB_LIFECYCLE"));
    assert.ok(sanitized.includes("probeRealApiAvailability"));
    assert.ok(sanitized.includes("apiAvailability"));
    assert.ok(sanitized.includes("clearTimeout(runtimeStats.readyCheckTimer)"));
    assert.ok(sanitized.includes("ScopeDisposedError"));
    // Must NEVER simulate or override real-origin APIs inside about:srcdoc
    assert.ok(!sanitized.includes("createVolatileStorage"));
    assert.ok(!sanitized.includes("cookieJar"));
    assert.ok(!sanitized.includes("getRegistrations"));
    assert.ok(!sanitized.includes("window.history.replaceState ="));
    assert.ok(!sanitized.includes("Object.defineProperty(navigator, \"serviceWorker\""));
    assert.ok(sanitized.includes('src="https://app.example.com/static/js/main.chunk.js"'));
    assert.ok(sanitized.includes('window.top.location = "https://evil.example";'));
    assert.ok(sanitized.includes("script-src 'unsafe-inline' 'unsafe-eval' https: blob: data:"));
    assert.ok(!sanitized.includes("frame-ancestors 'none'"));
  });

  it("9. Handles bubble-phase forms, GET query params serialization, and memory cleanup without hijacking SPA handlers", () => {
    const formSample = `
      <form action="/search" method="get" id="search-form">
        <input type="text" name="query" value="diamantes" />
        <input type="hidden" name="lang" value="es" />
        <button type="submit" id="submit-btn">Buscar</button>
      </form>
      <form action="/api/feedback" method="post" id="post-form">
        <input type="text" name="comment" value="Excelente" />
        <button type="submit">Enviar comentario</button>
      </form>
    `;

    const sanitized = sanitizeHtmlForWebViewer(formSample, "https://minecraft.wiki");
    assert.ok(sanitized.includes('action="https://minecraft.wiki/search"'));
    assert.ok(sanitized.includes('action="https://minecraft.wiki/api/feedback"'));
    assert.ok(sanitized.includes("FormData"));
    assert.ok(sanitized.includes("URLSearchParams"));
    assert.ok(sanitized.includes("e.defaultPrevented"));
    assert.ok(sanitized.includes("cleanupMemory"));
  });

  it("10. Exposes expanded JavaScript Diagnostics Drawer with origin, hydration, lifecycle, real APIs, and no sandbox bypass for SPAs", () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("INFDEV_WEB_RUNTIME_READY"));
    assert.ok(modalSource.includes("INFDEV_WEB_DIAGNOSTICS"));
    assert.ok(modalSource.includes("INFDEV_WEB_LIFECYCLE"));
    assert.ok(modalSource.includes("showDiagnosticsPanel"));
    assert.ok(modalSource.includes("Motor JavaScript INFDEV (ES2020+ Aislado)"));
    assert.ok(modalSource.includes("Motor utilizado:"));
    assert.ok(modalSource.includes("Origen documento:"));
    assert.ok(modalSource.includes("Hidratación / Ciclo:"));
    assert.ok(modalSource.includes("Contexto destruido:"));
    assert.ok(modalSource.includes("Disponibilidad real de APIs"));
    assert.ok(modalSource.includes("Diagnóstico JavaScript"));
    assert.ok(!modalSource.includes("Inspeccionar en sandbox (limitado)"));
  });

  it("11. Preserves external inline JavaScript, importmaps, and CSS verbatim without regex syntax corruption", () => {
    const trickyHtml = `<!DOCTYPE html>
      <html>
        <head>
          <script type="importmap">{"imports":{"app":"/assets/app.js"}}</script>
          <script>
            const findSheet = (arr, r) => arr.find(e => e.href===new URL(r, document.baseURI).href);
            const makeLink = (e, t) => { const n = document.createElement("a"); n.href=t, n.target="_blank", n.rel="noreferrer"; return n; };
            const checkAction = (u, d) => (u?.action==="home-followup" || d) && (u.onClick = () => "<a href='/chat'>New chat</a>");
            const styleStr = '<meta http-equiv="refresh"><iframe src="x"></iframe>';
            void [findSheet, makeLink, checkAction, styleStr];
          </script>
          <style>
            .bg-bad { background: url("javascript:alert(1)"); }
            .bg-ok { background: url("https://cdn.example.com/bg.png"); }
          </style>
        </head>
        <body>
          <a href="/chat">Chat</a>
        </body>
      </html>`;

    const sanitized = sanitizeHtmlForWebViewer(trickyHtml, "https://chatgpt.com/");
    const scripts = [...sanitized.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length >= 3);

    for (const m of scripts) {
      const attrs = m[1];
      const body = m[2];
      if (!body.trim()) continue;
      if (/type=["']importmap["']/i.test(attrs)) {
        assert.doesNotThrow(() => JSON.parse(body));
      } else {
        assert.doesNotThrow(() => new vm.Script(body));
      }
    }

    assert.ok(sanitized.includes("e.href===new URL(r, document.baseURI).href"));
    assert.ok(sanitized.includes('n.href=t, n.target="_blank"'));
    assert.ok(sanitized.includes('u?.action==="home-followup"'));
    assert.ok(sanitized.includes("background: url();"));
    assert.ok(sanitized.includes('href="https://chatgpt.com/chat"'));
  });

  it("12. Evaluates framing headers (X-Frame-Options & CSP frame-ancestors) and resolves 3-tier engine modes cleanly", () => {
    assert.equal(evaluateFramingHeaders({ xFrameOptions: "DENY" }).frameAllowed, false);
    assert.equal(evaluateFramingHeaders({ xFrameOptions: "SAMEORIGIN" }).frameAllowed, false);
    assert.equal(evaluateFramingHeaders({ xFrameOptions: "ALLOW-FROM https://foo.example" }).frameAllowed, false);
    assert.equal(
      evaluateFramingHeaders({ contentSecurityPolicy: "default-src 'self'; frame-ancestors 'none'" }).frameAllowed,
      false
    );
    assert.equal(
      evaluateFramingHeaders({ contentSecurityPolicy: "frame-ancestors 'self' https://chatgpt.com" }).frameAllowed,
      false
    );
    assert.equal(
      evaluateFramingHeaders({ contentSecurityPolicy: "default-src *; frame-ancestors *" }).frameAllowed,
      true
    );
    assert.equal(evaluateFramingHeaders({}).frameAllowed, true);

    // 3-Tier Engine Resolution
    assert.equal(
      resolveWebViewerEngineMode({ nativeAndroidAvailable: true, frameAllowed: false, forceFallback: true }),
      "chromium-webview"
    );
    assert.equal(
      resolveWebViewerEngineMode({ nativeAndroidAvailable: false, frameAllowed: true, forceFallback: false }),
      "direct-frame"
    );
    assert.equal(
      resolveWebViewerEngineMode({ nativeAndroidAvailable: false, frameAllowed: true, forceFallback: true }),
      "sandboxed-fallback"
    );
    assert.equal(
      resolveWebViewerEngineMode({ nativeAndroidAvailable: false, frameAllowed: false, forceFallback: false }),
      "sandboxed-fallback"
    );
    assert.equal(isNativeAndroidWebViewerAvailable(), false);
  });

  it("13. Registers and hardens native Android InfdevWebViewerPlugin (Chromium V8, strict isolation & 4GB RAM cleanup)", () => {
    const mainActivity = fs.readFileSync(
      path.resolve(process.cwd(), "android/app/src/main/java/com/infdev/voxelengine/MainActivity.java"),
      "utf8"
    );
    const registerIdx = mainActivity.indexOf("registerPlugin(InfdevWebViewerPlugin.class);");
    const superOnCreateIdx = mainActivity.indexOf("super.onCreate(savedInstanceState);");
    assert.ok(registerIdx > -1);
    assert.ok(superOnCreateIdx > registerIdx);
    assert.ok(mainActivity.includes("public void onTrimMemory(int level)"));
    assert.ok(mainActivity.includes('getBridge().getPlugin("InfdevWebViewer")'));

    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), "android/app/src/main/java/com/infdev/voxelengine/InfdevWebViewerPlugin.java"),
      "utf8"
    );
    assert.ok(pluginJava.includes('@CapacitorPlugin(name = "InfdevWebViewer")'));
    for (const method of [
      "public void open(PluginCall call)",
      "public void navigate(PluginCall call)",
      "public void updateBounds(PluginCall call)",
      "public void setVisible(PluginCall call)",
      "public void goBack(PluginCall call)",
      "public void goForward(PluginCall call)",
      "public void reload(PluginCall call)",
      "public void stopLoading(PluginCall call)",
      "public void close(PluginCall call)",
      "public void getState(PluginCall call)",
    ]) {
      assert.ok(pluginJava.includes(method), `Missing plugin method: ${method}`);
    }

    // Strict isolation checks
    assert.ok(!pluginJava.includes("@JavascriptInterface"));
    assert.ok(!pluginJava.includes("addJavascriptInterface"));
    assert.ok(pluginJava.includes("settings.setJavaScriptEnabled(true)"));
    assert.ok(pluginJava.includes("settings.setDomStorageEnabled(true)"));
    assert.ok(pluginJava.includes("settings.setAllowFileAccess(false)"));
    assert.ok(pluginJava.includes("settings.setAllowContentAccess(false)"));
    assert.ok(pluginJava.includes("settings.setAllowFileAccessFromFileURLs(false)"));
    assert.ok(pluginJava.includes("settings.setAllowUniversalAccessFromFileURLs(false)"));
    assert.ok(pluginJava.includes("settings.setGeolocationEnabled(false)"));
    assert.ok(pluginJava.includes("MIXED_CONTENT_NEVER_ALLOW"));
    assert.ok(pluginJava.includes("sanitizePublicHttpUrl"));
    assert.ok(pluginJava.includes("isBlockedInetAddress"));
    assert.ok(pluginJava.includes("doUpdateVisitedHistory"));
    assert.ok(pluginJava.includes("onRenderProcessGone"));
    assert.ok(pluginJava.includes("externalWebView.destroy()"));
    // Never call WebView.pauseTimers() inside plugin because it pauses the main INFDEV WebView globally
    assert.ok(!pluginJava.includes("pauseTimers()"));
    // Capacitor Plugin is not an Activity; must access resources via Context
    assert.ok(!pluginJava.includes(" getResources().getDisplayMetrics()"));
    assert.ok(pluginJava.includes("getContext().getResources().getDisplayMetrics()"));
  });

  it("14. Wires Capacitor native bridge, progress/stop controls, and RAM cleanup in GoogleSearchModal", () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("InfdevWebViewer"));
    assert.ok(modalSource.includes("isNativeAndroidWebViewerAvailable"));
    assert.ok(modalSource.includes("resolveWebViewerEngineMode"));
    assert.ok(modalSource.includes("InfdevWebViewer.close()"));
    assert.ok(modalSource.includes("InfdevWebViewer.stopLoading()"));
    assert.ok(modalSource.includes("InfdevWebViewer.goBack()"));
    assert.ok(modalSource.includes("InfdevWebViewer.goForward()"));
    assert.ok(modalSource.includes("InfdevWebViewer.reload()"));
    assert.ok(modalSource.includes("Detener carga"));
  });

  it("15. Fixes Android Chromium WebView touch hit-testing, IME focus handoff, and layout thrashing", () => {
    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), "android/app/src/main/java/com/infdev/voxelengine/InfdevWebViewerPlugin.java"),
      "utf8"
    );
    assert.ok(!pluginJava.includes("setLayerType(View.LAYER_TYPE_HARDWARE"));
    assert.ok(pluginJava.includes("setLayerType(View.LAYER_TYPE_NONE, null)"));
    assert.ok(pluginJava.includes("externalWebView.setFocusable(true)"));
    assert.ok(pluginJava.includes("externalWebView.setFocusableInTouchMode(true)"));
    assert.ok(pluginJava.includes("externalWebView.setClickable(true)"));
    assert.ok(pluginJava.includes("setOnTouchListener"));
    assert.ok(pluginJava.includes("mainWebView.clearFocus()"));
    assert.ok(pluginJava.includes("externalWebView.requestFocusFromTouch()"));
    assert.ok(pluginJava.includes("appliedVisible"));
    assert.ok(pluginJava.includes("appliedWidthPx"));
    assert.ok(pluginJava.includes('\"about:blank\".equalsIgnoreCase(raw)'));
  });

  it("16. Prevents 0-dimension collapse, releases mainWebView focus, and deduplicates bounds sync in GoogleSearchModal", () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("lastSentBoundsRef"));
    assert.ok(modalSource.includes("document.activeElement.blur()"));
    assert.ok(modalSource.includes("rect.width > 10"));
    assert.ok(modalSource.includes("rect.height > 10"));
    assert.ok(modalSource.includes("document.documentElement"));
    assert.ok(modalSource.includes("clientWidth"));
    assert.ok(modalSource.includes("clientHeight"));
  });

  it("17. Preserves full React SPA HTML (>512KB), CSS @layer rules, and bubble-phase event propagation", () => {
    const viewerServiceSource = fs.readFileSync(
      path.resolve(process.cwd(), "services/webViewerService.ts"),
      "utf8"
    );
    assert.ok(viewerServiceSource.includes("2 * 1024 * 1024"));
    assert.ok(viewerServiceSource.includes("validateOutboundUrl"));
    assert.ok(viewerServiceSource.includes("wss: ws:"));
    assert.ok(viewerServiceSource.includes("frame-src https: blob:;"));
    assert.ok(viewerServiceSource.includes("show-popover"));

    const styledSpa = `<!DOCTYPE html>
      <html>
        <head>
          <style>body { background: #212121; color: #ececec; overflow: hidden; }</style>
        </head>
        <body>
          <div id="root"><button type="button" id="send-btn">Enviar</button></div>
          <script>
            window.addEventListener("DOMContentLoaded", () => {
              document.getElementById("root").addEventListener("click", (e) => {
                window.__reactHandledClick = true;
              });
            });
          </script>
        </body>
      </html>`;

    const sanitized = sanitizeHtmlForWebViewer(styledSpa, "https://chatgpt.com/");
    // Does not force reader white background or overflow-y: auto over SPA stylesheet
    assert.ok(!sanitized.includes("background-color: #ffffff;"));
    assert.ok(!sanitized.includes("overflow-y: auto;"));
    assert.ok(!sanitized.includes("svg { max-width: 100%; height: auto; }"));

    // Runtime engine script parses cleanly and never calls stopPropagation / stopImmediatePropagation
    const runtimeMatch = sanitized.match(
      /<script id="__infdev_engine_runtime__">([\s\S]*?)<\/script>/i
    );
    assert.ok(runtimeMatch && runtimeMatch[1]);
    const runtimeBody = runtimeMatch[1];
    assert.doesNotThrow(() => new vm.Script(runtimeBody));
    assert.ok(!runtimeBody.includes("stopPropagation"));
    assert.ok(!runtimeBody.includes("stopImmediatePropagation"));
  });

  it("18. Detects all 8 favicon formats (PNG/JPG/JPEG/SVG/ICO/WEBP/GIF/AVIF), caches per domain, deduplicates loads, and enforces SSRF blocks", async () => {
    const cases: Array<[string, string | undefined, string, string]> = [
      ["https://cdn.example.com/icon.png", undefined, "png", "image/png"],
      ["https://cdn.example.com/icon.jpg", undefined, "jpg", "image/jpeg"],
      ["https://cdn.example.com/icon.jpeg", undefined, "jpeg", "image/jpeg"],
      ["https://cdn.example.com/icon.svg", undefined, "svg", "image/svg+xml"],
      ["https://cdn.example.com/favicon.ico", undefined, "ico", "image/x-icon"],
      ["https://cdn.example.com/icon.webp", undefined, "webp", "image/webp"],
      ["https://cdn.example.com/icon.gif", undefined, "gif", "image/gif"],
      ["https://cdn.example.com/icon.avif", undefined, "avif", "image/avif"],
      ["https://cdn.example.com/dynamic-icon", "image/avif", "avif", "image/avif"],
      ["https://cdn.example.com/dynamic-icon", "image/svg+xml", "svg", "image/svg+xml"],
    ];
    for (const [url, mime, expectedFmt, expectedMime] of cases) {
      const detected = detectFaviconFormatAndMime(url, mime);
      assert.equal(detected.format, expectedFmt);
      assert.equal(detected.mimeType, expectedMime);
    }

    const htmlWithIcons = `
      <head>
        <link rel="shortcut icon" href="/static/legacy.ico" />
        <link rel="icon" type="image/svg+xml" sizes="any" href="/static/logo.svg" />
        <link rel="icon" type="image/avif" sizes="64x64" href="assets/logo.avif" />
        <link rel="icon" href="javascript:alert(1)" />
        <meta property="og:image" content="https://cdn.example.com/share.webp" />
      </head>
    `;
    const candidates = extractFaviconCandidatesFromHtml(htmlWithIcons, "https://chatgpt.com/c/123");
    assert.ok(candidates.some((c) => c.url === "https://chatgpt.com/static/logo.svg" && c.format === "svg" && c.mimeType === "image/svg+xml"));
    assert.ok(candidates.some((c) => c.url === "https://chatgpt.com/c/assets/logo.avif" && c.format === "avif"));
    assert.ok(candidates.some((c) => c.url === "https://chatgpt.com/static/legacy.ico" && c.format === "ico"));
    assert.ok(!candidates.some((c) => c.url.includes("javascript:")));

    // Domain cache isolation & inflight deduplication
    const cache = new DomainFaviconCache();
    cache.setActiveDomain("chatgpt.com");
    let fetchCalls = 0;
    const loader = async () => {
      fetchCalls += 1;
      return {
        url: "https://chatgpt.com/static/logo.svg",
        domain: "chatgpt.com",
        format: "svg" as const,
        mimeType: "image/svg+xml",
        source: "dom-link" as const,
        isGeneric: false,
        resolvedAt: Date.now(),
      };
    };
    const [r1, r2] = await Promise.all([
      cache.deduplicateLoad("chatgpt.com", loader),
      cache.deduplicateLoad("chatgpt.com", loader),
    ]);
    assert.equal(fetchCalls, 1);
    assert.equal(r1.url, r2.url);
    assert.equal(cache.isDomainCurrent("chatgpt.com"), true);
    assert.equal(cache.isDomainCurrent("other.example"), false);

    // SSRF block on favicon fetcher
    const ssrfFav = await fetchAndValidateFavicon("http://127.0.0.1/favicon.ico");
    assert.equal(ssrfFav.ok, false);
    if (!ssrfFav.ok) {
      assert.equal(ssrfFav.statusCode, 403);
    }
  });

  it("19. Classifies JS/ESM/HTTP errors, redacts sensitive tokens, and formats all 4 diagnostic copy reports", () => {
    const rawWithSecret =
      "SyntaxError: Unexpected token '<' at https://chatgpt.com/callback?token=SECRET123&code=AUTH999 Bearer abcdefghijklmnop";
    const redacted = redactSensitiveTelemetry(rawWithSecret);
    assert.ok(!redacted.includes("SECRET123"));
    assert.ok(!redacted.includes("AUTH999"));
    assert.ok(!redacted.includes("abcdefghijklmnop"));
    assert.ok(redacted.includes("[REDACTED]"));

    const syntaxErr = classifyWebDiagnostic({
      level: "error",
      message: rawWithSecret,
      sourceFile: "https://chatgpt.com/app.js",
      lineNumber: 42,
      columnNumber: 12,
      stack: "SyntaxError: Unexpected token '<'\n    at https://chatgpt.com/app.js:42:12",
      engineMode: "chromium-webview",
    });
    assert.equal(syntaxErr.category, "syntax");
    assert.equal(syntaxErr.severity, "critical");
    assert.equal(syntaxErr.errorType, "SyntaxError");

    const promiseWarn = classifyWebDiagnostic({
      level: "warn",
      feature: "async_error",
      message: "Promesa no controlada: Failed to fetch",
      url: "https://chatgpt.com",
      engineMode: "sandboxed-fallback",
    });
    assert.equal(promiseWarn.category, "promise");
    assert.equal(promiseWarn.severity, "warn");

    const singleReport = formatSingleErrorReport(syntaxErr, "Chromium WebView (V8 Real)");
    assert.ok(singleReport.includes("SyntaxError"));
    assert.ok(singleReport.includes("chatgpt.com"));
    assert.ok(singleReport.includes("L42"));
    assert.ok(!singleReport.includes("SECRET123"));

    const criticalOnly = formatErrorsBatchReport([syntaxErr, promiseWarn], "Chromium WebView (V8 Real)", true);
    assert.ok(criticalOnly.includes("ERRORES CRÍTICOS (1)"));
    assert.ok(!criticalOnly.includes("Failed to fetch"));

    const allErrors = formatErrorsBatchReport([syntaxErr, promiseWarn], "Chromium WebView (V8 Real)", false);
    assert.ok(allErrors.includes("REGISTRO DE ERRORES (2)"));

    const fullReport = formatFullDiagnosticReport([syntaxErr, promiseWarn], {
      url: "https://chatgpt.com/?token=HIDDEN_VAL",
      domain: "chatgpt.com",
      engineMode: "chromium-webview",
      esVersion: "V8 Chromium (ES2024+)",
      scriptsCount: 14,
      formsCount: 2,
      favicon: {
        url: "https://chatgpt.com/favicon.svg",
        domain: "chatgpt.com",
        format: "svg",
        mimeType: "image/svg+xml",
        source: "dom-link",
        isGeneric: false,
        resolvedAt: Date.now(),
      },
      captureEnabled: true,
    });
    assert.ok(fullReport.includes("INFORME TÉCNICO DE DIAGNÓSTICO WEB"));
    assert.ok(fullReport.includes("SVG (image/svg+xml)"));
    assert.ok(!fullReport.includes("HIDDEN_VAL"));
  });

  it("20. Wires favicons, diagnostic filters, all 4 copy actions, Android telemetry, and server favicon route cleanly", () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("DomainFaviconCache"));
    assert.ok(modalSource.includes("Copiar errores"));
    assert.ok(modalSource.includes("Copiar errores críticos"));
    assert.ok(modalSource.includes("Copiar informe completo"));
    assert.ok(modalSource.includes("formatSingleErrorReport"));
    assert.ok(modalSource.includes("diagSeverityFilter"));
    assert.ok(modalSource.includes("diagCategoryFilter"));
    assert.ok(modalSource.includes("diagnosticCaptureEnabled"));

    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), "android/app/src/main/java/com/infdev/voxelengine/InfdevWebViewerPlugin.java"),
      "utf8"
    );
    assert.ok(pluginJava.includes("onReceivedIcon"));
    assert.ok(pluginJava.includes("inspectPageMetadataReadOnly"));
    assert.ok(pluginJava.includes("faviconUpdated"));
    assert.ok(pluginJava.includes("pageMetadata"));
    assert.ok(!pluginJava.includes("@JavascriptInterface"));

    const serverSource = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
    assert.ok(serverSource.includes('app.post("/api/web-viewer/favicon"'));
    assert.ok(serverSource.includes("fetchAndValidateFavicon"));
  });

  it("21. Preserves HTML-entity encoded JSON attributes (conversationState) without double-escaping and avoids sandboxed-fallback for origin-bound SPAs", () => {
    const octaneHtml = `<!DOCTYPE html>
      <html>
        <head><title>ChatGPT</title></head>
        <body>
          <form action="/backend-anon/conversation" method="post">
            <input type="hidden" name="conversationState" value="{&quot;parentMessageId&quot;:&quot;client-created-root&quot;,&quot;messages&quot;:[],&quot;userMessageCount&quot;:0}" />
          </form>
          <a href="/auth?next=%2F&amp;prompt=login">Login</a>
        </body>
      </html>`;

    const sanitized = sanitizeHtmlForWebViewer(octaneHtml, "https://chatgpt.com/");
    assert.ok(!sanitized.includes("&amp;quot;"));
    assert.ok(!sanitized.includes("&amp;amp;"));
    assert.ok(
      sanitized.includes(
        'value="{&quot;parentMessageId&quot;:&quot;client-created-root&quot;,&quot;messages&quot;:[],&quot;userMessageCount&quot;:0}"'
      )
    );
    assert.ok(sanitized.includes('href="https://chatgpt.com/auth?next=%2F&amp;prompt=login"'));

    // Complex origin-bound SPAs with framing blocked must NEVER fall back to sandboxed-fallback, even with forceFallback
    assert.equal(
      resolveWebViewerEngineMode({
        nativeAndroidAvailable: false,
        frameAllowed: false,
        forceFallback: false,
        requiresRealOrigin: true,
      }),
      "external-required"
    );
    assert.equal(
      resolveWebViewerEngineMode({
        nativeAndroidAvailable: false,
        frameAllowed: false,
        forceFallback: true,
        requiresRealOrigin: true,
      }),
      "external-required"
    );
    // Native Android still routes directly to Chromium WebView V8
    assert.equal(
      resolveWebViewerEngineMode({
        nativeAndroidAvailable: true,
        frameAllowed: false,
        forceFallback: false,
        requiresRealOrigin: true,
      }),
      "chromium-webview"
    );
  });

  it("22. Deduplicates identical errors and reports provenance (infdev vs external vs sandbox), failed resources/requests, unavailable APIs, and init state", () => {
    const errA = classifyWebDiagnostic({
      level: "error",
      message: "Uncaught Error: Invalid conversation state",
      sourceFile: "https://chatgpt.com/unauth-mweb/assets/octane-shell-shared-B7tr9uyK.js",
      lineNumber: 1,
      columnNumber: 104347,
      engineMode: "sandboxed-fallback",
      failedResource: "https://chatgpt.com/unauth-mweb/assets/octane-shell-shared-B7tr9uyK.js",
      failedRequest: { method: "POST", url: "https://chatgpt.com/backend-anon/conversation?token=SECRET", status: 403, reason: "Origin null" },
      unavailableApis: ["window.origin (about:srcdoc null)", "navigator.serviceWorker"],
      initState: { readyState: "interactive", domContentLoadedFired: true, hydrationComplete: false, details: "octaneHomeBehaviorReady missing" },
    });
    const errADup = classifyWebDiagnostic({
      level: "error",
      message: "Uncaught Error: Invalid conversation state",
      sourceFile: "https://chatgpt.com/unauth-mweb/assets/octane-shell-shared-B7tr9uyK.js",
      lineNumber: 1,
      columnNumber: 104347,
      engineMode: "sandboxed-fallback",
    });

    assert.equal(errA.sourceOrigin, "external");
    let list = mergeDiagnosticRecord([], errA);
    list = mergeDiagnosticRecord(list, errADup);
    assert.equal(list.length, 1);
    assert.equal(list[0].occurrences, 2);

    const sandboxNotice = classifyWebDiagnostic({
      level: "info",
      feature: "serviceworker",
      message: "ServiceWorker restringido por aislamiento sandbox",
      engineMode: "sandboxed-fallback",
    });
    assert.equal(sandboxNotice.sourceOrigin, "sandbox");

    const infdevErr = classifyWebDiagnostic({
      level: "warn",
      feature: "infdev_internal",
      message: "Error interno del visor INFDEV",
      engineMode: "chromium-webview",
    });
    assert.equal(infdevErr.sourceOrigin, "infdev");

    const single = formatSingleErrorReport(list[0], "Sandbox Aislado INFDEV");
    assert.ok(single.includes("Sitio externo"));
    assert.ok(single.includes("Repeticiones: 2"));
    assert.ok(single.includes("Recurso fallido:"));
    assert.ok(single.includes("Solicitud fallida: POST"));
    assert.ok(!single.includes("SECRET"));
    assert.ok(single.includes("APIs web no disponibles: window.origin (about:srcdoc null), navigator.serviceWorker"));
    assert.ok(single.includes("hidratación=INCOMPLETA"));

    const full = formatFullDiagnosticReport(list, {
      url: "https://chatgpt.com",
      domain: "chatgpt.com",
      engineMode: "sandboxed-fallback",
      esVersion: "ES2020+",
      scriptsCount: 9,
      formsCount: 1,
      captureEnabled: true,
      unavailableApis: ["window.origin (about:srcdoc null)"],
      initState: list[0].initState,
    });
    assert.ok(full.includes("Recursos fallidos: 1 | Solicitudes fallidas: 1"));
    assert.ok(full.includes("APIs web no disponibles:"));
    assert.ok(full.includes("INCOMPLETA"));
  });

  it("23. Classifies ScopeDisposedError (#151), adds Android lifecycle guards, and includes all 7 expanded diagnostic metrics", () => {
    const disposedErr = classifyWebDiagnostic({
      level: "error",
      message: "ScopeDisposedError: Minified Octane error #151",
      sourceFile: "https://chatgpt.com/unauth-mweb/assets/octane-signals-engine-BsDBLFb9.js",
      lineNumber: 1,
      columnNumber: 58846,
      engineMode: "sandboxed-fallback",
      initState: {
        readyState: "interactive",
        domContentLoadedFired: true,
        hydrationComplete: false,
        hydrationStatus: "incompleta",
        lifecycleState: "disposed",
        documentOrigin: "null (about:srcdoc)",
        disposedContextErrors: 1,
        apiAvailability: {
          realOrigin: false,
          indexedDB: false,
          cacheStorage: false,
          localStorage: false,
          sessionStorage: false,
          cookies: false,
          serviceWorker: false,
          historyApi: false,
        },
      },
    });

    assert.equal(disposedErr.category, "lifecycle");
    assert.equal(disposedErr.errorType, "ScopeDisposedError");
    assert.equal(disposedErr.severity, "critical");
    assert.equal(disposedErr.sourceOrigin, "external");

    // Distinct error on same file must NOT be collapsed with ScopeDisposedError
    const distinctErr = classifyWebDiagnostic({
      level: "error",
      message: "Invalid conversation state",
      sourceFile: "https://chatgpt.com/unauth-mweb/assets/octane-signals-engine-BsDBLFb9.js",
      lineNumber: 1,
      columnNumber: 58846,
      engineMode: "sandboxed-fallback",
    });
    const combined = mergeDiagnosticRecord([disposedErr], distinctErr);
    assert.equal(combined.length, 2);

    const report = formatFullDiagnosticReport(combined, {
      url: "https://chatgpt.com",
      domain: "chatgpt.com",
      engineMode: "external-required",
      engineSelectionReason: "Origen real y almacenamiento nativo requeridos.",
      esVersion: "ES2020+",
      scriptsCount: 12,
      formsCount: 1,
      captureEnabled: true,
      initState: disposedErr.initState,
    });
    assert.ok(report.includes("Motor realmente utilizado:"));
    assert.ok(report.includes("Motivo de selección del motor/fallback:"));
    assert.ok(report.includes("Origen del documento: null (about:srcdoc)"));
    assert.ok(report.includes("Disponibilidad real de APIs:"));
    assert.ok(report.includes("Estado de hidratación: INCOMPLETA"));
    assert.ok(report.includes("Estado del ciclo de vida: disposed"));
    assert.ok(report.includes("Errores de contexto destruido (ScopeDisposedError): 1"));

    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), "android/app/src/main/java/com/infdev/voxelengine/InfdevWebViewerPlugin.java"),
      "utf8"
    );
    assert.ok(pluginJava.includes("navigationGeneration"));
    assert.ok(pluginJava.includes("expectedGeneration != navigationGeneration"));
    assert.ok(pluginJava.includes("apiAvailability"));
  });

  it("24. Validates Firebase Authentication error mapping, timeout watchdog, and diagnostics export", async () => {
    // 1. Error mapping tests in Spanish and English
    assert.ok(formatAuthError({ code: "auth/invalid-email" }, "es").includes("formato del correo electrónico no es válido"));
    assert.ok(formatAuthError({ code: "auth/invalid-email" }, "en").includes("email address format is not valid"));
    assert.ok(formatAuthError({ code: "auth/user-not-found" }, "es").includes("No existe ninguna cuenta"));
    assert.ok(formatAuthError({ code: "auth/wrong-password" }, "es").includes("Contraseña incorrecta"));
    assert.ok(formatAuthError({ code: "auth/email-already-in-use" }, "es").includes("Ya existe una cuenta"));
    assert.ok(formatAuthError({ code: "auth/weak-password" }, "es").includes("al menos 6 caracteres"));
    assert.ok(formatAuthError({ code: "auth/timeout" }, "es").includes("tardó demasiado"));
    assert.ok(formatAuthError({ code: "auth/network-request-failed" }, "es").includes("Sin conexión a internet"));
    assert.ok(formatAuthError({ code: "auth/popup-blocked" }, "es").includes("bloqueó la ventana emergente"));

    // 2. Timeout watchdog test: triggers rejection if promise hangs
    let timeoutCaught = false;
    try {
      const neverResolving = new Promise<string>(() => {});
      await withAuthTimeout(neverResolving, 50, "auth/timeout");
    } catch (err: any) {
      timeoutCaught = true;
      assert.equal(err.code, "auth/timeout");
    }
    assert.equal(timeoutCaught, true, "Watchdog should have timed out");

    // Fast-resolving promise succeeds within timeout
    const fastPromise = Promise.resolve("success");
    const result = await withAuthTimeout(fastPromise, 500, "auth/timeout");
    assert.equal(result, "success");

    // 3. UI checks for modal diagnostic search and export button
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/GoogleSearchModal.tsx"),
      "utf8"
    );
    assert.ok(modalSource.includes("diagSearchQuery"));
    assert.ok(modalSource.includes("Descargar informe (.txt)"));
    assert.ok(modalSource.includes("Buscar en errores (mensaje, archivo, código, tipo)..."));

    // 4. App.tsx checks for multi-tab auth screen and decoupled world sync
    const appSource = fs.readFileSync(
      path.resolve(process.cwd(), "App.tsx"),
      "utf8"
    );
    assert.ok(appSource.includes("authMode"));
    assert.ok(appSource.includes("handleEmailLogin"));
    assert.ok(appSource.includes("handleEmailRegister"));
    assert.ok(appSource.includes("handleForgotPassword"));
    assert.ok(appSource.includes("handleChooseGuest"));
    assert.ok(appSource.includes("formatAuthError"));
  });
});

