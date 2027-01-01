/**
 * Real acoustic timeline extracted directly from:
 * public/assets/aistudio/Nueva_Dimensi_n_f413d686.mp3
 *
 * Measured via ffmpeg PCM decode + multi-band RMS / onset peak analysis:
 * - Exact duration: 203.592s (3:23.59)
 * - Estimated tempo: 130.54 BPM (beat period: 0.4596s)
 * - Energy envelope step: 0.5s (407 frames across the full track)
 * - Kick onset peaks: 236 verified timestamps
 */

export const WELCOME_AUDIO_SRC = "./assets/aistudio/Nueva_Dimensi_n_f413d686.mp3";
export const WELCOME_DURATION_SEC = 203.592;
export const WELCOME_BPM = 130.54;
export const WELCOME_BEAT_PERIOD_SEC = 0.4596;
export const WELCOME_ENVELOPE_STEP_SEC = 0.5;
export const WELCOME_SESSION_KEY = "infdev_cinematic_welcome_done_v1";

export type WelcomeSectionId =
  | "dawn_fade"
  | "intro_verse"
  | "intro_motif"
  | "prechorus_dev"
  | "riser_1"
  | "drop_1"
  | "drop_1_peak"
  | "verse_2_groove"
  | "tension_build"
  | "climax_1"
  | "bridge_vocals"
  | "drop_2"
  | "pre_finale"
  | "quiet_anticipation"
  | "grand_finale"
  | "outro_return"
  | "final_fade";

export interface WelcomeSectionDef {
  id: WelcomeSectionId;
  startSec: number;
  endSec: number;
  labelEs: string;
  labelEn: string;
  intensityTarget: number;
  skyTopHex: string;
  fogHex: string;
  sunHex: string;
  sunIntensity: number;
  ambientIntensity: number;
  logoVisible: boolean;
  logoScale: number;
  cameraOrbitMode:
    | "dawn_approach"
    | "valley_glide"
    | "island_rise"
    | "spiral_build"
    | "hero_reveal"
    | "canyon_swoop"
    | "twilight_village"
    | "portal_charge"
    | "portal_burst"
    | "golden_orbit"
    | "biome_flyover"
    | "aerial_pullback"
    | "still_converge"
    | "finale_celebration"
    | "menu_settle";
}

export const WELCOME_SECTIONS: readonly WelcomeSectionDef[] = [
  {
    id: "dawn_fade",
    startSec: 0.0,
    endSec: 2.24,
    labelEs: "Despertar",
    labelEn: "Awakening",
    intensityTarget: 0.12,
    skyTopHex: "#080d1d",
    fogHex: "#0d162d",
    sunHex: "#7dd3fc",
    sunIntensity: 0.35,
    ambientIntensity: 0.25,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "dawn_approach",
  },
  {
    id: "intro_verse",
    startSec: 2.24,
    endSec: 16.86,
    labelEs: "En la oscuridad",
    labelEn: "Into the dark",
    intensityTarget: 0.28,
    skyTopHex: "#0d1936",
    fogHex: "#14274c",
    sunHex: "#93c5fd",
    sunIntensity: 0.52,
    ambientIntensity: 0.38,
    logoVisible: true,
    logoScale: 0.78,
    cameraOrbitMode: "dawn_approach",
  },
  {
    id: "intro_motif",
    startSec: 16.86,
    endSec: 31.5,
    labelEs: "Primer horizonte",
    labelEn: "First horizon",
    intensityTarget: 0.36,
    skyTopHex: "#1e3a6e",
    fogHex: "#335c9c",
    sunHex: "#fde68a",
    sunIntensity: 0.85,
    ambientIntensity: 0.48,
    logoVisible: true,
    logoScale: 0.85,
    cameraOrbitMode: "island_rise",
  },
  {
    id: "prechorus_dev",
    startSec: 31.5,
    endSec: 46.06,
    labelEs: "Nuevas fronteras",
    labelEn: "New frontiers",
    intensityTarget: 0.45,
    skyTopHex: "#437fc7",
    fogHex: "#7cb4ea",
    sunHex: "#fff4d6",
    sunIntensity: 1.1,
    ambientIntensity: 0.58,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "valley_glide",
  },
  {
    id: "riser_1",
    startSec: 46.06,
    endSec: 61.12,
    labelEs: "Sube el ritmo",
    labelEn: "Feel the rise",
    intensityTarget: 0.62,
    skyTopHex: "#5b8dd9",
    fogHex: "#95c2f2",
    sunHex: "#ffe8b0",
    sunIntensity: 1.25,
    ambientIntensity: 0.62,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "spiral_build",
  },
  {
    id: "drop_1",
    startSec: 61.12,
    endSec: 76.32,
    labelEs: "Nueva Dimensión",
    labelEn: "New Dimension",
    intensityTarget: 0.78,
    skyTopHex: "#82bcf2",
    fogHex: "#9fd0fa",
    sunHex: "#fff4d6",
    sunIntensity: 1.4,
    ambientIntensity: 0.7,
    logoVisible: true,
    logoScale: 1.0,
    cameraOrbitMode: "hero_reveal",
  },
  {
    id: "drop_1_peak",
    startSec: 76.32,
    endSec: 88.8,
    labelEs: "Pulso Voxel",
    labelEn: "Voxel Pulse",
    intensityTarget: 0.85,
    skyTopHex: "#60a5fa",
    fogHex: "#93c5fd",
    sunHex: "#fef3c7",
    sunIntensity: 1.45,
    ambientIntensity: 0.72,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "canyon_swoop",
  },
  {
    id: "verse_2_groove",
    startSec: 88.8,
    endSec: 105.5,
    labelEs: "Luces del mundo",
    labelEn: "World lights",
    intensityTarget: 0.56,
    skyTopHex: "#2c2b63",
    fogHex: "#433878",
    sunHex: "#f59e0b",
    sunIntensity: 0.88,
    ambientIntensity: 0.45,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "twilight_village",
  },
  {
    id: "tension_build",
    startSec: 105.5,
    endSec: 112.62,
    labelEs: "Más fuerte",
    labelEn: "Stronger",
    intensityTarget: 0.72,
    skyTopHex: "#1b1035",
    fogHex: "#32165c",
    sunHex: "#c084fc",
    sunIntensity: 0.8,
    ambientIntensity: 0.36,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "portal_charge",
  },
  {
    id: "climax_1",
    startSec: 112.62,
    endSec: 138.0,
    labelEs: "Dimensión Total",
    labelEn: "Full Dimension",
    intensityTarget: 0.96,
    skyTopHex: "#76b9f5",
    fogHex: "#a5d8ff",
    sunHex: "#fff7db",
    sunIntensity: 1.55,
    ambientIntensity: 0.78,
    logoVisible: true,
    logoScale: 1.08,
    cameraOrbitMode: "portal_burst",
  },
  {
    id: "bridge_vocals",
    startSec: 138.0,
    endSec: 149.26,
    labelEs: "Siente la vibración",
    labelEn: "Feel the vibration",
    intensityTarget: 0.42,
    skyTopHex: "#e59a66",
    fogHex: "#f0c092",
    sunHex: "#ffedd5",
    sunIntensity: 1.05,
    ambientIntensity: 0.56,
    logoVisible: true,
    logoScale: 0.9,
    cameraOrbitMode: "golden_orbit",
  },
  {
    id: "drop_2",
    startSec: 149.26,
    endSec: 164.0,
    labelEs: "Horizontes Infinitos",
    labelEn: "Infinite Horizons",
    intensityTarget: 0.88,
    skyTopHex: "#6ab3f5",
    fogHex: "#9ed0fc",
    sunHex: "#fff4d6",
    sunIntensity: 1.48,
    ambientIntensity: 0.72,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "biome_flyover",
  },
  {
    id: "pre_finale",
    startSec: 164.0,
    endSec: 171.4,
    labelEs: "Ascenso",
    labelEn: "Ascent",
    intensityTarget: 0.6,
    skyTopHex: "#436fa8",
    fogHex: "#6a93c7",
    sunHex: "#fde68a",
    sunIntensity: 1.15,
    ambientIntensity: 0.58,
    logoVisible: false,
    logoScale: 0.0,
    cameraOrbitMode: "aerial_pullback",
  },
  {
    id: "quiet_anticipation",
    startSec: 171.4,
    endSec: 178.52,
    labelEs: "Un nuevo comienzo",
    labelEn: "A new beginning",
    intensityTarget: 0.34,
    skyTopHex: "#182d57",
    fogHex: "#28467a",
    sunHex: "#bae6fd",
    sunIntensity: 0.7,
    ambientIntensity: 0.44,
    logoVisible: true,
    logoScale: 0.86,
    cameraOrbitMode: "still_converge",
  },
  {
    id: "grand_finale",
    startSec: 178.52,
    endSec: 193.5,
    labelEs: "INFDEV MOBILE",
    labelEn: "INFDEV MOBILE",
    intensityTarget: 1.0,
    skyTopHex: "#82bcf2",
    fogHex: "#b2dcfb",
    sunHex: "#fffbeb",
    sunIntensity: 1.62,
    ambientIntensity: 0.8,
    logoVisible: true,
    logoScale: 1.12,
    cameraOrbitMode: "finale_celebration",
  },
  {
    id: "outro_return",
    startSec: 193.5,
    endSec: 201.4,
    labelEs: "Bienvenido",
    labelEn: "Welcome",
    intensityTarget: 0.48,
    skyTopHex: "#82bcf2",
    fogHex: "#9ecbf5",
    sunHex: "#fff4d6",
    sunIntensity: 1.25,
    ambientIntensity: 0.65,
    logoVisible: true,
    logoScale: 1.0,
    cameraOrbitMode: "menu_settle",
  },
  {
    id: "final_fade",
    startSec: 201.4,
    endSec: 203.592,
    labelEs: "INFDEV MOBILE",
    labelEn: "INFDEV MOBILE",
    intensityTarget: 0.08,
    skyTopHex: "#82bcf2",
    fogHex: "#9ecbf5",
    sunHex: "#fff4d6",
    sunIntensity: 1.2,
    ambientIntensity: 0.62,
    logoVisible: true,
    logoScale: 1.0,
    cameraOrbitMode: "menu_settle",
  },
];

// Real major percussive impact timestamps measured directly from MP3 PCM
export const WELCOME_MAJOR_DROPS: readonly number[] = [
  2.24, 61.12, 76.32, 90.64, 112.62, 126.6, 149.26, 178.52, 192.24, 200.54,
];

// Real measured 0.5s normalized RMS envelope (0..1)
export const WELCOME_RMS_ENV: readonly number[] = [
  0.003, 0.017, 0.05, 0.104, 0.421, 0.291, 0.309, 0.255, 0.283, 0.266, 0.313, 0.233, 0.258, 0.27, 0.243, 0.262, 0.279, 0.285,
  0.279, 0.292, 0.289, 0.234, 0.301, 0.279, 0.298, 0.263, 0.242, 0.277, 0.279, 0.266, 0.149, 0.172, 0.175, 0.312, 0.36, 0.313,
  0.279, 0.262, 0.246, 0.265, 0.259, 0.255, 0.242, 0.266, 0.269, 0.283, 0.308, 0.312, 0.398, 0.368, 0.333, 0.324, 0.325, 0.294,
  0.326, 0.313, 0.306, 0.315, 0.315, 0.323, 0.278, 0.287, 0.301, 0.653, 0.375, 0.32, 0.362, 0.364, 0.374, 0.373, 0.415, 0.361,
  0.318, 0.352, 0.343, 0.335, 0.352, 0.353, 0.339, 0.367, 0.339, 0.377, 0.375, 0.388, 0.391, 0.367, 0.323, 0.343, 0.358, 0.367,
  0.351, 0.36, 0.601, 0.455, 0.363, 0.338, 0.35, 0.346, 0.305, 0.333, 0.355, 0.279, 0.321, 0.3, 0.301, 0.354, 0.372, 0.345,
  0.287, 0.323, 0.367, 0.371, 0.347, 0.321, 0.344, 0.314, 0.388, 0.293, 0.288, 0.216, 0.152, 0.231, 0.481, 0.519, 0.524, 0.544,
  0.499, 0.565, 0.514, 0.492, 0.488, 0.548, 0.509, 0.506, 0.507, 0.53, 0.522, 0.539, 0.522, 0.538, 0.513, 0.472, 0.504, 0.468,
  0.501, 0.493, 0.518, 0.487, 0.546, 0.415, 0.213, 0.482, 0.585, 0.542, 0.549, 0.561, 0.565, 0.564, 0.586, 0.584, 0.591, 0.589,
  0.612, 0.592, 0.575, 0.547, 0.561, 0.547, 0.535, 0.552, 0.558, 0.59, 0.577, 0.612, 0.58, 0.579, 0.556, 0.381, 0.271, 0.264,
  0.302, 0.502, 0.51, 0.541, 0.477, 0.539, 0.514, 0.478, 0.483, 0.482, 0.48, 0.467, 0.515, 0.492, 0.545, 0.52, 0.55, 0.527,
  0.475, 0.415, 0.497, 0.484, 0.478, 0.48, 0.494, 0.531, 0.487, 0.514, 0.515, 0.489, 0.651, 0.312, 0.372, 0.299, 0.296, 0.288,
  0.312, 0.29, 0.336, 0.313, 0.322, 0.271, 0.207, 0.204, 0.295, 0.723, 0.708, 0.746, 0.725, 0.747, 0.714, 0.637, 0.692, 0.673,
  0.714, 0.689, 0.738, 0.722, 0.727, 0.768, 0.704, 0.763, 0.734, 0.726, 0.681, 0.67, 0.697, 0.698, 0.698, 0.721, 0.728, 0.802,
  0.834, 0.855, 0.724, 0.639, 0.691, 0.692, 0.72, 0.689, 0.727, 0.747, 0.738, 0.752, 0.708, 0.705, 0.651, 0.678, 0.68, 0.699,
  0.718, 0.75, 0.747, 0.727, 0.737, 0.712, 0.554, 0.544, 0.56, 0.561, 0.52, 0.508, 0.522, 0.466, 0.559, 0.4, 0.37, 0.357,
  0.352, 0.341, 0.351, 0.364, 0.346, 0.398, 0.388, 0.379, 0.399, 0.369, 0.701, 0.619, 0.618, 0.623, 0.641, 0.654, 0.63, 0.648,
  0.649, 0.679, 0.642, 0.648, 0.628, 0.666, 0.623, 0.616, 0.649, 0.638, 0.601, 0.684, 0.66, 0.612, 0.632, 0.66, 0.668, 0.676,
  0.743, 0.718, 0.709, 0.666, 0.546, 0.49, 0.492, 0.482, 0.532, 0.512, 0.525, 0.554, 0.557, 0.576, 0.566, 0.535, 0.634, 0.628,
  0.522, 0.407, 0.378, 0.356, 0.338, 0.267, 0.312, 0.326, 0.34, 0.322, 0.305, 0.36, 0.345, 0.29, 0.238, 0.862, 0.769, 0.768,
  0.75, 0.727, 0.764, 0.775, 0.776, 0.771, 0.801, 0.781, 0.805, 0.793, 0.812, 0.802, 0.758, 0.763, 0.759, 0.741, 0.788, 0.805,
  0.82, 0.742, 0.773, 0.818, 0.781, 0.755, 0.768, 0.777, 0.855, 0.574, 0.532, 0.528, 0.617, 0.637, 0.665, 0.585, 0.339, 0.33,
  0.354, 0.279, 0.263, 0.309, 0.502, 0.856, 0.544, 0.351, 0.174, 0.053, 0.02
];

// Real measured 0.5s normalized low/bass envelope (<160Hz, 0..1)
export const WELCOME_BASS_ENV: readonly number[] = [
  0.0, 0.0, 0.0, 0.049, 0.383, 0.19, 0.13, 0.077, 0.117, 0.124, 0.135, 0.074, 0.056, 0.044, 0.033, 0.045, 0.089, 0.079,
  0.056, 0.083, 0.077, 0.047, 0.055, 0.046, 0.067, 0.041, 0.032, 0.036, 0.034, 0.015, 0.014, 0.043, 0.045, 0.145, 0.224, 0.163,
  0.122, 0.076, 0.03, 0.039, 0.049, 0.03, 0.026, 0.03, 0.038, 0.092, 0.103, 0.09, 0.249, 0.258, 0.205, 0.182, 0.131, 0.106,
  0.085, 0.066, 0.076, 0.06, 0.041, 0.061, 0.055, 0.027, 0.089, 0.614, 0.25, 0.22, 0.194, 0.223, 0.221, 0.202, 0.28, 0.204,
  0.164, 0.209, 0.169, 0.168, 0.153, 0.193, 0.22, 0.24, 0.213, 0.217, 0.203, 0.232, 0.228, 0.213, 0.16, 0.193, 0.157, 0.148,
  0.165, 0.194, 0.469, 0.405, 0.273, 0.166, 0.154, 0.14, 0.108, 0.114, 0.084, 0.072, 0.086, 0.095, 0.092, 0.088, 0.092, 0.075,
  0.056, 0.062, 0.049, 0.04, 0.016, 0.013, 0.008, 0.008, 0.004, 0.004, 0.005, 0.002, 0.001, 0.097, 0.416, 0.417, 0.456, 0.446,
  0.413, 0.465, 0.435, 0.407, 0.406, 0.435, 0.426, 0.405, 0.399, 0.417, 0.433, 0.425, 0.426, 0.429, 0.432, 0.35, 0.376, 0.341,
  0.387, 0.364, 0.414, 0.384, 0.374, 0.288, 0.064, 0.39, 0.503, 0.423, 0.425, 0.472, 0.459, 0.463, 0.489, 0.49, 0.478, 0.505,
  0.521, 0.486, 0.481, 0.449, 0.479, 0.427, 0.413, 0.444, 0.456, 0.476, 0.477, 0.52, 0.485, 0.499, 0.467, 0.274, 0.094, 0.07,
  0.099, 0.416, 0.415, 0.432, 0.387, 0.453, 0.407, 0.396, 0.388, 0.366, 0.388, 0.367, 0.417, 0.352, 0.407, 0.422, 0.438, 0.444,
  0.366, 0.313, 0.375, 0.384, 0.345, 0.379, 0.377, 0.382, 0.378, 0.409, 0.398, 0.345, 0.541, 0.173, 0.176, 0.103, 0.096, 0.051,
  0.039, 0.018, 0.009, 0.008, 0.008, 0.006, 0.002, 0.007, 0.001, 0.616, 0.645, 0.67, 0.655, 0.687, 0.643, 0.574, 0.612, 0.58,
  0.619, 0.614, 0.683, 0.645, 0.642, 0.694, 0.648, 0.693, 0.677, 0.652, 0.613, 0.573, 0.612, 0.619, 0.624, 0.637, 0.655, 0.764,
  0.78, 0.798, 0.659, 0.547, 0.602, 0.617, 0.621, 0.577, 0.61, 0.662, 0.672, 0.666, 0.622, 0.614, 0.522, 0.543, 0.58, 0.617,
  0.638, 0.656, 0.686, 0.629, 0.642, 0.648, 0.431, 0.387, 0.392, 0.385, 0.302, 0.323, 0.335, 0.32, 0.511, 0.331, 0.222, 0.153,
  0.026, 0.025, 0.027, 0.071, 0.048, 0.023, 0.028, 0.04, 0.025, 0.023, 0.609, 0.5, 0.54, 0.541, 0.56, 0.566, 0.531, 0.571,
  0.579, 0.615, 0.565, 0.573, 0.537, 0.582, 0.529, 0.535, 0.558, 0.556, 0.549, 0.602, 0.603, 0.509, 0.548, 0.582, 0.595, 0.603,
  0.658, 0.658, 0.633, 0.602, 0.473, 0.43, 0.417, 0.421, 0.445, 0.438, 0.458, 0.511, 0.492, 0.475, 0.482, 0.476, 0.581, 0.568,
  0.465, 0.294, 0.251, 0.234, 0.064, 0.044, 0.049, 0.049, 0.03, 0.023, 0.032, 0.032, 0.017, 0.078, 0.098, 0.779, 0.7, 0.702,
  0.687, 0.656, 0.701, 0.691, 0.716, 0.693, 0.742, 0.713, 0.72, 0.713, 0.72, 0.725, 0.677, 0.693, 0.68, 0.685, 0.711, 0.742,
  0.748, 0.657, 0.706, 0.741, 0.721, 0.679, 0.658, 0.696, 0.819, 0.545, 0.509, 0.482, 0.562, 0.589, 0.619, 0.505, 0.207, 0.103,
  0.096, 0.107, 0.097, 0.086, 0.269, 0.841, 0.524, 0.321, 0.152, 0.041, 0.016
];

// Real measured 0.5s normalized mid envelope (220-2000Hz, 0..1)
export const WELCOME_MID_ENV: readonly number[] = [
  0.006, 0.042, 0.121, 0.194, 0.285, 0.466, 0.598, 0.542, 0.561, 0.508, 0.644, 0.487, 0.564, 0.573, 0.503, 0.597, 0.591, 0.614,
  0.593, 0.595, 0.575, 0.497, 0.644, 0.587, 0.626, 0.559, 0.541, 0.617, 0.621, 0.62, 0.347, 0.333, 0.344, 0.537, 0.567, 0.562,
  0.533, 0.548, 0.554, 0.595, 0.563, 0.572, 0.543, 0.6, 0.601, 0.557, 0.6, 0.653, 0.644, 0.538, 0.557, 0.544, 0.64, 0.608,
  0.699, 0.673, 0.637, 0.672, 0.675, 0.674, 0.578, 0.611, 0.557, 0.375, 0.563, 0.46, 0.66, 0.61, 0.637, 0.694, 0.581, 0.627,
  0.607, 0.566, 0.559, 0.557, 0.707, 0.583, 0.493, 0.504, 0.506, 0.657, 0.68, 0.59, 0.618, 0.602, 0.58, 0.556, 0.726, 0.731,
  0.64, 0.613, 0.586, 0.446, 0.503, 0.637, 0.71, 0.703, 0.637, 0.704, 0.766, 0.562, 0.69, 0.652, 0.648, 0.803, 0.848, 0.781,
  0.643, 0.689, 0.804, 0.884, 0.842, 0.755, 0.722, 0.639, 0.912, 0.635, 0.6, 0.448, 0.327, 0.378, 0.359, 0.467, 0.413, 0.512,
  0.467, 0.502, 0.433, 0.473, 0.461, 0.591, 0.501, 0.527, 0.535, 0.552, 0.485, 0.57, 0.506, 0.528, 0.485, 0.566, 0.565, 0.603,
  0.564, 0.59, 0.539, 0.518, 0.705, 0.512, 0.377, 0.425, 0.519, 0.598, 0.644, 0.578, 0.597, 0.579, 0.591, 0.573, 0.577, 0.535,
  0.563, 0.625, 0.631, 0.557, 0.534, 0.584, 0.617, 0.621, 0.585, 0.605, 0.56, 0.603, 0.55, 0.551, 0.523, 0.51, 0.524, 0.511,
  0.564, 0.417, 0.478, 0.541, 0.494, 0.471, 0.57, 0.43, 0.435, 0.592, 0.474, 0.469, 0.591, 0.623, 0.628, 0.54, 0.618, 0.517,
  0.545, 0.477, 0.629, 0.536, 0.56, 0.537, 0.549, 0.697, 0.478, 0.58, 0.573, 0.713, 0.643, 0.586, 0.679, 0.601, 0.589, 0.656,
  0.726, 0.666, 0.818, 0.76, 0.749, 0.505, 0.449, 0.428, 0.681, 0.53, 0.484, 0.552, 0.523, 0.476, 0.505, 0.5, 0.531, 0.573,
  0.588, 0.514, 0.466, 0.508, 0.575, 0.554, 0.467, 0.479, 0.487, 0.529, 0.521, 0.593, 0.552, 0.541, 0.512, 0.565, 0.535, 0.354,
  0.432, 0.509, 0.564, 0.584, 0.598, 0.592, 0.589, 0.645, 0.64, 0.56, 0.576, 0.556, 0.598, 0.585, 0.682, 0.666, 0.593, 0.571,
  0.593, 0.639, 0.527, 0.587, 0.579, 0.564, 0.616, 0.734, 0.761, 0.819, 0.848, 0.799, 0.745, 0.647, 0.454, 0.463, 0.638, 0.719,
  0.807, 0.779, 0.81, 0.81, 0.782, 0.878, 0.886, 0.853, 0.893, 0.837, 0.549, 0.645, 0.584, 0.564, 0.562, 0.593, 0.615, 0.572,
  0.496, 0.55, 0.559, 0.546, 0.592, 0.635, 0.602, 0.569, 0.601, 0.6, 0.467, 0.573, 0.514, 0.629, 0.582, 0.573, 0.583, 0.582,
  0.651, 0.587, 0.59, 0.504, 0.483, 0.443, 0.478, 0.444, 0.559, 0.511, 0.467, 0.364, 0.519, 0.706, 0.561, 0.5, 0.516, 0.621,
  0.472, 0.63, 0.645, 0.59, 0.764, 0.572, 0.718, 0.764, 0.815, 0.768, 0.688, 0.838, 0.814, 0.546, 0.431, 0.573, 0.582, 0.539,
  0.511, 0.591, 0.539, 0.634, 0.543, 0.639, 0.565, 0.584, 0.649, 0.659, 0.74, 0.648, 0.634, 0.576, 0.609, 0.524, 0.634, 0.575,
  0.603, 0.633, 0.564, 0.621, 0.547, 0.632, 0.682, 0.661, 0.452, 0.403, 0.377, 0.499, 0.526, 0.472, 0.515, 0.606, 0.561, 0.679,
  0.746, 0.542, 0.53, 0.65, 0.908, 0.335, 0.356, 0.323, 0.198, 0.077, 0.029
];

// Real measured 0.5s normalized high envelope (>2500Hz, 0..1)
export const WELCOME_HIGH_ENV: readonly number[] = [
  0.002, 0.018, 0.06, 0.111, 0.084, 0.288, 0.461, 0.445, 0.382, 0.324, 0.381, 0.367, 0.465, 0.633, 0.629, 0.398, 0.47, 0.482,
  0.638, 0.559, 0.692, 0.438, 0.599, 0.645, 0.66, 0.562, 0.376, 0.527, 0.498, 0.409, 0.172, 0.242, 0.28, 0.311, 0.299, 0.413,
  0.393, 0.353, 0.403, 0.393, 0.354, 0.417, 0.374, 0.409, 0.376, 0.348, 0.456, 0.445, 0.471, 0.493, 0.505, 0.502, 0.517, 0.522,
  0.645, 0.653, 0.565, 0.658, 0.71, 0.719, 0.683, 0.743, 0.743, 0.308, 0.442, 0.444, 0.486, 0.461, 0.55, 0.434, 0.521, 0.598,
  0.41, 0.454, 0.725, 0.587, 0.57, 0.598, 0.5, 0.461, 0.552, 0.547, 0.553, 0.661, 0.714, 0.595, 0.571, 0.564, 0.489, 0.686,
  0.657, 0.752, 0.543, 0.334, 0.359, 0.375, 0.377, 0.377, 0.413, 0.407, 0.596, 0.6, 0.371, 0.339, 0.355, 0.517, 0.514, 0.535,
  0.521, 0.769, 0.798, 0.502, 0.427, 0.511, 0.931, 0.903, 0.655, 0.777, 0.825, 0.611, 0.407, 0.356, 0.372, 0.388, 0.329, 0.323,
  0.433, 0.345, 0.373, 0.305, 0.358, 0.384, 0.379, 0.432, 0.547, 0.342, 0.408, 0.372, 0.493, 0.447, 0.48, 0.485, 0.39, 0.433,
  0.346, 0.431, 0.436, 0.463, 0.478, 0.496, 0.448, 0.305, 0.511, 0.457, 0.59, 0.447, 0.531, 0.453, 0.52, 0.475, 0.478, 0.5,
  0.594, 0.616, 0.597, 0.646, 0.472, 0.582, 0.524, 0.583, 0.461, 0.555, 0.495, 0.55, 0.562, 0.523, 0.562, 0.495, 0.554, 0.542,
  0.635, 0.331, 0.383, 0.344, 0.338, 0.34, 0.255, 0.441, 0.417, 0.411, 0.319, 0.361, 0.336, 0.463, 0.433, 0.464, 0.43, 0.309,
  0.493, 0.345, 0.401, 0.431, 0.673, 0.512, 0.592, 0.558, 0.583, 0.519, 0.498, 0.449, 0.358, 0.373, 0.407, 0.494, 0.344, 0.326,
  0.448, 0.506, 0.366, 0.353, 0.558, 0.839, 0.528, 0.521, 0.575, 0.428, 0.504, 0.474, 0.577, 0.503, 0.462, 0.572, 0.498, 0.618,
  0.476, 0.515, 0.419, 0.508, 0.471, 0.499, 0.481, 0.458, 0.455, 0.397, 0.557, 0.515, 0.516, 0.477, 0.501, 0.399, 0.463, 0.288,
  0.338, 0.356, 0.327, 0.411, 0.35, 0.43, 0.354, 0.458, 0.415, 0.357, 0.41, 0.369, 0.412, 0.322, 0.467, 0.458, 0.416, 0.38,
  0.426, 0.36, 0.378, 0.41, 0.452, 0.423, 0.419, 0.395, 0.405, 0.461, 0.488, 0.503, 0.528, 0.45, 0.396, 0.478, 0.672, 0.567,
  0.636, 0.647, 0.581, 0.6, 0.611, 0.729, 0.713, 0.669, 0.718, 0.76, 0.392, 0.558, 0.423, 0.407, 0.359, 0.407, 0.383, 0.381,
  0.365, 0.373, 0.371, 0.375, 0.441, 0.405, 0.418, 0.417, 0.405, 0.381, 0.361, 0.382, 0.381, 0.412, 0.39, 0.431, 0.408, 0.419,
  0.404, 0.562, 0.442, 0.345, 0.237, 0.329, 0.344, 0.306, 0.318, 0.222, 0.259, 0.143, 0.303, 0.276, 0.281, 0.304, 0.281, 0.25,
  0.449, 0.407, 0.353, 0.313, 0.431, 0.498, 0.379, 0.314, 0.338, 0.382, 0.483, 0.487, 0.529, 0.428, 0.289, 0.196, 0.239, 0.219,
  0.189, 0.254, 0.207, 0.28, 0.154, 0.312, 0.186, 0.267, 0.22, 0.288, 0.314, 0.35, 0.291, 0.241, 0.263, 0.168, 0.277, 0.168,
  0.342, 0.358, 0.334, 0.361, 0.315, 0.392, 0.361, 0.364, 0.18, 0.166, 0.199, 0.219, 0.187, 0.191, 0.244, 0.231, 0.224, 0.421,
  0.395, 0.368, 0.357, 0.62, 0.6, 0.241, 0.307, 0.264, 0.16, 0.065, 0.021
];

// Real measured kick onset timestamps (seconds) from MP3 PCM
export const WELCOME_KICK_PEAKS: readonly number[] = [
  2.24, 2.98, 16.86, 24.22, 31.5, 32.88, 33.82, 35.02, 39.72, 40.6, 46.06, 46.84, 61.12, 61.6, 62.06, 62.52, 62.98, 63.44,
  63.9, 64.36, 64.82, 65.28, 65.74, 66.2, 66.66, 67.12, 67.58, 68.04, 68.5, 68.96, 69.42, 69.88, 70.34, 70.8, 71.26, 71.72,
  72.18, 72.64, 73.1, 73.56, 74.02, 74.48, 75.42, 75.88, 76.32, 76.82, 77.26, 77.74, 78.18, 78.66, 79.1, 79.58, 80.1, 80.5,
  81.16, 81.6, 82.34, 83.02, 83.68, 84.18, 84.56, 85.1, 85.58, 86.02, 86.5, 86.94, 87.46, 87.86, 88.38, 90.64, 91.04, 91.5,
  91.96, 92.42, 92.88, 93.34, 93.8, 94.26, 94.72, 95.2, 95.64, 96.1, 96.56, 97.02, 97.48, 97.96, 98.4, 98.86, 99.32, 99.78,
  100.24, 100.72, 101.16, 101.62, 102.08, 102.54, 103.0, 103.46, 103.92, 104.38, 104.84, 105.3, 112.62, 113.0, 113.54, 114.0, 114.46, 115.38,
  115.82, 116.28, 116.66, 117.24, 117.74, 118.18, 118.58, 119.56, 120.02, 120.48, 120.88, 121.4, 121.78, 122.24, 122.7, 123.16, 123.62, 124.08,
  124.54, 125.06, 125.52, 126.14, 126.6, 127.16, 127.72, 128.2, 128.58, 129.12, 129.64, 130.1, 130.56, 130.94, 131.36, 131.86, 132.32, 132.78,
  133.24, 133.7, 134.14, 134.62, 135.02, 135.4, 135.8, 136.36, 136.9, 137.36, 137.82, 138.74, 139.18, 139.64, 140.1, 140.56, 141.02, 141.48,
  142.0, 142.44, 143.16, 149.26, 149.7, 150.16, 150.62, 151.08, 151.54, 152.06, 152.46, 152.9, 153.44, 154.06, 154.72, 155.2, 155.72, 156.34,
  156.8, 157.26, 157.78, 158.4, 158.86, 159.32, 159.78, 160.22, 160.76, 161.22, 161.68, 162.3, 162.84, 163.22, 163.9, 164.28, 166.14, 168.9,
  169.54, 170.02, 171.0, 178.52, 178.9, 179.36, 179.84, 180.22, 180.58, 181.02, 181.48, 181.98, 182.42, 182.92, 183.32, 183.8, 184.24, 184.7,
  185.46, 186.2, 186.72, 187.48, 187.88, 189.12, 189.56, 190.18, 190.64, 191.14, 191.56, 192.24, 192.7, 193.22, 193.78, 194.38, 194.98, 200.54,
  200.96, 201.46
];

// Corresponding normalized onset strengths (0..1)
export const WELCOME_KICK_STRENGTHS: readonly number[] = [
  0.282, 0.092, 0.11, 0.114, 0.152, 0.152, 0.108, 0.128, 0.111, 0.097, 0.13, 0.103, 0.479, 0.267, 0.288, 0.346, 0.372, 0.282,
  0.418, 0.363, 0.361, 0.268, 0.355, 0.285, 0.407, 0.283, 0.429, 0.291, 0.422, 0.265, 0.448, 0.276, 0.463, 0.256, 0.483, 0.39,
  0.484, 0.295, 0.473, 0.277, 0.53, 0.329, 0.096, 0.204, 0.278, 0.16, 0.173, 0.209, 0.104, 0.168, 0.118, 0.154, 0.127, 0.175,
  0.13, 0.14, 0.193, 0.118, 0.277, 0.167, 0.146, 0.231, 0.121, 0.238, 0.1, 0.247, 0.133, 0.217, 0.123, 0.497, 0.177, 0.271,
  0.16, 0.289, 0.246, 0.225, 0.193, 0.209, 0.196, 0.14, 0.162, 0.216, 0.247, 0.215, 0.176, 0.201, 0.255, 0.238, 0.229, 0.244,
  0.299, 0.16, 0.266, 0.223, 0.301, 0.224, 0.258, 0.196, 0.209, 0.263, 0.223, 0.33, 0.689, 0.253, 0.224, 0.15, 0.16, 0.365,
  0.18, 0.162, 0.195, 0.14, 0.14, 0.157, 0.213, 0.125, 0.155, 0.164, 0.138, 0.163, 0.198, 0.123, 0.142, 0.228, 0.278, 0.17,
  0.252, 0.146, 0.155, 0.248, 0.502, 0.217, 0.149, 0.208, 0.159, 0.179, 0.203, 0.187, 0.204, 0.168, 0.152, 0.24, 0.225, 0.34,
  0.36, 0.273, 0.265, 0.147, 0.133, 0.187, 0.175, 0.287, 0.325, 0.243, 0.184, 0.12, 0.257, 0.212, 0.387, 0.381, 0.281, 0.218,
  0.189, 0.267, 0.099, 0.251, 0.231, 0.241, 0.168, 0.15, 0.152, 0.153, 0.145, 0.142, 0.148, 0.12, 0.109, 0.131, 0.137, 0.132,
  0.152, 0.145, 0.146, 0.203, 0.167, 0.162, 0.163, 0.229, 0.12, 0.125, 0.117, 0.112, 0.136, 0.225, 0.282, 0.206, 0.126, 0.104,
  0.096, 0.095, 0.121, 0.753, 0.332, 0.145, 0.15, 0.203, 0.235, 0.142, 0.129, 0.113, 0.257, 0.13, 0.231, 0.134, 0.164, 0.161,
  0.19, 0.234, 0.227, 0.169, 0.181, 0.15, 0.184, 0.156, 0.165, 0.172, 0.18, 0.409, 0.179, 0.216, 0.127, 0.151, 0.141, 0.449,
  0.191, 0.151
];

export interface WelcomeAudioSample {
  timeSec: number;
  progress: number;
  rms: number;
  bass: number;
  mid: number;
  high: number;
  beatPulse: number;
  majorDropPulse: number;
  lastKickIndex: number;
  section: WelcomeSectionDef;
  sectionProgress: number;
  fadeOutAlpha: number;
}

function sampleEnvelope(arr: readonly number[], t: number): number {
  if (arr.length === 0) return 0;
  const f = Math.max(0, Math.min(arr.length - 1.0001, t / WELCOME_ENVELOPE_STEP_SEC));
  const i0 = Math.floor(f);
  const i1 = Math.min(arr.length - 1, i0 + 1);
  const frac = f - i0;
  return arr[i0] * (1 - frac) + arr[i1] * frac;
}

function findLastPeakIndex(peaks: readonly number[], t: number): number {
  let lo = 0;
  let hi = peaks.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (peaks[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function getWelcomeSection(timeSec: number): WelcomeSectionDef {
  const t = Math.max(0, Math.min(WELCOME_DURATION_SEC, timeSec));
  for (let i = 0; i < WELCOME_SECTIONS.length; i++) {
    const s = WELCOME_SECTIONS[i];
    if (t >= s.startSec && t < s.endSec) return s;
  }
  return WELCOME_SECTIONS[WELCOME_SECTIONS.length - 1];
}

export function sampleWelcomeAudioState(rawTimeSec: number): WelcomeAudioSample {
  const t = Math.max(0, Math.min(WELCOME_DURATION_SEC, Number.isFinite(rawTimeSec) ? rawTimeSec : 0));
  const section = getWelcomeSection(t);
  const span = Math.max(0.001, section.endSec - section.startSec);
  const sectionProgress = Math.max(0, Math.min(1, (t - section.startSec) / span));

  const rms = sampleEnvelope(WELCOME_RMS_ENV, t);
  const bass = sampleEnvelope(WELCOME_BASS_ENV, t);
  const mid = sampleEnvelope(WELCOME_MID_ENV, t);
  const high = sampleEnvelope(WELCOME_HIGH_ENV, t);

  const lastKickIndex = findLastPeakIndex(WELCOME_KICK_PEAKS, t);
  let beatPulse = 0;
  if (lastKickIndex >= 0) {
    const dt = t - WELCOME_KICK_PEAKS[lastKickIndex];
    if (dt >= 0 && dt < 0.42) {
      const strength = Math.min(1.0, (WELCOME_KICK_STRENGTHS[lastKickIndex] || 0.25) * 2.1);
      beatPulse = Math.exp(-dt * 9.5) * strength;
    }
  }

  let majorDropPulse = 0;
  for (let i = 0; i < WELCOME_MAJOR_DROPS.length; i++) {
    const dt = t - WELCOME_MAJOR_DROPS[i];
    if (dt >= 0 && dt < 1.6) {
      majorDropPulse = Math.max(majorDropPulse, Math.exp(-dt * 2.4));
    }
  }

  const fadeOutAlpha = t >= 201.4 ? Math.max(0, Math.min(1, (t - 201.4) / (WELCOME_DURATION_SEC - 201.4))) : 0;

  return {
    timeSec: t,
    progress: t / WELCOME_DURATION_SEC,
    rms,
    bass,
    mid,
    high,
    beatPulse,
    majorDropPulse,
    lastKickIndex,
    section,
    sectionProgress,
    fadeOutAlpha,
  };
}

export function formatWelcomeTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function hasWelcomeBeenDismissed(): boolean {
  try {
    if (typeof sessionStorage === "undefined") return false;
    return sessionStorage.getItem(WELCOME_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWelcomeDismissed(): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(WELCOME_SESSION_KEY, "1");
    }
  } catch {}
}
