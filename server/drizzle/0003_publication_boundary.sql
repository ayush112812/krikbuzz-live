-- Lock the match table first, in writer order. Drizzle runs this migration once,
-- transactionally. Existing history stays replayable and unacknowledged.
ALTER TABLE "matches" ADD COLUMN "publish_after" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE "matches" SET "publish_after" = "latest_seq";
--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "publication_boundary" CHECK ("matches"."publish_after" between 0 and "matches"."latest_seq");
--> statement-breakpoint
ALTER TABLE "balls" ADD COLUMN "publication_digest" text;
