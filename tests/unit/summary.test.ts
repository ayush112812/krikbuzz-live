import { verifyRecaps } from '../ai/verify-recaps.js'
import { expect, it } from 'vitest'
import { inningsSummary } from '@krikbuzz/shared'
import { summaryPrompt } from '../../server/src/summary-prompt.js'
import { groqProvider } from '../../server/src/groq.js'
import { composition, syntheticInnings } from '../ai/summary.js'
import { dot, fixtureGame, six } from '../ask/game.js'
import type { Outcome } from '../../server/src/cricket/delivery.js'

const sample = syntheticInnings()
const reply = composition(sample.prompt)
it('licenses exactly three distinct facts with the correct score and attribution', () => {
  const result = sample.validate(reply)
  expect(result.summary).toBe(
    'The powerplay yielded 25 runs. Coast finished on 25/2 in 20.0 overs. Hills need 26 to win.',
  )
  expect(result.highlights).toEqual([
    { text: 'P. Das led with 14 off 6.', from: 1, through: 122 },
    { text: 'S. Khan took 1 wicket for 17.', from: 1, through: 122 },
    { text: 'Over 1 produced 19 runs.', from: 1, through: 8 },
  ])
  const reversed = sample.validate({
    ...reply,
    highlights: [...reply.highlights].reverse().join(''),
  })
  expect(reversed.highlights[0]?.through).toBe(8)
  expect(groqProvider('unused', 'openai/gpt-oss-20b').prepare(sample.prompt).reserved).toBeLessThan(
    3000,
  )
})
it.each([
  'Hills won.',
  'Coast won by 10 wickets.',
  'Coast reached 300/4.',
  'A turning point.',
  'The score is 25/3.',
])('rejects unsupported narratives %s', (summary) => {
  expect(() => sample.validate({ ...reply, summary })).toThrow()
})
it.each([
  'A. Rao led with 14 off 6.',
  'Khan struck a cover drive.',
  'Das hit a century.',
  'S. Khan took 2 wickets.',
])('rejects unsupported highlights %s', (line) => {
  expect(() =>
    sample.validate({ ...reply, highlights: [line, ...reply.highlights.slice(1)] }),
  ).toThrow()
})
it.each([
  null,
  {},
  'text',
  { ...reply, extra: true },
  { ...reply, highlights: 'AAA' },
  { ...reply, highlights: 'AXZ' },
  { ...reply, phase: 'future' },
  { ...reply, style: 'invent' },
  { ...reply, highlights: reply.highlights.slice(1) },
  { ...reply, highlights: [...reply.highlights, 'Extra.'] },
  { ...reply, highlights: Array(3).fill(reply.highlights[0]) },
])('rejects malformed or non-distinct output %#', (raw) => {
  expect(() => sample.validate(raw)).toThrow()
})
const wickets: Outcome[] = Array(10).fill({ kind: 'wicket', dismissal: 'bowled' })
it.each([
  [[six], 'Hills won by 10 wickets'],
  [[{ kind: 'wide', completedRuns: 0 }], 'Hills won by 10 wickets'],
  [wickets, 'The match ended in a tie'],
  [Array(120).fill(dot), 'The match ended in a tie'],
] as [Outcome[], string][])('handles short, all-out and full chases %#', (second, ending) => {
  const {
    rows,
    snapshot: { game },
  } = fixtureGame([...wickets, ...second])
  const first = summaryPrompt(game.firstInnings!, rows.slice(0, 10))
  expect(first.validate(composition(first.prompt)).summary).toContain('Coast finished on 0/10')
  const plan = summaryPrompt(game.current, rows.slice(10))
  const result = plan.validate(composition(plan.prompt))
  expect(result.summary).toContain(ending)
  expect(result.highlights).toHaveLength(3)
  expect(result.highlights.every((h) => h.from >= 11 && h.through <= rows.length)).toBe(true)
  if (second[0]?.kind === 'wide') expect(result.summary).toContain('1/0 in 0.0 overs')
})
it('checks shared leads, stands and a defended score', () => {
  const {
    rows,
    snapshot: { game },
  } = fixtureGame([...Array(12).fill(six), ...wickets, ...wickets])
  const plan = summaryPrompt(game.firstInnings!, rows.slice(0, 22))
  const result = plan.validate(composition(plan.prompt))
  expect(result.highlights[0]?.text).toContain('shared the lead on 36 each')
  expect(result.highlights[2]).toMatchObject({ from: 1, through: 13 })
  const second = summaryPrompt(game.current, rows.slice(22))
  expect(second.validate(composition(second.prompt)).summary).toContain('Coast won by 72 runs')
})
it('rejects incomplete innings and evidence past the final delivery', () => {
  const { rows, snapshot } = fixtureGame()
  expect(() => summaryPrompt(snapshot.game.current, rows)).toThrow()
  expect(
    inningsSummary.safeParse({
      type: 'innings_summary',
      status: 'ready',
      matchId: 'demo',
      gameId: 1,
      innings: 1,
      finalSeq: 8,
      battingTeam: 'Coast',
      runs: 25,
      wickets: 2,
      overs: '20.0',
      ...sample.validate(reply),
    }).success,
  ).toBe(false)
})
it('checks every offered ordering against an independent scorebook for 500 games and edge cases', () => {
  const report = verifyRecaps()
  console.info('Offline recap verification', JSON.stringify(report))
  expect(report.innings).toBe(1014)
}, 60000)
