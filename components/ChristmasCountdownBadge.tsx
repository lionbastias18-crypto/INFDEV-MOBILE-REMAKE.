import React, { useEffect, useState } from 'react';
import { getChristmasCountdown } from '../services/christmasEvent';

interface ChristmasCountdownBadgeProps {
  mode: 'compact' | 'card' | 'full';
  lang: string;
}

export const ChristmasCountdownBadge: React.FC<ChristmasCountdownBadgeProps> = React.memo(({ mode, lang }) => {
  const [countdown, setCountdown] = useState(() => getChristmasCountdown(Date.now()));

  useEffect(() => {
    const tick = () => setCountdown(getChristmasCountdown(Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  if (mode === 'compact') {
    return (
      <span className="text-[10px] sm:text-xs font-mono text-amber-200 tabular-nums whitespace-nowrap">
        {countdown.formatted}
      </span>
    );
  }

  return (
    <div className="px-3 py-1.5 rounded-xl bg-black/55 border border-amber-300/40 text-amber-200 text-xs font-mono font-bold tabular-nums flex items-center gap-2">
      <span>{lang === 'es' ? `Termina en ${countdown.formatted}` : `Ends in ${countdown.formatted}`}</span>
      <span className="text-amber-300/70 hidden sm:inline">· {lang === 'es' ? 'Hasta 1 Ene 2027' : 'Through Jan 1, 2027'}</span>
    </div>
  );
});
