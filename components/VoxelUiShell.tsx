import React from "react";

export type VoxelTone =
  | "emerald"
  | "cyan"
  | "sky"
  | "indigo"
  | "amber"
  | "purple"
  | "rose"
  | "zinc";

const TONE_CLASSES: Record<
  VoxelTone,
  {
    tile: string;
    iconBox: string;
    accentText: string;
  }
> = {
  emerald: {
    tile: "border-emerald-400/70 bg-gradient-to-b from-emerald-800/45 via-emerald-950/70 to-zinc-950/90 hover:border-emerald-300",
    iconBox: "bg-emerald-500/20 border-emerald-400/60 text-emerald-300",
    accentText: "text-emerald-300",
  },
  cyan: {
    tile: "border-cyan-400/65 bg-gradient-to-b from-cyan-800/40 via-cyan-950/65 to-zinc-950/90 hover:border-cyan-300",
    iconBox: "bg-cyan-500/20 border-cyan-400/55 text-cyan-300",
    accentText: "text-cyan-300",
  },
  sky: {
    tile: "border-sky-400/65 bg-gradient-to-b from-sky-800/40 via-sky-950/65 to-zinc-950/90 hover:border-sky-300",
    iconBox: "bg-sky-500/20 border-sky-400/55 text-sky-300",
    accentText: "text-sky-300",
  },
  indigo: {
    tile: "border-indigo-400/65 bg-gradient-to-b from-indigo-800/40 via-indigo-950/65 to-zinc-950/90 hover:border-indigo-300",
    iconBox: "bg-indigo-500/20 border-indigo-400/55 text-indigo-300",
    accentText: "text-indigo-300",
  },
  amber: {
    tile: "border-amber-400/65 bg-gradient-to-b from-amber-800/40 via-amber-950/65 to-zinc-950/90 hover:border-amber-300",
    iconBox: "bg-amber-500/20 border-amber-400/55 text-amber-300",
    accentText: "text-amber-300",
  },
  purple: {
    tile: "border-fuchsia-400/65 bg-gradient-to-b from-purple-800/40 via-purple-950/65 to-zinc-950/90 hover:border-fuchsia-300",
    iconBox: "bg-fuchsia-500/20 border-fuchsia-400/55 text-fuchsia-300",
    accentText: "text-fuchsia-300",
  },
  rose: {
    tile: "border-rose-400/65 bg-gradient-to-b from-rose-800/40 via-rose-950/65 to-zinc-950/90 hover:border-rose-300",
    iconBox: "bg-rose-500/20 border-rose-400/55 text-rose-300",
    accentText: "text-rose-300",
  },
  zinc: {
    tile: "border-slate-500/75 bg-gradient-to-b from-slate-800/55 via-slate-900/75 to-zinc-950/95 hover:border-slate-300",
    iconBox: "bg-slate-600/25 border-slate-400/55 text-slate-200",
    accentText: "text-slate-300",
  },
};

export interface VoxelSubmenuHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string;
  icon?: string;
  emoji?: string;
  onBack?: () => void;
  backLabel?: string;
  onClose?: () => void;
  rightActions?: React.ReactNode;
  rightSlot?: React.ReactNode;
  accentColor?: string;
  accentTone?: string;
  badges?: Array<{ label: string; tone?: string }>;
}

export const VoxelSubmenuHeader: React.FC<VoxelSubmenuHeaderProps> = ({
  title,
  subtitle,
  breadcrumb,
  icon,
  emoji,
  onBack,
  backLabel = "Volver",
  onClose,
  rightActions,
  rightSlot,
  accentColor,
  accentTone,
  badges,
}) => {
  return (
    <div className="w-full flex flex-col gap-2.5 pb-3 border-b-2 border-white/10 shrink-0">
      <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="voxel-btn min-h-[40px] sm:min-h-[44px] px-2.5 sm:px-3.5 py-1.5 sm:py-2 flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs uppercase tracking-wider shrink-0 max-w-[60vw] sm:max-w-none min-w-0"
              aria-label={backLabel}
            >
              <i className="fas fa-arrow-left text-emerald-300 text-xs shrink-0" />
              <span className="truncate font-black">{backLabel}</span>
            </button>
          )}

          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {(icon || emoji) && (
              <div className="w-10 h-10 sm:w-11 sm:h-11 voxel-inset rounded-xl flex items-center justify-center shrink-0 text-emerald-300">
                {emoji ? (
                  <span className="text-lg sm:text-xl leading-none">{emoji}</span>
                ) : (
                  <i className={`fas ${icon} text-base sm:text-lg`} />
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              {breadcrumb && (
                <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-emerald-300/90 truncate">
                  {breadcrumb}
                </div>
              )}
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-white text-base sm:text-xl lg:text-2xl font-black minecraft-font uppercase tracking-wide truncate leading-tight">
                  {title}
                </h2>
                {badges && badges.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {badges.map((b, idx) => (
                      <span
                        key={idx}
                        className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded border uppercase ${
                          b.tone === "ruby"
                            ? "bg-red-950/70 text-red-300 border-red-500/40"
                            : b.tone === "gold"
                            ? "bg-amber-950/70 text-amber-300 border-amber-500/40"
                            : b.tone === "cyan"
                            ? "bg-cyan-950/70 text-cyan-300 border-cyan-500/40"
                            : "bg-emerald-950/70 text-emerald-300 border-emerald-500/40"
                        }`}
                      >
                        {b.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {subtitle && (
                <p className="text-[11px] sm:text-xs text-zinc-400 truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
        </div>

        {(rightActions || rightSlot || onClose) && (
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {rightActions || rightSlot}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="voxel-btn w-11 h-11 flex items-center justify-center text-zinc-300 hover:text-white shrink-0"
                aria-label="Cerrar"
              >
                <i className="fas fa-times text-sm" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export interface VoxelMenuTileProps {
  title: string;
  subtitle?: string;
  icon?: string;
  emoji?: string;
  badgeText?: string;
  tone?: VoxelTone;
  disabled?: boolean;
  selected?: boolean;
  onClick: () => void;
  className?: string;
}

export const VoxelMenuTile: React.FC<VoxelMenuTileProps> = ({
  title,
  subtitle,
  icon,
  emoji,
  badgeText,
  tone = "zinc",
  disabled = false,
  selected = false,
  onClick,
  className = "",
}) => {
  const styles = TONE_CLASSES[tone];
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`group relative w-full min-h-[72px] sm:min-h-[82px] p-3 sm:p-3.5 rounded-xl border-2 text-left flex items-center gap-3 transition-all duration-150 select-none cursor-pointer active:translate-y-0.5 disabled:opacity-45 disabled:cursor-not-allowed ${
        selected
          ? "border-emerald-300 bg-emerald-900/50 shadow-[inset_2px_2px_0_rgba(255,255,255,0.22),0_0_16px_rgba(16,185,129,0.28)]"
          : `${styles.tile} shadow-[inset_2px_2px_0_rgba(255,255,255,0.14),inset_-2px_-2px_0_rgba(0,0,0,0.55),0_4px_0_rgba(0,0,0,0.45)]`
      } ${className}`}
    >
      <div
        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl border-2 flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${styles.iconBox}`}
      >
        {emoji ? (
          <span className="text-xl sm:text-2xl leading-none">{emoji}</span>
        ) : (
          <i className={`fas ${icon || "fa-cube"} text-lg sm:text-xl`} />
        )}
      </div>

      <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-white font-black text-xs sm:text-sm uppercase tracking-wider minecraft-font truncate">
            {title}
          </span>
          {badgeText && (
            <span
              className={`text-[9.5px] font-mono font-black uppercase px-1.5 py-0.5 rounded bg-black/55 border border-white/15 shrink-0 tabular-nums ${styles.accentText}`}
            >
              {badgeText}
            </span>
          )}
        </div>
        {subtitle && (
          <span className="text-[11px] text-zinc-300/85 font-medium truncate leading-tight">
            {subtitle}
          </span>
        )}
      </div>

      <i className="fas fa-chevron-right text-white/35 group-hover:text-white/80 text-xs shrink-0 transition-colors" />
    </button>
  );
};
