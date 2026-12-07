'use client';
import { useEffect, useState } from 'react';

/** Renders a UTC time in the viewer's own time zone (spec §3). Shows UTC until the browser takes over. */
export function LocalTime({ iso, withDate = true }: { iso: string; withDate?: boolean }) {
  const d = new Date(iso);
  const [text, setText] = useState(() => d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
  useEffect(() => {
    setText(
      d.toLocaleString(undefined, {
        ...(withDate ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
        hour: 'numeric',
        minute: '2-digit',
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso, withDate]);
  return <time dateTime={d.toISOString()}>{text}</time>;
}
