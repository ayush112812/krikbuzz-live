import { type AskResponse, publicBall } from '@krikbuzz/shared'
import { z } from 'zod'
import type { Game } from './cricket/game.js'
import { overs, scorecard } from './cricket/scorecard.js'
import type { Query } from './ask-check.js'
import { clarify, type References } from './ask-plan.js'

export const fact = publicBall
  .pick({
    seq: true,
    innings: true,
    over: true,
    batter: true,
    nonStriker: true,
    bowler: true,
    runsBat: true,
    totalRuns: true,
    isLegal: true,
    boundaryType: true,
    extrasType: true,
    extrasRuns: true,
    wicketType: true,
    dismissedPlayer: true,
  })
  .extend({ legalBalls: z.int().min(0).max(120) })
export type Fact = z.infer<typeof fact>
export type Snapshot = {
  matchId: string
  asOfSeq: number
  game: Game
  startSeq: number
  status: string
}
type Card = ReturnType<typeof scorecard>
type Result = Pick<AskResponse, 'answer' | 'status'>
type Evidence = AskResponse['evidence'][number]

const answered = (answer: string): Result => ({ status: 'answered', answer })
const missing = (answer: string): Result => ({ status: 'missing', answer })
const empty = (answer: string): Result => ({ status: 'empty', answer })
const count = (n: number, unit: string, plural = unit + 's') => n + ' ' + (n === 1 ? unit : plural)
const runs = (n: number) => count(n, 'run')
const legalBalls = (n: number) => count(n, 'legal ball')
const total = (rows: Fact[]) => rows.reduce((n, b) => n + b.totalRuns, 0)
const legal = (rows: Fact[]) => rows.filter((b) => b.isLegal).length
const batBoundary = (b: Fact) => !!b.boundaryType && b.runsBat > 0
const manner = (b: Fact) => (b.wicketType === 'runOut' ? 'run out' : b.wicketType)
// The feed numbers attempts from the legal count before the ball. Evidence
// still shows the completed overs after it, even on a wide or a sixth ball.
function deliveryLabel(b: Fact) {
  const before = b.legalBalls - Number(b.isLegal)
  return Math.floor(before / 6) + '.' + ((before % 6) + 1)
}
function detail(b: Fact) {
  let event = b.totalRuns ? runs(b.totalRuns) : 'dot ball'
  if (b.dismissedPlayer) event = b.dismissedPlayer + ' ' + manner(b)
  else if (b.extrasType) {
    const kind = { wide: 'wide', noBall: 'no-ball', bye: 'bye', legBye: 'leg bye' }[b.extrasType]
    event = kind + ' · ' + runs(b.totalRuns) + ' total'
    if (b.runsBat) event += ' (' + b.runsBat + ' off the bat)'
  } else if (b.boundaryType) event = b.boundaryType
  else if (b.runsBat === 4) event = 'four runs completed'
  return b.bowler + ' to ' + b.batter + ' · ' + event
}
function evidence(source: string, scope: string, rows: Fact[], examples: Fact[] = []): Evidence {
  return {
    source,
    scope,
    from: rows[0]?.seq ?? null,
    through: rows.at(-1)?.seq ?? null,
    samples: examples.slice(-4).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      overs: overs(b.legalBalls),
      detail: detail(b),
    })),
  }
}
function leaders<T>(rows: T[], value: (x: T) => number, low = false) {
  if (!rows.length) return []
  const best = (low ? Math.min : Math.max)(...rows.map(value))
  return rows.filter((r) => value(r) === best)
}
function state(c: Card, m: string, role: Query['teamRole']) {
  const { battingTeam: t, crease, requiredRunRate, ballsRemaining, runsNeeded } = c
  switch (m) {
    case 'score':
      return answered(t + ' ' + c.runs + '/' + c.wickets + ' after ' + c.overs + ' overs.')
    case 'wickets': {
      if (!c.deliveries) return missing('That innings has not started yet.')
      // Team totals include run-outs. Individual bowling figures exclude them.
      const subject = role === 'bowling' ? c.bowlingTeam + ' have taken ' : t + ' have lost '
      return answered(subject + count(c.wickets, 'wicket') + '.')
    }
    case 'batting':
      return crease
        ? answered(crease.striker + ' is on strike with ' + crease.nonStriker + '.')
        : missing('That innings is over.')
    case 'bowling':
      return crease
        ? answered(crease.bowler + ' is bowling for ' + c.bowlingTeam + '.')
        : missing('That innings is over.')
    case 'runRate':
      return c.legalBalls
        ? answered(t + ' are scoring at ' + c.runRate.toFixed(2) + ' runs per over.')
        : missing('Run rate needs a legal ball.')
    case 'remaining':
      return answered(t + ' have ' + legalBalls(crease ? ballsRemaining : 0) + ' left.')
    case 'target':
      if (c.target !== null) return answered(t + ' are chasing ' + runs(c.target) + '.')
      break
    case 'needed':
      if (runsNeeded !== null)
        return answered(
          t + ' need ' + runs(runsNeeded) + ' from ' + legalBalls(ballsRemaining) + '.',
        )
      break
    case 'requiredRate':
      if (requiredRunRate !== null)
        return answered(t + ' need ' + requiredRunRate.toFixed(2) + ' runs per over.')
  }
  return missing('A chase target is only available in the second innings.')
}

function figures(
  q: Query,
  cards: Card[],
  rows: Fact[],
  record: (source: string, data: Fact[], samples: Fact[]) => void,
) {
  const { metric: m, player, bowler } = q
  const bowling = ['economy', 'wickets', 'bowling'].includes(m)
  const candidates = cards.flatMap((c) => {
    if (bowling)
      return c.bowling
        .filter(
          (b) =>
            (!bowler || b.player === bowler) &&
            (b.legalBalls || b.wides || b.noBalls) &&
            (m !== 'economy' || b.legalBalls),
        )
        .map((b) => {
          const value = m === 'economy' ? b.economy : b.wickets
          const line =
            count(b.wickets, 'wicket') +
            ' for ' +
            runs(b.runs) +
            ' in ' +
            b.overs +
            (b.legalBalls === 6 ? ' over' : ' overs')
          return {
            name: b.player,
            value,
            line: m === 'economy' ? 'economy ' + value.toFixed(2) + ' (' + line + ')' : line,
          }
        })
    if (!c.deliveries) return []
    return c.batting
      .filter((b) => (!player || b.player === player) && (m !== 'strikeRate' || b.ballsFaced))
      .map((b) => {
        const values: Record<string, number> = {
          runs: b.runs,
          batting: b.runs,
          strikeRate: b.strikeRate,
          fours: b.fours,
          sixes: b.sixes,
          boundaries: b.fours + b.sixes,
        }
        const value = values[m]!
        const line =
          m === 'runs' || m === 'batting'
            ? runs(b.runs) + ' from ' + count(b.ballsFaced, 'ball')
            : m === 'strikeRate'
              ? 'strike rate ' + value.toFixed(2)
              : count(value, m === 'boundaries' ? 'boundary' : m === 'sixes' ? 'six' : 'four', m)
        return { name: b.player, value, line }
      })
  })
  const best = leaders(candidates, (x) => x.value, m === 'economy')
  const names = new Set(best.map((b) => b.name))
  const examples = rows.filter((b) => {
    if (bowling)
      return (
        names.has(b.bowler) && (m !== 'wickets' || (!!b.wicketType && b.wicketType !== 'runOut'))
      )
    if (!names.has(b.batter) || b.extrasType === 'wide') return false
    if (m === 'fours' || m === 'sixes' || m === 'boundaries')
      return batBoundary(b) && (m === 'boundaries' || b.runsBat === (m === 'fours' ? 4 : 6))
    return m !== 'runs' || b.runsBat > 0
  })
  record('Scorecard · ' + m.replace(/[A-Z]/g, (s) => ' ' + s.toLowerCase()), rows, examples)
  if (!best.length)
    return missing(
      'No qualifying ' + (bowling ? 'bowling' : 'batting') + ' figures in this scope yet.',
    )
  if (q.name === 'get_player_stats')
    return answered(candidates[0]!.name + ' · ' + candidates[0]!.line + '.')
  if (!best[0]!.value && !['economy', 'strikeRate'].includes(m))
    return empty(
      'No ' +
        (m === 'wickets' ? 'bowler wickets' : m === 'runs' ? 'runs off the bat' : m) +
        ' recorded yet.',
    )
  const lead = best.length > 1 ? 'Tied for the lead' : 'Leader'
  return answered(lead + ' · ' + best.map((b) => b.name + ' (' + b.line + ')').join(', ') + '.')
}

function slice(rows: Fact[], lo: number, hi: number) {
  return rows.filter((b) => b.over >= lo && b.over <= hi)
}
function summary(rows: Fact[]) {
  return (
    runs(total(rows)) +
    ', ' +
    count(rows.filter((b) => b.wicketType).length, 'wicket') +
    ' in ' +
    legalBalls(legal(rows))
  )
}
const phases: Record<string, [number, number]> = {
  powerplay: [1, 6],
  middle: [7, 15],
  death: [16, 20],
}
function groups(rows: Fact[], ends: (b: Fact, next: Fact) => boolean) {
  const result: Fact[][] = []
  let group: Fact[] = []
  for (const [i, b] of rows.entries()) {
    group.push(b)
    const next = rows[i + 1]
    if (!next || next.innings !== b.innings || ends(b, next)) {
      result.push(group)
      group = []
    }
  }
  return result
}
function identify(rows: Fact[]) {
  const b = rows[0]!
  return 'Innings ' + b.innings + ', over ' + b.over
}

function execute(q: Query, r: References, cards: Card[], rows: Fact[], proof: Evidence[]): Result {
  const { metric: m, player, bowler } = q
  const scope = q.innings === 'game' ? 'Game' : 'Innings ' + q.innings
  const c = cards[0]
  if (!c) return missing('That innings has not started yet.')
  function record(source: string, data = rows, samples: Fact[] = []) {
    proof.push(evidence(source, scope, data, samples))
  }
  switch (q.name) {
    case 'get_match_state':
      if (r.scoreAt !== undefined) {
        const end = rows.findIndex((b) => b.isLegal && b.legalBalls === r.scoreAt)
        if (end < 0) return missing('That legal ball has not been recorded in this innings.')
        const played = rows.slice(0, end + 1)
        record('Score at legal ball', played, [rows[end]!])
        const wickets = played.filter((b) => b.wicketType).length
        return answered(
          c.battingTeam +
            ' ' +
            total(played) +
            '/' +
            wickets +
            ' after ' +
            overs(r.scoreAt) +
            ' overs.',
        )
      }
      record('Scorecard', rows, rows.slice(-1))
      return state(c, m, q.teamRole)
    case 'get_leaders':
    case 'get_player_stats': {
      if (m === 'dotsFaced') {
        // Full player names are unique within the pinned game. A run-out can
        // dismiss the other batter, so always credit the recorded striker.
        const dots = rows.filter((b) => b.isLegal && b.totalRuns === 0)
        const counts = new Map<string, number>()
        for (const b of dots) counts.set(b.batter, (counts.get(b.batter) ?? 0) + 1)
        const best = leaders([...counts], ([, n]) => n)
        const names = best.map(([name]) => name)
        record(
          'Legal balls with zero team runs, including wickets',
          rows,
          dots.filter((b) => names.includes(b.batter)),
        )
        if (!legal(rows)) return missing(scope + ' · No legal deliveries yet.')
        if (!best.length) return empty(scope + ' · No dot balls recorded.')
        const tied = names.length > 1
        const who = new Intl.ListFormat('en').format(names)
        return answered(
          scope +
            ' · ' +
            (tied ? 'Tied for the lead · ' : '') +
            who +
            ' faced ' +
            count(best[0]![1], 'dot ball') +
            (tied ? ' each.' : '.'),
        )
      }
      const result = figures(q, cards, rows, record)
      if (!q.defaultMetric) return result
      const basis = q.defaultMetric === 'runs' ? 'By runs scored' : 'By wickets taken'
      return { ...result, answer: basis + ' · ' + result.answer }
    }
    case 'get_over_stats':
    case 'get_phase_stats': {
      if (m === 'highest') {
        const completed = groups(rows, (b, n) => b.over !== n.over).filter((g) => legal(g) === 6)
        const best = leaders(completed, total)
        record(
          'Completed overs',
          rows,
          best.map((g) => g.at(-1)!),
        )
        if (!best.length) return missing('No completed over yet.')
        return answered(
          best.map(identify).join(' and ') +
            ' · ' +
            runs(total(best[0]!)) +
            (best.length > 1 ? ' each (tied).' : '.'),
        )
      }
      if (m === 'recent' && c.completedOvers < r.over)
        return missing('There aren’t enough completed overs in that innings yet.')
      const [lo, hi] =
        phases[m] ??
        (m === 'recent' ? [c.completedOvers - r.over + 1, c.completedOvers] : [r.over, r.over])
      const balls = slice(rows, lo, hi)
      if (!balls.length) return missing('That period has no recorded deliveries yet.')
      const period = lo === hi ? 'Over ' + lo : 'Overs ' + lo + '–' + hi
      record(period, balls, balls.slice(-1))
      return answered(
        period +
          ' · ' +
          summary(balls) +
          (legal(balls) < (hi - lo + 1) * 6 ? ' (incomplete).' : '.'),
      )
    }
    case 'compare_innings': {
      const [lo, hi] = phases[m] ?? [1, r.over]
      const spans = cards.map((card) =>
        slice(
          rows.filter((b) => b.innings === card.innings),
          lo,
          hi,
        ),
      )
      if (spans.length !== 2 || spans.some((s) => legal(s) !== (hi - lo + 1) * 6))
        return missing('Both teams must complete that period before a comparison.')
      const period = 'Overs ' + lo + '–' + hi
      record(
        period,
        rows,
        spans.map((s) => s.at(-1)!),
      )
      return answered(
        period +
          ' · ' +
          cards.map((card, i) => card.battingTeam + ' ' + summary(spans[i]!)).join(' vs ') +
          '.',
      )
    }
    case 'get_extras': {
      const eligible = rows.filter(
        (b) => (!r.over || b.over === r.over) && (!bowler || b.bowler === bowler),
      )
      if (!eligible.length) return missing('No deliveries recorded for that selection.')
      const matches = eligible.filter((b) => b.extrasType && (m === 'extras' || b.extrasType === m))
      const label = (
        {
          extras: 'Extras',
          wide: 'Wides',
          noBall: 'No-balls',
          bye: 'Byes',
          legBye: 'Leg byes',
        } as Record<string, string>
      )[m]!
      record(label, eligible, matches)
      const perspective =
        q.teamRole === 'bowling' ? ' conceded by ' + c.bowlingTeam : ' received by ' + c.battingTeam
      return answered(
        label +
          (r.teams.length ? perspective : '') +
          (bowler ? ' off ' + bowler : '') +
          (r.over ? ' in over ' + r.over : '') +
          ' · ' +
          count(matches.length, 'delivery', 'deliveries') +
          ', ' +
          runs(matches.reduce((n, b) => n + b.extrasRuns, 0)) +
          '.',
      )
    }
    case 'get_dismissals': {
      const falls = rows.filter(
        (b) => b.dismissedPlayer && (!player || b.dismissedPlayer === player),
      )
      const selected = m === 'last' ? falls.slice(-1) : falls
      record('Falls of wickets', rows, selected)
      if (!selected.length)
        return empty(
          player ? 'No dismissal recorded for ' + player + '.' : 'No wicket recorded yet.',
        )
      return answered(
        selected
          .map((b) => {
            const fall = cards
              .find((card) => card.innings === b.innings)!
              .fallOfWickets.find((w) => w.player === b.dismissedPlayer)!
            return (
              b.dismissedPlayer +
              ' ' +
              manner(b) +
              (fall.bowler ? ' off ' + fall.bowler : '') +
              ' at ' +
              fall.runs +
              ' (#' +
              b.seq +
              ')'
            )
          })
          .join(' · ') + '.',
      )
    }
    case 'get_partnerships': {
      if (m === 'current') {
        if (!c.partnership || !c.crease) return missing('That innings has ended.')
        const stand = rows.slice(rows.findLastIndex((b) => !!b.wicketType) + 1)
        record('Current partnership', stand, stand.slice(-1))
        return answered(
          c.crease.striker +
            ' and ' +
            c.crease.nonStriker +
            ' · ' +
            runs(c.partnership.runs) +
            ' in ' +
            legalBalls(c.partnership.legalBalls) +
            '.',
        )
      }
      const best = leaders(
        groups(rows, (b) => !!b.wicketType),
        total,
      )
      if (!best.length) return missing('No partnership deliveries recorded yet.')
      record(
        'Partnerships including extras',
        rows,
        best.map((g) => g.at(-1)!),
      )
      return answered(
        (best.length > 1 ? 'Tied · ' : '') +
          best
            .map(
              (g) =>
                g[0]!.batter +
                ' and ' +
                g[0]!.nonStriker +
                ' · ' +
                runs(total(g)) +
                ' in ' +
                legalBalls(legal(g)),
            )
            .join(', ') +
          '.',
      )
    }
    case 'get_head_to_head': {
      const faced = rows.filter(
        (b) => b.batter === player && b.bowler === bowler && b.extrasType !== 'wide',
      )
      record('Batting matchup', rows, faced)
      if (!faced.length)
        return empty('No balls faced by ' + player + ' against ' + bowler + ' here.')
      return answered(
        player +
          ' scored ' +
          runs(faced.reduce((n, b) => n + b.runsBat, 0)) +
          ' from ' +
          count(faced.length, 'ball') +
          ' against ' +
          bowler +
          '.',
      )
    }
    case 'get_streaks': {
      const qualifies = (b: Fact) => (m === 'dots' ? b.totalRuns === 0 : batBoundary(b))
      const streaks = groups(rows, (b, n) => !qualifies(b) || !qualifies(n)).filter((g) =>
        qualifies(g[0]!),
      )
      const best = leaders(streaks, (g) => g.length)
      record(
        m === 'dots' ? 'Zero team runs, including wickets' : 'Consecutive bat boundaries',
        rows,
        best[0] ?? [],
      )
      if (!best.length || (m === 'boundaries' && best[0]!.length < 2))
        return empty(
          m === 'dots' ? 'No dot balls recorded.' : 'No consecutive bat boundaries recorded.',
        )
      return answered(
        'Longest run · ' +
          (m === 'dots'
            ? count(best[0]!.length, 'consecutive dot ball')
            : best[0]!.length + ' consecutive bat boundaries') +
          ' (from #' +
          best[0]![0]!.seq +
          (best.length > 1 ? ', matched ' + (best.length - 1) + ' more times' : '') +
          ').',
      )
    }
    case 'get_delivery_events': {
      const selected = rows.filter((b) => {
        if (m === 'sequence') return b.seq === r.seq
        if (m === 'label')
          return r.label?.endsWith('.0')
            ? b.isLegal && overs(b.legalBalls) === r.label
            : deliveryLabel(b) === r.label
        if (m === 'latest') return true
        if (m === 'wicket') return !!b.wicketType
        return batBoundary(b) && b.boundaryType === m
      })
      const b = selected.at(-1)
      if (!b) return empty('No matching delivery recorded in that scope.')
      if (m === 'label') {
        if (selected[0]!.innings !== b.innings)
          return clarify('That position occurs in both innings. Which innings do you mean?')
        // The simulator permits at most two consecutive illegal deliveries.
        // Never silently trim a larger group to the four-sample evidence limit.
        if (selected.length > 4)
          return clarify(
            'Several attempts used that position. Ask by sequence from #' +
              selected[0]!.seq +
              ' to #' +
              b.seq +
              '.',
          )
        record('Delivery log', selected, selected)
        const attempts = selected.map((row) => '#' + row.seq + ' · ' + detail(row))
        return answered(
          'Innings ' + b.innings + ' · ' + r.label + ' · ' + attempts.join('. ') + '.',
        )
      }
      record('Delivery log', [b], [b])
      return answered(
        'Innings ' +
          b.innings +
          ' · ' +
          deliveryLabel(b) +
          ' (#' +
          b.seq +
          ') · ' +
          detail(b) +
          '.',
      )
    }
  }
}

export function answer(
  snapshot: Snapshot,
  rows: Fact[],
  input: Result | Query[],
  refs?: References,
): AskResponse {
  const { game, asOfSeq, matchId } = snapshot
  const cards = (game.firstInnings ? [game.firstInnings, game.current] : [game.current]).map(
    scorecard,
  )
  const evidence: Evidence[] = []
  const results = Array.isArray(input)
    ? input.map((q) =>
        execute(
          q,
          refs!,
          cards.filter((c) => q.innings === 'game' || c.innings === q.innings),
          rows.filter((b) => q.innings === 'game' || b.innings === q.innings),
          evidence,
        ),
      )
    : [input]
  return {
    matchId,
    asOfSeq,
    gameId: game.gameId,
    innings: game.current.innings,
    overs: overs(game.current.legalBalls),
    answer: results.map((x) => x.answer).join(' '),
    status: results.find((x) => x.status !== 'answered')?.status ?? 'answered',
    evidence,
  }
}
