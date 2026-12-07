/**
 * Invented names for the demo. Nothing here is a real player, franchise or person: surnames are made up so a
 * random first + last combination can't land on a real cricketer, and the franchise names avoid every real T20
 * league's teams.
 */

export const FRANCHISES: { name: string; code: string }[] = [
  { name: 'Coral Bay Cyclones', code: 'CBC' },
  { name: 'Highland Hornets', code: 'HLH' },
  { name: 'Saffron Coast Comets', code: 'SCC' },
  { name: 'Monsoon Valley Mariners', code: 'MVM' },
  { name: 'Granite Peak Gryphons', code: 'GPG' },
  { name: 'Lotus Lake Lancers', code: 'LLL' },
  { name: 'Ember City Eagles', code: 'ECE' },
  { name: 'Tidewater Typhoons', code: 'TWT' },
  { name: 'Sandstone Sentinels', code: 'SDS' },
  { name: 'Northwind Nomads', code: 'NWN' },
];

const FIRST = [
  'Aarav', 'Bilal', 'Callum', 'Dinesh', 'Eli', 'Farhan', 'Gethin', 'Harsh', 'Ishan', 'Jasper', 'Kofi', 'Laksh',
  'Mateo', 'Nikhil', 'Oisin', 'Pranav', 'Quinn', 'Rehan', 'Soren', 'Tariq', 'Uday', 'Viraj', 'Wiremu', 'Yash',
  'Zubin', 'Anesh', 'Brodie', 'Chiranjeev', 'Darsh', 'Emeka',
];

const LAST = [
  'Ambrell', 'Brindlewood', 'Corvane', 'Dastrup', 'Elmshaw', 'Farrowby', 'Galtrey', 'Hollinsby', 'Ivescombe',
  'Jandrel', 'Kestrow', 'Lathmere', 'Morrowfield', 'Norvantek', 'Orlingham', 'Pellacott', 'Quarrington', 'Ravensby',
  'Stellworth', 'Tarrowdale', 'Umberly', 'Varnhold', 'Wexcombe', 'Yarrowby', 'Zellmont', 'Bhalvekar', 'Kothiwalan',
  'Ranganekar', 'Sudhavalli', 'Thirupanj', 'Mendacott', 'Oakensby',
];

/** `count` distinct invented player names, deterministic for a given random source. */
export function playerNames(count: number, rand: () => number): string[] {
  const out = new Set<string>();
  while (out.size < count) {
    const f = FIRST[Math.floor(rand() * FIRST.length)]!;
    const l = LAST[Math.floor(rand() * LAST.length)]!;
    out.add(`${f} ${l}`);
  }
  return [...out];
}

/** The twelve demo managers. The first is the commissioner. */
export const MANAGERS: { name: string; email: string; team: string }[] = [
  { name: 'Casey', email: 'commish@example.com', team: 'Silly Point Syndicate' },
  { name: 'Priya', email: 'priya@example.com', team: 'Googly Gang' },
  { name: 'Sam', email: 'sam@example.com', team: 'Fine Leg Fanatics' },
  { name: 'Ravi', email: 'ravi@example.com', team: 'Night Watchmen' },
  { name: 'Jordan', email: 'jordan@example.com', team: 'Reverse Sweepers' },
  { name: 'Meera', email: 'meera@example.com', team: 'Powerplay Pirates' },
  { name: 'Chris', email: 'chris@example.com', team: 'Third Man Theory' },
  { name: 'Anika', email: 'anika@example.com', team: 'Super Over Society' },
  { name: 'Dev', email: 'dev@example.com', team: 'Dibbly Dobblers' },
  { name: 'Hannah', email: 'hannah@example.com', team: 'Free Hit Heroes' },
  { name: 'Kabir', email: 'kabir@example.com', team: 'Yorker Yard' },
  { name: 'Zoe', email: 'zoe@example.com', team: 'Long Hop Legends' },
];

export const DEMO_LEAGUE_NAME = 'Demo Cricket League';
