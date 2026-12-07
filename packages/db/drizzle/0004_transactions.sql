CREATE TYPE "public"."claim_status" AS ENUM('pending', 'won', 'lost', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."trade_status" AS ENUM('proposed', 'accepted', 'rejected', 'cancelled', 'vetoed', 'processed', 'failed');--> statement-breakpoint
CREATE TABLE "stat_correction" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"fixture_sm_id" text NOT NULL,
	"field" text NOT NULL,
	"value" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_email" text
);
--> statement-breakpoint
CREATE TABLE "trade" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"proposer_team_id" integer NOT NULL,
	"receiver_team_id" integer NOT NULL,
	"players" jsonb NOT NULL,
	"drops" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"faab_from_proposer" integer DEFAULT 0 NOT NULL,
	"faab_from_receiver" integer DEFAULT 0 NOT NULL,
	"status" "trade_status" DEFAULT 'proposed' NOT NULL,
	"proposed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "waiver_claim" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"bid" integer NOT NULL,
	"drop_player_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "claim_status" DEFAULT 'pending' NOT NULL,
	"processed_at" timestamp with time zone,
	"reason" text,
	CONSTRAINT "waiver_claim_bid" CHECK ("waiver_claim"."bid" >= 0)
);
--> statement-breakpoint
ALTER TABLE "fixture" ADD COLUMN "repull_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "roster" ADD COLUMN "drop_queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "faab" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "stat_correction" ADD CONSTRAINT "stat_correction_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stat_correction" ADD CONSTRAINT "stat_correction_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_proposer_team_id_team_id_fk" FOREIGN KEY ("proposer_team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_receiver_team_id_team_id_fk" FOREIGN KEY ("receiver_team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claim" ADD CONSTRAINT "waiver_claim_season_id_season_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."season"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claim" ADD CONSTRAINT "waiver_claim_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claim" ADD CONSTRAINT "waiver_claim_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claim" ADD CONSTRAINT "waiver_claim_drop_player_id_player_id_fk" FOREIGN KEY ("drop_player_id") REFERENCES "public"."player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stat_correction_field" ON "stat_correction" USING btree ("player_id","fixture_sm_id","field");--> statement-breakpoint
CREATE INDEX "trade_season_status" ON "trade" USING btree ("season_id","status");--> statement-breakpoint
CREATE INDEX "waiver_claim_season_status" ON "waiver_claim" USING btree ("season_id","status");