import { getAuction, listSeasonPool } from '@fc/league';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';
import { DraftRoom, type PoolPlayer } from './draft-room';

export const dynamic = 'force-dynamic';

export default async function DraftPage() {
  const { overview, myTeam, isCommish } = await getViewerLeague();
  if (!overview.season) return null;
  const auction = await getAuction(db, overview.season.id);
  if (!auction) {
    return (
      <Card title="Auction draft">
        <p className="text-sm text-zinc-500">The commissioner hasn&apos;t set up the draft yet.</p>
      </Card>
    );
  }
  const pool = await listSeasonPool(db, overview.season.id);
  const players: PoolPlayer[] = pool
    .filter((p) => p.active)
    .map((p) => ({
      id: p.playerId,
      name: p.name,
      position: p.position,
      franchise: p.franchise?.code ?? p.franchise?.name ?? null,
      lastPts: p.lastSeason ? p.lastSeason.total / 2 : null,
      lastRank: p.lastSeason?.rank ?? null,
      proj: p.projection ? Math.round(p.projection.restOfSeason / 2) : null,
    }));
  return (
    <DraftRoom
      players={players}
      myTeamId={myTeam?.id ?? null}
      isCommish={isCommish}
      year={overview.season.year}
      realtimeUrl={process.env.REALTIME_PUBLIC_URL ?? null}
    />
  );
}
