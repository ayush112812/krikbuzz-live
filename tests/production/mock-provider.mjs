import { createServer } from 'node:http'
createServer(async (req, res) => {
  try {
    let body = ''
    for await (const chunk of req) body += chunk
    const { model, messages, response_format: format } = JSON.parse(body)
    const data = messages[1].content
    let value
    switch (format.json_schema?.name) {
      case 'chat_moderation':
        value = { decision: data.includes('idiot') ? 'block' : 'allow' }
        break
      case 'match_plan':
        value = {
          status: 'answer',
          operations: [{ name: 'get_match_state', metric: 'score', player: '', bowler: '' }],
        }
        break
      case 'innings_summary': {
        const fields = format.json_schema.schema.properties
        value = Object.fromEntries(
          Object.entries(fields).map(([field, schema]) => [field, schema.enum[0]]),
        )
        break
      }
      default:
        if (!JSON.parse(data).A) throw new Error()
        value = { pick: 'A' }
    }
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        model,
        usage: { prompt_tokens: 90, completion_tokens: 12 },
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
      }),
    )
  } catch {
    res.writeHead(400)
    res.end()
  }
}).listen(8080, '0.0.0.0')
