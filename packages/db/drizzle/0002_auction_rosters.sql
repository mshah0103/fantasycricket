CREATE TYPE "public"."acquired_via" AS ENUM('draft', 'waiver', 'free_agent', 'trade', 'commissioner');--> statement-breakpoint
CREATE TABLE "auction" (
	"season_id" integer PRIMARY KEY NOT NULL,
	"state" jsonb NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"seed" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auction_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"version" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_email" text,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roster" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acquired_via" "acquired_via" NOT NULL,
	"price" integer,
	"dropped_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "season" ADD COLUMN "draft_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "season" ADD COLUMN "draft_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "season" ADD COLUMN "waiver_tiebreak" jsonb;--> statement-breakpoint
ALTER TABLE "auction" ADD CONSTRAINT "auction_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_event" ADD CONSTRAINT "auction_event_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster" ADD CONSTRAINT "roster_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster" ADD CONSTRAINT "roster_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster" ADD CONSTRAINT "roster_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auction_event_season" ON "auction_event" USING btree ("season_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_active_player" ON "roster" USING btree ("season_id","player_id") WHERE "roster"."dropped_at" is null;--> statement-breakpoint
CREATE INDEX "roster_team" ON "roster" USING btree ("team_id");