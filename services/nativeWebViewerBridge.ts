import { Capacitor, type PluginListenerHandle, registerPlugin } from "@capacitor/core";

export type WebViewerEngineMode =
  | "chromium-webview"
  | "direct-frame"
  | "sandboxed-fallback"
  | "external-required";

export interface NativeWebViewerBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  visible?: boolean;
}

export interface NativeWebViewerState {
  url: string;
  title: string;
  loading: boolean;
  progress: number;
  visible: boolean;
  active: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface NativeConsoleMessageEvent {
  level: "info" | "warn" | "error";
  message: string;
  sourceId: string;
  lineNumber: number;
}

export interface NativeLoadErrorEvent {
  url: string;
  errorCode: number;
  description: string;
  isHttpError: boolean;
  isMainFrame?: boolean;
}

export interface NativeFaviconCandidate {
  url: string;
  rel: string;
  type: string;
  sizes: string;
}

export interface NativeFaviconEvent {
  url: string;
  dataUrl?: string;
  domain: string;
  width: number;
  height: number;
  candidates?: NativeFaviconCandidate[];
}

export interface NativePageMetadataEvent {
  url: string;
  title: string;
  documentOrigin?: string;
  readyState?: string;
  hydrationComplete?: boolean;
  scriptsCount: number;
  formsCount: number;
  apiAvailability?: Record<string, boolean>;
  favicons: NativeFaviconCandidate[];
}

export interface InfdevWebViewerPluginInterface {
  open(options: NativeWebViewerBounds & { url: string }): Promise<NativeWebViewerState & { ok?: boolean }>;
  navigate(options: { url: string }): Promise<NativeWebViewerState>;
  updateBounds(options: NativeWebViewerBounds): Promise<void>;
  setVisible(options: { visible: boolean }): Promise<void>;
  goBack(): Promise<NativeWebViewerState & { navigated?: boolean }>;
  goForward(): Promise<NativeWebViewerState & { navigated?: boolean }>;
  reload(): Promise<NativeWebViewerState>;
  stopLoading(): Promise<NativeWebViewerState>;
  close(): Promise<void>;
  getState(): Promise<NativeWebViewerState>;
  addListener(
    eventName: "navigationState",
    listenerFunc: (state: NativeWebViewerState) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "consoleMessage",
    listenerFunc: (event: NativeConsoleMessageEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "loadError",
    listenerFunc: (event: NativeLoadErrorEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "faviconUpdated",
    listenerFunc: (event: NativeFaviconEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "pageMetadata",
    listenerFunc: (event: NativePageMetadataEvent) => void
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const InfdevWebViewer = registerPlugin<InfdevWebViewerPluginInterface>("InfdevWebViewer");

export function isNativeAndroidWebViewerAvailable(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === "android" &&
      Capacitor.isPluginAvailable("InfdevWebViewer")
    );
  } catch {
    return false;
  }
}
