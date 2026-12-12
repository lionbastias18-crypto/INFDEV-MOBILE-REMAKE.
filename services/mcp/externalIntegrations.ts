import dns from "dns/promises";
import net from "net";
import { mcpAudit } from "./auditAndConfirm";
import { ToolHandlerResult } from "./types";

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const DEFAULT_HTTP_TIMEOUT_MS = 8_000;
const MAX_HTTP_TIMEOUT_MS = 15_000;

export function getHttpAllowlist(): string[] {
  const raw = (process.env.MCP_HTTP_ALLOWLIST || "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function isHostAllowlisted(hostname: string, allowlist = getHttpAllowlist()): boolean {
  if (allowlist.length === 0) return true; // Public-web mode (still strictly SSRF-blocked)
  if (allowlist.includes("*")) return true;
  const host = hostname.toLowerCase();
  return allowlist.some((pattern) => {
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1); // ".example.com"
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === pattern;
  });
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice(7);
    if (net.isIPv4(tail)) {
      ip = tail;
    } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(tail)) {
      const [hi, lo] = tail.split(":").map((part) => parseInt(part, 16));
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      ip = v4;
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // Multicast & reserved 224.0.0.0/4+
    return false;
  }

  if (net.isIPv6(ip)) {
    const norm = ip.split("%")[0];
    if (norm === "::" || norm === "::1") return true;
    if (norm.startsWith("fc") || norm.startsWith("fd")) return true; // fc00::/7 ULA
    if (norm.startsWith("fe8") || norm.startsWith("fe9") || norm.startsWith("fea") || norm.startsWith("feb")) {
      return true; // fe80::/10 link-local
    }
    if (norm.startsWith("ff")) return true; // ff00::/8 multicast
    if (norm.startsWith("2001:db8")) return true; // documentation
    return false;
  }

  return true;
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: { requireExplicitAllowlist?: boolean } = {}
): Promise<{ ok: true; url: URL; resolvedIps: string[] } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, error: "Malformed URL" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: `Unsupported URL scheme "${parsed.protocol}". Only http and https are allowed.` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URL credentials (user:pass@) are forbidden." };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return { ok: false, error: `Blocked internal/local hostname "${hostname}"` };
  }

  const allowlist = getHttpAllowlist();
  if (options.requireExplicitAllowlist && allowlist.length === 0) {
    return {
      ok: false,
      error: "Mutating HTTP requests require MCP_HTTP_ALLOWLIST to explicitly include the target host.",
    };
  }
  if (!isHostAllowlisted(hostname, allowlist)) {
    return {
      ok: false,
      error: `Host "${hostname}" is not permitted by MCP_HTTP_ALLOWLIST.`,
    };
  }

  // Direct IP literal check
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: `Blocked private or reserved IP address "${hostname}"` };
    }
    return { ok: true, url: parsed, resolvedIps: [hostname] };
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return { ok: false, error: `DNS lookup returned no addresses for "${hostname}"` };
    }
    const resolvedIps: string[] = [];
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          error: `Blocked DNS resolution to private/reserved IP (${rec.address}) for "${hostname}"`,
        };
      }
      resolvedIps.push(rec.address);
    }
    return { ok: true, url: parsed, resolvedIps };
  } catch (err) {
    return {
      ok: false,
      error: `DNS lookup failed for "${hostname}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function readBoundedText(res: globalThis.Response, maxBytes = MAX_RESPONSE_BYTES): Promise<{ text: string; truncated: boolean; byteLength: number }> {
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

export async function safeOutboundFetch(options: {
  url: string;
  method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  sessionId?: string;
  subject?: string;
}): Promise<{
  ok: boolean;
  status?: number;
  finalUrl?: string;
  contentType?: string;
  headers?: Record<string, string>;
  bodyText?: string;
  byteLength?: number;
  truncated?: boolean;
  error?: string;
}> {
  const method = (options.method || "GET").toUpperCase() as NonNullable<typeof options.method>;
  const isMutating = method !== "GET" && method !== "HEAD";
  const timeoutMs = Math.max(1000, Math.min(MAX_HTTP_TIMEOUT_MS, options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS));

  let currentUrl = options.url;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  const onParentAbort = () => controller.abort(options.signal?.reason || "cancelled");
  options.signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const urlCheck = await validateOutboundUrl(currentUrl, {
        requireExplicitAllowlist: isMutating,
      });
      if (!urlCheck.ok || "error" in urlCheck) {
        const reason = "error" in urlCheck ? urlCheck.error : "URL validation failed";
        if (options.sessionId) {
          mcpAudit.recordAudit({
            sessionId: options.sessionId,
            subject: options.subject || "unknown",
            authMethod: "session",
            eventType: "external_request",
            target: currentUrl.slice(0, 120),
            ok: false,
            detail: reason,
          });
        }
        return { ok: false, error: reason };
      }

      const safeHeaders = new Headers();
      safeHeaders.set("User-Agent", "INFDEV-MCP/3.0 (+https://modelcontextprotocol.io)");
      safeHeaders.set("Accept", "application/json, text/plain, text/html, application/xml;q=0.9, */*;q=0.8");
      if (options.headers) {
        const forbiddenHeaderNames = new Set(["host", "cookie", "authorization", "proxy-authorization", "x-forwarded-for"]);
        for (const [k, v] of Object.entries(options.headers)) {
          const lower = k.toLowerCase();
          if (forbiddenHeaderNames.has(lower)) continue;
          safeHeaders.set(k, String(v).slice(0, 512));
        }
      }

      const res = await fetch(urlCheck.url.toString(), {
        method,
        headers: safeHeaders,
        body: isMutating ? options.body : undefined,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) {
          return { ok: false, error: `Redirect HTTP ${res.status} without Location header` };
        }
        if (hop === MAX_REDIRECTS) {
          return { ok: false, error: `Exceeded maximum redirects (${MAX_REDIRECTS})` };
        }
        currentUrl = new URL(loc, urlCheck.url).toString();
        continue;
      }

      const bounded = method === "HEAD"
        ? { text: "", truncated: false, byteLength: 0 }
        : await readBoundedText(res, Math.min(MAX_RESPONSE_BYTES, options.maxBytes ?? MAX_RESPONSE_BYTES));

      const responseHeaders: Record<string, string> = {};
      for (const h of ["content-type", "cache-control", "etag", "last-modified", "content-length"]) {
        const val = res.headers.get(h);
        if (val) responseHeaders[h] = val;
      }

      if (options.sessionId) {
        mcpAudit.recordAudit({
          sessionId: options.sessionId,
          subject: options.subject || "unknown",
          authMethod: "session",
          eventType: "external_request",
          target: urlCheck.url.origin + urlCheck.url.pathname,
          ok: res.ok,
          detail: `${method} status=${res.status} bytes=${bounded.byteLength}`,
        });
      }

      return {
        ok: true,
        status: res.status,
        finalUrl: urlCheck.url.toString(),
        contentType: res.headers.get("content-type") || "application/octet-stream",
        headers: responseHeaders,
        bodyText: bounded.text,
        byteLength: bounded.byteLength,
        truncated: bounded.truncated,
      };
    }
    return { ok: false, error: "Too many redirects" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Outbound HTTP request failed: ${msg}` };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onParentAbort);
  }
}

export async function executeGoogleSearch(options: {
  query: string;
  num?: number;
  language?: string;
  country?: string;
  safeSearch?: "active" | "off";
  siteSearch?: string;
  signal?: AbortSignal;
  sessionId?: string;
  subject?: string;
}): Promise<ToolHandlerResult> {
  const query = options.query.trim();
  const num = Math.max(1, Math.min(10, Math.floor(options.num ?? 5)));
  const googleApiKey = process.env.GOOGLE_CSE_API_KEY?.trim() || "";
  const googleCx = process.env.GOOGLE_CSE_CX?.trim() || "";
  const serperApiKey = process.env.SERPER_API_KEY?.trim() || "";

  if ((!googleApiKey || !googleCx) && !serperApiKey) {
    return {
      ok: false,
      error:
        "No external Google Search provider is configured on the server. Configure GOOGLE_CSE_API_KEY + GOOGLE_CSE_CX (Google Custom Search JSON API) or SERPER_API_KEY in server environment variables. Note: AI Studio built-in Grounding does not transfer automatically to external MCP clients.",
      errorCode: "SEARCH_PROVIDER_NOT_CONFIGURED",
      errorDetails: {
        requiredEnvOptions: [
          ["GOOGLE_CSE_API_KEY", "GOOGLE_CSE_CX"],
          ["SERPER_API_KEY"],
        ],
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), 10_000);
  const onParentAbort = () => controller.abort(options.signal?.reason || "cancelled");
  options.signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    if (googleApiKey && googleCx) {
      const endpoint = new URL("https://www.googleapis.com/customsearch/v1");
      endpoint.searchParams.set("key", googleApiKey);
      endpoint.searchParams.set("cx", googleCx);
      endpoint.searchParams.set("q", query);
      endpoint.searchParams.set("num", String(num));
      if (options.language) endpoint.searchParams.set("lr", `lang_${options.language.toLowerCase()}`);
      if (options.country) endpoint.searchParams.set("gl", options.country.toLowerCase());
      if (options.safeSearch) endpoint.searchParams.set("safe", options.safeSearch);
      if (options.siteSearch) endpoint.searchParams.set("siteSearch", options.siteSearch);

      const res = await fetch(endpoint.toString(), {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "INFDEV-MCP/3.0" },
        signal: controller.signal,
      });
      const raw = await readBoundedText(res, 256 * 1024);
      const parsed = JSON.parse(raw.text || "{}") as Record<string, any>;

      if (!res.ok) {
        const apiMsg = parsed?.error?.message || `Google Custom Search returned HTTP ${res.status}`;
        return { ok: false, error: apiMsg, errorCode: "GOOGLE_CSE_ERROR" };
      }

      const items = Array.isArray(parsed.items)
        ? parsed.items.slice(0, num).map((item: any, idx: number) => ({
            rank: idx + 1,
            title: String(item?.title || ""),
            url: String(item?.link || ""),
            displayUrl: String(item?.displayLink || ""),
            snippet: String(item?.snippet || ""),
          }))
        : [];

      if (options.sessionId) {
        mcpAudit.recordAudit({
          sessionId: options.sessionId,
          subject: options.subject || "unknown",
          authMethod: "session",
          eventType: "external_request",
          target: "google_custom_search",
          ok: true,
          detail: `query="${query.slice(0, 60)}" results=${items.length}`,
        });
      }

      return {
        ok: true,
        summaryText: `Google Search returned ${items.length} result(s) for "${query}"`,
        data: {
          provider: "google_custom_search",
          query,
          totalResults: String(parsed?.searchInformation?.totalResults || items.length),
          count: items.length,
          results: items,
        },
      };
    }

    // Fallback: Serper API if configured
    const res = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": serperApiKey,
        "User-Agent": "INFDEV-MCP/3.0",
      },
      body: JSON.stringify({
        q: options.siteSearch ? `site:${options.siteSearch} ${query}` : query,
        num,
        ...(options.language ? { hl: options.language } : {}),
        ...(options.country ? { gl: options.country } : {}),
      }),
      signal: controller.signal,
    });
    const raw = await readBoundedText(res, 256 * 1024);
    const parsed = JSON.parse(raw.text || "{}") as Record<string, any>;
    if (!res.ok) {
      return {
        ok: false,
        error: parsed?.message || `Serper Search API returned HTTP ${res.status}`,
        errorCode: "SERPER_ERROR",
      };
    }

    const organic = Array.isArray(parsed.organic)
      ? parsed.organic.slice(0, num).map((item: any, idx: number) => ({
          rank: idx + 1,
          title: String(item?.title || ""),
          url: String(item?.link || ""),
          displayUrl: (() => {
            try {
              return new URL(String(item?.link || "")).hostname;
            } catch {
              return "";
            }
          })(),
          snippet: String(item?.snippet || ""),
        }))
      : [];

    if (options.sessionId) {
      mcpAudit.recordAudit({
        sessionId: options.sessionId,
        subject: options.subject || "unknown",
        authMethod: "session",
        eventType: "external_request",
        target: "serper_google_search",
        ok: true,
        detail: `query="${query.slice(0, 60)}" results=${organic.length}`,
      });
    }

    return {
      ok: true,
      summaryText: `Google Search (Serper) returned ${organic.length} result(s) for "${query}"`,
      data: {
        provider: "serper",
        query,
        count: organic.length,
        results: organic,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `Google Search failed: ${err instanceof Error ? err.message : String(err)}`,
      errorCode: "SEARCH_REQUEST_FAILED",
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onParentAbort);
  }
}

export function normalizeHtmlDocument(html: string, baseUrl: string, maxChars = 8000) {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";
  const descMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i.exec(html) ||
    /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i.exec(html);
  const description = descMatch ? decodeBasicEntities(descMatch[1].replace(/\s+/g, " ").trim()) : "";

  const links: Array<{ text: string; url: string }> = [];
  const linkRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 25) {
    const rawHref = m[1].trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:")) continue;
    try {
      const resolved = new URL(rawHref, baseUrl).toString();
      const label = decodeBasicEntities(m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 100);
      if (label) links.push({ text: label, url: resolved });
    } catch {}
  }

  const cleaned = decodeBasicEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|br)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n+/g, "\n\n")
      .trim()
  );

  const bounded = cleaned.slice(0, maxChars);
  return {
    title,
    description,
    text: bounded,
    truncated: cleaned.length > maxChars,
    totalExtractedChars: cleaned.length,
    links,
  };
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}
