import { sql } from 'drizzle-orm';
import {
  boolean, check, doublePrecision, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, index,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Better Auth tables (its documented Drizzle schema for Postgres).
// ---------------------------------------------------------------------------
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** Better Auth two-factor plugin: TOTP is on for this user. */
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Better Auth two-factor plugin: the TOTP secret and backup codes (both encrypted with BETTER_AUTH_SECRET). */
export const twoFactor = pgTable(
  'two_factor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    verified: boolean('verified').notNull().default(true),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
  },
  (t) => [index('two_factor_user').on(t.userId), index('two_factor_secret').on(t.secret)],
);

/**
 * Password sign-in failures per email, for account lockout. Rate limiting by IP alone does not stop a
 * slow guessing run against one account from many addresses.
 */
export const loginThrottle = pgTable('login_throttle', {
  email: text('email').primaryKey(),
  failures: integer('failures').notNull().default(0),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// League tables. Everything is scoped by league and season (spec §2).
// ---------------------------------------------------------------------------
const tsz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const roleEnum = pgEnum('member_role', ['commissioner', 'co_commissioner', 'manager']);
export const playoffRoundEnum = pgEnum('playoff_round', ['quarterfinal', 'semifinal', 'final']);
export const gameweekStateEnum = pgEnum('gameweek_state', ['upcoming', 'live', 'awaiting_close', 'final']);

export const league = pgTable('league', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: tsz('created_at').notNull().defaultNow(),
});

export const season = pgTable(
  'season',
  {
    id: serial('id').primaryKey(),
    leagueId: integer('league_id').notNull().references(() => league.id),
    year: integer('year').notNull(),
    sportmonksSeasonId: text('sportmonks_season_id'),
    fixturesPerGameweek: integer('fixtures_per_gameweek').notNull().default(5),
    scheduleSeed: integer('schedule_seed'),
    schedulePublishedAt: tsz('schedule_published_at'),
    draftAt: tsz('draft_at'),
    draftCompletedAt: tsz('draft_completed_at'),
    /** Waiver tie-break order before any results (spec §9): team ids, fixed at draft setup. */
    waiverTiebreak: jsonb('waiver_tiebreak').$type<number[]>(),
    /** Playoff seeds #1–#6 (team ids), fixed when the regular season's last gameweek closes (spec §6). */
    playoffSeeds: jsonb('playoff_seeds').$type<number[]>(),
  },
  (t) => [
    uniqueIndex('season_league_year').on(t.leagueId, t.year),
    check('season_fixtures_per_gameweek_positive', sql`${t.fixturesPerGameweek} > 0`),
  ],
);

export const member = pgTable(
  'member',
  {
    id: serial('id').primaryKey(),
    leagueId: integer('league_id').notNull().references(() => league.id),
    email: text('email').notNull(),
    role: roleEnum('role').notNull().default('manager'),
    invitedAt: tsz('invited_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('member_league_email').on(t.leagueId, t.email),
    check('member_email_normalized', sql`${t.email} = lower(btrim(${t.email}))`),
    // At most one co-commissioner per league.
    uniqueIndex('member_one_co_commissioner').on(t.leagueId).where(sql`${t.role} = 'co_commissioner'`),
  ],
);

export const accessLinkPurposeEnum = pgEnum('access_link_purpose', ['invite', 'reset']);

/**
 * One-time links the commissioner hands out: `invite` lets an invited member create their password,
 * `reset` lets a member set a new one (there is no email service). Only the SHA-256 of the token is stored.
 */
export const accessLink = pgTable(
  'access_link',
  {
    id: serial('id').primaryKey(),
    memberId: integer('member_id').notNull().references(() => member.id, { onDelete: 'cascade' }),
    purpose: accessLinkPurposeEnum('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: tsz('expires_at').notNull(),
    usedAt: tsz('used_at'),
    createdAt: tsz('created_at').notNull().defaultNow(),
  },
  (t) => [index('access_link_member').on(t.memberId)],
);

export const team = pgTable(
  'team',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    name: text('name').notNull(),
    memberId: integer('member_id').references(() => member.id),
    /** FAAB left this season, whole millions (spec §9). */
    faab: integer('faab').notNull().default(100),
  },
  (t) => [uniqueIndex('team_season_member').on(t.seasonId, t.memberId)],
);

export const gameweek = pgTable(
  'gameweek',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    number: integer('number').notNull(),
    windowStart: tsz('window_start').notNull(),
    windowEnd: tsz('window_end').notNull(),
    state: gameweekStateEnum('state').notNull().default('upcoming'),
    /** When it went final (spec §10.2); cleared by a reopen. */
    closedAt: tsz('closed_at'),
    reopenedAt: tsz('reopened_at'),
  },
  (t) => [uniqueIndex('gameweek_season_number').on(t.seasonId, t.number)],
);

export const fixture = pgTable(
  'fixture',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    sportmonksId: text('sportmonks_id').notNull(),
    matchNumber: integer('match_number'),
    round: text('round'),
    startingAt: tsz('starting_at').notNull(),
    localTeamSmId: text('local_team_sm_id').notNull(),
    visitorTeamSmId: text('visitor_team_sm_id').notNull(),
    status: text('status').notNull(),
    gameweekId: integer('gameweek_id').references(() => gameweek.id),
    gameweekOverridden: boolean('gameweek_overridden').notNull().default(false),
    // Live pipeline (M3, spec §11)
    /** First time a poll saw it live: locks start here if earlier than `starting_at` (spec §7.4). */
    liveAt: tsz('live_at'),
    finishedAt: tsz('finished_at'),
    lastPolledAt: tsz('last_polled_at'),
    lastPollOkAt: tsz('last_poll_ok_at'),
    lastPollError: text('last_poll_error'),
    /** Published XI (Sportmonks ids) and the named substitutes, once lineups are out. */
    xi: jsonb('xi').$type<{ playing: string[]; substitutes: string[] }>(),
    /** Share of the match's balls bowled so far, 0..1 (win probability, spec §12.4). */
    progress: doublePrecision('progress').notNull().default(0),
    /** Not played as scheduled after its gameweek went live: scores nothing (spec §6). */
    voided: boolean('voided').notNull().default(false),
    /** Open data flags from the last poll (spec §11 health). */
    flags: jsonb('flags').$type<unknown[]>().notNull().default([]),
    /** Commissioner asked for a re-pull (spec §13); the worker polls it on its next cycle. */
    repullRequestedAt: tsz('repull_requested_at'),
  },
  (t) => [
    uniqueIndex('fixture_season_sportmonks').on(t.seasonId, t.sportmonksId),
    index('fixture_gameweek').on(t.gameweekId),
  ],
);

export const matchup = pgTable(
  'matchup',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    gameweekNumber: integer('gameweek_number').notNull(),
    homeTeamId: integer('home_team_id').notNull().references(() => team.id),
    awayTeamId: integer('away_team_id').notNull().references(() => team.id),
    /** Settled totals in half-points, set when the gameweek goes final (spec §10.2). */
    homePoints: integer('home_points'),
    awayPoints: integer('away_points'),
    settledAt: tsz('settled_at'),
    /** Latest Monte Carlo win probability for the home team (spec §12.4). */
    homeWinProb: doublePrecision('home_win_prob'),
    winProbAt: tsz('win_prob_at'),
    /** Null for the regular season. */
    round: playoffRoundEnum('round'),
    /** Who advanced from a settled playoff matchup (ties broken by regular-season PF, then seed). */
    winnerTeamId: integer('winner_team_id').references(() => team.id),
  },
  (t) => [index('matchup_season_gameweek').on(t.seasonId, t.gameweekNumber)],
);

export const activityLog = pgTable(
  'activity_log',
  {
    id: serial('id').primaryKey(),
    leagueId: integer('league_id').notNull().references(() => league.id),
    at: tsz('at').notNull().defaultNow(),
    actorEmail: text('actor_email'), // null = the system (worker, CLI)
    kind: text('kind').notNull(),
    summary: text('summary').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index('activity_log_league_at').on(t.leagueId, t.at)],
);

export type Role = (typeof roleEnum.enumValues)[number];
export type GameweekState = (typeof gameweekStateEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Players (M1b): franchises, the player directory, season pools, and scored player-matches.
// ---------------------------------------------------------------------------
export const positionEnum = pgEnum('player_position', ['WK', 'BAT', 'ALL', 'BWL']);

export const franchise = pgTable('franchise', {
  smTeamId: text('sm_team_id').primaryKey(),
  name: text('name').notNull(),
  code: text('code'),
  imageUrl: text('image_url'),
});

export const player = pgTable(
  'player',
  {
    id: serial('id').primaryKey(),
    sportmonksId: text('sportmonks_id').unique(),
    cricsheetId: text('cricsheet_id').unique(),
    name: text('name').notNull(),
    smPositionName: text('sm_position_name'),
    position: positionEnum('position'),
    positionOverridden: boolean('position_overridden').notNull().default(false),
    imageUrl: text('image_url'),
    manual: boolean('manual').notNull().default(false),
  },
  (t) => [index('player_name').on(t.name)],
);

/** A player in a season's pool (spec §7.3): the season squads plus commissioner adds. */
export const seasonPlayer = pgTable(
  'season_player',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    playerId: integer('player_id').notNull().references(() => player.id),
    franchiseSmId: text('franchise_sm_id'),
    inSquad: boolean('in_squad').notNull().default(true),
    active: boolean('active').notNull().default(true),
    firstSeenAt: tsz('first_seen_at').notNull().defaultNow(),
    lastSeenAt: tsz('last_seen_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('season_player_unique').on(t.seasonId, t.playerId)],
);

/** One scored IPL player-match under the rules version it records (spec §12.1, §14). */
export const playerMatch = pgTable(
  'player_match',
  {
    id: serial('id').primaryKey(),
    playerId: integer('player_id').notNull().references(() => player.id),
    fixtureSmId: text('fixture_sm_id').notNull(),
    year: integer('year').notNull(),
    startingAt: tsz('starting_at').notNull(),
    round: text('round'),
    matchNumber: integer('match_number'),
    teamSmId: text('team_sm_id').notNull(),
    opponentSmId: text('opponent_sm_id'),
    totalHalfPoints: integer('total_half_points').notNull(),
    rulesVersion: text('rules_version').notNull(),
    stats: jsonb('stats').$type<Record<string, unknown>>().notNull(),
    components: jsonb('components').$type<unknown[]>().notNull(),
    flags: jsonb('flags').$type<unknown[]>().notNull().default([]),
    final: boolean('final').notNull().default(true),
  },
  (t) => [
    uniqueIndex('player_match_unique').on(t.playerId, t.fixtureSmId),
    index('player_match_year').on(t.year),
    index('player_match_fixture').on(t.fixtureSmId),
  ],
);

export type PlayerPosition = (typeof positionEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Auction and rosters (M2)
// ---------------------------------------------------------------------------
export const auction = pgTable('auction', {
  seasonId: integer('season_id').primaryKey().references(() => season.id),
  /** The `@fc/rules` AuctionState. */
  state: jsonb('state').$type<Record<string, unknown>>().notNull(),
  version: integer('version').notNull().default(0),
  seed: integer('seed').notNull(),
  updatedAt: tsz('updated_at').notNull().defaultNow(),
});

/** Every accepted auction command, persisted before it is broadcast (spec §14). */
export const auctionEvent = pgTable(
  'auction_event',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    version: integer('version').notNull(),
    at: tsz('at').notNull().defaultNow(),
    actorEmail: text('actor_email'),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index('auction_event_season').on(t.seasonId, t.version)],
);

export const acquiredViaEnum = pgEnum('acquired_via', ['draft', 'waiver', 'free_agent', 'trade', 'commissioner']);

/** Roster membership. A row is active until `dropped_at`; a player is on at most one active roster a season. */
export const roster = pgTable(
  'roster',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    teamId: integer('team_id').notNull().references(() => team.id),
    playerId: integer('player_id').notNull().references(() => player.id),
    acquiredAt: tsz('acquired_at').notNull().defaultNow(),
    acquiredVia: acquiredViaEnum('acquired_via').notNull(),
    price: integer('price'),
    droppedAt: tsz('dropped_at'),
    /** A drop of a locked player, waiting for his gameweeks to close (spec §7.4). */
    dropQueuedAt: tsz('drop_queued_at'),
  },
  (t) => [
    uniqueIndex('roster_active_player').on(t.seasonId, t.playerId).where(sql`${t.droppedAt} is null`),
    index('roster_team').on(t.teamId),
  ],
);

// ---------------------------------------------------------------------------
// Lineups and the live season (M3)
// ---------------------------------------------------------------------------
export const slotEnum = pgEnum('lineup_slot', ['WK', 'BAT', 'ALL', 'BWL', 'FLEX', 'BENCH']);

/** A team's lineup for one gameweek (spec §7.4): one row per rostered player. */
export const lineupEntry = pgTable(
  'lineup_entry',
  {
    id: serial('id').primaryKey(),
    gameweekId: integer('gameweek_id').notNull().references(() => gameweek.id),
    teamId: integer('team_id').notNull().references(() => team.id),
    playerId: integer('player_id').notNull().references(() => player.id),
    slot: slotEnum('slot').notNull(),
    slotIndex: integer('slot_index').notNull(),
    /** Set when he joined after his fixture started: locked on the bench regardless of fixtures (spec §7.4). */
    forcedLockAt: tsz('forced_lock_at'),
  },
  (t) => [
    uniqueIndex('lineup_entry_player').on(t.gameweekId, t.teamId, t.playerId),
    uniqueIndex('lineup_entry_slot').on(t.gameweekId, t.teamId, t.slot, t.slotIndex),
  ],
);

/** Worker jobs (daily run, polls) for the health page (spec §11). */
export const jobRun = pgTable('job_run', {
  name: text('name').primaryKey(),
  lastRunAt: tsz('last_run_at'),
  lastOkAt: tsz('last_ok_at'),
  lastError: text('last_error'),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
});

// ---------------------------------------------------------------------------
// Transactions (M4): waivers, trades, stat corrections
// ---------------------------------------------------------------------------
export const claimStatusEnum = pgEnum('claim_status', ['pending', 'won', 'lost', 'failed', 'cancelled']);

/** A blind FAAB claim (spec §9). */
export const waiverClaim = pgTable(
  'waiver_claim',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    teamId: integer('team_id').notNull().references(() => team.id),
    playerId: integer('player_id').notNull().references(() => player.id),
    bid: integer('bid').notNull(),
    dropPlayerId: integer('drop_player_id').references(() => player.id),
    createdAt: tsz('created_at').notNull().defaultNow(),
    status: claimStatusEnum('status').notNull().default('pending'),
    processedAt: tsz('processed_at'),
    reason: text('reason'),
  },
  (t) => [index('waiver_claim_season_status').on(t.seasonId, t.status), check('waiver_claim_bid', sql`${t.bid} >= 0`)],
);

export const tradeStatusEnum = pgEnum('trade_status', ['proposed', 'accepted', 'rejected', 'cancelled', 'vetoed', 'processed', 'failed']);

/** A trade (spec §10.1). Players move from their `fromTeamId`; drops are named per team. */
export const trade = pgTable(
  'trade',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    proposerTeamId: integer('proposer_team_id').notNull().references(() => team.id),
    receiverTeamId: integer('receiver_team_id').notNull().references(() => team.id),
    players: jsonb('players').$type<{ playerId: number; fromTeamId: number }[]>().notNull(),
    drops: jsonb('drops').$type<{ playerId: number; teamId: number }[]>().notNull().default([]),
    faabFromProposer: integer('faab_from_proposer').notNull().default(0),
    faabFromReceiver: integer('faab_from_receiver').notNull().default(0),
    status: tradeStatusEnum('status').notNull().default('proposed'),
    proposedAt: tsz('proposed_at').notNull().defaultNow(),
    acceptedAt: tsz('accepted_at'),
    resolvedAt: tsz('resolved_at'),
    reason: text('reason'),
  },
  (t) => [index('trade_season_status').on(t.seasonId, t.status)],
);

/** A commissioner stat correction (spec §13): overrides one source field for a player-match. */
export const statCorrection = pgTable(
  'stat_correction',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    playerId: integer('player_id').notNull().references(() => player.id),
    fixtureSmId: text('fixture_sm_id').notNull(),
    field: text('field').notNull(),
    value: integer('value').notNull(),
    reason: text('reason').notNull(),
    createdAt: tsz('created_at').notNull().defaultNow(),
    actorEmail: text('actor_email'),
  },
  (t) => [uniqueIndex('stat_correction_field').on(t.playerId, t.fixtureSmId, t.field)],
);
