import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const time = (name: string) => timestamp(name, { withTimezone: true })
const created = () => time('created_at').notNull().defaultNow()
const count = (name: string) => integer(name).notNull().default(0)

// One reservation per possible provider call, including lost replies.
export const aiRequests = pgTable(
  'ai_requests',
  {
    id: uuid().primaryKey(),
    provider: text().notNull(),
    model: text().notNull(),
    feature: text().notNull(),
    recovery: boolean().notNull().default(false),
    reserved: integer().notNull(),
    startedAt: time('started_at').notNull(),
    finishedAt: time('finished_at'),
    cooldown: time('cooldown'),
    outcome: text(),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
  },
  (t) => [
    index('ai_window').on(t.provider, t.startedAt),
    index('ai_cooldown')
      .on(t.provider, t.cooldown)
      .where(sql`${t.cooldown} is not null`),
  ],
)

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    name: text().notNull(),
    role: text({ enum: ['fan', 'admin'] })
      .notNull()
      .default('fan'),
    createdAt: created(),
  },
  (t) => [
    check('users_role', sql`${t.role} in ('fan','admin')`),
    check(
      'users_email',
      sql`${t.email} = lower(btrim(${t.email})) and ${t.email} !~ '[[:space:]]' and length(${t.email}) between 3 and 254`,
    ),
    check('users_name', sql`length(btrim(${t.name})) between 1 and 80`),
  ],
)

export const matches = pgTable(
  'matches',
  {
    id: text().primaryKey(),
    title: text().notNull(),
    status: text().notNull().default('live'),
    battingTeam: text('batting_team').notNull(),
    bowlingTeam: text('bowling_team').notNull(),
    currentGameId: integer('current_game_id').notNull().default(1),
    latestSeq: count('latest_seq'),
    publishAfter: count('publish_after'),
    innings: integer().notNull().default(1),
    legalBalls: count('legal_balls'),
    overStarted: boolean('over_started').notNull().default(false),
    runs: count('runs'),
    wickets: count('wickets'),
    target: integer(),
    striker: text().notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text().notNull(),
    scorecard: jsonb().notNull(),
    lastBallAt: time('last_ball_at'),
    nextDueAt: time('next_due_at').notNull().defaultNow(),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('publication_boundary', sql`${t.publishAfter} between 0 and ${t.latestSeq}`),
    check(
      'match_state',
      sql`${t.innings} in (1,2) and ${t.legalBalls} between 0 and 120 and ${t.wickets} between 0 and 10 and ${t.runs} >= 0 and ${t.latestSeq} >= 0 and ${t.target} > 0`,
    ),
    check(
      'match_sides',
      sql`${t.battingTeam} <> ${t.bowlingTeam} and ${t.striker} <> ${t.nonStriker}`,
    ),
  ],
)

function gameKey() {
  return { matchId: text('match_id').notNull(), gameId: integer('game_id').notNull() }
}
export const games = pgTable(
  'games',
  {
    ...gameKey(),
    roster: jsonb().notNull(),
    scorecard: jsonb(),
    startSeq: integer('start_seq').notNull(),
    endSeq: integer('end_seq'),
    firstRuns: count('first_runs'),
    firstWickets: count('first_wickets'),
    secondRuns: count('second_runs'),
    secondWickets: count('second_wickets'),
    result: text(),
    startedAt: time('started_at').notNull().defaultNow(),
    endedAt: time('ended_at'),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.gameId] }),
    foreignKey({ columns: [t.matchId], foreignColumns: [matches.id] }),
    check(
      'game_range',
      sql`${t.gameId} > 0 and ${t.startSeq} > 0 and (${t.endSeq} is null or ${t.endSeq} >= ${t.startSeq})`,
    ),
    check(
      'game_totals',
      sql`${t.firstRuns} >= 0 and ${t.secondRuns} >= 0 and ${t.firstWickets} between 0 and 10 and ${t.secondWickets} between 0 and 10`,
    ),
  ],
)

function overKey() {
  return { ...gameKey(), innings: integer().notNull(), over: integer('over_number').notNull() }
}
const buckets = ['0-5', '6-10', '11+'] as const

export const balls = pgTable(
  'balls',
  {
    ...overKey(),
    seq: integer().notNull(),
    legalBalls: integer('legal_balls').notNull(),
    isLegal: boolean('is_legal').notNull(),
    batter: text().notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text().notNull(),
    runsBat: count('runs_bat'),
    extrasType: text('extras_type'),
    extrasRuns: count('extras_runs'),
    completedRuns: integer('completed_runs').notNull(),
    boundaryType: text('boundary_type'),
    totalRuns: integer('total_runs').notNull(),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    dismissedPlayer: text('dismissed_player'),
    shot: text(),
    direction: text(),
    eventLabel: text('event_label').notNull(),
    scoreAfter: jsonb('score_after').notNull(),
    createdAt: created(),
    publishedAt: time('published_at'),
    publicationDigest: text('publication_digest'),
    commentary: text(),
    commentaryStatus: text('commentary_status').notNull().default('pending'),
    commentaryClaimId: uuid('commentary_claim_id'),
    commentaryClaimedAt: time('commentary_claimed_at'),
    commentaryAttempts: count('commentary_attempts'),
    commentaryNextRetryAt: time('commentary_next_retry_at').notNull().defaultNow(),
    commentaryModel: text('commentary_model'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.seq] }),
    foreignKey({ columns: [t.matchId, t.gameId], foreignColumns: [games.matchId, games.gameId] }),
    check(
      'ball_position',
      sql`${t.seq} > 0 and ${t.innings} in (1,2) and ${t.over} between 1 and 20 and ${t.legalBalls} between 0 and 120`,
    ),
    check(
      'ball_runs',
      sql`${t.runsBat} >= 0 and ${t.extrasRuns} >= 0 and ${t.completedRuns} between 0 and ${t.totalRuns} and ${t.totalRuns} = ${t.runsBat} + ${t.extrasRuns}`,
    ),
    check(
      'commentary_state',
      sql`${t.commentaryStatus} in ('pending','processing','ready','failed') and ${t.commentaryAttempts} >= 0 and (${t.commentaryStatus} <> 'processing' or (${t.commentaryClaimId} is not null and ${t.commentaryClaimedAt} is not null))`,
    ),
    index('balls_over').on(t.matchId, t.gameId, t.innings, t.over, t.seq),
    index('balls_unpublished')
      .on(t.matchId, t.seq)
      .where(sql`${t.publishedAt} is null`),
    index('pending_commentary_sequence')
      .on(t.matchId, t.seq)
      .where(sql`${t.commentaryStatus} = 'pending'`),
    index('commentary_due')
      .on(t.commentaryNextRetryAt, t.matchId, t.seq)
      .where(sql`${t.commentaryStatus} = 'pending'`),
    index('commentary_leases')
      .on(t.commentaryClaimedAt)
      .where(sql`${t.commentaryStatus} = 'processing'`),
  ],
)

// Completions can commit in a different order from the original deliveries.
export const commentaryEvents = pgTable(
  'commentary_events',
  {
    matchId: text('match_id').notNull(),
    position: integer().notNull(),
    seq: integer().notNull(),
    failed: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.position] }),
    uniqueIndex('one_commentary_event').on(t.matchId, t.seq, t.failed),
    foreignKey({ columns: [t.matchId, t.seq], foreignColumns: [balls.matchId, balls.seq] }),
  ],
)

export const predictions = pgTable(
  'predictions',
  {
    ...overKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    bucket: text({ enum: buckets }).notNull(),
    status: text().notNull().default('pending'),
    actualRuns: integer('actual_runs'),
    actualBucket: text('actual_bucket', { enum: buckets }),
    points: integer(),
    createdAt: created(),
    settledAt: time('settled_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.matchId, t.gameId, t.innings, t.over] }),
    foreignKey({ columns: [t.matchId, t.gameId], foreignColumns: [games.matchId, games.gameId] }),
    check('prediction_position', sql`${t.innings} in (1,2) and ${t.over} between 1 and 20`),
    check(
      'prediction_bucket',
      sql`${t.bucket} in ('0-5','6-10','11+') and (${t.actualBucket} is null or ${t.actualBucket} in ('0-5','6-10','11+'))`,
    ),
    check(
      'prediction_settlement',
      sql`(
  (${t.status} in ('void','pending') and ${t.actualBucket} is null and ${t.actualRuns} is null and ${t.points} is null)
  or (${t.status} = 'scored' and ${t.actualBucket} is not null and ${t.actualRuns} is not null and ${t.actualRuns} >= 0 and ${t.points} is not null and ${t.points} in (0,3,10))
 ) and (${t.status} = 'pending') = (${t.settledAt} is null)`,
    ),
    index('predictions_pending')
      .on(t.matchId, t.gameId, t.innings, t.over)
      .where(sql`${t.status} = 'pending'`),
    index('predictions_scores')
      .on(t.matchId, t.gameId, t.userId)
      .where(sql`${t.status} = 'scored'`),
  ],
)

export const chatHeads = pgTable('chat_heads', {
  matchId: text('match_id').primaryKey(),
  latest: integer().notNull(),
})

export const chatMessages = pgTable(
  'chat_messages',
  {
    ...gameKey(),
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    // Assigned by the insert trigger, in commit order within this match.
    position: integer().notNull().default(0),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    displayName: text('display_name').notNull(),
    text: text().notNull(),
    createdAt: created(),
  },
  (t) => [
    foreignKey({ columns: [t.matchId, t.gameId], foreignColumns: [games.matchId, games.gameId] }),
    index('chat_history').on(t.matchId, t.id),
    uniqueIndex('chat_order').on(t.matchId, t.position),
  ],
)

export const inningsSummaries = pgTable(
  'innings_summaries',
  {
    ...gameKey(),
    innings: integer().notNull(),
    finalSeq: integer('final_seq').notNull(),
    status: text().notNull().default('pending'),
    attempts: count('attempts'),
    owner: uuid(),
    availableAt: time('available_at').notNull().defaultNow(),
    position: integer(),
    highlights: jsonb(),
    summary: text(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.gameId, t.innings] }),
    foreignKey({ columns: [t.matchId, t.gameId], foreignColumns: [games.matchId, games.gameId] }),
    foreignKey({ columns: [t.matchId, t.finalSeq], foreignColumns: [balls.matchId, balls.seq] }),
    uniqueIndex('summary_position').on(t.matchId, t.position),
    uniqueIndex('summary_final').on(t.matchId, t.finalSeq),
    check(
      'summary_innings',
      sql`${t.innings} in (1,2) and ${t.status} in ('pending','processing','ready','failed')`,
    ),
  ],
)
