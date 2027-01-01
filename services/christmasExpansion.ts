import { BlockType, WorldWaypoint } from "../types";
import {
  CHRISTMAS_ITEMS_CATALOG,
  CHRISTMAS_MISSIONS,
  ChristmasMissionDef,
} from "./christmasEvent";

export type PolarZoneId =
  | "christmas_village"
  | "santas_workshop"
  | "gift_warehouse"
  | "pine_forest"
  | "frozen_mountains"
  | "ice_caves"
  | "frozen_lake"
  | "aurora_meadow"
  | "polar_town"
  | "north_summit"
  | "secret_workshop"
  | "lost_gifts_zone";

export interface PolarZoneDef {
  id: PolarZoneId;
  nameEs: string;
  nameEn: string;
  descEs: string;
  descEn: string;
  icon: string;
  accentHex: string;
  center: { x: number; y: number; z: number };
  radius: number;
  isSecret?: boolean;
  rewardCandyCoins: number;
  snowIntensity: "light" | "medium" | "heavy" | "magical";
  auroraBoost: number; // 0..1
  landmarksEs: string[];
}

export const NORTH_POLE_BASE_Y = 56;

export const POLAR_ZONES: readonly PolarZoneDef[] = [
  {
    id: "christmas_village",
    nameEs: "Aldea Navideña",
    nameEn: "Christmas Village",
    descEs: "Plaza central con el árbol gigante decorado, cabañas accesibles, mercado y faroles de caramelo.",
    descEn: "Central plaza with the giant decorated tree, accessible cabins, market stalls and candy lanterns.",
    icon: "fa-tree",
    accentHex: "#ef4444",
    center: { x: 0, y: NORTH_POLE_BASE_Y, z: 0 },
    radius: 26,
    rewardCandyCoins: 20,
    snowIntensity: "light",
    auroraBoost: 0.65,
    landmarksEs: ["Plaza Central", "Árbol Gigante", "Mercado Navideño", "Cabañas con Interior"],
  },
  {
    id: "santas_workshop",
    nameEs: "Taller de Papá Noel",
    nameEn: "Santa's Workshop",
    descEs: "Mesas de fabricación, cintas de envoltura, juguetes y elfos preparando regalos para todo el mundo.",
    descEn: "Crafting benches, wrapping ribbons, toys and busy elves assembling holiday gifts.",
    icon: "fa-hammer",
    accentHex: "#f59e0b",
    center: { x: 0, y: NORTH_POLE_BASE_Y, z: -26 },
    radius: 16,
    rewardCandyCoins: 25,
    snowIntensity: "light",
    auroraBoost: 0.7,
    landmarksEs: ["Mesa de Juguetes", "Zona de Cintas", "Chimenea Real"],
  },
  {
    id: "gift_warehouse",
    nameEs: "Almacén de Regalos",
    nameEn: "Gift Warehouse",
    descEs: "Estantes cargados de paquetes comunes, raros, épicos y legendarios listos para el trineo.",
    descEn: "Shelves overflowing with common, rare, epic and legendary gifts ready for launch.",
    icon: "fa-boxes-stacked",
    accentHex: "#ec4899",
    center: { x: 24, y: NORTH_POLE_BASE_Y, z: -24 },
    radius: 14,
    rewardCandyCoins: 25,
    snowIntensity: "light",
    auroraBoost: 0.55,
    landmarksEs: ["Muelle del Trineo", "Cajas Apiladas", "Puerta Dorada"],
  },
  {
    id: "pine_forest",
    nameEs: "Bosque de Pinos Nevados",
    nameEn: "Snowy Pine Forest",
    descEs: "Arboleda densa de pinos cubiertos de escarcha iluminada por faroles de menta.",
    descEn: "Dense frost-covered spruce forest lit by peppermint trail lanterns.",
    icon: "fa-tree",
    accentHex: "#10b981",
    center: { x: -34, y: NORTH_POLE_BASE_Y, z: 4 },
    radius: 22,
    rewardCandyCoins: 25,
    snowIntensity: "medium",
    auroraBoost: 0.6,
    landmarksEs: ["Sendero de Faroles", "Claro del Muñeco", "Tocón Musical"],
  },
  {
    id: "frozen_lake",
    nameEs: "Lago Congelado",
    nameEn: "Frozen Lake",
    descEs: "Pista natural de hielo azul con arcos de patinaje y puente de madera sobre la orilla.",
    descEn: "Natural blue-ice skating rink with glowing lap gates and a timber bridge.",
    icon: "fa-person-skating",
    accentHex: "#38bdf8",
    center: { x: 34, y: NORTH_POLE_BASE_Y, z: 10 },
    radius: 20,
    rewardCandyCoins: 30,
    snowIntensity: "light",
    auroraBoost: 0.85,
    landmarksEs: ["Pista de Patinaje", "Puente de Madera", "Faroles de Hielo"],
  },
  {
    id: "frozen_mountains",
    nameEs: "Montañas Congeladas",
    nameEn: "Frozen Mountains",
    descEs: "Riscos de hielo compacto y ventiscas que llevan hacia las cuevas y la cumbre polar.",
    descEn: "Packed-ice cliffs and brisk snowfall ascending toward the polar summit.",
    icon: "fa-mountain",
    accentHex: "#60a5fa",
    center: { x: -30, y: NORTH_POLE_BASE_Y + 6, z: -38 },
    radius: 22,
    rewardCandyCoins: 35,
    snowIntensity: "heavy",
    auroraBoost: 0.8,
    landmarksEs: ["Paso del Viento", "Mirador de Escarcha"],
  },
  {
    id: "ice_caves",
    nameEs: "Cuevas de Hielo",
    nameEn: "Ice Caves",
    descEs: "Galerías de cristal azul brillante custodiadas por el Guardián de Hielo.",
    descEn: "Glowing blue crystal caverns watched over by the Ice Guardian.",
    icon: "fa-gem",
    accentHex: "#22d3ee",
    center: { x: -42, y: NORTH_POLE_BASE_Y + 2, z: -26 },
    radius: 16,
    rewardCandyCoins: 40,
    snowIntensity: "magical",
    auroraBoost: 0.9,
    landmarksEs: ["Arco de Cristal", "Altar Glacial"],
  },
  {
    id: "aurora_meadow",
    nameEs: "Zona de Auroras Boreales",
    nameEn: "Aurora Meadow",
    descEs: "Pradera abierta donde las auroras boreales danzan con máxima intensidad sobre la nieve.",
    descEn: "Open snowy amphitheater bathed in maximum northern-lights ribbons.",
    icon: "fa-wind",
    accentHex: "#2dd4bf",
    center: { x: 0, y: NORTH_POLE_BASE_Y + 2, z: 42 },
    radius: 20,
    rewardCandyCoins: 35,
    snowIntensity: "magical",
    auroraBoost: 1.0,
    landmarksEs: ["Anfiteatro Boreal", "Arco de Luz"],
  },
  {
    id: "polar_town",
    nameEs: "Pueblo Polar",
    nameEn: "Polar Town",
    descEs: "Pequeño caserío de iglús tallados en ladrillo de nieve conectado por un puente iluminado.",
    descEn: "Cozy snow-brick igloo hamlet connected by a glowing wooden bridge.",
    icon: "fa-igloo",
    accentHex: "#e0f2fe",
    center: { x: 38, y: NORTH_POLE_BASE_Y, z: 40 },
    radius: 18,
    rewardCandyCoins: 35,
    snowIntensity: "medium",
    auroraBoost: 0.75,
    landmarksEs: ["Iglú del Alcalde", "Puente del Norte", "Fogata Polar"],
  },
  {
    id: "north_summit",
    nameEs: "Cumbre del Norte",
    nameEn: "North Summit",
    descEs: "El punto más alto del Polo Norte coronado por la Baliza de la Estrella Polar.",
    descEn: "Highest peak of the North Pole crowned by the North Star Beacon.",
    icon: "fa-star",
    accentHex: "#fde047",
    center: { x: -4, y: NORTH_POLE_BASE_Y + 12, z: -56 },
    radius: 16,
    rewardCandyCoins: 50,
    snowIntensity: "heavy",
    auroraBoost: 1.0,
    landmarksEs: ["Baliza Estrella Polar", "Santuario de Viento"],
  },
  {
    id: "secret_workshop",
    nameEs: "Taller Secreto",
    nameEn: "Secret Workshop",
    descEs: "Bóveda oculta tras las montañas de cristal que guarda regalos legendarios.",
    descEn: "Hidden vault tucked behind the crystal mountains holding legendary gifts.",
    icon: "fa-user-secret",
    accentHex: "#a855f7",
    center: { x: -50, y: NORTH_POLE_BASE_Y + 1, z: -48 },
    radius: 13,
    isSecret: true,
    rewardCandyCoins: 65,
    snowIntensity: "magical",
    auroraBoost: 0.95,
    landmarksEs: ["Cámara de Reliquias", "Regalo Legendario"],
  },
  {
    id: "lost_gifts_zone",
    nameEs: "Zona de Regalos Perdidos",
    nameEn: "Lost Gifts Valley",
    descEs: "Dunas de nieve donde cayeron paquetes del trineo; ¡encuéntralos todos para ganar monedas!",
    descEn: "Snowy valley where parcels tumbled from the sleigh; recover them for bonus coins!",
    icon: "fa-gifts",
    accentHex: "#fb7185",
    center: { x: -34, y: NORTH_POLE_BASE_Y, z: 36 },
    radius: 20,
    rewardCandyCoins: 40,
    snowIntensity: "medium",
    auroraBoost: 0.7,
    landmarksEs: ["Trineo Detenido", "Huellas en la Nieve"],
  },
];

export interface ChristmasNpcDef {
  id: string;
  nameEs: string;
  nameEn: string;
  roleEs: string;
  roleEn: string;
  zoneId: PolarZoneId;
  archetype: "santa" | "elf" | "villager" | "reindeer" | "ice_guardian" | "mayor" | "aurora_spirit";
  homePos: { x: number; y: number; z: number };
  patrolWaypoints: Array<{ x: number; y: number; z: number }>;
  bodyColor: string;
  accentColor: string;
  hatColor: string;
  dialoguesEs: string[];
  dialoguesEn: string[];
  missionHintId?: string;
  activityHintId?: ChristmasActivityId;
}

export const CHRISTMAS_NPCS: readonly ChristmasNpcDef[] = [
  {
    id: "npc_santa",
    nameEs: "Papá Noel",
    nameEn: "Santa Claus",
    roleEs: "Anfitrión del Polo Norte",
    roleEn: "North Pole Host",
    zoneId: "christmas_village",
    archetype: "santa",
    homePos: { x: 0, y: NORTH_POLE_BASE_Y + 0.5, z: -4 },
    patrolWaypoints: [
      { x: 0, y: NORTH_POLE_BASE_Y + 0.5, z: -4 },
      { x: 5, y: NORTH_POLE_BASE_Y + 0.5, z: -2 },
      { x: 0, y: NORTH_POLE_BASE_Y + 0.5, z: -14 },
      { x: -5, y: NORTH_POLE_BASE_Y + 0.5, z: -2 },
    ],
    bodyColor: "#dc2626",
    accentColor: "#facc15",
    hatColor: "#b91c1c",
    dialoguesEs: [
      "¡Jo, jo, jo! Bienvenido a la Aldea Navideña. ¡Ayúdanos a encender el Árbol Gigante!",
      "Los regalos perdidos se cayeron en el valle suroeste. Si los recuperas te daré Monedas de Caramelo.",
      "Visita mi taller al norte: Elfo Tilo necesita ayuda fabricando juguetes.",
    ],
    dialoguesEn: [
      "Ho, ho, ho! Welcome to Christmas Village. Help us light up the Giant Tree!",
      "Lost gifts scattered in the southwest valley. Bring them back for Candy Coins.",
      "Drop by my workshop up north: Master Elf Tilo needs a hand with toys.",
    ],
    missionHintId: "mission_tree_lighting",
    activityHintId: "tree_lighting",
  },
  {
    id: "npc_elf_tilo",
    nameEs: "Elfo Maestro Tilo",
    nameEn: "Master Elf Tilo",
    roleEs: "Jefe del Taller de Juguetes",
    roleEn: "Toy Workshop Chief",
    zoneId: "santas_workshop",
    archetype: "elf",
    homePos: { x: -2, y: NORTH_POLE_BASE_Y + 0.5, z: -25 },
    patrolWaypoints: [
      { x: -4, y: NORTH_POLE_BASE_Y + 0.5, z: -25 },
      { x: 3, y: NORTH_POLE_BASE_Y + 0.5, z: -25 },
      { x: 0, y: NORTH_POLE_BASE_Y + 0.5, z: -29 },
    ],
    bodyColor: "#15803d",
    accentColor: "#fbbf24",
    hatColor: "#16a34a",
    dialoguesEs: [
      "¡Chisporroteo y cintas! Abre la pestaña Taller para fabricar juguetes y envolver regalos.",
      "Cada paquete que preparas suma progreso en la misión de reparto.",
    ],
    dialoguesEn: [
      "Ribbons and sparkles! Open the Workshop tab to craft toys and wrap gifts.",
      "Every parcel you craft advances the holiday delivery mission.",
    ],
    missionHintId: "mission_toy_maker",
    activityHintId: "gift_delivery",
  },
  {
    id: "npc_elf_nieve",
    nameEs: "Elfa Nieve",
    nameEn: "Elf Nieve",
    roleEs: "Encargada del Mercado",
    roleEn: "Holiday Market Keeper",
    zoneId: "christmas_village",
    archetype: "elf",
    homePos: { x: -9, y: NORTH_POLE_BASE_Y + 0.5, z: 3 },
    patrolWaypoints: [
      { x: -9, y: NORTH_POLE_BASE_Y + 0.5, z: 3 },
      { x: -9, y: NORTH_POLE_BASE_Y + 0.5, z: 8 },
      { x: -6, y: NORTH_POLE_BASE_Y + 0.5, z: 5 },
    ],
    bodyColor: "#0ea5e9",
    accentColor: "#f8fafc",
    hatColor: "#e11d48",
    dialoguesEs: [
      "¡Cacao caliente y galletas recién horneadas! Revisa la Tienda de Caramelo.",
      "¿Has construido un muñeco de nieve hoy? ¡Inicia la actividad en la plaza!",
    ],
    dialoguesEn: [
      "Fresh hot cocoa and gingerbread! Check out the Candy Shop for new gear.",
      "Built a snowman today? Start the Snowman Builder activity right in the plaza!",
    ],
    activityHintId: "snowman_build",
  },
  {
    id: "npc_reindeer_rudolph",
    nameEs: "Reno Rodolfo",
    nameEn: "Rudolph the Reindeer",
    roleEs: "Guía de Trineos",
    roleEn: "Sleigh Guide",
    zoneId: "gift_warehouse",
    archetype: "reindeer",
    homePos: { x: 20, y: NORTH_POLE_BASE_Y + 0.5, z: -20 },
    patrolWaypoints: [
      { x: 18, y: NORTH_POLE_BASE_Y + 0.5, z: -20 },
      { x: 26, y: NORTH_POLE_BASE_Y + 0.5, z: -18 },
      { x: 22, y: NORTH_POLE_BASE_Y + 0.5, z: -26 },
    ],
    bodyColor: "#92400e",
    accentColor: "#ef4444",
    hatColor: "#78350f",
    dialoguesEs: [
      "¡Mi nariz brilla lista para despegar! ¿Te atreves a la Carrera de Trineos?",
      "Sigue los anillos dorados a través del valle nevado antes de que se acabe el tiempo.",
    ],
    dialoguesEn: [
      "My nose is glowing bright for takeoff! Ready for the Sleigh Race?",
      "Follow the glowing golden gates across the snowy valley before time runs out.",
    ],
    missionHintId: "mission_reindeer_helper",
    activityHintId: "sleigh_race",
  },
  {
    id: "npc_ice_guardian",
    nameEs: "Guardián de Hielo",
    nameEn: "Ice Guardian",
    roleEs: "Protector de las Cuevas",
    roleEn: "Cave Protector",
    zoneId: "ice_caves",
    archetype: "ice_guardian",
    homePos: { x: -40, y: NORTH_POLE_BASE_Y + 2.5, z: -26 },
    patrolWaypoints: [
      { x: -38, y: NORTH_POLE_BASE_Y + 2.5, z: -24 },
      { x: -43, y: NORTH_POLE_BASE_Y + 2.5, z: -28 },
    ],
    bodyColor: "#0284c7",
    accentColor: "#cffafe",
    hatColor: "#22d3ee",
    dialoguesEs: [
      "Pocos llegan a las Cuevas de Hielo. Detrás de las crestas se esconde el Taller Secreto.",
      "Los cristales azules vibran con la energía de la Cumbre del Norte.",
    ],
    dialoguesEn: [
      "Few reach the Ice Caves. Behind these ridges hides the Secret Workshop.",
      "The blue crystals hum with energy from the North Summit.",
    ],
    missionHintId: "mission_ice_cave_explorer",
  },
  {
    id: "npc_polar_mayor",
    nameEs: "Alcalde Polar",
    nameEn: "Polar Mayor",
    roleEs: "Líder del Pueblo Polar",
    roleEn: "Polar Town Leader",
    zoneId: "polar_town",
    archetype: "mayor",
    homePos: { x: 38, y: NORTH_POLE_BASE_Y + 0.5, z: 38 },
    patrolWaypoints: [
      { x: 35, y: NORTH_POLE_BASE_Y + 0.5, z: 38 },
      { x: 41, y: NORTH_POLE_BASE_Y + 0.5, z: 42 },
    ],
    bodyColor: "#334155",
    accentColor: "#38bdf8",
    hatColor: "#facc15",
    dialoguesEs: [
      "¡Saludos desde Pueblo Polar! Cruza el puente hacia el Lago Congelado para patinar.",
      "Guarda tus Monedas de Caramelo para las recompensas exclusivas del evento.",
    ],
    dialoguesEn: [
      "Greetings from Polar Town! Cross the bridge to the Frozen Lake to skate.",
      "Save your Candy Coins for limited-edition event collectibles.",
    ],
    activityHintId: "ice_skating",
  },
  {
    id: "npc_aurora_star",
    nameEs: "Estrella Boreal",
    nameEn: "Aurora Spirit",
    roleEs: "Guardiana de las Auroras",
    roleEn: "Keeper of the Lights",
    zoneId: "aurora_meadow",
    archetype: "aurora_spirit",
    homePos: { x: 0, y: NORTH_POLE_BASE_Y + 2.5, z: 42 },
    patrolWaypoints: [
      { x: -4, y: NORTH_POLE_BASE_Y + 2.5, z: 42 },
      { x: 4, y: NORTH_POLE_BASE_Y + 2.5, z: 42 },
    ],
    bodyColor: "#0d9488",
    accentColor: "#a7f3d0",
    hatColor: "#fde047",
    dialoguesEs: [
      "Mira al cielo: cuando enciendas el Árbol Gigante, las auroras brillarán el doble.",
      "¡Encuentra los regalos escondidos en las 12 zonas del Polo Norte!",
    ],
    dialoguesEn: [
      "Look up: when you light the Giant Tree, the auroras shine twice as bright.",
      "Search all 12 North Pole zones to claim every hidden gift!",
    ],
    missionHintId: "mission_secret_finder",
    activityHintId: "treasure_hunt",
  },
];

export type GiftRarity = "common" | "rare" | "epic" | "legendary";

export interface HiddenGiftNode {
  id: string;
  zoneId: PolarZoneId;
  rarity: GiftRarity;
  pos: { x: number; y: number; z: number };
  candyCoins: number;
  labelEs: string;
  labelEn: string;
}

export const HIDDEN_GIFTS_WORLD: readonly HiddenGiftNode[] = [
  { id: "gift_plaza_tree", zoneId: "christmas_village", rarity: "common", pos: { x: 3, y: NORTH_POLE_BASE_Y + 1, z: 2 }, candyCoins: 18, labelEs: "Regalo bajo el Árbol", labelEn: "Tree-Base Gift" },
  { id: "gift_workshop_roof", zoneId: "santas_workshop", rarity: "rare", pos: { x: 4, y: NORTH_POLE_BASE_Y + 1, z: -29 }, candyCoins: 30, labelEs: "Regalo del Taller", labelEn: "Workshop Parcel" },
  { id: "gift_warehouse_corner", zoneId: "gift_warehouse", rarity: "rare", pos: { x: 28, y: NORTH_POLE_BASE_Y + 1, z: -28 }, candyCoins: 32, labelEs: "Cofre del Almacén", labelEn: "Warehouse Crate" },
  { id: "gift_pine_hollow", zoneId: "pine_forest", rarity: "common", pos: { x: -37, y: NORTH_POLE_BASE_Y + 1, z: 8 }, candyCoins: 22, labelEs: "Regalo del Pino Viejo", labelEn: "Old Pine Gift" },
  { id: "gift_frozen_island", zoneId: "frozen_lake", rarity: "rare", pos: { x: 38, y: NORTH_POLE_BASE_Y + 1, z: 12 }, candyCoins: 34, labelEs: "Regalo de Hielo Azul", labelEn: "Blue-Ice Gift" },
  { id: "gift_mountain_ledge", zoneId: "frozen_mountains", rarity: "epic", pos: { x: -31, y: NORTH_POLE_BASE_Y + 6, z: -39 }, candyCoins: 48, labelEs: "Regalo de la Cornisa", labelEn: "Ridge Gift" },
  { id: "gift_ice_cave_altar", zoneId: "ice_caves", rarity: "epic", pos: { x: -44, y: NORTH_POLE_BASE_Y + 3, z: -27 }, candyCoins: 55, labelEs: "Reliquia de Cristal", labelEn: "Crystal Relic Gift" },
  { id: "gift_aurora_arch", zoneId: "aurora_meadow", rarity: "rare", pos: { x: 2, y: NORTH_POLE_BASE_Y + 3, z: 45 }, candyCoins: 38, labelEs: "Regalo Boreal", labelEn: "Aurora Gift" },
  { id: "gift_polar_igloo", zoneId: "polar_town", rarity: "common", pos: { x: 42, y: NORTH_POLE_BASE_Y + 1, z: 41 }, candyCoins: 24, labelEs: "Regalo del Iglú", labelEn: "Igloo Gift" },
  { id: "gift_north_summit", zoneId: "north_summit", rarity: "legendary", pos: { x: -4, y: NORTH_POLE_BASE_Y + 13, z: -56 }, candyCoins: 85, labelEs: "Estrella de la Cumbre", labelEn: "Summit Star Gift" },
  { id: "gift_secret_vault", zoneId: "secret_workshop", rarity: "legendary", pos: { x: -50, y: NORTH_POLE_BASE_Y + 2, z: -48 }, candyCoins: 95, labelEs: "Tesoro del Taller Secreto", labelEn: "Secret Vault Treasure" },
  { id: "gift_lost_sleigh", zoneId: "lost_gifts_zone", rarity: "epic", pos: { x: -35, y: NORTH_POLE_BASE_Y + 1, z: 37 }, candyCoins: 50, labelEs: "Saco Caído", labelEn: "Fallen Sleigh Sack" },
];

export interface WorkshopRecipeDef {
  id: string;
  nameEs: string;
  nameEn: string;
  descEs: string;
  icon: string;
  accentHex: string;
  candyCost: number;
  materialHintEs: string;
  outputBlockType: BlockType;
  outputCount: number;
  rewardCandyCoins: number;
  craftXpStat: number;
}

export const WORKSHOP_TOY_RECIPES: readonly WorkshopRecipeDef[] = [
  {
    id: "ws_red_gift",
    nameEs: "Envolver Regalo Rojo",
    nameEn: "Wrap Red Gift",
    descEs: "Caja festiva lista para entregar o abrir con recompensas.",
    icon: "fa-gift",
    accentHex: "#ef4444",
    candyCost: 12,
    materialHintEs: "12 Monedas de Caramelo (o materiales de taller)",
    outputBlockType: BlockType.XMAS_GIFT_BOX,
    outputCount: 1,
    rewardCandyCoins: 0,
    craftXpStat: 1,
  },
  {
    id: "ws_gold_gift",
    nameEs: "Envolver Regalo Dorado",
    nameEn: "Wrap Golden Gift",
    descEs: "Paquete de lujo con mayor probabilidad de premio épico o legendario.",
    icon: "fa-box-open",
    accentHex: "#f59e0b",
    candyCost: 35,
    materialHintEs: "35 Monedas de Caramelo",
    outputBlockType: BlockType.XMAS_GIFT_GOLD,
    outputCount: 1,
    rewardCandyCoins: 0,
    craftXpStat: 2,
  },
  {
    id: "ws_lights_pack",
    nameEs: "Guirnalda de Luces x4",
    nameEn: "String Lights x4",
    descEs: "Iluminación animada para cabañas, calles y el árbol.",
    icon: "fa-lightbulb",
    accentHex: "#facc15",
    candyCost: 10,
    materialHintEs: "10 Monedas de Caramelo",
    outputBlockType: BlockType.XMAS_LIGHTS,
    outputCount: 4,
    rewardCandyCoins: 0,
    craftXpStat: 1,
  },
  {
    id: "ws_lantern_pack",
    nameEs: "Faroles de Caramelo x4",
    nameEn: "Candy Lanterns x4",
    descEs: "Faroles brillantes de menta para marcar caminos nevados.",
    icon: "fa-fire-flame-curved",
    accentHex: "#fb7185",
    candyCost: 14,
    materialHintEs: "14 Monedas de Caramelo",
    outputBlockType: BlockType.XMAS_CANDY_LANTERN,
    outputCount: 4,
    rewardCandyCoins: 0,
    craftXpStat: 1,
  },
  {
    id: "ws_snowman_decor",
    nameEs: "Muñeco de Nieve Decorativo",
    nameEn: "Decor Snowman",
    descEs: "Colócalo en cualquier mundo compatible para alegrar tu base.",
    icon: "fa-snowman",
    accentHex: "#bae6fd",
    candyCost: 16,
    materialHintEs: "16 Monedas de Caramelo",
    outputBlockType: BlockType.XMAS_SNOWMAN_DECOR,
    outputCount: 1,
    rewardCandyCoins: 0,
    craftXpStat: 1,
  },
  {
    id: "ws_tree_decor",
    nameEs: "Árbol Navideño Decorado",
    nameEn: "Decorated Tree",
    descEs: "Árbol con esferas y luces listo para construir plazas.",
    icon: "fa-tree",
    accentHex: "#10b981",
    candyCost: 22,
    materialHintEs: "22 Monedas de Caramelo",
    outputBlockType: BlockType.XMAS_TREE_DECOR,
    outputCount: 1,
    rewardCandyCoins: 0,
    craftXpStat: 1,
  },
];

export type ChristmasActivityId =
  | "snowman_build"
  | "ice_skating"
  | "sleigh_race"
  | "gift_delivery"
  | "treasure_hunt"
  | "tree_lighting";

export interface ChristmasActivityDef {
  id: ChristmasActivityId;
  nameEs: string;
  nameEn: string;
  descEs: string;
  descEn: string;
  icon: string;
  accentHex: string;
  zoneId: PolarZoneId;
  timeLimitSec: number;
  rewardCandyCoins: number;
  checkpoints: Array<{ x: number; y: number; z: number; labelEs: string }>;
}

export const CHRISTMAS_ACTIVITIES: readonly ChristmasActivityDef[] = [
  {
    id: "snowman_build",
    nameEs: "Construir Muñeco de Nieve",
    nameEn: "Build a Snowman",
    descEs: "Coloca base, torso y cabeza de nieve junto a la plaza central.",
    descEn: "Stack snow base, torso and head near the central plaza.",
    icon: "fa-snowman",
    accentHex: "#bae6fd",
    zoneId: "christmas_village",
    timeLimitSec: 0,
    rewardCandyCoins: 35,
    checkpoints: [
      { x: -6, y: NORTH_POLE_BASE_Y + 1, z: 6, labelEs: "Base de Nieve" },
      { x: -6, y: NORTH_POLE_BASE_Y + 1, z: 6, labelEs: "Torso y Bufanda" },
      { x: -6, y: NORTH_POLE_BASE_Y + 1, z: 6, labelEs: "Cabeza y Sombrero" },
    ],
  },
  {
    id: "ice_skating",
    nameEs: "Patinaje sobre Hielo",
    nameEn: "Ice Skating Lap",
    descEs: "Cruza los 4 arcos luminosos sobre el Lago Congelado antes de que termine el tiempo.",
    descEn: "Glide through 4 glowing rink gates on the Frozen Lake before time expires.",
    icon: "fa-person-skating",
    accentHex: "#38bdf8",
    zoneId: "frozen_lake",
    timeLimitSec: 75,
    rewardCandyCoins: 50,
    checkpoints: [
      { x: 26, y: NORTH_POLE_BASE_Y + 1, z: 10, labelEs: "Arco Oeste" },
      { x: 34, y: NORTH_POLE_BASE_Y + 1, z: 2, labelEs: "Arco Norte" },
      { x: 42, y: NORTH_POLE_BASE_Y + 1, z: 10, labelEs: "Arco Este" },
      { x: 34, y: NORTH_POLE_BASE_Y + 1, z: 18, labelEs: "Meta Sur" },
    ],
  },
  {
    id: "sleigh_race",
    nameEs: "Carrera de Trineos",
    nameEn: "Sleigh Race",
    descEs: "Despega desde el Almacén de Regalos y atraviesa 5 puertas por el valle polar.",
    descEn: "Dash from the Gift Warehouse through 5 gates across the polar valley.",
    icon: "fa-sleigh",
    accentHex: "#f59e0b",
    zoneId: "gift_warehouse",
    timeLimitSec: 95,
    rewardCandyCoins: 65,
    checkpoints: [
      { x: 22, y: NORTH_POLE_BASE_Y + 1, z: -14, labelEs: "Salida" },
      { x: 10, y: NORTH_POLE_BASE_Y + 1, z: 8, labelEs: "Plaza Este" },
      { x: -12, y: NORTH_POLE_BASE_Y + 1, z: 16, labelEs: "Entrada Bosque" },
      { x: -24, y: NORTH_POLE_BASE_Y + 1, z: 32, labelEs: "Valle Regalos" },
      { x: 0, y: NORTH_POLE_BASE_Y + 2, z: 42, labelEs: "Meta Auroras" },
    ],
  },
  {
    id: "gift_delivery",
    nameEs: "Entrega Contrarreloj",
    nameEn: "Timed Gift Delivery",
    descEs: "Lleva regalos desde el Taller hasta el Mercado, el Lago y Pueblo Polar.",
    descEn: "Deliver parcels from Santa's Workshop to the Market, Lake and Polar Town.",
    icon: "fa-truck-fast",
    accentHex: "#ec4899",
    zoneId: "santas_workshop",
    timeLimitSec: 110,
    rewardCandyCoins: 70,
    checkpoints: [
      { x: 0, y: NORTH_POLE_BASE_Y + 1, z: -22, labelEs: "Recoger en Taller" },
      { x: -9, y: NORTH_POLE_BASE_Y + 1, z: 4, labelEs: "Mercado Navideño" },
      { x: 30, y: NORTH_POLE_BASE_Y + 1, z: 10, labelEs: "Orilla del Lago" },
      { x: 38, y: NORTH_POLE_BASE_Y + 1, z: 38, labelEs: "Pueblo Polar" },
    ],
  },
  {
    id: "treasure_hunt",
    nameEs: "Búsqueda del Tesoro",
    nameEn: "Snow Treasure Hunt",
    descEs: "Encuentra regalos escondidos en las 12 zonas del mundo polar.",
    descEn: "Discover hidden gifts scattered across all 12 North Pole zones.",
    icon: "fa-map-location-dot",
    accentHex: "#fb7185",
    zoneId: "lost_gifts_zone",
    timeLimitSec: 0,
    rewardCandyCoins: 55,
    checkpoints: [
      { x: -34, y: NORTH_POLE_BASE_Y + 1, z: 36, labelEs: "Valle de Regalos" },
    ],
  },
  {
    id: "tree_lighting",
    nameEs: "Encendido del Árbol Gigante",
    nameEn: "Giant Tree Lighting",
    descEs: "Reúnete en la Plaza Central y activa la ceremonia que ilumina el árbol y las auroras.",
    descEn: "Gather in the Central Plaza and trigger the ceremony lighting up the tree and auroras.",
    icon: "fa-star",
    accentHex: "#fde047",
    zoneId: "christmas_village",
    timeLimitSec: 0,
    rewardCandyCoins: 80,
    checkpoints: [
      { x: 0, y: NORTH_POLE_BASE_Y + 1, z: 0, labelEs: "Árbol Gigante" },
    ],
  },
];

// 10 NEW expansion missions (all 6 original CHRISTMAS_MISSIONS stay 100% intact!)
export const CHRISTMAS_EXPANSION_MISSIONS: readonly ChristmasMissionDef[] = [
  {
    id: "mission_hidden_gifts",
    titleEs: "Buscador de Regalos",
    titleEn: "Hidden Gift Seeker",
    descEs: "Encuentra 4 regalos escondidos por las zonas del Polo Norte.",
    descEn: "Find 4 hidden gifts across the North Pole zones.",
    icon: "fa-gifts",
    target: 4,
    statKey: "hiddenGiftsFound",
    rewardCandyCoins: 65,
    rewardItemId: "xmas_gift_frost_box",
  },
  {
    id: "mission_gift_delivery",
    titleEs: "Repartidor Expreso",
    titleEn: "Express Courier",
    descEs: "Completa 1 entrega de regalos contrarreloj por la aldea.",
    descEn: "Finish 1 timed gift delivery across the village.",
    icon: "fa-truck-fast",
    target: 1,
    statKey: "deliveriesCompleted",
    rewardCandyCoins: 75,
    rewardItemId: "xmas_acc_gift_sack",
  },
  {
    id: "mission_toy_maker",
    titleEs: "Aprendiz del Taller",
    titleEn: "Workshop Apprentice",
    descEs: "Fabrica 3 juguetes o paquetes en el Taller de Papá Noel.",
    descEn: "Craft 3 toys or wrapped parcels inside Santa's Workshop.",
    icon: "fa-hammer",
    target: 3,
    statKey: "workshopToysCrafted",
    rewardCandyCoins: 60,
    rewardItemId: "xmas_col_toy_train",
  },
  {
    id: "mission_tree_lighting",
    titleEs: "Guardia de la Estrella",
    titleEn: "Starlight Ceremony",
    descEs: "Activa el encendido del Árbol Gigante en la plaza central.",
    descEn: "Activate the Giant Tree Lighting ceremony in the plaza.",
    icon: "fa-tree",
    target: 1,
    statKey: "treeLitCount",
    rewardCandyCoins: 90,
    rewardItemId: "xmas_spec_north_star_halo",
  },
  {
    id: "mission_ice_cave_explorer",
    titleEs: "Explorador Glacial",
    titleEn: "Ice Cave Explorer",
    descEs: "Descubre las Cuevas de Hielo y conoce al Guardián de Hielo.",
    descEn: "Discover the Ice Caves and meet the Ice Guardian.",
    icon: "fa-gem",
    target: 1,
    statKey: "iceCavesVisited",
    rewardCandyCoins: 70,
    rewardItemId: "xmas_deco_frost_ice_pillar",
  },
  {
    id: "mission_reindeer_helper",
    titleEs: "Copiloto de Rodolfo",
    titleEn: "Rudolph's Copilot",
    descEs: "Completa 1 Carrera de Trineos en el valle nevado.",
    descEn: "Finish 1 Sleigh Race across the snowy valley.",
    icon: "fa-sleigh",
    target: 1,
    statKey: "sleighRacesCompleted",
    rewardCandyCoins: 80,
    rewardItemId: "xmas_pet_reindeer",
  },
  {
    id: "mission_skating_champion",
    titleEs: "Campeón de Patinaje",
    titleEn: "Skating Champion",
    descEs: "Completa 1 vuelta cronometrada en el Lago Congelado.",
    descEn: "Finish 1 timed lap on the Frozen Lake.",
    icon: "fa-person-skating",
    target: 1,
    statKey: "skatingLapsCompleted",
    rewardCandyCoins: 65,
    rewardItemId: "xmas_tool_ice_skates_festive",
  },
  {
    id: "mission_snowman_artist",
    titleEs: "Escultor de Nieve",
    titleEn: "Snowman Sculptor",
    descEs: "Construye 1 muñeco de nieve en la plaza.",
    descEn: "Build 1 snowman in the central plaza.",
    icon: "fa-snowman",
    target: 1,
    statKey: "snowmenBuilt",
    rewardCandyCoins: 45,
    rewardItemId: "xmas_deco_snowman",
  },
  {
    id: "mission_npc_friend",
    titleEs: "Amigo del Polo",
    titleEn: "North Pole Friend",
    descEs: "Habla con 4 personajes navideños distintos.",
    descEn: "Speak with 4 different Christmas NPCs.",
    icon: "fa-comments",
    target: 4,
    statKey: "npcsTalkedCount",
    rewardCandyCoins: 55,
    rewardItemId: "xmas_cloth_scarf",
  },
  {
    id: "mission_secret_finder",
    titleEs: "Maestro de Secretos",
    titleEn: "Secret Zone Master",
    descEs: "Descubre el Taller Secreto o visita 6 zonas polares.",
    descEn: "Discover the Secret Workshop or visit 6 polar zones.",
    icon: "fa-user-secret",
    target: 6,
    statKey: "polarZonesVisited",
    rewardCandyCoins: 110,
    rewardItemId: "xmas_spec_aurora_cape",
  },
];

export const ALL_CHRISTMAS_MISSIONS: readonly ChristmasMissionDef[] = [
  ...CHRISTMAS_MISSIONS,
  ...CHRISTMAS_EXPANSION_MISSIONS,
];

export interface ChristmasExpansionState {
  discoveredZones: string[];
  collectedHiddenGiftIds: string[];
  talkedNpcIds: string[];
  treeLit: boolean;
  snowmenBuilt: number;
  workshopToysCrafted: number;
  deliveriesCompleted: number;
  sleighRacesCompleted: number;
  skatingLapsCompleted: number;
  claimedRewardIds: string[];
  snowIntensityPref: "auto" | "light" | "medium" | "heavy";
}

export interface ActiveChristmasActivity {
  activityId: ChristmasActivityId;
  checkpointIndex: number;
  totalCheckpoints: number;
  startedAtMs: number;
  timeLimitSec: number;
}

export const CHRISTMAS_EXPANSION_STORAGE_KEY = "infdev_christmas_expansion_v1";

export function createInitialChristmasExpansionState(): ChristmasExpansionState {
  return {
    discoveredZones: [],
    collectedHiddenGiftIds: [],
    talkedNpcIds: [],
    treeLit: false,
    snowmenBuilt: 0,
    workshopToysCrafted: 0,
    deliveriesCompleted: 0,
    sleighRacesCompleted: 0,
    skatingLapsCompleted: 0,
    claimedRewardIds: [],
    snowIntensityPref: "auto",
  };
}

export function loadChristmasExpansionState(): ChristmasExpansionState {
  try {
    if (typeof localStorage === "undefined") return createInitialChristmasExpansionState();
    const raw = localStorage.getItem(CHRISTMAS_EXPANSION_STORAGE_KEY);
    if (!raw) return createInitialChristmasExpansionState();
    const parsed = JSON.parse(raw);
    const base = createInitialChristmasExpansionState();
    return {
      discoveredZones: Array.isArray(parsed?.discoveredZones) ? parsed.discoveredZones.filter((x: unknown) => typeof x === "string") : [],
      collectedHiddenGiftIds: Array.isArray(parsed?.collectedHiddenGiftIds) ? parsed.collectedHiddenGiftIds.filter((x: unknown) => typeof x === "string") : [],
      talkedNpcIds: Array.isArray(parsed?.talkedNpcIds) ? parsed.talkedNpcIds.filter((x: unknown) => typeof x === "string") : [],
      treeLit: Boolean(parsed?.treeLit),
      snowmenBuilt: Math.max(0, Number(parsed?.snowmenBuilt) || 0),
      workshopToysCrafted: Math.max(0, Number(parsed?.workshopToysCrafted) || 0),
      deliveriesCompleted: Math.max(0, Number(parsed?.deliveriesCompleted) || 0),
      sleighRacesCompleted: Math.max(0, Number(parsed?.sleighRacesCompleted) || 0),
      skatingLapsCompleted: Math.max(0, Number(parsed?.skatingLapsCompleted) || 0),
      claimedRewardIds: Array.isArray(parsed?.claimedRewardIds) ? parsed.claimedRewardIds.filter((x: unknown) => typeof x === "string") : [],
      snowIntensityPref:
        parsed?.snowIntensityPref === "light" ||
        parsed?.snowIntensityPref === "medium" ||
        parsed?.snowIntensityPref === "heavy"
          ? parsed.snowIntensityPref
          : "auto",
    };
  } catch {
    return createInitialChristmasExpansionState();
  }
}

export function saveChristmasExpansionState(state: ChristmasExpansionState): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(CHRISTMAS_EXPANSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors safely
  }
}

export function getZoneAtPosition(x: number, z: number): PolarZoneDef | null {
  let best: PolarZoneDef | null = null;
  let bestDist = Infinity;
  for (const zone of POLAR_ZONES) {
    const d = Math.hypot(x - zone.center.x, z - zone.center.z);
    if (d <= zone.radius && d < bestDist) {
      best = zone;
      bestDist = d;
    }
  }
  return best;
}

export function rollTieredGiftReward(
  rarity: GiftRarity,
  ownedIds: string[],
  seedFloat = Math.random()
): { rarity: GiftRarity; candyCoins: number; bonusItemId: string | null } {
  const s = Math.max(0, Math.min(0.99999, Number.isFinite(seedFloat) ? seedFloat : Math.random()));
  const baseCoinsByRarity: Record<GiftRarity, [number, number]> = {
    common: [12, 24],
    rare: [24, 42],
    epic: [42, 72],
    legendary: [75, 130],
  };
  const dropChance: Record<GiftRarity, number> = {
    common: 0.25,
    rare: 0.55,
    epic: 0.78,
    legendary: 0.96,
  };
  const [minC, maxC] = baseCoinsByRarity[rarity];
  const candyCoins = minC + Math.floor(s * (maxC - minC));
  const unownedPool = CHRISTMAS_ITEMS_CATALOG.filter(
    (item) =>
      !ownedIds.includes(item.id) &&
      (item.obtainMethod === "gift_drop" || item.obtainMethod === "candy_shop" || item.obtainMethod === "exploration")
  );
  if (unownedPool.length > 0 && s <= dropChance[rarity]) {
    const pick = unownedPool[Math.floor((s * 997) % unownedPool.length)];
    return { rarity, candyCoins, bonusItemId: pick.id };
  }
  return { rarity, candyCoins: candyCoins + (rarity === "legendary" ? 40 : 12), bonusItemId: null };
}

export function getExpansionMissionStatValue(
  statKey: string,
  baseStats: Record<string, number>,
  expansion: ChristmasExpansionState
): number {
  switch (statKey) {
    case "hiddenGiftsFound":
      return expansion.collectedHiddenGiftIds.length;
    case "deliveriesCompleted":
      return expansion.deliveriesCompleted;
    case "workshopToysCrafted":
      return expansion.workshopToysCrafted;
    case "treeLitCount":
      return expansion.treeLit ? 1 : 0;
    case "iceCavesVisited":
      return expansion.discoveredZones.includes("ice_caves") ? 1 : 0;
    case "sleighRacesCompleted":
      return expansion.sleighRacesCompleted;
    case "skatingLapsCompleted":
      return expansion.skatingLapsCompleted;
    case "snowmenBuilt":
      return expansion.snowmenBuilt;
    case "npcsTalkedCount":
      return expansion.talkedNpcIds.length;
    case "polarZonesVisited":
      return expansion.discoveredZones.length;
    default:
      return baseStats[statKey] || 0;
  }
}

/**
 * Generates real walkable voxel structures for the dedicated North Pole Christmas World template.
 * Placed cleanly above a flat Y=baseY snow canvas so interiors, bridges, skating rink, and caves are immediately playable.
 */
export function generateNorthPoleWorldLayout(baseY = NORTH_POLE_BASE_Y): {
  edits: Record<string, number>;
  chestInventories: Record<string, Record<number, number>>;
  waypoints: WorldWaypoint[];
  spawnPos: { x: number; y: number; z: number };
} {
  const edits: Record<string, number> = {};
  const chestInventories: Record<string, Record<number, number>> = {};
  const setB = (x: number, y: number, z: number, b: BlockType) => {
    edits[`${Math.round(x)},${Math.round(y)},${Math.round(z)}`] = b;
  };
  const fillBox = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    b: BlockType
  ) => {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          setB(x, y, z, b);
        }
      }
    }
  };

  // 1. Central Plaza floor (snow brick ring + stone paths)
  for (let x = -12; x <= 12; x++) {
    for (let z = -12; z <= 12; z++) {
      const d = Math.hypot(x, z);
      if (d <= 11.5) {
        setB(x, baseY - 1, z, d <= 3.5 ? BlockType.SNOW_BRICK : (Math.abs(x) <= 1 || Math.abs(z) <= 1 ? BlockType.COBBLESTONE : BlockType.SNOW));
        setB(x, baseY, z, BlockType.AIR);
      }
    }
  }
  // Cardinal paths to Workshop, Lake, Forest, Aurora Meadow
  for (let z = -22; z <= 40; z++) {
    for (let dx = -1; dx <= 1; dx++) {
      setB(dx, baseY - 1, z, Math.abs(dx) === 0 ? BlockType.SNOW_BRICK : BlockType.COBBLESTONE);
    }
  }
  for (let x = -30; x <= 30; x++) {
    setB(x, baseY - 1, 6, BlockType.SNOW_BRICK);
    setB(x, baseY - 1, 5, BlockType.COBBLESTONE);
  }

  // 2. Giant Central Decorated Christmas Tree at (0, baseY, 0)
  for (let y = baseY; y <= baseY + 12; y++) setB(0, y, 0, BlockType.PINE_LOG);
  const treeTiers = [
    { y: baseY + 2, r: 4 },
    { y: baseY + 3, r: 4 },
    { y: baseY + 4, r: 3 },
    { y: baseY + 5, r: 3 },
    { y: baseY + 6, r: 2 },
    { y: baseY + 7, r: 2 },
    { y: baseY + 8, r: 2 },
    { y: baseY + 9, r: 1 },
    { y: baseY + 10, r: 1 },
    { y: baseY + 11, r: 1 },
  ];
  for (const tier of treeTiers) {
    for (let dx = -tier.r; dx <= tier.r; dx++) {
      for (let dz = -tier.r; dz <= tier.r; dz++) {
        if (Math.abs(dx) + Math.abs(dz) > tier.r + 1) continue;
        if (dx === 0 && dz === 0) continue;
        const isEdge = Math.abs(dx) === tier.r || Math.abs(dz) === tier.r;
        const lightRoll = (Math.abs(dx * 7 + dz * 13 + tier.y * 5) % 9) === 0;
        setB(dx, tier.y, dz, isEdge && lightRoll ? BlockType.XMAS_LIGHTS : BlockType.PINE_LEAVES);
      }
    }
  }
  setB(0, baseY + 12, 0, BlockType.XMAS_STAR_TOPPER);
  setB(2, baseY, 2, BlockType.XMAS_GIFT_BOX);
  setB(-2, baseY, 2, BlockType.XMAS_GIFT_GOLD);
  setB(2, baseY, -2, BlockType.XMAS_GIFT_BOX);
  setB(-2, baseY, -2, BlockType.XMAS_CANDY_LANTERN);

  // Candy Lanterns around plaza
  const lampCoords: Array<[number, number]> = [
    [-8, -8], [8, -8], [-8, 8], [8, 8],
    [-2, -16], [2, -16], [-2, 16], [2, 16],
  ];
  for (const [lx, lz] of lampCoords) {
    setB(lx, baseY, lz, BlockType.PINE_LOG);
    setB(lx, baseY + 1, lz, BlockType.PINE_LOG);
    setB(lx, baseY + 2, lz, BlockType.XMAS_CANDY_LANTERN);
  }

  // 3. Helper for accessible cozy cabin interiors
  const buildAccessibleCabin = (cx: number, cz: number, w: number, d: number, doorSouth = true, withChestKey?: string) => {
    const x0 = cx - Math.floor(w / 2);
    const x1 = x0 + w - 1;
    const z0 = cz - Math.floor(d / 2);
    const z1 = z0 + d - 1;
    fillBox(x0, x1, baseY - 1, baseY - 1, z0, z1, BlockType.WOOD);
    // Walls
    for (let y = baseY; y <= baseY + 3; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const isEdgeX = x === x0 || x === x1;
          const isEdgeZ = z === z0 || z === z1;
          if (!isEdgeX && !isEdgeZ) {
            setB(x, y, z, BlockType.AIR);
            continue;
          }
          const isCorner = isEdgeX && isEdgeZ;
          const isWindow = y === baseY + 1 && !isCorner && ((x === cx) || (z === cz));
          setB(x, y, z, isCorner ? BlockType.PINE_LOG : isWindow ? BlockType.GLASS : BlockType.SNOW_BRICK);
        }
      }
    }
    // Roof with snow cap
    fillBox(x0 - 1, x1 + 1, baseY + 4, baseY + 4, z0 - 1, z1 + 1, BlockType.PINE_LOG);
    fillBox(x0, x1, baseY + 5, baseY + 5, z0, z1, BlockType.SNOW);
    // Accessible Doorway
    const doorZ = doorSouth ? z1 : z0;
    setB(cx, baseY, doorZ, BlockType.DOOR);
    setB(cx, baseY + 1, doorZ, BlockType.AIR);
    // Interior lighting & props
    setB(x0 + 1, baseY, z0 + 1, BlockType.CRAFTING_TABLE);
    setB(x1 - 1, baseY, z0 + 1, BlockType.FURNACE);
    setB(cx, baseY + 3, cz, BlockType.XMAS_LIGHTS);
    if (withChestKey) {
      setB(x0 + 1, baseY, z1 - 1, BlockType.CHEST);
      chestInventories[withChestKey] = {
        [BlockType.HOT_COCOA]: 3,
        [BlockType.GINGERBREAD_COOKIE]: 4,
        [BlockType.XMAS_LIGHTS]: 6,
        [BlockType.XMAS_GIFT_BOX]: 1,
      };
    }
  };

  // Village cabins & market stall
  buildAccessibleCabin(-11, -7, 7, 6, true, `overworld:${-13},${baseY},${-6}`);
  buildAccessibleCabin(11, -7, 7, 6, true, `overworld:${9},${baseY},${-6}`);
  // Market Stalls near (-9, 4)
  fillBox(-12, -7, baseY, baseY, 2, 2, BlockType.WOOD);
  fillBox(-12, -7, baseY + 3, baseY + 3, 2, 5, BlockType.RED_WOOL);
  setB(-12, baseY + 1, 2, BlockType.PINE_LOG);
  setB(-7, baseY + 1, 2, BlockType.PINE_LOG);
  setB(-12, baseY + 2, 2, BlockType.PINE_LOG);
  setB(-7, baseY + 2, 2, BlockType.PINE_LOG);
  setB(-10, baseY + 1, 2, BlockType.HOT_COCOA);
  setB(-9, baseY + 1, 2, BlockType.GINGERBREAD_COOKIE);

  // 4. Santa's Workshop (center 0, z=-26) — spacious accessible hall!
  buildAccessibleCabin(0, -26, 13, 9, true, `overworld:${-5},${baseY},${-23}`);
  setB(-4, baseY, -28, BlockType.CRAFTING_TABLE);
  setB(-2, baseY, -28, BlockType.CRAFTING_TABLE);
  setB(2, baseY, -28, BlockType.CARTOGRAPHY_TABLE);
  setB(4, baseY, -28, BlockType.FURNACE);
  setB(-3, baseY, -26, BlockType.XMAS_GIFT_BOX);
  setB(3, baseY, -26, BlockType.XMAS_GIFT_GOLD);
  setB(0, baseY, -29, BlockType.XMAS_NUTCRACKER);

  // 5. Gift Warehouse (24, -24)
  buildAccessibleCabin(24, -24, 9, 8, true, `overworld:${21},${baseY},${-21}`);
  fillBox(22, 26, baseY, baseY, -26, -26, BlockType.XMAS_GIFT_BOX);
  setB(24, baseY + 1, -26, BlockType.XMAS_GIFT_GOLD);

  // 6. Frozen Lake skating rink (34, 10) + wooden bridge
  for (let x = 23; x <= 45; x++) {
    for (let z = -1; z <= 21; z++) {
      const rx = (x - 34) / 11;
      const rz = (z - 10) / 10;
      const d = rx * rx + rz * rz;
      if (d <= 1.0) {
        setB(x, baseY - 1, z, d <= 0.72 ? BlockType.BLUE_ICE : BlockType.PACKED_ICE);
        setB(x, baseY, z, BlockType.AIR);
      }
    }
  }
  // Wooden bridge leading from village road to lake west edge
  for (let x = 18; x <= 25; x++) {
    setB(x, baseY - 1, 9, BlockType.WOOD);
    setB(x, baseY - 1, 10, BlockType.WOOD);
    setB(x, baseY - 1, 11, BlockType.WOOD);
    setB(x, baseY, 8, BlockType.PINE_LOG);
    setB(x, baseY, 12, BlockType.PINE_LOG);
  }
  setB(25, baseY + 1, 8, BlockType.ICE_LANTERN);
  setB(25, baseY + 1, 12, BlockType.ICE_LANTERN);

  // 7. Ice Caves crystal arch (-42, -26)
  for (let a = 0; a <= 10; a++) {
    const theta = (a / 10) * Math.PI;
    const ax = Math.round(-42 + Math.cos(theta) * 5);
    const ay = Math.round(baseY + Math.sin(theta) * 5);
    fillBox(ax - 1, ax + 1, ay, ay + 1, -28, -24, BlockType.BLUE_ICE);
  }
  setB(-42, baseY + 2, -26, BlockType.FROST_CRYSTAL_CLUSTER);
  setB(-44, baseY + 2, -27, BlockType.ICE_LANTERN);

  // 8. Polar Town Igloos (38, 40)
  const buildIgloo = (ix: number, iz: number) => {
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dy = 0; dy <= 3; dy++) {
          const dist = Math.hypot(dx, dz, dy * 1.15);
          if (dist >= 2.2 && dist <= 3.3) {
            setB(ix + dx, baseY + dy, iz + dz, BlockType.SNOW_BRICK);
          } else if (dist < 2.2) {
            setB(ix + dx, baseY + dy, iz + dz, BlockType.AIR);
          }
        }
      }
    }
    setB(ix, baseY, iz + 3, BlockType.AIR);
    setB(ix, baseY + 1, iz + 3, BlockType.AIR);
    setB(ix, baseY + 2, iz, BlockType.ICE_LANTERN);
  };
  buildIgloo(35, 38);
  buildIgloo(43, 42);

  // 9. North Summit Beacon (-4, baseY+12, -56)
  for (let y = baseY; y <= baseY + 11; y++) {
    const r = Math.max(2, Math.floor((baseY + 12 - y) / 2) + 1);
    fillBox(-4 - r, -4 + r, y, y, -56 - r, -56 + r, y >= baseY + 9 ? BlockType.BLUE_ICE : BlockType.SNOW);
  }
  setB(-4, baseY + 12, -56, BlockType.XMAS_STAR_TOPPER);
  setB(-6, baseY + 12, -56, BlockType.ICE_LANTERN);
  setB(-2, baseY + 12, -56, BlockType.ICE_LANTERN);

  // 10. Secret Workshop (-50, baseY, -48)
  buildAccessibleCabin(-50, -48, 7, 7, true, `overworld:${-52},${baseY},${-46}`);
  setB(-50, baseY, -49, BlockType.XMAS_GIFT_GOLD);
  setB(-48, baseY, -49, BlockType.FROST_CRYSTAL_CLUSTER);

  // 11. Snowy Pine Forest accent trees around (-34, 4)
  const pineSpots: Array<[number, number]> = [
    [-26, -2], [-30, 8], [-36, -3], [-39, 9], [-28, 13], [-33, 16],
  ];
  for (const [px, pz] of pineSpots) {
    for (let y = baseY; y <= baseY + 5; y++) setB(px, y, pz, BlockType.PINE_LOG);
    fillBox(px - 2, px + 2, baseY + 2, baseY + 3, pz - 2, pz + 2, BlockType.PINE_LEAVES);
    fillBox(px - 1, px + 1, baseY + 4, baseY + 5, pz - 1, pz + 1, BlockType.PINE_LEAVES);
    setB(px, baseY + 6, pz, BlockType.SNOW_LAYER);
  }

  // 12. Aurora Meadow amphitheater ring (0, baseY, 42)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const lx = Math.round(Math.cos(a) * 9);
    const lz = Math.round(42 + Math.sin(a) * 9);
    setB(lx, baseY, lz, BlockType.SNOW_BRICK);
    setB(lx, baseY + 1, lz, BlockType.ICE_LANTERN);
  }

  const now = Date.now();
  const waypoints: WorldWaypoint[] = POLAR_ZONES.filter((z) => !z.isSecret).map((zone) => ({
    id: `wp_xmas_${zone.id}`,
    name: zone.nameEs,
    x: zone.center.x,
    y: zone.center.y + 1,
    z: zone.center.z,
    dimension: "overworld",
    color: zone.accentHex,
    createdAt: now,
  }));

  return {
    edits,
    chestInventories,
    waypoints,
    spawnPos: { x: 0, y: baseY + 1.2, z: 9 },
  };
}
