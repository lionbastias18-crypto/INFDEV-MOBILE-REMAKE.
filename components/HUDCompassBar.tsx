import React from 'react';
import { Vector3D, WorldWaypoint } from '../types';

interface HUDCompassBarProps {
  playerPos: Vector3D;
  yawRef: React.MutableRefObject<{ yaw: number; pitch: number }>;
  dimension: string;
  activeWaypoint: WorldWaypoint | null;
  onOpenWaypoints: () => void;
  lang: string;
}

export const HUDCompassBar: React.FC<HUDCompassBarProps> = React.memo(
  ({ playerPos, dimension, activeWaypoint, onOpenWaypoints, lang }) => {
    const sameDim = activeWaypoint && activeWaypoint.dimension === dimension;
    const dist =
      sameDim && activeWaypoint
        ? Math.round(
            Math.hypot(
              activeWaypoint.x - playerPos.x,
              activeWaypoint.y - playerPos.y,
              activeWaypoint.z - playerPos.z
            )
          )
        : null;

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenWaypoints();
        }}
        className="pointer-events-auto flex items-center gap-2 bg-black/65 hover:bg-black/80 backdrop-blur-md px-3 py-1.5 min-h-[36px] rounded-xl border border-white/15 hover:border-cyan-400/50 text-white shadow-lg transition cursor-pointer"
        title={lang === 'es' ? 'Abrir Marcadores y Brújula' : 'Open Waypoints & Compass'}
      >
        <i
          className="fas fa-location-dot text-xs shrink-0"
          style={{ color: activeWaypoint ? activeWaypoint.color : '#38bdf8' }}
        />
        {activeWaypoint ? (
          <div className="flex items-center gap-1.5 text-[10px] sm:text-xs font-mono font-bold">
            <span className="truncate max-w-[96px] text-zinc-100">{activeWaypoint.name}</span>
            <span className="text-cyan-300 tabular-nums">
              {sameDim && dist !== null ? `${dist}m` : activeWaypoint.dimension.toUpperCase()}
            </span>
          </div>
        ) : (
          <span className="text-[10px] font-mono font-bold text-zinc-300 uppercase tracking-wide">
            {lang === 'es' ? 'Marcadores' : 'Waypoints'}
          </span>
        )}
      </button>
    );
  }
);
