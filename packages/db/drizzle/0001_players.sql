CREATE TYPE "public"."player_position" AS ENUM('WK', 'BAT', 'ALL', 'BWL');--> statement-breakpoint
CREATE TABLE "franchise" (
	"sm_team_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"image_url" text
);
--> statement-breakpoint
CREATE TABLE "player" (
	"id" serial PRIMARY KEY NOT NULL,
	"sportmonks_id" text,
	"cricsheet_id" text,
	"name" text NOT NULL,
	"sm_position_name" text,
	"position" "player_position",
	"position_overridden" boolean DEFAULT false NOT NULL,
	"image_url" text,
	"manual" boolean DEFAULT false NOT NULL,
	CONSTRAINT "player_sportmonks_id_unique" UNIQUE("sportmonks_id"),
	CONSTRAINT "player_cricsheet_id_unique" UNIQUE("cricsheet_id")
);
--> statement-breakpoint
CREATE TABLE "player_match" (
	"id" serial PRIMARY KEY NOT NULL,
	"player_id" integer NOT NULL,
	"fixture_sm_id" text NOT NULL,
	"year" integer NOT NULL,
	"starting_at" timestamp with time zone NOT NULL,
	"round" text,
	"match_number" integer,
	"team_sm_id" text NOT NULL,
	"opponent_sm_id" text,
	"total_half_points" integer NOT NULL,
	"rules_version" text NOT NULL,
	"stats" jsonb NOT NULL,
	"components" jsonb NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"final" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "season_player" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"franchise_sm_id" text,
	"in_squad" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "player_match" ADD CONSTRAINT "player_match_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_player" ADD CONSTRAINT "season_player_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_player" ADD CONSTRAINT "season_player_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "player_name" ON "player" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "player_match_unique" ON "player_match" USING btree ("player_id","fixture_sm_id");--> statement-breakpoint
CREATE INDEX "player_match_year" ON "player_match" USING btree ("year");--> statement-breakpoint
CREATE INDEX "player_match_fixture" ON "player_match" USING btree ("fixture_sm_id");--> statement-breakpoint
CREATE UNIQUE INDEX "season_player_unique" ON "season_player" USING btree ("season_id","player_id");