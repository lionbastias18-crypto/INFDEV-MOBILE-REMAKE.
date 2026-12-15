import { ChunkPresetId, PerformanceConfig } from "../types";

export interface ChunkPresetDefinition {
  id: ChunkPresetId;
  nameEs: string;
  nameEn: string;
  badgeEs: string;
  descEs: string;
  descEn: string;
  config: Omit<PerformanceConfig, "chunkPreset" | "textureProfile">;
}

export const CHUNK_PRESETS: Record<ChunkPresetId, ChunkPresetDefinition> = {
  very_low: {
    id: "very_low",
    nameEs: "Muy Bajo",
    nameEn: "Very Low",
    badgeEs: "AHORRO MÁXIMO",
    descEs: "Distancia mínima (2 chunks), carga progresiva suave y memoria ultra baja.",
    descEn: "Minimal view (2 chunks), gentle progressive streaming and ultra-low memory.",
    config: {
      renderDistance: 2,
      simulationDistance: 1,
      maxConcurrentChunks: 1,
      unloadMargin: 1,
      meshBudgetMs: 2.5,
      shadowQuality: "off",
      lightingQuality: "low",
      particlesEnabled: false,
      maxEntities: 8,
      effectsQuality: "low",
      reduceVisualEffects: true,
      ambientEffects: false,
      autoQuality: true,
    },
  },
  low: {
    id: "low",
    nameEs: "Bajo",
    nameEn: "Low",
    badgeEs: "LIGERO",
    descEs: "3 chunks de visión, descarga agresiva de chunks lejanos y 0 tirones.",
    descEn: "3 chunk radius, aggressive distant unloading and smooth mobile frame pacing.",
    config: {
      renderDistance: 3,
      simulationDistance: 2,
      maxConcurrentChunks: 1,
      unloadMargin: 1,
      meshBudgetMs: 3.5,
      shadowQuality: "off",
      lightingQuality: "low",
      particlesEnabled: true,
      maxEntities: 12,
      effectsQuality: "low",
      reduceVisualEffects: true,
      ambientEffects: false,
      autoQuality: true,
    },
  },
  balanced: {
    id: "balanced",
    nameEs: "Equilibrado",
    nameEn: "Balanced",
    badgeEs: "RECOMENDADO",
    descEs: "4 chunks progresivos, balance óptimo entre horizonte y estabilidad térmica.",
    descEn: "4 progressive chunks, optimal balance between horizon and thermal stability.",
    config: {
      renderDistance: 4,
      simulationDistance: 3,
      maxConcurrentChunks: 2,
      unloadMargin: 2,
      meshBudgetMs: 4.5,
      shadowQuality: "low",
      lightingQuality: "low",
      particlesEnabled: true,
      maxEntities: 18,
      effectsQuality: "low",
      reduceVisualEffects: false,
      ambientEffects: true,
      autoQuality: true,
    },
  },
  high: {
    id: "high",
    nameEs: "Alto",
    nameEn: "High",
    badgeEs: "HD",
    descEs: "6 chunks de visión, iluminación dinámica mejorada y más criaturas activas.",
    descEn: "6 chunk radius, enhanced dynamic lighting and higher entity density.",
    config: {
      renderDistance: 6,
      simulationDistance: 4,
      maxConcurrentChunks: 3,
      unloadMargin: 2,
      meshBudgetMs: 6.0,
      shadowQuality: "medium",
      lightingQuality: "high",
      particlesEnabled: true,
      maxEntities: 26,
      effectsQuality: "high",
      reduceVisualEffects: false,
      ambientEffects: true,
      autoQuality: false,
    },
  },
  very_high: {
    id: "very_high",
    nameEs: "Muy Alto",
    nameEn: "Very High",
    badgeEs: "ULTRA",
    descEs: "8 chunks de horizonte, sombras suaves, alta densidad y efectos completos.",
    descEn: "8 chunk horizon, soft shadows, rich entity simulation and full FX.",
    config: {
      renderDistance: 8,
      simulationDistance: 5,
      maxConcurrentChunks: 4,
      unloadMargin: 2,
      meshBudgetMs: 8.0,
      shadowQuality: "high",
      lightingQuality: "high",
      particlesEnabled: true,
      maxEntities: 36,
      effectsQuality: "high",
      reduceVisualEffects: false,
      ambientEffects: true,
      autoQuality: false,
    },
  },
  custom: {
    id: "custom",
    nameEs: "Personalizado",
    nameEn: "Custom",
    badgeEs: "MANUAL",
    descEs: "Ajusta manualmente distancia de chunks, simulación, presupuesto y sombras.",
    descEn: "Manually tune chunk distance, simulation radius, budget and shadows.",
    config: {
      renderDistance: 4,
      simulationDistance: 3,
      maxConcurrentChunks: 2,
      unloadMargin: 2,
      meshBudgetMs: 4.5,
      shadowQuality: "low",
      lightingQuality: "low",
      particlesEnabled: true,
      maxEntities: 18,
      effectsQuality: "low",
      reduceVisualEffects: false,
      ambientEffects: true,
      autoQuality: false,
    },
  },
};

export function applyChunkPreset(
  presetId: ChunkPresetId,
  prev?: PerformanceConfig
): PerformanceConfig {
  const def = CHUNK_PRESETS[presetId] || CHUNK_PRESETS.balanced;
  if (presetId === "custom" && prev) {
    return {
      ...prev,
      chunkPreset: "custom",
      qualityProfile: prev.qualityProfile || "custom",
    };
  }
  const targetFpsByPreset: Record<ChunkPresetId, 30 | 45 | 60> = {
    very_low: 30,
    low: 30,
    balanced: 45,
    high: 60,
    very_high: 60,
    custom: prev?.targetFps || 45,
  };
  const scaleByPreset: Record<ChunkPresetId, number> = {
    very_low: 0.75,
    low: 0.85,
    balanced: 1.0,
    high: 1.1,
    very_high: 1.2,
    custom: prev?.resolutionScale || 1.0,
  };
  return {
    ...def.config,
    chunkPreset: presetId,
    qualityProfile:
      presetId === "very_low" || presetId === "low"
        ? "low"
        : presetId === "balanced"
          ? "medium"
          : presetId === "high" || presetId === "very_high"
            ? "high"
            : "custom",
    targetFps: prev?.targetFps || targetFpsByPreset[presetId],
    resolutionScale: scaleByPreset[presetId],
    thermalProtection: prev?.thermalProtection ?? true,
    textureProfile: prev?.textureProfile || "normal",
  };
}
