import { Capacitor, PluginListenerHandle, registerPlugin } from "@capacitor/core";

export type WindowLayoutMode = "fullscreen" | "split_or_floating" | "compact_floating";

export interface NativeWindowModeState {
  inMultiWindow: boolean;
  isInPictureInPicture: boolean;
  supportsMultiWindow: boolean;
  supportsPictureInPicture: boolean;
  windowMode: WindowLayoutMode;
  launchMode?: string;
  boundsWidthPx?: number;
  boundsHeightPx?: number;
  maxBoundsWidthPx?: number;
  maxBoundsHeightPx?: number;
  widthDp: number;
  heightDp: number;
  smallestWidthDp: number;
  density?: number;
  aspectRatio?: number;
  orientation?: "portrait" | "landscape";
  displayFeaturesCount?: number;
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
  openAppSettings(): Promise<{ opened: boolean }>;
  addListener(
    eventName: "windowStateChanged",
    listenerFunc: (state: Partial<NativeWindowModeState>) => void
  ): Promise<PluginListenerHandle>;
}

const InfdevMultiWindowPlugin = registerPlugin<InfdevMultiWindowPluginInterface>(
  "InfdevMultiWindow"
);

function normalizeNativeWindowState(raw: Partial<NativeWindowModeState> | null | undefined): NativeWindowModeState {
  const inMultiWindow = Boolean(raw?.inMultiWindow);
  const widthDp = typeof raw?.widthDp === "number" ? raw.widthDp : 0;
  const heightDp = typeof raw?.heightDp === "number" ? raw.heightDp : 0;
  const boundsWidthPx = typeof raw?.boundsWidthPx === "number" ? raw.boundsWidthPx : undefined;
  const boundsHeightPx = typeof raw?.boundsHeightPx === "number" ? raw.boundsHeightPx : undefined;
  const orientation: "portrait" | "landscape" =
    raw?.orientation === "landscape" || raw?.orientation === "portrait"
      ? raw.orientation
      : (boundsWidthPx && boundsHeightPx
          ? (boundsWidthPx > boundsHeightPx ? "landscape" : "portrait")
          : (widthDp > heightDp ? "landscape" : "portrait"));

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
            viewportWidth: widthDp || (typeof window !== "undefined" ? window.innerWidth : 360) || 360,
            viewportHeight: heightDp || (typeof window !== "undefined" ? window.innerHeight : 640) || 640,
            inMultiWindow,
          }),
    launchMode: typeof raw?.launchMode === "string" ? raw.launchMode : "singleTop",
    boundsWidthPx,
    boundsHeightPx,
    maxBoundsWidthPx: typeof raw?.maxBoundsWidthPx === "number" ? raw.maxBoundsWidthPx : undefined,
    maxBoundsHeightPx: typeof raw?.maxBoundsHeightPx === "number" ? raw.maxBoundsHeightPx : undefined,
    widthDp,
    heightDp,
    smallestWidthDp: typeof raw?.smallestWidthDp === "number" ? raw.smallestWidthDp : 0,
    density: typeof raw?.density === "number" ? raw.density : undefined,
    aspectRatio: typeof raw?.aspectRatio === "number" ? raw.aspectRatio : undefined,
    orientation,
    displayFeaturesCount: typeof raw?.displayFeaturesCount === "number" ? raw.displayFeaturesCount : 0,
    androidSdkInt: typeof raw?.androidSdkInt === "number" ? raw.androidSdkInt : 0,
    manufacturer: typeof raw?.manufacturer === "string" ? raw.manufacturer : "unknown",
    isVivoFuntouchDevice: Boolean(raw?.isVivoFuntouchDevice),
  };
}

export interface MultiWindowRenderBudget {
  dpr: number;
  shadowsAllowed: boolean;
  renderDistance: number;
  maxEntities: number;
  maxParticles: number;
  weatherParticles: number;
}

export function resolveMultiWindowRenderBudget(params: {
  inMultiWindow: boolean;
  isCompactPopup: boolean;
  baseRenderDistance: number;
  baseDpr: number;
  ramTierGb?: number | null;
  baseMaxEntities?: number;
  baseMaxParticles?: number;
  baseWeatherParticles?: number;
}): MultiWindowRenderBudget {
  const safeBaseDpr = Math.max(0.65, Math.min(1.25, Number.isFinite(params.baseDpr) ? params.baseDpr : 1));
  const safeDist = Math.max(1, Math.round(params.baseRenderDistance || 4));
  const safeEnts = Math.max(4, Math.round(params.baseMaxEntities ?? 15));
  const safeParticles = Math.max(24, Math.round(params.baseMaxParticles ?? 150));
  const safeWeather = Math.max(60, Math.round(params.baseWeatherParticles ?? 280));

  if (!params.inMultiWindow && !params.isCompactPopup) {
    return {
      dpr: safeBaseDpr,
      shadowsAllowed: true,
      renderDistance: safeDist,
      maxEntities: safeEnts,
      maxParticles: safeParticles,
      weatherParticles: safeWeather,
    };
  }

  const lowOrMidRam = typeof params.ramTierGb === "number" && params.ramTierGb <= 6;
  if (params.isCompactPopup) {
    return {
      dpr: Math.max(0.65, Math.min(safeBaseDpr, lowOrMidRam ? 0.78 : 0.85)),
      shadowsAllowed: false,
      renderDistance: Math.max(2, Math.min(safeDist, lowOrMidRam ? 2 : 3)),
      maxEntities: Math.min(safeEnts, 8),
      maxParticles: Math.min(safeParticles, 60),
      weatherParticles: Math.min(safeWeather, 96),
    };
  }

  return {
    dpr: Math.max(0.65, Math.min(safeBaseDpr, lowOrMidRam ? 0.85 : 0.95)),
    shadowsAllowed: !lowOrMidRam,
    renderDistance: Math.max(2, Math.min(safeDist, lowOrMidRam ? 3 : 4)),
    maxEntities: Math.min(safeEnts, 11),
    maxParticles: Math.min(safeParticles, 96),
    weatherParticles: Math.min(safeWeather, 160),
  };
}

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
  if (params.viewportWidth < 440 || params.viewportHeight < 460) {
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

export interface AutoFitHudInput {
  width: number;
  height: number;
  isPortrait: boolean;
  inMultiWindow: boolean;
  showTouchControls: boolean;
  touchHudScale: number;
  hasGamepad: boolean;
}

export interface AutoFitHudLayout {
  isPopupCompact: boolean;
  isUltraNarrow: boolean;
  isCompactShort: boolean;
  isUltraShort: boolean;
  effectiveTouchScale: number;
  joystickPx: number;
  actionBtnPx: number;
  actionGapPx: number;
  actionLayout: "row" | "column";
  actionClusterWidthPx: number;
  actionClusterHeightPx: number;
  topBarBtnPx: number;
  topBarGapPx: number;
  topBarHeightPx: number;
  topBarWidthPx: number;
  topLeftMaxWidthPx: number;
  topDrawerMaxHeightPx: number;
  topDrawerWidthPx: number;
  centerMaxWidthPx: number;
  hotbarScale: number;
  hotbarSlotPx: number;
  controlPadX: number;
  controlPadBottom: number;
  hideControlsCard: boolean;
  menuCollapseCinemaLabel: boolean;
  menuTopBarPaddingClass: string;
}

function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function computeAutoFitHudLayout(input: AutoFitHudInput): AutoFitHudLayout {
  const w = Math.max(220, Math.round(Number.isFinite(input.width) && input.width > 0 ? input.width : 360));
  const h = Math.max(220, Math.round(Number.isFinite(input.height) && input.height > 0 ? input.height : 640));
  const isPortrait = Boolean(input.isPortrait);
  const isPopupCompact = isCompactPopupViewport({
    width: w,
    height: h,
    inMultiWindow: Boolean(input.inMultiWindow),
  });
  const isUltraNarrow = w < 360;
  const isCompactShort = h < 460;
  const isUltraShort = h < 360;
  const minDim = Math.min(w, h);
  const requestedScale = clampNum(
    Number.isFinite(input.touchHudScale) && input.touchHudScale > 0 ? input.touchHudScale : 1,
    0.7,
    1.6
  );

  const controlPadX = isPopupCompact ? 6 : w < 460 ? 8 : w < 820 ? 12 : 20;
  const controlPadBottom = isPopupCompact ? 6 : isCompactShort ? 6 : 12;

  // Top-right 4-button quick bar (Zoom, Chat, Pause, Drawer)
  const topBarPad = w < 380 || isPopupCompact ? 4 : 6;
  const topBarGapPx = w < 360 || isPopupCompact ? 4 : w < 520 ? 5 : 6;
  const idealTopBtn = isPopupCompact ? 30 : isCompactShort ? 32 : w < 820 ? 36 : 42;
  const maxTopBtnByWidth = Math.floor((w - controlPadX * 2 - 112 - topBarPad * 2 - topBarGapPx * 3) / 4);
  const topBarBtnPx = Math.round(clampNum(Math.min(idealTopBtn, maxTopBtnByWidth), 28, 46));
  const topBarWidthPx = topBarBtnPx * 4 + topBarGapPx * 3 + topBarPad * 2 + 4;
  const topBarHeightPx = topBarBtnPx + topBarPad * 2 + 4;
  const topLeftMaxWidthPx = Math.max(88, w - topBarWidthPx - controlPadX * 2 - 8);
  const topDrawerMaxHeightPx = Math.max(110, h - topBarHeightPx - Math.max(18, controlPadX + 14));
  const topDrawerWidthPx = Math.max(180, Math.min(260, w - controlPadX * 2 - 8));

  // Action cluster & joystick geometry sized directly (no overflowing CSS transform: scale)
  const availBottomHeight = Math.max(110, h - topBarHeightPx - controlPadBottom - 12);
  const actionGapPx = isPopupCompact || h < 420 || isUltraNarrow ? 5 : w < 820 ? 8 : 10;
  const actionLayout: "row" | "column" =
    isPortrait || isUltraShort || availBottomHeight < 176 ? "row" : "column";

  const baseJoy = isPopupCompact
    ? clampNum(minDim * 0.22, 54, 96)
    : clampNum(minDim * (isPortrait ? 0.21 : 0.22), 68, 134);
  const baseBtn = isPopupCompact
    ? clampNum(minDim * 0.115, 30, 42)
    : h < 430 || w < 390
      ? clampNum(minDim * 0.105, 34, 46)
      : clampNum(minDim * 0.105, 40, 58);

  let joyPx = baseJoy * requestedScale;
  let btnPx = baseBtn * requestedScale;

  const usableW = Math.max(180, w - controlPadX * 2);

  if (input.showTouchControls) {
    // 1. Vertical clamp so joystick & action cluster never overlap top bar
    joyPx = Math.min(joyPx, availBottomHeight - 8);
    if (actionLayout === "column") {
      const maxBtnH = (availBottomHeight - 8 - actionGapPx * 2) / 3;
      btnPx = Math.min(btnPx, maxBtnH);
    } else {
      btnPx = Math.min(btnPx, availBottomHeight - 8);
    }

    // 2. Horizontal clamp so joystick + action cluster (+ center hotbar in landscape) always fit inside width
    if (isPortrait) {
      const totalNeeded = joyPx + btnPx * 3 + actionGapPx * 2 + 10;
      if (totalNeeded > usableW) {
        const availControlsW = Math.max(140, usableW - actionGapPx * 2 - 10);
        const ratio = availControlsW / Math.max(1, joyPx + btnPx * 3);
        joyPx *= ratio;
        btnPx *= ratio;
      }
    } else {
      const minCenterW = Math.max(120, Math.min(280, Math.floor(usableW * 0.42)));
      const sideBudget = Math.max(96, usableW - minCenterW - 14);
      const actionSpanW = actionLayout === "row" ? btnPx * 3 + actionGapPx * 2 : btnPx;
      const totalSideW = joyPx + actionSpanW;
      if (totalSideW > sideBudget) {
        const gapReserve = actionLayout === "row" ? actionGapPx * 2 : 0;
        const scalableBudget = Math.max(84, sideBudget - gapReserve);
        const scalableCurrent = Math.max(1, joyPx + (actionLayout === "row" ? btnPx * 3 : btnPx));
        const ratio = scalableBudget / scalableCurrent;
        joyPx *= ratio;
        btnPx *= ratio;
      }
    }
  }

  const joystickPx = Math.round(clampNum(joyPx, 48, 152));
  const actionBtnPx = Math.round(clampNum(btnPx, 28, 64));
  const actionClusterWidthPx =
    actionLayout === "row" ? actionBtnPx * 3 + actionGapPx * 2 : actionBtnPx;
  const actionClusterHeightPx =
    actionLayout === "column" ? actionBtnPx * 3 + actionGapPx * 2 : actionBtnPx;
  const effectiveTouchScale = Number(clampNum(joystickPx / Math.max(1, baseJoy), 0.55, 1.6).toFixed(2));

  // Center hotbar & controls legend budget
  const hideControlsCard = !input.showTouchControls && (w < 860 || h < 460);
  let centerMaxWidthPx: number;
  if (input.showTouchControls && isPortrait) {
    centerMaxWidthPx = Math.max(120, usableW);
  } else if (input.showTouchControls) {
    centerMaxWidthPx = Math.max(120, usableW - joystickPx - actionClusterWidthPx - 12);
  } else {
    const cardReserve = hideControlsCard ? 0 : Math.min(300, Math.floor(usableW * 0.28));
    centerMaxWidthPx = Math.max(160, usableW - cardReserve - 16);
  }

  const hotbarSlotPx = Math.round(
    clampNum(Math.min((centerMaxWidthPx - 24) / 8.5, Math.max(28, (h - topBarHeightPx) / 9.5)), 28, 42)
  );
  const hotbarScale = Number(
    clampNum(
      Math.min(
        centerMaxWidthPx >= 460 && h >= 540 ? (w >= 2200 ? 1.12 : 1.0) : centerMaxWidthPx / 420,
        (h - topBarHeightPx) / 310
      ),
      0.72,
      1.12
    ).toFixed(2)
  );

  const menuCollapseCinemaLabel = w < 560 || isPopupCompact;
  const menuTopBarPaddingClass = menuCollapseCinemaLabel ? "pr-12 sm:pr-44" : "pr-40 sm:pr-44";

  return {
    isPopupCompact,
    isUltraNarrow,
    isCompactShort,
    isUltraShort,
    effectiveTouchScale,
    joystickPx,
    actionBtnPx,
    actionGapPx,
    actionLayout,
    actionClusterWidthPx,
    actionClusterHeightPx,
    topBarBtnPx,
    topBarGapPx,
    topBarHeightPx,
    topBarWidthPx,
    topLeftMaxWidthPx,
    topDrawerMaxHeightPx,
    topDrawerWidthPx,
    centerMaxWidthPx,
    hotbarScale,
    hotbarSlotPx,
    controlPadX,
    controlPadBottom,
    hideControlsCard,
    menuCollapseCinemaLabel,
    menuTopBarPaddingClass,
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
    return normalizeNativeWindowState(raw);
  } catch {
    return null;
  }
}

export async function subscribeNativeWindowChanges(
  onChange: (state: NativeWindowModeState) => void
): Promise<() => void> {
  if (typeof window === "undefined") return () => {};
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      return () => {};
    }
    const handle = await InfdevMultiWindowPlugin.addListener("windowStateChanged", (raw) => {
      onChange(normalizeNativeWindowState(raw));
    });
    return () => {
      void handle.remove().catch(() => {});
    };
  } catch {
    return () => {};
  }
}

export async function requestNativeFullscreenRestore(): Promise<NativeFullscreenRestoreResult | null> {
  if (typeof window === "undefined") return null;
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      return null;
    }
    const raw = await InfdevMultiWindowPlugin.requestFullscreenMode();
    const base = normalizeNativeWindowState(raw);
    return {
      ...base,
      fullscreenActive: Boolean(raw?.fullscreenActive ?? !base.inMultiWindow),
      requiresSystemWindowControl: Boolean(raw?.requiresSystemWindowControl ?? base.inMultiWindow),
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

export async function openNativeAppSettings(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") {
      return false;
    }
    const res = await InfdevMultiWindowPlugin.openAppSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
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
