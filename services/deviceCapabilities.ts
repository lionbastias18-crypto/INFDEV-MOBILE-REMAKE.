import { ChunkPresetId, TextureProfileId } from "../types";

export type DeviceTier = "low" | "mid" | "high";

export interface DeviceCapabilitiesReport {
  tier: DeviceTier;
  gpuRenderer: string;
  isSoftwareGL: boolean;
  isMobile: boolean;
  cores: number;
  memoryGb: number;
  maxTextureSize: number;
  webgl2: boolean;
  vibrantFullSupported: boolean;
  vibrantMidSupported: boolean;
  recommendedChunkPreset: ChunkPresetId;
  recommendedTextureProfile: TextureProfileId;
  summaryEs: string;
  summaryEn: string;
}

let cachedReport: DeviceCapabilitiesReport | null = null;

export function detectDeviceCapabilities(): DeviceCapabilitiesReport {
  if (cachedReport) return cachedReport;

  if (typeof window === "undefined" || typeof document === "undefined") {
    cachedReport = {
      tier: "mid",
      gpuRenderer: "Node/Headless",
      isSoftwareGL: false,
      isMobile: false,
      cores: 4,
      memoryGb: 4,
      maxTextureSize: 4096,
      webgl2: true,
      vibrantFullSupported: true,
      vibrantMidSupported: true,
      recommendedChunkPreset: "balanced",
      recommendedTextureProfile: "normal",
      summaryEs: "Perfil equilibrado recomendado.",
      summaryEn: "Balanced profile recommended.",
    };
    return cachedReport;
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores = typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number"
    ? navigator.hardwareConcurrency
    : 4;
  const memoryGb = typeof navigator !== "undefined" && typeof (navigator as any).deviceMemory === "number"
    ? (navigator as any).deviceMemory
    : isMobile ? 4 : 8;

  let gpuRenderer = "WebGL Standard";
  let isSoftwareGL = false;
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
      isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen|basic render/i.test(gpuRenderer);
    }
  } catch {}

  let tier: DeviceTier = "mid";
  if (isSoftwareGL || cores <= 2 || memoryGb <= 2 || maxTextureSize < 2048) {
    tier = "low";
  } else if (
    !isMobile &&
    cores >= 6 &&
    memoryGb >= 6 &&
    webgl2 &&
    maxTextureSize >= 4096
  ) {
    tier = "high";
  } else if (
    isMobile &&
    cores >= 8 &&
    memoryGb >= 6 &&
    webgl2 &&
    /adreno \(tm\) [67]|apple gpu|immortalis|mali-g7[6789]|mali-g8|xclipse/i.test(gpuRenderer)
  ) {
    tier = "high";
  } else {
    tier = "mid";
  }

  const vibrantFullSupported = tier === "high" && !isSoftwareGL;
  const vibrantMidSupported = tier !== "low" && !isSoftwareGL;

  const recommendedChunkPreset: ChunkPresetId =
    tier === "low" ? "low" : tier === "mid" ? "balanced" : "high";
  const recommendedTextureProfile: TextureProfileId =
    tier === "low"
      ? "simplified"
      : tier === "mid"
        ? "normal"
        : "vibrant_visual";

  const summaryEs =
    tier === "low"
      ? "Gama básica detectada: recomendamos Chunks Bajo y Texturas Simplificadas para fluidez estable."
      : tier === "mid"
        ? "Gama media detectada: recomendamos Chunks Equilibrado + Texturas Normal (compatible con Vibrant Visual Optimizado)."
        : "Gama alta detectada: compatible al 100% con Chunks Alto/Muy Alto y Vibrant Visual completo.";

  const summaryEn =
    tier === "low"
      ? "Entry hardware detected: Low chunks & Simplified textures recommended for smooth FPS."
      : tier === "mid"
        ? "Mid-range hardware detected: Balanced chunks & Normal textures (or Vibrant Mid) recommended."
        : "High-tier hardware detected: Full support for High chunks and full Vibrant Visual profile.";

  cachedReport = {
    tier,
    gpuRenderer,
    isSoftwareGL,
    isMobile,
    cores,
    memoryGb,
    maxTextureSize,
    webgl2,
    vibrantFullSupported,
    vibrantMidSupported,
    recommendedChunkPreset,
    recommendedTextureProfile,
    summaryEs,
    summaryEn,
  };

  return cachedReport;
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
  // vibrant_visual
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
