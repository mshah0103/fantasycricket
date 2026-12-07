import { sql } from 'drizzle-orm';
import {
  boolean, check, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, index,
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

// ---------------------------------------------------------------------------
// League tables. Everything is scoped by league and season (spec §2).
// ---------------------------------------------------------------------------
const tsz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const roleEnum = pgEnum('member_role', ['commissioner', 'co_commissioner', 'manager']);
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

export const team = pgTable(
  'team',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id').notNull().references(() => season.id),
    name: text('name').notNull(),
    memberId: integer('member_id').references(() => member.id),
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
