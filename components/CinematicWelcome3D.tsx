import React, { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { BlockType } from "../types";
import { BLOCK_COLORS } from "../constants";
import { isSoftwareWebGL } from "../utils/webglUtils";
import {
  WELCOME_AUDIO_SRC,
  WELCOME_DURATION_SEC,
  WELCOME_MAJOR_DROPS,
  WelcomeAudioSample,
  formatWelcomeTime,
  markWelcomeDismissed,
  sampleWelcomeAudioState,
} from "../services/welcomeTimeline";

export interface CinematicWelcome3DProps {
  onFinish: () => void;
  lang?: "es" | "en";
  reduceVisualEffects?: boolean;
}

// Pre-allocated math helpers at module scope — ZERO GC allocations in animation loop
const _mat4 = new THREE.Matrix4();
const _posMat = new THREE.Matrix4();
const _scaleMat = new THREE.Matrix4();
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3(1, 1, 1);
const _targetSky = new THREE.Color();
const _targetFog = new THREE.Color();
const _targetSun = new THREE.Color();

// Procedural 5x7 crisp voxel grid font covering INFDEV MOBILE
const VOXEL_FONT: Record<string, string[]> = {
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  V: ["#...#", "#...#", "#...#", "#...#", ".#.#.", ".#.#.", "..#.."],
  M: ["#...#", "##.##", "#.#.#", "#...#", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
};

// Deterministic pseudo-random helper so terrain & textures are identical every run
function hash2(x: number, z: number, seed = 0): number {
  const s = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Crisp 16x16 NearestFilter procedural pixel textures matching MenuPanorama3D identity
function createVoxelPixelTexture(
  kind: BlockType | "portal" | "glowstone" | "emerald_ore" | "gold_ore",
  face: "top" | "side" | "bottom" = "side"
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext("2d")!;

  const fillNoise = (hex: string, amount: number, seed: number) => {
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 16, 16);
    const img = ctx.getImageData(0, 0, 16, 16);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (hash2(i * 0.25, seed, 3) - 0.5) * amount;
      img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
      img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
      img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
    }
    ctx.putImageData(img, 0, 0);
  };

  if (kind === BlockType.GRASS) {
    if (face === "top") {
      fillNoise("#5ea632", 30, 1);
    } else if (face === "side") {
      fillNoise("#866043", 34, 2);
      ctx.fillStyle = "#5ea632";
      for (let x = 0; x < 16; x++) {
        const h = 3 + Math.floor(Math.sin(x * 1.4) * 1.2 + hash2(x, 1, 7) * 2.2);
        ctx.fillRect(x, 0, 1, Math.min(6, Math.max(2, h)));
      }
    } else {
      fillNoise("#866043", 34, 3);
    }
  } else if (kind === BlockType.DIRT) {
    fillNoise("#866043", 38, 4);
  } else if (kind === BlockType.STONE) {
    fillNoise("#7a7a7a", 30, 5);
    ctx.fillStyle = "#5a5a5a";
    ctx.fillRect(2, 4, 4, 1);
    ctx.fillRect(9, 11, 5, 1);
    ctx.fillRect(5, 8, 2, 1);
  } else if (kind === BlockType.LOG) {
    if (face === "top" || face === "bottom") {
      fillNoise("#bc9862", 20, 6);
      ctx.strokeStyle = "#6e512e";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(3, 3, 10, 10);
      ctx.strokeRect(6, 6, 4, 4);
    } else {
      fillNoise("#6b4e2e", 22, 7);
      ctx.fillStyle = "#4a331c";
      for (let x = 0; x < 16; x += 3) ctx.fillRect(x, 0, 1, 16);
    }
  } else if (kind === BlockType.LEAVES) {
    fillNoise("#3a7a28", 42, 8);
    ctx.fillStyle = "#265419";
    for (let i = 0; i < 22; i++) {
      ctx.fillRect(Math.floor(hash2(i, 2, 9) * 16), Math.floor(hash2(i, 5, 9) * 16), 1, 1);
    }
  } else if (kind === BlockType.CHERRY_LEAVES) {
    fillNoise("#f59ec5", 28, 10);
    ctx.fillStyle = "#fce7f3";
    for (let i = 0; i < 18; i++) {
      ctx.fillRect(Math.floor(hash2(i, 3, 11) * 16), Math.floor(hash2(i, 7, 11) * 16), 1, 1);
    }
  } else if (kind === BlockType.SNOW) {
    fillNoise("#f1f7fd", 14, 12);
    ctx.fillStyle = "#dbeafe";
    ctx.fillRect(2, 3, 3, 1);
    ctx.fillRect(10, 11, 4, 1);
  } else if (kind === BlockType.SAND) {
    fillNoise("#e8d394", 24, 13);
  } else if (kind === BlockType.OBSIDIAN) {
    fillNoise("#181026", 20, 14);
    ctx.fillStyle = "#3b2159";
    ctx.fillRect(2, 2, 4, 2);
    ctx.fillRect(10, 9, 3, 3);
    ctx.fillRect(4, 12, 3, 2);
  } else if (kind === "portal") {
    fillNoise("#7e22ce", 45, 15);
    ctx.fillStyle = "#c084fc";
    ctx.fillRect(2, 4, 4, 2);
    ctx.fillRect(8, 2, 5, 3);
    ctx.fillRect(5, 10, 6, 2);
    ctx.fillStyle = "#f3e8ff";
    ctx.fillRect(3, 5, 2, 1);
    ctx.fillRect(10, 3, 2, 1);
  } else if (kind === "glowstone") {
    fillNoise("#f59e0b", 35, 16);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(2, 2, 4, 3);
    ctx.fillRect(9, 4, 4, 4);
    ctx.fillRect(4, 10, 5, 4);
    ctx.fillRect(11, 11, 3, 3);
  } else if (kind === BlockType.DIAMOND_ORE) {
    fillNoise("#777777", 25, 17);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(3, 4, 3, 2);
    ctx.fillRect(10, 5, 2, 3);
    ctx.fillRect(5, 11, 4, 2);
    ctx.fillStyle = "#a5f3fc";
    ctx.fillRect(4, 4, 1, 1);
    ctx.fillRect(10, 6, 1, 1);
  } else if (kind === "emerald_ore") {
    fillNoise("#777777", 25, 18);
    ctx.fillStyle = "#10b981";
    ctx.fillRect(3, 3, 3, 3);
    ctx.fillRect(10, 8, 3, 3);
    ctx.fillStyle = "#6ee7b7";
    ctx.fillRect(4, 4, 1, 1);
    ctx.fillRect(11, 9, 1, 1);
  } else if (kind === "gold_ore") {
    fillNoise("#777777", 25, 19);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(2, 5, 3, 2);
    ctx.fillRect(9, 3, 4, 2);
    ctx.fillRect(6, 11, 4, 2);
    ctx.fillStyle = "#fef9c3";
    ctx.fillRect(10, 3, 2, 1);
  } else {
    fillNoise(BLOCK_COLORS[kind as BlockType] || "#888888", 24, 20);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildVoxelWord(
  text: string,
  frontColor: string,
  sideColor: string,
  voxelSize: number,
  depthScale: number,
  geos: THREE.BufferGeometry[],
  mats: THREE.Material[]
): THREE.Group {
  const grp = new THREE.Group();
  const spacing = 6;
  const totalW = text.length * spacing - 1;
  const startX = -(totalW * voxelSize) / 2;

  const boxGeo = new THREE.BoxGeometry(voxelSize * 0.96, voxelSize * 0.96, voxelSize * depthScale);
  const frontMat = new THREE.MeshStandardMaterial({
    color: frontColor,
    roughness: 0.55,
    metalness: 0.08,
    emissive: frontColor,
    emissiveIntensity: 0.16,
  });
  const backMat = new THREE.MeshLambertMaterial({ color: sideColor });
  geos.push(boxGeo);
  mats.push(frontMat, backMat);

  const coords: number[] = [];
  for (let ci = 0; ci < text.length; ci++) {
    const ch = text[ci].toUpperCase();
    const grid = VOXEL_FONT[ch];
    if (!grid) continue;
    const ox = startX + ci * spacing * voxelSize;
    for (let r = 0; r < grid.length; r++) {
      const row = grid[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === "#") {
          coords.push(ox + c * voxelSize, (grid.length - 1 - r) * voxelSize, 0);
        }
      }
    }
  }

  const count = coords.length / 3;
  if (count > 0) {
    const frontInst = new THREE.InstancedMesh(boxGeo, frontMat, count);
    const backInst = new THREE.InstancedMesh(boxGeo, backMat, count);
    _scaleMat.makeScale(0.97, 0.97, 1.0);
    for (let i = 0; i < count; i++) {
      const x = coords[i * 3];
      const y = coords[i * 3 + 1];
      _mat4.makeTranslation(x, y, 0);
      frontInst.setMatrixAt(i, _mat4);
      _posMat.makeTranslation(x + voxelSize * 0.16, y - voxelSize * 0.16, -voxelSize * 0.45);
      _mat4.multiplyMatrices(_posMat, _scaleMat);
      backInst.setMatrixAt(i, _mat4);
    }
    frontInst.instanceMatrix.needsUpdate = true;
    backInst.instanceMatrix.needsUpdate = true;
    frontInst.computeBoundingSphere();
    backInst.computeBoundingSphere();
    grp.add(frontInst, backInst);
  }
  return grp;
}

export const CinematicWelcome3D: React.FC<CinematicWelcome3DProps> = ({
  onFinish,
  lang = "es",
  reduceVisualEffects = false,
}) => {
  const es = lang === "es";
  const isReducedEffects = Boolean(reduceVisualEffects);
  const mountRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const finishedRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [audioStarted, setAudioStarted] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [timeDisplay, setTimeDisplay] = useState(0);
  const [fadeOpacity, setFadeOpacity] = useState(0);
  const [sectionLabel, setSectionLabel] = useState(es ? "Despertar" : "Awakening");
  const lastUiSyncRef = useRef(0);

  const audioStartedRef = useRef(false);
  audioStartedRef.current = audioStarted;

  const handleCompleteOrSkip = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    markWelcomeDismissed();
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.src = "";
        audio.load();
      } catch {}
    }
    onFinishRef.current();
  }, []);

  const handleTapStart = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      audio.loop = false;
      const p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          setNeedsTapToPlay(false);
          setAudioStarted(true);
        }).catch(() => {
          setNeedsTapToPlay(true);
        });
      } else {
        setNeedsTapToPlay(false);
        setAudioStarted(true);
      }
    } catch {
      setNeedsTapToPlay(true);
    }
  }, []);

  // Attempt autoplay once on mount — gracefully show tap trigger on Android/browser policy block
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.loop = false;
    audio.volume = 1.0;

    const onEnded = () => handleCompleteOrSkip();
    const onPlay = () => {
      setNeedsTapToPlay(false);
      setAudioStarted(true);
    };
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("play", onPlay);

    try {
      const p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          setNeedsTapToPlay(false);
          setAudioStarted(true);
        }).catch(() => {
          setNeedsTapToPlay(true);
        });
      }
    } catch {
      setNeedsTapToPlay(true);
    }

    return () => {
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("play", onPlay);
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {}
    };
  }, [handleCompleteOrSkip]);

  // Dedicated Three.js 3D Voxel Cinematic Engine
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = isSoftwareWebGL();
    const lowDetail = isSoftwareGl || isReducedEffects;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#080d1d");
    scene.fog = new THREE.FogExp2("#0d162d", 0.017);

    const width = Math.max(1, container.clientWidth || window.innerWidth || 360);
    const height = Math.max(1, container.clientHeight || window.innerHeight || 640);
    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 200);
    camera.position.set(0, 14, 34);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: isSoftwareGl ? "low-power" : "high-performance",
        alpha: false,
        stencil: false,
      });
    } catch {
      setWebglFailed(true);
      return;
    }
    setWebglFailed(false);

    const computeDpr = () => {
      if (lowDetail) return 0.75;
      return Math.min(window.devicePixelRatio || 1, 1.5);
    };
    renderer.setSize(width, height);
    renderer.setPixelRatio(computeDpr());
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    if (!isSoftwareGl) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
    }
    container.appendChild(renderer.domElement);

    // Track EVERY created GPU resource for guaranteed disposal on unmount/skip
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const texs: THREE.Texture[] = [];

    const mkTex = (
      kind: BlockType | "portal" | "glowstone" | "emerald_ore" | "gold_ore",
      face: "top" | "side" | "bottom" = "side"
    ) => {
      const t = createVoxelPixelTexture(kind, face);
      texs.push(t);
      return t;
    };

    // Balanced warm/cool stylized voxel lighting (zero heavy shadow maps for Android speed)
    const ambientLight = new THREE.AmbientLight("#8db4e8", 0.35);
    const hemiLight = new THREE.HemisphereLight("#93c5fd", "#4b382a", 0.45);
    const sunLight = new THREE.DirectionalLight("#fff4d6", 0.55);
    sunLight.position.set(28, 42, 22);
    const portalLight = new THREE.PointLight("#a855f7", 0.4, 24, 1.6);
    portalLight.position.set(0, 9, -8);
    scene.add(ambientLight, hemiLight, sunLight, portalLight);

    // Sun & Moon voxel blocks in sky
    const sunGeo = new THREE.BoxGeometry(5.5, 5.5, 0.8);
    const sunMat = new THREE.MeshBasicMaterial({ color: "#fef08a" });
    geos.push(sunGeo);
    mats.push(sunMat);
    const sunBlock = new THREE.Mesh(sunGeo, sunMat);
    sunBlock.position.set(36, 30, -52);
    sunBlock.lookAt(0, 8, 0);
    scene.add(sunBlock);

    // Authentic INFDEV Pixel Textures & Materials
    const grassTop = mkTex(BlockType.GRASS, "top");
    const grassSide = mkTex(BlockType.GRASS, "side");
    const grassBot = mkTex(BlockType.GRASS, "bottom");
    const grassMats = [
      new THREE.MeshLambertMaterial({ map: grassSide }),
      new THREE.MeshLambertMaterial({ map: grassSide }),
      new THREE.MeshLambertMaterial({ map: grassTop }),
      new THREE.MeshLambertMaterial({ map: grassBot }),
      new THREE.MeshLambertMaterial({ map: grassSide }),
      new THREE.MeshLambertMaterial({ map: grassSide }),
    ];
    mats.push(...grassMats);

    const dirtMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.DIRT) });
    const stoneMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.STONE) });
    const snowMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.SNOW) });
    const sandMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.SAND) });
    const obsidianMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.OBSIDIAN) });
    const logSide = mkTex(BlockType.LOG, "side");
    const logTop = mkTex(BlockType.LOG, "top");
    const logMats = [
      new THREE.MeshLambertMaterial({ map: logSide }),
      new THREE.MeshLambertMaterial({ map: logSide }),
      new THREE.MeshLambertMaterial({ map: logTop }),
      new THREE.MeshLambertMaterial({ map: logTop }),
      new THREE.MeshLambertMaterial({ map: logSide }),
      new THREE.MeshLambertMaterial({ map: logSide }),
    ];
    const leavesMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.LEAVES), alphaTest: 0.25, transparent: true });
    const cherryMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.CHERRY_LEAVES), alphaTest: 0.25, transparent: true });
    const diamondMat = new THREE.MeshLambertMaterial({ map: mkTex(BlockType.DIAMOND_ORE) });
    const emeraldMat = new THREE.MeshLambertMaterial({ map: mkTex("emerald_ore") });
    const goldMat = new THREE.MeshLambertMaterial({ map: mkTex("gold_ore") });
    const portalMat = new THREE.MeshBasicMaterial({ map: mkTex("portal"), transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    const glowMat = new THREE.MeshBasicMaterial({ map: mkTex("glowstone") });
    const waterMat = new THREE.MeshLambertMaterial({ color: "#2868b2", transparent: true, opacity: 0.72 });
    const cloudMat = new THREE.MeshLambertMaterial({ color: "#ffffff", transparent: true, opacity: 0.82 });
    mats.push(
      dirtMat, stoneMat, snowMat, sandMat, obsidianMat, ...logMats,
      leavesMat, cherryMat, diamondMat, emeraldMat, goldMat, portalMat, glowMat, waterMat, cloudMat
    );

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    geos.push(boxGeo);

    // 1. Multi-biome Floating Voxel Island Diorama (using InstancedMesh — low draw calls!)
    const R = lowDetail ? 15 : 20;
    const grassPos: number[] = [];
    const dirtPos: number[] = [];
    const stonePos: number[] = [];
    const snowPos: number[] = [];
    const sandPos: number[] = [];
    const logPos: number[] = [];
    const leafPos: number[] = [];
    const cherryPos: number[] = [];

    const terrainH = (x: number, z: number) => {
      const d = Math.hypot(x, z);
      const wave = Math.sin(x * 0.16) * Math.cos(z * 0.16) * 2.5 + Math.sin((x + z) * 0.09) * 1.4;
      let h = 5 + wave;
      // Gentle snowy ridge in NW quadrant
      if (x < -4 && z < -4) h += Math.min(5, (Math.abs(x + z) - 6) * 0.35);
      // Central portal plateau
      if (Math.hypot(x, z + 8) < 4.5) h = 6;
      // Taper underside edges naturally like floating voxel continent
      if (d > R - 3.5) h -= (d - (R - 3.5)) * 0.5;
      return Math.round(h);
    };

    for (let x = -R; x <= R; x++) {
      for (let z = -R; z <= R; z++) {
        const d = Math.hypot(x, z);
        if (d > R) continue;
        const h = terrainH(x, z);
        // Biome selection around the circular diorama
        const isSnow = x < -4 && z < -4 && h >= 7;
        const isDesert = x > 6 && z > 3;
        if (isSnow) snowPos.push(x, h, z);
        else if (isDesert) sandPos.push(x, h, z);
        else grassPos.push(x, h, z);

        if (h - 1 >= 3) {
          if (isDesert) sandPos.push(x, h - 1, z);
          else dirtPos.push(x, h - 1, z);
        }
        const stoneDepth = d < R - 4 ? 2 : 1;
        for (let s = 1; s <= stoneDepth; s++) {
          const sy = h - 1 - s;
          if (sy >= 1) stonePos.push(x, sy, z);
        }
      }
    }

    const addTree = (tx: number, tz: number, isCherry: boolean) => {
      const ty = terrainH(tx, tz) + 1;
      const trunk = isCherry ? 5 : 4;
      for (let y = 0; y < trunk; y++) logPos.push(tx, ty + y, tz);
      const target = isCherry ? cherryPos : leafPos;
      for (let ly = -1; ly <= 1; ly++) {
        const rad = ly === 1 ? 1 : 2;
        for (let lx = -rad; lx <= rad; lx++) {
          for (let lz = -rad; lz <= rad; lz++) {
            if (Math.abs(lx) === rad && Math.abs(lz) === rad && hash2(tx + lx, tz + lz, ly) > 0.45) continue;
            target.push(tx + lx, ty + trunk + ly, tz + lz);
          }
        }
      }
    };

    const trees: Array<[number, number, boolean]> = [
      [-10, 5, false],
      [-7, 11, true],
      [9, -8, true],
      [13, -3, false],
      [-13, -2, false],
      [6, -13, false],
      [2, 12, true],
      [-2, 14, false],
    ];
    trees.forEach(([tx, tz, ch]) => {
      if (Math.hypot(tx, tz) < R - 2) addTree(tx, tz, ch);
    });

    const makeInst = (coords: number[], mat: THREE.Material | THREE.Material[]) => {
      const count = coords.length / 3;
      if (count === 0) return null;
      const mesh = new THREE.InstancedMesh(boxGeo, mat, count);
      for (let i = 0; i < count; i++) {
        _mat4.makeTranslation(coords[i * 3], coords[i * 3 + 1], coords[i * 3 + 2]);
        mesh.setMatrixAt(i, _mat4);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      scene.add(mesh);
      return mesh;
    };

    makeInst(grassPos, grassMats);
    makeInst(dirtPos, dirtMat);
    makeInst(stonePos, stoneMat);
    makeInst(snowPos, snowMat);
    makeInst(sandPos, sandMat);
    makeInst(logPos, logMats);
    makeInst(leafPos, leavesMat);
    makeInst(cherryPos, cherryMat);

    // Subtle reflective voxel ocean plane framing the island
    const waterGeo = new THREE.PlaneGeometry(160, 160);
    geos.push(waterGeo);
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.y = 3.2;
    scene.add(waterMesh);

    // 2. Cozy Voxel Village Cottages (warm lit windows shine in twilight verse 88–105s!)
    const windowGlowMats: THREE.MeshBasicMaterial[] = [];
    const cottageCoords: Array<[number, number, number]> = [
      [-8, 0, 0.35],
      [8, -1, -0.45],
      [7, 9, -2.1],
    ];
    cottageCoords.forEach(([cx, cz, yaw]) => {
      const cy = terrainH(cx, cz) + 0.5;
      const cGrp = new THREE.Group();
      cGrp.position.set(cx, cy, cz);
      cGrp.rotation.y = yaw;
      const wall = new THREE.Mesh(boxGeo, logMats);
      wall.scale.set(3.2, 2.2, 2.8);
      wall.position.y = 1.1;
      const roof = new THREE.Mesh(boxGeo, stoneMat);
      roof.scale.set(3.8, 0.7, 3.4);
      roof.position.y = 2.5;
      const wMat = new THREE.MeshBasicMaterial({ color: "#fde68a" });
      windowGlowMats.push(wMat);
      mats.push(wMat);
      const win = new THREE.Mesh(boxGeo, wMat);
      win.scale.set(0.9, 0.8, 0.14);
      win.position.set(0, 1.2, 1.44);
      cGrp.add(wall, roof, win);
      scene.add(cGrp);
    });

    // 3. Dramatic Obsidian Nether Portal Gateway at (0, 6.5, -8)
    const portalGroup = new THREE.Group();
    portalGroup.position.set(0, 6.5, -8);
    scene.add(portalGroup);
    const frameCoords: Array<[number, number]> = [];
    for (let px = -2; px <= 2; px++) {
      frameCoords.push([px, 0], [px, 5]);
    }
    for (let py = 1; py <= 4; py++) {
      frameCoords.push([-2, py], [2, py]);
    }
    const frameInst = new THREE.InstancedMesh(boxGeo, obsidianMat, frameCoords.length);
    frameCoords.forEach(([px, py], i) => {
      _mat4.makeTranslation(px, py + 0.5, 0);
      frameInst.setMatrixAt(i, _mat4);
    });
    frameInst.instanceMatrix.needsUpdate = true;
    frameInst.computeBoundingSphere();
    portalGroup.add(frameInst);

    const portalPaneGeo = new THREE.PlaneGeometry(3, 4);
    geos.push(portalPaneGeo);
    const portalPane = new THREE.Mesh(portalPaneGeo, portalMat);
    portalPane.position.set(0, 3.0, 0);
    portalGroup.add(portalPane);

    // 4. Audio-Synced Voxel Equalizer Ring (24 floating blocks around the island!)
    const eqCount = lowDetail ? 16 : 24;
    const eqInst = new THREE.InstancedMesh(boxGeo, emeraldMat, eqCount);
    eqInst.frustumCulled = false;
    scene.add(eqInst);

    const accentCount = lowDetail ? 10 : 16;
    const orbitBlocksInst = new THREE.InstancedMesh(boxGeo, diamondMat, accentCount);
    orbitBlocksInst.frustumCulled = false;
    scene.add(orbitBlocksInst);

    // 5. Blocky Voxel Clouds Ring Overhead
    const cloudCoords: number[] = [];
    for (let cx = -40; cx <= 40; cx += 4) {
      for (let cz = -40; cz <= 40; cz += 4) {
        const cd = Math.hypot(cx, cz);
        if (cd < 12 || cd > 44) continue;
        if (Math.sin(cx * 0.19) * Math.cos(cz * 0.19) > 0.36) {
          cloudCoords.push(cx, 25, cz);
        }
      }
    }
    const cloudInst = makeInst(cloudCoords, cloudMat);

    // 6. Stylized Square Pixel Particles (bursting on real kick hits & drops!)
    const pCount = lowDetail ? 120 : 260;
    const pGeo = new THREE.BufferGeometry();
    const pArr = new Float32Array(pCount * 3);
    const pVel = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 4 + Math.random() * 22;
      pArr[i * 3] = Math.cos(a) * rad;
      pArr[i * 3 + 1] = 6 + Math.random() * 18;
      pArr[i * 3 + 2] = Math.sin(a) * rad;
      pVel[i * 3] = Math.cos(a) * (0.4 + Math.random() * 0.9);
      pVel[i * 3 + 1] = 0.6 + Math.random() * 1.4;
      pVel[i * 3 + 2] = Math.sin(a) * (0.4 + Math.random() * 0.9);
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pArr, 3));
    const pMat = new THREE.PointsMaterial({
      color: "#6ee7b7",
      size: lowDetail ? 0.52 : 0.42,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    geos.push(pGeo);
    mats.push(pMat);
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // 7. Hero 3D Voxel "INFDEV MOBILE" Logo Crest (attached smoothly in world space!)
    const logoGroup = new THREE.Group();
    const infdevWord = buildVoxelWord("INFDEV", "#f1f5f9", "#1e293b", 0.24, 1.35, geos, mats);
    infdevWord.position.set(0, 1.0, 0);
    const mobileWord = buildVoxelWord("MOBILE", "#10b981", "#064e3b", 0.16, 1.15, geos, mats);
    mobileWord.position.set(0, -0.8, 0);
    logoGroup.add(infdevWord, mobileWord);

    const heroCubeGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    geos.push(heroCubeGeo);
    const heroGrass = new THREE.Mesh(heroCubeGeo, grassMats);
    heroGrass.position.set(-5.6, 0.75, 0.2);
    const heroDiamond = new THREE.Mesh(heroCubeGeo, diamondMat);
    heroDiamond.position.set(5.6, 0.75, 0.2);
    const heroEmerald = new THREE.Mesh(heroCubeGeo, emeraldMat);
    heroEmerald.scale.setScalar(0.75);
    heroEmerald.position.set(-4.3, -1.0, 0.2);
    const heroGold = new THREE.Mesh(heroCubeGeo, goldMat);
    heroGold.scale.setScalar(0.75);
    heroGold.position.set(4.3, -1.0, 0.2);
    logoGroup.add(heroGrass, heroDiamond, heroEmerald, heroGold);
    logoGroup.position.set(0, 15.5, 0);
    scene.add(logoGroup);

    // Soft starlight field visible during dusk/twilight/portal scenes
    const starCount = lowDetail ? 90 : 180;
    const starArr = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = i * 2.39996;
      const rad = 58 + (i % 15) * 2.1;
      starArr[i * 3] = Math.cos(th) * rad;
      starArr[i * 3 + 1] = 18 + (i * 7) % 34;
      starArr[i * 3 + 2] = Math.sin(th) * rad;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starArr, 3));
    const starMat = new THREE.PointsMaterial({ color: "#e2e8f0", size: 0.55, transparent: true, opacity: 0.8 });
    geos.push(starGeo);
    mats.push(starMat);
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Smooth camera state & tracking
    let disposed = false;
    let rafId = 0;
    let isBg = false;
    let lastTs = performance.now();
    let previewElapsed = 0;
    let lastMajorBurstIdx = -1;
    let burstEnergy = 0;
    const camPos = camera.position.clone();
    const camLook = new THREE.Vector3(0, 10, 0);
    let currentLogoScale = 0.001;

    const onAppBg = () => {
      isBg = true;
      audioRef.current?.pause();
    };
    const onAppFg = () => {
      isBg = false;
      lastTs = performance.now();
      if (audioStartedRef.current && !finishedRef.current) {
        audioRef.current?.play().catch(() => {});
      }
    };
    window.addEventListener("app-background", onAppBg);
    window.addEventListener("app-foreground", onAppFg);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth || window.innerWidth || 360);
      const h = Math.max(1, container.clientHeight || window.innerHeight || 640);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(computeDpr());
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);

    const applySceneForSample = (sample: WelcomeAudioSample, dt: number) => {
      const t = sample.timeSec;
      const sec = sample.section;
      const sp = sample.sectionProgress;

      // Detect real major drops to trigger stylized particle bursts
      for (let i = 0; i < WELCOME_MAJOR_DROPS.length; i++) {
        if (Math.abs(t - WELCOME_MAJOR_DROPS[i]) < 0.25 && lastMajorBurstIdx !== i) {
          lastMajorBurstIdx = i;
          burstEnergy = 1.0;
          break;
        }
      }
      burstEnergy = Math.max(0, burstEnergy - dt * 1.15);

      // Smooth sky / fog / sun lighting driven strictly by real measured sections + beat pulse
      _targetSky.set(sec.skyTopHex);
      _targetFog.set(sec.fogHex);
      _targetSun.set(sec.sunHex);
      (scene.background as THREE.Color).lerp(_targetSky, Math.min(1, dt * 1.8));
      (scene.fog as THREE.FogExp2).color.lerp(_targetFog, Math.min(1, dt * 1.8));
      sunLight.color.lerp(_targetSun, Math.min(1, dt * 2.0));
      sunLight.intensity = THREE.MathUtils.damp(
        sunLight.intensity,
        sec.sunIntensity + sample.beatPulse * 0.28 + sample.majorDropPulse * 0.35,
        4.0,
        dt
      );
      ambientLight.intensity = THREE.MathUtils.damp(
        ambientLight.intensity,
        sec.ambientIntensity + sample.rms * 0.14,
        4.0,
        dt
      );
      portalLight.intensity =
        sec.id === "tension_build"
          ? 2.8 + sample.high * 2.2
          : 0.7 + sample.bass * 1.6 + sample.majorDropPulse * 1.8;

      const isDarkSky =
        sec.id === "dawn_fade" ||
        sec.id === "intro_verse" ||
        sec.id === "verse_2_groove" ||
        sec.id === "tension_build" ||
        sec.id === "quiet_anticipation";
      starMat.opacity = THREE.MathUtils.damp(starMat.opacity, isDarkSky ? 0.9 : 0.12, 2.5, dt);
      portalMat.opacity = 0.65 + Math.sin(t * 4.5) * 0.16 + sample.beatPulse * 0.15;

      // Subtle warm glow on village windows during twilight
      const winHex = sec.id === "verse_2_groove" ? 1.0 : 0.72;
      for (let i = 0; i < windowGlowMats.length; i++) {
        windowGlowMats[i].color.setRGB(1.0 * winHex, 0.85 * winHex, 0.48 * winHex);
      }

      // Dynamic camera choreography matched to each real musical section
      let tx = 0, ty = 15, tz = 30;
      let lx = 0, ly = 10, lz = 0;
      let targetFov = 60;

      switch (sec.cameraOrbitMode) {
        case "dawn_approach":
          tx = Math.sin(t * 0.12) * 14;
          ty = 13 + sp * 3.2;
          tz = 33 - sp * 8;
          lx = 0;
          ly = 13.5;
          lz = -2;
          break;
        case "island_rise":
          tx = Math.sin(sp * 1.2 + 0.3) * 26;
          ty = 12 + Math.sin(sp * Math.PI) * 5;
          tz = Math.cos(sp * 1.2 + 0.3) * 26;
          ly = 12;
          break;
        case "valley_glide":
          tx = THREE.MathUtils.lerp(-22, 22, sp);
          ty = 11.5 + Math.sin(sp * Math.PI * 2) * 2.2;
          tz = 17 - Math.sin(sp * Math.PI) * 10;
          lx = 0;
          ly = 7.5;
          lz = -4;
          break;
        case "spiral_build": {
          const ang = sp * Math.PI * 1.8 + 0.5;
          const rad = 24 - sp * 9;
          tx = Math.sin(ang) * rad;
          ty = 9 + sp * 11;
          tz = Math.cos(ang) * rad;
          ly = 9.5;
          targetFov = 60 + sp * 6;
          break;
        }
        case "hero_reveal":
          tx = Math.sin(sp * 0.9 - 0.45) * 11;
          ty = 16.2 + sample.beatPulse * 0.45;
          tz = 21 - Math.sin(sp * Math.PI) * 3;
          lx = 0;
          ly = 15.2;
          lz = 0;
          targetFov = 58 + sample.beatPulse * 3.8;
          break;
        case "canyon_swoop": {
          const ang = sp * Math.PI * 2.0;
          tx = Math.sin(ang) * 17;
          ty = 9.5 + Math.cos(ang * 2) * 2.6;
          tz = Math.cos(ang) * 17;
          lx = Math.sin(ang + 0.4) * 5;
          ly = 7.5;
          lz = Math.cos(ang + 0.4) * 5;
          targetFov = 64 + sample.beatPulse * 3.2;
          break;
        }
        case "twilight_village":
          tx = Math.sin(sp * 1.1 - 0.5) * 18;
          ty = 10.5 + Math.sin(sp * Math.PI) * 2;
          tz = 15 + Math.cos(sp * 1.1) * 7;
          lx = 0;
          ly = 7.5;
          lz = -2;
          break;
        case "portal_charge":
          tx = Math.sin(sp * 4) * 0.4;
          ty = 9.5 + sp * 0.5;
          tz = THREE.MathUtils.lerp(13, -1.5, sp);
          lx = 0;
          ly = 9.5;
          lz = -8;
          targetFov = 58 + sp * 12;
          break;
        case "portal_burst": {
          const ang = sp * Math.PI * 2.2;
          const rad = 20 + Math.sin(sp * Math.PI) * 5;
          tx = Math.sin(ang) * rad;
          ty = 15 + Math.sin(ang * 2) * 2.5;
          tz = Math.cos(ang) * rad;
          lx = 0;
          ly = 13.5;
          lz = 0;
          targetFov = 60 + sample.beatPulse * 4.5 + sample.majorDropPulse * 4;
          break;
        }
        case "golden_orbit": {
          const ang = sp * Math.PI * 0.8 + 0.2;
          tx = Math.sin(ang) * 20;
          ty = 14.5 + Math.sin(t * 0.7) * 0.6;
          tz = Math.cos(ang) * 20;
          ly = 14.5;
          break;
        }
        case "biome_flyover": {
          const ang = sp * Math.PI * 2.0 + 1.1;
          tx = Math.sin(ang) * 22;
          ty = 13.5 + Math.cos(sp * Math.PI * 3) * 3;
          tz = Math.cos(ang) * 22;
          lx = Math.sin(ang + 0.35) * 4;
          ly = 8.0;
          lz = Math.cos(ang + 0.35) * 4;
          targetFov = 63 + sample.beatPulse * 3.5;
          break;
        }
        case "aerial_pullback":
          tx = Math.sin(sp * 0.7) * 16;
          ty = 15 + sp * 11;
          tz = 22 + sp * 10;
          ly = 10;
          break;
        case "still_converge":
          tx = Math.sin(sp * 0.5) * 6;
          ty = 15.5;
          tz = 23 - sp * 4;
          lx = 0;
          ly = 15.2;
          lz = 0;
          break;
        case "finale_celebration": {
          const ang = Math.sin(sp * Math.PI * 2) * 0.65;
          tx = Math.sin(ang) * 20;
          ty = 15.6 + sample.beatPulse * 0.55;
          tz = Math.cos(ang) * 20;
          lx = 0;
          ly = 15.2;
          lz = 0;
          targetFov = 58 + sample.beatPulse * 4.2 + sample.majorDropPulse * 4.5;
          break;
        }
        case "menu_settle":
        default:
          tx = Math.sin(sp * 0.5) * 4;
          ty = 15.4 + sp * 0.8;
          tz = 19.5 + sp * 5.0;
          lx = 0;
          ly = 15.2;
          lz = 0;
          targetFov = 60;
          break;
      }

      // Smooth exponential damping so camera ALWAYS glides cinematically
      _vecA.set(tx, ty, tz);
      _vecB.set(lx, ly, lz);
      camPos.lerp(_vecA, Math.min(1, dt * 3.2));
      camLook.lerp(_vecB, Math.min(1, dt * 4.0));
      camera.position.copy(camPos);
      camera.lookAt(camLook);

      if (Math.abs(camera.fov - targetFov) > 0.08) {
        camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 7.0, dt);
        camera.updateProjectionMatrix();
      }

      // Beat-synced 3D Voxel Equalizer Ring
      for (let i = 0; i < eqCount; i++) {
        const ang = (i / eqCount) * Math.PI * 2 + t * 0.14;
        const rad = 22.5;
        const band = i % 3 === 0 ? sample.bass : i % 3 === 1 ? sample.mid : sample.high;
        const h = 0.8 + band * 6.5 + sample.beatPulse * 2.4 + Math.sin(t * 2.6 + i) * 0.4;
        _vecC.set(Math.cos(ang) * rad, 5.0 + h * 0.5, Math.sin(ang) * rad);
        _euler.set(0, -ang, 0);
        _quat.setFromEuler(_euler);
        _scale.set(1.15, h, 1.15);
        _mat4.compose(_vecC, _quat, _scale);
        eqInst.setMatrixAt(i, _mat4);
      }
      eqInst.instanceMatrix.needsUpdate = true;

      // Floating Diamond Orbiting Blocks responding to song energy
      for (let i = 0; i < accentCount; i++) {
        const ang = (i / accentCount) * Math.PI * 2 - t * (0.28 + sample.rms * 0.35);
        const rad = 11.5 + Math.sin(t * 1.1 + i) * 2.4 + burstEnergy * 3.2;
        const by = 13.5 + Math.sin(t * 2.0 + i * 1.3) * 2.2 + sample.beatPulse * 1.1;
        _vecC.set(Math.cos(ang) * rad, by, Math.sin(ang) * rad);
        _euler.set(t * 0.9 + i, t * 1.2 + i, 0);
        _quat.setFromEuler(_euler);
        const sc = 0.62 + sample.beatPulse * 0.32;
        _scale.set(sc, sc, sc);
        _mat4.compose(_vecC, _quat, _scale);
        orbitBlocksInst.setMatrixAt(i, _mat4);
      }
      orbitBlocksInst.instanceMatrix.needsUpdate = true;

      // Clouds gentle drift
      if (cloudInst) cloudInst.rotation.y = t * 0.012;

      // Particles react to beat energy & major drops
      const posAttr = pGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const speedMul = 0.5 + sample.rms * 1.8 + burstEnergy * 2.6;
      for (let i = 0; i < pCount; i++) {
        const idx = i * 3;
        arr[idx] += pVel[idx] * dt * speedMul;
        arr[idx + 1] += pVel[idx + 1] * dt * speedMul;
        arr[idx + 2] += pVel[idx + 2] * dt * speedMul;
        if (arr[idx + 1] > 28 || Math.hypot(arr[idx], arr[idx + 2]) > 34) {
          const a = Math.random() * Math.PI * 2;
          const r = 3 + Math.random() * 14;
          arr[idx] = Math.cos(a) * r;
          arr[idx + 1] = 5 + Math.random() * 4;
          arr[idx + 2] = Math.sin(a) * r;
        }
      }
      posAttr.needsUpdate = true;
      pMat.opacity = 0.35 + sample.rms * 0.45 + sample.majorDropPulse * 0.2;

      // 3D Voxel INFDEV MOBILE Logo faces camera gently with musical bounce
      const aspectScale = camera.aspect < 0.8 ? 0.58 : camera.aspect < 1.2 ? 0.78 : 0.96;
      const targetLogoScale = sec.logoVisible
        ? (sec.logoScale + sample.beatPulse * 0.08 + sample.majorDropPulse * 0.1) * aspectScale
        : 0.001;
      currentLogoScale = THREE.MathUtils.damp(currentLogoScale, targetLogoScale, 5.2, dt);
      logoGroup.visible = currentLogoScale > 0.02;
      logoGroup.scale.setScalar(currentLogoScale);
      logoGroup.position.y = 15.3 + Math.sin(t * 1.6) * 0.35 + sample.beatPulse * 0.25;
      logoGroup.lookAt(camera.position.x, logoGroup.position.y, camera.position.z);

      heroGrass.rotation.x += dt * 0.85;
      heroGrass.rotation.y += dt * 1.15;
      heroDiamond.rotation.x -= dt * 0.75;
      heroDiamond.rotation.y += dt * 1.05;
      heroEmerald.rotation.x += dt * 1.1;
      heroEmerald.rotation.z += dt * 0.9;
      heroGold.rotation.y -= dt * 1.25;
      heroGold.rotation.z += dt * 0.85;
    };

    const tick = (now: number) => {
      if (disposed) return;
      if (isSoftwareGl) {
        rafId = window.setTimeout(() => tick(performance.now()), 55);
      } else {
        rafId = requestAnimationFrame(tick);
      }
      if (isBg || (typeof document !== "undefined" && document.hidden)) {
        lastTs = now;
        return;
      }
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const audio = audioRef.current;
      let t = 0;
      if (audio && audioStartedRef.current && !audio.paused) {
        // MASTER AUDIO CLOCK — zero drift even across FPS drops!
        t = audio.currentTime;
      } else {
        previewElapsed += dt;
        t = (previewElapsed * 0.6) % 14.0;
      }

      const sample = sampleWelcomeAudioState(t);
      applySceneForSample(sample, dt);
      renderer.render(scene, camera);

      // Throttled HUD updates (4 Hz) so React never re-renders at 60 FPS over WebGL
      if (now - lastUiSyncRef.current > 240) {
        lastUiSyncRef.current = now;
        if (audioStartedRef.current) {
          setTimeDisplay(t);
          setFadeOpacity(sample.fadeOutAlpha);
          setSectionLabel(es ? sample.section.labelEs : sample.section.labelEn);
        }
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(rafId);
      window.removeEventListener("app-background", onAppBg);
      window.removeEventListener("app-foreground", onAppFg);
      window.removeEventListener("resize", handleResize);
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
      try {
        renderer.forceContextLoss?.();
      } catch {}
      renderer.dispose();
      if (container && renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [es, isReducedEffects]);

  const progressPct = Math.min(100, Math.max(0, (timeDisplay / WELCOME_DURATION_SEC) * 100));

  return (
    <div
      className="fixed inset-0 z-[200500] overflow-hidden bg-[#080d1d] select-none touch-none"
      role="dialog"
      aria-label={es ? "Bienvenida 3D de INFDEV MOBILE" : "INFDEV MOBILE 3D Welcome"}
    >
      {/* Official single non-looping audio source — exact 203.59s track */}
      <audio ref={audioRef} src={WELCOME_AUDIO_SRC} preload="auto" playsInline />

      {/* 3D WebGL Canvas Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* WebGL fallback background only if GPU context fails */}
      {webglFailed && (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-sky-900 via-slate-900 to-zinc-950 text-white">
          <div className="text-center px-6">
            <h1 className="minecraft-font text-2xl sm:text-4xl font-black tracking-wide text-white">
              INFDEV <span className="text-emerald-400">MOBILE</span>
            </h1>
            <p className="text-xs text-sky-200 mt-2 font-mono">{sectionLabel}</p>
          </div>
        </div>
      )}

      {/* Top subtle section title caption (no backdrop-blur over WebGL) */}
      {audioStarted && (
        <div className="fixed top-4 left-4 z-[200510] pointer-events-none">
          <div className="px-2.5 py-1 rounded-md bg-black/55 border border-white/15 text-[10px] font-mono uppercase tracking-widest text-emerald-300">
            {sectionLabel}
          </div>
        </div>
      )}

      {/* Autoplay policy fallback trigger — clean, centered low, leaves 3D logo clear */}
      {needsTapToPlay && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-[200520] flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleTapStart}
            className="min-h-[46px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white minecraft-font text-xs sm:text-sm font-black uppercase tracking-wider border-2 border-emerald-300 shadow-2xl cursor-pointer flex items-center gap-2.5"
          >
            <i className="fas fa-play text-xs" />
            <span>{es ? "Iniciar Bienvenida" : "Start Intro"}</span>
          </button>
          <span className="text-[10px] font-mono text-zinc-200 bg-black/55 px-2.5 py-0.5 rounded">
            Nueva Dimensión · 3:23
          </span>
        </div>
      )}

      {/* Discreet OMITIR button — bottom-right, never covers 3D viewport */}
      <button
        type="button"
        onClick={handleCompleteOrSkip}
        className="fixed bottom-5 right-4 z-[200530] min-h-[38px] px-4 py-1.5 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 text-zinc-100 border border-white/25 text-[11px] font-mono font-bold uppercase tracking-wider shadow-lg cursor-pointer flex items-center gap-1.5"
        aria-label={es ? "Omitir bienvenida" : "Skip intro"}
      >
        <span>{es ? "Omitir" : "Skip"}</span>
        <i className="fas fa-forward text-[10px]" />
      </button>

      {/* Minimal timestamp & 2px timeline progress along very bottom edge */}
      {audioStarted && (
        <div className="fixed bottom-5 left-4 z-[200510] pointer-events-none">
          <span className="px-2 py-1 rounded bg-black/55 text-[10px] font-mono text-zinc-300">
            {formatWelcomeTime(timeDisplay)} / 3:23
          </span>
        </div>
      )}
      <div className="fixed bottom-0 left-0 right-0 h-[3px] bg-white/10 z-[200515] pointer-events-none">
        <div
          className="h-full bg-emerald-400"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Clean fade-out reveal directly into untouched original menu */}
      {fadeOpacity > 0.01 && (
        <div
          className="fixed inset-0 bg-[#09090b] pointer-events-none z-[200540]"
          style={{ opacity: fadeOpacity }}
        />
      )}
    </div>
  );
};

export default CinematicWelcome3D;
