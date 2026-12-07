/* eslint-disable @next/next/no-img-element */
/** Player headshot from Sportmonks, or a neutral silhouette (spec §7.3). */
export function Avatar({ src, size = 36 }: { src: string | null; size?: number }) {
  return src ? (
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full bg-zinc-200 object-cover dark:bg-zinc-800" style={{ width: size, height: size }} />
  ) : (
    <svg viewBox="0 0 36 36" width={size} height={size} className="shrink-0 rounded-full bg-zinc-200 text-zinc-400 dark:bg-zinc-800" aria-hidden>
      <circle cx="18" cy="14" r="6" fill="currentColor" />
      <path d="M6 32c1.5-7 6.5-10 12-10s10.5 3 12 10" fill="currentColor" />
    </svg>
  );
}
