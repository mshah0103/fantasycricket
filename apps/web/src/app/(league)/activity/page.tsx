import { listActivity } from '@fc/league';
import { Card } from '@/components/card';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';

export default async function ActivityPage() {
  const { overview } = await getViewerLeague();
  const rows = await listActivity(db, overview.league.id, 300);
  return (
    <Card title="League activity">
      {rows.length === 0 && <p className="text-sm text-zinc-500">Nothing yet.</p>}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {rows.map((r) => (
          <li key={r.id} className="py-2">
            <p>{r.summary}</p>
            <p className="text-xs text-zinc-500">
              <LocalTime iso={new Date(r.at).toISOString()} /> · {r.actorEmail ?? 'System'}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
