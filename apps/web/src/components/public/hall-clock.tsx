'use client';
import { useEffect, useState } from 'react';
import { localClockAt } from '@mosque/domain';

/** The local hour, minute and second at the mosque, read from its own clock string. */
function partsAt(now: number, zone: string) {
  const [h = 0, m = 0] = localClockAt(now, zone).split(':').map(Number);
  return { h, m, s: new Date(now).getSeconds() };
}

/** Ticks once a second, for the hands only. The times on the screen follow the live rules. */
function useSeconds(start: number) {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * A wall clock, for people who read hands from across a hall. It is decoration: the digital time
 * beside it carries the same information for screen readers.
 */
export function HallClock({ start, zone }: { start: number; zone: string }) {
  const { h, m, s } = partsAt(useSeconds(start), zone);
  const hand = (turn: number, length: number, width: number, colour: string) => (
    <line
      x1="0"
      y1="0"
      x2="0"
      y2={-length}
      stroke={colour}
      strokeWidth={width}
      strokeLinecap="round"
      transform={`rotate(${turn * 360})`}
    />
  );
  return (
    <svg viewBox="-110 -110 220 220" aria-hidden="true" className="aspect-square h-full max-h-full">
      {Array.from({ length: 12 }, (_, i) => {
        const angle = (i / 12) * 2 * Math.PI;
        const quarter = i % 3 === 0;
        return (
          <circle
            key={i}
            // Rounded, so the server and the browser write the same number.
            cx={(Math.sin(angle) * 96).toFixed(2)}
            cy={(-Math.cos(angle) * 96).toFixed(2)}
            r={quarter ? 8 : 5}
            className="fill-dim"
          />
        );
      })}
      {hand((h % 12) / 12 + m / 720, 52, 9, 'var(--color-mist)')}
      {hand(m / 60 + s / 3600, 78, 6, 'var(--color-mist)')}
      {hand(s / 60, 86, 2.5, 'var(--color-teal)')}
      <circle r="7" className="fill-teal" />
    </svg>
  );
}
