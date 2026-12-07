CREATE TYPE "public"."playoff_round" AS ENUM('quarterfinal', 'semifinal', 'final');--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "round" "playoff_round";--> statement-breakpoint
ALTER TABLE "matchup" ADD COLUMN "winner_team_id" integer;--> statement-breakpoint
ALTER TABLE "season" ADD COLUMN "playoff_seeds" jsonb;--> statement-breakpoint
ALTER TABLE "matchup" ADD CONSTRAINT "matchup_winner_team_id_team_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "public"."team"("id") ON DELETE no action ON UPDATE no action;