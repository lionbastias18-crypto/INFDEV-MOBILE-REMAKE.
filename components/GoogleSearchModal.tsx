import React, { useCallback, useEffect, useRef, useState } from "react";
import { playUiClickSound } from "../services/audioService";
import { authorizedFetch } from "../services/sessionClient";
import {
  InfdevWebViewer,
  isNativeAndroidWebViewerAvailable,
  type WebViewerEngineMode,
} from "../services/nativeWebViewerBridge";
import {
  buildGenericFavicon,
  classifyWebDiagnostic,
  detectFaviconFormatAndMime,
  detectRuntimeCapabilitiesSnapshot,
  DomainFaviconCache,
  extractDomainFromUrl,
  formatErrorsBatchReport,
  formatFullDiagnosticReport,
  formatSingleErrorReport,
  formatSourceOriginLabel,
  MAX_DIAGNOSTIC_RECORDS,
  mergeDiagnosticRecord,
  type DiagnosticInitState,
  type DiagnosticSourceOrigin,
  type FaviconCandidate,
  type RawDiagnosticInput,
  type ResolvedFavicon,
  type WebDiagnosticRecord,
} from "../services/webCompatibilityEngine";

export interface GoogleSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: string;
}

export interface WebViewerLink {
  text: string;
  url: string;
}

export interface WebViewerPayload {
  ok: true;
  finalUrl: string;
  status: number;
  title: string;
  description: string;
  contentType: string;
  html: string;
  links: WebViewerLink[];
  favicons?: FaviconCandidate[];
  truncated: boolean;
  spaShellDetected?: boolean;
  requiresRealOrigin?: boolean;
  requiresRealOriginReason?: string;
  frameAllowed?: boolean;
  frameBlockReason?: string;
}

export function resolveWebViewerEngineMode(options: {
  nativeAndroidAvailable: boolean;
  frameAllowed?: boolean;
  forceFallback?: boolean;
  requiresRealOrigin?: boolean;
}): WebViewerEngineMode {
  if (options.nativeAndroidAvailable) {
    return "chromium-webview";
  }
  if (!options.frameAllowed && options.requiresRealOrigin) {
    return "external-required";
  }
  if (!options.forceFallback && options.frameAllowed) {
    return "direct-frame";
  }
  if (options.requiresRealOrigin) {
    return "external-required";
  }
  return "sandboxed-fallback";
}

export function explainEngineSelectionReason(options: {
  engineMode: WebViewerEngineMode;
  nativeAndroidAvailable: boolean;
  webData?: WebViewerPayload | null;
  forceFallback?: boolean;
}): string {
  if (options.engineMode === "chromium-webview") {
    return "Android nativo detectado: Chromium WebView (V8) navega directamente al origen real sin conversión a srcdoc.";
  }
  if (options.engineMode === "external-required") {
    return (
      options.webData?.requiresRealOriginReason ||
      `La web bloquea iframe (${options.webData?.frameBlockReason || "X-Frame-Options/CSP"}) y requiere origen real y APIs incompatibles con about:srcdoc.`
    );
  }
  if (options.engineMode === "direct-frame") {
    return "El sitio permite framing HTTP; cargado directamente en su propio origen sin about:srcdoc.";
  }
  if (options.forceFallback) {
    return "Modo sandboxed-fallback seleccionado manualmente para inspección HTML aislada (origen null).";
  }
  return `El sitio bloqueó framing (${options.webData?.frameBlockReason || "X-Frame-Options/CSP"}) y no reportó dependencias de SPA con origen obligatorio; usando sandboxed-fallback (about:srcdoc).`;
}

export type WebViewerDiagnosticEntry = WebDiagnosticRecord;

export interface WebViewerRuntimeState {
  status: "idle" | "loading" | "active" | "warning" | "error";
  esVersion: string;
  scriptsCount: number;
  formsCount: number;
  unavailableApis: string[];
  initState: DiagnosticInitState | null;
  diagnostics: WebViewerDiagnosticEntry[];
}

export interface ViewerViewportMetrics {
  width: number;
  height: number;
  isLandscape: boolean;
  isCompactHeight: boolean;
  isNarrowWidth: boolean;
}

export function computeViewerViewportMetrics(width: number, height: number): ViewerViewportMetrics {
  const safeW = Math.max(240, Math.round(Number.isFinite(width) ? width : 1024));
  const safeH = Math.max(240, Math.round(Number.isFinite(height) ? height : 768));
  return {
    width: safeW,
    height: safeH,
    isLandscape: safeW > safeH,
    isCompactHeight: safeH < 600,
    isNarrowWidth: safeW < 640,
  };
}

const COMMON_DOMAIN_TLDS =
  "(?:com|org|net|es|io|dev|wiki|gg|edu|gov|co|tv|info|xyz|app|ai|me|uk|de|fr|mx|ar|cl|pe|br|it|pt|ru|jp|cn|nl|se|no|fi|pl|cz|ch|at|be|ca|au|nz|in|kr|tw|hk|sg|online|site|store|blog|tech|cloud|game|games|club|live|pro|top|icu|link|page|news|media)";

const BARE_DOMAIN_REGEX = new RegExp(
  `^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+${COMMON_DOMAIN_TLDS}(?::\\d{1,5})?(?:[/?#].*)?$`,
  "i"
);

export function buildGoogleSearchIframeUrl(query: string): string {
  const clean = query.trim();
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}&igu=1`;
}

export function buildGoogleExternalSearchUrl(query: string): string {
  const clean = query.trim();
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
}

export function extractWebUrlFromInput(rawInput: string): string | null {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (!BARE_DOMAIN_REGEX.test(candidate)) {
      return null;
    }
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    // Unwrap Google redirect links like https://www.google.com/url?q=https://...
    if ((host === "www.google.com" || host === "google.com") && parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (target) {
        return extractWebUrlFromInput(target);
      }
    }
    // Keep Google Search queries in the Google Search iframe mode
    if ((host === "www.google.com" || host === "google.com") && parsed.pathname === "/search") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export const GoogleSearchModal: React.FC<GoogleSearchModalProps> = ({
  isOpen,
  onClose,
  lang,
}) => {
  const isEs = lang !== "en";
  const [query, setQuery] = useState("");
  const [activeMode, setActiveMode] = useState<"idle" | "google" | "web">("idle");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [lastGoogleQuery, setLastGoogleQuery] = useState("");
  const [searchVersion, setSearchVersion] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [iframeError, setIframeError] = useState(false);
  const [iframeLoadCount, setIframeLoadCount] = useState(0);

  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webErrorBlocked, setWebErrorBlocked] = useState(false);
  const [activeWebUrl, setActiveWebUrl] = useState("");
  const [webData, setWebData] = useState<WebViewerPayload | null>(null);
  const [webHistory, setWebHistory] = useState<string[]>([]);
  const [webHistoryIndex, setWebHistoryIndex] = useState(-1);
  const [webNavVersion, setWebNavVersion] = useState(0);
  const [showPageLinks, setShowPageLinks] = useState(false);
  const [isFocusExpanded, setIsFocusExpanded] = useState(false);
  const [interactiveButtonNotice, setInteractiveButtonNotice] = useState<string | null>(null);
  const [forceSandboxedFallback, setForceSandboxedFallback] = useState(false);
  const [nativeProgress, setNativeProgress] = useState(0);
  const [nativeTitle, setNativeTitle] = useState("");
  const [nativeCanGoBack, setNativeCanGoBack] = useState(false);
  const [nativeCanGoForward, setNativeCanGoForward] = useState(false);
  const [runtimeState, setRuntimeState] = useState<WebViewerRuntimeState>({
    status: "idle",
    esVersion: "ES2020+",
    scriptsCount: 0,
    formsCount: 0,
    unavailableApis: [],
    initState: null,
    diagnostics: [],
  });
  const [showDiagnosticsPanel, setShowDiagnosticsPanel] = useState(false);
  const [currentFavicon, setCurrentFavicon] = useState<ResolvedFavicon | null>(null);
  const [diagnosticCaptureEnabled, setDiagnosticCaptureEnabled] = useState(true);
  const [diagSeverityFilter, setDiagSeverityFilter] = useState<"all" | "critical" | "error" | "warn">("all");
  const [diagCategoryFilter, setDiagCategoryFilter] = useState<"all" | "js" | "network" | "dom">("all");
  const [diagSearchQuery, setDiagSearchQuery] = useState("");
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const [viewport, setViewport] = useState<ViewerViewportMetrics>(() =>
    typeof window !== "undefined"
      ? computeViewerViewportMetrics(
          window.visualViewport?.width ?? window.innerWidth,
          window.visualViewport?.height ?? window.innerHeight
        )
      : computeViewerViewportMetrics(1024, 768)
  );

  const [history, setHistory] = useState<string[]>([]);
  const nativeAndroidAvailable = isNativeAndroidWebViewerAvailable();
  const webRequestIdRef = useRef(0);
  const webAbortControllerRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nativeViewportRef = useRef<HTMLDivElement | null>(null);
  const nativeSessionActiveRef = useRef(false);
  const lastNativeSyncedUrlRef = useRef("");
  const faviconCacheRef = useRef(new DomainFaviconCache());
  const isMountedRef = useRef(true);
  const isOpenRef = useRef(isOpen);
  const activeModeRef = useRef(activeMode);
  const diagnosticCaptureEnabledRef = useRef(true);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const lastSentBoundsRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
    visible: boolean;
  } | null>(null);
  const openWebUrlRef = useRef<
    ((url: string, behavior?: "push" | "replace" | "none") => Promise<void>) | null
  >(null);

  useEffect(() => {
    diagnosticCaptureEnabledRef.current = diagnosticCaptureEnabled;
  }, [diagnosticCaptureEnabled]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    activeModeRef.current = activeMode;
  }, [activeMode]);

  const copyToClipboardSafely = useCallback(async (text: string, label: string) => {
    let copied = false;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== "undefined") {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }

    if (copyFeedbackTimerRef.current && typeof window !== "undefined") {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    setCopyFeedback(
      copied
        ? label
        : isEs
          ? "No se pudo acceder al portapapeles"
          : "Clipboard unavailable"
    );
    if (typeof window !== "undefined") {
      copyFeedbackTimerRef.current = window.setTimeout(() => setCopyFeedback(null), 2400);
    }
  }, [isEs]);

  const pushDiagnosticRecord = useCallback((input: RawDiagnosticInput) => {
    if (!diagnosticCaptureEnabledRef.current || !isMountedRef.current) return;
    const record = classifyWebDiagnostic(input);
    setRuntimeState((prev) => {
      const updated = mergeDiagnosticRecord(prev.diagnostics, record, MAX_DIAGNOSTIC_RECORDS);
      const hasErr = updated.some((d) => d.severity === "critical" || d.severity === "error" || d.level === "error");
      const hasWarn = updated.some((d) => d.severity === "warn" || d.level === "warn");
      const mergedUnavailableApis = record.unavailableApis?.length
        ? Array.from(new Set([...prev.unavailableApis, ...record.unavailableApis])).slice(0, 16)
        : prev.unavailableApis;
      const nextInitState: DiagnosticInitState | null =
        record.initState || prev.initState
          ? {
              ...(prev.initState || {}),
              ...(record.initState || {}),
              apiAvailability:
                record.initState?.apiAvailability || prev.initState?.apiAvailability
                  ? {
                      ...(prev.initState?.apiAvailability || {}),
                      ...(record.initState?.apiAvailability || {}),
                    }
                  : undefined,
              disposedContextErrors: Math.max(
                prev.initState?.disposedContextErrors ?? 0,
                record.initState?.disposedContextErrors ?? 0,
                updated.filter((d) => d.category === "lifecycle" || d.errorType === "ScopeDisposedError").length
              ),
            }
          : null;
      return {
        ...prev,
        status: hasErr ? "error" : hasWarn ? "warning" : "active",
        unavailableApis: mergedUnavailableApis,
        initState: nextInitState,
        diagnostics: updated,
      };
    });
  }, []);

  const resolveDomainFavicon = useCallback(
    (targetUrl: string, candidates?: FaviconCandidate[]) => {
      const domain = extractDomainFromUrl(targetUrl);
      if (!domain) {
        setCurrentFavicon(null);
        return;
      }
      faviconCacheRef.current.setActiveDomain(domain);
      const cached = faviconCacheRef.current.get(domain);
      if (cached && !cached.isGeneric) {
        setCurrentFavicon(cached);
        return;
      }

      // Prevent stale favicon from an earlier domain showing during navigation
      setCurrentFavicon(buildGenericFavicon(domain));

      const candidateList: FaviconCandidate[] =
        candidates && candidates.length > 0
          ? candidates
          : (() => {
              try {
                return [
                  {
                    url: new URL("/favicon.ico", targetUrl).toString(),
                    rel: "root-fallback",
                    format: "ico",
                    mimeType: "image/x-icon",
                    score: 10,
                  },
                ];
              } catch {
                return [];
              }
            })();

      if (candidateList.length === 0) return;

      const probeDirectImage = (url: string): Promise<{ ok: boolean; width?: number; height?: number }> =>
        new Promise((resolve) => {
          if (typeof Image === "undefined") {
            resolve({ ok: false });
            return;
          }
          const img = new Image();
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            img.onload = null;
            img.onerror = null;
            resolve(ok ? { ok: true, width: img.naturalWidth || undefined, height: img.naturalHeight || undefined } : { ok: false });
          };
          const timer = window.setTimeout(() => finish(false), 3500);
          img.referrerPolicy = "no-referrer";
          img.onload = () => finish(img.naturalWidth > 0 || url.toLowerCase().includes(".svg"));
          img.onerror = () => finish(false);
          img.src = url;
        });

      void faviconCacheRef.current
        .deduplicateLoad(domain, async () => {
          for (const candidate of candidateList.slice(0, 4)) {
            if (!faviconCacheRef.current.isDomainCurrent(domain)) {
              return buildGenericFavicon(domain);
            }
            if (candidate.url.startsWith("data:image/")) {
              return {
                url: candidate.url,
                domain,
                format: candidate.format,
                mimeType: candidate.mimeType,
                width: candidate.width,
                height: candidate.height,
                source: "dom-link",
                isGeneric: false,
                resolvedAt: Date.now(),
              };
            }

            const directProbe = await probeDirectImage(candidate.url);
            if (directProbe.ok) {
              return {
                url: candidate.url,
                domain,
                format: candidate.format,
                mimeType: candidate.mimeType,
                width: directProbe.width || candidate.width,
                height: directProbe.height || candidate.height,
                source:
                  candidate.rel.includes("meta") || candidate.rel === "og:image"
                    ? "meta-tag"
                    : candidate.rel === "root-fallback"
                      ? "root-fallback"
                      : "dom-link",
                isGeneric: false,
                resolvedAt: Date.now(),
              };
            }

            if (!nativeAndroidAvailable) {
              try {
                const res = await authorizedFetch("/api/web-viewer/favicon", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ url: candidate.url }),
                });
                const favJson = await res.json().catch(() => null);
                if (res.ok && favJson?.ok && typeof favJson.dataUrl === "string") {
                  return {
                    url: favJson.dataUrl,
                    domain,
                    format: favJson.format || candidate.format,
                    mimeType: favJson.mimeType || candidate.mimeType,
                    width: candidate.width,
                    height: candidate.height,
                    source: "dom-link",
                    isGeneric: false,
                    resolvedAt: Date.now(),
                  };
                }
              } catch {
                // Non-blocking fallback
              }
            }
          }
          return buildGenericFavicon(domain);
        })
        .then((resolved) => {
          if (isMountedRef.current && faviconCacheRef.current.isDomainCurrent(domain) && !resolved.isGeneric) {
            setCurrentFavicon(resolved);
          }
        })
        .catch(() => {});
    },
    [nativeAndroidAvailable]
  );

  const getLayoutViewportSize = () => {
    if (typeof window === "undefined") {
      return { width: 1024, height: 768 };
    }
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    return {
      width: (docEl && docEl.clientWidth > 0 ? docEl.clientWidth : window.innerWidth) || 1024,
      height: (docEl && docEl.clientHeight > 0 ? docEl.clientHeight : window.innerHeight) || 768,
    };
  };

  const closeNativeWebViewer = useCallback(() => {
    if (!nativeAndroidAvailable || !nativeSessionActiveRef.current) return;
    nativeSessionActiveRef.current = false;
    lastNativeSyncedUrlRef.current = "";
    lastSentBoundsRef.current = null;
    setNativeProgress(0);
    setNativeCanGoBack(false);
    setNativeCanGoForward(false);
    setNativeTitle("");
    void InfdevWebViewer.close().catch(() => {});
  }, [nativeAndroidAvailable]);

  const syncNativeWebViewerBounds = useCallback(
    (forceVisible?: boolean) => {
      if (!isMountedRef.current || !isOpenRef.current || !nativeAndroidAvailable || !nativeSessionActiveRef.current) {
        return;
      }
      const rect = nativeViewportRef.current?.getBoundingClientRect();
      const shouldShow =
        typeof forceVisible === "boolean"
          ? forceVisible
          : isOpen &&
            activeMode === "web" &&
            !showDiagnosticsPanel &&
            !showPageLinks &&
            !webError;

      if (!rect || rect.width <= 1 || rect.height <= 1) {
        if (!lastSentBoundsRef.current || lastSentBoundsRef.current.visible) {
          lastSentBoundsRef.current = lastSentBoundsRef.current
            ? { ...lastSentBoundsRef.current, visible: false }
            : null;
          void InfdevWebViewer.setVisible({ visible: false }).catch(() => {});
        }
        return;
      }

      const { width: viewportWidth, height: viewportHeight } = getLayoutViewportSize();
      const nextBounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        viewportWidth,
        viewportHeight,
        visible: shouldShow,
      };

      const prevBounds = lastSentBoundsRef.current;
      if (
        prevBounds &&
        prevBounds.x === nextBounds.x &&
        prevBounds.y === nextBounds.y &&
        prevBounds.width === nextBounds.width &&
        prevBounds.height === nextBounds.height &&
        prevBounds.viewportWidth === nextBounds.viewportWidth &&
        prevBounds.viewportHeight === nextBounds.viewportHeight &&
        prevBounds.visible === nextBounds.visible
      ) {
        return;
      }

      lastSentBoundsRef.current = nextBounds;
      void InfdevWebViewer.updateBounds(nextBounds).catch(() => {});
    },
    [
      nativeAndroidAvailable,
      isOpen,
      activeMode,
      showDiagnosticsPanel,
      showPageLinks,
      webError,
    ]
  );

  const syncViewportMetrics = useCallback(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    const width = vv?.width ?? window.innerWidth;
    const height = vv?.height ?? window.innerHeight;
    const offsetTop = vv?.offsetTop ?? 0;

    setViewport(computeViewerViewportMetrics(width, height));

    if (dialogRef.current) {
      dialogRef.current.style.setProperty("--infdev-viewer-w", `${Math.max(240, Math.floor(width))}px`);
      dialogRef.current.style.setProperty("--infdev-viewer-h", `${Math.max(240, Math.floor(height))}px`);
      dialogRef.current.style.setProperty("--infdev-viewer-top", `${Math.max(0, Math.floor(offsetTop))}px`);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    syncViewportMetrics();

    const rafId = window.requestAnimationFrame(syncViewportMetrics);
    const vv = window.visualViewport;
    window.addEventListener("resize", syncViewportMetrics);
    window.addEventListener("orientationchange", syncViewportMetrics);
    vv?.addEventListener("resize", syncViewportMetrics);
    vv?.addEventListener("scroll", syncViewportMetrics);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncViewportMetrics);
      window.removeEventListener("orientationchange", syncViewportMetrics);
      vv?.removeEventListener("resize", syncViewportMetrics);
      vv?.removeEventListener("scroll", syncViewportMetrics);
    };
  }, [isOpen, activeMode, isFocusExpanded, syncViewportMetrics]);

  // Native Android Chromium WebView event listeners + memory cleanup
  useEffect(() => {
    if (!nativeAndroidAvailable) return;
    if (!isOpen) {
      closeNativeWebViewer();
      return;
    }

    let disposed = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const setupListeners = async () => {
      try {
        const navHandle = await InfdevWebViewer.addListener("navigationState", (state) => {
          if (disposed || !nativeSessionActiveRef.current) return;
          setNativeProgress(state.progress);
          setNativeCanGoBack(Boolean(state.canGoBack));
          setNativeCanGoForward(Boolean(state.canGoForward));
          if (state.title) setNativeTitle(state.title);
          setWebLoading(Boolean(state.loading));
          if (state.url && state.url !== lastNativeSyncedUrlRef.current) {
            lastNativeSyncedUrlRef.current = state.url;
            setActiveWebUrl(state.url);
            setQuery(state.url);
          }
          setRuntimeState((prev) => ({
            ...prev,
            status: state.loading
              ? "loading"
              : prev.status === "error"
                ? "error"
                : prev.diagnostics.some((d) => d.level === "warn")
                  ? "warning"
                  : "active",
            esVersion: "V8 Chromium (ES2024+)",
          }));
        });
        handles.push(navHandle);

        const consoleHandle = await InfdevWebViewer.addListener("consoleMessage", (ev) => {
          if (disposed || !nativeSessionActiveRef.current) return;
          pushDiagnosticRecord({
            level: ev.level,
            message: String(ev.message || ""),
            sourceFile: ev.sourceId || undefined,
            lineNumber: ev.lineNumber || undefined,
            url: lastNativeSyncedUrlRef.current || undefined,
            engineMode: "chromium-webview",
          });
        });
        handles.push(consoleHandle);

        const errorHandle = await InfdevWebViewer.addListener("loadError", (ev) => {
          if (disposed || !nativeSessionActiveRef.current) return;
          const isMainFrame = ev.isMainFrame !== false;
          if (isMainFrame) {
            setWebLoading(false);
          }
          pushDiagnosticRecord({
            level: ev.isHttpError && ev.errorCode < 500 && !isMainFrame ? "warn" : "error",
            severity: ev.errorCode >= 500 || ev.errorCode <= -1000 ? "critical" : ev.isHttpError ? "warn" : "error",
            message: `${ev.description || "Error de carga"} (${ev.errorCode})`,
            feature: ev.isHttpError ? "http" : "webview",
            httpStatus: ev.isHttpError ? ev.errorCode : undefined,
            url: ev.url || lastNativeSyncedUrlRef.current || undefined,
            sourceFile: ev.url || undefined,
            engineMode: "chromium-webview",
          });
          if (isMainFrame && (!ev.isHttpError || ev.errorCode >= 500 || ev.errorCode <= -1000)) {
            setWebError(
              ev.description ||
                (isEs
                  ? "No se pudo cargar esta página en Chromium WebView."
                  : "Could not load this page in Chromium WebView.")
            );
            void InfdevWebViewer.setVisible({ visible: false }).catch(() => {});
          }
        });
        handles.push(errorHandle);

        const faviconHandle = await InfdevWebViewer.addListener("faviconUpdated", (ev) => {
          if (disposed || !nativeSessionActiveRef.current) return;
          const domain = ev.domain || extractDomainFromUrl(ev.url || lastNativeSyncedUrlRef.current);
          if (!domain || !faviconCacheRef.current.isDomainCurrent(domain)) return;
          if (ev.dataUrl) {
            const resolved: ResolvedFavicon = {
              url: ev.dataUrl,
              domain,
              format: "png",
              mimeType: "image/png",
              width: ev.width || 48,
              height: ev.height || 48,
              source: "native-webview",
              isGeneric: false,
              resolvedAt: Date.now(),
            };
            faviconCacheRef.current.set(domain, resolved);
            setCurrentFavicon(resolved);
          }
        });
        handles.push(faviconHandle);

        const metaHandle = await InfdevWebViewer.addListener("pageMetadata", (ev) => {
          if (disposed || !nativeSessionActiveRef.current) return;
          const apiMap = ev.apiAvailability && typeof ev.apiAvailability === "object" ? ev.apiAvailability : undefined;
          const restrictedFromNative = apiMap
            ? Object.entries(apiMap)
                .filter(([, available]) => !available)
                .map(([apiKey]) => apiKey)
            : [];
          const hydrationDone = ev.hydrationComplete === true || ev.readyState === "complete";
          setRuntimeState((prev) => ({
            ...prev,
            scriptsCount: Number(ev.scriptsCount) || prev.scriptsCount,
            formsCount: Number(ev.formsCount) || prev.formsCount,
            unavailableApis:
              restrictedFromNative.length > 0
                ? Array.from(new Set([...prev.unavailableApis, ...restrictedFromNative])).slice(0, 16)
                : prev.unavailableApis,
            initState: {
              ...(prev.initState || {}),
              readyState: ev.readyState || prev.initState?.readyState || "complete",
              domContentLoadedFired: ev.readyState === "interactive" || ev.readyState === "complete" || prev.initState?.domContentLoadedFired,
              hydrationComplete: hydrationDone,
              hydrationStatus: hydrationDone ? "completa" : ev.readyState === "interactive" ? "incompleta" : "desconocida",
              lifecycleState: hydrationDone ? "ready" : "interactive",
              documentOrigin: ev.documentOrigin || prev.initState?.documentOrigin,
              apiAvailability: apiMap ? { ...(prev.initState?.apiAvailability || {}), ...apiMap } : prev.initState?.apiAvailability,
            },
          }));
          if (ev.url) {
            const normalizedCandidates: FaviconCandidate[] = Array.isArray(ev.favicons)
              ? ev.favicons
                  .filter((f) => Boolean(f?.url))
                  .map((f, idx) => {
                    const fmt = detectFaviconFormatAndMime(f.url, f.type);
                    return {
                      url: f.url,
                      rel: f.rel || "icon",
                      format: fmt.format,
                      mimeType: fmt.mimeType,
                      sizes: f.sizes || undefined,
                      score: 100 - idx * 5,
                    };
                  })
              : [];
            if (normalizedCandidates.length > 0) {
              resolveDomainFavicon(ev.url, normalizedCandidates);
            }
          }
        });
        handles.push(metaHandle);
      } catch {
        // Plugin listeners unavailable
      }
    };

    void setupListeners();

    return () => {
      disposed = true;
      for (const h of handles) {
        void h.remove().catch(() => {});
      }
    };
  }, [isOpen, nativeAndroidAvailable, closeNativeWebViewer, isEs, pushDiagnosticRecord, resolveDomainFavicon]);

  // Keep native Chromium WebView bounds synchronized with DOM slot & drawers
  useEffect(() => {
    if (!nativeAndroidAvailable || !isOpen || activeMode !== "web") return;
    syncNativeWebViewerBounds();

    const rafId = window.requestAnimationFrame(() => syncNativeWebViewerBounds());
    const targetEl = nativeViewportRef.current;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && targetEl) {
      observer = new ResizeObserver(() => syncNativeWebViewerBounds());
      observer.observe(targetEl);
    }
    const onLayout = () => syncNativeWebViewerBounds();
    window.addEventListener("resize", onLayout);
    window.addEventListener("orientationchange", onLayout);
    window.visualViewport?.addEventListener("resize", onLayout);
    window.visualViewport?.addEventListener("scroll", onLayout);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", onLayout);
      window.removeEventListener("orientationchange", onLayout);
      window.visualViewport?.removeEventListener("resize", onLayout);
      window.visualViewport?.removeEventListener("scroll", onLayout);
    };
  }, [
    nativeAndroidAvailable,
    isOpen,
    activeMode,
    isFocusExpanded,
    showDiagnosticsPanel,
    showPageLinks,
    webError,
    viewport,
    syncNativeWebViewerBounds,
  ]);

  // Ensure native WebView + in-flight requests + timers are destroyed on unmount (4 GB RAM safety)
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      webRequestIdRef.current += 1;
      if (copyFeedbackTimerRef.current && typeof window !== "undefined") {
        window.clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
      webAbortControllerRef.current?.abort();
      closeNativeWebViewer();
    };
  }, [closeNativeWebViewer]);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;

    const handleMessage = (event: MessageEvent) => {
      if (!isMountedRef.current || !isOpenRef.current || activeModeRef.current !== "web") return;
      if (!event.data || typeof event.data !== "object") return;
      if (event.data.type === "INFDEV_WEB_NAVIGATE" && typeof event.data.url === "string") {
        const rawTarget = event.data.url.trim();
        if (!rawTarget) return;

        const maybeUrl = extractWebUrlFromInput(rawTarget);
        if (maybeUrl) {
          void openWebUrlRef.current?.(maybeUrl, "push");
        } else {
          try {
            const base = activeWebUrl || "https://chatgpt.com";
            const resolved = new URL(rawTarget, base).toString();
            void openWebUrlRef.current?.(resolved, "push");
          } catch {
            setInteractiveButtonNotice(
              isEs
                ? `Enlace no compatible dentro del visor: ${rawTarget.slice(0, 60)}`
                : `Unsupported link inside viewer: ${rawTarget.slice(0, 60)}`
            );
          }
        }
      } else if (event.data.type === "INFDEV_WEB_BUTTON_CLICK") {
        const rawLabel = typeof event.data.label === "string" ? event.data.label.trim() : "";
        setInteractiveButtonNotice(
          rawLabel
            ? isEs
              ? `El botón «${rawLabel}» requiere la sesión interactiva completa de la web.`
              : `The button "${rawLabel}" requires the site's full interactive session.`
            : isEs
              ? "Este control interactivo requiere la sesión completa de la web."
              : "This interactive control requires the site's full interactive session."
        );
      } else if (event.data.type === "INFDEV_WEB_LIFECYCLE") {
        const nextInit =
          event.data.initState && typeof event.data.initState === "object"
            ? (event.data.initState as DiagnosticInitState)
            : null;
        setRuntimeState((prev) => ({
          ...prev,
          initState: {
            ...(prev.initState || {}),
            ...(nextInit || {}),
            lifecycleState:
              event.data.lifecycleState === "disposed" ? "disposed" : nextInit?.lifecycleState || prev.initState?.lifecycleState,
          },
        }));
      } else if (event.data.type === "INFDEV_WEB_RUNTIME_READY") {
        setRuntimeState((prev) => ({
          ...prev,
          status:
            prev.status === "error"
              ? "error"
              : prev.diagnostics.some((d) => d.level === "warn")
                ? "warning"
                : "active",
          esVersion: typeof event.data.esVersion === "string" ? event.data.esVersion : "ES2020+",
          scriptsCount: Number(event.data.scriptsCount) || 0,
          formsCount: Number(event.data.formsCount) || 0,
          unavailableApis: Array.isArray(event.data.unavailableApis)
            ? event.data.unavailableApis.filter((a: unknown): a is string => typeof a === "string")
            : prev.unavailableApis,
          initState:
            event.data.initState && typeof event.data.initState === "object"
              ? { ...(prev.initState || {}), ...(event.data.initState as DiagnosticInitState) }
              : prev.initState,
        }));
      } else if (event.data.type === "INFDEV_WEB_DIAGNOSTICS") {
        const rawMsg = typeof event.data.message === "string" ? event.data.message : "";
        if (!rawMsg) return;
        const level: "info" | "warn" | "error" =
          event.data.level === "error" ? "error" : event.data.level === "warn" ? "warn" : "info";
        const sourceOrigin: DiagnosticSourceOrigin | undefined =
          event.data.sourceOrigin === "infdev" ||
          event.data.sourceOrigin === "external" ||
          event.data.sourceOrigin === "sandbox"
            ? event.data.sourceOrigin
            : undefined;
        pushDiagnosticRecord({
          level,
          message: rawMsg,
          feature: typeof event.data.feature === "string" ? event.data.feature : undefined,
          errorType: typeof event.data.errorType === "string" ? event.data.errorType : undefined,
          sourceOrigin,
          sourceFile: typeof event.data.sourceFile === "string" ? event.data.sourceFile : undefined,
          lineNumber: Number(event.data.lineNumber) || undefined,
          columnNumber: Number(event.data.columnNumber) || undefined,
          failedResource: typeof event.data.failedResource === "string" ? event.data.failedResource : undefined,
          unavailableApis: Array.isArray(event.data.unavailableApis)
            ? event.data.unavailableApis.filter((a: unknown): a is string => typeof a === "string")
            : undefined,
          failedRequest:
            event.data.failedRequest && typeof event.data.failedRequest === "object"
              ? event.data.failedRequest
              : undefined,
          initState:
            event.data.initState && typeof event.data.initState === "object"
              ? (event.data.initState as DiagnosticInitState)
              : undefined,
          stack: typeof event.data.stack === "string" ? event.data.stack : undefined,
          details: typeof event.data.details === "string" ? event.data.details : undefined,
          url: activeWebUrl || undefined,
          engineMode: "sandboxed-fallback",
        });
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [isOpen, activeWebUrl, isEs, pushDiagnosticRecord]);

  if (!isOpen) return null;

  const detectedInputUrl = extractWebUrlFromInput(query);
  const isBrowsing = activeMode !== "idle";
  const compactChrome = isBrowsing && viewport.isCompactHeight;
  const hideTopChrome = isBrowsing && isFocusExpanded;

  const quickSuggestions = isEs
    ? [
        "Recetas de crafteo esenciales estilo Minecraft",
        "Nivel óptimo Y para encontrar diamantes",
        "Ideas de construcción medieval voxel",
        "Guía de aldeas y encantamientos",
      ]
    : [
        "Essential Minecraft-style crafting recipes",
        "Best Y level to mine diamonds",
        "Voxel medieval castle building ideas",
        "Villages and enchantments guide",
      ];

  const quickWebsites = isEs
    ? [
        { label: "ChatGPT (chatgpt.com)", url: "https://chatgpt.com" },
        { label: "Wikipedia: Minecraft", url: "https://es.wikipedia.org/wiki/Minecraft" },
        { label: "Minecraft.net (Oficial)", url: "https://www.minecraft.net/es-es" },
        { label: "Minecraft Wiki (EN)", url: "https://minecraft.wiki" },
      ]
    : [
        { label: "ChatGPT (chatgpt.com)", url: "https://chatgpt.com" },
        { label: "Wikipedia: Minecraft", url: "https://en.wikipedia.org/wiki/Minecraft" },
        { label: "Minecraft.net (Official)", url: "https://www.minecraft.net/en-us" },
        { label: "Minecraft Wiki", url: "https://minecraft.wiki" },
      ];

  const pushInputHistory = (entry: string) => {
    setHistory((prev) =>
      [entry, ...prev.filter((q) => q.toLowerCase() !== entry.toLowerCase())].slice(0, 6)
    );
  };

  const openWebUrl = async (
    targetUrl: string,
    historyBehavior: "push" | "replace" | "none" = "push"
  ) => {
    const reqId = ++webRequestIdRef.current;
    webAbortControllerRef.current?.abort();
    const controller = new AbortController();
    webAbortControllerRef.current = controller;

    playUiClickSound("tap");
    setActiveMode("web");
    setQuery(targetUrl);
    setActiveWebUrl(targetUrl);
    setWebLoading(true);
    setWebError(null);
    setWebErrorBlocked(false);
    setShowPageLinks(false);
    setInteractiveButtonNotice(null);
    setShowDiagnosticsPanel(false);
    setForceSandboxedFallback(false);
    setNativeProgress(nativeAndroidAvailable ? 10 : 0);
    let initialOrigin = "";
    try {
      initialOrigin = new URL(targetUrl).origin;
    } catch {}
    setRuntimeState({
      status: "loading",
      esVersion: nativeAndroidAvailable ? "V8 Chromium (ES2024+)" : "ES2020+",
      scriptsCount: 0,
      formsCount: 0,
      unavailableApis: [],
      initState: {
        readyState: "loading",
        domContentLoadedFired: false,
        hydrationStatus: "no_iniciada",
        lifecycleState: "loading",
        documentOrigin: nativeAndroidAvailable ? initialOrigin || undefined : undefined,
        disposedContextErrors: 0,
      },
      diagnostics: [],
    });
    setWebNavVersion((v) => v + 1);
    pushInputHistory(targetUrl);

    if (historyBehavior === "push") {
      setWebHistory((prev) => {
        const truncated = prev.slice(0, webHistoryIndex + 1);
        if (truncated[truncated.length - 1] === targetUrl) {
          setWebHistoryIndex(truncated.length - 1);
          return truncated;
        }
        const next = [...truncated, targetUrl];
        setWebHistoryIndex(next.length - 1);
        return next;
      });
    } else if (historyBehavior === "replace") {
      setWebHistory([targetUrl]);
      setWebHistoryIndex(0);
    }

    // Tier 1: Real Chromium WebView (V8) on Capacitor Android
    resolveDomainFavicon(targetUrl);
    if (nativeAndroidAvailable) {
      setWebData(null);
      try {
        if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        await new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
        );
        if (reqId !== webRequestIdRef.current) return;
        const rect = nativeViewportRef.current?.getBoundingClientRect();
        const { width: viewportWidth, height: viewportHeight } = getLayoutViewportSize();
        const initialBounds = {
          x: rect && rect.width > 10 ? Math.round(rect.left) : 0,
          y: rect && rect.height > 10 ? Math.round(rect.top) : 120,
          width: rect && rect.width > 10 ? Math.round(rect.width) : Math.max(300, viewportWidth - 24),
          height: rect && rect.height > 10 ? Math.round(rect.height) : Math.max(300, viewportHeight - 180),
          viewportWidth,
          viewportHeight,
          visible: true,
        };
        lastNativeSyncedUrlRef.current = targetUrl;
        const wasActive = nativeSessionActiveRef.current;
        nativeSessionActiveRef.current = true;
        if (wasActive) {
          await InfdevWebViewer.navigate({ url: targetUrl });
          syncNativeWebViewerBounds(true);
        } else {
          lastSentBoundsRef.current = initialBounds;
          await InfdevWebViewer.open({
            url: targetUrl,
            ...initialBounds,
          });
          window.requestAnimationFrame(() => syncNativeWebViewerBounds());
        }
      } catch (err) {
        if (reqId !== webRequestIdRef.current) return;
        nativeSessionActiveRef.current = false;
        lastSentBoundsRef.current = null;
        setWebLoading(false);
        setWebError(
          err instanceof Error && err.message
            ? err.message
            : isEs
              ? "No se pudo abrir la web en Chromium WebView."
              : "Could not open website in Chromium WebView."
        );
      }
      return;
    }

    // Tier 2 / Tier 3: Web/Desktop browser (/api/web-viewer header check + direct frame or isolated fallback)
    try {
      const res = await authorizedFetch("/api/web-viewer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl }),
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (reqId !== webRequestIdRef.current) return;

      if (!res.ok || !payload?.ok) {
        setWebData(null);
        setWebErrorBlocked(Boolean(payload?.blockedBySiteProtection));
        if (typeof payload?.finalUrl === "string" && payload.finalUrl) {
          setActiveWebUrl(payload.finalUrl);
        }
        pushDiagnosticRecord({
          level: "error",
          severity: res.status >= 500 ? "critical" : "error",
          httpStatus: res.status,
          feature: "http",
          url: payload?.finalUrl || targetUrl,
          message: payload?.error || `Error HTTP ${res.status} al cargar ${targetUrl}`,
          engineMode: "sandboxed-fallback",
        });
        setWebError(
          payload?.error ||
            (isEs
              ? "No se pudo cargar esta web dentro del visor."
              : "Could not load this website inside the viewer.")
        );
        return;
      }

      const typedPayload = payload as WebViewerPayload;
      setWebData(typedPayload);
      const finalTarget = typedPayload.finalUrl || targetUrl;
      setActiveWebUrl(finalTarget);
      setQuery(finalTarget);
      resolveDomainFavicon(finalTarget, typedPayload.favicons);
      let targetOriginLabel = "";
      try {
        targetOriginLabel = new URL(finalTarget).origin;
      } catch {}

      if (typedPayload.frameAllowed) {
        setRuntimeState((prev) => ({
          ...prev,
          status: "active",
          esVersion: "Nativo (Direct Frame)",
          initState: {
            readyState: "complete",
            domContentLoadedFired: true,
            hydrationComplete: true,
            hydrationStatus: "completa",
            lifecycleState: "ready",
            documentOrigin: targetOriginLabel || undefined,
            disposedContextErrors: 0,
            engineSelectionReason: "Framing permitido; cargado directamente en su propio origen.",
          },
        }));
      } else if (typedPayload.requiresRealOrigin) {
        const blockReason =
          typedPayload.requiresRealOriginReason ||
          `Aplicación SPA con origen real requerido (${typedPayload.frameBlockReason || "framing bloqueado"}).`;
        pushDiagnosticRecord({
          level: "warn",
          severity: "warn",
          feature: "sandbox_origin_guard",
          sourceOrigin: "sandbox",
          url: finalTarget,
          engineMode: "external-required",
          message: blockReason,
          unavailableApis: [
            "window.origin (about:srcdoc es null)",
            "IndexedDB",
            "CacheStorage",
            "localStorage / sessionStorage (origen real)",
            "document.cookie (origen real)",
            "navigator.serviceWorker",
            "History API (origen real)",
          ],
          initState: {
            readyState: "uninitialized",
            domContentLoadedFired: false,
            hydrationComplete: false,
            hydrationStatus: "no_iniciada",
            lifecycleState: "blocked",
            documentOrigin: targetOriginLabel ? `${targetOriginLabel} (bloqueado en sandbox)` : "bloqueado (requiere origen real)",
            disposedContextErrors: 0,
            engineSelectionReason: blockReason,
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
            details: "No se ejecutó sandboxed-fallback para prevenir ScopeDisposedError #151 y corrupción de hidratación SPA.",
          },
        });
      }
    } catch (err) {
      if (reqId !== webRequestIdRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setWebData(null);
      setWebErrorBlocked(false);
      pushDiagnosticRecord({
        level: "error",
        severity: "critical",
        feature: "webview",
        url: targetUrl,
        message: err instanceof Error ? err.message : "Error de conexión en el visor web",
        engineMode: "sandboxed-fallback",
      });
      setWebError(
        isEs
          ? "Error de conexión al cargar la página web desde el visor."
          : "Network error while loading the web page in the viewer."
      );
    } finally {
      if (reqId === webRequestIdRef.current) {
        setWebLoading(false);
      }
    }
  };
  openWebUrlRef.current = openWebUrl;

  const runGoogleSearch = (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    webRequestIdRef.current += 1;
    webAbortControllerRef.current?.abort();
    closeNativeWebViewer();
    setCurrentFavicon(null);
    faviconCacheRef.current.setActiveDomain("");
    playUiClickSound("tap");
    setActiveMode("google");
    setQuery(trimmed);
    setSubmittedQuery(trimmed);
    setLastGoogleQuery(trimmed);
    setSearchVersion((v) => v + 1);
    setIframeLoading(true);
    setIframeError(false);
    setIframeLoadCount(0);
    setWebLoading(false);
    setWebError(null);
    setWebErrorBlocked(false);
    pushInputHistory(trimmed);
  };

  const runInput = (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    const maybeUrl = extractWebUrlFromInput(trimmed);
    if (maybeUrl) {
      void openWebUrl(maybeUrl, "push");
    } else {
      runGoogleSearch(trimmed);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runInput(query);
  };

  const handleClearSearch = () => {
    webRequestIdRef.current += 1;
    webAbortControllerRef.current?.abort();
    closeNativeWebViewer();
    playUiClickSound("back");
    setQuery("");
    setActiveMode("idle");
    setSubmittedQuery("");
    setIframeLoading(false);
    setIframeError(false);
    setIframeLoadCount(0);
    setWebLoading(false);
    setWebError(null);
    setWebErrorBlocked(false);
    setWebData(null);
    setActiveWebUrl("");
    setCurrentFavicon(null);
    faviconCacheRef.current.setActiveDomain("");
    setShowPageLinks(false);
    setInteractiveButtonNotice(null);
    setShowDiagnosticsPanel(false);
    setForceSandboxedFallback(false);
    setRuntimeState({
      status: "idle",
      esVersion: "ES2020+",
      scriptsCount: 0,
      formsCount: 0,
      unavailableApis: [],
      initState: null,
      diagnostics: [],
    });
    setIsFocusExpanded(false);
  };

  const handleReloadGoogle = () => {
    const q = submittedQuery || lastGoogleQuery;
    if (!q) return;
    runGoogleSearch(q);
  };

  const handleWebBack = () => {
    if (nativeAndroidAvailable && nativeSessionActiveRef.current && nativeCanGoBack) {
      playUiClickSound("tap");
      void InfdevWebViewer.goBack().catch(() => {});
      return;
    }
    if (webHistoryIndex > 0) {
      const nextIdx = webHistoryIndex - 1;
      setWebHistoryIndex(nextIdx);
      void openWebUrl(webHistory[nextIdx], "none");
    }
  };

  const handleWebForward = () => {
    if (nativeAndroidAvailable && nativeSessionActiveRef.current && nativeCanGoForward) {
      playUiClickSound("tap");
      void InfdevWebViewer.goForward().catch(() => {});
      return;
    }
    if (webHistoryIndex >= 0 && webHistoryIndex < webHistory.length - 1) {
      const nextIdx = webHistoryIndex + 1;
      setWebHistoryIndex(nextIdx);
      void openWebUrl(webHistory[nextIdx], "none");
    }
  };

  const handleWebReloadOrStop = () => {
    playUiClickSound("tap");
    if (webLoading) {
      webRequestIdRef.current += 1;
      webAbortControllerRef.current?.abort();
      if (nativeAndroidAvailable && nativeSessionActiveRef.current) {
        void InfdevWebViewer.stopLoading().catch(() => {});
      }
      setWebLoading(false);
      return;
    }
    if (nativeAndroidAvailable && nativeSessionActiveRef.current) {
      setWebError(null);
      setWebLoading(true);
      void InfdevWebViewer.reload().then(() => syncNativeWebViewerBounds(true)).catch(() => {});
      return;
    }
    if (activeWebUrl) {
      void openWebUrl(activeWebUrl, "none");
    }
  };

  const googleQueryForUrl =
    submittedQuery || (!extractWebUrlFromInput(query) ? query.trim() : "") || lastGoogleQuery;
  const iframeUrl = submittedQuery ? buildGoogleSearchIframeUrl(submittedQuery) : "";
  const externalGoogleUrl = googleQueryForUrl ? buildGoogleExternalSearchUrl(googleQueryForUrl) : "";
  const isBusy = activeMode === "google" ? iframeLoading : webLoading;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? "Google Búsqueda" : "Google Search"}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClose}
      className={`fixed left-0 top-[var(--infdev-viewer-top,0px)] w-[var(--infdev-viewer-w,100dvw)] h-[var(--infdev-viewer-h,100dvh)] z-[100045] bg-black/82 backdrop-blur-sm safe-area-inset touch-auto overscroll-contain pointer-events-auto flex flex-col items-center ${
        isBrowsing
          ? compactChrome
            ? "p-1 justify-stretch overflow-hidden"
            : "p-1.5 sm:p-2.5 justify-stretch overflow-hidden"
          : "p-2.5 sm:p-5 justify-start overflow-y-auto touch-pan-y"
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${
          isBrowsing
            ? "flex-1 min-h-0 h-full max-w-none rounded-2xl"
            : "max-w-[min(52rem,100%)] max-h-full my-auto rounded-3xl"
        } bg-zinc-950/96 backdrop-blur-xl border-2 border-sky-400/50 shadow-[0_0_32px_rgba(56,189,248,0.22)] flex flex-col overflow-hidden text-white touch-auto`}
      >
        {/* Header (auto-compact in landscape/short viewports, collapsible in focus mode) */}
        {!hideTopChrome && (
          <div
            className={`${
              compactChrome ? "px-3 py-1.5" : "px-4 sm:px-5 py-2.5 sm:py-3"
            } border-b border-white/10 bg-zinc-900/85 flex items-center justify-between gap-2.5 shrink-0`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`${
                  compactChrome ? "w-7 h-7 rounded-lg" : "w-9 h-9 rounded-xl"
                } bg-sky-500/15 border border-sky-400/45 flex items-center justify-center shrink-0`}
              >
                <i
                  className={
                    activeMode === "web"
                      ? "fas fa-globe text-sky-400 text-xs sm:text-sm"
                      : "fab fa-google text-emerald-400 text-xs sm:text-sm"
                  }
                />
              </div>
              <div className="min-w-0">
                <h2
                  className={`${
                    compactChrome ? "text-xs sm:text-sm" : "text-sm sm:text-lg"
                  } font-black minecraft-font uppercase tracking-wide text-white truncate`}
                >
                  {activeMode === "web"
                    ? isEs
                      ? "Visor Web INFDEV"
                      : "INFDEV Web Viewer"
                    : isEs
                      ? "Google Búsqueda"
                      : "Google Search"}
                </h2>
                {!compactChrome && (
                  <p className="text-[10px] font-mono text-zinc-400 truncate hidden sm:block">
                    {activeMode === "web"
                      ? isEs
                        ? "Adaptación automática a pantalla completa y orientación"
                        : "Auto-adapts to full screen and orientation"
                      : isEs
                        ? "Busca en Google o pega una URL web para abrirla aquí"
                        : "Search Google or paste any website URL to open it here"}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                playUiClickSound("back");
                onClose();
              }}
              aria-label={isEs ? "Cerrar" : "Close"}
              className={`${
                compactChrome ? "w-8 h-8" : "w-9 h-9 sm:w-10 sm:h-10"
              } rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-300 hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0`}
            >
              <i className="fas fa-times text-xs sm:text-sm" />
            </button>
          </div>
        )}

        {/* Single Search & URL Input Bar */}
        {!hideTopChrome && (
          <form
            onSubmit={handleSubmit}
            className={`${
              compactChrome ? "px-2.5 py-1.5 gap-1.5" : "p-3 sm:p-3.5 gap-2"
            } border-b border-white/10 bg-zinc-900/50 flex flex-col shrink-0`}
          >
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <i
                  className={`${
                    detectedInputUrl
                      ? "fas fa-globe text-emerald-400"
                      : "fas fa-magnifying-glass text-sky-400"
                  } absolute left-3 top-1/2 -translate-y-1/2 text-xs pointer-events-none`}
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    isEs
                      ? "Buscar en Google o pegar URL (ej. chatgpt.com)..."
                      : "Search Google or paste URL (e.g. chatgpt.com)..."
                  }
                  maxLength={1000}
                  autoFocus={!isBrowsing}
                  className={`w-full ${
                    compactChrome ? "min-h-[36px] py-1 text-xs" : "min-h-[42px] py-2 text-xs sm:text-sm"
                  } bg-black/80 border border-white/15 focus:border-sky-400 rounded-xl sm:rounded-2xl pl-8 pr-8 text-white placeholder:text-zinc-500 focus:outline-none`}
                />
                {(query || isBrowsing) && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label={isEs ? "Limpiar búsqueda" : "Clear query"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <i className="fas fa-times text-xs" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={query.trim().length === 0}
                className={`${
                  compactChrome ? "min-h-[36px] px-3 text-[11px]" : "min-h-[42px] px-4 sm:px-5 text-xs"
                } rounded-xl sm:rounded-2xl bg-sky-600 hover:bg-sky-500 disabled:opacity-45 border border-sky-400/50 text-white font-black uppercase tracking-wider flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0`}
              >
                <i
                  className={
                    isBusy
                      ? "fas fa-spinner fa-spin"
                      : detectedInputUrl
                        ? "fas fa-globe"
                        : "fas fa-search"
                  }
                />
                <span>
                  {detectedInputUrl
                    ? isEs
                      ? "Abrir"
                      : "Open"
                    : isEs
                      ? "Buscar"
                      : "Search"}
                </span>
              </button>
            </div>

            {history.length > 0 && !compactChrome && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                <span className="text-[9.5px] font-mono uppercase text-zinc-500 shrink-0">
                  {isEs ? "Recientes:" : "Recent:"}
                </span>
                {history.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => runInput(item)}
                    className="px-2.5 py-1 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[10px] text-zinc-300 truncate max-w-[200px] shrink-0 cursor-pointer"
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}

        {/* Body */}
        <div
          className={`flex-1 min-h-0 flex flex-col ${
            isBrowsing
              ? compactChrome
                ? "overflow-hidden p-1 gap-1"
                : "overflow-hidden p-1.5 sm:p-2.5 gap-1.5 sm:gap-2"
              : "overflow-y-auto touch-pan-y p-3.5 sm:p-4 gap-3"
          }`}
        >
          {activeMode === "idle" && (
            <div className="flex flex-col gap-4 py-1">
              <div className="flex flex-col gap-2.5">
                <p className="text-xs text-zinc-400 font-mono">
                  {isEs ? "Búsquedas rápidas en Google:" : "Quick Google searches:"}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {quickSuggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => runGoogleSearch(s)}
                      className="p-3 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800/90 border border-white/10 hover:border-sky-400/50 text-left flex items-center gap-2.5 transition cursor-pointer"
                    >
                      <i className="fas fa-magnifying-glass text-sky-400 text-xs shrink-0" />
                      <span className="text-xs text-zinc-200 font-medium line-clamp-2">{s}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <p className="text-xs text-zinc-400 font-mono">
                  {isEs
                    ? "O abre una web directamente a pantalla completa (también puedes pegar cualquier enlace arriba):"
                    : "Or open a website directly in full responsive view (you can paste any URL above):"}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {quickWebsites.map((site) => (
                    <button
                      key={site.url}
                      type="button"
                      onClick={() => void openWebUrl(site.url, "push")}
                      className="p-3 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800/90 border border-emerald-400/20 hover:border-emerald-400/60 text-left flex items-center justify-between gap-2.5 transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs text-emerald-300 font-bold truncate">{site.label}</div>
                        <div className="text-[10px] font-mono text-zinc-500 truncate">{site.url}</div>
                      </div>
                      <i className="fas fa-globe text-emerald-400 text-xs shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeMode === "google" && submittedQuery && (
            <div className="flex-1 min-h-0 flex flex-col gap-1.5">
              {/* Always-visible Google navigation & recovery bar */}
              <div className="rounded-xl sm:rounded-2xl bg-zinc-900/90 border border-white/10 px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <i className="fab fa-google text-emerald-400 text-xs shrink-0" />
                  <span className="text-[11px] sm:text-xs font-mono text-zinc-200 truncate">
                    {submittedQuery}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
                  <button
                    type="button"
                    onClick={handleReloadGoogle}
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[11px] font-bold text-zinc-100 flex items-center gap-1.5 transition cursor-pointer shrink-0"
                  >
                    <i className="fas fa-rotate-left text-[10px] text-sky-400" />
                    <span>{isEs ? "Volver a Google" : "Back to Google"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-[11px] font-bold text-zinc-200 transition cursor-pointer shrink-0"
                  >
                    {isEs ? "Inicio" : "Home"}
                  </button>
                  <a
                    href={externalGoogleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => playUiClickSound("tap")}
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-sky-600/35 hover:bg-sky-600/55 border border-sky-400/50 text-[11px] font-bold text-sky-100 flex items-center gap-1.5 transition shrink-0"
                  >
                    <i className="fas fa-arrow-up-right-from-square text-[10px]" />
                    <span>{isEs ? "Abrir en Google" : "Open in Google"}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      playUiClickSound("tap");
                      setIsFocusExpanded((v) => !v);
                    }}
                    aria-label={
                      isFocusExpanded
                        ? isEs
                          ? "Mostrar barra superior"
                          : "Show top bar"
                        : isEs
                          ? "Ampliar visor"
                          : "Expand viewer"
                    }
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[11px] font-bold text-zinc-100 flex items-center gap-1 transition cursor-pointer shrink-0"
                  >
                    <i className={isFocusExpanded ? "fas fa-compress text-[10px]" : "fas fa-expand text-[10px]"} />
                    <span className="hidden sm:inline">
                      {isFocusExpanded ? (isEs ? "Barra" : "Bar") : isEs ? "Ampliar" : "Expand"}
                    </span>
                  </button>
                  {hideTopChrome && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiClickSound("back");
                        onClose();
                      }}
                      aria-label={isEs ? "Cerrar" : "Close"}
                      className="w-8 h-8 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-400/50 text-rose-100 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <i className="fas fa-times text-xs" />
                    </button>
                  )}
                </div>
              </div>

              {iframeLoadCount >= 2 ? (
                <div className="rounded-xl sm:rounded-2xl bg-amber-950/60 border border-amber-400/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-start gap-2 text-amber-100 text-[11px] sm:text-xs min-w-0 flex-1">
                    <i className="fas fa-triangle-exclamation text-amber-400 mt-0.5 shrink-0" />
                    <span>
                      {isEs
                        ? "¿La web mostró «rechazó la conexión»? Vuelve a resultados, abre Google en pestaña nueva o pega la URL arriba."
                        : "Did the website show «refused to connect»? Go back to results, open Google in a new tab, or paste the URL above."}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleReloadGoogle}
                      className="min-h-[32px] px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-[11px] uppercase tracking-wide cursor-pointer"
                    >
                      {isEs ? "Volver a resultados" : "Back to results"}
                    </button>
                    <a
                      href={externalGoogleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => playUiClickSound("confirm")}
                      className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-amber-300/40 text-[11px] font-bold text-amber-100 flex items-center gap-1.5 transition"
                    >
                      <i className="fas fa-arrow-up-right-from-square text-[10px]" />
                      <span>{isEs ? "Pestaña nueva" : "New tab"}</span>
                    </a>
                  </div>
                </div>
              ) : (
                !compactChrome &&
                !hideTopChrome && (
                  <div className="rounded-xl bg-sky-950/45 border border-sky-400/25 px-3 py-1.5 flex items-center gap-2 text-[11px] text-sky-100/90 shrink-0">
                    <i className="fas fa-circle-info text-sky-400 text-xs shrink-0" />
                    <span className="truncate">
                      {isEs
                        ? "Si al tocar un resultado dice «rechazó la conexión», pulsa «Volver a Google» o pega su enlace arriba."
                        : "If clicking a result says «refused to connect», press «Back to Google» or paste its URL above."}
                    </span>
                  </div>
                )
              )}

              {iframeError ? (
                <div className="flex-1 min-h-0 rounded-xl sm:rounded-2xl bg-amber-950/40 border border-amber-400/40 p-4 flex flex-col items-center justify-center text-center gap-3">
                  <i className="fas fa-triangle-exclamation text-amber-400 text-2xl" />
                  <p className="text-sm font-bold text-amber-100">
                    {isEs
                      ? "El navegador bloqueó el marco embebido de Google."
                      : "The browser blocked the embedded Google frame."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleReloadGoogle}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-xs font-bold text-white cursor-pointer"
                    >
                      {isEs ? "Reintentar" : "Retry"}
                    </button>
                    <a
                      href={externalGoogleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => playUiClickSound("confirm")}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs uppercase tracking-wide flex items-center gap-1.5 transition"
                    >
                      <i className="fas fa-arrow-up-right-from-square text-[11px]" />
                      <span>{isEs ? "Abrir en Google" : "Open in Google"}</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="relative flex-1 min-h-0 w-full rounded-xl sm:rounded-2xl overflow-hidden border border-sky-400/35 bg-zinc-900">
                  {iframeLoading && (
                    <div className="absolute inset-0 z-10 bg-zinc-950/85 flex flex-col items-center justify-center gap-2.5 pointer-events-none">
                      <i className="fas fa-spinner fa-spin text-sky-400 text-lg" />
                      <p className="text-xs font-mono text-sky-200">
                        {isEs ? "Cargando Google..." : "Loading Google..."}
                      </p>
                    </div>
                  )}
                  <iframe
                    key={`${submittedQuery}-${searchVersion}`}
                    src={iframeUrl}
                    title={
                      isEs
                        ? `Resultados de Google para ${submittedQuery}`
                        : `Google results for ${submittedQuery}`
                    }
                    onLoad={() => {
                      setIframeLoading(false);
                      setIframeLoadCount((c) => c + 1);
                    }}
                    onError={() => {
                      setIframeLoading(false);
                      setIframeError(true);
                    }}
                    className="w-full h-full block border-0 bg-white"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              )}
            </div>
          )}

          {activeMode === "web" && (() => {
            const engineMode = resolveWebViewerEngineMode({
              nativeAndroidAvailable,
              frameAllowed: webData?.frameAllowed,
              forceFallback: forceSandboxedFallback,
              requiresRealOrigin: webData?.requiresRealOrigin,
            });
            const canGoBackNow = nativeAndroidAvailable
              ? nativeCanGoBack
              : webHistoryIndex > 0 && !webLoading;
            const canGoForwardNow = nativeAndroidAvailable
              ? nativeCanGoForward
              : webHistoryIndex >= 0 && webHistoryIndex < webHistory.length - 1 && !webLoading;
            const displayTitle =
              (nativeAndroidAvailable ? nativeTitle : webData?.title) || activeWebUrl;
            const displayUrl =
              (nativeAndroidAvailable ? activeWebUrl : webData?.finalUrl || activeWebUrl) || "";

            return (
            <div className="flex-1 min-h-0 flex flex-col gap-1.5">
              {/* Web Viewer Control Bar (always visible & single-line scrollable on small screens) */}
              <div className="rounded-xl sm:rounded-2xl bg-zinc-900/92 border border-emerald-400/25 px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={handleWebBack}
                    disabled={!canGoBackNow}
                    aria-label={isEs ? "Atrás" : "Back"}
                    className="w-8 h-8 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <i className="fas fa-arrow-left text-xs" />
                  </button>
                  <button
                    type="button"
                    onClick={handleWebForward}
                    disabled={!canGoForwardNow}
                    aria-label={isEs ? "Adelante" : "Forward"}
                    className="w-8 h-8 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <i className="fas fa-arrow-right text-xs" />
                  </button>
                  <button
                    type="button"
                    onClick={handleWebReloadOrStop}
                    disabled={!activeWebUrl && !webLoading}
                    aria-label={
                      webLoading
                        ? isEs ? "Detener carga" : "Stop loading"
                        : isEs ? "Recargar web" : "Reload page"
                    }
                    className="w-8 h-8 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <i className={webLoading ? "fas fa-xmark text-xs text-amber-300" : "fas fa-rotate-right text-xs"} />
                  </button>
                  {currentFavicon && !currentFavicon.isGeneric && currentFavicon.url ? (
                    <img
                      src={currentFavicon.url}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setCurrentFavicon(buildGenericFavicon(extractDomainFromUrl(displayUrl)))
                      }
                      className="w-5 h-5 rounded-md object-contain bg-white/10 p-0.5 border border-white/15 shrink-0"
                    />
                  ) : (
                    <div
                      title={isEs ? "Icono genérico del sitio" : "Generic site icon"}
                      className="w-5 h-5 rounded-md bg-zinc-800 border border-white/15 flex items-center justify-center shrink-0"
                    >
                      <i className="fas fa-globe text-[10px] text-emerald-400" />
                    </div>
                  )}
                  <div className="min-w-0 ml-0.5">
                    <div className="text-[11px] sm:text-xs font-bold text-emerald-300 truncate">
                      {displayTitle}
                    </div>
                    {!compactChrome && (
                      <div className="text-[10px] font-mono text-zinc-400 truncate">
                        {displayUrl}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
                  {/* JS Engine Diagnostics Status Chip */}
                  <button
                    type="button"
                    onClick={() => {
                      playUiClickSound("tap");
                      setShowDiagnosticsPanel((prev) => !prev);
                    }}
                    className={`min-h-[32px] px-2.5 py-1 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                      showDiagnosticsPanel
                        ? "bg-sky-600/40 border-sky-400 text-sky-100"
                        : runtimeState.status === "error"
                          ? "bg-rose-950/60 border-rose-400/60 text-rose-200"
                          : runtimeState.diagnostics.length > 0
                            ? "bg-amber-950/60 border-amber-400/50 text-amber-200"
                            : "bg-zinc-800 hover:bg-zinc-700 border-white/15 text-zinc-200"
                    }`}
                    aria-label={isEs ? "Diagnóstico JavaScript" : "JavaScript Diagnostics"}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        webLoading
                          ? "bg-sky-400 animate-ping"
                          : runtimeState.status === "error"
                            ? "bg-rose-400 animate-pulse"
                            : runtimeState.diagnostics.length > 0
                              ? "bg-amber-400"
                              : "bg-emerald-400"
                      }`}
                    />
                    <span className="font-mono text-[10.5px]">
                      {webLoading
                        ? nativeAndroidAvailable && nativeProgress > 0
                          ? `V8 ${nativeProgress}%`
                          : isEs ? "JS..." : "JS..."
                        : runtimeState.status === "error"
                          ? isEs ? "JS: Error" : "JS: Error"
                          : runtimeState.diagnostics.length > 0
                            ? `JS (${runtimeState.diagnostics.length})`
                            : engineMode === "chromium-webview"
                              ? "V8: Chromium"
                              : engineMode === "direct-frame"
                                ? "JS: Nativo"
                                : engineMode === "external-required"
                                  ? isEs ? "Origen real" : "Real origin"
                                  : isEs ? "JS: Activo" : "JS: Active"}
                    </span>
                  </button>

                  {!nativeAndroidAvailable && webData?.frameAllowed && !webData?.requiresRealOrigin && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiClickSound("tap");
                        setForceSandboxedFallback((v) => !v);
                      }}
                      className={`min-h-[32px] px-2 py-1 rounded-xl border text-[10.5px] font-bold flex items-center gap-1 transition cursor-pointer shrink-0 ${
                        forceSandboxedFallback
                          ? "bg-amber-600/35 border-amber-400 text-amber-100"
                          : "bg-zinc-800 hover:bg-zinc-700 border-white/15 text-zinc-300"
                      }`}
                    >
                      <i className="fas fa-layer-group text-[10px]" />
                      <span className="hidden sm:inline">
                        {forceSandboxedFallback
                          ? isEs ? "Directo" : "Direct"
                          : isEs ? "Fallback" : "Fallback"}
                      </span>
                    </button>
                  )}

                  {webData && webData.links.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiClickSound("tap");
                        setShowPageLinks((prev) => !prev);
                      }}
                      className={`min-h-[32px] px-2.5 py-1 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                        showPageLinks
                          ? "bg-emerald-600/40 border-emerald-400 text-emerald-100"
                          : "bg-zinc-800 hover:bg-zinc-700 border-white/15 text-zinc-200"
                      }`}
                    >
                      <i className="fas fa-link text-[10px]" />
                      <span>
                        {isEs ? `Enlaces (${webData.links.length})` : `Links (${webData.links.length})`}
                      </span>
                    </button>
                  )}
                  {lastGoogleQuery && (
                    <button
                      type="button"
                      onClick={() => runGoogleSearch(lastGoogleQuery)}
                      className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[11px] font-bold text-zinc-100 flex items-center gap-1.5 transition cursor-pointer shrink-0"
                    >
                      <i className="fab fa-google text-[10px] text-emerald-400" />
                      <span className="hidden sm:inline">{isEs ? "Google" : "Google"}</span>
                    </button>
                  )}
                  <a
                    href={webData?.finalUrl || activeWebUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => playUiClickSound("tap")}
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-sky-600/35 hover:bg-sky-600/55 border border-sky-400/50 text-[11px] font-bold text-sky-100 flex items-center gap-1.5 transition shrink-0"
                  >
                    <i className="fas fa-arrow-up-right-from-square text-[10px]" />
                    <span className="hidden sm:inline">{isEs ? "Abrir original" : "Open original"}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      playUiClickSound("tap");
                      setIsFocusExpanded((v) => !v);
                    }}
                    aria-label={
                      isFocusExpanded
                        ? isEs
                          ? "Mostrar barra superior"
                          : "Show top bar"
                        : isEs
                          ? "Ampliar visor"
                          : "Expand viewer"
                    }
                    className="min-h-[32px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[11px] font-bold text-zinc-100 flex items-center gap-1 transition cursor-pointer shrink-0"
                  >
                    <i className={isFocusExpanded ? "fas fa-compress text-[10px]" : "fas fa-expand text-[10px]"} />
                    <span className="hidden sm:inline">
                      {isFocusExpanded ? (isEs ? "Barra" : "Bar") : isEs ? "Ampliar" : "Expand"}
                    </span>
                  </button>
                  {hideTopChrome && (
                    <button
                      type="button"
                      onClick={() => {
                        playUiClickSound("back");
                        onClose();
                      }}
                      aria-label={isEs ? "Cerrar" : "Close"}
                      className="w-8 h-8 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-400/50 text-rose-100 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <i className="fas fa-times text-xs" />
                    </button>
                  )}
                </div>
              </div>

              {webLoading && (
                <div className="w-full h-1 rounded-full bg-zinc-800 overflow-hidden shrink-0">
                  <div
                    className={`h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-200 ${
                      nativeAndroidAvailable ? "" : "animate-pulse"
                    }`}
                    style={{
                      width: nativeAndroidAvailable
                        ? `${Math.max(12, Math.min(100, nativeProgress))}%`
                        : "68%",
                    }}
                  />
                </div>
              )}

              {/* JavaScript Runtime Diagnostics Drawer */}
              {showDiagnosticsPanel && (() => {
                const capabilities = detectRuntimeCapabilitiesSnapshot(engineMode);
                const activeDomain = extractDomainFromUrl(displayUrl || activeWebUrl);
                const engineSelectionReason = explainEngineSelectionReason({
                  engineMode,
                  nativeAndroidAvailable,
                  webData,
                  forceFallback: forceSandboxedFallback,
                });
                const disposedContextErrorsCount = Math.max(
                  runtimeState.initState?.disposedContextErrors ?? 0,
                  runtimeState.diagnostics.filter(
                    (d) => d.category === "lifecycle" || d.errorType === "ScopeDisposedError"
                  ).length
                );
                let resolvedDocumentOrigin = runtimeState.initState?.documentOrigin || "";
                if (!resolvedDocumentOrigin) {
                  if (engineMode === "sandboxed-fallback") {
                    resolvedDocumentOrigin = "null (about:srcdoc)";
                  } else if (engineMode === "external-required") {
                    resolvedDocumentOrigin = isEs ? "No iniciado (origen real requerido)" : "Not started (real origin required)";
                  } else if (displayUrl) {
                    try {
                      resolvedDocumentOrigin = new URL(displayUrl).origin;
                    } catch {
                      resolvedDocumentOrigin = isEs ? "Desconocido" : "Unknown";
                    }
                  } else {
                    resolvedDocumentOrigin = isEs ? "Desconocido" : "Unknown";
                  }
                }
                const hydrationText =
                  runtimeState.initState?.hydrationStatus === "incompleta" ||
                  runtimeState.initState?.hydrationComplete === false
                    ? isEs ? "INCOMPLETA" : "INCOMPLETE"
                    : runtimeState.initState?.hydrationStatus === "no_iniciada"
                      ? isEs ? "No iniciada" : "Not started"
                      : runtimeState.initState?.hydrationStatus === "completa" ||
                          runtimeState.initState?.hydrationComplete === true
                        ? isEs ? "Completa" : "Complete"
                        : isEs ? "Desconocida" : "Unknown";
                const lifecycleLabel =
                  runtimeState.initState?.lifecycleState ||
                  (webLoading ? "loading" : engineMode === "external-required" ? "blocked" : "ready");
                const filteredDiagnostics = runtimeState.diagnostics.filter((d) => {
                  if (diagSeverityFilter === "critical" && d.severity !== "critical") return false;
                  if (diagSeverityFilter === "error" && d.severity !== "critical" && d.severity !== "error") return false;
                  if (diagSeverityFilter === "warn" && d.severity !== "warn") return false;
                  if (diagCategoryFilter === "js") {
                    return ["javascript", "syntax", "type", "reference", "promise", "es_module", "lifecycle"].includes(
                      d.category
                    );
                  }
                  if (diagCategoryFilter === "network") {
                    return ["network", "http", "resource", "webview", "navigation"].includes(d.category);
                  }
                  if (diagCategoryFilter === "dom") {
                    return ["dom", "event", "compatibility"].includes(d.category);
                  }
                  if (diagSearchQuery.trim()) {
                    const q = diagSearchQuery.trim().toLowerCase();
                    const matched =
                      d.message.toLowerCase().includes(q) ||
                      (d.sourceFile && d.sourceFile.toLowerCase().includes(q)) ||
                      (d.errorType && d.errorType.toLowerCase().includes(q)) ||
                      d.category.toLowerCase().includes(q) ||
                      (d.engineMode && d.engineMode.toLowerCase().includes(q)) ||
                      (d.domain && d.domain.toLowerCase().includes(q)) ||
                      (d.stack && d.stack.toLowerCase().includes(q));
                    if (!matched) return false;
                  }
                  return true;
                });

                return (
                <div className="rounded-xl sm:rounded-2xl bg-zinc-900/98 border border-sky-400/40 p-3 sm:p-3.5 max-h-[54dvh] overflow-y-auto touch-pan-y shrink-0 flex flex-col gap-2.5 shadow-xl">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <i className="fas fa-microchip text-sky-400 text-xs shrink-0" />
                      <span className="text-xs font-bold text-white minecraft-font truncate">
                        {engineMode === "chromium-webview"
                          ? isEs
                            ? "Motor Chromium WebView INFDEV (V8 Real)"
                            : "INFDEV Chromium WebView Engine (Real V8)"
                          : isEs
                            ? "Motor JavaScript INFDEV (ES2020+ Aislado)"
                            : "INFDEV JavaScript Engine (Isolated ES2020+)"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDiagnosticCaptureEnabled((v) => !v)}
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold cursor-pointer ${
                          diagnosticCaptureEnabled
                            ? "bg-emerald-950/60 border-emerald-400/40 text-emerald-200"
                            : "bg-amber-950/60 border-amber-400/40 text-amber-200"
                        }`}
                      >
                        {diagnosticCaptureEnabled
                          ? isEs ? "Captura: ON" : "Capture: ON"
                          : isEs ? "Captura: PAUSA" : "Capture: PAUSED"}
                      </button>
                      {runtimeState.diagnostics.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setRuntimeState((s) => ({ ...s, status: "active", diagnostics: [] }))}
                          className="px-2 py-0.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300 cursor-pointer"
                        >
                          {isEs ? "Limpiar" : "Clear"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowDiagnosticsPanel(false)}
                        className="w-6 h-6 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                      >
                        <i className="fas fa-times text-xs" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px] font-mono">
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Motor utilizado:" : "Actual engine:"}</span>
                      <span className="text-sky-300 font-bold break-all">{engineMode}</span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Origen documento:" : "Document origin:"}</span>
                      <span className="text-zinc-200 font-bold break-all">{resolvedDocumentOrigin}</span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Hidratación / Ciclo:" : "Hydration / Lifecycle:"}</span>
                      <span className={hydrationText === "INCOMPLETA" || hydrationText === "INCOMPLETE" ? "text-amber-300 font-bold" : "text-emerald-300 font-bold"}>
                        {hydrationText} · {lifecycleLabel}
                      </span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Contexto destruido:" : "Disposed errors:"}</span>
                      <span className={disposedContextErrorsCount > 0 ? "text-rose-400 font-bold" : "text-zinc-200 font-bold"}>
                        {disposedContextErrorsCount} {disposedContextErrorsCount > 0 ? "(ScopeDisposed)" : ""}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px] font-mono">
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Estado:" : "Status:"}</span>
                      <span className={runtimeState.status === "error" ? "text-rose-400 font-bold" : "text-emerald-400 font-bold"}>
                        {runtimeState.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Estándar JS:" : "JS Standard:"}</span>
                      <span className="text-sky-300 font-bold">{runtimeState.esVersion}</span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Scripts/Módulos:" : "Scripts/Modules:"}</span>
                      <span className="text-zinc-200 font-bold">{runtimeState.scriptsCount}</span>
                    </div>
                    <div className="bg-black/50 border border-white/5 rounded-xl p-2">
                      <span className="text-zinc-500 block">{isEs ? "Favicon / Forms:" : "Favicon / Forms:"}</span>
                      <span className="text-zinc-200 font-bold">
                        {currentFavicon && !currentFavicon.isGeneric
                          ? currentFavicon.format.toUpperCase()
                          : "GEN"}{" "}
                        · {runtimeState.formsCount}F
                      </span>
                    </div>
                  </div>

                  <div className="text-[10px] text-zinc-300 bg-sky-950/30 border border-sky-400/20 rounded-xl p-2 leading-relaxed">
                    <i className="fas fa-shield-halved text-sky-400 mr-1" />
                    <span className="font-bold text-sky-200">{isEs ? "Motivo de selección: " : "Engine selection reason: "}</span>
                    {engineSelectionReason}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] font-mono">
                    <div className="bg-black/45 border border-white/10 rounded-xl p-2">
                      <span className="text-zinc-400 block mb-0.5">
                        {isEs ? "Disponibilidad real de APIs (sin simulación):" : "Real Web API Availability (no faking):"}
                      </span>
                      {runtimeState.initState?.apiAvailability ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {Object.entries(runtimeState.initState.apiAvailability).map(([apiName, ok]) => (
                            <span
                              key={apiName}
                              className={`px-1.5 py-0.5 rounded border text-[9px] ${
                                ok
                                  ? "bg-emerald-950/50 border-emerald-400/30 text-emerald-200"
                                  : "bg-rose-950/50 border-rose-400/30 text-rose-200"
                              }`}
                            >
                              {apiName}: {ok ? "OK" : "NO"}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-amber-200 break-words">
                          {runtimeState.unavailableApis.length > 0
                            ? `${isEs ? "No disponibles:" : "Unavailable:"} ${runtimeState.unavailableApis.join(", ")}`
                            : isEs ? "Ninguna restringida reportada" : "None restricted reported"}
                        </span>
                      )}
                    </div>
                    <div className="bg-black/45 border border-white/10 rounded-xl p-2">
                      <span className="text-zinc-400 block mb-0.5">
                        {isEs ? "Detalle de inicialización y lifecycle:" : "Initialization & Lifecycle Detail:"}
                      </span>
                      <span className="text-sky-200 break-words">
                        {runtimeState.initState
                          ? `readyState=${runtimeState.initState.readyState || "?"} · DOM=${
                              runtimeState.initState.domContentLoadedFired ? "OK" : "Pendiente"
                            } · Hidratación=${hydrationText} · Ciclo=${lifecycleLabel}${
                              runtimeState.initState.details ? ` (${runtimeState.initState.details})` : ""
                            }`
                          : `${isEs ? "Ciclo" : "Lifecycle"}=${lifecycleLabel} (${isEs ? "sin hidratación en sandbox" : "unhydrated"})`}
                      </span>
                    </div>
                  </div>

                  {/* Copy Error Reports Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboardSafely(
                          formatErrorsBatchReport(runtimeState.diagnostics, capabilities.engineName, false),
                          isEs ? "¡Errores copiados!" : "Errors copied!"
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[10.5px] font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fas fa-copy text-[10px] text-sky-400" />
                      <span>{isEs ? "Copiar errores" : "Copy errors"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboardSafely(
                          formatErrorsBatchReport(runtimeState.diagnostics, capabilities.engineName, true),
                          isEs ? "¡Errores críticos copiados!" : "Critical errors copied!"
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-400/40 text-[10.5px] font-bold text-rose-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fas fa-circle-exclamation text-[10px] text-rose-400" />
                      <span>{isEs ? "Copiar errores críticos" : "Copy critical"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboardSafely(
                          formatFullDiagnosticReport(runtimeState.diagnostics, {
                            url: displayUrl || activeWebUrl,
                            domain: activeDomain,
                            engineMode,
                            engineSelectionReason,
                            esVersion: runtimeState.esVersion,
                            scriptsCount: runtimeState.scriptsCount,
                            formsCount: runtimeState.formsCount,
                            favicon: currentFavicon,
                            captureEnabled: diagnosticCaptureEnabled,
                            unavailableApis: runtimeState.unavailableApis,
                            initState: runtimeState.initState,
                          }),
                          isEs ? "¡Informe completo copiado!" : "Full report copied!"
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-sky-600/35 hover:bg-sky-600/55 border border-sky-400/50 text-[10.5px] font-bold text-sky-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fas fa-file-lines text-[10px]" />
                      <span>{isEs ? "Copiar informe completo" : "Copy full report"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const content = formatFullDiagnosticReport(runtimeState.diagnostics, {
                          url: displayUrl || activeWebUrl,
                          domain: activeDomain,
                          engineMode,
                          engineSelectionReason,
                          esVersion: runtimeState.esVersion,
                          scriptsCount: runtimeState.scriptsCount,
                          formsCount: runtimeState.formsCount,
                          favicon: currentFavicon,
                          captureEnabled: diagnosticCaptureEnabled,
                          unavailableApis: runtimeState.unavailableApis,
                          initState: runtimeState.initState,
                        });
                        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
                        const blobUrl = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        const domainName = (activeDomain || "web").replace(/[^a-zA-Z0-9_-]/g, "_");
                        a.href = blobUrl;
                        a.download = `infdev-diagnostico-${domainName}-${Date.now()}.txt`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
                        setCopyFeedback(isEs ? "¡Informe exportado!" : "Report exported!");
                        setTimeout(() => setCopyFeedback(null), 2500);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-700/40 hover:bg-emerald-700/60 border border-emerald-400/50 text-[10.5px] font-bold text-emerald-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fas fa-file-arrow-down text-[10px]" />
                      <span>{isEs ? "Descargar informe (.txt)" : "Export report (.txt)"}</span>
                    </button>
                    {copyFeedback && (
                      <span className="text-[10.5px] font-mono text-emerald-300 bg-emerald-950/60 border border-emerald-400/40 px-2 py-0.5 rounded-lg">
                        ✓ {copyFeedback}
                      </span>
                    )}
                  </div>

                  {/* Search Query Input Bar */}
                  <div className="relative flex items-center w-full">
                    <i className="fas fa-magnifying-glass text-zinc-500 text-[10px] absolute left-2.5 pointer-events-none" />
                    <input
                      type="text"
                      placeholder={isEs ? "Buscar en errores (mensaje, archivo, código, tipo)..." : "Search diagnostics (message, file, code, type)..."}
                      value={diagSearchQuery}
                      onChange={(e) => setDiagSearchQuery(e.target.value)}
                      className="w-full bg-black/60 border border-white/10 rounded-lg pl-7 pr-7 py-1 text-[10.5px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                    />
                    {diagSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setDiagSearchQuery("")}
                        className="absolute right-2 text-zinc-400 hover:text-white bg-transparent border-0 p-0.5 cursor-pointer text-[10px]"
                        aria-label="Limpiar búsqueda"
                      >
                        <i className="fas fa-times" />
                      </button>
                    )}
                  </div>

                  {/* Category & Severity Filters */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono">
                    <div className="flex flex-wrap items-center gap-1">
                      {(["all", "critical", "error", "warn"] as const).map((sev) => (
                        <button
                          key={sev}
                          type="button"
                          onClick={() => setDiagSeverityFilter(sev)}
                          className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                            diagSeverityFilter === sev
                              ? "bg-sky-600/40 border-sky-400 text-sky-100 font-bold"
                              : "bg-zinc-800/70 border-white/10 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {sev === "all"
                            ? isEs ? "Todos" : "All"
                            : sev === "critical"
                              ? isEs ? "Críticos" : "Critical"
                              : sev === "error"
                                ? isEs ? "Errores" : "Errors"
                                : isEs ? "Avisos" : "Warnings"}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {(["all", "js", "network", "dom"] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setDiagCategoryFilter(cat)}
                          className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                            diagCategoryFilter === cat
                              ? "bg-emerald-600/35 border-emerald-400 text-emerald-100 font-bold"
                              : "bg-zinc-800/70 border-white/10 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {cat === "all"
                            ? isEs ? "Todas cat." : "All cat."
                            : cat === "js"
                              ? "JS/ESM"
                              : cat === "network"
                                ? isEs ? "Red/HTTP" : "Net/HTTP"
                                : "DOM/Evt"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredDiagnostics.length === 0 ? (
                    <div className="text-center py-2 text-xs text-zinc-500 font-mono">
                      {runtimeState.diagnostics.length === 0
                        ? isEs ? "Sin advertencias ni errores registrados en esta página." : "No warnings or errors reported on this page."
                        : isEs ? "Ningún evento coincide con el filtro actual." : "No events match the active filter."}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[10px] uppercase font-mono text-zinc-400">
                        {isEs
                          ? `Registro de eventos JavaScript (${filteredDiagnostics.length}/${runtimeState.diagnostics.length}):`
                          : `JavaScript Event Log (${filteredDiagnostics.length}/${runtimeState.diagnostics.length}):`}
                      </span>
                      <div className="flex flex-col gap-1.5 max-h-[190px] overflow-y-auto font-mono text-[10px]">
                        {filteredDiagnostics.map((diag, i) => (
                          <div
                            key={`${diag.id || i}`}
                            className={`p-2 rounded-xl border flex flex-col gap-1 ${
                              diag.severity === "critical" || diag.level === "error"
                                ? "bg-rose-950/50 border-rose-400/40 text-rose-200"
                                : diag.level === "warn"
                                  ? "bg-amber-950/50 border-amber-400/40 text-amber-200"
                                  : "bg-zinc-800/60 border-white/10 text-zinc-300"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                                <span className="px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[9px] font-bold uppercase">
                                  {diag.severity}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-black/30 text-[9px] text-sky-300">
                                  {diag.category} · {diag.errorType}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-black/35 border border-white/10 text-[9px] text-emerald-300">
                                  {formatSourceOriginLabel(diag.sourceOrigin)}
                                </span>
                                {diag.occurrences > 1 && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-900/50 text-[9px] text-sky-200 font-bold">
                                    ×{diag.occurrences}
                                  </span>
                                )}
                                {diag.httpStatus && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-900/50 text-[9px] text-amber-200">
                                    HTTP {diag.httpStatus}
                                  </span>
                                )}
                                {diag.domain && (
                                  <span className="text-[9px] text-zinc-400 truncate">{diag.domain}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[9px] text-zinc-400">{diag.time}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyToClipboardSafely(
                                      formatSingleErrorReport(diag, capabilities.engineName),
                                      isEs ? "¡Error copiado!" : "Error copied!"
                                    )
                                  }
                                  aria-label={isEs ? "Copiar error" : "Copy error"}
                                  className="px-1.5 py-0.5 rounded bg-black/50 hover:bg-black/80 border border-white/15 text-[9px] text-zinc-100 cursor-pointer"
                                >
                                  {isEs ? "Copiar" : "Copy"}
                                </button>
                              </div>
                            </div>
                            <div className="leading-snug break-words">{diag.message}</div>
                            {(diag.sourceFile || diag.lineNumber) && (
                              <div className="text-[9px] text-zinc-400 truncate">
                                {diag.sourceFile || "(inline)"}
                                {diag.lineNumber ? `:${diag.lineNumber}${diag.columnNumber ? `:${diag.columnNumber}` : ""}` : ""}
                              </div>
                            )}
                            {diag.failedResource && (
                              <div className="text-[9px] text-amber-200/90 truncate">
                                {isEs ? "Recurso fallido:" : "Failed resource:"} {diag.failedResource}
                              </div>
                            )}
                            {diag.failedRequest && (
                              <div className="text-[9px] text-amber-200/90 truncate">
                                {isEs ? "Solicitud fallida:" : "Failed request:"}{" "}
                                {diag.failedRequest.method || "GET"} {diag.failedRequest.url}
                                {diag.failedRequest.status ? ` [${diag.failedRequest.status}]` : ""}
                                {diag.failedRequest.reason ? ` (${diag.failedRequest.reason})` : ""}
                              </div>
                            )}
                            {diag.suggestion && (
                              <div className="text-[9px] text-sky-300/90 leading-snug">
                                ↳ {diag.suggestion}
                              </div>
                            )}
                            {(diag.stack || diag.details) && (
                              <pre className="text-[8.5px] text-zinc-400 bg-black/40 rounded-lg p-1.5 overflow-x-auto max-h-[72px] whitespace-pre-wrap break-words">
                                {diag.stack || diag.details}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        playUiClickSound("tap");
                        if (activeWebUrl) void openWebUrl(activeWebUrl, "none");
                      }}
                      className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fas fa-rotate-right text-xs" />
                      <span>{isEs ? "Recargar página" : "Reload page"}</span>
                    </button>
                    <a
                      href={webData?.finalUrl || activeWebUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => playUiClickSound("confirm")}
                      className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <i className="fas fa-arrow-up-right-from-square text-xs" />
                      <span>{isEs ? "Abrir externa" : "Open external"}</span>
                    </a>
                  </div>
                </div>
                );
              })()}

              {/* Extracted Links Navigation Drawer */}
              {showPageLinks && webData && webData.links.length > 0 && (
                <div className="rounded-xl sm:rounded-2xl bg-zinc-900/95 border border-emerald-400/35 p-2.5 max-h-[35dvh] overflow-y-auto touch-pan-y shrink-0">
                  <div className="text-[10px] font-mono uppercase text-emerald-300 mb-2">
                    {isEs
                      ? "Toca un enlace para abrirlo dentro del Visor INFDEV:"
                      : "Tap any link to open it inside the INFDEV Viewer:"}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                    {webData.links.map((link, idx) => (
                      <button
                        key={`${link.url}-${idx}`}
                        type="button"
                        onClick={() => void openWebUrl(link.url, "push")}
                        className="px-2.5 py-1.5 rounded-xl bg-black/50 hover:bg-emerald-950/60 border border-white/10 hover:border-emerald-400/50 text-left transition cursor-pointer min-w-0"
                      >
                        <div className="text-[11px] font-semibold text-zinc-100 truncate">
                          {link.text}
                        </div>
                        <div className="text-[9.5px] font-mono text-zinc-500 truncate">{link.url}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {engineMode === "sandboxed-fallback" && webData?.spaShellDetected && !webError && (
                <div className="rounded-xl bg-amber-950/45 border border-amber-400/35 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-100 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <i className="fas fa-circle-info text-amber-400 text-xs shrink-0" />
                    <span>
                      {isEs
                        ? "Esta aplicación SPA usa módulos externos, cookies o autenticación que requieren una sesión directa del navegador para funcionar por completo."
                        : "This SPA uses external modules, cookies, or authentication that require a direct browser session for full functionality."}
                    </span>
                  </div>
                  <a
                    href={webData.finalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-[10px] uppercase tracking-wide shrink-0"
                  >
                    {isEs ? "Abrir en pestaña nueva" : "Open in new tab"}
                  </a>
                </div>
              )}

              {interactiveButtonNotice && !webError && (
                <div className="rounded-xl sm:rounded-2xl bg-amber-950/90 border border-amber-400/60 p-2.5 sm:p-3 flex items-center justify-between gap-2 shadow-lg shrink-0">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <i className="fas fa-hand-pointer text-amber-400 text-xs mt-0.5 shrink-0" />
                    <span className="text-xs text-amber-100 font-medium leading-tight">
                      {interactiveButtonNotice}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={webData?.finalUrl || activeWebUrl || "https://chatgpt.com"}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        playUiClickSound("confirm");
                        setInteractiveButtonNotice(null);
                      }}
                      className="min-h-[30px] px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-[11px] uppercase tracking-wide flex items-center gap-1.5 transition cursor-pointer shrink-0"
                    >
                      <i className="fas fa-arrow-up-right-from-square text-[10px]" />
                      <span>{isEs ? "Abrir en pestaña nueva" : "Open in new tab"}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setInteractiveButtonNotice(null)}
                      aria-label={isEs ? "Cerrar aviso" : "Dismiss notice"}
                      className="w-7 h-7 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-amber-400/30 text-amber-200 flex items-center justify-center cursor-pointer transition shrink-0"
                    >
                      <i className="fas fa-times text-xs" />
                    </button>
                  </div>
                </div>
              )}

              {webError ? (
                <div
                  className={`flex-1 min-h-0 rounded-xl sm:rounded-2xl p-4 sm:p-5 flex flex-col items-center justify-center text-center gap-3 border ${
                    webErrorBlocked
                      ? "bg-amber-950/35 border-amber-400/40"
                      : "bg-red-950/35 border-red-400/40"
                  }`}
                >
                  <i
                    className={
                      webErrorBlocked
                        ? "fas fa-shield-halved text-amber-400 text-2xl"
                        : "fas fa-circle-exclamation text-red-400 text-2xl"
                    }
                  />
                  <p
                    className={`text-xs sm:text-sm font-bold max-w-md ${
                      webErrorBlocked ? "text-amber-100" : "text-red-100"
                    }`}
                  >
                    {webError}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => activeWebUrl && void openWebUrl(activeWebUrl, "none")}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-xs font-bold text-white cursor-pointer"
                    >
                      {isEs ? "Reintentar" : "Retry"}
                    </button>
                    {activeWebUrl && (
                      <a
                        href={activeWebUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => playUiClickSound("confirm")}
                        className="min-h-[38px] px-4 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs uppercase tracking-wide flex items-center gap-1.5 transition"
                      >
                        <i className="fas fa-arrow-up-right-from-square text-[11px]" />
                        <span>{isEs ? "Abrir en pestaña nueva" : "Open in new tab"}</span>
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  ref={nativeViewportRef}
                  data-viewer-engine={engineMode}
                  className="relative flex-1 min-h-0 w-full rounded-xl sm:rounded-2xl overflow-hidden border border-emerald-400/35 bg-zinc-900"
                >
                  {webLoading && (!nativeAndroidAvailable || nativeProgress < 25) && (
                    <div className="absolute inset-0 z-10 bg-zinc-950/90 flex flex-col items-center justify-center gap-2.5 pointer-events-none">
                      <i className="fas fa-spinner fa-spin text-emerald-400 text-lg" />
                      <p className="text-xs font-mono text-emerald-200">
                        {engineMode === "chromium-webview"
                          ? isEs
                            ? `Cargando en Chromium WebView (${nativeProgress}%)...`
                            : `Loading in Chromium WebView (${nativeProgress}%)...`
                          : isEs
                            ? "Cargando web en Visor INFDEV..."
                            : "Loading website in INFDEV Viewer..."}
                      </p>
                    </div>
                  )}
                  {engineMode === "external-required" && webData?.finalUrl && (
                    <div className="h-full w-full p-4 sm:p-6 flex flex-col items-center justify-center text-center gap-3.5 bg-zinc-950/95 overflow-y-auto">
                      <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-400/40 flex items-center justify-center">
                        <i className="fas fa-shield-halved text-sky-400 text-xl" />
                      </div>
                      <div className="max-w-lg flex flex-col gap-1.5">
                        <h3 className="text-sm sm:text-base font-black text-white minecraft-font">
                          {isEs
                            ? "Esta aplicación web requiere su origen real (Chromium / Navegador)"
                            : "This web app requires its real origin (Chromium / Browser)"}
                        </h3>
                        <p className="text-xs text-zinc-300 leading-relaxed">
                          {webData.requiresRealOriginReason ||
                            (isEs
                              ? `El sitio bloquea marcos embebidos (${webData.frameBlockReason || "X-Frame-Options"}) y necesita almacenamiento, cookies y URL reales que el sandbox aislado (about:srcdoc) no puede ofrecer.`
                              : `This site blocks embedded frames (${webData.frameBlockReason || "X-Frame-Options"}) and requires real origin storage, cookies, and URL state unavailable in about:srcdoc sandbox.`)}
                        </p>
                        <p className="text-[11px] font-mono text-zinc-400">
                          {isEs
                            ? "En Android nativo INFDEV usa Chromium WebView V8 real automáticamente. En navegador web puedes abrirla directamente con su sesión y estado completos:"
                            : "On native Android, INFDEV automatically uses real Chromium WebView V8. In web browser mode, open it directly for full interactive functionality:"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <a
                          href={webData.finalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => playUiClickSound("confirm")}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs uppercase tracking-wide flex items-center gap-2 transition"
                        >
                          <i className="fas fa-arrow-up-right-from-square text-xs" />
                          <span>{isEs ? "Abrir en pestaña nueva" : "Open in new tab"}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            playUiClickSound("tap");
                            setShowDiagnosticsPanel(true);
                          }}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
                        >
                          <i className="fas fa-microchip text-xs text-sky-400" />
                          <span>{isEs ? "Ver diagnóstico técnico" : "View diagnostics"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                  {engineMode === "direct-frame" && webData?.finalUrl && (
                    <iframe
                      key={`${webData.finalUrl}-${webNavVersion}-direct`}
                      src={webData.finalUrl}
                      title={webData.title || activeWebUrl}
                      referrerPolicy="no-referrer-when-downgrade"
                      onError={() => {
                        if (!webData.requiresRealOrigin) {
                          setForceSandboxedFallback(true);
                        }
                      }}
                      className="w-full h-full block border-0 bg-white"
                    />
                  )}
                  {engineMode === "sandboxed-fallback" && webData?.html && !webData.requiresRealOrigin && (
                    <iframe
                      key={`${webData.finalUrl}-${webNavVersion}`}
                      srcDoc={webData.html}
                      sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
                      title={webData.title || activeWebUrl}
                      referrerPolicy="no-referrer"
                      className="w-full h-full block border-0 bg-white"
                    />
                  )}
                </div>
              )}
            </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
