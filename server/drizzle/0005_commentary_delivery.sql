CREATE TABLE "ai_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"feature" text NOT NULL,
	"reserved" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"cooldown" timestamp with time zone,
	"outcome" text,
	"latency_ms" integer,
	"input_tokens" integer,
	"output_tokens" integer
);
--> statement-breakpoint
CREATE TABLE "commentary_events" (
	"match_id" text NOT NULL,
	"position" integer NOT NULL,
	"seq" integer NOT NULL,
	CONSTRAINT "commentary_events_match_id_position_pk" PRIMARY KEY("match_id","position")
);
--> statement-breakpoint
ALTER TABLE "commentary_events" ADD CONSTRAINT "commentary_events_match_id_seq_balls_match_id_seq_fk" FOREIGN KEY ("match_id","seq") REFERENCES "public"."balls"("match_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_window" ON "ai_requests" USING btree ("provider","started_at");--> statement-breakpoint
CREATE INDEX "ai_cooldown" ON "ai_requests" USING btree ("provider","cooldown") WHERE "ai_requests"."cooldown" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "one_commentary_event" ON "commentary_events" USING btree ("match_id","seq");