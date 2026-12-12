# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and MCP clients working with this repository.

## Project Overview

**Remix Alpha Mobile — volvio** is a Minecraft-alpha-inspired 3D voxel game built with React, TypeScript, Three.js (`@react-three/fiber`, `@react-three/drei`), Tailwind CSS, Express, Capacitor (Android), and optional Gemini AI + Firebase integrations.

## Common Commands

- `npm run dev` — Starts Express + Vite dev server on port `3000` (`tsx server.ts`).
- `npm run build` — Builds the frontend bundle into `dist/` (`vite build`).
- `npm run start` — Runs the production Express server (`NODE_ENV=production tsx server.ts`).
- `npm run lint` — Runs TypeScript type-checking (`tsc --noEmit`).
- `npm test` — Runs the INFDEV MCP automated test suite (`tsx --test tests/*.test.ts`).
- `npm run mcp` — Runs the stdio Model Context Protocol server (`tsx mcp-server.ts`).
- `npm run android:sync` — Builds web assets and syncs Capacitor Android (`vite build && npx cap sync`).

## Architecture & Key Files

- `App.tsx` — Main UI shell, menus, inventory/hotbar, modals, touch/PS4 controls, world & profile management.
- `components/VoxelWorld.tsx` — Core 3D engine: chunk generation, block meshes/raycasting/collision, fluid/fire simulation, villagers/mobs, beds, portals, and player physics.
- `components/CharacterModel.tsx` — Player and held-item 3D meshes.
- `components/GeminiAutonomousAgent.tsx` — Autonomous in-world AI player powered by `/api/gemini/agent-step`.
- `types.ts` & `constants.tsx` — `BlockType` enum, `EntityType`, colors, names, food stats, spawn eggs, and block drop tables.
- `textures.ts` — Procedural pixel-art block textures and material cache.
- `server.ts` — Express server providing Vite middleware / static serving, Gemini API proxy (`/api/gemini/*`), Glama verification (`/.well-known/glama.json`), OAuth 2.0 + PKCE + DCR (`/oauth/*`), Streamable HTTP MCP (`/mcp`), and legacy HTTP+SSE MCP (`/sse`, `/messages`).
- `mcp-server.ts` — Stdio MCP server delegating to `services/mcp/protocolServer.ts`.
- `services/mcp/*` — Modular INFDEV MCP v3 engine (`protocolServer.ts`, `sessionManager.ts`, `toolRegistry.ts`, `auditAndConfirm.ts`, `oauthProvider.ts`, `externalIntegrations.ts`, `builtinTools.ts`, `legacyAdapter.ts`, `extensibility.ts`).
- `MCP_CHATGPT_GUIDE.md` — Full documentation for ChatGPT connector setup, OAuth, tools, security, Render deployment, and INFDEV REMAKE extensibility.

## MCP, Gemini Security & Render Deployment

- **Remote HTTP & SSE MCP Endpoints**: `GET`/`POST`/`DELETE /mcp` (Streamable HTTP + SSE) and `/sse` + `/messages` (legacy SSE compatibility). Supports MCP protocol versions `2025-06-18`, `2025-03-26`, and `2024-11-05`. Protected by Auth0 RS256 Bearer JWT, self-hosted OAuth 2.0 + PKCE `S256` + RFC 7591 Dynamic Client Registration (ideal for ChatGPT), or static `MCP_AUTH_TOKEN`. Exposes RFC 9728 discovery at `/.well-known/oauth-protected-resource` and RFC 8414 metadata at `/.well-known/oauth-authorization-server`.
- **Local Stdio MCP Server**: `npx tsx mcp-server.ts` (configured in `.mcp.json`).
- **Secure Web Game <-> Server Pairing**:
  1. Client obtains an in-memory ephemeral game session token via `POST /api/game-session` (same-origin verified, rate-limited).
  2. Entering a world pairs via `POST /api/mcp-bridge/pair`, receiving a server-generated `clientId`, a single-use 30s `sseTicket`, and a per-session `bridgeToken`.
  3. `GET /api/mcp-bridge/events` consumes the single-use `sseTicket` once; `POST /api/mcp-bridge/result` and `POST /api/mcp-bridge/unpair` require `Authorization: Bearer <bridgeToken>`.
  4. On locked Render deployments (`MCP_PAIRING_CODE` or `MCP_ALLOWED_EMAIL`), players pair cleanly in-game via `/mcppair <code>`, `#pair=<code>`, or Google sign-in without exposing any server secret in browser JS.
- **Gemini Route Protection**: `/api/gemini/status`, `/api/gemini/agent-step`, `/api/gemini/test`, and `/api/gemini/chat` require a valid ephemeral game session token, same-origin validation, per-session/per-IP sliding-window rate limits, and a global `GEMINI_MAX_RPM` quota cap.
- **Render Health Check**: `GET /healthz` returns `200 OK` (`{ ok: true, status: "healthy" }`).
- **Glama Verification**: `/.well-known/glama.json` and root `glama.json` remain public for domain ownership verification.

## Environment Variables

- `MCP_OAUTH_PROVIDER` (recommended: `self` for ChatGPT; allowed: `auto`, `self`, `auth0`, `dual`, `bearer`) — Selects the active MCP auth provider without `AUTH0_DOMAIN` accidentally disabling self-hosted OAuth.
- `MCP_AUTH_TOKEN` (recommended) — Master secret token accepted via `Authorization: Bearer <token>` and on `/oauth/authorize`.
- `MCP_OAUTH_SECRET` (recommended for Render) — HMAC-SHA256 signing key for self-hosted OAuth JWT tokens so tokens survive restarts.
- `AUTH0_DOMAIN` / `AUTH0_AUDIENCE` (optional) — Auth0 tenant domain and audience for RS256 JWT cryptographic validation via JWKS (used when `MCP_OAUTH_PROVIDER` is `auth0`, `dual`, or `auto` without self credentials).
- `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX` or `SERPER_API_KEY` (optional) — Real external search provider credentials for `google_search`.
- `MCP_HTTP_ALLOWLIST` (optional) — Comma-separated allowed external hostnames (supports `*.domain`) for `http_fetch` and `extract_web_page`.
- `GEMINI_API_KEY` — Server-side Gemini API key (never prefixed with `VITE_`).
- `GAME_SESSION_SECRET` (optional, auto-generated in memory or via Render `generateValue: true`) — HMAC signing secret for ephemeral browser game session tokens.
- `MCP_PAIRING_CODE` (optional) — Extra pairing code required when pairing a browser world to the MCP bridge on public deployments (also accepted on `/oauth/authorize` for paired user tokens).
- `MCP_ALLOWED_EMAIL` (optional) — Verified Google/Firebase account email authorized to pair with the MCP bridge.
- `MCP_SINGLE_SESSION_LOCK` (optional, defaults to `true` in production/`RENDER=true`) — Prevents other browser visitors from hijacking an already-paired live world session.
- `GEMINI_MAX_RPM` (optional, default `60`) — Global per-minute Gemini API request ceiling.
- `GEMINI_REQUIRE_GOOGLE_AUTH` (optional, default `false`) — Set to `true` to require verified Firebase Google sign-in on `/api/gemini/*`.
- `ALLOWED_ORIGINS` (optional) — Comma-separated extra origins allowed for CORS/origin checks (e.g. `https://localhost` for Capacitor).
- `PORT` (default `3000`, provided automatically by Render).

