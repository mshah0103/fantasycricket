'use client';
import { useEffect, useState } from 'react';

/** Hidden field with the browser's UTC offset in minutes, so a datetime-local input can be stored in UTC. */
export function TzOffset() {
  const [v, setV] = useState('0');
  useEffect(() => setV(String(new Date().getTimezoneOffset())), []);
  return <input type="hidden" name="tzOffset" value={v} />;
}
