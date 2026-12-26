-- One operator-authorized attempt per failed innings. Keep the old terminal
-- position to distinguish a corrected failure from an actual gap on replay.
CREATE TABLE summary_retry (
 match_id text NOT NULL,
 final_seq integer NOT NULL CHECK (final_seq>0),
 previous_attempts integer NOT NULL CHECK (previous_attempts BETWEEN 1 AND 3),
 previous_position integer NOT NULL CHECK (previous_position>0),
 request_id uuid NOT NULL UNIQUE,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(match_id,final_seq),
 UNIQUE(match_id,previous_position)
);
