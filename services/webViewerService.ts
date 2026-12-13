import { normalizeHtmlDocument, validateOutboundUrl } from "./mcp/externalIntegrations";
import {
  detectFaviconFormatAndMime,
  extractFaviconCandidatesFromHtml,
  type FaviconCandidate,
  type FaviconFormat,
  SUPPORTED_FAVICON_MIME_MAP,
} from "./webCompatibilityEngine";

export interface WebViewerLink {
  text: string;
  url: string;
}

export interface WebViewerSuccessResult {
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

export interface WebViewerErrorResult {
  ok: false;
  statusCode: number;
  error: string;
  finalUrl?: string;
  blockedBySiteProtection?: boolean;
}

export type WebViewerResult = WebViewerSuccessResult | WebViewerErrorResult;

const MAX_INPUT_URL_LENGTH = 1000;
const MAX_VIEWER_HTML_BYTES = 2 * 1024 * 1024;
const MAX_VIEWER_REDIRECTS = 3;
const VIEWER_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob: data:; object-src 'none'; img-src https: http: data: blob:; style-src 'unsafe-inline' https: http:; font-src https: http: data:; media-src https: http: blob:; connect-src https: http: wss: ws: data: blob:; worker-src blob: https: data:; child-src https: blob:; frame-src https: blob:; form-action https: http:;";

const FETCH_PROFILES: Array<{ name: string; headers: Record<string, string> }> = [
  {
    name: "desktop-chrome",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      "Upgrade-Insecure-Requests": "1",
    },
  },
  {
    name: "infdev-reader",
    headers: {
      "User-Agent": "INFDEV-WebViewer/1.0",
      "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5",
      "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
    },
  },
];

function escapeHtmlAttr(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeHtmlAttributeEntities(value: string): string {
  if (!value || !value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "nbsp") return "\u00a0";
    if (lower.startsWith("#x")) {
      const cp = Number.parseInt(lower.slice(2), 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
      return full;
    }
    if (lower.startsWith("#")) {
      const cp = Number.parseInt(lower.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return full;
        }
      }
      return full;
    }
    return full;
  });
}

function escapeHtmlText(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function unwrapGoogleRedirectUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if ((host === "www.google.com" || host === "google.com") && parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target.trim())) {
        return target.trim();
      }
    }
  } catch {
    // Keep original string if not parseable yet
  }
  return trimmed;
}

export function normalizeWebViewerUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const cleaned = unwrapGoogleRedirectUrl(rawUrl);
  if (!cleaned) {
    return { ok: false, error: "La URL está vacía." };
  }
  if (cleaned.length > MAX_INPUT_URL_LENGTH) {
    return { ok: false, error: `La URL supera el máximo permitido (${MAX_INPUT_URL_LENGTH} caracteres).` };
  }

  let candidate = cleaned;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Formato de URL no válido." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Solo se permiten direcciones web http:// o https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "No se permiten credenciales dentro de la URL." };
  }

  return { ok: true, url: parsed.toString() };
}

function sanitizeAttributeUri(rawValue: string, baseUrl: string, allowDataImage = false): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "#";
  const lower = trimmed.toLowerCase().replace(/[\u0000-\u0020]+/g, "");
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:") ||
    (lower.startsWith("data:") && !(allowDataImage && /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(trimmed)))
  ) {
    return "#";
  }
  if (trimmed.startsWith("#")) return trimmed;
  if (lower.startsWith("data:")) return trimmed;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return "#";
    }
    return resolved.toString();
  } catch {
    return "#";
  }
}

export function evaluateFramingHeaders(headers: {
  xFrameOptions?: string | null;
  contentSecurityPolicy?: string | null;
}): { frameAllowed: boolean; reason?: string } {
  const xfo = String(headers.xFrameOptions || "").trim().toLowerCase();
  if (xfo) {
    if (xfo.includes("deny") || xfo.includes("sameorigin") || xfo.includes("allow-from")) {
      return { frameAllowed: false, reason: `X-Frame-Options: ${xfo}` };
    }
  }

  const csp = String(headers.contentSecurityPolicy || "").trim();
  if (csp) {
    const directives = csp.split(";");
    for (const rawDirective of directives) {
      const trimmed = rawDirective.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (lower === "frame-ancestors" || lower.startsWith("frame-ancestors ") || lower.startsWith("frame-ancestors\t")) {
        const tokens = lower.slice("frame-ancestors".length).trim().split(/\s+/).filter(Boolean);
        const allowsWildcard = tokens.includes("*");
        if (!allowsWildcard) {
          return { frameAllowed: false, reason: "CSP frame-ancestors" };
        }
      }
    }
  }

  return { frameAllowed: true };
}

async function readViewerResponseText(
  res: globalThis.Response,
  maxBytes = MAX_VIEWER_HTML_BYTES
): Promise<{ text: string; truncated: boolean; byteLength: number }> {
  if (!res.body) {
    return { text: "", truncated: false, byteLength: 0 };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return {
    text: combined.toString("utf8"),
    truncated,
    byteLength: total,
  };
}

async function fetchViewerDocumentSafely(options: {
  url: string;
  headers: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
}): Promise<{
  ok: boolean;
  status?: number;
  finalUrl?: string;
  contentType?: string;
  bodyText?: string;
  truncated?: boolean;
  error?: string;
}> {
  const timeoutMs = Math.max(1000, Math.min(15_000, options.timeoutMs ?? 9_000));
  const maxBytes = Math.min(MAX_VIEWER_HTML_BYTES, options.maxBytes ?? MAX_VIEWER_HTML_BYTES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  let currentUrl = options.url;

  try {
    for (let hop = 0; hop <= MAX_VIEWER_REDIRECTS; hop++) {
      const urlCheck = await validateOutboundUrl(currentUrl);
      if (!urlCheck.ok || "error" in urlCheck) {
        return {
          ok: false,
          error: "error" in urlCheck ? urlCheck.error : "URL validation failed",
        };
      }

      const safeHeaders = new Headers();
      const forbiddenHeaderNames = new Set([
        "host",
        "cookie",
        "authorization",
        "proxy-authorization",
        "x-forwarded-for",
      ]);
      for (const [k, v] of Object.entries(options.headers)) {
        if (forbiddenHeaderNames.has(k.toLowerCase())) continue;
        safeHeaders.set(k, String(v).slice(0, 512));
      }

      const res = await fetch(urlCheck.url.toString(), {
        method: "GET",
        headers: safeHeaders,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          return { ok: false, error: `Redirect HTTP ${res.status} without Location header` };
        }
        if (hop === MAX_VIEWER_REDIRECTS) {
          return { ok: false, error: `Exceeded maximum redirects (${MAX_VIEWER_REDIRECTS})` };
        }
        currentUrl = new URL(loc, urlCheck.url).toString();
        continue;
      }

      const bounded = await readViewerResponseText(res, maxBytes);
      return {
        ok: true,
        status: res.status,
        finalUrl: urlCheck.url.toString(),
        contentType: res.headers.get("content-type") || "application/octet-stream",
        bodyText: bounded.text,
        truncated: bounded.truncated,
      };
    }
    return { ok: false, error: "Too many redirects" };
  } catch (err) {
    return {
      ok: false,
      error: `Outbound HTTP request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeFrameabilityHeaders(
  targetUrl: string
): Promise<{ frameAllowed: boolean; reason?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), 2500);
  try {
    const check = await validateOutboundUrl(targetUrl);
    if (!check.ok) {
      return { frameAllowed: false, reason: "ssrf_blocked" };
    }
    const res = await fetch(check.url.toString(), {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "User-Agent": FETCH_PROFILES[0].headers["User-Agent"],
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    });
    if (res.status === 405 || res.status === 501) {
      return { frameAllowed: false, reason: `HEAD HTTP ${res.status}` };
    }
    return evaluateFramingHeaders({
      xFrameOptions: res.headers.get("x-frame-options"),
      contentSecurityPolicy: res.headers.get("content-security-policy"),
    });
  } catch {
    return { frameAllowed: false, reason: "probe_failed" };
  } finally {
    clearTimeout(timer);
  }
}

export function isBotChallengePage(html: string, status: number): boolean {
  if (status !== 403 && status !== 429 && status !== 503 && status !== 401) {
    return false;
  }
  const sample = String(html || "").slice(0, 12000).toLowerCase();
  return (
    sample.includes("<title>just a moment...</title>") ||
    sample.includes("cf-browser-verification") ||
    sample.includes("cf-chl-") ||
    sample.includes("attention required! | cloudflare") ||
    sample.includes("enable javascript and cookies to continue") ||
    sample.includes("verify you are human") ||
    sample.includes("checking your browser before accessing") ||
    sample.includes("blocked by network security")
  );
}

function formatOutboundErrorInSpanish(rawError: string): string {
  const lower = String(rawError || "").toLowerCase();
  if (lower.includes("timeout") || lower.includes("abort")) {
    return "El sitio web tardó demasiado en responder desde el visor. Ábrelo directamente en una pestaña nueva.";
  }
  if (lower.includes("dns lookup") || lower.includes("enotfound")) {
    return "No se encontró el dominio web indicado. Verifica que la dirección esté escrita correctamente.";
  }
  if (
    lower.includes("econnrefused") ||
    lower.includes("econnreset") ||
    lower.includes("fetch failed") ||
    lower.includes("socket")
  ) {
    return "El sitio web rechazó la conexión indirecta del visor. Ábrelo directamente en una pestaña nueva.";
  }
  return rawError || "No se pudo cargar la página web.";
}

export interface WebViewerDiagnosticEvent {
  level: "info" | "warn" | "error";
  message: string;
  feature?: string;
  details?: string;
  time?: number;
}

export interface WebViewerRuntimeReadyEvent {
  status: "active";
  esVersion: "ES2020+";
  scriptsCount: number;
  formsCount: number;
  title: string;
}

interface ParsedHtmlAttribute {
  name: string;
  value: string;
  hasValue: boolean;
}

const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"]);
const STRIPPED_CONTAINER_TAGS = new Set(["iframe", "frame", "frameset", "object", "applet", "noscript"]);
const STRIPPED_VOID_TAGS = new Set(["embed", "base"]);
const URI_HTML_ATTRIBUTES = new Set(["href", "src", "action", "formaction", "poster", "xlink:href"]);

function findHtmlTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function parseHtmlAttributes(attrsRaw: string): ParsedHtmlAttribute[] {
  const attrs: ParsedHtmlAttribute[] = [];
  let i = 0;
  const len = attrsRaw.length;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrsRaw[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrsRaw[i])) i++;
    const name = attrsRaw.slice(nameStart, i);
    if (!name) break;

    while (i < len && /\s/.test(attrsRaw[i])) i++;

    if (i < len && attrsRaw[i] === "=") {
      i++;
      while (i < len && /\s/.test(attrsRaw[i])) i++;
      let value = "";
      if (i < len && (attrsRaw[i] === '"' || attrsRaw[i] === "'")) {
        const quote = attrsRaw[i++];
        const valStart = i;
        while (i < len && attrsRaw[i] !== quote) i++;
        value = attrsRaw.slice(valStart, i);
        if (i < len && attrsRaw[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrsRaw[i])) i++;
        value = attrsRaw.slice(valStart, i);
      }
      attrs.push({ name, value: decodeHtmlAttributeEntities(value), hasValue: true });
    } else {
      attrs.push({ name, value: "", hasValue: false });
    }
  }

  return attrs;
}

function sanitizeCssText(css: string): string {
  return css
    .replace(
      /url\(\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*'|(?:javascript|vbscript|data:text\/html)[^)]*)\s*\)/gi,
      "url()"
    )
    .replace(/expression\s*\(/gi, "/*blocked*/(");
}

function sanitizeOpeningTagAttributes(
  tagName: string,
  attrs: ParsedHtmlAttribute[],
  baseUrl: string
): { dropTag: boolean; serializedAttrs: string } {
  const parts: string[] = [];

  if (tagName === "meta") {
    for (const attr of attrs) {
      const lower = attr.name.toLowerCase();
      if (lower === "name" && attr.value.trim().toLowerCase() === "viewport") {
        return { dropTag: true, serializedAttrs: "" };
      }
      if (lower === "http-equiv") {
        const eq = attr.value.trim().toLowerCase();
        if (eq !== "origin-trial") {
          return { dropTag: true, serializedAttrs: "" };
        }
      }
    }
  }

  if (tagName === "script") {
    let hasSrc = false;
    let srcIsValid = true;
    for (const attr of attrs) {
      const lower = attr.name.toLowerCase();
      if (/^on[a-z]+$/i.test(lower) || lower === "srcdoc") continue;
      if (lower === "integrity") continue;
      if (lower === "src") {
        hasSrc = true;
        const safeSrc = sanitizeAttributeUri(attr.value, baseUrl, false);
        if (safeSrc === "#" || !safeSrc) {
          srcIsValid = false;
          break;
        }
        parts.push(`src="${escapeHtmlAttr(safeSrc)}"`);
      } else if (attr.hasValue) {
        parts.push(`${attr.name}="${escapeHtmlAttr(attr.value)}"`);
      } else {
        parts.push(attr.name);
      }
    }
    if (hasSrc && !srcIsValid) {
      return { dropTag: true, serializedAttrs: "" };
    }
    return { dropTag: false, serializedAttrs: parts.length ? ` ${parts.join(" ")}` : "" };
  }

  for (const attr of attrs) {
    const lower = attr.name.toLowerCase();
    if (/^on[a-z]+$/i.test(lower) || lower === "srcdoc") continue;
    if (tagName === "a" && (lower === "target" || lower === "rel")) continue;

    if (URI_HTML_ATTRIBUTES.has(lower)) {
      const allowDataImage = lower === "src";
      const safeUri = sanitizeAttributeUri(attr.value, baseUrl, allowDataImage);
      parts.push(`${attr.name}="${escapeHtmlAttr(safeUri)}"`);
    } else if (lower === "style" && attr.hasValue) {
      parts.push(`${attr.name}="${escapeHtmlAttr(sanitizeCssText(attr.value))}"`);
    } else if (attr.hasValue) {
      parts.push(`${attr.name}="${escapeHtmlAttr(attr.value)}"`);
    } else {
      parts.push(attr.name);
    }
  }

  if (tagName === "a") {
    parts.push('target="_blank"', 'rel="noopener noreferrer"');
  }

  return { dropTag: false, serializedAttrs: parts.length ? ` ${parts.join(" ")}` : "" };
}

function buildRuntimeEngineScript(): string {
  return [
    `<script id="__infdev_engine_runtime__">`,
    `(() => {`,
    `  "use strict";`,
    `  if (window.__INFDEV_ENGINE_INITIALIZED__) return;`,
    `  window.__INFDEV_ENGINE_INITIALIZED__ = true;`,
    `  const hostParent = window.parent;`,
    `  const startTime = Date.now();`,
    `  const diagnosticsBuffer = [];`,
    `  const seenDiagnosticKeys = new Set();`,
    `  const unavailableApis = [];`,
    `  const apiAvailability = {`,
    `    realOrigin: false,`,
    `    indexedDB: false,`,
    `    cacheStorage: false,`,
    `    localStorage: false,`,
    `    sessionStorage: false,`,
    `    cookies: false,`,
    `    serviceWorker: false,`,
    `    historyApi: false`,
    `  };`,
    `  const runtimeStats = {`,
    `    domContentLoadedFired: false,`,
    `    errorsBeforeReady: 0,`,
    `    disposedContextErrors: 0,`,
    `    readyEmitted: false,`,
    `    lifecycleState: document.readyState === "complete" ? "ready" : (document.readyState === "interactive" ? "interactive" : "loading"),`,
    `    readyCheckTimer: null`,
    `  };`,
    `  function markApiUnavailable(name) {`,
    `    if (name && unavailableApis.indexOf(name) === -1 && unavailableApis.length < 16) {`,
    `      unavailableApis.push(name);`,
    `    }`,
    `  }`,
    `  const isNullOrigin = !window.location || window.location.origin === "null" || window.location.protocol === "about:";`,
    `  const documentOriginLabel = isNullOrigin ? "null (about:srcdoc)" : (window.location.origin || "desconocido");`,
    `  function probeRealApiAvailability() {`,
    `    apiAvailability.realOrigin = !isNullOrigin;`,
    `    if (isNullOrigin) markApiUnavailable("window.origin (about:srcdoc null)");`,
    `    try {`,
    `      apiAvailability.cacheStorage = !isNullOrigin && typeof window.caches !== "undefined";`,
    `    } catch (_) { apiAvailability.cacheStorage = false; }`,
    `    if (!apiAvailability.cacheStorage) markApiUnavailable("CacheStorage");`,
    `    try {`,
    `      apiAvailability.indexedDB = !isNullOrigin && typeof window.indexedDB !== "undefined";`,
    `    } catch (_) { apiAvailability.indexedDB = false; }`,
    `    if (!apiAvailability.indexedDB) markApiUnavailable("IndexedDB (origen real)");`,
    `    try {`,
    `      void window.localStorage.length;`,
    `      apiAvailability.localStorage = !isNullOrigin;`,
    `    } catch (_) { apiAvailability.localStorage = false; }`,
    `    if (!apiAvailability.localStorage) markApiUnavailable("localStorage (origen real)");`,
    `    try {`,
    `      void window.sessionStorage.length;`,
    `      apiAvailability.sessionStorage = !isNullOrigin;`,
    `    } catch (_) { apiAvailability.sessionStorage = false; }`,
    `    if (!apiAvailability.sessionStorage) markApiUnavailable("sessionStorage (origen real)");`,
    `    try {`,
    `      void document.cookie;`,
    `      apiAvailability.cookies = !isNullOrigin;`,
    `    } catch (_) { apiAvailability.cookies = false; }`,
    `    if (!apiAvailability.cookies) markApiUnavailable("document.cookie (origen real)");`,
    `    try {`,
    `      apiAvailability.serviceWorker = !isNullOrigin && typeof navigator !== "undefined" && Boolean(navigator.serviceWorker);`,
    `    } catch (_) { apiAvailability.serviceWorker = false; }`,
    `    if (!apiAvailability.serviceWorker) markApiUnavailable("navigator.serviceWorker");`,
    `    try {`,
    `      apiAvailability.historyApi = !isNullOrigin && Boolean(window.history && typeof window.history.pushState === "function");`,
    `    } catch (_) { apiAvailability.historyApi = false; }`,
    `    if (!apiAvailability.historyApi) markApiUnavailable("History API (origen real)");`,
    `  }`,
    `  probeRealApiAvailability();`,
    `  function sendToParent(type, payload, allowAfterDispose) {`,
    `    if (runtimeStats.lifecycleState === "disposed" && !allowAfterDispose) return;`,
    `    try {`,
    `      if (hostParent && hostParent !== window) {`,
    `        hostParent.postMessage({ type, ...payload, timestamp: Date.now() }, "*");`,
    `      }`,
    `    } catch (_) {}`,
    `  }`,
    `  function redactText(val, maxLen) {`,
    `    if (!val) return "";`,
    `    const s = String(val)`,
    `      .replace(/([?&](?:token|access_token|refresh_token|id_token|auth|code|key|api_key|apikey|secret|password|passwd|session|sid|cookie|jwt)=)([^&#\\s]+)/gi, "$1[REDACTED]")`,
    `      .replace(/\\b(?:Bearer\\s+[A-Za-z0-9\\-._~+/]+=*|AIza[0-9A-Za-z\\-_]{20,}|sk-[A-Za-z0-9\\-_]{16,}|eyJ[A-Za-z0-9\\-_]+\\.[A-Za-z0-9\\-_]+\\.[A-Za-z0-9\\-_]+)\\b/g, "[REDACTED_TOKEN]");`,
    `    const cap = maxLen || 360;`,
    `    return s.length > cap ? s.slice(0, cap) + "..." : s;`,
    `  }`,
    `  function snapshotInitState(extraDetails) {`,
    `    const hydrationComplete = runtimeStats.errorsBeforeReady === 0 && runtimeStats.disposedContextErrors === 0 && !isNullOrigin;`,
    `    const hydrationStatus = runtimeStats.domContentLoadedFired ? (hydrationComplete ? "completa" : "incompleta") : "no_iniciada";`,
    `    return {`,
    `      readyState: typeof document !== "undefined" ? document.readyState : "unknown",`,
    `      domContentLoadedFired: runtimeStats.domContentLoadedFired,`,
    `      hydrationComplete,`,
    `      hydrationStatus,`,
    `      lifecycleState: runtimeStats.lifecycleState,`,
    `      documentOrigin: documentOriginLabel,`,
    `      scriptsCount: typeof document !== "undefined" ? document.querySelectorAll("script").length : 0,`,
    `      errorsBeforeReady: runtimeStats.errorsBeforeReady,`,
    `      disposedContextErrors: runtimeStats.disposedContextErrors,`,
    `      apiAvailability: { ...apiAvailability },`,
    `      details: extraDetails ? redactText(extraDetails, 200) : undefined`,
    `    };`,
    `  }`,
    `  function reportDiagnostic(level, message, feature, details, extra) {`,
    `    if (runtimeStats.lifecycleState === "disposed") return;`,
    `    const cleanMsg = redactText(message, 380);`,
    `    const cleanSrc = extra && extra.sourceFile ? redactText(extra.sourceFile, 200) : "";`,
    `    const lineNum = extra && extra.lineNumber ? Number(extra.lineNumber) : 0;`,
    `    const colNum = extra && extra.columnNumber ? Number(extra.columnNumber) : 0;`,
    `    const errTypeStr = extra && extra.errorType ? String(extra.errorType) : "";`,
    `    if (/ScopeDisposedError|Minified Octane error #151|scope.*disposed|context destroyed/i.test(cleanMsg + " " + errTypeStr)) {`,
    `      runtimeStats.disposedContextErrors += 1;`,
    `    }`,
    `    const dedupeKey = [feature || "", errTypeStr, cleanMsg.toLowerCase(), cleanSrc.toLowerCase(), lineNum, colNum].join("|");`,
    `    if (seenDiagnosticKeys.has(dedupeKey)) return;`,
    `    if (seenDiagnosticKeys.size < 120) seenDiagnosticKeys.add(dedupeKey);`,
    `    if (level === "error" && !runtimeStats.readyEmitted) runtimeStats.errorsBeforeReady += 1;`,
    `    const entry = {`,
    `      level,`,
    `      message: cleanMsg,`,
    `      feature,`,
    `      details: details ? redactText(details, 300) : undefined,`,
    `      errorType: extra && extra.errorType ? extra.errorType : undefined,`,
    `      sourceOrigin: extra && extra.sourceOrigin ? extra.sourceOrigin : undefined,`,
    `      sourceFile: cleanSrc || undefined,`,
    `      lineNumber: lineNum || undefined,`,
    `      columnNumber: colNum || undefined,`,
    `      failedResource: extra && extra.failedResource ? redactText(extra.failedResource, 220) : undefined,`,
    `      failedRequest: extra && extra.failedRequest ? extra.failedRequest : undefined,`,
    `      unavailableApis: unavailableApis.slice(),`,
    `      initState: extra && extra.initState ? extra.initState : snapshotInitState(),`,
    `      stack: extra && extra.stack ? redactText(extra.stack, 900) : undefined,`,
    `      time: Date.now() - startTime`,
    `    };`,
    `    if (diagnosticsBuffer.length < 40) diagnosticsBuffer.push(entry);`,
    `    sendToParent("INFDEV_WEB_DIAGNOSTICS", entry, false);`,
    `  }`,
    `  // Capture-phase watchdog: catches JS runtime errors AND ES module/stylesheet/asset load errors honestly without hiding site errors`,
    `  window.addEventListener("error", (e) => {`,
    `    if (runtimeStats.lifecycleState === "disposed") return;`,
    `    if (e && e.target && e.target !== window && e.target instanceof Element) {`,
    `      const tag = e.target.tagName;`,
    `      const resUrl = e.target.getAttribute("src") || e.target.getAttribute("href") || "";`,
    `      const isModule = tag === "SCRIPT" && String(e.target.getAttribute("type") || "").toLowerCase() === "module";`,
    `      if (tag === "SCRIPT" || tag === "LINK" || tag === "IMG") {`,
    `        reportDiagnostic(`,
    `          isModule ? "error" : "warn",`,
    `          (isModule ? "Fallo al cargar módulo ES: " : "Recurso bloqueado o inaccesible (" + tag + "): ") + redactText(resUrl, 140),`,
    `          isModule ? "es_module" : "resource_cors",`,
    `          undefined,`,
    `          { errorType: isModule ? "ESModuleLoadError" : "ResourceLoadError", sourceOrigin: "external", sourceFile: resUrl, failedResource: resUrl }`,
    `        );`,
    `      }`,
    `      return;`,
    `    }`,
    `    const errObj = e && e.error ? e.error : null;`,
    `    const errName = errObj && errObj.name ? String(errObj.name) : "Error";`,
    `    const msg = (e && e.message) || "Error en tiempo de ejecución JavaScript";`,
    `    const file = e && e.filename ? (" (" + e.filename.split("/").pop() + ":" + (e.lineno || 0) + ")") : "";`,
    `    const isScopeDisposed = /ScopeDisposedError|Minified Octane error #151|scope.*disposed/i.test(msg + " " + errName);`,
    `    reportDiagnostic("error", msg + file, isScopeDisposed ? "lifecycle_disposed" : "runtime_error", errObj ? String(errObj.stack || errObj) : undefined, {`,
    `      errorType: isScopeDisposed ? "ScopeDisposedError" : errName,`,
    `      sourceFile: e && e.filename ? e.filename : "",`,
    `      lineNumber: e && e.lineno ? e.lineno : 0,`,
    `      columnNumber: e && e.colno ? e.colno : 0,`,
    `      stack: errObj && errObj.stack ? String(errObj.stack) : undefined`,
    `    });`,
    `  }, true);`,
    `  window.addEventListener("unhandledrejection", (e) => {`,
    `    if (runtimeStats.lifecycleState === "disposed") return;`,
    `    const r = e && e.reason ? e.reason : null;`,
    `    const reasonMsg = r ? (r.message || String(r)) : "Promesa rechazada no controlada";`,
    `    const isScopeDisposed = /ScopeDisposedError|Minified Octane error #151|scope.*disposed/i.test(reasonMsg + " " + ((r && r.name) || ""));`,
    `    reportDiagnostic(isScopeDisposed ? "error" : "warn", (isScopeDisposed ? "" : "Promesa no controlada: ") + reasonMsg, isScopeDisposed ? "lifecycle_disposed" : "async_error", r && r.stack ? String(r.stack) : undefined, {`,
    `      errorType: isScopeDisposed ? "ScopeDisposedError" : ((r && r.name) || "UnhandledRejection"),`,
    `      stack: r && r.stack ? String(r.stack) : undefined`,
    `    });`,
    `  });`,
    `  // Passive read-only Fetch & XHR telemetry (never fakes APIs, alters headers, or spoofs origin)`,
    `  try {`,
    `    if (typeof window.fetch === "function") {`,
    `      const nativeFetch = window.fetch;`,
    `      window.fetch = function(input, init) {`,
    `        const reqUrl = typeof input === "string" ? input : (input && input.url ? input.url : "");`,
    `        const reqMethod = (init && init.method) || (input && input.method) || "GET";`,
    `        return nativeFetch.apply(this, arguments).then((res) => {`,
    `          if (runtimeStats.lifecycleState !== "disposed" && res && res.status >= 400) {`,
    `            const cleanUrl = redactText(reqUrl, 200);`,
    `            reportDiagnostic(`,
    `              res.status >= 500 ? "error" : "warn",`,
    `              "Solicitud HTTP " + res.status + " fallida: " + cleanUrl,`,
    `              "network_request",`,
    `              undefined,`,
    `              { errorType: "HTTP " + res.status, sourceOrigin: "external", sourceFile: cleanUrl, failedRequest: { method: String(reqMethod).toUpperCase(), url: cleanUrl, status: res.status, reason: res.statusText || "HTTP error" } }`,
    `            );`,
    `          }`,
    `          return res;`,
    `        }, (err) => {`,
    `          if (runtimeStats.lifecycleState !== "disposed") {`,
    `            const cleanUrl = redactText(reqUrl, 200);`,
    `            const reason = err && err.message ? err.message : String(err);`,
    `            reportDiagnostic(`,
    `              "warn",`,
    `              "Error de red en fetch: " + cleanUrl + " (" + redactText(reason, 120) + ")",`,
    `              "network_request",`,
    `              undefined,`,
    `              { errorType: "FetchNetworkError", sourceOrigin: isNullOrigin ? "sandbox" : "external", sourceFile: cleanUrl, failedRequest: { method: String(reqMethod).toUpperCase(), url: cleanUrl, reason: redactText(reason, 140) } }`,
    `            );`,
    `          }`,
    `          throw err;`,
    `        });`,
    `      };`,
    `    }`,
    `  } catch (_) {}`,
    `  try {`,
    `    if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {`,
    `      const origOpen = XMLHttpRequest.prototype.open;`,
    `      const origSend = XMLHttpRequest.prototype.send;`,
    `      XMLHttpRequest.prototype.open = function(method, url) {`,
    `        this.__infdevReqMeta = { method: String(method || "GET").toUpperCase(), url: redactText(url, 200) };`,
    `        return origOpen.apply(this, arguments);`,
    `      };`,
    `      XMLHttpRequest.prototype.send = function() {`,
    `        try {`,
    `          this.addEventListener("loadend", function() {`,
    `            if (runtimeStats.lifecycleState === "disposed") return;`,
    `            const meta = this.__infdevReqMeta;`,
    `            if (!meta) return;`,
    `            if (this.status === 0 || this.status >= 400) {`,
    `              reportDiagnostic(`,
    `                this.status >= 500 ? "error" : "warn",`,
    `                "Solicitud XHR " + (this.status ? "HTTP " + this.status : "bloqueada/red") + ": " + meta.url,`,
    `                "network_request",`,
    `                undefined,`,
    `                { errorType: this.status ? "HTTP " + this.status : "XHRNetworkError", sourceOrigin: this.status === 0 && isNullOrigin ? "sandbox" : "external", sourceFile: meta.url, failedRequest: { method: meta.method, url: meta.url, status: this.status || undefined, reason: this.status === 0 ? "CORS / origen null / red" : "HTTP error" } }`,
    `              );`,
    `            }`,
    `          });`,
    `        } catch (_) {}`,
    `        return origSend.apply(this, arguments);`,
    `      };`,
    `    }`,
    `  } catch (_) {}`,
    `  // Strict origin integrity: NEVER fake localStorage, sessionStorage, document.cookie, navigator.serviceWorker, IndexedDB or History API inside about:srcdoc`,
    `  if (isNullOrigin) {`,
    `    reportDiagnostic("info", "Sandbox aislado (about:srcdoc): APIs de origen real no simuladas (" + unavailableApis.join(", ") + ")", "sandbox_origin_guard", undefined, { sourceOrigin: "sandbox" });`,
    `  }`,
    `  // Non-blocking dialog notifications`,
    `  window.alert = function(msg) { reportDiagnostic("info", "Alerta: " + String(msg).slice(0, 120), "alert", undefined, { sourceOrigin: "external" }); };`,
    `  window.confirm = function(msg) { reportDiagnostic("info", "Confirmación: " + String(msg).slice(0, 120), "confirm", undefined, { sourceOrigin: "external" }); return true; };`,
    `  window.prompt = function(_msg, def) { return def || ""; };`,
    `  // Bubble-phase fallback ONLY when page JS did not handle the event (preserves React/Vue/ChatGPT native handlers)`,
    `  document.addEventListener("submit", (e) => {`,
    `    if (runtimeStats.lifecycleState === "disposed" || !e || e.defaultPrevented) return;`,
    `    const form = e.target;`,
    `    if (!form || form.tagName !== "FORM") return;`,
    `    e.preventDefault();`,
    `    const method = (form.method || "GET").toUpperCase();`,
    `    const action = form.getAttribute("action") || document.baseURI || window.location.href;`,
    `    try {`,
    `      const formData = new FormData(form);`,
    `      const params = new URLSearchParams();`,
    `      for (const [k, v] of formData.entries()) {`,
    `        if (typeof v === "string") params.append(k, v);`,
    `      }`,
    `      const resolved = new URL(action, document.baseURI);`,
    `      if (method === "GET") {`,
    `        for (const [k, v] of params.entries()) resolved.searchParams.set(k, v);`,
    `        sendToParent("INFDEV_WEB_NAVIGATE", { url: resolved.toString() }, false);`,
    `      } else {`,
    `        sendToParent("INFDEV_WEB_NAVIGATE", { url: resolved.toString(), method: "POST", postData: params.toString() }, false);`,
    `      }`,
    `    } catch (err) {`,
    `      reportDiagnostic("warn", "Error al procesar formulario: " + (err && err.message ? err.message : String(err)), "form_submit", undefined, { sourceOrigin: "infdev" });`,
    `    }`,
    `  }, false);`,
    `  // HTML Invoker Commands polyfill (command="show-modal"/"show-popover" commandfor="...")`,
    `  document.addEventListener("click", (e) => {`,
    `    if (runtimeStats.lifecycleState === "disposed" || !e || e.defaultPrevented) return;`,
    `    const target = e.target;`,
    `    if (!(target instanceof Element)) return;`,
    `    const btn = target.closest("button[command][commandfor]");`,
    `    if (btn && !btn.disabled && !("commandForElement" in btn)) {`,
    `      const cmd = (btn.getAttribute("command") || "").toLowerCase();`,
    `      const targetId = btn.getAttribute("commandfor") || "";`,
    `      const dlg = targetId ? document.getElementById(targetId) : null;`,
    `      if (dlg) {`,
    `        if (cmd === "show-modal" && typeof dlg.showModal === "function" && !dlg.open) {`,
    `          try { dlg.showModal(); } catch (_) {}`,
    `        } else if (cmd === "close" && typeof dlg.close === "function" && dlg.open) {`,
    `          try { dlg.close(); } catch (_) {}`,
    `        } else if (cmd === "show-popover" && typeof dlg.showPopover === "function") {`,
    `          try { dlg.showPopover(); } catch (_) {}`,
    `        } else if (cmd === "hide-popover" && typeof dlg.hidePopover === "function") {`,
    `          try { dlg.hidePopover(); } catch (_) {}`,
    `        } else if (cmd === "toggle-popover" && typeof dlg.togglePopover === "function") {`,
    `          try { dlg.togglePopover(); } catch (_) {}`,
    `        }`,
    `      }`,
    `    }`,
    `    const link = target.closest("a[href]");`,
    `    if (link && !link.hasAttribute("download")) {`,
    `      const href = link.getAttribute("href") || "";`,
    `      const targetAttr = (link.getAttribute("target") || "").toLowerCase();`,
    `      if (href && !href.startsWith("#") && !href.startsWith("javascript:") && targetAttr !== "_blank") {`,
    `        e.preventDefault();`,
    `        try {`,
    `          const resolved = new URL(href, document.baseURI).toString();`,
    `          sendToParent("INFDEV_WEB_NAVIGATE", { url: resolved }, false);`,
    `        } catch (_) {}`,
    `      }`,
    `    }`,
    `  }, false);`,
    `  function cleanupMemory() {`,
    `    if (runtimeStats.lifecycleState === "disposed") return;`,
    `    if (runtimeStats.readyCheckTimer) {`,
    `      clearTimeout(runtimeStats.readyCheckTimer);`,
    `      runtimeStats.readyCheckTimer = null;`,
    `    }`,
    `    runtimeStats.lifecycleState = "disposed";`,
    `    sendToParent("INFDEV_WEB_LIFECYCLE", { lifecycleState: "disposed", initState: snapshotInitState("Documento desmontado") }, true);`,
    `  }`,
    `  window.addEventListener("pagehide", cleanupMemory);`,
    `  window.addEventListener("unload", cleanupMemory);`,
    `  function notifyReady() {`,
    `    if (runtimeStats.lifecycleState === "disposed") return;`,
    `    runtimeStats.domContentLoadedFired = true;`,
    `    runtimeStats.readyEmitted = true;`,
    `    runtimeStats.lifecycleState = "ready";`,
    `    sendToParent("INFDEV_WEB_RUNTIME_READY", {`,
    `      status: "active",`,
    `      esVersion: "ES2020+",`,
    `      scriptsCount: document.querySelectorAll("script").length,`,
    `      formsCount: document.querySelectorAll("form").length,`,
    `      title: document.title || "",`,
    `      unavailableApis: unavailableApis.slice(),`,
    `      initState: snapshotInitState()`,
    `    }, false);`,
    `    runtimeStats.readyCheckTimer = setTimeout(() => {`,
    `      runtimeStats.readyCheckTimer = null;`,
    `      if (runtimeStats.lifecycleState === "disposed") return;`,
    `      const octaneIncomplete = Boolean(document.querySelector("[data-mobile-composer], input[name='conversationState']")) && document.documentElement.dataset.octaneHomeBehaviorReady !== "1";`,
    `      if (runtimeStats.errorsBeforeReady > 0 || runtimeStats.disposedContextErrors > 0 || octaneIncomplete) {`,
    `        const reason = octaneIncomplete ? "Inicialización incompleta: octaneHomeBehaviorReady no completó en sandbox." : "Inicialización incompleta: se produjeron " + runtimeStats.errorsBeforeReady + " error(es) durante el arranque.";`,
    `        reportDiagnostic("warn", reason, "init_incomplete", undefined, {`,
    `          sourceOrigin: isNullOrigin ? "sandbox" : "external",`,
    `          initState: snapshotInitState(reason)`,
    `        });`,
    `      }`,
    `    }, 2800);`,
    `  }`,
    `  if (document.readyState === "loading") {`,
    `    document.addEventListener("DOMContentLoaded", notifyReady);`,
    `  } else {`,
    `    notifyReady();`,
    `  }`,
    `})();`,
    `</script>`,
  ].join("\n");
}

export function sanitizeHtmlForWebViewer(rawHtml: string, baseUrl: string): string {
  const input = String(rawHtml || "");
  const hasOwnStyles = /<style\b|<link\b[^>]*rel\s*=\s*["']?stylesheet/i.test(input);
  const safeBase = escapeHtmlAttr(baseUrl);

  const headInjection = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`,
    `<meta name="referrer" content="no-referrer">`,
    `<meta http-equiv="Content-Security-Policy" content="${VIEWER_CSP}">`,
    `<base href="${safeBase}">`,
    `<style>`,
    `html { width: 100%; min-height: 100%; -webkit-text-size-adjust: 100%; }`,
    hasOwnStyles
      ? `body { margin: 0; box-sizing: border-box; }`
      : `body { width: 100%; min-height: 100%; margin: 0; box-sizing: border-box; background-color: #ffffff; color: #111827; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.55; max-width: 100%; overflow-x: hidden; overflow-y: auto; overflow-wrap: break-word; padding: 14px 18px; }`,
    ...(hasOwnStyles ? [] : [
      `img, video, svg { max-width: 100%; height: auto; }`,
      `pre, code, table { max-width: 100%; overflow-x: auto; }`,
    ]),
    `button, [role="button"] { cursor: pointer; touch-action: manipulation; }`,
    `</style>`,
    buildRuntimeEngineScript(),
  ].join("\n");

  const out: string[] = [];
  let headInjected = false;
  let i = 0;
  const len = input.length;

  while (i < len) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      out.push(input.slice(i));
      break;
    }
    if (lt > i) {
      out.push(input.slice(i, lt));
    }

    if (input.startsWith("<!--", lt)) {
      const commentEnd = input.indexOf("-->", lt + 4);
      if (commentEnd === -1) {
        out.push(input.slice(lt));
        break;
      }
      out.push(input.slice(lt, commentEnd + 3));
      i = commentEnd + 3;
      continue;
    }

    if (input.startsWith("<!", lt) || input.startsWith("<?", lt)) {
      const declEnd = input.indexOf(">", lt + 2);
      if (declEnd === -1) {
        out.push(input.slice(lt));
        break;
      }
      out.push(input.slice(lt, declEnd + 1));
      i = declEnd + 1;
      continue;
    }

    const tagMatch = input.slice(lt).match(/^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>])/);
    if (!tagMatch) {
      out.push("<");
      i = lt + 1;
      continue;
    }

    const isClosing = Boolean(tagMatch[1]);
    const tagName = tagMatch[2].toLowerCase();
    const tagEnd = findHtmlTagEnd(input, lt + tagMatch[0].length);
    if (tagEnd === -1) {
      out.push(input.slice(lt));
      break;
    }

    let attrsRaw = input.slice(lt + tagMatch[0].length, tagEnd);
    const selfClosing = !isClosing && /\/\s*$/.test(attrsRaw);
    if (selfClosing) {
      attrsRaw = attrsRaw.replace(/\/\s*$/, "");
    }

    // 1. Raw-text tags (<script>, <style>, <textarea>, <title>): isolate & preserve script bodies 100% verbatim
    if (!isClosing && RAW_TEXT_TAGS.has(tagName)) {
      let body = "";
      let closeTag = "";
      let nextPos = tagEnd + 1;

      if (!selfClosing) {
        const closeRe = new RegExp(`</${tagName}\\b[^>]*>`, "i");
        const rest = input.slice(tagEnd + 1);
        const closeMatch = closeRe.exec(rest);
        if (closeMatch) {
          body = rest.slice(0, closeMatch.index);
          closeTag = closeMatch[0];
          nextPos = tagEnd + 1 + closeMatch.index + closeMatch[0].length;
        } else {
          body = rest;
          closeTag = `</${tagName}>`;
          nextPos = len;
        }
      } else if (tagName === "script") {
        closeTag = "</script>";
      }

      const parsedAttrs = parseHtmlAttributes(attrsRaw);
      const { dropTag, serializedAttrs } = sanitizeOpeningTagAttributes(tagName, parsedAttrs, baseUrl);
      if (!dropTag) {
        if (tagName === "script") {
          // NEVER modify JS/JSON/importmap body!
          out.push(`<script${serializedAttrs}>${body}${closeTag || "</script>"}`);
        } else if (tagName === "style") {
          out.push(`<style${serializedAttrs}>${sanitizeCssText(body)}${closeTag}`);
        } else {
          out.push(`<${tagName}${serializedAttrs}>${body}${closeTag}`);
        }
      }
      i = nextPos;
      continue;
    }

    // 2. Strip dangerous active container tags (<iframe>, <object>, <noscript>, etc.) outside <script>/<style>
    if (!isClosing && STRIPPED_CONTAINER_TAGS.has(tagName)) {
      if (selfClosing) {
        i = tagEnd + 1;
        continue;
      }
      let depth = 1;
      let scan = tagEnd + 1;
      const openOrCloseRe = new RegExp(`<(/?)(${tagName})\\b[^>]*>`, "gi");
      openOrCloseRe.lastIndex = scan;
      let m: RegExpExecArray | null;
      while ((m = openOrCloseRe.exec(input)) !== null) {
        if (m[1]) {
          depth--;
          if (depth === 0) {
            scan = m.index + m[0].length;
            break;
          }
        } else if (!/\/\s*>$/.test(m[0])) {
          depth++;
        }
      }
      i = depth === 0 ? scan : len;
      continue;
    }

    if (STRIPPED_CONTAINER_TAGS.has(tagName) || STRIPPED_VOID_TAGS.has(tagName)) {
      i = tagEnd + 1;
      continue;
    }

    if (isClosing) {
      out.push(`</${tagMatch[2]}>`);
      i = tagEnd + 1;
      continue;
    }

    // 3. Regular HTML opening tag: sanitize attributes cleanly per attribute
    const parsedAttrs = parseHtmlAttributes(attrsRaw);
    const { dropTag, serializedAttrs } = sanitizeOpeningTagAttributes(tagName, parsedAttrs, baseUrl);
    if (!dropTag) {
      const rebuiltTag = `<${tagMatch[2]}${serializedAttrs}${selfClosing ? " /" : ""}>`;
      out.push(rebuiltTag);
      if (!headInjected && tagName === "head") {
        out.push(`\n${headInjection}`);
        headInjected = true;
      }
    }
    i = tagEnd + 1;
  }

  let result = out.join("");
  if (!headInjected) {
    if (/<html\b[^>]*>/i.test(result)) {
      result = result.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${headInjection}</head>`);
    } else {
      result = `<!DOCTYPE html><html><head>${headInjection}</head><body>${result}</body></html>`;
    }
  }
  return result;
}

export function buildPlainTextViewerHtml(text: string, title: string, baseUrl: string): string {
  const safeBase = escapeHtmlAttr(baseUrl);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="${VIEWER_CSP}">
<base href="${safeBase}">
<style>
  html, body { background: #0f172a; color: #e2e8f0; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; margin: 0; padding: 16px; }
  h1 { font-size: 14px; color: #38bdf8; margin: 0 0 12px 0; }
  pre { white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.5; margin: 0; }
</style>
</head>
<body>
  <h1>${escapeHtmlText(title || baseUrl)}</h1>
  <pre>${escapeHtmlText(text)}</pre>
</body>
</html>`;
}

export async function fetchAndSanitizeWebPage(rawUrl: string): Promise<WebViewerResult> {
  const normalized = normalizeWebViewerUrl(rawUrl);
  if (!normalized.ok || "error" in normalized) {
    return {
      ok: false,
      statusCode: 400,
      error: "error" in normalized ? normalized.error : "URL no válida.",
    };
  }

  let fetched: Awaited<ReturnType<typeof fetchViewerDocumentSafely>> | null = null;

  for (let i = 0; i < FETCH_PROFILES.length; i++) {
    const attempt = await fetchViewerDocumentSafely({
      url: normalized.url,
      headers: FETCH_PROFILES[i].headers,
      timeoutMs: 9_000,
      maxBytes: MAX_VIEWER_HTML_BYTES,
    });
    fetched = attempt;

    if (!attempt.ok) {
      const msg = attempt.error || "";
      const isSecurityBlock = /blocked|malformed|unsupported|credentials|allowlist/i.test(msg);
      if (isSecurityBlock) {
        return { ok: false, statusCode: 403, error: msg };
      }
      continue;
    }

    const status = attempt.status ?? 200;
    const isBlockedOrChallenge =
      status === 403 || status === 429 || isBotChallengePage(attempt.bodyText || "", status);
    if (!isBlockedOrChallenge && status < 500) {
      break;
    }
  }

  if (!fetched || !fetched.ok) {
    return {
      ok: false,
      statusCode: 502,
      finalUrl: normalized.url,
      error: formatOutboundErrorInSpanish(fetched?.error || ""),
    };
  }

  const finalUrl = fetched.finalUrl || normalized.url;
  const contentType = String(fetched.contentType || "text/html").toLowerCase();
  const status = fetched.status ?? 200;
  const bodyText = fetched.bodyText || "";

  if (isBotChallengePage(bodyText, status) || status === 401 || status === 403 || status === 429) {
    return {
      ok: false,
      statusCode: 422,
      finalUrl,
      blockedBySiteProtection: true,
      error:
        "Este sitio web protege su acceso contra vistas previas automáticas (HTTP " +
        status +
        "). Pulsa «Abrir en pestaña nueva» para verlo directamente.",
    };
  }

  if (status >= 400 && !bodyText.trim()) {
    return {
      ok: false,
      statusCode: 502,
      finalUrl,
      error: `El sitio web devolvió un error HTTP ${status}.`,
    };
  }

  const looksLikeHtml =
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml") ||
    /^\s*<(?:!doctype|html|head|body|div|main|article|h1)\b/i.test(bodyText);

  if (looksLikeHtml) {
    const summary = normalizeHtmlDocument(bodyText, finalUrl, 4000);
    const seenUrls = new Set<string>();
    const safeLinks: WebViewerLink[] = [];
    for (const link of summary.links) {
      try {
        const u = new URL(link.url);
        if (u.protocol !== "http:" && u.protocol !== "https:") continue;
        const cleanUrl = u.toString();
        if (seenUrls.has(cleanUrl)) continue;
        seenUrls.add(cleanUrl);
        safeLinks.push({ text: link.text, url: cleanUrl });
      } catch {}
    }

    const scriptCount = (bodyText.match(/<script\b/gi) || []).length;
    const moduleScriptCount = (bodyText.match(/<script\b[^>]*type\s*=\s*["']?module/gi) || []).length;
    const spaShellDetected = (summary.totalExtractedChars < 80 && scriptCount >= 2) || moduleScriptCount > 0;
    const headTailSample = `${bodyText.slice(0, 260_000)}\n${bodyText.length > 260_000 ? bodyText.slice(-220_000) : ""}`;
    let parsedHost = "";
    try {
      parsedHost = new URL(finalUrl).hostname.toLowerCase();
    } catch {}
    const isKnownOriginBoundHost =
      parsedHost === "chatgpt.com" ||
      parsedHost.endsWith(".chatgpt.com") ||
      parsedHost === "chat.openai.com" ||
      parsedHost === "auth.openai.com";
    const hasOriginDependentAppSignals =
      isKnownOriginBoundHost ||
      /input[^>]*name\s*=\s*["']conversationState["']|id\s*=\s*["'](?:__NEXT_DATA__|client-bootstrap)["']|octane-|serviceWorker\.register|\/backend-anon\/|data-build=|window\.indexedDB/i.test(
        headTailSample
      );
    const requiresRealOrigin = spaShellDetected || hasOriginDependentAppSignals;
    const framingProbe = await probeFrameabilityHeaders(finalUrl);
    const favicons = extractFaviconCandidatesFromHtml(bodyText, finalUrl);
    const skipSrcdocFallback = requiresRealOrigin && !framingProbe.frameAllowed;

    return {
      ok: true,
      finalUrl,
      status,
      title: summary.title || new URL(finalUrl).hostname,
      description: summary.description || "",
      contentType,
      // Do NOT build or cache a heavy about:srcdoc bundle when an origin-bound SPA blocks framing (saves RAM & prevents broken hybrid execution)
      html: skipSrcdocFallback ? "" : sanitizeHtmlForWebViewer(bodyText, finalUrl),
      links: safeLinks,
      favicons,
      truncated: Boolean(fetched.truncated),
      spaShellDetected,
      requiresRealOrigin,
      requiresRealOriginReason: skipSrcdocFallback
        ? `La aplicación SPA requiere su origen real (${new URL(finalUrl).origin}) y APIs no disponibles en sandbox about:srcdoc (cookies, IndexedDB, CacheStorage, ServiceWorker y History API), además de bloquear iframe (${framingProbe.reason || "frame-ancestors/XFO"}).`
        : undefined,
      frameAllowed: framingProbe.frameAllowed,
      frameBlockReason: framingProbe.reason,
    };
  }

  if (
    contentType.startsWith("text/") ||
    contentType.includes("application/json") ||
    contentType.includes("application/xml") ||
    contentType.includes("+xml")
  ) {
    let title = finalUrl;
    try {
      title = new URL(finalUrl).hostname;
    } catch {}
    return {
      ok: true,
      finalUrl,
      status,
      title,
      description: "",
      contentType,
      html: buildPlainTextViewerHtml(bodyText, title, finalUrl),
      links: [],
      truncated: Boolean(fetched.truncated),
    };
  }

  return {
    ok: false,
    statusCode: 415,
    finalUrl,
    error: `El destino devolvió contenido "${contentType.split(";")[0]}" que no puede mostrarse en el visor. Ábrelo en una pestaña nueva.`,
  };
}

function detectImageFormatByMagicBytes(buf: Buffer): FaviconFormat {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (buf.length >= 6) {
    const hdr6 = buf.subarray(0, 6).toString("ascii");
    if (hdr6 === "GIF87a" || hdr6 === "GIF89a") return "gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (brand === "avif" || brand === "avis") return "avif";
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) {
    return "ico";
  }
  const headText = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").trimStart().toLowerCase();
  if (headText.includes("<svg")) {
    return "svg";
  }
  return "unknown";
}

function sanitizeSvgFaviconText(rawSvg: string): string {
  return rawSvg
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:javascript|vbscript|data:text\/html)\s*:/gi, "blocked:");
}

export async function fetchAndValidateFavicon(rawUrl: string): Promise<
  | { ok: true; dataUrl: string; mimeType: string; format: FaviconFormat; byteLength: number }
  | { ok: false; statusCode: number; error: string }
> {
  const normalized = normalizeWebViewerUrl(rawUrl);
  if (!normalized.ok || "error" in normalized) {
    return {
      ok: false,
      statusCode: 400,
      error: "error" in normalized ? normalized.error : "URL de favicon no válida.",
    };
  }

  const MAX_FAVICON_BYTES = 192 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), 4500);
  let currentUrl = normalized.url;

  try {
    for (let hop = 0; hop <= MAX_VIEWER_REDIRECTS; hop++) {
      const check = await validateOutboundUrl(currentUrl);
      if (!check.ok || "error" in check) {
        return {
          ok: false,
          statusCode: 403,
          error: "error" in check ? check.error : "Destino bloqueado.",
        };
      }

      const res = await fetch(check.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": FETCH_PROFILES[0].headers["User-Agent"],
          Accept: "image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/jpeg,image/gif,*/*;q=0.5",
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === MAX_VIEWER_REDIRECTS) {
          return { ok: false, statusCode: 404, error: "Redirección de favicon no disponible." };
        }
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }

      if (!res.ok || !res.body) {
        return { ok: false, statusCode: 404, error: `HTTP ${res.status}` };
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          if (total + value.byteLength > MAX_FAVICON_BYTES) {
            await reader.cancel().catch(() => {});
            return { ok: false, statusCode: 413, error: "Favicon demasiado grande." };
          }
          chunks.push(value);
          total += value.byteLength;
        }
      } finally {
        reader.releaseLock();
      }

      if (total === 0) {
        return { ok: false, statusCode: 404, error: "Favicon vacío." };
      }

      let buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const headerContentType = String(res.headers.get("content-type") || "").toLowerCase().split(";")[0].trim();
      const byHeaderOrExt = detectFaviconFormatAndMime(check.url.toString(), headerContentType);
      const byMagic = detectImageFormatByMagicBytes(buf);
      const resolvedFormat: FaviconFormat = byMagic !== "unknown" ? byMagic : byHeaderOrExt.format;

      if (resolvedFormat === "unknown") {
        return { ok: false, statusCode: 415, error: "Formato de favicon no soportado." };
      }

      if (resolvedFormat === "svg") {
        const cleanSvg = sanitizeSvgFaviconText(buf.toString("utf8"));
        buf = Buffer.from(cleanSvg, "utf8");
      }

      const mimeType = SUPPORTED_FAVICON_MIME_MAP[resolvedFormat];
      return {
        ok: true,
        dataUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
        mimeType,
        format: resolvedFormat,
        byteLength: buf.byteLength,
      };
    }

    return { ok: false, statusCode: 404, error: "Demasiadas redirecciones." };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : "Error cargando favicon.",
    };
  } finally {
    clearTimeout(timer);
  }
}
