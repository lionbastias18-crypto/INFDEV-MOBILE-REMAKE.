import React, { useEffect, useState } from "react";
import { Vector3D } from "../types";
import {
  ActiveChristmasActivity,
  CHRISTMAS_ACTIVITIES,
  CHRISTMAS_NPCS,
  ChristmasActivityDef,
  ChristmasExpansionState,
  ChristmasNpcDef,
  HIDDEN_GIFTS_WORLD,
  POLAR_ZONES,
  PolarZoneDef,
  WORKSHOP_TOY_RECIPES,
  WorkshopRecipeDef,
} from "../services/christmasExpansion";

export interface ChristmasExpansionTabsProps {
  tab: "polar" | "npcs" | "workshop" | "activities";
  lang: "es" | "en";
  candyCoins: number;
  isInNorthPoleWorld: boolean;
  playerPos: Vector3D;
  expansionState: ChristmasExpansionState;
  activeActivity: ActiveChristmasActivity | null;
  onLaunchNorthPoleWorld: () => void;
  onTeleportToPos: (pos: { x: number; y: number; z: number }, label: string) => void;
  onTalkToNpc: (npc: ChristmasNpcDef) => void;
  onCraftWorkshopRecipe: (recipe: WorkshopRecipeDef) => void;
  onStartActivity: (activity: ChristmasActivityDef) => void;
  onCancelActivity: () => void;
  onChangeSnowIntensity: (pref: ChristmasExpansionState["snowIntensityPref"]) => void;
}

export const ChristmasExpansionTabs: React.FC<ChristmasExpansionTabsProps> = ({
  tab,
  lang,
  candyCoins,
  isInNorthPoleWorld,
  playerPos,
  expansionState,
  activeActivity,
  onLaunchNorthPoleWorld,
  onTeleportToPos,
  onTalkToNpc,
  onCraftWorkshopRecipe,
  onStartActivity,
  onCancelActivity,
  onChangeSnowIntensity,
}) => {
  const es = lang === "es";

  if (tab === "polar") {
    const discoveredCount = expansionState.discoveredZones.length;
    const collectedCount = expansionState.collectedHiddenGiftIds.length;
    return (
      <div className="flex flex-col gap-3.5">
        <div className="rounded-2xl border border-sky-400/30 bg-gradient-to-r from-sky-950/70 via-emerald-950/50 to-indigo-950/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-white font-black text-sm sm:text-base flex items-center gap-2">
              <i className="fas fa-compass text-sky-300" />
              <span>{es ? "Mundo Polo Norte (12 Zonas)" : "North Pole World (12 Zones)"}</span>
            </h3>
            <p className="text-xs text-zinc-300 mt-1">
              {es
                ? `Zonas descubiertas: ${discoveredCount}/${POLAR_ZONES.length} · Regalos ocultos: ${collectedCount}/${HIDDEN_GIFTS_WORLD.length} · Árbol gigante: ${expansionState.treeLit ? "ENCENDIDO ✨" : "Apagado"}`
                : `Zones discovered: ${discoveredCount}/${POLAR_ZONES.length} · Hidden gifts: ${collectedCount}/${HIDDEN_GIFTS_WORLD.length} · Giant tree: ${expansionState.treeLit ? "LIT ✨" : "Unlit"}`}
            </p>
          </div>
          {!isInNorthPoleWorld ? (
            <button
              type="button"
              onClick={onLaunchNorthPoleWorld}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-emerald-600 hover:brightness-110 text-white text-xs font-black uppercase tracking-wider border border-white/20 shadow cursor-pointer flex items-center gap-2"
            >
              <i className="fas fa-snowflake" />
              <span>{es ? "Entrar al Polo Norte" : "Enter North Pole"}</span>
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-black uppercase">
              {es ? "Estás en el Polo Norte" : "Inside North Pole"}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {POLAR_ZONES.map((zone: PolarZoneDef) => {
            const discovered = expansionState.discoveredZones.includes(zone.id);
            const dist = Math.round(
              Math.hypot(playerPos.x - zone.center.x, playerPos.z - zone.center.z)
            );
            return (
              <div
                key={zone.id}
                className={`rounded-2xl border p-3.5 flex flex-col gap-2 ${
                  discovered
                    ? "bg-emerald-950/25 border-emerald-400/35"
                    : zone.isSecret
                    ? "bg-purple-950/25 border-purple-400/30"
                    : "bg-zinc-900/75 border-white/10"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-sm shrink-0"
                      style={{ backgroundColor: `${zone.accentHex}33`, border: `1px solid ${zone.accentHex}66` }}
                    >
                      <i className={`fas ${zone.icon}`} style={{ color: zone.accentHex }} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-white truncate">
                        {es ? zone.nameEs : zone.nameEn}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        {zone.isSecret ? (es ? "Zona Secreta" : "Secret Zone") : `${zone.center.x}, ${zone.center.z}`}
                        {isInNorthPoleWorld ? ` · ${dist}m` : ""}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                      discovered
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    {discovered ? (es ? "Visitada" : "Found") : `+${zone.rewardCandyCoins} 🍬`}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-snug">
                  {es ? zone.descEs : zone.descEn}
                </p>
                <div className="flex flex-wrap gap-1 mt-auto pt-1">
                  {zone.landmarksEs.slice(0, 3).map((lm) => (
                    <span
                      key={lm}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-zinc-300 border border-white/5"
                    >
                      {lm}
                    </span>
                  ))}
                </div>
                {isInNorthPoleWorld && (
                  <button
                    type="button"
                    onClick={() =>
                      onTeleportToPos(
                        { x: zone.center.x, y: zone.center.y + 1, z: zone.center.z + 2 },
                        es ? zone.nameEs : zone.nameEn
                      )
                    }
                    className="mt-1 min-h-[36px] w-full rounded-lg bg-sky-600/30 hover:bg-sky-600/45 border border-sky-400/40 text-sky-100 text-[11px] font-bold cursor-pointer"
                  >
                    {es ? "Viajar aquí" : "Travel here"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (tab === "npcs") {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {CHRISTMAS_NPCS.map((npc) => {
          const talked = expansionState.talkedNpcIds.includes(npc.id);
          const homeZone = POLAR_ZONES.find((z) => z.id === npc.zoneId);
          return (
            <div
              key={npc.id}
              className="rounded-2xl border border-white/10 bg-zinc-900/80 p-3.5 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-10 h-10 rounded-xl border border-white/20 flex items-center justify-center text-white text-base font-black shrink-0"
                    style={{ backgroundColor: npc.bodyColor }}
                  >
                    {npc.archetype === "santa"
                      ? "🎅"
                      : npc.archetype === "reindeer"
                      ? "🦌"
                      : npc.archetype === "elf"
                      ? "🧝"
                      : npc.archetype === "ice_guardian"
                      ? "🧊"
                      : npc.archetype === "aurora_spirit"
                      ? "✨"
                      : "⛄"}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black text-white truncate">
                      {es ? npc.nameEs : npc.nameEn}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {es ? npc.roleEs : npc.roleEn}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                    talked
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-200"
                  }`}
                >
                  {talked ? (es ? "Saludado" : "Met") : (es ? "Nuevo" : "New")}
                </span>
              </div>
              <p className="text-xs text-zinc-300 italic leading-snug">
                “{(es ? npc.dialoguesEs : npc.dialoguesEn)[0]}”
              </p>
              <div className="flex items-center justify-between gap-2 mt-auto">
                <span className="text-[10px] font-mono text-zinc-400 truncate">
                  {homeZone ? (es ? homeZone.nameEs : homeZone.nameEn) : npc.zoneId}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isInNorthPoleWorld && (
                    <button
                      type="button"
                      onClick={() =>
                        onTeleportToPos(
                          { x: npc.homePos.x, y: npc.homePos.y + 1, z: npc.homePos.z + 2 },
                          es ? npc.nameEs : npc.nameEn
                        )
                      }
                      className="min-h-[34px] px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 text-[11px] font-bold cursor-pointer"
                    >
                      {es ? "Ir" : "Go"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onTalkToNpc(npc)}
                    className="min-h-[34px] px-3 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-[11px] font-black cursor-pointer"
                  >
                    {es ? "Hablar" : "Talk"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  if (tab === "workshop") {
    return (
      <div className="flex flex-col gap-3.5">
        <div className="rounded-2xl border border-amber-400/30 bg-amber-950/25 p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-amber-200">
              <i className="fas fa-hammer mr-2" />
              {es ? "Taller de Papá Noel — Fabricación y Envoltura" : "Santa's Workshop — Crafting & Wrapping"}
            </h3>
            <p className="text-xs text-zinc-300 mt-0.5">
              {es
                ? `Juguetes y regalos creados: ${expansionState.workshopToysCrafted} · Usa tus Candy Coins para fabricar objetos reales del mundo.`
                : `Toys & gifts crafted: ${expansionState.workshopToysCrafted} · Spend Candy Coins to craft real world items.`}
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-rose-200 bg-rose-500/20 border border-rose-400/30 px-2.5 py-1 rounded-lg">
            🍬 {candyCoins.toLocaleString()}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {WORKSHOP_TOY_RECIPES.map((recipe) => {
            const canAfford = candyCoins >= recipe.candyCost;
            return (
              <div
                key={recipe.id}
                className="rounded-2xl border border-white/10 bg-zinc-900/80 p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: `${recipe.accentHex}33`, border: `1px solid ${recipe.accentHex}66` }}
                    >
                      <i className={`fas ${recipe.icon}`} style={{ color: recipe.accentHex }} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-black text-white truncate">
                        {es ? recipe.nameEs : recipe.nameEn}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {recipe.materialHintEs} · x{recipe.outputCount}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-amber-300 shrink-0">
                    -{recipe.candyCost} 🍬
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300">{recipe.descEs}</p>
                <button
                  type="button"
                  disabled={!canAfford}
                  onClick={() => onCraftWorkshopRecipe(recipe)}
                  className={`mt-auto min-h-[38px] w-full rounded-xl text-xs font-black uppercase tracking-wider border transition ${
                    canAfford
                      ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-300/40 text-white cursor-pointer"
                      : "bg-zinc-800 border-white/10 text-zinc-500 cursor-not-allowed"
                  }`}
                >
                  {canAfford
                    ? es
                      ? `Fabricar (+${recipe.rewardCandyCoins} bonus)`
                      : `Craft (+${recipe.rewardCandyCoins} bonus)`
                    : es
                    ? "Faltan Candy Coins"
                    : "Need Candy Coins"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Activities tab
  const snowOptions: Array<{ id: ChristmasExpansionState["snowIntensityPref"]; label: string }> = [
    { id: "auto", label: es ? "Auto" : "Auto" },
    { id: "light", label: es ? "Suave" : "Light" },
    { id: "medium", label: es ? "Media" : "Medium" },
    { id: "heavy", label: es ? "Ventisca" : "Heavy" },
  ];

  return (
    <div className="flex flex-col gap-3.5">
      <div className="rounded-2xl border border-white/10 bg-zinc-900/75 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-bold text-zinc-200">
          <i className="fas fa-wind text-sky-300 mr-2" />
          {es ? "Intensidad de nieve en el Polo Norte" : "North Pole Snow Intensity"}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {snowOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeSnowIntensity(opt.id)}
              className={`min-h-[34px] px-3 rounded-lg text-[11px] font-bold border cursor-pointer ${
                expansionState.snowIntensityPref === opt.id
                  ? "bg-sky-600/40 border-sky-400 text-white"
                  : "bg-zinc-800 border-white/10 text-zinc-400 hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {!isInNorthPoleWorld && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-950/25 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <span>
            {es
              ? "Las actividades con checkpoints 3D se juegan dentro del mundo Polo Norte."
              : "Checkpoint activities run inside the North Pole world."}
          </span>
          <button
            type="button"
            onClick={onLaunchNorthPoleWorld}
            className="min-h-[36px] px-3 rounded-lg bg-amber-500/80 hover:bg-amber-400 text-zinc-950 font-black cursor-pointer"
          >
            {es ? "Crear / Entrar" : "Create / Enter"}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {CHRISTMAS_ACTIVITIES.map((act) => {
          const isRunning = activeActivity?.activityId === act.id;
          return (
            <div
              key={act.id}
              className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 ${
                isRunning
                  ? "bg-sky-950/40 border-sky-400"
                  : "bg-zinc-900/80 border-white/10"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${act.accentHex}33`, border: `1px solid ${act.accentHex}66` }}
                  >
                    <i className={`fas ${act.icon}`} style={{ color: act.accentHex }} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-black text-white truncate">
                      {es ? act.nameEs : act.nameEn}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-400">
                      {act.timeLimitSec > 0 ? `${act.timeLimitSec}s · ` : ""}
                      {act.checkpoints.length} {es ? "puntos" : "steps"} · +{act.rewardCandyCoins} 🍬
                    </div>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-zinc-300 leading-snug">
                {es ? act.descEs : act.descEn}
              </p>
              <button
                type="button"
                onClick={() => (isRunning ? onCancelActivity() : onStartActivity(act))}
                className={`mt-auto min-h-[38px] w-full rounded-xl text-xs font-black uppercase tracking-wider border cursor-pointer ${
                  isRunning
                    ? "bg-rose-600/80 hover:bg-rose-500 border-rose-300/40 text-white"
                    : "bg-sky-600 hover:bg-sky-500 border-sky-300/40 text-white"
                }`}
              >
                {isRunning
                  ? es
                    ? "Cancelar actividad"
                    : "Cancel activity"
                  : es
                  ? "Iniciar actividad"
                  : "Start activity"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ChristmasNpcDialogCard: React.FC<{
  npc: ChristmasNpcDef;
  lang: "es" | "en";
  onClose: () => void;
  onStartHintActivity?: (activityId: ChristmasActivityDef["id"]) => void;
}> = ({ npc, lang, onClose, onStartHintActivity }) => {
  const es = lang === "es";
  const lines = es ? npc.dialoguesEs : npc.dialoguesEn;
  const [lineIdx, setLineIdx] = useState(0);

  return (
    <div
      className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[100040] w-[min(92vw,420px)] rounded-2xl bg-slate-950/95 border border-sky-400/50 shadow-2xl p-4 text-white"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-black text-sky-200">{es ? npc.nameEs : npc.nameEn}</div>
          <div className="text-[11px] text-zinc-400">{es ? npc.roleEs : npc.roleEn}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center text-xs cursor-pointer"
          aria-label="Cerrar"
        >
          <i className="fas fa-times" />
        </button>
      </div>
      <p className="mt-2.5 text-xs sm:text-sm text-zinc-100 leading-relaxed">
        “{lines[lineIdx % lines.length]}”
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {lines.length > 1 && (
          <button
            type="button"
            onClick={() => setLineIdx((i) => (i + 1) % lines.length)}
            className="min-h-[34px] px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
          >
            {es ? "Siguiente" : "Next"}
          </button>
        )}
        {npc.activityHintId && onStartHintActivity && (
          <button
            type="button"
            onClick={() => onStartHintActivity(npc.activityHintId!)}
            className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-black cursor-pointer"
          >
            {es ? "Ir a la actividad" : "Play activity"}
          </button>
        )}
      </div>
    </div>
  );
};

export const ChristmasActivityHudBanner: React.FC<{
  activity: ActiveChristmasActivity;
  lang: "es" | "en";
  onCancel: () => void;
  onTimeout: () => void;
}> = ({ activity, lang, onCancel, onTimeout }) => {
  const es = lang === "es";
  const def = CHRISTMAS_ACTIVITIES.find((a) => a.id === activity.activityId);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = Math.floor((Date.now() - activity.startedAtMs) / 1000);
      setElapsedSec(next);
      if (activity.timeLimitSec > 0 && next >= activity.timeLimitSec) {
        onTimeout();
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [activity.startedAtMs, activity.timeLimitSec, onTimeout]);

  if (!def) return null;
  const remaining = activity.timeLimitSec > 0 ? Math.max(0, activity.timeLimitSec - elapsedSec) : null;
  const step = def.checkpoints[activity.checkpointIndex];

  return (
    <div
      className="fixed top-14 left-1/2 -translate-x-1/2 z-[120] max-w-[92vw] rounded-xl bg-slate-950/90 border border-sky-400/50 px-3.5 py-2 shadow-lg flex items-center gap-3 text-white text-xs"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <i className={`fas ${def.icon} text-sky-300`} />
      <div className="min-w-0">
        <div className="font-black truncate">{es ? def.nameEs : def.nameEn}</div>
        <div className="text-[10px] text-zinc-300 font-mono truncate">
          {activity.checkpointIndex + 1}/{activity.totalCheckpoints}
          {step ? ` · ${step.labelEs}` : ""}
          {remaining !== null ? ` · ${remaining}s` : ""}
        </div>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="w-7 h-7 rounded-lg bg-rose-600/80 hover:bg-rose-500 flex items-center justify-center shrink-0 cursor-pointer"
        aria-label="Cancelar"
      >
        <i className="fas fa-times text-[11px]" />
      </button>
    </div>
  );
};
