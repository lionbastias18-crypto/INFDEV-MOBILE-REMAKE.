import React, { useEffect, useRef, useState } from "react";
import { GlobalChatMessage, GoogleAccountSummary } from "../types";
import { GeminiChatEntry, GeminiTestResult } from "../services/geminiService";
import { playUiClickSound } from "../services/audioService";

export type ConnectedChatTab = "global" | "world" | "friends" | "gemini";

export interface AccountConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: string;
  googleAccount: GoogleAccountSummary | null;
  currentUser: string | null;
  sessionId: string | null;
  userRole: string;
  isGoogleLoginLoading: boolean;
  loginError: string;
  onGoogleLogin: () => void;
  onLogout: () => void;
  geminiServerStatus: {
    checked: boolean;
    configured: boolean;
    model: string;
  };
  geminiAgentEnabled: boolean;
  geminiAgentConnected: boolean;
  geminiAgentError: string | null;
  geminiTestState: {
    testing: boolean;
    result: GeminiTestResult | null;
  };
  onTestGeminiConnection: () => void;
  onToggleGeminiAgent: () => void;
  globalChatCount: number;
  onlinePlayersCount: number;
  activeWorldName: string | null;
  activeWorldId: string | null;
  worldsCount: number;
  onOpenChatTab: (tab: ConnectedChatTab) => void;
  onOpenSettings: () => void;
  onOpenFriends: () => void;
  onOpenGoogleSearch?: () => void;
}

export const AccountConnectionModal: React.FC<AccountConnectionModalProps> = ({
  isOpen,
  onClose,
  lang,
  googleAccount,
  currentUser,
  sessionId,
  userRole,
  isGoogleLoginLoading,
  loginError,
  onGoogleLogin,
  onLogout,
  geminiServerStatus,
  geminiAgentEnabled,
  geminiAgentConnected,
  geminiAgentError,
  geminiTestState,
  onTestGeminiConnection,
  onToggleGeminiAgent,
  globalChatCount,
  onlinePlayersCount,
  activeWorldName,
  activeWorldId,
  worldsCount,
  onOpenChatTab,
  onOpenSettings,
  onOpenFriends,
  onOpenGoogleSearch,
}) => {
  if (!isOpen) return null;
  const isEs = lang === "es";

  const geminiLiveOk = geminiTestState.result?.ok || geminiAgentConnected;
  const geminiStatusError = geminiTestState.result && !geminiTestState.result.ok
    ? geminiTestState.result.error
    : geminiAgentError;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? "Cuenta y Conexiones" : "Account & Connections"}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClose}
      className="fixed inset-0 z-[100040] bg-black/78 backdrop-blur-sm safe-area-inset p-2.5 sm:p-5 flex flex-col items-center justify-start overflow-y-auto overscroll-contain pointer-events-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[min(36rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] my-auto rounded-3xl bg-zinc-950/96 backdrop-blur-xl border border-white/15 shadow-2xl flex flex-col overflow-hidden text-white"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-white/10 bg-zinc-900/75 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
              <i className="fas fa-user-shield text-sm" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-black minecraft-font uppercase tracking-wide text-white truncate">
                {isEs ? "Cuenta y Conexiones" : "Account & Connections"}
              </h2>
              <p className="text-[10px] font-mono text-zinc-400 truncate">
                Google Auth · Gemini API · Chats en Tiempo Real
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { playUiClickSound("back"); onClose(); }}
            aria-label={isEs ? "Cerrar" : "Close"}
            className="w-10 h-10 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-300 hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0"
          >
            <i className="fas fa-times text-sm" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 flex flex-col gap-3.5">
          {/* 1. Google Account Section */}
          <div className="rounded-2xl bg-zinc-900/75 border border-white/10 p-3.5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <i className="fab fa-google text-emerald-400 text-sm" />
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  {isEs ? "Conexión con Google" : "Google Connection"}
                </span>
              </div>
              <span
                className={`text-[9px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border ${
                  googleAccount
                    ? "bg-emerald-500/15 border-emerald-400/50 text-emerald-300"
                    : "bg-zinc-950 border-white/10 text-zinc-400"
                }`}
              >
                {googleAccount
                  ? isEs ? "Conectada" : "Connected"
                  : isEs ? "Sesión Local" : "Local Session"}
              </span>
            </div>

            <div className="flex items-center gap-3 bg-zinc-950/80 border border-white/10 rounded-xl p-2.5">
              {googleAccount?.photoURL ? (
                <img
                  src={googleAccount.photoURL}
                  alt={googleAccount.displayName}
                  className="w-11 h-11 rounded-full border-2 border-emerald-400 shrink-0 object-cover"
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-zinc-800 border border-white/15 flex items-center justify-center text-zinc-300 shrink-0">
                  <i className={`fas ${googleAccount ? "fa-user-check text-emerald-400" : "fa-user"} text-base`} />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm font-black text-white truncate">
                    {googleAccount?.displayName || currentUser || "Invitado"}
                  </span>
                  {googleAccount && (
                    <span className="text-[8.5px] font-mono font-black uppercase px-1.5 py-0.5 rounded bg-emerald-600/30 border border-emerald-400/50 text-emerald-200">
                      {userRole}
                    </span>
                  )}
                </div>
                <p className="text-[11px] font-mono text-zinc-300 truncate">
                  {googleAccount?.email || (isEs ? `ID local: ${sessionId || "invitado"}` : `Local ID: ${sessionId || "guest"}`)}
                </p>
                <p className="text-[9.5px] text-emerald-300/80 mt-0.5">
                  {googleAccount
                    ? (isEs ? `☁️ ${worldsCount} mundos sincronizados con la nube` : `☁️ ${worldsCount} cloud worlds synced`)
                    : (isEs ? "Inicia con Google para guardar mundos, compras y chats en tu cuenta." : "Sign in with Google to sync worlds, purchases and chats.")}
                </p>
              </div>
            </div>

            {loginError && (
              <div className="bg-rose-950/70 border border-rose-400/60 rounded-xl px-3 py-2 text-[11px] text-rose-200 font-mono">
                <i className="fas fa-circle-exclamation mr-1.5 text-rose-400" />
                {loginError}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isGoogleLoginLoading}
                onClick={() => { playUiClickSound("tap"); onGoogleLogin(); }}
                className="flex-1 min-w-[160px] min-h-[44px] py-2.5 px-3 rounded-xl bg-gradient-to-b from-white via-zinc-100 to-zinc-200 hover:brightness-105 border-b-4 border-zinc-400 text-zinc-900 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer disabled:opacity-60"
              >
                <i className={isGoogleLoginLoading ? "fas fa-spinner fa-spin text-zinc-700" : "fab fa-google text-emerald-600"} />
                <span>
                  {isGoogleLoginLoading
                    ? (isEs ? "Conectando..." : "Connecting...")
                    : googleAccount
                      ? (isEs ? "Cambiar Cuenta Google" : "Switch Google Account")
                      : (isEs ? "Conectar con Google" : "Sign in with Google")}
                </span>
              </button>
              <button
                type="button"
                onClick={() => { playUiClickSound("back"); onLogout(); }}
                className="min-h-[44px] py-2.5 px-3.5 rounded-xl bg-zinc-800 hover:bg-rose-950/70 border border-white/10 hover:border-rose-400/60 text-zinc-200 hover:text-rose-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <i className="fas fa-right-from-bracket text-xs" />
                <span>{isEs ? "Cerrar Sesión" : "Sign Out"}</span>
              </button>
            </div>
          </div>

          {/* 2. Gemini API Connection Section (Exclusive Purple Neon + Transparent Black) */}
          <div className="rounded-2xl bg-black/82 backdrop-blur-md border-2 border-purple-500/85 shadow-[0_0_24px_rgba(168,85,247,0.36)] p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm">✨</span>
                <span className="text-xs font-black uppercase tracking-wider text-purple-200">
                  {isEs ? "Conexión API de Gemini" : "Gemini API Connection"}
                </span>
              </div>
              <span
                className={`text-[9px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border ${
                  geminiLiveOk
                    ? "bg-purple-500/25 border-purple-400 text-purple-100"
                    : geminiStatusError
                      ? "bg-rose-500/15 border-rose-400/60 text-rose-200"
                      : geminiServerStatus.configured
                        ? "bg-amber-500/15 border-amber-400/60 text-amber-200"
                        : "bg-rose-500/15 border-rose-400/60 text-rose-200"
                }`}
              >
                {geminiLiveOk
                  ? (isEs ? "API Activa" : "API Active")
                  : geminiStatusError
                    ? (isEs ? "Clave Bloqueada" : "Key Blocked")
                    : geminiServerStatus.configured
                      ? (isEs ? "Clave en Servidor" : "Server Key Set")
                      : (isEs ? "Sin Clave" : "Missing Key")}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[10.5px] font-mono">
              <div className="bg-black/65 border border-purple-500/35 rounded-xl px-2.5 py-2">
                <div className="text-zinc-400 text-[9px] uppercase">Modelo</div>
                <div className="text-purple-200 font-bold truncate">{geminiServerStatus.model}</div>
              </div>
              <div className="bg-black/65 border border-purple-500/35 rounded-xl px-2.5 py-2">
                <div className="text-zinc-400 text-[9px] uppercase">
                  {isEs ? "Agente IA en Mundo" : "In-World AI Agent"}
                </div>
                <div className="text-fuchsia-200 font-bold">
                  {geminiAgentEnabled ? (isEs ? "Activo (3D)" : "Active (3D)") : (isEs ? "En espera" : "Standby")}
                </div>
              </div>
            </div>

            {geminiTestState.result?.ok && (
              <div className="bg-purple-950/45 border border-purple-400/60 rounded-xl px-3 py-2 text-[10.5px] text-purple-100 font-mono">
                ✓ {isEs ? "Conexión verificada con Gemini API" : "Gemini API verified"} ({geminiTestState.result.latencyMs ?? 0}ms)
              </div>
            )}

            {geminiStatusError && !geminiTestState.result?.ok && (
              <div className="bg-amber-950/60 border border-amber-400/60 rounded-xl px-3 py-2 text-[10.5px] text-amber-200 font-mono leading-snug">
                ⚠️ {geminiStatusError}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={geminiTestState.testing}
                onClick={() => { playUiClickSound("tap"); onTestGeminiConnection(); }}
                className="flex-1 min-w-[145px] min-h-[42px] py-2 px-3 rounded-xl bg-black/80 hover:bg-purple-950/70 border border-purple-400/80 text-purple-100 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer disabled:opacity-60"
              >
                <i className={geminiTestState.testing ? "fas fa-spinner fa-spin" : "fas fa-bolt text-fuchsia-300"} />
                <span>{geminiTestState.testing ? (isEs ? "Probando..." : "Testing...") : (isEs ? "Probar API Gemini" : "Test Gemini API")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playUiClickSound("confirm");
                  onClose();
                  onOpenChatTab("gemini");
                }}
                className="min-h-[42px] py-2 px-3 rounded-xl bg-purple-700/35 hover:bg-purple-600/50 border border-purple-400/80 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <i className="fas fa-comments" />
                <span>{isEs ? "Chat Gemini" : "Gemini Chat"}</span>
              </button>
              {onOpenGoogleSearch && (
                <button
                  type="button"
                  onClick={() => {
                    playUiClickSound("tap");
                    onClose();
                    onOpenGoogleSearch();
                  }}
                  className="min-h-[42px] py-2 px-3 rounded-xl bg-sky-700/35 hover:bg-sky-600/50 border border-sky-400/75 text-sky-100 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <i className="fab fa-google text-emerald-300" />
                  <span>{isEs ? "Google Búsqueda" : "Google Search"}</span>
                </button>
              )}
              {activeWorldId && (
                <button
                  type="button"
                  onClick={() => { playUiClickSound("tap"); onToggleGeminiAgent(); }}
                  className="min-h-[42px] py-2 px-3 rounded-xl bg-black/80 hover:bg-purple-950/70 border border-purple-500/60 text-purple-200 font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <i className="fas fa-robot" />
                  <span>{geminiAgentEnabled ? "OFF 3D" : "ON 3D"}</span>
                </button>
              )}
            </div>
          </div>

          {/* 3. Connected Chats & Multiplayer Sync */}
          <div className="rounded-2xl bg-zinc-900/75 border border-white/10 p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <i className="fas fa-comments text-sky-400 text-xs" />
                <span className="text-xs font-black uppercase tracking-wider text-sky-200">
                  {isEs ? "Conexión de los Chats" : "Connected Chats"}
                </span>
              </div>
              <span className="text-[9.5px] font-mono text-emerald-400 font-bold">
                {onlinePlayersCount} {isEs ? "en línea" : "online"}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center font-mono">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChatTab("global");
                }}
                className="p-2 rounded-xl bg-zinc-950/80 hover:bg-zinc-800/85 border border-white/10 hover:border-sky-400/50 transition active:scale-95 cursor-pointer flex flex-col items-center gap-0.5"
              >
                <span className="text-xs">🌐</span>
                <span className="text-[10px] font-bold text-white">{isEs ? "Global" : "Global"}</span>
                <span className="text-[9px] text-sky-300">{globalChatCount} msgs</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChatTab(activeWorldId ? "world" : "friends");
                }}
                className="p-2 rounded-xl bg-zinc-950/80 hover:bg-zinc-800/85 border border-white/10 hover:border-emerald-400/50 transition active:scale-95 cursor-pointer flex flex-col items-center gap-0.5"
              >
                <span className="text-xs">{activeWorldId ? "🌍" : "👥"}</span>
                <span className="text-[10px] font-bold text-white truncate max-w-full">
                  {activeWorldName || (isEs ? "Amigos" : "Friends")}
                </span>
                <span className="text-[9px] text-emerald-300">
                  {activeWorldId ? (isEs ? "Chat Mundo" : "World Chat") : (isEs ? "Directo" : "Direct")}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFriends();
                }}
                className="p-2 rounded-xl bg-zinc-950/80 hover:bg-zinc-800/85 border border-white/10 hover:border-indigo-400/50 transition active:scale-95 cursor-pointer flex flex-col items-center gap-0.5"
              >
                <span className="text-xs">🤝</span>
                <span className="text-[10px] font-bold text-white">{isEs ? "Amigos" : "Friends"}</span>
                <span className="text-[9px] text-indigo-300">{isEs ? "Gestionar" : "Manage"}</span>
              </button>
            </div>
          </div>

          {/* Quick Footer Actions */}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                playUiClickSound("tap");
                onClose();
                onOpenSettings();
              }}
              className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer"
            >
              <i className="fas fa-cog text-emerald-400" />
              <span>{isEs ? "Configuración" : "Settings"}</span>
            </button>
            <button
              type="button"
              onClick={() => { playUiClickSound("confirm"); onClose(); }}
              className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/40 text-white font-black text-xs uppercase tracking-wider transition active:scale-95 cursor-pointer"
            >
              {isEs ? "Listo" : "Done"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export interface ConnectedFriendItem {
  friendshipId: string;
  friendId: string;
  friendName: string;
  isOnline: boolean;
  worldName?: string | null;
}

export interface ConnectedChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: ConnectedChatTab;
  onChangeTab: (tab: ConnectedChatTab) => void;
  lang: string;
  googleAccount: GoogleAccountSummary | null;
  currentUser: string | null;
  currentSessionId: string;
  onGoogleLogin: () => void;
  isGoogleLoginLoading: boolean;
  onOpenAccount: () => void;
  // Global chat (Firestore global_chat)
  globalMessages: GlobalChatMessage[];
  onSendGlobalMessage: (text: string) => Promise<void> | void;
  // World chat & commands
  inWorld: boolean;
  worldName?: string | null;
  worldMessages: string[];
  onExecuteWorldCommand: (text: string) => void;
  // Friends direct chat (Firestore friendships/{id}/messages)
  friends: ConnectedFriendItem[];
  selectedFriendshipId: string | null;
  onSelectFriendship: (friendshipId: string) => void;
  directMessages: { id: string; senderId: string; senderName: string; text: string; timestamp: number }[];
  onSendDirectMessage: (text: string) => Promise<void> | void;
  // Gemini AI Chat
  geminiConfigured: boolean;
  geminiModel: string;
  geminiMessages: GeminiChatEntry[];
  isGeminiSending: boolean;
  onSendGeminiMessage: (text: string, alsoRelayToAgent: boolean) => Promise<void> | void;
  geminiAgentEnabled: boolean;
  onToggleGeminiAgent: () => void;
  onOpenGoogleSearch?: () => void;
}

export const ConnectedChatModal: React.FC<ConnectedChatModalProps> = ({
  isOpen,
  onClose,
  activeTab,
  onChangeTab,
  lang,
  googleAccount,
  currentUser,
  currentSessionId,
  onGoogleLogin,
  isGoogleLoginLoading,
  onOpenAccount,
  globalMessages,
  onSendGlobalMessage,
  inWorld,
  worldName,
  worldMessages,
  onExecuteWorldCommand,
  friends,
  selectedFriendshipId,
  onSelectFriendship,
  directMessages,
  onSendDirectMessage,
  geminiConfigured,
  geminiModel,
  geminiMessages,
  isGeminiSending,
  onSendGeminiMessage,
  geminiAgentEnabled,
  onToggleGeminiAgent,
  onOpenGoogleSearch,
}) => {
  const [inputText, setInputText] = useState("");
  const [relayToAgent, setRelayToAgent] = useState(true);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [isOpen, activeTab, globalMessages.length, worldMessages.length, directMessages.length, geminiMessages.length]);

  if (!isOpen) return null;
  const isEs = lang === "es";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inputText.trim();
    if (!clean) return;
    setInputText("");

    if (activeTab === "global") {
      await onSendGlobalMessage(clean);
    } else if (activeTab === "world") {
      onExecuteWorldCommand(clean);
    } else if (activeTab === "friends") {
      await onSendDirectMessage(clean);
    } else if (activeTab === "gemini") {
      await onSendGeminiMessage(clean, inWorld && relayToAgent);
    }
  };

  const tabs: { id: ConnectedChatTab; icon: string; label: string; badge?: string }[] = [
    { id: "global", icon: "fa-globe", label: isEs ? "Global" : "Global", badge: `${globalMessages.length}` },
    ...(inWorld
      ? [{ id: "world" as const, icon: "fa-earth-americas", label: isEs ? "Mundo" : "World" }]
      : []),
    { id: "friends", icon: "fa-user-group", label: isEs ? "Amigos" : "Friends", badge: `${friends.length}` },
    { id: "gemini", icon: "fa-sparkles", label: "Gemini IA" },
  ];

  const effectiveTab: ConnectedChatTab = !inWorld && activeTab === "world" ? "global" : activeTab;
  const isGeminiTab = effectiveTab === "gemini";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? "Centro de Chats Conectados" : "Connected Chat Hub"}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClose}
      className="fixed inset-0 z-[100035] bg-black/78 backdrop-blur-sm safe-area-inset p-2 sm:p-5 flex flex-col items-center justify-start overflow-y-auto overscroll-contain pointer-events-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[min(40rem,calc(100vw-1rem))] h-[min(86dvh,calc(100dvh-1rem))] max-h-[calc(100dvh-1rem)] my-auto rounded-3xl flex flex-col overflow-hidden text-white transition-colors ${
          isGeminiTab
            ? "bg-black/85 backdrop-blur-xl border-2 border-purple-500/85 shadow-[0_0_32px_rgba(168,85,247,0.42)]"
            : "bg-zinc-900/96 backdrop-blur-md border-2 border-sky-500/35 shadow-2xl"
        }`}
      >
        {/* Header */}
        <div
          className={`px-3.5 sm:px-5 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${
            isGeminiTab ? "border-purple-500/35 bg-black/55" : "border-white/10 bg-zinc-950/75"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                isGeminiTab
                  ? "bg-purple-500/20 border-purple-400/70 text-purple-300 shadow-[0_0_12px_rgba(168,85,247,0.35)]"
                  : "bg-sky-500/15 border-sky-400/40 text-sky-400"
              }`}
            >
              <i className={`fas ${isGeminiTab ? "fa-sparkles" : "fa-comments"} text-sm`} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black minecraft-font uppercase tracking-wide text-white truncate">
                {isGeminiTab ? "Gemini IA Chat" : (isEs ? "Chats Conectados" : "Connected Chats")}
              </h2>
              <p className={`text-[9.5px] font-mono truncate ${isGeminiTab ? "text-purple-300/85" : "text-zinc-400"}`}>
                {googleAccount
                  ? `Google: ${googleAccount.displayName}`
                  : `${currentUser || "Invitado"} (${isEs ? "Local" : "Local"})`}
                {worldName ? ` · ${worldName}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {googleAccount ? (
              <button
                type="button"
                onClick={() => { playUiClickSound("tap"); onOpenAccount(); }}
                className={`min-h-[38px] px-2.5 py-1 rounded-full border text-[9.5px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  isGeminiTab
                    ? "bg-purple-900/45 hover:bg-purple-800/60 border-purple-400/70 text-purple-100"
                    : "bg-zinc-800 hover:bg-zinc-700 border-white/15 text-zinc-100"
                }`}
                title={isEs ? "Ver Cuenta y Conexiones" : "Account & Connections"}
              >
                {googleAccount.photoURL ? (
                  <img src={googleAccount.photoURL} alt="G" className="w-4 h-4 rounded-full" />
                ) : (
                  <i className={`fab fa-google text-[10px] ${isGeminiTab ? "text-fuchsia-300" : "text-emerald-400"}`} />
                )}
                <span className="hidden sm:inline truncate max-w-[100px]">{googleAccount.displayName}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isGoogleLoginLoading}
                onClick={() => { playUiClickSound("tap"); onGoogleLogin(); }}
                className="min-h-[38px] px-3 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-[9.5px] font-black text-white flex items-center gap-1.5 transition cursor-pointer"
              >
                <i className={isGoogleLoginLoading ? "fas fa-spinner fa-spin" : "fab fa-google text-emerald-400"} />
                <span>Google</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => { playUiClickSound("back"); onClose(); }}
              aria-label={isEs ? "Cerrar" : "Close"}
              className={`w-10 h-10 rounded-full border flex items-center justify-center transition active:scale-95 cursor-pointer ${
                isGeminiTab
                  ? "bg-black/80 hover:bg-purple-950/70 border-purple-500/60 text-purple-200 hover:text-white"
                  : "bg-zinc-800 hover:bg-zinc-700 border-white/15 text-zinc-300 hover:text-white"
              }`}
            >
              <i className="fas fa-times text-sm" />
            </button>
          </div>
        </div>

        {/* Channel Switcher Tabs */}
        <div
          className={`px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto shrink-0 ${
            isGeminiTab ? "border-purple-500/25 bg-black/45" : "border-white/10 bg-zinc-950/60"
          }`}
        >
          {tabs.map((tab) => {
            const active = effectiveTab === tab.id;
            const isTabGemini = tab.id === "gemini";
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => { playUiClickSound("tap"); onChangeTab(tab.id); }}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shrink-0 border transition cursor-pointer ${
                  isTabGemini
                    ? active
                      ? "bg-purple-700/60 border-purple-300 text-white shadow-[0_0_16px_rgba(168,85,247,0.5)]"
                      : "bg-black/80 border-purple-500/75 text-purple-200 hover:border-purple-400 shadow-[0_0_10px_rgba(168,85,247,0.22)]"
                    : active
                      ? "bg-sky-600 border-sky-400 text-white shadow"
                      : "bg-zinc-950/80 border-white/10 text-zinc-300 hover:border-white/25 hover:text-white"
                }`}
              >
                <i
                  className={`fas ${tab.icon} text-[10px] ${
                    isTabGemini
                      ? (active ? "text-fuchsia-200" : "text-purple-400")
                      : (active ? "text-white" : "text-sky-400")
                  }`}
                />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className="text-[9px] font-mono bg-black/50 border border-white/15 px-1.5 rounded-full">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Sub-bars per Tab */}
        {effectiveTab === "world" && (
          <div className="px-3 py-2 border-b border-white/10 bg-zinc-950/50 flex flex-wrap gap-1.5 shrink-0">
            {[
              { label: "☀ Día", cmd: "/day" },
              { label: "🌙 Noche", cmd: "/night" },
              { label: "❤️ Curar", cmd: "/heal" },
              { label: "⚡ Creativo", cmd: "/gamemode creative" },
              { label: "🪓 Supervivencia", cmd: "/gamemode survival" },
              { label: "🤖 Gemini ON", cmd: "/gemini on", isGemini: true },
              { label: "⛏️ Gemini Mina", cmd: "/gemini minar", isGemini: true },
            ].map((item) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => onExecuteWorldCommand(item.cmd)}
                className={`px-2 py-1 rounded-lg border text-[10px] font-bold transition active:scale-95 cursor-pointer ${
                  item.isGemini
                    ? "bg-black/80 hover:bg-purple-950/70 border-purple-500/75 text-purple-200 shadow-[0_0_10px_rgba(168,85,247,0.24)]"
                    : "bg-zinc-800 hover:bg-zinc-700 border-white/10 text-sky-200"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {effectiveTab === "friends" && (
          <div className="px-3 py-2 border-b border-white/10 bg-zinc-950/50 flex items-center gap-1.5 overflow-x-auto shrink-0">
            {friends.length === 0 ? (
              <span className="text-[10.5px] font-mono text-zinc-400 py-0.5">
                {isEs
                  ? "Aún no tienes amigos aceptados. Agrégalos desde Amigos."
                  : "No accepted friends yet. Add them from Friends."}
              </span>
            ) : (
              friends.map((f) => {
                const selected = f.friendshipId === selectedFriendshipId;
                return (
                  <button
                    key={f.friendshipId}
                    type="button"
                    onClick={() => onSelectFriendship(f.friendshipId)}
                    className={`px-2.5 py-1 rounded-xl border text-[10.5px] font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer ${
                      selected
                        ? "bg-emerald-600/35 border-emerald-400 text-white"
                        : "bg-zinc-900 border-white/10 text-zinc-300 hover:border-white/25"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${f.isOnline ? "bg-emerald-400" : "bg-zinc-600"}`} />
                    <span className="truncate max-w-[120px]">{f.friendName}</span>
                  </button>
                );
              })
            )}
          </div>
        )}

        {effectiveTab === "gemini" && (
          <div className="px-3 py-2 border-b border-purple-500/25 bg-black/45 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-[10px] font-mono">
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  geminiConfigured
                    ? "bg-purple-500/20 border-purple-400/70 text-purple-200"
                    : "bg-amber-500/20 border-amber-400/70 text-amber-200"
                }`}
              >
                {geminiConfigured ? `⚡ ${geminiModel}` : "API Key requerida"}
              </span>
              {inWorld && (
                <label className="flex items-center gap-1.5 text-purple-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={relayToAgent}
                    onChange={(e) => setRelayToAgent(e.target.checked)}
                    className="accent-purple-500"
                  />
                  <span>{isEs ? "Enviar al Agente 3D" : "Sync 3D Agent"}</span>
                </label>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenGoogleSearch && (
                <button
                  type="button"
                  onClick={() => {
                    playUiClickSound("tap");
                    onOpenGoogleSearch();
                  }}
                  className="px-2.5 py-1 rounded-lg text-[9.5px] font-black uppercase border bg-sky-700/35 hover:bg-sky-600/50 border-sky-400/70 text-sky-100 flex items-center gap-1.5 transition cursor-pointer"
                >
                  <i className="fab fa-google text-emerald-300" />
                  <span>{isEs ? "Google Búsqueda" : "Google Search"}</span>
                </button>
              )}
              {inWorld && (
                <button
                  type="button"
                  onClick={onToggleGeminiAgent}
                  className={`px-2 py-1 rounded-lg text-[9.5px] font-black uppercase border transition cursor-pointer ${
                    geminiAgentEnabled
                      ? "bg-purple-600/50 border-purple-300 text-white"
                      : "bg-black/70 border-purple-500/45 text-purple-200"
                  }`}
                >
                  🤖 {geminiAgentEnabled ? "3D ON" : "3D OFF"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Messages Area */}
        <div
          className={`flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 flex flex-col gap-2 ${
            isGeminiTab ? "bg-black/65" : "bg-zinc-950/75"
          }`}
        >
          {effectiveTab === "global" && (
            <>
              {globalMessages.length === 0 ? (
                <div className="my-auto text-center text-xs text-zinc-400 font-mono py-8">
                  {isEs
                    ? "🌐 Chat Global conectado en tiempo real. ¡Saluda a los demás jugadores!"
                    : "🌐 Real-time Global Chat connected. Say hi to other players!"}
                </div>
              ) : (
                globalMessages.map((msg) => {
                  const isMine = msg.senderId === currentSessionId || (googleAccount?.uid && msg.senderId === googleAccount.uid);
                  return (
                    <div
                      key={msg.id}
                      className={`max-w-[88%] rounded-2xl px-3 py-2 border text-xs leading-relaxed ${
                        isMine
                          ? "self-end bg-sky-600/25 border-sky-400/50 text-white"
                          : "self-start bg-zinc-800/85 border-white/10 text-zinc-100"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 mb-0.5 text-[10px] font-mono">
                        {msg.senderPhoto && (
                          <img src={msg.senderPhoto} alt="" className="w-3.5 h-3.5 rounded-full" />
                        )}
                        <span className="font-bold text-sky-300">{msg.senderName}</span>
                        {msg.isGoogle && (
                          <i className="fab fa-google text-[8.5px] text-emerald-400" title="Google" />
                        )}
                        {msg.worldName && (
                          <span className="text-[8.5px] text-zinc-400 truncate max-w-[110px]">• {msg.worldName}</span>
                        )}
                      </div>
                      <p className="break-words">{msg.text}</p>
                    </div>
                  );
                })
              )}
            </>
          )}

          {effectiveTab === "world" && (
            <>
              {worldMessages.map((msg, i) => {
                let textCol = "text-zinc-200";
                if (msg.includes("❌")) textCol = "text-rose-400";
                else if (msg.includes("🧠") || msg.includes("✨") || msg.includes("⚡")) textCol = "text-purple-300 font-semibold";
                else if (msg.includes("[Tú]")) textCol = "text-sky-300";
                return (
                  <div key={i} className={`text-xs font-mono break-words leading-relaxed bg-zinc-900/80 border border-white/10 rounded-xl px-2.5 py-1.5 ${textCol}`}>
                    {msg}
                  </div>
                );
              })}
            </>
          )}

          {effectiveTab === "friends" && (
            <>
              {!selectedFriendshipId ? (
                <div className="my-auto text-center text-xs text-zinc-400 font-mono py-8">
                  {isEs
                    ? "Selecciona un amigo arriba para abrir tu chat directo en tiempo real."
                    : "Select a friend above to start a real-time direct chat."}
                </div>
              ) : directMessages.length === 0 ? (
                <div className="my-auto text-center text-xs text-zinc-400 font-mono py-8">
                  {isEs
                    ? "Sin mensajes aún con este amigo. ¡Envía el primero!"
                    : "No messages with this friend yet. Send the first one!"}
                </div>
              ) : (
                directMessages.map((m) => {
                  const isMine = m.senderId === currentSessionId || (googleAccount?.uid && m.senderId === googleAccount.uid);
                  return (
                    <div
                      key={m.id}
                      className={`max-w-[88%] rounded-2xl px-3 py-2 border text-xs ${
                        isMine
                          ? "self-end bg-emerald-600/25 border-emerald-400/50 text-white"
                          : "self-start bg-zinc-800/85 border-white/10 text-zinc-100"
                      }`}
                    >
                      <div className="text-[9.5px] font-mono text-emerald-300 font-bold mb-0.5">{m.senderName}</div>
                      <p className="break-words">{m.text}</p>
                    </div>
                  );
                })
              )}
            </>
          )}

          {effectiveTab === "gemini" && (
            <>
              {geminiMessages.length === 0 ? (
                <div className="my-auto text-center flex flex-col items-center gap-3 py-6">
                  <div className="w-12 h-12 rounded-2xl bg-purple-500/20 border border-purple-400/70 flex items-center justify-center text-xl shadow-[0_0_20px_rgba(168,85,247,0.35)]">
                    ✨
                  </div>
                  <p className="text-xs text-purple-200 max-w-sm">
                    {isEs
                      ? "Pregunta lo que quieras a Gemini IA: estrategias, crafteos, minería o dale órdenes en el mundo."
                      : "Ask Gemini AI anything: crafting tips, mining strategy, or commands."}
                  </p>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {(isEs
                      ? [
                          "¿Cómo consigo diamantes rápido?",
                          "Dame ideas para construir una base",
                          "¿Qué comandos puedo usar en el juego?",
                        ]
                      : [
                          "How do I find diamonds fast?",
                          "Give me base building ideas",
                          "What commands can I use?",
                        ]
                    ).map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => onSendGeminiMessage(prompt, inWorld && relayToAgent)}
                        className="px-2.5 py-1 rounded-xl bg-black/80 hover:bg-purple-950/70 border border-purple-500/60 text-[10px] font-bold text-purple-200 transition cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                geminiMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[90%] rounded-2xl px-3 py-2 border text-xs leading-relaxed ${
                      m.role === "user"
                        ? "self-end bg-purple-950/65 border-purple-400/80 text-white"
                        : m.role === "system"
                          ? "self-center bg-amber-950/55 border-amber-400/60 text-amber-200 text-[11px] font-mono"
                          : "self-start bg-black/80 border-fuchsia-400/65 text-purple-50 shadow-[0_0_14px_rgba(168,85,247,0.2)]"
                    }`}
                  >
                    <div className="text-[9.5px] font-mono text-purple-300 font-bold mb-0.5 flex items-center gap-1.5">
                      <span>{m.senderName}</span>
                      {m.model && <span className="text-[8.5px] text-purple-400/80">• {m.model}</span>}
                    </div>
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  </div>
                ))
              )}
              {isGeminiSending && (
                <div className="self-start bg-black/75 border border-purple-500/50 rounded-2xl px-3 py-2 text-xs text-purple-300 font-mono flex items-center gap-2">
                  <i className="fas fa-spinner fa-spin" />
                  <span>{isEs ? "Gemini está pensando..." : "Gemini is thinking..."}</span>
                </div>
              )}
            </>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className={`p-3 border-t flex gap-2 shrink-0 ${
            isGeminiTab ? "border-purple-500/35 bg-black/75" : "border-white/10 bg-zinc-950/85"
          }`}
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={effectiveTab === "friends" && !selectedFriendshipId}
            placeholder={
              effectiveTab === "global"
                ? (isEs ? "Escribe en el Chat Global..." : "Message Global Chat...")
                : effectiveTab === "world"
                  ? (isEs ? "Mensaje o comando (/day, /gemini...)..." : "Message or command...")
                  : effectiveTab === "friends"
                    ? (selectedFriendshipId
                        ? (isEs ? "Mensaje directo a tu amigo..." : "Direct message to friend...")
                        : (isEs ? "Elige un amigo arriba primero" : "Pick a friend above first"))
                    : (isEs ? "Pregunta a Gemini IA..." : "Ask Gemini AI...")
            }
            className={`flex-1 min-w-0 text-white border rounded-2xl px-3.5 py-2.5 text-xs font-mono focus:outline-none placeholder:text-zinc-500 disabled:opacity-50 ${
              isGeminiTab
                ? "bg-black/85 border-purple-500/65 focus:border-purple-300"
                : "bg-zinc-900 border-white/15 focus:border-sky-400"
            }`}
          />
          <button
            type="submit"
            disabled={
              !inputText.trim() ||
              (effectiveTab === "friends" && !selectedFriendshipId) ||
              (effectiveTab === "gemini" && isGeminiSending)
            }
            className={`px-4 sm:px-5 py-2.5 rounded-2xl disabled:opacity-45 border text-white font-black text-xs uppercase tracking-wider transition active:scale-95 shrink-0 cursor-pointer ${
              isGeminiTab
                ? "bg-purple-600/80 hover:bg-purple-500/90 border-purple-300/80 shadow-[0_0_16px_rgba(168,85,247,0.4)]"
                : "bg-sky-600 hover:bg-sky-500 border-sky-400/50"
            }`}
          >
            {isEs ? "Enviar" : "Send"}
          </button>
        </form>
      </div>
    </div>
  );
};
