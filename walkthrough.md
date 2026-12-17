# INFDEV MOBILE REMAKE — MCP & Persistent OAuth Summary

## Overview of Changes
- **Single Self-Hosted OAuth 2.1/2.0 PKCE Provider Preserved (`MCP_OAUTH_PROVIDER=self`)**: Retained the existing self-hosted OAuth architecture (`services/mcp/oauthProvider.ts`) without migrating to Auth0 or introducing duplicate auth systems.
- **Persistent OAuth & Session Survival**:
  - Upgraded DCR registration (`POST /oauth/register`) to support both `none` (PKCE `S256`) and `client_secret_post`, issuing HMAC-sealed recoverable client identifiers (`mcpc1.*`) plus atomic disk snapshots.
  - Upgraded refresh tokens to AES-256-GCM sealed rotating grants (`rt2.*`, default 30-day window configurable via `MCP_OAUTH_REFRESH_TTL_DAYS`), with single-use hash tracking, family-wide replay revocation, and atomic disk persistence.
  - Upgraded `McpSessionManager` (`services/mcp/sessionManager.ts`) with a 4-hour idle window, atomic disk snapshots, HMAC-sealed recoverable `mcp1.*` session identifiers across restarts, and tombstone tracking so explicitly closed sessions (`DELETE /mcp` / `mcp_terminate_session`) stay permanently `404`.
- **RFC 9728 / RFC 8414 Discovery Routes**:
  - Mounted `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server/mcp`, and `/.well-known/openid-configuration/mcp` in `server.ts` ahead of Vite/SPA catch-all routing, preventing SPA HTML responses on discovery probes.
  - Updated `WWW-Authenticate` challenges in `services/serverSecurity.ts` to emit the full public `resource_metadata` URL and expose `Last-Event-ID`.
- **Expanded Audited MCP Tool Catalog (`services/mcp/projectExpansionTools.ts`)**:
  - Added 25 new real-project-backed tools across 7 categories (Diagnostics, Project, Worlds, Addons, Admin, Security, MCP Operations) while preserving all 79 existing tools (**104 total tools**).
  - Raised `tools/list` default page size in `services/mcp/protocolServer.ts` from `100` to `250` so MCP clients receive the complete catalog immediately.

---

# Security Summary
- **Least Privilege & Scope Isolation**: Every newly added admin/verification tool (`admin_list_sessions_and_roles`, `admin_get_feature_flags`, `admin_get_server_activity`, `security_audit_config`, `project_run_checks`) strictly requires `mcp:admin`. Standard diagnostic, project read, world, addon, and OAuth status tools require only `mcp:read`.
- **Single-Use Confirmation Gating**: `project_run_checks` enforces `requiresConfirmation: true`, requiring `mcp_confirm_action` with a session-bound token (`cfm_...`) and argument hash match before executing whitelisted verification runners.
- **No Arbitrary Command Execution**: `project_run_checks` exclusively dispatches 4 hardcoded, non-destructive verification paths using Node `execFile` without shell interpolation.
- **Strict Workspace Boundary & Secret Redaction**: `project_list_structure`, `project_search_files`, and `project_read_file` normalize and verify real paths (`fs.realpathSync`) inside the project root, explicitly reject symlinks escaping root, block `.env*`, keystores (`*.p12`, `*.jks`, `*.keystore`, `*.pem`, `*.key`), service-account JSONs, and redact bearer/API token patterns before returning snippets.
- **Cryptographic OAuth & Session Continuity**:
  - Sealed DCR client IDs and session IDs use HMAC-SHA256 verification with constant-time comparison (`timingSafeEqual`).
  - Sealed rotating refresh tokens use AES-256-GCM authenticated encryption; replaying an already rotated refresh token revokes the entire token family immediately (`400 invalid_grant`).
  - Explicitly revoked sessions and access token JTIs remain tombstoned across warm restarts.
  - Admin session summaries emit 12-character hashed subjects (`subjectHash`) and never expose plaintext owner emails or secret values.

---

## PoC Verification
Automated end-to-end tests execute real HTTP requests against an Express server with ephemeral ports and simulate container restarts across every boundary:
1. **RFC 9728 Path-Suffixed Discovery**: Verified `GET /.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server/mcp`, and `/.well-known/openid-configuration/mcp` return `200 application/json` (never SPA HTML) and that unauthenticated `/mcp` returns `401` with full `resource_metadata` URL.
2. **DCR (`none` & `client_secret_post`) + PKCE `S256` + Restart Survival**: Registered clients dynamically, completed `/oauth/authorize` and `/oauth/token`, wiped in-memory OAuth state (and tested both warm disk reload and ephemeral container wipe with `MCP_OAUTH_SECRET` intact), and confirmed `/oauth/token` refresh rotation succeeds (`200`) while replaying the previously rotated refresh token is rejected (`400`) and revokes its family.
3. **Session Recovery vs. Tombstone Enforcement**: Initialized `POST /mcp` (`2025-06-18`), wiped in-memory session maps to simulate Render restart, verified the authenticated owner resumes seamlessly with the same `Mcp-Session-Id` (`200`), confirmed mismatched caller identity still receives `403`, and confirmed an explicitly deleted session (`DELETE /mcp`) still returns `404` after restart.
4. **Expanded Tool Security & Boundary Enforcement**: Verified all 25 new tools run with `structuredContent`, `mcp_read` tokens are denied (`FORBIDDEN_SCOPE`) on `mcp:admin` tools, `project_run_checks` requires `_confirmationToken`, and `project_read_file` rejects `../`, `.env`, and `.p12`/`.keystore` paths.
