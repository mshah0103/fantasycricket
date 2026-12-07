'use client';

/** "Move to…" picker that saves as soon as a slot is chosen (the form's server action does the move). */
export function MoveSelect({ name, options, label }: { name: string; options: { value: string; label: string }[]; label: string }) {
  return (
    <select
      name="to"
      aria-label={label}
      defaultValue=""
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
      className="w-full rounded-lg border border-zinc-300 bg-transparent px-2 py-1 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
    >
      <option value="" disabled>Move {name} to…</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
