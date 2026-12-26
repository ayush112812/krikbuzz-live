import assert from 'node:assert/strict'
import { inningsSummary } from '@krikbuzz/shared'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { playDelivery, startGame } from '../../server/src/cricket/game.js'
import type { Outcome } from '../../server/src/cricket/delivery.js'
import type { Fact } from '../../server/src/ask-stats.js'
import { summaryPrompt } from '../../server/src/summary-prompt.js'
import { groqProvider } from '../../server/src/groq.js'
import { dot, six } from '../ask/game.js'

// Independent scorebook from delivery fields only. No card, prompt candidates
// or model data are used to license the text or the evidence intervals.
function scorebook(rows: Fact[], target: number | null) {
  const first = rows[0]!,
    last = rows.at(-1)!
  const runs = (xs: Fact[]) => xs.reduce((n, b) => n + b.runsBat + b.extrasRuns, 0)
  const legal = rows.filter((b) => b.extrasType !== 'noBall' && b.extrasType !== 'wide').length
  const wickets = rows.filter((b) => b.dismissedPlayer).length
  const total = runs(rows)
  const unit = (n: number, word = 'run') => n + ' ' + word + (n === 1 ? '' : 's')
  const overs = Math.floor(legal / 6) + '.' + (legal % 6)
  const side = target === null ? 'Coast' : 'Hills'
  const score = total + '/' + wickets + ' in ' + overs + ' overs'
  const result =
    target === null
      ? 'Hills need ' + (total + 1) + ' to win'
      : 'The target was ' +
        target +
        '. ' +
        (total >= target
          ? 'Hills won by ' + unit(10 - wickets, 'wicket')
          : total === target - 1
            ? 'The match ended in a tie'
            : 'Coast won by ' + unit(target - total - 1))
  const phases: Record<string, string> = { none: '' }
  if (rows.some((b) => b.over > 6))
    phases.start = 'The powerplay yielded ' + unit(runs(rows.filter((b) => b.over < 7)))
  if (legal >= 90)
    phases.middle =
      'Overs 7–15 brought ' + unit(runs(rows.filter((b) => b.over > 6 && b.over < 16)))
  if (legal === 120)
    phases.close = 'The last five overs added ' + unit(runs(rows.filter((b) => b.over > 15)))
  const allowed = new Map<string, string>()
  function license(xs: Fact[], a: string, b: string) {
    for (const line of [a, b]) allowed.set(line + '.', xs[0]!.seq + '-' + xs.at(-1)!.seq)
  }
  const batting = new Map<string, number>()
  const bowling = new Map<string, number>()
  let start = 0
  for (const [i, b] of rows.entries()) {
    batting.set(b.batter, (batting.get(b.batter) ?? 0) + b.runsBat)
    if (b.wicketType === 'runOut')
      license(
        [b],
        b.dismissedPlayer + ' was run out',
        'A run-out ended the innings of ' + b.dismissedPlayer,
      )
    else if (b.wicketType) bowling.set(b.bowler, (bowling.get(b.bowler) ?? 0) + 1)
    if (b.wicketType || b === last) {
      const stand = rows.slice(start, i + 1)
      const pair = stand[0]!.batter + ' and ' + stand[0]!.nonStriker
      license(stand, pair + ' added ' + runs(stand), pair + ' put on ' + runs(stand))
      start = i + 1
    }
  }
  function leaders(stats: Map<string, number>, order: string[]) {
    const best = Math.max(...stats.values())
    const names = order.filter((name) => stats.get(name) === best)
    return { best, names, list: names.join(' and ') }
  }
  // Batting order is opener pair then incoming player. First strike can differ.
  const order = [...new Set(rows.flatMap((b) => [b.batter, b.nonStriker]))]
  const bat = leaders(batting, order)
  if (bat.names.length === 1) {
    const faced = rows.filter((b) => b.batter === bat.list && b.extrasType !== 'wide').length
    license(
      rows,
      bat.list + ' led with ' + bat.best + ' off ' + faced,
      bat.list + ' top-scored with ' + bat.best,
    )
  } else
    license(
      rows,
      bat.list + ' shared the lead on ' + bat.best + ' each',
      'Joint top scorers were ' + bat.list + ' on ' + bat.best,
    )
  const bowl = leaders(bowling, [...new Set(rows.map((b) => b.bowler))])
  const conceded = rows.filter(
    (b) => b.bowler === bowl.list && b.extrasType !== 'bye' && b.extrasType !== 'legBye',
  )
  const figures =
    unit(bowl.best, 'wicket') + (bowl.names.length > 1 ? ' each' : ' for ' + runs(conceded))
  license(rows, bowl.list + ' took ' + figures, bowl.list + ' finished with ' + figures)
  for (let index = 1; index <= 20; index++) {
    const over = rows.filter((b) => b.over === index)
    if (over.filter((b) => b.isLegal).length !== 6) continue
    const n = over[0]!.over
    license(
      over,
      'Over ' + n + ' produced ' + unit(runs(over)),
      unit(runs(over)) + ' came in over ' + n,
    )
    if (n === 1 && !runs(over))
      license(over, 'The opening over went for no runs', 'The first over was scoreless')
  }
  const count = rows.filter((b) => b.boundaryType && b.runsBat).length
  license(
    rows,
    'The batters hit ' + count + (count === 1 ? ' boundary' : ' boundaries'),
    'The boundary count off the bat was ' + count,
  )
  const extras = unit(rows.reduce((n, b) => n + b.extrasRuns, 0))
  license(rows, 'Extras contributed ' + extras, extras + ' came from extras')
  license(
    [last],
    last.bowler + ' bowled the last ball to ' + last.batter,
    last.batter + ' faced ' + last.bowler + ' at the finish',
  )
  license(
    rows,
    'The innings lasted ' + unit(legal, 'legal ball'),
    unit(legal, 'legal ball') + ' counted towards the total',
  )
  return {
    total,
    check(
      value: ReturnType<ReturnType<typeof summaryPrompt>['validate']>,
      gameId: number,
      phase: string,
      style: string,
    ) {
      assert.equal(first.innings, target === null ? 1 : 2)
      inningsSummary.parse({
        type: 'innings_summary',
        status: 'ready',
        matchId: 'demo',
        gameId,
        innings: first.innings,
        finalSeq: last.seq,
        battingTeam: side,
        runs: total,
        wickets,
        overs,
        ...value,
      })
      assert(Object.hasOwn(phases, phase))
      const context = phases[phase]
      const lines =
        style === 'score'
          ? [context, side + ' finished on ' + score, result]
          : [result, side + ' posted ' + score, context]
      assert.equal(value.summary, lines.filter(Boolean).join('. ') + '.')
      for (const h of value.highlights)
        assert.equal(allowed.get(h.text), h.from + '-' + h.through, h.text)
    },
  }
}

export function verifyRecaps() {
  const wickets: Outcome[] = Array(10).fill({ kind: 'wicket', dismissal: 'bowled' })
  const special: Outcome[][] = [
    [...wickets, { kind: 'wide', completedRuns: 0 }],
    [...wickets, { kind: 'noBall', boundary: 6 }],
    [...wickets, ...wickets],
    [...Array(120).fill(six), ...Array(120).fill(dot)],
    [...Array(12).fill(six), ...wickets, ...wickets],
    [...Array(120).fill(dot), ...Array(120).fill(dot)],
    [...Array(119).fill(dot), six, ...Array(119).fill(dot), six],
  ]
  let seq = 0,
    innings = 0,
    samples = 0,
    peak = 0,
    visible = 0,
    bytes = 0,
    ties = 0,
    chases = 0,
    defences = 0
  const adapter = groqProvider('fixture', 'openai/gpt-oss-20b', async () => {
    throw new Error('Offline only')
  })
  for (let id = 1; id <= 500 + special.length; id++) {
    let game = startGame(id),
      rng = seedGenerator(id),
      target: number | null = null
    const script = special[id - 501]
    let rows: Fact[] = []
    while (!game.result) {
      const generated = generateDelivery(game.current, rng)
      rng = generated.state
      const { state, delivery, inningsEnded } = playDelivery(
        game,
        game.current.innings,
        script ? script.shift()! : generated.outcome,
      )
      game = state
      rows.push({ ...delivery, seq: ++seq, legalBalls: delivery.score.legalBalls })
      if (!inningsEnded) continue
      const oracle = scorebook(rows, target)
      const { prompt, validate } = summaryPrompt(
        game.result ? game.current : game.firstInnings!,
        rows,
      )
      assert(prompt.feature === 'summary')
      const units = adapter.prepare(prompt).reserved
      peak = Math.max(peak, units)
      bytes += units - 256 - prompt.maxTokens
      const fields = prompt.schema.properties as Record<
        'style' | 'phase' | 'highlights',
        { enum: string[] }
      >
      for (const [i, highlights] of fields.highlights.enum.entries()) {
        const choice = {
          style: fields.style.enum[i % 2]!,
          phase: fields.phase.enum[i % fields.phase.enum.length]!,
          highlights,
        }
        visible = Math.max(visible, Buffer.byteLength(JSON.stringify(choice)))
        oracle.check(validate(choice), id, choice.phase, choice.style)
        samples++
      }
      innings++
      target = oracle.total + 1
      rows = []
    }
    if (game.result.by === 'tie') ties++
    else if (game.result.by === 'runs') defences++
    else chases++
  }
  assert(ties && chases && defences && peak <= 3000 && innings >= 1000)
  return {
    innings,
    samples,
    ties,
    chases,
    defences,
    peak,
    meanBodyBytes: Math.round(bytes / innings),
    visible,
  }
}
