import {
  ChunkPresetId,
  GraphicsProfileId,
  PerformanceConfig,
  RamTierGb,
  TargetFps,
  TextureProfileId,
} from "../types";

export type DeviceTier = "low" | "mid" | "high";

export interface HardwareProbeInput {
  userAgent?: string;
  cores?: number;
  deviceMemoryGb?: number | null;
  gpuRenderer?: string;
  webgl2?: boolean;
  maxTextureSize?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  devicePixelRatio?: number;
}

export interface DeviceCapabilitiesReport {
  tier: DeviceTier;
  ramTierGb: RamTierGb;
  gpuRenderer: string;
  isSoftwareGL: boolean;
  isMobile: boolean;
  cores: number;
  memoryGb: number;
  memoryReportedByBrowser: boolean;
  maxTextureSize: number;
  webgl2: boolean;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
  vibrantFullSupported: boolean;
  vibrantMidSupported: boolean;
  recommendedProfile: Exclude<GraphicsProfileId, "auto" | "custom">;
  recommendedChunkPreset: ChunkPresetId;
  recommendedTextureProfile: TextureProfileId;
  recommendedTargetFps: TargetFps;
  recommendedResolutionScale: number;
  summaryEs: string;
  summaryEn: string;
}

export interface ThermalGovernorState {
  throttledLevel: 0 | 1 | 2 | 3; // 0 = nominal, 1 = mild, 2 = moderate, 3 = thermal-save
  lowFpsStreak: number;
  healthyStreak: number;
  effectiveResolutionScale: number;
  effectiveShadowQuality: PerformanceConfig["shadowQuality"];
  effectiveParticlesEnabled: boolean;
  effectiveRenderDistance: number;
  lastAction?: string;
}

let cachedReport: DeviceCapabilitiesReport | null = null;

export function classifyRamTierGb(memoryGb: number | null | undefined, isMobile: boolean): RamTierGb {
  const numeric = typeof memoryGb === "number" && Number.isFinite(memoryGb) && memoryGb > 0
    ? memoryGb
    : isMobile
      ? 4
      : 8;
  if (numeric <= 4.5) return 4;
  if (numeric <= 6.5) return 6;
  return 8;
}

export function evaluateHardwareCapabilities(probe: HardwareProbeInput): DeviceCapabilitiesReport {
  const ua = String(probe.userAgent || "");
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores =
    typeof probe.cores === "number" && Number.isFinite(probe.cores) && probe.cores > 0
      ? Math.max(1, Math.min(64, Math.round(probe.cores)))
      : 4;
  const memoryReportedByBrowser =
    typeof probe.deviceMemoryGb === "number" && Number.isFinite(probe.deviceMemoryGb) && probe.deviceMemoryGb > 0;
  const memoryGb = memoryReportedByBrowser ? Number(probe.deviceMemoryGb) : isMobile ? 4 : 8;
  const ramTierGb = classifyRamTierGb(memoryGb, isMobile);

  const gpuRenderer = String(probe.gpuRenderer || "WebGL Standard");
  const isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen|basic render/i.test(gpuRenderer);
  const webgl2 = Boolean(probe.webgl2);
  const maxTextureSize =
    typeof probe.maxTextureSize === "number" && Number.isFinite(probe.maxTextureSize) && probe.maxTextureSize > 0
      ? probe.maxTextureSize
      : 4096;
  const viewportWidth = Math.max(1, Math.round(probe.viewportWidth || 1280));
  const viewportHeight = Math.max(1, Math.round(probe.viewportHeight || 720));
  const devicePixelRatio = Math.max(0.5, Math.min(4, Number(probe.devicePixelRatio || 1)));

  let tier: DeviceTier = "mid";
  if (
    isSoftwareGL ||
    cores <= 2 ||
    maxTextureSize < 2048 ||
    (isMobile && ramTierGb === 4 && cores <= 6)
  ) {
    tier = "low";
  } else if (
    !isMobile &&
    cores >= 6 &&
    ramTierGb >= 8 &&
    webgl2 &&
    maxTextureSize >= 4096
  ) {
    tier = "high";
  } else if (
    isMobile &&
    cores >= 8 &&
    ramTierGb >= 8 &&
    webgl2 &&
    maxTextureSize >= 4096 &&
    /adreno \(tm\) [67]|apple gpu|immortalis|mali-g7[6789]|mali-g8|xclipse/i.test(gpuRenderer)
  ) {
    tier = "high";
  } else {
    tier = "mid";
  }

  const vibrantFullSupported = tier === "high" && !isSoftwareGL && ramTierGb >= 8;
  const vibrantMidSupported = tier !== "low" && !isSoftwareGL && ramTierGb >= 6;

  const recommendedProfile: Exclude<GraphicsProfileId, "auto" | "custom"> =
    tier === "low" ? "low" : tier === "high" ? "high" : "medium";

  const recommendedChunkPreset: ChunkPresetId =
    tier === "low"
      ? "low"
      : tier === "high"
        ? "high"
        : ramTierGb === 4
          ? "low"
          : "balanced";

  const recommendedTextureProfile: TextureProfileId =
    tier === "low"
      ? "simplified"
      : tier === "high"
        ? "vibrant_visual"
        : "normal";

  const recommendedTargetFps: TargetFps =
    tier === "low" || (isMobile && ramTierGb === 4)
      ? 30
      : tier === "high"
        ? 60
        : 45;

  const recommendedResolutionScale =
    isSoftwareGL
      ? 0.7
      : tier === "low" || (isMobile && ramTierGb === 4)
        ? 0.85
        : tier === "high"
          ? (isMobile ? 1.0 : 1.15)
          : 1.0;

  const ramNoteEs =
    ramTierGb === 4
      ? "RAM <= 4 GB (Modo térmico/eco activado)"
      : ramTierGb === 6
        ? "RAM 6 GB (Equilibrado)"
        : "RAM 8+ GB (Capacidad extendida)";
  const ramNoteEn =
    ramTierGb === 4
      ? "RAM <= 4 GB (Thermal/Eco budget)"
      : ramTierGb === 6
        ? "RAM 6 GB (Balanced budget)"
        : "RAM 8+ GB (Extended capacity)";

  const summaryEs =
    tier === "low"
      ? `Hardware básico detectado (${cores}C · ${ramNoteEs}): perfil Bajo a ${recommendedTargetFps} FPS recomendado para evitar calor y tirones.`
      : tier === "mid"
        ? `Hardware medio detectado (${cores}C · ${ramNoteEs}): perfil Medio a ${recommendedTargetFps} FPS recomendado con escalado dinámico.`
        : `Hardware alto detectado (${cores}C · ${ramNoteEs}): perfil Alto a ${recommendedTargetFps} FPS y WebGL2 completos.`;

  const summaryEn =
    tier === "low"
      ? `Entry hardware detected (${cores}C · ${ramNoteEn}): Low profile at ${recommendedTargetFps} FPS recommended to prevent thermal throttling.`
      : tier === "mid"
        ? `Mid-range hardware detected (${cores}C · ${ramNoteEn}): Medium profile at ${recommendedTargetFps} FPS recommended with dynamic scaling.`
        : `High-tier hardware detected (${cores}C · ${ramNoteEn}): High profile at ${recommendedTargetFps} FPS with full WebGL2 support.`;

  return {
    tier,
    ramTierGb,
    gpuRenderer,
    isSoftwareGL,
    isMobile,
    cores,
    memoryGb,
    memoryReportedByBrowser,
    maxTextureSize,
    webgl2,
    viewportWidth,
    viewportHeight,
    devicePixelRatio,
    vibrantFullSupported,
    vibrantMidSupported,
    recommendedProfile,
    recommendedChunkPreset,
    recommendedTextureProfile,
    recommendedTargetFps,
    recommendedResolutionScale,
    summaryEs,
    summaryEn,
  };
}

export function detectDeviceCapabilities(): DeviceCapabilitiesReport {
  if (cachedReport) return cachedReport;

  if (typeof window === "undefined" || typeof document === "undefined") {
    cachedReport = evaluateHardwareCapabilities({
      userAgent: "Node/Headless",
      cores: 4,
      deviceMemoryGb: 4,
      gpuRenderer: "Headless",
      webgl2: false,
      maxTextureSize: 4096,
      viewportWidth: 1280,
      viewportHeight: 720,
      devicePixelRatio: 1,
    });
    return cachedReport;
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const cores =
    typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number"
      ? navigator.hardwareConcurrency
      : 4;
  const reportedMem =
    typeof navigator !== "undefined" && typeof (navigator as any).deviceMemory === "number"
      ? (navigator as any).deviceMemory
      : null;

  let gpuRenderer = "WebGL Standard";
  let maxTextureSize = 4096;
  let webgl2 = false;

  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (gl) {
      webgl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
      maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        gpuRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || gl.getParameter(gl.RENDERER) || "WebGL");
      } else {
        gpuRenderer = String(gl.getParameter(gl.RENDERER) || "WebGL");
      }
    }
  } catch {}

  cachedReport = evaluateHardwareCapabilities({
    userAgent: ua,
    cores,
    deviceMemoryGb: reportedMem,
    gpuRenderer,
    webgl2,
    maxTextureSize,
    viewportWidth: window.innerWidth || 360,
    viewportHeight: window.innerHeight || 640,
    devicePixelRatio: window.devicePixelRatio || 1,
  });

  return cachedReport;
}

export function clearDeviceCapabilitiesCache(): void {
  cachedReport = null;
}

export function resolveGraphicsProfileConfig(
  profile: GraphicsProfileId,
  prev?: PerformanceConfig,
  caps: DeviceCapabilitiesReport = detectDeviceCapabilities()
): PerformanceConfig {
  if (profile === "custom" && prev) {
    return {
      ...prev,
      qualityProfile: "custom",
      targetFps: prev.targetFps || caps.recommendedTargetFps,
      resolutionScale:
        typeof prev.resolutionScale === "number"
          ? Math.max(0.65, Math.min(1.25, prev.resolutionScale))
          : caps.recommendedResolutionScale,
      thermalProtection: prev.thermalProtection ?? true,
    };
  }

  const effectiveTier: Exclude<GraphicsProfileId, "auto" | "custom"> =
    profile === "auto" || profile === "custom" ? caps.recommendedProfile : profile;

  const is4GbGuard = caps.ramTierGb <= 4;

  if (effectiveTier === "low") {
    return {
      qualityProfile: profile,
      targetFps: prev?.targetFps && profile !== "auto" ? prev.targetFps : (is4GbGuard ? 30 : caps.recommendedTargetFps),
      resolutionScale: caps.isSoftwareGL ? 0.7 : 0.82,
      thermalProtection: prev?.thermalProtection ?? true,
      renderDistance: is4GbGuard ? 2 : 3,
      simulationDistance: 2,
      maxConcurrentChunks: 1,
      unloadMargin: 1,
      meshBudgetMs: 3.0,
      shadowQuality: "off",
      lightingQuality: "low",
      particlesEnabled: !is4GbGuard,
      maxEntities: is4GbGuard ? 10 : 12,
      effectsQuality: "low",
      reduceVisualEffects: true,
      ambientEffects: false,
      autoQuality: true,
      chunkPreset: is4GbGuard ? "very_low" : "low",
      textureProfile: "simplified",
    };
  }

  if (effectiveTier === "high") {
    return {
      qualityProfile: profile,
      targetFps: prev?.targetFps && profile !== "auto" ? prev.targetFps : 60,
      resolutionScale: caps.isMobile ? 1.0 : 1.15,
      thermalProtection: prev?.thermalProtection ?? true,
      renderDistance: caps.ramTierGb >= 8 ? 6 : 5,
      simulationDistance: 4,
      maxConcurrentChunks: caps.ramTierGb >= 8 ? 3 : 2,
      unloadMargin: 2,
      meshBudgetMs: 6.0,
      shadowQuality: caps.isSoftwareGL ? "off" : "medium",
      lightingQuality: "high",
      particlesEnabled: true,
      maxEntities: caps.ramTierGb >= 8 ? 26 : 20,
      effectsQuality: "high",
      reduceVisualEffects: false,
      ambientEffects: true,
      autoQuality: profile === "auto" ? true : (prev?.autoQuality ?? false),
      chunkPreset: "high",
      textureProfile: caps.vibrantFullSupported ? "vibrant_visual" : caps.vibrantMidSupported ? "vibrant_mid" : "normal",
    };
  }

  // medium
  return {
    qualityProfile: profile,
    targetFps: prev?.targetFps && profile !== "auto" ? prev.targetFps : (is4GbGuard ? 30 : 45),
    resolutionScale: is4GbGuard ? 0.9 : 1.0,
    thermalProtection: prev?.thermalProtection ?? true,
    renderDistance: is4GbGuard ? 3 : 4,
    simulationDistance: is4GbGuard ? 2 : 3,
    maxConcurrentChunks: is4GbGuard ? 1 : 2,
    unloadMargin: is4GbGuard ? 1 : 2,
    meshBudgetMs: is4GbGuard ? 3.5 : 4.5,
    shadowQuality: is4GbGuard ? "off" : "low",
    lightingQuality: "low",
    particlesEnabled: true,
    maxEntities: is4GbGuard ? 14 : 18,
    effectsQuality: "low",
    reduceVisualEffects: is4GbGuard,
    ambientEffects: !is4GbGuard,
    autoQuality: true,
    chunkPreset: is4GbGuard ? "low" : "balanced",
    textureProfile: caps.vibrantMidSupported && caps.ramTierGb >= 6 ? "normal" : "normal",
  };
}

export function createInitialThermalState(perfConfig: PerformanceConfig): ThermalGovernorState {
  return {
    throttledLevel: 0,
    lowFpsStreak: 0,
    healthyStreak: 0,
    effectiveResolutionScale: Math.max(0.65, Math.min(1.25, perfConfig.resolutionScale ?? 1)),
    effectiveShadowQuality: perfConfig.shadowQuality ?? "low",
    effectiveParticlesEnabled: perfConfig.particlesEnabled ?? true,
    effectiveRenderDistance: Math.max(2, perfConfig.renderDistance ?? 4),
  };
}

const SHADOW_RANK: Array<NonNullable<PerformanceConfig["shadowQuality"]>> = ["off", "low", "medium", "high"];

function stepDownShadow(
  configured: PerformanceConfig["shadowQuality"],
  steps: number
): PerformanceConfig["shadowQuality"] {
  const base = configured || "low";
  const idx = Math.max(0, SHADOW_RANK.indexOf(base));
  return SHADOW_RANK[Math.max(0, idx - steps)];
}

export function computeThermalAdjustment(
  prevState: ThermalGovernorState,
  measuredFps: number,
  perfConfig: PerformanceConfig
): ThermalGovernorState {
  const targetFps: TargetFps = perfConfig.targetFps || 45;
  const thermalEnabled = perfConfig.thermalProtection ?? true;
  const baseScale = Math.max(0.65, Math.min(1.25, perfConfig.resolutionScale ?? 1));
  const baseShadows = perfConfig.shadowQuality ?? "low";
  const baseParticles = perfConfig.particlesEnabled ?? true;
  const baseRenderDist = Math.max(2, perfConfig.renderDistance ?? 4);

  if (!thermalEnabled && !(perfConfig.autoQuality ?? true)) {
    return {
      throttledLevel: 0,
      lowFpsStreak: 0,
      healthyStreak: 0,
      effectiveResolutionScale: baseScale,
      effectiveShadowQuality: baseShadows,
      effectiveParticlesEnabled: baseParticles,
      effectiveRenderDistance: baseRenderDist,
    };
  }

  // Trigger throttle if FPS stays below 82% of target FPS (e.g. < 25 @ 30fps, < 37 @ 45fps, < 49 @ 60fps)
  const lowThreshold = Math.max(18, Math.round(targetFps * 0.82));
  const recoverThreshold = Math.max(lowThreshold + 4, Math.round(targetFps * 0.96));

  let level = prevState.throttledLevel;
  let lowFpsStreak = prevState.lowFpsStreak;
  let healthyStreak = prevState.healthyStreak;
  let lastAction = prevState.lastAction;

  if (measuredFps < lowThreshold) {
    lowFpsStreak += 1;
    healthyStreak = 0;
    if (lowFpsStreak >= 2 && level < 3) {
      level = (level + 1) as ThermalGovernorState["throttledLevel"];
      lowFpsStreak = 0;
      lastAction = `thermal_step_down_${level}`;
    }
  } else if (measuredFps >= recoverThreshold) {
    healthyStreak += 1;
    lowFpsStreak = 0;
    if (healthyStreak >= 5 && level > 0) {
      level = (level - 1) as ThermalGovernorState["throttledLevel"];
      healthyStreak = 0;
      lastAction = `thermal_recover_${level}`;
    }
  } else {
    lowFpsStreak = Math.max(0, lowFpsStreak - 1);
  }

  const effectiveResolutionScale =
    level === 0
      ? baseScale
      : level === 1
        ? Number(Math.max(0.75, baseScale - 0.1).toFixed(2))
        : level === 2
          ? Number(Math.max(0.7, baseScale - 0.2).toFixed(2))
          : 0.68;

  const effectiveShadowQuality =
    level === 0
      ? baseShadows
      : level === 1
        ? stepDownShadow(baseShadows, 1)
        : "off";

  const effectiveParticlesEnabled = level >= 2 ? false : baseParticles;
  const effectiveRenderDistance =
    level >= 3 ? Math.max(2, baseRenderDist - 1) : baseRenderDist;

  return {
    throttledLevel: level,
    lowFpsStreak,
    healthyStreak,
    effectiveResolutionScale,
    effectiveShadowQuality,
    effectiveParticlesEnabled,
    effectiveRenderDistance,
    lastAction,
  };
}

export function canUseTextureProfile(
  profile: TextureProfileId,
  caps = detectDeviceCapabilities()
): { allowed: boolean; resolvedProfile: TextureProfileId; reasonEs?: string } {
  if (profile === "simplified" || profile === "normal") {
    return { allowed: true, resolvedProfile: profile };
  }
  if (profile === "vibrant_mid") {
    if (caps.tier === "low") {
      return {
        allowed: false,
        resolvedProfile: "simplified",
        reasonEs: "Vibrant Visual requiere un dispositivo de gama media o alta compatible.",
      };
    }
    return { allowed: true, resolvedProfile: "vibrant_mid" };
  }
  if (caps.tier === "low") {
    return {
      allowed: false,
      resolvedProfile: "simplified",
      reasonEs: "Vibrant Visual no está disponible en dispositivos de gama baja. Se recomienda Simplificado.",
    };
  }
  if (caps.tier === "mid") {
    return {
      allowed: true,
      resolvedProfile: "vibrant_mid",
      reasonEs: "Activado perfil especial Vibrant Visual optimizado para gama media.",
    };
  }
  return { allowed: true, resolvedProfile: "vibrant_visual" };
}
