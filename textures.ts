import * as THREE from 'three';
import { BlockType, TextureProfileId } from './types';
import { BLOCK_COLORS, SPAWN_EGG_BY_BLOCK } from './constants';
import { getTextureProfileConfig } from './services/textureProfiles';

let activeTextureProfile: TextureProfileId = 'normal';

const createProceduralTexture = (
  blockType: BlockType, 
  face: 'top' | 'side' | 'bottom' | 'px' | 'nx' | 'pz' | 'nz'
): THREE.CanvasTexture | null => {
  if (blockType === BlockType.AIR) return null;
  const profileCfg = getTextureProfileConfig(activeTextureProfile);
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const baseColor = BLOCK_COLORS[blockType] || '#ffffff';
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 16, 16);

  try {
    // Funciones de utilidad para manipular el color (oscurecer/aclarar)
    const hex2rgb = (hex: string) => {
      const v = parseInt(hex.replace('#', ''), 16);
      return [v >> 16 & 255, v >> 8 & 255, v & 255];
    };

    const drawNoise = (intensity: number, alpha: number = 0.1) => {
      try {
        const scaledIntensity = intensity * profileCfg.noiseStrength;
        const imgData = ctx.getImageData(0, 0, 16, 16);
        for (let i = 0; i < imgData.data.length; i += 4) {
          const noise = (Math.random() - 0.5) * scaledIntensity;
          imgData.data[i] = Math.min(255, Math.max(0, imgData.data[i] + noise));
          imgData.data[i+1] = Math.min(255, Math.max(0, imgData.data[i+1] + noise));
          imgData.data[i+2] = Math.min(255, Math.max(0, imgData.data[i+2] + noise));
        }
        ctx.putImageData(imgData, 0, 0);
      } catch (e) {
        // Fallback for tainted canvas
      }
    };

  // Generate Minecraft-like textures
  if (blockType === BlockType.GRASS) {
    if (face === 'top') {
      ctx.fillStyle = '#5c9e31'; // Verde más vivo
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(30);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#866043'; // Dirt
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
    } else { // side
      ctx.fillStyle = '#866043'; // Dirt
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
      
      // Añadir la textura de césped en la parte superior (con poco de ruido)
      ctx.fillStyle = '#5c9e31';
      for(let x=0; x<16; x++) {
        let depth = 3 + Math.floor(Math.random() * 3);
        if (Math.random() > 0.8) depth += 1;
        ctx.fillRect(x, 0, 1, depth);
      }
    }
  } else if (blockType === BlockType.LOG) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#b7935f';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#5e432c';
      ctx.lineWidth = 1;
      for(let r=2; r<8; r+=2) {
          ctx.beginPath();
          ctx.arc(8, 8, r, 0, Math.PI * 2);
          ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#4c3823'; // Bark
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
      ctx.fillStyle = '#392817';
      for (let x = 0; x < 16; x += 2) {
        if (Math.random() > 0.3) ctx.fillRect(x, 0, 1, 16);
      }
    }
  } else if (blockType === BlockType.WOOD) {
    ctx.fillStyle = '#a47e54';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(15);
    ctx.fillStyle = '#85633e';
    for(let y=0; y<16; y+=4) {
      ctx.fillRect(0, y, 16, 1);
    }
    // Clavos
    ctx.fillStyle = '#4a3621';
    for(let y=0; y<16; y+=4) {
      if (Math.random() > 0.5) ctx.fillRect(2, y + 1, 1, 1);
      if (Math.random() > 0.5) ctx.fillRect(14, y + 2, 1, 1);
    }
  } else if (blockType === BlockType.DIRT) {
    ctx.fillStyle = '#866043';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(40);
  } else if (blockType === BlockType.STONE) {
    ctx.fillStyle = '#7d7d7d';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(35);
  } else if (blockType === BlockType.COAL_ORE || blockType === BlockType.IRON_ORE || blockType === BlockType.GOLD_ORE || blockType === BlockType.REDSTONE_ORE || blockType === BlockType.DIAMOND_ORE || blockType === BlockType.COPPER_ORE || blockType === BlockType.SULFUR || blockType === BlockType.EMERALD_ORE) {
    // Stone base for all ores
    ctx.fillStyle = '#7d7d7d';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(35);
    
    // Speckles
    const oreColor = BLOCK_COLORS[blockType] || '#ffffff';
    ctx.fillStyle = oreColor;
    
    // Consistent spots using custom simple hash
    const seed = blockType;
    for (let i = 0; i < 9; i++) {
      const pseudoVal1 = Math.abs(Math.sin(seed + i * 1.7));
      const pseudoVal2 = Math.abs(Math.cos(seed + i * 2.9));
      const x = Math.floor(pseudoVal1 * 12) + 2;
      const y = Math.floor(pseudoVal2 * 12) + 2;
      ctx.fillRect(x, y, 2, 1);
      ctx.fillRect(x + 1, y + 1, 1, 1);
    }
  } else if (blockType === BlockType.BEDROCK) {
    ctx.fillStyle = '#333333';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(90);
  } else if (blockType === BlockType.SAND) {
    ctx.fillStyle = '#dbd3a2';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(25);
  } else if (blockType === BlockType.LEAVES) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#3a6b24';
    ctx.fillRect(0, 0, 16, 16);
    for(let i=0; i<40; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? '#2d541c' : '#4d8a2f';
        ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
    }
  } else if (blockType === BlockType.MUSHROOM_RED || blockType === BlockType.MUSHROOM_BROWN) {
    ctx.clearRect(0, 0, 16, 16);
    const capColor = blockType === BlockType.MUSHROOM_RED ? '#ef5350' : '#8d6e63';
    const spotColor = blockType === BlockType.MUSHROOM_RED ? '#ffffff' : '#d7ccc8';
    const stalkColor = '#f5f5f5';

    if (face === 'top') {
      ctx.fillStyle = capColor;
      ctx.fillRect(3, 3, 10, 10);
      ctx.fillRect(4, 2, 8, 12);
      ctx.fillRect(2, 4, 12, 8);
      ctx.fillStyle = spotColor;
      ctx.fillRect(4, 4, 2, 2);
      ctx.fillRect(10, 5, 2, 2);
      ctx.fillRect(5, 9, 2, 2);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#d7ccc8';
      ctx.fillRect(6, 6, 4, 4);
    } else {
      ctx.fillStyle = stalkColor;
      ctx.fillRect(6, 10, 4, 6);
      ctx.fillStyle = capColor;
      ctx.fillRect(6, 4, 4, 1);
      ctx.fillRect(5, 5, 6, 1);
      ctx.fillRect(4, 6, 8, 1);
      ctx.fillRect(3, 7, 10, 1);
      ctx.fillRect(3, 8, 10, 1);
      ctx.fillRect(4, 9, 8, 1);
      ctx.fillStyle = spotColor;
      ctx.fillRect(5, 6, 1, 1);
      ctx.fillRect(9, 6, 1, 1);
      ctx.fillRect(4, 8, 1, 1);
      ctx.fillRect(7, 7, 1, 1);
      ctx.fillRect(11, 8, 1, 1);
    }
  } else if (blockType === BlockType.FLOWER_RED || blockType === BlockType.FLOWER_YELLOW) {
    ctx.clearRect(0, 0, 16, 16);
    const petalColor = blockType === BlockType.FLOWER_RED ? '#ff3b30' : '#ffcc00';
    const centerColor = blockType === BlockType.FLOWER_RED ? '#ffcc00' : '#ff9500';
    const stemColor = '#34c759';

    if (face === 'top') {
      ctx.fillStyle = petalColor;
      ctx.fillRect(5, 5, 6, 6);
      ctx.fillStyle = centerColor;
      ctx.fillRect(7, 7, 2, 2);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#228b22';
      ctx.fillRect(6, 6, 4, 4);
    } else {
      // Side texture of flower
      ctx.fillStyle = stemColor;
      ctx.fillRect(7, 8, 2, 8); // main stem
      ctx.fillRect(5, 10, 2, 1); // left leaf
      ctx.fillRect(9, 12, 2, 1); // right leaf

      // Petals bloom
      ctx.fillStyle = petalColor;
      ctx.fillRect(5, 4, 6, 4); // main head
      ctx.fillRect(4, 5, 8, 2); // wider
      
      // Center of flower
      ctx.fillStyle = centerColor;
      ctx.fillRect(7, 5, 2, 2);
    }
  } else if (blockType === BlockType.CACTUS) {
    if (face === 'top') {
      ctx.fillStyle = '#0f6a1e';
      ctx.fillRect(0, 0, 16, 16);
      // Outer ribbed rim
      ctx.fillStyle = '#0a4a14';
      for (let i = 0; i < 16; i += 4) {
        ctx.fillRect(i, 0, 1, 16);
        ctx.fillRect(0, i, 16, 1);
      }
      // Lighter green crown core
      ctx.fillStyle = '#4e9c38';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#6ec24f';
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = '#2d7524';
      ctx.fillRect(6, 7, 4, 2);
      ctx.fillRect(7, 6, 2, 4);
      // Corner highlight dots
      ctx.fillStyle = '#d9ecc7';
      ctx.fillRect(1, 1, 1, 1);
      ctx.fillRect(14, 1, 1, 1);
      ctx.fillRect(1, 14, 1, 1);
      ctx.fillRect(14, 14, 1, 1);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#2e6b24';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#124e19';
      ctx.fillRect(0, 0, 16, 2);
      ctx.fillRect(0, 14, 16, 2);
      ctx.fillRect(0, 0, 2, 16);
      ctx.fillRect(14, 0, 2, 16);
      ctx.fillStyle = '#538e3a';
      ctx.fillRect(4, 4, 8, 8);
    } else {
      // Crisp fluted vertical cactus ribs (deterministic pixel art)
      ctx.fillStyle = '#0f611c';
      ctx.fillRect(0, 0, 16, 16);
      for (let x = 0; x < 16; x++) {
        const mod = x % 4;
        if (mod === 0) ctx.fillStyle = '#093f11';
        else if (mod === 1) ctx.fillStyle = '#147a25';
        else if (mod === 2) ctx.fillStyle = '#249433';
        else ctx.fillStyle = '#10661e';
        ctx.fillRect(x, 0, 1, 16);
      }
      // Deterministic cream spines with dark roots
      const spines: Array<[number, number]> = [
        [2, 2], [10, 1], [6, 5], [14, 4],
        [2, 9], [10, 8], [6, 12], [14, 11],
        [2, 14], [10, 14]
      ];
      for (const [sx, sy] of spines) {
        ctx.fillStyle = '#072d0c';
        ctx.fillRect(sx, sy, 1, 1);
        ctx.fillStyle = '#e7f0c9';
        ctx.fillRect(Math.max(0, sx - 1), sy, 1, 1);
        ctx.fillRect(sx, Math.max(0, sy - 1), 1, 1);
      }
    }
  } else if (blockType === BlockType.LAVA) {
    ctx.fillStyle = '#ff4500';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(30);
    ctx.fillStyle = '#ffaa00';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(Math.floor(Math.random() * 16), Math.floor(Math.random() * 16), Math.floor(Math.random() * 4 + 1), 1);
    }
  } else if (blockType === BlockType.OBSIDIAN) {
    ctx.fillStyle = '#150d1e';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(25);
    ctx.fillStyle = '#30184a';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(Math.floor(Math.random() * 16), Math.floor(Math.random() * 16), 2, 2);
    }
  } else if (blockType === BlockType.TORCH) {
    // Full-canvas opaque face textures tailored to the 0.16x0.68x0.16 torch box
    if (face === 'top') {
      // Glowing ember/flame tip viewed from above
      ctx.fillStyle = '#e65100';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#ff9100';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#ffd54f';
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = '#fff9c4';
      ctx.fillRect(5, 5, 6, 6);
    } else if (face === 'bottom') {
      // Solid wooden stick base
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#472b16';
      ctx.fillRect(2, 2, 4, 12);
      ctx.fillRect(10, 0, 3, 16);
      ctx.fillStyle = '#754c29';
      ctx.fillRect(6, 0, 4, 16);
    } else {
      // Side face: blazing flame crown (y=0..4), charcoal band (y=4..6), wood-grain handle (y=6..16)
      // Flame crown
      ctx.fillStyle = '#ff6d00';
      ctx.fillRect(0, 0, 16, 4);
      ctx.fillStyle = '#ffab00';
      ctx.fillRect(2, 0, 12, 4);
      ctx.fillStyle = '#ffe082';
      ctx.fillRect(4, 0, 8, 3);
      ctx.fillStyle = '#fffde7';
      ctx.fillRect(5, 1, 6, 2);
      // Glowing ember/charcoal collar
      ctx.fillStyle = '#2b1b12';
      ctx.fillRect(0, 4, 16, 2);
      ctx.fillStyle = '#ff7043';
      ctx.fillRect(3, 4, 3, 1);
      ctx.fillRect(10, 4, 4, 1);
      ctx.fillStyle = '#4e342e';
      ctx.fillRect(0, 5, 16, 1);
      // Wood-grain stick shaft across full UV width
      ctx.fillStyle = '#6d4423';
      ctx.fillRect(0, 6, 16, 10);
      ctx.fillStyle = '#86562e';
      ctx.fillRect(3, 6, 4, 10);
      ctx.fillRect(11, 6, 3, 10);
      ctx.fillStyle = '#4f3016';
      ctx.fillRect(0, 6, 2, 10);
      ctx.fillRect(8, 6, 2, 10);
      ctx.fillRect(14, 6, 2, 10);
      // Subtle horizontal plank joints for pixel crispness
      ctx.fillStyle = '#3d2410';
      ctx.fillRect(0, 10, 4, 1);
      ctx.fillRect(9, 13, 5, 1);
    }
  } else if (blockType === BlockType.DOOR) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#7a4d28';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#5c381b';
      ctx.fillRect(0, 0, 16, 2);
      ctx.fillRect(0, 14, 16, 2);
      ctx.fillRect(0, 0, 2, 16);
      ctx.fillRect(14, 0, 2, 16);
    } else {
      canvas.width = 16;
      canvas.height = 32;
      ctx.clearRect(0, 0, 16, 32);

      // Base oak wood
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(0, 0, 16, 32);

      // Vertical plank variation & highlights
      ctx.fillStyle = '#9c6836';
      ctx.fillRect(2, 1, 3, 30);
      ctx.fillRect(7, 1, 2, 30);
      ctx.fillRect(11, 1, 3, 30);
      ctx.fillStyle = '#734820';
      ctx.fillRect(5, 1, 1, 30);
      ctx.fillRect(10, 1, 1, 30);

      // Outer dark oak bevel frame
      ctx.fillStyle = '#4e2f16';
      ctx.fillRect(0, 0, 16, 1);
      ctx.fillRect(0, 31, 16, 1);
      ctx.fillRect(0, 0, 1, 32);
      ctx.fillRect(15, 0, 1, 32);

      // Upper window recess frame + 4 real alphaTest transparent window panes
      ctx.fillStyle = '#5a361a';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#6c4221';
      ctx.fillRect(3, 3, 10, 10);
      // Center oak mullions stay solid, 4 glass panes punched cleanly via clearRect
      ctx.clearRect(3, 3, 4, 4);
      ctx.clearRect(9, 3, 4, 4);
      ctx.clearRect(3, 9, 4, 4);
      ctx.clearRect(9, 9, 4, 4);

      // Subtle crossbar shadow + middle rail
      ctx.fillStyle = '#5a361a';
      ctx.fillRect(2, 14, 12, 2);

      // Lower carved recessed panel
      ctx.fillStyle = '#5a361a';
      ctx.fillRect(3, 17, 10, 12);
      ctx.fillStyle = '#744822';
      ctx.fillRect(4, 18, 8, 10);
      ctx.fillStyle = '#633c1b';
      ctx.fillRect(5, 19, 6, 8);

      // Iron hinges (left side)
      ctx.fillStyle = '#3f3f46';
      ctx.fillRect(0, 5, 2, 3);
      ctx.fillRect(0, 23, 2, 3);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(1, 6, 1, 1);
      ctx.fillRect(1, 24, 1, 1);

      // Brass door plate & handle (right side)
      ctx.fillStyle = '#78350f';
      ctx.fillRect(12, 14, 2, 4);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(11, 15, 3, 1);
      ctx.fillStyle = '#d97706';
      ctx.fillRect(13, 16, 1, 1);
    }
  } else if (blockType === BlockType.BED || blockType === BlockType.BED_HEAD) {
    const isHead = blockType === BlockType.BED_HEAD;
    if (face === 'top') {
      if (isHead) {
        // Red blanket on +Z half, white sheet fold, soft pillow & dark oak headboard at -Z (y=0)
        ctx.fillStyle = '#e53935';
        ctx.fillRect(0, 10, 16, 6);
        ctx.fillStyle = '#c62828';
        ctx.fillRect(0, 10, 1, 6);
        ctx.fillRect(15, 10, 1, 6);
        // White sheet fold
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(0, 8, 16, 3);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(0, 10, 16, 1);
        // Fluffy pillow
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(1, 2, 14, 6);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(2, 6, 12, 2);
        // Oak headboard top rim
        ctx.fillStyle = '#6d4423';
        ctx.fillRect(0, 0, 16, 2);
        ctx.fillStyle = '#4e2f16';
        ctx.fillRect(0, 0, 16, 1);
      } else {
        // Foot half: red wool quilt with stitched border & footboard rim at +Z (y=14..16)
        ctx.fillStyle = '#e53935';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#c62828';
        ctx.fillRect(0, 0, 1, 15);
        ctx.fillRect(15, 0, 1, 15);
        ctx.fillRect(2, 12, 12, 2);
        ctx.fillStyle = '#ef5350';
        ctx.fillRect(3, 2, 10, 9);
        // Footboard oak rim
        ctx.fillStyle = '#6d4423';
        ctx.fillRect(0, 14, 16, 2);
        ctx.fillStyle = '#4e2f16';
        ctx.fillRect(0, 15, 16, 1);
      }
      drawNoise(10);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#7c5338';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#5d3a24';
      ctx.fillRect(0, 4, 16, 1);
      ctx.fillRect(0, 11, 16, 1);
      drawNoise(10);
    } else {
      // Side / Front / Back with real open leg clearance at bottom (y=12..16)
      ctx.clearRect(0, 0, 16, 16);
      if (isHead && face === 'nz') {
        // Headboard outer back (-Z)
        ctx.fillStyle = '#7c5338';
        ctx.fillRect(0, 0, 16, 12);
        ctx.fillStyle = '#5d3a24';
        ctx.fillRect(0, 0, 16, 2);
        ctx.fillRect(0, 9, 16, 3);
        ctx.fillStyle = '#4e2f16';
        ctx.fillRect(0, 12, 3, 4);
        ctx.fillRect(13, 12, 3, 4);
      } else if (!isHead && face === 'pz') {
        // Footboard outer front (+Z)
        ctx.fillStyle = '#e53935';
        ctx.fillRect(0, 0, 16, 8);
        ctx.fillStyle = '#c62828';
        ctx.fillRect(0, 6, 16, 2);
        ctx.fillStyle = '#7c5338';
        ctx.fillRect(0, 8, 16, 4);
        ctx.fillStyle = '#4e2f16';
        ctx.fillRect(0, 12, 3, 4);
        ctx.fillRect(13, 12, 3, 4);
      } else {
        // Side faces or inner seam
        ctx.fillStyle = '#e53935';
        ctx.fillRect(0, 0, 16, 8);
        if (isHead) {
          // White sheet & pillow glimpse near headboard side
          if (face === 'px') {
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(8, 0, 7, 5);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(6, 0, 2, 7);
          } else if (face === 'nx') {
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(1, 0, 7, 5);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(8, 0, 2, 7);
          }
        }
        ctx.fillStyle = '#8d6e63';
        ctx.fillRect(0, 8, 16, 4);
        ctx.fillStyle = '#5d3a24';
        ctx.fillRect(0, 11, 16, 1);
        // Legs only on outer ends, never at the center seam!
        if (isHead && face === 'px') {
          ctx.fillStyle = '#4e2f16';
          ctx.fillRect(13, 12, 3, 4);
        } else if (isHead && face === 'nx') {
          ctx.fillStyle = '#4e2f16';
          ctx.fillRect(0, 12, 3, 4);
        } else if (!isHead && face === 'px') {
          ctx.fillStyle = '#4e2f16';
          ctx.fillRect(0, 12, 3, 4);
        } else if (!isHead && face === 'nx') {
          ctx.fillStyle = '#4e2f16';
          ctx.fillRect(13, 12, 3, 4);
        } else if (!isHead && face === 'side') {
          ctx.fillStyle = '#4e2f16';
          ctx.fillRect(1, 12, 2, 4);
          ctx.fillRect(13, 12, 2, 4);
        }
      }
    }
  } else if (blockType === BlockType.CRAFTING_TABLE) {
    if (face === 'top') {
      ctx.fillStyle = '#b37c4d'; // Wood background
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#4e3315'; // Dark grid borders
      ctx.fillRect(0, 0, 16, 1);
      ctx.fillRect(0, 0, 1, 16);
      ctx.fillRect(15, 0, 1, 16);
      ctx.fillRect(0, 15, 16, 1);
      // Let's draw a nice checker tool grid
      ctx.fillRect(5, 0, 1, 16);
      ctx.fillRect(10, 0, 1, 16);
      ctx.fillRect(0, 5, 16, 1);
      ctx.fillRect(0, 10, 16, 1);
      drawNoise(15);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#5c3a21'; // plain wood bottom
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
    } else {
      // Crafting Table Side
      ctx.fillStyle = '#ab7d4d'; // Wood base
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#5c3a21'; // planks lines
      ctx.fillRect(0, 0, 16, 2);
      ctx.fillRect(0, 14, 16, 2);
      // Side details: tools
      ctx.fillStyle = '#cccccc'; // iron mallet
      ctx.fillRect(3, 4, 3, 2);
      ctx.fillRect(4, 3, 1, 4);
      ctx.fillStyle = '#3a2211'; // tool handle
      ctx.fillRect(3, 7, 1, 3);
      ctx.fillRect(12, 4, 1, 6); // another tool handle
      ctx.fillStyle = '#df5522'; // saw top
      ctx.fillRect(10, 3, 4, 2);
      drawNoise(15);
    }
  } else if (blockType === BlockType.COPPER_BLOCK || blockType === BlockType.OXIDIZED_COPPER) {
    const isOxidized = blockType === BlockType.OXIDIZED_COPPER;
    const baseColor = isOxidized ? '#4fa493' : '#ca6a3f';
    const darkEdge = isOxidized ? '#387c70' : '#a8512c';
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(25);
    // Draw bevel borders
    ctx.fillStyle = darkEdge;
    ctx.fillRect(0, 0, 16, 1);
    ctx.fillRect(0, 0, 1, 16);
    ctx.fillRect(15, 0, 1, 16);
    ctx.fillRect(0, 15, 16, 1);
    // Draw rivets
    ctx.fillStyle = isOxidized ? '#31695f' : '#883b1d';
    ctx.fillRect(2, 2, 2, 2);
    ctx.fillRect(12, 2, 2, 2);
    ctx.fillRect(2, 12, 2, 2);
    ctx.fillRect(12, 12, 2, 2);
  } else if (
    blockType === BlockType.SWORD || blockType === BlockType.WOOD_SWORD || blockType === BlockType.STONE_SWORD || blockType === BlockType.GOLD_SWORD || blockType === BlockType.DIAMOND_SWORD ||
    blockType === BlockType.PICKAXE || blockType === BlockType.WOOD_PICKAXE || blockType === BlockType.IRON_PICKAXE || blockType === BlockType.GOLD_PICKAXE || blockType === BlockType.DIAMOND_PICKAXE ||
    blockType === BlockType.AXE || blockType === BlockType.STONE_AXE || blockType === BlockType.IRON_AXE || blockType === BlockType.GOLD_AXE || blockType === BlockType.DIAMOND_AXE ||
    blockType === BlockType.SHOVEL || blockType === BlockType.WOOD_SHOVEL || blockType === BlockType.IRON_SHOVEL || blockType === BlockType.GOLD_SHOVEL || blockType === BlockType.DIAMOND_SHOVEL
  ) {
    ctx.clearRect(0, 0, 16, 16);
    const getPalette = () => {
      if (blockType === BlockType.WOOD_SWORD || blockType === BlockType.WOOD_PICKAXE || blockType === BlockType.AXE || blockType === BlockType.WOOD_SHOVEL) {
        return { main: '#b6895b', hi: '#d6aa79', dark: '#7c5531' };
      }
      if (blockType === BlockType.STONE_SWORD || blockType === BlockType.PICKAXE || blockType === BlockType.STONE_AXE || blockType === BlockType.SHOVEL) {
        return { main: '#94a3b8', hi: '#cbd5e1', dark: '#475569' };
      }
      if (blockType === BlockType.GOLD_SWORD || blockType === BlockType.GOLD_PICKAXE || blockType === BlockType.GOLD_AXE || blockType === BlockType.GOLD_SHOVEL) {
        return { main: '#facc15', hi: '#fef08a', dark: '#ca8a04' };
      }
      if (blockType === BlockType.DIAMOND_SWORD || blockType === BlockType.DIAMOND_PICKAXE || blockType === BlockType.DIAMOND_AXE || blockType === BlockType.DIAMOND_SHOVEL) {
        return { main: '#22d3ee', hi: '#a5f3fc', dark: '#0284c7' };
      }
      return { main: '#e2e8f0', hi: '#ffffff', dark: '#64748b' };
    };
    const pal = getPalette();
    const isSword = blockType === BlockType.SWORD || blockType === BlockType.WOOD_SWORD || blockType === BlockType.STONE_SWORD || blockType === BlockType.GOLD_SWORD || blockType === BlockType.DIAMOND_SWORD;
    const isPick = blockType === BlockType.PICKAXE || blockType === BlockType.WOOD_PICKAXE || blockType === BlockType.IRON_PICKAXE || blockType === BlockType.GOLD_PICKAXE || blockType === BlockType.DIAMOND_PICKAXE;
    const isAxe = blockType === BlockType.AXE || blockType === BlockType.STONE_AXE || blockType === BlockType.IRON_AXE || blockType === BlockType.GOLD_AXE || blockType === BlockType.DIAMOND_AXE;

    if (isSword) {
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(7, 12, 2, 4);
      ctx.fillStyle = pal.dark;
      ctx.fillRect(4, 11, 8, 1);
      ctx.fillStyle = pal.main;
      ctx.fillRect(7, 2, 2, 9);
      ctx.fillStyle = pal.hi;
      ctx.fillRect(7, 2, 1, 9);
    } else if (isPick) {
      ctx.fillStyle = '#6a4423';
      ctx.fillRect(7, 5, 2, 11);
      ctx.fillStyle = pal.main;
      ctx.fillRect(4, 2, 8, 2);
      ctx.fillStyle = pal.dark;
      ctx.fillRect(2, 3, 2, 3);
      ctx.fillRect(12, 3, 2, 3);
      ctx.fillStyle = pal.hi;
      ctx.fillRect(5, 2, 6, 1);
    } else if (isAxe) {
      ctx.fillStyle = '#6a4423';
      ctx.fillRect(7, 4, 2, 12);
      ctx.fillStyle = pal.main;
      ctx.fillRect(3, 2, 5, 4);
      ctx.fillRect(2, 3, 2, 3);
      ctx.fillStyle = pal.hi;
      ctx.fillRect(2, 3, 1, 3);
    } else {
      ctx.fillStyle = '#6a4423';
      ctx.fillRect(7, 6, 2, 10);
      ctx.fillStyle = pal.main;
      ctx.fillRect(5, 2, 6, 4);
      ctx.fillStyle = pal.hi;
      ctx.fillRect(6, 2, 2, 3);
    }
  } else if (blockType === BlockType.JUKEBOX) {
    if (face === 'top') {
      // Wood top base
      ctx.fillStyle = '#513725';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(10);
      
      // Brass corner screws
      ctx.fillStyle = '#caaa33';
      ctx.fillRect(1, 1, 1, 1);
      ctx.fillRect(14, 1, 1, 1);
      ctx.fillRect(1, 14, 1, 1);
      ctx.fillRect(14, 14, 1, 1);
      
      // Dark turntable circle
      ctx.fillStyle = '#1c1c1c';
      ctx.beginPath();
      ctx.arc(8, 8, 4, 0, Math.PI * 2);
      ctx.fill();
      
      // Needle arm
      ctx.fillStyle = '#9e9e9e';
      ctx.fillRect(4, 4, 2, 1);
      ctx.fillRect(5, 5, 1, 3);
      
      // Center neon/turquoise core
      ctx.fillStyle = '#00ffd2';
      ctx.fillRect(8, 8, 1, 1);
    } else { // side and bottom
      // Dark wood paneling with stripes/border
      ctx.fillStyle = '#412c1e';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(12);
      
      // Outer border
      ctx.fillStyle = '#2c1e14';
      ctx.strokeRect(1, 1, 14, 14);
      
      // Inner speaker design
      ctx.fillStyle = '#1e140d';
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = '#2c1e14';
      ctx.fillRect(5, 5, 6, 6);
    }
  } else if (
    blockType === BlockType.MUSIC_DISC_CAT ||
    blockType === BlockType.MUSIC_DISC_CHIRP ||
    blockType === BlockType.MUSIC_DISC_BLOCKS ||
    blockType === BlockType.MUSIC_DISC_MELLOHI
  ) {
    ctx.clearRect(0, 0, 16, 16);
    // Draw vinyl record disc item
    ctx.fillStyle = '#1c1c1c';
    ctx.beginPath();
    ctx.arc(8, 8, 6, 0, Math.PI * 2);
    ctx.fill();
    
    // Grooves
    ctx.strokeStyle = '#2b2b2b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(8, 8, 4, 0, Math.PI * 2);
    ctx.stroke();
    
    // Center label color corresponding to the disc type
    let labelColor = '#ffffff';
    if (blockType === BlockType.MUSIC_DISC_CAT) labelColor = '#00ffcc';
    else if (blockType === BlockType.MUSIC_DISC_CHIRP) labelColor = '#ff3366';
    else if (blockType === BlockType.MUSIC_DISC_BLOCKS) labelColor = '#ffcc00';
    else if (blockType === BlockType.MUSIC_DISC_MELLOHI) labelColor = '#aa33ff';
    
    ctx.fillStyle = labelColor;
    ctx.beginPath();
    ctx.arc(8, 8, 2, 0, Math.PI * 2);
    ctx.fill();
    
    // Hole
    ctx.fillStyle = '#000000';
    ctx.fillRect(7, 7, 2, 2);
  } else if (blockType === BlockType.SNOW) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(15);
    ctx.fillStyle = '#f0f4f8';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(Math.floor(Math.random() * 16), Math.floor(Math.random() * 16), 1, 1);
    }
  } else if (blockType === BlockType.AUTUMN_GRASS) {
    if (face === 'top') {
      ctx.fillStyle = '#b05f20';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(30);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#866043';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
    } else {
      ctx.fillStyle = '#866043';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
      ctx.fillStyle = '#b05f20';
      for(let x=0; x<16; x++) {
        let depth = 3 + Math.floor(Math.random() * 3);
        if (Math.random() > 0.8) depth += 1;
        ctx.fillRect(x, 0, 1, depth);
      }
    }
  } else if (blockType === BlockType.AUTUMN_LEAVES) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#d35400';
    ctx.fillRect(0, 0, 16, 16);
    for(let i=0; i<40; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? '#e67e22' : '#ba4a00';
        ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
    }
  } else if (blockType === BlockType.GREY_LOG) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#bfbfbf';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#737373';
      ctx.lineWidth = 1;
      for(let r=2; r<8; r+=2) {
          ctx.beginPath();
          ctx.arc(8, 8, r, 0, Math.PI * 2);
          ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#828282';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
      ctx.fillStyle = '#595959';
      for (let x = 0; x < 16; x += 2) {
        if (Math.random() > 0.3) ctx.fillRect(x, 0, 1, 16);
      }
    }
  } else if (blockType === BlockType.GREY_WOOD) {
    ctx.fillStyle = '#a6a6a6';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(15);
    ctx.fillStyle = '#737373';
    for(let y=0; y<16; y+=4) {
      ctx.fillRect(0, y, 16, 1);
    }
    ctx.fillStyle = '#545454';
    for(let y=0; y<16; y+=4) {
      if (Math.random() > 0.5) ctx.fillRect(2, y + 1, 1, 1);
      if (Math.random() > 0.5) ctx.fillRect(14, y + 2, 1, 1);
    }
  } else if (blockType === BlockType.AUTUMN_FLOWER) {
    ctx.clearRect(0, 0, 16, 16);
    const petalColor = '#e67e22';
    const centerColor = '#f1c40f';
    const stemColor = '#7e5109';
    if (face === 'top') {
      ctx.fillStyle = petalColor;
      ctx.fillRect(5, 5, 6, 6);
      ctx.fillStyle = centerColor;
      ctx.fillRect(7, 7, 2, 2);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#512e08';
      ctx.fillRect(6, 6, 4, 4);
    } else {
      ctx.fillStyle = stemColor;
      ctx.fillRect(7, 8, 2, 8);
      ctx.fillStyle = petalColor;
      ctx.fillRect(5, 5, 6, 3);
      ctx.fillStyle = centerColor;
      ctx.fillRect(7, 6, 2, 1);
    }
  } else if (blockType === BlockType.NETHERRACK) {
    ctx.fillStyle = '#5c1d1d';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(65);
    ctx.fillStyle = '#421414';
    for (let i = 0; i < 15; i++) {
      ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 1);
    }
  } else if (blockType === BlockType.SOUL_SAND) {
    ctx.fillStyle = '#4c392f';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(30);
    ctx.fillStyle = '#2d221c';
    for (let s = 0; s < 2; s++) {
      const sx = s * 7 + 3;
      const sy = 4 + Math.floor(Math.random() * 4);
      ctx.fillRect(sx, sy, 3, 3);
      ctx.fillRect(sx + 1, sy - 1, 1, 1);
    }
  } else if (blockType === BlockType.GLOWSTONE) {
    ctx.fillStyle = '#e8a834';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(45);
    ctx.fillStyle = '#fce49d';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 1, 1);
    }
    ctx.fillStyle = '#b5791c';
    for(let i=0; i<16; i+=4) {
      ctx.fillRect(i, 0, 1, 16);
      ctx.fillRect(0, i, 16, 1);
    }
  } else if (blockType === BlockType.NETHER_QUARTZ_ORE) {
    ctx.fillStyle = '#5c1d1d';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(55);
    ctx.fillStyle = '#eae3db';
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(Math.floor(Math.random()*14) + 1, Math.floor(Math.random()*14) + 1, 2, 1);
    }
  } else if (blockType === BlockType.NETHER_BRICKS) {
    ctx.fillStyle = '#2c1115';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(20);
    ctx.fillStyle = '#140608';
    for (let y = 0; y < 16; y += 4) {
      ctx.fillRect(0, y, 16, 1);
      for (let x = (y % 8 === 0 ? 0 : 4); x < 16; x += 8) {
        ctx.fillRect(x, y, 1, 4);
      }
    }
  } else if (blockType === BlockType.CRIMSON_NYLIUM) {
    if (face === 'top') {
      ctx.fillStyle = '#a01c2c';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(35);
      ctx.fillStyle = '#5c0f1b';
      for (let i = 0; i < 12; i++) {
        ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
      }
    } else if (face === 'bottom') {
      ctx.fillStyle = '#5c1d1d';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(55);
    } else {
      ctx.fillStyle = '#5c1d1d';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(55);
      ctx.fillStyle = '#a01c2c';
      for(let x=0; x<16; x++) {
        let depth = 2 + Math.floor(Math.random() * 3);
        ctx.fillRect(x, 0, 1, depth);
      }
    }
  } else if (blockType === BlockType.WARPED_NYLIUM) {
    if (face === 'top') {
      ctx.fillStyle = '#158585';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(35);
      ctx.fillStyle = '#0a4242';
      for (let i = 0; i < 12; i++) {
        ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
      }
    } else if (face === 'bottom') {
      ctx.fillStyle = '#5c1d1d';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(55);
    } else {
      ctx.fillStyle = '#5c1d1d';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(55);
      ctx.fillStyle = '#158585';
      for(let x=0; x<16; x++) {
        let depth = 2 + Math.floor(Math.random() * 3);
        ctx.fillRect(x, 0, 1, depth);
      }
    }
  } else if (blockType === BlockType.PORTAL) {
    ctx.fillStyle = '#4c1766';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(50);
    ctx.fillStyle = '#aa33ff';
    for (let i = 0; i < 15; i++) {
      ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 1, 1);
    }
  } else if (blockType === BlockType.MOSS) {
    ctx.fillStyle = '#456a21';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(25);
    ctx.fillStyle = '#2d4c12';
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(Math.floor(Math.random() * 14), Math.floor(Math.random() * 14), 2, 2);
    }
  } else if (blockType === BlockType.VINES) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#2e5a1c';
    for (let i = 0; i < 4; i++) {
      const startX = 3 + i * 4 + Math.floor(Math.random() * 2);
      ctx.fillRect(startX, 0, 1, 16);
      for (let y = 0; y < 16; y += 3) {
        if (Math.random() > 0.3) {
          ctx.fillRect(startX - 1, y, 1, 1);
        }
        if (Math.random() > 0.3) {
          ctx.fillRect(startX + 1, y + 1, 1, 1);
        }
      }
    }
  } else if (blockType === BlockType.CUSHION) {
    ctx.fillStyle = '#e57373';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(20);
    // Draw cross stitching
    ctx.fillStyle = '#ffcdd2';
    ctx.fillRect(7, 3, 2, 10);
    ctx.fillRect(3, 7, 10, 2);
  } else if (blockType === BlockType.WOOL || blockType === BlockType.WOOL_STAIRS) {
    ctx.fillStyle = '#f5f5f5';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(30);
    // Draw wool curls pattern
    ctx.fillStyle = '#e0e0e0';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(Math.floor(Math.random()*14), Math.floor(Math.random()*14), 2, 2);
    }
  } else if (blockType === BlockType.CONCRETE || blockType === BlockType.CONCRETE_STAIRS) {
    ctx.fillStyle = '#90a4ae';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(8); // Concrete is very smooth
  } else if (blockType === BlockType.GRAVEL) {
    ctx.fillStyle = '#cfd8dc';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(30);
    ctx.fillStyle = '#78909c';
    for (let i = 0; i < 12; i++) {
      ctx.fillRect(Math.floor(Math.random()*14), Math.floor(Math.random()*14), 2, 1);
    }
  } else if (blockType === BlockType.FIRE) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#ff5722';
    ctx.fillRect(1, 4, 14, 12);
    ctx.fillStyle = '#ff9800';
    ctx.fillRect(3, 6, 10, 10);
    ctx.fillStyle = '#ffeb3b';
    ctx.fillRect(6, 9, 4, 7);
  } else if (blockType === BlockType.SUGAR_CANE) {
    ctx.clearRect(0, 0, 16, 16);
    if (face === 'top' || face === 'bottom') {
      // Top/Bottom cut bamboo-green stalk cross section (avoids void top face glitch)
      ctx.fillStyle = '#4e912a';
      ctx.fillRect(3, 3, 10, 10);
      ctx.fillStyle = '#78bf42';
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = '#b4e384';
      ctx.fillRect(5, 5, 6, 6);
      ctx.fillStyle = '#92d159';
      ctx.fillRect(7, 7, 2, 2);
    } else {
      // Crisp double-stalk sugar cane with shaded ribs, nodes, and crisp leaves
      const drawStalk = (sx: number, w: number) => {
        ctx.fillStyle = '#6db83a';
        ctx.fillRect(sx, 0, w, 16);
        ctx.fillStyle = '#9de05c';
        ctx.fillRect(sx, 0, 1, 16);
        ctx.fillStyle = '#448224';
        ctx.fillRect(sx + w - 1, 0, 1, 16);
        // Segmented nodes
        ctx.fillStyle = '#336619';
        ctx.fillRect(sx, 3, w, 1);
        ctx.fillRect(sx, 9, w, 1);
        ctx.fillRect(sx, 14, w, 1);
        ctx.fillStyle = '#b5e878';
        ctx.fillRect(sx + 1, 4, Math.max(1, w - 2), 1);
        ctx.fillRect(sx + 1, 10, Math.max(1, w - 2), 1);
      };
      drawStalk(2, 5);
      drawStalk(9, 5);
      // Small diagonal leaves for crisp silhouette
      ctx.fillStyle = '#5da632';
      ctx.fillRect(0, 4, 2, 2);
      ctx.fillRect(7, 2, 2, 2);
      ctx.fillRect(14, 7, 2, 2);
      ctx.fillRect(7, 11, 2, 2);
    }
  } else if (blockType === BlockType.BAMBOO) {
    ctx.clearRect(0, 0, 16, 16);
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#4e912a';
      ctx.fillRect(5, 5, 6, 6);
      ctx.fillStyle = '#92d159';
      ctx.fillRect(6, 6, 4, 4);
    } else {
      ctx.fillStyle = '#5cb83d';
      ctx.fillRect(5, 0, 6, 16);
      ctx.fillStyle = '#8ee068';
      ctx.fillRect(6, 0, 2, 16);
      ctx.fillStyle = '#3d8225';
      ctx.fillRect(5, 5, 6, 1);
      ctx.fillRect(5, 11, 6, 1);
      ctx.fillStyle = '#6ec94b';
      ctx.fillRect(3, 6, 2, 2);
      ctx.fillRect(11, 2, 2, 2);
    }
  } else if (blockType === BlockType.CHEST) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#b45309';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#78350f';
      ctx.strokeRect(1, 1, 14, 14);
    } else {
      ctx.fillStyle = '#b45309';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#78350f';
      ctx.strokeRect(1, 1, 14, 14);
      // Draw latch
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(7, 6, 2, 4);
    }
  } else if (blockType === BlockType.FROG_EGGS) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#a1e3b6';
    for (let i = 0; i < 4; i++) {
      const ex = 4 + (i % 2) * 6;
      const ey = 4 + Math.floor(i / 2) * 6;
      ctx.fillStyle = 'rgba(161,227,182,0.6)';
      ctx.fillRect(ex - 1, ey - 1, 4, 4);
      ctx.fillStyle = '#1b5e20';
      ctx.fillRect(ex, ey, 2, 2);
    }
  } else if (blockType === BlockType.CHERRY_LOG) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#ffe0b2';
      ctx.fillRect(0, 0, 16, 16);
      ctx.strokeStyle = '#f48fb1';
      ctx.strokeRect(3, 3, 10, 10);
    } else {
      ctx.fillStyle = '#f48fb1';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
    }
  } else if (blockType === BlockType.CHERRY_LEAVES) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#ff80ab';
    ctx.fillRect(0, 0, 16, 16);
    for(let i=0; i<30; i++) {
      ctx.fillStyle = '#ff4081';
      ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
    }
  } else if (blockType === BlockType.CHERRY_WOOD) {
    ctx.fillStyle = '#ffccd5';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(10);
    ctx.fillStyle = '#ff80ab';
    ctx.fillRect(0, 4, 16, 1);
    ctx.fillRect(0, 10, 16, 1);
  } else if (blockType === BlockType.DARK_LOG) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#a1887f';
      ctx.fillRect(0, 0, 16, 16);
      ctx.strokeStyle = '#3e2723';
      ctx.strokeRect(3, 3, 10, 10);
    } else {
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
    }
  } else if (blockType === BlockType.DARK_LEAVES) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#1a237e';
    ctx.fillRect(0, 0, 16, 16);
    for(let i=0; i<30; i++) {
      ctx.fillStyle = '#0d47a1';
      ctx.fillRect(Math.floor(Math.random()*16), Math.floor(Math.random()*16), 2, 2);
    }
  } else if (blockType === BlockType.DARK_GRASS) {
    if (face === 'top') {
      ctx.fillStyle = '#212121';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
    } else if (face === 'bottom') {
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(45);
    } else {
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(45);
      ctx.fillStyle = '#212121';
      for(let x=0; x<16; x++) {
        let depth = 3 + Math.floor(Math.random() * 3);
        ctx.fillRect(x, 0, 1, depth);
      }
    }
  } else if (blockType === BlockType.FURNACE) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#546e7a';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
    } else if (face === 'side') { // Front face
      ctx.fillStyle = '#37474f';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#263238';
      ctx.fillRect(2, 2, 12, 12);
      // Furnace mouth / grate
      ctx.fillStyle = '#ff5722';
      ctx.fillRect(4, 8, 8, 4);
    } else {
      ctx.fillStyle = '#546e7a';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(40);
    }
  } else if (blockType === BlockType.CARTOGRAPHY_TABLE) {
    if (face === 'top') {
      ctx.fillStyle = '#d7ccc8';
      ctx.fillRect(0, 0, 16, 16);
      // Draw grid lines
      ctx.fillStyle = '#8d6e63';
      ctx.fillRect(4, 0, 1, 16);
      ctx.fillRect(10, 0, 1, 16);
      ctx.fillRect(0, 5, 16, 1);
      // Compass drawing on map
      ctx.fillStyle = '#e53935';
      ctx.fillRect(8, 8, 2, 2);
    } else {
      ctx.fillStyle = '#5d4037';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
    }
  } else if (blockType === BlockType.END_STONE) {
    ctx.fillStyle = '#e2e2aa';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(26);
    ctx.fillStyle = '#c8c68b';
    for (let i = 0; i < 14; i++) {
      ctx.fillRect(Math.floor(Math.random() * 14), Math.floor(Math.random() * 14), 2, 1);
    }
    ctx.fillStyle = '#f2f1c4';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(Math.floor(Math.random() * 14), Math.floor(Math.random() * 14), 1, 2);
    }
  } else if (blockType === BlockType.CHISELED_SANDSTONE) {
    ctx.fillStyle = '#dfd099';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(18);
    ctx.fillStyle = '#b9a366';
    ctx.fillRect(0, 0, 16, 2);
    ctx.fillRect(0, 14, 16, 2);
    if (face === 'side') {
      ctx.fillRect(0, 4, 16, 1);
      ctx.fillRect(0, 11, 16, 1);
      // Desert temple hieroglyph motif
      ctx.fillStyle = '#a05325';
      ctx.fillRect(6, 5, 4, 5);
      ctx.fillStyle = '#dfd099';
      ctx.fillRect(7, 6, 2, 2);
    } else {
      ctx.strokeStyle = '#b9a366';
      ctx.strokeRect(2, 2, 12, 12);
    }
  } else if (blockType === BlockType.END_PORTAL_FRAME || blockType === BlockType.END_PORTAL_FRAME_LIT) {
    const isLit = blockType === BlockType.END_PORTAL_FRAME_LIT;
    if (face === 'top') {
      // Teal Stronghold frame top trim + pale center
      ctx.fillStyle = '#477c69';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(14);
      ctx.fillStyle = '#d9d89e';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#2d5c4c';
      ctx.fillRect(4, 4, 8, 8);
      if (isLit) {
        // Glowing Eye of Ender inserted in socket
        ctx.fillStyle = '#115e59';
        ctx.fillRect(5, 5, 6, 6);
        ctx.fillStyle = '#34d399';
        ctx.fillRect(6, 6, 4, 4);
        ctx.fillStyle = '#d9f99d';
        ctx.fillRect(7, 6, 2, 4);
        ctx.fillStyle = '#042f2e';
        ctx.fillRect(7, 7, 2, 2);
      } else {
        // Empty dark socket
        ctx.fillStyle = '#111827';
        ctx.fillRect(5, 5, 6, 6);
      }
    } else if (face === 'bottom') {
      ctx.fillStyle = '#e2e2aa';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(22);
    } else {
      ctx.fillStyle = '#e2e2aa';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(18);
      // Iconic upper teal frame band & corner trim
      ctx.fillStyle = '#477c69';
      ctx.fillRect(0, 0, 16, 4);
      ctx.fillStyle = '#2b5446';
      ctx.fillRect(3, 4, 10, 2);
      ctx.fillStyle = '#387660';
      ctx.fillRect(5, 6, 6, 4);
      if (isLit) {
        ctx.fillStyle = '#34d399';
        ctx.fillRect(7, 1, 2, 2);
      }
    }
  } else if (blockType === BlockType.END_PORTAL) {
    ctx.fillStyle = '#070414';
    ctx.fillRect(0, 0, 16, 16);
    const stars = ['#38bdf8', '#a855f7', '#2dd4bf', '#6366f1', '#e0f2fe'];
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = stars[i % stars.length];
      ctx.fillRect((i * 5 + 3) % 15, (i * 7 + 1) % 15, i % 4 === 0 ? 2 : 1, 1);
    }
  } else if (blockType === BlockType.ENDER_PEARL || blockType === BlockType.ENDER_EYE) {
    ctx.clearRect(0, 0, 16, 16);
    const isEye = blockType === BlockType.ENDER_EYE;
    ctx.fillStyle = '#064e3b';
    ctx.fillRect(4, 3, 8, 10);
    ctx.fillRect(3, 4, 10, 8);
    ctx.fillStyle = isEye ? '#10b981' : '#0f766e';
    ctx.fillRect(5, 4, 6, 8);
    ctx.fillRect(4, 5, 8, 6);
    ctx.fillStyle = isEye ? '#6ee7b7' : '#2dd4bf';
    ctx.fillRect(5, 5, 3, 3);
    if (isEye) {
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(7, 6, 2, 4);
      ctx.fillStyle = '#022c22';
      ctx.fillRect(7, 7, 2, 2);
    }
  } else if (SPAWN_EGG_BY_BLOCK[blockType]) {
    const eggMeta = SPAWN_EGG_BY_BLOCK[blockType];
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = eggMeta.primary;
    ctx.fillRect(6, 2, 4, 1);
    ctx.fillRect(5, 3, 6, 2);
    ctx.fillRect(4, 5, 8, 7);
    ctx.fillRect(5, 12, 6, 2);
    ctx.fillStyle = eggMeta.spots;
    ctx.fillRect(6, 4, 2, 2);
    ctx.fillRect(9, 6, 2, 2);
    ctx.fillRect(5, 8, 2, 2);
    ctx.fillRect(8, 10, 2, 2);
  } else if (blockType === BlockType.COBBLESTONE) {
    ctx.fillStyle = '#737373';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(30);
    ctx.fillStyle = '#525252';
    ctx.fillRect(0, 4, 16, 1);
    ctx.fillRect(0, 10, 16, 1);
    ctx.fillRect(5, 0, 1, 5);
    ctx.fillRect(11, 4, 1, 6);
    ctx.fillRect(7, 10, 1, 6);
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(2, 1, 2, 2);
    ctx.fillRect(8, 6, 2, 2);
    ctx.fillRect(10, 12, 3, 2);
  } else if (blockType === BlockType.GLASS) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.25)';
    ctx.fillRect(1, 1, 14, 14);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(0, 0, 16, 1);
    ctx.fillRect(0, 15, 16, 1);
    ctx.fillRect(0, 0, 1, 16);
    ctx.fillRect(15, 0, 1, 16);
    ctx.fillStyle = '#f0f9ff';
    ctx.fillRect(3, 3, 2, 1);
    ctx.fillRect(4, 4, 2, 1);
    ctx.fillRect(11, 10, 2, 1);
    ctx.fillRect(12, 11, 1, 1);
  } else if (blockType === BlockType.BOOKSHELF) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#a47e54';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(15);
    } else {
      ctx.fillStyle = '#a47e54';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, 2, 16, 5);
      ctx.fillRect(0, 9, 16, 5);
      const bookCols = ['#dc2626', '#2563eb', '#16a34a', '#eab308', '#9333ea'];
      for (let bx = 1; bx < 15; bx += 3) {
        ctx.fillStyle = bookCols[(bx) % bookCols.length];
        ctx.fillRect(bx, 3, 2, 4);
        ctx.fillStyle = bookCols[(bx + 2) % bookCols.length];
        ctx.fillRect(bx, 10, 2, 4);
      }
    }
  } else if (blockType === BlockType.SANDSTONE) {
    ctx.fillStyle = '#dfc588';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(20);
    if (face === 'side') {
      ctx.fillStyle = '#c5aa6a';
      ctx.fillRect(0, 3, 16, 1);
      ctx.fillRect(0, 11, 16, 1);
    }
  } else if (blockType === BlockType.COAL || blockType === BlockType.CHARCOAL) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = blockType === BlockType.COAL ? '#18181b' : '#292524';
    ctx.fillRect(4, 3, 8, 10);
    ctx.fillRect(3, 5, 10, 6);
    ctx.fillStyle = blockType === BlockType.COAL ? '#3f3f46' : '#57534e';
    ctx.fillRect(5, 5, 3, 3);
    ctx.fillRect(9, 8, 2, 2);
  } else if (blockType === BlockType.STICK) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#78350f';
    for (let i = 0; i < 10; i++) {
      ctx.fillRect(3 + i, 12 - i, 2, 2);
    }
    ctx.fillStyle = '#a16207';
    for (let i = 1; i < 9; i++) {
      ctx.fillRect(3 + i, 12 - i, 1, 1);
    }
  } else if (blockType === BlockType.RAW_IRON || blockType === BlockType.RAW_GOLD || blockType === BlockType.RAW_COPPER) {
    ctx.clearRect(0, 0, 16, 16);
    const cMain = blockType === BlockType.RAW_IRON ? '#d6b49c' : blockType === BlockType.RAW_GOLD ? '#facc15' : '#e07a5f';
    const cDark = blockType === BlockType.RAW_IRON ? '#8c6b54' : blockType === BlockType.RAW_GOLD ? '#b45309' : '#3d8b7b';
    const cHi = blockType === BlockType.RAW_IRON ? '#f5e6d8' : blockType === BlockType.RAW_GOLD ? '#fef08a' : '#fdba74';
    ctx.fillStyle = cDark;
    ctx.fillRect(4, 4, 8, 8);
    ctx.fillRect(3, 6, 10, 4);
    ctx.fillStyle = cMain;
    ctx.fillRect(5, 5, 6, 6);
    ctx.fillStyle = cHi;
    ctx.fillRect(5, 5, 3, 2);
    ctx.fillRect(9, 8, 2, 2);
  } else if (blockType === BlockType.IRON_INGOT || blockType === BlockType.GOLD_INGOT || blockType === BlockType.COPPER_INGOT) {
    ctx.clearRect(0, 0, 16, 16);
    const cMain = blockType === BlockType.IRON_INGOT ? '#e2e8f0' : blockType === BlockType.GOLD_INGOT ? '#fbbf24' : '#d97745';
    const cDark = blockType === BlockType.IRON_INGOT ? '#64748b' : blockType === BlockType.GOLD_INGOT ? '#b45309' : '#9a3412';
    const cHi = blockType === BlockType.IRON_INGOT ? '#ffffff' : blockType === BlockType.GOLD_INGOT ? '#fef08a' : '#fed7aa';
    ctx.fillStyle = cDark;
    ctx.fillRect(2, 6, 12, 6);
    ctx.fillStyle = cMain;
    ctx.fillRect(3, 5, 10, 5);
    ctx.fillStyle = cHi;
    ctx.fillRect(4, 6, 8, 2);
  } else if (blockType === BlockType.EMERALD) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#047857';
    ctx.fillRect(5, 2, 6, 12);
    ctx.fillRect(4, 4, 8, 8);
    ctx.fillStyle = '#10b981';
    ctx.fillRect(5, 3, 6, 10);
    ctx.fillRect(4, 5, 8, 6);
    ctx.fillStyle = '#6ee7b7';
    ctx.fillRect(6, 4, 3, 6);
    ctx.fillStyle = '#ecfdf5';
    ctx.fillRect(6, 4, 2, 2);
  } else if (blockType === BlockType.APPLE) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(7, 2, 2, 3);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(9, 2, 3, 2);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(4, 5, 8, 8);
    ctx.fillRect(3, 6, 10, 5);
    ctx.fillStyle = '#fca5a5';
    ctx.fillRect(5, 6, 2, 2);
  } else if (blockType === BlockType.WHEAT) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#ca8a04';
    ctx.fillRect(4, 5, 2, 9);
    ctx.fillRect(7, 3, 2, 11);
    ctx.fillRect(10, 5, 2, 9);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(4, 4, 2, 4);
    ctx.fillRect(7, 2, 2, 5);
    ctx.fillRect(10, 4, 2, 4);
  } else if (blockType === BlockType.BREAD) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#92400e';
    ctx.fillRect(2, 6, 12, 6);
    ctx.fillStyle = '#d97706';
    ctx.fillRect(3, 5, 10, 5);
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(5, 6, 2, 2);
    ctx.fillRect(9, 6, 2, 2);
  } else if (blockType === BlockType.RAW_PORK || blockType === BlockType.COOKED_PORK || blockType === BlockType.RAW_MUTTON || blockType === BlockType.COOKED_MUTTON || blockType === BlockType.RAW_CHICKEN || blockType === BlockType.COOKED_CHICKEN || blockType === BlockType.ROTTEN_FLESH) {
    ctx.clearRect(0, 0, 16, 16);
    const cMeat =
      blockType === BlockType.RAW_PORK ? '#fda4af' :
      blockType === BlockType.COOKED_PORK ? '#b45309' :
      blockType === BlockType.RAW_MUTTON ? '#f43f5e' :
      blockType === BlockType.COOKED_MUTTON ? '#9a3412' :
      blockType === BlockType.RAW_CHICKEN ? '#fecdd3' :
      blockType === BlockType.COOKED_CHICKEN ? '#ca8a04' :
      '#65a30d';
    const cFat =
      blockType === BlockType.ROTTEN_FLESH ? '#3f6212' : '#fef2f2';
    ctx.fillStyle = cMeat;
    ctx.fillRect(3, 5, 10, 7);
    ctx.fillRect(4, 4, 7, 9);
    ctx.fillStyle = cFat;
    ctx.fillRect(5, 6, 3, 2);
    ctx.fillRect(9, 9, 2, 2);
  } else if (blockType === BlockType.SNOW_LAYER) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(8);
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(0, 12, 16, 4);
  } else if (blockType === BlockType.ICE) {
    ctx.fillStyle = 'rgba(147, 197, 253, 0.72)';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = '#dbeafe';
    ctx.fillRect(2, 2, 5, 1);
    ctx.fillRect(3, 3, 2, 1);
    ctx.fillRect(10, 9, 4, 1);
    ctx.fillRect(11, 10, 2, 1);
    ctx.fillStyle = '#bfdbfe';
    ctx.fillRect(0, 0, 16, 1);
    ctx.fillRect(0, 0, 1, 16);
  } else if (blockType === BlockType.PACKED_ICE) {
    ctx.fillStyle = '#8dbcf0';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(14);
    ctx.fillStyle = '#bfdbfe';
    ctx.fillRect(1, 3, 6, 1);
    ctx.fillRect(8, 11, 5, 1);
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(4, 7, 7, 1);
  } else if (blockType === BlockType.BLUE_ICE) {
    ctx.fillStyle = '#4f94f0';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(18);
    ctx.fillStyle = '#93c5fd';
    ctx.fillRect(2, 2, 6, 2);
    ctx.fillRect(9, 10, 5, 2);
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(3, 2, 2, 1);
  } else if (blockType === BlockType.PINE_LOG) {
    if (face === 'top' || face === 'bottom') {
      ctx.fillStyle = '#7c5338';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#5c3c26';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#9a6b48';
      ctx.fillRect(5, 5, 6, 6);
    } else {
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, 0, 16, 16);
      drawNoise(14);
      ctx.fillStyle = '#291713';
      ctx.fillRect(3, 0, 2, 16);
      ctx.fillRect(10, 0, 2, 16);
      // Frost dusting near top
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 0, 16, 2);
    }
  } else if (blockType === BlockType.PINE_LEAVES) {
    ctx.fillStyle = '#14532d';
    ctx.fillRect(0, 0, 16, 16);
    drawNoise(22);
    ctx.fillStyle = '#166534';
    ctx.fillRect(2, 3, 4, 4);
    ctx.fillRect(9, 8, 5, 4);
    // Snow needles highlight
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(1, 1, 5, 2);
    ctx.fillRect(8, 2, 6, 2);
    ctx.fillRect(3, 10, 4, 1);
  } else if (blockType === BlockType.ICE_LANTERN) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(2, 1, 12, 14);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(4, 3, 8, 10);
    ctx.fillStyle = '#bae6fd';
    ctx.fillRect(5, 4, 6, 8);
    ctx.fillStyle = '#f0f9ff';
    ctx.fillRect(6, 6, 4, 4);
    ctx.fillStyle = '#334155';
    ctx.fillRect(3, 1, 10, 2);
    ctx.fillRect(3, 13, 10, 2);
  } else if (blockType === BlockType.FROST_SHARD) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(7, 2, 2, 12);
    ctx.fillRect(5, 5, 6, 6);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(6, 4, 4, 8);
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(7, 4, 2, 5);
  } else if (blockType === BlockType.ICE_SKATES) {
    ctx.clearRect(0, 0, 16, 16);
    // Boot
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(4, 3, 5, 7);
    ctx.fillRect(4, 7, 8, 4);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(4, 3, 5, 2);
    // Steel blade
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(3, 12, 11, 2);
    ctx.fillRect(13, 11, 1, 1);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(5, 11, 1, 1);
    ctx.fillRect(9, 11, 1, 1);
  } else if (
    blockType === BlockType.BOOK_SILK_TOUCH ||
    blockType === BlockType.BOOK_EFFICIENCY_1 ||
    blockType === BlockType.BOOK_EFFICIENCY_3 ||
    blockType === BlockType.BOOK_FORTUNE_1 ||
    blockType === BlockType.BOOK_FORTUNE_2
  ) {
    ctx.clearRect(0, 0, 16, 16);
    const spine =
      blockType === BlockType.BOOK_SILK_TOUCH ? '#38bdf8' :
      blockType === BlockType.BOOK_EFFICIENCY_1 ? '#facc15' :
      blockType === BlockType.BOOK_EFFICIENCY_3 ? '#f59e0b' :
      blockType === BlockType.BOOK_FORTUNE_1 ? '#c084fc' : '#9333ea';
    ctx.fillStyle = '#4c1d95';
    ctx.fillRect(3, 2, 10, 12);
    ctx.fillStyle = '#f5d0fe';
    ctx.fillRect(4, 3, 8, 10);
    ctx.fillStyle = spine;
    ctx.fillRect(3, 2, 3, 12);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(7, 6, 4, 3);
    ctx.fillRect(8, 5, 2, 5);
  } else if (
    blockType === BlockType.FROST_HELMET ||
    blockType === BlockType.FROST_CHESTPLATE ||
    blockType === BlockType.FROST_LEGGINGS ||
    blockType === BlockType.FROST_BOOTS
  ) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#0284c7';
    if (blockType === BlockType.FROST_HELMET) {
      ctx.fillRect(3, 3, 10, 8);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillRect(4, 4, 8, 4);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(5, 8, 6, 3);
    } else if (blockType === BlockType.FROST_CHESTPLATE) {
      ctx.fillRect(2, 3, 12, 5);
      ctx.fillRect(4, 5, 8, 9);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(6, 5, 4, 7);
    } else if (blockType === BlockType.FROST_LEGGINGS) {
      ctx.fillRect(3, 3, 10, 4);
      ctx.fillRect(3, 7, 4, 7);
      ctx.fillRect(9, 7, 4, 7);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillRect(4, 4, 8, 2);
    } else {
      ctx.fillRect(2, 6, 5, 7);
      ctx.fillRect(9, 6, 5, 7);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(2, 6, 5, 2);
      ctx.fillRect(9, 6, 5, 2);
    }
  } else if (
    blockType === BlockType.CANDY_CANE_SWORD ||
    blockType === BlockType.FROST_PICKAXE ||
    blockType === BlockType.EVERGREEN_AXE ||
    blockType === BlockType.SNOW_SHOVEL
  ) {
    ctx.clearRect(0, 0, 16, 16);
    // Wooden/Festive handle
    ctx.fillStyle = '#78350f';
    for (let i = 0; i < 6; i++) ctx.fillRect(2 + i, 13 - i, 2, 2);
    if (blockType === BlockType.CANDY_CANE_SWORD) {
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#ef4444' : '#ffffff';
        ctx.fillRect(6 + i, 9 - i, 2, 2);
      }
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(4, 8, 5, 2);
    } else if (blockType === BlockType.FROST_PICKAXE) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(5, 2, 8, 2);
      ctx.fillRect(11, 3, 2, 6);
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(7, 2, 4, 1);
    } else if (blockType === BlockType.EVERGREEN_AXE) {
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(8, 2, 5, 6);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(10, 4, 2, 2);
    } else {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(8, 2, 5, 5);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(9, 3, 3, 3);
    }
  } else if (blockType === BlockType.GINGERBREAD_COOKIE) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#b45309';
    ctx.fillRect(6, 2, 4, 4);
    ctx.fillRect(3, 6, 10, 3);
    ctx.fillRect(5, 6, 6, 6);
    ctx.fillRect(4, 11, 3, 3);
    ctx.fillRect(9, 11, 3, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(7, 3, 1, 1);
    ctx.fillRect(9, 3, 1, 1);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(7, 7, 2, 2);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(7, 10, 2, 1);
  } else if (blockType === BlockType.HOT_COCOA) {
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(4, 5, 7, 9);
    ctx.fillRect(11, 7, 2, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(4, 5, 7, 2);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(5, 5, 5, 2);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(6, 2, 1, 2);
    ctx.fillRect(9, 1, 1, 3);
  } else if (
    (blockType >= BlockType.XMAS_TREE_DECOR && blockType <= BlockType.CANDY_COIN_TOKEN) ||
    blockType === BlockType.FROST_CRYSTAL_CLUSTER ||
    blockType === BlockType.XMAS_GIFT_GOLD
  ) {
    ctx.clearRect(0, 0, 16, 16);
    if (blockType === BlockType.XMAS_TREE_DECOR) {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(7, 12, 2, 3);
      ctx.fillStyle = '#15803d';
      ctx.fillRect(3, 9, 10, 3);
      ctx.fillRect(4, 6, 8, 3);
      ctx.fillRect(6, 3, 4, 3);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(7, 1, 2, 2);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(5, 7, 2, 2);
      ctx.fillRect(9, 10, 2, 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(9, 7, 1, 1);
      ctx.fillRect(5, 10, 1, 1);
    } else if (blockType === BlockType.XMAS_WREATH) {
      ctx.fillStyle = '#15803d';
      ctx.fillRect(4, 2, 8, 3);
      ctx.fillRect(4, 11, 8, 3);
      ctx.fillRect(2, 4, 3, 8);
      ctx.fillRect(11, 4, 3, 8);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(6, 11, 4, 3);
      ctx.fillRect(4, 5, 1, 1);
      ctx.fillRect(11, 6, 1, 1);
    } else if (blockType === BlockType.XMAS_LIGHTS || blockType === BlockType.XMAS_GARLAND) {
      ctx.fillStyle = '#166534';
      ctx.fillRect(1, 5, 14, 2);
      ctx.fillRect(2, 7, 12, 1);
      const colors = ['#ef4444', '#facc15', '#22c55e', '#38bdf8'];
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = colors[i];
        ctx.fillRect(2 + i * 3, 8, 2, 3);
      }
    } else if (blockType === BlockType.XMAS_STOCKING) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(5, 2, 6, 3);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(6, 5, 5, 6);
      ctx.fillRect(4, 10, 7, 4);
    } else if (blockType === BlockType.XMAS_SNOWMAN_DECOR) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(4, 9, 8, 6);
      ctx.fillRect(5, 4, 6, 5);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(5, 2, 6, 2);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(7, 6, 3, 1);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(5, 9, 6, 1);
    } else if (blockType === BlockType.XMAS_GIFT_BOX || blockType === BlockType.XMAS_GIFT_GOLD) {
      const boxCol = blockType === BlockType.XMAS_GIFT_GOLD ? '#f59e0b' : '#dc2626';
      const ribCol = blockType === BlockType.XMAS_GIFT_GOLD ? '#fef08a' : '#22c55e';
      ctx.fillStyle = boxCol;
      ctx.fillRect(2, 4, 12, 10);
      ctx.fillStyle = ribCol;
      ctx.fillRect(7, 4, 2, 10);
      ctx.fillRect(2, 8, 12, 2);
      ctx.fillRect(5, 2, 6, 2);
    } else if (blockType === BlockType.CANDY_COIN_TOKEN) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(4, 3, 8, 10);
      ctx.fillRect(3, 5, 10, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(5, 4, 2, 8);
      ctx.fillRect(9, 4, 2, 8);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(7, 6, 2, 4);
    } else if (blockType === BlockType.FROST_CRYSTAL_CLUSTER) {
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(6, 3, 4, 11);
      ctx.fillRect(3, 7, 3, 7);
      ctx.fillRect(10, 6, 3, 8);
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(7, 4, 2, 7);
      ctx.fillRect(4, 8, 1, 4);
      ctx.fillRect(11, 7, 1, 5);
    } else {
      // Other festive craftable/collectible ornaments, bell, lantern, star, globe, nutcracker
      const mainCol =
        blockType === BlockType.XMAS_CANDY_LANTERN ? '#f43f5e' :
        blockType === BlockType.XMAS_BELL_ORNAMENT || blockType === BlockType.XMAS_STAR_TOPPER ? '#facc15' :
        blockType === BlockType.XMAS_SNOW_GLOBE ? '#38bdf8' : '#ef4444';
      ctx.fillStyle = mainCol;
      ctx.fillRect(4, 3, 8, 10);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(5, 5, 6, 3);
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(6, 11, 4, 2);
    }
  } else if (String(BlockType[blockType]).startsWith('TERRACOTTA')) {
    drawNoise(15);
  } else {
    // Otros bloques (ej. agua, flores)
    drawNoise(20);
  }
} catch (e) {}

  try {
    if (profileCfg.saturationBoost !== 1 || profileCfg.contrastBoost !== 1) {
      const imgData = ctx.getImageData(0, 0, 16, 16);
      const d = imgData.data;
      const sat = profileCfg.saturationBoost;
      const con = profileCfg.contrastBoost;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        let r = d[i];
        let g = d[i + 1];
        let b = d[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lum + (r - lum) * sat;
        g = lum + (g - lum) * sat;
        b = lum + (b - lum) * sat;
        r = (r - 128) * con + 128;
        g = (g - 128) * con + 128;
        b = (b - 128) * con + 128;
        d[i] = Math.min(255, Math.max(0, Math.round(r)));
        d[i + 1] = Math.min(255, Math.max(0, Math.round(g)));
        d[i + 2] = Math.min(255, Math.max(0, Math.round(b)));
      }
      ctx.putImageData(imgData, 0, 0);
    }
  } catch {}

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

const breakCrackTextureCache = new Map<number, THREE.CanvasTexture>();

export const getBreakCrackTexture = (stage: number): THREE.CanvasTexture | null => {
  const clamped = Math.max(0, Math.min(5, Math.floor(stage)));
  if (breakCrackTextureCache.has(clamped)) return breakCrackTextureCache.get(clamped)!;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 16, 16);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  const crackSegments: Array<[number, number, number, number]> = [
    [7, 7, 2, 2],
    [6, 5, 1, 2],
    [9, 6, 2, 1],
    [5, 8, 2, 1],
    [8, 9, 1, 3],
    [4, 4, 2, 1],
    [11, 5, 2, 2],
    [3, 9, 2, 1],
    [9, 11, 3, 1],
    [7, 2, 1, 3],
    [2, 2, 2, 2],
    [12, 2, 2, 2],
    [2, 12, 2, 2],
    [12, 12, 3, 2],
    [0, 7, 3, 1],
    [13, 8, 3, 1],
  ];
  const count = Math.min(crackSegments.length, (clamped + 1) * 3);
  for (let i = 0; i < count; i++) {
    const [x, y, w, h] = crackSegments[i];
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  breakCrackTextureCache.set(clamped, tex);
  return tex;
};

const createProfileMaterial = (
  opts: THREE.MeshLambertMaterialParameters & { isMetallicOre?: boolean; isGlossy?: boolean },
  profileId: TextureProfileId
): THREE.Material => {
  const cfg = getTextureProfileConfig(profileId);
  if (cfg.materialModel === 'standard_vibrant' || cfg.materialModel === 'standard_mid') {
    const stdParams: THREE.MeshStandardMaterialParameters = {
      map: opts.map,
      color: opts.color,
      transparent: opts.transparent,
      opacity: opts.opacity,
      alphaTest: opts.alphaTest,
      side: opts.side,
      roughness: opts.isGlossy ? 0.25 : opts.isMetallicOre ? 0.48 : cfg.roughnessDefault,
      metalness: opts.isMetallicOre ? cfg.metalnessOre : 0.04,
    };
    if (opts.emissive) {
      stdParams.emissive = opts.emissive;
      stdParams.emissiveIntensity = (opts.emissiveIntensity ?? 1) * cfg.emissiveBoost;
    }
    return new THREE.MeshStandardMaterial(stdParams);
  }
  const { isMetallicOre: _m, isGlossy: _g, ...lambertOpts } = opts;
  if (lambertOpts.emissiveIntensity !== undefined) {
    lambertOpts.emissiveIntensity *= cfg.emissiveBoost;
  }
  return new THREE.MeshLambertMaterial(lambertOpts);
};

// Singleton cache para texturas y materiales para evitar regenerar
export const TextureCache = {
  materials: new Map<string, THREE.Material | THREE.Material[]>(),

  getProfile(): TextureProfileId {
    return activeTextureProfile;
  },

  setProfile(profile: TextureProfileId) {
    if (activeTextureProfile === profile) return;
    activeTextureProfile = profile;
    this.clear();
  },

  clear() {
    for (const entry of this.materials.values()) {
      const list = Array.isArray(entry) ? entry : [entry];
      for (const m of list) {
        const anyM = m as any;
        anyM?.map?.dispose?.();
        m.dispose();
      }
    }
    this.materials.clear();
  },

  getMaterial(blockType: BlockType, profileOverride?: TextureProfileId): THREE.Material | THREE.Material[] | null {
    if (blockType === BlockType.AIR) return null;
    const profile = profileOverride || activeTextureProfile;
    const cacheKey = `${profile}:${blockType}`;
    if (this.materials.has(cacheKey)) return this.materials.get(cacheKey)!;

    const cfg = getTextureProfileConfig(profile);
    const prevProfile = activeTextureProfile;
    activeTextureProfile = profile;

    try {
      let material: THREE.Material | THREE.Material[];
      const isOre =
        blockType === BlockType.COAL_ORE ||
        blockType === BlockType.IRON_ORE ||
        blockType === BlockType.GOLD_ORE ||
        blockType === BlockType.DIAMOND_ORE ||
        blockType === BlockType.COPPER_ORE ||
        blockType === BlockType.COPPER_BLOCK ||
        blockType === BlockType.EMERALD_ORE;

      if (blockType === BlockType.WATER) {
        material = createProfileMaterial(
          {
            color: cfg.waterColor,
            transparent: true,
            opacity: cfg.waterOpacity,
            isGlossy: true,
          },
          profile
        );
        this.materials.set(cacheKey, material);
        return material;
      }

      const side = createProceduralTexture(blockType, 'side');
      if (!side) return null;

      if (blockType === BlockType.ICE) {
        material = createProfileMaterial(
          { map: side, transparent: true, opacity: 0.78, isGlossy: true },
          profile
        );
      } else if (blockType === BlockType.BLUE_ICE) {
        material = createProfileMaterial(
          { map: side, emissive: '#38bdf8', emissiveIntensity: 0.14, isGlossy: true },
          profile
        );
      } else if (blockType === BlockType.ICE_LANTERN || blockType === BlockType.XMAS_CANDY_LANTERN || blockType === BlockType.XMAS_STAR_TOPPER || blockType === BlockType.FROST_CRYSTAL_CLUSTER) {
        material = createProfileMaterial(
          {
            map: side,
            emissive:
              blockType === BlockType.ICE_LANTERN || blockType === BlockType.FROST_CRYSTAL_CLUSTER
                ? '#38bdf8'
                : blockType === BlockType.XMAS_STAR_TOPPER
                  ? '#facc15'
                  : '#fb7185',
            emissiveIntensity: blockType === BlockType.FROST_CRYSTAL_CLUSTER ? 0.35 : 0.55,
          },
          profile
        );
      } else if (blockType === BlockType.XMAS_LIGHTS) {
        material = createProfileMaterial(
          { map: side, emissive: '#fef08a', emissiveIntensity: 0.45, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide },
          profile
        );
      } else if (blockType === BlockType.LAVA) {
        material = createProfileMaterial(
          { color: '#ff5500', emissive: '#992200', map: side },
          profile
        );
      } else if (blockType === BlockType.OBSIDIAN) {
        material = createProfileMaterial(
          { color: '#15101a', map: side, isGlossy: true },
          profile
        );
      } else if (blockType === BlockType.REDSTONE_ORE) {
        material = createProfileMaterial(
          { map: side, emissive: '#ff2200', emissiveIntensity: 0.3, isMetallicOre: true },
          profile
        );
      } else if (blockType === BlockType.GLOWSTONE) {
        material = createProfileMaterial(
          { map: side, emissive: '#b58428', emissiveIntensity: 0.65 },
          profile
        );
      } else if (blockType === BlockType.PORTAL) {
        material = createProfileMaterial(
          { map: side, emissive: '#aa33ff', emissiveIntensity: 0.8, transparent: true, opacity: 0.8 },
          profile
        );
      } else if (blockType === BlockType.END_PORTAL) {
        material = createProfileMaterial(
          { map: side, emissive: '#22d3ee', emissiveIntensity: 0.55, transparent: true, opacity: 0.92 },
          profile
        );
      } else if (blockType === BlockType.DIAMOND_ORE || blockType === BlockType.EMERALD_ORE) {
        material = createProfileMaterial(
          {
            map: side,
            emissive: blockType === BlockType.EMERALD_ORE ? '#10b981' : '#4cebeb',
            emissiveIntensity: 0.14,
            isMetallicOre: true,
          },
          profile
        );
      } else if (blockType === BlockType.TORCH) {
        const top = createProceduralTexture(blockType, 'top') || side;
        const bottom = createProceduralTexture(blockType, 'bottom') || side;
        material = [
          createProfileMaterial({ map: side, emissive: '#ff7b14', emissiveIntensity: 0.55 }, profile),
          createProfileMaterial({ map: side, emissive: '#ff7b14', emissiveIntensity: 0.55 }, profile),
          createProfileMaterial({ map: top, emissive: '#ffbe33', emissiveIntensity: 1.2 }, profile),
          createProfileMaterial({ map: bottom }, profile),
          createProfileMaterial({ map: side, emissive: '#ff7b14', emissiveIntensity: 0.55 }, profile),
          createProfileMaterial({ map: side, emissive: '#ff7b14', emissiveIntensity: 0.55 }, profile),
        ];
      } else if (blockType === BlockType.BED || blockType === BlockType.BED_HEAD) {
        const px = createProceduralTexture(blockType, 'px') || side;
        const nx = createProceduralTexture(blockType, 'nx') || side;
        const top = createProceduralTexture(blockType, 'top') || side;
        const bottom = createProceduralTexture(blockType, 'bottom') || side;
        const pz = createProceduralTexture(blockType, 'pz') || side;
        const nz = createProceduralTexture(blockType, 'nz') || side;
        material = [
          createProfileMaterial({ map: px, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
          createProfileMaterial({ map: nx, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
          createProfileMaterial({ map: top }, profile),
          createProfileMaterial({ map: bottom }, profile),
          createProfileMaterial({ map: pz, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
          createProfileMaterial({ map: nz, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
        ];
      } else if (blockType === BlockType.GLASS) {
        material = createProfileMaterial(
          { map: side, transparent: true, opacity: 0.72, alphaTest: 0.1, isGlossy: true },
          profile
        );
      } else if (
        blockType === BlockType.GRASS || blockType === BlockType.LOG || blockType === BlockType.PINE_LOG || blockType === BlockType.CACTUS ||
        blockType === BlockType.MUSHROOM_RED || blockType === BlockType.MUSHROOM_BROWN ||
        blockType === BlockType.FLOWER_RED || blockType === BlockType.FLOWER_YELLOW ||
        blockType === BlockType.DOOR || blockType === BlockType.CRAFTING_TABLE ||
        blockType === BlockType.SWORD || blockType === BlockType.PICKAXE || blockType === BlockType.AXE || blockType === BlockType.SHOVEL ||
        blockType === BlockType.WOOD_SWORD || blockType === BlockType.WOOD_PICKAXE || blockType === BlockType.WOOD_SHOVEL ||
        blockType === BlockType.STONE_SWORD || blockType === BlockType.STONE_AXE ||
        blockType === BlockType.IRON_PICKAXE || blockType === BlockType.IRON_AXE || blockType === BlockType.IRON_SHOVEL ||
        blockType === BlockType.GOLD_SWORD || blockType === BlockType.GOLD_PICKAXE || blockType === BlockType.GOLD_AXE || blockType === BlockType.GOLD_SHOVEL ||
        blockType === BlockType.DIAMOND_SWORD || blockType === BlockType.DIAMOND_PICKAXE || blockType === BlockType.DIAMOND_AXE || blockType === BlockType.DIAMOND_SHOVEL ||
        blockType === BlockType.JUKEBOX || blockType === BlockType.MUSIC_DISC_CAT || blockType === BlockType.MUSIC_DISC_CHIRP ||
        blockType === BlockType.MUSIC_DISC_BLOCKS || blockType === BlockType.MUSIC_DISC_MELLOHI ||
        blockType === BlockType.AUTUMN_GRASS || blockType === BlockType.GREY_LOG || blockType === BlockType.AUTUMN_FLOWER ||
        blockType === BlockType.CRIMSON_NYLIUM || blockType === BlockType.WARPED_NYLIUM ||
        blockType === BlockType.VINES || blockType === BlockType.CUSHION || blockType === BlockType.CHEST ||
        blockType === BlockType.FURNACE || blockType === BlockType.CARTOGRAPHY_TABLE ||
        blockType === BlockType.CHERRY_LOG || blockType === BlockType.DARK_LOG || blockType === BlockType.DARK_GRASS ||
        blockType === BlockType.FIRE || blockType === BlockType.SUGAR_CANE || blockType === BlockType.BAMBOO ||
        blockType === BlockType.FROG_EGGS || blockType === BlockType.END_PORTAL_FRAME || blockType === BlockType.END_PORTAL_FRAME_LIT ||
        blockType === BlockType.CHISELED_SANDSTONE || blockType === BlockType.ENDER_PEARL || blockType === BlockType.ENDER_EYE ||
        blockType === BlockType.BOOKSHELF || blockType === BlockType.SANDSTONE ||
        blockType === BlockType.COAL || blockType === BlockType.CHARCOAL || blockType === BlockType.STICK ||
        blockType === BlockType.RAW_IRON || blockType === BlockType.IRON_INGOT ||
        blockType === BlockType.RAW_GOLD || blockType === BlockType.GOLD_INGOT ||
        blockType === BlockType.RAW_COPPER || blockType === BlockType.COPPER_INGOT ||
        blockType === BlockType.APPLE || blockType === BlockType.WHEAT || blockType === BlockType.BREAD ||
        blockType === BlockType.RAW_PORK || blockType === BlockType.COOKED_PORK ||
        blockType === BlockType.RAW_MUTTON || blockType === BlockType.COOKED_MUTTON ||
        blockType === BlockType.RAW_CHICKEN || blockType === BlockType.COOKED_CHICKEN ||
        blockType === BlockType.ROTTEN_FLESH ||
        blockType === BlockType.EMERALD ||
        (blockType >= BlockType.FROST_SHARD && blockType <= BlockType.CANDY_COIN_TOKEN) ||
        Boolean(SPAWN_EGG_BY_BLOCK[blockType])
      ) {
        const top = createProceduralTexture(blockType, 'top') || side;
        const bottom = createProceduralTexture(blockType, 'bottom') || side;
        const isTransparentFlora =
          blockType === BlockType.MUSHROOM_RED || blockType === BlockType.MUSHROOM_BROWN ||
          blockType === BlockType.FLOWER_RED || blockType === BlockType.FLOWER_YELLOW ||
          blockType === BlockType.AUTUMN_FLOWER || blockType === BlockType.DOOR ||
          blockType === BlockType.SWORD || blockType === BlockType.PICKAXE || blockType === BlockType.AXE || blockType === BlockType.SHOVEL ||
          blockType === BlockType.WOOD_SWORD || blockType === BlockType.WOOD_PICKAXE || blockType === BlockType.WOOD_SHOVEL ||
          blockType === BlockType.STONE_SWORD || blockType === BlockType.STONE_AXE ||
          blockType === BlockType.IRON_PICKAXE || blockType === BlockType.IRON_AXE || blockType === BlockType.IRON_SHOVEL ||
          blockType === BlockType.GOLD_SWORD || blockType === BlockType.GOLD_PICKAXE || blockType === BlockType.GOLD_AXE || blockType === BlockType.GOLD_SHOVEL ||
          blockType === BlockType.DIAMOND_SWORD || blockType === BlockType.DIAMOND_PICKAXE || blockType === BlockType.DIAMOND_AXE || blockType === BlockType.DIAMOND_SHOVEL ||
          blockType === BlockType.MUSIC_DISC_CAT || blockType === BlockType.MUSIC_DISC_CHIRP ||
          blockType === BlockType.MUSIC_DISC_BLOCKS || blockType === BlockType.MUSIC_DISC_MELLOHI ||
          blockType === BlockType.VINES || blockType === BlockType.FIRE ||
          blockType === BlockType.SUGAR_CANE || blockType === BlockType.BAMBOO ||
          blockType === BlockType.FROG_EGGS || blockType === BlockType.ENDER_PEARL || blockType === BlockType.ENDER_EYE ||
          blockType === BlockType.COAL || blockType === BlockType.CHARCOAL || blockType === BlockType.STICK ||
          blockType === BlockType.RAW_IRON || blockType === BlockType.IRON_INGOT ||
          blockType === BlockType.RAW_GOLD || blockType === BlockType.GOLD_INGOT ||
          blockType === BlockType.RAW_COPPER || blockType === BlockType.COPPER_INGOT ||
          blockType === BlockType.EMERALD ||
          blockType === BlockType.APPLE || blockType === BlockType.WHEAT || blockType === BlockType.BREAD ||
          blockType === BlockType.RAW_PORK || blockType === BlockType.COOKED_PORK ||
          blockType === BlockType.RAW_MUTTON || blockType === BlockType.COOKED_MUTTON ||
          blockType === BlockType.RAW_CHICKEN || blockType === BlockType.COOKED_CHICKEN ||
          blockType === BlockType.ROTTEN_FLESH ||
          (blockType >= BlockType.FROST_SHARD && blockType <= BlockType.CANDY_COIN_TOKEN && blockType !== BlockType.XMAS_GIFT_BOX && blockType !== BlockType.XMAS_GIFT_GOLD) ||
          Boolean(SPAWN_EGG_BY_BLOCK[blockType]);

        material = isTransparentFlora
          ? [
              createProfileMaterial({ map: side, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
              createProfileMaterial({ map: side, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
              createProfileMaterial({ map: top, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
              createProfileMaterial({ map: bottom, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
              createProfileMaterial({ map: side, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
              createProfileMaterial({ map: side, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide }, profile),
            ]
          : [
              createProfileMaterial({ map: side }, profile),
              createProfileMaterial({ map: side }, profile),
              createProfileMaterial(
                { map: top, ...(blockType === BlockType.END_PORTAL_FRAME_LIT ? { emissive: '#10b981', emissiveIntensity: 0.35 } : {}) },
                profile
              ),
              createProfileMaterial({ map: bottom }, profile),
              createProfileMaterial({ map: side }, profile),
              createProfileMaterial({ map: side }, profile),
            ];
      } else {
        material = createProfileMaterial({ map: side, isMetallicOre: isOre }, profile);
      }

      this.materials.set(cacheKey, material);
      return material;
    } finally {
      activeTextureProfile = prevProfile;
    }
  }
};
