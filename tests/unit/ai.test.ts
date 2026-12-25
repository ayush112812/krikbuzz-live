import { it, expect } from 'vitest'
import { commentaryPrompt } from '../../server/src/commentary-prompt.js'
import { groqProvider, moderationPrompt } from '../../server/src/groq.js'
import { moderation } from '../../server/src/moderation.js'
import { commentaryCases, moderationCases, quality } from '../ai/cases.js'
import { syntheticInnings, composition } from '../ai/summary.js'

it.each(moderationCases)(
  'preserves the untrusted moderation case and handles the labelled response %#',
  async (text, label) => {
    const request = moderationPrompt(text)
    expect(request.data).toBe(text)
    expect(request.system).not.toContain(text)
    const review = moderation(async (content) => {
      expect(content).toBe(text)
      return { decision: label }
    })
    expect(await review.review(text, new AbortController().signal)).toBe(label)
  },
)
it('prepares comparable commentary facts and independently checks endpoints of the chase', () => {
  const balls = commentaryCases()
  expect(balls[7]).toMatchObject({ freeHit: true, overEnded: true, extrasType: 'bye' })
  expect(balls[18]).toMatchObject({ inningsEnded: true, score: { runs: 22, wickets: 10 } })
  expect(balls.at(-1)).toMatchObject({ gameEnded: true, score: { runs: 24, target: 23 } })
  const lines = balls.map((b) => {
    const { prompt, validate } = commentaryPrompt(b)
    const { openings, endings } = JSON.parse(prompt.data)
    const commentary = openings[0] + (endings[0] ? ' — ' + endings[0] : '') + '.'
    expect(() => validate({ commentary: 'Shah wins with a scoop.' })).toThrow()
    return validate({ commentary })
  })
  expect(lines.at(-1)).toMatch(/chase is complete|reach the target/)
  expect(lines[9]).toMatch(/run.?out/)
  expect(quality(lines).rejected).toBe(0)
  expect(quality(['one', 'one', 'two', null])).toEqual({
    attempts: 4,
    rejected: 1,
    distinct: 2,
    adjacentRepeats: 1,
  })
  console.info('Synthetic clause selection', quality(lines))
})
it('sends a single strict summary request and checks the returned prose before release', async () => {
  const job = syntheticInnings()
  const model = 'openai/gpt-oss-20b'
  const provider = groqProvider('unused', model, async (_, opts) => {
    const req = JSON.parse(String(opts?.body))
    expect(req.response_format.json_schema).toMatchObject({ name: 'innings_summary', strict: true })
    expect(req.messages).toHaveLength(2)
    expect(req.messages[1].content).not.toContain('scoreAfter')
    return new Response(
      JSON.stringify({
        model,
        choices: [
          { finish_reason: 'stop', message: { content: JSON.stringify(composition(job.prompt)) } },
        ],
      }),
    )
  })
  const call = provider.prepare(job.prompt)
  const response = await call.send(new AbortController().signal)
  expect(job.validate(response.value).highlights).toHaveLength(3)
  console.info('Local reservation estimates', {
    summary: call.reserved,
    moderation: provider.prepare(moderationPrompt(moderationCases[0][0])).reserved,
  })
})
