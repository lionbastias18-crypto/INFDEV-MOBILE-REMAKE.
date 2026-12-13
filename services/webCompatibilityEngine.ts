export type DiagnosticCategory =
  | "javascript"
  | "syntax"
  | "type"
  | "reference"
  | "promise"
  | "lifecycle"
  | "dom"
  | "resource"
  | "es_module"
  | "event"
  | "navigation"
  | "network"
  | "http"
  | "compatibility"
  | "webview"
  | "info";

export type DiagnosticSeverity = "critical" | "error" | "warn" | "info";

export type DiagnosticSourceOrigin = "infdev" | "external" | "sandbox";

export interface DiagnosticFailedRequest {
  method?: string;
  url: string;
  status?: number;
  reason?: string;
}

export type DiagnosticLifecycleState = "loading" | "interactive" | "ready" | "blocked" | "disposed";

export interface DiagnosticInitState {
  readyState?: string;
  domContentLoadedFired?: boolean;
  hydrationComplete?: boolean;
  hydrationStatus?: "completa" | "incompleta" | "no_iniciada" | "desconocida";
  lifecycleState?: DiagnosticLifecycleState;
  documentOrigin?: string;
  scriptsCount?: number;
  errorsBeforeReady?: number;
  disposedContextErrors?: number;
  engineSelectionReason?: string;
  apiAvailability?: Record<string, boolean>;
  details?: string;
}

export type FaviconFormat = "png" | "jpg" | "jpeg" | "svg" | "ico" | "webp" | "gif" | "avif" | "unknown";

export interface FaviconCandidate {
  url: string;
  rel: string;
  format: FaviconFormat;
  mimeType: string;
  sizes?: string;
  width?: number;
  height?: number;
  score: number;
}

export interface ResolvedFavicon {
  url: string;
  domain: string;
  format: FaviconFormat;
  mimeType: string;
  width?: number;
  height?: number;
  source: "dom-link" | "meta-tag" | "native-webview" | "root-fallback" | "generic-fallback";
  isGeneric: boolean;
  resolvedAt: number;
}

export interface CompatibilityCapabilities {
  engineName: string;
  esVersion: string;
  supportsModules: boolean;
  supportsDynamicImport: boolean;
  supportsMutationObserver: boolean;
  supportsFetch: boolean;
  supportsHistoryApi: boolean;
  supportsUrlSearchParams: boolean;
  supportsBlobAndFile: boolean;
  supportsPointerEvents: boolean;
  supportsTouchEvents: boolean;
  supportsCustomEvents: boolean;
}

export interface WebDiagnosticRecord {
  id: string;
  severity: DiagnosticSeverity;
  level: "info" | "warn" | "error";
  category: DiagnosticCategory;
  errorType: string;
  sourceOrigin: DiagnosticSourceOrigin;
  occurrences: number;
  message: string;
  feature?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  httpStatus?: number;
  domain?: string;
  failedResource?: string;
  unavailableApis?: string[];
  failedRequest?: DiagnosticFailedRequest;
  initState?: DiagnosticInitState;
  stack?: string;
  details?: string;
  suggestion?: string;
  engineMode?: string;
  timestampIso: string;
  time: string;
}

export interface RawDiagnosticInput {
  level?: "info" | "warn" | "error";
  severity?: DiagnosticSeverity;
  category?: DiagnosticCategory;
  errorType?: string;
  sourceOrigin?: DiagnosticSourceOrigin;
  message: string;
  feature?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  httpStatus?: number;
  domain?: string;
  url?: string;
  failedResource?: string;
  unavailableApis?: string[];
  failedRequest?: DiagnosticFailedRequest;
  initState?: DiagnosticInitState;
  stack?: string;
  details?: string;
  engineMode?: string;
}

export const MAX_DIAGNOSTIC_RECORDS = 60;
const MAX_FAVICON_CACHE_ENTRIES = 64;

export const SUPPORTED_FAVICON_MIME_MAP: Record<Exclude<FaviconFormat, "unknown">, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

const SENSITIVE_QUERY_PARAM_RE =
  /([?&](?:token|access_token|refresh_token|id_token|auth|code|key|api_key|apikey|secret|password|passwd|session|sid|cookie|jwt|signature|sig)=)([^&#\s]+)/gi;
const BEARER_OR_KEY_RE =
  /\b(?:Bearer\s+[A-Za-z0-9\-._~+/]+=*|AIza[0-9A-Za-z\-_]{20,}|sk-[A-Za-z0-9\-_]{16,}|ghp_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)\b/g;

export function redactSensitiveTelemetry(raw: string | undefined, maxLen = 600): string {
  if (!raw) return "";
  const cleaned = String(raw)
    .replace(SENSITIVE_QUERY_PARAM_RE, "$1[REDACTED]")
    .replace(BEARER_OR_KEY_RE, "[REDACTED_TOKEN]")
    .replace(/(cookie|authorization|set-cookie)\s*:\s*[^\r\n;]+/gi, "$1: [REDACTED]");
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

export function extractDomainFromUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function detectFaviconFormatAndMime(
  urlOrData: string,
  explicitType?: string
): { format: FaviconFormat; mimeType: string } {
  const typeLower = String(explicitType || "").trim().toLowerCase().split(";")[0];
  if (typeLower) {
    if (typeLower === "image/png") return { format: "png", mimeType: "image/png" };
    if (typeLower === "image/jpeg") return { format: "jpeg", mimeType: "image/jpeg" };
    if (typeLower === "image/jpg") return { format: "jpg", mimeType: "image/jpeg" };
    if (typeLower === "image/svg+xml") return { format: "svg", mimeType: "image/svg+xml" };
    if (typeLower === "image/x-icon" || typeLower === "image/vnd.microsoft.icon") {
      return { format: "ico", mimeType: typeLower };
    }
    if (typeLower === "image/webp") return { format: "webp", mimeType: "image/webp" };
    if (typeLower === "image/gif") return { format: "gif", mimeType: "image/gif" };
    if (typeLower === "image/avif") return { format: "avif", mimeType: "image/avif" };
  }

  const lower = String(urlOrData || "").trim().toLowerCase();
  if (lower.startsWith("data:image/")) {
    const semiOrComma = lower.indexOf(";");
    const comma = lower.indexOf(",");
    const end = semiOrComma !== -1 ? semiOrComma : comma;
    const dataMime = end !== -1 ? lower.slice(5, end) : "";
    if (dataMime) {
      return detectFaviconFormatAndMime("", dataMime);
    }
  }

  let pathname = lower;
  try {
    pathname = new URL(urlOrData, "https://placeholder.local").pathname.toLowerCase();
  } catch {
    pathname = lower.split(/[?#]/)[0];
  }

  if (pathname.endsWith(".svg") || pathname.endsWith(".svgz")) return { format: "svg", mimeType: "image/svg+xml" };
  if (pathname.endsWith(".png")) return { format: "png", mimeType: "image/png" };
  if (pathname.endsWith(".webp")) return { format: "webp", mimeType: "image/webp" };
  if (pathname.endsWith(".avif")) return { format: "avif", mimeType: "image/avif" };
  if (pathname.endsWith(".gif")) return { format: "gif", mimeType: "image/gif" };
  if (pathname.endsWith(".jpeg")) return { format: "jpeg", mimeType: "image/jpeg" };
  if (pathname.endsWith(".jpg")) return { format: "jpg", mimeType: "image/jpeg" };
  if (pathname.endsWith(".ico")) return { format: "ico", mimeType: "image/x-icon" };

  return { format: "unknown", mimeType: "image/x-icon" };
}

function parseIconDimensions(sizesAttr?: string): { width?: number; height?: number } {
  if (!sizesAttr) return {};
  const normalized = sizesAttr.trim().toLowerCase();
  if (normalized === "any") {
    return { width: 512, height: 512 };
  }
  const match = normalized.match(/(\d+)\s*[x×]\s*(\d+)/);
  if (!match) return {};
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {};
  }
  return { width, height };
}

function sanitizeSafeIconUri(rawHref: string, baseUrl: string): string | null {
  const trimmed = String(rawHref || "").trim();
  if (!trimmed) return null;
  const compactLower = trimmed.toLowerCase().replace(/[\u0000-\u0020]+/g, "");
  if (
    compactLower.startsWith("javascript:") ||
    compactLower.startsWith("vbscript:") ||
    compactLower.startsWith("file:")
  ) {
    return null;
  }
  if (compactLower.startsWith("data:")) {
    if (
      /^data:image\/(png|jpe?g|svg\+xml|x-icon|vnd\.microsoft\.icon|webp|gif|avif)(;|,)/i.test(trimmed) &&
      trimmed.length <= 131072
    ) {
      return trimmed;
    }
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function parseTagAttributesSimple(tagBody: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:.-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagBody)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = val;
  }
  return attrs;
}

export function extractFaviconCandidatesFromHtml(html: string, baseUrl: string): FaviconCandidate[] {
  const input = String(html || "").slice(0, 200_000);
  const candidates: FaviconCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (
    rawUrl: string,
    rel: string,
    explicitType?: string,
    sizes?: string,
    basePriority = 50
  ) => {
    const resolvedUrl = sanitizeSafeIconUri(rawUrl, baseUrl);
    if (!resolvedUrl || seen.has(resolvedUrl)) return;
    seen.add(resolvedUrl);

    const { format, mimeType } = detectFaviconFormatAndMime(resolvedUrl, explicitType);
    const dims = parseIconDimensions(sizes);
    const dimBonus =
      dims.width && dims.width >= 32 && dims.width <= 128
        ? 30
        : dims.width && dims.width > 128
          ? 20
          : 0;
    const formatBonus = format === "svg" ? 28 : format === "png" || format === "webp" || format === "avif" ? 24 : format === "ico" ? 12 : 8;

    candidates.push({
      url: resolvedUrl,
      rel,
      format,
      mimeType,
      ...(sizes ? { sizes } : {}),
      ...(dims.width ? { width: dims.width, height: dims.height } : {}),
      score: basePriority + dimBonus + formatBonus,
    });
  };

  const linkRe = /<link\b([^>]+)>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(input)) !== null) {
    const attrs = parseTagAttributesSimple(lm[1]);
    const rel = String(attrs.rel || "").toLowerCase().trim();
    const href = attrs.href;
    if (!href || !rel) continue;

    const relTokens = rel.split(/\s+/);
    if (rel === "shortcut icon" || relTokens.includes("icon")) {
      addCandidate(href, rel, attrs.type, attrs.sizes, rel === "icon" ? 100 : 90);
    } else if (relTokens.includes("apple-touch-icon") || relTokens.includes("apple-touch-icon-precomposed")) {
      addCandidate(href, rel, attrs.type || "image/png", attrs.sizes || "180x180", 72);
    } else if (relTokens.includes("mask-icon")) {
      addCandidate(href, rel, attrs.type || "image/svg+xml", "any", 60);
    }
  }

  const metaRe = /<meta\b([^>]+)>/gi;
  let mm: RegExpExecArray | null;
  while ((mm = metaRe.exec(input)) !== null) {
    const attrs = parseTagAttributesSimple(mm[1]);
    const prop = String(attrs.property || attrs.name || "").toLowerCase().trim();
    const content = attrs.content;
    if (!content) continue;
    if (prop === "msapplication-tileimage") {
      addCandidate(content, prop, undefined, "144x144", 55);
    } else if (prop === "og:image" || prop === "twitter:image") {
      addCandidate(content, prop, undefined, undefined, 25);
    }
  }

  try {
    const rootIco = new URL("/favicon.ico", baseUrl).toString();
    addCandidate(rootIco, "root-fallback", "image/x-icon", "32x32", 10);
  } catch {
    // Ignore invalid baseUrl
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 12);
}

export class DomainFaviconCache {
  private readonly cache = new Map<string, ResolvedFavicon>();
  private readonly inflight = new Map<string, Promise<ResolvedFavicon>>();
  private activeDomainToken = "";

  setActiveDomain(domain: string): string {
    this.activeDomainToken = domain.toLowerCase();
    return this.activeDomainToken;
  }

  getActiveDomain(): string {
    return this.activeDomainToken;
  }

  isDomainCurrent(domain: string): boolean {
    return domain.toLowerCase() === this.activeDomainToken;
  }

  get(domain: string): ResolvedFavicon | null {
    const key = domain.toLowerCase();
    return this.cache.get(key) ?? null;
  }

  set(domain: string, entry: ResolvedFavicon): void {
    const key = domain.toLowerCase();
    if (!key) return;
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= MAX_FAVICON_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, entry);
  }

  deduplicateLoad(domain: string, loader: () => Promise<ResolvedFavicon>): Promise<ResolvedFavicon> {
    const key = domain.toLowerCase();
    const cached = this.cache.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    const existingPromise = this.inflight.get(key);
    if (existingPromise) {
      return existingPromise;
    }
    const wrapped = loader()
      .then((res) => {
        if (!res.isGeneric) {
          this.set(key, res);
        }
        return res;
      })
      .finally(() => {
        this.inflight.delete(key);
      });
    this.inflight.set(key, wrapped);
    return wrapped;
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
  }
}

export function buildGenericFavicon(domain: string): ResolvedFavicon {
  return {
    url: "",
    domain: domain.toLowerCase(),
    format: "unknown",
    mimeType: "image/svg+xml",
    source: "generic-fallback",
    isGeneric: true,
    resolvedAt: Date.now(),
  };
}

function inferSourceOrigin(
  input: RawDiagnosticInput,
  cleanSource: string | undefined,
  cleanMsg: string,
  category: DiagnosticCategory
): DiagnosticSourceOrigin {
  if (input.sourceOrigin) return input.sourceOrigin;
  const feat = (input.feature || "").toLowerCase();
  const srcLower = (cleanSource || "").toLowerCase();
  const msgLower = cleanMsg.toLowerCase();

  if (
    feat === "storage_shim" ||
    feat === "serviceworker" ||
    feat === "history_sandbox" ||
    feat === "sandbox_origin_guard" ||
    /about:srcdoc|null origin|origen null|aislamiento sandbox|sandboxed-fallback/i.test(msgLower) ||
    (input.engineMode === "sandboxed-fallback" &&
      /failed to construct 'url': invalid base url|securityerror|the operation is insecure/i.test(msgLower))
  ) {
    return "sandbox";
  }

  if (
    feat === "infdev_internal" ||
    srcLower.includes("__infdev_engine_runtime__") ||
    /infdev|capacitor bridge|infdevwebview/i.test(msgLower)
  ) {
    return "infdev";
  }

  if (
    cleanSource && /^https?:\/\//i.test(cleanSource) &&
    !srcLower.includes("127.0.0.1") &&
    !srcLower.includes("localhost")
  ) {
    return "external";
  }

  if (
    category === "http" ||
    category === "resource" ||
    category === "es_module" ||
    category === "network" ||
    category === "syntax" ||
    category === "reference" ||
    category === "type" ||
    category === "promise" ||
    category === "lifecycle"
  ) {
    return "external";
  }

  return input.engineMode === "sandboxed-fallback" ? "sandbox" : "external";
}

export function classifyWebDiagnostic(input: RawDiagnosticInput): WebDiagnosticRecord {
  const cleanMsg = redactSensitiveTelemetry(input.message || "Error web desconocido", 420);
  const lower = cleanMsg.toLowerCase();
  const cleanDetails = redactSensitiveTelemetry(input.details, 320) || undefined;
  const cleanStack = redactSensitiveTelemetry(input.stack, 1200) || undefined;
  const cleanSource = redactSensitiveTelemetry(input.sourceFile, 240) || undefined;
  const cleanFailedResource = redactSensitiveTelemetry(input.failedResource, 240) || undefined;
  const cleanFailedRequest = input.failedRequest
    ? {
        method: input.failedRequest.method ? String(input.failedRequest.method).toUpperCase().slice(0, 12) : undefined,
        url: redactSensitiveTelemetry(input.failedRequest.url, 240),
        status: typeof input.failedRequest.status === "number" ? input.failedRequest.status : undefined,
        reason: redactSensitiveTelemetry(input.failedRequest.reason, 180) || undefined,
      }
    : undefined;
  const cleanUnavailableApis = Array.isArray(input.unavailableApis)
    ? Array.from(new Set(input.unavailableApis.map((a) => redactSensitiveTelemetry(a, 80)).filter(Boolean))).slice(0, 12)
    : undefined;
  const cleanInitState: DiagnosticInitState | undefined = input.initState
    ? {
        readyState: input.initState.readyState,
        domContentLoadedFired: input.initState.domContentLoadedFired,
        hydrationComplete: input.initState.hydrationComplete,
        hydrationStatus: input.initState.hydrationStatus,
        lifecycleState: input.initState.lifecycleState,
        documentOrigin: redactSensitiveTelemetry(input.initState.documentOrigin, 180) || undefined,
        scriptsCount: typeof input.initState.scriptsCount === "number" ? input.initState.scriptsCount : undefined,
        errorsBeforeReady:
          typeof input.initState.errorsBeforeReady === "number" ? input.initState.errorsBeforeReady : undefined,
        disposedContextErrors:
          typeof input.initState.disposedContextErrors === "number"
            ? input.initState.disposedContextErrors
            : undefined,
        engineSelectionReason: redactSensitiveTelemetry(input.initState.engineSelectionReason, 240) || undefined,
        apiAvailability: input.initState.apiAvailability ? { ...input.initState.apiAvailability } : undefined,
        details: redactSensitiveTelemetry(input.initState.details, 220) || undefined,
      }
    : undefined;

  const domain = (
    input.domain ||
    extractDomainFromUrl(input.url) ||
    extractDomainFromUrl(input.sourceFile) ||
    extractDomainFromUrl(cleanFailedResource) ||
    extractDomainFromUrl(cleanFailedRequest?.url) ||
    ""
  ).toLowerCase();

  let category: DiagnosticCategory = input.category || "javascript";
  let errorType = input.errorType || "RuntimeInfo";
  let level: "info" | "warn" | "error" = input.level || "info";
  let severity: DiagnosticSeverity = input.severity || (level === "error" ? "error" : level === "warn" ? "warn" : "info");
  let suggestion: string | undefined;

  if (/\bsyntaxerror\b|unexpected token|unexpected identifier|missing \)/i.test(cleanMsg)) {
    category = "syntax";
    errorType = "SyntaxError";
    severity = "critical";
    level = "error";
    suggestion = "Script externo malformado o módulo no válido en el entorno actual.";
  } else if (/\breferenceerror\b|is not defined/i.test(cleanMsg)) {
    category = "reference";
    errorType = "ReferenceError";
    severity = "error";
    level = "error";
    suggestion = "Dependencia o símbolo global no cargado antes de ejecutarse.";
  } else if (/\btypeerror\b|cannot read properties|is not a function|is not an object/i.test(cleanMsg)) {
    category = "type";
    errorType = "TypeError";
    severity = "error";
    level = "error";
  } else if (
    input.feature === "es_module" ||
    /dynamically imported module|import statement|module script|failed to resolve module/i.test(cleanMsg)
  ) {
    category = "es_module";
    errorType = "ESModuleError";
    severity = "critical";
    level = "error";
    suggestion = "El módulo ES remoto no pudo resolverse o fue bloqueado por CORS.";
  } else if (
    input.feature === "async_error" ||
    /promesa|unhandledrejection|rejected/i.test(cleanMsg)
  ) {
    category = "promise";
    errorType = "UnhandledRejection";
    if (severity === "info") severity = "warn";
  } else if (
    input.feature === "resource_cors" ||
    /recurso bloqueado|failed to load resource/i.test(cleanMsg)
  ) {
    category = "resource";
    errorType = "ResourceLoadError";
    severity = level === "error" ? "error" : "warn";
    suggestion = "Comprueba CORS, CSP o disponibilidad del CDN en Chromium WebView.";
  } else if (
    input.feature === "lifecycle_disposed" ||
    /scopedisposederror|minified octane error #151|scope.*disposed|context destroyed|destroyed document/i.test(cleanMsg)
  ) {
    category = "lifecycle";
    errorType = "ScopeDisposedError";
    severity = "critical";
    level = "error";
    suggestion =
      input.engineMode === "sandboxed-fallback"
        ? "Octane/React desechó el scope del documento por discrepancia de origen real, cookies o almacenamiento en about:srcdoc. Requiere Chromium WebView nativo o navegador externo."
        : "Un scope o señal reactiva fue accedida después de destruirse o navegar fuera del documento.";
  } else if (/invalid conversation state/i.test(cleanMsg)) {
    category = "javascript";
    errorType = "ConversationStateError";
    severity = "critical";
    level = "error";
    suggestion =
      input.engineMode === "sandboxed-fallback"
        ? "El estado SSR de conversación falló al parsearse o inicializar bajo sandbox about:srcdoc (origen null). Usa Chromium WebView o pestaña externa."
        : "El script externo rechazó el payload de estado inicial de conversación.";
  } else if (
    input.feature === "network_request" ||
    (cleanFailedRequest !== undefined && input.feature !== "runtime_error")
  ) {
    category = cleanFailedRequest?.status && cleanFailedRequest.status >= 400 ? "http" : "network";
    errorType = cleanFailedRequest?.status ? `HTTP ${cleanFailedRequest.status}` : "RequestFailed";
    severity = cleanFailedRequest?.status && cleanFailedRequest.status >= 500 ? "critical" : level === "error" ? "error" : "warn";
    suggestion =
      input.engineMode === "sandboxed-fallback"
        ? "Las peticiones relativas/API requieren origen real del sitio; usa Chromium WebView o navegador directo."
        : "Solicitud de red fallida o rechazada por el servidor remoto.";
  } else if (input.httpStatus && input.httpStatus >= 400) {
    category = "http";
    errorType = `HTTP ${input.httpStatus}`;
    severity = input.httpStatus >= 500 ? "critical" : "warn";
    level = input.httpStatus >= 500 ? "error" : "warn";
  } else if (
    input.feature === "serviceworker" ||
    input.feature === "storage_shim" ||
    input.feature === "sandbox_origin_guard" ||
    /serviceworker|securityerror|sandbox|not implemented|unsupported|origen real/i.test(lower)
  ) {
    category = "compatibility";
    errorType = /securityerror/i.test(cleanMsg) ? "SecurityError" : "CompatibilityNotice";
    suggestion = "Protección de aislamiento activa; en Chromium Android nativo o navegador directo opera con origen propio.";
  } else if (input.feature === "init_incomplete" || /inicialización incompleta/i.test(lower)) {
    category = "compatibility";
    errorType = "IncompleteInitialization";
    severity = level === "error" ? "error" : "warn";
    suggestion = "La aplicación SPA no completó su ciclo de hidratación/arranque en este modo.";
  } else if (/domexception|hierarchy|notfounderror|invalidstateerror/i.test(cleanMsg)) {
    category = "dom";
    errorType = "DOMException";
  } else if (input.feature === "form_submit" || /pointer|touch|click|event|submit/i.test(lower)) {
    category = "event";
    errorType = "EventDiagnostic";
  } else if (
    input.feature === "webview" ||
    input.feature === "navigation" ||
    /net::err_|err_name_not_resolved|err_connection|timeout/i.test(lower)
  ) {
    category = /net::err_/i.test(lower) ? "network" : "webview";
    errorType = "WebViewNavigationError";
    severity = "critical";
    level = "error";
  }

  if (severity === "critical") {
    level = "error";
  }

  const sourceOrigin = inferSourceOrigin(input, cleanSource, cleanMsg, category);
  const now = new Date();
  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    severity,
    level,
    category,
    errorType,
    sourceOrigin,
    occurrences: 1,
    message: cleanMsg,
    feature: input.feature,
    sourceFile: cleanSource,
    lineNumber: typeof input.lineNumber === "number" && input.lineNumber > 0 ? input.lineNumber : undefined,
    columnNumber: typeof input.columnNumber === "number" && input.columnNumber > 0 ? input.columnNumber : undefined,
    httpStatus: typeof input.httpStatus === "number" && input.httpStatus > 0 ? input.httpStatus : undefined,
    domain: domain || undefined,
    failedResource: cleanFailedResource,
    unavailableApis: cleanUnavailableApis && cleanUnavailableApis.length > 0 ? cleanUnavailableApis : undefined,
    failedRequest: cleanFailedRequest,
    initState: cleanInitState,
    stack: cleanStack,
    details: cleanDetails,
    suggestion,
    engineMode: input.engineMode,
    timestampIso: now.toISOString(),
    time: now.toLocaleTimeString(),
  };
}

export function buildDiagnosticDedupeKey(record: WebDiagnosticRecord): string {
  const normalizedMsg = record.message
    .replace(/\s+\([^)]+:\d+\)\s*$/, "")
    .trim()
    .toLowerCase();
  const normalizedSrc = (record.sourceFile || record.failedResource || record.failedRequest?.url || "")
    .trim()
    .toLowerCase();
  return [
    record.sourceOrigin,
    record.category,
    record.errorType,
    normalizedMsg,
    normalizedSrc,
    record.lineNumber || 0,
    record.columnNumber || 0,
    record.httpStatus || 0,
  ].join("|");
}

export function mergeDiagnosticRecord(
  existing: WebDiagnosticRecord[],
  incoming: WebDiagnosticRecord,
  maxRecords = MAX_DIAGNOSTIC_RECORDS
): WebDiagnosticRecord[] {
  const incomingKey = buildDiagnosticDedupeKey(incoming);
  const matchIdx = existing.findIndex((item) => buildDiagnosticDedupeKey(item) === incomingKey);

  if (matchIdx === -1) {
    return [incoming, ...existing].slice(0, maxRecords);
  }

  const prev = existing[matchIdx];
  const mergedApis =
    prev.unavailableApis || incoming.unavailableApis
      ? Array.from(new Set([...(prev.unavailableApis || []), ...(incoming.unavailableApis || [])])).slice(0, 12)
      : undefined;
  const updatedRecord: WebDiagnosticRecord = {
    ...prev,
    occurrences: (prev.occurrences || 1) + (incoming.occurrences || 1),
    timestampIso: incoming.timestampIso,
    time: incoming.time,
    stack: prev.stack || incoming.stack,
    details: prev.details || incoming.details,
    failedResource: prev.failedResource || incoming.failedResource,
    failedRequest: prev.failedRequest || incoming.failedRequest,
    initState: incoming.initState || prev.initState,
    unavailableApis: mergedApis,
  };

  const next = existing.slice();
  next.splice(matchIdx, 1);
  return [updatedRecord, ...next].slice(0, maxRecords);
}

export function detectRuntimeCapabilitiesSnapshot(engineMode: string): CompatibilityCapabilities {
  const hasWindow = typeof window !== "undefined";
  const isChromium = engineMode === "chromium-webview";
  return {
    engineName: isChromium
      ? "Chromium WebView (V8 Real)"
      : engineMode === "direct-frame"
        ? "Navegador Nativo (Direct Frame)"
        : engineMode === "external-required"
          ? "Navegador Externo Requerido (Origen Real)"
          : "Sandbox Aislado INFDEV (ES2020+)",
    esVersion: isChromium ? "ES2024+ (V8)" : "ES2020+",
    supportsModules: true,
    supportsDynamicImport: true,
    supportsMutationObserver: !hasWindow || typeof MutationObserver !== "undefined",
    supportsFetch: !hasWindow || typeof fetch === "function",
    supportsHistoryApi: !hasWindow || typeof window.history?.pushState === "function",
    supportsUrlSearchParams: typeof URLSearchParams === "function",
    supportsBlobAndFile: typeof Blob === "function",
    supportsPointerEvents: !hasWindow || "PointerEvent" in window,
    supportsTouchEvents: !hasWindow || "ontouchstart" in window || (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0),
    supportsCustomEvents: typeof CustomEvent === "function",
  };
}

export function formatSourceOriginLabel(origin: DiagnosticSourceOrigin): string {
  if (origin === "infdev") return "INFDEV (motor/visor)";
  if (origin === "sandbox") return "Sandbox INFDEV (aislamiento origin=null)";
  return "Sitio externo";
}

function formatHydrationLabel(initState?: DiagnosticInitState | null): string {
  if (!initState) return "Desconocida";
  if (initState.hydrationStatus === "incompleta" || initState.hydrationComplete === false) return "INCOMPLETA";
  if (initState.hydrationStatus === "no_iniciada") return "No iniciada";
  if (initState.hydrationStatus === "completa" || initState.hydrationComplete === true) return "Completa";
  return "Desconocida";
}

function formatApiAvailabilitySummary(initState?: DiagnosticInitState | null, unavailableApis?: string[]): string {
  if (initState?.apiAvailability && Object.keys(initState.apiAvailability).length > 0) {
    return Object.entries(initState.apiAvailability)
      .map(([k, ok]) => `${k}=${ok ? "OK" : "NO"}`)
      .join(", ");
  }
  if (unavailableApis && unavailableApis.length > 0) {
    return `No disponibles: ${unavailableApis.join(", ")}`;
  }
  return "Sin restricciones reportadas";
}

export function formatSingleErrorReport(
  entry: WebDiagnosticRecord,
  engineInfo: string
): string {
  const locationParts = [
    entry.sourceFile || "(origen desconocido)",
    entry.lineNumber ? `L${entry.lineNumber}` : "",
    entry.columnNumber ? `C${entry.columnNumber}` : "",
  ].filter(Boolean);

  const lines = [
    `[INFDEV DIAGNOSTIC ERROR]`,
    `Gravedad: ${entry.severity.toUpperCase()} | Categoría: ${entry.category} | Tipo: ${entry.errorType}${entry.occurrences > 1 ? ` | Repeticiones: ${entry.occurrences}` : ""}`,
    `Origen del error: ${formatSourceOriginLabel(entry.sourceOrigin)}${entry.domain ? ` (${entry.domain})` : ""}`,
    `Mensaje: ${entry.message}`,
    `Motor realmente utilizado: ${entry.engineMode || engineInfo}`,
    entry.initState?.documentOrigin ? `Origen del documento: ${entry.initState.documentOrigin}` : "",
    entry.httpStatus ? `Código HTTP: ${entry.httpStatus}` : "",
    entry.failedResource ? `Recurso fallido: ${entry.failedResource}` : "",
    entry.failedRequest
      ? `Solicitud fallida: ${entry.failedRequest.method || "GET"} ${entry.failedRequest.url}${
          entry.failedRequest.status ? ` [HTTP ${entry.failedRequest.status}]` : ""
        }${entry.failedRequest.reason ? ` (${entry.failedRequest.reason})` : ""}`
      : "",
    entry.unavailableApis && entry.unavailableApis.length > 0
      ? `APIs web no disponibles: ${entry.unavailableApis.join(", ")}`
      : "",
    entry.initState?.apiAvailability
      ? `Disponibilidad real de APIs: ${formatApiAvailabilitySummary(entry.initState, entry.unavailableApis)}`
      : "",
    entry.initState
      ? `Estado de inicialización: readyState=${entry.initState.readyState || "?"}, DOMContentLoaded=${
          entry.initState.domContentLoadedFired ? "Sí" : "No"
        }, hidratación=${formatHydrationLabel(entry.initState)}${
          entry.initState.lifecycleState ? `, ciclo=${entry.initState.lifecycleState}` : ""
        }${typeof entry.initState.disposedContextErrors === "number" ? `, errores_contexto_destruido=${entry.initState.disposedContextErrors}` : ""}${
          entry.initState.details ? ` (${entry.initState.details})` : ""
        }`
      : "",
    `Archivo / Ubicación: ${locationParts.join(":")}`,
    `Fecha y hora: ${entry.timestampIso}`,
    entry.suggestion ? `Diagnóstico: ${entry.suggestion}` : "",
    entry.stack ? `Stack trace:\n${entry.stack}` : entry.details ? `Detalles:\n${entry.details}` : "",
  ].filter(Boolean);

  return lines.join("\n");
}

export function formatErrorsBatchReport(
  entries: WebDiagnosticRecord[],
  engineInfo: string,
  onlyCritical = false
): string {
  const filtered = onlyCritical
    ? entries.filter((e) => e.severity === "critical" || e.severity === "error")
    : entries.filter((e) => e.severity !== "info" || e.level !== "info");
  const list = filtered.length > 0 ? filtered : onlyCritical ? [] : entries;

  if (list.length === 0) {
    return onlyCritical
      ? `INFDEV Web Viewer (${engineInfo}): No hay errores críticos registrados.`
      : `INFDEV Web Viewer (${engineInfo}): No hay errores registrados.`;
  }

  const header = onlyCritical
    ? `=== INFDEV ERRORES CRÍTICOS (${list.length}) — ${engineInfo} ===`
    : `=== INFDEV REGISTRO DE ERRORES (${list.length}) — ${engineInfo} ===`;

  return [header, ...list.map((e, idx) => `\n#${idx + 1}\n${formatSingleErrorReport(e, engineInfo)}`)].join("\n");
}

export function formatFullDiagnosticReport(
  entries: WebDiagnosticRecord[],
  context: {
    url: string;
    domain: string;
    engineMode: string;
    engineSelectionReason?: string;
    esVersion: string;
    scriptsCount: number;
    formsCount: number;
    favicon?: ResolvedFavicon | null;
    captureEnabled: boolean;
    unavailableApis?: string[];
    initState?: DiagnosticInitState | null;
  }
): string {
  const caps = detectRuntimeCapabilitiesSnapshot(context.engineMode);
  const criticalCount = entries.filter((e) => e.severity === "critical" || e.severity === "error").length;
  const warnCount = entries.filter((e) => e.severity === "warn").length;
  const disposedErrorsCount = Math.max(
    context.initState?.disposedContextErrors ?? 0,
    entries.filter((e) => e.category === "lifecycle" || e.errorType === "ScopeDisposedError").length
  );
  const failedResources = entries.map((e) => e.failedResource).filter(Boolean) as string[];
  const failedRequests = entries.map((e) => e.failedRequest).filter(Boolean) as DiagnosticFailedRequest[];
  const allUnavailableApis = Array.from(
    new Set([
      ...(context.unavailableApis || []),
      ...entries.flatMap((e) => e.unavailableApis || []),
    ])
  );
  const documentOrigin =
    context.initState?.documentOrigin ||
    (context.engineMode === "sandboxed-fallback"
      ? "null (about:srcdoc)"
      : extractDomainFromUrl(context.url)
        ? new URL(context.url).origin
        : "desconocido");

  const summaryBlock = [
    `============================================================`,
    `INFDEV MOBILE REMAKE — INFORME TÉCNICO DE DIAGNÓSTICO WEB`,
    `============================================================`,
    `Fecha de generación: ${new Date().toISOString()}`,
    `Motor realmente utilizado: ${caps.engineName} (${context.engineMode})`,
    `Motivo de selección del motor/fallback: ${
      context.engineSelectionReason || context.initState?.engineSelectionReason || "Selección estándar según capacidades del dispositivo y headers HTTP."
    }`,
    `Origen del documento: ${documentOrigin}`,
    `Estándar JS: ${context.esVersion}`,
    `URL actual (sanitizada): ${redactSensitiveTelemetry(context.url, 260) || "(ninguna)"}`,
    `Dominio afectado: ${context.domain || "(ninguno)"}`,
    `Scripts/Módulos detectados: ${context.scriptsCount} | Formularios: ${context.formsCount}`,
    `Favicon detectado: ${
      context.favicon && !context.favicon.isGeneric
        ? `${context.favicon.format.toUpperCase()} (${context.favicon.mimeType})${
            context.favicon.width ? ` ${context.favicon.width}x${context.favicon.height}` : ""
          }`
        : "Icono genérico (sin favicon válido)"
    }`,
    `Captura de errores: ${context.captureEnabled ? "ACTIVA" : "PAUSADA"}`,
    `Resumen de eventos: ${entries.length} únicos | ${criticalCount} críticos/errores | ${warnCount} advertencias`,
    `Errores de contexto destruido (ScopeDisposedError): ${disposedErrorsCount}`,
    `Disponibilidad real de APIs: ${formatApiAvailabilitySummary(context.initState, allUnavailableApis)}`,
    `APIs web no disponibles: ${allUnavailableApis.length > 0 ? allUnavailableApis.join(", ") : "Ninguna restringida"}`,
    `Recursos fallidos: ${failedResources.length} | Solicitudes fallidas: ${failedRequests.length}`,
    `Estado de hidratación: ${formatHydrationLabel(context.initState)} | Estado del ciclo de vida: ${
      context.initState?.lifecycleState || "desconocido"
    }`,
    context.initState
      ? `Detalle de inicialización: readyState=${context.initState.readyState || "?"}, DOMContentLoaded=${
          context.initState.domContentLoadedFired ? "Sí" : "No"
        }, hidratación=${formatHydrationLabel(context.initState)}${
          context.initState.details ? ` — ${context.initState.details}` : ""
        }`
      : "",
    `Compatibilidad Web: ESM=${caps.supportsModules ? "Sí" : "No"}, DynamicImport=${
      caps.supportsDynamicImport ? "Sí" : "No"
    }, MutationObserver=${caps.supportsMutationObserver ? "Sí" : "No"}, Fetch=${
      caps.supportsFetch ? "Sí" : "No"
    }, HistoryAPI=${caps.supportsHistoryApi ? "Sí" : "No"}, PointerEvents=${
      caps.supportsPointerEvents ? "Sí" : "No"
    }`,
    `Privacidad: Tokens MCP, cookies, contraseñas y datos privados omitidos/redactados.`,
  ]
    .filter(Boolean)
    .join("\n");

  if (entries.length === 0) {
    return `${summaryBlock}\n\nSin errores ni advertencias registradas en esta sesión.`;
  }

  const body = entries.map((e, idx) => `\n--- Evento #${idx + 1} ---\n${formatSingleErrorReport(e, caps.engineName)}`).join("\n");
  return `${summaryBlock}\n${body}`;
}
