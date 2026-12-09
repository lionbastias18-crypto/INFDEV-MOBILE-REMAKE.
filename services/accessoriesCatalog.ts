import { BlockType, CharacterSkinId, CustomCharacterConfig, SavedOutfit } from '../types';

export type AccessorySlotType = 'gear' | 'backGear' | 'accessoryItem' | 'petId' | 'emoteId';

export type OwnershipState = 'available' | 'owned' | 'equipped';

export interface AccessoryOwnershipContext {
  characterSkin: CharacterSkinId;
  customSkin: CustomCharacterConfig;
  vipActive: boolean;
  mvpActive: boolean;
  ownedShopItems: string[];
  ownedHolidayItems: string[];
  unlockedIceSkatesInWorld?: boolean;
}

export interface AccessoryDef {
  id: string;
  slot: AccessorySlotType;
  value: string | null;
  nameEs: string;
  nameEn: string;
  tier: 'free' | 'vip_shop' | 'candy_shop';
  shopItemId?: string;
  holidayItemIds?: string[];
  vipIncluded?: boolean;
  mvpIncluded?: boolean;
  priceIndefs?: number;
  priceUsd?: number;
  priceCandyCoins?: number;
  accentColor: string;
  icon: string;
  descEs: string;
  descEn: string;
}

export const ACCESSORIES_CATALOG: readonly AccessoryDef[] = [
  // ================= HEADGEAR =================
  {
    id: 'gear_none',
    slot: 'gear',
    value: 'none',
    nameEs: 'Ninguno',
    nameEn: 'None',
    tier: 'free',
    accentColor: '#71717a',
    icon: 'fa-ban',
    descEs: 'Cabeza descubierta mostrando tu peinado.',
    descEn: 'Bare head showing your hairstyle.',
  },
  {
    id: 'gear_hood',
    slot: 'gear',
    value: 'hood',
    nameEs: 'Capucha',
    nameEn: 'Hood',
    tier: 'free',
    accentColor: '#6366f1',
    icon: 'fa-user-ninja',
    descEs: 'Capucha clásica de viajero inicial.',
    descEn: 'Classic starter traveler hood.',
  },
  {
    id: 'gear_headband',
    slot: 'gear',
    value: 'headband',
    nameEs: 'Cinta Ninja',
    nameEn: 'Ninja Band',
    tier: 'free',
    accentColor: '#ef4444',
    icon: 'fa-ribbon',
    descEs: 'Banda frontal metálica de combate.',
    descEn: 'Combat metal front headband.',
  },
  {
    id: 'gear_headphones',
    slot: 'gear',
    value: 'headphones',
    nameEs: 'Visor Cyber',
    nameEn: 'Cyber Visor',
    tier: 'vip_shop',
    shopItemId: 'acc_cyber_visor',
    mvpIncluded: true,
    priceIndefs: 220,
    priceUsd: 0.99,
    accentColor: '#00ffcc',
    icon: 'fa-headphones',
    descEs: 'Visor neón luminoso y auriculares cyber.',
    descEn: 'Luminous neon visor and cyber headset.',
  },
  {
    id: 'gear_goggles',
    slot: 'gear',
    value: 'goggles',
    nameEs: 'Gafas Tácticas',
    nameEn: 'Tactical Goggles',
    tier: 'vip_shop',
    shopItemId: 'acc_tactical_goggles',
    vipIncluded: true,
    mvpIncluded: true,
    priceIndefs: 200,
    priceUsd: 0.99,
    accentColor: '#10b981',
    icon: 'fa-glasses',
    descEs: 'Gafas de explorador reforzadas para cuevas y biomas.',
    descEn: 'Reinforced explorer goggles for caves & biomes.',
  },
  {
    id: 'gear_crown',
    slot: 'gear',
    value: 'crown',
    nameEs: 'Corona Real',
    nameEn: 'Royal Crown',
    tier: 'vip_shop',
    shopItemId: 'acc_royal_crown',
    holidayItemIds: ['xmas_spec_north_star_halo'],
    vipIncluded: true,
    mvpIncluded: true,
    priceIndefs: 320,
    priceUsd: 1.49,
    accentColor: '#fbbf24',
    icon: 'fa-crown',
    descEs: 'Corona dorada con gema azul luminosa.',
    descEn: 'Golden royal crown set with a glowing sapphire.',
  },
  {
    id: 'gear_snow_cap',
    slot: 'gear',
    value: 'snow_cap',
    nameEs: 'Gorro Polar',
    nameEn: 'Snow Cap',
    tier: 'vip_shop',
    shopItemId: 'acc_snow_beanie',
    holidayItemIds: ['xmas_cloth_winter_gloves', 'xmas_free_santa_cap'],
    priceIndefs: 180,
    priceUsd: 0.99,
    accentColor: '#38bdf8',
    icon: 'fa-hat-winter',
    descEs: 'Gorro térmico azul glaciar para climas extremos.',
    descEn: 'Insulated glacial knit cap for frozen peaks.',
  },
  {
    id: 'gear_santa_hat',
    slot: 'gear',
    value: 'santa_hat',
    nameEs: 'Gorro de Santa',
    nameEn: 'Santa Hat',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_santa_hat', 'xmas_skin_santa_claus'],
    priceCandyCoins: 40,
    accentColor: '#dc2626',
    icon: 'fa-hat-wizard',
    descEs: 'Gorro navideño rojo con pompón blanco.',
    descEn: 'Festive red holiday hat with fluffy pom-pom.',
  },
  {
    id: 'gear_elf_hat',
    slot: 'gear',
    value: 'elf_hat',
    nameEs: 'Gorro Duende',
    nameEn: 'Elf Hat',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_elf_hat', 'xmas_skin_workshop_elf'],
    priceCandyCoins: 38,
    accentColor: '#16a34a',
    icon: 'fa-hat-cowboy',
    descEs: 'Gorro esmeralda con cascabel dorado en la punta.',
    descEn: 'Emerald elf cap tipped with a golden jingle bell.',
  },
  {
    id: 'gear_antlers',
    slot: 'gear',
    value: 'antlers',
    nameEs: 'Astas de Reno',
    nameEn: 'Reindeer Antlers',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_reindeer_antlers'],
    priceCandyCoins: 50,
    accentColor: '#92400e',
    icon: 'fa-crown',
    descEs: 'Diadema 3D con astas de reno invernales.',
    descEn: '3D festive winter reindeer antler headband.',
  },
  {
    id: 'gear_reindeer_beanie',
    slot: 'gear',
    value: 'reindeer_beanie',
    nameEs: 'Gorro de Reno',
    nameEn: 'Reindeer Beanie',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_hat_reindeer_beanie'],
    priceCandyCoins: 42,
    accentColor: '#7c2d12',
    icon: 'fa-hat-wizard',
    descEs: 'Gorro tejido de reno con orejeras y pompón rojo.',
    descEn: 'Warm knitted reindeer cap with ear flaps.',
  },
  {
    id: 'gear_polar_earmuffs',
    slot: 'gear',
    value: 'polar_earmuffs',
    nameEs: 'Orejeras Polares',
    nameEn: 'Polar Earmuffs',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_hat_polar_earmuffs'],
    priceCandyCoins: 36,
    accentColor: '#38bdf8',
    icon: 'fa-headphones',
    descEs: 'Orejeras mullidas celestes contra ventiscas.',
    descEn: 'Fluffy sky-blue earmuffs against arctic winds.',
  },
  {
    id: 'gear_candy_crown',
    slot: 'gear',
    value: 'candy_crown',
    nameEs: 'Corona Caramelo',
    nameEn: 'Candy Crown',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_hat_candy_crown'],
    priceCandyCoins: 95,
    accentColor: '#f43f5e',
    icon: 'fa-crown',
    descEs: 'Tiara dorada con gemas de menta festivas.',
    descEn: 'Golden tiara inlaid with peppermint gems.',
  },
  {
    id: 'gear_nutcracker_shako',
    slot: 'gear',
    value: 'nutcracker_shako',
    nameEs: 'Chacó Real',
    nameEn: 'Nutcracker Shako',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_skin_nutcracker_guard'],
    priceCandyCoins: 155,
    accentColor: '#b91c1c',
    icon: 'fa-chess-king',
    descEs: 'Sombrero ceremonial alto del guardia cascanueces.',
    descEn: 'Tall ceremonial nutcracker guard shako.',
  },
  {
    id: 'gear_frost_halo',
    slot: 'gear',
    value: 'frost_halo',
    nameEs: 'Halo Glacial',
    nameEn: 'Frost Halo',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_skin_frost_monarch'],
    priceCandyCoins: 175,
    accentColor: '#22d3ee',
    icon: 'fa-sun',
    descEs: 'Anillo luminoso de cristal polar flotando sobre la cabeza.',
    descEn: 'Floating luminous ice halo crowning the wearer.',
  },

  // ================= BACK GEAR =================
  {
    id: 'back_none',
    slot: 'backGear',
    value: 'none',
    nameEs: 'Ninguno',
    nameEn: 'None',
    tier: 'free',
    accentColor: '#71717a',
    icon: 'fa-ban',
    descEs: 'Espalda despejada sin equipo.',
    descEn: 'Clean back with no gear.',
  },
  {
    id: 'back_backpack',
    slot: 'backGear',
    value: 'backpack',
    nameEs: 'Mochila',
    nameEn: 'Backpack',
    tier: 'free',
    accentColor: '#92400e',
    icon: 'fa-bag-shopping',
    descEs: 'Mochila de cuero de aventurero estándar.',
    descEn: 'Standard leather adventurer backpack.',
  },
  {
    id: 'back_satchel',
    slot: 'backGear',
    value: 'satchel',
    nameEs: 'Bolso',
    nameEn: 'Satchel',
    tier: 'free',
    accentColor: '#78350f',
    icon: 'fa-briefcase',
    descEs: 'Bolso lateral compacto de exploración.',
    descEn: 'Compact side explorer satchel.',
  },
  {
    id: 'back_cape',
    slot: 'backGear',
    value: 'cape',
    nameEs: 'Capa Real',
    nameEn: 'Royal Cape',
    tier: 'vip_shop',
    shopItemId: 'cape_royal',
    holidayItemIds: ['xmas_cloth_festive_cape', 'xmas_spec_aurora_cape'],
    priceIndefs: 400,
    priceUsd: 1.49,
    accentColor: '#eab308',
    icon: 'fa-vest',
    descEs: 'Capa animada personalizable en múltiples colores.',
    descEn: 'Flowing animated back cape with custom colors.',
  },
  {
    id: 'back_sheath',
    slot: 'backGear',
    value: 'sheath',
    nameEs: 'Katana Dorsal',
    nameEn: 'Back Katana',
    tier: 'vip_shop',
    shopItemId: 'acc_shadow_katana',
    mvpIncluded: true,
    priceIndefs: 350,
    priceUsd: 1.49,
    accentColor: '#dc2626',
    icon: 'fa-khanda',
    descEs: 'Vaina con katana cruzada a la espalda.',
    descEn: 'Sleek katana sheath worn across your back.',
  },
  {
    id: 'back_wings',
    slot: 'backGear',
    value: 'wings',
    nameEs: 'Alas de Hielo',
    nameEn: 'Crystal Wings',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_ice_wings'],
    priceCandyCoins: 110,
    accentColor: '#38bdf8',
    icon: 'fa-feather-pointed',
    descEs: 'Alas translúcidas luminosas con color editable.',
    descEn: 'Translucent glowing wings with color picker.',
  },
  {
    id: 'back_gift_sack',
    slot: 'backGear',
    value: 'gift_sack',
    nameEs: 'Saco de Regalos',
    nameEn: 'Gift Sack',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_acc_gift_sack'],
    priceCandyCoins: 85,
    accentColor: '#b91c1c',
    icon: 'fa-sack-dollar',
    descEs: 'Saco festivo escarlata lleno de cajas envueltas.',
    descEn: 'Festive red backpack bursting with wrapped gifts.',
  },
  {
    id: 'back_candy_jetpack',
    slot: 'backGear',
    value: 'candy_jetpack',
    nameEs: 'Propulsor Caramelo',
    nameEn: 'Candy Jetpack',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_acc_candy_jetpack'],
    priceCandyCoins: 165,
    accentColor: '#ef4444',
    icon: 'fa-rocket',
    descEs: 'Propulsor doble rayado con llamas festivas.',
    descEn: 'Dual candy-cane striped rocket pack.',
  },
  {
    id: 'back_holiday_wings',
    slot: 'backGear',
    value: 'holiday_wings',
    nameEs: 'Alas Doradas 2027',
    nameEn: 'Holiday 2027 Wings',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_spec_holiday_wings'],
    priceCandyCoins: 185,
    accentColor: '#f59e0b',
    icon: 'fa-feather',
    descEs: 'Alas ceremoniales rojas y doradas de Año Nuevo.',
    descEn: 'Ceremonial crimson-and-gold 2027 wings.',
  },

  // ================= ACCESSORY ITEM =================
  {
    id: 'acc_none',
    slot: 'accessoryItem',
    value: null,
    nameEs: 'Sin Accesorio',
    nameEn: 'No Accessory',
    tier: 'free',
    accentColor: '#71717a',
    icon: 'fa-ban',
    descEs: 'Sin adorno extra en cuello ni manos.',
    descEn: 'No extra neck or hand accessory.',
  },
  {
    id: 'acc_scarf_red',
    slot: 'accessoryItem',
    value: 'scarf_red',
    nameEs: 'Bufanda Polar',
    nameEn: 'Polar Scarf',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_scarf', 'xmas_free_candy_scarf'],
    priceCandyCoins: 30,
    accentColor: '#e11d48',
    icon: 'fa-scarf',
    descEs: 'Bufanda cálida escarlata y blanca alrededor del cuello.',
    descEn: 'Warm scarlet-and-white scarf wrapped around your neck.',
  },
  {
    id: 'acc_polar_charm',
    slot: 'accessoryItem',
    value: 'polar_charm',
    nameEs: 'Amuleto Polar',
    nameEn: 'Polar Charm',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_spec_freeze_charm'],
    priceCandyCoins: 160,
    accentColor: '#38bdf8',
    icon: 'fa-gem',
    descEs: 'Reliquia brillante turquesa en el pecho.',
    descEn: 'Glowing turquoise chest relic.',
  },
  {
    id: 'acc_winter_gloves',
    slot: 'accessoryItem',
    value: 'winter_gloves',
    nameEs: 'Guantes Nevados',
    nameEn: 'Snowy Gloves',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_cloth_winter_gloves'],
    priceCandyCoins: 25,
    accentColor: '#0ea5e9',
    icon: 'fa-mitten',
    descEs: 'Guantes térmicos blancos y celestes en ambas manos.',
    descEn: 'Insulated winter gloves visible on both hands.',
  },

  // ================= 3D PETS / COMPANIONS =================
  {
    id: 'pet_none',
    slot: 'petId',
    value: 'none',
    nameEs: 'Sin Mascota',
    nameEn: 'No Pet',
    tier: 'free',
    accentColor: '#71717a',
    icon: 'fa-ban',
    descEs: 'Sin compañero flotante equipado.',
    descEn: 'No floating companion equipped.',
  },
  {
    id: 'pet_cyber_drone',
    slot: 'petId',
    value: 'cyber_drone',
    nameEs: 'Mini Dron Explorador',
    nameEn: 'Mini Scout Drone',
    tier: 'free',
    accentColor: '#10b981',
    icon: 'fa-robot',
    descEs: 'Pequeño dron voxel gratuito de reconocimiento.',
    descEn: 'Free miniature floating voxel scout drone.',
  },
  {
    id: 'pet_ginger_buddy',
    slot: 'petId',
    value: 'ginger_buddy',
    nameEs: 'Galletín Jengibre',
    nameEn: 'Gingerbread Buddy',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_free_ginger_buddy_gift'],
    priceCandyCoins: 0,
    accentColor: '#b45309',
    icon: 'fa-cookie-bite',
    descEs: 'Compañero festivo de galleta de jengibre (Gratis en Tienda).',
    descEn: 'Festive gingerbread companion (Free in Holiday Shop).',
  },
  {
    id: 'pet_robin_bird',
    slot: 'petId',
    value: 'robin_bird',
    nameEs: 'Petirrojo Invernal',
    nameEn: 'Winter Robin',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_pet_robin'],
    priceCandyCoins: 80,
    accentColor: '#dc2626',
    icon: 'fa-dove',
    descEs: 'Pajarito rojo de invierno posado junto al hombro.',
    descEn: 'Tiny crimson-chested robin flying beside your shoulder.',
  },
  {
    id: 'pet_snowman_pet',
    slot: 'petId',
    value: 'snowman_pet',
    nameEs: 'Mini Muñeco Copito',
    nameEn: 'Mini Snowman Pet',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_pet_snowman'],
    priceCandyCoins: 95,
    accentColor: '#bae6fd',
    icon: 'fa-snowman',
    descEs: 'Compañero nevado con sombrero y bufanda festiva.',
    descEn: 'Floating mini snowman sporting top hat and scarf.',
  },
  {
    id: 'pet_reindeer_pet',
    slot: 'petId',
    value: 'reindeer_pet',
    nameEs: 'Mini Reno Rodolfo',
    nameEn: 'Baby Reindeer Pet',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_pet_reindeer'],
    priceCandyCoins: 130,
    accentColor: '#92400e',
    icon: 'fa-sleigh',
    descEs: 'Reno voxel volador de nariz brillante roja.',
    descEn: 'Flying voxel reindeer with glowing ruby nose.',
  },
  {
    id: 'pet_frost_fox',
    slot: 'petId',
    value: 'frost_fox',
    nameEs: 'Zorro Ártico',
    nameEn: 'Arctic Frost Fox',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_pet_frost_fox'],
    priceCandyCoins: 145,
    accentColor: '#38bdf8',
    icon: 'fa-paw',
    descEs: 'Compañero zorro blanco polar de ojos luminosos.',
    descEn: 'Polar snow fox floating beside you with cyan eyes.',
  },

  // ================= EMOTES =================
  {
    id: 'emote_idle',
    slot: 'emoteId',
    value: 'idle',
    nameEs: 'Normal',
    nameEn: 'Idle',
    tier: 'free',
    accentColor: '#71717a',
    icon: 'fa-person',
    descEs: 'Postura estándar relajada.',
    descEn: 'Standard relaxed stance.',
  },
  {
    id: 'emote_wave',
    slot: 'emoteId',
    value: 'wave',
    nameEs: 'Saludo',
    nameEn: 'Wave',
    tier: 'free',
    accentColor: '#38bdf8',
    icon: 'fa-hand',
    descEs: 'Saluda a amigos y otros jugadores.',
    descEn: 'Wave to friends and other players.',
  },
  {
    id: 'emote_holiday_cheer',
    slot: 'emoteId',
    value: 'holiday_cheer',
    nameEs: 'Fiesta',
    nameEn: 'Cheer',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_spec_sleigh_bell_emote'],
    priceCandyCoins: 65,
    accentColor: '#ec4899',
    icon: 'fa-hands-clapping',
    descEs: 'Animación festiva con ambos brazos en alto.',
    descEn: 'Festive celebration emote with raised arms.',
  },
  {
    id: 'emote_skate_pose',
    slot: 'emoteId',
    value: 'skate_pose',
    nameEs: 'Patín',
    nameEn: 'Skate',
    tier: 'candy_shop',
    holidayItemIds: ['xmas_tool_ice_skates_festive'],
    priceCandyCoins: 90,
    accentColor: '#0ea5e9',
    icon: 'fa-person-skating',
    descEs: 'Pose de patinaje invernal sobre hielo.',
    descEn: 'Winter ice skating glide pose.',
  },
];

export const ACCESSORIES_BY_ID: Record<string, AccessoryDef> = Object.fromEntries(
  ACCESSORIES_CATALOG.map((a) => [a.id, a])
);

export const VIP_SHOP_ACCESSORY_IDS = [
  'cape_royal',
  'acc_royal_crown',
  'acc_cyber_visor',
  'acc_tactical_goggles',
  'acc_shadow_katana',
  'acc_snow_beanie',
] as const;

export function findAccessoryDef(slot: AccessorySlotType, value: string | null | undefined): AccessoryDef | undefined {
  const norm =
    value === undefined
      ? slot === 'accessoryItem'
        ? null
        : slot === 'emoteId'
        ? 'idle'
        : 'none'
      : value;
  return ACCESSORIES_CATALOG.find((a) => a.slot === slot && a.value === norm);
}

export function isAccessoryOwned(def: AccessoryDef, ctx: AccessoryOwnershipContext): boolean {
  if (def.tier === 'free') return true;

  if (def.vipIncluded && ctx.vipActive) return true;
  if (def.mvpIncluded && ctx.mvpActive) return true;
  if (def.shopItemId && ctx.ownedShopItems.includes(def.shopItemId)) return true;
  if (def.shopItemId === 'acc_tactical_goggles' && ctx.ownedShopItems.includes('kit_explorer_pro')) return true;

  if (def.holidayItemIds && def.holidayItemIds.some((hid) => ctx.ownedHolidayItems.includes(hid))) {
    return true;
  }
  if (def.id === 'emote_skate_pose' && ctx.unlockedIceSkatesInWorld) {
    return true;
  }
  return false;
}

export function isAccessoryEquipped(def: AccessoryDef, customSkin: CustomCharacterConfig): boolean {
  switch (def.slot) {
    case 'gear':
      return (customSkin.gear || 'none') === def.value;
    case 'backGear':
      return (customSkin.backGear || 'none') === def.value;
    case 'accessoryItem':
      return (customSkin.accessoryItem ?? null) === def.value;
    case 'petId':
      return (customSkin.petId || 'none') === def.value;
    case 'emoteId':
      return (customSkin.emoteId || 'idle') === def.value;
  }
}

export function getAccessoryOwnershipState(def: AccessoryDef, ctx: AccessoryOwnershipContext): OwnershipState {
  const owned = isAccessoryOwned(def, ctx);
  if (!owned) return 'available';
  if (isAccessoryEquipped(def, ctx.customSkin)) return 'equipped';
  return 'owned';
}

export function getOwnershipLabel(state: OwnershipState, lang: string): string {
  if (state === 'equipped') return lang === 'es' ? 'Equipado' : 'Equipped';
  if (state === 'owned') return lang === 'es' ? 'Comprado' : 'Owned';
  return lang === 'es' ? 'Disponible' : 'Available';
}

/**
 * Preserves any previously-selected user customizations during migration while
 * cleaning up legacy unintended free cape defaults and avoiding locked state leaks.
 */
export function migrateAndReconcileCustomSkin(params: {
  customSkin: CustomCharacterConfig;
  vipActive: boolean;
  mvpActive: boolean;
  ownedShopItems: string[];
  ownedHolidayItems: string[];
  savedOutfits: SavedOutfit[];
}): {
  customSkin: CustomCharacterConfig;
  grandfatheredShopItems: string[];
  changed: boolean;
} {
  const { customSkin, vipActive, mvpActive, ownedShopItems, ownedHolidayItems, savedOutfits } = params;
  const grandfathered = new Set<string>(ownedShopItems);
  let changed = false;

  const hasAnyCapeUnlocked =
    grandfathered.has('cape_royal') ||
    ownedHolidayItems.includes('xmas_cloth_festive_cape') ||
    ownedHolidayItems.includes('xmas_spec_aurora_cape');

  // If user still had untouched old DEFAULT_CUSTOM_SKIN backGear: 'cape' (#7c3aed) without owning any cape,
  // switch the default to free 'backpack' so shop & customizer ownership agree 100%.
  let nextSkin: CustomCharacterConfig = { ...customSkin };
  if (nextSkin.backGear === 'cape' && !hasAnyCapeUnlocked) {
    // Check if user actually customized capeColor away from the old #7c3aed default
    if (nextSkin.capeColor && nextSkin.capeColor.toLowerCase() !== '#7c3aed') {
      // Preserve explicitly customized look from older version
      grandfathered.add('cape_royal');
      changed = true;
    } else {
      nextSkin.backGear = 'backpack';
      changed = true;
    }
  }

  // Grandfather any VIP-shop accessories already stored in saved outfits (data preservation)
  const usedValues = new Set<string>();
  if (nextSkin.gear) usedValues.add(`gear:${nextSkin.gear}`);
  if (nextSkin.backGear) usedValues.add(`backGear:${nextSkin.backGear}`);
  for (const outfit of savedOutfits) {
    if (outfit.customSkin?.gear) usedValues.add(`gear:${outfit.customSkin.gear}`);
    if (outfit.customSkin?.backGear) usedValues.add(`backGear:${outfit.customSkin.backGear}`);
  }

  // Do not accidentally treat old default crown/goggles/headphones unless saved in customSkin/outfits
  if (usedValues.has('gear:headphones') && !mvpActive && !grandfathered.has('acc_cyber_visor')) {
    grandfathered.add('acc_cyber_visor');
    changed = true;
  }
  if (usedValues.has('gear:crown') && !vipActive && !mvpActive && !ownedHolidayItems.includes('xmas_spec_north_star_halo')) {
    grandfathered.add('acc_royal_crown');
    changed = true;
  }
  if (usedValues.has('gear:goggles') && !vipActive && !mvpActive && !grandfathered.has('kit_explorer_pro')) {
    grandfathered.add('acc_tactical_goggles');
    changed = true;
  }
  if (usedValues.has('backGear:sheath') && !mvpActive && !grandfathered.has('acc_shadow_katana')) {
    grandfathered.add('acc_shadow_katana');
    changed = true;
  }

  return {
    customSkin: nextSkin,
    grandfatheredShopItems: Array.from(grandfathered),
    changed,
  };
}

export function sanitizeShopEquip(
  shopItemId: string,
  skin: CustomCharacterConfig
): Partial<CustomCharacterConfig> | null {
  switch (shopItemId) {
    case 'cape_royal':
      return { backGear: 'cape', capeColor: '#f59e0b' };
    case 'acc_royal_crown':
      return { gear: 'crown', accent: '#fbbf24' };
    case 'acc_cyber_visor':
      return { gear: 'headphones', accent: skin.accent || '#00ffcc' };
    case 'acc_tactical_goggles':
      return { gear: 'goggles' };
    case 'acc_shadow_katana':
      return { backGear: 'sheath' };
    case 'acc_snow_beanie':
      return { gear: 'snow_cap' };
    default:
      return null;
  }
}

export const STARTER_UNLOCKED_SKIN_IDS: readonly CharacterSkinId[] = [
  'cyber',
  'knight',
  'explorer',
  'mage',
  'classic',
  'shadow',
  'custom',
];

export const BLOCKS_WITH_NO_CONSUME = new Set<BlockType>([
  BlockType.AIR,
]);
