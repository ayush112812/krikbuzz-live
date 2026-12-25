ALTER TABLE "innings_summaries" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD COLUMN "owner" uuid;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD COLUMN "available_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD COLUMN "position" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "summary_position" ON "innings_summaries" USING btree ("match_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "summary_final" ON "innings_summaries" USING btree ("match_id","final_seq");