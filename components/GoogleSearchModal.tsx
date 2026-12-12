import React, { useState } from "react";
import { playUiClickSound } from "../services/audioService";
import { GoogleSearchResult, searchWithGoogleGrounding } from "../services/geminiService";

export interface GoogleSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: string;
}

export const GoogleSearchModal: React.FC<GoogleSearchModalProps> = ({
  isOpen,
  onClose,
  lang,
}) => {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GoogleSearchResult | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  if (!isOpen) return null;

  const isEs = lang !== "en";

  const quickSuggestions = isEs
    ? [
        "Recetas de crafteo esenciales estilo Minecraft",
        "Nivel óptimo Y para encontrar diamantes",
        "Ideas de construcción medieval voxel",
        "Protocolo MCP especificaciones recientes",
      ]
    : [
        "Essential Minecraft-style crafting recipes",
        "Best Y level to mine diamonds",
        "Voxel medieval castle building ideas",
        "Model Context Protocol latest specification",
      ];

  const runSearch = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (trimmed.length < 2 || loading) return;
    setQuery(trimmed);
    setLoading(true);
    playUiClickSound("tap");

    const res = await searchWithGoogleGrounding(trimmed, isEs ? "es" : "en");
    setResult(res);
    setLoading(false);

    if (res.ok) {
      setHistory((prev) => [trimmed, ...prev.filter((q) => q.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      playUiClickSound("confirm");
      setTimeout(() => setCopiedUrl((curr) => (curr === url ? null : curr)), 2000);
    } catch {}
  };

  const extractHostname = (rawUrl: string): string => {
    try {
      return new URL(rawUrl).hostname.replace(/^www\./, "");
    } catch {
      return rawUrl;
    }
  };

  return (
    <div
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
      className="fixed inset-0 z-[100045] bg-black/80 backdrop-blur-sm safe-area-inset p-2.5 sm:p-5 flex flex-col items-center justify-start overflow-y-auto overscroll-contain pointer-events-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[min(42rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] my-auto rounded-3xl bg-zinc-950/96 backdrop-blur-xl border-2 border-sky-400/50 shadow-[0_0_32px_rgba(56,189,248,0.22)] flex flex-col overflow-hidden text-white"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-white/10 bg-zinc-900/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/45 flex items-center justify-center shrink-0">
              <i className="fab fa-google text-emerald-400 text-sm" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-black minecraft-font uppercase tracking-wide text-white truncate">
                {isEs ? "Google Búsqueda" : "Google Search"}
              </h2>
              <p className="text-[10px] font-mono text-zinc-400 truncate">
                {isEs ? "Búsqueda web en tiempo real y fuentes verificadas" : "Live web search with verified sources"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playUiClickSound("back");
              onClose();
            }}
            aria-label={isEs ? "Cerrar" : "Close"}
            className="w-10 h-10 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-300 hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0"
          >
            <i className="fas fa-times text-sm" />
          </button>
        </div>

        {/* Search Input Bar */}
        <form onSubmit={handleSubmit} className="p-3.5 sm:p-4 border-b border-white/10 bg-zinc-900/50 flex flex-col gap-2.5 shrink-0">
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <i className="fas fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-sky-400 text-xs pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isEs ? "Buscar en Google cualquier tema..." : "Search Google for anything..."}
                maxLength={300}
                autoFocus
                className="w-full min-h-[44px] bg-black/80 border border-white/15 focus:border-sky-400 rounded-2xl pl-9 pr-9 py-2 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={isEs ? "Limpiar búsqueda" : "Clear query"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <i className="fas fa-times text-xs" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading || query.trim().length < 2}
              className="min-h-[44px] px-4 sm:px-5 rounded-2xl bg-sky-600 hover:bg-sky-500 disabled:opacity-45 border border-sky-400/50 text-white font-black text-xs uppercase tracking-wider flex items-center gap-2 transition active:scale-95 cursor-pointer shrink-0"
            >
              <i className={loading ? "fas fa-spinner fa-spin" : "fas fa-search"} />
              <span>{loading ? (isEs ? "Buscando" : "Searching") : (isEs ? "Buscar" : "Search")}</span>
            </button>
          </div>

          {history.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[9.5px] font-mono uppercase text-zinc-500 shrink-0">
                {isEs ? "Recientes:" : "Recent:"}
              </span>
              {history.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => void runSearch(item)}
                  className="px-2.5 py-1 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[10px] text-zinc-300 truncate max-w-[180px] shrink-0 cursor-pointer"
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </form>

        {/* Results / Empty / Error Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 flex flex-col gap-3.5">
          {loading && (
            <div className="my-auto py-10 flex flex-col items-center gap-3 text-center">
              <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-400/45 flex items-center justify-center text-sky-300">
                <i className="fas fa-spinner fa-spin text-lg" />
              </div>
              <p className="text-xs font-mono text-sky-200">
                {isEs ? "Consultando Google Búsqueda en tiempo real..." : "Querying live Google Search..."}
              </p>
            </div>
          )}

          {!loading && !result && (
            <div className="flex flex-col gap-3 py-2">
              <p className="text-xs text-zinc-400 font-mono">
                {isEs
                  ? "Prueba una búsqueda rápida o escribe cualquier pregunta arriba:"
                  : "Try a quick search or enter any query above:"}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {quickSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void runSearch(s)}
                    className="p-3 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800/90 border border-white/10 hover:border-sky-400/50 text-left flex items-center gap-2.5 transition cursor-pointer"
                  >
                    <i className="fas fa-magnifying-glass text-sky-400 text-xs shrink-0" />
                    <span className="text-xs text-zinc-200 font-medium line-clamp-2">{s}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && result && !result.ok && (
            <div className="rounded-2xl bg-rose-950/55 border border-rose-400/50 p-4 flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-rose-300 text-xs font-black uppercase">
                <i className="fas fa-circle-exclamation" />
                <span>{isEs ? "No se pudo completar la búsqueda" : "Search failed"}</span>
              </div>
              <p className="text-xs text-rose-100/90 leading-relaxed font-mono">{result.error}</p>
            </div>
          )}

          {!loading && result && result.ok && (
            <>
              <div className="rounded-2xl bg-zinc-900/80 border border-sky-400/35 p-3.5 sm:p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                  <span className="text-[10.5px] font-black uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                    <i className="fab fa-google text-emerald-400" />
                    <span>{isEs ? "Resumen de Búsqueda" : "Search Summary"}</span>
                  </span>
                  <span className="text-[9.5px] font-mono text-zinc-400 truncate">
                    {result.model}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-zinc-100 whitespace-pre-wrap leading-relaxed break-words">
                  {result.answer}
                </p>
              </div>

              {result.sources.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="text-[10.5px] font-black uppercase tracking-wider text-zinc-400 flex items-center justify-between">
                    <span>
                      {isEs ? `Fuentes de Google (${result.sources.length})` : `Google Sources (${result.sources.length})`}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {result.sources.map((src) => (
                      <div
                        key={src.url}
                        className="rounded-2xl bg-zinc-900/75 border border-white/10 hover:border-sky-400/45 p-3 flex items-center justify-between gap-3 transition"
                      >
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-w-0 flex-1 flex flex-col gap-0.5 group"
                        >
                          <span className="text-xs font-bold text-sky-300 group-hover:underline truncate">
                            {src.title}
                          </span>
                          {src.snippet && (
                            <span className="text-[11px] text-zinc-300 line-clamp-2">
                              {src.snippet}
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-emerald-300/80 truncate">
                            {extractHostname(src.url)} · {src.url}
                          </span>
                        </a>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyUrl(src.url)}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-[10px] font-mono text-zinc-200 cursor-pointer"
                            title={isEs ? "Copiar enlace" : "Copy link"}
                          >
                            {copiedUrl === src.url ? "✓" : <i className="fas fa-copy" />}
                          </button>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-2.5 py-1 rounded-xl bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/40 text-[10px] font-bold text-sky-200 flex items-center gap-1"
                          >
                            <i className="fas fa-arrow-up-right-from-square text-[10px]" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {result.searchQueries.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono text-zinc-500">
                  <span>{isEs ? "Consultas:" : "Queries:"}</span>
                  {result.searchQueries.map((q) => (
                    <span key={q} className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-white/10 text-zinc-300">
                      {q}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
