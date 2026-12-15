# Security Specification & Threat Model

This document outlines the data invariants, threat vectors, rogue payloads, and the validation strategy to secure the Infdev Voxel Engine multiplayer platform.

## 1. Data Invariants

1. **Identity & Creator Uniqueness**: Only the authentic user who created a world (`request.auth.uid == resource.data.creator`) or the verified owner can delete or mutate restricted metadata on a world. A user cannot masquerade as another player by setting `creator` to a different UID.
2. **Strict Session Presence**: Authenticated users can only write their own heartbeat presence under `/worlds/{worldId}/players/{userId}` and `/online_players/{userId}` where `userId == request.auth.uid` (or owner override). They cannot alter or spoof another active player's position, name, or metadata.
3. **Immutability of Key Metadata**: Once a world is created, its core properties (`id`, `creator`, `createdAt`, `worldType`) cannot be altered or corrupted via client-side updates.
4. **Role Access Control (RBAC) & Owner Email Privacy**:
   - The official owner's private email is **NEVER** stored in plaintext inside client bundles, source code, error messages, logs, `security_spec.md`, or Firestore security rules.
   - Owner identity is verified strictly via verified authentication email SHA-256 digest (`86a0f19bbbebfdce29eb2952c26b115738cd3562af8d6565de61ce67770235d8`, `email_verified == true`) and server-bound `OWNER_UID`.
   - Only the verified owner can assign `staff` or `mod` roles, elevate/demote accounts, gift items, or delete role descriptors. `staff` and `mod` are blocked from escalating any account to `owner`.
5. **Payment Authority & Ledger Integrity**:
   - Store prices, VIP/MVP+ discounts, and entitlements are resolved strictly on the server (`/api/payments/verify`). Client-supplied prices are ignored, idempotency keys deduplicate double submissions, and `/api/payments/refund` safely reverses entitlements.
   - `/user_purchases/{purchaseId}` requires verified authentication, email ownership matching, valid schema bounds, and signed receipts (`serverVerified`, `receiptSignature`).
6. **Android Signing & APK Integrity**:
   - Release/upload signing credentials are parameterized via CI environment secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) with zero hardcoded passwords in `build.gradle`.
   - Native package name (`com.infdev.voxelengine`), signing certificate SHA-256, installer source (`com.android.vending`), and Play Integrity readiness are evaluated via `InfdevAppIntegrityPlugin`.

## 2. Rogue Payloads & Threat Vectors

1. **Payload 01: Shadow Role Escalation**: A signed-in user or `staff`/`mod` writes `{ "role": "owner" }` or `{ "role": "staff" }` into `/user_roles/{email}` -> Rejected (`PERMISSION_DENIED` + `/api/rbac/assign-role` 403).
2. **Payload 02: Impersonate Creator**: Creating `/worlds/{worldId}` with `creator != request.auth.uid` -> Rejected.
3. **Payload 03: World Metadata Tampering**: Updating immutable `id`, `creator`, `createdAt`, or `worldType` on another user's world -> Rejected.
4. **Payload 04: Infinite ID Poisoning**: Creating documents with `>128`-char or special-character document IDs -> Rejected by `isValidId()`.
5. **Payload 05: Foreign Heartbeat Spoofing**: Overwriting `/worlds/{worldId}/players/{otherUid}` or `/online_players/{otherUid}` -> Rejected.
6. **Payload 06: Invalid Game Mode / World Type**: Setting unsupported `gameMode` or `worldType` enums -> Rejected.
7. **Payload 07: Unverified Owner Email Spoof**: Request with unverified email claim (`email_verified == false`) attempting owner privilege -> Rejected by `isVerifiedOwner()`.
8. **Payload 08: Orphaned / Forged Activity Log**: Injecting `/activity_logs/{logId}` without auth or spoofing `playerEmail` -> Rejected.
9. **Payload 09: Non-Staff Log Read**: Standard user reading `/activity_logs` when `user_roles/{email}.role == "user"` -> Rejected by tightened `isStaffOrMod()`.
10. **Payload 10: Tampered Purchase Price / Replay**: Submitting modified `price` or reused `idempotencyKey` to `/api/payments/verify` -> Server forces authoritative SKU price & blocks replay.
11. **Payload 11: Multiplayer Bounds / Drop Duplication**: Breaking/placing block >12 blocks from player or claiming the same `dropId` twice -> Rejected by server `validateBlockActionBounds` & drop nonces.
12. **Payload 12: Direct Purchase Forgery**: Writing `/user_purchases/{id}` for another user's email or self-forging `giftedBy` -> Rejected.
