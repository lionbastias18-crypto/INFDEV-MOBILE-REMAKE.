# INFDEV MOBILE — REMAKE · Arquitectura Técnica

## 1. Visión General
INFDEV MOBILE — REMAKE evoluciona el motor voxel 3D (React 19 + Three.js + TypeScript + Express + Firebase + Capacitor Android) manteniendo la compatibilidad total con los mundos y economías previas del jugador.

## 2. Motor Voxel y Streaming de Chunks
- **Generación Determinista con Semilla (`seed`)**: `VoxelWorld.tsx` deriva desplazamientos pseudoaleatorios reproducibles a partir de `world.seed` para relieve, cavernas Simplex 3D, ríos, océanos, estructuras y biomas.
- **6 Presets Oficiales de Chunks** (`services/chunkPresets.ts`):
  - `very_low` (2 ch, carga 1/tick, margen 1, 2.5ms)
  - `low` (3 ch, carga 1/tick, margen 1, 3.5ms)
  - `balanced` (4 ch, carga 2/tick, margen 2, 4.5ms)
  - `high` (6 ch, carga 3/tick, margen 2, 6.5ms)
  - `very_high` (8 ch, carga 4/tick, margen 3, 9ms)
  - `custom` (parámetros libres del jugador)
- **Prevención de picos de FPS**: Presupuesto de mallado por fotograma (`meshBudgetMs`), carga progresiva en espiral y descarga automática de chunks fuera de `renderDistance + unloadMargin`.

## 3. Sistema de Texturas y Detección de Hardware
- **Detección de GPU y RAM** (`services/deviceCapabilities.ts`): Evalúa `WebGL2`, `MAX_TEXTURE_SIZE`, renderer GPU, `hardwareConcurrency` y `deviceMemory`, clasificando en `low`, `mid` o `high`.
- **3 Perfiles Oficiales** (`services/textureProfiles.ts`, `textures.ts`):
  - `Simplificado`: Menor ruido procedural (`0.35`), sombreado `Lambert`, mínimo consumo de RAM.
  - `Normal`: Texturas clásicas equilibradas (`noiseStrength: 1.0`).
  - `Vibrant Visual`: Paleta saturada, emisivos ampliados, reflejos metálicos PBR en minerales, niebla y luz atmosférica optimizada.
    - En **gama alta**: `vibrant_visual` completo (`MeshStandardMaterial` completo).
    - En **gama media**: perfil optimizado **`vibrant_mid`** que conserva exactamente la identidad de color, saturación e iluminación reduciendo el coste shader/sombras.
    - En **gama baja**: bloqueado de forma segura mediante `canUseTextureProfile` con recomendación automática a `Simplificado`.

## 4. Siete Modos Oficiales y Reglas
Centralizados en `services/gameModes.ts` y `store.ts` y aplicados en `VoxelWorld.tsx` y `App.tsx`:
1. `survival` (Supervivencia)
2. `creative` (Creativo)
3. `hardcore` (Hardcore — 1.5x daño, una vida, bloqueo permanente en Espectador al morir)
4. `adventure` (Aventura — terreno protegido, interacción permitida con puertas/cofres/hornos/palancas)
5. `spectator` (Espectador — vuelo fantasma sin colisiones ni daño)
6. `minigames` (Minijuegos — arenas generadas en mundo: Parkour, Spleef, Target Practice, Speed Build + marcador y cronómetro)
7. `custom` (Personalizado — matriz editable de reglas físicas, daño, vuelo, inventario y mobs)

## 5. Persistencia Segura, Copias y Recuperación
- **Motor Dual (`services/storageEngine.ts` + `services/worldPersistence.ts`)**:
  - Escritura atómica en `localStorage` + espejo persistente en `IndexedDB` (`infdev_remake_idb_v1`).
  - **Fusión segura Nube/Local (`mergeWorldsSafe`)**: Nunca sobrescribe mundos locales con `dirtyLocal` ni ediciones recientes (`revision` / `updatedAt`).
  - **Guardado completo en contenedores**: Cofres (`chestInventories`), hornos (`furnaceStates`), inventario, drops y puntos de ruta persisten inmediatamente con `persistCurrentWorldState`.
  - **Recuperación automática al inicio (`runFullDataRecovery`)**: Repara registros truncados/corruptos, aísla entradas irrecuperables en cuarentena, recupera claves huérfanas de economía y gestiona copias de seguridad rotativas (`auto`, `manual`, `pre_delete`, `pre_sync`).

## 6. Audio Espacial 3D de 6 Canales y Mobs
- `services/audioService.ts`: Añade el canal independiente `"creatures"`, atenuación y panoramización estéreo 3D según la pose del oyente (`setAudioListenerPose`), y sonido espacial para bloques y criaturas.

## 7. Hub de Addons (40 Packs) e Importación JSON
- `services/addonsCatalog.ts` y `services/addonsRuntime.ts`: 40 packs reales (20 gratuitos y 20 en Indefs), resolución de dependencias/conflictos, activación global o por mundo, poderes en tiempo real (Vena Minera, Tala Rápida, Martillo 3x3, Imán, Doble Drop, Gravedad Lunar, Visión Nocturna) y validador estricto de manifiestos JSON externos.
