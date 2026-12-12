import { TextureProfileId } from "../types";

export interface TextureProfileConfig {
  id: TextureProfileId;
  nameEs: string;
  nameEn: string;
  descEs: string;
  descEn: string;
  requiresTier: "low" | "mid" | "high";
  noiseStrength: number; // 0.35 (simplified) to 1.25 (vibrant)
  saturationBoost: number; // 0.85 to 1.28
  contrastBoost: number; // 0.95 to 1.18
  waterOpacity: number;
  waterColor: string;
  materialModel: "lambert" | "standard_mid" | "standard_vibrant";
  roughnessDefault: number;
  metalnessOre: number;
  emissiveBoost: number;
  fogTint: string;
  sunIntensityBoost: number;
  ambientBoost: number;
}

export const TEXTURE_PROFILES: Record<TextureProfileId, TextureProfileConfig> = {
  simplified: {
    id: "simplified",
    nameEs: "Simplificado",
    nameEn: "Simplified",
    descEs: "Menor consumo de memoria, texturas limpias de bajo coste y máximo rendimiento.",
    descEn: "Lower memory footprint, crisp low-cost textures and peak frame rate.",
    requiresTier: "low",
    noiseStrength: 0.35,
    saturationBoost: 0.92,
    contrastBoost: 0.98,
    waterOpacity: 0.78,
    waterColor: "#2f64c8",
    materialModel: "lambert",
    roughnessDefault: 1.0,
    metalnessOre: 0.0,
    emissiveBoost: 0.85,
    fogTint: "#87ceeb",
    sunIntensityBoost: 1.0,
    ambientBoost: 1.05,
  },
  normal: {
    id: "normal",
    nameEs: "Normal",
    nameEn: "Normal",
    descEs: "Texturas detalladas clásicas y buena calidad visual recomendada para uso general.",
    descEn: "Detailed classic textures and balanced visual clarity for everyday play.",
    requiresTier: "low",
    noiseStrength: 1.0,
    saturationBoost: 1.04,
    contrastBoost: 1.04,
    waterOpacity: 0.7,
    waterColor: "#3b5ed9",
    materialModel: "lambert",
    roughnessDefault: 0.92,
    metalnessOre: 0.0,
    emissiveBoost: 1.0,
    fogTint: "#87ceeb",
    sunIntensityBoost: 1.05,
    ambientBoost: 1.0,
  },
  vibrant_mid: {
    id: "vibrant_mid",
    nameEs: "Vibrant Visual (Gama Media)",
    nameEn: "Vibrant Visual (Mid-Tier)",
    descEs: "Conserva la paleta vibrante, profundidad y brillo mejorado con sombreado optimizado para gama media.",
    descEn: "Preserves vibrant palette, depth and enhanced glow with mid-tier shader optimization.",
    requiresTier: "mid",
    noiseStrength: 1.15,
    saturationBoost: 1.24,
    contrastBoost: 1.13,
    waterOpacity: 0.62,
    waterColor: "#1d7cf2",
    materialModel: "standard_mid",
    roughnessDefault: 0.82,
    metalnessOre: 0.25,
    emissiveBoost: 1.32,
    fogTint: "#7dd3fc",
    sunIntensityBoost: 1.18,
    ambientBoost: 1.1,
  },
  vibrant_visual: {
    id: "vibrant_visual",
    nameEs: "Vibrant Visual",
    nameEn: "Vibrant Visual",
    descEs: "Colores intensos, materiales PBR optimizados, profundidad visual e iluminación cinematográfica.",
    descEn: "Rich vibrant colors, enhanced PBR materials, visual depth and atmospheric lighting.",
    requiresTier: "high",
    noiseStrength: 1.25,
    saturationBoost: 1.32,
    contrastBoost: 1.18,
    waterOpacity: 0.56,
    waterColor: "#0ea5e9",
    materialModel: "standard_vibrant",
    roughnessDefault: 0.72,
    metalnessOre: 0.42,
    emissiveBoost: 1.5,
    fogTint: "#67c8ff",
    sunIntensityBoost: 1.26,
    ambientBoost: 1.12,
  },
};

export function getTextureProfileConfig(profileId?: TextureProfileId): TextureProfileConfig {
  return TEXTURE_PROFILES[profileId || "normal"] || TEXTURE_PROFILES.normal;
}
