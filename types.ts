
export enum BlockType {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  WOOD = 4,
  LEAVES = 5,
  BEDROCK = 6,
  WATER = 7,
  SAND = 8,
  LOG = 9,
  MUSHROOM_RED = 10,
  MUSHROOM_BROWN = 11,
  TERRACOTTA_WHITE = 12,
  TERRACOTTA_ORANGE = 13,
  TERRACOTTA_RED = 14,
  TERRACOTTA_YELLOW = 15,
  TERRACOTTA_BROWN = 16,
  TERRACOTTA_LIGHT_GRAY = 17,
  CACTUS = 18,
  FLOWER_RED = 19,
  FLOWER_YELLOW = 20,
  LAVA = 21,
  OBSIDIAN = 22,
  BUCKET_EMPTY = 23,
  BUCKET_WATER = 24,
  BUCKET_LAVA = 25,
  BED = 26,
  TORCH = 27,
  DOOR = 28,
  CRAFTING_TABLE = 29,
  COAL_ORE = 30,
  IRON_ORE = 31,
  GOLD_ORE = 32,
  REDSTONE_ORE = 33,
  DIAMOND_ORE = 34,
  COPPER_ORE = 35,
  COPPER_BLOCK = 36,
  OXIDIZED_COPPER = 37,
  SWORD = 38,
  PICKAXE = 39,
  AXE = 40,
  SHOVEL = 41,
  SULFUR = 42,
  JUKEBOX = 43,
  MUSIC_DISC_CAT = 44,
  MUSIC_DISC_CHIRP = 45,
  MUSIC_DISC_BLOCKS = 46,
  MUSIC_DISC_MELLOHI = 47,
  SNOW = 48,
  AUTUMN_GRASS = 49,
  AUTUMN_LEAVES = 50,
  GREY_LOG = 51,
  GREY_WOOD = 52,
  AUTUMN_FLOWER = 53,
  NETHERRACK = 54,
  SOUL_SAND = 55,
  GLOWSTONE = 56,
  NETHER_QUARTZ_ORE = 57,
  NETHER_BRICKS = 58,
  CRIMSON_NYLIUM = 59,
  WARPED_NYLIUM = 60,
  PORTAL = 61,
  MOSS = 62,
  VINES = 63,
  CUSHION = 64,
  WOOL = 65,
  WOOL_STAIRS = 66,
  CONCRETE = 67,
  CONCRETE_STAIRS = 68,
  GRAVEL = 69,
  FIRE = 70,
  FLINT_AND_STEEL = 71,
  MAP = 72,
  LOCATOR_MAP = 73,
  REDSTONE = 74,
  SUGAR_CANE = 75,
  PAPER = 76,
  SUGAR = 77,
  CARTOGRAPHY_TABLE = 78,
  FURNACE = 79,
  BAMBOO = 80,
  CHEST = 81,
  FROG_EGGS = 82,
  CHICKEN_EGG = 83,
  CHERRY_LOG = 84,
  CHERRY_LEAVES = 85,
  CHERRY_WOOD = 86,
  DARK_LOG = 87,
  DARK_LEAVES = 88,
  DARK_GRASS = 89,
  WOOD_SWORD = 90,
  WOOD_PICKAXE = 91,
  WOOD_SHOVEL = 92,
  STONE_SWORD = 93,
  STONE_AXE = 94,
  IRON_PICKAXE = 95,
  IRON_AXE = 96,
  IRON_SHOVEL = 97,
  GOLD_SWORD = 98,
  GOLD_PICKAXE = 99,
  GOLD_AXE = 100,
  GOLD_SHOVEL = 101,
  DIAMOND_SWORD = 102,
  DIAMOND_PICKAXE = 103,
  DIAMOND_AXE = 104,
  DIAMOND_SHOVEL = 105,
  END_PORTAL_FRAME = 106,
  END_PORTAL_FRAME_LIT = 107,
  END_PORTAL = 108,
  ENDER_PEARL = 109,
  ENDER_EYE = 110,
  END_STONE = 111,
  CHISELED_SANDSTONE = 112,
  SPAWN_EGG_PIG = 113,
  SPAWN_EGG_SHEEP = 114,
  SPAWN_EGG_CHICKEN = 115,
  SPAWN_EGG_FROG = 116,
  SPAWN_EGG_CAT = 117,
  SPAWN_EGG_WOLF = 118,
  SPAWN_EGG_VILLAGER = 119,
  SPAWN_EGG_IRON_GOLEM = 120,
  SPAWN_EGG_ZOMBIE = 121,
  SPAWN_EGG_CREEPER = 122,
  SPAWN_EGG_SKELETON = 123,
  SPAWN_EGG_SNOW_SKELETON = 124,
  SPAWN_EGG_SWAMP_SKELETON = 125,
  SPAWN_EGG_ENDERMAN = 126,
  SPAWN_EGG_HOGLIN = 127,
  SPAWN_EGG_ZOMBIFIED_PIGLIN = 128,
  SANDSTONE = 132,
  COBBLESTONE = 133,
  BOOKSHELF = 134,
  GLASS = 135,
  TERRACOTTA_BLUE = 136,
  COAL = 137,
  CHARCOAL = 138,
  STICK = 139,
  RAW_IRON = 140,
  IRON_INGOT = 141,
  RAW_GOLD = 142,
  GOLD_INGOT = 143,
  RAW_COPPER = 144,
  COPPER_INGOT = 145,
  APPLE = 146,
  WHEAT = 147,
  BREAD = 148,
  RAW_PORK = 149,
  COOKED_PORK = 150,
  RAW_MUTTON = 151,
  COOKED_MUTTON = 152,
  RAW_CHICKEN = 153,
  COOKED_CHICKEN = 154,
  ROTTEN_FLESH = 155,
  BED_HEAD = 156,
  SNOW_LAYER = 157,
  ICE = 158,
  PACKED_ICE = 159,
  BLUE_ICE = 160,
  PINE_LOG = 161,
  PINE_LEAVES = 162,
  ICE_LANTERN = 163,
  FROST_SHARD = 164,
  ICE_SKATES = 165,
  SPAWN_EGG_FROZEN_ZOMBIE = 166,
  BOOK_SILK_TOUCH = 167,
  BOOK_EFFICIENCY_1 = 168,
  BOOK_EFFICIENCY_3 = 169,
  BOOK_FORTUNE_1 = 170,
  BOOK_FORTUNE_2 = 171,
  FROST_HELMET = 172,
  FROST_CHESTPLATE = 173,
  FROST_LEGGINGS = 174,
  FROST_BOOTS = 175,
  CANDY_HELMET = 176,
  CANDY_CHESTPLATE = 177,
  CANDY_LEGGINGS = 178,
  CANDY_BOOTS = 179,
  CANDY_CANE_SWORD = 180,
  FROST_PICKAXE = 181,
  EVERGREEN_AXE = 182,
  SNOW_SHOVEL = 183,
  GINGERBREAD_COOKIE = 184,
  HOT_COCOA = 185,
  XMAS_TREE_DECOR = 186,
  XMAS_WREATH = 187,
  XMAS_LIGHTS = 188,
  XMAS_STOCKING = 189,
  XMAS_SNOWMAN_DECOR = 190,
  XMAS_SNOW_GLOBE = 191,
  XMAS_NUTCRACKER = 192,
  XMAS_GARLAND = 193,
  XMAS_CANDY_LANTERN = 194,
  XMAS_STAR_TOPPER = 195,
  XMAS_GIFT_BOX = 196,
  XMAS_BELL_ORNAMENT = 197,
  CANDY_COIN_TOKEN = 198,
  FROST_CRYSTAL_CLUSTER = 199,
  XMAS_GIFT_GOLD = 200,
  FROST_CRYSTAL = 201,
  CANDY_CANE = 202,
  RED_WOOL = 203,
  YELLOW_WOOL = 204,
  FROST_ICE = 205,
  SNOW_BRICK = 206,
  BUCKET_MILK = 207,
  LEATHER = 208,
  EMERALD = 209,
  EMERALD_ORE = 210
}

export enum EntityType {
  PIG = 'PIG',
  SHEEP = 'SHEEP',
  ZOMBIE = 'ZOMBIE',
  FROZEN_ZOMBIE = 'FROZEN_ZOMBIE',
  CREEPER = 'CREEPER',
  SKELETON = 'SKELETON',
  ARROW = 'ARROW',
  VILLAGER = 'VILLAGER',
  HOGLIN = 'HOGLIN',
  CAT = 'CAT',
  IRON_GOLEM = 'IRON_GOLEM',
  ZOMBIFIED_PIGLIN = 'ZOMBIFIED_PIGLIN',
  ENDERMAN = 'ENDERMAN',
  SNOW_SKELETON = 'SNOW_SKELETON',
  SWAMP_SKELETON = 'SWAMP_SKELETON',
  WOLF = 'WOLF',
  FROG = 'FROG',
  CHICKEN = 'CHICKEN'
}

export type VillagerProfession = 'farmer' | 'blacksmith' | 'librarian' | 'cleric' | 'villager';

export type VillagerRoutineState =
  | 'working'
  | 'socializing'
  | 'returning_home'
  | 'sleeping'
  | 'wandering_village'
  | 'fleeing';

export interface VillagerTradeOffer {
  id: string;
  minLevel: number;
  costItem: BlockType;
  costCount: number;
  rewardItem: BlockType;
  rewardCount: number;
  maxUses: number;
  uses: number;
  xpReward: number;
}

export interface VillagerPersistedState {
  id: string;
  pos: Vector3D;
  rot: number;
  profession: VillagerProfession;
  routine: VillagerRoutineState;
  villageCenter: Vector3D;
  homePos: Vector3D;
  workPos: Vector3D;
  plazaPos: Vector3D;
  doorPos?: Vector3D;
  bedPos?: Vector3D;
  bedKey?: string;
  tradeLevel?: number;
  tradeXp?: number;
  tradeOffers?: VillagerTradeOffer[];
  updatedAt: number;
}

export interface EntityData {
  id: string;
  type: EntityType;
  pos: Vector3D;
  rot: number;
  profession?: VillagerProfession;
  routine?: VillagerRoutineState;
  villageCenter?: Vector3D;
  homePos?: Vector3D;
  workPos?: Vector3D;
  plazaPos?: Vector3D;
  doorPos?: Vector3D;
  bedPos?: Vector3D;
  bedKey?: string;
  tradeLevel?: number;
  tradeXp?: number;
  tradeOffers?: VillagerTradeOffer[];
}

export enum ToolType {
  HAND = 'HAND',
  PICKAXE = 'PICKAXE',
  AXE = 'AXE'
}

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface GameState {
  currentBlock: BlockType;
  currentTool: ToolType;
  isInventoryOpen: boolean;
  inventory: BlockType[];
  pos: Vector3D;
  chunks: Record<string, Uint8Array>;
}

export interface NoiseConfig {
  simplex3DEnabled: boolean;
  simplex3DThreshold: number;
  simplex3DScaleX: number;
  simplex3DScaleY: number;
  simplex3DScaleZ: number;

  ridgedEnabled: boolean;
  ridgedFreq: number;
  ridgedAmp: number;
  ridgedWeight: number;

  fbmEnabled: boolean;
  fbmOctaves: number;
  fbmFreq: number;
  fbmAmp: number;
  fbmLacunarity: number;
  fbmGain: number;

  tempEnabled: boolean;
  tempFreq: number;
}

export type OfficialGameMode =
  | 'survival'
  | 'creative'
  | 'hardcore'
  | 'adventure'
  | 'spectator'
  | 'minigames'
  | 'custom';

export type ChunkPresetId =
  | 'very_low'
  | 'low'
  | 'balanced'
  | 'high'
  | 'very_high'
  | 'custom';

export type TextureProfileId =
  | 'simplified'
  | 'normal'
  | 'vibrant_visual'
  | 'vibrant_mid';

export type GraphicsProfileId = 'auto' | 'low' | 'medium' | 'high' | 'custom';

export type TargetFps = 30 | 45 | 60;

export type RamTierGb = 4 | 6 | 8;

export type WorldTemplateId =
  | 'classic_wild'
  | 'survival_island'
  | 'alpine_peaks'
  | 'creative_flat'
  | 'desert_canyon'
  | 'winter_village'
  | 'north_pole_event'
  | 'infdev_2010';

export type WorldDifficulty = 'peaceful' | 'easy' | 'normal' | 'hard';

export interface CustomModeRules {
  allowFly: boolean;
  allowBreak: boolean;
  allowPlace: boolean;
  invulnerable: boolean;
  keepInventory: boolean;
  infiniteItems: boolean;
  hungerEnabled: boolean;
  pvpEnabled: boolean;
  mobSpawning: boolean;
  dayNightSpeed: number; // 0 = frozen, 1 = normal, 2 = fast
  gravityScale: number; // 0.3 to 2.0
  moveSpeedMultiplier: number; // 0.5 to 2.5
  damageMultiplier: number; // 0 to 3.0
  dropMultiplier: number; // 1 to 5
}

export interface MinigameConfig {
  type: 'parkour' | 'spleef' | 'target_arena' | 'treasure_rush';
  timeLimitSec: number;
  targetScore: number;
  bestScore?: number;
  lastScore?: number;
}

export interface AddonPermission {
  id: 'blocks' | 'player_physics' | 'loot' | 'worldgen' | 'audio' | 'visuals' | 'entities' | 'hud';
  labelEs: string;
  labelEn: string;
}

export type AddonCategory = 'gameplay' | 'world' | 'visuals' | 'tech' | 'creatures' | 'audio';

export interface AddonManifest {
  id: string;
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  version: string;
  minEngineVersion: string;
  author: string;
  category: AddonCategory;
  tier: 'free' | 'paid';
  priceIndefs: number;
  icon: string;
  accentColor: string;
  permissions: AddonPermission['id'][];
  dependencies?: string[];
  conflictsWith?: string[];
  effectsSummaryEs: string;
  effectsSummaryEn: string;
}

export interface InstalledAddonState {
  id: string;
  installedVersion: string;
  latestVersion: string;
  installedAt: number;
  enabledGlobal: boolean;
  purchased: boolean;
  customConfig?: Record<string, any>;
}

export interface WorldBackupSnapshot {
  backupId: string;
  worldId: string;
  worldName: string;
  reason: 'auto' | 'manual' | 'recovery' | 'pre_overwrite' | 'pre_import' | 'pre_sync' | 'pre_delete';
  createdAt: number;
  sizeBytes: number;
  editCount: number;
  worldData: any;
}

export interface RecoveryReport {
  timestamp: number;
  scannedSources: string[];
  recoveredWorlds: number;
  repairedWorlds: number;
  restoredEditsCount: number;
  quarantinedEntries: number;
  recoveredEconomyFields: string[];
  issuesFixed: string[];
}

export interface PerformanceConfig {
  qualityProfile?: GraphicsProfileId;
  targetFps?: TargetFps;
  resolutionScale?: number;
  thermalProtection?: boolean;
  renderDistance: number;
  simulationDistance: number;
  maxConcurrentChunks: number;
  lightingQuality: 'high' | 'low';
  particlesEnabled: boolean;
  maxEntities: number;
  effectsQuality: 'high' | 'low';
  reduceVisualEffects?: boolean;
  ambientEffects?: boolean;
  autoQuality?: boolean;
  chunkPreset?: ChunkPresetId;
  textureProfile?: TextureProfileId;
  shadowQuality?: 'off' | 'low' | 'medium' | 'high';
  unloadMargin?: number;
  meshBudgetMs?: number;
}

export type MultiplayerConnectionStatus = 'connected' | 'connecting' | 'reconnecting' | 'disconnected';

export interface PlayerAnimSyncState {
  sprinting?: boolean;
  crouching?: boolean;
  jumping?: boolean;
  falling?: boolean;
  landedSeq?: number;
  interactSeq?: number;
  celebrateSeq?: number;
  monkeyMode?: boolean;
  speedRatio?: number;
}

export type CharacterSkinId =
  | 'cyber'
  | 'knight'
  | 'explorer'
  | 'mage'
  | 'classic'
  | 'shadow'
  | 'dragon'
  | 'angel'
  | 'titan'
  | 'poseidon'
  | 'obsidian'
  | 'custom';

export interface CustomCharacterConfig {
  skin: string;
  hair: string;
  eyes: string;
  shirt: string;
  shirtAccent: string;
  pants: string;
  shoes: string;
  sole: string;
  accent: string;
  gear:
    | 'headphones'
    | 'crown'
    | 'goggles'
    | 'hood'
    | 'none'
    | 'headband'
    | 'santa_hat'
    | 'elf_hat'
    | 'antlers'
    | 'snow_cap'
    | 'reindeer_beanie'
    | 'nutcracker_shako'
    | 'candy_crown'
    | 'polar_earmuffs'
    | 'frost_halo';
  backGear:
    | 'backpack'
    | 'cape'
    | 'satchel'
    | 'sheath'
    | 'wings'
    | 'gift_sack'
    | 'candy_jetpack'
    | 'holiday_wings'
    | 'none';
  capeColor: string;
  faceStyle?: 'classic' | 'happy' | 'focused' | 'frost' | 'wink' | 'merry';
  hairStyle?: 'classic' | 'spiky' | 'long' | 'swept' | 'bald' | 'curly' | 'braids';
  beardStyle?: 'none' | 'stubble' | 'santa_beard' | 'goatee';
  hairHighlight?: string;
  eyebrowColor?: string;
  bodyStyle?: 'standard' | 'athletic' | 'winter_heavy';
  shirtStyle?: 'tunic' | 'hoodie' | 'armor_plate' | 'holiday_sweater' | 'winter_coat' | 'santa_suit' | 'elf_tunic' | 'nutcracker_coat';
  pantsStyle?: 'classic' | 'cargo' | 'greaves' | 'winter_slacks';
  shoeStyle?: 'sneakers' | 'boots' | 'ice_skates' | 'santa_boots' | 'elf_shoes';
  petId?: 'none' | 'snowman_pet' | 'reindeer_pet' | 'frost_fox' | 'ginger_buddy' | 'robin_bird' | 'cyber_drone';
  auraEffect?: 'none' | 'frost_sparkles' | 'holiday_lights' | 'emerald_pulse';
  helmetItem?: string | null;
  chestplateItem?: string | null;
  leggingsItem?: string | null;
  bootsItem?: string | null;
  hatItem?: string | null;
  wingsItem?: string | null;
  wingsColor?: string;
  accessoryItem?: string | null;
  emoteId?: 'idle' | 'wave' | 'cheer' | 'holiday_cheer' | 'skate_pose';
  monkeyMode?: boolean;
}

export interface SavedOutfit {
  id: string;
  name: string;
  skinId: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  equippedArmor?: EquippedArmorState;
  timestamp: number;
  updatedAt?: number;
}

export interface EquippedArmorState {
  helmet: BlockType | null;
  chestplate: BlockType | null;
  leggings: BlockType | null;
  boots: BlockType | null;
}

export interface WorldDropData {
  id: string;
  itemType: BlockType;
  blockType?: BlockType;
  count: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  dimension: string;
  createdAt: number;
  spawnedAt?: number;
  pickupDelayMs?: number;
}

export interface WorldWaypoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  dimension: 'overworld' | 'nether' | 'end';
  color: string;
  createdAt: number;
}

export interface ActivePlayerInfo {
  id: string;
  sessionId?: string;
  entityType?: 'player';
  role?: 'player_1' | 'player_2' | 'remote_peer';
  isLocal?: boolean;
  isCompanion?: boolean;
  name: string;
  pos: Vector3D;
  yaw?: number;
  pitch?: number;
  skinId?: CharacterSkinId;
  customSkin?: CustomCharacterConfig;
  heldBlock?: BlockType;
  attackSeq?: number;
  equippedArmor?: EquippedArmorState;
  emoteId?: CustomCharacterConfig['emoteId'];
  animState?: PlayerAnimSyncState;
  lastActive?: number;
  connectionQuality?: 'good' | 'fair' | 'stale';
  dimension: string;
}

export type GeminiAgentGoal =
  | 'explore_far'
  | 'chop_trees'
  | 'mine_surface'
  | 'dig_mine'
  | 'build_camp'
  | 'hunt_mobs'
  | 'escape_hazard';

export interface GoogleAccountSummary {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
}

export interface GeminiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  senderName: string;
  text: string;
  timestamp: number;
  model?: string;
}

export interface GlobalChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderPhoto?: string;
  isGoogle?: boolean;
  worldName?: string;
  text: string;
  timestamp: number;
}

export interface GeminiAgentConfig {
  enabled: boolean;
  name: string;
  skinId: CharacterSkinId;
  autonomyStyle: 'balanced' | 'miner' | 'explorer' | 'builder';
}

export interface GeminiAgentOutcome {
  goal: GeminiAgentGoal;
  action: string;
  reward: number;
  y: number;
  biome: string;
  timestamp: number;
}

export interface GeminiAgentMemory {
  xp: number;
  level: number;
  blocksMined: number;
  oresFound: number;
  mobsDefeated: number;
  campsBuilt: number;
  deaths: number;
  maxDistanceReached: number;
  strategyScores: Record<GeminiAgentGoal, number>;
  recentOutcomes: GeminiAgentOutcome[];
  learnedLessons: string[];
  lastThought: string;
  lastModel: string;
}

export interface GeminiAgentTelemetry {
  pos: Vector3D;
  distanceFromPlayer: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  goal: GeminiAgentGoal;
  targetY: number;
  statusLabel: string;
  biome: string;
  geminiConnected: boolean;
  geminiError: string | null;
  modelName: string;
  bagSummary: Record<number, number>;
  memory: GeminiAgentMemory;
}

export type RealmPlanTier = 'none' | 'basic' | 'plus';

export interface RealmWorldMeta {
  id: string;
  name: string;
  gameMode: OfficialGameMode;
  worldType: 'flat' | 'normal' | 'edge_farlands' | 'infdev' | 'debug';
  createdAt: number;
}

export interface RealmData {
  id: string;
  joinCode: string;
  name: string;
  tier: 'basic' | 'plus';
  maxFriends: 2 | 4;
  maxWorlds: 3 | 6;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  invitedEmails: string[];
  memberEmails: string[];
  worldIds: string[];
  worldsMeta: RealmWorldMeta[];
  activeWorldId?: string;
  createdAt: number;
  updatedAt: number;
}

export type RealmEditorTool = 'none' | 'sphere' | 'erase_sphere' | 'paint' | 'platform';

export interface RealmEditorConfig {
  enabled: boolean;
  tool: RealmEditorTool;
  radius: number;
  fillPercent: number; // 0 = hollow shell, 1-99 = porous density %, 100 = solid
  replaceExisting: boolean;
  selectedColor: string;
  applyColorToShapes: boolean;
  eraseColorMode: boolean;
  paintRadius: number;
}

export interface RealmBatchEditPayload {
  blockChanges: Record<string, number>; // "x,y,z" -> BlockType (0 = AIR)
  colorChanges: Record<string, string | null>; // "x,y,z" -> "#RRGGBB" or null to clear
  summaryLabel?: string;
}

export type Player2BehaviorMode = 'autonomous' | 'orders';

export interface Player2AppearanceConfig {
  name: string;
  skinId: CharacterSkinId;
  accentColor: string;
  customSkin?: CustomCharacterConfig;
}

export interface Player2MemoryEntry {
  id: string;
  timestamp: number;
  type: 'lifecycle' | 'movement' | 'interaction' | 'combat' | 'mode' | 'autonomous';
  summary: string;
  ok: boolean;
  position?: Vector3D;
}

export interface Player2PersistedSnapshot {
  playerId?: string;
  sessionId?: string;
  entityType?: 'player';
  wasJoined?: boolean;
  behaviorMode: Player2BehaviorMode;
  appearance: Player2AppearanceConfig;
  position: Vector3D;
  yawDeg: number;
  pitchDeg: number;
  health: number;
  maxHealth: number;
  food: number;
  inventory: Record<number, number>;
  selectedItemId: BlockType;
  memory: Player2MemoryEntry[];
  updatedAt: number;
}
