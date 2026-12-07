import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { directoryFromFixture, mergePlayer, parseSquad } from '../src/players.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ipl2025-m64-gt-lsg.json', import.meta.url), 'utf8'));

describe('player directory', () => {
  it('reads lineup players and ball teams from a fixture', () => {
    const { players, teams } = directoryFromFixture(fixture);
    expect(players).toHaveLength(32);
    const marsh = players.find((p) => p.id === '31')!;
    expect(marsh).toMatchObject({ name: 'Mitchell Marsh', positionName: 'Allrounder', teamId: '1979' });
    expect(marsh.imagePath).toMatch(/^https:\/\/cdn\.sportmonks\.com\//);
    expect(teams.map((t) => t.code).sort()).toEqual(['GT', 'LSG']);
  });

  it('parses a squad body', () => {
    const body = { data: { id: 6, name: 'Mumbai Indians', code: 'MI', squad: [
      { id: 284, fullname: 'Jasprit Bumrah', image_path: 'x.png', position: { id: 2, name: 'Bowler' } },
      { id: 999, firstname: 'New', lastname: 'Guy', position: null },
    ] } };
    const { team, players } = parseSquad(body, '6', '2026-12-17T00:00:00Z');
    expect(team).toMatchObject({ id: '6', code: 'MI' });
    expect(players).toEqual([
      { id: '284', name: 'Jasprit Bumrah', positionName: 'Bowler', imagePath: 'x.png', teamId: '6', seenAt: '2026-12-17T00:00:00Z' },
      { id: '999', name: 'New Guy', positionName: null, imagePath: null, teamId: '6', seenAt: '2026-12-17T00:00:00Z' },
    ]);
  });

  it('later sources win but keep earlier positions and photos when the later one has none', () => {
    const a = { id: '1', name: 'A', positionName: 'Bowler', imagePath: 'a.png', teamId: '5', seenAt: '2024-01-01' };
    const b = { id: '1', name: 'A B', positionName: null, imagePath: null, teamId: '6', seenAt: '2025-01-01' };
    expect(mergePlayer(a, b)).toEqual({ id: '1', name: 'A B', positionName: 'Bowler', imagePath: 'a.png', teamId: '6', seenAt: '2025-01-01' });
    expect(mergePlayer(b, a)).toEqual(mergePlayer(a, b));
  });
});
