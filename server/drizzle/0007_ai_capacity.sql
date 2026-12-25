DROP INDEX "one_commentary_event";--> statement-breakpoint
ALTER TABLE "ai_requests" ADD COLUMN "recovery" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "commentary_events" ADD COLUMN "failed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "pending_commentary_sequence" ON "balls" USING btree ("match_id","seq") WHERE "balls"."commentary_status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "one_commentary_event" ON "commentary_events" USING btree ("match_id","seq","failed");
--> statement-breakpoint
-- Fold complete 15-minute bins without approximating the sliding window.
-- Unknown usage is charged as the entire reservation at the output rate.
CREATE TABLE ai_totals (
 provider text NOT NULL, bucket timestamptz NOT NULL, model text NOT NULL,
 feature text NOT NULL, recovery boolean NOT NULL,
 requests bigint NOT NULL, inputs bigint NOT NULL, outputs bigint NOT NULL,
 PRIMARY KEY (provider,bucket,model,feature,recovery)
);
--> statement-breakpoint
INSERT INTO ai_totals
 SELECT provider,date_bin('15 minutes',started_at,timestamptz 'epoch'),model,feature,recovery,
 count(*),sum(coalesce(input_tokens,0)),sum(coalesce(output_tokens,reserved))
 FROM ai_requests GROUP BY 1,2,3,4,5;
--> statement-breakpoint
CREATE FUNCTION maintain_ai_totals() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
 IF TG_OP <> 'INSERT' THEN
   UPDATE ai_totals SET requests=requests-1, inputs=inputs-coalesce(old.input_tokens,0),
     outputs=outputs-coalesce(old.output_tokens,old.reserved)
   WHERE provider=old.provider AND model=old.model AND feature=old.feature AND recovery=old.recovery
     AND bucket=date_bin('15 minutes',old.started_at,timestamptz 'epoch');
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing AI usage bin'; END IF;
 END IF;
 IF TG_OP <> 'DELETE' THEN
   INSERT INTO ai_totals VALUES (new.provider,date_bin('15 minutes',new.started_at,timestamptz 'epoch'),
     new.model,new.feature,new.recovery,1,coalesce(new.input_tokens,0),coalesce(new.output_tokens,new.reserved))
   ON CONFLICT (provider,bucket,model,feature,recovery) DO UPDATE SET
    requests=ai_totals.requests+1, inputs=ai_totals.inputs+excluded.inputs, outputs=ai_totals.outputs+excluded.outputs;
 END IF;
 RETURN NULL;
END $body$;
--> statement-breakpoint
CREATE TRIGGER count_usage AFTER INSERT OR DELETE OR UPDATE OF started_at,provider,model,feature,recovery,reserved,input_tokens,output_tokens
 ON ai_requests FOR EACH ROW EXECUTE FUNCTION maintain_ai_totals();
--> statement-breakpoint
CREATE TABLE ai_activation (
 feature text PRIMARY KEY CHECK (feature IN ('commentary','summary')),
 after_seq integer NOT NULL CHECK(after_seq>=0),
 activated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE TABLE commentary_retry (
 seq integer PRIMARY KEY, previous_attempts integer NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
UPDATE commentary_events e SET failed=true FROM balls b
 WHERE b.match_id=e.match_id AND b.seq=e.seq AND b.commentary_status='failed';
