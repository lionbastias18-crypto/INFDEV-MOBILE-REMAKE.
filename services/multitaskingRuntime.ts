import { Capacitor, registerPlugin } from "@capacitor/core";

export type WindowLayoutMode = "fullscreen" | "split_or_floating" | "compact_floating";

export interface NativeWindowModeState {
  inMultiWindow: boolean;
  isInPictureInPicture: boolean;
  supportsMultiWindow: boolean;
  supportsPictureInPicture: boolean;
  windowMode: WindowLayoutMode;
  widthDp: number;
  heightDp: number;
  smallestWidthDp: number;
  androidSdkInt: number;
  manufacturer: string;
  isVivoFuntouchDevice: boolean;
}

export interface NativeFullscreenRestoreResult extends NativeWindowModeState {
  fullscreenActive: boolean;
  requiresSystemWindowControl: boolean;
  messageEs: string;
  messageEn: string;
}

interface InfdevMultiWindowPluginInterface {
  getWindowModeState(): Promise<Partial<NativeWindowModeState>>;
  requestFullscreenMode(): Promise<Partial<NativeFullscreenRestoreResult>>;
}

const InfdevMultiWindowPlugin = registerPlugin<InfdevMultiWindowPluginInterface>(
  "InfdevMultiWindow"
);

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

export function isCompactPopupViewport(params: {
  width: number;
  height: number;
  inMultiWindow: boolean;
}): boolean {
  const w = Math.max(1, Math.round(params.width || 0));
  const h = Math.max(1, Math.round(params.height || 0));
  if (params.inMultiWindow && (w < 460 || h < 480)) {
    return true;
  }
  return w < 360 && h < 560;
}

export interface PopupAwareHudMetrics {
  isPopupCompact: boolean;
  joystickPx: number;
  hotbarScaleClass: string;
  topLeftMaxWidthClass: string;
  btnSizeClass: string;
  jumpButtonSizeClass: string;
  gapClass: string;
  menuTopBarPaddingClass: string;
}

export function computePopupAwareHudMetrics(params: {
  width: number;
  height: number;
  inMultiWindow: boolean;
  isPortrait: boolean;
  touchHudScale: number;
}): PopupAwareHudMetrics {
  const isPopupCompact = isCompactPopupViewport({
    width: params.width,
    height: params.height,
    inMultiWindow: params.inMultiWindow,
  });
  const minDim = Math.max(200, Math.min(params.width || 360, params.height || 360));
  const scale = Number.isFinite(params.touchHudScale) && params.touchHudScale > 0 ? params.touchHudScale : 1;

  if (isPopupCompact) {
    return {
      isPopupCompact: true,
      joystickPx: Math.round(Math.max(58, Math.min(108, minDim * 0.21 * scale))),
      hotbarScaleClass:
        params.width < 330 || params.height < 380
          ? "scale-[0.70] origin-bottom"
          : "scale-[0.78] origin-bottom",
      topLeftMaxWidthClass: "max-w-[calc(100%-148px)]",
      btnSizeClass: "w-7.5 h-7.5",
      jumpButtonSizeClass: params.width < 320 || params.height < 380 ? "w-8.5 h-8.5" : "w-9.5 h-9.5",
      gapClass: "gap-1",
      menuTopBarPaddingClass: "pr-24 sm:pr-36",
    };
  }

  return {
    isPopupCompact: false,
    joystickPx: Math.round(
      Math.max(72, Math.min(168, minDim * (params.isPortrait ? 0.215 : 0.225) * scale))
    ),
    hotbarScaleClass: "",
    topLeftMaxWidthClass: params.isPortrait ? "max-w-[calc(100%-72px)]" : "max-w-[230px] sm:max-w-[280px]",
    btnSizeClass: "",
    jumpButtonSizeClass: "",
    gapClass: "",
    menuTopBarPaddingClass: "pr-40 sm:pr-44",
  };
}

export function shouldRunBackgroundTick(params: {
  isDocumentHidden: boolean;
  isAppBackgrounded: boolean;
}): boolean {
  return !params.isDocumentHidden && !params.isAppBackgrounded;
}

export async function queryNativeWindowModeState(): Promise<NativeWindowModeState | null> {
  if (typeof window === "undefined") return null;
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      return null;
    }
    const raw = await InfdevMultiWindowPlugin.getWindowModeState();
    const inMultiWindow = Boolean(raw?.inMultiWindow);
    const widthDp = typeof raw?.widthDp === "number" ? raw.widthDp : 0;
    const heightDp = typeof raw?.heightDp === "number" ? raw.heightDp : 0;
    return {
      inMultiWindow,
      isInPictureInPicture: Boolean(raw?.isInPictureInPicture),
      supportsMultiWindow: raw?.supportsMultiWindow !== false,
      supportsPictureInPicture: Boolean(raw?.supportsPictureInPicture),
      windowMode:
        raw?.windowMode === "compact_floating" ||
        raw?.windowMode === "split_or_floating" ||
        raw?.windowMode === "fullscreen"
          ? raw.windowMode
          : resolveWindowLayoutMode({
              viewportWidth: widthDp || window.innerWidth || 360,
              viewportHeight: heightDp || window.innerHeight || 640,
              inMultiWindow,
            }),
      widthDp,
      heightDp,
      smallestWidthDp: typeof raw?.smallestWidthDp === "number" ? raw.smallestWidthDp : 0,
      androidSdkInt: typeof raw?.androidSdkInt === "number" ? raw.androidSdkInt : 0,
      manufacturer: typeof raw?.manufacturer === "string" ? raw.manufacturer : "unknown",
      isVivoFuntouchDevice: Boolean(raw?.isVivoFuntouchDevice),
    };
  } catch {
    return null;
  }
}

export async function requestNativeFullscreenRestore(): Promise<NativeFullscreenRestoreResult | null> {
  if (typeof window === "undefined") return null;
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      return null;
    }
    const raw = await InfdevMultiWindowPlugin.requestFullscreenMode();
    const inMultiWindow = Boolean(raw?.inMultiWindow);
    return {
      inMultiWindow,
      isInPictureInPicture: Boolean(raw?.isInPictureInPicture),
      supportsMultiWindow: raw?.supportsMultiWindow !== false,
      supportsPictureInPicture: Boolean(raw?.supportsPictureInPicture),
      windowMode:
        raw?.windowMode === "compact_floating" ||
        raw?.windowMode === "split_or_floating" ||
        raw?.windowMode === "fullscreen"
          ? raw.windowMode
          : inMultiWindow
            ? "split_or_floating"
            : "fullscreen",
      widthDp: typeof raw?.widthDp === "number" ? raw.widthDp : 0,
      heightDp: typeof raw?.heightDp === "number" ? raw.heightDp : 0,
      smallestWidthDp: typeof raw?.smallestWidthDp === "number" ? raw.smallestWidthDp : 0,
      androidSdkInt: typeof raw?.androidSdkInt === "number" ? raw.androidSdkInt : 0,
      manufacturer: typeof raw?.manufacturer === "string" ? raw.manufacturer : "unknown",
      isVivoFuntouchDevice: Boolean(raw?.isVivoFuntouchDevice),
      fullscreenActive: Boolean(raw?.fullscreenActive ?? !inMultiWindow),
      requiresSystemWindowControl: Boolean(raw?.requiresSystemWindowControl ?? inMultiWindow),
      messageEs:
        typeof raw?.messageEs === "string"
          ? raw.messageEs
          : "Pantalla completa solicitada.",
      messageEn:
        typeof raw?.messageEn === "string"
          ? raw.messageEn
          : "Fullscreen requested.",
    };
  } catch {
    return null;
  }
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
