export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (error) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>;
  if (ok) return <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{ok}</p>;
  return null;
}
