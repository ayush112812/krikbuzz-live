CREATE TABLE "balls" (
	"match_id" text NOT NULL,
	"game_id" integer NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"seq" integer NOT NULL,
	"legal_balls" integer NOT NULL,
	"is_legal" boolean NOT NULL,
	"batter" text NOT NULL,
	"non_striker" text NOT NULL,
	"bowler" text NOT NULL,
	"runs_bat" integer DEFAULT 0 NOT NULL,
	"extras_type" text,
	"extras_runs" integer DEFAULT 0 NOT NULL,
	"completed_runs" integer NOT NULL,
	"boundary_type" text,
	"total_runs" integer NOT NULL,
	"is_wicket" boolean DEFAULT false NOT NULL,
	"wicket_type" text,
	"dismissed_player" text,
	"shot" text,
	"direction" text,
	"event_label" text NOT NULL,
	"score_after" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"commentary" text,
	"commentary_status" text DEFAULT 'pending' NOT NULL,
	"commentary_claim_id" uuid,
	"commentary_claimed_at" timestamp with time zone,
	"commentary_attempts" integer DEFAULT 0 NOT NULL,
	"commentary_next_retry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"commentary_model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	CONSTRAINT "balls_match_id_seq_pk" PRIMARY KEY("match_id","seq"),
	CONSTRAINT "ball_position" CHECK ("balls"."seq" > 0 and "balls"."innings" in (1,2) and "balls"."over_number" between 1 and 20 and "balls"."legal_balls" between 0 and 120),
	CONSTRAINT "ball_runs" CHECK ("balls"."runs_bat" >= 0 and "balls"."extras_runs" >= 0 and "balls"."completed_runs" between 0 and "balls"."total_runs" and "balls"."total_runs" = "balls"."runs_bat" + "balls"."extras_runs"),
	CONSTRAINT "commentary_state" CHECK ("balls"."commentary_status" in ('pending','processing','ready','failed') and "balls"."commentary_attempts" >= 0 and ("balls"."commentary_status" <> 'processing' or ("balls"."commentary_claim_id" is not null and "balls"."commentary_claimed_at" is not null)))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"match_id" text NOT NULL,
	"game_id" integer NOT NULL,
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "chat_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games" (
	"match_id" text NOT NULL,
	"game_id" integer NOT NULL,
	"roster" jsonb NOT NULL,
	"start_seq" integer NOT NULL,
	"end_seq" integer,
	"first_runs" integer DEFAULT 0 NOT NULL,
	"first_wickets" integer DEFAULT 0 NOT NULL,
	"second_runs" integer DEFAULT 0 NOT NULL,
	"second_wickets" integer DEFAULT 0 NOT NULL,
	"result" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "games_match_id_game_id_pk" PRIMARY KEY("match_id","game_id"),
	CONSTRAINT "game_range" CHECK ("games"."game_id" > 0 and "games"."start_seq" > 0 and ("games"."end_seq" is null or "games"."end_seq" >= "games"."start_seq")),
	CONSTRAINT "game_totals" CHECK ("games"."first_runs" >= 0 and "games"."second_runs" >= 0 and "games"."first_wickets" between 0 and 10 and "games"."second_wickets" between 0 and 10)
);
--> statement-breakpoint
CREATE TABLE "innings_summaries" (
	"match_id" text NOT NULL,
	"game_id" integer NOT NULL,
	"innings" integer NOT NULL,
	"final_seq" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"highlights" jsonb,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "innings_summaries_match_id_game_id_innings_pk" PRIMARY KEY("match_id","game_id","innings"),
	CONSTRAINT "summary_innings" CHECK ("innings_summaries"."innings" in (1,2) and "innings_summaries"."status" in ('pending','processing','ready','failed'))
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"batting_team" text NOT NULL,
	"bowling_team" text NOT NULL,
	"current_game_id" integer DEFAULT 1 NOT NULL,
	"latest_seq" integer DEFAULT 0 NOT NULL,
	"innings" integer DEFAULT 1 NOT NULL,
	"legal_balls" integer DEFAULT 0 NOT NULL,
	"over_started" boolean DEFAULT false NOT NULL,
	"runs" integer DEFAULT 0 NOT NULL,
	"wickets" integer DEFAULT 0 NOT NULL,
	"target" integer,
	"striker" text NOT NULL,
	"non_striker" text NOT NULL,
	"bowler" text NOT NULL,
	"scorecard" jsonb NOT NULL,
	"last_ball_at" timestamp with time zone,
	"next_due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_state" CHECK ("matches"."innings" in (1,2) and "matches"."legal_balls" between 0 and 120 and "matches"."wickets" between 0 and 10 and "matches"."runs" >= 0 and "matches"."latest_seq" >= 0 and "matches"."target" > 0),
	CONSTRAINT "match_sides" CHECK ("matches"."batting_team" <> "matches"."bowling_team" and "matches"."striker" <> "matches"."non_striker")
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"match_id" text NOT NULL,
	"game_id" integer NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"bucket" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"actual_runs" integer,
	"actual_bucket" text,
	"points" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "predictions_user_id_match_id_game_id_innings_over_number_pk" PRIMARY KEY("user_id","match_id","game_id","innings","over_number"),
	CONSTRAINT "prediction_position" CHECK ("predictions"."innings" in (1,2) and "predictions"."over_number" between 1 and 20),
	CONSTRAINT "prediction_bucket" CHECK ("predictions"."bucket" in ('0-5','6-10','11+') and ("predictions"."actual_bucket" is null or "predictions"."actual_bucket" in ('0-5','6-10','11+'))),
	CONSTRAINT "prediction_settlement" CHECK ((
  ("predictions"."status" in ('void','pending') and "predictions"."actual_bucket" is null and "predictions"."actual_runs" is null and "predictions"."points" is null)
  or ("predictions"."status" = 'scored' and "predictions"."actual_bucket" is not null and "predictions"."actual_runs" is not null and "predictions"."actual_runs" >= 0 and "predictions"."points" is not null and "predictions"."points" in (0,3,10))
 ) and ("predictions"."status" = 'pending') = ("predictions"."settled_at" is null))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'fan' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_role" CHECK ("users"."role" in ('fan','admin')),
	CONSTRAINT "users_email" CHECK ("users"."email" = lower(btrim("users"."email")) and "users"."email" !~ '[[:space:]]' and length("users"."email") between 3 and 254),
	CONSTRAINT "users_name" CHECK (length(btrim("users"."name")) between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_game_id_games_match_id_game_id_fk" FOREIGN KEY ("match_id","game_id") REFERENCES "public"."games"("match_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_game_id_games_match_id_game_id_fk" FOREIGN KEY ("match_id","game_id") REFERENCES "public"."games"("match_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_game_id_games_match_id_game_id_fk" FOREIGN KEY ("match_id","game_id") REFERENCES "public"."games"("match_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_final_seq_balls_match_id_seq_fk" FOREIGN KEY ("match_id","final_seq") REFERENCES "public"."balls"("match_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_game_id_games_match_id_game_id_fk" FOREIGN KEY ("match_id","game_id") REFERENCES "public"."games"("match_id","game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "balls_over" ON "balls" USING btree ("match_id","game_id","innings","over_number","seq");--> statement-breakpoint
CREATE INDEX "balls_unpublished" ON "balls" USING btree ("match_id","seq") WHERE "balls"."published_at" is null;--> statement-breakpoint
CREATE INDEX "commentary_due" ON "balls" USING btree ("commentary_next_retry_at","match_id","seq") WHERE "balls"."commentary_status" = 'pending';--> statement-breakpoint
CREATE INDEX "commentary_leases" ON "balls" USING btree ("commentary_claimed_at") WHERE "balls"."commentary_status" = 'processing';--> statement-breakpoint
CREATE INDEX "chat_history" ON "chat_messages" USING btree ("match_id","id");--> statement-breakpoint
CREATE INDEX "predictions_pending" ON "predictions" USING btree ("match_id","game_id","innings","over_number") WHERE "predictions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "predictions_scores" ON "predictions" USING btree ("match_id","game_id","user_id") WHERE "predictions"."status" = 'scored';
--> statement-breakpoint
-- The match and its first game are created together. Drizzle cannot declare deferred FKs.
ALTER TABLE matches ADD CONSTRAINT current_game
  FOREIGN KEY (id, current_game_id) REFERENCES games(match_id, game_id)
  DEFERRABLE INITIALLY DEFERRED;
