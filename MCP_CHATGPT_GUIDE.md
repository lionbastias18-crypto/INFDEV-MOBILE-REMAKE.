# INFDEV MCP — Guía Completa de Arquitectura, Seguridad y Conexión con ChatGPT

> **INFDEV MCP v3.0.0** implementa el protocolo estándar **Model Context Protocol (MCP)** con compatibilidad total para **ChatGPT** (Custom Connectors / Modo Desarrollador vía Streamable HTTP + OAuth 2.0 PKCE + Registro Dinámico de Clientes), transporte HTTP+SSE heredado (`/sse` + `/messages`) y transporte local `stdio` (`mcp-server.ts`).

---

## 1. Arquitectura General

```text
┌────────────────────────────────────────────────────────────────────┐
│                        Clientes MCP Externos                       │
│   ChatGPT (HTTPS /mcp + OAuth PKCE)  │  CLI / IDE (stdio / SSE)    │
└──────────────────┬───────────────────────────────┬─────────────────┘
                   │                               │
                   ▼                               ▼
     ┌──────────────────────────┐    ┌──────────────────────────────┐
     │  server.ts (Express)     │    │ mcp-server.ts (stdio JSONRPC)│
     │  - POST/GET/DELETE /mcp  │    └──────────────┬───────────────┘
     │  - GET /sse + /messages  │                   │
     │  - /.well-known/oauth-*  │                   │
     │  - /oauth/{register,...} │                   │
     │  - /healthz              │                   │
     └────────────┬─────────────┘                   │
                  └────────────────┬────────────────┘
                                   ▼
                ┌──────────────────────────────────────┐
                │   services/mcp/protocolServer.ts     │
                │   Negociación: 2025-06-18,           │
                │   2025-03-26, 2024-11-05             │
                └──────┬───────────────────────┬───────┘
                       │                       │
        ┌──────────────▼─────────┐   ┌─────────▼────────────────┐
        │ sessionManager.ts      │   │ toolRegistry.ts          │
        │ - Sesiones aisladas    │   │ - Validación JSON Schema │
        │ - AbortController      │   │ - Scopes & Rate Limits   │
        │ - Suscripciones SSE    │   │ - Confirmaciones         │
        └────────────────────────┘   └─┬───────────┬─────────┬──┘
                                       │           │         │
           ┌───────────────────────────┘           │         └────────────────────────┐
           ▼                                       ▼                                  ▼
┌─────────────────────┐             ┌──────────────────────────┐        ┌──────────────────────────┐
│ builtinTools.ts     │             │ externalIntegrations.ts  │        │ legacyAdapter.ts         │
│ - Protocolo/Docs    │             │ - google_search (CSE/Serp│        │ - Preserva herramientas  │
│ - Auditoría/Sesión  │             │ - http_fetch / extract   │        │   de services/mcpCore.ts │
│ - Diagnóstico       │             │ - Bloqueo de red privada │        │ - Puente al juego web    │
└─────────────────────┘             └──────────────────────────┘        └──────────────────────────┘
                                                   │
                                    ┌──────────────▼──────────────┐
                                    │ extensibility.ts            │
                                    │ 9 slots INFDEV REMAKE       │
                                    │ Presupuesto Android 4GB RAM │
                                    └─────────────────────────────┘
```

### Módulos principales en `services/mcp/`
- **`types.ts`**: Tipos del protocolo MCP (`2025-06-18`, `2025-03-26`, `2024-11-05`), JSON-RPC 2.0, ámbitos (`ToolScope`), anotaciones ChatGPT, recursos, plantillas, prompts y contratos de auditoría.
- **`protocolServer.ts`**: Dispatcher completo de JSON-RPC 2.0 (`initialize`, `ping`, `logging/setLevel`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `resources/templates/list`, `resources/subscribe`, `resources/unsubscribe`, `prompts/list`, `prompts/get`, `completion/complete`, `notifications/initialized`, `notifications/cancelled`).
- **`sessionManager.ts`**: Ciclo de vida de sesiones (máximo `128` activas, expiración por inactividad de `4 h`, persistencia atómica en disco + IDs sellados `mcp1.*` recuperables ante reinicios con `MCP_OAUTH_SECRET` y tombstone para sesiones cerradas con `DELETE /mcp`), mapa de cancelación (`AbortController`), suscripciones a recursos y hasta 2 flujos SSE por sesión.
- **`toolRegistry.ts`**: Registro central con validación estricta de esquemas JSON, ganchos de validación personalizada, detección de conflictos/dependencias (`detectCompatibilityIssues`), control de permisos por scope, límites de frecuencia por herramienta, flujo de confirmación, cancelación/timeout y generador vivo de documentación JSON/Markdown.
- **`auditAndConfirm.ts`**: Buffer circular acotado (250 registros) con redacción automática de tokens/claves/cabeceras y desafíos criptográficos de confirmación de un solo uso (`cfm_...`) ligados a sesión, usuario y hash exacto de argumentos.
- **`oauthProvider.ts`**: Proveedor OAuth 2.0 `self` + PKCE `S256` + DCR (`RFC 7591` con `none` y `client_secret_post`) + `client_id` sellado (`mcpc1.*`) + `refresh_token` rotatorio cifrado (`AES-256-GCM`, `rt2.*`, ventana predeterminada de 30 días) con detección de reuso por familia, persistencia atómica en disco y revocación de `jti`.
- **`externalIntegrations.ts`**: Integración real con Google Custom Search JSON API / Serper API y descargas HTTP seguras con validación DNS, bloqueo de IPs privadas/reservadas/metadatos cloud, control de redirecciones (máx. 3 saltos), límite de 512 KB y extracción limpia de HTML.
- **`builtinTools.ts`, `projectExpansionTools.ts` y `legacyAdapter.ts`**: 13 herramientas nativas base + 25 herramientas auditadas de proyecto/diagnóstico/mundos/addons/seguridad/admin/operaciones + todas las herramientas heredadas de `services/mcpCore.ts` (**104 herramientas en total**).
- **`extensibility.ts`**: Registro de 9 namespaces reservados para módulos futuros de **INFDEV MOBILE — REMAKE** con límite de sobre de puente de 64 KB pensado para tabletas Android de 4 GB de RAM.

---

## 2. Instalación y Arranque (Local y Producción)

### Requisitos previos
- Node.js `>= 20` (probado en `v22.23.5`).
- Dependencias instaladas (`npm install`).

### Comandos principales
- `npm run dev` — Inicia Express + Vite en el puerto `3000` (`http://localhost:3000/mcp`).
- `npm run build` — Compila la aplicación web en `dist/`.
- `npm run start` — Arranca el servidor Express en modo producción (`NODE_ENV=production tsx server.ts`).
- `npm run mcp` — Inicia el servidor MCP local por entrada/salida estándar (`tsx mcp-server.ts`).
- `npm test` — Ejecuta la suite automatizada de pruebas MCP (`tsx --test tests/*.test.ts`).
- `npm run lint` — Ejecuta `tsc --noEmit`.

---

## 3. Variables de Entorno y Configuración

Configura las variables en el panel **Secrets** o en **Render Dashboard** (nunca guardes secretos reales en `.env.example` ni en el cliente):

| Variable | Uso | Obligatoria |
|---|---|---|
| `MCP_OAUTH_PROVIDER` | Modo de autenticación MCP: `self` (oficial recomendado para ChatGPT), `auto`, `auth0`, `dual` o `bearer`. | Recomendada (`self` para ChatGPT) |
| `MCP_AUTH_TOKEN` | Token secreto maestro para Bearer estático y aprobación en `/oauth/authorize`. | Recomendada (o Auth0 / `MCP_PAIRING_CODE`) |
| `MCP_OAUTH_SECRET` | Clave HMAC/AES fija (32+ chars) para que `client_id`, JWT, `refresh_token` y sesiones `mcp1.*` sobrevivan reinicios y spin-downs de Render. | **Crítica en producción** |
| `MCP_OAUTH_ACCESS_TTL_SEC` | Vida útil de `access_token` en segundos (rango `300–86400`, por defecto `14400` = 4h). | Opcional |
| `MCP_OAUTH_REFRESH_TTL_DAYS` | Vida útil rotatoria de `refresh_token` en días (rango `1–90`, por defecto `30` días). | Opcional |
| `MCP_PAIRING_CODE` | Código opcional para emparejar el juego web y autorizar accesos `oauth_paired_user`. | Opcional |
| `AUTH0_DOMAIN` | Dominio Auth0 (ej. `tenant.us.auth0.com`) si usas Auth0 (`auth0` o `dual`). No desactiva OAuth propio en `auto` ni `self`. | Opcional |
| `AUTH0_AUDIENCE` | Audience configurada en la API de Auth0. | Si usas `AUTH0_DOMAIN` |
| `GOOGLE_CSE_API_KEY` | API Key de Google Custom Search JSON API para `google_search`. | Para `google_search` con Google CSE |
| `GOOGLE_CSE_CX` | ID del motor de búsqueda programable (`cx`) de Google. | Junto a `GOOGLE_CSE_API_KEY` |
| `SERPER_API_KEY` | Clave alternativa de Serper API para `google_search` si no usas Google CSE. | Alternativa para `google_search` |
| `MCP_HTTP_ALLOWLIST` | Lista separada por comas de dominios permitidos para `http_fetch`/`extract_web_page` (ej. `api.github.com,*.wikipedia.org`). Vacío = web pública con bloqueo de red privada. | Opcional (recomendada en producción cerrada) |
| `ALLOWED_ORIGINS` | Orígenes CORS extra separados por comas (ej. `https://chatgpt.com,https://localhost`). | Opcional |
| `GAME_SESSION_SECRET` | Secreto HMAC para sesiones efímeras del navegador hacia `/api/gemini/*` y `/api/mcp-bridge/*`. | Auto-generada si se omite |
| `GEMINI_API_KEY` | Clave del servidor para los endpoints de Gemini del juego (`/api/gemini/*`). | Para funciones Gemini del juego |
| `PORT` | Puerto HTTP del servidor (Render lo asigna automáticamente; por defecto `3000`). | Opcional |

---

## 4. Autenticación Soportada (`MCP_OAUTH_PROVIDER`)

INFDEV MCP falla de manera cerrada (`HTTP 503`) si `MCP_OAUTH_PROVIDER` tiene un valor inválido o si no existen credenciales para el modo activo. Todos los emisores, audiences, firmas y tokens están estrictamente aislados entre proveedores.

1. **`self` — OAuth 2.0 + PKCE `S256` + DCR autoalojado (Recomendado para ChatGPT)**:
   - Activo con `MCP_OAUTH_PROVIDER=self` (y también seleccionado por `auto` siempre que exista `MCP_AUTH_TOKEN` o `MCP_PAIRING_CODE`, incluso si `AUTH0_DOMAIN` está presente).
   - Expone descubrimiento tanto raíz como con sufijo `/mcp` (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-authorization-server/mcp`, `/.well-known/openid-configuration`, `/.well-known/openid-configuration/mcp`), además de `POST /oauth/register` (`none` y `client_secret_post`), `GET/POST /oauth/authorize`, `POST /oauth/token` y `POST /oauth/revoke`.
   - Permite a ChatGPT registrarse automáticamente y obtener tokens JWT propios (`HS256`, `token_provider: "infdev_self_oauth"`) con `refresh_token` rotatorio cifrado (30 días por defecto) y clientes DCR sellados que sobreviven reinicios cuando `MCP_OAUTH_SECRET` está definido (nunca concede `mcp:admin` por defecto).
2. **`auth0` — Auth0 OAuth 2.0 RS256 JWT**:
   - Activo con `MCP_OAUTH_PROVIDER=auth0` (o `auto` cuando solo existe `AUTH0_DOMAIN`); valida RS256 vía JWKS, emisor `https://<AUTH0_DOMAIN>/` y audience estricta, y redirige `/.well-known/oauth-authorization-server` a Auth0.
3. **`dual` — OAuth propio + Auth0 separados**:
   - Activo con `MCP_OAUTH_PROVIDER=dual` (requiere credenciales propias y `AUTH0_DOMAIN`); mantiene `/.well-known/*` y `/oauth/*` para ChatGPT y valida independientemente tokens propios (HS256) o de Auth0 (RS256) sin mezclar claves ni audiences.
4. **`bearer` — Bearer Estático (`Authorization: Bearer <MCP_AUTH_TOKEN>`)**:
   - Activo con `MCP_OAUTH_PROVIDER=bearer`; desactiva descubrimiento y endpoints `/oauth/*`, aceptando únicamente el token precompartido para clientes CLI/scripts.

---

## 5. Cómo Conectar Paso a Paso con ChatGPT

ChatGPT exige un servidor accesible por **HTTPS público** (por ejemplo tu despliegue en Render) con descubrimiento OAuth o autenticación compatible.

### Paso 1: Prepara las variables en tu servidor (Render)
En el panel de Render (`Environment` -> `Environment Variables`), define como mínimo:
1. `MCP_OAUTH_PROVIDER`: `self` (garantiza que ChatGPT siempre use OAuth 2.0 PKCE + DCR propio).
2. `MCP_AUTH_TOKEN`: una cadena aleatoria larga (32+ caracteres).
3. `MCP_OAUTH_SECRET`: otra cadena aleatoria distinta (para que los tokens de ChatGPT sigan siendo válidos aunque Render reinicie el contenedor).
4. *(Opcional para búsquedas web)* `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX` o `SERPER_API_KEY`.
5. *(Opcional si quieres restringir dominios salientes)* `MCP_HTTP_ALLOWLIST`.

Despliega o reinicia el servicio y verifica `https://TU-SERVICIO.onrender.com/healthz` -> debe responder `{"ok":true,"status":"healthy",...,"oauthConfigured":true,"oauthMode":"self"}`.

### Paso 2: Añade el Conector en ChatGPT
1. Abre **ChatGPT** y ve a **Configuración (Settings) → Aplicaciones y Conectores (Apps & Connectors)**.
2. Activa el **Modo desarrollador (Developer mode)** si aún no está habilitado en configuración avanzada.
3. Pulsa **Crear conector (Create)** e introduce:
   - **Nombre**: `INFDEV MCP`
   - **URL del servidor MCP**: `https://TU-SERVICIO.onrender.com/mcp`
   - **Autenticación**: `OAuth` (no necesitas rellenar `client_id` ni `client_secret` manualmente porque ChatGPT usa descubrimiento automático + `/oauth/register`).
4. Pulsa **Crear / Conectar**.

### Paso 3: Autoriza la Conexión
1. ChatGPT abrirá la pantalla `/oauth/authorize` de tu servidor INFDEV MCP.
2. Introduce tu `MCP_AUTH_TOKEN` (recomendado para disponer de todos los permisos) o tu `MCP_PAIRING_CODE`.
3. Pulsa **Approve & Connect**.
4. ChatGPT completará el intercambio PKCE `S256`, guardará el `access_token` / `refresh_token` y descubrirá automáticamente las herramientas, recursos y prompts.

### Paso 4: Prueba Rápida en el Chat
En un nuevo chat con el conector activo, pídele a ChatGPT:
- *"Usa `mcp_health_check` y `mcp_list_capabilities` para comprobar qué herramientas están activas."*
- *"Consulta `google_search` sobre la especificación MCP y resume la página principal con `extract_web_page`."*

---

## 6. Catálogo de Herramientas MCP

Las herramientas tienen `inputSchema` tipado, `additionalProperties: false`, anotaciones ChatGPT (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), categorías, control de permisos y resultado dual (`content` textual + `structuredContent` JSON).

### Herramientas Nativas de INFDEV MCP (13 herramientas)
| Herramienta | Categoría | Scopes | Confirmación | Propósito |
|---|---|---|---|---|
| `mcp_list_capabilities` | `protocol` | `mcp:read` | No | Descubre herramientas accesibles, categorías, scopes y problemas de compatibilidad. |
| `mcp_get_tool_docs` | `protocol` | `mcp:read` | No | Genera documentación viva en formato `json` o `markdown` para una herramienta o categoría. |
| `mcp_check_compatibility` | `diagnostics` | `mcp:read` | No | Verifica versiones MCP, dependencias, requisitos de ChatGPT y consumo de RAM. |
| `mcp_health_check` | `diagnostics` | `mcp:read` | No | Estado de salud, sesiones activas, memoria, buscador externo y estado del puente del juego. |
| `mcp_get_session_context` | `security` | `mcp:read` | No | Muestra `sessionId`, transporte, versión negociada, permisos otorgados y suscripciones. |
| `mcp_get_audit_log` | `security` | `mcp:read` (`mcp:admin` global) | No | Consulta eventos recientes de auditoría con secretos redactados automáticamente. |
| `mcp_list_pending_confirmations` | `security` | `mcp:read` | No | Lista desafíos de confirmación pendientes vinculados a la sesión actual. |
| `mcp_confirm_action` | `security` | `mcp:write` | No | Aprueba un token de confirmación (`cfm_...`) de un solo uso dentro de la misma sesión. |
| `mcp_terminate_session` | `admin` | `mcp:admin` | **Sí** | Cierra una sesión MCP por `targetSessionId`, abortando operaciones y cerrando su flujo SSE. |
| `mcp_get_extension_slots` | `diagnostics` | `mcp:read` | No | Lista los 9 slots preparados para futuros módulos de INFDEV MOBILE REMAKE. |
| `google_search` | `external` | `mcp:external` | No | Búsqueda web en Google mediante Google Custom Search JSON API o Serper API. |
| `http_fetch` | `external` | `mcp:external` | No | Petición HTTP `GET`/`HEAD` segura hacia web pública autorizada con tope de bytes y timeout. |
| `extract_web_page` | `external` | `mcp:external` | No | Descarga una página pública y extrae título, descripción, texto limpio y enlaces principales. |

### Herramientas Auditadas de Expansión INFDEV (25 herramientas)
- **A. Estado y Diagnóstico (`diagnostics`, `mcp:read`)**: `infdev_status_overview`, `infdev_diagnose_errors`, `infdev_services_status`, `infdev_performance_metrics`, `infdev_recent_logs`, `infdev_check_game_connection`.
- **B. Proyecto y Desarrollo (`project`)**: `project_list_structure` (`mcp:read`), `project_search_files` (`mcp:read`), `project_read_file` (`mcp:read`, lectura acotada con bloqueo de `.env`/keystores/traversal), `project_list_dependencies` (`mcp:read`), `project_inspect_changes` (`mcp:read`), `project_run_checks` (`mcp:admin` + confirmación obligatoria, solo checks en lista blanca).
- **C. Mundos (`world`, `mcp:read`)**: `world_list_templates_and_modes`, `world_inspect_active`, `world_list_multiplayer_rooms`, `world_validate_config`.
- **D. Addons (`addons`, `mcp:read`)**: `addons_list_catalog`, `addons_inspect_info`, `addons_check_compatibility`.
- **E. Administración (`admin`, `mcp:admin`)**: `admin_list_sessions_and_roles` (sujetos enmascarados sin email en claro), `admin_get_feature_flags`, `admin_get_server_activity`.
- **F. Seguridad (`security`)**: `security_diagnose_auth` (`mcp:read`), `security_audit_config` (`mcp:admin`).
- **G. Operación MCP (`protocol`, `mcp:read`)**: `mcp_connection_diagnostics`.

### Herramientas Heredadas Preservadas (`services/mcpCore.ts` vía `legacyAdapter.ts` — 66 herramientas)
Todas las herramientas existentes del motor voxel y agente autónomo permanecen operativas bajo `game:command`:
- **Proyecto y diagnóstico**: `get_project_info`, `search_blocks`, `get_game_commands`, `check_gemini_status`, `get_game_connection_status`, `get_server_diagnostics`, `get_session_info`, `get_system_compatibility`.
- **Mundo, construcción y estado**: `get_player_state`, `observe_environment`, `get_world_state`, `get_dimension_info`, `get_inventory`, `get_nearby_entities`, `get_active_players`, `get_block_at`, `inspect_block`, `get_block_neighbors`, `get_reachable_positions`, `verify_block_action`, `get_survival_status`, `get_game_events`, `gameplay_plan`.
- **Acciones en vivo (requieren cliente del juego emparejado)**: `move_player`, `navigate_to`, `look_at`, `place_block`, `break_block`, `mine_blocks`, `craft_item`, `open_chest`, `chest_transfer`, `get_chest_contents`, `find_nearby_chests`, `smelt_item`, `get_furnace_status`, `interact`, `attack`, `use_item`, `select_hotbar_slot`, `set_game_mode`, `set_time`, `send_chat`, `execute_action_sequence`, `get_crafting_recipes`, `find_item_storage`, y herramientas del agente autónomo (`get_autonomous_agent_*`, `control_autonomous_agent`, etc.).

> En total hay **104 herramientas activas** (`66` heredadas + `13` nativas base + `25` nuevas). También puedes consultar el catálogo exacto en vivo llamando a `mcp_get_tool_docs` con `{ "format": "markdown" }`.

### Flujo de Confirmación Segura (Operaciones Sensibles)
Para herramientas con `requiresConfirmation: true` (como `mcp_terminate_session`):
1. La primera llamada devuelve `CONFIRMATION_REQUIRED` junto a un `confirmationToken` (`cfm_...`) ligado a tu `sessionId`, usuario y hash exacto de los parámetros.
2. El operador o el flujo confirmado aprueba ejecutando `mcp_confirm_action` con ese `confirmationToken` desde la misma sesión.
3. Se repite la llamada original añadiendo `_confirmationToken: "cfm_..."` con los **mismos argumentos exactos**. El token caduca en 3 minutos y se invalida al primer uso.

---

## 7. Recursos, Plantillas, Suscripciones, Prompts y Autocompletado

- **Recursos estáticos y suscribibles**:
  - `infdev://mcp/catalog` *(suscribible)* — Catálogo JSON en tiempo real de herramientas activas.
  - `infdev://mcp/health` *(suscribible)* — Estado de salud, sesiones y memoria.
  - `infdev://mcp/extensions` *(suscribible)* — Slots y límites de extensibilidad para INFDEV MOBILE REMAKE.
  - `voxel://blocks/catalog` — Catálogo completo de bloques e ítems del motor voxel.
  - `voxel://project/metadata` — Metadatos del proyecto (`metadata.json`).
  - `voxel://glama/claim` — Verificación pública de Glama.
- **Plantillas URI (`resources/templates/list`)**:
  - `infdev://mcp/docs/{toolName}` — Documentación detallada de una herramienta concreta.
  - `voxel://blocks/{query}` — Búsqueda directa de bloques por ID, clave o nombre.
- **Prompts MCP (`prompts/list` / `prompts/get`)**:
  - `chatgpt_mcp_quickstart`, `external_research_workflow`, más los prompts heredados (`architect_build_plan`, `voxel_block_lookup`, `agent_autonomous_mission`).
- **Autocompletado (`completion/complete`)**:
  - Autocompleta `{toolName}`, `{query}`, `goal` y `block_name` en tiempo real.

---

## 8. Seguridad y Privacidad

- **Aislamiento de sesiones**: Cada sesión MCP recuerda su sujeto autenticado; intentos de acceder o cerrar una sesión ajena devuelven `HTTP 403`.
- **Protección contra acceso a redes internas en herramientas HTTP**: `http_fetch` y `extract_web_page` validan esquema (`http`/`https`), prohíben credenciales en URL, resuelven DNS antes de conectar, bloquean IPv4/IPv6 privados, loopback, enlace local y direcciones de metadatos cloud (`169.254.169.254`), revalidan redirecciones hasta 3 saltos, respetan `MCP_HTTP_ALLOWLIST` y limitan respuestas a 512 KB y <= 15 s.
- **Privacidad de auditoría**: `mcpAudit` oculta automáticamente cabeceras `Authorization`, `Cookie`, tokens `Bearer`, `apiKey`, `secret` y parámetros sensibles en URLs.
- **Sinceridad ante faltas de configuración**: `google_search` nunca fabrica resultados falsos; si faltan `GOOGLE_CSE_API_KEY`+`GOOGLE_CSE_CX` o `SERPER_API_KEY`, informa `SEARCH_PROVIDER_NOT_CONFIGURED`.

---

## 9. Despliegue en Render

El archivo `render.yaml` configura el despliegue web con:
- Build: `npm install && npm run build`
- Arranque: `npm run start`
- Health check: `/healthz`
- `app.set("trust proxy", 1)` en `server.ts` para resolver correctamente `https://` y la IP real detrás del proxy TLS de Render en `/.well-known/*` y `/oauth/*`.

---

## 10. Optimización para Android (4 GB RAM) y Puente del Juego

INFDEV MCP está diseñado para ejecutarse sin degradar el cliente de **INFDEV MOBILE — REMAKE** en tabletas Android de 4 GB de RAM:
- **Sin dependencias nuevas pesadas**: Todo el núcleo MCP usa módulos nativos de Node.js y Express/Zod ya presentes en el proyecto.
- **Sin sondeo continuo**: Las notificaciones MCP y el puente del juego usan SSE bajo demanda; la memoria de sesiones (`128` máx.) y auditoría (`250` entradas máx.) es estrictamente acotada.
- **Separación juego ↔ servidor**: Las herramientas externas y de protocolo corren en el servidor Node; el cliente del juego solo mantiene un puente ligero con sobres JSON <= 64 KB.

---

## 11. Resolución de Problemas (Troubleshooting)

| Síntoma | Causa probable | Solución |
|---|---|---|
| ChatGPT recibe `503 Server authentication is not configured` | No definiste `MCP_AUTH_TOKEN`, `MCP_PAIRING_CODE` ni `AUTH0_DOMAIN`. | Añade `MCP_AUTH_TOKEN` y `MCP_OAUTH_SECRET` en las variables del servidor y reinicia. |
| ChatGPT pierde la sesión o el `refresh_token` tras reiniciar Render | Cambió el secreto de firma OAuth efímero en memoria o caducó Render Free sin `MCP_OAUTH_SECRET`. | Configura un valor fijo en `MCP_OAUTH_SECRET` (32+ chars) y verifica con `mcp_connection_diagnostics`. |
| Descubrimiento `/.well-known/oauth-protected-resource/mcp` devuelve HTML | Despliegue previo sin las rutas con sufijo `/mcp`. | Actualiza `server.ts` y redespliega en Render para servir JSON RFC 9728 en ambas rutas. |
| `google_search` devuelve `SEARCH_PROVIDER_NOT_CONFIGURED` | No hay proveedor externo configurado. | Añade `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX` o `SERPER_API_KEY` en el servidor. |
| `http_fetch` bloquea un dominio | El host no está en `MCP_HTTP_ALLOWLIST` o apunta a IP privada/local. | Añade el dominio público permitido a `MCP_HTTP_ALLOWLIST` o deja la variable vacía si deseas modo web público. |
| Herramienta de juego devuelve puente desconectado | No hay una sesión de juego emparejada en `/api/mcp-bridge/pair`. | Entra a un mundo en la app y empareja la sesión (`/mcppair <código>` si aplica). |

---

## 12. Cómo Agregar Nuevas Herramientas y Futuros Módulos INFDEV REMAKE

1. **Nueva herramienta MCP independiente**:
   Regístrala en `mcpRegistry.registerTool({ name, version, category, description, inputSchema, annotations, requiredScopes, execute })` dentro de un módulo en `services/mcp/`. Se publicará automáticamente en `tools/list`, `mcp_list_capabilities`, `mcp_get_tool_docs` y `infdev://mcp/catalog`.
2. **Futuros módulos de INFDEV MOBILE — REMAKE**:
   `services/mcp/extensibility.ts` ya reserva 9 espacios con nombre y contratos validados (límite de 64 KB por sobre):
   - `infdev.world`, `infdev.building`, `infdev.inventory`, `infdev.entities`, `infdev.players`, `infdev.multiplayer`, `infdev.admin`, `infdev.diagnostics`, `infdev.player2`.
   Cuando se implementen esos sistemas del juego, solo necesitarás montar su módulo con `infdevExtensions.mountModule({ namespace, version, tools, resources })` sin tocar el núcleo del protocolo MCP ni romper las integraciones existentes con ChatGPT.
