import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scorePlayerMatch, type PlayerMatchStats } from '@fc/scoring';
import { buildScoreCatalog, normalizeFixture } from '@fc/sportmonks';
import { applyLinks, linkPlayers, sportmonksLineupPlayers } from '../src/link.js';
import { normalizeCricsheetMatch } from '../src/normalize.js';

// Cross-source check (Task 12 brief, step 1): the same match normalized from Cricsheet and from Sportmonks,
// scored with the same engine, must give every linked player the same total.

const load = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8'));
const cs = (file: string) => load(new URL(`./fixtures/${file}`, import.meta.url));
const sm = (file: string) => load(new URL(`../../sportmonks/test/fixtures/${file}`, import.meta.url));
const catalog = buildScoreCatalog(sm('scores.json'));

interface Diff {
  player: string;
  smId: string;
  cricsheet: number;
  sportmonks: number;
  csComponents: string;
  smComponents: string;
}

const components = (p: PlayerMatchStats): string =>
  scorePlayerMatch(p).components.map((c) => `${c.phase === 'super_over' ? 'SO ' : ''}${c.code}=${c.halfPoints}`).join(', ');

/**
 * Normalizes both sources, links Cricsheet players to the Sportmonks lineup and compares every linked total. The
 * Sportmonks fixture is the Cricsheet match's twin, so the same-team surname fallback applies, as in the import.
 */
function crossCheck(csFile: string, matchId: string, smFile: string) {
  const csFixture = normalizeCricsheetMatch(cs(csFile), { matchId });
  const smBody = sm(smFile);
  const smFixture = normalizeFixture(smBody, catalog);
  const { players, teamNames } = sportmonksLineupPlayers(smBody);
  const { linked, unresolved } = linkPlayers(csFixture, players, { teamNames, sameTeamSurname: true });
  const applied = applyLinks(csFixture, linked, { teamNames });
  const smById = new Map(smFixture.players.map((p) => [p.playerId, p]));
  const diffs: Diff[] = [];
  for (const [csId, smId] of linked) {
    const a = applied.players.find((p) => p.playerId === smId)!;
    const b = smById.get(smId);
    if (!b) throw new Error(`linked Sportmonks id ${smId} has no Sportmonks record`);
    const cricsheet = scorePlayerMatch(a).totalHalfPoints;
    const sportmonks = scorePlayerMatch(b).totalHalfPoints;
    if (cricsheet !== sportmonks) {
      diffs.push({ player: csFixture.playerNames[csId]!, smId, cricsheet, sportmonks, csComponents: components(a), smComponents: components(b) });
    }
  }
  return { csFixture, applied, linked, unresolved, diffs };
}

describe('cross-source: Cricsheet vs Sportmonks, same engine', () => {
  it('m64 (GT v LSG): all 25 Cricsheet players link and every total equals the Sportmonks total', () => {
    const { linked, unresolved, diffs, applied } = crossCheck('1473502.json', '1473502', 'ipl2025-m64-gt-lsg.json');
    expect(unresolved).toEqual([]);
    expect(linked.size).toBe(25);
    expect(diffs).toEqual([]);
    // The golden case through the Cricsheet path: Marsh is Sportmonks player 31, 185 half-points (92.5).
    const marsh = applied.players.find((p) => p.playerId === '31')!;
    expect(marsh.teamId).toBe('1979');
    expect(scorePlayerMatch(marsh).totalHalfPoints).toBe(185);
    // Team ids map by name (Sportmonks ball team names), on the fixture too.
    expect(applied.meta).toMatchObject({ localTeamId: '1979', visitorTeamId: '1976' });
  });

  it('m29 (fielding sample): totals equal except Jacks and Bawa, whose run-outs only Sportmonks credits', () => {
    const { csFixture, applied, linked, unresolved, diffs } = crossCheck('1473466.json', '1473466', 'ipl2025-fielding-sample.json');
    // KL Rahul is "Lokesh Rahul" in Sportmonks: the first initials differ, but he is the only Rahul on Delhi
    // Capitals on both sides, so the same-team surname fallback links him (47), and his total is equal.
    expect(unresolved).toEqual([]);
    expect(linked.size).toBe(25);
    const csIdOf = (name: string) => Object.entries(csFixture.playerNames).find(([, n]) => n === name)![0];
    expect(linked.get(csIdOf('KL Rahul'))).toBe('47');
    // The substitute Bawa is compared, not skipped: he is linked and has a record on both sides.
    expect(linked.get(csIdOf('RA Bawa'))).toBe('35051');
    expect(applied.players.some((p) => p.playerId === '35051')).toBe(true);
    // Spec §5.6 (2026-11-26): the first-named fielder is credited. Sportmonks names Jacks (3806) first for
    // Ashutosh Sharma and Bawa (35051, sub) first for Kuldeep Yadav, and credits each one run-out: 8 points =
    // 16 half-points. Cricsheet names two fielders on both, in an order that can't say who was first, so it
    // flags them and credits nobody. Santner's single-fielder run-out (Mohit Sharma) is credited by both, and
    // Rickelton (second-named twice) by neither. Any other difference is a bug.
    const byPlayer = [...diffs].sort((a, b) => a.player.localeCompare(b.player));
    expect(byPlayer.map(({ player, smId, sportmonks, cricsheet }) => ({ player, smId, delta: sportmonks - cricsheet }))).toEqual([
      { player: 'RA Bawa', smId: '35051', delta: 16 },
      { player: 'WG Jacks', smId: '3806', delta: 16 },
    ]);
    for (const d of byPlayer) {
      expect(d.smComponents).toContain('field_runouts=16');
      expect(d.csComponents).not.toContain('field_runouts');
    }
  });
});
