// Authorized owner identification using SHA-256 email digest & UID — NEVER stores plaintext email in client/server source

export const AUTHORIZED_OWNER_EMAIL_SHA256 =
  "86a0f19bbbebfdce29eb2952c26b115738cd3562af8d6565de61ce67770235d8";

let cachedOwnerUid: string | null = null;

export function getBoundOwnerUid(): string | null {
  if (typeof process !== "undefined" && process.env?.OWNER_UID?.trim()) {
    return process.env.OWNER_UID.trim();
  }
  return cachedOwnerUid;
}

export function setBoundOwnerUid(uid: string | null | undefined): void {
  const clean = typeof uid === "string" ? uid.trim() : "";
  if (clean) {
    cachedOwnerUid = clean;
  }
}

export async function sha256HexClient(input: string): Promise<string> {
  const normalized = String(input || "").trim().toLowerCase();
  if (!normalized) return "";
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return "";
}

export async function isVerifiedOwnerEmailAsync(
  email: string | null | undefined,
  emailVerified = true
): Promise<boolean> {
  if (!emailVerified || !email) return false;
  const hex = await sha256HexClient(email);
  return hex.length === 64 && hex === AUTHORIZED_OWNER_EMAIL_SHA256;
}

export type AssignableRole = "user" | "mod" | "staff";
export type EffectiveAccountRole = AssignableRole | "owner";

export function isAssignableStaffOrModRole(role: string): role is AssignableRole {
  return role === "user" || role === "mod" || role === "staff";
}

export function canAssignRole(actorIsVerifiedOwner: boolean, targetRole: string): boolean {
  if (!actorIsVerifiedOwner) return false;
  // Owner can assign/remove user/mod/staff, and nobody (not even staff/mod) can assign owner dynamically
  return isAssignableStaffOrModRole(targetRole);
}

export function maskEmailForPublicDisplay(email: string | null | undefined): string {
  const raw = String(email || "").trim();
  const atIdx = raw.indexOf("@");
  if (atIdx <= 0) return "usuario-verificado";
  const local = raw.slice(0, atIdx);
  const domain = raw.slice(atIdx + 1);
  const visible = local.length <= 2 ? local.charAt(0) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}
