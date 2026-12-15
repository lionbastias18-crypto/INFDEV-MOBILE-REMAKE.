export type WindowLayoutMode = "fullscreen" | "split_or_floating" | "compact_floating";

export interface FloatingPanelBoundsInput {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  panelWidth: number;
  panelHeight: number;
  margin?: number;
}

export function clampFloatingPanelPosition(input: FloatingPanelBoundsInput): { x: number; y: number } {
  const margin = Math.max(4, input.margin ?? 8);
  const vw = Math.max(240, Math.round(input.viewportWidth || 360));
  const vh = Math.max(200, Math.round(input.viewportHeight || 640));
  const maxX = Math.max(margin, vw - Math.min(input.panelWidth, vw - margin * 2) - margin);
  const maxY = Math.max(margin, vh - Math.min(input.panelHeight, vh - margin * 2) - margin);

  const safeX = Number.isFinite(input.x) ? input.x : margin;
  const safeY = Number.isFinite(input.y) ? input.y : margin;

  return {
    x: Math.round(Math.max(margin, Math.min(maxX, safeX))),
    y: Math.round(Math.max(margin, Math.min(maxY, safeY))),
  };
}

export function resolveWindowLayoutMode(params: {
  viewportWidth: number;
  viewportHeight: number;
  inMultiWindow: boolean;
}): WindowLayoutMode {
  if (!params.inMultiWindow) return "fullscreen";
  if (params.viewportWidth < 420 || params.viewportHeight < 440) {
    return "compact_floating";
  }
  return "split_or_floating";
}

export function shouldRunBackgroundTick(params: {
  isDocumentHidden: boolean;
  isAppBackgrounded: boolean;
}): boolean {
  return !params.isDocumentHidden && !params.isAppBackgrounded;
}

export interface BrowserMemoryMetrics {
  usedJSHeapSize?: number;
  jsHeapSizeLimit?: number;
}

export function readRealMemoryTelemetry(
  memoryObj?: BrowserMemoryMetrics | null,
  detectedRamTierGb?: number | null
): {
  heapUsedMb: number | null;
  heapLimitMb: number | null;
  ramTierLabel: string;
  displayText: string;
} {
  const used =
    memoryObj && typeof memoryObj.usedJSHeapSize === "number" && Number.isFinite(memoryObj.usedJSHeapSize)
      ? Math.round(memoryObj.usedJSHeapSize / (1024 * 1024))
      : null;
  const limit =
    memoryObj && typeof memoryObj.jsHeapSizeLimit === "number" && Number.isFinite(memoryObj.jsHeapSizeLimit)
      ? Math.round(memoryObj.jsHeapSizeLimit / (1024 * 1024))
      : null;
  const ramTierLabel =
    typeof detectedRamTierGb === "number" && detectedRamTierGb > 0
      ? detectedRamTierGb >= 8
        ? "8+ GB"
        : `${detectedRamTierGb} GB`
      : "N/D";

  if (used !== null && limit !== null && limit > 0) {
    return {
      heapUsedMb: used,
      heapLimitMb: limit,
      ramTierLabel,
      displayText: `${used}/${limit} MB · ${ramTierLabel}`,
    };
  }
  if (used !== null) {
    return {
      heapUsedMb: used,
      heapLimitMb: null,
      ramTierLabel,
      displayText: `${used} MB · ${ramTierLabel}`,
    };
  }
  return {
    heapUsedMb: null,
    heapLimitMb: null,
    ramTierLabel,
    displayText: ramTierLabel === "N/D" ? "N/D" : `Disp. ${ramTierLabel}`,
  };
}
