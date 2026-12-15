import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

export interface ServerProductDefinition {
  id: string;
  name: string;
  priceUsd: number;
  priceIndefs?: number;
  indefGrant?: number;
  consumable?: boolean;
  grantsVip?: boolean;
  grantsMvp?: boolean;
  grantsWorldsPass?: boolean;
  grantsRealmPlan?: "basic" | "plus";
}

export const SERVER_PRODUCT_CATALOG: Record<string, ServerProductDefinition> = {
  indef_500: { id: "indef_500", name: "500 Indefs", priceUsd: 1.99, indefGrant: 500, consumable: true },
  indef_1500: { id: "indef_1500", name: "1,500 Indefs (+200 Bonus)", priceUsd: 4.99, indefGrant: 1700, consumable: true },
  indef_4000: { id: "indef_4000", name: "4,000 Indefs (+800 Bonus)", priceUsd: 9.99, indefGrant: 4800, consumable: true },
  indef_10000: { id: "indef_10000", name: "10,000 Indefs (+2,500 Bonus)", priceUsd: 19.99, indefGrant: 12500, consumable: true },
  vip_pass: { id: "vip_pass", name: "Pase VIP Dorado", priceUsd: 4.99, priceIndefs: 1200, grantsVip: true, grantsWorldsPass: true },
  mvp_plus: { id: "mvp_plus", name: "Rango MVP+ Supremo", priceUsd: 7.99, priceIndefs: 2200, grantsVip: true, grantsMvp: true, grantsWorldsPass: true },
  aquatic_vip: { id: "aquatic_vip", name: "Aletas & Branquias Poseidón", priceUsd: 2.49, priceIndefs: 550 },
  unlocked_worlds: { id: "unlocked_worlds", name: "Mundos Ilimitados", priceUsd: 2.99, priceIndefs: 750, grantsWorldsPass: true },
  realm_basic: { id: "realm_basic", name: "Realm Básico (2 Amigos · 3 Mundos)", priceUsd: 0, priceIndefs: 0, grantsRealmPlan: "basic" },
  realm_plus: { id: "realm_plus", name: "Realm Plus (4 Amigos · 6 Mundos)", priceUsd: 0.99, priceIndefs: 150, grantsRealmPlan: "plus" },
  skin_dragon: { id: "skin_dragon", name: "Skin 3D: Dragón Carmesí", priceUsd: 2.49, priceIndefs: 650 },
  skin_angel: { id: "skin_angel", name: "Skin 3D: Arcángel Celestial", priceUsd: 2.99, priceIndefs: 800 },
  skin_titan: { id: "skin_titan", name: "Skin 3D: Titán Esmeralda", priceUsd: 2.49, priceIndefs: 650 },
  skin_poseidon: { id: "skin_poseidon", name: "Skin 3D: Señor de los Mares", priceUsd: 2.99, priceIndefs: 780 },
  skin_obsidian: { id: "skin_obsidian", name: "Skin 3D: Monarca Obsidiana", priceUsd: 3.49, priceIndefs: 950 },
  kit_builder: { id: "kit_builder", name: "Kit Maestro Constructor", priceUsd: 1.99, priceIndefs: 450 },
  kit_explorer_pro: { id: "kit_explorer_pro", name: "Kit Diamante & Explorador", priceUsd: 2.49, priceIndefs: 600 },
  kit_aquatic_starter: { id: "kit_aquatic_starter", name: "Kit Marino Constructor", priceUsd: 1.49, priceIndefs: 350 },
  cape_royal: { id: "cape_royal", name: "Capa Real Dorada + Aura", priceUsd: 1.49, priceIndefs: 400 },
  acc_royal_crown: { id: "acc_royal_crown", name: "Corona Real de Zafiro", priceUsd: 1.49, priceIndefs: 320 },
  acc_cyber_visor: { id: "acc_cyber_visor", name: "Visor Cyber Neón", priceUsd: 0.99, priceIndefs: 220 },
  acc_tactical_goggles: { id: "acc_tactical_goggles", name: "Gafas Tácticas de Exploración", priceUsd: 0.99, priceIndefs: 200 },
  acc_shadow_katana: { id: "acc_shadow_katana", name: "Katana Dorsal Sombría", priceUsd: 1.49, priceIndefs: 350 },
  acc_snow_beanie: { id: "acc_snow_beanie", name: "Gorro Polar Glaciar", priceUsd: 0.99, priceIndefs: 180 },
};

export type PaymentMethodId = "card" | "paypal" | "indefs" | "pay_api" | "free";

export interface VerifiedPurchaseRecord {
  id: string;
  idempotencyKey: string;
  accountKey: string;
  productId: string;
  productName: string;
  price: number;
  currency: "USD" | "INDEF" | "FREE";
  paymentMethod: string;
  indefAmount: number;
  timestamp: number;
  status: "completed" | "refunded";
  serverVerified: boolean;
  receiptSignature: string;
  refundedAt?: number;
  refundReason?: string;
}

export interface VerifyPaymentInput {
  accountKey: string;
  productId: string;
  method: PaymentMethodId;
  idempotencyKey: string;
  clientClaimedPrice?: number;
  clientIndefBalance?: number;
  clientHasVip?: boolean;
  clientHasMvp?: boolean;
  cardLast4?: string;
  cardDigits?: string;
  cardExpiry?: string;
  paypalEmail?: string;
}

export interface VerifyPaymentResult {
  ok: boolean;
  statusCode: number;
  duplicate?: boolean;
  error?: string;
  receipt?: VerifiedPurchaseRecord;
  entitlements?: {
    ownedItems: string[];
    vipActive: boolean;
    mvpActive: boolean;
    unlockedWorldsPass: boolean;
    realmPlan: "none" | "basic" | "plus";
    indefDelta: number;
    authoritativePrice: number;
    authoritativeCurrency: "USD" | "INDEF" | "FREE";
  };
}

const EPHEMERAL_RECEIPT_SECRET = crypto.randomBytes(32).toString("hex");

function getReceiptSigningSecret(): string {
  return process.env.PAYMENT_RECEIPT_SECRET?.trim() || process.env.GAME_SESSION_SECRET?.trim() || EPHEMERAL_RECEIPT_SECRET;
}

export function isValidLuhnDigits(digits: string): boolean {
  const clean = String(digits || "").replace(/\D+/g, "");
  if (clean.length < 13 || clean.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = clean.length - 1; i >= 0; i--) {
    let n = parseInt(clean.charAt(i), 10);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function isValidCardExpiry(expiry: string): boolean {
  const m = String(expiry || "").trim().match(/^(\d{2})\/(\d{2})$/);
  if (!m) return false;
  const mm = parseInt(m[1], 10);
  const yy = 2000 + parseInt(m[2], 10);
  if (mm < 1 || mm > 12) return false;
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  return yy > curYear || (yy === curYear && mm >= curMonth);
}

function signReceipt(payload: {
  id: string;
  accountKey: string;
  productId: string;
  price: number;
  currency: string;
  timestamp: number;
}): string {
  const h = crypto.createHmac("sha256", getReceiptSigningSecret());
  h.update(`${payload.id}|${payload.accountKey}|${payload.productId}|${payload.price}|${payload.currency}|${payload.timestamp}`);
  return h.digest("hex");
}

interface AccountEntitlementLedger {
  ownedItems: string[];
  vipActive: boolean;
  mvpActive: boolean;
  unlockedWorldsPass: boolean;
  realmPlan: "none" | "basic" | "plus";
}

interface PersistedLedgerSnapshot {
  transactionsById: Record<string, VerifiedPurchaseRecord>;
  idempotencyIndex: Record<string, string>;
  accountEntitlements: Record<string, AccountEntitlementLedger>;
}

export class PaymentAuthorityStore {
  private readonly ledgerFilePath: string | null;
  private transactionsById = new Map<string, VerifiedPurchaseRecord>();
  private idempotencyIndex = new Map<string, string>();
  private accountEntitlements = new Map<string, AccountEntitlementLedger>();

  constructor(ledgerFilePath?: string | null) {
    this.ledgerFilePath =
      ledgerFilePath === null
        ? null
        : ledgerFilePath || path.join(ROOT_DIR, "data", "payments-ledger.json");
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.ledgerFilePath) return;
    try {
      if (!fs.existsSync(this.ledgerFilePath)) return;
      const raw = fs.readFileSync(this.ledgerFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedLedgerSnapshot>;
      if (parsed.transactionsById && typeof parsed.transactionsById === "object") {
        for (const [k, v] of Object.entries(parsed.transactionsById)) {
          this.transactionsById.set(k, v);
        }
      }
      if (parsed.idempotencyIndex && typeof parsed.idempotencyIndex === "object") {
        for (const [k, v] of Object.entries(parsed.idempotencyIndex)) {
          this.idempotencyIndex.set(k, v);
        }
      }
      if (parsed.accountEntitlements && typeof parsed.accountEntitlements === "object") {
        for (const [k, v] of Object.entries(parsed.accountEntitlements)) {
          this.accountEntitlements.set(k, v);
        }
      }
    } catch {
      // Fall back to in-memory ledger cleanly if disk file is unreadably corrupted or read-only
    }
  }

  private persistToDisk(): void {
    if (!this.ledgerFilePath) return;
    try {
      const dir = path.dirname(this.ledgerFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const snapshot: PersistedLedgerSnapshot = {
        transactionsById: Object.fromEntries(this.transactionsById.entries()),
        idempotencyIndex: Object.fromEntries(this.idempotencyIndex.entries()),
        accountEntitlements: Object.fromEntries(this.accountEntitlements.entries()),
      };
      const tmp = `${this.ledgerFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
      fs.renameSync(tmp, this.ledgerFilePath);
    } catch {
      // Ignore read-only filesystem errors cleanly while preserving in-memory ledger
    }
  }

  private getOrCreateEntitlements(accountKey: string): AccountEntitlementLedger {
    let entry = this.accountEntitlements.get(accountKey);
    if (!entry) {
      entry = {
        ownedItems: [],
        vipActive: false,
        mvpActive: false,
        unlockedWorldsPass: false,
        realmPlan: "none",
      };
      this.accountEntitlements.set(accountKey, entry);
    }
    return entry;
  }

  public computeEffectiveIndefPrice(
    basePriceIndefs: number | undefined,
    ent: AccountEntitlementLedger,
    clientHasVip?: boolean,
    clientHasMvp?: boolean
  ): number | undefined {
    if (typeof basePriceIndefs !== "number" || basePriceIndefs <= 0) return basePriceIndefs;
    const isMvp = ent.mvpActive || Boolean(clientHasMvp);
    const isVip = ent.vipActive || Boolean(clientHasVip);
    const discountRate = isMvp ? 0.75 : isVip ? 0.8 : 1;
    return Math.max(1, Math.round(basePriceIndefs * discountRate));
  }

  public verifyAndExecutePurchase(input: VerifyPaymentInput): VerifyPaymentResult {
    const cleanAccountKey = String(input.accountKey || "").trim().slice(0, 128);
    if (!cleanAccountKey) {
      return { ok: false, statusCode: 400, error: "Invalid account identity" };
    }

    const idemp = String(input.idempotencyKey || "").trim().slice(0, 128);
    if (!idemp || idemp.length < 6) {
      return { ok: false, statusCode: 400, error: "Missing or invalid idempotency key" };
    }

    const compositeIdempKey = `${cleanAccountKey}::${idemp}`;
    const existingTxId = this.idempotencyIndex.get(compositeIdempKey);
    if (existingTxId) {
      const existingRec = this.transactionsById.get(existingTxId);
      const ent = this.getOrCreateEntitlements(cleanAccountKey);
      return {
        ok: true,
        statusCode: 200,
        duplicate: true,
        receipt: existingRec,
        entitlements: {
          ...ent,
          indefDelta: 0,
          authoritativePrice: existingRec?.price ?? 0,
          authoritativeCurrency: existingRec?.currency ?? "USD",
        },
      };
    }

    const product = SERVER_PRODUCT_CATALOG[String(input.productId || "").trim()];
    if (!product) {
      return { ok: false, statusCode: 404, error: "Product not found in authoritative server catalog" };
    }

    const ent = this.getOrCreateEntitlements(cleanAccountKey);

    if (!product.consumable && ent.ownedItems.includes(product.id)) {
      return {
        ok: false,
        statusCode: 409,
        error: "Item already owned on verified ledger (duplicate purchase prevented)",
      };
    }

    let authoritativeCurrency: "USD" | "INDEF" | "FREE" = "USD";
    let authoritativePrice = product.priceUsd;
    let methodLabel = "Verified Card";
    let indefCost = 0;

    if (input.method === "free") {
      if (product.priceUsd !== 0) {
        return { ok: false, statusCode: 403, error: "Product is not eligible for free activation" };
      }
      authoritativeCurrency = "FREE";
      authoritativePrice = 0;
      methodLabel = "Free Activation";
    } else if (input.method === "indefs") {
      if (typeof product.priceIndefs !== "number" || product.priceIndefs <= 0) {
        return { ok: false, statusCode: 400, error: "Product cannot be purchased with Indefs" };
      }
      const computedCost = this.computeEffectiveIndefPrice(
        product.priceIndefs,
        ent,
        input.clientHasVip,
        input.clientHasMvp
      )!;
      const clientBalance = typeof input.clientIndefBalance === "number" ? input.clientIndefBalance : 0;
      if (clientBalance < computedCost) {
        return {
          ok: false,
          statusCode: 402,
          error: `Insufficient Indefs balance (required: ${computedCost})`,
        };
      }
      authoritativeCurrency = "INDEF";
      authoritativePrice = computedCost;
      indefCost = computedCost;
      methodLabel = "Indef Wallet";
    } else if (input.method === "card") {
      const digits = String(input.cardDigits || "").replace(/\D+/g, "");
      if (digits && !isValidLuhnDigits(digits)) {
        return { ok: false, statusCode: 400, error: "Invalid card number checksum" };
      }
      if (!digits && !/^\d{4}$/.test(String(input.cardLast4 || ""))) {
        return { ok: false, statusCode: 400, error: "Missing verified card payment token or digits" };
      }
      if (input.cardExpiry && !isValidCardExpiry(input.cardExpiry)) {
        return { ok: false, statusCode: 400, error: "Card expired or invalid expiry format" };
      }
      methodLabel = `Card •••• ${digits ? digits.slice(-4) : input.cardLast4}`;
    } else if (input.method === "paypal") {
      const ppEmail = String(input.paypalEmail || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ppEmail)) {
        return { ok: false, statusCode: 400, error: "Invalid PayPal email" };
      }
      methodLabel = "PayPal";
    } else if (input.method === "pay_api") {
      methodLabel = "Express Pay";
    } else {
      return { ok: false, statusCode: 400, error: "Unsupported payment method" };
    }

    if (
      typeof input.clientClaimedPrice === "number" &&
      Math.abs(input.clientClaimedPrice - authoritativePrice) > 0.05 &&
      input.method !== "indefs"
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: "Client price mismatch against authoritative server catalog",
      };
    }

    const timestamp = Date.now();
    const txId = `TX-${timestamp.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const receiptSignature = signReceipt({
      id: txId,
      accountKey: cleanAccountKey,
      productId: product.id,
      price: authoritativePrice,
      currency: authoritativeCurrency,
      timestamp,
    });

    const receipt: VerifiedPurchaseRecord = {
      id: txId,
      idempotencyKey: idemp,
      accountKey: cleanAccountKey,
      productId: product.id,
      productName: product.name,
      price: authoritativePrice,
      currency: authoritativeCurrency,
      paymentMethod: methodLabel,
      indefAmount: product.indefGrant || 0,
      timestamp,
      status: "completed",
      serverVerified: true,
      receiptSignature,
    };

    if (!ent.ownedItems.includes(product.id)) {
      ent.ownedItems.push(product.id);
    }
    if (product.grantsVip) ent.vipActive = true;
    if (product.grantsMvp) {
      ent.mvpActive = true;
      ent.vipActive = true;
    }
    if (product.grantsWorldsPass || product.grantsVip) {
      ent.unlockedWorldsPass = true;
    }
    if (product.grantsRealmPlan === "plus") {
      ent.realmPlan = "plus";
    } else if (product.grantsRealmPlan === "basic" && ent.realmPlan === "none") {
      ent.realmPlan = "basic";
    }

    this.transactionsById.set(txId, receipt);
    this.idempotencyIndex.set(compositeIdempKey, txId);
    this.persistToDisk();

    const indefDelta = (product.indefGrant || 0) - indefCost;
    return {
      ok: true,
      statusCode: 200,
      receipt,
      entitlements: {
        ownedItems: [...ent.ownedItems],
        vipActive: ent.vipActive,
        mvpActive: ent.mvpActive,
        unlockedWorldsPass: ent.unlockedWorldsPass,
        realmPlan: ent.realmPlan,
        indefDelta,
        authoritativePrice,
        authoritativeCurrency,
      },
    };
  }

  public refundPurchase(accountKey: string, txId: string, reason = "User/admin requested refund"): {
    ok: boolean;
    statusCode: number;
    error?: string;
    receipt?: VerifiedPurchaseRecord;
    entitlements?: AccountEntitlementLedger;
  } {
    const rec = this.transactionsById.get(txId);
    if (!rec) {
      return { ok: false, statusCode: 404, error: "Transaction not found" };
    }
    if (rec.accountKey !== accountKey) {
      return { ok: false, statusCode: 403, error: "Transaction belongs to another account" };
    }
    if (rec.status === "refunded") {
      return { ok: false, statusCode: 409, error: "Transaction already refunded" };
    }

    rec.status = "refunded";
    rec.refundedAt = Date.now();
    rec.refundReason = String(reason || "").slice(0, 160);

    const ent = this.getOrCreateEntitlements(accountKey);
    const product = SERVER_PRODUCT_CATALOG[rec.productId];
    if (product && !product.consumable) {
      ent.ownedItems = ent.ownedItems.filter((id) => id !== product.id);
      if (product.grantsMvp) {
        ent.mvpActive = false;
      }
      if (product.grantsVip && !ent.ownedItems.includes("mvp_plus") && !ent.ownedItems.includes("vip_pass")) {
        ent.vipActive = false;
      }
      if (product.grantsWorldsPass && !ent.vipActive && !ent.ownedItems.includes("unlocked_worlds")) {
        ent.unlockedWorldsPass = false;
      }
      if (product.grantsRealmPlan === "plus" && !ent.ownedItems.includes("realm_plus")) {
        ent.realmPlan = ent.ownedItems.includes("realm_basic") ? "basic" : "none";
      }
    }

    this.persistToDisk();
    return {
      ok: true,
      statusCode: 200,
      receipt: rec,
      entitlements: { ...ent },
    };
  }

  public getHistoryForAccount(accountKey: string): VerifiedPurchaseRecord[] {
    return Array.from(this.transactionsById.values())
      .filter((r) => r.accountKey === accountKey)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 50);
  }
}

export const paymentStore = new PaymentAuthorityStore();
