import React, { useMemo, useState } from "react";
import { AddonManifest, InstalledAddonState } from "../types";
import {
  ADDONS_CATALOG,
  ENGINE_VERSION,
  isAddonCompatible,
  validateExternalAddonManifest,
} from "../services/addonsCatalog";
import { resolveAddonDependencies } from "../services/addonsRuntime";

interface AddonsHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: "es" | "en";
  indefCoins: number;
  isOwnerGiftAccount?: boolean;
  installedAddons: Record<string, InstalledAddonState>;
  customAddons: AddonManifest[];
  activeWorldAddons?: string[];
  activeWorldName?: string | null;
  onInstallOrBuyAddon: (manifest: AddonManifest) => Promise<{ ok: boolean; message: string }>;
  onUninstallAddon: (addonId: string) => void;
  onToggleGlobalAddon: (addonId: string) => void;
  onToggleWorldAddon?: (addonId: string) => void;
  onImportCustomManifest: (manifest: AddonManifest) => void;
  onOpenIndefTopup?: () => void;
}

const PERM_LABELS: Record<string, { es: string; en: string }> = {
  blocks: { es: "Bloques", en: "Blocks" },
  player_physics: { es: "Física", en: "Physics" },
  loot: { es: "Botín", en: "Loot" },
  worldgen: { es: "Mundo", en: "Worldgen" },
  audio: { es: "Audio 3D", en: "3D Audio" },
  visuals: { es: "Gráficos", en: "Visuals" },
  entities: { es: "Criaturas", en: "Entities" },
  hud: { es: "HUD", en: "HUD" },
};

export const AddonsHubModal: React.FC<AddonsHubModalProps> = ({
  isOpen,
  onClose,
  lang,
  indefCoins,
  isOwnerGiftAccount = false,
  installedAddons,
  customAddons,
  activeWorldAddons = [],
  activeWorldName = null,
  onInstallOrBuyAddon,
  onUninstallAddon,
  onToggleGlobalAddon,
  onToggleWorldAddon,
  onImportCustomManifest,
  onOpenIndefTopup,
}) => {
  const [tierFilter, setTierFilter] = useState<"all" | "free" | "paid" | "installed">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [statusBanner, setStatusBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showManifestImporter, setShowManifestImporter] = useState(false);
  const [manifestInput, setManifestInput] = useState("");

  const allManifests = useMemo(
    () => [...ADDONS_CATALOG, ...customAddons],
    [customAddons]
  );

  const counts = useMemo(() => {
    const free = allManifests.filter((a) => a.tier === "free").length;
    const paid = allManifests.filter((a) => a.tier === "paid").length;
    const installed = Object.keys(installedAddons).length;
    const active = Object.values(installedAddons).filter((s) => s.enabledGlobal).length;
    return { free, paid, installed, active };
  }, [allManifests, installedAddons]);

  const filtered = useMemo(() => {
    return allManifests.filter((a) => {
      if (tierFilter === "free" && a.tier !== "free") return false;
      if (tierFilter === "paid" && a.tier !== "paid") return false;
      if (tierFilter === "installed" && !installedAddons[a.id]) return false;
      if (categoryFilter !== "all" && a.category !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${a.nameEs} ${a.nameEn} ${a.descriptionEs} ${a.author} ${a.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allManifests, tierFilter, categoryFilter, search, installedAddons]);

  if (!isOpen) return null;

  const handleAction = async (manifest: AddonManifest) => {
    const res = await onInstallOrBuyAddon(manifest);
    setStatusBanner({ type: res.ok ? "ok" : "err", text: res.message });
    setTimeout(() => setStatusBanner(null), 3200);
  };

  const handleValidateAndImport = () => {
    const check = validateExternalAddonManifest(manifestInput);
    if (!check.valid || !check.manifest) {
      setStatusBanner({
        type: "err",
        text: check.errors.join(" · "),
      });
      return;
    }
    onImportCustomManifest(check.manifest);
    setManifestInput("");
    setShowManifestImporter(false);
    setStatusBanner({
      type: "ok",
      text: lang === "es"
        ? `Addon '${check.manifest.nameEs}' validado e instalado.`
        : `Addon '${check.manifest.nameEn}' validated & installed.`,
    });
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[100020] bg-black/90 flex flex-col items-center justify-start safe-area-inset p-2 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div className="voxel-panel bg-zinc-950 border-2 border-emerald-500/60 w-full max-w-[min(68rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] my-auto flex flex-col overflow-hidden text-white">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-zinc-800 bg-zinc-900/90 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 bg-emerald-600/25 border-2 border-emerald-400 flex items-center justify-center text-emerald-300">
              <i className="fas fa-puzzle-piece text-xl" />
            </div>
            <div>
              <h2 className="text-lg sm:text-2xl font-black uppercase tracking-tight minecraft-font flex items-center gap-2 flex-wrap">
                <span>{lang === "es" ? "CATÁLOGO DE ADDONS" : "ADDONS MARKETPLACE"}</span>
                <span className="text-[10px] font-mono bg-zinc-800 border border-emerald-500/40 px-2 py-0.5 text-emerald-300">
                  {counts.free} {lang === "es" ? "GRATIS" : "FREE"} + {counts.paid} INDEFS
                </span>
              </h2>
              <p className="text-[11px] font-mono text-zinc-400">
                {lang === "es"
                  ? `Motor v${ENGINE_VERSION} • ${counts.installed} instalados • ${counts.active} activos globalmente`
                  : `Engine v${ENGINE_VERSION} • ${counts.installed} installed • ${counts.active} active globally`}
                {activeWorldName ? ` • ${lang === "es" ? "Mundo:" : "World:"} ${activeWorldName}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="bg-zinc-900 border-2 border-emerald-500/50 px-3 py-1.5 flex items-center gap-2">
              <span className="text-amber-300 font-black text-sm">◈</span>
              <span className="font-mono font-black text-sm text-emerald-300 tabular-nums">
                {indefCoins.toLocaleString()}
              </span>
              {onOpenIndefTopup && (
                <button
                  type="button"
                  onClick={onOpenIndefTopup}
                  className="bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black px-1.5 py-0.5 text-xs cursor-pointer"
                >
                  +
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowManifestImporter((v) => !v)}
              className="voxel-btn bg-sky-700 hover:bg-sky-600 border-sky-400 px-3 py-2 text-xs font-black uppercase cursor-pointer flex items-center gap-1.5"
            >
              <i className="fas fa-file-code" />
              <span>{lang === "es" ? "Importar JSON" : "Import JSON"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="voxel-btn bg-zinc-800 hover:bg-zinc-700 border-zinc-600 w-10 h-10 flex items-center justify-center cursor-pointer"
              aria-label="Cerrar Addons"
            >
              <i className="fas fa-times" />
            </button>
          </div>
        </div>

        {/* Status Toast */}
        {statusBanner && (
          <div
            className={`px-4 py-2 text-xs font-bold font-mono border-b ${
              statusBanner.type === "ok"
                ? "bg-emerald-950/90 text-emerald-300 border-emerald-500/40"
                : "bg-rose-950/90 text-rose-300 border-rose-500/40"
            }`}
          >
            {statusBanner.text}
          </div>
        )}

        {/* Custom Manifest Validator Drawer */}
        {showManifestImporter && (
          <div className="p-4 bg-zinc-900 border-b-2 border-sky-500/40 flex flex-col gap-2 shrink-0">
            <div className="flex justify-between items-center">
              <span className="text-xs font-black uppercase text-sky-300">
                {lang === "es"
                  ? "Validador de Manifiesto de Addon (JSON)"
                  : "Addon Manifest Validator (JSON)"}
              </span>
              <button
                type="button"
                onClick={() =>
                  setManifestInput(
                    JSON.stringify(
                      {
                        id: "addon_custom_example",
                        nameEs: "Mi Pack Personalizado",
                        version: "1.0.0",
                        minEngineVersion: "2.0.0",
                        permissions: ["visuals", "hud"],
                        category: "visuals",
                      },
                      null,
                      2
                    )
                  )
                }
                className="text-[11px] font-mono text-sky-400 underline cursor-pointer"
              >
                {lang === "es" ? "Cargar plantilla" : "Load sample"}
              </button>
            </div>
            <textarea
              value={manifestInput}
              onChange={(e) => setManifestInput(e.target.value)}
              rows={4}
              placeholder='{"id":"addon_mi_pack","nameEs":"Pack Luz","version":"1.0.0","permissions":["visuals"]}'
              className="w-full bg-zinc-950 border-2 border-zinc-700 p-2 font-mono text-xs text-emerald-200 focus:border-sky-400 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManifestImporter(false)}
                className="px-3 py-1.5 bg-zinc-800 text-zinc-300 text-xs font-bold uppercase cursor-pointer"
              >
                {lang === "es" ? "Cancelar" : "Cancel"}
              </button>
              <button
                type="button"
                onClick={handleValidateAndImport}
                className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-black uppercase cursor-pointer"
              >
                {lang === "es" ? "Validar e Instalar" : "Validate & Install"}
              </button>
            </div>
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="p-3 bg-zinc-900/50 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all", label: lang === "es" ? `Todos (${allManifests.length})` : `All (${allManifests.length})` },
              { id: "free", label: lang === "es" ? `Gratis (${counts.free})` : `Free (${counts.free})` },
              { id: "paid", label: lang === "es" ? `Premium Indefs (${counts.paid})` : `Paid Indefs (${counts.paid})` },
              { id: "installed", label: lang === "es" ? `Instalados (${counts.installed})` : `Installed (${counts.installed})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTierFilter(tab.id as any)}
                className={`px-3 py-1.5 text-xs font-black uppercase border-2 cursor-pointer transition ${
                  tierFilter === tab.id
                    ? "bg-emerald-500 text-zinc-950 border-emerald-300"
                    : "bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="bg-zinc-900 border-2 border-zinc-700 px-2.5 py-1.5 text-xs font-bold text-zinc-200 focus:outline-none"
            >
              <option value="all">{lang === "es" ? "Todas las categorías" : "All categories"}</option>
              <option value="gameplay">{lang === "es" ? "Jugabilidad" : "Gameplay"}</option>
              <option value="world">{lang === "es" ? "Mundo" : "World"}</option>
              <option value="visuals">{lang === "es" ? "Visuales" : "Visuals"}</option>
              <option value="tech">{lang === "es" ? "Tecnología & HUD" : "Tech & HUD"}</option>
              <option value="creatures">{lang === "es" ? "Criaturas" : "Creatures"}</option>
              <option value="audio">{lang === "es" ? "Audio 3D" : "3D Audio"}</option>
            </select>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={lang === "es" ? "Buscar addon..." : "Search addons..."}
              className="bg-zinc-900 border-2 border-zinc-700 px-3 py-1.5 text-xs text-white focus:border-emerald-400 focus:outline-none min-w-[160px]"
            />
          </div>
        </div>

        {/* Addon Cards Grid */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((addon) => {
            const inst = installedAddons[addon.id];
            const compatible = isAddonCompatible(addon);
            const depCheck = resolveAddonDependencies(addon.id, installedAddons, allManifests);
            const isWorldActive = activeWorldAddons.includes(addon.id);
            const isGlobalActive = Boolean(inst?.enabledGlobal);
            const canAfford = addon.tier === "free" || isOwnerGiftAccount || indefCoins >= addon.priceIndefs;

            return (
              <div
                key={addon.id}
                className="bg-zinc-900 border-2 border-zinc-800 hover:border-zinc-600 p-3.5 flex flex-col justify-between gap-2.5"
                style={{ borderTopWidth: "4px", borderTopColor: addon.accentColor }}
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-10 h-10 bg-zinc-950 border-2 border-zinc-700 flex items-center justify-center shrink-0"
                        style={{ color: addon.accentColor }}
                      >
                        <i className={`fas ${addon.icon} text-base`} />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-black text-white truncate">
                          {lang === "es" ? addon.nameEs : addon.nameEn}
                        </h3>
                        <p className="text-[10px] font-mono text-zinc-400">
                          v{addon.version} • {addon.author}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {addon.tier === "free" ? (
                        <span className="bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-mono font-black px-2 py-0.5 uppercase">
                          {lang === "es" ? "GRATIS" : "FREE"}
                        </span>
                      ) : (
                        <span className="bg-amber-500/20 border border-amber-400/60 text-amber-300 text-[10px] font-mono font-black px-2 py-0.5">
                          {isOwnerGiftAccount ? "🎁 0 ◈" : `${addon.priceIndefs} ◈`}
                        </span>
                      )}
                      {!compatible && (
                        <span className="bg-rose-500/20 border border-rose-500 text-rose-300 text-[9px] font-mono px-1.5 py-0.5">
                          Req v{addon.minEngineVersion}
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-zinc-300 leading-snug">
                    {lang === "es" ? addon.descriptionEs : addon.descriptionEn}
                  </p>

                  <div className="bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-[11px] font-mono text-emerald-300">
                    <i className="fas fa-bolt mr-1.5 text-amber-400" />
                    {lang === "es" ? addon.effectsSummaryEs : addon.effectsSummaryEn}
                  </div>

                  {/* Permissions */}
                  <div className="flex flex-wrap gap-1">
                    {addon.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="text-[9px] font-mono uppercase px-1.5 py-0.5 bg-zinc-950 border border-zinc-700 text-zinc-400"
                      >
                        {lang === "es" ? PERM_LABELS[perm]?.es || perm : PERM_LABELS[perm]?.en || perm}
                      </span>
                    ))}
                  </div>

                  {!depCheck.ok && depCheck.missingDeps.length > 0 && (
                    <div className="text-[10px] font-mono text-amber-300 bg-amber-950/40 border border-amber-500/40 px-2 py-1">
                      <i className="fas fa-link mr-1" />
                      {lang === "es" ? "Requiere instalar:" : "Requires:"}{" "}
                      {depCheck.missingDeps
                        .map((id) => allManifests.find((m) => m.id === id)?.nameEs || id)
                        .join(", ")}
                    </div>
                  )}
                </div>

                {/* Action Footer */}
                <div className="pt-2 border-t border-zinc-800 flex flex-wrap items-center gap-1.5">
                  {!inst ? (
                    <button
                      type="button"
                      disabled={!compatible || (!canAfford && addon.tier === "paid")}
                      onClick={() => handleAction(addon)}
                      className={`flex-1 min-h-[38px] px-3 py-1.5 text-xs font-black uppercase border-2 transition cursor-pointer ${
                        !compatible
                          ? "bg-zinc-800 border-zinc-700 text-zinc-500 cursor-not-allowed"
                          : addon.tier === "paid" && !canAfford
                            ? "bg-zinc-900 border-rose-500/40 text-rose-300 cursor-not-allowed"
                            : addon.tier === "paid"
                              ? "bg-amber-500 hover:bg-amber-400 border-amber-300 text-zinc-950"
                              : "bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white"
                      }`}
                    >
                      {addon.tier === "free"
                        ? lang === "es"
                          ? "Instalar Gratis"
                          : "Install Free"
                        : isOwnerGiftAccount
                          ? lang === "es"
                            ? "Obtener Gratis (Dueño)"
                            : "Claim Owner"
                          : canAfford
                            ? `${lang === "es" ? "Comprar" : "Buy"} · ${addon.priceIndefs} ◈`
                            : `${lang === "es" ? "Faltan Indefs" : "Need Indefs"} (${addon.priceIndefs}◈)`}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onToggleGlobalAddon(addon.id)}
                        className={`flex-1 min-h-[36px] px-2.5 py-1 text-[11px] font-black uppercase border-2 cursor-pointer ${
                          isGlobalActive
                            ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-300 text-white"
                            : "bg-zinc-800 hover:bg-zinc-700 border-zinc-600 text-zinc-300"
                        }`}
                      >
                        {isGlobalActive
                          ? lang === "es"
                            ? "✓ Activo"
                            : "✓ Enabled"
                          : lang === "es"
                            ? "Activar Global"
                            : "Enable Global"}
                      </button>

                      {onToggleWorldAddon && activeWorldName && (
                        <button
                          type="button"
                          onClick={() => onToggleWorldAddon(addon.id)}
                          className={`min-h-[36px] px-2.5 py-1 text-[11px] font-black uppercase border-2 cursor-pointer ${
                            isWorldActive
                              ? "bg-sky-600 border-sky-300 text-white"
                              : "bg-zinc-800 border-zinc-600 text-zinc-300"
                          }`}
                          title={lang === "es" ? "Activar en mundo actual" : "Toggle for current world"}
                        >
                          {isWorldActive ? "En Mundo ✓" : "+ Mundo"}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onUninstallAddon(addon.id)}
                        className="min-h-[36px] w-9 bg-zinc-800 hover:bg-rose-900/70 border-2 border-zinc-700 hover:border-rose-500 text-zinc-400 hover:text-rose-200 flex items-center justify-center cursor-pointer"
                        title={lang === "es" ? "Desinstalar" : "Uninstall"}
                      >
                        <i className="fas fa-trash text-xs" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
