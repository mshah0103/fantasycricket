import Link from 'next/link';

const STATE: Record<string, string> = { upcoming: '', live: ' · live', awaiting_close: ' · closing', final: ' · final' };

/** GW1 GW2 … links; `href` builds each link from a gameweek number. */
export function GameweekTabs({
  gameweeks,
  current,
  href,
}: {
  gameweeks: { number: number; state: string }[];
  current: number;
  href: (n: number) => string;
}) {
  return (
    <div className="-mx-4 flex gap-1 overflow-x-auto px-4">
      {gameweeks.map((g) => (
        <Link
          key={g.number}
          href={href(g.number)}
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
            g.number === current ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
          }`}
        >
          GW{g.number}
          {g.state === 'live' && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-red-500 align-middle" />}
          <span className="sr-only">{STATE[g.state]}</span>
        </Link>
      ))}
    </div>
  );
}
