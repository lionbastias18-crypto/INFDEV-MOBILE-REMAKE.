
import { BlockType, EntityType } from './types';

export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 220;
export const VIEW_DISTANCE = 2; // Reducido ligeramente para mayor fluidez en 4GB

export const BLOCK_COLORS: Record<BlockType, string> = {
  [BlockType.AIR]: 'transparent',
  [BlockType.GRASS]: '#5c9e31',
  [BlockType.DIRT]: '#866043',
  [BlockType.STONE]: '#7c7c7c',
  [BlockType.WOOD]: '#a47e54',
  [BlockType.LEAVES]: '#3a6b24',
  [BlockType.BEDROCK]: '#333333',
  [BlockType.WATER]: '#3b5ed9',
  [BlockType.SAND]: '#dbd3a2',
  [BlockType.LOG]: '#6a4d36',
  [BlockType.MUSHROOM_RED]: '#ff2222',
  [BlockType.MUSHROOM_BROWN]: '#8d6e63',
  [BlockType.TERRACOTTA_WHITE]: '#d1b1a1',
  [BlockType.TERRACOTTA_ORANGE]: '#a05325',
  [BlockType.TERRACOTTA_RED]: '#8f3d2e',
  [BlockType.TERRACOTTA_YELLOW]: '#ba8524',
  [BlockType.TERRACOTTA_BROWN]: '#4d3223',
  [BlockType.TERRACOTTA_LIGHT_GRAY]: '#876b62',
  [BlockType.CACTUS]: '#0f5e1b',
  [BlockType.FLOWER_RED]: '#ff3333',
  [BlockType.FLOWER_YELLOW]: '#ffdd33',
  [BlockType.LAVA]: '#ff5500',
  [BlockType.OBSIDIAN]: '#15101a',
  [BlockType.BUCKET_EMPTY]: '#a1a1a1',
  [BlockType.BUCKET_WATER]: '#3b5ed9',
  [BlockType.BUCKET_LAVA]: '#ff4500',
  [BlockType.BED]: '#e53935',
  [BlockType.TORCH]: '#ffaa00',
  [BlockType.DOOR]: '#5c3a21',
  [BlockType.CRAFTING_TABLE]: '#ab7d4d',
  [BlockType.COAL_ORE]: '#2a2a2a',
  [BlockType.IRON_ORE]: '#b08a6f',
  [BlockType.GOLD_ORE]: '#f3c72c',
  [BlockType.REDSTONE_ORE]: '#e62e2e',
  [BlockType.DIAMOND_ORE]: '#55e3e3',
  [BlockType.COPPER_ORE]: '#d17b4b',
  [BlockType.COPPER_BLOCK]: '#ca6a3f',
  [BlockType.OXIDIZED_COPPER]: '#4fa493',
  [BlockType.SWORD]: '#a1a1a1',
  [BlockType.PICKAXE]: '#8d6e63',
  [BlockType.AXE]: '#c7a480',
  [BlockType.SHOVEL]: '#df9c5c',
  [BlockType.SULFUR]: '#ecec13',
  [BlockType.JUKEBOX]: '#5a3d28',
  [BlockType.MUSIC_DISC_CAT]: '#00ffcc',
  [BlockType.MUSIC_DISC_CHIRP]: '#ff3366',
  [BlockType.MUSIC_DISC_BLOCKS]: '#ffcc00',
  [BlockType.MUSIC_DISC_MELLOHI]: '#aa33ff',
  [BlockType.SNOW]: '#ffffff',
  [BlockType.AUTUMN_GRASS]: '#b05f20',
  [BlockType.AUTUMN_LEAVES]: '#d35400',
  [BlockType.GREY_LOG]: '#828282',
  [BlockType.GREY_WOOD]: '#a6a6a6',
  [BlockType.AUTUMN_FLOWER]: '#e67e22',
  [BlockType.NETHERRACK]: '#722525',
  [BlockType.SOUL_SAND]: '#4d392f',
  [BlockType.GLOWSTONE]: '#f3bf5f',
  [BlockType.NETHER_QUARTZ_ORE]: '#8b4b4b',
  [BlockType.NETHER_BRICKS]: '#2d1419',
  [BlockType.CRIMSON_NYLIUM]: '#91212c',
  [BlockType.WARPED_NYLIUM]: '#157c7c',
  [BlockType.PORTAL]: '#a33bf2',
  [BlockType.MOSS]: '#456a21',
  [BlockType.VINES]: '#2e5a1c',
  [BlockType.CUSHION]: '#e57373',
  [BlockType.WOOL]: '#f5f5f5',
  [BlockType.WOOL_STAIRS]: '#e0e0e0',
  [BlockType.CONCRETE]: '#90a4ae',
  [BlockType.CONCRETE_STAIRS]: '#78909c',
  [BlockType.GRAVEL]: '#cfd8dc',
  [BlockType.FIRE]: '#ff5722',
  [BlockType.FLINT_AND_STEEL]: '#757575',
  [BlockType.MAP]: '#fff9c4',
  [BlockType.LOCATOR_MAP]: '#ffeb3b',
  [BlockType.REDSTONE]: '#f44336',
  [BlockType.SUGAR_CANE]: '#a5d6a7',
  [BlockType.PAPER]: '#ffffff',
  [BlockType.SUGAR]: '#f5f5f5',
  [BlockType.CARTOGRAPHY_TABLE]: '#795548',
  [BlockType.FURNACE]: '#546e7a',
  [BlockType.BAMBOO]: '#4caf50',
  [BlockType.CHEST]: '#ffb300',
  [BlockType.FROG_EGGS]: '#81c784',
  [BlockType.CHICKEN_EGG]: '#fff8e1',
  [BlockType.CHERRY_LOG]: '#f48fb1',
  [BlockType.CHERRY_LEAVES]: '#ff80ab',
  [BlockType.CHERRY_WOOD]: '#ffccd5',
  [BlockType.DARK_LOG]: '#3e2723',
  [BlockType.DARK_LEAVES]: '#1a237e',
  [BlockType.DARK_GRASS]: '#212121',
  [BlockType.WOOD_SWORD]: '#b6895b',
  [BlockType.WOOD_PICKAXE]: '#a9794c',
  [BlockType.WOOD_SHOVEL]: '#9c6c41',
  [BlockType.STONE_SWORD]: '#94a3b8',
  [BlockType.STONE_AXE]: '#8492a6',
  [BlockType.IRON_PICKAXE]: '#cbd5e1',
  [BlockType.IRON_AXE]: '#d6dee8',
  [BlockType.IRON_SHOVEL]: '#e2e8f0',
  [BlockType.GOLD_SWORD]: '#facc15',
  [BlockType.GOLD_PICKAXE]: '#eab308',
  [BlockType.GOLD_AXE]: '#f59e0b',
  [BlockType.GOLD_SHOVEL]: '#fde047',
  [BlockType.DIAMOND_SWORD]: '#38bdf8',
  [BlockType.DIAMOND_PICKAXE]: '#22d3ee',
  [BlockType.DIAMOND_AXE]: '#06b6d4',
  [BlockType.DIAMOND_SHOVEL]: '#67e8f9',
  [BlockType.END_PORTAL_FRAME]: '#4f7f6b',
  [BlockType.END_PORTAL_FRAME_LIT]: '#34d399',
  [BlockType.END_PORTAL]: '#100826',
  [BlockType.ENDER_PEARL]: '#0d9488',
  [BlockType.ENDER_EYE]: '#34d399',
  [BlockType.END_STONE]: '#dfdfa5',
  [BlockType.CHISELED_SANDSTONE]: '#d8c27b',
  [BlockType.SPAWN_EGG_PIG]: '#f0a5a2',
  [BlockType.SPAWN_EGG_SHEEP]: '#e7e5e4',
  [BlockType.SPAWN_EGG_CHICKEN]: '#f5f5f4',
  [BlockType.SPAWN_EGG_FROG]: '#d97706',
  [BlockType.SPAWN_EGG_CAT]: '#18181b',
  [BlockType.SPAWN_EGG_WOLF]: '#d6d3d1',
  [BlockType.SPAWN_EGG_VILLAGER]: '#78482a',
  [BlockType.SPAWN_EGG_IRON_GOLEM]: '#cbd5e1',
  [BlockType.SPAWN_EGG_ZOMBIE]: '#00afaf',
  [BlockType.SPAWN_EGG_CREEPER]: '#0da70d',
  [BlockType.SPAWN_EGG_SKELETON]: '#d4d4d8',
  [BlockType.SPAWN_EGG_SNOW_SKELETON]: '#bae6fd',
  [BlockType.SPAWN_EGG_SWAMP_SKELETON]: '#4d7c0f',
  [BlockType.SPAWN_EGG_ENDERMAN]: '#161616',
  [BlockType.SPAWN_EGG_HOGLIN]: '#c06c59',
  [BlockType.SPAWN_EGG_ZOMBIFIED_PIGLIN]: '#ea9393',
  [BlockType.SANDSTONE]: '#dfc588',
  [BlockType.COBBLESTONE]: '#737373',
  [BlockType.BOOKSHELF]: '#8a5a36',
  [BlockType.GLASS]: '#cffafe',
  [BlockType.TERRACOTTA_BLUE]: '#3b82f6',
  [BlockType.COAL]: '#1f2937',
  [BlockType.CHARCOAL]: '#292524',
  [BlockType.STICK]: '#854d0e',
  [BlockType.RAW_IRON]: '#d6b49c',
  [BlockType.IRON_INGOT]: '#e2e8f0',
  [BlockType.RAW_GOLD]: '#facc15',
  [BlockType.GOLD_INGOT]: '#fbbf24',
  [BlockType.RAW_COPPER]: '#e07a5f',
  [BlockType.COPPER_INGOT]: '#d97745',
  [BlockType.APPLE]: '#ef4444',
  [BlockType.WHEAT]: '#eab308',
  [BlockType.BREAD]: '#d97706',
  [BlockType.RAW_PORK]: '#fda4af',
  [BlockType.COOKED_PORK]: '#b45309',
  [BlockType.RAW_MUTTON]: '#fb7185',
  [BlockType.COOKED_MUTTON]: '#9a3412',
  [BlockType.RAW_CHICKEN]: '#fecdd3',
  [BlockType.COOKED_CHICKEN]: '#ca8a04',
  [BlockType.ROTTEN_FLESH]: '#65a30d',
  [BlockType.BED_HEAD]: '#e53935',
  [BlockType.SNOW_LAYER]: '#f8fafc',
  [BlockType.ICE]: '#93c5fd',
  [BlockType.PACKED_ICE]: '#60a5fa',
  [BlockType.BLUE_ICE]: '#2563eb',
  [BlockType.PINE_LOG]: '#4a3525',
  [BlockType.PINE_LEAVES]: '#1e4620',
  [BlockType.ICE_LANTERN]: '#7dd3fc',
  [BlockType.FROST_SHARD]: '#bae6fd',
  [BlockType.ICE_SKATES]: '#e0f2fe',
  [BlockType.SPAWN_EGG_FROZEN_ZOMBIE]: '#38bdf8',
  [BlockType.BOOK_SILK_TOUCH]: '#7dd3fc',
  [BlockType.BOOK_EFFICIENCY_1]: '#c084fc',
  [BlockType.BOOK_EFFICIENCY_3]: '#a855f7',
  [BlockType.BOOK_FORTUNE_1]: '#fbbf24',
  [BlockType.BOOK_FORTUNE_2]: '#f59e0b',
  [BlockType.FROST_HELMET]: '#38bdf8',
  [BlockType.FROST_CHESTPLATE]: '#0284c7',
  [BlockType.FROST_LEGGINGS]: '#0ea5e9',
  [BlockType.FROST_BOOTS]: '#7dd3fc',
  [BlockType.CANDY_HELMET]: '#e11d48',
  [BlockType.CANDY_CHESTPLATE]: '#be123c',
  [BlockType.CANDY_LEGGINGS]: '#f43f5e',
  [BlockType.CANDY_BOOTS]: '#fb7185',
  [BlockType.CANDY_CANE_SWORD]: '#f43f5e',
  [BlockType.FROST_PICKAXE]: '#38bdf8',
  [BlockType.EVERGREEN_AXE]: '#16a34a',
  [BlockType.SNOW_SHOVEL]: '#93c5fd',
  [BlockType.GINGERBREAD_COOKIE]: '#b45309',
  [BlockType.HOT_COCOA]: '#78350f',
  [BlockType.XMAS_TREE_DECOR]: '#15803d',
  [BlockType.XMAS_WREATH]: '#166534',
  [BlockType.XMAS_LIGHTS]: '#facc15',
  [BlockType.XMAS_STOCKING]: '#dc2626',
  [BlockType.XMAS_SNOWMAN_DECOR]: '#f1f5f9',
  [BlockType.XMAS_SNOW_GLOBE]: '#bae6fd',
  [BlockType.XMAS_NUTCRACKER]: '#b91c1c',
  [BlockType.XMAS_GARLAND]: '#15803d',
  [BlockType.XMAS_CANDY_LANTERN]: '#f43f5e',
  [BlockType.XMAS_STAR_TOPPER]: '#fde047',
  [BlockType.XMAS_GIFT_BOX]: '#dc2626',
  [BlockType.XMAS_BELL_ORNAMENT]: '#eab308',
  [BlockType.CANDY_COIN_TOKEN]: '#f43f5e',
  [BlockType.FROST_CRYSTAL_CLUSTER]: '#7dd3fc',
  [BlockType.XMAS_GIFT_GOLD]: '#f59e0b',
  [BlockType.FROST_CRYSTAL]: '#38bdf8',
  [BlockType.CANDY_CANE]: '#f43f5e',
  [BlockType.RED_WOOL]: '#dc2626',
  [BlockType.YELLOW_WOOL]: '#facc15',
  [BlockType.FROST_ICE]: '#7dd3fc',
  [BlockType.SNOW_BRICK]: '#f8fafc',
  [BlockType.BUCKET_MILK]: '#ffffff',
  [BlockType.LEATHER]: '#92400e',
  [BlockType.EMERALD]: '#10b981',
  [BlockType.EMERALD_ORE]: '#34d399',
};

export const BLOCK_NAMES: Record<BlockType, string> = {
  [BlockType.AIR]: 'Aire',
  [BlockType.GRASS]: 'Césped',
  [BlockType.DIRT]: 'Tierra',
  [BlockType.STONE]: 'Piedra',
  [BlockType.WOOD]: 'Tablones de Madera',
  [BlockType.LEAVES]: 'Hojas',
  [BlockType.BEDROCK]: 'Lecho de Roca',
  [BlockType.WATER]: 'Agua',
  [BlockType.SAND]: 'Arena',
  [BlockType.LOG]: 'Tronco',
  [BlockType.MUSHROOM_RED]: 'Champiñón Rojo',
  [BlockType.MUSHROOM_BROWN]: 'Champiñón Marrón',
  [BlockType.TERRACOTTA_WHITE]: 'Terracota Blanca',
  [BlockType.TERRACOTTA_ORANGE]: 'Terracota Naranja',
  [BlockType.TERRACOTTA_RED]: 'Terracota Roja',
  [BlockType.TERRACOTTA_YELLOW]: 'Terracota Amarilla',
  [BlockType.TERRACOTTA_BROWN]: 'Terracota Marrón',
  [BlockType.TERRACOTTA_LIGHT_GRAY]: 'Terracota Gris Claro',
  [BlockType.CACTUS]: 'Cactus',
  [BlockType.FLOWER_RED]: 'Amapola (Flor Roja)',
  [BlockType.FLOWER_YELLOW]: 'Diente de León (Flor Amarilla)',
  [BlockType.LAVA]: 'Lava',
  [BlockType.OBSIDIAN]: 'Obsidiana',
  [BlockType.BUCKET_EMPTY]: 'Cubeta Vacía',
  [BlockType.BUCKET_WATER]: 'Cubeta con Agua',
  [BlockType.BUCKET_LAVA]: 'Cubeta con Lava',
  [BlockType.BED]: 'Cama',
  [BlockType.TORCH]: 'Antorcha',
  [BlockType.DOOR]: 'Puerta de Madera',
  [BlockType.CRAFTING_TABLE]: 'Mesa de Crafteo',
  [BlockType.COAL_ORE]: 'Mineral de Carbón',
  [BlockType.IRON_ORE]: 'Mineral de Hierro',
  [BlockType.GOLD_ORE]: 'Mineral de Oro',
  [BlockType.REDSTONE_ORE]: 'Mineral de Redstone',
  [BlockType.DIAMOND_ORE]: 'Mineral de Diamante',
  [BlockType.COPPER_ORE]: 'Mineral de Cobre',
  [BlockType.COPPER_BLOCK]: 'Bloque de Cobre',
  [BlockType.OXIDIZED_COPPER]: 'Bloque de Cobre Oxidado',
  [BlockType.SWORD]: 'Espada de Hierro',
  [BlockType.PICKAXE]: 'Pico de Piedra',
  [BlockType.AXE]: 'Hacha de Madera',
  [BlockType.SHOVEL]: 'Pala de Piedra',
  [BlockType.SULFUR]: 'Mineral de Azufre',
  [BlockType.JUKEBOX]: 'Tocadiscos',
  [BlockType.MUSIC_DISC_CAT]: 'Disco de Música (Cat)',
  [BlockType.MUSIC_DISC_CHIRP]: 'Disco de Música (Chirp)',
  [BlockType.MUSIC_DISC_BLOCKS]: 'Disco de Música (Blocks)',
  [BlockType.MUSIC_DISC_MELLOHI]: 'Disco de Música (Mellohi)',
  [BlockType.SNOW]: 'Bloque de Nieve',
  [BlockType.AUTUMN_GRASS]: 'Césped Otoñal',
  [BlockType.AUTUMN_LEAVES]: 'Hojas Otoñales',
  [BlockType.GREY_LOG]: 'Tronco Gris',
  [BlockType.GREY_WOOD]: 'Madera Gris',
  [BlockType.AUTUMN_FLOWER]: 'Planta Otoñal',
  [BlockType.NETHERRACK]: 'Infrapiedra (Netherrack)',
  [BlockType.SOUL_SAND]: 'Arena de Almas (Soul Sand)',
  [BlockType.GLOWSTONE]: 'Piedra Luminosa (Glowstone)',
  [BlockType.NETHER_QUARTZ_ORE]: 'Mineral de Cuarzo del Nether',
  [BlockType.NETHER_BRICKS]: 'Ladrillos del Nether',
  [BlockType.CRIMSON_NYLIUM]: 'Nílice Carmesí',
  [BlockType.WARPED_NYLIUM]: 'Nílice Distorsionado',
  [BlockType.PORTAL]: 'Portal del Inframundo',
  [BlockType.MOSS]: 'Bloque de Musgo',
  [BlockType.VINES]: 'Enredaderas',
  [BlockType.CUSHION]: 'Cojín',
  [BlockType.WOOL]: 'Lana Blanca',
  [BlockType.WOOL_STAIRS]: 'Escaleras de Lana',
  [BlockType.CONCRETE]: 'Concreto',
  [BlockType.CONCRETE_STAIRS]: 'Escaleras de Concreto',
  [BlockType.GRAVEL]: 'Grava',
  [BlockType.FIRE]: 'Fuego',
  [BlockType.FLINT_AND_STEEL]: 'Encendedor (Lighter)',
  [BlockType.MAP]: 'Mapa',
  [BlockType.LOCATOR_MAP]: 'Mapa Localizador',
  [BlockType.REDSTONE]: 'Redstone',
  [BlockType.SUGAR_CANE]: 'Caña de Azúcar',
  [BlockType.PAPER]: 'Papel',
  [BlockType.SUGAR]: 'Azúcar',
  [BlockType.CARTOGRAPHY_TABLE]: 'Mesa de Cartografía',
  [BlockType.FURNACE]: 'Horno',
  [BlockType.BAMBOO]: 'Bambú',
  [BlockType.CHEST]: 'Cofre',
  [BlockType.FROG_EGGS]: 'Huevos de Rana',
  [BlockType.CHICKEN_EGG]: 'Huevo de Gallina',
  [BlockType.CHERRY_LOG]: 'Tronco de Cerezo',
  [BlockType.CHERRY_LEAVES]: 'Hojas de Cerezo',
  [BlockType.CHERRY_WOOD]: 'Madera de Cerezo',
  [BlockType.DARK_LOG]: 'Tronco Oscuro',
  [BlockType.DARK_LEAVES]: 'Hojas Oscuras',
  [BlockType.DARK_GRASS]: 'Césped Oscuro',
  [BlockType.WOOD_SWORD]: 'Espada de Madera',
  [BlockType.WOOD_PICKAXE]: 'Pico de Madera',
  [BlockType.WOOD_SHOVEL]: 'Pala de Madera',
  [BlockType.STONE_SWORD]: 'Espada de Piedra',
  [BlockType.STONE_AXE]: 'Hacha de Piedra',
  [BlockType.IRON_PICKAXE]: 'Pico de Hierro',
  [BlockType.IRON_AXE]: 'Hacha de Hierro',
  [BlockType.IRON_SHOVEL]: 'Pala de Hierro',
  [BlockType.GOLD_SWORD]: 'Espada de Oro',
  [BlockType.GOLD_PICKAXE]: 'Pico de Oro',
  [BlockType.GOLD_AXE]: 'Hacha de Oro',
  [BlockType.GOLD_SHOVEL]: 'Pala de Oro',
  [BlockType.DIAMOND_SWORD]: 'Espada de Diamante',
  [BlockType.DIAMOND_PICKAXE]: 'Pico de Diamante',
  [BlockType.DIAMOND_AXE]: 'Hacha de Diamante',
  [BlockType.DIAMOND_SHOVEL]: 'Pala de Diamante',
  [BlockType.END_PORTAL_FRAME]: 'Marco del Portal del End',
  [BlockType.END_PORTAL_FRAME_LIT]: 'Marco del Portal (Encendido)',
  [BlockType.END_PORTAL]: 'Portal del End',
  [BlockType.ENDER_PEARL]: 'Perla de Ender',
  [BlockType.ENDER_EYE]: 'Ojo de Ender',
  [BlockType.END_STONE]: 'Piedra del End',
  [BlockType.CHISELED_SANDSTONE]: 'Arenisca Cincelada',
  [BlockType.SPAWN_EGG_PIG]: 'Huevo de Cerdo',
  [BlockType.SPAWN_EGG_SHEEP]: 'Huevo de Oveja',
  [BlockType.SPAWN_EGG_CHICKEN]: 'Huevo de Gallina (Generador)',
  [BlockType.SPAWN_EGG_FROG]: 'Huevo de Rana (Generador)',
  [BlockType.SPAWN_EGG_CAT]: 'Huevo de Gato',
  [BlockType.SPAWN_EGG_WOLF]: 'Huevo de Lobo',
  [BlockType.SPAWN_EGG_VILLAGER]: 'Huevo de Aldeano',
  [BlockType.SPAWN_EGG_IRON_GOLEM]: 'Huevo de Gólem de Hierro',
  [BlockType.SPAWN_EGG_ZOMBIE]: 'Huevo de Zombi',
  [BlockType.SPAWN_EGG_CREEPER]: 'Huevo de Creeper',
  [BlockType.SPAWN_EGG_SKELETON]: 'Huevo de Esqueleto',
  [BlockType.SPAWN_EGG_SNOW_SKELETON]: 'Huevo de Esqueleto Glacial',
  [BlockType.SPAWN_EGG_SWAMP_SKELETON]: 'Huevo de Esqueleto del Pantano',
  [BlockType.SPAWN_EGG_ENDERMAN]: 'Huevo de Enderman',
  [BlockType.SPAWN_EGG_HOGLIN]: 'Huevo de Hoglin',
  [BlockType.SPAWN_EGG_ZOMBIFIED_PIGLIN]: 'Huevo de Piglin Zombificado',
  [BlockType.SANDSTONE]: 'Arenisca',
  [BlockType.COBBLESTONE]: 'Adoquín',
  [BlockType.BOOKSHELF]: 'Librería',
  [BlockType.GLASS]: 'Vidrio',
  [BlockType.TERRACOTTA_BLUE]: 'Terracota Azul',
  [BlockType.COAL]: 'Carbón',
  [BlockType.CHARCOAL]: 'Carbón Vegetal',
  [BlockType.STICK]: 'Palo',
  [BlockType.RAW_IRON]: 'Hierro Crudo',
  [BlockType.IRON_INGOT]: 'Lingote de Hierro',
  [BlockType.RAW_GOLD]: 'Oro Crudo',
  [BlockType.GOLD_INGOT]: 'Lingote de Oro',
  [BlockType.RAW_COPPER]: 'Cobre Crudo',
  [BlockType.COPPER_INGOT]: 'Lingote de Cobre',
  [BlockType.APPLE]: 'Manzana',
  [BlockType.WHEAT]: 'Trigo',
  [BlockType.BREAD]: 'Pan',
  [BlockType.RAW_PORK]: 'Chuleta Cruda',
  [BlockType.COOKED_PORK]: 'Chuleta Cocinada',
  [BlockType.RAW_MUTTON]: 'Cordero Crudo',
  [BlockType.COOKED_MUTTON]: 'Cordero Cocinado',
  [BlockType.RAW_CHICKEN]: 'Pollo Crudo',
  [BlockType.COOKED_CHICKEN]: 'Pollo Cocinado',
  [BlockType.ROTTEN_FLESH]: 'Carne Podrida',
  [BlockType.BED_HEAD]: 'Cama',
  [BlockType.SNOW_LAYER]: 'Capa de Nieve',
  [BlockType.ICE]: 'Hielo',
  [BlockType.PACKED_ICE]: 'Hielo Compacto',
  [BlockType.BLUE_ICE]: 'Hielo Azul',
  [BlockType.PINE_LOG]: 'Tronco de Pino Nevado',
  [BlockType.PINE_LEAVES]: 'Hojas de Pino Nevado',
  [BlockType.ICE_LANTERN]: 'Farol Helado',
  [BlockType.FROST_SHARD]: 'Fragmento Glacial',
  [BlockType.ICE_SKATES]: 'Patines de Hielo',
  [BlockType.SPAWN_EGG_FROZEN_ZOMBIE]: 'Huevo de Zombi Congelado',
  [BlockType.BOOK_SILK_TOUCH]: 'Libro: Toque de Seda',
  [BlockType.BOOK_EFFICIENCY_1]: 'Libro: Eficiencia I',
  [BlockType.BOOK_EFFICIENCY_3]: 'Libro: Eficiencia III',
  [BlockType.BOOK_FORTUNE_1]: 'Libro: Fortuna I',
  [BlockType.BOOK_FORTUNE_2]: 'Libro: Fortuna II',
  [BlockType.FROST_HELMET]: 'Yelmo de Escarcha',
  [BlockType.FROST_CHESTPLATE]: 'Coraza de Escarcha',
  [BlockType.FROST_LEGGINGS]: 'Grebas de Escarcha',
  [BlockType.FROST_BOOTS]: 'Botas de Escarcha',
  [BlockType.CANDY_HELMET]: 'Casco de Caramelo',
  [BlockType.CANDY_CHESTPLATE]: 'Pechera de Bastón Real',
  [BlockType.CANDY_LEGGINGS]: 'Musleras Glaseadas',
  [BlockType.CANDY_BOOTS]: 'Botas de Nieve Acorazadas',
  [BlockType.CANDY_CANE_SWORD]: 'Espada Bastón de Caramelo',
  [BlockType.FROST_PICKAXE]: 'Pico Glacial',
  [BlockType.EVERGREEN_AXE]: 'Hacha de Pino',
  [BlockType.SNOW_SHOVEL]: 'Pala Quitanieves',
  [BlockType.GINGERBREAD_COOKIE]: 'Galleta de Jengibre',
  [BlockType.HOT_COCOA]: 'Chocolate Caliente',
  [BlockType.XMAS_TREE_DECOR]: 'Árbol Navideño Iluminado',
  [BlockType.XMAS_WREATH]: 'Corona Navideña',
  [BlockType.XMAS_LIGHTS]: 'Luces Navideñas',
  [BlockType.XMAS_STOCKING]: 'Bota Navideña',
  [BlockType.XMAS_SNOWMAN_DECOR]: 'Muñeco de Nieve Decorativo',
  [BlockType.XMAS_SNOW_GLOBE]: 'Bola de Nieve Cristalina',
  [BlockType.XMAS_NUTCRACKER]: 'Cascanueces Real',
  [BlockType.XMAS_GARLAND]: 'Guirnalda de Pino',
  [BlockType.XMAS_CANDY_LANTERN]: 'Farol de Caramelo',
  [BlockType.XMAS_STAR_TOPPER]: 'Estrella Polar',
  [BlockType.XMAS_GIFT_BOX]: 'Caja de Regalo Navideña',
  [BlockType.XMAS_BELL_ORNAMENT]: 'Campana Dorada',
  [BlockType.CANDY_COIN_TOKEN]: 'Moneda de Caramelo',
  [BlockType.FROST_CRYSTAL_CLUSTER]: 'Cúmulo de Cristal Glacial',
  [BlockType.XMAS_GIFT_GOLD]: 'Regalo Dorado Navideño',
  [BlockType.FROST_CRYSTAL]: 'Cristal Glacial',
  [BlockType.CANDY_CANE]: 'Bastón de Caramelo',
  [BlockType.RED_WOOL]: 'Lana Roja',
  [BlockType.YELLOW_WOOL]: 'Lana Amarilla',
  [BlockType.FROST_ICE]: 'Hielo Glacial',
  [BlockType.SNOW_BRICK]: 'Ladrillo de Nieve',
  [BlockType.BUCKET_MILK]: 'Cubo de Leche',
  [BlockType.LEATHER]: 'Cuero',
  [BlockType.EMERALD]: 'Esmeralda',
  [BlockType.EMERALD_ORE]: 'Mineral de Esmeralda',
};

export interface SpawnEggMeta {
  blockType: BlockType;
  entityType: EntityType;
  primary: string;
  spots: string;
  group: 'passive' | 'neutral' | 'hostile';
}

export const SPAWN_EGG_LIST: SpawnEggMeta[] = [
  { blockType: BlockType.SPAWN_EGG_PIG, entityType: EntityType.PIG, primary: '#f0a5a2', spots: '#db635f', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_SHEEP, entityType: EntityType.SHEEP, primary: '#e7e5e4', spots: '#fca5a5', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_CHICKEN, entityType: EntityType.CHICKEN, primary: '#f5f5f4', spots: '#dc2626', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_FROG, entityType: EntityType.FROG, primary: '#d97706', spots: '#fde047', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_CAT, entityType: EntityType.CAT, primary: '#18181b', spots: '#ef4444', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_WOLF, entityType: EntityType.WOLF, primary: '#d6d3d1', spots: '#a8a29e', group: 'neutral' },
  { blockType: BlockType.SPAWN_EGG_VILLAGER, entityType: EntityType.VILLAGER, primary: '#563c33', spots: '#bd8b72', group: 'passive' },
  { blockType: BlockType.SPAWN_EGG_IRON_GOLEM, entityType: EntityType.IRON_GOLEM, primary: '#d6d3d1', spots: '#4d7c0f', group: 'neutral' },
  { blockType: BlockType.SPAWN_EGG_ZOMBIE, entityType: EntityType.ZOMBIE, primary: '#00afaf', spots: '#4d7c0f', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_FROZEN_ZOMBIE, entityType: EntityType.FROZEN_ZOMBIE, primary: '#38bdf8', spots: '#0f172a', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_CREEPER, entityType: EntityType.CREEPER, primary: '#0da70d', spots: '#171717', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_SKELETON, entityType: EntityType.SKELETON, primary: '#c1c1c1', spots: '#494949', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_SNOW_SKELETON, entityType: EntityType.SNOW_SKELETON, primary: '#93c5fd', spots: '#1e3a8a', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_SWAMP_SKELETON, entityType: EntityType.SWAMP_SKELETON, primary: '#4d7c0f', spots: '#a3e635', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_ENDERMAN, entityType: EntityType.ENDERMAN, primary: '#161616', spots: '#d946ef', group: 'neutral' },
  { blockType: BlockType.SPAWN_EGG_HOGLIN, entityType: EntityType.HOGLIN, primary: '#c66e55', spots: '#59312b', group: 'hostile' },
  { blockType: BlockType.SPAWN_EGG_ZOMBIFIED_PIGLIN, entityType: EntityType.ZOMBIFIED_PIGLIN, primary: '#ea9393', spots: '#4c7129', group: 'neutral' },
];

export const SPAWN_EGG_BY_BLOCK: Record<number, SpawnEggMeta> = Object.fromEntries(
  SPAWN_EGG_LIST.map((item) => [item.blockType, item])
);

export interface FoodItemStats {
  hunger: number;
  heal: number;
  toxic?: boolean;
}

export const FOOD_STATS: Partial<Record<BlockType, FoodItemStats>> = {
  [BlockType.APPLE]: { hunger: 4, heal: 1 },
  [BlockType.BREAD]: { hunger: 5, heal: 2 },
  [BlockType.RAW_PORK]: { hunger: 3, heal: 0 },
  [BlockType.COOKED_PORK]: { hunger: 8, heal: 3 },
  [BlockType.RAW_MUTTON]: { hunger: 2, heal: 0 },
  [BlockType.COOKED_MUTTON]: { hunger: 6, heal: 2 },
  [BlockType.RAW_CHICKEN]: { hunger: 2, heal: 0 },
  [BlockType.COOKED_CHICKEN]: { hunger: 6, heal: 2 },
  [BlockType.ROTTEN_FLESH]: { hunger: 3, heal: 0, toxic: true },
  [BlockType.SUGAR]: { hunger: 1, heal: 0 },
  [BlockType.GINGERBREAD_COOKIE]: { hunger: 5, heal: 3 },
  [BlockType.HOT_COCOA]: { hunger: 6, heal: 4 },
};

export const isFoodItem = (type: BlockType): boolean => Boolean(FOOD_STATS[type]);

export const isNonPlaceableItem = (type: BlockType): boolean =>
  type === BlockType.COAL ||
  type === BlockType.CHARCOAL ||
  type === BlockType.STICK ||
  type === BlockType.RAW_IRON ||
  type === BlockType.IRON_INGOT ||
  type === BlockType.RAW_GOLD ||
  type === BlockType.GOLD_INGOT ||
  type === BlockType.RAW_COPPER ||
  type === BlockType.COPPER_INGOT ||
  type === BlockType.WHEAT ||
  type === BlockType.PAPER ||
  type === BlockType.SUGAR ||
  type === BlockType.SULFUR ||
  type === BlockType.REDSTONE ||
  type === BlockType.FLINT_AND_STEEL ||
  type === BlockType.MAP ||
  type === BlockType.LOCATOR_MAP ||
  type === BlockType.CHICKEN_EGG ||
  type === BlockType.MUSIC_DISC_CAT ||
  type === BlockType.MUSIC_DISC_CHIRP ||
  type === BlockType.MUSIC_DISC_BLOCKS ||
  type === BlockType.MUSIC_DISC_MELLOHI ||
  type === BlockType.FROST_SHARD ||
  type === BlockType.ICE_SKATES ||
  type === BlockType.BOOK_SILK_TOUCH ||
  type === BlockType.BOOK_EFFICIENCY_1 ||
  type === BlockType.BOOK_EFFICIENCY_3 ||
  type === BlockType.BOOK_FORTUNE_1 ||
  type === BlockType.BOOK_FORTUNE_2 ||
  type === BlockType.FROST_HELMET ||
  type === BlockType.FROST_CHESTPLATE ||
  type === BlockType.FROST_LEGGINGS ||
  type === BlockType.FROST_BOOTS ||
  type === BlockType.CANDY_HELMET ||
  type === BlockType.CANDY_CHESTPLATE ||
  type === BlockType.CANDY_LEGGINGS ||
  type === BlockType.CANDY_BOOTS ||
  type === BlockType.CANDY_CANE_SWORD ||
  type === BlockType.FROST_PICKAXE ||
  type === BlockType.EVERGREEN_AXE ||
  type === BlockType.SNOW_SHOVEL ||
  type === BlockType.CANDY_COIN_TOKEN ||
  type === BlockType.EMERALD ||
  isFoodItem(type);

export const getBlockDrops = (brokenBlock: BlockType): { type: BlockType; count: number }[] => {
  switch (brokenBlock) {
    case BlockType.STONE:
      return [{ type: BlockType.COBBLESTONE, count: 1 }];
    case BlockType.GRASS:
    case BlockType.AUTUMN_GRASS:
    case BlockType.DARK_GRASS: {
      const drops: { type: BlockType; count: number }[] = [{ type: BlockType.DIRT, count: 1 }];
      if (Math.random() < 0.22) drops.push({ type: BlockType.WHEAT, count: 1 });
      return drops;
    }
    case BlockType.SNOW:
      return [{ type: BlockType.SNOW, count: 1 }];
    case BlockType.SNOW_LAYER:
      return [{ type: BlockType.SNOW_LAYER, count: 1 }];
    case BlockType.ICE:
      return [];
    case BlockType.PACKED_ICE:
      return [{ type: BlockType.PACKED_ICE, count: 1 }];
    case BlockType.BLUE_ICE:
      return [{ type: BlockType.BLUE_ICE, count: 1 }];
    case BlockType.FROST_CRYSTAL_CLUSTER:
      return [{ type: BlockType.FROST_SHARD, count: 1 + (Math.random() < 0.45 ? 1 : 0) }];
    case BlockType.PINE_LEAVES: {
      const drops: { type: BlockType; count: number }[] = [];
      const r = Math.random();
      if (r < 0.22) drops.push({ type: BlockType.FROST_SHARD, count: 1 });
      if (r >= 0.22 && r < 0.62) drops.push({ type: BlockType.STICK, count: 1 });
      if (drops.length === 0) drops.push({ type: BlockType.PINE_LEAVES, count: 1 });
      return drops;
    }
    case BlockType.COAL_ORE:
      return [{ type: BlockType.COAL, count: Math.random() < 0.35 ? 2 : 1 }];
    case BlockType.IRON_ORE:
      return [{ type: BlockType.RAW_IRON, count: 1 }];
    case BlockType.GOLD_ORE:
      return [{ type: BlockType.RAW_GOLD, count: 1 }];
    case BlockType.COPPER_ORE:
      return [{ type: BlockType.RAW_COPPER, count: 2 + (Math.random() < 0.4 ? 1 : 0) }];
    case BlockType.REDSTONE_ORE:
      return [{ type: BlockType.REDSTONE, count: 3 + (Math.random() < 0.5 ? 1 : 0) }];
    case BlockType.EMERALD_ORE:
      return [{ type: BlockType.EMERALD, count: 1 }];
    case BlockType.LEAVES:
    case BlockType.AUTUMN_LEAVES:
    case BlockType.CHERRY_LEAVES:
    case BlockType.DARK_LEAVES: {
      const drops: { type: BlockType; count: number }[] = [];
      const r = Math.random();
      if (r < 0.24) drops.push({ type: BlockType.APPLE, count: 1 });
      if (r >= 0.24 && r < 0.62) drops.push({ type: BlockType.STICK, count: 1 + (Math.random() < 0.4 ? 1 : 0) });
      if (drops.length === 0) drops.push({ type: brokenBlock, count: 1 });
      return drops;
    }
    case BlockType.GLASS:
      return [];
    case BlockType.BOOKSHELF:
      return [{ type: BlockType.WOOD, count: 3 }, { type: BlockType.PAPER, count: 2 }];
    case BlockType.BED_HEAD:
      return [{ type: BlockType.BED, count: 1 }];
    default:
      return [{ type: brokenBlock, count: 1 }];
  }
};

export interface UsableUtilityMeta {
  id: BlockType;
  labelEs: string;
  labelEn: string;
  icon: string;
  actionKind: 'teleport' | 'heal_cure' | 'spark' | 'frost_burst' | 'throw_egg' | 'music_chime' | 'locate_spawn';
  consumableInSurvival: boolean;
}

export const USABLE_UTILITY_ITEMS: Partial<Record<BlockType, UsableUtilityMeta>> = {
  [BlockType.ENDER_PEARL]: {
    id: BlockType.ENDER_PEARL,
    labelEs: 'Teletransporte rápido',
    labelEn: 'Blink forward',
    icon: 'fa-eye',
    actionKind: 'teleport',
    consumableInSurvival: true,
  },
  [BlockType.BUCKET_MILK]: {
    id: BlockType.BUCKET_MILK,
    labelEs: 'Beber leche (+Vida)',
    labelEn: 'Drink Milk (+Heal)',
    icon: 'fa-mug-hot',
    actionKind: 'heal_cure',
    consumableInSurvival: true,
  },
  [BlockType.FLINT_AND_STEEL]: {
    id: BlockType.FLINT_AND_STEEL,
    labelEs: 'Chispa protectora',
    labelEn: 'Spark flash',
    icon: 'fa-fire',
    actionKind: 'spark',
    consumableInSurvival: false,
  },
  [BlockType.FROST_SHARD]: {
    id: BlockType.FROST_SHARD,
    labelEs: 'Pulso glacial',
    labelEn: 'Frost pulse',
    icon: 'fa-snowflake',
    actionKind: 'frost_burst',
    consumableInSurvival: true,
  },
  [BlockType.CHICKEN_EGG]: {
    id: BlockType.CHICKEN_EGG,
    labelEs: 'Lanzar huevo',
    labelEn: 'Toss egg',
    icon: 'fa-egg',
    actionKind: 'throw_egg',
    consumableInSurvival: true,
  },
  [BlockType.MUSIC_DISC_CAT]: {
    id: BlockType.MUSIC_DISC_CAT,
    labelEs: 'Escuchar disco Cat',
    labelEn: 'Preview Disc Cat',
    icon: 'fa-compact-disc',
    actionKind: 'music_chime',
    consumableInSurvival: false,
  },
  [BlockType.MUSIC_DISC_CHIRP]: {
    id: BlockType.MUSIC_DISC_CHIRP,
    labelEs: 'Escuchar disco Chirp',
    labelEn: 'Preview Disc Chirp',
    icon: 'fa-compact-disc',
    actionKind: 'music_chime',
    consumableInSurvival: false,
  },
  [BlockType.MUSIC_DISC_BLOCKS]: {
    id: BlockType.MUSIC_DISC_BLOCKS,
    labelEs: 'Escuchar disco Blocks',
    labelEn: 'Preview Disc Blocks',
    icon: 'fa-compact-disc',
    actionKind: 'music_chime',
    consumableInSurvival: false,
  },
  [BlockType.MUSIC_DISC_MELLOHI]: {
    id: BlockType.MUSIC_DISC_MELLOHI,
    labelEs: 'Escuchar disco Mellohi',
    labelEn: 'Preview Disc Mellohi',
    icon: 'fa-compact-disc',
    actionKind: 'music_chime',
    consumableInSurvival: false,
  },
  [BlockType.MAP]: {
    id: BlockType.MAP,
    labelEs: 'Orientarse',
    labelEn: 'Check compass',
    icon: 'fa-compass',
    actionKind: 'locate_spawn',
    consumableInSurvival: false,
  },
  [BlockType.LOCATOR_MAP]: {
    id: BlockType.LOCATOR_MAP,
    labelEs: 'Rastrear mundo',
    labelEn: 'Locate landmarks',
    icon: 'fa-location-crosshairs',
    actionKind: 'locate_spawn',
    consumableInSurvival: false,
  },
};

export const getUsableUtilityMeta = (type: BlockType): UsableUtilityMeta | null =>
  USABLE_UTILITY_ITEMS[type] || null;

export const isUsableUtilityItem = (type: BlockType): boolean => Boolean(USABLE_UTILITY_ITEMS[type]);




