CREATE TABLE "chat_heads" (
	"match_id" text PRIMARY KEY NOT NULL,
	"latest" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Already committed history has no published cursor. Give it one stable prefix.
WITH history AS (
  SELECT id, row_number() OVER (PARTITION BY match_id ORDER BY id) AS n FROM chat_messages
)
UPDATE chat_messages SET position = history.n FROM history WHERE chat_messages.id = history.id;
--> statement-breakpoint
INSERT INTO chat_heads SELECT match_id, max(position) FROM chat_messages GROUP BY match_id;
--> statement-breakpoint
CREATE UNIQUE INDEX "chat_order" ON "chat_messages" USING btree ("match_id","position");
--> statement-breakpoint
-- Identity allocation can precede a competing commit. The chat-only head
-- stays locked until commit, and a rollback returns its position too.
CREATE FUNCTION assign_chat_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO chat_heads (match_id, latest) VALUES (NEW.match_id, 1)
  ON CONFLICT (match_id) DO UPDATE SET latest = chat_heads.latest + 1
  RETURNING latest INTO NEW.position;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER chat_position BEFORE INSERT ON chat_messages
FOR EACH ROW EXECUTE FUNCTION assign_chat_position();
