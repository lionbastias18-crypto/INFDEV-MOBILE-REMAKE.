import React, { useEffect, useRef, useState } from "react";
import { GraphicsProfileId, MultiplayerConnectionStatus, TargetFps } from "../types";
import {
  clampFloatingPanelPosition,
  readRealMemoryTelemetry,
  resolveWindowLayoutMode,
} from "../services/multitaskingRuntime";
import { resolveApiUrl } from "../services/sessionClient";

export interface FloatingStatsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  fps: number | null;
  targetFps: TargetFps;
  qualityProfile: GraphicsProfileId;
  thermalLevel: 0 | 1 | 2 | 3;
  isEnginePaused: boolean;
  isInWorld: boolean;
  multiplayerStatus: MultiplayerConnectionStatus;
  peerCount: number;
  detectedRamTierGb: number;
  heapMb: number | null;
  multiWindowActive: boolean;
  lang: string;
}

const STORAGE_POS_KEY = "infdev_floating_panel_pos_v1";
const STORAGE_MIN_KEY = "infdev_floating_panel_min_v1";

export const FloatingStatsPanel: React.FC<FloatingStatsPanelProps> = ({
  isOpen,
  onClose,
  onOpenSettings,
  fps,
  targetFps,
  qualityProfile,
  thermalLevel,
  isEnginePaused,
  isInWorld,
  multiplayerStatus,
  peerCount,
  detectedRamTierGb,
  heapMb,
  multiWindowActive,
  lang,
}) => {
  const isEs = lang === "es";
  const [isMinimized, setIsMinimized] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_MIN_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 390,
    h: typeof window !== "undefined" ? window.innerHeight : 844,
  }));

  const layoutMode = resolveWindowLayoutMode({
    viewportWidth: viewport.w,
    viewportHeight: viewport.h,
    inMultiWindow: multiWindowActive,
  });

  const panelWidth = isMinimized
    ? Math.min(204, Math.max(170, viewport.w - 16))
    : Math.min(layoutMode === "compact_floating" ? 232 : 264, Math.max(216, viewport.w - 16));
  const panelHeight = isMinimized ? 44 : layoutMode === "compact_floating" ? 236 : 254;

  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_POS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.x === "number" && typeof parsed?.y === "number") {
          return clampFloatingPanelPosition({
            x: parsed.x,
            y: parsed.y,
            viewportWidth: typeof window !== "undefined" ? window.innerWidth : 390,
            viewportHeight: typeof window !== "undefined" ? window.innerHeight : 844,
            panelWidth: 264,
            panelHeight: 254,
          });
        }
      }
    } catch {}
    const vw = typeof window !== "undefined" ? window.innerWidth : 390;
    return clampFloatingPanelPosition({
      x: Math.max(8, vw - 276),
      y: 68,
      viewportWidth: vw,
      viewportHeight: typeof window !== "undefined" ? window.innerHeight : 844,
      panelWidth: 264,
      panelHeight: 254,
    });
  });

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => {
      const nextW = window.innerWidth || 360;
      const nextH = window.innerHeight || 640;
      setViewport({ w: nextW, h: nextH });
      setPos((prev) =>
        clampFloatingPanelPosition({
          x: prev.x,
          y: prev.y,
          viewportWidth: nextW,
          viewportHeight: nextH,
          panelWidth,
          panelHeight,
        })
      );
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("app-multiwindow", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("app-multiwindow", handleResize);
    };
  }, [panelWidth, panelHeight]);

  // Re-clamp whenever minimized state changes
  useEffect(() => {
    setPos((prev) =>
      clampFloatingPanelPosition({
        x: prev.x,
        y: prev.y,
        viewportWidth: viewport.w,
        viewportHeight: viewport.h,
        panelWidth,
        panelHeight,
      })
    );
  }, [isMinimized, viewport.w, viewport.h, panelWidth, panelHeight]);

  // Real HTTP round-trip ping only while panel is open and foregrounded
  useEffect(() => {
    if (!isOpen || isEnginePaused || typeof window === "undefined") return;
    let active = true;
    let controller: AbortController | null = null;

    const measurePing = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (active) setPingMs(null);
        return;
      }
      controller?.abort();
      controller = new AbortController();
      const t0 = performance.now();
      try {
        const resp = await fetch(resolveApiUrl("/api/mcp-bridge/ping"), {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (resp.ok && active) {
          setPingMs(Math.max(1, Math.round(performance.now() - t0)));
        }
      } catch {
        if (active) setPingMs(null);
      }
    };

    void measurePing();
    const timer = setInterval(() => {
      if (!document.hidden) {
        void measurePing();
      }
    }, 5000);

    return () => {
      active = false;
      clearInterval(timer);
      controller?.abort();
    };
  }, [isOpen, isEnginePaused]);

  if (!isOpen) return null;

  const toggleMinimize = () => {
    setIsMinimized((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_MIN_KEY, String(next));
      } catch {}
      return next;
    });
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest("button")) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;
    setPos(
      clampFloatingPanelPosition({
        x: d.originX + dx,
        y: d.originY + dy,
        viewportWidth: viewport.w,
        viewportHeight: viewport.h,
        panelWidth,
        panelHeight,
      })
    );
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    setPos((latest) => {
      try {
        localStorage.setItem(STORAGE_POS_KEY, JSON.stringify(latest));
      } catch {}
      return latest;
    });
  };

  const perfMem = typeof performance !== "undefined" ? (performance as any).memory : null;
  const memTelemetry = readRealMemoryTelemetry(
    perfMem || (heapMb !== null ? { usedJSHeapSize: heapMb * 1024 * 1024 } : null),
    detectedRamTierGb
  );

  const fpsColorClass =
    isEnginePaused || fps === null
      ? "text-zinc-300"
      : fps >= Math.max(24, targetFps * 0.85)
        ? "text-emerald-300"
        : fps >= 20
          ? "text-amber-300"
          : "text-rose-300";

  const mpLabel =
    multiplayerStatus === "connected"
      ? `${isEs ? "Conectado" : "Connected"} (${peerCount + 1})`
      : multiplayerStatus === "reconnecting"
        ? isEs
          ? "Reconectando"
          : "Reconnecting"
        : multiplayerStatus === "connecting"
          ? isEs
            ? "Sincronizando"
            : "Syncing"
          : isEs
            ? "Local / Offline"
            : "Local / Offline";

  const mpDotClass =
    multiplayerStatus === "connected"
      ? "bg-emerald-400"
      : multiplayerStatus === "connecting" || multiplayerStatus === "reconnecting"
        ? "bg-amber-400"
        : "bg-zinc-500";

  const profileShort =
    qualityProfile === "auto"
      ? "AUTO"
      : qualityProfile === "low"
        ? isEs
          ? "BAJO"
          : "LOW"
        : qualityProfile === "medium"
          ? isEs
            ? "MEDIO"
            : "MED"
          : qualityProfile === "high"
            ? isEs
              ? "ALTO"
              : "HIGH"
            : "CUSTOM";

  return (
    <aside
      aria-label={isEs ? "Panel Flotante INFDEV" : "INFDEV Floating Panel"}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${panelWidth}px`,
      }}
      className="fixed z-[165] pointer-events-auto select-none bg-zinc-950/92 backdrop-blur-md border border-white/15 rounded-xl shadow-2xl text-zinc-100 overflow-hidden"
    >
      {/* Draggable Title Strip */}
      <div
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        className="flex items-center justify-between gap-1 bg-zinc-900/95 border-b border-white/10 px-2 py-1 cursor-grab active:cursor-grabbing touch-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <i className="fas fa-grip-vertical text-[10px] text-zinc-500 shrink-0" />
          <span className={`w-2 h-2 rounded-full shrink-0 ${mpDotClass}`} />
          {isMinimized ? (
            <span className="text-[11px] font-mono font-black tabular-nums truncate">
              <span className={fpsColorClass}>{isInWorld && fps !== null ? `${fps}FPS` : "MENÚ"}</span>
              <span className="text-zinc-500 mx-1">·</span>
              <span className="text-sky-300">{pingMs !== null ? `${pingMs}ms` : "N/D"}</span>
            </span>
          ) : (
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300 truncate">
              INFDEV Monitor
            </span>
          )}
        </div>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={toggleMinimize}
            title={isMinimized ? (isEs ? "Expandir panel" : "Expand panel") : isEs ? "Minimizar panel" : "Minimize panel"}
            aria-label={isMinimized ? (isEs ? "Expandir panel" : "Expand panel") : isEs ? "Minimizar panel" : "Minimize panel"}
            className="min-w-[40px] min-h-[36px] flex items-center justify-center rounded-lg text-zinc-300 hover:text-white hover:bg-zinc-800 active:scale-95 transition"
          >
            <i className={`fas ${isMinimized ? "fa-plus" : "fa-minus"} text-[11px]`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={isEs ? "Cerrar panel" : "Close panel"}
            aria-label={isEs ? "Cerrar panel" : "Close panel"}
            className="min-w-[40px] min-h-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-zinc-800 active:scale-95 transition"
          >
            <i className="fas fa-times text-xs" />
          </button>
        </div>
      </div>

      {/* Expanded Telemetry Body */}
      {!isMinimized && (
        <div className="p-2.5 flex flex-col gap-2 text-[11px]">
          <div className="grid grid-cols-2 gap-1.5 font-mono">
            <div className="bg-zinc-900/90 border border-white/10 rounded-lg px-2 py-1.5">
              <div className="text-[9px] uppercase text-zinc-400 font-sans font-bold">FPS</div>
              <div className={`text-xs font-black tabular-nums ${fpsColorClass}`}>
                {isEnginePaused
                  ? isEs
                    ? "Pausa"
                    : "Paused"
                  : isInWorld && fps !== null
                    ? `${fps} / ${targetFps}`
                    : `${targetFps} obj.`}
              </div>
            </div>

            <div className="bg-zinc-900/90 border border-white/10 rounded-lg px-2 py-1.5">
              <div className="text-[9px] uppercase text-zinc-400 font-sans font-bold">Ping</div>
              <div className="text-xs font-black tabular-nums text-sky-300">
                {pingMs !== null ? `${pingMs} ms` : "N/D"}
              </div>
            </div>
          </div>

          <div className="bg-zinc-900/80 border border-white/10 rounded-lg px-2.5 py-1.5 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-400 font-bold">{isEs ? "Memoria" : "Memory"}</span>
              <span className="text-[10px] font-mono font-bold text-amber-300 tabular-nums truncate">
                {memTelemetry.displayText}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-400 font-bold">{isEs ? "Motor" : "Engine"}</span>
              <span className="text-[10px] font-mono font-bold text-zinc-200 truncate">
                {profileShort} · L{thermalLevel} ·{" "}
                {isEnginePaused
                  ? isEs
                    ? "Pausa"
                    : "Paused"
                  : isInWorld
                    ? isEs
                      ? "3D Activo"
                      : "3D Active"
                    : "Menú"}
                {layoutMode !== "fullscreen" ? " · Ventana" : ""}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-400 font-bold">{isEs ? "Red" : "Network"}</span>
              <span className="text-[10px] font-mono font-bold text-zinc-100 truncate">
                {mpLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 active:scale-[0.98] text-zinc-950 font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition"
          >
            <i className="fas fa-sliders text-xs" />
            <span>{isEs ? "Ajustes" : "Settings"}</span>
          </button>
        </div>
      )}
    </aside>
  );
};
