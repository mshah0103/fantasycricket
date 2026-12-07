CREATE TYPE "public"."lineup_slot" AS ENUM('WK', 'BAT', 'ALL', 'BWL', 'FLEX', 'BENCH');--> statement-breakpoint
CREATE TABLE "job_run" (
	"name" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lineup_entry" (
	"id" serial PRIMARY KEY NOT NULL,
	"gameweek_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"slot" "lineup_slot" NOT NULL,
	"slot_index" integer NOT NULL,
	"forced_lock_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "live_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "last_polled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "last_poll_ok_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "last_poll_error" text;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "xi" jsonb;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "progress" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "voided" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "flags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "gameweek" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gameweek" ADD COLUMN "reopened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "home_points" integer;--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "away_points" integer;--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "settled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "home_win_prob" double precision;--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "win_prob_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lineup_entry" ADD CONSTRAINT "lineup_entry_gameweek_id_gameweek_id_fk" FOREIGN KEY ("gameweek_id") REFERENCES "public"."gameweek"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_entry" ADD CONSTRAINT "lineup_entry_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_entry" ADD CONSTRAINT "lineup_entry_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lineup_entry_player" ON "lineup_entry" USING btree ("gameweek_id","team_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lineup_entry_slot" ON "lineup_entry" USING btree ("gameweek_id","team_id","slot","slot_index");