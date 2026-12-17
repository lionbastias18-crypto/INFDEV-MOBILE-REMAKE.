import { BlockType } from '../types';
import type { ChestSlotItem, FurnaceStateSnapshot } from './worldPersistence';

export interface SmeltingRecipe {
  id: string;
  input: BlockType;
  output: BlockType;
  name: string;
  category: 'ores' | 'food' | 'blocks';
}

export const SMELTING_RECIPES: SmeltingRecipe[] = [
  { id: 'smelt_raw_iron', input: BlockType.RAW_IRON, output: BlockType.IRON_INGOT, name: 'Lingote de Hierro', category: 'ores' },
  { id: 'smelt_iron_ore', input: BlockType.IRON_ORE, output: BlockType.IRON_INGOT, name: 'Lingote de Hierro (Mena)', category: 'ores' },
  { id: 'smelt_raw_gold', input: BlockType.RAW_GOLD, output: BlockType.GOLD_INGOT, name: 'Lingote de Oro', category: 'ores' },
  { id: 'smelt_gold_ore', input: BlockType.GOLD_ORE, output: BlockType.GOLD_INGOT, name: 'Lingote de Oro (Mena)', category: 'ores' },
  { id: 'smelt_raw_copper', input: BlockType.RAW_COPPER, output: BlockType.COPPER_INGOT, name: 'Lingote de Cobre', category: 'ores' },
  { id: 'smelt_copper_ore', input: BlockType.COPPER_ORE, output: BlockType.COPPER_INGOT, name: 'Lingote de Cobre (Mena)', category: 'ores' },
  { id: 'smelt_pork', input: BlockType.RAW_PORK, output: BlockType.COOKED_PORK, name: 'Chuleta Cocida', category: 'food' },
  { id: 'smelt_mutton', input: BlockType.RAW_MUTTON, output: BlockType.COOKED_MUTTON, name: 'Cordero Cocido', category: 'food' },
  { id: 'smelt_chicken', input: BlockType.RAW_CHICKEN, output: BlockType.COOKED_CHICKEN, name: 'Pollo Cocido', category: 'food' },
  { id: 'smelt_cobble', input: BlockType.COBBLESTONE, output: BlockType.STONE, name: 'Piedra Lisa', category: 'blocks' },
  { id: 'smelt_sand', input: BlockType.SAND, output: BlockType.GLASS, name: 'Cristal', category: 'blocks' },
  { id: 'smelt_log', input: BlockType.LOG, output: BlockType.CHARCOAL, name: 'Carbón Vegetal', category: 'blocks' },
  { id: 'smelt_cherry_log', input: BlockType.CHERRY_LOG, output: BlockType.CHARCOAL, name: 'Carbón Vegetal (Cerezo)', category: 'blocks' },
  { id: 'smelt_dark_log', input: BlockType.DARK_LOG, output: BlockType.CHARCOAL, name: 'Carbón Vegetal (Oscuro)', category: 'blocks' },
  { id: 'smelt_grey_log', input: BlockType.GREY_LOG, output: BlockType.CHARCOAL, name: 'Carbón Vegetal (Gris)', category: 'blocks' },
  { id: 'smelt_sugar_cane', input: BlockType.SUGAR_CANE, output: BlockType.SUGAR, name: 'Azúcar', category: 'food' },
  { id: 'smelt_netherrack', input: BlockType.NETHERRACK, output: BlockType.NETHER_BRICKS, name: 'Ladrillos del Nether', category: 'blocks' },
  { id: 'smelt_soul_sand', input: BlockType.SOUL_SAND, output: BlockType.GLASS, name: 'Cristal de Almas', category: 'blocks' },
  { id: 'smelt_pine_log', input: BlockType.PINE_LOG, output: BlockType.CHARCOAL, name: 'Carbón Vegetal (Pino)', category: 'blocks' },
  { id: 'smelt_frost_ice', input: BlockType.FROST_ICE, output: BlockType.ICE, name: 'Hielo Fundido', category: 'blocks' },
  { id: 'smelt_emerald_ore', input: BlockType.EMERALD_ORE, output: BlockType.EMERALD, name: 'Esmeralda (Mena)', category: 'ores' },
];

export const EMPTY_FURNACE_STATE: FurnaceStateSnapshot = {
  input: null,
  inputCount: 0,
  fuel: null,
  fuelCount: 0,
  output: null,
  outputCount: 0,
  progress: 0,
  burnLeft: 0,
  burnMax: 1,
  xpPending: 0,
};

export const MAX_CONTAINER_STACK = 64;
export const CHEST_SLOT_COUNT = 27;

export function createEmptyFurnaceState(): FurnaceStateSnapshot {
  return { ...EMPTY_FURNACE_STATE };
}

export function getSmeltingResult(input: BlockType): BlockType | null {
  const found = SMELTING_RECIPES.find((r) => r.input === input);
  return found ? found.output : null;
}

export function getFuelBurnPower(fuel: BlockType): number {
  if (fuel === BlockType.COAL || fuel === BlockType.CHARCOAL) return 8;
  if (fuel === BlockType.COAL_ORE) return 6;
  if (fuel === BlockType.BUCKET_LAVA || fuel === BlockType.LAVA) return 20;
  if (
    fuel === BlockType.LOG ||
    fuel === BlockType.CHERRY_LOG ||
    fuel === BlockType.DARK_LOG ||
    fuel === BlockType.GREY_LOG ||
    fuel === BlockType.PINE_LOG ||
    fuel === BlockType.WOOD ||
    fuel === BlockType.CHERRY_WOOD ||
    fuel === BlockType.GREY_WOOD
  ) {
    return 2;
  }
  if (fuel === BlockType.STICK || fuel === BlockType.SOUL_SAND) return 1;
  return 0;
}

export function isFurnaceFuel(fuel: BlockType): boolean {
  return getFuelBurnPower(fuel) > 0;
}

export function sanitizeItemBucket(bag: Record<number, number> | undefined | null): Record<number, number> {
  const clean: Record<number, number> = {};
  if (!bag || typeof bag !== 'object') return clean;
  for (const [k, v] of Object.entries(bag)) {
    const id = Number(k);
    const qty = Math.floor(Number(v));
    if (Number.isInteger(id) && id > 0 && Number.isFinite(qty) && qty > 0) {
      clean[id] = qty;
    }
  }
  return clean;
}

export function computeChestLootIfUnopened(
  key: string,
  edits?: Record<string, number> | null
): Record<number, number> {
  const colonIdx = key.indexOf(':');
  const rawCoord = colonIdx >= 0 ? key.slice(colonIdx + 1) : key;
  const dimPrefix = colonIdx >= 0 ? key.slice(0, colonIdx) : 'overworld';
  const editKey = dimPrefix === 'nether' ? `nether:${rawCoord}` : rawCoord;
  if (edits?.[editKey] === BlockType.CHEST) return {};
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = (n: number) => Math.abs((h >>> n) & 0xffff);
  const loot: Record<number, number> = {
    [BlockType.BREAD]: 1 + (u(0) % 3),
    [BlockType.APPLE]: 1 + (u(2) % 3),
    [BlockType.TORCH]: 2 + (u(4) % 5),
    [BlockType.COAL]: 2 + (u(6) % 4),
    [BlockType.STICK]: 2 + (u(8) % 4),
  };
  if (u(10) % 3 === 0) loot[BlockType.IRON_INGOT] = 1 + (u(12) % 3);
  if (u(14) % 4 === 0) loot[BlockType.GOLD_INGOT] = 1 + (u(1) % 2);
  if (u(5) % 3 === 0) loot[BlockType.EMERALD] = 1 + (u(7) % 3);
  if (u(3) % 6 === 0) loot[BlockType.ENDER_PEARL] = 1;
  return loot;
}

export function createEmptyChestSlots(): (ChestSlotItem | null)[] {
  return Array.from({ length: CHEST_SLOT_COUNT }, () => null);
}

export function sanitizeChestSlotArray(raw: unknown): (ChestSlotItem | null)[] {
  const slots = createEmptyChestSlots();
  if (!Array.isArray(raw)) return slots;
  for (let i = 0; i < Math.min(CHEST_SLOT_COUNT, raw.length); i++) {
    const entry = raw[i] as any;
    if (!entry || typeof entry !== 'object') continue;
    const id = Number(entry.id);
    const count = Math.floor(Number(entry.count));
    if (Number.isInteger(id) && id > 0 && Number.isFinite(count) && count > 0) {
      slots[i] = { id, count: Math.min(MAX_CONTAINER_STACK, count) };
    }
  }
  return slots;
}

export function hydrateChestSlotsFromInventory(
  bag: Record<number, number> | undefined | null
): (ChestSlotItem | null)[] {
  const slots = createEmptyChestSlots();
  const clean = sanitizeItemBucket(bag);
  const sortedIds = Object.keys(clean).map(Number).sort((a, b) => a - b);
  let cursor = 0;
  for (const id of sortedIds) {
    let remaining = clean[id];
    while (remaining > 0 && cursor < CHEST_SLOT_COUNT) {
      const take = Math.min(MAX_CONTAINER_STACK, remaining);
      slots[cursor++] = { id, count: take };
      remaining -= take;
    }
  }
  return slots;
}

export function syncChestInventoryFromSlots(
  slots: readonly (ChestSlotItem | null)[] | undefined | null
): Record<number, number> {
  const out: Record<number, number> = {};
  if (!Array.isArray(slots)) return out;
  for (let i = 0; i < Math.min(CHEST_SLOT_COUNT, slots.length); i++) {
    const entry = slots[i];
    if (!entry || !Number.isInteger(entry.id) || entry.id <= 0 || entry.count <= 0) continue;
    out[entry.id] = (out[entry.id] || 0) + Math.floor(entry.count);
  }
  return out;
}

export function depositItemIntoChestSlots(
  inv: Record<number, number>,
  slots: readonly (ChestSlotItem | null)[] | undefined,
  itemId: number,
  requestedAmount: number,
  isInfinite = false,
  targetSlotIndex?: number
): {
  nextInv: Record<number, number>;
  nextSlots: (ChestSlotItem | null)[];
  nextChest: Record<number, number>;
  moved: number;
} {
  const curSlots = sanitizeChestSlotArray(slots);
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  if (itemId <= 0 || safeReq <= 0) {
    return { nextInv: inv, nextSlots: curSlots, nextChest: syncChestInventoryFromSlots(curSlots), moved: 0 };
  }
  const available = isInfinite ? safeReq : Math.max(0, Math.floor(inv[itemId] || 0));
  let toMove = Math.min(available, safeReq);
  if (toMove <= 0) {
    return { nextInv: inv, nextSlots: curSlots, nextChest: syncChestInventoryFromSlots(curSlots), moved: 0 };
  }

  let moved = 0;

  // 1. Optional specific slot target
  if (
    typeof targetSlotIndex === 'number' &&
    Number.isInteger(targetSlotIndex) &&
    targetSlotIndex >= 0 &&
    targetSlotIndex < CHEST_SLOT_COUNT
  ) {
    const slot = curSlots[targetSlotIndex];
    if (!slot) {
      const add = Math.min(MAX_CONTAINER_STACK, toMove);
      curSlots[targetSlotIndex] = { id: itemId, count: add };
      moved += add;
      toMove -= add;
    } else if (slot.id === itemId && slot.count < MAX_CONTAINER_STACK) {
      const add = Math.min(MAX_CONTAINER_STACK - slot.count, toMove);
      curSlots[targetSlotIndex] = { id: itemId, count: slot.count + add };
      moved += add;
      toMove -= add;
    }
  }

  // 2. Stack onto existing matching slots
  for (let i = 0; i < CHEST_SLOT_COUNT && toMove > 0; i++) {
    const slot = curSlots[i];
    if (slot && slot.id === itemId && slot.count < MAX_CONTAINER_STACK) {
      const add = Math.min(MAX_CONTAINER_STACK - slot.count, toMove);
      curSlots[i] = { id: itemId, count: slot.count + add };
      moved += add;
      toMove -= add;
    }
  }

  // 3. Fill empty slots
  for (let i = 0; i < CHEST_SLOT_COUNT && toMove > 0; i++) {
    if (!curSlots[i]) {
      const add = Math.min(MAX_CONTAINER_STACK, toMove);
      curSlots[i] = { id: itemId, count: add };
      moved += add;
      toMove -= add;
    }
  }

  if (moved <= 0) {
    return { nextInv: inv, nextSlots: curSlots, nextChest: syncChestInventoryFromSlots(curSlots), moved: 0 };
  }

  const nextInv = { ...inv };
  if (!isInfinite) {
    const rem = available - moved;
    if (rem <= 0) delete nextInv[itemId];
    else nextInv[itemId] = rem;
  }

  return {
    nextInv,
    nextSlots: curSlots,
    nextChest: syncChestInventoryFromSlots(curSlots),
    moved,
  };
}

export function withdrawItemFromChestSlots(
  inv: Record<number, number>,
  slots: readonly (ChestSlotItem | null)[] | undefined,
  slotIndex: number,
  requestedAmount: number
): {
  nextInv: Record<number, number>;
  nextSlots: (ChestSlotItem | null)[];
  nextChest: Record<number, number>;
  item: number | null;
  moved: number;
} {
  const curSlots = sanitizeChestSlotArray(slots);
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= CHEST_SLOT_COUNT) {
    return { nextInv: inv, nextSlots: curSlots, nextChest: syncChestInventoryFromSlots(curSlots), item: null, moved: 0 };
  }
  const slot = curSlots[slotIndex];
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  if (!slot || slot.count <= 0 || safeReq <= 0) {
    return { nextInv: inv, nextSlots: curSlots, nextChest: syncChestInventoryFromSlots(curSlots), item: null, moved: 0 };
  }
  const move = Math.min(slot.count, safeReq);
  const remaining = slot.count - move;
  curSlots[slotIndex] = remaining > 0 ? { id: slot.id, count: remaining } : null;
  const nextInv = {
    ...inv,
    [slot.id]: (inv[slot.id] || 0) + move,
  };
  return {
    nextInv,
    nextSlots: curSlots,
    nextChest: syncChestInventoryFromSlots(curSlots),
    item: slot.id,
    moved: move,
  };
}

export function moveOrSwapChestSlot(
  slots: readonly (ChestSlotItem | null)[] | undefined,
  fromIndex: number,
  toIndex: number
): (ChestSlotItem | null)[] {
  const cur = sanitizeChestSlotArray(slots);
  if (
    fromIndex < 0 || fromIndex >= CHEST_SLOT_COUNT ||
    toIndex < 0 || toIndex >= CHEST_SLOT_COUNT ||
    fromIndex === toIndex
  ) {
    return cur;
  }
  const src = cur[fromIndex];
  const dst = cur[toIndex];
  if (!src) return cur;

  if (!dst) {
    cur[toIndex] = { ...src };
    cur[fromIndex] = null;
    return cur;
  }

  if (dst.id === src.id && dst.count < MAX_CONTAINER_STACK) {
    const transfer = Math.min(MAX_CONTAINER_STACK - dst.count, src.count);
    cur[toIndex] = { id: dst.id, count: dst.count + transfer };
    const rem = src.count - transfer;
    cur[fromIndex] = rem > 0 ? { id: src.id, count: rem } : null;
    return cur;
  }

  cur[toIndex] = { ...src };
  cur[fromIndex] = { ...dst };
  return cur;
}

export function splitChestSlotHalf(
  slots: readonly (ChestSlotItem | null)[] | undefined,
  fromIndex: number,
  preferredTargetIndex?: number
): (ChestSlotItem | null)[] {
  const cur = sanitizeChestSlotArray(slots);
  if (fromIndex < 0 || fromIndex >= CHEST_SLOT_COUNT) return cur;
  const src = cur[fromIndex];
  if (!src || src.count <= 1) return cur;

  let targetIdx =
    typeof preferredTargetIndex === 'number' &&
    preferredTargetIndex >= 0 &&
    preferredTargetIndex < CHEST_SLOT_COUNT &&
    preferredTargetIndex !== fromIndex &&
    (!cur[preferredTargetIndex] || (cur[preferredTargetIndex]!.id === src.id && cur[preferredTargetIndex]!.count < MAX_CONTAINER_STACK))
      ? preferredTargetIndex
      : -1;

  if (targetIdx < 0) {
    targetIdx = cur.findIndex((s, i) => i !== fromIndex && s === null);
  }
  if (targetIdx < 0) return cur;

  const half = Math.floor(src.count / 2);
  const existing = cur[targetIdx];
  const room = existing ? MAX_CONTAINER_STACK - existing.count : MAX_CONTAINER_STACK;
  const move = Math.min(half, room);
  if (move <= 0) return cur;

  cur[fromIndex] = { id: src.id, count: src.count - move };
  cur[targetIdx] = existing ? { id: src.id, count: existing.count + move } : { id: src.id, count: move };
  return cur;
}

export function sortChestSlots(
  slots: readonly (ChestSlotItem | null)[] | undefined
): (ChestSlotItem | null)[] {
  const totals = syncChestInventoryFromSlots(slots);
  return hydrateChestSlotsFromInventory(totals);
}

export function transferInventoryToChest(
  inv: Record<number, number>,
  chest: Record<number, number>,
  itemId: number,
  requestedAmount: number,
  isInfinite = false
): { nextInv: Record<number, number>; nextChest: Record<number, number>; moved: number } {
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  if (itemId <= 0 || safeReq <= 0) {
    return { nextInv: inv, nextChest: chest, moved: 0 };
  }
  const available = isInfinite ? safeReq : Math.max(0, Math.floor(inv[itemId] || 0));
  const move = Math.min(available, safeReq);
  if (move <= 0) {
    return { nextInv: inv, nextChest: chest, moved: 0 };
  }
  const nextInv = { ...inv };
  if (!isInfinite) {
    const rem = available - move;
    if (rem <= 0) delete nextInv[itemId];
    else nextInv[itemId] = rem;
  }
  const nextChest = sanitizeItemBucket({
    ...chest,
    [itemId]: (chest[itemId] || 0) + move,
  });
  return { nextInv, nextChest, moved: move };
}

export function transferChestToInventory(
  inv: Record<number, number>,
  chest: Record<number, number>,
  itemId: number,
  requestedAmount: number
): { nextInv: Record<number, number>; nextChest: Record<number, number>; moved: number } {
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  if (itemId <= 0 || safeReq <= 0) {
    return { nextInv: inv, nextChest: chest, moved: 0 };
  }
  const available = Math.max(0, Math.floor(chest[itemId] || 0));
  const move = Math.min(available, safeReq);
  if (move <= 0) {
    return { nextInv: inv, nextChest: chest, moved: 0 };
  }
  const nextChest = sanitizeItemBucket({
    ...chest,
    [itemId]: available - move,
  });
  const nextInv = {
    ...inv,
    [itemId]: (inv[itemId] || 0) + move,
  };
  return { nextInv, nextChest, moved: move };
}

export function quickStackMatchingToChest(
  inv: Record<number, number>,
  chest: Record<number, number>
): { nextInv: Record<number, number>; nextChest: Record<number, number>; movedTypesCount: number; totalMoved: number } {
  const nextInv = { ...inv };
  const nextChest = sanitizeItemBucket(chest);
  let movedTypesCount = 0;
  let totalMoved = 0;

  for (const [k, rawQty] of Object.entries(inv)) {
    const id = Number(k);
    const qty = Math.floor(Number(rawQty));
    if (id > 0 && qty > 0 && (nextChest[id] || 0) > 0) {
      nextChest[id] = (nextChest[id] || 0) + qty;
      delete nextInv[id];
      movedTypesCount++;
      totalMoved += qty;
    }
  }
  return { nextInv, nextChest, movedTypesCount, totalMoved };
}

export function loadFurnaceInput(
  inv: Record<number, number>,
  furnace: FurnaceStateSnapshot | undefined,
  itemId: BlockType,
  requestedAmount: number,
  isInfinite = false,
  now = Date.now()
): {
  ok: boolean;
  reason?: 'not_smeltable' | 'slot_occupied' | 'insufficient_items';
  nextInv: Record<number, number>;
  nextFurnace: FurnaceStateSnapshot;
  loaded: number;
} {
  const cur = furnace ? { ...furnace } : { ...EMPTY_FURNACE_STATE };
  if (!getSmeltingResult(itemId)) {
    return { ok: false, reason: 'not_smeltable', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  if (cur.input && cur.input !== itemId && cur.inputCount > 0) {
    return { ok: false, reason: 'slot_occupied', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  const avail = isInfinite ? safeReq : Math.max(0, Math.floor(inv[itemId] || 0));
  const room = Math.max(0, MAX_CONTAINER_STACK - (cur.inputCount || 0));
  const take = Math.min(avail, safeReq, room);
  if (take <= 0) {
    return { ok: false, reason: 'insufficient_items', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  const nextInv = { ...inv };
  if (!isInfinite) {
    const rem = avail - take;
    if (rem <= 0) delete nextInv[itemId];
    else nextInv[itemId] = rem;
  }
  const nextFurnace: FurnaceStateSnapshot = {
    ...cur,
    input: itemId,
    inputCount: (cur.inputCount || 0) + take,
    updatedAt: now,
  };
  return { ok: true, nextInv, nextFurnace, loaded: take };
}

export function loadFurnaceFuel(
  inv: Record<number, number>,
  furnace: FurnaceStateSnapshot | undefined,
  fuelId: BlockType,
  requestedAmount: number,
  isInfinite = false,
  now = Date.now()
): {
  ok: boolean;
  reason?: 'invalid_fuel' | 'slot_occupied' | 'insufficient_items';
  nextInv: Record<number, number>;
  nextFurnace: FurnaceStateSnapshot;
  loaded: number;
} {
  const cur = furnace ? { ...furnace } : { ...EMPTY_FURNACE_STATE };
  if (!isFurnaceFuel(fuelId)) {
    return { ok: false, reason: 'invalid_fuel', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  if (cur.fuel && cur.fuel !== fuelId && cur.fuelCount > 0) {
    return { ok: false, reason: 'slot_occupied', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  const safeReq = Math.max(0, Math.floor(requestedAmount));
  const avail = isInfinite ? safeReq : Math.max(0, Math.floor(inv[fuelId] || 0));
  const room = Math.max(0, MAX_CONTAINER_STACK - (cur.fuelCount || 0));
  const take = Math.min(avail, safeReq, room);
  if (take <= 0) {
    return { ok: false, reason: 'insufficient_items', nextInv: inv, nextFurnace: cur, loaded: 0 };
  }
  const nextInv = { ...inv };
  if (!isInfinite) {
    const rem = avail - take;
    if (rem <= 0) delete nextInv[fuelId];
    else nextInv[fuelId] = rem;
  }
  const nextFurnace: FurnaceStateSnapshot = {
    ...cur,
    fuel: fuelId,
    fuelCount: (cur.fuelCount || 0) + take,
    updatedAt: now,
  };
  return { ok: true, nextInv, nextFurnace, loaded: take };
}

export function takeFurnaceInput(
  inv: Record<number, number>,
  furnace: FurnaceStateSnapshot | undefined,
  now = Date.now()
): {
  ok: boolean;
  nextInv: Record<number, number>;
  nextFurnace: FurnaceStateSnapshot;
  item: BlockType | null;
  taken: number;
} {
  const cur = furnace ? { ...furnace } : { ...EMPTY_FURNACE_STATE };
  if (!cur.input || cur.inputCount <= 0) {
    return { ok: false, nextInv: inv, nextFurnace: cur, item: null, taken: 0 };
  }
  const item = cur.input as BlockType;
  const qty = cur.inputCount;
  const nextInv = { ...inv, [item]: (inv[item] || 0) + qty };
  const nextFurnace: FurnaceStateSnapshot = {
    ...cur,
    input: null,
    inputCount: 0,
    progress: 0,
    updatedAt: now,
  };
  return { ok: true, nextInv, nextFurnace, item, taken: qty };
}

export function takeFurnaceFuel(
  inv: Record<number, number>,
  furnace: FurnaceStateSnapshot | undefined,
  now = Date.now()
): {
  ok: boolean;
  nextInv: Record<number, number>;
  nextFurnace: FurnaceStateSnapshot;
  item: BlockType | null;
  taken: number;
} {
  const cur = furnace ? { ...furnace } : { ...EMPTY_FURNACE_STATE };
  if (!cur.fuel || cur.fuelCount <= 0) {
    return { ok: false, nextInv: inv, nextFurnace: cur, item: null, taken: 0 };
  }
  const item = cur.fuel as BlockType;
  const qty = cur.fuelCount;
  const nextInv = { ...inv, [item]: (inv[item] || 0) + qty };
  const nextFurnace: FurnaceStateSnapshot = {
    ...cur,
    fuel: null,
    fuelCount: 0,
    updatedAt: now,
  };
  return { ok: true, nextInv, nextFurnace, item, taken: qty };
}

export function getSmeltingXpReward(input: BlockType | number | null, output: BlockType | number | null): number {
  if (output === BlockType.EMERALD || input === BlockType.EMERALD_ORE) return 9;
  if (output === BlockType.GOLD_INGOT || input === BlockType.GOLD_ORE || input === BlockType.RAW_GOLD) return 7;
  if (output === BlockType.IRON_INGOT || input === BlockType.IRON_ORE || input === BlockType.RAW_IRON) return 5;
  if (output === BlockType.COPPER_INGOT) return 4;
  return 3;
}

export function collectFurnaceOutput(
  inv: Record<number, number>,
  furnace: FurnaceStateSnapshot | undefined,
  now = Date.now()
): {
  ok: boolean;
  nextInv: Record<number, number>;
  nextFurnace: FurnaceStateSnapshot;
  item: BlockType | null;
  collected: number;
  xpEarned: number;
} {
  const cur = furnace ? { ...furnace } : { ...EMPTY_FURNACE_STATE };
  if (!cur.output || cur.outputCount <= 0) {
    return { ok: false, nextInv: inv, nextFurnace: cur, item: null, collected: 0, xpEarned: 0 };
  }
  const item = cur.output as BlockType;
  const qty = cur.outputCount;
  const trackedXp = typeof cur.xpPending === 'number' && Number.isFinite(cur.xpPending) && cur.xpPending > 0
    ? Math.floor(cur.xpPending)
    : 0;
  const nextInv = { ...inv, [item]: (inv[item] || 0) + qty };
  const nextFurnace: FurnaceStateSnapshot = {
    ...cur,
    output: null,
    outputCount: 0,
    xpPending: 0,
    updatedAt: now,
  };
  return { ok: true, nextInv, nextFurnace, item, collected: qty, xpEarned: trackedXp };
}

export function canFurnaceSmelt(f: FurnaceStateSnapshot | undefined | null): boolean {
  if (!f || !f.input || f.inputCount <= 0) return false;
  const out = getSmeltingResult(f.input as BlockType);
  if (!out) return false;
  if (f.output && f.output !== out) return false;
  if ((f.outputCount || 0) >= MAX_CONTAINER_STACK) return false;
  return f.burnLeft > 0 || Boolean(f.fuel && f.fuelCount > 0 && isFurnaceFuel(f.fuel as BlockType));
}

export function tickAllFurnaces(
  prevMap: Record<string, FurnaceStateSnapshot>,
  now = Date.now()
): {
  nextMap: Record<string, FurnaceStateSnapshot>;
  changed: boolean;
  completedCount: number;
  emptyBucketsEarned: number;
} {
  let changed = false;
  let completedCount = 0;
  let emptyBucketsEarned = 0;
  const nextMap: Record<string, FurnaceStateSnapshot> = { ...prevMap };

  for (const [fKey, f] of Object.entries(prevMap)) {
    if (!f || !f.input || f.inputCount <= 0) {
      if (f && f.progress !== 0) {
        nextMap[fKey] = { ...f, progress: 0, updatedAt: now };
        changed = true;
      }
      continue;
    }

    const outType = getSmeltingResult(f.input as BlockType);
    const outputBlocked =
      !outType ||
      (f.output !== null && f.output !== outType && (f.outputCount || 0) > 0) ||
      (f.outputCount || 0) >= MAX_CONTAINER_STACK;

    if (outputBlocked) {
      if (f.progress !== 0) {
        nextMap[fKey] = { ...f, progress: 0, updatedAt: now };
        changed = true;
      }
      continue;
    }

    const cur = { ...f };
    if (cur.burnLeft <= 0) {
      if (!cur.fuel || cur.fuelCount <= 0) {
        if (cur.progress !== 0) {
          cur.progress = 0;
          cur.updatedAt = now;
          nextMap[fKey] = cur;
          changed = true;
        }
        continue;
      }
      const power = getFuelBurnPower(cur.fuel as BlockType);
      if (power <= 0) continue;
      const consumedFuel = cur.fuel;
      cur.burnLeft = power;
      cur.burnMax = power;
      cur.fuelCount = Math.max(0, cur.fuelCount - 1);
      if (cur.fuelCount <= 0) {
        if (consumedFuel === BlockType.BUCKET_LAVA) {
          emptyBucketsEarned += 1;
        }
        cur.fuel = null;
      }
      cur.updatedAt = now;
      nextMap[fKey] = cur;
      changed = true;
      continue;
    }

    const nextProg = (cur.progress || 0) + 25;
    if (nextProg >= 100) {
      const finishedInput = cur.input;
      cur.inputCount = Math.max(0, cur.inputCount - 1);
      if (cur.inputCount <= 0) cur.input = null;
      cur.output = outType;
      cur.outputCount = (cur.outputCount || 0) + 1;
      cur.burnLeft = Math.max(0, cur.burnLeft - 1);
      cur.progress = 0;
      cur.xpPending = (cur.xpPending || 0) + getSmeltingXpReward(finishedInput, outType);
      completedCount += 1;
    } else {
      cur.progress = nextProg;
    }
    cur.updatedAt = now;
    nextMap[fKey] = cur;
    changed = true;
  }

  return { nextMap, changed, completedCount, emptyBucketsEarned };
}

export function extractChestContentsOnBreak(
  chests: Record<string, Record<number, number>>,
  chestKey: string
): {
  recoveredItems: Record<number, number>;
  nextChests: Record<string, Record<number, number>>;
} {
  const existing = chests[chestKey];
  if (!existing) {
    return { recoveredItems: {}, nextChests: chests };
  }
  const nextChests = { ...chests };
  delete nextChests[chestKey];
  return { recoveredItems: sanitizeItemBucket(existing), nextChests };
}

export function extractFurnaceContentsOnBreak(
  furnaces: Record<string, FurnaceStateSnapshot>,
  furnaceKey: string
): {
  recoveredItems: Record<number, number>;
  nextFurnaces: Record<string, FurnaceStateSnapshot>;
} {
  const existing = furnaces[furnaceKey];
  if (!existing) {
    return { recoveredItems: {}, nextFurnaces: furnaces };
  }
  const recovered: Record<number, number> = {};
  if (existing.input && existing.inputCount > 0) {
    recovered[existing.input] = (recovered[existing.input] || 0) + existing.inputCount;
  }
  if (existing.fuel && existing.fuelCount > 0) {
    recovered[existing.fuel] = (recovered[existing.fuel] || 0) + existing.fuelCount;
  }
  if (existing.output && existing.outputCount > 0) {
    recovered[existing.output] = (recovered[existing.output] || 0) + existing.outputCount;
  }
  const nextFurnaces = { ...furnaces };
  delete nextFurnaces[furnaceKey];
  return { recoveredItems: sanitizeItemBucket(recovered), nextFurnaces };
}
