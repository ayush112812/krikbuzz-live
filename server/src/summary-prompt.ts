import { z } from 'zod'
import { scorecard, type Innings } from './cricket/scorecard.js'
import type { Fact } from './ask-stats.js'
import type { Prompt } from './inference.js'

type Topic = { from: number; through: number; lines: string[] }
const units = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's')
const total = (rows: Fact[]) => rows.reduce((n, b) => n + b.totalRuns, 0)
function topic(rows: Fact[], ...lines: string[]): Topic {
  return { from: rows[0]!.seq, through: rows.at(-1)!.seq, lines }
}

// Rank one candidate per subject. A single delivery chase can still document
// who faced whom, where the runs came from and how many legal balls were used.
export function topics(card: Innings, rows: Fact[]) {
  const c = scorecard(card)
  const last = rows.at(-1)
  if (
    !last ||
    c.crease ||
    rows.length !== c.deliveries ||
    rows.some((b, i) => b.innings !== c.innings || b.seq !== rows[0]!.seq + i) ||
    total(rows) !== c.runs ||
    rows.filter((b) => b.wicketType).length !== c.wickets ||
    rows.filter((b) => b.isLegal).length !== c.legalBalls ||
    last.legalBalls !== c.legalBalls ||
    !(c.wickets === 10 || c.legalBalls === 120 || (c.target !== null && c.runs >= c.target))
  )
    throw new Error('Incomplete innings')
  const candidates: Topic[] = []
  const best = Math.max(...c.batting.map((b) => b.runs))
  const leaders = c.batting.filter((b) => b.runs === best)
  if (best) {
    const names = leaders.map((b) => b.player).join(' and ')
    const line =
      leaders.length === 1
        ? names + ' led with ' + best + ' off ' + leaders[0]!.ballsFaced
        : names + ' shared the lead on ' + best + ' each'
    candidates.push(
      topic(
        rows,
        line,
        leaders.length === 1
          ? names + ' top-scored with ' + best
          : 'Joint top scorers were ' + names + ' on ' + best,
      ),
    )
  }
  const wickets = Math.max(...c.bowling.map((b) => b.wickets))
  const bowlers = c.bowling.filter((b) => b.wickets === wickets)
  if (wickets) {
    const names = bowlers.map((b) => b.player).join(' and ')
    const figures =
      bowlers.length === 1
        ? units(wickets, 'wicket') + ' for ' + bowlers[0]!.runs
        : units(wickets, 'wicket') + ' each'
    candidates.push(topic(rows, names + ' took ' + figures, names + ' finished with ' + figures))
  }
  const stands: Fact[][] = []
  let start = 0
  for (const [i, b] of rows.entries())
    if (b.wicketType || b === last) {
      stands.push(rows.slice(start, i + 1))
      start = i + 1
    }
  const stand = stands.sort((a, b) => total(b) - total(a))[0]!
  const pair = stand[0]!.batter + ' and ' + stand[0]!.nonStriker
  const overs = Array.from({ length: 20 }, (_, i) => rows.filter((b) => b.over === i + 1))
    .filter((g) => g.filter((b) => b.isLegal).length === 6)
    .sort((a, b) => total(b) - total(a))
  const over = overs[0]
  if (total(stand) >= 20 && stand.length > 1)
    candidates.push(topic(stand, pair + ' added ' + total(stand), pair + ' put on ' + total(stand)))
  if (over && total(over) > 0)
    candidates.push(
      topic(
        over,
        'Over ' + over[0]!.over + ' produced ' + units(total(over), 'run'),
        units(total(over), 'run') + ' came in over ' + over[0]!.over,
      ),
    )
  if (over && !c.runs)
    candidates.push(
      topic(over, 'The opening over went for no runs', 'The first over was scoreless'),
    )
  const runOut = rows.find((b) => b.wicketType === 'runOut')
  if (runOut)
    candidates.push(
      topic(
        [runOut],
        runOut.dismissedPlayer + ' was run out',
        'A run-out ended the innings of ' + runOut.dismissedPlayer,
      ),
    )
  const boundaries = c.batting.reduce((n, b) => n + b.fours + b.sixes, 0)
  if (boundaries && rows.length > 1)
    candidates.push(
      topic(
        rows,
        'The batters hit ' + boundaries + (boundaries === 1 ? ' boundary' : ' boundaries'),
        'The boundary count off the bat was ' + boundaries,
      ),
    )
  const extras = Object.values(c.extras).reduce((a, b) => a + b, 0)
  if (extras)
    candidates.push(
      topic(
        rows,
        'Extras contributed ' + units(extras, 'run'),
        units(extras, 'run') + ' came from extras',
      ),
    )
  if (candidates.length < 3)
    candidates.push(
      topic(
        [last],
        last.bowler + ' bowled the last ball to ' + last.batter,
        last.batter + ' faced ' + last.bowler + ' at the finish',
      ),
    )
  if (candidates.length < 3)
    candidates.push(
      topic(
        rows,
        'The innings lasted ' + units(c.legalBalls, 'legal ball'),
        units(c.legalBalls, 'legal ball') + ' counted towards the total',
      ),
    )
  if (candidates.length < 3) throw new Error('Insufficient evidence')
  return candidates
}

// Offer overlapping shortlists with every ordering. Even a constrained decoder
// cannot select the same event twice. Keep the schema small for high-scoring games.
function orders(ids: string[]) {
  const options = new Set<string>()
  for (const [i, a] of ids.entries()) {
    const b = ids[(i + 1) % ids.length]!
    const c = ids[(i + 2) % ids.length]!
    for (const key of [a + b + c, a + c + b, b + a + c, b + c + a, c + a + b, c + b + a])
      options.add(key)
  }
  return [...options]
}

export function summaryPrompt(card: Innings, rows: Fact[]) {
  const highlights = topics(card, rows)
  const c = scorecard(card)
  const score = c.runs + '/' + c.wickets + ' in ' + c.overs + ' overs'
  const chase =
    c.target === null
      ? c.bowlingTeam + ' need ' + (c.runs + 1) + ' to win'
      : c.runs >= c.target
        ? c.battingTeam + ' won by ' + units(10 - c.wickets, 'wicket')
        : c.target === c.runs + 1
          ? 'The match ended in a tie'
          : c.bowlingTeam + ' won by ' + units(c.target - 1 - c.runs, 'run')
  const target = c.target === null ? '' : 'The target was ' + c.target + '. '
  const power = rows.filter((b) => b.over <= 6)
  const phases: Record<string, string> = {}
  if (power.length < rows.length)
    phases.start = 'The powerplay yielded ' + units(total(power), 'run')
  if (c.legalBalls >= 90)
    phases.middle =
      'Overs 7–15 brought ' + units(total(rows.filter((b) => b.over >= 7 && b.over <= 15)), 'run')
  if (c.legalBalls === 120)
    phases.close =
      'The last five overs added ' + units(total(rows.filter((b) => b.over >= 16)), 'run')
  const ids = highlights.map((_, i) => String.fromCharCode(65 + i))
  const options = {
    phase: [...Object.keys(phases), 'none'],
    style: ['score', 'result'],
    highlights: orders(ids),
  }
  const output = z.strictObject({
    phase: z.enum(options.phase),
    style: z.enum(options.style),
    highlights: z.enum(options.highlights),
  })
  const prompt: Prompt = {
    feature: 'summary',
    maxTokens: 384,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: Object.keys(options),
      properties: Object.fromEntries(
        Object.entries(options).map(([k, values]) => [k, { type: 'string', enum: values }]),
      ),
    },
    system:
      'Edit a cricket recap. Choose the most revealing phase or none. Lead with score or result. Pick the best supported trio of highlight IDs in news order, strongest first. Use only the allowed codes.',
    data: JSON.stringify({
      score: c.battingTeam + ' ' + score,
      result: target + chase,
      phases,
      highlights: Object.fromEntries(ids.map((id, i) => [id, highlights[i]!.lines[0]])),
    }),
  }
  function validate(raw: unknown) {
    const pick = output.parse(raw)
    const phase = phases[pick.phase]
    const direct = pick.style === 'score'
    const ending = target + chase
    const lines = direct
      ? [phase, c.battingTeam + ' finished on ' + score, ending]
      : [ending, c.battingTeam + ' posted ' + score, phase]
    return {
      summary: lines.filter(Boolean).join('. ') + '.',
      highlights: [...pick.highlights].map((id) => {
        const event = highlights[ids.indexOf(id)]!
        return { text: event.lines[direct ? 0 : 1] + '.', from: event.from, through: event.through }
      }),
    }
  }
  return { prompt, validate }
}
