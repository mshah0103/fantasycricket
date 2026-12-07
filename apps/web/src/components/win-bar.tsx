/** Win probability bar (spec §12.4): home share on the left. */
export function WinBar({ home }: { home: number | null }) {
  if (home === null) return null;
  const h = Math.round(home * 100);
  return (
    <div className="mt-2">
      <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        <div className="bg-emerald-500" style={{ width: `${h}%` }} />
      </div>
      <div className="mt-0.5 flex justify-between text-xs text-zinc-500 tabular-nums">
        <span>{h}%</span>
        <span>{100 - h}%</span>
      </div>
    </div>
  );
}
