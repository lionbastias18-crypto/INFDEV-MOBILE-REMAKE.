import { BlockType, EntityType, Vector3D } from "../types";

export type AudioChannel = "master" | "music" | "ambient" | "ui" | "sfx" | "creatures";
export type AudioChannelVolumes = Record<AudioChannel, number>;
export type SfxPriority = "low" | "normal" | "high" | "critical";
export type MusicMode = "soundtrack" | "c418" | "chiptune" | "custom";
export type MusicContextScene = "menu" | "world";

const AUDIO_STORAGE_KEY = "alpha_audio_volumes_v1";

const DEFAULT_CHANNEL_VOLUMES: AudioChannelVolumes = {
  master: 0.85,
  music: 0.65,
  ambient: 0.65,
  ui: 0.85,
  sfx: 0.85,
  creatures: 0.85,
};

const loadStoredVolumes = (): AudioChannelVolumes => {
  if (typeof window === "undefined") return { ...DEFAULT_CHANNEL_VOLUMES };
  try {
    const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHANNEL_VOLUMES };
    const parsed = JSON.parse(raw);
    return {
      master: clamp01(typeof parsed.master === "number" ? parsed.master : DEFAULT_CHANNEL_VOLUMES.master),
      music: clamp01(typeof parsed.music === "number" ? parsed.music : DEFAULT_CHANNEL_VOLUMES.music),
      ambient: clamp01(typeof parsed.ambient === "number" ? parsed.ambient : DEFAULT_CHANNEL_VOLUMES.ambient),
      ui: clamp01(typeof parsed.ui === "number" ? parsed.ui : DEFAULT_CHANNEL_VOLUMES.ui),
      sfx: clamp01(typeof parsed.sfx === "number" ? parsed.sfx : DEFAULT_CHANNEL_VOLUMES.sfx),
      creatures: clamp01(typeof parsed.creatures === "number" ? parsed.creatures : DEFAULT_CHANNEL_VOLUMES.creatures),
    };
  } catch {
    return { ...DEFAULT_CHANNEL_VOLUMES };
  }
};

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8);

const saveStoredVolumes = (vols: AudioChannelVolumes) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(vols));
  } catch {}
};

let channelVolumes: AudioChannelVolumes = loadStoredVolumes();
let customBgMusicVolume = channelVolumes.music;

let audioCtx: AudioContext | null = null;
let compressorNode: DynamicsCompressorNode | null = null;
let masterGainNode: GainNode | null = null;
let musicBusGain: GainNode | null = null;
let ambientBusGain: GainNode | null = null;
let uiBusGain: GainNode | null = null;
let sfxBusGain: GainNode | null = null;
let creaturesBusGain: GainNode | null = null;

// Listener pose for distance attenuation & stereo panning
let listenerPos: Vector3D = { x: 0, y: 64, z: 0 };
let listenerYaw = 0;

export const setAudioListenerPose = (pos: Vector3D, yaw: number = 0) => {
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)) {
    listenerPos = { x: pos.x, y: pos.y, z: pos.z };
  }
  if (Number.isFinite(yaw)) {
    listenerYaw = yaw;
  }
};

let isAppInBackground = typeof document !== "undefined" ? document.hidden : false;

const isHiddenOrBackground = () =>
  isAppInBackground || (typeof document !== "undefined" && document.hidden);

// Pooled reusable mono noise buffers (zero GC allocation during gameplay)
let shortNoiseBuffer: AudioBuffer | null = null;
let mediumNoiseBuffer: AudioBuffer | null = null;
let longNoiseBuffer: AudioBuffer | null = null;

const buildWhiteNoiseBuffer = (ctx: AudioContext, durationSec: number): AudioBuffer => {
  const bufferSize = Math.max(128, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
};

const getNoiseBuffer = (ctx: AudioContext, kind: "short" | "medium" | "long"): AudioBuffer => {
  if (kind === "short") {
    if (!shortNoiseBuffer || shortNoiseBuffer.sampleRate !== ctx.sampleRate) {
      shortNoiseBuffer = buildWhiteNoiseBuffer(ctx, 0.25);
    }
    return shortNoiseBuffer;
  }
  if (kind === "medium") {
    if (!mediumNoiseBuffer || mediumNoiseBuffer.sampleRate !== ctx.sampleRate) {
      mediumNoiseBuffer = buildWhiteNoiseBuffer(ctx, 0.9);
    }
    return mediumNoiseBuffer;
  }
  if (!longNoiseBuffer || longNoiseBuffer.sampleRate !== ctx.sampleRate) {
    longNoiseBuffer = buildWhiteNoiseBuffer(ctx, 3.0);
  }
  return longNoiseBuffer;
};

const ensureBuses = (ctx: AudioContext) => {
  if (!compressorNode) {
    compressorNode = ctx.createDynamicsCompressor();
    compressorNode.threshold.setValueAtTime(-14, ctx.currentTime);
    compressorNode.knee.setValueAtTime(18, ctx.currentTime);
    compressorNode.ratio.setValueAtTime(4, ctx.currentTime);
    compressorNode.attack.setValueAtTime(0.005, ctx.currentTime);
    compressorNode.release.setValueAtTime(0.16, ctx.currentTime);
    compressorNode.connect(ctx.destination);
  }
  if (!masterGainNode) {
    masterGainNode = ctx.createGain();
    masterGainNode.gain.setValueAtTime(channelVolumes.master, ctx.currentTime);
    masterGainNode.connect(compressorNode);
  }
  if (!musicBusGain) {
    musicBusGain = ctx.createGain();
    musicBusGain.gain.setValueAtTime(channelVolumes.music, ctx.currentTime);
    musicBusGain.connect(masterGainNode);
  }
  if (!ambientBusGain) {
    ambientBusGain = ctx.createGain();
    ambientBusGain.gain.setValueAtTime(channelVolumes.ambient, ctx.currentTime);
    ambientBusGain.connect(masterGainNode);
  }
  if (!uiBusGain) {
    uiBusGain = ctx.createGain();
    uiBusGain.gain.setValueAtTime(channelVolumes.ui, ctx.currentTime);
    uiBusGain.connect(masterGainNode);
  }
  if (!sfxBusGain) {
    sfxBusGain = ctx.createGain();
    sfxBusGain.gain.setValueAtTime(channelVolumes.sfx, ctx.currentTime);
    sfxBusGain.connect(masterGainNode);
  }
  if (!creaturesBusGain) {
    creaturesBusGain = ctx.createGain();
    creaturesBusGain.gain.setValueAtTime(channelVolumes.creatures, ctx.currentTime);
    creaturesBusGain.connect(masterGainNode);
  }
};

const initAudio = (): AudioContext | null => {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;
    audioCtx = new AudioCtxCtor();
  }
  ensureBuses(audioCtx);
  if (!isHiddenOrBackground() && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
};

const getSfxDest = (ctx: AudioContext): AudioNode => {
  ensureBuses(ctx);
  return sfxBusGain || ctx.destination;
};

const getCreaturesDest = (ctx: AudioContext): AudioNode => {
  ensureBuses(ctx);
  return creaturesBusGain || sfxBusGain || ctx.destination;
};

const getUiDest = (ctx: AudioContext): AudioNode => {
  ensureBuses(ctx);
  return uiBusGain || ctx.destination;
};

const getAmbientDest = (ctx: AudioContext): AudioNode => {
  ensureBuses(ctx);
  return ambientBusGain || ctx.destination;
};

const getMusicDest = (ctx: AudioContext): AudioNode => {
  ensureBuses(ctx);
  return musicBusGain || ctx.destination;
};

const createSpatialDest = (
  ctx: AudioContext,
  baseDest: AudioNode,
  worldPos?: Vector3D,
  maxDistance: number = 28
): AudioNode | null => {
  if (!worldPos) return baseDest;
  const dx = worldPos.x - listenerPos.x;
  const dy = worldPos.y - listenerPos.y;
  const dz = worldPos.z - listenerPos.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > maxDistance) return null;

  const atten = Math.max(0.04, Math.pow(1 - dist / maxDistance, 1.4));
  const attenGain = ctx.createGain();
  attenGain.gain.setValueAtTime(atten, ctx.currentTime);

  // Stereo pan relative to listener right vector (cos(yaw), -sin(yaw) in Three.js camera space)
  if (typeof ctx.createStereoPanner === "function" && dist > 0.35) {
    const rightX = Math.cos(listenerYaw);
    const rightZ = -Math.sin(listenerYaw);
    const pan = Math.max(-0.88, Math.min(0.88, (dx * rightX + dz * rightZ) / Math.max(2, dist)));
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, ctx.currentTime);
    attenGain.connect(panner);
    panner.connect(baseDest);
  } else {
    attenGain.connect(baseDest);
  }
  return attenGain;
};

// --- COOLDOWN DEBOUNCER & POLYPHONY VOICE LIMITER ---
const lastPlayedMsByKey: Record<string, number> = {};
let activeSfxVoices = 0;
const MAX_CONCURRENT_SFX = 10;

const tryAcquireSfxSlot = (
  key: string,
  cooldownMs: number,
  priority: SfxPriority = "normal",
  durationMs = 200
): boolean => {
  if (isHiddenOrBackground()) return false;
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const prev = lastPlayedMsByKey[key] ?? 0;
  if (now - prev < cooldownMs) return false;

  if (priority === "low" && activeSfxVoices >= 6) return false;
  if (priority === "normal" && activeSfxVoices >= MAX_CONCURRENT_SFX - 1) return false;
  if (priority === "high" && activeSfxVoices >= MAX_CONCURRENT_SFX + 3) return false;

  lastPlayedMsByKey[key] = now;
  activeSfxVoices++;
  setTimeout(() => {
    activeSfxVoices = Math.max(0, activeSfxVoices - 1);
  }, Math.max(40, durationMs));
  return true;
};

const playNoiseSnippet = (
  ctx: AudioContext,
  dest: AudioNode,
  kind: "short" | "medium",
  startTime: number,
  durationSec: number
): AudioBufferSourceNode => {
  const buffer = getNoiseBuffer(ctx, kind);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const maxOffset = Math.max(0, buffer.duration - durationSec - 0.01);
  const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
  src.connect(dest);
  src.start(startTime, offset, durationSec);
  return src;
};

// --- PUBLIC CHANNEL MIXER API ---

export const getAudioChannelVolumes = (): AudioChannelVolumes => ({ ...channelVolumes });

const syncHtmlAudioVolumes = () => {
  const duckMultiplier = Object.keys(activeJukeboxes).length > 0 ? 0.28 : 1;
  const effectiveMusicVol = clamp01(channelVolumes.master * channelVolumes.music * duckMultiplier);
  if (soundtrackAudio) {
    soundtrackAudio.volume = effectiveMusicVol;
  }
  if (customBgMusic) {
    customBgMusic.volume = effectiveMusicVol;
  }
};

export const setAudioChannelVolume = (channel: AudioChannel, value: number) => {
  const v = clamp01(value);
  channelVolumes = { ...channelVolumes, [channel]: v };
  if (channel === "music") {
    customBgMusicVolume = v;
  }
  saveStoredVolumes(channelVolumes);
  syncHtmlAudioVolumes();

  const ctx = audioCtx;
  if (ctx) {
    ensureBuses(ctx);
    const now = ctx.currentTime;
    if (channel === "master" && masterGainNode) {
      masterGainNode.gain.setTargetAtTime(v, now, 0.04);
    } else if (channel === "music" && musicBusGain) {
      const duck = Object.keys(activeJukeboxes).length > 0 ? 0.28 : 1;
      musicBusGain.gain.setTargetAtTime(v * duck, now, 0.04);
      if (musicMasterGain) {
        musicMasterGain.gain.setTargetAtTime(1, now, 0.04);
      }
    } else if (channel === "ambient" && ambientBusGain) {
      ambientBusGain.gain.setTargetAtTime(v, now, 0.04);
    } else if (channel === "ui" && uiBusGain) {
      uiBusGain.gain.setTargetAtTime(v, now, 0.04);
    } else if (channel === "sfx" && sfxBusGain) {
      sfxBusGain.gain.setTargetAtTime(v, now, 0.04);
    } else if (channel === "creatures" && creaturesBusGain) {
      creaturesBusGain.gain.setTargetAtTime(v, now, 0.04);
    }
  }
};

// --- UI CLICK SOUND ---
export const playUiClickSound = (variant: "tap" | "confirm" | "back" | "error" = "tap") => {
  if (!tryAcquireSfxSlot(`ui_${variant}`, 45, "high", 120)) return;
  const ctx = initAudio();
  if (!ctx || ctx.state !== "running") return;
  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const dest = getUiDest(ctx);

    if (variant === "confirm") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(780, t + 0.065);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.085);
    } else if (variant === "back") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(420, t);
      osc.frequency.exponentialRampToValueAtTime(260, t + 0.065);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.08);
    } else if (variant === "error") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.linearRampToValueAtTime(140, t + 0.12);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.14);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(640, t);
      osc.frequency.exponentialRampToValueAtTime(480, t + 0.04);
      gain.gain.setValueAtTime(0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.05);
    }
  } catch {}
};

// --- BLOCK / GAMEPLAY SFX ---

export const playPlaceSound = (blockType?: BlockType, pos?: Vector3D) => {
  if (!tryAcquireSfxSlot("place", 48, "normal", 160)) return;
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended") return;
  const currentTime = ctx.currentTime;
  const dest = createSpatialDest(ctx, getSfxDest(ctx), pos, 26);
  if (!dest) return;
  const type = blockType !== undefined ? blockType : BlockType.GRASS;

  if (type === BlockType.WATER || type === BlockType.LAVA) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(120, currentTime);
      osc.frequency.exponentialRampToValueAtTime(60, currentTime + 0.15);
      gain.gain.setValueAtTime(0.14, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.15);

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(450, currentTime);
      filter.frequency.exponentialRampToValueAtTime(200, currentTime + 0.1);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.09, currentTime);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.1);

      osc.connect(gain);
      gain.connect(dest);
      filter.connect(noiseGain);
      noiseGain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.1);

      osc.start(currentTime);
      osc.stop(currentTime + 0.15);
    } catch {}
  } else if (
    type === BlockType.STONE ||
    type === BlockType.BEDROCK ||
    type === BlockType.OBSIDIAN ||
    type === BlockType.COAL_ORE ||
    type === BlockType.IRON_ORE ||
    type === BlockType.GOLD_ORE ||
    type === BlockType.REDSTONE_ORE ||
    type === BlockType.DIAMOND_ORE ||
    type === BlockType.COPPER_ORE ||
    type === BlockType.COPPER_BLOCK ||
    type === BlockType.OXIDIZED_COPPER
  ) {
    try {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(200, currentTime);
      osc.frequency.setValueAtTime(90, currentTime + 0.05);

      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(400, currentTime);
      osc2.frequency.exponentialRampToValueAtTime(150, currentTime + 0.05);

      gain.gain.setValueAtTime(0.18, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.07);

      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(dest);

      osc.start(currentTime);
      osc.stop(currentTime + 0.07);
      osc2.start(currentTime);
      osc2.stop(currentTime + 0.07);
    } catch {}
  } else if (
    type === BlockType.WOOD ||
    type === BlockType.LOG ||
    type === BlockType.CRAFTING_TABLE ||
    type === BlockType.DOOR ||
    type === BlockType.BED
  ) {
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(100, currentTime);
      osc.frequency.exponentialRampToValueAtTime(45, currentTime + 0.08);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(200, currentTime);

      gain.gain.setValueAtTime(0.22, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.08);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      osc.start(currentTime);
      osc.stop(currentTime + 0.08);
    } catch {}
  } else if (type === BlockType.SAND) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(900, currentTime);
      filter.Q.setValueAtTime(1.5, currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.14, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.08);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.08);
    } catch {}
  } else {
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(80, currentTime);
      osc.frequency.exponentialRampToValueAtTime(35, currentTime + 0.1);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(150, currentTime);

      gain.gain.setValueAtTime(0.18, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.1);

      const noiseGain = ctx.createGain();
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.setValueAtTime(250, currentTime);
      noiseGain.gain.setValueAtTime(0.055, currentTime);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.04);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      noiseFilter.connect(noiseGain);
      noiseGain.connect(dest);
      playNoiseSnippet(ctx, noiseFilter, "short", currentTime, 0.045);

      osc.start(currentTime);
      osc.stop(currentTime + 0.1);
    } catch {}
  }
};

export const playBreakSound = (blockType?: BlockType, pos?: Vector3D) => {
  if (!tryAcquireSfxSlot("break", 48, "normal", 200)) return;
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended") return;
  const currentTime = ctx.currentTime;
  const dest = createSpatialDest(ctx, getSfxDest(ctx), pos, 26);
  if (!dest) return;
  const type = blockType !== undefined ? blockType : BlockType.GRASS;

  if (type === BlockType.WATER || type === BlockType.LAVA) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(300, currentTime);
      filter.frequency.exponentialRampToValueAtTime(80, currentTime + 0.18);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.18, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.2);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.2);
    } catch {}
  } else if (
    type === BlockType.STONE ||
    type === BlockType.BEDROCK ||
    type === BlockType.OBSIDIAN ||
    type === BlockType.COAL_ORE ||
    type === BlockType.IRON_ORE ||
    type === BlockType.GOLD_ORE ||
    type === BlockType.REDSTONE_ORE ||
    type === BlockType.DIAMOND_ORE ||
    type === BlockType.COPPER_ORE ||
    type === BlockType.COPPER_BLOCK ||
    type === BlockType.OXIDIZED_COPPER
  ) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(600, currentTime);
      filter.frequency.exponentialRampToValueAtTime(150, currentTime + 0.12);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.15);

      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(140, currentTime);
      osc.frequency.exponentialRampToValueAtTime(40, currentTime + 0.08);
      oscGain.gain.setValueAtTime(0.14, currentTime);
      oscGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.08);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.15);

      osc.connect(oscGain);
      oscGain.connect(dest);
      osc.start(currentTime);
      osc.stop(currentTime + 0.08);
    } catch {}
  } else if (
    type === BlockType.WOOD ||
    type === BlockType.LOG ||
    type === BlockType.CRAFTING_TABLE ||
    type === BlockType.DOOR ||
    type === BlockType.BED
  ) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(320, currentTime);
      filter.frequency.exponentialRampToValueAtTime(90, currentTime + 0.1);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.2, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.12);

      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(90, currentTime);
      osc.frequency.exponentialRampToValueAtTime(30, currentTime + 0.1);
      oscGain.gain.setValueAtTime(0.18, currentTime);
      oscGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.1);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.12);

      osc.connect(oscGain);
      oscGain.connect(dest);
      osc.start(currentTime);
      osc.stop(currentTime + 0.1);
    } catch {}
  } else if (type === BlockType.SAND) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1000, currentTime);
      filter.frequency.exponentialRampToValueAtTime(400, currentTime + 0.12);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.18, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.15);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.15);
    } catch {}
  } else {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(250, currentTime);
      filter.frequency.exponentialRampToValueAtTime(80, currentTime + 0.1);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.12);

      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(75, currentTime);
      osc.frequency.exponentialRampToValueAtTime(30, currentTime + 0.1);
      oscGain.gain.setValueAtTime(0.16, currentTime);
      oscGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.1);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.12);

      osc.connect(oscGain);
      oscGain.connect(dest);
      osc.start(currentTime);
      osc.stop(currentTime + 0.1);
    } catch {}
  }
};

export const playBlockBreakSound = playBreakSound;

export const playStepSound = (blockType: BlockType, volume = 0.04) => {
  if (!tryAcquireSfxSlot("step", 170, "low", 150)) return;
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended") return;

  const currentTime = ctx.currentTime;
  const dest = getSfxDest(ctx);

  if (blockType === BlockType.WATER) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(80, currentTime);
      osc.frequency.exponentialRampToValueAtTime(30, currentTime + 0.15);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(200, currentTime);

      const noiseGain = ctx.createGain();
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.setValueAtTime(450, currentTime);
      noiseFilter.frequency.exponentialRampToValueAtTime(120, currentTime + 0.1);

      noiseGain.gain.setValueAtTime(volume * 0.65, currentTime);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.1);

      gain.gain.setValueAtTime(volume, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.15);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      noiseFilter.connect(noiseGain);
      noiseGain.connect(dest);
      playNoiseSnippet(ctx, noiseFilter, "short", currentTime, 0.11);

      osc.start(currentTime);
      osc.stop(currentTime + 0.15);
    } catch {}
  } else if (
    blockType === BlockType.STONE ||
    blockType === BlockType.BEDROCK ||
    blockType === BlockType.OBSIDIAN ||
    blockType === BlockType.COAL_ORE ||
    blockType === BlockType.IRON_ORE ||
    blockType === BlockType.GOLD_ORE ||
    blockType === BlockType.REDSTONE_ORE ||
    blockType === BlockType.DIAMOND_ORE
  ) {
    try {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "sine";
      osc1.frequency.setValueAtTime(110, currentTime);
      osc1.frequency.exponentialRampToValueAtTime(75, currentTime + 0.05);

      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(500, currentTime);
      osc2.frequency.exponentialRampToValueAtTime(180, currentTime + 0.035);

      gain.gain.setValueAtTime(volume * 0.75, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.05);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(dest);

      osc1.start(currentTime);
      osc1.stop(currentTime + 0.05);
      osc2.start(currentTime);
      osc2.stop(currentTime + 0.035);
    } catch {}
  } else if (
    blockType === BlockType.WOOD ||
    blockType === BlockType.LOG ||
    blockType === BlockType.CRAFTING_TABLE ||
    blockType === BlockType.DOOR
  ) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(95, currentTime);
      osc.frequency.exponentialRampToValueAtTime(40, currentTime + 0.07);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(250, currentTime);

      gain.gain.setValueAtTime(volume * 1.4, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.07);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      osc.start(currentTime);
      osc.stop(currentTime + 0.07);
    } catch {}
  } else if (blockType === BlockType.SAND) {
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(1100, currentTime);
      filter.Q.setValueAtTime(2.2, currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume * 0.9, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.07);

      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "short", currentTime, 0.07);
    } catch {}
  } else {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = "sine";
      osc.frequency.setValueAtTime(70, currentTime);
      osc.frequency.exponentialRampToValueAtTime(35, currentTime + 0.065);

      const noiseGain = ctx.createGain();
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.setValueAtTime(220, currentTime);
      noiseGain.gain.setValueAtTime(volume * 0.35, currentTime);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.035);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(140, currentTime);

      gain.gain.setValueAtTime(volume * 1.1, currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, currentTime + 0.065);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      noiseFilter.connect(noiseGain);
      noiseGain.connect(dest);
      playNoiseSnippet(ctx, noiseFilter, "short", currentTime, 0.04);

      osc.start(currentTime);
      osc.stop(currentTime + 0.065);
    } catch {}
  }
};

// --- AMBIENT ENVIRONMENT ---
let windNode: AudioBufferSourceNode | null = null;
let windGain: GainNode | null = null;
let windFilter: BiquadFilterNode | null = null;
let windLfo: OscillatorNode | null = null;

let waterAmbientNode: AudioBufferSourceNode | null = null;
let waterAmbientGain: GainNode | null = null;
let waterAmbientFilter: BiquadFilterNode | null = null;

let isAmbientStarted = false;

export const startAmbientSounds = () => {
  const ctx = initAudio();
  if (!ctx || isAmbientStarted) return;
  isAmbientStarted = true;

  try {
    const noiseBuffer = getNoiseBuffer(ctx, "long");
    const dest = getAmbientDest(ctx);

    windNode = ctx.createBufferSource();
    windNode.buffer = noiseBuffer;
    windNode.loop = true;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.Q.setValueAtTime(1.5, ctx.currentTime);
    windFilter.frequency.setValueAtTime(350, ctx.currentTime);

    windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    windGain.gain.setTargetAtTime(0.015, ctx.currentTime, 0.5);

    windLfo = ctx.createOscillator();
    windLfo.type = "sine";
    windLfo.frequency.setValueAtTime(0.07, ctx.currentTime);

    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(180, ctx.currentTime);

    windLfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);

    windNode.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(dest);

    windLfo.start();
    windNode.start();

    waterAmbientNode = ctx.createBufferSource();
    waterAmbientNode.buffer = noiseBuffer;
    waterAmbientNode.loop = true;

    waterAmbientFilter = ctx.createBiquadFilter();
    waterAmbientFilter.type = "lowpass";
    waterAmbientFilter.frequency.setValueAtTime(100, ctx.currentTime);

    waterAmbientGain = ctx.createGain();
    waterAmbientGain.gain.setValueAtTime(0, ctx.currentTime);

    waterAmbientNode.connect(waterAmbientFilter);
    waterAmbientFilter.connect(waterAmbientGain);
    waterAmbientGain.connect(dest);

    waterAmbientNode.start();
  } catch (e) {
    console.error("Error al iniciar los sonidos ambientales:", e);
  }
};

export const updateAmbientEnvironment = (
  isUnderwater: boolean,
  isNearWater: boolean,
  altitude: number,
  biome?: string,
  weather?: string
) => {
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended" || !isAmbientStarted) return;

  try {
    const isCave = altitude < 46;
    const isWindyBiome = biome === "mountains" || biome === "desert" || biome === "mesa";
    const stormBoost =
      weather === "thunderstorm" ? 0.022 : weather === "rain" || weather === "snow_rain" ? 0.012 : 0;
    const baseVolume = isCave ? 0.005 : isWindyBiome ? 0.016 : 0.011;
    const altitudeFactor = Math.max(0, (altitude - 55) * 0.00032);
    const targetWindVolume = isUnderwater ? 0.002 : Math.min(0.048, baseVolume + altitudeFactor + stormBoost);
    const targetWindFrequency = isUnderwater
      ? 120
      : isCave
        ? 165
        : biome === "desert"
          ? 440
          : biome === "mountains"
            ? 520
            : stormBoost > 0
              ? 480
              : 340;
    const rainWaterFloor =
      weather === "rain" || weather === "thunderstorm" ? 0.018 : weather === "snow_rain" ? 0.009 : 0;
    const targetWaterVolume = isUnderwater
      ? 0.036
      : Math.max(isNearWater ? 0.011 : 0, rainWaterFloor);

    if (windGain) {
      windGain.gain.setTargetAtTime(targetWindVolume, ctx.currentTime, 0.8);
    }
    if (windFilter) {
      windFilter.frequency.setTargetAtTime(targetWindFrequency, ctx.currentTime, 0.5);
    }
    if (waterAmbientGain) {
      waterAmbientGain.gain.setTargetAtTime(targetWaterVolume, ctx.currentTime, 0.6);
    }
  } catch {}
};

// --- BACKGROUND / FOREGROUND LIFECYCLE ---

export const pauseAudioForBackground = () => {
  isAppInBackground = true;
  if (soundtrackAudio && !soundtrackAudio.paused) {
    soundtrackAudio.pause();
  }
  if (customBgMusic && !customBgMusic.paused) {
    customBgMusic.pause();
  }
  stopProceduralSequencer();
  if (audioCtx) {
    try {
      if (masterGainNode) {
        masterGainNode.gain.setTargetAtTime(0, audioCtx.currentTime, 0.03);
      }
      if (windGain) {
        windGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
      }
      if (waterAmbientGain) {
        waterAmbientGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
      }
    } catch {}
    if (audioCtx.state === "running") {
      setTimeout(() => {
        if (isAppInBackground && audioCtx && audioCtx.state === "running") {
          audioCtx.suspend().catch(() => {});
        }
      }, 90);
    }
  }
};

export const resumeAudioFromBackground = () => {
  if (typeof document !== "undefined" && document.hidden) return;
  isAppInBackground = false;
  if (audioCtx) {
    ensureBuses(audioCtx);
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    if (masterGainNode) {
      masterGainNode.gain.setTargetAtTime(channelVolumes.master, audioCtx.currentTime, 0.12);
    }
    if (windGain && isAmbientStarted) {
      try {
        windGain.gain.setTargetAtTime(0.015, audioCtx.currentTime, 0.35);
      } catch {}
    }
  }
  if (christmasMusicPlaying) return;
  if (!bgMusicStarted) return;
  if (currentMusicMode === "soundtrack") {
    ensureSoundtrackPlaying();
  } else if (currentMusicMode === "c418") {
    startC418MusicLoop();
  } else if (currentMusicMode === "chiptune") {
    startChiptuneSequencer();
  } else if (currentMusicMode === "custom" && isCustomMusicPlayingState && customBgMusic) {
    customBgMusic.play().catch(() => {});
  }
};

export const resumeAudio = () => {
  if (isHiddenOrBackground()) return;
  initAudio();
  playBackgroundMusic();
  startAmbientSounds();
  if (!christmasMusicPlaying && currentMusicMode === "soundtrack") {
    ensureSoundtrackPlaying();
  }
  if (!christmasMusicPlaying && isCustomMusicPlayingState && customBgMusic) {
    customBgMusic.play().catch(() => {});
  }
};

// --- MUSIC SEQUENCERS & HTML AUDIO ---
let bgMusicStarted = false;

const MENU_SOUNDTRACK = {
  url: "./assets/aistudio/Winter_Menu_Waltz_5b9b04b1.mp3",
  title: "Winter Menu Waltz (Menú)",
};

const WORLD_SOUNDTRACKS = [
  {
    url: "./assets/aistudio/Adventure_Overworld_7730af55.mp3",
    title: "Adventure Overworld",
  },
  {
    url: "./assets/aistudio/Christmas_Overworld_ed19576f.mp3",
    title: "Christmas Overworld",
  },
];

let currentMusicMode: MusicMode = "soundtrack";
let currentMusicScene: MusicContextScene = "menu";
let worldTrackIdx = 0;
let soundtrackAudio: HTMLAudioElement | null = null;
let soundtrackCurrentUrl: string | null = null;
let soundtrackNeedsGestureUnlock = false;

let customBgMusic: HTMLAudioElement | null = null;
let customMusicName: string | null = null;
let isCustomMusicPlayingState = false;

let musicMasterGain: GainNode | null = null;
let musicSchedulerTimer: ReturnType<typeof setTimeout> | null = null;
let currentTrackIndex = 0;
let currentTrackName = MENU_SOUNDTRACK.title;
let chiptuneTimeoutId: ReturnType<typeof setTimeout> | null = null;
let chiptuneStep = 0;
let chiptuneNextTime = 0.0;
const CHIPTUNE_STEP_DURATION = 0.24;

const stopSoundtrackAudio = () => {
  if (soundtrackAudio) {
    soundtrackAudio.onended = null;
    soundtrackAudio.pause();
  }
};

const getActiveSoundtrackEntry = () => {
  if (currentMusicScene === "menu") {
    return { ...MENU_SOUNDTRACK, loop: true };
  }
  const track = WORLD_SOUNDTRACKS[worldTrackIdx % WORLD_SOUNDTRACKS.length];
  return { ...track, loop: false };
};

const syncSoundtrackPlayback = (forceSwitch = false) => {
  if (typeof window === "undefined" || currentMusicMode !== "soundtrack" || christmasMusicPlaying) return;
  const entry = getActiveSoundtrackEntry();
  currentTrackName = entry.title;

  if (!soundtrackAudio) {
    soundtrackAudio = new Audio();
  }

  syncHtmlAudioVolumes();
  soundtrackAudio.loop = entry.loop;

  if (forceSwitch || soundtrackCurrentUrl !== entry.url) {
    soundtrackCurrentUrl = entry.url;
    soundtrackAudio.src = entry.url;
    soundtrackAudio.currentTime = 0;
  }

  if (currentMusicScene === "world") {
    soundtrackAudio.onended = () => {
      if (currentMusicMode === "soundtrack" && currentMusicScene === "world" && !christmasMusicPlaying) {
        worldTrackIdx = (worldTrackIdx + 1) % WORLD_SOUNDTRACKS.length;
        syncSoundtrackPlayback(true);
      }
    };
  } else {
    soundtrackAudio.onended = null;
  }

  if (soundtrackAudio.paused || forceSwitch) {
    if (isHiddenOrBackground()) return;
    const playPromise = soundtrackAudio.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          soundtrackNeedsGestureUnlock = false;
        })
        .catch(() => {
          soundtrackNeedsGestureUnlock = true;
        });
    }
  }
};

const ensureSoundtrackPlaying = () => {
  if (isHiddenOrBackground() || currentMusicMode !== "soundtrack" || christmasMusicPlaying) return;
  if (!soundtrackAudio || soundtrackAudio.paused || soundtrackNeedsGestureUnlock) {
    syncSoundtrackPlayback(false);
  }
};

if (typeof window !== "undefined") {
  const unlockMusicOnGesture = () => {
    if (isHiddenOrBackground()) return;
    initAudio();
    if (
      !christmasMusicPlaying &&
      currentMusicMode === "soundtrack" &&
      (!soundtrackAudio || soundtrackAudio.paused || soundtrackNeedsGestureUnlock)
    ) {
      ensureSoundtrackPlaying();
    }
  };
  window.addEventListener("pointerdown", unlockMusicOnGesture, { passive: true });
  window.addEventListener("keydown", unlockMusicOnGesture, { passive: true });

  const handleVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      pauseAudioForBackground();
    } else {
      resumeAudioFromBackground();
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", pauseAudioForBackground);
  window.addEventListener("pageshow", () => {
    if (typeof document === "undefined" || !document.hidden) {
      resumeAudioFromBackground();
    }
  });
  window.addEventListener("blur", () => {
    if (typeof document !== "undefined" && document.hidden) {
      pauseAudioForBackground();
    }
  });
  window.addEventListener("app-background", pauseAudioForBackground);
  window.addEventListener("app-foreground", resumeAudioFromBackground);
}

export const setMusicContext = (scene: MusicContextScene) => {
  const changed = currentMusicScene !== scene;
  currentMusicScene = scene;
  if (christmasMusicPlaying && scene === "world") {
    stopChristmasMenuMusic();
  }
  if (currentMusicMode === "soundtrack" && !christmasMusicPlaying) {
    if (changed) {
      syncSoundtrackPlayback(true);
    } else {
      ensureSoundtrackPlaying();
    }
  }
};

interface AmbientChord {
  timeOffset: number;
  pianoNotes: number[];
  padNotes?: number[];
  bassNote?: number;
  bellNotes?: { time: number; note: number }[];
}

interface AmbientTrack {
  name: string;
  duration: number;
  pauseDuration: number;
  chords: AmbientChord[];
}

const AMBIENT_TRACKS: AmbientTrack[] = [
  {
    name: "C418 - Sweden Calm (Piano & Ambiente)",
    duration: 38,
    pauseDuration: 12,
    chords: [
      {
        timeOffset: 0.5,
        pianoNotes: [60, 64, 67, 72],
        padNotes: [48, 55, 60],
        bassNote: 36,
        bellNotes: [{ time: 2.2, note: 79 }, { time: 3.5, note: 76 }],
      },
      {
        timeOffset: 5.0,
        pianoNotes: [57, 60, 65, 69],
        padNotes: [41, 53, 57],
        bassNote: 41,
        bellNotes: [{ time: 6.8, note: 77 }, { time: 8.2, note: 72 }],
      },
      {
        timeOffset: 10.0,
        pianoNotes: [57, 64, 67, 71],
        padNotes: [45, 52, 57],
        bassNote: 33,
        bellNotes: [{ time: 11.8, note: 76 }, { time: 13.4, note: 74 }],
      },
      {
        timeOffset: 15.0,
        pianoNotes: [55, 59, 62, 67],
        padNotes: [43, 50, 55],
        bassNote: 35,
        bellNotes: [{ time: 17.2, note: 79 }, { time: 18.6, note: 83 }],
      },
      {
        timeOffset: 20.0,
        pianoNotes: [52, 59, 64, 67],
        padNotes: [40, 47, 52],
        bassNote: 40,
        bellNotes: [{ time: 22.0, note: 76 }, { time: 23.5, note: 71 }],
      },
      {
        timeOffset: 25.0,
        pianoNotes: [53, 57, 60, 65, 72],
        padNotes: [41, 48, 53],
        bassNote: 41,
        bellNotes: [{ time: 27.2, note: 77 }, { time: 28.8, note: 72 }],
      },
      {
        timeOffset: 30.5,
        pianoNotes: [48, 55, 60, 64, 71],
        padNotes: [36, 48, 55],
        bassNote: 36,
        bellNotes: [{ time: 33.0, note: 84 }, { time: 35.0, note: 79 }],
      },
    ],
  },
  {
    name: "C418 - Wet Hands (Manos Húmedas)",
    duration: 36,
    pauseDuration: 12,
    chords: [
      {
        timeOffset: 0.5,
        pianoNotes: [50, 57, 62, 65],
        padNotes: [38, 50, 57],
        bassNote: 38,
        bellNotes: [{ time: 1.8, note: 74 }, { time: 3.2, note: 77 }, { time: 4.4, note: 81 }],
      },
      {
        timeOffset: 5.5,
        pianoNotes: [46, 53, 58, 62, 65],
        padNotes: [34, 46, 53],
        bassNote: 34,
        bellNotes: [{ time: 7.2, note: 74 }, { time: 8.8, note: 77 }],
      },
      {
        timeOffset: 11.0,
        pianoNotes: [41, 48, 53, 60, 65],
        padNotes: [41, 53, 60],
        bassNote: 41,
        bellNotes: [{ time: 12.8, note: 72 }, { time: 14.5, note: 69 }],
      },
      {
        timeOffset: 16.5,
        pianoNotes: [48, 55, 60, 64, 67],
        padNotes: [36, 48, 55],
        bassNote: 36,
        bellNotes: [{ time: 18.2, note: 76 }, { time: 20.0, note: 79 }],
      },
      {
        timeOffset: 22.0,
        pianoNotes: [43, 50, 55, 58, 62],
        padNotes: [43, 55, 62],
        bassNote: 43,
        bellNotes: [{ time: 24.0, note: 74 }, { time: 25.8, note: 70 }],
      },
      {
        timeOffset: 28.0,
        pianoNotes: [50, 57, 62, 69, 74],
        padNotes: [38, 50, 57],
        bassNote: 38,
        bellNotes: [{ time: 30.5, note: 81 }, { time: 33.0, note: 74 }],
      },
    ],
  },
  {
    name: "C418 - Subwoofer Lullaby (Atardecer Voxel)",
    duration: 40,
    pauseDuration: 14,
    chords: [
      {
        timeOffset: 0.5,
        pianoNotes: [52, 59, 64, 67],
        padNotes: [40, 52, 59],
        bassNote: 28,
        bellNotes: [{ time: 2.2, note: 76 }, { time: 3.8, note: 79 }],
      },
      {
        timeOffset: 6.0,
        pianoNotes: [48, 55, 60, 64, 71],
        padNotes: [36, 48, 55],
        bassNote: 36,
        bellNotes: [{ time: 7.8, note: 79 }, { time: 9.5, note: 83 }],
      },
      {
        timeOffset: 12.0,
        pianoNotes: [43, 50, 55, 59, 67],
        padNotes: [43, 55, 59],
        bassNote: 31,
        bellNotes: [{ time: 14.0, note: 74 }, { time: 15.8, note: 79 }],
      },
      {
        timeOffset: 18.0,
        pianoNotes: [47, 54, 59, 62, 66],
        padNotes: [35, 47, 54],
        bassNote: 35,
        bellNotes: [{ time: 20.0, note: 74 }, { time: 21.8, note: 71 }],
      },
      {
        timeOffset: 24.0,
        pianoNotes: [45, 52, 57, 60, 67],
        padNotes: [45, 57, 64],
        bassNote: 33,
        bellNotes: [{ time: 26.2, note: 72 }, { time: 28.0, note: 76 }],
      },
      {
        timeOffset: 31.0,
        pianoNotes: [40, 47, 52, 59, 64, 76],
        padNotes: [28, 40, 52],
        bassNote: 28,
        bellNotes: [{ time: 33.5, note: 83 }, { time: 36.0, note: 76 }],
      },
    ],
  },
];

const midiToFreq = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

const playPianoNote = (
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  time: number,
  velocity = 0.8,
  dur = 3.5
) => {
  try {
    const freq = midiToFreq(midi);
    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, time);

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(freq * 1.0015, time);

    const osc3 = ctx.createOscillator();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(freq * 2.0, time);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    const baseCutoff = Math.min(3000, freq * 3.2 + velocity * 1000);
    filter.frequency.setValueAtTime(baseCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.1), time + dur);

    const noteGain = ctx.createGain();
    const peakVol = velocity * 0.13;
    noteGain.gain.setValueAtTime(0.0001, time);
    noteGain.gain.linearRampToValueAtTime(peakVol, time + 0.025);
    noteGain.gain.exponentialRampToValueAtTime(peakVol * 0.42, time + 0.35);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.32;
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);

    const osc3Gain = ctx.createGain();
    osc3Gain.gain.value = 0.1;
    osc3.connect(osc3Gain);
    osc3Gain.connect(filter);

    osc1.connect(filter);
    filter.connect(noteGain);
    noteGain.connect(dest);

    osc1.start(time);
    osc2.start(time);
    osc3.start(time);
    osc1.stop(time + dur);
    osc2.stop(time + dur);
    osc3.stop(time + dur);
  } catch {}
};

const playPadChord = (
  ctx: AudioContext,
  dest: AudioNode,
  notes: number[],
  time: number,
  dur = 5.5
) => {
  try {
    notes.forEach((midi, idx) => {
      const freq = midiToFreq(midi);
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      const detune = (idx % 2 === 0 ? 1 : -1) * 3.5;
      osc.detune.setValueAtTime(detune, time);
      osc.frequency.setValueAtTime(freq, time);

      const padFilter = ctx.createBiquadFilter();
      padFilter.type = "lowpass";
      padFilter.frequency.setValueAtTime(520, time);
      padFilter.frequency.linearRampToValueAtTime(780, time + dur * 0.4);
      padFilter.frequency.linearRampToValueAtTime(420, time + dur);

      const gain = ctx.createGain();
      const padVol = 0.042;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(padVol, time + 1.2);
      gain.gain.linearRampToValueAtTime(padVol * 0.8, time + dur * 0.65);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(padFilter);
      padFilter.connect(gain);
      gain.connect(dest);

      osc.start(time);
      osc.stop(time + dur);
    });
  } catch {}
};

const playSubBass = (
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  time: number,
  dur = 4.5
) => {
  try {
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, time);

    const gain = ctx.createGain();
    const bassVol = 0.11;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(bassVol, time + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + dur);
  } catch {}
};

const playBellTone = (
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  time: number,
  dur = 2.8
) => {
  try {
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, time);

    const harmOsc = ctx.createOscillator();
    harmOsc.type = "sine";
    harmOsc.frequency.setValueAtTime(freq * 3.0, time);

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.16;
    harmOsc.connect(harmGain);

    const gain = ctx.createGain();
    const bellVol = 0.038;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(bellVol, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(gain);
    harmGain.connect(gain);
    gain.connect(dest);

    osc.start(time);
    harmOsc.start(time);
    osc.stop(time + dur);
    harmOsc.stop(time + dur);
  } catch {}
};

const getMusicMasterGain = (ctx: AudioContext): GainNode => {
  const dest = getMusicDest(ctx);
  if (!musicMasterGain) {
    musicMasterGain = ctx.createGain();
    musicMasterGain.gain.setValueAtTime(1.0, ctx.currentTime);
    musicMasterGain.connect(dest);
  }
  return musicMasterGain;
};

const stopProceduralSequencer = () => {
  if (musicSchedulerTimer) {
    clearTimeout(musicSchedulerTimer);
    musicSchedulerTimer = null;
  }
  if (chiptuneTimeoutId) {
    clearTimeout(chiptuneTimeoutId);
    chiptuneTimeoutId = null;
  }
};

const startC418MusicLoop = () => {
  stopProceduralSequencer();
  if (isHiddenOrBackground() || christmasMusicPlaying) return;
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended" || currentMusicMode !== "c418") return;

  const masterGain = getMusicMasterGain(ctx);
  const track = AMBIENT_TRACKS[currentTrackIndex % AMBIENT_TRACKS.length];
  currentTrackName = track.name;
  const startTime = ctx.currentTime + 0.1;

  track.chords.forEach((chord) => {
    const chordTime = startTime + chord.timeOffset;
    chord.pianoNotes.forEach((midi, noteIdx) => {
      const noteDelay = noteIdx * 0.038;
      playPianoNote(ctx, masterGain, midi, chordTime + noteDelay, 0.75 - noteIdx * 0.05);
    });
    if (chord.padNotes && chord.padNotes.length > 0) {
      playPadChord(ctx, masterGain, chord.padNotes, chordTime, 5.0);
    }
    if (chord.bassNote) {
      playSubBass(ctx, masterGain, chord.bassNote, chordTime, 4.5);
    }
    if (chord.bellNotes) {
      chord.bellNotes.forEach((bell) => {
        playBellTone(ctx, masterGain, bell.note, startTime + bell.time);
      });
    }
  });

  const nextTrackDelayMs = (track.duration + track.pauseDuration) * 1000;
  musicSchedulerTimer = setTimeout(() => {
    if (!isHiddenOrBackground() && currentMusicMode === "c418" && !christmasMusicPlaying) {
      currentTrackIndex = (currentTrackIndex + 1) % AMBIENT_TRACKS.length;
      startC418MusicLoop();
    }
  }, nextTrackDelayMs);
};

const startChiptuneSequencer = () => {
  stopProceduralSequencer();
  if (isHiddenOrBackground() || christmasMusicPlaying) return;
  const ctx = initAudio();
  if (!ctx || ctx.state === "suspended" || currentMusicMode !== "chiptune") return;

  currentTrackName = "Retro Chiptune - Aventura Pixel 8-Bit";
  chiptuneNextTime = ctx.currentTime + 0.1;
  chiptuneStep = 0;

  const scheduleLoop = () => {
    if (isHiddenOrBackground() || currentMusicMode !== "chiptune" || christmasMusicPlaying || ctx.state !== "running") return;
    while (chiptuneNextTime < ctx.currentTime + 0.35) {
      scheduleChiptuneStep(chiptuneStep, chiptuneNextTime, ctx);
      chiptuneNextTime += CHIPTUNE_STEP_DURATION;
      chiptuneStep = (chiptuneStep + 1) % 32;
    }
    chiptuneTimeoutId = setTimeout(scheduleLoop, 100);
  };
  scheduleLoop();
};

const scheduleChiptuneStep = (step: number, time: number, ctx: AudioContext) => {
  if (currentMusicMode !== "chiptune" || christmasMusicPlaying) return;
  const masterGain = getMusicMasterGain(ctx);

  const bassNotes = [
    130.81, 130.81, 130.81, 130.81, 130.81, 130.81, 130.81, 130.81,
    98.0,   98.0,   98.0,   98.0,   98.0,   98.0,   98.0,   98.0,
    110.0,  110.0,  110.0,  110.0,  110.0,  110.0,  110.0,  110.0,
    87.31,  87.31,  87.31,  87.31,  87.31,  87.31,  87.31,  87.31,
  ];

  const melodyNotes = [
    523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 523.25, 783.99,
    493.88, 587.33, 783.99, 987.77, 783.99, 587.33, 493.88, 783.99,
    440.0,  523.25, 659.25, 880.0,  659.25, 523.25, 440.0,  659.25,
    349.23, 440.0,  523.25, 698.46, 523.25, 440.0,  349.23, 523.25,
  ];

  if (step % 2 === 0 || step % 4 === 1) {
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gainNode = ctx.createGain();

      osc.type = "square";
      osc.frequency.setValueAtTime(melodyNotes[step], time);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2200, time);

      gainNode.gain.setValueAtTime(0.0001, time);
      gainNode.gain.linearRampToValueAtTime(0.065, time + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(masterGain);

      osc.start(time);
      osc.stop(time + 0.2);
    } catch {}
  }

  if (step % 2 === 0) {
    try {
      const bassOsc = ctx.createOscillator();
      const bassGain = ctx.createGain();

      bassOsc.type = "triangle";
      let bassFreq = bassNotes[step];
      if (step % 4 === 2) bassFreq *= 2.0;

      bassOsc.frequency.setValueAtTime(bassFreq, time);
      bassGain.gain.setValueAtTime(0.0001, time);
      bassGain.gain.linearRampToValueAtTime(0.12, time + 0.02);
      bassGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

      bassOsc.connect(bassGain);
      bassGain.connect(masterGain);

      bassOsc.start(time);
      bassOsc.stop(time + 0.24);
    } catch {}
  }
};

export const setMusicMode = (mode: MusicMode) => {
  currentMusicMode = mode;
  stopChristmasMenuMusic();

  if (mode === "soundtrack") {
    stopProceduralSequencer();
    if (customBgMusic) customBgMusic.pause();
    isCustomMusicPlayingState = false;
    syncSoundtrackPlayback(true);
  } else if (mode === "c418") {
    stopSoundtrackAudio();
    if (customBgMusic) customBgMusic.pause();
    isCustomMusicPlayingState = false;
    startC418MusicLoop();
  } else if (mode === "chiptune") {
    stopSoundtrackAudio();
    if (customBgMusic) customBgMusic.pause();
    isCustomMusicPlayingState = false;
    startChiptuneSequencer();
  } else if (mode === "custom") {
    stopSoundtrackAudio();
    stopProceduralSequencer();
    if (customBgMusic) {
      syncHtmlAudioVolumes();
      customBgMusic.play().catch(() => {});
      isCustomMusicPlayingState = true;
    }
  }
};

export const getCurrentMusicMode = (): MusicMode => currentMusicMode;

export const getMusicTrackTitle = (): string => {
  if (christmasMusicPlaying) {
    return "Navidad 8-Bit - Melodía Festiva";
  }
  if (currentMusicMode === "custom") {
    return customMusicName ? `MP3: ${customMusicName}` : "Música Personalizada";
  }
  if (currentMusicMode === "soundtrack") {
    return getActiveSoundtrackEntry().title;
  }
  return currentTrackName;
};

export const skipToNextTrack = () => {
  if (christmasMusicPlaying) return;
  if (currentMusicMode === "soundtrack") {
    if (currentMusicScene === "world") {
      worldTrackIdx = (worldTrackIdx + 1) % WORLD_SOUNDTRACKS.length;
      syncSoundtrackPlayback(true);
    } else if (soundtrackAudio) {
      soundtrackAudio.currentTime = 0;
      syncSoundtrackPlayback(false);
    }
  } else if (currentMusicMode === "c418") {
    currentTrackIndex = (currentTrackIndex + 1) % AMBIENT_TRACKS.length;
    startC418MusicLoop();
  }
};

export const setUseProceduralMusic = (use: boolean) => {
  setMusicMode(use ? "soundtrack" : "custom");
};

export const getUseProceduralMusic = () => currentMusicMode !== "custom";

export const setCustomBackgroundMusicFile = (file: File) => {
  try {
    stopChristmasMenuMusic();
    stopSoundtrackAudio();
    if (customBgMusic) {
      customBgMusic.pause();
      customBgMusic.src = "";
    }
    stopProceduralSequencer();
    const url = URL.createObjectURL(file);
    customBgMusic = new Audio(url);
    customBgMusic.loop = true;
    customMusicName = file.name;
    currentMusicMode = "custom";
    isCustomMusicPlayingState = true;
    syncHtmlAudioVolumes();
    customBgMusic.play().catch(() => {});
  } catch (err) {
    console.error("Error setting custom background music file:", err);
  }
};

export const playCustomBackgroundMusic = () => {
  stopChristmasMenuMusic();
  isCustomMusicPlayingState = true;
  currentMusicMode = "custom";
  stopSoundtrackAudio();
  stopProceduralSequencer();
  if (customBgMusic) {
    syncHtmlAudioVolumes();
    customBgMusic.play().catch(() => {});
  }
};

export const pauseCustomBackgroundMusic = () => {
  isCustomMusicPlayingState = false;
  if (customBgMusic) {
    customBgMusic.pause();
  }
  stopProceduralSequencer();
};

export const setCustomBackgroundMusicVolume = (vol: number) => {
  setAudioChannelVolume("music", vol);
};

export const getCustomBackgroundMusicVolume = () => channelVolumes.music;
export const getCustomMusicName = () => customMusicName;
export const isCustomMusicPlaying = () => isCustomMusicPlayingState;
export const isCustomMusicLoaded = () => customBgMusic !== null;

export const playBackgroundMusic = () => {
  if (isHiddenOrBackground() || christmasMusicPlaying) return;
  if (currentMusicMode === "soundtrack") {
    bgMusicStarted = true;
    ensureSoundtrackPlaying();
    return;
  }
  const ctx = initAudio();
  if (!ctx || bgMusicStarted) return;
  bgMusicStarted = true;

  if (currentMusicMode === "c418") {
    startC418MusicLoop();
  } else if (currentMusicMode === "chiptune") {
    startChiptuneSequencer();
  } else if (currentMusicMode === "custom" && customBgMusic) {
    syncHtmlAudioVolumes();
    customBgMusic.play().catch(() => {});
  }
};

// --- ENTITY / WORLD SFX ---

export const playSleepSound = () => {
  if (!tryAcquireSfxSlot("sleep", 1200, "high", 2000)) return;
  const ctx = initAudio();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(120, ctx.currentTime);
  osc.frequency.linearRampToValueAtTime(180, ctx.currentTime + 1.0);
  osc.frequency.linearRampToValueAtTime(100, ctx.currentTime + 2.0);

  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.5);
  gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 1.5);
  gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 2.0);

  osc.connect(gain);
  gain.connect(getAmbientDest(ctx));

  osc.start();
  osc.stop(ctx.currentTime + 2.0);
};

export const playAttackSwingSound = () => {
  if (!tryAcquireSfxSlot("swing", 120, "normal", 130)) return;
  try {
    const ctx = initAudio();
    if (!ctx || ctx.state === "suspended") return;
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(800, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.12);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    filter.connect(gain);
    gain.connect(getSfxDest(ctx));
    playNoiseSnippet(ctx, filter, "short", now, 0.12);
  } catch {}
};

export const playHurtSound = () => {
  if (!tryAcquireSfxSlot("hurt", 150, "critical", 160)) return;
  try {
    const ctx = initAudio();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(130, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(70, ctx.currentTime + 0.15);

    gain.gain.setValueAtTime(0.24, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);

    osc.connect(gain);
    gain.connect(getSfxDest(ctx));
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {}
};

export const playZombieSound = (pos?: Vector3D) => {
  playCreatureSound(EntityType.ZOMBIE, "ambient", pos);
};

export const playCatSound = (pos?: Vector3D) => {
  playCreatureSound(EntityType.CAT, "ambient", pos);
};

export const playCreeperSizzle = (pos?: Vector3D) => {
  playCreatureSound(EntityType.CREEPER, "attack", pos);
};

export const playExplosionSound = (pos?: Vector3D) => {
  if (!tryAcquireSfxSlot("explosion", 180, "critical", 800)) return;
  try {
    const ctx = initAudio();
    if (!ctx) return;
    const dest = createSpatialDest(ctx, getSfxDest(ctx), pos, 44);
    if (!dest) return;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(300, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(30, ctx.currentTime + 0.8);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.36, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);

    filter.connect(gain);
    gain.connect(dest);
    playNoiseSnippet(ctx, filter, "medium", ctx.currentTime, 0.8);
  } catch {}
};

export const playBowShootSound = (pos?: Vector3D) => {
  if (!tryAcquireSfxSlot("bow", 110, "normal", 110)) return;
  try {
    const ctx = initAudio();
    if (!ctx) return;
    const dest = createSpatialDest(ctx, getSfxDest(ctx), pos, 28);
    if (!dest) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(300, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);

    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);

    osc.connect(gain);
    gain.connect(dest);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  } catch {}
};

export const playCreatureSound = (
  entityType: EntityType | string,
  mood: "ambient" | "hurt" | "attack" | "step" = "ambient",
  pos?: Vector3D
) => {
  const kind = String(entityType || "pig").toLowerCase();
  const cooldown = mood === "hurt" || mood === "attack" ? 260 : 1200;
  const prio: SfxPriority = mood === "hurt" || mood === "attack" ? "normal" : "low";
  if (!tryAcquireSfxSlot(`creature_${kind}_${mood}`, cooldown, prio, 420)) return;

  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground()) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const baseDest = getCreaturesDest(ctx);
    const dest = createSpatialDest(ctx, baseDest, pos, mood === "attack" ? 32 : 24);
    if (!dest) return;

    const now = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;

    if (kind === "creeper" && mood === "attack") {
      const filter = ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.setValueAtTime(3800, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.008, now + 0.48);
      filter.connect(gain);
      gain.connect(dest);
      playNoiseSnippet(ctx, filter, "medium", now, 0.48);
      return;
    }

    if (kind === "cat") {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      osc.type = "triangle";
      osc2.type = "sine";
      const pitchShift = mood === "hurt" ? 1.25 : jitter;
      osc.frequency.setValueAtTime(440 * pitchShift, now);
      osc.frequency.exponentialRampToValueAtTime(760 * pitchShift, now + 0.11);
      osc.frequency.exponentialRampToValueAtTime(360 * pitchShift, now + 0.34);
      osc2.frequency.setValueAtTime(880 * pitchShift, now);
      osc2.frequency.exponentialRampToValueAtTime(1480 * pitchShift, now + 0.11);
      osc2.frequency.exponentialRampToValueAtTime(720 * pitchShift, now + 0.34);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1350, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 0.36);
      osc2.stop(now + 0.36);
      return;
    }

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    let wave: OscillatorType = "triangle";
    let f0 = 180;
    let f1 = 140;
    let dur = 0.24;
    let peak = mood === "hurt" ? 0.14 : 0.065;
    let cutoff = 700;

    if (kind === "cow") {
      wave = "sawtooth";
      f0 = mood === "hurt" ? 150 : 95 * jitter;
      f1 = mood === "hurt" ? 95 : 72 * jitter;
      dur = 0.42;
      cutoff = 280;
    } else if (kind === "sheep") {
      wave = "sawtooth";
      f0 = 260 * jitter;
      f1 = 210 * jitter;
      dur = 0.32;
      cutoff = 620;
    } else if (kind === "pig") {
      wave = "triangle";
      f0 = mood === "hurt" ? 410 : 190 * jitter;
      f1 = mood === "hurt" ? 240 : 280 * jitter;
      dur = 0.18;
      cutoff = 850;
    } else if (kind === "chicken") {
      wave = "square";
      f0 = 640 * jitter;
      f1 = 420 * jitter;
      dur = 0.09;
      peak = 0.032;
      cutoff = 1400;
    } else if (kind === "wolf") {
      wave = mood === "attack" ? "sawtooth" : "triangle";
      f0 = mood === "attack" ? 190 : 320 * jitter;
      f1 = mood === "attack" ? 115 : 440 * jitter;
      dur = mood === "attack" ? 0.28 : 0.34;
      cutoff = mood === "attack" ? 540 : 900;
    } else if (kind === "frog") {
      wave = "sine";
      f0 = 145 * jitter;
      f1 = 230 * jitter;
      dur = 0.14;
      cutoff = 600;
    } else if (kind === "villager") {
      wave = "triangle";
      f0 = mood === "hurt" ? 240 : 175 * jitter;
      f1 = mood === "hurt" ? 155 : 148 * jitter;
      dur = 0.22;
      cutoff = 520;
    } else if (kind === "zombie" || kind === "frozen_zombie") {
      wave = "sawtooth";
      f0 = kind === "frozen_zombie" ? 105 * jitter : 82 * jitter;
      f1 = 52 * jitter;
      dur = 0.4;
      cutoff = 190;
    } else if (kind === "skeleton") {
      wave = "square";
      f0 = 920 * jitter;
      f1 = 340 * jitter;
      dur = 0.08;
      peak = 0.038;
      cutoff = 1600;
    } else if (kind === "spider") {
      wave = "sawtooth";
      f0 = 510 * jitter;
      f1 = 220 * jitter;
      dur = 0.16;
      cutoff = 1200;
    } else if (kind === "enderman") {
      wave = "sawtooth";
      f0 = mood === "attack" ? 680 : 165 * jitter;
      f1 = mood === "attack" ? 140 : 90 * jitter;
      dur = 0.38;
      cutoff = 1100;
    } else if (kind === "ender_dragon") {
      wave = "sawtooth";
      f0 = 64 * jitter;
      f1 = 38 * jitter;
      dur = 0.6;
      peak = 0.16;
      cutoff = 360;
    } else if (kind === "iron_golem") {
      wave = "triangle";
      f0 = 98;
      f1 = 44;
      dur = 0.28;
      peak = 0.11;
      cutoff = 320;
    }

    if (mood === "hurt") {
      f0 *= 1.18;
      f1 *= 0.82;
      dur = Math.min(dur, 0.2);
    } else if (mood === "step") {
      dur = 0.06;
      peak *= 0.45;
    }

    osc.type = wave;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, f1), now + dur);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  } catch {}
};

// --- PROCEDURAL JUKEBOX & MUSIC DISC SYSTEM (with automatic background music ducking) ---

interface ActiveJukebox {
  intervalId: ReturnType<typeof setInterval>;
  nodes: Array<{ stop?: () => void; disconnect?: () => void }>;
}

const activeJukeboxes: Record<string, ActiveJukebox> = {};

const updateMusicDucking = () => {
  syncHtmlAudioVolumes();
  if (audioCtx && musicBusGain) {
    const duck = Object.keys(activeJukeboxes).length > 0 ? 0.28 : 1;
    musicBusGain.gain.setTargetAtTime(channelVolumes.music * duck, audioCtx.currentTime, 0.25);
  }
};

export const playJukeboxMusic = (jukeboxKey: string, discType: BlockType) => {
  try {
    const ctx = initAudio();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    stopJukeboxMusic(jukeboxKey);

    let bpm = 120;
    let melody: number[] = [];
    let bass: number[] = [];
    let waveType: OscillatorType = "triangle";
    let bassWaveType: OscillatorType = "sine";

    if (discType === BlockType.MUSIC_DISC_CAT) {
      bpm = 125;
      melody = [64, 66, 68, 71, 73, 71, 68, 66, 64, 68, 71, 73, 76, 73, 71, 68];
      bass = [40, 40, 44, 44, 45, 45, 47, 47];
      waveType = "triangle";
      bassWaveType = "sine";
    } else if (discType === BlockType.MUSIC_DISC_CHIRP) {
      bpm = 105;
      melody = [67, 69, 71, 74, 76, 74, 71, 69, 67, 71, 74, 76, 79, 76, 74, 71];
      bass = [43, 43, 47, 47, 48, 48, 50, 50];
      waveType = "sawtooth";
      bassWaveType = "triangle";
    } else if (discType === BlockType.MUSIC_DISC_BLOCKS) {
      bpm = 80;
      melody = [60, 64, 67, 72, 67, 64, 60, 62, 65, 69, 74, 69, 65, 62];
      bass = [36, 36, 36, 36, 38, 38, 38, 38];
      waveType = "sine";
      bassWaveType = "sine";
    } else if (discType === BlockType.MUSIC_DISC_MELLOHI) {
      bpm = 92;
      melody = [57, 59, 60, 64, 62, 60, 59, 56, 57, 59, 60, 57, 52, 57, 59, 60];
      bass = [33, 33, 32, 32, 33, 33, 33, 33];
      waveType = "sawtooth";
      bassWaveType = "triangle";
    } else {
      return;
    }

    const stepDuration = 60 / bpm / 2;
    let step = 0;
    const nodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
    // Jukebox routes through sfx/master rather than ducked background music so it stands out cleanly
    const jukeboxGain = ctx.createGain();
    jukeboxGain.gain.setValueAtTime(Math.max(0.15, channelVolumes.music * 1.15), ctx.currentTime);
    jukeboxGain.connect(masterGainNode || ctx.destination);
    nodes.push(jukeboxGain);

    const playNote = (time: number, midiNote: number, dur: number, type: OscillatorType, volume: number) => {
      if (midiNote === 0) return;
      const freq = 440 * Math.pow(2, (midiNote - 69) / 12);
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, time);

        if (discType === BlockType.MUSIC_DISC_CHIRP && Math.random() > 0.4) {
          osc.frequency.exponentialRampToValueAtTime(freq * 0.96, time + dur);
        }

        gain.gain.setValueAtTime(volume, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + dur - 0.015);

        osc.connect(gain);
        gain.connect(jukeboxGain);
        osc.start(time);
        osc.stop(time + dur);

        nodes.push(osc, gain);
        if (nodes.length > 80) nodes.splice(1, 20);
      } catch {}
    };

    const playDrum = (time: number) => {
      try {
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.012, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.025);

        const filter = ctx.createBiquadFilter();
        filter.type = "highpass";
        filter.frequency.setValueAtTime(9000, time);

        filter.connect(gain);
        gain.connect(jukeboxGain);
        const src = playNoiseSnippet(ctx, filter, "short", time, 0.03);
        nodes.push(src, gain);
      } catch {}
    };

    let nextNoteTime = ctx.currentTime + 0.05;
    const scheduleAheadTime = 0.15;

    const intervalId = setInterval(() => {
      if (isHiddenOrBackground() || ctx.state !== "running") {
        nextNoteTime = ctx.currentTime + 0.05;
        return;
      }
      while (nextNoteTime < ctx.currentTime + scheduleAheadTime) {
        const currentStep = step;
        const mNote = melody[currentStep % melody.length];
        const bNote = bass[Math.floor(currentStep / 2) % bass.length];
        const vol = discType === BlockType.MUSIC_DISC_BLOCKS ? 0.055 : 0.04;
        playNote(nextNoteTime, mNote, stepDuration * 0.85, waveType, vol);

        if (currentStep % 2 === 0) {
          playNote(nextNoteTime, bNote, stepDuration * 1.7, bassWaveType, vol * 1.4);
        }
        if (
          (discType === BlockType.MUSIC_DISC_CAT || discType === BlockType.MUSIC_DISC_CHIRP) &&
          currentStep % 2 === 1
        ) {
          playDrum(nextNoteTime);
        }

        nextNoteTime += stepDuration;
        step++;
      }
    }, 45);

    activeJukeboxes[jukeboxKey] = { intervalId, nodes };
    updateMusicDucking();
  } catch (err) {
    console.error("Failed to play jukebox music:", err);
  }
};

export const stopJukeboxMusic = (jukeboxKey: string) => {
  const active = activeJukeboxes[jukeboxKey];
  if (active) {
    clearInterval(active.intervalId);
    active.nodes.forEach((node) => {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch {}
    });
    delete activeJukeboxes[jukeboxKey];
    updateMusicDucking();
  }
};

export const stopAllJukeboxMusic = () => {
  Object.keys(activeJukeboxes).forEach(stopJukeboxMusic);
};

// --- CHRISTMAS 8-BIT MENU MUSIC (mutually exclusive with main soundtrack) & GAMEPLAY SFX ---

let christmasMusicInterval: ReturnType<typeof setInterval> | null = null;
let christmasMusicNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
let christmasMusicPlaying = false;

export const startChristmasMenuMusic = () => {
  try {
    if (christmasMusicPlaying) return;
    const ctx = initAudio();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    // Mutually exclude background music so tracks never clash
    stopSoundtrackAudio();
    if (customBgMusic && !customBgMusic.paused) customBgMusic.pause();
    stopProceduralSequencer();

    christmasMusicPlaying = true;
    const dest = getMusicDest(ctx);

    const melody = [
      76, 76, 76, 0,  76, 76, 76, 0,
      76, 79, 72, 74, 76, 0,  0,  0,
      77, 77, 77, 77, 77, 76, 76, 76,
      76, 74, 74, 76, 74, 0,  79, 0,
      76, 76, 76, 0,  76, 76, 76, 0,
      76, 79, 72, 74, 76, 0,  0,  0,
      77, 77, 77, 77, 77, 76, 76, 76,
      79, 79, 77, 74, 72, 0,  0,  0,
    ];
    const bass = [
      48, 0, 55, 0, 48, 0, 55, 0,
      48, 0, 52, 0, 48, 0, 55, 0,
      53, 0, 48, 0, 48, 0, 52, 0,
      50, 0, 55, 0, 55, 0, 43, 0,
      48, 0, 55, 0, 48, 0, 55, 0,
      48, 0, 52, 0, 48, 0, 55, 0,
      53, 0, 48, 0, 48, 0, 52, 0,
      55, 0, 43, 0, 48, 0, 48, 0,
    ];

    const stepDur = 0.21;
    let step = 0;
    let nextTime = ctx.currentTime + 0.08;

    const scheduleNote = (time: number, midi: number, wave: OscillatorType, vol: number, dur: number) => {
      if (!midi) return;
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), time);
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0008, time + dur);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(time);
        osc.stop(time + dur + 0.01);
        christmasMusicNodes.push(osc, gain);
        if (christmasMusicNodes.length > 96) {
          christmasMusicNodes.splice(0, 32);
        }
      } catch {}
    };

    christmasMusicInterval = setInterval(() => {
      if (!christmasMusicPlaying || isHiddenOrBackground() || ctx.state !== "running") {
        nextTime = ctx.currentTime + 0.08;
        return;
      }
      while (nextTime < ctx.currentTime + 0.25) {
        const idx = step % melody.length;
        scheduleNote(nextTime, melody[idx], "square", 0.024, stepDur * 0.85);
        scheduleNote(nextTime, bass[idx], "triangle", 0.032, stepDur * 1.4);
        nextTime += stepDur;
        step++;
      }
    }, 65);
  } catch {}
};

export const stopChristmasMenuMusic = () => {
  const wasPlaying = christmasMusicPlaying;
  christmasMusicPlaying = false;
  if (christmasMusicInterval) {
    clearInterval(christmasMusicInterval);
    christmasMusicInterval = null;
  }
  christmasMusicNodes.forEach((n) => {
    try {
      n.stop?.();
      n.disconnect?.();
    } catch {}
  });
  christmasMusicNodes = [];
  if (wasPlaying && bgMusicStarted && !isHiddenOrBackground()) {
    if (currentMusicMode === "soundtrack") ensureSoundtrackPlaying();
    else if (currentMusicMode === "c418") startC418MusicLoop();
    else if (currentMusicMode === "chiptune") startChiptuneSequencer();
    else if (currentMusicMode === "custom" && isCustomMusicPlayingState && customBgMusic) {
      customBgMusic.play().catch(() => {});
    }
  }
};

export const playMiningTickSound = (hardnessFactor: number = 1) => {
  if (!tryAcquireSfxSlot("mining_tick", 125, "low", 60)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    const base = Math.max(95, Math.min(340, 220 / Math.max(0.5, hardnessFactor)));
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.55, t + 0.045);
    gain.gain.setValueAtTime(0.045, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(gain);
    gain.connect(getSfxDest(ctx));
    osc.start(t);
    osc.stop(t + 0.055);
  } catch {}
};

export const playIceSkateSound = (volumeScale: number = 1) => {
  if (!tryAcquireSfxSlot("ice_skate", 140, "low", 85)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1100 + Math.random() * 250, t);
    osc.frequency.exponentialRampToValueAtTime(1800, t + 0.07);
    const peakGain = Math.max(0.005, Math.min(0.08, 0.022 * volumeScale));
    gain.gain.setValueAtTime(peakGain, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain);
    gain.connect(getSfxDest(ctx));
    osc.start(t);
    osc.stop(t + 0.08);
  } catch {}
};

export const playDropPickupSound = () => {
  if (!tryAcquireSfxSlot("pickup", 65, "normal", 85)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(580, t);
    osc.frequency.exponentialRampToValueAtTime(1180, t + 0.065);
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain);
    gain.connect(getSfxDest(ctx));
    osc.start(t);
    osc.stop(t + 0.08);
  } catch {}
};

export const playCandyCoinSound = () => {
  if (!tryAcquireSfxSlot("candy_coin", 85, "high", 220)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const dest = getUiDest(ctx);
    [987.77, 1318.51].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(freq, t + i * 0.065);
      gain.gain.setValueAtTime(0.04, t + i * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.065 + 0.14);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t + i * 0.065);
      osc.stop(t + i * 0.065 + 0.15);
    });
  } catch {}
};

export const playGiftOpenSound = () => {
  if (!tryAcquireSfxSlot("gift_open", 180, "critical", 380)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const dest = getUiDest(ctx);
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t + i * 0.055);
      gain.gain.setValueAtTime(0.055, t + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.055 + 0.22);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.23);
    });
  } catch {}
};

export const playEnchantSound = () => {
  if (!tryAcquireSfxSlot("enchant", 200, "critical", 420)) return;
  try {
    const ctx = initAudio();
    if (!ctx || isHiddenOrBackground() || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const dest = getUiDest(ctx);
    [440, 659.25, 880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t + i * 0.06);
      gain.gain.setValueAtTime(0.045, t + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.06 + 0.28);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t + i * 0.06);
      osc.stop(t + i * 0.06 + 0.3);
    });
  } catch {}
};
